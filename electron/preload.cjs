const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__STUDYREADER_ELECTRON__', true);
contextBridge.exposeInMainWorld('__STUDYREADER_ELECTRON_API__', {
  pickDirectory: () => ipcRenderer.invoke('studyreader:pick-directory'),
  installWindowsUpdate: (payload) => ipcRenderer.invoke('studyreader:install-update', payload),
  onUpdateProgress: (cb) => {
    const listener = (_event, data) => cb(data);
    ipcRenderer.on('studyreader:update-progress', listener);
    return () => ipcRenderer.removeListener('studyreader:update-progress', listener);
  },
});
