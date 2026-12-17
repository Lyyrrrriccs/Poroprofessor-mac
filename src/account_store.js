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
          profileCache: parsed.profileCache || {}
        };
      }
    } catch (e) {
      // Fallback to fresh store
    }
    return {
      accounts: [],
      selectedAccountId: null,
      riotApiKey: '',
      profileCache: {}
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
      profileCache: this.data.profileCache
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
    const [rawName, rawTag] = clean.includes('#') ? clean.split('#') : [clean, region.replace(/\d+$/, '') || 'EUW'];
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

  cacheProfile(accountId, profile) {
    this.data.profileCache[accountId] = {
      ...profile,
      cachedAt: Date.now()
    };
    this.save();
  }

  getCachedProfile(accountId) {
    return this.data.profileCache[accountId] || null;
  }
}

module.exports = { AccountStore };
