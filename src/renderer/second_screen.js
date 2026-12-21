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
let oledEnabled = true;
let autoCopyEnabled = true;
let ocrDebugOpen = false;
let oledStep = 0;
let lastChimedAlertKey = null;
let lastPingText = '';
let lastPingUntil = 0;
const seenSpikeKeys = new Map(); // key -> timestamp ms when first detected

const OLED_ORBIT = [
  [0, 0], [3, -2], [6, 0], [5, 3], [2, 5], [-2, 5],
  [-5, 3], [-6, 0], [-4, -3], [0, -5], [4, -4], [2, -1]
];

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

function updateOledShift() {
  const root = document.documentElement;
  if (!oledEnabled) {
    root.style.setProperty('--oled-x', '0px');
    root.style.setProperty('--oled-y', '0px');
    return;
  }
  const [x, y] = OLED_ORBIT[oledStep % OLED_ORBIT.length];
  oledStep++;
  root.style.setProperty('--oled-x', `${x}px`);
  root.style.setProperty('--oled-y', `${y}px`);
}
setInterval(updateOledShift, 60000);

function updateTabOcrButton(status) {
  const btn = document.getElementById('ssTabOcrBtn');
  if (!btn) return;
  if (status === 'active') {
    btn.textContent = '👁 TAB-Klick Tracking: AN';
    btn.className = 'ss-status-btn active';
    btn.title = 'Ingame TAB halten + gegnerischen Spell anklicken → Timer startet automatisch!';
  } else if (status === 'no-permission') {
    btn.textContent = '🔒 Bildschirmaufnahme erlauben';
    btn.className = 'ss-status-btn warn';
    btn.title = 'Klick öffnet macOS Einstellungen → Bildschirmaufnahme für PoroMac';
  } else if (status === 'disabled') {
    btn.textContent = '👁 TAB-Klick OCR: AUS';
    btn.className = 'ss-status-btn';
  } else {
    btn.textContent = '👁 TAB-Klick: Wartet auf Spiel';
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
    spotsEl.innerHTML = showSpots
      ? (alert.wardSpots || []).map((s) => `<span class="ss-wb-spot-chip">★ ${s}</span>`).join('')
      : '';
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
  strip.innerHTML = active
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
}

function renderEnemyCards(state) {
  const wrap = document.getElementById('ssEnemyCards');
  if (!wrap) return;
  const enemies = getEnemyPlayers(state);
  const now = Date.now();

  if (enemies.length === 0) {
    wrap.innerHTML = '<div style="color:#94a3b8;font-size:13px;padding:12px;">Warte auf Spieler-Daten aus der Live-API...</div>';
    return;
  }

  wrap.innerHTML = enemies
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

      const subParts = [`Lv.${p.level || 1}`, `${p.kills || 0}/${p.deaths || 0}/${p.assists || 0}`];
      if (p.isDead && p.respawnTimer > 0) subParts.push(`💀 ${p.respawnTimer}s`);

      return `<div class="ss-enemy-card ${p.isDead ? 'dead' : ''}">
        <div class="ss-e-meta">
          <div class="ss-e-top">
            <span class="ss-role-badge">${roleLbl}</span>
            <span class="ss-e-champ">${p.championName || 'Gegner'}</span>
          </div>
          <div class="ss-e-sub">${subParts.join(' • ')}</div>
        </div>
        ${spellTiles}
      </div>`;
    })
    .join('');

  wrap.querySelectorAll('.ss-spell-tile').forEach((btn) => {
    btn.addEventListener('click', () => {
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
  const disp = dbg.displayLabel || 'Noch kein Scan';
  const statusTxt = dbg.status === 'active'
    ? 'AKTIV'
    : dbg.status === 'no-permission'
    ? 'KEINE BILDSCHIRMAUFNAHME'
    : String(dbg.status || 'wartet').toUpperCase();
  const timeAgo = dbg.lastScanAt ? ` • vor ${Math.max(0, Math.round((Date.now() - dbg.lastScanAt) / 1000))}s` : '';
  meta.textContent = `Scanner: ${statusTxt} • ${disp}${timeAgo} (${dbg.lineCount || 0} Zeilen)`;
  if (grantBtn) {
    grantBtn.classList.toggle('hidden', dbg.status !== 'no-permission');
  }
  if (dbg.lastError) {
    linesEl.textContent = `⚠️ ${dbg.lastError}`;
  } else if (Array.isArray(dbg.sampleLines) && dbg.sampleLines.length > 0) {
    linesEl.textContent = dbg.sampleLines.join('\n');
  } else {
    linesEl.textContent = 'Noch keine Chat-Zeilen erkannt (stelle sicher, dass League im Borderless-Modus auf dem gescannten Monitor läuft).';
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
  const goldHint = goldVal >= 800 ? ` • 💰 ${goldVal}g bereit!` : '';
  const isDead = Boolean(state?.activePlayer?.isDead);
  const recallWindowMaxSec = Math.min(42, Math.max(26, totalReturnSec));
  const recallWindowMinSec = effectiveLane === 'side' ? 8 : 5;
  const pushWindowMinSec = Math.max(18, recallWindowMaxSec - 6);
  const pushWindowMaxSec = recallWindowMaxSec + intervalSec;

  let recallBadge = '⚪ NORMALE WAVE';
  let recallSeverity = 'neutral';
  let recallTip = nextCannonWave ? `Nächstes optimales Cannon-Recall-Fenster in ${fmtMMSS(nextCannonArriveInSec)} (~${totalReturnSec}s Rückweg).` : 'Wave sauber kontrollieren.';

  if (gt < firstSpawnSec) {
    recallBadge = '⏱️ VOR DEM SPAWN';
    recallSeverity = 'info';
    recallTip = `Erste Wave spawnt in ${Math.max(0, Math.ceil(firstSpawnSec - gt))}s (Ankunft: ${fmtMMSS(firstSpawnSec + travelSec)}).`;
  } else if (isDead) {
    recallBadge = '💀 TOT / RESPAWN';
    recallSeverity = 'neutral';
    recallTip = nextCannonWave ? `Nächste Cannon-Wave erreicht die Lane in ${fmtMMSS(nextCannonArriveInSec)}.` : 'Nutze die Zeit für Items & Wards.';
  } else if (
    nextCannonWave &&
    !(currentInLane && currentInLane.isCannon) &&
    nextCannonArriveInSec >= recallWindowMinSec &&
    nextCannonArriveInSec <= recallWindowMaxSec
  ) {
    recallBadge = '🟢 OPTIMALER RECALL';
    recallSeverity = 'good';
    recallTip = `Cannon kommt in ${nextCannonArriveInSec}s — crashen & sofort basen (Zurück in ~${totalReturnSec}s, 0 CS Verlust)!${goldHint}`;
  } else if (
    waveAfterNext &&
    waveAfterNext.isCannon &&
    !(currentInLane && currentInLane.isCannon) &&
    waveAfterNext.arriveSec - gt >= pushWindowMinSec &&
    waveAfterNext.arriveSec - gt <= pushWindowMaxSec
  ) {
    recallBadge = '🟡 JETZT FAST-PUSHEN';
    recallSeverity = 'warn';
    recallTip = `Cannon kommt danach (in ${fmtMMSS(waveAfterNext.arriveSec - gt)}) — jetzt unter den Turm pushen, dann Recallen (~${totalReturnSec}s Rückweg)!`;
  } else if (
    currentInLane &&
    currentInLane.isCannon &&
    gt - currentInLane.arriveSec <= 22 &&
    !(nextLaneWave && nextLaneWave.isCannon)
  ) {
    recallBadge = '🔴 NICHT RECALLEN';
    recallSeverity = 'danger';
    recallTip = 'Cannon-Wave ist aktiv in der Lane — erst Cannon sichern & crashen!';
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
      `<span class="ss-ret-badge hg" title="Spart dir ~${w.homeguardSavedSec}s Laufweg durch permanenten Season 2026 Homeguard">${w.homeguardLabel} (-${w.homeguardSavedSec}s)</span>`,
      w.hasTeleport ? '<span class="ss-ret-badge tp">🌀 TP</span>' : ''
    ].filter(Boolean).join(' ');
    retEl.innerHTML = `<span>🏃 Rückweg: <strong>${w.totalReturnSec}s</strong> (10s Base + ${w.walkBackSec}s Lauf • ${w.moveSpeed} MS)</span>${badges ? `<span>${badges}</span>` : ''}`;
  }
  document.getElementById('ssWaveNextLane').textContent = fmtMMSS(w.nextLaneInSec);
  document.getElementById('ssWaveProgressFill').style.width = `${w.nextLaneProgressPct}%`;
  document.getElementById('ssWaveNextCannon').textContent = fmtMMSS(w.nextCannonArriveInSec);
  document.getElementById('ssWaveCannonSub').textContent = w.nextCannonWaveNum ? `Wave #${w.nextCannonWaveNum}` : '—';

  const stripEl = document.getElementById('ssWaveStrip');
  if (stripEl) {
    stripEl.innerHTML = w.upcomingWaves
      .map((item) => {
        const stLabel = item.state === 'in-lane' ? 'LANE' : item.state === 'walking' ? 'läuft' : fmtMMSS(item.arriveSec);
        return `<div class="ss-wave-pill ${item.isCannon ? 'cannon' : ''} ${item.state}">
          <strong>#${item.waveNum} ${item.isCannon ? '🛡️' : '•'}</strong>
          <span>${item.isCannon ? 'CANNON' : 'Normal'}</span>
          <span>${stLabel}</span>
        </div>`;
      })
      .join('');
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

  let badge = rw.badge || '🏃 ROAM-FENSTER';
  let tip = rw.tip || '—';

  // Smooth 1s ticking & lane-override alignment
  if (rw.state === 'OPEN' && w) {
    const winSec = Math.max(18, Math.min(38, (Number(w.nextCannonArriveInSec) || 24) + 6));
    badge = `🏃 ROAM / DEEP-WARD (~${winSec}s)`;
  } else if (rw.state === 'SHORT' && w) {
    const nextSec = Math.max(0, Math.round(Number(w.nextLaneInSec) || 0));
    badge = `👁️ KURZES FENSTER (~${nextSec}s)`;
  } else if (rw.state === 'RETURN' && w) {
    const nextSec = Math.max(0, Math.round(Number(w.nextLaneInSec) || 0));
    badge = `↩️ ZURÜCK IN ${nextSec}s`;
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

  // Enemy Power-Spikes
  const spikesBox = document.getElementById('ssMacroSpikesBox');
  if (spikesBox) {
    const now = Date.now();
    const alerts = Array.isArray(spikes.alerts) ? spikes.alerts : [];
    if (alerts.length === 0) {
      spikesBox.innerHTML = '<div class="ss-spike-empty">Keine kritischen Gegner-Spikes (Lv.6 / Core-Items / Zhonya\'s / Anti-Heal) erkannt.</div>';
    } else {
      spikesBox.innerHTML = alerts
        .map((a) => {
          const key = a.key || a.label;
          if (key && !seenSpikeKeys.has(key)) {
            seenSpikeKeys.set(key, now);
          }
          const firstSeen = key ? (seenSpikeKeys.get(key) || now) : now;
          const isFresh = now - firstSeen < 45000;
          const sev = a.severity || 'info';
          const freshTag = isFresh ? '<span class="ss-spike-new">NEU</span>' : '';
          return `<span class="ss-spike-chip ${sev}${isFresh ? ' fresh' : ''}">${freshTag}${escapeHtmlText(a.label)}</span>`;
        })
        .join('');
    }
  }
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
  }
  renderWardBanner(state.wardBaseAlert);
  renderWavePanel(state);
  renderMacroCoachPanel(state, 0);
  renderActiveTimersStrip();
  renderEnemyCards(state);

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
  document.getElementById('ssMeTitle').textContent = `${ap.championName || 'DU'} • LIVE & WARDS`;
  document.getElementById('ssMeKda').textContent = `${ap.kills || 0}/${ap.deaths || 0}/${ap.assists || 0}`;
  document.getElementById('ssMeKdaRatio').textContent = `${ap.kdaRatio ?? '0.00'} KDA`;
  document.getElementById('ssMeGold').textContent = `${Math.floor(ap.currentGold || 0)}g`;
  document.getElementById('ssMeGoldHint').textContent = ap.currentGold >= 75 ? 'Reicht für Control Ward!' : '75g = Control Ward';
  document.getElementById('ssMeVision').textContent = `${ap.wardScore ?? 0}`;
  document.getElementById('ssMeCs').textContent = `${ap.creepScore || 0} CS (${ap.csPerMin || 0}/m)`;

  const cwPill = document.getElementById('ssControlWardPill');
  if (cwPill) {
    if (ap.hasControlWard) {
      cwPill.textContent = '🩷 Control Ward: JA';
      cwPill.className = 'ss-cw-pill yes';
    } else {
      cwPill.textContent = '🩷 Control Ward: NEIN';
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
      document.getElementById('ssStackRate').textContent = `${sp.stacksPerMin}/m (Ziel ${sp.targetAtNow})`;
      document.getElementById('ssStackFill').style.width = `${Math.min(100, Math.max(4, sp.pacePct || 0))}%`;
      const sign = sp.delta >= 0 ? '+' : '';
      document.getElementById('ssStackSub').textContent = `${sign}${sp.delta} vs Ziel-Pace${sp.nextMilestone ? ` • ${sp.nextMilestone} @~${sp.etaMinute ?? '?'}m` : ''}`;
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

function renderChampSelect(state) {
  document.getElementById('ssViewWaiting').classList.add('hidden');
  document.getElementById('ssViewInGame').classList.add('hidden');
  document.getElementById('ssViewChampSelect').classList.remove('hidden');
  document.getElementById('ssWardBanner').classList.add('hidden');
  document.getElementById('ssPhasePill').textContent = 'CHAMP SELECT';
  document.getElementById('ssCsMyRole').textContent = state.myPosition || '—';

  const allyEl = document.getElementById('ssCsAllyList');
  if (allyEl) {
    allyEl.innerHTML = (state.myTeam || [])
      .map(
        (p) => `<div class="ss-cs-row">
          <div class="ss-cs-left">
            ${p.champion?.icon ? `<img src="${p.champion.icon}" alt="" />` : ''}
            <div>
              <div class="ss-cs-name">${p.isMe ? '⭐ ' : ''}${p.champion?.name || 'Offen'} <span style="color:#94a3b8;font-size:11px;">(${ROLE_LABELS[String(p.position || '').toUpperCase()] || p.position || '—'})</span></div>
              <div class="ss-cs-sub">${p.summonerName || ''} • ${p.rank || 'Unranked'} • ${p.winrate ?? 50}% WR</div>
            </div>
          </div>
        </div>`
      )
      .join('');
  }

  const enemyEl = document.getElementById('ssCsEnemyList');
  if (enemyEl) {
    const names = state.enemyTeamChamps || [];
    enemyEl.innerHTML = names.length
      ? names.map((n) => `<div class="ss-cs-row"><div class="ss-cs-name">⚔️ ${n}</div></div>`).join('')
      : '<div style="color:#94a3b8;font-size:13px;">Warte auf gegnerische Picks...</div>';
  }
}

function renderWaiting(state) {
  document.getElementById('ssViewChampSelect').classList.add('hidden');
  document.getElementById('ssViewInGame').classList.add('hidden');
  document.getElementById('ssViewWaiting').classList.remove('hidden');
  document.getElementById('ssWardBanner').classList.add('hidden');
  document.getElementById('ssPhasePill').textContent = state?.connected ? (state.phase || 'LOBBY') : 'BEREIT';
  const meta = document.getElementById('ssWaitMeta');
  if (meta) {
    meta.textContent = state?.connected
      ? `Verbunden mit League Client (${state.summoner || state.phase || 'Lobby'})`
      : 'Warte auf League Client / Live-Match...';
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
  const copySuffix = ping.copiedCallout ? ` • 📋 Kopiert: ${ping.copiedCallout}` : '';
  lastPingText = `👁 TAB-Klick erkannt: ${ping.championName} ${ping.spellName} (${ping.effectiveCdSec}s CD)${copySuffix}`;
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
  btn.textContent = autoCopyEnabled ? '📋 Auto-Copy: AN' : '📋 Auto-Copy: AUS';
  btn.classList.toggle('on', autoCopyEnabled);
}

window.poromac.onSettingsUpdated((settings) => {
  if (typeof settings?.wardBaseSound === 'boolean') {
    soundEnabled = settings.wardBaseSound;
    const btn = document.getElementById('ssSoundToggle');
    if (btn) btn.textContent = soundEnabled ? '🔔 Sound: AN' : '🔕 Sound: AUS';
  }
  if (typeof settings?.autoCopySpellCallout === 'boolean') {
    autoCopyEnabled = settings.autoCopySpellCallout;
    updateAutoCopyButtonUi();
  }
  if (typeof settings?.hud?.oledPixelShift === 'boolean') {
    oledEnabled = settings.hud.oledPixelShift;
    updateOledShift();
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
  document.getElementById('ssSoundToggle').textContent = soundEnabled ? '🔔 Sound: AN' : '🔕 Sound: AUS';
  window.poromac.saveSettings({ wardBaseSound: soundEnabled });
});

document.getElementById('ssOledToggle')?.addEventListener('click', () => {
  oledEnabled = !oledEnabled;
  updateOledShift();
  window.poromac.saveSettings({ hud: { oledPixelShift: oledEnabled } });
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
    btn.textContent = '✅ Kopiert!';
    setTimeout(() => { btn.textContent = '📋 Kopieren'; }, 1600);
  }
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
    if (btn) btn.textContent = soundEnabled ? '🔔 Sound: AN' : '🔕 Sound: AUS';
  }
  if (typeof s?.autoCopySpellCallout === 'boolean') {
    autoCopyEnabled = s.autoCopySpellCallout;
  }
  updateAutoCopyButtonUi();
  if (typeof s?.hud?.oledPixelShift === 'boolean') {
    oledEnabled = s.hud.oledPixelShift;
  }
}).catch(() => {});

window.poromac.getDisplaysInfo().then((info) => {
  const meta = document.getElementById('ssWaitMeta');
  if (meta && info?.count >= 2 && !latestState?.connected) {
    meta.textContent = `${info.count} Monitore erkannt • Dashboard auf 2. Bildschirm aktiv`;
  }
}).catch(() => {});
