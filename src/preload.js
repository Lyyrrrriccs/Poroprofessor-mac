const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('poromac', {
  onLeagueStateUpdate: (callback) => {
    ipcRenderer.on('league-state-update', (_event, data) => callback(data));
  },
  onOverlayModeChanged: (callback) => {
    ipcRenderer.on('overlay-mode-changed', (_event, data) => callback(data));
  },
  setDemoMode: (mode) => {
    ipcRenderer.send('set-demo-mode', mode);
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
  onAccountsSyncUpdate: (callback) => {
    ipcRenderer.on('accounts-sync-update', (_event, data) => callback(data));
  },
  toggleClickThrough: () => {
    ipcRenderer.send('toggle-click-through');
  },
  setIgnoreMouseEvents: (ignore) => {
    ipcRenderer.send('set-ignore-mouse-events', ignore);
  },
  quitApp: () => {
    ipcRenderer.send('quit-app');
  }
});
