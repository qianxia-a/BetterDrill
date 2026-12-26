const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('studyAi', {
  getSettings: () => ipcRenderer.invoke('ai:get-settings'),
  revealKey: () => ipcRenderer.invoke('ai:reveal-key'),
  saveSettings: settings => ipcRenderer.invoke('ai:save-settings', settings),
  checkConnection: () => ipcRenderer.invoke('ai:check-connection'),
  listModels: () => ipcRenderer.invoke('ai:list-models'),
  openProviderPage: (provider, page) => ipcRenderer.invoke('ai:open-provider-page', provider, page),
  run: request => ipcRenderer.invoke('ai:run', request),
  cancel: id => ipcRenderer.invoke('ai:cancel', id),
});
