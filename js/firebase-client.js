const FIREBASE_VERSION = '11.0.2';
let appPromise;
let authPromise;
let firestorePromise;

export function firebaseConfig() {
  const config = globalThis.NCU_FIREBASE_CONFIG;
  if (!config || !config.apiKey || !config.authDomain || !config.projectId || !config.appId) return null;
  return config;
}

export function cloudRecordsConfigured() { return Boolean(firebaseConfig()); }

async function firebaseApp() {
  const config = firebaseConfig();
  if (!config) throw new Error('雲端紀錄尚未設定 Firebase，請先依 README 設定 Firebase 專案。');
  appPromise ??= import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`)
    .then(({ getApps, initializeApp }) => getApps()[0] ?? initializeApp(config));
  return appPromise;
}

export async function firebaseAuth() {
  authPromise ??= firebaseApp().then(async (app) => {
    const sdk = await import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-auth.js`);
    return { auth: sdk.getAuth(app), sdk };
  });
  return authPromise;
}

export async function firestore() {
  firestorePromise ??= firebaseApp().then(async (app) => {
    const sdk = await import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-firestore.js`);
    return { db: sdk.getFirestore(app), sdk };
  });
  return firestorePromise;
}
