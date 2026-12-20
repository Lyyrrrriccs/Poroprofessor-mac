const ROLE_LABELS = {
  TOP: 'TOP',
  JUNGLE: 'JGL',
  MIDDLE: 'MID',
  BOTTOM: 'ADC',
  UTILITY: 'SUP',
  NONE: '—'
};

let latestState = null;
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

function renderInGame(state) {
  document.getElementById('ssViewWaiting').classList.add('hidden');
  document.getElementById('ssViewChampSelect').classList.add('hidden');
  document.getElementById('ssViewInGame').classList.remove('hidden');

  document.getElementById('ssPhasePill').textContent = 'LIVE IN-GAME';
  document.getElementById('ssClock').textContent = fmtMMSS(state.gameTime || 0);
  updateTabOcrButton(state.autoPingStatus);
  renderOcrDebug(state);
  renderWardBanner(state.wardBaseAlert);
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
    renderActiveTimersStrip();
    renderEnemyCards(latestState);
    updateBuffTimersUi();
  }
}, 1000);

// Events from main process
window.poromac.onLeagueStateUpdate((state) => {
  latestState = state;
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
