/**
 * PoroMac Lolalytics Live Build & Runes Client
 * Zero external dependencies — parses Lolalytics' public SSR Qwik JSON payload
 * with caching, timeout protection, and graceful fallback to local builds.
 */

const https = require('https');
const zlib = require('zlib');

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const FAILURE_RETRY_MS = 60 * 1000; // 1 minute backoff after fetch error
const FETCH_TIMEOUT_MS = 6500;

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

function toChampionSlug(championName) {
  const cleaned = String(championName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!cleaned) return '';
  return SPECIAL_CHAMP_SLUGS[cleaned] || cleaned;
}

function toLolalyticsLane(position) {
  const key = String(position || '').trim().toUpperCase();
  return LANE_MAP[key] || '';
}

function buildLolalyticsUrl(championName, position) {
  const slug = toChampionSlug(championName);
  if (!slug) return '';
  const lane = toLolalyticsLane(position);
  return `https://lolalytics.com/lol/${slug}/build/${lane ? `?lane=${lane}` : ''}`;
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
function parseLolalyticsHtml(html, { championName = '', position = '' } = {}) {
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

  return {
    source: 'lolalytics',
    championName,
    patch,
    lane,
    tier,
    winrate,
    games,
    bootsId,
    supportUpgradeId,
    startIds,
    coreIds,
    situationalIds,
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
  constructor() {
    this.cache = new Map();
    this.inFlight = new Map();
    this.failedAt = new Map();
  }

  _cacheKey(championName, position) {
    const slug = toChampionSlug(championName);
    const lane = toLolalyticsLane(position) || 'auto';
    return slug ? `${slug}_${lane}` : '';
  }

  getCachedBuild(championName, position) {
    const key = this._cacheKey(championName, position);
    if (!key) return null;
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.fetchedAt > CACHE_TTL_MS) {
      this.cache.delete(key);
      return null;
    }
    return entry;
  }

  ensureBuild(championName, position) {
    const key = this._cacheKey(championName, position);
    if (!key) return;
    if (this.getCachedBuild(championName, position)) return;
    if (this.inFlight.has(key)) return;
    const lastFail = this.failedAt.get(key) || 0;
    if (lastFail && Date.now() - lastFail < FAILURE_RETRY_MS) return;
    this.fetchBuild(championName, position).catch(() => {});
  }

  async fetchBuild(championName, position) {
    const slug = toChampionSlug(championName);
    const lane = toLolalyticsLane(position);
    const key = this._cacheKey(championName, position);
    const url = buildLolalyticsUrl(championName, position);
    if (!key || !url) return null;

    const cached = this.getCachedBuild(championName, position);
    if (cached) return cached;

    if (this.inFlight.has(key)) {
      return this.inFlight.get(key);
    }

    const p = (async () => {
      try {
        let parsed = null;
        let usedDefaultUrl = !lane;
        try {
          const html = await fetchHtml(url);
          parsed = parseLolalyticsHtml(html, { championName, position });
        } catch (_laneErr) {
          parsed = null;
        }

        if ((!parsed || !Array.isArray(parsed.coreIds) || parsed.coreIds.length === 0) && lane) {
          const defaultUrl = buildLolalyticsUrl(championName, '');
          if (defaultUrl && defaultUrl !== url) {
            try {
              const fallbackHtml = await fetchHtml(defaultUrl);
              parsed = parseLolalyticsHtml(fallbackHtml, { championName, position: '' });
              usedDefaultUrl = true;
            } catch (_fallbackErr) {
              parsed = null;
            }
          }
        }

        if (parsed && Array.isArray(parsed.coreIds) && parsed.coreIds.length > 0) {
          this.failedAt.delete(key);
          this.cache.set(key, parsed);
          if (usedDefaultUrl && slug) {
            this.cache.set(`${slug}_auto`, parsed);
          }
          return parsed;
        }

        this.failedAt.set(key, Date.now());
        return null;
      } catch (_err) {
        this.failedAt.set(key, Date.now());
        return null;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, p);
    return p;
  }
}

module.exports = {
  LolalyticsClient,
  toChampionSlug,
  toLolalyticsLane,
  buildLolalyticsUrl,
  parseLolalyticsHtml,
  CACHE_TTL_MS
};
