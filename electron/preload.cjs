const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__STUDYREADER_ELECTRON__', true);
contextBridge.exposeInMainWorld('__STUDYREADER_ELECTRON_API__', {
  pickDirectory: () => ipcRenderer.invoke('studyreader:pick-directory'),
});
