/**
 * PoroMac Lolalytics Live Build & Runes Client
 * Zero external dependencies — parses Lolalytics' public SSR Qwik JSON payload
 * with caching, timeout protection, and graceful fallback to local builds.
 */

const https = require('https');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const AUTO_SYNC_INTERVAL_MS = 12 * 60 * 60 * 1000; // 12 hours
const FAILURE_RETRY_MS = 60 * 1000; // 1 minute backoff after fetch error
const FETCH_TIMEOUT_MS = 6500;
const DEFAULT_ELO_TIER = 'emerald_plus';
const VALID_ELO_TIERS = new Set([
  'all', 'iron', 'bronze', 'silver', 'gold', 'platinum', 'emerald', 'diamond',
  'gold_plus', 'platinum_plus', 'emerald_plus', 'diamond_plus', 'master_plus'
]);

function normalizeEloTier(eloTier) {
  const k = String(eloTier || '').trim().toLowerCase();
  return VALID_ELO_TIERS.has(k) ? k : DEFAULT_ELO_TIER;
}

const DEFAULT_REGION = 'all';
const VALID_REGIONS = new Set([
  'all', 'euw', 'eune', 'na', 'kr', 'br', 'lan', 'las', 'oce', 'jp', 'tr', 'ru', 'vn', 'tw'
]);

function normalizeRegion(region) {
  const k = String(region || '').trim().toLowerCase();
  return VALID_REGIONS.has(k) ? k : DEFAULT_REGION;
}

const SPECIAL_CHAMP_SLUGS = {
  monkeyking: 'wukong',
  nunuwillump: 'nunu',
  renataglasc: 'renata',
  drmundo: 'drmundo',
  belveth: 'belveth',
  kaisa: 'kaisa',
  khazix: 'khazix',
  kogmaw: 'kogmaw',
  ksante: 'ksante',
  reksai: 'reksai',
  velkoz: 'velkoz',
  chogath: 'chogath'
};

const LANE_MAP = {
  TOP: 'top',
  JUNGLE: 'jungle',
  MIDDLE: 'middle',
  MID: 'middle',
  BOTTOM: 'bottom',
  ADC: 'bottom',
  BOT: 'bottom',
  UTILITY: 'support',
  SUPPORT: 'support',
  SUP: 'support'
};

const LOLALYTICS_STYLE_MAP = {
  0: 8000, // Precision
  1: 8100, // Domination
  2: 8200, // Sorcery
  3: 8400, // Resolve
  4: 8300  // Inspiration
};

const STYLE_NAMES = {
  8000: 'Precision',
  8100: 'Domination',
  8200: 'Sorcery',
  8300: 'Inspiration',
  8400: 'Resolve'
};

const BOOT_IDS = new Set([
  3006, 3009, 3020, 3047, 3111, 3158,
  3170, 3171, 3172, 3173, 3174, 3175, 3176
]);

function isSupportQuestId(id) {
  return id >= 3850 && id <= 3877;
}

function parseItemStatList(rawList, limit = 8) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const row of rawList) {
    if (!Array.isArray(row) || row.length < 4) continue;
    const id = Number(row[0]);
    if (!Number.isFinite(id) || id <= 0 || id === 9999) continue;
    const wr = Number.isFinite(Number(row[1])) ? Number(Number(row[1]).toFixed(2)) : null;
    const pr = Number.isFinite(Number(row[2])) ? Number(Number(row[2]).toFixed(2)) : null;
    const n = Number.isFinite(Number(row[3])) ? Math.round(Number(row[3])) : 0;
    const time = row.length >= 5 && Number.isFinite(Number(row[4])) && Number(row[4]) > 0
      ? Math.round(Number(row[4]))
      : null;
    out.push({ id, wr, pr, n, time });
    if (out.length >= limit) break;
  }
  return out;
}

function parseMatchupStats(rawEnemy, primaryLane = '', totalGames = 0) {
  if (!rawEnemy || typeof rawEnemy !== 'object') return null;
  const lanes = ['top', 'jungle', 'middle', 'bottom', 'support'];
  const minN = Math.min(500, Math.max(80, Math.round((Number(totalGames) || 0) * 0.004)));
  const byLane = {};
  let hasAny = false;

  for (const laneKey of lanes) {
    const rawList = rawEnemy[laneKey];
    if (!Array.isArray(rawList) || rawList.length === 0) continue;

    const rows = [];
    for (const row of rawList) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const id = Number(row[0]);
      if (!Number.isFinite(id) || id <= 0) continue;
      const wr = Number.isFinite(Number(row[1])) ? Number(Number(row[1]).toFixed(2)) : null;
      const d2 = Number.isFinite(Number(row[3])) ? Number(Number(row[3]).toFixed(2)) : null;
      const pr = Number.isFinite(Number(row[4])) ? Number(Number(row[4]).toFixed(2)) : null;
      const n = Number.isFinite(Number(row[5])) ? Math.round(Number(row[5])) : 0;
      if (wr === null || d2 === null) continue;
      rows.push({ id, wr, d2, pr, n });
    }
    if (!rows.length) continue;

    hasAny = true;
    let pool = rows.filter((r) => r.n >= minN);
    if (pool.length < 8) pool = rows.filter((r) => r.n >= 20);
    if (pool.length < 4) pool = rows;

    byLane[laneKey] = {
      weak: [...pool].sort((a, b) => a.d2 - b.d2).slice(0, 12),
      strong: [...pool].sort((a, b) => b.d2 - a.d2).slice(0, 12),
      common: [...rows].sort((a, b) => b.n - a.n).slice(0, 12)
    };
  }

  if (!hasAny) return null;
  const normPrimary = String(primaryLane || '').toLowerCase();
  const defaultLane = byLane[normPrimary] ? normPrimary : (lanes.find((l) => byLane[l]) || 'middle');
  return { defaultLane, byLane };
}

function parseRuneStats(rawRunesObj) {
  const stats = rawRunesObj && typeof rawRunesObj === 'object' ? rawRunesObj.stats : null;
  if (!stats || typeof stats !== 'object') return null;
  const out = {};
  let count = 0;
  for (const [idStr, arr] of Object.entries(stats)) {
    const id = Number(idStr);
    if (!Number.isFinite(id) || id <= 0 || !Array.isArray(arr) || !Array.isArray(arr[0])) continue;
    const pri = arr[0];
    const pr = Number.isFinite(Number(pri[0])) ? Number(Number(pri[0]).toFixed(1)) : null;
    const wr = Number.isFinite(Number(pri[1])) ? Number(Number(pri[1]).toFixed(1)) : null;
    const n = Number.isFinite(Number(pri[2])) ? Math.round(Number(pri[2])) : 0;
    const sec = Array.isArray(arr[1]) && Number(arr[1][2]) > 0 ? arr[1] : null;
    if (n <= 0 && !sec) continue;
    out[String(id)] = {
      pr,
      wr,
      n,
      secPr: sec && Number.isFinite(Number(sec[0])) ? Number(Number(sec[0]).toFixed(1)) : null,
      secWr: sec && Number.isFinite(Number(sec[1])) ? Number(Number(sec[1]).toFixed(1)) : null,
      secN: sec && Number.isFinite(Number(sec[2])) ? Math.round(Number(sec[2])) : 0
    };
    count++;
  }
  return count > 0 ? out : null;
}

function toChampionSlug(championName) {
  const cleaned = String(championName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!cleaned) return '';
  return SPECIAL_CHAMP_SLUGS[cleaned] || cleaned;
}

function toLolalyticsLane(position) {
  const key = String(position || '').trim().toUpperCase();
  return LANE_MAP[key] || '';
}

function buildLolalyticsUrl(championName, position, eloTier = DEFAULT_ELO_TIER, region = DEFAULT_REGION) {
  const slug = toChampionSlug(championName);
  if (!slug) return '';
  const lane = toLolalyticsLane(position);
  const elo = normalizeEloTier(eloTier);
  const reg = normalizeRegion(region);
  const params = [];
  if (lane) params.push(`lane=${lane}`);
  if (elo !== DEFAULT_ELO_TIER) params.push(`tier=${elo}`);
  if (reg !== DEFAULT_REGION) params.push(`region=${reg}`);
  return `https://lolalytics.com/lol/${slug}/build/${params.length ? `?${params.join('&')}` : ''}`;
}

function inferStyleFromPerks(perks = []) {
  // Prefer non-keystone perks (indices 1..end or secondary perks) because special/new keystones may differ
  const candidates = perks.length >= 2 ? perks.slice(1) : perks;
  for (const raw of candidates) {
    const id = Number(raw);
    if (!Number.isFinite(id)) continue;
    if (id === 8410) return 8300; // Approach Velocity is Inspiration
    if ((id >= 8000 && id < 8100) || (id >= 9100 && id < 9200)) return 8000;
    if ((id >= 8100 && id < 8200) || (id >= 9900 && id < 10000)) return 8100;
    if (id >= 8200 && id < 8300) return 8200;
    if (id >= 8300 && id < 8400) return 8300;
    if (id >= 8400 && id < 8500) return 8400;
  }
  return null;
}

function resolveStyleId(lolalyticsPageIndex, perks) {
  const inferred = inferStyleFromPerks(perks);
  if (inferred) return inferred;
  if (lolalyticsPageIndex !== undefined && lolalyticsPageIndex !== null) {
    const mapped = LOLALYTICS_STYLE_MAP[Number(lolalyticsPageIndex)];
    if (mapped) return mapped;
  }
  return 8000;
}

/**
 * Safely parses Lolalytics SSR HTML (<script type="qwik/json">) into structured build & rune data.
 */
function parseLolalyticsHtml(html, { championName = '', position = '', eloTier = DEFAULT_ELO_TIER, region = DEFAULT_REGION } = {}) {
  if (typeof html !== 'string' || !html) return null;
  const match = html.match(/<script type="qwik\/json">([\s\S]*?)<\/script>/);
  if (!match) return null;

  let data;
  try {
    data = JSON.parse(match[1]);
  } catch (_e) {
    return null;
  }

  const objs = Array.isArray(data?.objs) ? data.objs : null;
  if (!objs || objs.length === 0) return null;

  // Safe 1-hop Qwik deref: only dereferences base-36 indices from object/array slots, never re-parses resolved leaves
  const deref = (ref, seen = new Set()) => {
    if (typeof ref !== 'string' || !/^[0-9a-z]+$/.test(ref)) return ref;
    const idx = parseInt(ref, 36);
    if (!Number.isFinite(idx) || idx < 0 || idx >= objs.length || seen.has(idx)) return ref;
    const nextSeen = new Set(seen);
    nextSeen.add(idx);
    return materialize(objs[idx], nextSeen);
  };

  const materialize = (node, seen = new Set()) => {
    if (Array.isArray(node)) {
      return node.map((el) => deref(el, seen));
    }
    if (node && typeof node === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(node)) {
        out[k] = deref(v, seen);
      }
      return out;
    }
    return node;
  };

  const root = objs.find(
    (o) => o && typeof o === 'object' && !Array.isArray(o) && o.summary && o.header && o.runes && o.spells
  );
  if (!root) return null;

  const dictObj = objs.find(
    (o) => o && typeof o === 'object' && !Array.isArray(o) && o.runes && o.items && o.patch
  );
  const runesDict = dictObj ? (deref(dictObj.runes) || {}) : {};

  const header = deref(root.header) || {};
  const summary = deref(root.summary) || {};
  const build = summary.pick || summary.win;
  if (!build || typeof build !== 'object') return null;

  const patch = typeof header.patch === 'string' ? header.patch : String(header.patch || '');
  const lane = typeof header.lane === 'string' ? header.lane : toLolalyticsLane(position);
  const tier = typeof header.tier === 'string' ? header.tier : '';
  const winrate = Number.isFinite(Number(header.wr)) ? Number(Number(header.wr).toFixed(1)) : null;
  const games = Number.isFinite(Number(header.n)) ? Math.round(Number(header.n)) : 0;
  const cid = Number.isFinite(Number(header.cid)) && Number(header.cid) > 0 ? Number(header.cid) : null;
  const pickrate = Number.isFinite(Number(header.pr)) ? Number(Number(header.pr).toFixed(2)) : null;
  const banrate = Number.isFinite(Number(header.br)) ? Number(Number(header.br).toFixed(2)) : null;
  const rank = Number.isFinite(Number(header.rank)) && Number(header.rank) > 0 ? Number(header.rank) : null;
  const rankTotal = Number.isFinite(Number(header.rankTotal)) && Number(header.rankTotal) > 0 ? Number(header.rankTotal) : null;

  let damageSplit = null;
  if (header.damage && typeof header.damage === 'object') {
    const phys = Math.max(0, Number(header.damage.physical) || 0);
    const mag = Math.max(0, Number(header.damage.magic) || 0);
    const tr = Math.max(0, Number(header.damage.true) || 0);
    const total = phys + mag + tr;
    if (total > 0) {
      const physical = Math.round((phys / total) * 100);
      const magic = Math.round((mag / total) * 100);
      const trueDmg = Math.max(0, 100 - physical - magic);
      damageSplit = { physical, magic, true: trueDmg };
    }
  }

  const counters = {
    strong: Array.isArray(header.counters?.strong)
      ? header.counters.strong.map(Number).filter((n) => Number.isFinite(n) && n > 0).slice(0, 6)
      : [],
    weak: Array.isArray(header.counters?.weak)
      ? header.counters.weak.map(Number).filter((n) => Number.isFinite(n) && n > 0).slice(0, 6)
      : []
  };

  let laneRates = null;
  const nav = root.nav ? deref(root.nav) : null;
  if (nav?.lanes && typeof nav.lanes === 'object') {
    laneRates = {};
    for (const k of ['top', 'jungle', 'middle', 'bottom', 'support']) {
      laneRates[k] = Number.isFinite(Number(nav.lanes[k])) ? Number(Number(nav.lanes[k]).toFixed(1)) : 0;
    }
  }

  // --- Runes ---
  const rSet = build.runes?.set || {};
  const pri = Array.isArray(rSet.pri) ? rSet.pri.slice(0, 4).map(Number).filter((n) => n > 0) : [];
  const sec = Array.isArray(rSet.sec) ? rSet.sec.slice(0, 2).map(Number).filter((n) => n > 0) : [];
  const mod = Array.isArray(rSet.mod) ? rSet.mod.slice(0, 3).map(Number).filter((n) => n > 0) : [];
  const selectedPerkIds = [...pri, ...sec, ...mod];

  let runes = null;
  if (selectedPerkIds.length === 9) {
    const primaryStyleId = resolveStyleId(build.runes?.page?.pri, pri);
    const subStyleId = resolveStyleId(build.runes?.page?.sec, sec);
    const resolvePerkName = (id) => {
      const val = runesDict && typeof runesDict === 'object' ? runesDict[String(id)] : null;
      return typeof val === 'string' && val ? val : String(id);
    };
    const perkNames = selectedPerkIds.map(resolvePerkName);
    const keystoneName = perkNames[0];
    const pName = STYLE_NAMES[primaryStyleId] || String(primaryStyleId);
    const sName = STYLE_NAMES[subStyleId] || String(subStyleId);
    const runeWr = Number.isFinite(Number(build.runes?.wr)) ? Number(Number(build.runes.wr).toFixed(1)) : null;
    const summaryText = `${pName} / ${sName} • Lolalytics${patch ? ` ${patch}` : ''}`;
    const perkPreview = `${pName}: ${perkNames.slice(0, 4).join(' • ')} | ${sName}: ${perkNames.slice(4, 6).join(' • ')} | Shards: ${perkNames.slice(6, 9).join(' • ')}`;
    const champLabel = championName || 'Champion';

    runes = {
      primaryStyleId,
      subStyleId,
      selectedPerkIds,
      keystoneName,
      summary: summaryText,
      perkNames,
      perkPreview,
      winrate: runeWr,
      runePage: {
        name: `PoroMac: ${champLabel} (Lolalytics${patch ? ` ${patch}` : ''})`,
        primaryStyleId,
        subStyleId,
        selectedPerkIds,
        current: true
      }
    };
  }

  // --- Items ---
  const coreRaw = Array.isArray(build.items?.core?.set) ? build.items.core.set.map(Number).filter((n) => n > 0) : [];
  let bootsId = null;
  let supportUpgradeId = null;
  const coreSet = [];
  const seenItems = new Set();

  for (const id of coreRaw) {
    if (BOOT_IDS.has(id)) {
      if (!bootsId) bootsId = id;
      continue;
    }
    if (isSupportQuestId(id)) {
      if (!supportUpgradeId) supportUpgradeId = id;
      continue;
    }
    if (!seenItems.has(id)) {
      seenItems.add(id);
      coreSet.push(id);
    }
  }

  const extraIds = [];
  for (const slotKey of ['item4', 'item5', 'item6']) {
    const arr = Array.isArray(build.items?.[slotKey]) ? build.items[slotKey] : [];
    for (const entry of arr) {
      const id = Number(entry?.id || entry || 0);
      if (!id || id <= 0 || BOOT_IDS.has(id) || isSupportQuestId(id)) continue;
      if (!seenItems.has(id)) {
        seenItems.add(id);
        extraIds.push(id);
      }
    }
  }

  const combined = [...coreSet, ...extraIds];
  const coreIds = combined.slice(0, 5);
  const situationalIds = combined.slice(5);

  const startRaw = Array.isArray(build.items?.start?.setUnique)
    ? build.items.start.setUnique
    : (Array.isArray(build.items?.start?.set) ? build.items.start.set : []);
  const startIds = startRaw.map(Number).filter((n) => n > 0);

  // --- Spells & Skill Priority ---
  const spells = Array.isArray(build.sums?.ids)
    ? build.sums.ids.map(Number).filter((n) => n > 0).slice(0, 2)
    : [];
  const rawSkillPrio = typeof build.skillpriority?.id === 'string' ? build.skillpriority.id.trim().toUpperCase() : '';
  const skillOrder = rawSkillPrio.length >= 3 && /^[QWE]{3}/.test(rawSkillPrio)
    ? rawSkillPrio.slice(0, 3).split('').join(' > ')
    : 'Q > W > E';

  // --- Per-Item Winrate / Pickrate Stats ---
  const itemStats = {
    boots: parseItemStatList(root.boots ? deref(root.boots) : null, 6),
    start: parseItemStatList(root.startItem ? deref(root.startItem) : null, 6),
    item1: parseItemStatList(root.item1 ? deref(root.item1) : null, 8),
    item2: parseItemStatList(root.item2 ? deref(root.item2) : null, 8),
    item3: parseItemStatList(root.item3 ? deref(root.item3) : null, 8),
    item4: parseItemStatList(root.item4 ? deref(root.item4) : null, 8),
    item5: parseItemStatList(root.item5 ? deref(root.item5) : null, 8),
    popular: parseItemStatList(root.popularItem ? deref(root.popularItem) : null, 10),
    winning: parseItemStatList(root.winningItem ? deref(root.winningItem) : null, 8),
    allItems: parseItemStatList(root.item ? deref(root.item) : null, 80)
  };

  const parseCoreSummary = (coreNode) => {
    if (!coreNode || !Array.isArray(coreNode.set) || coreNode.set.length === 0) return null;
    const ids = coreNode.set.map(Number).filter((n) => Number.isFinite(n) && n > 0 && n !== 9999);
    if (!ids.length) return null;
    return {
      ids,
      wr: Number.isFinite(Number(coreNode.wr)) ? Number(Number(coreNode.wr).toFixed(2)) : null,
      n: Number.isFinite(Number(coreNode.n)) ? Math.round(Number(coreNode.n)) : 0
    };
  };

  const mostCommonCore = parseCoreSummary(summary.pick?.items?.core);
  const highestWinCore = parseCoreSummary(summary.win?.items?.core);
  const matchupStats = root.enemy ? parseMatchupStats(deref(root.enemy), lane, games) : null;
  const runeStats = root.runes ? parseRuneStats(deref(root.runes)) : null;

  return {
    source: 'lolalytics',
    cid,
    eloTier: normalizeEloTier(eloTier),
    region: normalizeRegion(region),
    championName,
    patch,
    lane,
    tier,
    winrate,
    pickrate,
    banrate,
    rank,
    rankTotal,
    games,
    damageSplit,
    counters,
    matchupStats,
    laneRates,
    bootsId,
    supportUpgradeId,
    startIds,
    coreIds,
    situationalIds,
    mostCommonCore,
    highestWinCore,
    itemStats,
    runeStats,
    spells,
    skillOrder,
    runes,
    fetchedAt: Date.now()
  };
}

function fetchHtml(url, redirectsLeft = 2) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'PoroMac/0.3.0',
          'Accept': 'text/html,application/xhtml+xml',
          'Accept-Encoding': 'gzip, deflate'
        },
        timeout: FETCH_TIMEOUT_MS
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
          res.resume();
          const nextUrl = res.headers.location.startsWith('http')
            ? res.headers.location
            : new URL(res.headers.location, url).toString();
          fetchHtml(nextUrl, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(`Lolalytics HTTP ${res.statusCode}`));
          return;
        }

        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const enc = String(res.headers['content-encoding'] || '').toLowerCase();
          try {
            if (enc === 'gzip') {
              resolve(zlib.gunzipSync(buf).toString('utf8'));
            } else if (enc === 'deflate') {
              resolve(zlib.inflateSync(buf).toString('utf8'));
            } else {
              resolve(buf.toString('utf8'));
            }
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Lolalytics timeout'));
    });
    req.on('error', reject);
  });
}

class LolalyticsClient {
  constructor({ storageDir = null, fetchHtmlFn = null } = {}) {
    this.cache = new Map();
    this.inFlight = new Map();
    this.failedAt = new Map();
    this._fetchHtml = typeof fetchHtmlFn === 'function' ? fetchHtmlFn : fetchHtml;
    this.storagePath = null;
    this._saveTimer = null;
    this._dirty = false;
    this.lastFullSyncAt = 0;
    this.lastSyncByElo = {};
    this._syncToken = 0;
    this.syncState = {
      running: false,
      eloTier: DEFAULT_ELO_TIER,
      region: DEFAULT_REGION,
      total: 0,
      completed: 0,
      updated: 0,
      failed: 0,
      startedAt: 0,
      finishedAt: 0
    };
    if (storageDir) {
      this.attachStorage(storageDir);
    }
  }

  attachStorage(dirPath) {
    if (!dirPath) return 0;
    this.storagePath = path.join(dirPath, 'lolalytics_builds.json');
    return this.loadFromDisk();
  }

  loadFromDisk() {
    if (!this.storagePath) return 0;
    try {
      if (!fs.existsSync(this.storagePath)) return 0;
      const raw = fs.readFileSync(this.storagePath, 'utf8');
      const json = JSON.parse(raw);
      if (!json || typeof json !== 'object') return 0;
      if (Number.isFinite(Number(json.lastFullSyncAt)) && Number(json.lastFullSyncAt) > this.lastFullSyncAt) {
        this.lastFullSyncAt = Number(json.lastFullSyncAt);
      }
      if (json.lastSyncByElo && typeof json.lastSyncByElo === 'object') {
        for (const [eloKey, ts] of Object.entries(json.lastSyncByElo)) {
          const numTs = Number(ts);
          if (Number.isFinite(numTs) && numTs > (Number(this.lastSyncByElo[eloKey]) || 0)) {
            this.lastSyncByElo[eloKey] = numTs;
          }
        }
      }
      const builds = json.builds && typeof json.builds === 'object' ? json.builds : {};
      let count = 0;
      for (const [k, entry] of Object.entries(builds)) {
        if (!entry || typeof entry !== 'object' || !Array.isArray(entry.coreIds) || entry.coreIds.length === 0) {
          continue;
        }
        const existing = this.cache.get(k);
        if (!existing || (Number(entry.fetchedAt) || 0) > (Number(existing.fetchedAt) || 0)) {
          this.cache.set(k, entry);
          count++;
        }
      }
      return count;
    } catch (_err) {
      return 0;
    }
  }

  scheduleSave(delayMs = 2000) {
    if (!this.storagePath) return;
    this._dirty = true;
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.saveNow();
    }, delayMs);
    if (typeof this._saveTimer.unref === 'function') {
      this._saveTimer.unref();
    }
  }

  saveNow() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    if (!this.storagePath) return false;
    try {
      const dir = path.dirname(this.storagePath);
      fs.mkdirSync(dir, { recursive: true });
      const payload = {
        version: 1,
        updatedAt: Date.now(),
        lastFullSyncAt: this.lastFullSyncAt,
        lastSyncByElo: this.lastSyncByElo,
        builds: Object.fromEntries(this.cache.entries())
      };
      const tmpPath = `${this.storagePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmpPath, this.storagePath);
      this._dirty = false;
      return true;
    } catch (_err) {
      return false;
    }
  }

  isFresh(entry) {
    return Boolean(entry && Date.now() - (Number(entry.fetchedAt) || 0) <= CACHE_TTL_MS);
  }

  _scopeKey(eloTier = DEFAULT_ELO_TIER, region = DEFAULT_REGION) {
    const elo = normalizeEloTier(eloTier);
    const reg = normalizeRegion(region);
    return reg === DEFAULT_REGION ? elo : `${elo}__${reg}`;
  }

  _cacheKey(championName, position, eloTier = DEFAULT_ELO_TIER, region = DEFAULT_REGION) {
    const slug = toChampionSlug(championName);
    if (!slug) return '';
    const lane = toLolalyticsLane(position) || 'auto';
    const elo = normalizeEloTier(eloTier);
    const reg = normalizeRegion(region);
    if (reg === DEFAULT_REGION) {
      return elo === DEFAULT_ELO_TIER ? `${slug}_${lane}` : `${slug}_${lane}_${elo}`;
    }
    return `${slug}_${lane}_${elo}_${reg}`;
  }

  getCachedBuild(championName, position, eloTier = DEFAULT_ELO_TIER, region = DEFAULT_REGION) {
    const slug = toChampionSlug(championName);
    if (!slug) return null;
    const lane = toLolalyticsLane(position) || 'auto';
    const exactKey = this._cacheKey(championName, position, eloTier, region);
    const exact = this.cache.get(exactKey);
    if (exact) return exact;
    if (lane !== 'auto') {
      const autoKey = this._cacheKey(championName, '', eloTier, region);
      const auto = this.cache.get(autoKey);
      if (auto) return auto;
    }
    return null;
  }

  ensureBuild(championName, position, eloTier = DEFAULT_ELO_TIER, region = DEFAULT_REGION) {
    const key = this._cacheKey(championName, position, eloTier, region);
    if (!key) return;
    const exact = this.cache.get(key);
    if (exact && this.isFresh(exact)) return;
    if (this.inFlight.has(key)) return;
    const lastFail = this.failedAt.get(key) || 0;
    if (lastFail && Date.now() - lastFail < FAILURE_RETRY_MS) return;
    this.fetchBuild(championName, position, { forceRefresh: Boolean(exact), eloTier, region }).catch(() => {});
  }

  async fetchBuild(championName, position, { forceRefresh = false, eloTier = DEFAULT_ELO_TIER, region = DEFAULT_REGION } = {}) {
    const slug = toChampionSlug(championName);
    const lane = toLolalyticsLane(position);
    const elo = normalizeEloTier(eloTier);
    const reg = normalizeRegion(region);
    const key = this._cacheKey(championName, position, elo, reg);
    const autoKey = this._cacheKey(championName, '', elo, reg);
    const url = buildLolalyticsUrl(championName, position, elo, reg);
    if (!key || !url) return null;

    const exact = this.cache.get(key);
    if (!forceRefresh && exact && this.isFresh(exact)) {
      return exact;
    }

    if (this.inFlight.has(key)) {
      return this.inFlight.get(key);
    }

    const p = (async () => {
      try {
        let parsed = null;
        let usedDefaultUrl = !lane;
        try {
          const html = await this._fetchHtml(url);
          parsed = parseLolalyticsHtml(html, { championName, position, eloTier: elo, region: reg });
        } catch (_laneErr) {
          parsed = null;
        }

        if ((!parsed || !Array.isArray(parsed.coreIds) || parsed.coreIds.length === 0) && lane) {
          const defaultUrl = buildLolalyticsUrl(championName, '', elo, reg);
          if (defaultUrl && defaultUrl !== url) {
            try {
              const fallbackHtml = await this._fetchHtml(defaultUrl);
              parsed = parseLolalyticsHtml(fallbackHtml, { championName, position: '', eloTier: elo, region: reg });
              usedDefaultUrl = true;
            } catch (_fallbackErr) {
              parsed = null;
            }
          }
        }

        if (parsed && Array.isArray(parsed.coreIds) && parsed.coreIds.length > 0) {
          this.failedAt.delete(key);
          this.cache.set(key, parsed);
          if (usedDefaultUrl && slug && autoKey) {
            this.cache.set(autoKey, parsed);
          }
          this.scheduleSave();
          return parsed;
        }

        this.failedAt.set(key, Date.now());
        return this.cache.get(key) || null;
      } catch (_err) {
        this.failedAt.set(key, Date.now());
        return this.cache.get(key) || null;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, p);
    return p;
  }

  getLastSyncForFilter(eloTier = DEFAULT_ELO_TIER, region = DEFAULT_REGION) {
    const elo = normalizeEloTier(eloTier);
    const reg = normalizeRegion(region);
    const scope = this._scopeKey(elo, reg);
    const ts = Number(this.lastSyncByElo[scope]) || 0;
    if (ts > 0) return ts;
    return reg === DEFAULT_REGION && elo === DEFAULT_ELO_TIER ? this.lastFullSyncAt : 0;
  }

  isFilterSyncDue(eloTier = DEFAULT_ELO_TIER, region = DEFAULT_REGION, intervalMs = AUTO_SYNC_INTERVAL_MS) {
    return Date.now() - this.getLastSyncForFilter(eloTier, region) >= intervalMs;
  }

  getLastSyncForElo(eloTier = DEFAULT_ELO_TIER) {
    return this.getLastSyncForFilter(eloTier, DEFAULT_REGION);
  }

  isEloSyncDue(eloTier = DEFAULT_ELO_TIER, intervalMs = AUTO_SYNC_INTERVAL_MS) {
    return this.isFilterSyncDue(eloTier, DEFAULT_REGION, intervalMs);
  }

  getCachedEloTiers() {
    const tiers = Object.keys(this.lastSyncByElo).filter((k) => Number(this.lastSyncByElo[k]) > 0);
    return tiers.length > 0 ? tiers : [DEFAULT_ELO_TIER];
  }

  getSyncStatus() {
    return {
      ...this.syncState,
      cachedCount: this.cache.size,
      lastFullSyncAt: this.lastFullSyncAt,
      lastSyncByElo: { ...this.lastSyncByElo },
      autoSyncIntervalMs: AUTO_SYNC_INTERVAL_MS,
      storagePath: this.storagePath
    };
  }

  async syncAllChampions(
    championNames = [],
    { forceRefresh = true, eloTier = DEFAULT_ELO_TIER, region = DEFAULT_REGION, concurrency = 4, delayMs = 120, onProgress = null } = {}
  ) {
    const elo = normalizeEloTier(eloTier);
    const reg = normalizeRegion(region);
    const scope = this._scopeKey(elo, reg);
    const seenSlugs = new Set();
    const queue = [];
    for (const raw of Array.isArray(championNames) ? championNames : []) {
      const name = String(raw || '').trim();
      const slug = toChampionSlug(name);
      if (!slug || seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);
      queue.push(name);
    }

    if (queue.length === 0) {
      return this.getSyncStatus();
    }

    // Supersede any earlier sync (e.g. user switched Elo or Region filter mid-sync)
    const myToken = ++this._syncToken;
    const syncStart = Date.now();
    this.syncState = {
      running: true,
      eloTier: elo,
      region: reg,
      total: queue.length,
      completed: 0,
      updated: 0,
      failed: 0,
      startedAt: syncStart,
      finishedAt: 0
    };

    const workerCount = Math.max(1, Math.min(Number(concurrency) || 4, queue.length));
    let cursor = 0;

    const runWorker = async () => {
      while (cursor < queue.length && myToken === this._syncToken) {
        const idx = cursor++;
        const champName = queue[idx];
        const key = this._cacheKey(champName, '', elo, reg);
        const existing = key ? this.cache.get(key) : null;

        if (!forceRefresh && existing && this.isFresh(existing) && existing.itemStats && existing.matchupStats) {
          if (myToken !== this._syncToken) return;
          this.syncState.completed++;
          this.syncState.updated++;
          if (typeof onProgress === 'function') {
            try {
              onProgress(this.getSyncStatus());
            } catch (_e) {}
          }
          continue;
        }

        let res = null;
        try {
          res = await this.fetchBuild(champName, '', { forceRefresh, eloTier: elo, region: reg });
        } catch (_err) {
          res = null;
        }
        if (myToken !== this._syncToken) return;
        this.syncState.completed++;
        if (res && Number(res.fetchedAt) >= syncStart) {
          this.syncState.updated++;
        } else {
          this.syncState.failed++;
        }
        if (typeof onProgress === 'function') {
          try {
            onProgress(this.getSyncStatus());
          } catch (_e) {}
        }
        if (delayMs > 0 && cursor < queue.length && myToken === this._syncToken) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    } finally {
      if (myToken === this._syncToken) {
        this.syncState.running = false;
        this.syncState.finishedAt = Date.now();
        if (this.syncState.updated > 0) {
          this.lastSyncByElo[scope] = this.syncState.finishedAt;
          this.lastFullSyncAt = this.syncState.finishedAt;
        }
        this.saveNow();
        if (typeof onProgress === 'function') {
          try {
            onProgress(this.getSyncStatus());
          } catch (_e) {}
        }
      }
    }

    return this.getSyncStatus();
  }
}

module.exports = {
  LolalyticsClient,
  toChampionSlug,
  toLolalyticsLane,
  buildLolalyticsUrl,
  parseLolalyticsHtml,
  normalizeEloTier,
  DEFAULT_ELO_TIER,
  VALID_ELO_TIERS,
  normalizeRegion,
  DEFAULT_REGION,
  VALID_REGIONS,
  CACHE_TTL_MS,
  AUTO_SYNC_INTERVAL_MS
};
