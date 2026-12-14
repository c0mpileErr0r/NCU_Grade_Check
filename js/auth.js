import { cloudRecordsConfigured, firebaseAuth } from './firebase-client.js';

const AUTH_KEY = 'ncu-audit-demo-auth-v1';

function readSession() {
  try { return JSON.parse(localStorage.getItem(AUTH_KEY) || 'null'); } catch { return null; }
}

// Replace this adapter with Firebase Authentication GoogleProvider methods when configured.
export const authService = {
  currentUser: () => readSession(),
  async restoreSession() {
    if (!cloudRecordsConfigured()) return readSession();
    const { auth } = await firebaseAuth();
    if (auth.authStateReady) await auth.authStateReady();
    const user = auth.currentUser;
    return user ? { uid: user.uid, displayName: user.displayName || user.email || '學生', email: user.email, provider: 'google' } : null;
  },
  async signIn() {
    if (cloudRecordsConfigured()) {
      const { auth, sdk } = await firebaseAuth();
      const credential = await sdk.signInWithPopup(auth, new sdk.GoogleAuthProvider());
      const user = credential.user;
      localStorage.removeItem(AUTH_KEY);
      return { uid: user.uid, displayName: user.displayName || user.email || '學生', email: user.email, provider: 'google' };
    }
    const user = { uid: 'demo-student-001', displayName: '示範學生', email: 'student.demo@gmail.com', provider: 'mock-google' };
    localStorage.setItem(AUTH_KEY, JSON.stringify(user));
    return user;
  },
  async signOut() {
    if (cloudRecordsConfigured()) {
      const { auth, sdk } = await firebaseAuth();
      await sdk.signOut(auth);
    }
    localStorage.removeItem(AUTH_KEY);
  },
};
