const PREFIX = 'ncu-audit-demo-v1';

function readJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; }
  catch { return fallback; }
}

// The UI depends on this repository contract. Firebase can replace these methods without changing pages or calculations.
export const demoRepository = {
  async load(uid) {
    const data = readJson(`${PREFIX}:${uid}`, null);
    return data ?? { profile: null, records: [], plannerPreferences: {} };
  },
  async saveProfile(uid, profile) {
    const data = await this.load(uid);
    data.profile = profile;
    data.updatedAt = new Date().toISOString();
    localStorage.setItem(`${PREFIX}:${uid}`, JSON.stringify(data));
    return data;
  },
  async saveRecords(uid, records) {
    const data = await this.load(uid);
    data.records = records;
    data.updatedAt = new Date().toISOString();
    localStorage.setItem(`${PREFIX}:${uid}`, JSON.stringify(data));
    return data;
  },
  async savePlannerPreferences(uid, term, preferences) {
    const data = await this.load(uid);
    data.plannerPreferences = { ...data.plannerPreferences, [term]: preferences };
    data.updatedAt = new Date().toISOString();
    localStorage.setItem(`${PREFIX}:${uid}`, JSON.stringify(data));
    return data;
  },
  async deletePersonalData(uid) {
    localStorage.removeItem(`${PREFIX}:${uid}`);
  },
};
