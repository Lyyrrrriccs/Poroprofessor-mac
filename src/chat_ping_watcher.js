const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SPELL_ALIASES = {
  Flash: ['flash', 'blitz', 'flasb', 'biitz', 'bl1tz', 'b1itz', 'f1ash'],
  Teleport: ['unleashed teleport', 'entfesselte teleportation', 'teleportation', 'teleport', 'tp'],
  Ignite: ['ignite', 'entzunden', 'entzfinden', 'entzund'],
  Exhaust: ['exhaust', 'erschopfen', 'erschopf'],
  Barrier: ['barrier', 'barriere', 'barr1ere'],
  Heal: ['heal', 'heilen', 'hei1en'],
  Cleanse: ['cleanse', 'lauterung', 'lauter'],
  Ghost: ['ghost', 'geist', 'ge1st'],
  Smite: ['smite', 'zerschmettern', 'zerschmett']
};

const CHAMP_SHORT_ALIASES = {
  'nunu & willump': ['nunu'],
  'renata glasc': ['renata'],
  'aurelion sol': ['aurelion'],
  'jarvan iv': ['jarvan'],
  'tahm kench': ['tahm'],
  'dr. mundo': ['mundo'],
  'miss fortune': ['miss fortune'],
  'twisted fate': ['twisted fate'],
  'master yi': ['master yi']
};

const ALLY_STATUS_WORDS = [
  'ready',
  'bereit',
  'alive',
  'am leben',
  'respawning',
  'erscheint wieder',
  'cooldown'
];

function normText(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s:.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactText(raw) {
  return normText(raw).replace(/[^a-z0-9]/g, '');
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findChampIndex(normLine, champName) {
  const nChamp = normText(champName).replace(/[-.:]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!nChamp || nChamp.length < 3) return -1;

  // 1. Direct normalized phrase match
  const idx = normLine.indexOf(nChamp);
  if (idx !== -1) return idx;

  // 1b. Known short aliases for multi-word / ampersand champions
  const rawLower = String(champName || '').toLowerCase().trim();
  const shortAliases = CHAMP_SHORT_ALIASES[rawLower] || [];
  for (const alias of shortAliases) {
    const nAlias = normText(alias);
    if (!nAlias) continue;
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(nAlias)}(?:$|[^a-z0-9])`);
    const m = re.exec(normLine);
    if (m) return m.index;
  }

  // 2. Space-stripped match (handles OCR merging/splitting "LeeSin" <-> "Lee Sin" or "Kai Sa" <-> "Kai'Sa")
  const cChamp = nChamp.replace(/\s+/g, '');
  if (cChamp.length >= 3) {
    const tokens = normLine.split(' ');
    for (let i = 0; i < tokens.length; i++) {
      let acc = '';
      for (let j = i; j < tokens.length && j < i + 3; j++) {
        acc += tokens[j].replace(/[^a-z0-9]/g, '');
        if (acc === cChamp) {
          return normLine.indexOf(tokens[i]);
        }
        if (acc.length > cChamp.length + 2) break;
      }
    }
  }
  return -1;
}

function findSpellAliasIndex(normLine, spellName, afterIdx) {
  const aliases = SPELL_ALIASES[spellName] || [String(spellName || '').toLowerCase()];
  const tail = normLine.slice(Math.max(0, afterIdx));
  for (const rawAlias of aliases) {
    const alias = normText(rawAlias);
    if (!alias) continue;
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(alias)}(?:$|[^a-z0-9])`);
    const m = re.exec(tail);
    if (m) {
      return afterIdx + m.index;
    }
  }
  return -1;
}

/**
 * Pure parser: scans OCR chat lines for enemy summoner spell pings.
 * Strictly matches ONLY against the 5 actual enemies & their 2 equipped spells.
 */
function parseChatLinesForEnemyPings(lines = [], enemyPlayers = []) {
  if (!Array.isArray(lines) || lines.length === 0 || !Array.isArray(enemyPlayers) || enemyPlayers.length === 0) {
    return [];
  }

  const hits = [];
  for (const rawLine of lines) {
    const lineStr = String(rawLine || '').trim();
    if (lineStr.length < 6) continue;

    const normLine = normText(lineStr);
    if (!normLine) continue;

    // Skip ally ping status messages ("Ahri - Flash - Ready", "Alive", etc.)
    if (ALLY_STATUS_WORDS.some((w) => normLine.includes(w))) {
      continue;
    }

    const tsMatch = lineStr.match(/\b(\d{1,2}[:.]\d{2})\b/);
    const chatTimestamp = tsMatch ? tsMatch[1].replace('.', ':') : null;

    // Strip sender prefix like "[12:34] Name (Champ): " so sender's own "(Champ)" never false-triggers on mirror matches
    let searchTarget = normLine;
    const parenColonIdx = lineStr.indexOf('): ');
    if (parenColonIdx !== -1 && parenColonIdx + 3 < lineStr.length) {
      const stripped = normText(lineStr.slice(parenColonIdx + 3));
      if (stripped.length >= 5) searchTarget = stripped;
    } else {
      const afterTs = tsMatch ? lineStr.slice(tsMatch.index + tsMatch[0].length) : lineStr;
      const lastColon = afterTs.indexOf(': ');
      if (lastColon !== -1 && lastColon + 2 < afterTs.length) {
        const stripped = normText(afterTs.slice(lastColon + 2));
        if (stripped.length >= 5) searchTarget = stripped;
      }
    }

    const matchInText = (text) => {
      const localHits = [];
      for (const enemy of enemyPlayers) {
        if (!enemy || !enemy.championName || !Array.isArray(enemy.summonerSpells)) continue;
        const champIdx = findChampIndex(text, enemy.championName);
        if (champIdx === -1) continue;

        const afterChampIdx = champIdx + Math.max(2, compactText(enemy.championName).length - 1);
        for (const sp of enemy.summonerSpells) {
          if (!sp || !sp.name) continue;
          const spellIdx = findSpellAliasIndex(text, sp.name, Math.max(0, champIdx + 2));
          if (spellIdx === -1 || spellIdx <= champIdx) continue;
          // Sanity check: keep champion and spell reasonably close on the same line
          if (spellIdx - afterChampIdx > 40) continue;

          localHits.push({
            championName: enemy.championName,
            spellName: sp.name,
            spellKey: sp.key,
            effectiveCdSec: Number(sp.effectiveCdSec || sp.baseCooldown || 300),
            role: String(enemy.position || 'NONE').toUpperCase(),
            icon: sp.icon || '',
            chatTimestamp,
            rawLine: lineStr
          });
        }

        if (enemy.ultimate && enemy.ultimate.available && enemy.ultimate.unlocked) {
          const ultAliases = ['r', 'ult', 'ulti', 'ultimate'];
          if (enemy.ultimate.name && String(enemy.ultimate.name).trim().length >= 4) {
            ultAliases.push(enemy.ultimate.name);
          }
          const tail = text.slice(Math.max(0, champIdx + 2));
          let ultIdx = -1;
          for (const rawAlias of ultAliases) {
            const alias = normText(rawAlias);
            if (!alias) continue;
            const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(alias)}(?:$|[^a-z0-9])`);
            const m = re.exec(tail);
            if (m) {
              ultIdx = Math.max(0, champIdx + 2) + m.index;
              break;
            }
          }
          if (ultIdx > champIdx && ultIdx - afterChampIdx <= 36) {
            localHits.push({
              championName: enemy.championName,
              spellName: 'R',
              spellKey: 'Ultimate',
              effectiveCdSec: Number(enemy.ultimate.effectiveCdSec || enemy.ultimate.baseCooldown || 100),
              role: String(enemy.position || 'NONE').toUpperCase(),
              icon: enemy.ultimate.icon || '',
              chatTimestamp,
              rawLine: lineStr
            });
          }
        }
      }
      return localHits;
    };

    const bodyHits = matchInText(searchTarget);
    if (bodyHits.length > 0) {
      hits.push(...bodyHits);
    } else if (searchTarget !== normLine) {
      // Fallback to full line only if no sender-separated match was found
      hits.push(...matchInText(normLine));
    }
  }

  return hits;
}

class ChatPingWatcher {
  constructor(binaryPath) {
    this.binaryPath = binaryPath;
    this.running = false;
    this.timer = null;
    this.inFlight = false;
    this.worker = null;
    this.stdoutBuf = '';
    this.pendingResolve = null;
    this.status = 'stopped';
    this.seenTsKeys = new Set();
    this.lastTriggeredAt = new Map();
    this.tmpPath = path.join(os.tmpdir(), `poromac-chat-${process.pid}.png`);
    this.getContextFn = null;
    this.onPingFn = null;
    this.lastDebug = {
      status: 'stopped',
      displayLabel: '',
      bounds: null,
      lastScanAt: 0,
      lineCount: 0,
      sampleLines: [],
      captureMethod: null,
      lastError: null
    };
  }

  getStatus() {
    return this.status;
  }

  getDebugInfo() {
    return {
      ...this.lastDebug,
      status: this.status
    };
  }

  checkScreenPermission() {
    if (process.platform !== 'darwin') return false;
    try {
      const { systemPreferences } = require('electron');
      if (typeof systemPreferences?.getMediaAccessStatus === 'function') {
        return systemPreferences.getMediaAccessStatus('screen') === 'granted';
      }
    } catch (_e) {
      // Fallback when tested outside Electron
    }
    return true;
  }

  ensureWorker() {
    if (this.worker && !this.worker.killed) return true;
    if (!this.binaryPath || !fs.existsSync(this.binaryPath)) {
      this.status = 'unsupported';
      return false;
    }

    try {
      this.worker = spawn(this.binaryPath, [], {
        stdio: ['pipe', 'pipe', 'ignore']
      });
      this.stdoutBuf = '';

      this.worker.stdout.on('data', (chunk) => {
        this.stdoutBuf += chunk.toString('utf8');
        const nlIdx = this.stdoutBuf.indexOf('\n');
        if (nlIdx !== -1) {
          const line = this.stdoutBuf.slice(0, nlIdx).trim();
          this.stdoutBuf = this.stdoutBuf.slice(nlIdx + 1);
          if (this.pendingResolve) {
            const resolve = this.pendingResolve;
            this.pendingResolve = null;
            try {
              resolve(JSON.parse(line));
            } catch (_e) {
              resolve({ ok: false, error: 'invalid_json' });
            }
          }
        }
      });

      this.worker.on('exit', () => {
        this.worker = null;
        if (this.pendingResolve) {
          const resolve = this.pendingResolve;
          this.pendingResolve = null;
          resolve({ ok: false, error: 'worker_exit' });
        }
      });

      return true;
    } catch (_e) {
      this.worker = null;
      this.status = 'unsupported';
      return false;
    }
  }

  runOcrOnFile(filePath) {
    return new Promise((resolve) => {
      if (!this.ensureWorker()) {
        return resolve({ ok: false, error: 'no_worker' });
      }
      const timeout = setTimeout(() => {
        if (this.pendingResolve === resolve) {
          this.pendingResolve = null;
          resolve({ ok: false, error: 'ocr_timeout' });
        }
      }, 2500);

      this.pendingResolve = (res) => {
        clearTimeout(timeout);
        resolve(res);
      };

      try {
        this.worker.stdin.write(`${filePath}\n`);
      } catch (_e) {
        clearTimeout(timeout);
        this.pendingResolve = null;
        resolve({ ok: false, error: 'stdin_error' });
      }
    });
  }

  async captureChatViaDesktopCapturer(bounds, displayId) {
    try {
      const { desktopCapturer } = require('electron');
      if (!desktopCapturer || typeof desktopCapturer.getSources !== 'function') {
        return false;
      }
      const thumbW = Math.max(1280, Math.min(2560, Math.round(bounds?.width || 1920)));
      const thumbH = Math.max(720, Math.min(1440, Math.round(bounds?.height || 1080)));
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: thumbW, height: thumbH }
      });
      if (!Array.isArray(sources) || sources.length === 0) return false;
      const chosen =
        (displayId != null && sources.find((s) => String(s.display_id) === String(displayId))) ||
        sources[0];
      if (!chosen || !chosen.thumbnail || chosen.thumbnail.isEmpty()) return false;
      const sz = chosen.thumbnail.getSize();
      if (!sz || sz.width < 100 || sz.height < 100) return false;
      const cropped = chosen.thumbnail.crop({
        x: 0,
        y: Math.round(sz.height * 0.46),
        width: Math.max(200, Math.round(sz.width * 0.42)),
        height: Math.max(150, Math.round(sz.height * 0.46))
      });
      if (cropped.isEmpty()) return false;
      fs.writeFileSync(this.tmpPath, cropped.toPNG());
      return true;
    } catch (_e) {
      return false;
    }
  }

  captureChatRegion(bounds) {
    return new Promise((resolve) => {
      if (!bounds) return resolve(false);
      const rx = Math.round(bounds.x || 0);
      const ry = Math.round((bounds.y || 0) + (bounds.height || 1080) * 0.46);
      const rw = Math.max(240, Math.round((bounds.width || 1920) * 0.42));
      const rh = Math.max(180, Math.round((bounds.height || 1080) * 0.46));

      execFile(
        '/usr/sbin/screencapture',
        ['-x', '-t', 'png', '-R', `${rx},${ry},${rw},${rh}`, this.tmpPath],
        { timeout: 2000 },
        (err) => {
          resolve(!err && fs.existsSync(this.tmpPath));
        }
      );
    });
  }

  async tick() {
    if (!this.running || this.inFlight) return;
    if (!this.checkScreenPermission()) {
      this.status = 'no-permission';
      this.lastDebug = { ...this.lastDebug, status: 'no-permission', lastError: 'Screen recording permission denied' };
      return;
    }
    const ctx = this.getContextFn ? this.getContextFn() : null;
    if (!ctx || !Array.isArray(ctx.enemyPlayers) || ctx.enemyPlayers.length === 0) {
      return;
    }

    if (!this.ensureWorker()) {
      this.lastDebug = { ...this.lastDebug, status: this.status, lastError: 'OCR helper not ready' };
      return;
    }

    this.status = 'active';
    this.inFlight = true;
    const dispLabel = ctx.displayLabel || `${ctx.bounds?.width || 0}×${ctx.bounds?.height || 0}`;
    try {
      let captureMethod = 'screenCaptureKit';
      let captured = await this.captureChatViaDesktopCapturer(ctx.bounds, ctx.displayId);
      if (!captured) {
        captureMethod = 'screencapture';
        captured = await this.captureChatRegion(ctx.bounds);
      }
      if (!captured || !this.running) {
        this.lastDebug = {
          ...this.lastDebug,
          displayLabel: dispLabel,
          bounds: ctx.bounds || null,
          lastScanAt: Date.now(),
          captureMethod,
          lastError: 'Screenshot failed (check Screen Recording permission)'
        };
        return;
      }

      const ocrRes = await this.runOcrOnFile(this.tmpPath);
      if (!ocrRes || !ocrRes.ok || !Array.isArray(ocrRes.lines)) {
        this.lastDebug = {
          ...this.lastDebug,
          displayLabel: dispLabel,
          bounds: ctx.bounds || null,
          lastScanAt: Date.now(),
          captureMethod,
          lastError: ocrRes?.error || 'OCR error'
        };
        return;
      }

      this.lastDebug = {
        status: 'active',
        displayLabel: dispLabel,
        bounds: ctx.bounds || null,
        lastScanAt: Date.now(),
        lineCount: ocrRes.lines.length,
        sampleLines: ocrRes.lines.slice(-3),
        captureMethod,
        lastError: null
      };

      const hits = parseChatLinesForEnemyPings(ocrRes.lines, ctx.enemyPlayers);
      const now = Date.now();
      for (const hit of hits) {
        const pairKey = `${hit.championName}_${hit.spellName}`;
        if (hit.chatTimestamp) {
          const tsKey = `${pairKey}@${hit.chatTimestamp}`;
          if (this.seenTsKeys.has(tsKey)) continue;
          this.seenTsKeys.add(tsKey);
          if (this.seenTsKeys.size > 400) {
            const first = this.seenTsKeys.values().next().value;
            this.seenTsKeys.delete(first);
          }
        }
        const prev = this.lastTriggeredAt.get(pairKey) || 0;
        if (now - prev < 25000) continue;
        this.lastTriggeredAt.set(pairKey, now);

        if (this.onPingFn) {
          this.onPingFn(hit);
        }
      }
    } catch (_e) {
      // Never crash the overlay loop on transient OCR errors
    } finally {
      this.inFlight = false;
    }
  }

  start(getContextFn, onPingFn) {
    if (process.platform !== 'darwin') {
      this.status = 'unsupported';
      return;
    }
    this.getContextFn = getContextFn;
    this.onPingFn = onPingFn;
    if (!this.checkScreenPermission()) {
      this.status = 'no-permission';
    } else if (!fs.existsSync(this.binaryPath)) {
      this.status = 'unsupported';
      return;
    } else {
      this.status = 'active';
    }

    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => {
      this.tick().catch(() => {});
    }, 1000);
    setTimeout(() => this.tick().catch(() => {}), 500);
  }

  stop(newStatus = 'stopped') {
    this.running = false;
    this.status = newStatus;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.worker) {
      try {
        this.worker.stdin.write('__EXIT__\n');
      } catch (_e) {}
      try {
        this.worker.kill();
      } catch (_e) {}
      this.worker = null;
    }
    if (fs.existsSync(this.tmpPath)) {
      try {
        fs.unlinkSync(this.tmpPath);
      } catch (_e) {}
    }
  }
}

module.exports = { ChatPingWatcher, parseChatLinesForEnemyPings };
