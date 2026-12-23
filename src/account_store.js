const fs = require('fs');
const path = require('path');
const stackTracker = require('./stack_tracker');
const analyticsEngine = require('./analytics_engine');

const DEFAULT_SETTINGS = {
  hotkeys: {
    toggleOverlay: 'CommandOrControl+Shift+O',
    openHub: 'CommandOrControl+Shift+P',
    toggleClickThrough: 'CommandOrControl+Shift+L',
    nextMonitor: 'CommandOrControl+Shift+M',
    toggleSecondScreen: 'CommandOrControl+Shift+2',
    toggleSummonerPad: 'CommandOrControl+Shift+S'
  },
  autoAcceptQueue: false,
  autoOpenPostGame: true,
  autoImportRunes: false,
  autoChampSelectAi: true,
  autoOpenSecondScreen: true,
  autoOpenSummonerPad: true,
  autoCopySpellCallout: true,
  wardBaseSound: true,
  launchAtLogin: false,
  lolalyticsElo: 'emerald_plus',
  lolalyticsRegion: 'all',
  language: 'de',
  hud: {
    opacity: 0.92,
    scale: 1.0,
    summonerScale: 1.0,
    summonerPadBounds: null,
    showJungle: true,
    showPersonal: true,
    showBuildAdvisor: true,
    showLiveTeams: true,
    showStackPace: true,
    showEnemySummoners: true,
    showWardBaseNotifier: true,
    autoPingOcr: true,
    oledPixelShift: true,
    positions: {}
  }
};

function mergeSettings(base = DEFAULT_SETTINGS, patch = {}) {
  const b = base && typeof base === 'object' ? base : DEFAULT_SETTINGS;
  const p = patch && typeof patch === 'object' ? patch : {};
  const bHud = b.hud && typeof b.hud === 'object' ? b.hud : DEFAULT_SETTINGS.hud;
  const pHud = p.hud && typeof p.hud === 'object' ? p.hud : {};
  return {
    ...DEFAULT_SETTINGS,
    ...b,
    ...p,
    hotkeys: {
      ...DEFAULT_SETTINGS.hotkeys,
      ...(b.hotkeys && typeof b.hotkeys === 'object' ? b.hotkeys : {}),
      ...(p.hotkeys && typeof p.hotkeys === 'object' ? p.hotkeys : {})
    },
    hud: {
      ...DEFAULT_SETTINGS.hud,
      ...bHud,
      ...pHud,
      positions: {
        ...(bHud.positions && typeof bHud.positions === 'object' ? bHud.positions : {}),
        ...(pHud.positions && typeof pHud.positions === 'object' ? pHud.positions : {})
      }
    }
  };
}

function csvCell(val) {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

const PRESERVED_DEEP_KEYS = [
  'details',
  'minuteFrames',
  'buildOrder',
  'scoreboard',
  'stackSummary',
  'manualStacks',
  'liveSnapshots',
  'matchNote',
  'detailsFetchedAt',
  'skillOrder',
  'runes',
  'spells',
  'trinket',
  'lanePhase',
  'opScore',
  'opRank',
  'opTag',
  'wardAnalysis'
];

function normChampKey(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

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
          aiConfig: parsed.aiConfig && typeof parsed.aiConfig === 'object' ? parsed.aiConfig : {},
          profileCache: parsed.profileCache || {},
          matchArchives: parsed.matchArchives || {}, // { [accountId]: { [gameId]: matchObj } }
          liveTelemetryQueue: Array.isArray(parsed.liveTelemetryQueue) ? parsed.liveTelemetryQueue : [],
          uiPrefs: parsed.uiPrefs && typeof parsed.uiPrefs === 'object' ? parsed.uiPrefs : {},
          lpHistory: parsed.lpHistory && typeof parsed.lpHistory === 'object' ? parsed.lpHistory : {},
          customItemSets: Array.isArray(parsed.customItemSets) ? parsed.customItemSets : [],
          customRunePages: Array.isArray(parsed.customRunePages) ? parsed.customRunePages : [],
          settings: mergeSettings(DEFAULT_SETTINGS, parsed.settings || {})
        };
      }
    } catch (e) {
      // Fallback to fresh store
    }
    return {
      accounts: [],
      selectedAccountId: null,
      riotApiKey: '',
      aiConfig: {},
      profileCache: {},
      matchArchives: {},
      liveTelemetryQueue: [],
      uiPrefs: {},
      lpHistory: {},
      customItemSets: [],
      customRunePages: [],
      settings: mergeSettings(DEFAULT_SETTINGS, {})
    };
  }

  save() {
    const payload = JSON.stringify(this.data, null, 2);
    const tmpPath = `${this.filePath}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(tmpPath, payload, 'utf8');
      try {
        fs.renameSync(tmpPath, this.filePath);
      } catch (_renameErr) {
        fs.writeFileSync(this.filePath, payload, 'utf8');
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch (_unlinkErr) {
          // ignore cleanup failure
        }
      }
    } catch (e) {
      console.error('Failed to save accounts:', e.message);
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch (_unlinkErr) {
        // ignore cleanup failure
      }
    }
  }

  getState() {
    return {
      accounts: this.data.accounts,
      selectedAccountId: this.data.selectedAccountId,
      hasRiotApiKey: Boolean(this.data.riotApiKey),
      archiveCounts: Object.fromEntries(
        Object.entries(this.data.matchArchives).map(([id, map]) => [id, Object.keys(map || {}).length])
      ),
      uiPrefs: this.data.uiPrefs || {},
      settings: this.getSettings()
    };
  }

  getSettings() {
    return mergeSettings(DEFAULT_SETTINGS, this.data.settings || {});
  }

  saveSettings(patch = {}) {
    this.data.settings = mergeSettings(this.data.settings || DEFAULT_SETTINGS, patch);
    if (this.data.settings.hud) {
      this.data.settings.hud.opacity = Math.max(0.45, Math.min(1.0, Number(this.data.settings.hud.opacity) || 0.92));
      this.data.settings.hud.scale = Math.max(0.75, Math.min(1.25, Number(this.data.settings.hud.scale) || 1.0));
    }
    this.save();
    return this.getSettings();
  }

  resetHudPositions() {
    this.data.settings = mergeSettings(this.data.settings || DEFAULT_SETTINGS, {});
    this.data.settings.hud.positions = {};
    this.save();
    return this.getSettings();
  }

  recordLpSnapshot(accountId, snapshot) {
    if (!accountId || !snapshot) return [];
    if (!this.data.lpHistory || typeof this.data.lpHistory !== 'object') {
      this.data.lpHistory = {};
    }
    const prev = this.data.lpHistory[accountId] || [];
    const next = analyticsEngine.appendLpSnapshot(prev, snapshot);
    if (next.length !== prev.length) {
      this.data.lpHistory[accountId] = next;
      this.save();
    }
    return next;
  }

  getLpHistory(accountId) {
    if (!accountId || !this.data.lpHistory) return [];
    return Array.isArray(this.data.lpHistory[accountId]) ? this.data.lpHistory[accountId] : [];
  }

  exportArchivePayload() {
    return {
      format: 'poromac-backup-v1',
      exportedAt: Date.now(),
      accounts: this.data.accounts,
      selectedAccountId: this.data.selectedAccountId,
      matchArchives: this.data.matchArchives,
      lpHistory: this.data.lpHistory || {},
      uiPrefs: this.data.uiPrefs || {},
      settings: this.getSettings()
    };
  }

  importArchivePayload(payload) {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Ungültige Backup-Datei (kein JSON-Objekt).');
    }
    let accountsAdded = 0;
    let matchesMerged = 0;

    if (Array.isArray(payload.accounts)) {
      for (const acc of payload.accounts) {
        if (!acc || !acc.id || !acc.riotId) continue;
        const idx = this.data.accounts.findIndex((a) => a.id === acc.id);
        if (idx >= 0) {
          this.data.accounts[idx] = { ...this.data.accounts[idx], ...acc };
        } else {
          this.data.accounts.push(acc);
          accountsAdded++;
        }
      }
      if (!this.data.selectedAccountId && payload.selectedAccountId) {
        this.data.selectedAccountId = payload.selectedAccountId;
      } else if (!this.data.selectedAccountId && this.data.accounts.length > 0) {
        this.data.selectedAccountId = this.data.accounts[0].id;
      }
    }

    if (payload.matchArchives && typeof payload.matchArchives === 'object') {
      for (const [accId, map] of Object.entries(payload.matchArchives)) {
        if (!map || typeof map !== 'object') continue;
        const incoming = Object.values(map).filter((m) => m && m.gameId);
        if (incoming.length > 0) {
          const { addedCount } = this.mergeMatches(accId, incoming);
          matchesMerged += addedCount > 0 ? addedCount : incoming.length;
        }
      }
    }

    if (payload.lpHistory && typeof payload.lpHistory === 'object') {
      if (!this.data.lpHistory) this.data.lpHistory = {};
      for (const [accId, list] of Object.entries(payload.lpHistory)) {
        if (!Array.isArray(list)) continue;
        let current = Array.isArray(this.data.lpHistory[accId]) ? [...this.data.lpHistory[accId]] : [];
        for (const entry of [...list].sort((a, b) => (a.ts || 0) - (b.ts || 0))) {
          current = analyticsEngine.appendLpSnapshot(current, entry);
        }
        this.data.lpHistory[accId] = current;
      }
    }

    if (payload.uiPrefs && typeof payload.uiPrefs === 'object') {
      this.data.uiPrefs = { ...(this.data.uiPrefs || {}), ...payload.uiPrefs };
    }
    if (payload.settings && typeof payload.settings === 'object') {
      this.data.settings = mergeSettings(this.data.settings || DEFAULT_SETTINGS, payload.settings);
    }

    this.save();
    const totalMatches = Object.values(this.data.matchArchives || {}).reduce(
      (sum, map) => sum + Object.keys(map || {}).length,
      0
    );
    return { accountsAdded, matchesMerged, totalMatches };
  }

  exportMatchesCsv(accountId) {
    const matches = this.getArchivedMatches(accountId);
    const header = [
      'GameID',
      'Date',
      'Queue',
      'Season',
      'Role',
      'Champion',
      'Result',
      'DurationSec',
      'Kills',
      'Deaths',
      'Assists',
      'KDA',
      'CS',
      'CSPerMin',
      'Damage',
      'Gold',
      'VisionScore',
      'Stacks10m',
      'Stacks15m',
      'Stacks20m',
      'StacksEnd',
      'Note'
    ];
    const rows = [header.join(',')];
    for (const m of matches) {
      const dateIso = m.gameCreation ? new Date(m.gameCreation).toISOString() : '';
      const cps = m.stackSummary?.checkpoints || {};
      rows.push([
        m.gameId,
        dateIso,
        m.queueLabel || m.queueCategory || '',
        m.season || '',
        m.role || '',
        m.championName || '',
        m.win ? 'WIN' : 'LOSS',
        m.gameDuration || 0,
        m.kills || 0,
        m.deaths || 0,
        m.assists || 0,
        m.kdaRatio || 0,
        m.cs || 0,
        m.csPerMin || 0,
        m.damageDealt || 0,
        m.goldEarned || 0,
        m.visionScore || 0,
        cps['10']?.stacks ?? '',
        cps['15']?.stacks ?? '',
        cps['20']?.stacks ?? '',
        cps.end?.stacks ?? '',
        m.matchNote || ''
      ].map(csvCell).join(','));
    }
    return rows.join('\n');
  }

  saveUiPrefs(patch = {}) {
    if (patch && typeof patch === 'object') {
      this.data.uiPrefs = { ...(this.data.uiPrefs || {}), ...patch };
      this.save();
    }
    return this.data.uiPrefs || {};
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
    if (this.data.lpHistory) delete this.data.lpHistory[accountId];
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
   * so historical matches across Seasons, Years & Months AND all saved deep stats /
   * manual stack checkpoints / live telemetry snapshots are never lost!
   */
  mergeMatches(accountId, incomingMatches = []) {
    if (!this.data.matchArchives[accountId]) {
      this.data.matchArchives[accountId] = {};
    }
    const archive = this.data.matchArchives[accountId];
    let addedCount = 0;

    const queue = Array.isArray(this.data.liveTelemetryQueue) ? this.data.liveTelemetryQueue : [];
    const consumedSessionIds = new Set();

    for (const m of incomingMatches) {
      if (!m || !m.gameId) continue;
      const key = String(m.gameId);
      const existing = archive[key];
      if (!existing) {
        addedCount++;
      }

      const merged = { ...(existing || {}), ...m };
      if (existing) {
        for (const deepKey of PRESERVED_DEEP_KEYS) {
          if (existing[deepKey] !== undefined && (m[deepKey] === undefined || m[deepKey] === null)) {
            merged[deepKey] = existing[deepKey];
          }
        }
      }

      // Attach any recorded Live-API telemetry snapshots matching champion & timeframe
      if (!merged.liveSnapshots && queue.length > 0 && merged.championName && merged.gameCreation) {
        const mChamp = normChampKey(merged.championName);
        const matchTime = Number(merged.gameCreation) || 0;
        const hit = queue.find((sess) => {
          if (!sess || consumedSessionIds.has(sess.sessionId)) return false;
          if (normChampKey(sess.championName) !== mChamp) return false;
          const diffMs = Math.abs(matchTime - (Number(sess.startedAt) || 0));
          return diffMs <= 90 * 60 * 1000;
        });
        if (hit && Array.isArray(hit.snapshots) && hit.snapshots.length > 0) {
          merged.liveSnapshots = hit.snapshots;
          consumedSessionIds.add(hit.sessionId);
        }
      }

      // Keep compact stackSummary up to date for Stack Champions
      if (stackTracker.isStackChampion(merged.championName)) {
        merged.isStackChampion = true;
        if (!merged.stackSummary || merged.manualStacks || merged.liveSnapshots) {
          merged.stackSummary = stackTracker.computeStackTimeline({
            championName: merged.championName,
            minuteFrames: merged.minuteFrames || [],
            liveSnapshots: merged.liveSnapshots || [],
            manualCheckpoints: merged.manualStacks || {},
            durationSec: merged.gameDuration || 0,
            fallbackStats: merged
          });
        }
      }

      archive[key] = merged;
    }

    if (consumedSessionIds.size > 0) {
      this.data.liveTelemetryQueue = queue.filter((s) => s && !consumedSessionIds.has(s.sessionId));
    }

    this.save();
    return {
      addedCount,
      allMatches: this.getArchivedMatches(accountId)
    };
  }

  getArchivedMatch(accountId, gameId) {
    const archive = this.data.matchArchives[accountId] || {};
    return archive[String(gameId)] || null;
  }

  saveMatchDetails(accountId, gameId, detailsPayload = {}) {
    if (!this.data.matchArchives[accountId]) {
      this.data.matchArchives[accountId] = {};
    }
    const key = String(gameId);
    const prev = this.data.matchArchives[accountId][key] || { gameId };
    const updated = {
      ...prev,
      role: detailsPayload.role && detailsPayload.role !== 'OTHER' ? detailsPayload.role : prev.role,
      details: detailsPayload.details || prev.details || null,
      minuteFrames: Array.isArray(detailsPayload.minuteFrames) ? detailsPayload.minuteFrames : (prev.minuteFrames || []),
      buildOrder: Array.isArray(detailsPayload.buildOrder) ? detailsPayload.buildOrder : (prev.buildOrder || []),
      scoreboard: detailsPayload.scoreboard || prev.scoreboard || null,
      skillOrder: detailsPayload.skillOrder || prev.skillOrder || null,
      runes: detailsPayload.runes || prev.runes || null,
      spells: Array.isArray(detailsPayload.spells) ? detailsPayload.spells : (prev.spells || null),
      trinket: detailsPayload.trinket !== undefined ? detailsPayload.trinket : (prev.trinket || null),
      lanePhase: detailsPayload.lanePhase || prev.lanePhase || null,
      opScore: detailsPayload.opScore !== undefined ? detailsPayload.opScore : (prev.opScore ?? null),
      opRank: detailsPayload.opRank !== undefined ? detailsPayload.opRank : (prev.opRank ?? null),
      opTag: detailsPayload.opTag !== undefined ? detailsPayload.opTag : (prev.opTag ?? null),
      wardAnalysis: detailsPayload.wardAnalysis !== undefined ? detailsPayload.wardAnalysis : (prev.wardAnalysis || null),
      detailsFetchedAt: detailsPayload.detailsFetchedAt || Date.now()
    };

    if (stackTracker.isStackChampion(updated.championName)) {
      updated.isStackChampion = true;
      updated.stackSummary = stackTracker.computeStackTimeline({
        championName: updated.championName,
        minuteFrames: updated.minuteFrames || [],
        liveSnapshots: updated.liveSnapshots || [],
        manualCheckpoints: updated.manualStacks || {},
        durationSec: updated.gameDuration || 0,
        fallbackStats: updated
      });
    } else if (detailsPayload.stackSummary !== undefined) {
      updated.stackSummary = detailsPayload.stackSummary;
    }

    this.data.matchArchives[accountId][key] = updated;
    this._syncMatchIntoProfileCache(accountId, updated);
    this.save();
    return updated;
  }

  saveMatchStackCheckpoints(accountId, gameId, { manualStacks, matchNote } = {}) {
    if (!this.data.matchArchives[accountId]) {
      this.data.matchArchives[accountId] = {};
    }
    const key = String(gameId);
    const prev = this.data.matchArchives[accountId][key];
    if (!prev) {
      throw new Error(`Match ${gameId} nicht im Archiv gefunden.`);
    }

    const updated = { ...prev };
    if (manualStacks !== undefined) {
      updated.manualStacks = stackTracker.normalizeManualCheckpoints(manualStacks);
    }
    if (typeof matchNote === 'string') {
      updated.matchNote = matchNote.slice(0, 300);
    }

    if (stackTracker.isStackChampion(updated.championName)) {
      updated.isStackChampion = true;
      updated.stackSummary = stackTracker.computeStackTimeline({
        championName: updated.championName,
        minuteFrames: updated.minuteFrames || [],
        liveSnapshots: updated.liveSnapshots || [],
        manualCheckpoints: updated.manualStacks || {},
        durationSec: updated.gameDuration || 0,
        fallbackStats: updated
      });
    }

    this.data.matchArchives[accountId][key] = updated;
    this._syncMatchIntoProfileCache(accountId, updated);
    this.save();
    return updated;
  }

  recordLiveGameSession(session) {
    if (!session || !session.sessionId || !session.championName) return;
    if (!Array.isArray(this.data.liveTelemetryQueue)) {
      this.data.liveTelemetryQueue = [];
    }
    const idx = this.data.liveTelemetryQueue.findIndex((s) => s && s.sessionId === session.sessionId);
    const clean = {
      sessionId: String(session.sessionId),
      championName: String(session.championName),
      gameMode: String(session.gameMode || 'CLASSIC'),
      startedAt: Number(session.startedAt) || Date.now(),
      snapshots: Array.isArray(session.snapshots) ? session.snapshots.slice(0, 90) : []
    };
    if (idx >= 0) {
      this.data.liveTelemetryQueue[idx] = clean;
    } else {
      this.data.liveTelemetryQueue.push(clean);
      if (this.data.liveTelemetryQueue.length > 15) {
        this.data.liveTelemetryQueue = this.data.liveTelemetryQueue.slice(-15);
      }
    }
    this.save();
  }

  _syncMatchIntoProfileCache(accountId, updatedMatch) {
    const cached = this.data.profileCache[accountId];
    if (!cached || !Array.isArray(cached.matches)) return;
    const idx = cached.matches.findIndex((m) => String(m.gameId) === String(updatedMatch.gameId));
    if (idx >= 0) {
      cached.matches[idx] = updatedMatch;
    }
  }

  getArchivedMatches(accountId) {
    const archive = this.data.matchArchives[accountId] || {};
    return Object.values(archive).sort((a, b) => (b.gameCreation || 0) - (a.gameCreation || 0));
  }

  getMatchesMissingDetails(accountId, limit = 40) {
    return this.getArchivedMatches(accountId)
      .filter((m) => m && m.gameId && !m.detailsFetchedAt)
      .slice(0, Math.max(0, Number(limit) || 40));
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

  getAiConfig() {
    const merged = {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      geminiApiKey: '',
      openaiApiKey: '',
      ollamaUrl: 'http://127.0.0.1:11434',
      ...(this.data.aiConfig || {})
    };
    if (merged.provider === 'gemini' && (!merged.model || merged.model === 'gemini-2.5-flash')) {
      merged.model = 'gemini-3.5-flash-lite';
    }
    return merged;
  }

  getPublicAiConfig() {
    const cfg = this.getAiConfig();
    return {
      provider: cfg.provider,
      model: cfg.model,
      ollamaUrl: cfg.ollamaUrl,
      hasGeminiKey: Boolean(cfg.geminiApiKey),
      hasOpenaiKey: Boolean(cfg.openaiApiKey)
    };
  }

  setAiConfig(patch = {}) {
    const cur = this.getAiConfig();
    const next = {
      ...cur,
      provider: ['gemini', 'openai', 'ollama'].includes(patch.provider) ? patch.provider : cur.provider,
      model: patch.model !== undefined ? String(patch.model).trim() : cur.model,
      ollamaUrl: patch.ollamaUrl !== undefined ? String(patch.ollamaUrl).trim() : cur.ollamaUrl
    };
    if (patch.geminiApiKey && String(patch.geminiApiKey).trim()) {
      next.geminiApiKey = String(patch.geminiApiKey).trim();
    }
    if (patch.openaiApiKey && String(patch.openaiApiKey).trim()) {
      next.openaiApiKey = String(patch.openaiApiKey).trim();
    }
    this.data.aiConfig = next;
    this.save();
    return { ok: true, config: this.getPublicAiConfig() };
  }

  getCustomItemSets() {
    const sets = Array.isArray(this.data.customItemSets) ? this.data.customItemSets : [];
    return [...sets]
      .map((s) => JSON.parse(JSON.stringify(s)))
      .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  }

  saveCustomItemSet(rawSet = {}) {
    if (!Array.isArray(this.data.customItemSets)) {
      this.data.customItemSets = [];
    }
    const id = rawSet.id ? String(rawSet.id).trim() : `set_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const title = String(rawSet.title || 'Neues Item-Set').trim().slice(0, 60) || 'Neues Item-Set';
    const championName = String(rawSet.championName || '').trim();
    const championId = Number(rawSet.championId) > 0 ? Number(rawSet.championId) : null;
    const lane = String(rawSet.lane || '').trim();
    const useInBuildAdvisor = Boolean(rawSet.useInBuildAdvisor);
    const blocksRaw = Array.isArray(rawSet.blocks) ? rawSet.blocks : [];
    const blocks = blocksRaw.map((b, idx) => ({
      title: String(b?.title || `Block ${idx + 1}`).trim().slice(0, 50) || `Block ${idx + 1}`,
      items: Array.isArray(b?.items)
        ? b.items.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)
        : []
    }));
    const entry = {
      id,
      title,
      championName,
      championId,
      lane,
      useInBuildAdvisor,
      updatedAt: Date.now(),
      blocks: blocks.length ? blocks : [{ title: 'Core Build', items: [] }]
    };

    const champKey = championName.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (useInBuildAdvisor && champKey) {
      for (const s of this.data.customItemSets) {
        if (!s || s.id === id) continue;
        const otherKey = String(s.championName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        if (otherKey === champKey && s.useInBuildAdvisor) {
          s.useInBuildAdvisor = false;
        }
      }
    }

    const existingIdx = this.data.customItemSets.findIndex((s) => s && s.id === id);
    if (existingIdx >= 0) {
      this.data.customItemSets[existingIdx] = entry;
    } else {
      this.data.customItemSets.push(entry);
    }
    this.save();
    return JSON.parse(JSON.stringify(entry));
  }

  deleteCustomItemSet(setId) {
    if (!Array.isArray(this.data.customItemSets)) {
      this.data.customItemSets = [];
    }
    const target = String(setId || '');
    this.data.customItemSets = this.data.customItemSets.filter((s) => s && String(s.id) !== target);
    this.save();
    return this.getCustomItemSets();
  }

  getActiveAdvisorBuildForChampion(championName) {
    const targetKey = String(championName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!targetKey) return null;
    const sets = Array.isArray(this.data.customItemSets) ? this.data.customItemSets : [];
    const match = sets.find((s) => {
      if (!s || !s.useInBuildAdvisor) return false;
      const key = String(s.championName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      return key === targetKey;
    });
    if (!match) return null;

    const bootIds = new Set([3006, 3009, 3020, 3047, 3111, 3158, 3170, 3171, 3172, 3173, 3174, 3175, 3176]);
    let bootsId = null;
    const coreIds = [];
    const seen = new Set();
    for (const blk of Array.isArray(match.blocks) ? match.blocks : []) {
      for (const rawId of Array.isArray(blk?.items) ? blk.items : []) {
        const id = Number(rawId);
        if (!Number.isFinite(id) || id <= 0) continue;
        if (bootIds.has(id)) {
          if (!bootsId) bootsId = id;
          continue;
        }
        if (id >= 3850 && id <= 3877) continue;
        if (id === 2003 || id === 2055 || id === 3340 || id === 3363 || id === 3364) continue;
        if (!seen.has(id)) {
          seen.add(id);
          coreIds.push(id);
        }
      }
    }
    if (!bootsId && coreIds.length === 0) return null;
    return {
      source: 'custom',
      title: match.title,
      championName: match.championName,
      bootsId,
      coreIds: coreIds.slice(0, 5)
    };
  }

  getCustomRunePages() {
    const pages = Array.isArray(this.data.customRunePages) ? this.data.customRunePages : [];
    return [...pages]
      .map((p) => JSON.parse(JSON.stringify(p)))
      .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  }

  saveCustomRunePage(rawPage = {}) {
    if (!Array.isArray(this.data.customRunePages)) {
      this.data.customRunePages = [];
    }
    const id = rawPage.id ? String(rawPage.id).trim() : `rune_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const title = String(rawPage.title || 'Neue Runen-Seite').trim().slice(0, 40) || 'Neue Runen-Seite';
    const championName = String(rawPage.championName || '').trim();
    const championId = Number(rawPage.championId) > 0 ? Number(rawPage.championId) : null;
    const primaryStyleId = Number(rawPage.primaryStyleId) || 8000;
    const subStyleId = Number(rawPage.subStyleId) || 8300;
    const selectedPerkIds = Array.isArray(rawPage.selectedPerkIds)
      ? rawPage.selectedPerkIds.slice(0, 9).map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)
      : [];
    const entry = {
      id,
      title,
      championName,
      championId,
      primaryStyleId,
      subStyleId,
      selectedPerkIds,
      updatedAt: Date.now()
    };
    const existingIdx = this.data.customRunePages.findIndex((p) => p && p.id === id);
    if (existingIdx >= 0) {
      this.data.customRunePages[existingIdx] = entry;
    } else {
      this.data.customRunePages.push(entry);
    }
    this.save();
    return JSON.parse(JSON.stringify(entry));
  }

  deleteCustomRunePage(pageId) {
    if (!Array.isArray(this.data.customRunePages)) {
      this.data.customRunePages = [];
    }
    const target = String(pageId || '');
    this.data.customRunePages = this.data.customRunePages.filter((p) => p && String(p.id) !== target);
    this.save();
    return this.getCustomRunePages();
  }
}

module.exports = { AccountStore, DEFAULT_SETTINGS };
