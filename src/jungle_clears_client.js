const https = require('https');
const fs = require('fs');
const path = require('path');

const ZENKIH_SHEET_ID = '1jE8bnlnIJnmWv9pnVW9veMKRXJNaaJf5tneQB3xUkbI';
const ZENKIH_SHEET_URL = `https://docs.google.com/spreadsheets/d/${ZENKIH_SHEET_ID}/edit`;
const CLEARSPEEDS_URL = 'https://clearspeeds.gg/';
const DEFAULT_S16_GID = '1938238048';
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const CACHE_FILENAME = 'jungle_clears_cache.json';

const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be'
]);

const KNOWN_CAMP_NAMES = {
  blue: 'Blue',
  red: 'Red',
  raptors: 'Raptors',
  raptor: 'Raptors',
  chickens: 'Raptors',
  wolves: 'Wolves',
  wolf: 'Wolves',
  krugs: 'Krugs',
  krug: 'Krugs',
  gromp: 'Gromp'
};

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&gt;/gi, '>')
    .replace(/&lt;/gi, '<')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function stripTags(html) {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeChampKey(name) {
  const lower = String(name || '').toLowerCase().trim();
  if (lower === 'monkeyking') return 'wukong';
  return lower.replace(/[^a-z0-9]/g, '');
}

function unwrapYoutubeUrl(rawHref, fallbackText = '') {
  const candidates = [rawHref, fallbackText].filter(Boolean);
  for (const cand of candidates) {
    let urlStr = decodeHtmlEntities(String(cand).trim());
    if (!urlStr) continue;
    try {
      const parsed = new URL(urlStr);
      if (parsed.hostname.includes('google.') && parsed.pathname === '/url') {
        const q = parsed.searchParams.get('q') || parsed.searchParams.get('url');
        if (q) urlStr = q.trim();
      }
    } catch (_e) {
      continue;
    }
    try {
      const finalUrl = new URL(urlStr);
      if (finalUrl.protocol === 'https:' && ALLOWED_YT_HOSTS.has(finalUrl.hostname.toLowerCase())) {
        return finalUrl.toString();
      }
    } catch (_e) {
      // ignore invalid URL
    }
  }
  return '';
}

function normalizePathAndStart(rawPath) {
  const clean = String(rawPath || '')
    .replace(/->/g, '→')
    .replace(/\s*→\s*/g, ' → ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return { pathStr: '', startCamp: '' };
  const firstToken = clean.split('→')[0].trim();
  const baseToken = firstToken.replace(/[^a-zA-Z\s]/g, '').trim();
  const mapped = KNOWN_CAMP_NAMES[baseToken.toLowerCase()] || baseToken;
  return { pathStr: clean, startCamp: mapped };
}

function fetchText(url, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (err) {
      return reject(err);
    }
    if (parsed.protocol !== 'https:') {
      return reject(new Error('Only HTTPS URLs are allowed'));
    }

    const req = https.get(
      parsed,
      {
        timeout: 15000,
        headers: {
          'User-Agent': 'PoroMac/0.3.0 (https://github.com/Lyyrrrriccs/Poroprofessor-mac)',
          Accept: 'text/html,application/xhtml+xml'
        }
      },
      (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && maxRedirects > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsed).toString();
          return fetchText(nextUrl, maxRedirects - 1).then(resolve, reject);
        }
        if (status < 200 || status >= 300) {
          res.resume();
          return reject(new Error(`HTTP ${status}`));
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => resolve(body));
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Request timeout'));
    });
  });
}

function detectNewestSeasonTab(htmlviewHtml) {
  const regex = /name:\s*"([^"]+)"[^}]*gid:\s*"(\d+)"/g;
  let best = null;
  let match;
  while ((match = regex.exec(String(htmlviewHtml || ''))) !== null) {
    const name = match[1].replace(/\\\//g, '/');
    const gid = match[2];
    const sMatch = name.match(/jungle\s*clear\s*s(\d+)/i);
    if (!sMatch) continue;
    const seasonNum = parseInt(sMatch[1], 10);
    if (!best || seasonNum > best.seasonNum) {
      best = { seasonNum, name, gid };
    }
  }
  return best || { seasonNum: 16, name: 'Jungle clear S16/2026', gid: DEFAULT_S16_GID };
}

function parseZenKihSheetHtml(html, meta = {}) {
  const src = String(html || '');
  const rowMatches = src.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];
  let category = 'meta';
  const entries = [];

  for (const rowHtml of rowMatches) {
    const cellMatches = rowHtml.match(/<td[^>]*>[\s\S]*?<\/td>/gi) || [];
    if (!cellMatches.length) continue;

    const texts = cellMatches.map((c) => stripTags(c));
    const first = texts[0] || '';
    const firstLower = first.toLowerCase();

    // Stop before footer/reference sections
    if (firstLower.startsWith('helpful resources') || firstLower.startsWith('appendix')) {
      break;
    }

    // Track section headers
    if (first && !texts[1] && !texts[4]) {
      if (firstLower.includes('meta junglers') && !firstLower.includes('off') && !firstLower.includes('non')) {
        category = 'meta';
        continue;
      }
      if (firstLower.includes('off-meta')) {
        category = 'offmeta';
        continue;
      }
      if (firstLower.includes('non-meta')) {
        category = 'nonmeta';
        continue;
      }
      if (firstLower.includes('outdated')) {
        category = 'outdated';
        continue;
      }
    }

    const champion = first;
    const patch = texts[1] || '';
    const campsRaw = texts[2] || '';
    const smitesRaw = texts[3] || '';
    const timeRaw = texts[4] || '';
    const pathRaw = texts[5] || '';
    const linkCellHtml = cellMatches[6] || '';
    const linkText = texts[6] || '';
    const player = texts[7] || '';
    const notes = texts[8] || '';

    if (!champion || champion.toLowerCase() === 'champion') continue;
    const tMatch = timeRaw.match(/^(\d{1,2}):(\d{2})$/);
    if (!tMatch) continue;

    const mins = parseInt(tMatch[1], 10);
    const secs = parseInt(tMatch[2], 10);
    const timeSec = mins * 60 + secs;
    if (timeSec < 60 || timeSec > 600) continue;

    const hrefMatch = linkCellHtml.match(/href="([^"]+)"/i);
    const videoUrl = unwrapYoutubeUrl(hrefMatch ? hrefMatch[1] : '', linkText);
    const { pathStr, startCamp } = normalizePathAndStart(pathRaw);
    const camps = parseInt(campsRaw, 10) || 6;
    const smites = parseInt(smitesRaw, 10) || 1;
    const normalizedTime = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    entries.push({
      id: `${normalizeChampKey(champion)}_${normalizedTime}_${smites}_${normalizeChampKey(startCamp)}_${entries.length}`,
      champion,
      championKey: normalizeChampKey(champion),
      patch,
      camps,
      smites,
      time: normalizedTime,
      timeSec,
      path: pathStr,
      startCamp,
      hasRecall: /recall|\bbase\b/i.test(pathStr),
      videoUrl,
      player,
      notes,
      category
    });
  }

  entries.sort((a, b) => a.timeSec - b.timeSec || a.champion.localeCompare(b.champion));

  const byChampion = {};
  for (const entry of entries) {
    if (!byChampion[entry.championKey]) {
      byChampion[entry.championKey] = { fastest: null, clears: [] };
    }
    byChampion[entry.championKey].clears.push(entry);
  }

  for (const bucket of Object.values(byChampion)) {
    bucket.clears.sort((a, b) => {
      const aOut = a.category === 'outdated' ? 1 : 0;
      const bOut = b.category === 'outdated' ? 1 : 0;
      return aOut - bOut || a.timeSec - b.timeSec;
    });
    bucket.fastest = bucket.clears[0] || null;
  }

  return {
    seasonLabel: meta.seasonLabel || 'S16/2026',
    sheetUrl: ZENKIH_SHEET_URL,
    clearspeedsUrl: CLEARSPEEDS_URL,
    entries,
    byChampion,
    uniqueChampions: Object.keys(byChampion).length,
    updatedAt: Date.now()
  };
}

class JungleClearsClient {
  constructor() {
    this.storagePath = null;
    this._inFlight = null;
    this.cache = {
      seasonLabel: 'S16/2026',
      sheetUrl: ZENKIH_SHEET_URL,
      clearspeedsUrl: CLEARSPEEDS_URL,
      entries: [],
      byChampion: {},
      uniqueChampions: 0,
      updatedAt: 0
    };
  }

  attachStorage(userDataDir) {
    if (!userDataDir) return;
    this.storagePath = path.join(userDataDir, CACHE_FILENAME);
    try {
      if (fs.existsSync(this.storagePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storagePath, 'utf8'));
        if (parsed && Array.isArray(parsed.entries) && parsed.entries.length > 0) {
          this.cache = {
            ...this.cache,
            ...parsed,
            sheetUrl: ZENKIH_SHEET_URL,
            clearspeedsUrl: CLEARSPEEDS_URL
          };
        }
      }
    } catch (_e) {
      // ignore corrupted cache; next sync refreshes
    }
  }

  saveNow() {
    if (!this.storagePath) return;
    try {
      const dir = path.dirname(this.storagePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.storagePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.cache), 'utf8');
      fs.renameSync(tmp, this.storagePath);
    } catch (_e) {
      // non-fatal disk write error
    }
  }

  isFresh(ttlMs = CACHE_TTL_MS) {
    return (
      Array.isArray(this.cache.entries) &&
      this.cache.entries.length > 0 &&
      Number(this.cache.updatedAt) > 0 &&
      Date.now() - Number(this.cache.updatedAt) < ttlMs
    );
  }

  getData() {
    return {
      ...this.cache,
      sheetUrl: ZENKIH_SHEET_URL,
      clearspeedsUrl: CLEARSPEEDS_URL
    };
  }

  getChampionClears(championName) {
    const key = normalizeChampKey(championName);
    if (!key) return { fastest: null, clears: [] };
    const bucket = this.cache.byChampion?.[key];
    if (!bucket) return { fastest: null, clears: [] };
    return {
      seasonLabel: this.cache.seasonLabel || 'S16/2026',
      sheetUrl: ZENKIH_SHEET_URL,
      clearspeedsUrl: CLEARSPEEDS_URL,
      fastest: bucket.fastest || null,
      clears: Array.isArray(bucket.clears) ? bucket.clears : []
    };
  }

  async sync({ forceRefresh = false } = {}) {
    if (!forceRefresh && this.isFresh()) {
      return this.getData();
    }
    if (this._inFlight) {
      return this._inFlight;
    }

    this._inFlight = (async () => {
      try {
        let gid = DEFAULT_S16_GID;
        let seasonLabel = 'S16/2026';
        try {
          const indexHtml = await fetchText(`https://docs.google.com/spreadsheets/d/${ZENKIH_SHEET_ID}/htmlview`);
          const tab = detectNewestSeasonTab(indexHtml);
          if (tab?.gid) gid = tab.gid;
          if (tab?.name) {
            const sm = tab.name.match(/S\d+\/\d{4}/i);
            if (sm) seasonLabel = sm[0].toUpperCase();
          }
        } catch (_e) {
          // Fall back to known S16/2026 gid
        }

        const sheetHtml = await fetchText(
          `https://docs.google.com/spreadsheets/d/${ZENKIH_SHEET_ID}/htmlview/sheet?headers=true&gid=${encodeURIComponent(gid)}`
        );
        const parsed = parseZenKihSheetHtml(sheetHtml, { seasonLabel });
        if (parsed.entries.length > 0) {
          this.cache = parsed;
          this.saveNow();
        }
        return this.getData();
      } finally {
        this._inFlight = null;
      }
    })();

    return this._inFlight;
  }
}

module.exports = {
  JungleClearsClient,
  parseZenKihSheetHtml,
  unwrapYoutubeUrl,
  normalizeChampKey,
  ZENKIH_SHEET_ID,
  ZENKIH_SHEET_URL,
  CLEARSPEEDS_URL,
  CACHE_TTL_MS
};
