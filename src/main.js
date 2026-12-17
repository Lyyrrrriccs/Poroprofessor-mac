const { app, BrowserWindow, globalShortcut, ipcMain, screen } = require('electron');
const path = require('path');
const { LcuConnector } = require('./lcu_connector');
const { AccountStore } = require('./account_store');

let overlayWindow = null;
let profileWindow = null;
let accountStore = null;
let isClickThrough = true;
let isVisible = true;
let currentDisplayIndex = 0;
let demoMode = process.env.DEMO_MODE === 'true' ? 'champSelect' : null;
let forcePostGameView = false;
let forceRoleStatsView = false;
let selectedPostGameId = null;
let cachedPostGame = null;
let cachedRoleStats = null;
let cachedRoleStatsTime = 0;
let isSyncingAllAccounts = false;
let hasSyncedOnLcuConnect = false;
let pollTick = 0;
const connector = new LcuConnector();

async function syncSingleAccount(account) {
  const riotApiKey = accountStore.getRiotApiKey();
  const freshProfile = await connector.fetchAccountProfile(account, riotApiKey);

  // Permanently merge fetched matches into local archive (never loses older seasons/years/months!)
  const { addedCount, allMatches } = accountStore.mergeMatches(account.id, freshProfile.matches || []);
  const mergedProfile = connector.buildAccountProfileSummary({
    ...freshProfile,
    matches: allMatches
  });

  accountStore.updateAccountMeta(account.id, {
    puuid: mergedProfile.puuid,
    rankText: mergedProfile.soloQueue?.rankText || 'Unranked',
    flexRankText: mergedProfile.flexQueue?.rankText || 'Unranked',
    profileIcon: mergedProfile.profileIcon,
    lastSyncedAt: Date.now()
  });
  accountStore.cacheProfile(account.id, mergedProfile);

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
  overlayWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  overlayWindow.moveTop();
}

function assertOverlayOnTop() {
  if (!overlayWindow) return;
  if (process.platform === 'darwin') {
    overlayWindow.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    });
  }
  overlayWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  overlayWindow.showInactive();
  overlayWindow.moveTop();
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
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // Ensure it floats above Fullscreen & Borderless games on macOS & Windows
  assertOverlayOnTop();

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

  profileWindow = new BrowserWindow({
    width: 1140,
    height: 760,
    minWidth: 900,
    minHeight: 620,
    title: 'PoroMac — Accounts, Stats & Match History',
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
  profileWindow.on('closed', () => {
    profileWindow = null;
  });
}

function toggleOverlayVisibility() {
  if (!overlayWindow) return;
  if (isVisible) {
    overlayWindow.hide();
    isVisible = false;
  } else {
    overlayWindow.showInactive();
    overlayWindow.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    });
    overlayWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    overlayWindow.moveTop();
    isVisible = true;
  }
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
    isClickThrough,
    demoMode
  });
}

async function pollLeagueState() {
  if (!overlayWindow || !isVisible) return;
  pollTick++;

  // Periodically re-assert Always-On-Top level so switching into LoL never hides the HUD
  if (pollTick % 2 === 1) {
    assertOverlayOnTop();
  }

  // If user enabled Demo Mode in UI, serve interactive demo data
  if (demoMode) {
    const data = connector.getDemoData(demoMode, pollTick);
    overlayWindow.webContents.send('league-state-update', {
      connected: true,
      demoMode,
      forcePostGameView,
      forceRoleStatsView,
      isClickThrough,
      ...data
    });
    return;
  }

  // If user explicitly opened Role Stats Overview, serve live LCU match history role distribution
  if (forceRoleStatsView) {
    try {
      const now = Date.now();
      if (!cachedRoleStats || now - cachedRoleStatsTime > 60000) {
        cachedRoleStats = await connector.getRoleStatsData(80);
        cachedRoleStatsTime = now;
      }
      overlayWindow.webContents.send('league-state-update', {
        connected: true,
        demoMode: null,
        forcePostGameView: false,
        forceRoleStatsView: true,
        isClickThrough,
        ...cachedRoleStats
      });
      return;
    } catch (err) {
      overlayWindow.webContents.send('league-state-update', {
        connected: false,
        demoMode: null,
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
    try {
      const postGameData = await getOrRefreshPostGame(selectedPostGameId);
      overlayWindow.webContents.send('league-state-update', {
        connected: true,
        demoMode: null,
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
        demoMode: null,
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
    overlayWindow.webContents.send('league-state-update', {
      connected: true,
      demoMode: null,
      forcePostGameView: false,
      isClickThrough,
      ...liveData
    });
    return;
  } catch (e) {
    // Port 2999 not responding yet or not in an active match
  }

  // 2. Check League Client (LCU) Gameflow Phase
  try {
    const phase = await connector.lcuRequest('/lol-gameflow/v1/gameflow-phase');

    // Auto-sync all saved accounts once the League Client connects!
    if (!hasSyncedOnLcuConnect) {
      hasSyncedOnLcuConnect = true;
      syncAllAccountsInBackground('lcu-connected').catch(() => {});
    }

    if (phase === 'ChampSelect') {
      cachedPostGame = null; // Invalidate cache for next match
      const champSelectData = await connector.getChampSelectData();
      overlayWindow.webContents.send('league-state-update', {
        connected: true,
        demoMode: null,
        forcePostGameView: false,
        isClickThrough,
        ...champSelectData
      });
      return;
    }

    // Automatic Post-Game Analysis right when a match finishes!
    if (phase === 'EndOfGame' || phase === 'PreEndOfGame' || phase === 'WaitingForStats') {
      // Also archive the freshly finished match for all saved accounts
      if (pollTick % 6 === 0) {
        syncAllAccountsInBackground('post-game').catch(() => {});
      }
      try {
        const postGameData = await getOrRefreshPostGame(selectedPostGameId);
        overlayWindow.webContents.send('league-state-update', {
          connected: true,
          demoMode: null,
          forcePostGameView: false,
          isClickThrough,
          ...postGameData
        });
        return;
      } catch (e) {
        // Stats still processing on Riot servers, fall through to waiting state
      }
    }

    // Fallback if LCU reports InProgress / GameStart while Port 2999 is still initializing (Loading Screen)
    if (phase === 'InProgress' || phase === 'GameStart') {
      cachedPostGame = null;
      const fallbackData = await connector.getLcuInProgressFallback();
      overlayWindow.webContents.send('league-state-update', {
        connected: true,
        demoMode: null,
        forcePostGameView: false,
        isClickThrough,
        ...fallbackData
      });
      return;
    }

    // Connected to League Client, e.g. Lobby / Matchmaking / None
    const currentSummoner = await connector.lcuRequest('/lol-summoner/v1/current-summoner').catch(() => null);
    overlayWindow.webContents.send('league-state-update', {
      connected: true,
      demoMode: null,
      forcePostGameView: false,
      isClickThrough,
      phase: phase || 'Lobby',
      summoner: currentSummoner
        ? `${currentSummoner.gameName || currentSummoner.displayName}#${currentSummoner.tagLine || ''}`
        : 'Connected'
    });
  } catch (err) {
    // Neither Live Game nor LCU running
    hasSyncedOnLcuConnect = false;
    overlayWindow.webContents.send('league-state-update', {
      connected: false,
      demoMode: null,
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

  const fresh = await connector.getPostGameAnalysis(gameId);
  cachedPostGame = fresh;
  selectedPostGameId = fresh.gameId;
  return fresh;
}

app.whenReady().then(() => {
  accountStore = new AccountStore(app.getPath('userData'));
  createOverlayWindow();

  // Global Hotkeys for macOS / Windows
  // Command+Shift+O -> Show / Hide Overlay
  globalShortcut.register('CommandOrControl+Shift+O', () => {
    toggleOverlayVisibility();
  });

  // Command+Shift+P -> Open / Focus Accounts & Stats Profile Window
  globalShortcut.register('CommandOrControl+Shift+P', () => {
    openProfileWindow();
  });

  // Command+Shift+L -> Lock / Unlock Click-Through Mode (so clicks pass into LoL)
  globalShortcut.register('CommandOrControl+Shift+L', () => {
    setClickThrough(!isClickThrough);
  });

  // Command+Shift+M -> Move overlay to next monitor (Multi-Monitor support)
  globalShortcut.register('CommandOrControl+Shift+M', () => {
    moveOverlayToDisplay(currentDisplayIndex + 1);
  });

  // IPC handlers from Renderer UI
  ipcMain.on('set-demo-mode', (_event, mode) => {
    demoMode = mode; // 'champSelect' | 'inGame' | 'postGame' | 'roleStats' | null
    if (mode !== null) {
      forcePostGameView = false;
      forceRoleStatsView = false;
    }
    pollLeagueState();
  });

  ipcMain.on('open-post-game', (_event, open) => {
    forcePostGameView = Boolean(open);
    if (forcePostGameView) {
      forceRoleStatsView = false;
      demoMode = null;
      cachedPostGame = null;
    }
    pollLeagueState();
  });

  ipcMain.on('open-role-stats', (_event, open) => {
    forceRoleStatsView = Boolean(open);
    if (forceRoleStatsView) {
      forcePostGameView = false;
      demoMode = null;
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

  ipcMain.on('open-profile-window', () => {
    openProfileWindow();
  });

  // Account Manager & Profile Stats IPC handlers
  ipcMain.handle('accounts-get-state', () => {
    return accountStore.getState();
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
      return { ok: false, error: 'League Client nicht gefunden. Öffne zuerst League of Legends.' };
    }
  });

  ipcMain.handle('accounts-fetch-profile', async (_event, { accountId, useDemo = false }) => {
    const state = accountStore.getState();
    const account = state.accounts.find((a) => a.id === accountId);

    if (useDemo) {
      return { ok: true, profile: connector.getDemoAccountProfile(account) };
    }

    if (!account) {
      return { ok: false, error: 'Kein Account ausgewählt.' };
    }

    try {
      const { profile, addedCount } = await syncSingleAccount(account);
      return { ok: true, profile, addedCount, state: accountStore.getState() };
    } catch (err) {
      const cached = accountStore.getCachedProfile(account.id);
      if (cached) {
        return {
          ok: true,
          fromCache: true,
          warning: `${err.message} — zeige dauerhaft gespeichertes Match-Archiv (${cached.matches?.length || 0} Spiele).`,
          profile: cached,
          state: accountStore.getState()
        };
      }
      return { ok: false, error: err.message };
    }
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

  ipcMain.on('quit-app', () => {
    app.quit();
  });

  // Start polling loop every 2 seconds
  setInterval(pollLeagueState, 2000);
  setTimeout(pollLeagueState, 600);

  // Automatically sync ALL saved accounts on app startup!
  setTimeout(() => {
    syncAllAccountsInBackground('startup').catch(() => {});
  }, 2000);
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});
