const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("moosik", {
  apiBase: `http://127.0.0.1:${process.argv.find((arg) => arg.startsWith("--moosik-api-port="))?.split("=")[1] || 17890}`,
  platform: process.platform,
  isDesktop: true,
  isPackaged: process.argv.includes("--moosik-packaged=1"),
  openDataFolder: () => ipcRenderer.invoke("moosik:open-data-folder"),
  connectYtm: () => ipcRenderer.invoke("moosik:connect-ytm"),
  getMinimizeToTray: () => ipcRenderer.invoke("moosik:get-minimize-to-tray"),
  setMinimizeToTray: (enabled) => ipcRenderer.invoke("moosik:set-minimize-to-tray", enabled),
  getPlayerState: () => ipcRenderer.invoke("moosik:get-player-state"),
  savePlayerState: (state) => ipcRenderer.invoke("moosik:save-player-state", state),
  minimizeWindow: () => ipcRenderer.send("moosik:window-minimize"),
  closeWindow: () => ipcRenderer.send("moosik:window-close"),
  toggleMaximizeWindow: () => ipcRenderer.invoke("moosik:window-toggle-maximize"),
  isWindowMaximized: () => ipcRenderer.invoke("moosik:window-is-maximized"),
  onWindowMaximized: (callback) => {
    const handler = (_event, isMaximized) => callback(isMaximized);
    ipcRenderer.on("moosik:window-maximized", handler);
    return () => ipcRenderer.removeListener("moosik:window-maximized", handler);
  },
  openRelease: (url) => ipcRenderer.invoke("moosik:open-release", url),
  getPendingUpdate: () => ipcRenderer.invoke("moosik:get-pending-update"),
  downloadUpdate: () => ipcRenderer.invoke("moosik:download-update"),
  installUpdate: () => ipcRenderer.invoke("moosik:install-update"),
  checkForUpdates: () => ipcRenderer.invoke("moosik:check-for-updates"),
  onUpdateAvailable: (callback) => {
    const handler = (_event, info) => callback(info);
    ipcRenderer.on("moosik:update-available", handler);
    return () => ipcRenderer.removeListener("moosik:update-available", handler);
  },
});
