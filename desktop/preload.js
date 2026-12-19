// Safe bridge between the app page and Windows: only backup functions are exposed.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('easydeskNative', {
  writeBackup: (appId, json) => ipcRenderer.invoke('easydesk:writeBackup', appId, json),
  chooseBackupFolder: (appId) => ipcRenderer.invoke('easydesk:chooseFolder', appId),
  openBackupFolder: (appId) => ipcRenderer.invoke('easydesk:openFolder', appId),
  platform: process.platform
});
