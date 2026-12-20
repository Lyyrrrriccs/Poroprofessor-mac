const topbar = document.getElementById('topbar');
const jungleWidget = document.getElementById('jungleWidget');
const statusBadge = document.getElementById('statusBadge');
const lockStatus = document.getElementById('lockStatus');
const viewWaiting = document.getElementById('viewWaiting');
const viewChampSelect = document.getElementById('viewChampSelect');
const viewInGame = document.getElementById('viewInGame');
const viewPostGame = document.getElementById('viewPostGame');
const viewRoleStats = document.getElementById('viewRoleStats');
const pgAnalysisCard = document.getElementById('pgAnalysisCard');
const pgReplayTheater = document.getElementById('pgReplayTheater');

const btnRoleStats = document.getElementById('btnRoleStats');
const btnPostGame = document.getElementById('btnPostGame');
const btnLiveMode = document.getElementById('btnLiveMode');
const btnQuit = document.getElementById('btnQuit');
const btnClosePostGame = document.getElementById('btnClosePostGame');
const btnCloseRoleStats = document.getElementById('btnCloseRoleStats');

let currentPostGameState = null;
let currentRoleStatsState = null;
let pgWardSelectedIdx = 0;
let pgWardExpanded = false;
const roleFilters = {
  queue: 'ALL',
  limit: 20,
  outcome: 'ALL',
  champion: 'ALL'
};
let currentReplaySpeed = 1.0;
let user2dMapPreference = false; // hidden until user explicitly enables it

// Built-in 2D Tactical Minimap Replay Engine State
const replay2d = {
  gameId: null,
  playing: false,
  timeSec: 0,
  durationSec: 1600,
  speed: 4,
  frames: [],
  mapEvents: [],
  participants: {},
  lastTickMs: 0
};

// Interactive Jungle Camp Timers State (stores target expiration timestamp in ms)
const campTimers = {};
const epicManualOverrides = {};
// Interactive Enemy Summoner Spell Timers State ({ [key]: expirationMs })
const spellTimers = {};
const spellTimerMeta = {}; // { [key]: { championName, role, spellName, icon, source: 'ping'|'manual' } }
let latestAutoPingStatus = 'stopped';
let latestInGameTimeSec = 0;
let latestEnemyPlayers = [];

const SPELL_SHORT_NAMES = {
  Flash: 'F',
  Teleport: 'TP',
  Ignite: 'Ign',
  Heal: 'Heal',
  Exhaust: 'Exh',
  Barrier: 'Bar',
  Cleanse: 'Cleanse',
  Ghost: 'Ghost',
  Smite: 'Smite'
};

const ROLE_SHORT_LABELS = {
  TOP: 'TOP',
  JUNGLE: 'JGL',
  MIDDLE: 'MID',
  BOTTOM: 'ADC',
  UTILITY: 'SUP',
  NONE: '—'
};

/**
 * Triggers timer actions on mousedown with preventDefault so clicking NEVER steals focus
 * or tabs out of League of Legends Borderless!
 */
function bindNoFocusPress(el, handler) {
  if (!el) return;
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || hudDragMode) return;
    e.preventDefault();
    e.stopPropagation();
    handler(e);
    window.poromac.refocusGameIfInGame?.();
  });
  el.addEventListener('click', (e) => {
    if (hudDragMode) return;
    e.preventDefault();
    e.stopPropagation();
  });
}
let hudSettings = {
  hotkeys: {
    toggleOverlay: 'CommandOrControl+Shift+O',
    openHub: 'CommandOrControl+Shift+P',
    toggleClickThrough: 'CommandOrControl+Shift+L',
    nextMonitor: 'CommandOrControl+Shift+M'
  },
  hud: {
    opacity: 0.92,
    scale: 1.0,
    summonerScale: 1.0,
    showJungle: true,
    showPersonal: true,
    showBuildAdvisor: true,
    showLiveTeams: true,
    showStackPace: true,
    showEnemySummoners: true,
    autoPingOcr: true,
    oledPixelShift: true,
    positions: {}
  }
};
let hudDragMode = false;
let currentChampSelectPreset = null;
let hudPosSaveTimer = null;
let selectedDraftRole = 'AUTO';
let lastChampSelectData = null;

function formatAccelShort(accel) {
  return String(accel || '')
    .replace(/CommandOrControl/g, '⌘')
    .replace(/Command/g, '⌘')
    .replace(/Control/g, 'Ctrl')
    .replace(/Shift/g, '⇧')
    .replace(/Alt|Option/g, '⌥');
}

function applySettingsToOverlay(settings) {
  if (!settings || typeof settings !== 'object') return;
  hudSettings = {
    ...hudSettings,
    ...settings,
    hotkeys: { ...hudSettings.hotkeys, ...(settings.hotkeys || {}) },
    hud: {
      ...hudSettings.hud,
      ...(settings.hud || {}),
      positions: { ...(settings.hud?.positions || {}) }
    }
  };
  const hud = hudSettings.hud;
  const clampedSummonerScale = Math.max(0.65, Math.min(1.65, Number(hud.summonerScale ?? 1.0) || 1.0));
  hud.summonerScale = clampedSummonerScale;
  document.documentElement.style.setProperty('--hud-opacity', String(hud.opacity ?? 0.92));
  document.documentElement.style.setProperty('--hud-scale', String(hud.scale ?? 1.0));
  document.documentElement.style.setProperty('--summoner-scale', String(clampedSummonerScale));

  // Sync HUD config popover controls
  const setChk = (id, val) => { const el = document.getElementById(id); if (el) el.checked = Boolean(val); };
  setChk('cfgShowJungle', hud.showJungle !== false);
  setChk('cfgShowPersonal', hud.showPersonal !== false);
  setChk('cfgShowBuildAdvisor', hud.showBuildAdvisor !== false);
  setChk('cfgShowLiveTeams', hud.showLiveTeams !== false);
  setChk('cfgShowStackPace', hud.showStackPace !== false);
  setChk('cfgShowEnemySummoners', hud.showEnemySummoners !== false);
  setChk('cfgAutoPingOcr', hud.autoPingOcr !== false);
  setChk('cfgOledShift', hud.oledPixelShift !== false);
  if (hud.oledPixelShift === false) {
    document.documentElement.style.setProperty('--oled-x', '0px');
    document.documentElement.style.setProperty('--oled-y', '0px');
  }

  const opPct = Math.round((hud.opacity ?? 0.92) * 100);
  const scPct = Math.round((hud.scale ?? 1.0) * 100);
  const opEl = document.getElementById('cfgOpacity');
  const opVal = document.getElementById('cfgOpacityVal');
  if (opEl) opEl.value = String(opPct);
  if (opVal) opVal.textContent = `${opPct}%`;
  const scEl = document.getElementById('cfgScale');
  const scVal = document.getElementById('cfgScaleVal');
  if (scEl) scEl.value = String(scPct);
  if (scVal) scVal.textContent = `${scPct}%`;
  const sumPct = Math.round(clampedSummonerScale * 100);
  const sumEl = document.getElementById('cfgSummonerScale');
  const sumVal = document.getElementById('cfgSummonerScaleVal');
  const sumBadge = document.getElementById('summonerScaleBadge');
  if (sumEl) sumEl.value = String(sumPct);
  if (sumVal) sumVal.textContent = `${sumPct}%`;
  if (sumBadge) sumBadge.textContent = `${sumPct}%`;

  // Apply widget visibility & saved drag positions
  const visMap = {
    jungle: hud.showJungle !== false,
    enemySummoners: hud.showEnemySummoners !== false,
    personal: hud.showPersonal !== false,
    buildAdvisor: hud.showBuildAdvisor !== false,
    liveTeams: hud.showLiveTeams !== false
  };
  document.querySelectorAll('.hud-widget[data-widget-id]').forEach((el) => {
    const wid = el.dataset.widgetId;
    if (wid in visMap) {
      el.classList.toggle('hidden', !visMap[wid]);
    }
    const pos = hud.positions?.[wid];
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      el.style.setProperty('--wx', `${Math.round(pos.x)}px`);
      el.style.setProperty('--wy', `${Math.round(pos.y)}px`);
    } else {
      el.style.removeProperty('--wx');
      el.style.removeProperty('--wy');
    }
  });

  // Update dynamic hotkey pills
  const hkO = document.getElementById('hkToggleOverlayPill');
  if (hkO) hkO.textContent = `${formatAccelShort(hudSettings.hotkeys.toggleOverlay)} Ein/Aus`;
  const hkL = document.getElementById('lockPill');
  if (hkL) {
    const curTxt = lockStatus?.textContent || 'AUS';
    hkL.innerHTML = `${formatAccelShort(hudSettings.hotkeys.toggleClickThrough)} Click-Through: <strong id="lockStatus">${curTxt}</strong>`;
  }
}

function saveHudPatch(patch) {
  hudSettings.hud = { ...hudSettings.hud, ...patch };
  applySettingsToOverlay(hudSettings);
  window.poromac.saveSettings?.({ hud: patch }).catch(() => {});
}

function initHudDragging() {
  document.querySelectorAll('.hud-widget[data-widget-id]').forEach((el) => {
    enableInteractiveHover(el);
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origX = 0;
    let origY = 0;

    el.addEventListener('mousedown', (e) => {
      if (!hudDragMode || e.button !== 0) return;
      e.preventDefault();
      dragging = true;
      el.classList.add('interacting');
      const wid = el.dataset.widgetId;
      const prev = hudSettings.hud.positions?.[wid] || { x: 0, y: 0 };
      origX = prev.x || 0;
      origY = prev.y || 0;
      startX = e.clientX;
      startY = e.clientY;
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const wid = el.dataset.widgetId;
      const nx = Math.round(origX + (e.clientX - startX));
      const ny = Math.round(origY + (e.clientY - startY));
      el.style.setProperty('--wx', `${nx}px`);
      el.style.setProperty('--wy', `${ny}px`);
      if (!hudSettings.hud.positions) hudSettings.hud.positions = {};
      hudSettings.hud.positions[wid] = { x: nx, y: ny };
    });

    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove('interacting');
      clearTimeout(hudPosSaveTimer);
      hudPosSaveTimer = setTimeout(() => {
        window.poromac.saveSettings?.({ hud: { positions: hudSettings.hud.positions } }).catch(() => {});
      }, 200);
    });
  });

  // Standalone Summoner Overlay: direct header drag & corner resize (works even outside global drag mode)
  const sumWidget = document.getElementById('summonerOverlayWidget');
  const sumHeader = document.getElementById('summonerOverlayDragHeader');
  const sumResize = document.getElementById('summonerResizeHandle');

  if (sumWidget && sumHeader) {
    let sDragging = false;
    let sStartX = 0;
    let sStartY = 0;
    let sOrigX = 0;
    let sOrigY = 0;

    sumHeader.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || hudDragMode) return;
      if (e.target.closest('button')) return;
      e.preventDefault();
      sDragging = true;
      sumWidget.classList.add('interacting');
      const prev = hudSettings.hud.positions?.enemySummoners || { x: 0, y: 0 };
      sOrigX = prev.x || 0;
      sOrigY = prev.y || 0;
      sStartX = e.clientX;
      sStartY = e.clientY;
    });

    window.addEventListener('mousemove', (e) => {
      if (!sDragging) return;
      const nx = Math.round(sOrigX + (e.clientX - sStartX));
      const ny = Math.round(sOrigY + (e.clientY - sStartY));
      sumWidget.style.setProperty('--wx', `${nx}px`);
      sumWidget.style.setProperty('--wy', `${ny}px`);
      if (!hudSettings.hud.positions) hudSettings.hud.positions = {};
      hudSettings.hud.positions.enemySummoners = { x: nx, y: ny };
    });

    window.addEventListener('mouseup', () => {
      if (!sDragging) return;
      sDragging = false;
      sumWidget.classList.remove('interacting');
      clearTimeout(hudPosSaveTimer);
      hudPosSaveTimer = setTimeout(() => {
        window.poromac.saveSettings?.({ hud: { positions: hudSettings.hud.positions } }).catch(() => {});
      }, 200);
      window.poromac.refocusGameIfInGame?.();
    });
  }

  if (sumWidget && sumResize) {
    let sResizing = false;
    let rStartX = 0;
    let rStartY = 0;
    let rStartScale = 1.0;

    sumResize.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      sResizing = true;
      sumWidget.classList.add('interacting');
      rStartX = e.clientX;
      rStartY = e.clientY;
      rStartScale = Math.max(0.65, Math.min(1.65, Number(hudSettings.hud.summonerScale ?? 1.0) || 1.0));
    });

    window.addEventListener('mousemove', (e) => {
      if (!sResizing) return;
      const delta = (e.clientX - rStartX) * 0.7 + (e.clientY - rStartY) * 0.3;
      const baseW = sumWidget.offsetWidth || 300;
      const nextScale = Math.max(0.65, Math.min(1.65, Number((rStartScale + delta / baseW).toFixed(2))));
      hudSettings.hud.summonerScale = nextScale;
      document.documentElement.style.setProperty('--summoner-scale', String(nextScale));
      const pct = Math.round(nextScale * 100);
      const sumEl = document.getElementById('cfgSummonerScale');
      const sumVal = document.getElementById('cfgSummonerScaleVal');
      const sumBadge = document.getElementById('summonerScaleBadge');
      if (sumEl) sumEl.value = String(pct);
      if (sumVal) sumVal.textContent = `${pct}%`;
      if (sumBadge) sumBadge.textContent = `${pct}%`;
    });

    window.addEventListener('mouseup', () => {
      if (!sResizing) return;
      sResizing = false;
      sumWidget.classList.remove('interacting');
      window.poromac.saveSettings?.({ hud: { summonerScale: hudSettings.hud.summonerScale } }).catch(() => {});
      window.poromac.refocusGameIfInGame?.();
    });
  }
}

// Smart Click-Through: Only capture clicks when the mouse is over the Top Control Bar or Jungle Camp Buttons!
function enableInteractiveHover(el) {
  if (!el) return;
  el.addEventListener('mouseenter', () => {
    window.poromac.setIgnoreMouseEvents(false);
  });
  el.addEventListener('mouseleave', () => {
    window.poromac.setIgnoreMouseEvents(true);
  });
}

enableInteractiveHover(topbar);
enableInteractiveHover(jungleWidget);
enableInteractiveHover(pgAnalysisCard);
enableInteractiveHover(pgReplayTheater);
enableInteractiveHover(viewRoleStats);
enableInteractiveHover(viewWaiting);
enableInteractiveHover(document.getElementById('hudConfigPopover'));
enableInteractiveHover(document.getElementById('champRuneBar'));
enableInteractiveHover(document.getElementById('champDraftAdvisor'));
enableInteractiveHover(document.getElementById('btnAiChampCoach'));
enableInteractiveHover(document.getElementById('btnAiChampRunes'));
enableInteractiveHover(document.getElementById('aiChampResult'));
initHudDragging();

// Setup non-focus-stealing press handlers for Jungle Camp buttons
document.querySelectorAll('.camp-btn').forEach((btn) => {
  bindNoFocusPress(btn, () => {
    const campKey = btn.dataset.camp;
    const cooldownSec = parseInt(btn.dataset.cd, 10) || 300;
    const now = Date.now();

    // If already running and clicked again -> reset to ALIVE, else start timer
    if (campTimers[campKey] && campTimers[campKey] > now) {
      delete campTimers[campKey];
    } else {
      campTimers[campKey] = now + cooldownSec * 1000;
    }
    updateJungleCampUI();
  });
});

// Allow pressing Epic Objective boxes (Drake, Pit, Baron) to manually start/reset their timer without tabbing out
bindNoFocusPress(document.getElementById('dragonBox'), () => {
  toggleManualEpicTimer('dragon', 300);
});
bindNoFocusPress(document.getElementById('pitBox'), () => {
  toggleManualEpicTimer('topPit', 240);
});
bindNoFocusPress(document.getElementById('baronBox'), () => {
  toggleManualEpicTimer('baron', 360);
});

// 1-Click Chat Callout Copy for active Enemy Summoner Spell timers
bindNoFocusPress(document.getElementById('btnCopyEnemySpells'), async () => {
  const btn = document.getElementById('btnCopyEnemySpells');
  const now = Date.now();
  const entries = [];
  for (const p of latestEnemyPlayers) {
    const roleKey = String(p.position || 'NONE').toUpperCase();
    const roleShort = ROLE_SHORT_LABELS[roleKey] || p.championName;
    for (const sp of p.summonerSpells || []) {
      const key = `${p.championName}_${sp.name}`;
      const exp = spellTimers[key];
      if (exp && exp > now) {
        const remSec = Math.ceil((exp - now) / 1000);
        const upSec = Math.max(0, Math.floor(latestInGameTimeSec) + remSec);
        const spShort = SPELL_SHORT_NAMES[sp.name] || sp.name;
        entries.push(`${roleShort} ${spShort} ${formatSeconds(upSec)}`);
      }
    }
  }

  const origLabel = '📋 Chat';
  if (entries.length === 0) {
    if (btn) {
      btn.textContent = 'Keine aktiv';
      clearTimeout(btn._resetTimer);
      btn._resetTimer = setTimeout(() => { btn.textContent = origLabel; }, 1600);
    }
    return;
  }

  const callout = entries.join(' | ');
  try {
    await window.poromac.copyToClipboard?.(callout);
    if (btn) {
      btn.textContent = '✓ Kopiert';
      clearTimeout(btn._resetTimer);
      btn._resetTimer = setTimeout(() => { btn.textContent = origLabel; }, 1800);
    }
  } catch (_e) {
    if (btn) btn.textContent = 'Fehler';
  }
});

function toggleManualEpicTimer(key, cdSec) {
  const now = Date.now();
  if (epicManualOverrides[key] && epicManualOverrides[key] > now) {
    delete epicManualOverrides[key];
  } else {
    epicManualOverrides[key] = now + cdSec * 1000;
  }
}

function updateJungleCampUI() {
  const now = Date.now();
  document.querySelectorAll('.camp-btn').forEach((btn) => {
    const campKey = btn.dataset.camp;
    const timerEl = document.getElementById(`timer_${campKey}`);
    if (!timerEl) return;

    const target = campTimers[campKey];
    if (!target || target <= now) {
      delete campTimers[campKey];
      timerEl.textContent = 'ALIVE';
      timerEl.className = 'camp-time';
      btn.classList.remove('active-timer', 'spawning-soon');
    } else {
      const remSec = Math.ceil((target - now) / 1000);
      timerEl.textContent = formatSeconds(remSec);
      if (remSec <= 15) {
        timerEl.className = 'camp-time imminent';
        btn.classList.add('spawning-soon');
        btn.classList.remove('active-timer');
      } else {
        timerEl.className = 'camp-time counting';
        btn.classList.add('active-timer');
        btn.classList.remove('spawning-soon');
      }
    }
  });
}

// Allow clicking Auto-Ping status pill to open macOS Screen Recording settings if needed
bindNoFocusPress(document.getElementById('autoPingStatusPill'), () => {
  if (latestAutoPingStatus === 'no-permission') {
    window.poromac.openScreenRecordingSettings?.();
  }
});

// Topbar button: Open / toggle standalone In-Game Summoner Clickpad
document.getElementById('btnSummonerPad')?.addEventListener('click', () => {
  window.poromac.toggleSummonerPad?.();
});

// Topbar button: Open / toggle 2nd-screen Live Companion dashboard
document.getElementById('btnSecondScreen')?.addEventListener('click', () => {
  window.poromac.toggleSecondScreen?.();
});

// Listen for canonical timer sync across Monitor 1 & Monitor 2
if (window.poromac?.onSummonerTimersSync) {
  window.poromac.onSummonerTimersSync((timers) => {
    for (const k of Object.keys(spellTimers)) delete spellTimers[k];
    for (const k of Object.keys(spellTimerMeta)) delete spellTimerMeta[k];
    if (timers && typeof timers === 'object') {
      const now = Date.now();
      for (const [key, t] of Object.entries(timers)) {
        if (!t || !t.expiresAt || t.expiresAt <= now) continue;
        spellTimers[key] = t.expiresAt;
        spellTimerMeta[key] = {
          championName: t.championName || key.split('_')[0] || 'Enemy',
          role: t.role || 'NONE',
          spellName: t.spellName || key.split('_')[1] || 'Spell',
          icon: t.icon || '',
          source: t.source || 'manual'
        };
      }
    }
    updateSpellCooldownUI();
  });
}

// Listen for automatic enemy summoner spell pings detected via Apple Vision OCR
if (window.poromac?.onEnemySpellPingDetected) {
  window.poromac.onEnemySpellPingDetected((ping) => {
    if (!ping || !ping.championName || !ping.spellName) return;
    const key = `${ping.championName}_${ping.spellName}`;
    const cdSec = Number(ping.effectiveCdSec) || 300;
    spellTimers[key] = Date.now() + cdSec * 1000;
    spellTimerMeta[key] = {
      championName: ping.championName,
      role: ping.role || 'NONE',
      spellName: ping.spellName,
      icon: ping.icon || '',
      source: 'ping'
    };
    updateSpellCooldownUI();
  });
}

// Tick local camp & enemy summoner spell countdowns every second
function updateSpellCooldownUI() {
  const now = Date.now();
  document.querySelectorAll('.spell-cd-btn').forEach((btn) => {
    const key = btn.dataset.spellKey;
    const ov = btn.querySelector('.spell-cd-overlay');
    const exp = spellTimers[key];
    if (!exp || exp <= now) {
      delete spellTimers[key];
      delete spellTimerMeta[key];
      btn.classList.remove('on-cd');
      if (ov) ov.textContent = '';
    } else {
      btn.classList.add('on-cd');
      const rem = Math.ceil((exp - now) / 1000);
      if (ov) ov.textContent = rem >= 60 ? `${Math.ceil(rem / 60)}m` : `${rem}`;
    }
  });

  // Render prominent Active Running Timers box (Champion + Summoner + live MM:SS countdown)
  const activeBox = document.getElementById('activeSummonerTimersBox');
  if (!activeBox) return;

  const activeEntries = [];
  for (const [key, exp] of Object.entries(spellTimers)) {
    if (!exp || exp <= now) {
      delete spellTimers[key];
      delete spellTimerMeta[key];
      continue;
    }
    const meta = spellTimerMeta[key];
    if (!meta) continue;
    activeEntries.push({ key, remSec: Math.ceil((exp - now) / 1000), ...meta });
  }

  activeEntries.sort((a, b) => a.remSec - b.remSec);

  if (activeEntries.length === 0) {
    activeBox.classList.add('hidden');
    activeBox.innerHTML = '';
    return;
  }

  activeBox.classList.remove('hidden');
  activeBox.innerHTML = activeEntries
    .map((e) => {
      const roleShort = ROLE_SHORT_LABELS[String(e.role || 'NONE').toUpperCase()] || '';
      const pingBadge = e.source === 'ping' ? '<span class="asr-ping-badge">PING</span>' : '';
      const imminent = e.remSec <= 20 ? 'imminent' : '';
      return `<button type="button" tabindex="-1" class="active-spell-row ${imminent}" data-clear-key="${e.key}" title="Klick löscht diesen Timer">
        <div class="asr-left">
          ${e.icon ? `<img class="asr-icon" src="${e.icon}" alt="" />` : ''}
          ${roleShort && roleShort !== '—' ? `<span class="j-enemy-role">${roleShort}</span>` : ''}
          <span class="asr-label">${e.championName} • ${e.spellName}</span>
          ${pingBadge}
        </div>
        <span class="asr-countdown">${formatSeconds(e.remSec)}</span>
      </button>`;
    })
    .join('');

  activeBox.querySelectorAll('.active-spell-row').forEach((row) => {
    bindNoFocusPress(row, () => {
      const k = row.dataset.clearKey;
      delete spellTimers[k];
      delete spellTimerMeta[k];
      updateSpellCooldownUI();
    });
  });
}

setInterval(() => {
  updateJungleCampUI();
  updateSpellCooldownUI();
}, 1000);

// Smooth automatic OLED Pixel-Shift (Burn-in protection): gently orbits overlays every 60s
const OLED_SHIFT_STEPS = [
  [0, 0], [4, 2], [7, 5], [3, 7], [-2, 6], [-6, 4],
  [-7, 0], [-5, -4], [-1, -6], [4, -5], [6, -2], [2, 1]
];
let oledShiftIdx = 0;

function applyOledPixelShiftStep() {
  if (hudSettings.hud.oledPixelShift === false) {
    document.documentElement.style.setProperty('--oled-x', '0px');
    document.documentElement.style.setProperty('--oled-y', '0px');
    return;
  }
  if (hudDragMode) return;
  oledShiftIdx = (oledShiftIdx + 1) % OLED_SHIFT_STEPS.length;
  const [dx, dy] = OLED_SHIFT_STEPS[oledShiftIdx];
  document.documentElement.style.setProperty('--oled-x', `${dx}px`);
  document.documentElement.style.setProperty('--oled-y', `${dy}px`);
}

setInterval(applyOledPixelShiftStep, 60000);

document.getElementById('btnAccountsHub')?.addEventListener('click', () => {
  window.poromac.openProfileWindow();
});

document.getElementById('btnOpenSettings')?.addEventListener('click', () => {
  window.poromac.openSettings?.();
});

document.getElementById('btnHudConfig')?.addEventListener('click', () => {
  document.getElementById('hudConfigPopover')?.classList.toggle('hidden');
});

document.getElementById('btnCloseHudConfig')?.addEventListener('click', () => {
  document.getElementById('hudConfigPopover')?.classList.add('hidden');
});

[
  ['cfgShowJungle', 'showJungle'],
  ['cfgShowPersonal', 'showPersonal'],
  ['cfgShowBuildAdvisor', 'showBuildAdvisor'],
  ['cfgShowLiveTeams', 'showLiveTeams'],
  ['cfgShowStackPace', 'showStackPace'],
  ['cfgShowEnemySummoners', 'showEnemySummoners'],
  ['cfgAutoPingOcr', 'autoPingOcr'],
  ['cfgOledShift', 'oledPixelShift']
].forEach(([elId, key]) => {
  document.getElementById(elId)?.addEventListener('change', (e) => {
    saveHudPatch({ [key]: e.target.checked });
  });
});

document.getElementById('cfgOpacity')?.addEventListener('input', (e) => {
  const val = Number(e.target.value) / 100;
  saveHudPatch({ opacity: val });
});

document.getElementById('cfgScale')?.addEventListener('input', (e) => {
  const val = Number(e.target.value) / 100;
  saveHudPatch({ scale: val });
});

document.getElementById('cfgSummonerScale')?.addEventListener('input', (e) => {
  const val = Math.max(0.65, Math.min(1.65, Number(e.target.value) / 100));
  saveHudPatch({ summonerScale: val });
});

function nudgeSummonerScale(delta) {
  const cur = Math.max(0.65, Math.min(1.65, Number(hudSettings.hud.summonerScale ?? 1.0) || 1.0));
  const next = Math.max(0.65, Math.min(1.65, Number((cur + delta).toFixed(2))));
  saveHudPatch({ summonerScale: next });
}

bindNoFocusPress(document.getElementById('btnSummonerSizeDown'), () => nudgeSummonerScale(-0.1));
bindNoFocusPress(document.getElementById('btnSummonerSizeUp'), () => nudgeSummonerScale(0.1));

document.getElementById('btnToggleDragMode')?.addEventListener('click', (e) => {
  hudDragMode = !hudDragMode;
  document.body.classList.toggle('hud-drag-mode', hudDragMode);
  e.currentTarget.classList.toggle('active', hudDragMode);
  e.currentTarget.textContent = hudDragMode ? '✅ Verschieben beenden' : '🖐️ Widgets verschieben';
});

document.getElementById('btnResetHudLayout')?.addEventListener('click', async () => {
  const res = await window.poromac.resetHudLayout?.();
  if (res?.settings) applySettingsToOverlay(res.settings);
});

document.getElementById('btnImportRunes')?.addEventListener('click', async () => {
  const fb = document.getElementById('crbFeedback');
  if (!currentChampSelectPreset?.runePage) return;
  const res = await window.poromac.importRunes?.(currentChampSelectPreset.runePage);
  if (fb) {
    fb.textContent = res?.ok ? '✅ Runen importiert!' : `⚠️ ${res?.error || 'Fehler'}`;
    fb.classList.remove('hidden');
    clearTimeout(fb._t);
    fb._t = setTimeout(() => fb.classList.add('hidden'), 4000);
  }
});

document.getElementById('btnImportSpells')?.addEventListener('click', async () => {
  const fb = document.getElementById('crbFeedback');
  if (!currentChampSelectPreset?.spells?.length) return;
  const [spell1Id, spell2Id] = currentChampSelectPreset.spells;
  const res = await window.poromac.importSpells?.({ spell1Id, spell2Id });
  if (fb) {
    fb.textContent = res?.ok ? '✅ Spells gesetzt!' : `⚠️ ${res?.error || 'Fehler'}`;
    fb.classList.remove('hidden');
    clearTimeout(fb._t);
    fb._t = setTimeout(() => fb.classList.add('hidden'), 4000);
  }
});

btnRoleStats?.addEventListener('click', () => {
  window.poromac.openRoleStats(true);
});

btnCloseRoleStats?.addEventListener('click', () => {
  window.poromac.openRoleStats(false);
});

document.getElementById('btnRsRefresh')?.addEventListener('click', () => {
  window.poromac.openRoleStats(true);
});

// Role Stats Filter Click & Dropdown Handlers
document.querySelectorAll('#rsQueueFilters .rs-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    roleFilters.queue = btn.dataset.queue;
    document.querySelectorAll('#rsQueueFilters .rs-chip').forEach((b) => b.classList.toggle('active', b === btn));
    if (currentRoleStatsState) renderRoleStats(currentRoleStatsState, false);
  });
});

document.querySelectorAll('#rsLimitFilters .rs-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    roleFilters.limit = Number(btn.dataset.limit) || 999;
    document.querySelectorAll('#rsLimitFilters .rs-chip').forEach((b) => b.classList.toggle('active', b === btn));
    if (currentRoleStatsState) renderRoleStats(currentRoleStatsState, false);
  });
});

document.querySelectorAll('#rsOutcomeFilters .rs-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    roleFilters.outcome = btn.dataset.outcome;
    document.querySelectorAll('#rsOutcomeFilters .rs-chip').forEach((b) => b.classList.toggle('active', b === btn));
    if (currentRoleStatsState) renderRoleStats(currentRoleStatsState, false);
  });
});

document.getElementById('rsChampionSelect')?.addEventListener('change', (e) => {
  roleFilters.champion = e.target.value;
  if (currentRoleStatsState) renderRoleStats(currentRoleStatsState, false);
});

btnPostGame?.addEventListener('click', () => {
  window.poromac.openPostGame(true);
});

btnClosePostGame?.addEventListener('click', () => {
  user2dMapPreference = false;
  replay2d.playing = false;
  update2dTransportUI();
  document.getElementById('btnToggle2dMap')?.classList.remove('active');
  window.poromac.openPostGame(false);
});

document.getElementById('btnToggle2dMap')?.addEventListener('click', () => {
  const isCurrentlyHidden = pgReplayTheater.classList.contains('hidden');
  user2dMapPreference = isCurrentlyHidden;
  pgReplayTheater.classList.toggle('hidden', !user2dMapPreference);
  document.getElementById('btnToggle2dMap')?.classList.toggle('active', user2dMapPreference);
  if (!user2dMapPreference) {
    replay2d.playing = false;
    update2dTransportUI();
  }
});

btnLiveMode.addEventListener('click', () => {
  window.poromac.openPostGame(false);
  window.poromac.openRoleStats(false);
});

btnQuit.addEventListener('click', () => {
  window.poromac.quitApp();
});

// Post-Game Replay Action Buttons
function showReplayFeedback(msg) {
  const el = document.getElementById('pgReplayFeedback');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._hideTimer);
  el._hideTimer = setTimeout(() => el.classList.add('hidden'), 6000);
}

document.getElementById('btnReplayDownload')?.addEventListener('click', async () => {
  if (!currentPostGameState) return;
  showReplayFeedback('Starte .rofl Replay-Download über den League Client...');
  const res = await window.poromac.downloadReplay(currentPostGameState.gameId);
  if (res.ok) {
    showReplayFeedback(`Replay-Status: ${res.status?.label || 'Wird geladen...'}`);
  } else {
    showReplayFeedback(`Download-Fehler: ${res.error}`);
  }
});

document.getElementById('btnReplayWatch')?.addEventListener('click', async () => {
  if (!currentPostGameState) return;
  const localRofl = currentPostGameState.localRofls?.[0]?.fullPath || null;
  showReplayFeedback('Starte 3D League Replay-Engine...');
  const res = await window.poromac.watchReplay({
    gameId: currentPostGameState.gameId,
    roflPath: currentPostGameState.offlineMode ? localRofl : null
  });
  if (res.ok) {
    const modeHint =
      res.mode === 'direct-3d'
        ? '3D-Engine direkt ohne League Client gestartet!'
        : '3D Replay über League gestartet!';
    showReplayFeedback(`${modeHint} 2D-Map blendet sich automatisch aus, sobald das 3D-Replay läuft.`);
  } else {
    showReplayFeedback(`3D Replay konnte nicht gestartet werden: ${res.error}`);
  }
});

document.getElementById('btnPbFocusMe')?.addEventListener('click', async () => {
  const myName = currentPostGameState?.me?.name?.split('#')[0] || '';
  if (!myName) return;
  const res = await window.poromac.focusReplayCamera(myName);
  if (res.ok) {
    showReplayFeedback(`3D-Kamera auf ${myName} fokussiert!`);
  } else {
    showReplayFeedback('Kamera-Fokus nicht verfügbar (Replay-API ggf. nicht aktiv).');
  }
});

document.getElementById('btnEnableReplayApi')?.addEventListener('click', async () => {
  const res = await window.poromac.enableReplayApi();
  if (res.ok) {
    showReplayFeedback('EnableReplayApi=1 erfolgreich in game.cfg aktiviert! Beim nächsten 3D-Replay-Start aktiv.');
  } else {
    showReplayFeedback(`Konnte game.cfg nicht schreiben: ${res.error}`);
  }
});

function isRankedSoloOrFlex(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const qid = Number(obj.queueId || 0);
  if (qid > 0) {
    return qid === 420 || qid === 440;
  }
  const cat = String(obj.queueCategory || '').toUpperCase();
  const label = String(obj.queueLabel || '').toLowerCase();
  if (label.includes('clash')) return false;
  return cat === 'SOLO' || cat === 'FLEX';
}

// On-Demand AI Coach Helpers (never auto-runs, only on explicit click!)
function formatAiMarkdown(text) {
  const safe = String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return safe.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

async function triggerOverlayAiCoach(type, payload, btnEl, resultEl) {
  if (!btnEl || !resultEl) return;
  const origText = btnEl.textContent;
  btnEl.disabled = true;
  btnEl.textContent = '⏳ Analysiere...';
  resultEl.classList.remove('hidden');
  resultEl.innerHTML = `<div class="ai-coach-head"><span>🤖 AI COACH DENKT NACH...</span></div><div class="ai-coach-body" style="color:#94a3b8;">Lade Coaching-Analyse...</div>`;

  let res;
  try {
    res = await window.poromac.runAiAnalysis({ type, payload });
  } catch (err) {
    res = { ok: false, error: err?.message || 'Verbindungsfehler zur AI.' };
  } finally {
    btnEl.disabled = false;
    btnEl.textContent = origText;
  }

  if (!res?.ok) {
    resultEl.innerHTML = `
      <div class="ai-coach-head">
        <span>⚠️ AI COACH HINWEIS</span>
        <button class="ai-coach-close" title="Ausblenden">✕</button>
      </div>
      <div class="ai-coach-error">${formatAiMarkdown(res?.error || 'Unbekannter Fehler')}</div>
    `;
  } else {
    const runeBarHtml = res.aiRunePage
      ? `
        <div class="ai-rune-import-bar" style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;padding-top:8px;border-top:1px solid rgba(167,139,250,0.28);flex-wrap:wrap;">
          <span style="font-size:10px;color:#fde68a;font-weight:700;">⚡ ${formatAiMarkdown(res.aiRunePage.summary || res.aiRunePage.name)}</span>
          ${res.aiRunePage.perkPreview ? `<div style="width:100%;font-size:9.5px;color:#cbd5e1;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;line-height:1.35;background:rgba(0,0,0,0.28);padding:5px 7px;border-radius:6px;border:1px solid rgba(255,255,255,0.08);">${formatAiMarkdown(res.aiRunePage.perkPreview)}</div>` : ''}
          <div style="display:flex;gap:6px;align-items:center;">
            <button type="button" class="btn-replay primary ai-import-runes-btn" style="padding:4px 9px;font-size:10px;">⚡ AI-Runen in LoL importieren</button>
            ${res.aiRunePage.spells ? `<button type="button" class="btn-replay secondary ai-import-spells-btn" style="padding:4px 9px;font-size:10px;">✨ AI-Spells setzen</button>` : ''}
          </div>
          <div class="ai-import-feedback" style="width:100%;font-size:10px;color:#34d399;display:none;"></div>
        </div>
      `
      : '';

    resultEl.innerHTML = `
      <div class="ai-coach-head">
        <span>✨ AI COACH (${res.provider} • ${res.model})</span>
        <button class="ai-coach-close" title="Ausblenden">✕</button>
      </div>
      <div class="ai-coach-body">${formatAiMarkdown(res.text)}</div>
      ${runeBarHtml}
    `;

    if (res.aiRunePage) {
      const fbEl = resultEl.querySelector('.ai-import-feedback');
      const showFb = (msg, isErr = false) => {
        if (!fbEl) return;
        fbEl.style.display = 'block';
        fbEl.style.color = isErr ? '#f87171' : '#34d399';
        fbEl.textContent = msg;
      };

      resultEl.querySelector('.ai-import-runes-btn')?.addEventListener('click', async () => {
        showFb('⏳ Importiere AI-Runenseite in den League Client...');
        const imp = await window.poromac.importRunes(res.aiRunePage);
        if (imp?.ok) {
          showFb(`✅ "${res.aiRunePage.name}" direkt in League of Legends importiert & aktiviert!`);
        } else {
          showFb(`❌ Import fehlgeschlagen: ${imp?.error || 'League Client nicht bereit'}`, true);
        }
      });

      if (res.aiRunePage.spells) {
        resultEl.querySelector('.ai-import-spells-btn')?.addEventListener('click', async () => {
          showFb('⏳ Setze Summoner Spells...');
          const sp = await window.poromac.importSpells(res.aiRunePage.spells);
          if (sp?.ok) {
            showFb('✅ AI Summoner Spells direkt in der Champ Select gesetzt!');
          } else {
            showFb(`❌ Spells konnten nicht gesetzt werden: ${sp?.error || 'Fehler'}`, true);
          }
        });
      }
    }
  }

  resultEl.querySelector('.ai-coach-close')?.addEventListener('click', () => {
    resultEl.classList.add('hidden');
  });
}

document.getElementById('btnAiChampCoach')?.addEventListener('click', () => {
  if (!lastChampSelectData) return;
  const selectedRole = selectedDraftRole && selectedDraftRole !== 'AUTO' ? selectedDraftRole : lastChampSelectData.myPosition;
  triggerOverlayAiCoach(
    'champSelect',
    { ...lastChampSelectData, selectedRole },
    document.getElementById('btnAiChampCoach'),
    document.getElementById('aiChampResult')
  );
});

document.getElementById('btnAiChampRunes')?.addEventListener('click', () => {
  if (!lastChampSelectData) return;
  const selectedRole = selectedDraftRole && selectedDraftRole !== 'AUTO' ? selectedDraftRole : lastChampSelectData.myPosition;
  triggerOverlayAiCoach(
    'champSelectRunes',
    { ...lastChampSelectData, selectedRole },
    document.getElementById('btnAiChampRunes'),
    document.getElementById('aiChampResult')
  );
});

document.getElementById('btnAiPostCoach')?.addEventListener('click', () => {
  if (!currentPostGameState || !isRankedSoloOrFlex(currentPostGameState)) return;
  triggerOverlayAiCoach(
    'postGame',
    currentPostGameState,
    document.getElementById('btnAiPostCoach'),
    document.getElementById('aiPostResult')
  );
});

document.getElementById('btnPbBack')?.addEventListener('click', async () => {
  const cur = currentPostGameState?.replayPlayback?.time || 0;
  const res = await window.poromac.controlReplay({ time: Math.max(0, cur - 10) });
  if (!res.ok) showReplayFeedback(res.error);
});

document.getElementById('btnPbFwd')?.addEventListener('click', async () => {
  const cur = currentPostGameState?.replayPlayback?.time || 0;
  const res = await window.poromac.controlReplay({ time: cur + 10 });
  if (!res.ok) showReplayFeedback(res.error);
});

document.getElementById('btnPbPlayPause')?.addEventListener('click', async () => {
  const paused = Boolean(currentPostGameState?.replayPlayback?.paused);
  const res = await window.poromac.controlReplay({ paused: !paused });
  if (!res.ok) showReplayFeedback(res.error);
});

document.getElementById('btnPbSpeed')?.addEventListener('click', async () => {
  const speeds = [0.5, 1.0, 2.0, 4.0];
  const nextIdx = (speeds.indexOf(currentReplaySpeed) + 1) % speeds.length;
  currentReplaySpeed = speeds[nextIdx];
  const res = await window.poromac.controlReplay({ speed: currentReplaySpeed });
  if (res.ok) {
    document.getElementById('btnPbSpeed').textContent = `${currentReplaySpeed}x`;
  } else {
    showReplayFeedback(res.error);
  }
});

// =========================================================================
// BUILT-IN 2D TACTICAL MINIMAP REPLAY PLAYER CONTROLS & ENGINE
// =========================================================================
const theaterScrubber = document.getElementById('theaterScrubber');
const btn2dPlayPause = document.getElementById('btn2dPlayPause');
const btn2dSpeed = document.getElementById('btn2dSpeed');

btn2dPlayPause?.addEventListener('click', () => {
  if (replay2d.timeSec >= replay2d.durationSec) {
    replay2d.timeSec = 0;
  }
  replay2d.playing = !replay2d.playing;
  replay2d.lastTickMs = performance.now();
  update2dTransportUI();
});

document.getElementById('btn2dBack')?.addEventListener('click', () => {
  replay2d.timeSec = Math.max(0, replay2d.timeSec - 15);
  render2dReplayFrame();
});

document.getElementById('btn2dFwd')?.addEventListener('click', () => {
  replay2d.timeSec = Math.min(replay2d.durationSec, replay2d.timeSec + 15);
  render2dReplayFrame();
});

btn2dSpeed?.addEventListener('click', () => {
  const speeds = [1, 2, 4, 8, 16];
  const idx = (speeds.indexOf(replay2d.speed) + 1) % speeds.length;
  replay2d.speed = speeds[idx];
  update2dTransportUI();
});

theaterScrubber?.addEventListener('input', (e) => {
  replay2d.timeSec = Number(e.target.value) || 0;
  render2dReplayFrame();
});

function update2dTransportUI() {
  if (btn2dPlayPause) {
    btn2dPlayPause.textContent = replay2d.playing ? '⏸ Pause' : '▶ Play';
  }
  if (btn2dSpeed) {
    btn2dSpeed.textContent = `${replay2d.speed}x`;
  }
}

function init2dReplayTheater(data) {
  const rf = data.replayFrames;
  if (!rf || !Array.isArray(rf.frames) || rf.frames.length === 0) {
    return;
  }

  // Only re-initialize DOM tokens when switching to a different match
  if (replay2d.gameId === data.gameId) {
    return;
  }

  replay2d.gameId = data.gameId;
  replay2d.frames = rf.frames;
  replay2d.mapEvents = rf.mapEvents || [];
  replay2d.durationSec = rf.durationSec || data.gameDuration || 1600;
  replay2d.timeSec = 0;
  replay2d.playing = false; // Never auto-play until user clicks Play or a Key Moment
  replay2d.lastTickMs = performance.now();

  const mapImg = document.getElementById('theaterMapImg');
  if (mapImg && rf.mapUrl) {
    mapImg.src = rf.mapUrl;
  }

  if (theaterScrubber) {
    theaterScrubber.max = String(replay2d.durationSec);
    theaterScrubber.value = '0';
  }

  // Render Key Moment dots on the scrubber bar
  const markersEl = document.getElementById('theaterScrubberMarkers');
  if (markersEl) {
    markersEl.innerHTML = (data.keyMoments || [])
      .map((m) => {
        const pct = Math.max(0, Math.min(100, (m.timeSec / Math.max(1, replay2d.durationSec)) * 100));
        return `<span class="scrubber-dot ${m.type}" style="left:${pct.toFixed(1)}%" title="${formatSeconds(m.timeSec)} ${m.title}"></span>`;
      })
      .join('');
  }

  // Create the 10 Champion Tokens on the Summoner's Rift stage
  const champsLayer = document.getElementById('theaterChampionsLayer');
  const allPlayers = [...(data.teams?.BLUE || []), ...(data.teams?.RED || [])];
  replay2d.participants = {};

  if (champsLayer) {
    champsLayer.innerHTML = allPlayers
      .map((p) => {
        replay2d.participants[p.participantId] = p;
        const cls = `${p.teamId === 200 ? 'red' : ''} ${p.isMe ? 'me' : ''}`;
        return `
          <div class="map-champ-token ${cls}" id="token_p_${p.participantId}" title="${p.champion?.name || ''} (${p.name})">
            <img src="${p.champion?.icon || ''}" alt="${p.champion?.name || ''}" />
          </div>
        `;
      })
      .join('');
  }

  update2dTransportUI();
  render2dReplayFrame();
}

function render2dReplayFrame() {
  const frames = replay2d.frames;
  if (!frames || frames.length === 0) return;

  const t = replay2d.timeSec;
  if (theaterScrubber) {
    theaterScrubber.value = String(Math.floor(t));
  }
  const clockEl = document.getElementById('theaterClock');
  if (clockEl) {
    clockEl.textContent = `${formatSeconds(t)} / ${formatSeconds(replay2d.durationSec)}`;
  }

  // Find surrounding frames [f0, f1] for smooth linear interpolation
  let f0 = frames[0];
  let f1 = frames[frames.length - 1];
  for (let i = 0; i < frames.length - 1; i++) {
    if (t >= frames[i].timeSec && t <= frames[i + 1].timeSec) {
      f0 = frames[i];
      f1 = frames[i + 1];
      break;
    }
  }
  if (t >= frames[frames.length - 1].timeSec) {
    f0 = frames[frames.length - 1];
    f1 = f0;
  }

  const span = Math.max(1, f1.timeSec - f0.timeSec);
  const alpha = f0 === f1 ? 0 : Math.max(0, Math.min(1, (t - f0.timeSec) / span));

  // Interpolate Champion positions
  for (const pid of Object.keys(replay2d.participants)) {
    const p0 = f0.positions?.[pid];
    const p1 = f1.positions?.[pid] || p0;
    const token = document.getElementById(`token_p_${pid}`);
    if (token && p0) {
      const x = p0.x + (p1.x - p0.x) * alpha;
      const y = p0.y + (p1.y - p0.y) * alpha;
      token.style.left = `${(x * 100).toFixed(2)}%`;
      token.style.top = `${(y * 100).toFixed(2)}%`;
    }
  }

  // Interpolate Team Gold Diff Pill
  const blueGold = (f0.blueGold || 0) + ((f1.blueGold || 0) - (f0.blueGold || 0)) * alpha;
  const redGold = (f0.redGold || 0) + ((f1.redGold || 0) - (f0.redGold || 0)) * alpha;
  const diff = blueGold - redGold;
  const goldPill = document.getElementById('theaterGoldDiff');
  if (goldPill) {
    const leadTeam = diff >= 0 ? 'Blue' : 'Red';
    goldPill.textContent = `${leadTeam} +${(Math.abs(diff) / 1000).toFixed(1)}k G`;
    goldPill.classList.toggle('red-lead', diff < 0);
  }

  // Show active Map Event Pings within ±14s of current replay timestamp
  const eventsLayer = document.getElementById('theaterEventsLayer');
  const bannerEl = document.getElementById('theaterEventBanner');
  const activeEvents = replay2d.mapEvents.filter((ev) => Math.abs(ev.timeSec - t) <= 14);

  if (eventsLayer) {
    eventsLayer.innerHTML = activeEvents
      .map((ev) => {
        const isObj = ev.type === 'ELITE_MONSTER_KILL';
        let icon = '⚔️';
        if (isObj) {
          icon = ev.monsterType === 'BARON_NASHOR' ? '👾' : ev.monsterType === 'RIFTHERALD' ? '👁️' : '🐉';
        }
        return `<div class="map-event-ping ${isObj ? 'objective' : ''}" style="left:${(ev.x * 100).toFixed(1)}%;top:${(ev.y * 100).toFixed(1)}%">${icon}</div>`;
      })
      .join('');
  }

  if (bannerEl) {
    if (activeEvents.length > 0) {
      const ev = activeEvents[0];
      const killer = replay2d.participants[ev.killerId]?.champion?.name || 'Team';
      const victim = replay2d.participants[ev.victimId]?.champion?.name || '';
      const text =
        ev.type === 'ELITE_MONSTER_KILL'
          ? `${formatSeconds(ev.timeSec)} • ${ev.monsterType || 'Objective'} gesichert (${killer})`
          : `${formatSeconds(ev.timeSec)} • ${killer} eliminiert ${victim}`;
      bannerEl.textContent = text;
      bannerEl.classList.remove('hidden');
    } else {
      bannerEl.classList.add('hidden');
    }
  }
}

// Smooth 60fps animation loop for the 2D Replay Theater
function replay2dLoop(nowMs) {
  if (
    replay2d.playing &&
    !viewPostGame.classList.contains('hidden') &&
    !pgReplayTheater.classList.contains('hidden')
  ) {
    const dtSec = Math.min(0.25, (nowMs - (replay2d.lastTickMs || nowMs)) / 1000);
    replay2d.timeSec += dtSec * replay2d.speed;
    if (replay2d.timeSec >= replay2d.durationSec) {
      replay2d.timeSec = replay2d.durationSec;
      replay2d.playing = false;
      update2dTransportUI();
    }
    render2dReplayFrame();
  }
  replay2d.lastTickMs = nowMs;
  requestAnimationFrame(replay2dLoop);
}
requestAnimationFrame(replay2dLoop);

function formatSeconds(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function updateActiveButtons(forcePostGameView, forceRoleStatsView) {
  btnRoleStats?.classList.toggle('active', Boolean(forceRoleStatsView));
  btnPostGame?.classList.toggle('active', Boolean(forcePostGameView));
  btnLiveMode.classList.toggle('active', !forcePostGameView && !forceRoleStatsView);
}

document.querySelectorAll('#draftRoleChips .rs-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    selectedDraftRole = btn.dataset.drole || 'AUTO';
    document.querySelectorAll('#draftRoleChips .rs-chip').forEach((b) => b.classList.toggle('active', b === btn));
    if (lastChampSelectData) renderDraftAdvisor(lastChampSelectData);
  });
});

function renderDraftCard(item, idx) {
  return `
    <div class="draft-card">
      <div class="draft-rank">#${idx + 1}</div>
      <img src="${item.icon || ''}" alt="${item.name || ''}" />
      <div class="draft-card-body">
        <div class="draft-card-top">
          <span class="draft-champ-name">${item.name || ''}</span>
          <span class="draft-score-pill">${item.matchPct ?? 80}% Fit</span>
        </div>
        <div class="draft-badge-row">
          <span class="draft-match-badge">${item.badge || ''}</span>
          <span style="font-size:9px;color:#94a3b8;">${item.dmg || ''}</span>
        </div>
        <div class="draft-reason">${item.reason || ''}</div>
      </div>
    </div>
  `;
}

function renderDraftAdvisor(data) {
  const wrap = document.getElementById('champDraftAdvisor');
  if (!wrap || !data) return;

  const autoRole = data.myPosition || 'MIDDLE';
  const effectiveRole = selectedDraftRole === 'AUTO' ? autoRole : selectedDraftRole;
  const draft = data.draftByRole?.[effectiveRole] || data.draftRecommendations;
  if (!draft) {
    wrap.classList.add('hidden');
    return;
  }

  wrap.classList.remove('hidden');

  const roleLabels = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'ADC', UTILITY: 'Support' };
  const autoBtn = document.querySelector('#draftRoleChips .rs-chip[data-drole="AUTO"]');
  if (autoBtn) autoBtn.textContent = `Auto (${roleLabels[autoRole] || autoRole})`;

  const metaEl = document.getElementById('draftMetaStrip');
  if (metaEl) {
    const pills = [];
    pills.push(`<span class="draft-meta-pill">Rolle: <strong>${roleLabels[effectiveRole] || effectiveRole}</strong></span>`);
    pills.push(`<span class="draft-meta-pill">Team: ${(draft.allyChamps || []).length ? draft.allyChamps.join(', ') : 'noch keine Picks'}</span>`);
    pills.push(`<span class="draft-meta-pill">Gegner: ${(draft.enemyChamps || []).length ? draft.enemyChamps.join(', ') : 'noch keine Picks'}</span>`);
    if ((draft.bannedChamps || []).length) {
      pills.push(`<span class="draft-meta-pill">Bans: ${draft.bannedChamps.slice(0, 6).join(', ')}${draft.bannedChamps.length > 6 ? '…' : ''}</span>`);
    }
    for (const w of draft.teamWarnings || []) {
      pills.push(`<span class="draft-meta-pill warn">${w}</span>`);
    }
    metaEl.innerHTML = pills.join('');
  }

  const cSub = document.getElementById('draftCounterSub');
  if (cSub) cSub.textContent = draft.modeCounter === 'blind' ? 'Sichere Blind-Picks' : `vs ${draft.enemyChamps.length} Gegner-Pick(s)`;
  const sSub = document.getElementById('draftSynergySub');
  if (sSub) sSub.textContent = draft.modeSynergy === 'blind' ? 'Flexible Team-Picks' : `mit ${draft.allyChamps.length} Ally-Pick(s)`;

  const cList = document.getElementById('draftCountersList');
  if (cList) {
    cList.innerHTML = (draft.topCounters || []).map((it, i) => renderDraftCard(it, i)).join('');
  }
  const sList = document.getElementById('draftSynergiesList');
  if (sList) {
    sList.innerHTML = (draft.topSynergies || []).map((it, i) => renderDraftCard(it, i)).join('');
  }
}

function renderChampSelect(data) {
  lastChampSelectData = data;
  document.getElementById('champTimer').textContent = `${data.timer || 0}s`;
  renderDraftAdvisor(data);

  // 1-Click Runes, Spells, Skill-Order & Counter/Ban Bar
  const runeBar = document.getElementById('champRuneBar');
  currentChampSelectPreset = data.myBuildPreset || null;
  if (runeBar) {
    if (data.myBuildPreset) {
      runeBar.classList.remove('hidden');
      const bp = data.myBuildPreset;
      document.getElementById('crbTitle').textContent = `⚡ ${bp.championName} • ${bp.keystoneName} (${bp.summary})`;
      document.getElementById('crbMeta').textContent = `Skill-Order: ${bp.skillOrder} • Spells: ${(bp.spellNames || []).join(' + ')} • ${bp.tips || ''}`;
      const tags = [];
      const bans = data.counterAdvice?.suggestedBans || bp.bans || [];
      if (bans.length) tags.push(`<span class="crb-tag">🚫 Bans: ${bans.slice(0, 3).join(', ')}</span>`);
      for (const note of data.counterAdvice?.teamCompNotes || []) {
        tags.push(`<span class="crb-tag tip">💡 ${note}</span>`);
      }
      document.getElementById('crbTags').innerHTML = tags.join('');
    } else {
      runeBar.classList.add('hidden');
    }
  }

  const container = document.getElementById('teamCardsContainer');

  const cardsHtml = (data.myTeam || [])
    .map((p) => {
      const wrClass = p.winrate >= 55 ? 'high' : p.winrate <= 47 ? 'low' : '';
      const totalGames = (p.wins || 0) + (p.losses || 0);
      const tagsHtml = (p.tags || [])
        .map((t) => `<span class="poro-tag ${t.type || 'neutral'}">${t.label}</span>`)
        .join('');

      return `
        <div class="player-card">
          <div class="card-top">
            <div class="card-top-left">
              <img class="champ-avatar" src="${p.champion?.icon || ''}" alt="${p.champion?.name || ''}" />
              <div class="player-ident">
                <div class="role-badge">${p.position || 'FLEX'} • ${p.champion?.name || 'Selecting...'}</div>
                <div class="summoner-name" title="${p.summonerName}">${p.summonerName}</div>
              </div>
            </div>
            <div style="text-align: right; flex-shrink: 0;">
              <div class="rank-title">${p.rank || 'Unranked'}</div>
              <div class="rank-lp">${p.lp || 0} LP</div>
            </div>
          </div>

          <div class="winrate-box">
            <div class="wr-header">
              <span>WR (${totalGames}G): <strong class="wr-percent ${wrClass}">${p.winrate}%</strong></span>
              <span>KDA: <strong>${p.recentKda}</strong> (${p.kdaRatio})</span>
            </div>
            <div class="wr-bar-bg">
              <div class="wr-bar-fill" style="width: ${Math.min(100, Math.max(10, p.winrate))}%"></div>
            </div>
          </div>

          <div class="tags-list">
            ${tagsHtml}
          </div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = cardsHtml;
}

function renderEpicTimerElement(el, objData, overrideKey) {
  if (!el || !objData) return;
  const now = Date.now();
  if (epicManualOverrides[overrideKey] && epicManualOverrides[overrideKey] > now) {
    const rem = Math.ceil((epicManualOverrides[overrideKey] - now) / 1000);
    el.textContent = formatSeconds(rem);
    el.className = 'obj-timer respawning';
    return;
  }

  if (objData.status === 'ALIVE') {
    el.textContent = 'ALIVE';
    el.className = 'obj-timer';
  } else if (objData.status === 'SLAIN' || objData.status === 'DESPAWNED') {
    el.textContent = objData.status;
    el.className = 'obj-timer slain';
  } else {
    el.textContent = formatSeconds(objData.remainingSec);
    el.className = 'obj-timer respawning';
  }
}

function renderInGame(data) {
  const me = data.activePlayer || {};
  document.getElementById('hudChampName').textContent = me.championName || 'Summoner';
  document.getElementById('hudLevel').textContent = `Lv. ${me.level || 1}`;
  document.getElementById('hudGameClock').textContent = formatSeconds(data.gameTime || 0);

  document.getElementById('hudKda').textContent = `${me.kills || 0} / ${me.deaths || 0} / ${me.assists || 0}`;
  document.getElementById('hudKdaRatio').textContent = `${me.kdaRatio || 0} KDA`;

  document.getElementById('hudCs').textContent = `${me.creepScore || 0} (${me.csPerMin || 0}/m)`;
  let csPace = 'Solid Pace';
  if (me.csPerMin >= 8.0) csPace = 'Challenger Pace 🔥';
  else if (me.csPerMin >= 7.0) csPace = 'Diamond Pace ⚡';
  else if (me.csPerMin < 5.0) csPace = 'Focus Farm 🌱';
  document.getElementById('hudCsRating').textContent = csPace;

  document.getElementById('hudGold').textContent = `${(me.currentGold || 0).toLocaleString()} G`;
  document.getElementById('hudWardScore').textContent = `Vision Score: ${me.wardScore || 0}`;

  // Lane opponent diff pill
  const diffEl = document.getElementById('hudLaneDiff');
  if (diffEl) {
    if (data.laneDiff) {
      const d = data.laneDiff;
      const sign = d.csDiff >= 0 ? '+' : '';
      diffEl.textContent = `vs ${d.opponentChamp}: ${sign}${d.csDiff} CS`;
      diffEl.classList.remove('hidden');
      diffEl.classList.toggle('behind', d.csDiff < -5);
    } else {
      diffEl.classList.add('hidden');
    }
  }

  // Live Stack-Pace Widget (Stack Champions only)
  const lspEl = document.getElementById('liveStackPaceWidget');
  if (lspEl) {
    const showLsp = hudSettings.hud.showStackPace !== false && Boolean(data.liveStackPace);
    lspEl.classList.toggle('hidden', !showLsp);
    if (showLsp && data.liveStackPace) {
      const sp = data.liveStackPace;
      const meta = sp.champion || {};
      const srcTag = sp.source === 'live' ? '📡' : '~';
      document.getElementById('lspTitle').textContent = `${meta.icon || '🔥'} ${meta.name || ''} • ${meta.passiveName || 'Stacks'}`;
      const stEl = document.getElementById('lspStatus');
      stEl.textContent = sp.status === 'AHEAD' ? 'AHEAD' : (sp.status === 'BEHIND' ? 'BEHIND' : 'ON PACE');
      stEl.className = `lsp-status-pill ${sp.status === 'AHEAD' ? 'ahead' : (sp.status === 'BEHIND' ? 'behind' : '')}`;
      document.getElementById('lspStacks').textContent = `${srcTag}${sp.currentStacks} ${meta.unit || 'Stacks'}`;
      document.getElementById('lspRate').textContent = `${sp.stacksPerMin}/m • Ziel ${sp.targetAtNow}`;
      document.getElementById('lspBarFill').style.width = `${Math.min(100, Math.max(4, sp.pacePct || 0))}%`;
      const deltaSign = sp.delta >= 0 ? '+' : '';
      const etaTxt = sp.nextMilestone ? ` • ${sp.nextMilestone} @~${sp.etaMinute ?? '?'}m` : ' • Max erreicht!';
      document.getElementById('lspSub').textContent = `${deltaSign}${sp.delta} vs Ziel-Pace${etaTxt}`;
    }
  }

  // Compact Objective Ward-Base Notifier bar inside Jungle Widget
  const wbBar = document.getElementById('wardBaseAlertBar');
  const wbAlert = data.wardBaseAlert;
  if (wbBar) {
    if (wbAlert && wbAlert.phase !== 'CALM' && hudSettings.hud.showWardBaseNotifier !== false) {
      wbBar.className = `ward-base-pill ${wbAlert.severity || 'info'}`;
      const tEl = document.getElementById('wardBaseTitle');
      const dEl = document.getElementById('wardBaseDetail');
      if (tEl) tEl.textContent = wbAlert.title || '';
      if (dEl) dEl.textContent = `${wbAlert.status === 'ALIVE' ? 'LIVE' : formatSeconds(wbAlert.remainingSec)} • ${wbAlert.detail || ''}`;
    } else {
      wbBar.className = 'ward-base-pill hidden';
    }
  }

  // Epic Objective Timers (Drake, Voidgrubs/Herald, Baron)
  renderEpicTimerElement(document.getElementById('dragonTimer'), data.objectives?.dragon, 'dragon');
  renderEpicTimerElement(document.getElementById('baronTimer'), data.objectives?.baron, 'baron');

  const topPit = data.objectives?.topPit;
  if (topPit) {
    document.getElementById('pitIcon').textContent = topPit.icon || '🐛';
    document.getElementById('pitName').textContent = topPit.name || 'Voidgrubs';
    renderEpicTimerElement(document.getElementById('pitTimer'), topPit, 'topPit');
  }

  updateJungleCampUI();

  // Live Teams Table & Enemy Summoners inside Jungle Timer Widget
  latestInGameTimeSec = Number(data.gameTime) || 0;
  const enemyTeamKey = data.myTeamKey === 'CHAOS' ? 'ORDER' : 'CHAOS';
  latestEnemyPlayers = data.teams?.[enemyTeamKey] || [];
  const showSpells = hudSettings.hud.showEnemySummoners !== false;

  const jungleSpellsList = document.getElementById('jungleEnemySpellsList');
  const pingPill = document.getElementById('autoPingStatusPill');
  if (pingPill) {
    latestAutoPingStatus = data.autoPingStatus || 'stopped';
    if (latestAutoPingStatus === 'active') {
      pingPill.textContent = '👁 Ping-OCR';
      pingPill.className = 'auto-ping-pill active';
      pingPill.title = 'Automatische Chat-Ping-Erkennung aktiv (Apple Vision)';
    } else if (latestAutoPingStatus === 'no-permission') {
      pingPill.textContent = '🔒 Freigabe nötig';
      pingPill.className = 'auto-ping-pill warn';
      pingPill.title = 'Klick öffnet macOS Einstellungen → Bildschirmaufnahme für PoroMac';
    } else if (latestAutoPingStatus === 'disabled') {
      pingPill.textContent = 'OCR AUS';
      pingPill.className = 'auto-ping-pill';
      pingPill.title = 'Auto-Ping OCR ist in den Einstellungen deaktiviert';
    } else {
      pingPill.textContent = 'Manuell';
      pingPill.className = 'auto-ping-pill';
      pingPill.title = 'Klick auf einen Spell startet den Timer';
    }
  }
  const sumBoxEl = document.getElementById('summonerOverlayWidget');
  if (sumBoxEl) {
    sumBoxEl.classList.toggle('hidden', !showSpells || Boolean(data.summonerPadOpen));
  }
  if (jungleSpellsList && showSpells && !data.summonerPadOpen) {
    jungleSpellsList.innerHTML = latestEnemyPlayers
      .map((p) => {
        const roleKey = String(p.position || 'NONE').toUpperCase();
        const roleLbl = ROLE_SHORT_LABELS[roleKey] || '—';
        const btns = (p.summonerSpells || [])
          .map((sp) => {
            const key = `${p.championName}_${sp.name}`;
            const exp = spellTimers[key];
            const onCd = exp && exp > Date.now();
            const rem = onCd ? Math.ceil((exp - Date.now()) / 1000) : 0;
            const txt = onCd ? (rem >= 60 ? `${Math.ceil(rem / 60)}m` : `${rem}`) : '';
            return `<button type="button" tabindex="-1" class="spell-cd-btn lg ${onCd ? 'on-cd' : ''}" data-spell-key="${key}" data-champ="${p.championName}" data-role="${roleKey}" data-spell="${sp.name}" data-icon="${sp.icon || ''}" data-cd="${sp.effectiveCdSec || sp.baseCooldown || 300}" title="${p.championName} ${sp.name} (${sp.effectiveCdSec || sp.baseCooldown}s CD${sp.hasHaste ? ' inkl. Haste' : ''}) — Klick startet Timer">
              <img src="${sp.icon}" alt="${sp.name}" />
              <span class="spell-cd-overlay">${txt}</span>
            </button>`;
          })
          .join('');
        return `<div class="j-enemy-row">
          <div class="j-enemy-meta">
            <span class="j-enemy-role">${roleLbl}</span>
            <span class="j-enemy-champ">${p.championName}</span>
          </div>
          <div class="j-enemy-btns">${btns}</div>
        </div>`;
      })
      .join('');
  }

  const renderTeamRows = (players, isChaos) =>
    (players || [])
      .map((p) => {
        const miniItemsHtml = (p.inventorySlots || p.items || [])
          .slice(0, 6)
          .map((item) =>
            item
              ? `<img class="lp-mini-item" src="${item.icon}" alt="${item.name}" title="${item.name}" />`
              : `<span class="lp-mini-empty"></span>`
          )
          .join('');

        const scoutLine = p.scouting
          ? `<div class="lp-scout-line">${p.scouting.rank || 'Unranked'} • ${p.scouting.winrate ?? 50}% WR</div>`
          : '';

        const spellsHtml =
          showSpells && Array.isArray(p.summonerSpells) && p.summonerSpells.length > 0
            ? `<div class="lp-spells-row">${p.summonerSpells
                .map((sp) => {
                  const key = `${p.championName}_${sp.name}`;
                  const exp = spellTimers[key];
                  const onCd = exp && exp > Date.now();
                  const rem = onCd ? Math.ceil((exp - Date.now()) / 1000) : 0;
                  const txt = onCd ? (rem >= 60 ? `${Math.ceil(rem / 60)}m` : `${rem}`) : '';
                  return `<button type="button" tabindex="-1" class="spell-cd-btn ${onCd ? 'on-cd' : ''}" data-spell-key="${key}" data-champ="${p.championName}" data-role="${String(p.position || 'NONE').toUpperCase()}" data-spell="${sp.name}" data-icon="${sp.icon || ''}" data-cd="${sp.effectiveCdSec || sp.baseCooldown || 300}" title="${sp.name} (${sp.effectiveCdSec || sp.baseCooldown}s CD${sp.hasHaste ? ' inkl. Haste' : ''}) — Klick startet Timer">
                    <img src="${sp.icon}" alt="${sp.name}" />
                    <span class="spell-cd-overlay">${txt}</span>
                  </button>`;
                })
                .join('')}</div>`
            : '';

        return `
      <div class="live-player-row ${isChaos ? 'chaos' : ''} ${p.isDead ? 'dead' : ''}">
        <div class="lp-left">
          <div class="lp-champ">${p.championName} <span class="lp-meta">Lv.${p.level}</span></div>
          ${scoutLine}
          <div class="lp-items-row">${miniItemsHtml}</div>
          ${spellsHtml}
        </div>
        <div class="lp-stats">
          ${
            p.isDead
              ? `<span class="dead-badge">💀 ${p.respawnTimer}s</span>`
              : `<div>${p.kills}/${p.deaths}/${p.assists}</div><div class="lp-meta">${p.cs} CS</div>`
          }
        </div>
      </div>
    `;
      })
      .join('');

  document.getElementById('orderTeamCol').innerHTML = renderTeamRows(data.teams?.ORDER, false);
  document.getElementById('chaosTeamCol').innerHTML = renderTeamRows(data.teams?.CHAOS, true);

  document.querySelectorAll('.spell-cd-btn').forEach((btn) => {
    bindNoFocusPress(btn, () => {
      const key = btn.dataset.spellKey;
      const cdSec = Number(btn.dataset.cd) || 300;
      const champ = btn.dataset.champ || key.split('_')[0] || 'Enemy';
      const role = btn.dataset.role || 'NONE';
      const spellName = btn.dataset.spell || key.split('_')[1] || 'Spell';
      const icon = btn.dataset.icon || '';
      if (spellTimers[key] && spellTimers[key] > Date.now()) {
        delete spellTimers[key];
        delete spellTimerMeta[key];
      } else {
        spellTimers[key] = Date.now() + cdSec * 1000;
        spellTimerMeta[key] = {
          championName: champ,
          role,
          spellName,
          icon,
          source: 'manual'
        };
      }
      window.poromac.toggleSpellTimer?.({
        key,
        championName: champ,
        role,
        spellName,
        icon,
        durationSec: cdSec,
        source: 'manual'
      });
      updateSpellCooldownUI();
    });
  });

  updateSpellCooldownUI();

  if (data.buildAnalysis) {
    renderBuildAdvisor(data.buildAnalysis);
  }
}

function renderBuildAdvisor(build) {
  const archEl = document.getElementById('buildArchetypeBadge');
  if (archEl) archEl.textContent = build.archetype || 'CORE';

  // 1. Enemy Damage Split & Threat Alerts
  const threat = build.threatAnalysis || { adPercent: 50, apPercent: 50, alerts: [] };
  const adLabel = document.getElementById('enemyAdLabel');
  const apLabel = document.getElementById('enemyApLabel');
  const adBar = document.getElementById('enemyAdBar');
  const apBar = document.getElementById('enemyApBar');

  if (adLabel) adLabel.textContent = `Gegner AD: ${threat.adPercent}%`;
  if (apLabel) apLabel.textContent = `AP: ${threat.apPercent}%`;
  if (adBar) adBar.style.width = `${threat.adPercent}%`;
  if (apBar) apBar.style.width = `${threat.apPercent}%`;

  const alertsRow = document.getElementById('threatAlertsRow');
  if (alertsRow) {
    alertsRow.innerHTML = (threat.alerts || [])
      .map(
        (a) =>
          `<span class="threat-badge ${a.type || 'warning'}" title="${a.detail || ''}">⚠️ ${a.label}</span>`
      )
      .join('');
  }

  // 2. Current Owned Items (6 Main Slots + 1 Trinket Slot)
  const ownedContainer = document.getElementById('ownedItemsContainer');
  if (ownedContainer) {
    const slots = [];
    const invSlots = build.inventorySlots || build.currentItems || [];
    for (let i = 0; i < 6; i++) {
      const item = invSlots[i];
      if (item) {
        const countBadge = item.count > 1 ? `<span class="slot-count">${item.count}</span>` : '';
        slots.push(`
          <div class="owned-slot filled" title="${item.name} (${item.cost || 0} G)">
            <img src="${item.icon}" alt="${item.name}" />
            ${countBadge}
          </div>
        `);
      } else {
        slots.push(`<div class="owned-slot empty" title="Leerer Slot ${i + 1}"></div>`);
      }
    }

    // Add Trinket Slot (Slot 7)
    const trinket = build.trinketSlot;
    if (trinket) {
      slots.push(`
        <div class="owned-slot trinket filled" title="Trinket: ${trinket.name}">
          <img src="${trinket.icon}" alt="${trinket.name}" />
        </div>
      `);
    } else {
      slots.push(`<div class="owned-slot trinket empty" title="Kein Trinket"></div>`);
    }

    ownedContainer.innerHTML = slots.join('');
  }

  // 3. Immediate Recall / Gold Buy Window Banner
  const banner = document.getElementById('recallAdviceBanner');
  const headline = document.getElementById('recallHeadline');
  const subtext = document.getElementById('recallSubtext');
  const advice = build.recallAdvice || {};

  if (banner && headline && subtext) {
    banner.className = `recall-banner ${(advice.status || 'FARM').toLowerCase()}`;
    headline.textContent = advice.headline || '';
    subtext.textContent = advice.subtext || '';
  }

  // 4. Recommended Next Items Cards
  const nextContainer = document.getElementById('nextItemsContainer');
  if (nextContainer) {
    nextContainer.innerHTML = (build.nextItems || [])
      .map((item, idx) => {
        let goldBadgeHtml = '';
        if (item.canAffordFull) {
          goldBadgeHtml = `<span class="buy-tag ready">JETZT KAUFBAR (${item.remainingCost} G)</span>`;
        } else if (item.nextComponentBuy && item.nextComponentBuy.canAfford) {
          goldBadgeHtml = `<span class="buy-tag comp">Teil-Item: ${item.nextComponentBuy.name} (${item.nextComponentBuy.cost} G)</span>`;
        } else {
          goldBadgeHtml = `<span class="buy-tag missing">Noch ${item.goldNeeded} G (${item.remainingCost} G)</span>`;
        }

        const ownedCompHint =
          item.ownedComponents && item.ownedComponents.length > 0
            ? `<div class="rec-comp-owned">✓ Im Inventar: ${item.ownedComponents.join(', ')}</div>`
            : '';

        return `
          <div class="rec-item-card ${idx === 0 ? 'primary-rec' : ''} ${item.canAffordFull ? 'affordable' : ''}">
            <div class="rec-item-left">
              <img class="rec-item-icon" src="${item.icon}" alt="${item.name}" />
              <div class="rec-item-info">
                <div class="rec-item-top">
                  <span class="rec-cat-tag">${item.category}</span>
                  ${goldBadgeHtml}
                </div>
                <div class="rec-item-name">${item.name}</div>
                <div class="rec-item-reason">${item.reason}</div>
                ${ownedCompHint}
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }
}

function renderPostGameWards(wa) {
  const sec = document.getElementById('pgWardSection');
  const badge = document.getElementById('pgWardBadge');
  const body = document.getElementById('pgWardBody');
  const toggleBtn = document.getElementById('btnTogglePgWards');
  if (!sec || !badge || !body || !toggleBtn) return;

  const wards = Array.isArray(wa?.wards) ? wa.wards : [];
  if (!wa) {
    sec.classList.add('hidden');
    return;
  }

  if (wards.length === 0) {
    const reason = wa.missingWardEventsReason;
    if (reason === 'lcu_stripped_needs_riot_key' || reason === 'riot_key_invalid' || reason === 'riot_rate_limited') {
      sec.classList.remove('hidden');
      badge.textContent =
        reason === 'riot_key_invalid'
          ? '🔑 API Key abgelaufen'
          : reason === 'riot_rate_limited'
          ? '⏳ Rate-Limit — kurz warten'
          : '🔑 Riot API Key nötig';
      toggleBtn.textContent = pgWardExpanded ? 'Schließen' : 'Info';
      body.classList.toggle('hidden', !pgWardExpanded);
      body.innerHTML = `<div class="pg-ward-card ok"><div class="pg-ward-reason">${
        reason === 'riot_key_invalid'
          ? 'Dein gespeicherter Riot API Key ist abgelaufen (Dev-Keys gelten 24h). Bitte im PoroMac Hub einen neuen eintragen.'
          : reason === 'riot_rate_limited'
          ? 'Riot API Rate-Limit kurz erreicht. Bitte 10–20 Sekunden warten und erneut öffnen.'
          : `Der lokale League Client liefert keine einzelnen WARD_PLACED-Events (${wa.wardsPlacedStat || 0} Wards platziert). Trage im PoroMac Hub einen kostenlosen Riot API Key (developer.riotgames.com) ein.`
      }</div></div>`;
      return;
    }
    sec.classList.add('hidden');
    return;
  }

  sec.classList.remove('hidden');
  const sum = wa.summary || {};
  badge.textContent = `${sum.grade || '—'} • ${sum.avgScore || 0}/100 (${wards.length} Wards)`;
  toggleBtn.textContent = pgWardExpanded ? 'Karte schließen' : '🗺️ Karte öffnen';
  body.classList.toggle('hidden', !pgWardExpanded);

  const safeIdx = Math.max(0, Math.min(wards.length - 1, pgWardSelectedIdx));
  pgWardSelectedIdx = safeIdx;
  const w = wards[safeIdx];
  const t = w.betterSpot || null;
  const ax = (w.normX * 100).toFixed(2);
  const ay = (w.normY * 100).toFixed(2);
  const tx = t ? (t.normX * 100).toFixed(2) : '0';
  const ty = t ? (t.normY * 100).toFixed(2) : '0';

  const arrowHtml = t
    ? `
      <svg class="pg-ward-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <marker id="pgWardArrow" markerWidth="5" markerHeight="5" refX="3.6" refY="2.5" orient="auto">
            <polygon points="0 0, 5 2.5, 0 5" fill="#fbbf24" />
          </marker>
        </defs>
        <line x1="${ax}" y1="${ay}" x2="${tx}" y2="${ty}" stroke="#fbbf24" stroke-width="1.3" stroke-dasharray="2.4 1.6" marker-end="url(#pgWardArrow)" />
      </svg>
      <div class="pg-ward-target" style="left:${tx}%;top:${ty}%;" title="${t.name}">★</div>
    `
    : '';

  const pinsHtml = wards
    .map(
      (item, i) =>
        `<button type="button" class="pg-ward-pin ${item.rating} ${i === safeIdx ? 'active' : ''}" data-pgwidx="${i}" style="left:${(item.normX * 100).toFixed(2)}%;top:${(item.normY * 100).toFixed(2)}%;" title="#${item.index} ${item.timeLabel} ${item.zoneName}">${item.index}</button>`
    )
    .join('');

  body.innerHTML = `
    <div class="pg-ward-map-wrap">
      <div class="pg-ward-map">
        <img src="${wa.mapUrl || ''}" alt="Summoner's Rift" />
        ${arrowHtml}
        ${pinsHtml}
      </div>
      <div class="pg-ward-stepper">
        <button type="button" class="pb-btn" id="btnPgWardPrev" ${safeIdx <= 0 ? 'disabled' : ''}>◀</button>
        <span>Ward #${w.index}/${wards.length} • ${w.timeLabel}</span>
        <button type="button" class="pb-btn" id="btnPgWardNext" ${safeIdx >= wards.length - 1 ? 'disabled' : ''}>▶</button>
      </div>
      <div class="pg-ward-card ${w.rating}">
        <div class="pg-ward-card-top">
          <strong>${w.wardIcon} ${w.zoneName}</strong>
          <span>${w.score}/100</span>
        </div>
        ${t ? `<div class="pg-ward-better">→ ★ Besserer Spot: <strong>${t.name}</strong></div>` : `<div class="pg-ward-opt">✅ Optimal platziert</div>`}
        <div class="pg-ward-reason">${w.reason}</div>
        <div class="pg-ward-tip">${w.tip}</div>
      </div>
    </div>
  `;

  document.getElementById('btnPgWardPrev')?.addEventListener('click', () => {
    pgWardSelectedIdx = Math.max(0, pgWardSelectedIdx - 1);
    renderPostGameWards(currentPostGameState?.wardAnalysis);
  });
  document.getElementById('btnPgWardNext')?.addEventListener('click', () => {
    pgWardSelectedIdx = Math.min(wards.length - 1, pgWardSelectedIdx + 1);
    renderPostGameWards(currentPostGameState?.wardAnalysis);
  });
  body.querySelectorAll('.pg-ward-pin').forEach((btn) => {
    btn.addEventListener('click', () => {
      pgWardSelectedIdx = Number(btn.dataset.pgwidx) || 0;
      renderPostGameWards(currentPostGameState?.wardAnalysis);
    });
  });
}

document.getElementById('btnTogglePgWards')?.addEventListener('click', () => {
  pgWardExpanded = !pgWardExpanded;
  renderPostGameWards(currentPostGameState?.wardAnalysis);
});

function renderPostGame(data) {
  currentPostGameState = data;
  const me = data.me || {};

  // Allow Post-Game AI Coach ONLY for Ranked Solo/Duo & Ranked Flex
  const aiPostBtn = document.getElementById('btnAiPostCoach');
  const aiPostRes = document.getElementById('aiPostResult');
  const canPostAi = isRankedSoloOrFlex(data);
  if (aiPostBtn) {
    aiPostBtn.disabled = !canPostAi;
    aiPostBtn.textContent = canPostAi ? '✨ AI Analyse starten' : '🔒 AI nur für Solo/Flex Ranked';
    aiPostBtn.title = canPostAi
      ? 'Dieses Ranked-Spiel per AI analysieren lassen'
      : 'AI-Analyse ist ausschließlich für Ranked Solo/Duo und Ranked Flex aktiviert';
  }
  if (!canPostAi && aiPostRes) {
    aiPostRes.classList.add('hidden');
  }

  // Per-Ward Placement Analysis
  if (pgWardSelectedIdx >= (data.wardAnalysis?.wards?.length || 0)) {
    pgWardSelectedIdx = 0;
  }
  renderPostGameWards(data.wardAnalysis);

  // Header
  const outcomeEl = document.getElementById('pgOutcomeBadge');
  outcomeEl.textContent = data.win ? 'VICTORY' : 'DEFEAT';
  outcomeEl.className = data.win ? '' : 'defeat';
  document.getElementById('pgGrade').textContent = data.grade || 'B';
  document.getElementById('pgDuration').textContent = formatSeconds(data.gameDuration || 0);
  document.getElementById('pgMatchMeta').textContent = `${me.champion?.name || 'Champion'} • ${me.kills || 0}/${me.deaths || 0}/${me.assists || 0} • ${me.csPerMin || 0} CS/m`;

  // Recent Matches Strip
  const recentEl = document.getElementById('pgRecentMatches');
  if (recentEl) {
    recentEl.innerHTML = (data.recentMatches || [])
      .map(
        (m) => `
      <button class="pg-match-chip ${m.win ? '' : 'loss'} ${m.gameId === data.gameId ? 'active' : ''}" data-gameid="${m.gameId}">
        <img src="${m.champion?.icon || ''}" alt="${m.champion?.name || ''}" />
        <div>
          <div style="font-weight:800;">${m.win ? 'W' : 'L'} ${m.kills}/${m.deaths}/${m.assists}</div>
          <div style="font-size:9px;color:#94a3b8;">${m.champion?.name || ''}</div>
        </div>
      </button>
    `
      )
      .join('');

    recentEl.querySelectorAll('.pg-match-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const gid = Number(chip.dataset.gameid);
        window.poromac.selectPostGameMatch(gid);
      });
    });
  }

  // Replay Status & Live Playback Bar
  const statusEl = document.getElementById('pgReplayStatus');
  if (statusEl) {
    statusEl.textContent = data.replayStatus?.label || 'Bereit zum Abrufen';
  }

  const pbBar = document.getElementById('pgPlaybackBar');
  const pb = data.replayPlayback || {};
  if (pbBar) {
    if (pb.active) {
      pbBar.classList.remove('hidden');
      document.getElementById('pgPlaybackTime').textContent = `${formatSeconds(pb.time || 0)} / ${formatSeconds(pb.length || data.gameDuration || 0)}`;
      document.getElementById('btnPbPlayPause').textContent = pb.paused ? '▶ Play' : '⏸ Pause';
      currentReplaySpeed = pb.speed || 1.0;
      document.getElementById('btnPbSpeed').textContent = `${currentReplaySpeed}x`;
    } else {
      pbBar.classList.add('hidden');
    }
  }

  // Show 1-click EnableReplayApi=1 banner if game.cfg exists and doesn't have it enabled yet
  const apiSetupRow = document.getElementById('pgApiSetupRow');
  if (apiSetupRow) {
    const cfg = data.replayApiConfig;
    if (cfg && cfg.exists && !cfg.enabled) {
      apiSetupRow.classList.remove('hidden');
    } else {
      apiSetupRow.classList.add('hidden');
    }
  }

  // Local .rofl files (Direct 3D Launch WITHOUT League Client!)
  const roflsSection = document.getElementById('pgLocalRoflsSection');
  const roflsList = document.getElementById('pgLocalRoflsList');
  const localRofls = data.localRofls || [];
  if (roflsSection && roflsList) {
    if (localRofls.length > 0) {
      roflsSection.classList.remove('hidden');
      roflsList.innerHTML = localRofls
        .map((f) => {
          const dateStr = new Date(f.mtimeMs).toLocaleDateString('de-DE', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
          });
          return `
          <button class="pg-rofl-btn" data-path="${f.fullPath}" data-gid="${f.gameId || ''}">
            <div>
              <div style="font-weight:700;">🎬 ${f.fileName}</div>
              <div class="pg-rofl-meta">${dateStr} • ${f.sizeMb} MB • Direkt in 3D ohne Client</div>
            </div>
            <span class="pg-jump-tag">▶ 3D</span>
          </button>
        `;
        })
        .join('');

      roflsList.querySelectorAll('.pg-rofl-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const roflPath = btn.dataset.path;
          const gid = btn.dataset.gid ? Number(btn.dataset.gid) : null;
          showReplayFeedback(`Starte ${roflPath.split('/').pop()} direkt in der 3D-Engine (ohne League Client)...`);
          const res = await window.poromac.watchReplay({ gameId: gid, roflPath });
          if (!res.ok) {
            showReplayFeedback(`Fehler beim 3D-Direktstart: ${res.error}`);
          }
        });
      });
    } else {
      roflsSection.classList.add('hidden');
    }
  }

  // Show 2D Minimap Theater ONLY when explicitly enabled by the user (and not during active 3D replay)
  const has2dFrames = Boolean(data.replayFrames && data.replayFrames.frames && data.replayFrames.frames.length > 0);
  const toggleBtn = document.getElementById('btnToggle2dMap');
  if (pgReplayTheater) {
    const shouldShow2d = Boolean(user2dMapPreference) && has2dFrames && !pb.active;
    pgReplayTheater.classList.toggle('hidden', !shouldShow2d);
    toggleBtn?.classList.toggle('active', shouldShow2d);
    if (!shouldShow2d && replay2d.playing) {
      replay2d.playing = false;
      update2dTransportUI();
    }
  }

  // Personal Stats Grid
  document.getElementById('pgKda').textContent = `${me.kills || 0}/${me.deaths || 0}/${me.assists || 0}`;
  document.getElementById('pgKdaRatio').textContent = `${me.kdaRatio || 0} KDA`;
  document.getElementById('pgDmg').textContent = `${((me.damageDealt || 0) / 1000).toFixed(1)}k`;
  document.getElementById('pgDmgShare').textContent = `${me.dmgShare || 0}% Team`;
  document.getElementById('pgCs').textContent = `${me.cs || 0} CS`;
  document.getElementById('pgGold').textContent = `${((me.goldEarned || 0) / 1000).toFixed(1)}k G`;
  document.getElementById('pgKp').textContent = `${me.kp || 0}% KP`;
  document.getElementById('pgVision').textContent = `VS: ${me.visionScore || 0}`;

  // Coaching Insights
  const insightsEl = document.getElementById('pgInsightsList');
  if (insightsEl) {
    insightsEl.innerHTML = (data.insights || [])
      .map(
        (ins) => `
      <div class="pg-insight-row ${ins.type || 'neutral'}">
        <div>
          <strong>${ins.label}</strong>
          <span>${ins.detail}</span>
        </div>
      </div>
    `
      )
      .join('');
  }

  // Key Moments Timeline (Click -> Jump in Replay!)
  const timelineEl = document.getElementById('pgTimelineList');
  if (timelineEl) {
    const moments = data.keyMoments || [];
    if (moments.length === 0) {
      timelineEl.innerHTML = '<div style="font-size:10px;color:#94a3b8;padding:4px;">Keine Timeline-Events verfügbar.</div>';
    } else {
      timelineEl.innerHTML = moments
        .map(
          (m) => `
        <button class="pg-moment-btn ${m.type}" data-jump="${m.jumpSec}">
          <div class="pg-moment-left">
            <span class="pg-moment-time">${formatSeconds(m.timeSec)}</span>
            <div style="min-width:0;">
              <div class="pg-moment-title">${m.icon} ${m.title}</div>
              <div class="pg-moment-detail">${m.detail}</div>
            </div>
          </div>
          <span class="pg-jump-tag">▶ Jump</span>
        </button>
      `
        )
        .join('');

      timelineEl.querySelectorAll('.pg-moment-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const targetSec = Number(btn.dataset.jump || 0);
          // 1. If 3D League Replay Engine is running, jump + focus 3D camera without forcing 2D player open
          if (data.replayPlayback?.active) {
            const res = await window.poromac.controlReplay({ time: targetSec, paused: false });
            const myName = data.me?.name?.split('#')[0];
            if (myName) {
              window.poromac.focusReplayCamera(myName);
            }
            if (res.ok) {
              showReplayFeedback(`3D-Replay zu ${formatSeconds(targetSec)} gesprungen & Kamera fokussiert!`);
            }
          } else if (has2dFrames) {
            // 2. Otherwise open the 2D Replay Player explicitly on user click, jump & play
            user2dMapPreference = true;
            pgReplayTheater?.classList.remove('hidden');
            document.getElementById('btnToggle2dMap')?.classList.add('active');
            replay2d.timeSec = targetSec;
            replay2d.playing = true;
            replay2d.lastTickMs = performance.now();
            update2dTransportUI();
            render2dReplayFrame();
          }
        });
      });
    }
  }

  // Initialize / update PoroMac's built-in 2D Tactical Minimap Replay Theater Window
  init2dReplayTheater(data);

  // Scoreboard
  const sbEl = document.getElementById('pgScoreboard');
  if (sbEl) {
    const allPlayers = [...(data.teams?.BLUE || []), ...(data.teams?.RED || [])];
    const maxDmg = Math.max(1, ...allPlayers.map((p) => p.damageDealt || 0));

    sbEl.innerHTML = allPlayers
      .map((p) => {
        const isRed = p.teamId === 200;
        const dmgPct = Math.round(((p.damageDealt || 0) / maxDmg) * 100);
        const itemsHtml = (p.items || [])
          .slice(0, 6)
          .map((it) => `<img class="lp-mini-item" src="${it.icon}" alt="" />`)
          .join('');
        return `
        <div class="pg-sb-row ${isRed ? 'red' : ''} ${p.isMe ? 'me' : ''}">
          <div class="pg-sb-left">
            <img class="pg-sb-champ" src="${p.champion?.icon || ''}" alt="${p.champion?.name || ''}" />
            <div style="min-width:0;">
              <div class="pg-sb-name">${p.champion?.name || ''} <span class="lp-meta">${p.kills}/${p.deaths}/${p.assists}</span></div>
              <div class="lp-items-row">${itemsHtml}</div>
            </div>
          </div>
          <div class="pg-sb-dmg-bar-wrap">
            <span class="lp-meta">${((p.damageDealt || 0) / 1000).toFixed(1)}k DMG</span>
            <div class="pg-sb-dmg-bar"><div class="pg-sb-dmg-fill" style="width:${dmgPct}%"></div></div>
          </div>
        </div>
      `;
      })
      .join('');
  }
}

const ROLE_META = {
  TOP: { label: 'Top', icon: '🛡️', color: '#f97316' },
  JUNGLE: { label: 'Jungle', icon: '🌿', color: '#22c55e' },
  MIDDLE: { label: 'Mid', icon: '⚡', color: '#38bdf8' },
  BOTTOM: { label: 'ADC / Bot', icon: '🏹', color: '#ef4444' },
  UTILITY: { label: 'Support', icon: '💎', color: '#a855f7' },
  ARAM: { label: 'ARAM', icon: '❄️', color: '#0ac8b9' },
  OTHER: { label: 'Sonstige', icon: '🎮', color: '#94a3b8' }
};

function renderRoleStats(data, refreshChampDropdown = true) {
  currentRoleStatsState = data;
  const allMatches = Array.isArray(data.matches) ? data.matches : [];

  // Populate Champion Filter Dropdown when match dataset updates
  const champSelect = document.getElementById('rsChampionSelect');
  if (champSelect && refreshChampDropdown) {
    const champCounts = {};
    for (const m of allMatches) {
      if (m.championName) {
        champCounts[m.championName] = (champCounts[m.championName] || 0) + 1;
      }
    }
    const sortedChamps = Object.entries(champCounts).sort((a, b) => b[1] - a[1]);
    const prevVal = roleFilters.champion;
    champSelect.innerHTML =
      `<option value="ALL">Alle Champions (${sortedChamps.length})</option>` +
      sortedChamps.map(([name, cnt]) => `<option value="${name}">${name} (${cnt})</option>`).join('');
    if (prevVal !== 'ALL' && champCounts[prevVal]) {
      champSelect.value = prevVal;
    } else {
      roleFilters.champion = 'ALL';
      champSelect.value = 'ALL';
    }
  }

  // Apply Filters: Queue -> Champion -> Outcome -> Limit (most recent N matching)
  let filtered = allMatches.filter((m) => {
    if (roleFilters.queue !== 'ALL' && m.queueCategory !== roleFilters.queue) return false;
    if (roleFilters.champion !== 'ALL' && m.championName !== roleFilters.champion) return false;
    if (roleFilters.outcome === 'WIN' && !m.win) return false;
    if (roleFilters.outcome === 'LOSS' && m.win) return false;
    return true;
  });

  if (roleFilters.limit < 999) {
    filtered = filtered.slice(0, roleFilters.limit);
  }

  const total = filtered.length;
  const totalWins = filtered.filter((m) => m.win).length;
  const overallWr = total > 0 ? Math.round((totalWins / total) * 100) : 0;

  document.getElementById('rsTotalGamesBadge').textContent = `${total} Spiele`;
  document.getElementById('rsSummonerMeta').textContent = `${data.summonerName || 'Summoner'} • ${allMatches.length} Spiele geladen`;
  document.getElementById('rsOverallWr').textContent = total > 0 ? `Gesamt-WR: ${overallWr}% (${totalWins}W / ${total - totalWins}L)` : 'Gesamt-WR: —';

  // Aggregate per Role
  const roleBuckets = {};
  for (const m of filtered) {
    const r = ROLE_META[m.role] ? m.role : 'OTHER';
    if (!roleBuckets[r]) {
      roleBuckets[r] = {
        role: r,
        games: 0,
        wins: 0,
        kills: 0,
        deaths: 0,
        assists: 0,
        csPerMinSum: 0,
        champs: {}
      };
    }
    const b = roleBuckets[r];
    b.games++;
    if (m.win) b.wins++;
    b.kills += m.kills || 0;
    b.deaths += m.deaths || 0;
    b.assists += m.assists || 0;
    b.csPerMinSum += m.csPerMin || 0;
    if (m.championName) {
      if (!b.champs[m.championName]) {
        b.champs[m.championName] = { name: m.championName, icon: m.championIcon, count: 0 };
      }
      b.champs[m.championName].count++;
    }
  }

  const sortedRoles = Object.values(roleBuckets).sort((a, b) => b.games - a.games);

  // Main Role Summary
  const mainRoleEl = document.getElementById('rsMainRoleSummary');
  if (sortedRoles.length > 0 && total > 0) {
    const top = sortedRoles[0];
    const topPct = Math.round((top.games / total) * 100);
    const meta = ROLE_META[top.role];
    mainRoleEl.textContent = `Main Rolle: ${meta.icon} ${meta.label} (${topPct}%)`;
  } else {
    mainRoleEl.textContent = 'Main Rolle: Keine Treffer';
  }

  // Stacked Percentage Bar
  const stackedEl = document.getElementById('rsStackedBar');
  if (stackedEl) {
    stackedEl.innerHTML = sortedRoles
      .map((b) => {
        const pct = total > 0 ? (b.games / total) * 100 : 0;
        const meta = ROLE_META[b.role];
        return `<div class="rs-stack-seg" style="width:${pct.toFixed(1)}%;background:${meta.color};" title="${meta.label}: ${Math.round(pct)}% (${b.games} Spiele)"></div>`;
      })
      .join('');
  }

  // Per-Role Breakdown Cards
  const listEl = document.getElementById('rsRolesList');
  if (listEl) {
    if (sortedRoles.length === 0) {
      listEl.innerHTML =
        '<div style="text-align:center;padding:18px;font-size:11px;color:#94a3b8;">Keine Spiele für diese Filter-Kombination gefunden.</div>';
      return;
    }

    listEl.innerHTML = sortedRoles
      .map((b) => {
        const meta = ROLE_META[b.role];
        const pct = Math.round((b.games / total) * 100);
        const wr = Math.round((b.wins / b.games) * 100);
        const wrCls = wr >= 55 ? 'rs-wr-high' : wr <= 45 ? 'rs-wr-low' : '';
        const kda = ((b.kills + b.assists) / Math.max(1, b.deaths)).toFixed(2);
        const avgCs = (b.csPerMinSum / b.games).toFixed(1);
        const topChamps = Object.values(b.champs)
          .sort((a, c) => c.count - a.count)
          .slice(0, 3)
          .map(
            (c) =>
              `<span class="rs-mini-champ" title="${c.name}: ${c.count} Spiele"><img src="${c.icon || ''}" alt="${c.name}" />${c.count}</span>`
          )
          .join('');

        return `
        <div class="rs-role-card" style="border-left-color:${meta.color};">
          <div class="rs-role-top">
            <div class="rs-role-name-wrap">
              <span class="rs-role-icon">${meta.icon}</span>
              <div>
                <div class="rs-role-title">${meta.label}</div>
                <div class="rs-role-count">${b.games} von ${total} Spielen</div>
              </div>
            </div>
            <div class="rs-role-pct" style="color:${meta.color};">${pct}%</div>
          </div>

          <div class="rs-role-bar-bg">
            <div class="rs-role-bar-fill" style="width:${pct}%;background:${meta.color};"></div>
          </div>

          <div class="rs-role-bottom">
            <div class="rs-role-metrics">
              <span class="${wrCls}">${wr}% WR</span>
              <span>${kda} KDA</span>
              <span>${avgCs} CS/m</span>
            </div>
            <div class="rs-top-champs">${topChamps}</div>
          </div>
        </div>
      `;
      })
      .join('');
  }
}

window.poromac.onOverlayModeChanged((mode) => {
  const el = document.getElementById('lockStatus');
  if (el) {
    el.textContent = mode.isClickThrough ? 'AN (Gesperrt)' : 'AUS';
    el.style.color = mode.isClickThrough ? '#34d399' : '#f0f4f8';
  }
});

if (window.poromac?.getSettings) {
  window.poromac.getSettings().then(applySettingsToOverlay).catch(() => {});
}
if (window.poromac?.onSettingsUpdated) {
  window.poromac.onSettingsUpdated(applySettingsToOverlay);
}

window.poromac.onLeagueStateUpdate((state) => {
  updateActiveButtons(state.forcePostGameView, state.forceRoleStatsView);
  const lsEl = document.getElementById('lockStatus');
  if (lsEl) lsEl.textContent = state.isClickThrough ? 'AN (Gesperrt)' : 'AUS';

  if (state.connected) {
    statusBadge.textContent = `Verbunden (${state.phase})`;
    statusBadge.className = 'status-badge connected';
  } else {
    statusBadge.textContent = 'Warte auf LoL Client...';
    statusBadge.className = 'status-badge';
  }

  if (state.phase !== 'ChampSelect') {
    selectedDraftRole = 'AUTO';
    lastChampSelectData = null;
    document.querySelectorAll('#draftRoleChips .rs-chip').forEach((b) => {
      b.classList.toggle('active', b.dataset.drole === 'AUTO');
    });
  }

  if (state.phase !== 'PostGame' && replay2d.playing) {
    replay2d.playing = false;
    update2dTransportUI();
  }

  // Auto-hide the PoroMac Topbar while In-Game for a clean Borderless HUD
  const hideBar = state.phase === 'InProgress' && !state.forceShowTopbarInGame;
  topbar.classList.toggle('hidden', hideBar);
  document.body.classList.toggle('ingame-topbar-hidden', hideBar);
  if (hideBar) {
    document.getElementById('hudConfigPopover')?.classList.add('hidden');
  }

  if (state.phase === 'ChampSelect') {
    viewWaiting.classList.add('hidden');
    viewInGame.classList.add('hidden');
    viewPostGame.classList.add('hidden');
    viewRoleStats.classList.add('hidden');
    viewChampSelect.classList.remove('hidden');
    renderChampSelect(state);
  } else if (state.phase === 'InProgress') {
    viewWaiting.classList.add('hidden');
    viewChampSelect.classList.add('hidden');
    viewPostGame.classList.add('hidden');
    viewRoleStats.classList.add('hidden');
    viewInGame.classList.remove('hidden');
    renderInGame(state);
  } else if (state.phase === 'PostGame') {
    viewWaiting.classList.add('hidden');
    viewChampSelect.classList.add('hidden');
    viewInGame.classList.add('hidden');
    viewRoleStats.classList.add('hidden');
    viewPostGame.classList.remove('hidden');
    renderPostGame(state);
  } else if (state.phase === 'RoleStats') {
    viewWaiting.classList.add('hidden');
    viewChampSelect.classList.add('hidden');
    viewInGame.classList.add('hidden');
    viewPostGame.classList.add('hidden');
    viewRoleStats.classList.remove('hidden');
    const isNewDataset = !currentRoleStatsState || currentRoleStatsState.matches?.length !== state.matches?.length;
    renderRoleStats(state, isNewDataset);
  } else {
    viewChampSelect.classList.add('hidden');
    viewInGame.classList.add('hidden');
    viewPostGame.classList.add('hidden');
    viewRoleStats.classList.add('hidden');
    viewWaiting.classList.remove('hidden');

    const titleEl = document.getElementById('waitingTitle');
    const subEl = document.getElementById('waitingSub');
    if (state.phase === 'RoleStatsError') {
      titleEl.textContent = 'Rollen-Übersicht: League Client nicht offen';
      subEl.innerHTML = `${state.errorMessage || 'Starte den League Client für deine Match-Daten.'}`;
    } else if (state.phase === 'PostGameError') {
      titleEl.textContent = 'Post-Game Analyse nicht verfügbar';
      subEl.innerHTML = `${state.errorMessage || 'Starte zuerst den League Client auf deinem Mac.'}`;
    } else if (state.connected) {
      titleEl.textContent = `League Client erkannt (${state.summoner || 'Bereit'})`;
      subEl.innerHTML = `Aktuelle Phase: <strong>${state.phase}</strong>. Sobald du in die Champion-Auswahl, ins Match oder ins Post-Game gehst, schaltet das Overlay automatisch um!`;
    } else {
      titleEl.textContent = 'Warte auf League of Legends...';
      subEl.innerHTML = 'Starte League of Legends – PoroMac erkennt deinen Client automatisch und blendet Champ Select, In-Game HUD & Post-Game Analyse ein.';
    }
  }
});
