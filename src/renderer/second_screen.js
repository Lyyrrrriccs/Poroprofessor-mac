const ROLE_LABELS = {
  TOP: 'TOP',
  JUNGLE: 'JGL',
  MIDDLE: 'MID',
  BOTTOM: 'ADC',
  UTILITY: 'SUP',
  NONE: '—'
};

let latestState = null;
let lastStateReceivedAt = 0;
let waveLaneOverride = null; // null = auto from position, 'mid' or 'side'
let syncedTimers = {}; // { [key]: { key, championName, role, spellName, icon, startedAt, expiresAt, durationSec, source } }
const buffTimers = {}; // { [camp]: expiresAt }
let soundEnabled = true;
let autoCopyEnabled = true;
let ocrDebugOpen = false;
let lastChimedAlertKey = null;
let lastPingText = '';
let lastPingUntil = 0;
let selectedDraftRole = 'AUTO';
let currentChampSelectPreset = null;
let lastChampSelectData = null;
let autoChampSelectAi = true;
let aiConfigReady = false;
let lastAutoAiSig = '';
let lastAutoAiRunAt = 0;
let autoAiDebounceTimer = null;
let aiRequestInFlight = false;
let jglSpotted = null; // { side: 'TOP'|'MID'|'BOT', expiresAt: number }
const seenSpikeKeys = new Map(); // key -> timestamp ms when first detected

function setHtmlIfChanged(el, html) {
  if (!el) return false;
  if (el._lastHtml === html) return false;
  el._lastHtml = html;
  el.innerHTML = html;
  return true;
}

function fmtMMSS(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function playChime(severity) {
  if (!soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const freqs = severity === 'base' ? [587.33, 880] : [523.25, 659.25];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.36);
    });
    setTimeout(() => ctx.close().catch(() => {}), 800);
  } catch (_e) {
    // Non-fatal if audio unavailable
  }
}

function updateTabOcrButton(status) {
  const btn = document.getElementById('ssTabOcrBtn');
  if (!btn) return;
  if (status === 'active') {
    btn.textContent = '👁 TAB-Click Tracking: ON';
    btn.className = 'ss-status-btn active';
    btn.title = 'Hold TAB in-game + click an enemy spell → timer starts automatically!';
  } else if (status === 'no-permission') {
    btn.textContent = '🔒 Allow Screen Recording';
    btn.className = 'ss-status-btn warn';
    btn.title = 'Click to open macOS Settings → Screen Recording for PoroMac';
  } else if (status === 'disabled') {
    btn.textContent = '👁 TAB-Click OCR: OFF';
    btn.className = 'ss-status-btn';
  } else {
    btn.textContent = '👁 TAB-Click: Waiting for game';
    btn.className = 'ss-status-btn';
  }
}

function renderWardBanner(alert) {
  const banner = document.getElementById('ssWardBanner');
  if (!banner) return;
  if (!alert) {
    banner.classList.add('hidden');
    return;
  }
  banner.classList.remove('hidden');
  banner.className = `ss-ward-banner ${alert.severity || 'calm'}`;
  document.getElementById('ssWbIcon').textContent = alert.objectiveIcon || '🐉';
  document.getElementById('ssWbTitle').textContent = alert.title || '';
  document.getElementById('ssWbDetail').textContent = alert.detail || '';
  const spotsEl = document.getElementById('ssWbSpots');
  if (spotsEl) {
    const showSpots = alert.phase === 'BASE_NOW' || alert.phase === 'WARD_NOW' || alert.phase === 'PREPARE_SOON';
    const html = showSpots
      ? (alert.wardSpots || []).map((s) => `<span class="ss-wb-spot-chip">★ ${s}</span>`).join('')
      : '';
    setHtmlIfChanged(spotsEl, html);
  }
  document.getElementById('ssWbTimerLabel').textContent =
    alert.status === 'ALIVE' ? 'STATUS' : alert.phase === 'BASE_NOW' ? 'RECALL • SPAWN IN' : 'SPAWN IN';
  document.getElementById('ssWbTimer').textContent = alert.status === 'ALIVE' ? 'LIVE' : fmtMMSS(alert.remainingSec);

  if (alert.shouldChime && alert.alertKey && alert.alertKey !== lastChimedAlertKey) {
    lastChimedAlertKey = alert.alertKey;
    playChime(alert.severity);
  }
}

function getEnemyPlayers(state) {
  if (!state || !state.teams) return [];
  const enemyKey = state.myTeamKey === 'CHAOS' ? 'ORDER' : 'CHAOS';
  return Array.isArray(state.teams[enemyKey]) ? state.teams[enemyKey] : [];
}

function renderActiveTimersStrip() {
  const strip = document.getElementById('ssActiveTimersStrip');
  if (!strip) return;
  const now = Date.now();
  const active = Object.values(syncedTimers)
    .filter((t) => t && t.expiresAt > now)
    .sort((a, b) => a.expiresAt - b.expiresAt);

  if (active.length === 0) {
    strip.classList.add('hidden');
    return;
  }
  strip.classList.remove('hidden');
  const html = active
    .map((t) => {
      const rem = Math.max(0, Math.ceil((t.expiresAt - now) / 1000));
      const rLbl = ROLE_LABELS[String(t.role || 'NONE').toUpperCase()] || '';
      const srcBadge = t.source === 'ping' ? '<span class="src">TAB</span>' : '';
      return `<div class="ss-active-pill">
        ${t.icon ? `<img src="${t.icon}" alt="" />` : ''}
        <span>${rLbl ? `[${rLbl}] ` : ''}${t.championName} ${t.spellName}</span>
        ${srcBadge}
        <span class="t">${fmtMMSS(rem)}</span>
      </div>`;
    })
    .join('');
  setHtmlIfChanged(strip, html);
}

function renderEnemyCards(state) {
  const wrap = document.getElementById('ssEnemyCards');
  if (!wrap) return;
  const enemies = getEnemyPlayers(state);
  const now = Date.now();

  if (enemies.length === 0) {
    setHtmlIfChanged(wrap, '<div style="color:#94a3b8;font-size:13px;padding:12px;">Waiting for player data from Live API...</div>');
    return;
  }

  const html = enemies
    .map((p) => {
      const roleKey = String(p.position || 'NONE').toUpperCase();
      const roleLbl = ROLE_LABELS[roleKey] || '—';
      const spells = (p.summonerSpells || []).slice(0, 2);
      const spellTiles = spells
        .map((sp) => {
          const key = `${p.championName}_${sp.name}`;
          const t = syncedTimers[key];
          const onCd = Boolean(t && t.expiresAt > now);
          const rem = onCd ? Math.max(0, Math.ceil((t.expiresAt - now) / 1000)) : 0;
          const total = onCd ? Math.max(1, Number(t.durationSec || sp.effectiveCdSec || 300)) : Math.max(1, Number(sp.effectiveCdSec || 300));
          const pct = onCd ? Math.max(0, Math.min(100, (rem / total) * 100)) : 0;
          const soon = onCd && rem <= 30;
          const tabTag = onCd && t.source === 'ping' ? '<span class="ss-tab-tag">TAB</span>' : '';
          return `<button type="button" class="ss-spell-tile ${onCd ? 'on-cd' : ''} ${soon ? 'soon' : ''}"
            data-key="${key}"
            data-champ="${p.championName}"
            data-role="${roleKey}"
            data-spell="${sp.name}"
            data-icon="${sp.icon || ''}"
            data-cd="${sp.effectiveCdSec || sp.baseCooldown || 300}">
            <img class="ss-spell-icon" src="${sp.icon || ''}" alt="${sp.name}" />
            <div class="ss-spell-info">
              <div class="ss-spell-name">${sp.name} ${tabTag}</div>
              <div class="ss-spell-time">${onCd ? fmtMMSS(rem) : 'READY'}</div>
            </div>
            ${onCd ? `<div class="ss-spell-progress" style="width:${pct.toFixed(1)}%"></div>` : ''}
          </button>`;
        })
        .join('');

      let ultTile = '';
      const ult = p.ultimate;
      if (ult && ult.available === false) {
        const iconHtml = ult.icon
          ? `<img class="ss-spell-icon" src="${escapeHtmlText(ult.icon)}" alt="R" />`
          : '<div class="ss-ult-fallback">R</div>';
        ultTile = `<button type="button" class="ss-spell-tile ult-tile ult-locked" disabled data-unlocked="0" title="${escapeHtmlText(ult.name || 'Ultimate')} — form/toggle ultimate (no fixed cooldown)">
          ${iconHtml}
          <div class="ss-spell-info">
            <div class="ss-spell-name"><span class="ss-ult-chip">R</span> Form/Toggle</div>
            <div class="ss-spell-time">N/A</div>
          </div>
        </button>`;
      } else if (ult) {
        const uKey = `${p.championName}_R`;
        const ut = syncedTimers[uKey];
        const uOnCd = Boolean(ut && ut.expiresAt > now);
        const uRem = uOnCd ? Math.max(0, Math.ceil((ut.expiresAt - now) / 1000)) : 0;
        const uTotal = uOnCd ? Math.max(1, Number(ut.durationSec || ult.effectiveCdSec || 100)) : Math.max(1, Number(ult.effectiveCdSec || 100));
        const uPct = uOnCd ? Math.max(0, Math.min(100, (uRem / uTotal) * 100)) : 0;
        const uSoon = uOnCd && uRem <= 20;
        const uTabTag = uOnCd && ut.source === 'ping' ? '<span class="ss-tab-tag">TAB</span>' : '';
        const totalHaste = (ult.abilityHaste || 0) + (ult.ultimateHaste || 0);
        const uTitle = ult.unlocked
          ? `${p.championName} R — ${ult.name} (Rank ${ult.rank || 1}, Base ${ult.baseCooldown}s → ${ult.effectiveCdSec}s${ult.hasHaste ? ` w/ ${totalHaste} Haste` : ''})`
          : `${p.championName} R — ${ult.name} (unlocks at Level 6)`;
        const iconHtml = ult.icon
          ? `<img class="ss-spell-icon" src="${escapeHtmlText(ult.icon)}" alt="R" />`
          : '<div class="ss-ult-fallback">R</div>';
        const timeTxt = uOnCd ? fmtMMSS(uRem) : (ult.unlocked ? 'READY' : 'LV. 6');
        ultTile = `<button type="button" class="ss-spell-tile ult-tile ${!ult.unlocked ? 'ult-locked' : ''} ${uOnCd ? 'on-cd' : ''} ${uSoon ? 'soon' : ''}"
          data-key="${escapeHtmlText(uKey)}"
          data-champ="${escapeHtmlText(p.championName)}"
          data-role="${escapeHtmlText(roleKey)}"
          data-spell="R"
          data-icon="${escapeHtmlText(ult.icon || '')}"
          data-cd="${ult.effectiveCdSec || ult.baseCooldown || 100}"
          data-unlocked="${ult.unlocked ? '1' : '0'}"
          title="${escapeHtmlText(uTitle)}">
          ${iconHtml}
          <div class="ss-spell-info">
            <div class="ss-spell-name"><span class="ss-ult-chip">R</span> ${escapeHtmlText(ult.name || 'Ultimate')} ${uTabTag}</div>
            <div class="ss-spell-time">${timeTxt}</div>
          </div>
          ${uOnCd ? `<div class="ss-spell-progress" style="width:${uPct.toFixed(1)}%"></div>` : ''}
        </button>`;
      }

      const subParts = [`Lv.${p.level || 1}`, `${p.kills || 0}/${p.deaths || 0}/${p.assists || 0}`];
      if (p.isDead && p.respawnTimer > 0) subParts.push(`💀 ${p.respawnTimer}s`);

      return `<div class="ss-enemy-card ${p.isDead ? 'dead' : ''}">
        <div class="ss-e-meta">
          <div class="ss-e-top">
            <span class="ss-role-badge">${roleLbl}</span>
            <span class="ss-e-champ">${escapeHtmlText(p.championName || 'Enemy')}</span>
          </div>
          <div class="ss-e-sub">${subParts.join(' • ')}</div>
        </div>
        ${spellTiles}
        ${ultTile}
      </div>`;
    })
    .join('');

  if (setHtmlIfChanged(wrap, html)) {
    wrap.querySelectorAll('.ss-spell-tile').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled || btn.dataset.unlocked === '0') return;
        window.poromac.toggleSpellTimer({
          key: btn.dataset.key,
          championName: btn.dataset.champ,
          role: btn.dataset.role,
          spellName: btn.dataset.spell,
          icon: btn.dataset.icon,
          durationSec: Number(btn.dataset.cd) || 300,
          source: 'manual'
        });
      });
    });
  }
}

function renderObjectiveCard(cardId, timerId, obj) {
  const card = document.getElementById(cardId);
  const el = document.getElementById(timerId);
  if (!card || !el || !obj) return;
  const status = String(obj.status || '').toUpperCase();
  const rem = Math.max(0, Math.ceil(Number(obj.remainingSec) || 0));
  if (status === 'ALIVE') {
    el.textContent = 'LIVE';
    card.className = 'ss-obj-card alive';
  } else if (status === 'SLAIN' || status === 'DESPAWNED') {
    el.textContent = '—';
    card.className = 'ss-obj-card';
  } else {
    el.textContent = fmtMMSS(rem);
    card.className = rem <= 90 ? 'ss-obj-card soon' : 'ss-obj-card';
  }
}

function updateBuffTimersUi() {
  const now = Date.now();
  document.querySelectorAll('.ss-buff-btn').forEach((btn) => {
    const camp = btn.dataset.camp;
    const el = document.getElementById(`ssCamp_${camp}`);
    const exp = buffTimers[camp];
    if (exp && exp > now) {
      btn.classList.add('active');
      if (el) el.textContent = fmtMMSS(Math.ceil((exp - now) / 1000));
    } else {
      btn.classList.remove('active');
      if (el) el.textContent = '5:00';
      if (exp) delete buffTimers[camp];
    }
  });
}

function renderOcrDebug(state) {
  const box = document.getElementById('ssOcrDebugBox');
  const meta = document.getElementById('ssOcrDebugMeta');
  const linesEl = document.getElementById('ssOcrDebugLines');
  const grantBtn = document.getElementById('ssOcrGrantBtn');
  if (!box || !meta || !linesEl) return;
  box.classList.toggle('hidden', !ocrDebugOpen);
  if (!ocrDebugOpen) return;

  const dbg = state?.ocrDebug || {};
  const disp = dbg.displayLabel || 'No scan yet';
  const statusTxt = dbg.status === 'active'
    ? 'ACTIVE'
    : dbg.status === 'no-permission'
    ? 'NO SCREEN RECORDING'
    : String(dbg.status || 'waiting').toUpperCase();
  const timeAgo = dbg.lastScanAt ? ` • ${Math.max(0, Math.round((Date.now() - dbg.lastScanAt) / 1000))}s ago` : '';
  meta.textContent = `Scanner: ${statusTxt} • ${disp}${timeAgo} (${dbg.lineCount || 0} lines)`;
  if (grantBtn) {
    grantBtn.classList.toggle('hidden', dbg.status !== 'no-permission');
  }
  if (dbg.lastError) {
    linesEl.textContent = `⚠️ ${dbg.lastError}`;
  } else if (Array.isArray(dbg.sampleLines) && dbg.sampleLines.length > 0) {
    linesEl.textContent = dbg.sampleLines.join('\n');
  } else {
    linesEl.textContent = 'No chat lines detected yet (make sure League is running in Borderless mode on the scanned monitor).';
  }
}

function getWaveCalcLocal(state, elapsedSec = 0) {
  const base = state?.waveTimer;
  if (!base) return null;
  const gt = Math.max(0, (Number(state.gameTime) || 0) + elapsedSec);
  const effectiveLane = waveLaneOverride || base.lane || 'mid';
  const travelSec = effectiveLane === 'side' ? 32 : 24;
  const firstSpawnSec = Number(base.firstSpawnSec) || 30;
  const moveSpeed = Math.max(280, Math.min(700, Math.round(Number(state?.activePlayer?.moveSpeed || base.moveSpeed || 335) || 335)));
  const applySoftCap = (r) => (r <= 415 ? r : r <= 490 ? 415 + (r - 415) * 0.8 : 475 + (r - 490) * 0.5);
  const laneDist = effectiveLane === 'side' ? 10300 : 7200;
  const isLateHg = gt >= 840;
  const hgDist = isLateHg ? Math.max(0, laneDist - 2000) : (effectiveLane === 'side' ? 8300 : 5600);
  const rampSpeed = applySoftCap(moveSpeed * (isLateHg ? 2.075 : 1.6));
  const sustainSpeed = applySoftCap(moveSpeed * (isLateHg ? 1.65 : 1.4));
  const baseSpeed = applySoftCap(moveSpeed);
  const rampDist = Math.min(hgDist, rampSpeed * 4);
  const seg1 = rampDist / rampSpeed;
  const seg2 = Math.max(0, hgDist - rampDist) / sustainSpeed;
  const seg3 = Math.max(0, laneDist - hgDist) / baseSpeed;
  const exactWalk = seg1 + seg2 + seg3;
  const walkBackSec = Math.max(8, Math.round(exactWalk));
  const homeguardSavedSec = Math.max(1, Math.round(laneDist / baseSpeed - exactWalk));
  const homeguardActive = true;
  const homeguardLabel = isLateHg ? '⚡ Homeguard+' : '⚡ Homeguard';
  const totalReturnSec = 10 + walkBackSec;
  const hasTeleport = Boolean(state?.activePlayer?.hasTeleport ?? base.hasTeleport);

  // Lightweight mirror of src/wave_timer.js so 1-second ticks & lane toggles update instantly
  let t = firstSpawnSec;
  let waveNum = 1;
  let midCnt = 0;
  const waves = [];
  while (t <= gt + 180) {
    const intervalSec = t < 840 ? 30 : t < 1800 ? 25 : 20;
    let isCannon = false;
    if (t < 840) isCannon = waveNum % 3 === 0;
    else if (t < 1500) {
      isCannon = midCnt % 2 === 0;
      midCnt++;
    } else {
      isCannon = true;
    }
    waves.push({ waveNum, spawnSec: t, arriveSec: t + travelSec, isCannon, intervalSec });
    t += intervalSec;
    waveNum++;
  }

  let currentInLane = null;
  let nextSpawnWave = null;
  let nextLaneWave = null;
  let nextCannonWave = null;
  for (const w of waves) {
    if (w.arriveSec <= gt) currentInLane = w;
    if (!nextSpawnWave && w.spawnSec > gt) nextSpawnWave = w;
    if (!nextLaneWave && w.arriveSec > gt) nextLaneWave = w;
    if (!nextCannonWave && w.isCannon && w.arriveSec > gt) nextCannonWave = w;
  }

  const nextLaneIdx = nextLaneWave ? waves.findIndex((w) => w.waveNum === nextLaneWave.waveNum) : -1;
  const waveAfterNext = nextLaneIdx >= 0 ? waves[nextLaneIdx + 1] || null : null;
  const nextLaneInSec = nextLaneWave ? Math.max(0, Math.ceil(nextLaneWave.arriveSec - gt)) : 0;
  const nextCannonArriveInSec = nextCannonWave ? Math.max(0, Math.ceil(nextCannonWave.arriveSec - gt)) : 0;
  const intervalSec = nextSpawnWave ? nextSpawnWave.intervalSec : (gt < 840 ? 30 : gt < 1800 ? 25 : 20);
  const nextLaneProgressPct = Math.round(
    Math.max(0, Math.min(100, ((intervalSec - Math.min(intervalSec, nextLaneInSec)) / Math.max(1, intervalSec)) * 100))
  );

  const goldVal = Math.floor(Number(state?.activePlayer?.currentGold) || 0);
  const goldHint = goldVal >= 800 ? ` • 💰 ${goldVal}g ready!` : '';
  const isDead = Boolean(state?.activePlayer?.isDead);
  const recallWindowMaxSec = Math.min(42, Math.max(26, totalReturnSec));
  const recallWindowMinSec = effectiveLane === 'side' ? 8 : 5;
  const pushWindowMinSec = Math.max(18, recallWindowMaxSec - 6);
  const pushWindowMaxSec = recallWindowMaxSec + intervalSec;

  let recallBadge = '⚪ NORMAL WAVE';
  let recallSeverity = 'neutral';
  let recallTip = nextCannonWave ? `Next optimal cannon recall window in ${fmtMMSS(nextCannonArriveInSec)} (~${totalReturnSec}s return).` : 'Control the wave cleanly.';

  if (gt < firstSpawnSec) {
    recallBadge = '⏱️ PRE-SPAWN';
    recallSeverity = 'info';
    recallTip = `First wave spawns in ${Math.max(0, Math.ceil(firstSpawnSec - gt))}s (arrives: ${fmtMMSS(firstSpawnSec + travelSec)}).`;
  } else if (isDead) {
    recallBadge = '💀 DEAD / RESPAWN';
    recallSeverity = 'neutral';
    recallTip = nextCannonWave ? `Next cannon wave reaches lane in ${fmtMMSS(nextCannonArriveInSec)}.` : 'Use downtime to plan items & wards.';
  } else if (
    nextCannonWave &&
    !(currentInLane && currentInLane.isCannon) &&
    nextCannonArriveInSec >= recallWindowMinSec &&
    nextCannonArriveInSec <= recallWindowMaxSec
  ) {
    recallBadge = '🟢 OPTIMAL RECALL';
    recallSeverity = 'good';
    recallTip = `Cannon arrives in ${nextCannonArriveInSec}s — crash & recall now (back in ~${totalReturnSec}s, 0 CS lost)!${goldHint}`;
  } else if (
    waveAfterNext &&
    waveAfterNext.isCannon &&
    !(currentInLane && currentInLane.isCannon) &&
    waveAfterNext.arriveSec - gt >= pushWindowMinSec &&
    waveAfterNext.arriveSec - gt <= pushWindowMaxSec
  ) {
    recallBadge = '🟡 FAST-PUSH NOW';
    recallSeverity = 'warn';
    recallTip = `Cannon arrives after this (in ${fmtMMSS(waveAfterNext.arriveSec - gt)}) — fast-push under tower now, then recall (~${totalReturnSec}s return)!`;
  } else if (
    currentInLane &&
    currentInLane.isCannon &&
    gt - currentInLane.arriveSec <= 22 &&
    !(nextLaneWave && nextLaneWave.isCannon)
  ) {
    recallBadge = '🔴 DO NOT RECALL';
    recallSeverity = 'danger';
    recallTip = 'Cannon wave is active in lane — secure the cannon & crash first!';
  }

  const startWaveNum = currentInLane ? currentInLane.waveNum : (nextSpawnWave ? nextSpawnWave.waveNum : 1);
  const startIdx = Math.max(0, waves.findIndex((w) => w.waveNum === startWaveNum));
  const upcomingWaves = waves.slice(startIdx, startIdx + 4).map((w) => ({
    ...w,
    state: w.arriveSec <= gt ? 'in-lane' : w.spawnSec <= gt ? 'walking' : 'next'
  }));

  return {
    lane: effectiveLane,
    travelSec,
    moveSpeed,
    walkBackSec,
    totalReturnSec,
    homeguardActive,
    homeguardLabel,
    homeguardSavedSec,
    hasTeleport,
    nextLaneInSec,
    nextLaneProgressPct,
    nextCannonWaveNum: nextCannonWave ? nextCannonWave.waveNum : null,
    nextCannonArriveInSec,
    recallBadge,
    recallSeverity,
    recallTip,
    upcomingWaves
  };
}

function renderWavePanel(state) {
  const panel = document.getElementById('ssWavePanel');
  if (!panel) return;
  const elapsed = lastStateReceivedAt ? Math.min(3, Math.max(0, (Date.now() - lastStateReceivedAt) / 1000)) : 0;
  const w = getWaveCalcLocal(state, elapsed);
  if (!w) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');

  const laneBtn = document.getElementById('ssWaveLaneToggle');
  if (laneBtn) {
    laneBtn.textContent = w.lane === 'side' ? 'Top·Bot (32s)' : 'Mid (24s)';
  }
  const recallBox = document.getElementById('ssWaveRecallBox');
  if (recallBox) recallBox.className = `ss-wave-recall ${w.recallSeverity}`;
  document.getElementById('ssWaveRecallBadge').textContent = w.recallBadge;
  document.getElementById('ssWaveRecallTip').textContent = w.recallTip;
  const retEl = document.getElementById('ssWaveReturnBar');
  if (retEl) {
    const badges = [
      `<span class="ss-ret-badge hg" title="Saves ~${w.homeguardSavedSec}s walk time with permanent Season 2026 Homeguard">${w.homeguardLabel} (-${w.homeguardSavedSec}s)</span>`,
      w.hasTeleport ? '<span class="ss-ret-badge tp">🌀 TP</span>' : ''
    ].filter(Boolean).join(' ');
    setHtmlIfChanged(retEl, `<span>🏃 Return: <strong>${w.totalReturnSec}s</strong> (10s Base + ${w.walkBackSec}s walk • ${w.moveSpeed} MS)</span>${badges ? `<span>${badges}</span>` : ''}`);
  }
  document.getElementById('ssWaveNextLane').textContent = fmtMMSS(w.nextLaneInSec);
  document.getElementById('ssWaveProgressFill').style.width = `${w.nextLaneProgressPct}%`;
  document.getElementById('ssWaveNextCannon').textContent = fmtMMSS(w.nextCannonArriveInSec);
  document.getElementById('ssWaveCannonSub').textContent = w.nextCannonWaveNum ? `Wave #${w.nextCannonWaveNum}` : '—';

  const stripEl = document.getElementById('ssWaveStrip');
  if (stripEl) {
    const stripHtml = w.upcomingWaves
      .map((item) => {
        const stLabel = item.state === 'in-lane' ? 'LANE' : item.state === 'walking' ? 'walking' : fmtMMSS(item.arriveSec);
        return `<div class="ss-wave-pill ${item.isCannon ? 'cannon' : ''} ${item.state}">
          <strong>#${item.waveNum} ${item.isCannon ? '🛡️' : '•'}</strong>
          <span>${item.isCannon ? 'CANNON' : 'Normal'}</span>
          <span>${stLabel}</span>
        </div>`;
      })
      .join('');
    setHtmlIfChanged(stripEl, stripHtml);
  }

  renderRoamBar(state, w);
}

function renderRoamBar(state, w) {
  const roamBar = document.getElementById('ssRoamBar');
  const badgeEl = document.getElementById('ssRoamBadge');
  const tipEl = document.getElementById('ssRoamTip');
  if (!roamBar || !badgeEl || !tipEl) return;

  const rw = state?.macroCoach?.roamWindow;
  if (!rw) {
    roamBar.classList.add('hidden');
    return;
  }

  roamBar.classList.remove('hidden');
  roamBar.className = `ss-roam-bar ${rw.severity || 'neutral'}`;

  let badge = rw.badge || '🏃 ROAM WINDOW';
  let tip = rw.tip || '—';

  // Smooth 1s ticking & lane-override alignment
  if (rw.state === 'OPEN' && w) {
    const winSec = Math.max(18, Math.min(38, (Number(w.nextCannonArriveInSec) || 24) + 6));
    badge = `🏃 ROAM / DEEP WARD (~${winSec}s)`;
  } else if (rw.state === 'SHORT' && w) {
    const nextSec = Math.max(0, Math.round(Number(w.nextLaneInSec) || 0));
    badge = `👁️ SHORT WINDOW (~${nextSec}s)`;
  } else if (rw.state === 'RETURN' && w) {
    const nextSec = Math.max(0, Math.round(Number(w.nextLaneInSec) || 0));
    badge = `↩️ RETURN IN ${nextSec}s`;
    tip = String(tip).replace(/in \d+s/, `in ${nextSec}s`);
  }

  badgeEl.textContent = badge;
  tipEl.textContent = tip;
}

function escapeHtmlText(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderMacroCoachPanel(state, elapsedSec = 0) {
  const panel = document.getElementById('ssMacroPanel');
  if (!panel) return;

  const mc = state?.macroCoach;
  if (!mc) {
    panel.classList.add('hidden');
    return;
  }

  panel.classList.remove('hidden');
  const oc = mc.objectiveCall || {};
  const soul = mc.soulStatus || {};
  const plates = mc.plates || {};
  const spikes = mc.enemySpikes || {};

  // Header Pills
  const countPill = document.getElementById('ssMacroCountPill');
  if (countPill) {
    const aAlive = oc.alliesAlive ?? 5;
    const eAlive = oc.enemiesAlive ?? 5;
    countPill.textContent = `${aAlive}v${eAlive}`;
    countPill.className = 'ss-macro-pill' + (aAlive > eAlive ? ' force' : aAlive < eAlive ? ' trade' : '');
  }

  const dragonPill = document.getElementById('ssMacroDragonPill');
  if (dragonPill) {
    if (soul.badge) {
      dragonPill.textContent = soul.badge;
      dragonPill.className = `ss-macro-pill soul ${soul.severity === 'danger' ? 'danger' : ''}`.trim();
    } else {
      dragonPill.textContent = `🐉 ${soul.myDragons ?? 0}–${soul.enemyDragons ?? 0}`;
      dragonPill.className = 'ss-macro-pill';
    }
  }

  const platesPill = document.getElementById('ssMacroPlatesPill');
  if (platesPill) {
    const livePlatesRem = plates.active ? Math.max(0, Math.ceil((Number(plates.remainingSec) || 0) - elapsedSec)) : 0;
    if (plates.active && livePlatesRem > 0) {
      platesPill.classList.remove('hidden');
      platesPill.textContent = `🏰 Plates ${fmtMMSS(livePlatesRem)}`;
      platesPill.className = 'ss-macro-pill plates' + (livePlatesRem <= 150 ? ' urgent' : '');
    } else {
      platesPill.classList.add('hidden');
    }
  }

  // Contest vs. Trade callout
  const callBox = document.getElementById('ssMacroCallBox');
  if (callBox) callBox.className = `ss-macro-call ${oc.severity || 'even'}`;
  const titleEl = document.getElementById('ssMacroCallTitle');
  const detailEl = document.getElementById('ssMacroCallDetail');
  if (titleEl) titleEl.textContent = oc.title || '—';
  if (detailEl) detailEl.textContent = oc.detail || '—';

  renderJungleGankBox(state, elapsedSec);

  // Enemy Power-Spikes
  const spikesBox = document.getElementById('ssMacroSpikesBox');
  if (spikesBox) {
    const now = Date.now();
    const alerts = Array.isArray(spikes.alerts) ? spikes.alerts : [];
    if (alerts.length === 0) {
      setHtmlIfChanged(spikesBox, '<div class="ss-spike-empty">No critical enemy spikes (Lv.6 / Core Items / Zhonya\'s / Anti-Heal) detected.</div>');
    } else {
      const spikesHtml = alerts
        .map((a) => {
          const key = a.key || a.label;
          if (key && !seenSpikeKeys.has(key)) {
            seenSpikeKeys.set(key, now);
          }
          const firstSeen = key ? (seenSpikeKeys.get(key) || now) : now;
          const isFresh = now - firstSeen < 45000;
          const sev = a.severity || 'info';
          const freshTag = isFresh ? '<span class="ss-spike-new">NEW</span>' : '';
          return `<span class="ss-spike-chip ${sev}${isFresh ? ' fresh' : ''}">${freshTag}${escapeHtmlText(a.label)}</span>`;
        })
        .join('');
      setHtmlIfChanged(spikesBox, spikesHtml);
    }
  }
}

function renderJungleGankBox(state, elapsedSec = 0) {
  const box = document.getElementById('ssJungleGankBox');
  if (!box) return;
  const jg = state?.macroCoach?.jungleGank;
  if (!jg) {
    box.classList.add('hidden');
    return;
  }

  const now = Date.now();
  if (jg.isDead) {
    jglSpotted = null;
  } else if (jglSpotted && jglSpotted.expiresAt <= now) {
    jglSpotted = null;
  }

  box.classList.remove('hidden');

  const csPill = document.getElementById('ssJglCsPill');
  if (csPill) {
    csPill.textContent = jg.cs > 0
      ? `${jg.cs} CS • ${jg.camps} Camps`
      : `${jg.championName} Lv.${jg.level}`;
  }

  // Highlight active sighting button
  const activeSide = jglSpotted ? jglSpotted.side : null;
  box.querySelectorAll('.ss-jgl-spot-btn[data-spot]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.spot === activeSide);
  });
  const clearBtn = document.getElementById('ssJglSpotClear');
  if (clearBtn) clearBtn.classList.toggle('hidden', !activeSide);

  let severity = jg.severity || 'info';
  let badge = jg.badge || '🌲 JGL GANK TIMER';
  let title = jg.title || '—';
  let detail = jg.detail || '—';

  const liveCd = Math.max(0, Math.ceil((Number(jg.countdownSec) || 0) - elapsedSec));
  if (jg.state === 'DEAD_SAFE') {
    badge = `🟢 JGL DEAD — SAFE (~${fmtMMSS(liveCd)})`;
  } else if (jg.state === 'WARD_NOW') {
    badge = `🟡 WARD NOW — Gank in ~${fmtMMSS(liveCd)}`;
  } else if (jg.state === 'GANK_DANGER_1') {
    badge = `🚨 GANK DANGER #1 (${fmtMMSS(liveCd)})`;
  } else if (jg.state === 'RESET_WINDOW') {
    badge = `🔵 RESET / 2ND CLEAR (~${fmtMMSS(liveCd)})`;
  } else if (jg.state === 'GANK_DANGER_2') {
    badge = `🟡 2ND GANK WAVE (${fmtMMSS(liveCd)})`;
  } else if (jg.state === 'PRE_CLEAR') {
    const liveWard = Math.max(0, Math.ceil((Number(jg.wardInSec) || 0) - elapsedSec));
    title = `Ward in ${fmtMMSS(liveWard)} • 1st gank window from ~${fmtMMSS((Number(state.gameTime) || 0) + elapsedSec + liveCd)}`;
  }

  // Optional 1-click sighting override
  if (jglSpotted && !jg.isDead) {
    const remSec = Math.max(1, Math.ceil((jglSpotted.expiresAt - now) / 1000));
    const myPos = String(state?.activePlayer?.position || '').toUpperCase();
    const side = jglSpotted.side;
    const isBot = myPos === 'BOTTOM' || myPos === 'UTILITY';
    const isTop = myPos === 'TOP';
    const isMid = myPos === 'MIDDLE';
    const isOpposite = (side === 'TOP' && isBot) || (side === 'BOT' && isTop);
    const isSame = (side === 'TOP' && isTop) || (side === 'BOT' && isBot) || (side === 'MID' && isMid);

    if (isOpposite) {
      severity = 'safe';
      badge = `🟢 SAFE (~${remSec}s) — ${jg.championName} spotted ${side}!`;
      title = 'Enemy jungler on the opposite side of the map';
      detail = 'Safe to pressure lane, trade, or drop deep vision!';
    } else if (isSame) {
      severity = 'danger';
      badge = `🚨 WARNING (${remSec}s) — ${jg.championName} ${side}!`;
      title = `Enemy jungler on your side (${side})`;
      detail = 'Back off immediately, check bushes/flanks & hold your all-in!';
    } else {
      severity = 'info';
      badge = `👁️ ${jg.championName} spotted ${side} (${remSec}s)`;
      title = `Recently spotted ${side}`;
      detail = 'Keep an eye on river transitions & next camp.';
    }
  }

  box.className = `ss-jgl-gank ${severity}`;
  document.getElementById('ssJglGankBadge').textContent = badge;
  document.getElementById('ssJglGankTitle').textContent = title;
  const clearHint = state?.enemyJglClear
    ? ` • Zen'Kih fastest: ${state.enemyJglClear.time} (${state.enemyJglClear.startCamp || 'Standard'} start)`
    : '';
  document.getElementById('ssJglGankDetail').textContent = `${detail}${clearHint}`;
}

function renderInGame(state) {
  document.getElementById('ssViewWaiting').classList.add('hidden');
  document.getElementById('ssViewChampSelect').classList.add('hidden');
  document.getElementById('ssViewInGame').classList.remove('hidden');

  document.getElementById('ssPhasePill').textContent = 'LIVE IN-GAME';
  document.getElementById('ssClock').textContent = fmtMMSS(state.gameTime || 0);
  updateTabOcrButton(state.autoPingStatus);
  renderOcrDebug(state);
  if ((Number(state.gameTime) || 0) < 30) {
    seenSpikeKeys.clear();
    jglSpotted = null;
  }
  clearTimeout(autoAiDebounceTimer);
  lastAutoAiSig = '';
  document.getElementById('ssAiChampResult')?.classList.add('hidden');
  renderWardBanner(state.wardBaseAlert);
  renderWavePanel(state);
  renderMacroCoachPanel(state, 0);
  renderActiveTimersStrip();
  renderEnemyCards(state);
  renderBuildAdvisor(state.buildAnalysis);

  // Objectives
  renderObjectiveCard('ssObjDragonCard', 'ssObjDragonTimer', state.objectives?.dragon);
  renderObjectiveCard('ssObjBaronCard', 'ssObjBaronTimer', state.objectives?.baron);
  if (state.objectives?.topPit) {
    document.getElementById('ssObjPitIcon').textContent = state.objectives.topPit.icon || '🐛';
    document.getElementById('ssObjPitName').textContent = state.objectives.topPit.name || 'Voidgrubs';
    renderObjectiveCard('ssObjPitCard', 'ssObjPitTimer', state.objectives.topPit);
  }
  updateBuffTimersUi();

  // Personal & Ward status
  const ap = state.activePlayer || {};
  document.getElementById('ssMeTitle').textContent = `${ap.championName || 'YOU'} • LIVE & WARDS`;
  document.getElementById('ssMeKda').textContent = `${ap.kills || 0}/${ap.deaths || 0}/${ap.assists || 0}`;
  document.getElementById('ssMeKdaRatio').textContent = `${ap.kdaRatio ?? '0.00'} KDA`;
  document.getElementById('ssMeGold').textContent = `${Math.floor(ap.currentGold || 0)}g`;
  document.getElementById('ssMeGoldHint').textContent = ap.currentGold >= 75 ? 'Enough for a Control Ward!' : '75g = Control Ward';
  document.getElementById('ssMeVision').textContent = `${ap.wardScore ?? 0}`;
  document.getElementById('ssMeCs').textContent = `${ap.creepScore || 0} CS (${ap.csPerMin || 0}/m)`;

  const cwPill = document.getElementById('ssControlWardPill');
  if (cwPill) {
    if (ap.hasControlWard) {
      cwPill.textContent = '🩷 Control Ward: YES';
      cwPill.className = 'ss-cw-pill yes';
    } else {
      cwPill.textContent = '🩷 Control Ward: NO';
      cwPill.className = 'ss-cw-pill no';
    }
  }

  // Stack Pace
  const stackBox = document.getElementById('ssStackBox');
  const sp = state.liveStackPace;
  if (stackBox) {
    if (sp) {
      stackBox.classList.remove('hidden');
      document.getElementById('ssStackTitle').textContent = `${sp.champion?.name || ''} • ${sp.currentStacks} ${sp.champion?.unit || 'Stacks'}`;
      document.getElementById('ssStackRate').textContent = `${sp.stacksPerMin}/m (Target ${sp.targetAtNow})`;
      document.getElementById('ssStackFill').style.width = `${Math.min(100, Math.max(4, sp.pacePct || 0))}%`;
      const sign = sp.delta >= 0 ? '+' : '';
      document.getElementById('ssStackSub').textContent = `${sign}${sp.delta} vs Target Pace${sp.nextMilestone ? ` • ${sp.nextMilestone} @~${sp.etaMinute ?? '?'}m` : ''}`;
    } else {
      stackBox.classList.add('hidden');
    }
  }

  // Recent TAB-ping box
  const pingBox = document.getElementById('ssLastPingBox');
  if (pingBox) {
    if (lastPingText && Date.now() < lastPingUntil) {
      pingBox.classList.remove('hidden');
      document.getElementById('ssLastPingText').textContent = lastPingText;
    } else {
      pingBox.classList.add('hidden');
    }
  }
}

function renderBuildAdvisor(build) {
  const panel = document.getElementById('ssBuildPanel');
  if (!panel) return;
  if (!build) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');

  const archEl = document.getElementById('ssBuildArchetype');
  if (archEl) archEl.textContent = build.archetype || 'CORE';

  const srcPill = document.getElementById('ssBuildSourcePill');
  if (srcPill) {
    const src = build.buildSource;
    if (src && src.name === 'Custom Set') {
      srcPill.textContent = `🛠️ Custom Set${src.title ? `: ${src.title}` : ''}`;
      srcPill.classList.remove('fallback', 'hidden');
    } else if (src && src.name === 'Lolalytics') {
      const parts = [`📊 Lolalytics${src.patch ? ` ${src.patch}` : ''}`];
      if (src.tier) parts.push(src.tier);
      if (src.winrate !== null && src.winrate !== undefined) parts.push(`${src.winrate}% WR`);
      srcPill.textContent = parts.join(' • ');
      srcPill.classList.remove('fallback', 'hidden');
    } else {
      srcPill.textContent = '⚙️ Local (Fallback)';
      srcPill.classList.add('fallback');
      srcPill.classList.remove('hidden');
    }
  }

  // 1. Enemy Damage Split & Threat Alerts
  const threat = build.threatAnalysis || { adPercent: 50, apPercent: 50, alerts: [] };
  const adLabel = document.getElementById('ssEnemyAdLabel');
  const apLabel = document.getElementById('ssEnemyApLabel');
  const adBar = document.getElementById('ssEnemyAdBar');
  const apBar = document.getElementById('ssEnemyApBar');
  if (adLabel) adLabel.textContent = `Enemy AD: ${threat.adPercent}%`;
  if (apLabel) apLabel.textContent = `AP: ${threat.apPercent}%`;
  if (adBar) adBar.style.width = `${threat.adPercent}%`;
  if (apBar) apBar.style.width = `${threat.apPercent}%`;

  const alertsRow = document.getElementById('ssThreatAlertsRow');
  if (alertsRow) {
    const alertsHtml = (threat.alerts || [])
      .map(
        (a) =>
          `<span class="ss-threat-badge ${escapeHtmlText(a.type || 'warning')}" title="${escapeHtmlText(a.detail || '')}">⚠️ ${escapeHtmlText(a.label)}</span>`
      )
      .join('');
    setHtmlIfChanged(alertsRow, alertsHtml);
  }

  // 2. Owned Inventory (6 Slots + Trinket)
  const ownedContainer = document.getElementById('ssOwnedItemsContainer');
  if (ownedContainer) {
    const slots = [];
    const invSlots = build.inventorySlots || build.currentItems || [];
    for (let i = 0; i < 6; i++) {
      const item = invSlots[i];
      if (item) {
        const countBadge = item.count > 1 ? `<span class="ss-slot-count">${item.count}</span>` : '';
        slots.push(
          `<div class="ss-owned-slot" title="${escapeHtmlText(item.name)} (${item.cost || 0} G)"><img src="${escapeHtmlText(item.icon)}" alt="${escapeHtmlText(item.name)}" />${countBadge}</div>`
        );
      } else {
        slots.push(`<div class="ss-owned-slot" title="Empty Slot ${i + 1}"></div>`);
      }
    }
    const trinket = build.trinketSlot;
    if (trinket) {
      slots.push(
        `<div class="ss-owned-slot trinket" title="Trinket: ${escapeHtmlText(trinket.name)}"><img src="${escapeHtmlText(trinket.icon)}" alt="${escapeHtmlText(trinket.name)}" /></div>`
      );
    } else {
      slots.push('<div class="ss-owned-slot trinket" title="No Trinket"></div>');
    }
    setHtmlIfChanged(ownedContainer, slots.join(''));
  }

  // 3. Recall / Buy Window Banner
  const banner = document.getElementById('ssRecallAdviceBanner');
  const headline = document.getElementById('ssRecallHeadline');
  const subtext = document.getElementById('ssRecallSubtext');
  const advice = build.recallAdvice || {};
  if (banner && headline && subtext) {
    banner.className = `ss-recall-banner ${String(advice.status || 'FARM').toLowerCase()}`;
    headline.textContent = advice.headline || '';
    subtext.textContent = advice.subtext || '';
  }

  // 3b. Live Lolalytics Runes & Skill Priority strip
  const runesBox = document.getElementById('ssBuildRunesBox');
  if (runesBox) {
    const rr = build.recommendedRunes;
    if (rr && (rr.keystoneName || rr.perkPreview)) {
      runesBox.classList.remove('hidden');
      const wrTxt = rr.winrate !== null && rr.winrate !== undefined ? ` • ${rr.winrate}% WR` : '';
      document.getElementById('ssBuildRunesTitle').textContent = `⚡ ${rr.keystoneName || 'Runes'} (${rr.summary || 'Lolalytics'}${wrTxt})`;
      document.getElementById('ssBuildSkillOrder').textContent = build.skillOrder ? `Skill: ${build.skillOrder}` : 'Q > W > E';
      document.getElementById('ssBuildRunesPreview').textContent = rr.perkPreview || '';
    } else {
      runesBox.classList.add('hidden');
    }
  }

  // 4. Recommended Next Items
  const nextContainer = document.getElementById('ssNextItemsContainer');
  if (nextContainer) {
    const nextHtml = (build.nextItems || [])
      .map((item, idx) => {
        let goldBadgeHtml = '';
        if (item.canAffordFull) {
          goldBadgeHtml = `<span class="ss-buy-tag ready">BUY NOW (${item.remainingCost} G)</span>`;
        } else if (item.nextComponentBuy && item.nextComponentBuy.canAfford) {
          goldBadgeHtml = `<span class="ss-buy-tag comp">Component: ${escapeHtmlText(item.nextComponentBuy.name)} (${item.nextComponentBuy.cost} G)</span>`;
        } else {
          goldBadgeHtml = `<span class="ss-buy-tag missing">Need ${item.goldNeeded} G (${item.remainingCost} G)</span>`;
        }
        const ownedCompHint =
          item.ownedComponents && item.ownedComponents.length > 0
            ? `<div class="ss-rec-comp-owned">✓ Owned: ${escapeHtmlText(item.ownedComponents.join(', '))}</div>`
            : '';
        return `
          <div class="ss-rec-card ${idx === 0 ? 'primary-rec' : ''} ${item.canAffordFull ? 'affordable' : ''}">
            <img class="ss-rec-icon" src="${escapeHtmlText(item.icon)}" alt="${escapeHtmlText(item.name)}" />
            <div class="ss-rec-info">
              <div class="ss-rec-top">
                <span class="ss-rec-cat">${escapeHtmlText(item.category)}</span>
                ${goldBadgeHtml}
              </div>
              <div class="ss-rec-name">${escapeHtmlText(item.name)}</div>
              <div class="ss-rec-reason">${escapeHtmlText(item.reason)}</div>
              ${ownedCompHint}
            </div>
          </div>
        `;
      })
      .join('');
    setHtmlIfChanged(nextContainer, nextHtml);
  }
}

function formatAiMarkdown(text) {
  return escapeHtmlText(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

async function triggerSecondScreenAiCoach(type, payload, btnEl, resultEl) {
  if (!btnEl || !resultEl || aiRequestInFlight) return;
  aiRequestInFlight = true;
  const origText = btnEl.textContent;
  btnEl.disabled = true;
  btnEl.textContent = '⏳ Analyzing...';
  resultEl.classList.remove('hidden');
  resultEl.innerHTML = '<div class="ss-ai-card-head"><span>🤖 AI COACH THINKING...</span></div><div class="ss-ai-body" style="color:#94a3b8;">Loading coaching analysis...</div>';

  let res;
  try {
    res = await window.poromac.runAiAnalysis({ type, payload });
  } catch (err) {
    res = { ok: false, error: err?.message || 'AI connection error.' };
  } finally {
    aiRequestInFlight = false;
    btnEl.disabled = false;
    btnEl.textContent = origText;
  }

  if (!res?.ok) {
    resultEl.innerHTML = `
      <div class="ss-ai-card-head">
        <span>⚠️ AI COACH NOTICE</span>
        <button type="button" class="ss-ai-close" title="Hide">✕</button>
      </div>
      <div class="ss-ai-error">${formatAiMarkdown(res?.error || 'Unknown error')}</div>
    `;
  } else {
    const runeBarHtml = res.aiRunePage
      ? `
        <div class="ss-ai-rune-bar">
          <span style="font-size:11.5px;color:#fde68a;font-weight:700;">⚡ ${formatAiMarkdown(res.aiRunePage.summary || res.aiRunePage.name)}</span>
          ${res.aiRunePage.perkPreview ? `<div class="ss-ai-rune-preview">${formatAiMarkdown(res.aiRunePage.perkPreview)}</div>` : ''}
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            <button type="button" class="ss-crb-btn primary ss-ai-import-runes-btn">⚡ Import AI Runes to LoL</button>
            ${res.aiRunePage.spells ? '<button type="button" class="ss-crb-btn secondary ss-ai-import-spells-btn">✨ Set AI Spells</button>' : ''}
          </div>
          <div class="ss-ai-import-feedback" style="width:100%;font-size:11px;color:#6ee7b7;display:none;"></div>
        </div>
      `
      : '';

    resultEl.innerHTML = `
      <div class="ss-ai-card-head">
        <span>✨ AI COACH (${escapeHtmlText(res.provider)} • ${escapeHtmlText(res.model)})</span>
        <button type="button" class="ss-ai-close" title="Hide">✕</button>
      </div>
      <div class="ss-ai-body">${formatAiMarkdown(res.text)}</div>
      ${runeBarHtml}
    `;

    if (res.aiRunePage) {
      const fbEl = resultEl.querySelector('.ss-ai-import-feedback');
      const showFb = (msg, isErr = false) => {
        if (!fbEl) return;
        fbEl.style.display = 'block';
        fbEl.style.color = isErr ? '#f87171' : '#6ee7b7';
        fbEl.textContent = msg;
      };
      resultEl.querySelector('.ss-ai-import-runes-btn')?.addEventListener('click', async () => {
        showFb('⏳ Importing AI rune page into League Client...');
        const imp = await window.poromac.importRunes(res.aiRunePage);
        if (imp?.ok) {
          showFb(`✅ "${res.aiRunePage.name}" imported & activated in League of Legends!`);
        } else {
          showFb(`❌ Import failed: ${imp?.error || 'League Client not ready'}`, true);
        }
      });
      if (res.aiRunePage.spells) {
        resultEl.querySelector('.ss-ai-import-spells-btn')?.addEventListener('click', async () => {
          showFb('⏳ Setting Summoner Spells...');
          const sp = await window.poromac.importSpells(res.aiRunePage.spells);
          if (sp?.ok) {
            showFb('✅ AI Summoner Spells set in Champ Select!');
          } else {
            showFb(`❌ Could not set spells: ${sp?.error || 'Error'}`, true);
          }
        });
      }
    }
  }

  resultEl.querySelector('.ss-ai-close')?.addEventListener('click', () => {
    resultEl.classList.add('hidden');
  });
}

function renderDraftCard(item, idx) {
  return `
    <div class="ss-draft-card">
      <div class="ss-draft-rank">#${idx + 1}</div>
      <img src="${escapeHtmlText(item.icon || '')}" alt="${escapeHtmlText(item.name || '')}" />
      <div class="ss-draft-body">
        <div class="ss-draft-card-top">
          <span class="ss-draft-name">${escapeHtmlText(item.name || '')}</span>
          <span class="ss-draft-fit">${item.matchPct ?? 80}% Fit</span>
        </div>
        <div class="ss-draft-badges">
          <span class="ss-draft-match-badge">${escapeHtmlText(item.badge || '')}</span>
          <span style="color:#94a3b8;">${escapeHtmlText(item.dmg || '')}</span>
        </div>
        <div class="ss-draft-reason">${escapeHtmlText(item.reason || '')}</div>
      </div>
    </div>
  `;
}

function renderDraftAdvisor(data) {
  const wrap = document.getElementById('ssChampDraftAdvisor');
  if (!wrap || !data) return;
  const autoRole = data.myPosition || 'MIDDLE';
  const effectiveRole = selectedDraftRole === 'AUTO' ? autoRole : selectedDraftRole;
  const draft = data.draftByRole?.[effectiveRole] || data.draftRecommendations;
  if (!draft) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');

  const roleNames = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'ADC', UTILITY: 'Support' };
  const autoBtn = document.querySelector('#ssDraftRoleChips .ss-dchip[data-drole="AUTO"]');
  if (autoBtn) autoBtn.textContent = `Auto (${roleNames[autoRole] || autoRole})`;

  const metaEl = document.getElementById('ssDraftMetaStrip');
  if (metaEl) {
    const pills = [];
    pills.push(`<span class="ss-draft-pill">Role: <strong>${roleNames[effectiveRole] || effectiveRole}</strong></span>`);
    pills.push(`<span class="ss-draft-pill">Team: ${(draft.allyChamps || []).length ? escapeHtmlText(draft.allyChamps.join(', ')) : 'no picks yet'}</span>`);
    pills.push(`<span class="ss-draft-pill">Enemy: ${(draft.enemyChamps || []).length ? escapeHtmlText(draft.enemyChamps.join(', ')) : 'no picks yet'}</span>`);
    if ((draft.bannedChamps || []).length) {
      pills.push(`<span class="ss-draft-pill">Bans: ${escapeHtmlText(draft.bannedChamps.slice(0, 6).join(', '))}${draft.bannedChamps.length > 6 ? '…' : ''}</span>`);
    }
    for (const warn of draft.teamWarnings || []) {
      pills.push(`<span class="ss-draft-pill warn">${escapeHtmlText(warn)}</span>`);
    }
    setHtmlIfChanged(metaEl, pills.join(''));
  }

  const cSub = document.getElementById('ssDraftCounterSub');
  if (cSub) cSub.textContent = draft.modeCounter === 'blind' ? 'Safe blind picks' : `vs ${draft.enemyChamps.length} enemy pick(s)`;
  const sSub = document.getElementById('ssDraftSynergySub');
  if (sSub) sSub.textContent = draft.modeSynergy === 'blind' ? 'Flexible team picks' : `with ${draft.allyChamps.length} ally pick(s)`;

  const cList = document.getElementById('ssDraftCountersList');
  if (cList) setHtmlIfChanged(cList, (draft.topCounters || []).map((it, i) => renderDraftCard(it, i)).join(''));
  const sList = document.getElementById('ssDraftSynergiesList');
  if (sList) setHtmlIfChanged(sList, (draft.topSynergies || []).map((it, i) => renderDraftCard(it, i)).join(''));
}

function updateAutoAiButtonUi() {
  const btn = document.getElementById('ssAutoAiToggle');
  if (!btn) return;
  btn.textContent = autoChampSelectAi ? '🤖 Auto-AI: ON' : '🤖 Auto-AI: OFF';
  btn.classList.toggle('on', autoChampSelectAi);
}

function scheduleAutoChampSelectAi(state) {
  if (!autoChampSelectAi || !state || state.phase !== 'ChampSelect' || aiRequestInFlight) return;
  const effectiveRole = selectedDraftRole && selectedDraftRole !== 'AUTO' ? selectedDraftRole : (state.myPosition || 'MIDDLE');
  const myChamp = state.myChampion?.name || state.myBuildPreset?.championName || '';
  const allies = [...(state.allyLobbyChamps || [])].sort().join(',');
  const enemies = [...(state.enemyTeamChamps || [])].sort().join(',');
  const draftSig = `${effectiveRole}|${myChamp}|A:${allies}|E:${enemies}`;
  if (draftSig === lastAutoAiSig) return;

  clearTimeout(autoAiDebounceTimer);
  const elapsed = Date.now() - lastAutoAiRunAt;
  const waitMs = Math.max(2500, elapsed < 12000 ? 12000 - elapsed : 2500);

  autoAiDebounceTimer = setTimeout(async () => {
    if (!autoChampSelectAi || !latestState || latestState.phase !== 'ChampSelect' || aiRequestInFlight) return;
    if (!aiConfigReady) {
      try {
        const cfgRes = await window.poromac.getAiConfig?.();
        const cfg = cfgRes?.config || cfgRes || {};
        aiConfigReady = Boolean(cfg.hasKey || cfg.provider === 'ollama');
      } catch (_e) {
        aiConfigReady = false;
      }
      if (!aiConfigReady) {
        const resultEl = document.getElementById('ssAiChampResult');
        if (resultEl) {
          resultEl.classList.remove('hidden');
          resultEl.innerHTML = '<div class="ss-ai-card-head"><span>🤖 AUTO-AI READY</span></div><div class="ss-ai-body" style="color:#94a3b8;">Add a Gemini/OpenAI API key or local Ollama under <b>⚙️ Settings</b> — PoroMac will then analyze every Champ Select automatically.</div>';
        }
        lastAutoAiSig = draftSig;
        return;
      }
    }

    const activeRole = selectedDraftRole && selectedDraftRole !== 'AUTO' ? selectedDraftRole : (latestState.myPosition || 'MIDDLE');
    const activeChamp = latestState.myChampion?.name || latestState.myBuildPreset?.championName || '';
    const mode = activeChamp ? 'champSelectRunes' : 'champSelect';
    const btnEl = document.getElementById(mode === 'champSelectRunes' ? 'ssBtnAiChampRunes' : 'ssBtnAiChampCoach');
    const resultEl = document.getElementById('ssAiChampResult');
    lastAutoAiSig = draftSig;
    lastAutoAiRunAt = Date.now();
    triggerSecondScreenAiCoach(mode, { ...latestState, selectedRole: activeRole }, btnEl, resultEl);
  }, waitMs);
}

function renderChampSelect(state) {
  lastChampSelectData = state;
  document.getElementById('ssViewWaiting').classList.add('hidden');
  document.getElementById('ssViewInGame').classList.add('hidden');
  document.getElementById('ssViewChampSelect').classList.remove('hidden');
  document.getElementById('ssWardBanner').classList.add('hidden');
  document.getElementById('ssPhasePill').textContent = 'CHAMP SELECT';
  document.getElementById('ssCsMyRole').textContent = ROLE_LABELS[String(state.myPosition || '').toUpperCase()] || state.myPosition || '—';
  const timerEl = document.getElementById('ssCsTimer');
  if (timerEl) timerEl.textContent = `${state.timer || 0}s`;

  renderDraftAdvisor(state);

  // 1-Click Runes, Spells, Skill-Order & Counter/Ban Bar
  const runeBar = document.getElementById('ssChampRuneBar');
  currentChampSelectPreset = state.myBuildPreset || null;
  if (runeBar) {
    if (state.myBuildPreset) {
      runeBar.classList.remove('hidden');
      const bp = state.myBuildPreset;
      const srcSuffix = bp.source === 'Lolalytics'
        ? ` • 📊 Lolalytics${bp.patch ? ` ${bp.patch}` : ''}${bp.runeWinrate ? ` (${bp.runeWinrate}% WR)` : ''}`
        : '';
      document.getElementById('ssCrbTitle').textContent = `⚡ ${bp.championName} • ${bp.keystoneName} (${bp.summary})${srcSuffix}`;
      document.getElementById('ssCrbMeta').textContent = `Skill Order: ${bp.skillOrder} • Spells: ${(bp.spellNames || []).join(' + ')}${bp.perkPreview ? ` • ${bp.perkPreview}` : bp.tips ? ` • ${bp.tips}` : ''}`;
      const tags = [];
      if (bp.source === 'Lolalytics') {
        tags.push(`<span class="ss-crb-tag tip">📊 Live Meta${bp.tier ? ` • Tier ${escapeHtmlText(bp.tier)}` : ''}${bp.winrate ? ` • ${bp.winrate}% WR` : ''}</span>`);
      }
      const bans = state.counterAdvice?.suggestedBans || bp.bans || [];
      if (bans.length) tags.push(`<span class="ss-crb-tag">🚫 Bans: ${escapeHtmlText(bans.slice(0, 3).join(', '))}</span>`);
      for (const note of state.counterAdvice?.teamCompNotes || []) {
        tags.push(`<span class="ss-crb-tag tip">💡 ${escapeHtmlText(note)}</span>`);
      }
      setHtmlIfChanged(document.getElementById('ssCrbTags'), tags.join(''));
    } else {
      runeBar.classList.add('hidden');
    }
  }

  const clearEl = document.getElementById('ssCrbClear');
  if (clearEl) {
    const jc = state.jungleClear?.fastest;
    if (jc) {
      clearEl.classList.remove('hidden');
      const ytBtn = jc.videoUrl
        ? `<button type="button" class="ss-clear-btn yt" data-clear-yt="${escapeHtmlText(jc.videoUrl)}">▶ Watch Clear</button>`
        : '';
      const html = `<span class="ss-clear-text">🌲 Fastest Clear: <strong>${escapeHtmlText(jc.time)}</strong> (${jc.smites} Smite${jc.smites > 1 ? 's' : ''}${jc.patch ? ` • ${escapeHtmlText(jc.patch)}` : ''}) • ${escapeHtmlText(jc.path || '')}</span>${ytBtn}<button type="button" class="ss-clear-btn" data-open-clears="${escapeHtmlText(jc.champion || '')}">All Clears</button>`;
      if (setHtmlIfChanged(clearEl, html)) {
        clearEl.querySelector('[data-clear-yt]')?.addEventListener('click', (e) => {
          const url = e.currentTarget.getAttribute('data-clear-yt');
          if (url) window.poromac.openExternal?.(url);
        });
        clearEl.querySelector('[data-open-clears]')?.addEventListener('click', (e) => {
          const champ = e.currentTarget.getAttribute('data-open-clears');
          window.poromac.openMetaWindow?.({ championName: champ || null, view: 'clears' });
        });
      }
    } else {
      clearEl.classList.add('hidden');
      setHtmlIfChanged(clearEl, '');
    }
  }

  // Full Porofessor-style Team Scouting Cards
  const allyEl = document.getElementById('ssCsAllyList');
  if (allyEl) {
    const allyHtml = (state.myTeam || [])
      .map((p) => {
        const wr = Number(p.winrate ?? 50);
        const wrClass = wr >= 55 ? 'high' : wr <= 47 ? 'low' : '';
        const totalGames = (p.wins || 0) + (p.losses || 0);
        const tagsHtml = (p.tags || [])
          .map((t) => `<span class="ss-poro-tag ${escapeHtmlText(t.type || 'neutral')}">${escapeHtmlText(t.label)}</span>`)
          .join('');
        return `<div class="ss-scout-card ${p.isMe ? 'me' : ''}">
          <div class="ss-scout-top">
            <div class="ss-scout-ident">
              ${p.champion?.icon ? `<img src="${escapeHtmlText(p.champion.icon)}" alt="" />` : ''}
              <div style="min-width:0;">
                <div class="ss-scout-role">${escapeHtmlText(ROLE_LABELS[String(p.position || '').toUpperCase()] || p.position || 'FLEX')} • ${escapeHtmlText(p.champion?.name || 'Selecting...')}</div>
                <div class="ss-scout-name" title="${escapeHtmlText(p.summonerName || '')}">${p.isMe ? '⭐ ' : ''}${escapeHtmlText(p.summonerName || '')}</div>
              </div>
            </div>
            <div class="ss-scout-rank">
              <strong>${escapeHtmlText(p.rank || 'Unranked')}</strong>
              <small>${p.lp || 0} LP</small>
            </div>
          </div>
          <div class="ss-wr-box">
            <div class="ss-wr-row">
              <span>WR (${totalGames}G): <strong class="${wrClass}">${wr}%</strong></span>
              <span>KDA: <strong>${escapeHtmlText(p.recentKda || '—')}</strong> (${p.kdaRatio ?? '—'})</span>
            </div>
            <div class="ss-wr-bar"><div class="ss-wr-fill" style="width:${Math.min(100, Math.max(10, wr))}%"></div></div>
          </div>
          ${tagsHtml ? `<div class="ss-scout-tags">${tagsHtml}</div>` : ''}
        </div>`;
      })
      .join('');
    setHtmlIfChanged(allyEl, allyHtml);
  }

  const enemyEl = document.getElementById('ssCsEnemyList');
  if (enemyEl) {
    const names = state.enemyTeamChamps || [];
    const enemyHtml = names.length
      ? names.map((n) => `<div class="ss-cs-row"><div class="ss-cs-name">⚔️ ${escapeHtmlText(n)}</div></div>`).join('')
      : '<div style="color:#94a3b8;font-size:13px;">Waiting for enemy picks...</div>';
    setHtmlIfChanged(enemyEl, enemyHtml);
  }

  const bansEl = document.getElementById('ssCsBansRow');
  if (bansEl) {
    const bans = state.bannedChamps || [];
    if (bans.length > 0) {
      bansEl.classList.remove('hidden');
      bansEl.textContent = `🚫 Bans: ${bans.join(', ')}`;
    } else {
      bansEl.classList.add('hidden');
    }
  }

  scheduleAutoChampSelectAi(state);
}

function renderWaiting(state) {
  clearTimeout(autoAiDebounceTimer);
  lastAutoAiSig = '';
  document.getElementById('ssViewChampSelect').classList.add('hidden');
  document.getElementById('ssViewInGame').classList.add('hidden');
  document.getElementById('ssViewWaiting').classList.remove('hidden');
  document.getElementById('ssWardBanner').classList.add('hidden');
  document.getElementById('ssPhasePill').textContent = state?.connected ? (state.phase || 'LOBBY') : 'READY';
  const titleEl = document.getElementById('ssWaitTitle');
  const subEl = document.getElementById('ssWaitSub');
  if (state?.connected) {
    if (titleEl) titleEl.textContent = `League Client detected (${state.summoner || 'Connected'})`;
    if (subEl) subEl.textContent = `Current phase: ${state.phase || 'Lobby'}. Once you enter Champion Select, scouting, Draft Advisor, rune import & AI Coach will appear here — and in-game it switches to summoner timers, Macro Coach & Build Advisor.`;
  } else {
    if (titleEl) titleEl.textContent = '2nd Screen Live Companion Ready';
    if (subEl) subEl.textContent = 'Launch League of Legends — once you enter a lobby, Champ Select, or a match, this dashboard switches automatically.';
  }
  const meta = document.getElementById('ssWaitMeta');
  if (meta) {
    meta.textContent = state?.connected
      ? `Connected to League Client (${state.summoner || state.phase || 'Lobby'})`
      : 'Waiting for League Client / Live Match...';
  }
}

// Smooth 1-second timer tick for crisp countdowns even between 2s LCU polls
setInterval(() => {
  if (latestState && latestState.phase === 'InProgress') {
    const elapsed = lastStateReceivedAt ? Math.min(3, Math.max(0, (Date.now() - lastStateReceivedAt) / 1000)) : 0;
    renderActiveTimersStrip();
    renderEnemyCards(latestState);
    updateBuffTimersUi();
    renderWavePanel(latestState);
    renderMacroCoachPanel(latestState, elapsed);
  }
}, 1000);

// Events from main process
window.poromac.onLeagueStateUpdate((state) => {
  if (state.phase !== 'InProgress') {
    seenSpikeKeys.clear();
    jglSpotted = null;
  }
  latestState = state;
  lastStateReceivedAt = Date.now();
  if (state.phase === 'InProgress') {
    renderInGame(state);
  } else if (state.phase === 'ChampSelect') {
    renderChampSelect(state);
  } else {
    renderWaiting(state);
  }
});

window.poromac.onSummonerTimersSync((timers) => {
  syncedTimers = timers && typeof timers === 'object' ? timers : {};
  if (latestState && latestState.phase === 'InProgress') {
    renderActiveTimersStrip();
    renderEnemyCards(latestState);
  }
});

window.poromac.onEnemySpellPingDetected((ping) => {
  const copySuffix = ping.copiedCallout ? ` • 📋 Copied: ${ping.copiedCallout}` : '';
  lastPingText = `👁 TAB-Click detected: ${ping.championName} ${ping.spellName} (${ping.effectiveCdSec}s CD)${copySuffix}`;
  lastPingUntil = Date.now() + 9000;
  const pingBox = document.getElementById('ssLastPingBox');
  if (pingBox) {
    pingBox.classList.remove('hidden');
    document.getElementById('ssLastPingText').textContent = lastPingText;
  }
});

function updateAutoCopyButtonUi() {
  const btn = document.getElementById('ssAutoCopyToggle');
  if (!btn) return;
  btn.textContent = autoCopyEnabled ? '📋 Auto-Copy: ON' : '📋 Auto-Copy: OFF';
  btn.classList.toggle('on', autoCopyEnabled);
}

window.poromac.onSettingsUpdated((settings) => {
  if (typeof settings?.wardBaseSound === 'boolean') {
    soundEnabled = settings.wardBaseSound;
    const btn = document.getElementById('ssSoundToggle');
    if (btn) btn.textContent = soundEnabled ? '🔔 Sound: ON' : '🔕 Sound: OFF';
  }
  if (typeof settings?.autoCopySpellCallout === 'boolean') {
    autoCopyEnabled = settings.autoCopySpellCallout;
    updateAutoCopyButtonUi();
  }
  if (typeof settings?.autoChampSelectAi === 'boolean') {
    autoChampSelectAi = settings.autoChampSelectAi;
    updateAutoAiButtonUi();
  }
});

// UI controls
document.getElementById('ssTabOcrBtn')?.addEventListener('click', () => {
  if (latestState?.autoPingStatus === 'no-permission') {
    window.poromac.openScreenRecordingSettings();
  }
});

document.getElementById('ssSoundToggle')?.addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  document.getElementById('ssSoundToggle').textContent = soundEnabled ? '🔔 Sound: ON' : '🔕 Sound: OFF';
  window.poromac.saveSettings({ wardBaseSound: soundEnabled });
});

document.getElementById('ssWaveLaneToggle')?.addEventListener('click', () => {
  const cur = waveLaneOverride || latestState?.waveTimer?.lane || 'mid';
  waveLaneOverride = cur === 'side' ? 'mid' : 'side';
  if (latestState) renderWavePanel(latestState);
});

document.getElementById('ssSummonerPadBtn')?.addEventListener('click', () => {
  window.poromac.toggleSummonerPad();
});

document.getElementById('ssMoveMonitorBtn')?.addEventListener('click', () => {
  window.poromac.moveSecondScreenNextDisplay();
});

document.getElementById('ssOpenHubBtn')?.addEventListener('click', () => {
  window.poromac.openProfileWindow();
});

document.getElementById('ssOpenMetaBtn')?.addEventListener('click', () => {
  window.poromac.openMetaWindow?.();
});

document.getElementById('ssSettingsBtn')?.addEventListener('click', () => {
  window.poromac.openSettings?.();
});

// Champ Select Draft Role Switcher
document.querySelectorAll('#ssDraftRoleChips .ss-dchip').forEach((btn) => {
  btn.addEventListener('click', () => {
    selectedDraftRole = btn.dataset.drole || 'AUTO';
    document.querySelectorAll('#ssDraftRoleChips .ss-dchip').forEach((b) => b.classList.toggle('active', b === btn));
    if (lastChampSelectData) renderDraftAdvisor(lastChampSelectData);
  });
});

// 1-Click Rune & Spell Import in Champ Select
document.getElementById('ssBtnImportRunes')?.addEventListener('click', async () => {
  const fb = document.getElementById('ssCrbFeedback');
  if (!currentChampSelectPreset?.runePage) return;
  const res = await window.poromac.importRunes?.(currentChampSelectPreset.runePage);
  if (fb) {
    fb.textContent = res?.ok ? '✅ Runes imported!' : `⚠️ ${res?.error || 'Error'}`;
    fb.style.color = res?.ok ? '#6ee7b7' : '#f87171';
    fb.classList.remove('hidden');
    clearTimeout(fb._t);
    fb._t = setTimeout(() => fb.classList.add('hidden'), 4000);
  }
});

document.getElementById('ssBtnImportSpells')?.addEventListener('click', async () => {
  const fb = document.getElementById('ssCrbFeedback');
  if (!currentChampSelectPreset?.spells?.length) return;
  const [spell1Id, spell2Id] = currentChampSelectPreset.spells;
  const res = await window.poromac.importSpells?.({ spell1Id, spell2Id });
  if (fb) {
    fb.textContent = res?.ok ? '✅ Spells set!' : `⚠️ ${res?.error || 'Error'}`;
    fb.style.color = res?.ok ? '#6ee7b7' : '#f87171';
    fb.classList.remove('hidden');
    clearTimeout(fb._t);
    fb._t = setTimeout(() => fb.classList.add('hidden'), 4000);
  }
});

document.getElementById('ssAutoAiToggle')?.addEventListener('click', () => {
  autoChampSelectAi = !autoChampSelectAi;
  updateAutoAiButtonUi();
  window.poromac.saveSettings({ autoChampSelectAi });
  if (autoChampSelectAi && latestState?.phase === 'ChampSelect') {
    lastAutoAiSig = '';
    scheduleAutoChampSelectAi(latestState);
  } else if (!autoChampSelectAi) {
    clearTimeout(autoAiDebounceTimer);
  }
});

// On-Demand AI Coach in Champ Select
document.getElementById('ssBtnAiChampCoach')?.addEventListener('click', () => {
  if (!lastChampSelectData) return;
  const selectedRole = selectedDraftRole && selectedDraftRole !== 'AUTO' ? selectedDraftRole : lastChampSelectData.myPosition;
  triggerSecondScreenAiCoach(
    'champSelect',
    { ...lastChampSelectData, selectedRole },
    document.getElementById('ssBtnAiChampCoach'),
    document.getElementById('ssAiChampResult')
  );
});

document.getElementById('ssBtnAiChampRunes')?.addEventListener('click', () => {
  if (!lastChampSelectData) return;
  const selectedRole = selectedDraftRole && selectedDraftRole !== 'AUTO' ? selectedDraftRole : lastChampSelectData.myPosition;
  triggerSecondScreenAiCoach(
    'champSelectRunes',
    { ...lastChampSelectData, selectedRole },
    document.getElementById('ssBtnAiChampRunes'),
    document.getElementById('ssAiChampResult')
  );
});

document.getElementById('ssResetSpellsBtn')?.addEventListener('click', () => {
  window.poromac.clearAllSpellTimers();
});

document.getElementById('ssAutoCopyToggle')?.addEventListener('click', () => {
  autoCopyEnabled = !autoCopyEnabled;
  updateAutoCopyButtonUi();
  window.poromac.saveSettings({ autoCopySpellCallout: autoCopyEnabled });
});

document.getElementById('ssOcrDebugToggle')?.addEventListener('click', () => {
  ocrDebugOpen = !ocrDebugOpen;
  renderOcrDebug(latestState);
});

document.getElementById('ssOcrGrantBtn')?.addEventListener('click', () => {
  window.poromac.openScreenRecordingSettings();
});

document.getElementById('ssCopySpellsBtn')?.addEventListener('click', async () => {
  const now = Date.now();
  const gt = Number(latestState?.gameTime) || 0;
  const active = Object.values(syncedTimers)
    .filter((t) => t && t.expiresAt > now)
    .sort((a, b) => a.expiresAt - b.expiresAt);
  if (active.length === 0) return;
  const text = active
    .map((t) => {
      const rem = Math.max(0, Math.ceil((t.expiresAt - now) / 1000));
      const role = ROLE_LABELS[String(t.role || 'NONE').toUpperCase()] || t.championName;
      return `${role} ${t.spellName} ${fmtMMSS(gt + rem)}`;
    })
    .join(' | ');
  await window.poromac.copyToClipboard(text);
  const btn = document.getElementById('ssCopySpellsBtn');
  if (btn) {
    btn.textContent = '✅ Copied!';
    setTimeout(() => { btn.textContent = '📋 Copy'; }, 1600);
  }
});

document.querySelectorAll('.ss-jgl-spot-btn[data-spot]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const side = btn.dataset.spot;
    if (!side) return;
    jglSpotted = { side, expiresAt: Date.now() + 28000 };
    if (latestState) renderJungleGankBox(latestState, 0);
  });
});

document.getElementById('ssJglSpotClear')?.addEventListener('click', () => {
  jglSpotted = null;
  if (latestState) renderJungleGankBox(latestState, 0);
});

document.querySelectorAll('.ss-buff-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const camp = btn.dataset.camp;
    const cd = Number(btn.dataset.cd) || 300;
    if (buffTimers[camp] && buffTimers[camp] > Date.now()) {
      delete buffTimers[camp];
    } else {
      buffTimers[camp] = Date.now() + cd * 1000;
    }
    updateBuffTimersUi();
  });
});

// Initial bootstrap
window.poromac.getSpellTimers().then((t) => {
  if (t && typeof t === 'object') syncedTimers = t;
}).catch(() => {});

window.poromac.getSettings().then((s) => {
  if (typeof s?.wardBaseSound === 'boolean') {
    soundEnabled = s.wardBaseSound;
    const btn = document.getElementById('ssSoundToggle');
    if (btn) btn.textContent = soundEnabled ? '🔔 Sound: ON' : '🔕 Sound: OFF';
  }
  if (typeof s?.autoCopySpellCallout === 'boolean') {
    autoCopyEnabled = s.autoCopySpellCallout;
  }
  updateAutoCopyButtonUi();
  if (typeof s?.autoChampSelectAi === 'boolean') {
    autoChampSelectAi = s.autoChampSelectAi;
  }
  updateAutoAiButtonUi();
  window.poromac.getAiConfig?.().then((res) => {
    const cfg = res?.config || res || {};
    aiConfigReady = Boolean(cfg.hasKey || cfg.provider === 'ollama');
  }).catch(() => {});
}).catch(() => {});

window.poromac.getDisplaysInfo().then((info) => {
  const meta = document.getElementById('ssWaitMeta');
  if (meta && info?.count >= 2 && !latestState?.connected) {
    meta.textContent = `${info.count} monitors detected • 2nd-screen dashboard active`;
  }
}).catch(() => {});
