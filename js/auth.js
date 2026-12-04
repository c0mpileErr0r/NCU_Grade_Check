const AUTH_KEY = 'ncu-audit-demo-auth-v1';

function readSession() {
  try { return JSON.parse(localStorage.getItem(AUTH_KEY) || 'null'); } catch { return null; }
}

// Replace this adapter with Firebase Authentication GoogleProvider methods when configured.
export const authService = {
  currentUser: () => readSession(),
  async signIn() {
    const user = { uid: 'demo-student-001', displayName: '示範學生', email: 'student.demo@gmail.com', provider: 'mock-google' };
    localStorage.setItem(AUTH_KEY, JSON.stringify(user));
    return user;
  },
  async signOut() { localStorage.removeItem(AUTH_KEY); },
};
