const { app, BrowserWindow, globalShortcut, ipcMain, screen, Tray, Menu, nativeImage, dialog, shell, clipboard, desktopCapturer, powerMonitor } = require('electron');
const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const https = require('https');
const { LcuConnector } = require('./lcu_connector');
const { AccountStore } = require('./account_store');
const { AiCoach } = require('./ai_coach');
const { ChatPingWatcher } = require('./chat_ping_watcher');
const { normalizeEloTier, normalizeRegion, AUTO_SYNC_INTERVAL_MS } = require('./lolalytics_client');
const { JungleClearsClient, ZENKIH_SHEET_URL, CLEARSPEEDS_URL } = require('./jungle_clears_client');
const stackTracker = require('./stack_tracker');
const analyticsEngine = require('./analytics_engine');

let overlayWindow = null;
let profileWindow = null;
let metaWindow = null;
let itemWrWindow = null;
let secondScreenWindow = null;
let secondScreenDisplayId = null;
let secondScreenFloatingApplied = null;
let lastOverlayInGameMode = null;
let hasAutoOpenedSecondScreen = false;
let summonerPadWindow = null;
let hasAutoOpenedSummonerPad = false;
let userDismissedSummonerPadThisMatch = false;
let summonerPadOpenedManually = false;
let activeSpellTimers = {}; // Single source of truth synced to Monitor 1 & Monitor 2
let lastLiveGameTimeSec = 0;
let lastBroadcastState = null;
let tray = null;
let accountStore = null;
let isClickThrough = true;
let isVisible = true;
let isCurrentlyInGame = false;
let forceShowTopbarInGame = false;
let lastRefocusMs = 0;
let lastPadInteractionMs = 0;
let trailingRefocusTimer = null;
let currentDisplayIndex = 0;
let latestLiveEnemyPlayers = [];
let forcePostGameView = false;
let dismissedEndOfGame = false;
let forceRoleStatsView = false;
let selectedPostGameId = null;
let cachedPostGame = null;
let cachedRoleStats = null;
let cachedRoleStatsTime = 0;
let isSyncingAllAccounts = false;
let hasSyncedOnLcuConnect = false;
let lastAutoImportedChampKey = null;
let pollTick = 0;
let activeLiveSession = null;
const hydratingAccounts = new Set();
const connector = new LcuConnector();
const jungleClears = new JungleClearsClient();
const aiCoach = new AiCoach();
const chatPingWatcher = new ChatPingWatcher(path.join(__dirname, '..', 'bin', 'poromac-chat-ocr'));

function broadcastLeagueState(payload) {
  const enriched = {
    ...payload,
    summonerPadOpen: Boolean(summonerPadWindow && !summonerPadWindow.isDestroyed())
  };
  if (enriched.phase === 'ChampSelect') {
    const myChamp = enriched.myChampion?.name || enriched.myBuildPreset?.championName || '';
    if (myChamp) {
      const jc = jungleClears.getChampionClears(myChamp);
      if (jc && jc.fastest) {
        enriched.jungleClear = jc;
      }
    }
  } else if (enriched.phase === 'InProgress') {
    const enemyJgl = enriched.macroCoach?.jungleGank?.championName || '';
    if (enemyJgl) {
      const jc = jungleClears.getChampionClears(enemyJgl);
      if (jc && jc.fastest) {
        enriched.enemyJglClear = jc.fastest;
      }
    }
  }
  lastBroadcastState = enriched;
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.webContents.send('league-state-update', enriched);
  }
  if (secondScreenWindow && !secondScreenWindow.isDestroyed()) {
    secondScreenWindow.webContents.send('league-state-update', enriched);
  }
  if (summonerPadWindow && !summonerPadWindow.isDestroyed()) {
    summonerPadWindow.webContents.send('league-state-update', enriched);
  }
}

function broadcastSpellTimers() {
  const now = Date.now();
  for (const [k, t] of Object.entries(activeSpellTimers)) {
    if (!t || (t.expiresAt && t.expiresAt <= now)) {
      delete activeSpellTimers[k];
    }
  }
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.webContents.send('summoner-timers-sync', activeSpellTimers);
  }
  if (secondScreenWindow && !secondScreenWindow.isDestroyed()) {
    secondScreenWindow.webContents.send('summoner-timers-sync', activeSpellTimers);
  }
  if (summonerPadWindow && !summonerPadWindow.isDestroyed()) {
    summonerPadWindow.webContents.send('summoner-timers-sync', activeSpellTimers);
  }
}

function resetSpellTimers() {
  if (Object.keys(activeSpellTimers).length === 0) return;
  activeSpellTimers = {};
  broadcastSpellTimers();
}

const ROLE_SHORT_CALLOUT = {
  TOP: 'TOP',
  JUNGLE: 'JGL',
  MIDDLE: 'MID',
  BOTTOM: 'ADC',
  UTILITY: 'SUP'
};

function fmtCalloutMMSS(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function buildActiveSpellCallout(gameTimeSec = 0) {
  const now = Date.now();
  const active = Object.values(activeSpellTimers)
    .filter((t) => t && t.expiresAt > now)
    .sort((a, b) => a.expiresAt - b.expiresAt);
  if (!active.length) return '';
  return active
    .map((t) => {
      const rem = Math.max(0, Math.ceil((t.expiresAt - now) / 1000));
      const role = ROLE_SHORT_CALLOUT[String(t.role || '').toUpperCase()] || '';
      const label = role ? `${role} ${t.championName}` : t.championName;
      return `${label} ${t.spellName} ${fmtCalloutMMSS(gameTimeSec + rem)}`;
    })
    .join(' | ');
}

function getGameDisplayForOcr() {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  if (!displays.length) return primary;
  // Whenever a 2nd-screen dashboard is open on one display, League is on the other display
  if (displays.length >= 2 && secondScreenDisplayId !== null) {
    const other = displays.find((d) => d.id !== secondScreenDisplayId);
    if (other) return other;
  }
  const overlayDisp = displays[currentDisplayIndex] || primary;
  return overlayDisp || primary;
}

function syncChatPingWatcherState() {
  if (!isCurrentlyInGame) {
    chatPingWatcher.stop('stopped');
    return;
  }
  const autoPingEnabled = accountStore?.getSettings()?.hud?.autoPingOcr !== false;
  if (!autoPingEnabled) {
    chatPingWatcher.stop('disabled');
    return;
  }
  if (process.platform !== 'darwin') {
    chatPingWatcher.stop('unsupported');
    return;
  }
  chatPingWatcher.start(
    () => {
      const targetDisplay = getGameDisplayForOcr();
      const all = screen.getAllDisplays();
      const idx = all.findIndex((d) => d.id === targetDisplay?.id);
      const dispLabel = targetDisplay
        ? `Monitor ${idx >= 0 ? idx + 1 : 1} (${targetDisplay.bounds.width}×${targetDisplay.bounds.height})`
        : 'Primary Monitor';
      return {
        enemyPlayers: latestLiveEnemyPlayers,
        bounds: targetDisplay?.bounds || { x: 0, y: 0, width: 1920, height: 1080 },
        displayId: targetDisplay?.id ?? null,
        displayLabel: dispLabel
      };
    },
    (ping) => {
      const now = Date.now();
      const key = `${ping.championName}_${ping.spellName}`;
      const durationSec = Math.max(15, Number(ping.effectiveCdSec || 300));
      activeSpellTimers[key] = {
        key,
        championName: ping.championName,
        role: ping.role || 'NONE',
        spellName: ping.spellName,
        icon: ping.icon || '',
        startedAt: now,
        expiresAt: now + durationSec * 1000,
        durationSec,
        source: 'ping'
      };
      broadcastSpellTimers();
      let copiedCallout = '';
      if (accountStore?.getSettings()?.autoCopySpellCallout !== false) {
        copiedCallout = buildActiveSpellCallout(lastLiveGameTimeSec);
        if (copiedCallout) {
          clipboard.writeText(copiedCallout);
        }
      }
      const pingPayload = copiedCallout ? { ...ping, copiedCallout } : ping;
      if (overlayWindow && !overlayWindow.isDestroyed()) {
        overlayWindow.webContents.send('enemy-spell-ping-detected', pingPayload);
      }
      if (secondScreenWindow && !secondScreenWindow.isDestroyed()) {
        secondScreenWindow.webContents.send('enemy-spell-ping-detected', pingPayload);
      }
    }
  );
}

function getFocusLolBinaryPath() {
  const localBin = path.join(__dirname, '..', 'bin', 'poromac-focus-lol');
  if (fs.existsSync(localBin)) return localBin;
  if (process.resourcesPath) {
    const resBin = path.join(process.resourcesPath, 'app', 'bin', 'poromac-focus-lol');
    if (fs.existsSync(resBin)) return resBin;
  }
  return null;
}

function invokeLeagueRefocusNow() {
  if (!isCurrentlyInGame) return;
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.blur();
  }
  if (summonerPadWindow && !summonerPadWindow.isDestroyed()) {
    summonerPadWindow.blur();
  }
  if (process.platform === 'darwin') {
    const focusBin = getFocusLolBinaryPath();
    if (focusBin) {
      execFile(focusBin, [], () => {});
      return;
    }
    const lolGameApp = '/Applications/League of Legends.app/Contents/LoL/Game/LeagueofLegends.app';
    if (fs.existsSync(lolGameApp)) {
      execFile('open', [lolGameApp], () => {});
    }
  }
}

function refocusLeagueGameWindow({ trailing = true } = {}) {
  if (!isCurrentlyInGame) return;
  const now = Date.now();
  lastPadInteractionMs = now;
  if (now - lastRefocusMs >= 60) {
    lastRefocusMs = now;
    invokeLeagueRefocusNow();
  }
  if (trailing) {
    if (trailingRefocusTimer) {
      clearTimeout(trailingRefocusTimer);
    }
    trailingRefocusTimer = setTimeout(() => {
      trailingRefocusTimer = null;
      invokeLeagueRefocusNow();
    }, 55);
  }
}

function getPreferredSecondDisplay() {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  return displays.find((d) => d.id !== primary.id) || primary;
}

function isSecondScreenOnSecondaryDisplay() {
  if (!secondScreenWindow || secondScreenWindow.isDestroyed()) return false;
  const displays = screen.getAllDisplays();
  if (displays.length < 2) return false;
  const primary = screen.getPrimaryDisplay();
  let disp = null;
  try {
    disp = screen.getDisplayMatching(secondScreenWindow.getBounds());
  } catch (_e) {
    disp = displays.find((d) => d.id === secondScreenDisplayId) || null;
  }
  if (!disp) return false;
  secondScreenDisplayId = disp.id;
  return disp.id !== primary.id;
}

function hasVisibleOwnWindowOnSecondDisplay() {
  if (secondScreenDisplayId === null) return false;
  for (const win of [profileWindow, metaWindow, itemWrWindow]) {
    if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) continue;
    try {
      if (screen.getDisplayMatching(win.getBounds()).id === secondScreenDisplayId) {
        return true;
      }
    } catch (_e) {}
  }
  return false;
}

function wireSiblingWindowEvents(win) {
  if (!win || win.isDestroyed()) return;
  const sync = () => assertSecondScreenOnTop({ force: false });
  win.on('show', sync);
  win.on('hide', sync);
  win.on('minimize', sync);
  win.on('restore', sync);
  win.on('moved', sync);
}

function assertSecondScreenOnTop({ force = false } = {}) {
  if (!secondScreenWindow || secondScreenWindow.isDestroyed() || secondScreenWindow.isMinimized()) return;
  const shouldFloat = isSecondScreenOnSecondaryDisplay() && !hasVisibleOwnWindowOnSecondDisplay();
  if (!force && secondScreenFloatingApplied === shouldFloat) return;
  secondScreenFloatingApplied = shouldFloat;
  if (shouldFloat) {
    if (process.platform === 'darwin') {
      secondScreenWindow.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      });
    }
    secondScreenWindow.setAlwaysOnTop(true, 'floating');
  } else {
    if (process.platform === 'darwin') {
      secondScreenWindow.setVisibleOnAllWorkspaces(false);
    }
    secondScreenWindow.setAlwaysOnTop(false);
  }
}

function createSecondScreenWindow(targetDisplay = null) {
  if (secondScreenWindow && !secondScreenWindow.isDestroyed()) {
    if (targetDisplay) {
      secondScreenDisplayId = targetDisplay.id;
      const wa = targetDisplay.workArea;
      secondScreenWindow.setBounds({ x: wa.x, y: wa.y, width: wa.width, height: wa.height });
    }
    if (secondScreenWindow.isMinimized()) {
      secondScreenWindow.restore();
    }
    if (isCurrentlyInGame) {
      secondScreenWindow.showInactive();
    } else {
      secondScreenWindow.show();
      secondScreenWindow.focus();
    }
    assertSecondScreenOnTop({ force: true });
    updateTrayMenu();
    return secondScreenWindow;
  }

  const disp = targetDisplay || getPreferredSecondDisplay();
  const isSecondary = disp.id !== screen.getPrimaryDisplay().id;
  secondScreenDisplayId = disp.id;
  const wa = disp.workArea;
  const winWidth = Math.min(wa.width, Math.max(1080, wa.width));
  const winHeight = Math.min(wa.height, Math.max(720, wa.height));

  secondScreenWindow = new BrowserWindow({
    x: wa.x,
    y: wa.y,
    width: winWidth,
    height: winHeight,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: '#070b14',
    title: 'PoroMac — Second Screen Live Companion',
    autoHideMenuBar: true,
    alwaysOnTop: isSecondary,
    fullscreenable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  secondScreenWindow.loadFile(path.join(__dirname, 'renderer', 'second_screen.html'));
  secondScreenWindow.webContents.once('did-finish-load', () => {
    if (!secondScreenWindow || secondScreenWindow.isDestroyed()) return;
    if (lastBroadcastState) {
      secondScreenWindow.webContents.send('league-state-update', lastBroadcastState);
    }
    secondScreenWindow.webContents.send('summoner-timers-sync', activeSpellTimers);
    if (accountStore) {
      secondScreenWindow.webContents.send('settings-updated', accountStore.getSettings());
    }
    assertSecondScreenOnTop({ force: false });
  });

  secondScreenWindow.on('focus', () => {
    if (!isCurrentlyInGame || !secondScreenWindow || secondScreenWindow.isDestroyed()) return;
    const pt = screen.getCursorScreenPoint();
    const b = secondScreenWindow.getBounds();
    const cursorInside = pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height;
    if (!cursorInside) {
      secondScreenWindow.blur();
      refocusLeagueGameWindow({ trailing: true });
    }
  });

  secondScreenWindow.on('moved', () => assertSecondScreenOnTop({ force: false }));
  secondScreenWindow.on('show', () => assertSecondScreenOnTop({ force: false }));
  secondScreenWindow.on('restore', () => assertSecondScreenOnTop({ force: false }));

  secondScreenWindow.on('closed', () => {
    secondScreenWindow = null;
    secondScreenDisplayId = null;
    secondScreenFloatingApplied = null;
    updateTrayMenu();
  });

  if (isSecondary) {
    secondScreenWindow.maximize();
  }
  assertSecondScreenOnTop({ force: true });
  updateTrayMenu();
  return secondScreenWindow;
}

function toggleSecondScreenWindow() {
  if (secondScreenWindow && !secondScreenWindow.isDestroyed()) {
    secondScreenWindow.close();
  } else {
    createSecondScreenWindow();
  }
}

function moveSecondScreenToNextDisplay() {
  const displays = screen.getAllDisplays();
  if (displays.length < 2) return;
  const curIdx = displays.findIndex((d) => d.id === secondScreenDisplayId);
  const next = displays[(curIdx + 1) % displays.length];
  if (!secondScreenWindow || secondScreenWindow.isDestroyed()) {
    createSecondScreenWindow(next);
  } else {
    secondScreenDisplayId = next.id;
    const wa = next.workArea;
    secondScreenWindow.unmaximize();
    secondScreenWindow.setBounds({ x: wa.x, y: wa.y, width: wa.width, height: wa.height });
    if (next.id !== screen.getPrimaryDisplay().id) {
      secondScreenWindow.maximize();
    }
    assertSecondScreenOnTop({ force: true });
  }
}

function maybeAutoOpenSecondScreen() {
  if (hasAutoOpenedSecondScreen) return;
  if (secondScreenWindow && !secondScreenWindow.isDestroyed()) return;
  if (accountStore?.getSettings()?.autoOpenSecondScreen === false) return;
  const displays = screen.getAllDisplays();
  if (displays.length >= 2) {
    hasAutoOpenedSecondScreen = true;
    createSecondScreenWindow();
  }
}

function getSafeSummonerPadBounds() {
  const disp = getGameDisplayForOcr() || screen.getPrimaryDisplay();
  const db = disp?.bounds || { x: 0, y: 0, width: 1920, height: 1080 };
  const saved = accountStore?.getSettings()?.hud?.summonerPadBounds;
  const defaultBounds = {
    x: Math.round(db.x + 16),
    y: Math.round(db.y + db.height * 0.34),
    width: 304,
    height: 278
  };
  if (
    saved &&
    Number.isFinite(saved.x) &&
    Number.isFinite(saved.y) &&
    Number.isFinite(saved.width) &&
    Number.isFinite(saved.height)
  ) {
    const w = Math.max(220, Math.min(540, Math.round(saved.width)));
    const h = Math.max(190, Math.min(480, Math.round(saved.height)));
    const onAnyDisplay = screen.getAllDisplays().some((d) => {
      const b = d.bounds;
      return saved.x + 60 > b.x && saved.x < b.x + b.width - 40 && saved.y + 40 > b.y && saved.y < b.y + b.height - 40;
    });
    if (onAnyDisplay) {
      return { x: Math.round(saved.x), y: Math.round(saved.y), width: w, height: h };
    }
  }
  return defaultBounds;
}

function assertSummonerPadOnTop() {
  if (!summonerPadWindow || summonerPadWindow.isDestroyed()) return;
  if (process.platform === 'darwin') {
    summonerPadWindow.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    });
  }
  summonerPadWindow.setAlwaysOnTop(true, 'screen-saver', 2);
  summonerPadWindow.showInactive();
}

function createSummonerPadWindow() {
  if (summonerPadWindow && !summonerPadWindow.isDestroyed()) {
    assertSummonerPadOnTop();
    updateTrayMenu();
    return summonerPadWindow;
  }

  const bounds = getSafeSummonerPadBounds();
  summonerPadWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    focusable: false,
    acceptFirstMouse: true,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hiddenInMissionControl: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  if (process.platform === 'darwin') {
    summonerPadWindow.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    });
  }
  summonerPadWindow.setAlwaysOnTop(true, 'screen-saver', 2);
  summonerPadWindow.loadFile(path.join(__dirname, 'renderer', 'summoner_pad.html'));

  summonerPadWindow.webContents.once('did-finish-load', () => {
    if (!summonerPadWindow || summonerPadWindow.isDestroyed()) return;
    if (lastBroadcastState) {
      summonerPadWindow.webContents.send('league-state-update', { ...lastBroadcastState, summonerPadOpen: true });
    }
    summonerPadWindow.webContents.send('summoner-timers-sync', activeSpellTimers);
    if (accountStore) {
      summonerPadWindow.webContents.send('settings-updated', accountStore.getSettings());
    }
    assertSummonerPadOnTop();
  });

  summonerPadWindow.on('focus', () => {
    if (isCurrentlyInGame && summonerPadWindow && !summonerPadWindow.isDestroyed()) {
      summonerPadWindow.blur();
      refocusLeagueGameWindow({ trailing: true });
    }
  });

  summonerPadWindow.on('closed', () => {
    summonerPadWindow = null;
    updateTrayMenu();
    if (lastBroadcastState) {
      broadcastLeagueState(lastBroadcastState);
    }
  });

  updateTrayMenu();
  if (lastBroadcastState) {
    broadcastLeagueState(lastBroadcastState);
  }
  return summonerPadWindow;
}

function toggleSummonerPadWindow() {
  if (summonerPadWindow && !summonerPadWindow.isDestroyed()) {
    if (isCurrentlyInGame) {
      userDismissedSummonerPadThisMatch = true;
    }
    summonerPadOpenedManually = false;
    summonerPadWindow.close();
  } else {
    userDismissedSummonerPadThisMatch = false;
    summonerPadOpenedManually = true;
    createSummonerPadWindow();
  }
}

function ensureSummonerPadInGame() {
  if (accountStore?.getSettings()?.autoOpenSummonerPad === false) return;
  if (userDismissedSummonerPadThisMatch) return;
  if (!summonerPadWindow || summonerPadWindow.isDestroyed()) {
    hasAutoOpenedSummonerPad = true;
    summonerPadOpenedManually = false;
    createSummonerPadWindow();
  } else {
    assertSummonerPadOnTop();
  }
}

function handleLeftInGameForSummonerPad() {
  userDismissedSummonerPadThisMatch = false;
  hasAutoOpenedSummonerPad = false;
  if (summonerPadWindow && !summonerPadWindow.isDestroyed() && !summonerPadOpenedManually) {
    summonerPadWindow.close();
  }
}

function getAssetsDir() {
  return path.join(__dirname, '..', 'assets');
}

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

function checkForUpdates() {
  const currentVersion = app.getVersion() || '0.3.0';
  return new Promise((resolve) => {
    const req = https.request(
      'https://api.github.com/repos/Lyyrrrriccs/Poroprofessor-mac/releases/latest',
      {
        method: 'GET',
        headers: {
          'User-Agent': `PoroMac/${currentVersion}`,
          Accept: 'application/vnd.github+json'
        },
        timeout: 6000
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          try {
            if (res.statusCode < 200 || res.statusCode >= 300) {
              return resolve({ ok: false, currentVersion, error: `GitHub HTTP ${res.statusCode}` });
            }
            const json = JSON.parse(raw);
            const latestTag = json.tag_name || json.name || '';
            const latestVersion = String(latestTag).replace(/^v/i, '');
            const updateAvailable = compareSemver(latestVersion, currentVersion) > 0;
            resolve({
              ok: true,
              currentVersion,
              latestVersion,
              latestTag,
              updateAvailable,
              releaseUrl: json.html_url || 'https://github.com/Lyyrrrriccs/Poroprofessor-mac/releases',
              releaseName: json.name || latestTag
            });
          } catch (err) {
            resolve({ ok: false, currentVersion, error: err.message });
          }
        });
      }
    );
    req.on('error', (err) => resolve({ ok: false, currentVersion, error: err.message }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, currentVersion, error: 'Update check timed out' });
    });
    req.end();
  });
}

function broadcastSettings(settings) {
  const payload = settings || accountStore.getSettings();
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.webContents.send('settings-updated', payload);
  }
  if (profileWindow && !profileWindow.isDestroyed()) {
    profileWindow.webContents.send('settings-updated', payload);
  }
  if (secondScreenWindow && !secondScreenWindow.isDestroyed()) {
    secondScreenWindow.webContents.send('settings-updated', payload);
  }
  if (summonerPadWindow && !summonerPadWindow.isDestroyed()) {
    summonerPadWindow.webContents.send('settings-updated', payload);
  }
}

function applyLaunchAtLogin(settings, force = false) {
  if (!force && !settings?.launchAtLogin) return;
  try {
    if (process.platform === 'darwin' || process.platform === 'win32') {
      app.setLoginItemSettings({
        openAtLogin: Boolean(settings?.launchAtLogin)
      });
    }
  } catch (_e) {
    // Non-fatal in dev builds
  }
}

function registerConfiguredHotkeys() {
  try {
    globalShortcut.unregisterAll();
  } catch (_e) {}
  const hk = accountStore?.getSettings()?.hotkeys || {};
  const bindings = [
    [hk.toggleOverlay || 'CommandOrControl+Shift+O', () => toggleOverlayVisibility()],
    [hk.openHub || 'CommandOrControl+Shift+P', () => openProfileWindow()],
    [hk.toggleClickThrough || 'CommandOrControl+Shift+L', () => setClickThrough(!isClickThrough)],
    [hk.nextMonitor || 'CommandOrControl+Shift+M', () => moveOverlayToDisplay(currentDisplayIndex + 1)],
    [hk.toggleSecondScreen || 'CommandOrControl+Shift+2', () => toggleSecondScreenWindow()],
    [hk.toggleSummonerPad || 'CommandOrControl+Shift+S', () => toggleSummonerPadWindow()]
  ];
  const failed = [];
  for (const [accel, handler] of bindings) {
    if (!accel) continue;
    try {
      const ok = globalShortcut.register(accel, handler);
      if (!ok) failed.push(accel);
    } catch (_e) {
      failed.push(accel);
    }
  }
  return { failed };
}

function updateTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    { label: `PoroMac v${app.getVersion() || '0.3.0'}`, enabled: false },
    { type: 'separator' },
    {
      label: isVisible ? 'Hide Overlay' : 'Show Overlay',
      click: () => toggleOverlayVisibility()
    },
    {
      label: isClickThrough ? 'Click-Through: ON (Locked)' : 'Click-Through: OFF',
      click: () => setClickThrough(!isClickThrough)
    },
    {
      label: forceShowTopbarInGame ? 'In-Game Topbar: VISIBLE' : 'In-Game Topbar: HIDDEN',
      click: () => {
        forceShowTopbarInGame = !forceShowTopbarInGame;
        syncOverlayInGameVisibility();
        updateTrayMenu();
        pollLeagueState();
      }
    },
    { type: 'separator' },
    {
      label: secondScreenWindow && !secondScreenWindow.isDestroyed() ? '🖥️ Close Second Screen' : '🖥️ Open Second Screen Dashboard',
      click: () => toggleSecondScreenWindow()
    },
    {
      label: summonerPadWindow && !summonerPadWindow.isDestroyed() ? '⚡ Close Summoner Clickpad' : '⚡ Open Summoner Clickpad',
      click: () => toggleSummonerPadWindow()
    },
    {
      label: 'Open Accounts & Stats Hub',
      click: () => openProfileWindow()
    },
    {
      label: '📊 Champion & Item Winrates',
      click: () => openMetaWindow()
    },
    {
      label: 'Open Settings',
      click: () => openSettingsInProfileWindow()
    },
    {
      label: 'Sync All Accounts',
      click: () => syncAllAccountsInBackground('tray').catch(() => {})
    },
    {
      label: '🔄 Refresh Lolalytics Builds',
      click: () => {
        connector.syncAllLolalyticsBuilds({
          forceRefresh: true,
          eloTier: getSelectedLolalyticsElo(),
          region: getSelectedLolalyticsRegion(),
          onProgress: broadcastLolalyticsSyncProgress
        }).catch(() => {});
      }
    },
    {
      label: 'Check for Updates',
      click: async () => {
        const res = await checkForUpdates();
        if (profileWindow && !profileWindow.isDestroyed()) {
          openSettingsInProfileWindow();
        } else {
          dialog.showMessageBox({
            type: 'info',
            title: 'PoroMac Update Check',
            message: res.ok
              ? (res.updateAvailable
                  ? `New version available: v${res.latestVersion} (current: v${res.currentVersion})`
                  : `You're on the latest version (v${res.currentVersion}).`)
              : `Update check failed: ${res.error}`
          }).catch(() => {});
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => app.quit()
    }
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  try {
    const assetsDir = getAssetsDir();
    const trayPath = process.platform === 'darwin'
      ? path.join(assetsDir, 'trayTemplate.png')
      : path.join(assetsDir, 'tray.png');
    let img = nativeImage.createEmpty();
    if (fs.existsSync(trayPath)) {
      img = nativeImage.createFromPath(trayPath);
      if (process.platform === 'darwin' && !img.isEmpty()) {
        img.setTemplateImage(true);
      }
    }
    tray = new Tray(img);
    if (img.isEmpty() && process.platform === 'darwin') {
      tray.setTitle('❄️');
    }
    tray.setToolTip('PoroMac — League of Legends Overlay');
    tray.on('click', () => {
      if (process.platform === 'win32') {
        openProfileWindow();
      } else {
        updateTrayMenu();
      }
    });
    updateTrayMenu();
  } catch (err) {
    console.warn('Tray init skipped:', err.message);
  }
}

function openSettingsInProfileWindow() {
  openProfileWindow();
  if (profileWindow && !profileWindow.isDestroyed()) {
    const send = () => {
      if (profileWindow && !profileWindow.isDestroyed()) {
        profileWindow.webContents.send('open-settings-modal');
      }
    };
    if (profileWindow.webContents.isLoading()) {
      profileWindow.webContents.once('did-finish-load', send);
    } else {
      send();
    }
  }
}

function attachAnalyticsToProfile(accountId, profile, { recordLp = false } = {}) {
  if (!profile) return profile;
  if (recordLp && profile.soloQueue && profile.soloQueue.tier && profile.soloQueue.tier !== 'UNRANKED') {
    accountStore.recordLpSnapshot(accountId, { queue: 'SOLO', ...profile.soloQueue });
  }
  if (recordLp && profile.flexQueue && profile.flexQueue.tier && profile.flexQueue.tier !== 'UNRANKED') {
    accountStore.recordLpSnapshot(accountId, { queue: 'FLEX', ...profile.flexQueue });
  }
  const lpHistory = accountStore.getLpHistory(accountId);
  const matches = Array.isArray(profile.matches) ? profile.matches : [];
  return {
    ...profile,
    lpHistory,
    sessionStats: {
      SOLO: analyticsEngine.computeSessionStats(matches, lpHistory, 12, 'SOLO'),
      FLEX: analyticsEngine.computeSessionStats(matches, lpHistory, 12, 'FLEX')
    },
    stackBenchmarks: analyticsEngine.computeStackBenchmarks(matches),
    duoSynergy: analyticsEngine.computeDuoSynergy(matches, profile.riotId || ''),
    playstyleRadar: analyticsEngine.computePlaystyleRadarAndBenchmarks(matches),
    matchupStats: analyticsEngine.computeMatchupHistory(matches),
    tiltAnalysis: analyticsEngine.computeTiltAndSessionAnalysis(matches),
    combatHeatmap: analyticsEngine.computeAggregateCombatHeatmap(matches)
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function flushActiveLiveSession({ triggerSync = false } = {}) {
  if (!activeLiveSession || !accountStore) return;
  const session = activeLiveSession;
  const byMin = { ...(session.snapshotsByMin || {}) };
  if (session.latestSnapshot && typeof session.latestSnapshot.minute === 'number') {
    byMin[session.latestSnapshot.minute] = session.latestSnapshot;
  }
  const snapshots = Object.values(byMin).sort((a, b) => a.minute - b.minute);
  if (snapshots.length > 0) {
    accountStore.recordLiveGameSession({
      sessionId: session.sessionId,
      championName: session.championName,
      gameMode: session.gameMode,
      startedAt: session.startedAt,
      snapshots
    });
  }
  activeLiveSession = null;
  if (triggerSync) {
    setTimeout(() => {
      syncAllAccountsInBackground('match-ended').catch(() => {});
    }, 4000);
  }
}

async function backfillMissingMatchDetails(account) {
  if (!account || !account.id || !accountStore || hydratingAccounts.has(account.id)) return;
  const missing = accountStore.getMatchesMissingDetails(account.id, 30);
  if (!missing.length) return;

  hydratingAccounts.add(account.id);
  let hydratedCount = 0;
  let consecutiveFailures = 0;

  try {
    for (let i = 0; i < missing.length; i++) {
      const m = missing[i];
      const riotApiKey = accountStore.getRiotApiKey();
      try {
        const deep = await connector.fetchMatchDeepDetails(m.gameId, account, riotApiKey, m, { allowRiotTimelineUpgrade: false });
        const saved = accountStore.saveMatchDetails(account.id, m.gameId, deep);
        hydratedCount++;
        consecutiveFailures = 0;

        const remaining = missing.length - (i + 1);
        if (profileWindow && !profileWindow.isDestroyed()) {
          profileWindow.webContents.send('match-details-hydrated', {
            accountId: account.id,
            match: saved,
            remaining,
            hydratedCount
          });
        }
        if (i < missing.length - 1) {
          await sleep(riotApiKey ? 650 : 250);
        }
      } catch (err) {
        consecutiveFailures++;
        const msg = String(err?.message || '').toLowerCase();
        const isConnOrLimitErr =
          msg.includes('econnrefused') ||
          msg.includes('nicht erreichbar') ||
          msg.includes('not running') ||
          msg.includes('429') ||
          msg.includes('403') ||
          msg.includes('401') ||
          msg.includes('rate limit');
        if (isConnOrLimitErr || consecutiveFailures >= 2) {
          break;
        }
      }
    }
  } finally {
    hydratingAccounts.delete(account.id);
  }
}

async function syncSingleAccount(account) {
  const riotApiKey = accountStore.getRiotApiKey();
  const freshProfile = await connector.fetchAccountProfile(account, riotApiKey);

  // Permanently merge fetched matches into local archive (never loses older seasons/years/months!)
  const { addedCount, allMatches } = accountStore.mergeMatches(account.id, freshProfile.matches || []);
  const mergedProfileRaw = connector.buildAccountProfileSummary({
    ...freshProfile,
    matches: allMatches
  });
  const mergedProfile = attachAnalyticsToProfile(account.id, mergedProfileRaw, { recordLp: true });

  accountStore.updateAccountMeta(account.id, {
    puuid: mergedProfile.puuid,
    rankText: mergedProfile.soloQueue?.rankText || 'Unranked',
    flexRankText: mergedProfile.flexQueue?.rankText || 'Unranked',
    profileIcon: mergedProfile.profileIcon,
    lastSyncedAt: Date.now()
  });
  accountStore.cacheProfile(account.id, mergedProfile);

  // Non-blocking background hydration for any matches missing deep stats / timelines
  backfillMissingMatchDetails(account).catch(() => {});

  return { profile: mergedProfile, addedCount };
}

async function syncAllAccountsInBackground(reason = 'startup') {
  if (!accountStore || isSyncingAllAccounts) return { ok: false, reason: 'busy' };
  const { accounts } = accountStore.getState();
  if (!accounts || accounts.length === 0) return { ok: true, synced: 0, total: 0 };

  isSyncingAllAccounts = true;
  if (profileWindow && !profileWindow.isDestroyed()) {
    profileWindow.webContents.send('accounts-sync-update', {
      status: 'syncing',
      reason,
      total: accounts.length,
      completed: 0
    });
  }

  let synced = 0;
  let newMatchesTotal = 0;
  const errors = [];

  for (let i = 0; i < accounts.length; i++) {
    const acc = accounts[i];
    try {
      const { addedCount } = await syncSingleAccount(acc);
      synced++;
      newMatchesTotal += addedCount;
    } catch (err) {
      errors.push({ riotId: acc.riotId, error: err.message });
    }

    if (profileWindow && !profileWindow.isDestroyed()) {
      profileWindow.webContents.send('accounts-sync-update', {
        status: 'syncing',
        reason,
        total: accounts.length,
        completed: i + 1,
        synced,
        newMatchesTotal,
        state: accountStore.getState()
      });
    }
  }

  isSyncingAllAccounts = false;
  const summary = {
    ok: true,
    status: 'done',
    reason,
    total: accounts.length,
    synced,
    newMatchesTotal,
    errors,
    state: accountStore.getState()
  };

  if (profileWindow && !profileWindow.isDestroyed()) {
    profileWindow.webContents.send('accounts-sync-update', summary);
  }
  return summary;
}

function moveOverlayToDisplay(index) {
  if (!overlayWindow) return;
  const displays = screen.getAllDisplays();
  if (!displays.length) return;
  currentDisplayIndex = ((index % displays.length) + displays.length) % displays.length;
  const { x, y, width, height } = displays[currentDisplayIndex].bounds;
  overlayWindow.setBounds({ x, y, width, height });
  overlayWindow.setAlwaysOnTop(true, isCurrentlyInGame ? 'screen-saver' : 'floating', 1);
  overlayWindow.moveTop();
}

function assertOverlayOnTop({ initialShow = false } = {}) {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  const level = isCurrentlyInGame ? 'screen-saver' : 'floating';
  if (initialShow || isCurrentlyInGame || lastOverlayInGameMode !== isCurrentlyInGame) {
    if (process.platform === 'darwin') {
      overlayWindow.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      });
    }
    overlayWindow.setAlwaysOnTop(true, level, 1);
    lastOverlayInGameMode = isCurrentlyInGame;
  }
  if (initialShow || isCurrentlyInGame) {
    overlayWindow.showInactive();
    assertSummonerPadOnTop();
    overlayWindow.moveTop();
  }
}

function syncOverlayInGameVisibility() {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  if (!isVisible) {
    if (overlayWindow.isVisible()) overlayWindow.hide();
    return;
  }
  if (isCurrentlyInGame && !forceShowTopbarInGame) {
    if (overlayWindow.isVisible()) overlayWindow.hide();
  } else if (!overlayWindow.isVisible()) {
    assertOverlayOnTop({ initialShow: true });
  } else if (lastOverlayInGameMode !== isCurrentlyInGame) {
    assertOverlayOnTop({ initialShow: false });
  }
}

function createOverlayWindow() {
  // On macOS, hiding the Dock icon (NSApplicationActivationPolicyAccessory via LSUIElement)
  // allows a standard frameless transparent BrowserWindow to float over Fullscreen & Borderless games
  // WITHOUT NSPanel's hidesOnDeactivate=YES bug!
  if (process.platform === 'darwin' && app.dock) {
    app.dock.hide();
  }

  const cursorPoint = screen.getCursorScreenPoint();
  const activeDisplay = screen.getDisplayNearestPoint(cursorPoint) || screen.getPrimaryDisplay();
  const displays = screen.getAllDisplays();
  currentDisplayIndex = Math.max(0, displays.findIndex((d) => d.id === activeDisplay.id));
  const { x, y, width, height } = activeDisplay.bounds;

  overlayWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    acceptFirstMouse: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  overlayWindow.on('focus', () => {
    if (isCurrentlyInGame && overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.blur();
    }
  });

  // Show sleek Top Bar at top of Monitor 1 outside of matches (auto-hides in Borderless In-Game)
  assertOverlayOnTop({ initialShow: true });
  // CRITICAL: Start in click-through mode so the rest of the screen is NEVER blocked!
  // forward: true still sends mousemove events to the renderer so hovering topbar buttons works!
  overlayWindow.setIgnoreMouseEvents(true, { forward: true });

  overlayWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  overlayWindow.on('closed', () => {
    overlayWindow = null;
  });
}

function openProfileWindow() {
  if (profileWindow && !profileWindow.isDestroyed()) {
    if (profileWindow.isMinimized()) profileWindow.restore();
    profileWindow.show();
    profileWindow.focus();
    return;
  }

  const iconPath = path.join(getAssetsDir(), 'icon.png');
  const pwa = screen.getPrimaryDisplay()?.workArea || { x: 0, y: 0, width: 1440, height: 900 };
  const pwWidth = Math.min(1180, pwa.width);
  const pwHeight = Math.min(780, pwa.height);
  profileWindow = new BrowserWindow({
    x: Math.round(pwa.x + (pwa.width - pwWidth) / 2),
    y: Math.round(pwa.y + (pwa.height - pwHeight) / 2),
    width: pwWidth,
    height: pwHeight,
    minWidth: 920,
    minHeight: 640,
    title: 'PoroMac — Accounts, Stats & Match History',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#0b0f19',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 14 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  profileWindow.loadFile(path.join(__dirname, 'renderer', 'profile.html'));
  wireSiblingWindowEvents(profileWindow);
  profileWindow.on('closed', () => {
    profileWindow = null;
    assertSecondScreenOnTop({ force: false });
  });
}

function getSelectedLolalyticsElo() {
  return accountStore?.getSettings()?.lolalyticsElo || 'emerald_plus';
}

function getSelectedLolalyticsRegion() {
  return accountStore?.getSettings()?.lolalyticsRegion || 'all';
}

function broadcastLolalyticsSyncProgress(status) {
  if (metaWindow && !metaWindow.isDestroyed()) {
    metaWindow.webContents.send('lolalytics-sync-progress', status);
  }
}

function openMetaWindow(initialChampion = null, initialView = 'meta') {
  if (metaWindow && !metaWindow.isDestroyed()) {
    if (metaWindow.isMinimized()) metaWindow.restore();
    metaWindow.show();
    metaWindow.focus();
    if (initialChampion) {
      metaWindow.webContents.send('meta-select-champion', initialChampion);
    }
    if (initialView) {
      metaWindow.webContents.send('meta-switch-view', initialView);
    }
    return;
  }

  const iconPath = path.join(getAssetsDir(), 'icon.png');
  const mwa = screen.getPrimaryDisplay()?.workArea || { x: 0, y: 0, width: 1440, height: 900 };
  const mwWidth = Math.min(1320, mwa.width);
  const mwHeight = Math.min(860, mwa.height);
  metaWindow = new BrowserWindow({
    x: Math.round(mwa.x + (mwa.width - mwWidth) / 2),
    y: Math.round(mwa.y + (mwa.height - mwHeight) / 2),
    width: mwWidth,
    height: mwHeight,
    minWidth: 980,
    minHeight: 640,
    title: 'PoroMac — Champion & Item Winrates (Lolalytics)',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#060913',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 14 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  metaWindow.loadFile(path.join(__dirname, 'renderer', 'meta_builds.html'));
  if (initialChampion || (initialView && initialView !== 'meta')) {
    metaWindow.webContents.once('did-finish-load', () => {
      if (metaWindow && !metaWindow.isDestroyed()) {
        if (initialChampion) metaWindow.webContents.send('meta-select-champion', initialChampion);
        if (initialView && initialView !== 'meta') metaWindow.webContents.send('meta-switch-view', initialView);
      }
    });
  }
  wireSiblingWindowEvents(metaWindow);
  metaWindow.on('closed', () => {
    metaWindow = null;
    assertSecondScreenOnTop({ force: false });
  });
}

function openItemWrWindow(payload = {}) {
  if (itemWrWindow && !itemWrWindow.isDestroyed()) {
    if (itemWrWindow.isMinimized()) itemWrWindow.restore();
    itemWrWindow.show();
    itemWrWindow.focus();
    itemWrWindow.webContents.send('wr-popup-sync', payload || {});
    return;
  }

  const iconPath = path.join(getAssetsDir(), 'icon.png');
  const winWidth = 470;
  const winHeight = 800;
  let x;
  let y;
  try {
    const refBounds = metaWindow && !metaWindow.isDestroyed() ? metaWindow.getBounds() : null;
    const disp = refBounds ? screen.getDisplayMatching(refBounds) : screen.getPrimaryDisplay();
    const wa = disp?.workArea || { x: 0, y: 0, width: 1440, height: 900 };
    if (refBounds) {
      const rightSpace = wa.x + wa.width - (refBounds.x + refBounds.width);
      if (rightSpace >= winWidth - 20) {
        x = Math.min(refBounds.x + refBounds.width + 10, wa.x + wa.width - winWidth);
      } else {
        x = Math.max(wa.x, refBounds.x - winWidth - 10);
      }
      y = Math.max(wa.y, Math.min(refBounds.y, wa.y + wa.height - winHeight));
    }
  } catch (_e) {}

  itemWrWindow = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    minWidth: 380,
    minHeight: 540,
    x,
    y,
    title: 'PoroMac — Champion Item & Rune Winrates',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#060913',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 14 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  itemWrWindow.loadFile(path.join(__dirname, 'renderer', 'item_wr_popup.html'));
  itemWrWindow.webContents.once('did-finish-load', () => {
    if (itemWrWindow && !itemWrWindow.isDestroyed()) {
      itemWrWindow.webContents.send('wr-popup-sync', payload || {});
    }
  });
  wireSiblingWindowEvents(itemWrWindow);
  itemWrWindow.on('closed', () => {
    itemWrWindow = null;
    if (metaWindow && !metaWindow.isDestroyed()) {
      metaWindow.webContents.send('wr-popup-closed');
    }
    assertSecondScreenOnTop({ force: false });
  });
}

function toggleOverlayVisibility() {
  if (!overlayWindow) return;
  if (isVisible) {
    overlayWindow.hide();
    isVisible = false;
  } else {
    isVisible = true;
    assertOverlayOnTop({ initialShow: true });
  }
  updateTrayMenu();
}

function setClickThrough(enabled) {
  if (!overlayWindow) return;
  isClickThrough = enabled;
  if (isClickThrough) {
    overlayWindow.setIgnoreMouseEvents(true, { forward: true });
  } else {
    overlayWindow.setIgnoreMouseEvents(false);
  }
  overlayWindow.webContents.send('overlay-mode-changed', {
    isClickThrough
  });
  updateTrayMenu();
}

async function pollLeagueState() {
  const hasAnyActiveWindow =
    (overlayWindow && !overlayWindow.isDestroyed() && isVisible) ||
    (secondScreenWindow && !secondScreenWindow.isDestroyed()) ||
    (summonerPadWindow && !summonerPadWindow.isDestroyed());
  if (!hasAnyActiveWindow) return;
  pollTick++;

  // Periodically re-assert Always-On-Top level ONLY while actively in-game
  // so normal desktop windows and native <select> dropdowns never flicker or close.
  if (isCurrentlyInGame && pollTick % 2 === 1) {
    if (isVisible && forceShowTopbarInGame && overlayWindow && !overlayWindow.isDestroyed()) {
      assertOverlayOnTop();
    }
    if (summonerPadWindow && !summonerPadWindow.isDestroyed()) {
      assertSummonerPadOnTop();
    }
  }

  // If user explicitly opened Role Stats Overview, serve live LCU match history role distribution
  if (forceRoleStatsView) {
    isCurrentlyInGame = false;
    syncChatPingWatcherState();
    try {
      const now = Date.now();
      if (!cachedRoleStats || now - cachedRoleStatsTime > 60000) {
        cachedRoleStats = await connector.getRoleStatsData(80);
        cachedRoleStatsTime = now;
      }
      overlayWindow.webContents.send('league-state-update', {
        connected: true,
        forcePostGameView: false,
        forceRoleStatsView: true,
        isClickThrough,
        ...cachedRoleStats
      });
      return;
    } catch (err) {
      overlayWindow.webContents.send('league-state-update', {
        connected: false,
        forcePostGameView: false,
        forceRoleStatsView: true,
        isClickThrough,
        phase: 'RoleStatsError',
        errorMessage: err.message
      });
      return;
    }
  }

  // If user explicitly opened Post-Game & Replays view (or is watching a replay from it), keep Post-Game active
  if (forcePostGameView) {
    isCurrentlyInGame = false;
    syncChatPingWatcherState();
    try {
      const postGameData = await getOrRefreshPostGame(selectedPostGameId);
      overlayWindow.webContents.send('league-state-update', {
        connected: true,
        forcePostGameView: true,
        isClickThrough,
        ...postGameData
      });
      return;
    } catch (err) {
      // Fallback: League Client is closed -> serve Offline Local .rofl 3D Replays!
      const offlineData = await connector.getOfflineLocalReplaysState();
      overlayWindow.webContents.send('league-state-update', {
        connected: false,
        forcePostGameView: true,
        isClickThrough,
        ...offlineData
      });
      return;
    }
  }

  // 1. Check if an active Live Match is running on Port 2999
  try {
    const liveData = await connector.getLiveGameData();
    try {
      const ap = liveData.activePlayer || {};
      const gt = Number(liveData.gameTime) || 0;
      const minMark = Math.floor(gt / 60);
      if (ap.championName && gt >= 5) {
        if (!activeLiveSession || activeLiveSession.championName !== ap.championName || gt + 20 < activeLiveSession.lastGameTime) {
          if (activeLiveSession) {
            flushActiveLiveSession({ triggerSync: false });
          }
          activeLiveSession = {
            sessionId: `live_${Date.now()}`,
            championName: ap.championName,
            gameMode: liveData.gameMode || 'CLASSIC',
            startedAt: Date.now() - Math.round(gt * 1000),
            lastGameTime: gt,
            snapshotsByMin: {},
            latestSnapshot: null
          };
        }
        const snap = {
          minute: minMark,
          gameTimeSec: Math.round(gt),
          cs: ap.creepScore || 0,
          kills: ap.kills || 0,
          deaths: ap.deaths || 0,
          assists: ap.assists || 0,
          gold: ap.currentGold || 0,
          level: ap.level || 1,
          championStats: ap.championStats || null
        };
        activeLiveSession.lastGameTime = gt;
        activeLiveSession.latestSnapshot = snap;
        if (!activeLiveSession.snapshotsByMin[minMark]) {
          activeLiveSession.snapshotsByMin[minMark] = snap;
          accountStore.recordLiveGameSession({
            sessionId: activeLiveSession.sessionId,
            championName: activeLiveSession.championName,
            gameMode: activeLiveSession.gameMode,
            startedAt: activeLiveSession.startedAt,
            snapshots: Object.values(activeLiveSession.snapshotsByMin).sort((a, b) => a.minute - b.minute)
          });
        }
      }
    } catch (e) {}
    dismissedEndOfGame = false;
    isCurrentlyInGame = true;
    const gtLive = Number(liveData.gameTime) || 0;
    if (lastLiveGameTimeSec > 30 && gtLive + 20 < lastLiveGameTimeSec) {
      resetSpellTimers();
    }
    lastLiveGameTimeSec = gtLive;
    const enemyKey = liveData.myTeamKey === 'CHAOS' ? 'ORDER' : 'CHAOS';
    latestLiveEnemyPlayers = Array.isArray(liveData.teams?.[enemyKey]) ? liveData.teams[enemyKey] : [];
    syncChatPingWatcherState();
    maybeAutoOpenSecondScreen();
    syncOverlayInGameVisibility();
    ensureSummonerPadInGame();
    broadcastLeagueState({
      connected: true,
      forcePostGameView: false,
      forceShowTopbarInGame,
      autoPingStatus: chatPingWatcher.getStatus(),
      ocrDebug: chatPingWatcher.getDebugInfo(),
      isClickThrough,
      ...liveData
    });
    return;
  } catch (e) {
    // Port 2999 not responding yet or match just ended
    if (activeLiveSession) {
      flushActiveLiveSession({ triggerSync: true });
    }
  }

  // 2. Check League Client (LCU) Gameflow Phase
  try {
    const phase = await connector.lcuRequest('/lol-gameflow/v1/gameflow-phase');

    // Auto-sync all saved accounts once the League Client connects!
    if (!hasSyncedOnLcuConnect) {
      hasSyncedOnLcuConnect = true;
      syncAllAccountsInBackground('lcu-connected').catch(() => {});
    }

    if (phase === 'ReadyCheck' && accountStore?.getSettings()?.autoAcceptQueue) {
      await connector.checkAndAutoAcceptReadyCheck();
    }

    if (phase === 'ChampSelect') {
      isCurrentlyInGame = false;
      lastLiveGameTimeSec = 0;
      resetSpellTimers();
      syncChatPingWatcherState();
      syncOverlayInGameVisibility();
      handleLeftInGameForSummonerPad();
      maybeAutoOpenSecondScreen();
      cachedPostGame = null; // Invalidate cache for next match
      dismissedEndOfGame = false;
      const champSelectData = await connector.getChampSelectData();
      if (
        accountStore?.getSettings()?.autoImportRunes &&
        champSelectData.myBuildPreset?.runePage &&
        champSelectData.sessionKey &&
        champSelectData.sessionKey !== lastAutoImportedChampKey
      ) {
        lastAutoImportedChampKey = champSelectData.sessionKey;
        connector.importRunePage(champSelectData.myBuildPreset.runePage).catch(() => {});
      }
      broadcastLeagueState({
        connected: true,
        forcePostGameView: false,
        isClickThrough,
        ...champSelectData
      });
      return;
    }

    // Automatic Post-Game Analysis right when a match finishes!
    if (phase === 'EndOfGame' || phase === 'PreEndOfGame' || phase === 'WaitingForStats') {
      isCurrentlyInGame = false;
      syncChatPingWatcherState();
      syncOverlayInGameVisibility();
      handleLeftInGameForSummonerPad();
      // Also archive the freshly finished match for all saved accounts
      if (pollTick % 6 === 0) {
        syncAllAccountsInBackground('post-game').catch(() => {});
      }
      const allowAutoOpen = accountStore?.getSettings()?.autoOpenPostGame !== false;
      if (allowAutoOpen && !dismissedEndOfGame && isVisible && overlayWindow && !overlayWindow.isDestroyed()) {
        try {
          const postGameData = await getOrRefreshPostGame(selectedPostGameId);
          overlayWindow.webContents.send('league-state-update', {
            connected: true,
            forcePostGameView: false,
            isClickThrough,
            ...postGameData
          });
          return;
        } catch (e) {
          // Stats still processing on Riot servers, fall through to waiting state
        }
      }
    }

    // Fallback if LCU reports InProgress / GameStart while Port 2999 is still initializing (Loading Screen)
    if (phase === 'InProgress' || phase === 'GameStart') {
      isCurrentlyInGame = true;
      cachedPostGame = null;
      dismissedEndOfGame = false;
      const fallbackData = await connector.getLcuInProgressFallback();
      const enemyKey = fallbackData.myTeamKey === 'CHAOS' ? 'ORDER' : 'CHAOS';
      latestLiveEnemyPlayers = Array.isArray(fallbackData.teams?.[enemyKey]) ? fallbackData.teams[enemyKey] : [];
      syncChatPingWatcherState();
      syncOverlayInGameVisibility();
      ensureSummonerPadInGame();
      broadcastLeagueState({
        connected: true,
        forcePostGameView: false,
        forceShowTopbarInGame,
        autoPingStatus: chatPingWatcher.getStatus(),
        ocrDebug: chatPingWatcher.getDebugInfo(),
        isClickThrough,
        ...fallbackData
      });
      return;
    }

    isCurrentlyInGame = false;
    lastLiveGameTimeSec = 0;
    resetSpellTimers();
    syncChatPingWatcherState();
    syncOverlayInGameVisibility();
    handleLeftInGameForSummonerPad();
    // Connected to League Client, e.g. Lobby / Matchmaking / None
    const currentSummoner = await connector.lcuRequest('/lol-summoner/v1/current-summoner').catch(() => null);
    broadcastLeagueState({
      connected: true,
      forcePostGameView: false,
      isClickThrough,
      phase: phase || 'Lobby',
      summoner: currentSummoner
        ? `${currentSummoner.gameName || currentSummoner.displayName}#${currentSummoner.tagLine || ''}`
        : 'Connected'
    });
  } catch (err) {
    // Neither Live Game nor LCU running
    isCurrentlyInGame = false;
    lastLiveGameTimeSec = 0;
    resetSpellTimers();
    syncChatPingWatcherState();
    syncOverlayInGameVisibility();
    handleLeftInGameForSummonerPad();
    hasSyncedOnLcuConnect = false;
    broadcastLeagueState({
      connected: false,
      forcePostGameView: false,
      isClickThrough,
      phase: 'Disconnected'
    });
  }
}

async function getOrRefreshPostGame(gameId) {
  if (cachedPostGame && (!gameId || cachedPostGame.gameId === gameId)) {
    const [replayStatus, replayPlayback] = await Promise.all([
      connector.getReplayStatus(cachedPostGame.gameId),
      connector.getReplayPlaybackState()
    ]);
    cachedPostGame.replayStatus = replayStatus;
    cachedPostGame.replayPlayback = replayPlayback;
    return cachedPostGame;
  }

  const fresh = await connector.getPostGameAnalysis(gameId, accountStore.getRiotApiKey());
  cachedPostGame = fresh;
  selectedPostGameId = fresh.gameId;
  return fresh;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (app.isReady()) {
      createSecondScreenWindow();
    }
  });
}

app.on('activate', () => {
  if (app.isReady()) {
    createSecondScreenWindow();
  }
});

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  accountStore = new AccountStore(app.getPath('userData'));
  connector.attachLolalyticsStorage(app.getPath('userData'));
  jungleClears.attachStorage(app.getPath('userData'));
  connector.setCustomBuildProvider((champName) => accountStore?.getActiveAdvisorBuildForChampion(champName) || null);
  createOverlayWindow();
  createTray();
  hasAutoOpenedSecondScreen = true;
  createSecondScreenWindow();
  applyLaunchAtLogin(accountStore.getSettings());
  registerConfiguredHotkeys();

  screen.on('display-added', () => assertSecondScreenOnTop({ force: false }));
  screen.on('display-removed', () => assertSecondScreenOnTop({ force: false }));
  screen.on('display-metrics-changed', () => assertSecondScreenOnTop({ force: false }));

  // IPC handlers from Renderer UI
  ipcMain.on('open-post-game', (_event, open) => {
    forcePostGameView = Boolean(open);
    if (forcePostGameView) {
      dismissedEndOfGame = false;
      forceRoleStatsView = false;
      cachedPostGame = null;
    } else {
      dismissedEndOfGame = true;
    }
    pollLeagueState();
  });

  ipcMain.on('open-role-stats', (_event, open) => {
    forceRoleStatsView = Boolean(open);
    if (forceRoleStatsView) {
      forcePostGameView = false;
      cachedRoleStats = null; // Fresh fetch when user clicks Rollen %
    }
    pollLeagueState();
  });

  ipcMain.on('select-post-game-match', (_event, gameId) => {
    selectedPostGameId = gameId;
    cachedPostGame = null;
    pollLeagueState();
  });

  ipcMain.handle('replay-download', async (_event, gameId) => {
    try {
      const status = await connector.downloadReplay(gameId);
      if (cachedPostGame && cachedPostGame.gameId === gameId) {
        cachedPostGame.replayStatus = status;
      }
      pollLeagueState();
      return { ok: true, status };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('replay-watch', async (_event, payload) => {
    try {
      const gameId = typeof payload === 'object' ? payload.gameId : payload;
      const roflPath = typeof payload === 'object' ? payload.roflPath : null;
      // Keep Post-Game Director view open while watching 3D replay!
      forcePostGameView = true;
      const res = await connector.watchReplay(gameId, roflPath);
      pollLeagueState();
      return { ok: true, ...res };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('replay-focus-camera', async (_event, selectionName) => {
    return connector.focusReplayCamera(selectionName);
  });

  ipcMain.handle('replay-enable-api', async () => {
    try {
      const res = connector.enableReplayApiInConfig();
      if (cachedPostGame) {
        cachedPostGame.replayApiConfig = connector.checkReplayApiConfig();
      }
      pollLeagueState();
      return res;
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('replay-control', async (_event, patch) => {
    const res = await connector.controlReplayPlayback(patch);
    if (res.ok) {
      pollLeagueState();
    }
    return res;
  });

  ipcMain.on('toggle-click-through', () => {
    setClickThrough(!isClickThrough);
  });

  ipcMain.on('set-ignore-mouse-events', (_event, ignore) => {
    if (!overlayWindow) return;
    // Only dynamically toggle when global lock isn't forced off
    if (ignore) {
      overlayWindow.setIgnoreMouseEvents(true, { forward: true });
    } else {
      overlayWindow.setIgnoreMouseEvents(false);
    }
  });

  ipcMain.on('refocus-game-if-ingame', () => {
    refocusLeagueGameWindow({ trailing: true });
  });

  ipcMain.handle('copy-to-clipboard', (_event, text) => {
    clipboard.writeText(String(text || ''));
    return { ok: true };
  });

  ipcMain.handle('open-screen-recording-settings', async () => {
    if (process.platform === 'darwin') {
      // Trigger macOS to register PoroMac.app in Privacy → Screen Recording before opening System Settings
      try {
        await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } });
      } catch (_e) {}
      shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture').catch(() => {});
    }
    return { ok: true };
  });

  ipcMain.on('open-second-screen', () => {
    createSecondScreenWindow();
  });

  ipcMain.on('toggle-second-screen', () => {
    toggleSecondScreenWindow();
  });

  ipcMain.on('move-second-screen-next-display', () => {
    moveSecondScreenToNextDisplay();
  });

  ipcMain.handle('get-displays-info', () => {
    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    return {
      count: displays.length,
      primaryId: primary.id,
      secondScreenDisplayId,
      displays: displays.map((d, idx) => ({
        id: d.id,
        label: d.label || `Monitor ${idx + 1}`,
        width: d.bounds.width,
        height: d.bounds.height,
        isPrimary: d.id === primary.id
      }))
    };
  });

  ipcMain.on('toggle-spell-timer', (_event, payload = {}) => {
    if (summonerPadWindow && !summonerPadWindow.isDestroyed() && _event?.sender === summonerPadWindow.webContents) {
      lastPadInteractionMs = Date.now();
    }
    const key = payload?.key || (payload?.championName && payload?.spellName ? `${payload.championName}_${payload.spellName}` : '');
    if (!key) return;
    const now = Date.now();
    const existing = activeSpellTimers[key];
    let started = false;
    if (payload.forceStart || !existing || existing.expiresAt <= now) {
      const durationSec = Math.max(15, Number(payload.durationSec || 300));
      activeSpellTimers[key] = {
        key,
        championName: payload.championName || '',
        role: payload.role || 'NONE',
        spellName: payload.spellName || '',
        icon: payload.icon || '',
        startedAt: now,
        expiresAt: now + durationSec * 1000,
        durationSec,
        source: payload.source || 'manual'
      };
      started = true;
    } else {
      delete activeSpellTimers[key];
    }
    broadcastSpellTimers();
    if (started && accountStore?.getSettings()?.autoCopySpellCallout !== false) {
      const callout = buildActiveSpellCallout(lastLiveGameTimeSec);
      if (callout) clipboard.writeText(callout);
    }
  });

  ipcMain.on('open-summoner-pad', () => {
    userDismissedSummonerPadThisMatch = false;
    summonerPadOpenedManually = true;
    createSummonerPadWindow();
  });

  ipcMain.on('toggle-summoner-pad', () => {
    toggleSummonerPadWindow();
  });

  ipcMain.on('close-summoner-pad', () => {
    if (isCurrentlyInGame) {
      userDismissedSummonerPadThisMatch = true;
    }
    summonerPadOpenedManually = false;
    if (summonerPadWindow && !summonerPadWindow.isDestroyed()) {
      summonerPadWindow.close();
    }
  });

  ipcMain.handle('summoner-pad-get-bounds', () => {
    if (!summonerPadWindow || summonerPadWindow.isDestroyed()) return null;
    return summonerPadWindow.getBounds();
  });

  ipcMain.on('summoner-pad-set-bounds', (_event, patch = {}) => {
    if (!summonerPadWindow || summonerPadWindow.isDestroyed()) return;
    const cur = summonerPadWindow.getBounds();
    const next = {
      x: Number.isFinite(patch.x) ? Math.round(patch.x) : cur.x,
      y: Number.isFinite(patch.y) ? Math.round(patch.y) : cur.y,
      width: Number.isFinite(patch.width) ? Math.max(195, Math.min(480, Math.round(patch.width))) : cur.width,
      height: Number.isFinite(patch.height) ? Math.max(190, Math.min(480, Math.round(patch.height))) : cur.height
    };
    summonerPadWindow.setBounds(next);
    if (patch.save && accountStore) {
      accountStore.saveSettings({ hud: { summonerPadBounds: next } });
    }
  });

  ipcMain.on('clear-all-spell-timers', () => {
    resetSpellTimers();
  });

  ipcMain.handle('get-spell-timers', () => {
    return activeSpellTimers;
  });

  ipcMain.on('open-profile-window', () => {
    openProfileWindow();
  });

  // Account Manager & Profile Stats IPC handlers
  ipcMain.handle('accounts-get-state', () => {
    return accountStore.getState();
  });

  ipcMain.handle('accounts-save-ui-prefs', (_event, patch) => {
    return { ok: true, uiPrefs: accountStore.saveUiPrefs(patch) };
  });

  ipcMain.handle('accounts-add', (_event, payload) => {
    try {
      const account = accountStore.addAccount(payload);
      return { ok: true, account, state: accountStore.getState() };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('accounts-remove', (_event, accountId) => {
    return { ok: true, state: accountStore.removeAccount(accountId) };
  });

  ipcMain.handle('accounts-select', (_event, accountId) => {
    return { ok: true, state: accountStore.selectAccount(accountId) };
  });

  ipcMain.handle('accounts-import-lcu', async () => {
    try {
      const cur = await connector.getCurrentLcuAccount();
      const account = accountStore.addAccount({
        riotId: cur.riotId,
        region: cur.region,
        label: 'LoL Client',
        puuid: cur.puuid
      });
      return { ok: true, account, state: accountStore.getState() };
    } catch (err) {
      return { ok: false, error: 'League Client not found. Open League of Legends first.' };
    }
  });

  ipcMain.handle('accounts-fetch-profile', async (_event, { accountId }) => {
    const state = accountStore.getState();
    const account = state.accounts.find((a) => a.id === accountId);

    if (!account) {
      return { ok: false, error: 'No account selected.' };
    }

    try {
      const { profile, addedCount } = await syncSingleAccount(account);
      return { ok: true, profile, addedCount, state: accountStore.getState() };
    } catch (err) {
      const cached = accountStore.getCachedProfile(account.id);
      if (cached) {
        const rebuiltCached = connector.buildAccountProfileSummary(cached);
        const enriched = attachAnalyticsToProfile(account.id, rebuiltCached, { recordLp: false });
        return {
          ok: true,
          fromCache: true,
          warning: `${err.message} — showing permanently saved match archive (${enriched.matches?.length || 0} games).`,
          profile: enriched,
          state: accountStore.getState()
        };
      }
      return { ok: false, error: err.message };
    }
  });

  // Settings, Hotkeys, HUD Layout, LCU Import, Backups & Updates IPC
  ipcMain.handle('settings-get', () => accountStore.getSettings());

  ipcMain.handle('settings-save', (_event, patch = {}) => {
    const updated = accountStore.saveSettings(patch);
    let hotkeyRes = { failed: [] };
    if (patch && patch.hotkeys) {
      hotkeyRes = registerConfiguredHotkeys();
    }
    if (patch && patch.hud && 'autoPingOcr' in patch.hud) {
      syncChatPingWatcherState();
    }
    if (patch && 'launchAtLogin' in patch) {
      applyLaunchAtLogin(updated, true);
    }
    broadcastSettings(updated);
    return { ok: true, settings: updated, failedHotkeys: hotkeyRes.failed };
  });

  ipcMain.handle('settings-reset-hud', () => {
    const updated = accountStore.resetHudPositions();
    broadcastSettings(updated);
    return { ok: true, settings: updated };
  });

  ipcMain.on('open-settings', () => {
    openSettingsInProfileWindow();
  });

  ipcMain.handle('lcu-import-runes', async (_event, runePage) => {
    try {
      return await connector.importRunePage(runePage);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('lcu-import-spells', async (_event, { spell1Id, spell2Id } = {}) => {
    try {
      return await connector.setChampSelectSummonerSpells(spell1Id, spell2Id);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('archive-export-json', async () => {
    try {
      const targetWin = profileWindow && !profileWindow.isDestroyed() ? profileWindow : overlayWindow;
      const dateStr = new Date().toISOString().slice(0, 10);
      const { canceled, filePath } = await dialog.showSaveDialog(targetWin, {
        title: 'Export PoroMac Backup',
        defaultPath: `poromac-backup-${dateStr}.json`,
        filters: [{ name: 'JSON Backup', extensions: ['json'] }]
      });
      if (canceled || !filePath) return { ok: false, canceled: true };
      fs.writeFileSync(filePath, JSON.stringify(accountStore.exportArchivePayload(), null, 2), 'utf8');
      return { ok: true, filePath };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('archive-export-csv', async (_event, { accountId } = {}) => {
    try {
      const state = accountStore.getState();
      const targetId = accountId || state.selectedAccountId;
      if (!targetId) return { ok: false, error: 'No account selected.' };
      const targetWin = profileWindow && !profileWindow.isDestroyed() ? profileWindow : overlayWindow;
      const safeName = targetId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const { canceled, filePath } = await dialog.showSaveDialog(targetWin, {
        title: 'Export Match History as CSV',
        defaultPath: `poromac-matches-${safeName}.csv`,
        filters: [{ name: 'CSV Spreadsheet', extensions: ['csv'] }]
      });
      if (canceled || !filePath) return { ok: false, canceled: true };
      fs.writeFileSync(filePath, accountStore.exportMatchesCsv(targetId), 'utf8');
      return { ok: true, filePath };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('archive-import-json', async () => {
    try {
      const targetWin = profileWindow && !profileWindow.isDestroyed() ? profileWindow : overlayWindow;
      const { canceled, filePaths } = await dialog.showOpenDialog(targetWin, {
        title: 'Import PoroMac Backup',
        properties: ['openFile'],
        filters: [{ name: 'JSON Backup', extensions: ['json'] }]
      });
      if (canceled || !filePaths || !filePaths[0]) return { ok: false, canceled: true };
      const raw = fs.readFileSync(filePaths[0], 'utf8');
      const payload = JSON.parse(raw);
      const summary = accountStore.importArchivePayload(payload);
      broadcastSettings(accountStore.getSettings());
      return { ok: true, ...summary, state: accountStore.getState() };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('app-check-updates', async () => checkForUpdates());

  ipcMain.handle('app-open-external', async (_event, url) => {
    if (typeof url === 'string' && /^https:\/\//i.test(url)) {
      await shell.openExternal(url);
      return { ok: true };
    }
    return { ok: false, error: 'Only HTTPS links are allowed.' };
  });

  ipcMain.handle('accounts-sync-all', async () => {
    return syncAllAccountsInBackground('manual');
  });

  ipcMain.handle('accounts-set-riot-key', (_event, apiKey) => {
    const res = accountStore.setRiotApiKey(apiKey);
    if (res.hasRiotApiKey) {
      syncAllAccountsInBackground('api-key-updated').catch(() => {});
    }
    return { ...res, state: accountStore.getState() };
  });

  ipcMain.handle('match-get-details', async (_event, { accountId, gameId, forceRefresh = false } = {}) => {
    const state = accountStore.getState();
    const account = state.accounts.find((a) => a.id === accountId) || null;
    const existing = accountStore.getArchivedMatch(accountId, gameId);

    if (existing && existing.detailsFetchedAt && !forceRefresh) {
      let out = existing;
      if (stackTracker.isStackChampion(existing.championName)) {
        out = {
          ...existing,
          isStackChampion: true,
          stackSummary: stackTracker.computeStackTimeline({
            championName: existing.championName,
            minuteFrames: existing.minuteFrames || [],
            liveSnapshots: existing.liveSnapshots || [],
            manualCheckpoints: existing.manualStacks || {},
            durationSec: existing.gameDuration || 0,
            fallbackStats: existing
          })
        };
      }
      return { ok: true, fromArchive: true, match: out };
    }

    try {
      const deep = await connector.fetchMatchDeepDetails(
        gameId,
        account,
        accountStore.getRiotApiKey(),
        existing
      );
      const saved = accountStore.saveMatchDetails(accountId, gameId, deep);
      return { ok: true, fromArchive: false, match: saved };
    } catch (err) {
      if (existing) {
        const mins = Math.max(1, (Number(existing.gameDuration) || 1) / 60);
        const dmg = Number(existing.damageDealt) || 0;
        const gold = Number(existing.goldEarned) || 0;
        const stackSummary = stackTracker.isStackChampion(existing.championName)
          ? stackTracker.computeStackTimeline({
              championName: existing.championName,
              minuteFrames: existing.minuteFrames || [],
              liveSnapshots: existing.liveSnapshots || [],
              manualCheckpoints: existing.manualStacks || {},
              durationSec: existing.gameDuration || 0,
              fallbackStats: existing
            })
          : null;
        return {
          ok: true,
          fromArchive: true,
          warning: `Live timeline unavailable (${err.message}) — showing saved archive data.`,
          match: {
            ...existing,
            details: existing.details || {
              dpm: Math.round(dmg / mins),
              gpm: Math.round(gold / mins),
              dmgPerGold: gold > 0 ? Number((dmg / gold).toFixed(2)) : 0,
              visionPerMin: Number(((existing.visionScore || 0) / mins).toFixed(2)),
              grade: existing.win ? 'A' : 'B',
              insights: []
            },
            stackSummary
          }
        };
      }
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('match-save-stacks', (_event, { accountId, gameId, manualStacks, matchNote } = {}) => {
    try {
      const updated = accountStore.saveMatchStackCheckpoints(accountId, gameId, { manualStacks, matchNote });
      return { ok: true, match: updated };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // On-demand AI Coach IPC handlers (Gemini / OpenAI / Local Ollama)
  ipcMain.handle('ai-get-config', () => {
    return { ok: true, config: accountStore.getPublicAiConfig() };
  });

  ipcMain.handle('ai-set-config', (_event, patch) => {
    return accountStore.setAiConfig(patch);
  });

  ipcMain.handle('ai-analyze', async (_event, { type, payload } = {}) => {
    try {
      const cfg = accountStore.getAiConfig();
      const result = await aiCoach.analyze(type, payload || {}, cfg);
      return { ok: true, ...result };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('lolalytics-sync-status', () => {
    return { ok: true, status: connector.lolalytics.getSyncStatus() };
  });

  ipcMain.handle('lolalytics-refresh-all', async (_event, { eloTier, region } = {}) => {
    try {
      const status = await connector.syncAllLolalyticsBuilds({
        forceRefresh: true,
        eloTier: eloTier || getSelectedLolalyticsElo(),
        region: region || getSelectedLolalyticsRegion(),
        onProgress: broadcastLolalyticsSyncProgress
      });
      return { ok: true, status };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.on('open-meta-window', (_event, payload) => {
    if (payload && typeof payload === 'object') {
      openMetaWindow(payload.championName || null, payload.view || 'meta');
    } else {
      openMetaWindow(payload || null, 'meta');
    }
  });

  ipcMain.handle('item-sets-list', () => {
    return { ok: true, sets: accountStore.getCustomItemSets() };
  });

  ipcMain.handle('item-sets-save', (_event, itemSet) => {
    try {
      const saved = accountStore.saveCustomItemSet(itemSet || {});
      return { ok: true, set: saved, sets: accountStore.getCustomItemSets() };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('item-sets-delete', (_event, setId) => {
    try {
      return { ok: true, sets: accountStore.deleteCustomItemSet(setId) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('item-sets-export-lcu', async (_event, itemSet) => {
    try {
      return await connector.exportItemSetToLcu(itemSet);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('rune-pages-list', () => {
    return { ok: true, pages: accountStore.getCustomRunePages() };
  });

  ipcMain.handle('rune-pages-save', (_event, page) => {
    try {
      const saved = accountStore.saveCustomRunePage(page || {});
      return { ok: true, page: saved, pages: accountStore.getCustomRunePages() };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('rune-pages-delete', (_event, pageId) => {
    try {
      return { ok: true, pages: accountStore.deleteCustomRunePage(pageId) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.on('open-item-wr-window', (_event, payload) => {
    openItemWrWindow(payload || {});
  });

  ipcMain.on('sync-item-wr-window', (_event, payload) => {
    if (itemWrWindow && !itemWrWindow.isDestroyed()) {
      itemWrWindow.webContents.send('wr-popup-sync', payload || {});
    }
  });

  ipcMain.on('wr-popup-add-item', (_event, itemId) => {
    if (metaWindow && !metaWindow.isDestroyed()) {
      metaWindow.webContents.send('meta-add-item-from-popup', Number(itemId));
    }
  });

  ipcMain.handle('meta-get-overview', (_event, { eloTier, region } = {}) => {
    return connector.getLolalyticsOverviewData(
      eloTier || getSelectedLolalyticsElo(),
      region || getSelectedLolalyticsRegion()
    );
  });

  ipcMain.handle('meta-get-champion', (_event, { championName, position = '', forceRefresh = false, eloTier, region } = {}) => {
    return connector.getLolalyticsChampionDetail(championName, position, {
      forceRefresh,
      eloTier: eloTier || getSelectedLolalyticsElo(),
      region: region || getSelectedLolalyticsRegion()
    });
  });

  const applyMetaFilter = async ({ eloTier, region } = {}) => {
    const patch = {};
    if (eloTier !== undefined) patch.lolalyticsElo = normalizeEloTier(eloTier);
    if (region !== undefined) patch.lolalyticsRegion = normalizeRegion(region);
    const saved = Object.keys(patch).length ? accountStore.saveSettings(patch) : accountStore.getSettings();
    const selectedElo = normalizeEloTier(saved?.lolalyticsElo || getSelectedLolalyticsElo());
    const selectedRegion = normalizeRegion(saved?.lolalyticsRegion || getSelectedLolalyticsRegion());
    const overview = await connector.getLolalyticsOverviewData(selectedElo, selectedRegion);
    const needsSync = overview.syncDue || overview.cachedForFilterCount < Math.max(10, overview.champions.length - 10);
    if (needsSync) {
      const syncPayload = {
        ...overview.syncStatus,
        running: true,
        eloTier: selectedElo,
        region: selectedRegion
      };
      broadcastLolalyticsSyncProgress(syncPayload);
      connector.syncAllLolalyticsBuilds({
        eloTier: selectedElo,
        region: selectedRegion,
        forceRefresh: overview.syncDue,
        onProgress: broadcastLolalyticsSyncProgress
      }).catch(() => {});
      return {
        ...overview,
        syncStatus: syncPayload
      };
    }
    return overview;
  };

  ipcMain.handle('meta-set-elo', async (_event, eloTier) => {
    return applyMetaFilter({ eloTier });
  });

  ipcMain.handle('meta-set-filter', async (_event, payload) => {
    return applyMetaFilter(payload || {});
  });

  ipcMain.handle('meta-refresh-all', async (_event, { eloTier, region } = {}) => {
    try {
      const status = await connector.syncAllLolalyticsBuilds({
        forceRefresh: true,
        eloTier: eloTier || getSelectedLolalyticsElo(),
        region: region || getSelectedLolalyticsRegion(),
        onProgress: broadcastLolalyticsSyncProgress
      });
      return { ok: true, status };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  const decorateJungleClears = (data) => {
    const entries = (data?.entries || []).map((entry) => {
      const ddId = connector.resolveChampionDDragonId(entry.champion);
      const icon = ddId
        ? `https://ddragon.leagueoflegends.com/cdn/${connector.latestDDragonVersion}/img/champion/${ddId}.png`
        : '';
      return { ...entry, icon, championId: ddId || entry.champion };
    });
    return {
      ok: true,
      seasonLabel: data?.seasonLabel || 'S16/2026',
      sheetUrl: ZENKIH_SHEET_URL,
      clearspeedsUrl: CLEARSPEEDS_URL,
      updatedAt: data?.updatedAt || 0,
      uniqueChampions: data?.uniqueChampions || 0,
      entries
    };
  };

  ipcMain.handle('get-jungle-clears', async (_event, { forceRefresh = false } = {}) => {
    let syncError = '';
    if (forceRefresh || !jungleClears.isFresh()) {
      try {
        await jungleClears.sync({ forceRefresh: Boolean(forceRefresh) });
      } catch (err) {
        syncError = err?.message || 'Could not refresh Zen’Kih spreadsheet.';
      }
    }
    const payload = decorateJungleClears(jungleClears.getData());
    return syncError ? { ...payload, syncError } : payload;
  });

  ipcMain.handle('get-champion-jungle-clears', (_event, championName) => {
    return { ok: true, ...jungleClears.getChampionClears(championName) };
  });

  ipcMain.on('quit-app', () => {
    app.quit();
  });

  // Start polling loop every 2 seconds
  setInterval(pollLeagueState, 2000);
  setTimeout(pollLeagueState, 600);

  // Auto-open 2nd-screen live companion immediately if a second monitor is attached
  setTimeout(() => {
    maybeAutoOpenSecondScreen();
  }, 900);

  // Automatically sync ALL saved accounts on app startup!
  setTimeout(() => {
    syncAllAccountsInBackground('startup').catch(() => {});
  }, 2000);

  const runScheduledStatsSync = (reason = 'periodic-12h') => {
    const elo = getSelectedLolalyticsElo();
    const reg = getSelectedLolalyticsRegion();
    const due = reason === 'startup' || connector.lolalytics.isFilterSyncDue(elo, reg, AUTO_SYNC_INTERVAL_MS);
    if (!due) return;
    connector.syncAllLolalyticsBuilds({
      forceRefresh: true,
      eloTier: elo,
      region: reg,
      onProgress: broadcastLolalyticsSyncProgress
    }).catch(() => {});
    if (reason !== 'startup') {
      syncAllAccountsInBackground(reason).catch(() => {});
    }
  };

  // Automatically refresh ALL champion builds from Lolalytics + Zen'Kih jungle clears on restart!
  setTimeout(() => {
    runScheduledStatsSync('startup');
    jungleClears.sync({ forceRefresh: false }).catch(() => {});
  }, 3000);

  // Check every 30 minutes whether the 12h auto-sync window has elapsed
  setInterval(() => {
    runScheduledStatsSync('periodic-12h');
    jungleClears.sync({ forceRefresh: false }).catch(() => {});
  }, 30 * 60 * 1000);

  // Also check after macOS/Windows wakes from sleep
  try {
    powerMonitor.on('resume', () => {
      setTimeout(() => runScheduledStatsSync('wake-12h'), 5000);
    });
  } catch (_e) {}
});

app.on('will-quit', () => {
  connector.lolalytics.saveNow();
  jungleClears.saveNow();
  chatPingWatcher.stop('stopped');
  globalShortcut.unregisterAll();
});
