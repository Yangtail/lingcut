const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('lingcutDesktop', {
  isDesktop: true,
  pickMedia: () => ipcRenderer.invoke('media:pick'),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  showInFolder: (filePath) => ipcRenderer.invoke('path:reveal', filePath),
  openPath: (filePath) => ipcRenderer.invoke('path:open', filePath),
});
