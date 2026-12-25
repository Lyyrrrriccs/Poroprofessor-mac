const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('poromac', {
  onLeagueStateUpdate: (callback) => {
    ipcRenderer.on('league-state-update', (_event, data) => callback(data));
  },
  onOverlayModeChanged: (callback) => {
    ipcRenderer.on('overlay-mode-changed', (_event, data) => callback(data));
  },
  openPostGame: (open) => {
    ipcRenderer.send('open-post-game', open);
  },
  openRoleStats: (open) => {
    ipcRenderer.send('open-role-stats', open);
  },
  openProfileWindow: () => {
    ipcRenderer.send('open-profile-window');
  },
  openMetaWindow: (opts) => {
    ipcRenderer.send('open-meta-window', opts || null);
  },
  getMetaOverview: (payload) => ipcRenderer.invoke('meta-get-overview', payload || {}),
  getMetaChampion: (payload) => ipcRenderer.invoke('meta-get-champion', payload),
  setMetaElo: (eloTier) => ipcRenderer.invoke('meta-set-elo', eloTier),
  setMetaFilter: (payload) => ipcRenderer.invoke('meta-set-filter', payload || {}),
  refreshMetaAll: (payload) => ipcRenderer.invoke('meta-refresh-all', payload || {}),
  onLolalyticsSyncProgress: (callback) => {
    ipcRenderer.on('lolalytics-sync-progress', (_event, data) => callback(data));
  },
  onMetaSelectChampion: (callback) => {
    ipcRenderer.on('meta-select-champion', (_event, champName) => callback(champName));
  },
  onMetaSwitchView: (callback) => {
    ipcRenderer.on('meta-switch-view', (_event, viewName) => callback(viewName));
  },
  getCustomItemSets: () => ipcRenderer.invoke('item-sets-list'),
  saveCustomItemSet: (itemSet) => ipcRenderer.invoke('item-sets-save', itemSet),
  deleteCustomItemSet: (setId) => ipcRenderer.invoke('item-sets-delete', setId),
  exportItemSetToLcu: (itemSet) => ipcRenderer.invoke('item-sets-export-lcu', itemSet),
  getCustomRunePages: () => ipcRenderer.invoke('rune-pages-list'),
  saveCustomRunePage: (page) => ipcRenderer.invoke('rune-pages-save', page),
  deleteCustomRunePage: (pageId) => ipcRenderer.invoke('rune-pages-delete', pageId),
  openItemWrWindow: (payload) => ipcRenderer.send('open-item-wr-window', payload || {}),
  syncItemWrWindow: (payload) => ipcRenderer.send('sync-item-wr-window', payload || {}),
  onWrPopupSync: (callback) => {
    ipcRenderer.on('wr-popup-sync', (_event, data) => callback(data));
  },
  onWrPopupClosed: (callback) => {
    ipcRenderer.on('wr-popup-closed', () => callback());
  },
  addItemFromWrPopup: (itemId) => ipcRenderer.send('wr-popup-add-item', itemId),
  onMetaAddItemFromPopup: (callback) => {
    ipcRenderer.on('meta-add-item-from-popup', (_event, itemId) => callback(itemId));
  },
  selectPostGameMatch: (gameId) => {
    ipcRenderer.send('select-post-game-match', gameId);
  },
  downloadReplay: (gameId) => ipcRenderer.invoke('replay-download', gameId),
  watchReplay: (payload) => ipcRenderer.invoke('replay-watch', payload),
  controlReplay: (patch) => ipcRenderer.invoke('replay-control', patch),
  focusReplayCamera: (selectionName) => ipcRenderer.invoke('replay-focus-camera', selectionName),
  enableReplayApi: () => ipcRenderer.invoke('replay-enable-api'),
  // Accounts & Profile Window APIs
  getAccountsState: () => ipcRenderer.invoke('accounts-get-state'),
  addAccount: (payload) => ipcRenderer.invoke('accounts-add', payload),
  removeAccount: (accountId) => ipcRenderer.invoke('accounts-remove', accountId),
  selectAccount: (accountId) => ipcRenderer.invoke('accounts-select', accountId),
  importLcuAccount: () => ipcRenderer.invoke('accounts-import-lcu'),
  fetchAccountProfile: (payload) => ipcRenderer.invoke('accounts-fetch-profile', payload),
  syncAllAccounts: () => ipcRenderer.invoke('accounts-sync-all'),
  setRiotApiKey: (apiKey) => ipcRenderer.invoke('accounts-set-riot-key', apiKey),
  getMatchDetails: (payload) => ipcRenderer.invoke('match-get-details', payload),
  saveMatchStacks: (payload) => ipcRenderer.invoke('match-save-stacks', payload),
  saveUiPrefs: (patch) => ipcRenderer.invoke('accounts-save-ui-prefs', patch),
  getSettings: () => ipcRenderer.invoke('settings-get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings-save', patch),
  resetHudLayout: () => ipcRenderer.invoke('settings-reset-hud'),
  onSettingsUpdated: (callback) => {
    ipcRenderer.on('settings-updated', (_event, data) => callback(data));
  },
  openSettings: () => {
    ipcRenderer.send('open-settings');
  },
  onOpenSettingsModal: (callback) => {
    ipcRenderer.on('open-settings-modal', () => callback());
  },
  importRunes: (runePage) => ipcRenderer.invoke('lcu-import-runes', runePage),
  importSpells: (payload) => ipcRenderer.invoke('lcu-import-spells', payload),
  exportArchiveJson: () => ipcRenderer.invoke('archive-export-json'),
  exportMatchesCsv: (payload) => ipcRenderer.invoke('archive-export-csv', payload),
  importArchiveJson: () => ipcRenderer.invoke('archive-import-json'),
  checkForUpdates: () => ipcRenderer.invoke('app-check-updates'),
  openExternal: (url) => ipcRenderer.invoke('app-open-external', url),
  // On-demand AI Coach APIs (Gemini / OpenAI / Local Ollama)
  getAiConfig: () => ipcRenderer.invoke('ai-get-config'),
  setAiConfig: (patch) => ipcRenderer.invoke('ai-set-config', patch),
  runAiAnalysis: (payload) => ipcRenderer.invoke('ai-analyze', payload),
  onMatchDetailsHydrated: (callback) => {
    ipcRenderer.on('match-details-hydrated', (_event, data) => callback(data));
  },
  onAccountsSyncUpdate: (callback) => {
    ipcRenderer.on('accounts-sync-update', (_event, data) => callback(data));
  },
  toggleClickThrough: () => {
    ipcRenderer.send('toggle-click-through');
  },
  setIgnoreMouseEvents: (ignore) => {
    ipcRenderer.send('set-ignore-mouse-events', ignore);
  },
  refocusGameIfInGame: () => {
    ipcRenderer.send('refocus-game-if-ingame');
  },
  copyToClipboard: (text) => ipcRenderer.invoke('copy-to-clipboard', text),
  onEnemySpellPingDetected: (callback) => {
    ipcRenderer.on('enemy-spell-ping-detected', (_event, data) => callback(data));
  },
  openScreenRecordingSettings: () => ipcRenderer.invoke('open-screen-recording-settings'),
  openSecondScreen: () => ipcRenderer.send('open-second-screen'),
  toggleSecondScreen: () => ipcRenderer.send('toggle-second-screen'),
  moveSecondScreenNextDisplay: () => ipcRenderer.send('move-second-screen-next-display'),
  getDisplaysInfo: () => ipcRenderer.invoke('get-displays-info'),
  openSummonerPad: () => ipcRenderer.send('open-summoner-pad'),
  toggleSummonerPad: () => ipcRenderer.send('toggle-summoner-pad'),
  closeSummonerPad: () => ipcRenderer.send('close-summoner-pad'),
  getSummonerPadBounds: () => ipcRenderer.invoke('summoner-pad-get-bounds'),
  setSummonerPadBounds: (bounds) => ipcRenderer.send('summoner-pad-set-bounds', bounds),
  toggleSpellTimer: (payload) => ipcRenderer.send('toggle-spell-timer', payload),
  clearAllSpellTimers: () => ipcRenderer.send('clear-all-spell-timers'),
  getSpellTimers: () => ipcRenderer.invoke('get-spell-timers'),
  getJungleClears: (opts) => ipcRenderer.invoke('get-jungle-clears', opts),
  getChampionJungleClears: (champName) => ipcRenderer.invoke('get-champion-jungle-clears', champName),
  onSummonerTimersSync: (callback) => {
    ipcRenderer.on('summoner-timers-sync', (_event, data) => callback(data));
  },
  quitApp: () => {
    ipcRenderer.send('quit-app');
  }
});
