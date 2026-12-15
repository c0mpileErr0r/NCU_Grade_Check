import { cloudRecordsConfigured, firestore } from './firebase-client.js';

const PREFIX = 'ncu-audit-demo-v1';
const CURRENT_TERM = '1152';
const DELETION_MARKER = '__personal_data_deleted__';

function readJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; }
  catch { return fallback; }
}

function localDataKey(uid) { return `${PREFIX}:${uid}`; }
function pendingDeleteKey(uid) { return `${PREFIX}:delete-pending:${uid}`; }
function userDoc(sdk, db, uid, collection, id) { return sdk.doc(db, 'users', uid, collection, id); }
function userCollection(sdk, db, uid, collection) { return sdk.collection(db, 'users', uid, collection); }

export function shouldSyncLocalRecordBook(local, cloud, hasCloudRecords) {
  if (!local?.cloudSyncPending || !local.recordBook) return false;
  if (!hasCloudRecords) return true;
  const localUpdatedAt = Date.parse(local.recordBook.updatedAt ?? '') || 0;
  const cloudUpdatedAt = Date.parse(cloud?.book?.updatedAt ?? '') || 0;
  return localUpdatedAt > cloudUpdatedAt;
}

async function cloudUserRefs(uid) {
  const { db, sdk } = await firestore();
  return {
    db, sdk,
    profileRef: userDoc(sdk, db, uid, 'profile', 'current'),
    preferencesRef: userDoc(sdk, db, uid, 'plannerPreferences', CURRENT_TERM),
    preferencesCollectionRef: userCollection(sdk, db, uid, 'plannerPreferences'),
    bookRef: userDoc(sdk, db, uid, 'courseRecordBooks', 'current'),
    programsRef: userCollection(sdk, db, uid, 'appliedPrograms'),
    coursesRef: userCollection(sdk, db, uid, 'courseRecords'),
  };
}

function saveLocal(uid, data) {
  localStorage.setItem(localDataKey(uid), JSON.stringify(data));
  return data;
}

function cloudErrorMessage(error, fallback) {
  const message = error?.message || '';
  return /client is offline|offline/i.test(message)
    ? '目前離線，資料已儲存在此瀏覽器；恢復連線後會再同步。'
    : message || fallback;
}

function cloudDeleteErrorMessage(error, fallback) {
  const message = error?.message || '';
  return /client is offline|offline/i.test(message)
    ? '目前離線，雲端個人資料刪除待確認。'
    : message || fallback;
}

function profileDocument(profile) {
  const { appliedPrograms = [], ...fields } = profile ?? {};
  return fields;
}

function courseDocument(record) {
  const id = String(record.id ?? '').trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error('修課紀錄識別碼格式錯誤，無法同步。');
  const course = {
    id,
    courseCode: String(record.courseCode ?? '').trim().toUpperCase(),
    courseName: String(record.courseName ?? ''),
    term: String(record.term ?? ''),
    credits: record.credits ?? '',
    score: record.score ?? '',
    status: String(record.status ?? '待確認'),
    confirmed: record.confirmed === true,
    updatedAt: String(record.updatedAt ?? new Date().toISOString()),
  };
  if (typeof record.gradeLabel === 'string' && record.gradeLabel) course.gradeLabel = record.gradeLabel;
  if (['pdf-import', 'text-import'].includes(record.sourceType)) course.sourceType = record.sourceType;
  return course;
}

async function loadCloudUserData(uid) {
  const refs = await cloudUserRefs(uid);
  const { db, sdk, profileRef, preferencesRef, bookRef, programsRef, coursesRef } = refs;
  const [profileSnapshot, preferencesSnapshot, bookSnapshot, programsSnapshot, coursesSnapshot] = await Promise.all([
    sdk.getDoc(profileRef), sdk.getDoc(preferencesRef), sdk.getDoc(bookRef), sdk.getDocs(programsRef), sdk.getDocs(coursesRef),
  ]);
  const appliedPrograms = programsSnapshot.docs
    .map((snapshot) => ({ ...snapshot.data(), sortKey: Number(snapshot.id) }))
    .sort((a, b) => a.sortKey - b.sortKey)
    .map(({ sortKey, ...program }) => program);
  const profile = profileSnapshot.exists()
    ? { ...profileSnapshot.data(), appliedPrograms }
    : null;
  const preferences = preferencesSnapshot.exists() ? preferencesSnapshot.data() : null;
  const book = bookSnapshot.exists() ? bookSnapshot.data() : null;
  const courses = coursesSnapshot.docs.map((snapshot) => snapshot.data());
  return { ...refs, profile, preferences, book, courses, programsSnapshot, coursesSnapshot };
}

async function saveCloudProfile(uid, profile, cloud = null) {
  const { sdk, profileRef, programsRef } = cloud ?? await cloudUserRefs(uid);
  const programsSnapshot = cloud?.programsSnapshot ?? await sdk.getDocs(programsRef);
  const programs = profile.appliedPrograms ?? [];
  if (programs.length > 100) throw new Error('已申請學程超過雲端同步上限 100 項，請先檢查資料。');
  await sdk.setDoc(profileRef, profileDocument(profile));
  await Promise.all(programs.map((program, index) => sdk.setDoc(sdk.doc(programsRef, String(index)), {
    type: program.type,
    typeName: program.typeName,
    name: String(program.name ?? '').trim(),
  })));
  const stalePrograms = programsSnapshot.docs.filter((snapshot) => Number(snapshot.id) >= programs.length);
  await Promise.all(stalePrograms.map((snapshot) => sdk.deleteDoc(snapshot.ref)));
}

async function saveCloudPreferences(uid, term, preferences, cloud = null) {
  const refs = cloud ?? await cloudUserRefs(uid);
  const { db, sdk, preferencesRef } = refs;
  const ref = term === CURRENT_TERM ? preferencesRef : userDoc(sdk, db, uid, 'plannerPreferences', term);
  await sdk.setDoc(ref, {
    creditLimit: Number(preferences.creditLimit),
    avoidSlots: Array.isArray(preferences.avoidSlots) ? preferences.avoidSlots : [],
    fixedRecordIds: Array.isArray(preferences.fixedRecordIds) ? preferences.fixedRecordIds : [],
    updatedAt: String(preferences.updatedAt ?? new Date().toISOString()),
  });
}

async function writeCloudRecordBook(uid, recordBook, cloud = null) {
  const refs = cloud ?? await cloudUserRefs(uid);
  const { db, sdk, bookRef, coursesRef } = refs;
  const records = recordBook.courses ?? [];
  if (records.length > 400) throw new Error('修課紀錄超過雲端單一帳號 400 筆上限，請先檢查資料。');
  const documents = records.map(courseDocument);
  if (new Set(documents.map((record) => record.id)).size !== documents.length) throw new Error('修課紀錄含重複識別碼，無法同步。');
  const existingSnapshot = cloud?.coursesSnapshot ?? await sdk.getDocs(coursesRef);
  const incomingIds = new Set(documents.map((record) => record.id));
  await Promise.all(documents.map((record) => sdk.setDoc(sdk.doc(coursesRef, record.id), record)));
  const removed = existingSnapshot.docs.filter((snapshot) => !incomingIds.has(snapshot.id));
  await Promise.all(removed.map((snapshot) => sdk.deleteDoc(snapshot.ref)));
  const metadata = {
    schemaVersion: 1,
    ownerUid: uid,
    courseCount: documents.length,
    sourceFileName: '修課紀錄',
    sourcePageCount: Number.isInteger(recordBook.sourcePageCount) ? recordBook.sourcePageCount : null,
    updatedAt: String(recordBook.updatedAt ?? new Date().toISOString()),
  };
  await sdk.setDoc(bookRef, metadata);
  return { ...recordBook, ...metadata, courses: records };
}

async function deleteCloudPersonalData(uid) {
  const { db, sdk, bookRef, programsRef, coursesRef, preferencesCollectionRef } = await cloudUserRefs(uid);
  const marker = {
    schemaVersion: 1,
    ownerUid: uid,
    courseCount: 0,
    sourceFileName: DELETION_MARKER,
    sourcePageCount: null,
    updatedAt: new Date().toISOString(),
  };
  // Keep a small cloud marker so a different device cannot migrate its stale
  // local copy back into Firestore after this deletion.
  await sdk.setDoc(bookRef, marker);
  const [programs, courses, preferences] = await Promise.all([
    sdk.getDocs(programsRef), sdk.getDocs(coursesRef), sdk.getDocs(preferencesCollectionRef),
  ]);
  const refs = [
    userDoc(sdk, db, uid, 'profile', 'current'),
    ...programs.docs.map((snapshot) => snapshot.ref),
    ...courses.docs.map((snapshot) => snapshot.ref),
    ...preferences.docs.map((snapshot) => snapshot.ref),
  ];
  await Promise.all(refs.map((ref) => sdk.deleteDoc(ref)));
  return marker;
}

async function retryPendingDelete(uid) {
  if (!readJson(pendingDeleteKey(uid), null)) return '';
  try {
    await deleteCloudPersonalData(uid);
    localStorage.removeItem(pendingDeleteKey(uid));
    return '';
  } catch (error) {
    return cloudDeleteErrorMessage(error, '雲端個人資料刪除待確認。');
  }
}

export const demoRepository = {
  async load(uid) {
    let local = readJson(localDataKey(uid), null) ?? { profile: null, records: [], plannerPreferences: {} };
    if (cloudRecordsConfigured() && readJson(pendingDeleteKey(uid), null)) {
      const deleteError = await retryPendingDelete(uid);
      if (deleteError) return { profile: null, records: [], recordBook: null, plannerPreferences: {}, cloudConfigured: true, cloudDataError: `本機資料已刪除；雲端刪除待確認：${deleteError}` };
    }
    const localRecords = Array.isArray(local.records) ? local.records : [];
    if (!cloudRecordsConfigured()) return { ...local, records: localRecords, cloudConfigured: false };
    try {
      const cloud = await loadCloudUserData(uid);
      const hasDeletionMarker = cloud.book?.sourceFileName === DELETION_MARKER;
      if (hasDeletionMarker && (local.cloudDeletionMarker !== cloud.book.updatedAt || !local.cloudDeletionReactivation)) {
        // Clear only this browser's cached personal data. A fresh edit made
        // after loading the marker is allowed to sync normally.
        local = {
          profile: null,
          records: [],
          recordBook: null,
          plannerPreferences: {},
          cloudDeletionMarker: cloud.book.updatedAt,
          cloudDeletionReactivation: false,
        };
      }
      let profile = cloud.profile ?? null;
      let plannerPreferences = {};
      let cloudDataError = '';
      if (!cloud.profile && local.profileSyncPending && local.profile) {
        await saveCloudProfile(uid, local.profile, cloud);
        profile = local.profile;
      }

      if (cloud.preferences) {
        plannerPreferences[CURRENT_TERM] = cloud.preferences;
      } else if (local.plannerPreferencesSyncPending) {
        for (const [term, preferences] of Object.entries(local.plannerPreferences ?? {})) {
          await saveCloudPreferences(uid, term, preferences, cloud);
        }
        plannerPreferences = { ...(local.plannerPreferences ?? {}) };
      }

      let records;
      let recordBook;
      const legacyCloudCourses = Array.isArray(cloud.book?.courses) ? cloud.book.courses : [];
      const hasCloudRecords = cloud.courses.length > 0 || legacyCloudCourses.length > 0 || (cloud.book && !hasDeletionMarker);
      if (shouldSyncLocalRecordBook(local, cloud, hasCloudRecords)) {
        recordBook = await writeCloudRecordBook(uid, local.recordBook, cloud);
        records = recordBook.courses ?? localRecords;
      } else {
        records = cloud.courses.length ? cloud.courses : legacyCloudCourses;
        recordBook = cloud.book && !hasDeletionMarker ? { ...cloud.book, courses: records } : null;
      }
      const data = {
        ...local,
        profile,
        records,
        recordBook,
        plannerPreferences,
        profileSyncPending: false,
        plannerPreferencesSyncPending: false,
        cloudSyncPending: false,
      };
      saveLocal(uid, data);
      return { ...data, cloudConfigured: true, cloudDataError, cloudSyncPending: false };
    } catch (error) {
      return {
        profile: null, records: [], recordBook: null, plannerPreferences: {}, cloudConfigured: true,
        cloudDataError: `雲端資料載入失敗，未顯示本機副本：${error?.message || '請檢查網路或 Firebase 設定。'}`,
      };
    }
  },
  async saveProfile(uid, profile) {
    const data = readJson(localDataKey(uid), null) ?? { profile: null, records: [], plannerPreferences: {} };
    const next = { ...data, profile, updatedAt: new Date().toISOString(), profileSyncPending: cloudRecordsConfigured(), ...(data.cloudDeletionMarker ? { cloudDeletionReactivation: true } : {}) };
    saveLocal(uid, next);
    if (!cloudRecordsConfigured()) return { ...next, cloudError: '' };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ...next, cloudError: '目前離線，個人資料已儲存在此瀏覽器；恢復連線後會再同步。' };
    try {
      await saveCloudProfile(uid, profile);
      const saved = { ...next, profileSyncPending: false };
      saveLocal(uid, saved);
      return { ...saved, cloudError: '' };
    } catch (error) {
      return { ...next, cloudError: cloudErrorMessage(error, '個人資料已儲存在此瀏覽器；雲端同步待確認。') };
    }
  },
  async saveRecords(uid, records, metadata = {}) {
    const data = readJson(localDataKey(uid), null) ?? { profile: null, records: [], plannerPreferences: {} };
    const previousUpdatedAt = Date.parse(data.recordBook?.updatedAt ?? '') || 0;
    const recordBook = {
      schemaVersion: 1,
      ownerUid: uid,
      sourceFileName: metadata.sourceFileName ?? '',
      sourcePageCount: metadata.sourcePageCount ?? null,
      courses: records,
      updatedAt: new Date(Math.max(Date.now(), previousUpdatedAt + 1)).toISOString(),
    };
    const syncToCloud = cloudRecordsConfigured();
    saveLocal(uid, { ...data, records, recordBook, cloudSyncPending: syncToCloud, ...(data.cloudDeletionMarker ? { cloudDeletionReactivation: true } : {}) });
    return { ...recordBook, cloudSyncPending: syncToCloud };
  },
  async syncRecords(uid, recordBook) {
    if (!cloudRecordsConfigured()) return { synced: false, cloudError: '' };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { synced: false, cloudError: '目前離線，修課紀錄已儲存在此瀏覽器；恢復連線後會再同步。' };
    }
    try {
      const syncedBook = await writeCloudRecordBook(uid, recordBook);
      const data = readJson(localDataKey(uid), null) ?? { profile: null, records: [], plannerPreferences: {} };
      if (data.recordBook?.updatedAt === recordBook.updatedAt) saveLocal(uid, { ...data, recordBook: syncedBook, cloudSyncPending: false, cloudDeletionMarker: undefined, cloudDeletionReactivation: undefined });
      return { synced: true, cloudError: '' };
    } catch (error) {
      return { synced: false, cloudError: cloudErrorMessage(error, '雲端同步失敗，資料已保存在此瀏覽器。') };
    }
  },
  async syncPendingUserData(uid) {
    if (!cloudRecordsConfigured()) return { synced: false, cloudError: '' };
    const data = readJson(localDataKey(uid), null);
    if (!data) return { synced: true, cloudError: '' };
    try {
      if (data.profileSyncPending && data.profile) await saveCloudProfile(uid, data.profile);
      if (data.plannerPreferencesSyncPending) {
        for (const [term, preferences] of Object.entries(data.plannerPreferences ?? {})) await saveCloudPreferences(uid, term, preferences);
      }
      saveLocal(uid, { ...data, profileSyncPending: false, plannerPreferencesSyncPending: false });
      return { synced: true, cloudError: '' };
    } catch (error) {
      return { synced: false, cloudError: cloudErrorMessage(error, '個人資料或排課偏好雲端同步失敗；本機資料仍保留。') };
    }
  },
  async savePlannerPreferences(uid, term, preferences) {
    const data = readJson(localDataKey(uid), null) ?? { profile: null, records: [], plannerPreferences: {} };
    const next = {
      ...data,
      plannerPreferences: { ...(data.plannerPreferences ?? {}), [term]: preferences },
      updatedAt: new Date().toISOString(),
      plannerPreferencesSyncPending: cloudRecordsConfigured(),
      ...(data.cloudDeletionMarker ? { cloudDeletionReactivation: true } : {}),
    };
    saveLocal(uid, next);
    if (!cloudRecordsConfigured()) return { ...next, cloudError: '' };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ...next, cloudError: '目前離線，排課偏好已儲存在此瀏覽器；恢復連線後會再同步。' };
    try {
      await saveCloudPreferences(uid, term, preferences);
      const saved = { ...next, plannerPreferencesSyncPending: false };
      saveLocal(uid, saved);
      return { ...saved, cloudError: '' };
    } catch (error) {
      return { ...next, cloudError: cloudErrorMessage(error, '排課偏好已儲存在此瀏覽器；雲端同步待確認。') };
    }
  },
  async deletePersonalData(uid) {
    localStorage.removeItem(localDataKey(uid));
    if (!cloudRecordsConfigured()) return { cloudDeleted: true, cloudError: '' };
    localStorage.setItem(pendingDeleteKey(uid), JSON.stringify(new Date().toISOString()));
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { cloudDeleted: false, cloudError: '目前離線，雲端個人資料刪除待確認；恢復連線並重新登入後會重試。' };
    }
    try {
      const marker = await Promise.race([
        deleteCloudPersonalData(uid),
        new Promise((_, reject) => setTimeout(() => reject(new Error('雲端回應逾時')), 8000)),
      ]);
      localStorage.removeItem(pendingDeleteKey(uid));
      saveLocal(uid, { profile: null, records: [], recordBook: null, plannerPreferences: {}, cloudDeletionMarker: marker.updatedAt, cloudDeletionReactivation: false });
      return { cloudDeleted: true, cloudError: '' };
    } catch (error) {
      return { cloudDeleted: false, cloudError: `${cloudDeleteErrorMessage(error, '雲端個人資料刪除失敗。')}恢復連線並重新登入後會重試。` };
    }
  },
};
