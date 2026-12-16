import { cloudRecordsConfigured, firestore } from './firebase-client.js';

const PREFIX = 'ncu-audit-demo-v1';

function readJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; }
  catch { return fallback; }
}

function localDataKey(uid) { return `${PREFIX}:${uid}`; }
function pendingDeleteKey(uid) { return `${PREFIX}:delete-pending:${uid}`; }

async function deleteCloudRecordBook(uid) {
  const { db, sdk } = await firestore();
  await sdk.deleteDoc(sdk.doc(db, 'users', uid, 'courseRecordBooks', 'current'));
}

async function retryPendingDelete(uid) {
  if (!readJson(pendingDeleteKey(uid), null)) return '';
  try {
    await deleteCloudRecordBook(uid);
    localStorage.removeItem(pendingDeleteKey(uid));
    return '';
  } catch (error) {
    return cloudDeleteErrorMessage(error, '雲端修課紀錄刪除待確認。');
  }
}

function saveLocal(uid, data) {
  localStorage.setItem(localDataKey(uid), JSON.stringify(data));
  return data;
}

function cloudErrorMessage(error, fallback) {
  const message = error?.message || '';
  return /client is offline|offline/i.test(message)
    ? '目前離線，修課紀錄已儲存在此瀏覽器；恢復連線後會再同步。'
    : message || fallback;
}

function cloudDeleteErrorMessage(error, fallback) {
  const message = error?.message || '';
  return /client is offline|offline/i.test(message)
    ? '目前離線，雲端修課紀錄刪除待確認。'
    : message || fallback;
}

async function loadCloudRecordBook(uid) {
  if (!cloudRecordsConfigured()) return { recordBook: null, cloudConfigured: false };
  const { db, sdk } = await firestore();
  const recordRef = sdk.doc(db, 'users', uid, 'courseRecordBooks', 'current');
  const snapshot = await sdk.getDoc(recordRef);
  return { recordBook: snapshot.exists() ? snapshot.data() : null, cloudConfigured: true, recordRef, db, sdk };
}

// The UI depends on this repository contract. Firebase can replace these methods without changing pages or calculations.
export const demoRepository = {
  async load(uid) {
    const data = readJson(localDataKey(uid), null) ?? { profile: null, plannerPreferences: {} };
    if (cloudRecordsConfigured() && readJson(pendingDeleteKey(uid), null)) {
      const deleteError = await retryPendingDelete(uid);
      if (deleteError) return { profile: null, records: [], recordBook: null, plannerPreferences: {}, cloudConfigured: true, cloudError: `個人資料已從此瀏覽器刪除；雲端刪除待確認：${deleteError}` };
    }
    const localRecords = Array.isArray(data.records) ? data.records : [];
    const localRecordBook = data.recordBook ?? null;
    const localData = { ...data, records: localRecords, recordBook: localRecordBook };
    try {
      const cloud = await loadCloudRecordBook(uid);
      if (!cloud.cloudConfigured) return { ...localData, cloudConfigured: false };
      if (data.cloudSyncPending && localRecordBook) {
        await cloud.sdk.setDoc(cloud.recordRef, localRecordBook);
        saveLocal(uid, { ...data, cloudSyncPending: false });
        return { ...localData, cloudConfigured: true, cloudSyncPending: false };
      }
      if (!cloud.recordBook && localRecords.length) {
        const migrated = localRecordBook ?? { schemaVersion: 1, courses: localRecords, updatedAt: new Date().toISOString(), migratedFromLocal: true };
        await cloud.sdk.setDoc(cloud.recordRef, migrated);
        saveLocal(uid, { ...data, records: migrated.courses ?? localRecords, recordBook: migrated, cloudSyncPending: false });
        return { ...localData, records: migrated.courses ?? localRecords, recordBook: migrated, cloudConfigured: true, cloudSyncPending: false };
      }
      const recordBook = cloud.recordBook;
      const records = recordBook?.courses ?? localRecords;
      saveLocal(uid, { ...data, records, recordBook, cloudSyncPending: false });
      return { ...localData, records, recordBook, cloudConfigured: true, cloudSyncPending: false };
    } catch (error) {
      return { ...localData, cloudConfigured: cloudRecordsConfigured(), cloudError: cloudErrorMessage(error, '雲端修課紀錄載入失敗。') };
    }
  },
  async saveProfile(uid, profile) {
    const data = readJson(localDataKey(uid), null) ?? { profile: null, plannerPreferences: {} };
    data.profile = profile;
    data.updatedAt = new Date().toISOString();
    saveLocal(uid, data);
    return data;
  },
  async saveRecords(uid, records, metadata = {}) {
    const data = readJson(localDataKey(uid), null) ?? { profile: null, plannerPreferences: {} };
    const recordBook = {
      schemaVersion: 1,
      ownerUid: uid,
      student: metadata.student ?? {},
      sourceFileName: metadata.sourceFileName ?? '',
      sourcePageCount: metadata.sourcePageCount ?? null,
      courses: records,
      updatedAt: new Date().toISOString(),
    };
    const syncToCloud = cloudRecordsConfigured();
    saveLocal(uid, { ...data, records, recordBook, cloudSyncPending: syncToCloud });
    return { ...recordBook, cloudSyncPending: syncToCloud };
  },
  async syncRecords(uid, recordBook) {
    if (!cloudRecordsConfigured()) return { synced: false, cloudError: '' };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { synced: false, cloudError: '目前離線，修課紀錄已儲存在此瀏覽器；恢復連線後會再同步。' };
    }
    try {
      const { db, sdk } = await firestore();
      const recordRef = sdk.doc(db, 'users', uid, 'courseRecordBooks', 'current');
      const cloudRecordBook = { ...recordBook };
      delete cloudRecordBook.cloudSyncPending;
      await sdk.setDoc(recordRef, cloudRecordBook);
      const data = readJson(localDataKey(uid), null) ?? { profile: null, plannerPreferences: {} };
      if (data.recordBook?.updatedAt === recordBook.updatedAt) saveLocal(uid, { ...data, cloudSyncPending: false });
      return { synced: true, cloudError: '' };
    } catch (error) {
      return { synced: false, cloudError: cloudErrorMessage(error, '雲端同步失敗，資料已保存在此瀏覽器。') };
    }
  },
  async savePlannerPreferences(uid, term, preferences) {
    const data = readJson(localDataKey(uid), null) ?? { profile: null, plannerPreferences: {} };
    data.plannerPreferences = { ...data.plannerPreferences, [term]: preferences };
    data.updatedAt = new Date().toISOString();
    saveLocal(uid, data);
    return data;
  },
  async deletePersonalData(uid) {
    localStorage.removeItem(localDataKey(uid));
    if (!cloudRecordsConfigured()) return { cloudDeleted: true, cloudError: '' };
    localStorage.setItem(pendingDeleteKey(uid), JSON.stringify(new Date().toISOString()));
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { cloudDeleted: false, cloudError: '目前離線，雲端修課紀錄刪除待確認；恢復連線並重新登入後會重試。' };
    }
    try {
      await Promise.race([
        deleteCloudRecordBook(uid),
        new Promise((_, reject) => setTimeout(() => reject(new Error('雲端回應逾時')), 8000)),
      ]);
      localStorage.removeItem(pendingDeleteKey(uid));
      return { cloudDeleted: true, cloudError: '' };
    } catch (error) {
      return { cloudDeleted: false, cloudError: `${cloudDeleteErrorMessage(error, '雲端修課紀錄刪除失敗。')}恢復連線並重新登入後會重試。` };
    }
  },
};
