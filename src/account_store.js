const fs = require('fs');
const path = require('path');

class AccountStore {
  constructor(userDataDir) {
    this.filePath = path.join(userDataDir, 'poromac-accounts.json');
    this.data = this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        return {
          accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
          selectedAccountId: parsed.selectedAccountId || null,
          riotApiKey: parsed.riotApiKey || '',
          profileCache: parsed.profileCache || {},
          matchArchives: parsed.matchArchives || {} // { [accountId]: { [gameId]: matchObj } }
        };
      }
    } catch (e) {
      // Fallback to fresh store
    }
    return {
      accounts: [],
      selectedAccountId: null,
      riotApiKey: '',
      profileCache: {},
      matchArchives: {}
    };
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (e) {
      console.error('Failed to save accounts:', e.message);
    }
  }

  getState() {
    return {
      accounts: this.data.accounts,
      selectedAccountId: this.data.selectedAccountId,
      hasRiotApiKey: Boolean(this.data.riotApiKey),
      archiveCounts: Object.fromEntries(
        Object.entries(this.data.matchArchives).map(([id, map]) => [id, Object.keys(map || {}).length])
      )
    };
  }

  getRiotApiKey() {
    return this.data.riotApiKey || '';
  }

  setRiotApiKey(key) {
    this.data.riotApiKey = (key || '').trim();
    this.save();
    return { ok: true, hasRiotApiKey: Boolean(this.data.riotApiKey) };
  }

  addAccount({ riotId, region = 'EUW1', label = 'Main', puuid = null }) {
    const clean = (riotId || '').trim();
    const [rawName, rawTag] = clean.includes('#')
      ? clean.split('#')
      : [clean, region.replace(/\d+$/, '') || 'EUW'];
    const gameName = (rawName || '').trim();
    const tagLine = (rawTag || 'EUW').trim();

    if (!gameName) {
      throw new Error('Bitte gib eine gültige Riot ID ein (z.B. Name#EUW).');
    }

    const id = `${gameName.toLowerCase()}#${tagLine.toLowerCase()}@${region.toUpperCase()}`;
    const existing = this.data.accounts.find((a) => a.id === id);
    if (existing) {
      existing.label = label || existing.label;
      if (puuid) existing.puuid = puuid;
      this.data.selectedAccountId = existing.id;
      this.save();
      return existing;
    }

    const account = {
      id,
      gameName,
      tagLine,
      riotId: `${gameName}#${tagLine}`,
      region: region.toUpperCase(),
      label: (label || 'Main').trim(),
      puuid: puuid || null,
      addedAt: Date.now()
    };

    this.data.accounts.push(account);
    this.data.selectedAccountId = account.id;
    this.save();
    return account;
  }

  removeAccount(accountId) {
    this.data.accounts = this.data.accounts.filter((a) => a.id !== accountId);
    delete this.data.profileCache[accountId];
    delete this.data.matchArchives[accountId];
    if (this.data.selectedAccountId === accountId) {
      this.data.selectedAccountId = this.data.accounts[0]?.id || null;
    }
    this.save();
    return this.getState();
  }

  selectAccount(accountId) {
    this.data.selectedAccountId = accountId;
    this.save();
    return this.getState();
  }

  updateAccountMeta(accountId, patch) {
    const acc = this.data.accounts.find((a) => a.id === accountId);
    if (acc) {
      Object.assign(acc, patch);
      this.save();
    }
  }

  /**
   * Permanently merges new matches into the account's archive (keyed by gameId)
   * so historical matches across Seasons, Years & Months are never lost!
   */
  mergeMatches(accountId, incomingMatches = []) {
    if (!this.data.matchArchives[accountId]) {
      this.data.matchArchives[accountId] = {};
    }
    const archive = this.data.matchArchives[accountId];
    let addedCount = 0;

    for (const m of incomingMatches) {
      if (!m || !m.gameId) continue;
      const key = String(m.gameId);
      if (!archive[key]) {
        addedCount++;
      }
      archive[key] = { ...archive[key], ...m };
    }

    this.save();
    return {
      addedCount,
      allMatches: this.getArchivedMatches(accountId)
    };
  }

  getArchivedMatches(accountId) {
    const archive = this.data.matchArchives[accountId] || {};
    return Object.values(archive).sort((a, b) => (b.gameCreation || 0) - (a.gameCreation || 0));
  }

  cacheProfile(accountId, profile) {
    this.data.profileCache[accountId] = {
      ...profile,
      cachedAt: Date.now()
    };
    this.save();
  }

  getCachedProfile(accountId) {
    const cached = this.data.profileCache[accountId] || null;
    if (!cached) return null;
    const archived = this.getArchivedMatches(accountId);
    if (archived.length > (cached.matches?.length || 0)) {
      return { ...cached, matches: archived };
    }
    return cached;
  }
}

module.exports = { AccountStore };
