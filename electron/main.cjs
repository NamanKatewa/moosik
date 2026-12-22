const { app, BrowserWindow, shell, Tray, Menu, nativeImage, session, dialog, screen } = require("electron");
const { autoUpdater } = require("electron-updater");
const { spawn, spawnSync } = require("node:child_process");
const { createServer } = require("node:net");
const https = require("node:https");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");

const APP_NAME = "moosik";
const BACKEND_BASE_PORT = 17890;
const FRONTEND_BASE_PORT = 17990;
let backendProcess;
let frontendProcess;
let mainWindow;
let miniWindow = null;
let miniBoundsSaveTimer = null;
let miniHoverTimer = null;
let miniPrewarmTimer = null;
let miniLastHovered = false;

function startMiniHoverWatch() {
  if (miniHoverTimer) return;
  miniLastHovered = false;
  miniHoverTimer = setInterval(() => {
    if (!miniWindow || miniWindow.isDestroyed() || !miniWindow.isVisible()) {
      stopMiniHoverWatch();
      return;
    }
    try {
      const pt = screen.getCursorScreenPoint();
      const b = miniWindow.getBounds();
      const hovered = pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height;
      if (hovered !== miniLastHovered) {
        miniLastHovered = hovered;
        miniWindow.webContents.send("moosik:mini-message", { type: "hover", hovered });
      }
    } catch {}
  }, 50);
}

function stopMiniHoverWatch() {
  if (miniHoverTimer) {
    clearInterval(miniHoverTimer);
    miniHoverTimer = null;
  }
  if (miniLastHovered && miniWindow && !miniWindow.isDestroyed()) {
    miniLastHovered = false;
    try {
      miniWindow.webContents.send("moosik:mini-message", { type: "hover", hovered: false });
    } catch {}
  }
}

// Use a content-sized square and explicitly disable native frame/shadow sizing
// surprises on Windows. Persist the actual outer bounds reported by Electron.
const MINI_SIZE = 360;
const MINI_WIDTH = MINI_SIZE;
const MINI_HEIGHT = MINI_SIZE;

function miniBoundsFile() {
  return path.join(app.getPath("userData"), "mini-widget.json");
}

function readMiniBounds() {
  try {
    const saved = JSON.parse(fs.readFileSync(miniBoundsFile(), "utf8"));
    if (!Number.isFinite(saved?.x) || !Number.isFinite(saved?.y)) return null;
    const display = screen.getDisplayMatching({
      x: saved.x,
      y: saved.y,
      width: MINI_WIDTH,
      height: MINI_HEIGHT,
    });
    const area = display?.workArea;
    if (!area) return { x: saved.x, y: saved.y };
    return {
      x: Math.max(area.x, Math.min(saved.x, area.x + area.width - MINI_WIDTH)),
      y: Math.max(area.y, Math.min(saved.y, area.y + area.height - MINI_HEIGHT)),
    };
  } catch {
    return null;
  }
}

function writeMiniBounds(win) {
  try {
    if (!win || win.isDestroyed()) return;
    const { x, y } = win.getBounds();
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    fs.writeFileSync(miniBoundsFile(), JSON.stringify({ x, y }), "utf8");
  } catch {}
}

function scheduleMiniBoundsSave(win) {
  if (miniBoundsSaveTimer) clearTimeout(miniBoundsSaveTimer);
  miniBoundsSaveTimer = setTimeout(() => {
    miniBoundsSaveTimer = null;
    writeMiniBounds(win);
  }, 400);
}
let tray;
let quitting = false;
let minimizeToTray = true;
let apiPort;
let webPort;
let updaterTimer = null;
let pendingUpdate = null;
let installingUpdate = false;

app.setName(APP_NAME);
app.setAppUserModelId("com.moosik.desktop");
Menu.setApplicationMenu(null);
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

function resourcePath(...parts) {
  return app.isPackaged
    ? path.join(process.resourcesPath, ...parts)
    : path.join(__dirname, "..", ...parts);
}

function reservePort(start) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(start, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function waitFor(url, child, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const poll = () => {
      if (child.exitCode !== null) return reject(new Error(`${path.basename(child.spawnfile)} exited (${child.exitCode})`));
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) return resolve();
        retry();
      });
      req.setTimeout(1000, () => req.destroy());
      req.on("error", retry);
      function retry() {
        if (Date.now() - started > timeoutMs) return reject(new Error(`Timed out waiting for ${url}`));
        setTimeout(poll, 300);
      }
    };
    poll();
  });
}

function startServices() {
  const packaged = app.isPackaged;
  const backendDir = resourcePath("backend");
  const executable = process.platform === "win32" ? "moosik-backend.exe" : "moosik-backend";
  const backendBin = path.join(backendDir, "moosik-backend", executable);
  const frontendDir = resourcePath("frontend");
  const serverJs = path.join(frontendDir, "server.js");
  const dataDir = app.getPath("userData");
  const env = {
    ...process.env,
    MOOSIK_DATA_DIR: dataDir,
    MOOSIK_PORT: String(apiPort),
    MOOSIK_FRONTEND_URL: `http://127.0.0.1:${webPort}`,
    HOSTNAME: "127.0.0.1",
    PORT: String(webPort),
    NEXT_TELEMETRY_DISABLED: "1",
    MOOSIK_PACKAGED: packaged ? "1" : "0",
    // yt-dlp needs a JavaScript runtime to solve YouTube signature/n challenges.
    // The Electron binary doubles as Node when ELECTRON_RUN_AS_NODE=1.
    MOOSIK_JS_RUNTIME: process.execPath,
    ELECTRON_RUN_AS_NODE: "1",
  };

  if (packaged) {
    const logDir = path.join(dataDir, "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const backendLogFd = fs.openSync(path.join(logDir, "backend.log"), "a");
    backendProcess = spawn(backendBin, ["--host", "127.0.0.1", "--port", String(apiPort)], {
      cwd: backendDir, env, stdio: ["ignore", backendLogFd, backendLogFd], windowsHide: true,
    });
    frontendProcess = spawn(process.execPath, [serverJs], {
      cwd: frontendDir, env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: "ignore", windowsHide: true,
    });
  } else {
    const root = path.resolve(__dirname, "..");
    const python = process.platform === "win32" ? path.join(root, "backend", ".venv", "Scripts", "python.exe") : path.join(root, "backend", ".venv", "bin", "python");
    const nextBin = path.join(root, "frontend", "node_modules", "next", "dist", "bin", "next");
    backendProcess = spawn(fs.existsSync(python) ? python : "python", ["pyinstaller_entry.py", "--host", "127.0.0.1", "--port", String(apiPort)], {
      cwd: path.join(root, "backend"), env: { ...env, PYTHONPATH: path.join(root, "backend") }, stdio: "ignore", windowsHide: true,
    });
    frontendProcess = spawn(process.execPath, [nextBin, "start", "-p", String(webPort)], {
      cwd: path.join(root, "frontend"), env, stdio: "ignore", windowsHide: true,
    });
  }
  backendProcess.once("error", (error) => showStartupError(`Could not start backend: ${error.message}`));
  frontendProcess.once("error", (error) => showStartupError(`Could not start app interface: ${error.message}`));
  for (const child of [backendProcess, frontendProcess]) {
    child.once("exit", (code, signal) => {
      if (quitting) return;
      showStartupError(`A moosik service stopped unexpectedly (${signal || `exit ${code ?? 1}`}).`);
    });
  }
}

async function showStartupError(message) {
  await dialog.showMessageBox({ type: "error", title: "moosik could not start", message });
  app.quit();
}

function stopServices() {
  for (const child of [frontendProcess, backendProcess]) {
    if (!child || child.exitCode !== null) continue;
    if (process.platform === "win32") {
      // Kill the whole tree so the installer can replace locked files on quit.
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } else {
      try { process.kill(-child.pid, "SIGTERM"); } catch { child.kill("SIGTERM"); }
    }
  }
}

const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

function appendUpdaterLog(level, message) {
  const line = `${new Date().toISOString()} [${level}] ${message}\n`;
  try {
    const file = path.join(app.getPath("userData"), "updater.log");
    try {
      if (fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, `${file}.1`);
    } catch {}
    fs.appendFileSync(file, line, "utf8");
  } catch {}
}

function summarizeError(error) {
  const text = String(error?.message || error || "unknown error");
  return text.split("\n")[0].replace(/\s+/g, " ").trim().slice(0, 500);
}

function createUpdaterLogger() {
  // electron-updater sometimes logs whole HTTP responses; keep the log to one compact line per event.
  const flatten = (message) => String(message).replace(/\s+/g, " ").trim().slice(0, 500);
  return {
    info: (message) => appendUpdaterLog("info", flatten(message)),
    warn: (message) => appendUpdaterLog("warn", flatten(message)),
    error: (message) => appendUpdaterLog("error", flatten(message)),
    debug: (message) => appendUpdaterLog("debug", flatten(message)),
  };
}

function applyUpdateFeedOverride() {
  const file = path.join(app.getPath("userData"), "update-feed.json");
  if (!fs.existsSync(file)) return false;
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  const url = typeof config?.url === "string" ? config.url.trim() : "";
  if (!/^https?:\/\//i.test(url)) throw new Error("update-feed.json must contain an http(s) \"url\"");
  autoUpdater.setFeedURL({ provider: "generic", url, channel: "latest" });
  appendUpdaterLog("info", `using local update feed ${url}`);
  return true;
}

function checkForUpdates() {
  autoUpdater.checkForUpdates().catch((error) => {
    appendUpdaterLog("error", `update check failed: ${summarizeError(error)}`);
  });
}

function canAutoInstallUpdate() {
  return process.platform === "win32" || (process.platform === "linux" && Boolean(process.env.APPIMAGE));
}

function emitUpdateStatus() {
  if (mainWindow && !mainWindow.isDestroyed() && pendingUpdate) {
    mainWindow.webContents.send("moosik:update-available", pendingUpdate);
  }
}

function startUpdater() {
  autoUpdater.logger = createUpdaterLogger();
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.disableWebInstaller = true;

  autoUpdater.on("checking-for-update", () => appendUpdaterLog("info", "checking for updates"));
  autoUpdater.on("update-available", (info) => {
    const version = info?.version || "latest";
    const autoInstall = canAutoInstallUpdate();
    appendUpdaterLog("info", `update available: ${version} (canAutoInstall=${autoInstall})`);
    pendingUpdate = {
      status: "available",
      version,
      canAutoInstall: autoInstall,
      percent: 0,
      transferred: 0,
      total: 0,
      url: "https://github.com/NamanKatewa/moosik/releases/latest",
      kind: autoInstall
        ? "Download and install inside moosik."
        : "Because moosik is a free, unsigned app, it cannot auto-update on this OS. Download and install the latest version manually.",
    };
    emitUpdateStatus();
  });
  autoUpdater.on("download-progress", (progress) => {
    if (!pendingUpdate) return;
    pendingUpdate = {
      ...pendingUpdate,
      status: "downloading",
      percent: Math.round(progress?.percent || 0),
      transferred: Number(progress?.transferred || 0),
      total: Number(progress?.total || 0),
    };
    emitUpdateStatus();
  });
  autoUpdater.on("update-downloaded", (info) => {
    const version = info?.version || pendingUpdate?.version || "latest";
    appendUpdaterLog("info", `update downloaded: ${version}`);
    pendingUpdate = {
      ...(pendingUpdate || {}),
      status: "downloaded",
      version,
      canAutoInstall: true,
      percent: 100,
      url: "https://github.com/NamanKatewa/moosik/releases/latest",
      kind: "Ready to install. Restart moosik to apply the update.",
    };
    emitUpdateStatus();
  });
  autoUpdater.on("update-not-available", (info) => {
    pendingUpdate = null;
    appendUpdaterLog("info", `up to date (${info?.version || app.getVersion()})`);
  });
  autoUpdater.on("error", (error) => {
    const msg = summarizeError(error);
    appendUpdaterLog("error", `updater error: ${msg}`);
    if (pendingUpdate && pendingUpdate.status === "downloading") {
      pendingUpdate = { ...pendingUpdate, status: "error", error: msg };
      emitUpdateStatus();
    }
  });

  try {
    applyUpdateFeedOverride();
  } catch (error) {
    appendUpdaterLog("error", `ignoring update feed override: ${error.message}`);
  }

  // Give the app a moment to finish booting before the first check, then poll every 6 hours.
  setTimeout(checkForUpdates, 8000);
  updaterTimer = setInterval(checkForUpdates, UPDATE_CHECK_INTERVAL_MS);
}

function makeWindow() {
  mainWindow = new BrowserWindow({
    width: 1420, height: 920, minWidth: 1000, minHeight: 680,
    backgroundColor: "#030303", show: false,
    title: "moosik",
    icon: resourcePath(process.platform === "win32" ? "moosik.ico" : "moosik.png"),
    autoHideMenuBar: true,
    frame: process.platform === "darwin",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    thickFrame: process.platform === "win32",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      backgroundThrottling: false,
      additionalArguments: [
        `--moosik-api-port=${apiPort}`,
        `--moosik-packaged=${app.isPackaged ? "1" : "0"}`,
      ],
    },
  });
  mainWindow.on("maximize", () => mainWindow?.webContents.send("moosik:window-maximized", true));
  mainWindow.on("unmaximize", () => mainWindow?.webContents.send("moosik:window-maximized", false));
  mainWindow.setMenuBarVisibility(false);
  mainWindow.once("ready-to-show", () => {
    mainWindow.maximize();
    mainWindow.show();
    // Pre-warm the hidden PiP window after startup settles so the first open is instant.
    if (miniPrewarmTimer) clearTimeout(miniPrewarmTimer);
    miniPrewarmTimer = setTimeout(() => {
      miniPrewarmTimer = null;
      if (!quitting && mainWindow && !mainWindow.isDestroyed() && (!miniWindow || miniWindow.isDestroyed())) {
        openMiniWidget({ show: false });
      }
    }, 2500);
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.loadURL(`http://127.0.0.1:${webPort}`);
  mainWindow.on("close", (event) => {
    if (quitting) return;
    if (minimizeToTray && tray) {
      event.preventDefault();
      mainWindow.hide();
      openMiniWidget();
    } else {
      quitting = true;
      app.quit();
    }
  });
  if (app.isPackaged) {
    const supportsInPlaceUpdate = process.platform === "win32" || (process.platform === "linux" && Boolean(process.env.APPIMAGE));
    if (supportsInPlaceUpdate) {
      startUpdater();
    } else {
      checkManualUpdate();
    }
  }
}

function checkManualUpdate() {
  const request = https.get("https://api.github.com/repos/NamanKatewa/moosik/releases/latest", {
    headers: { "User-Agent": "moosik-desktop" },
  }, (response) => {
    let body = "";
    response.setEncoding("utf8");
    response.on("data", (chunk) => { body += chunk; });
    response.on("end", () => {
      try {
        const release = JSON.parse(body);
        const latest = String(release.tag_name || "").replace(/^v/, "");
        if (!latest || latest === app.getVersion()) return;
        const extension = process.platform === "darwin" ? ".dmg" : ".deb";
        const asset = (release.assets || []).find((item) => item.name.toLowerCase().endsWith(extension));
        mainWindow?.webContents.send("moosik:update-available", {
          version: latest,
          url: asset?.browser_download_url || release.html_url,
          kind: process.platform === "darwin" ? "Download the new disk image" : "Download the new Debian package",
        });
      } catch {}
    });
  });
  request.setTimeout(5000, () => request.destroy());
  request.on("error", () => {});
}

async function connectYtm() {
  const partition = "persist:ytm-login";
  const authSession = session.fromPartition(partition);
  const loginWindow = new BrowserWindow({
    width: 1040, height: 760, parent: mainWindow, modal: false,
    title: "Connect YouTube Music",
    webPreferences: { partition, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  await loginWindow.loadURL("https://music.youtube.com");
  return new Promise((resolve) => {
    let done = false;
    let capturing = false;
    let captureTimer = null;
    const finish = async (result) => {
      if (done) return;
      done = true;
      if (captureTimer) clearTimeout(captureTimer);
      if (!loginWindow.isDestroyed()) loginWindow.close();
      resolve(result);
    };
    const capture = async (force = false) => {
      if (done || capturing) return;
      if (!force && !loginWindow.isDestroyed()) {
        const currentUrl = loginWindow.webContents.getURL() || "";
        if (!currentUrl.startsWith("https://music.youtube.com")) return;
      }
      const cookies = await authSession.cookies.get({ url: "https://music.youtube.com" });
      if (!cookies.some((cookie) => cookie.name === "__Secure-3PAPISID" || cookie.name === "SAPISID")) return;
      capturing = true;
      try {
        const response = await fetch(`http://127.0.0.1:${apiPort}/api/auth/ytm/electron-session`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cookies: cookies.map(({ domain, name, value }) => ({ domain, name, value })) }),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.detail || "Could not verify the YouTube Music session.");
        finish({ success: true, message: payload.message });
      } catch (_error) {
        capturing = false;
      }
    };
    const scheduleCapture = () => {
      if (done) return;
      if (captureTimer) clearTimeout(captureTimer);
      captureTimer = setTimeout(() => { capture(false); }, 600);
    };
    authSession.on("changed", (_event, cookie, _cause, removed) => {
      if (!removed && cookie.domain.includes("youtube.com")) scheduleCapture();
    });
    loginWindow.webContents.on("did-navigate", () => scheduleCapture());
    loginWindow.on("closed", async () => {
      if (done) return;
      await capture(true);
      if (!done) finish({ success: false, message: "Sign-in window closed." });
    });
  });
}

function showMainWindow() {
  if (miniWindow && !miniWindow.isDestroyed() && miniWindow.isVisible()) {
    writeMiniBounds(miniWindow);
    miniWindow.hide();
    notifyMiniClosed();
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
}

app.on("second-instance", showMainWindow);
app.whenReady().then(async () => {
  if (!gotLock) return;
  try {
    const desktopSettings = path.join(app.getPath("userData"), "desktop.json");
    try { minimizeToTray = JSON.parse(fs.readFileSync(desktopSettings, "utf8")).minimizeToTray !== false; } catch {}
    if (app.isPackaged) {
      apiPort = await reservePort(BACKEND_BASE_PORT);
      webPort = await reservePort(FRONTEND_BASE_PORT);
      startServices();
    } else {
      apiPort = Number(process.env.MOOSIK_PORT || 8000);
      webPort = Number(process.env.MOOSIK_FRONTEND_PORT || 3000);
    }
    await waitFor(`http://127.0.0.1:${apiPort}/health`, backendProcess || { exitCode: null });
    await waitFor(`http://127.0.0.1:${webPort}/`, frontendProcess || { exitCode: null });
    makeWindow();
    let iconPath = resourcePath(process.platform === "win32" ? "moosik.ico" : "moosik.png");
    if (!fs.existsSync(iconPath)) iconPath = resourcePath("moosik.ico");
    const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
    tray = new Tray(icon);
    tray.setToolTip("moosik");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Open moosik", click: showMainWindow },
      { type: "separator" },
      { label: "Quit", click: () => { quitting = true; app.quit(); } },
    ]));
    tray.on("double-click", showMainWindow);
  } catch (error) { showStartupError(error.message); }
});

app.on("before-quit", () => {
  quitting = true;
  if (updaterTimer) { clearInterval(updaterTimer); updaterTimer = null; }
  appendUpdaterLog("info", "quitting; stopping services");
  stopServices();
});
app.on("window-all-closed", () => { if (process.platform !== "darwin" && !tray) app.quit(); });
app.on("activate", showMainWindow);

const { ipcMain } = require("electron");
ipcMain.handle("moosik:open-data-folder", () => shell.openPath(app.getPath("userData")));
ipcMain.handle("moosik:connect-ytm", connectYtm);
function notifyMiniClosed() {
  try { mainWindow?.webContents.send("moosik:mini-widget-closed"); } catch {}
}

function openMiniWidget({ show = true } = {}) {
  // Reuse a single window so reopening is instant and never races creation/teardown.
  if (miniWindow && !miniWindow.isDestroyed()) {
    if (!show) return true;
    if (!miniWindow.isVisible()) {
      miniWindow.show();
    }
    miniWindow.focus();
    startMiniHoverWatch();
    miniWindow.webContents.send("moosik:mini-message", { type: "visibility", visible: true });
    miniWindow.webContents.send("moosik:mini-message", { type: "request-snapshot" });
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("moosik:mini-message", { type: "mini-visibility", visible: true });
    }
    return true;
  }

  const savedBounds = readMiniBounds();
  miniWindow = new BrowserWindow({
    width: MINI_WIDTH,
    height: MINI_HEIGHT,
    useContentSize: true,
    minWidth: MINI_SIZE,
    maxWidth: MINI_SIZE,
    minHeight: MINI_SIZE,
    maxHeight: MINI_SIZE,
    ...(savedBounds || {}),
    show,
    frame: false,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    backgroundColor: "#0A0B10",
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      additionalArguments: [
        `--moosik-api-port=${apiPort}`,
        `--moosik-packaged=${app.isPackaged ? "1" : "0"}`,
      ],
    },
  });
  const win = miniWindow;
  win.setAspectRatio(1);
  win.loadURL(`http://127.0.0.1:${webPort}/mini`);
  if (show) {
    startMiniHoverWatch();
  } else {
    win.webContents.once("did-finish-load", () => {
      if (!win.isDestroyed() && !win.isVisible()) {
        try {
          win.webContents.send("moosik:mini-message", { type: "visibility", visible: false });
        } catch {}
      }
    });
  }
  win.on("move", () => scheduleMiniBoundsSave(win));
  win.on("resize", () => scheduleMiniBoundsSave(win));
  win.on("hide", () => {
    writeMiniBounds(win);
    stopMiniHoverWatch();
    try {
      win.webContents.send("moosik:mini-message", { type: "visibility", visible: false });
    } catch {}
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("moosik:mini-message", { type: "mini-visibility", visible: false });
    }
  });
  win.on("show", () => {
    // Reassert the square after native window restore/display changes.
    if (!win.isDestroyed()) win.setSize(MINI_SIZE, MINI_SIZE, false);
    startMiniHoverWatch();
    try {
      win.webContents.send("moosik:mini-message", { type: "visibility", visible: true });
    } catch {}
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("moosik:mini-message", { type: "mini-visibility", visible: true });
    }
  });
  // The widget's X and the PiP button both hide instead of destroying it.
  win.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    if (miniBoundsSaveTimer) {
      clearTimeout(miniBoundsSaveTimer);
      miniBoundsSaveTimer = null;
    }
    writeMiniBounds(win);
    win.hide();
    notifyMiniClosed();
  });
  win.on("closed", () => {
    stopMiniHoverWatch();
    miniWindow = null;
  });
  return true;
}

ipcMain.handle("moosik:toggle-mini-widget", () => {
  if (miniWindow && !miniWindow.isDestroyed() && miniWindow.isVisible()) {
    writeMiniBounds(miniWindow);
    miniWindow.hide();
    notifyMiniClosed();
    return false;
  }
  return openMiniWidget();
});
ipcMain.on("moosik:mini-message", (event, message) => {
  const senderIsMini = miniWindow && event.sender === miniWindow.webContents;
  const target = senderIsMini ? mainWindow : miniWindow;
  if (target && !target.isDestroyed() && message && typeof message === "object") {
    target.webContents.send("moosik:mini-message", message);
  }
});
ipcMain.on("moosik:mini-request-snapshot", (event) => {
  if (miniWindow && event.sender === miniWindow.webContents && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("moosik:mini-message", { type: "request-snapshot" });
    try {
      const pt = screen.getCursorScreenPoint();
      const b = miniWindow.getBounds();
      const hovered = pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height;
      miniLastHovered = hovered;
      miniWindow.webContents.send("moosik:mini-message", { type: "hover", hovered });
      miniWindow.webContents.send("moosik:mini-message", { type: "visibility", visible: miniWindow.isVisible() });
    } catch {}
    mainWindow.webContents.send("moosik:mini-message", { type: "mini-visibility", visible: miniWindow.isVisible() });
  }
});
ipcMain.handle("moosik:get-minimize-to-tray", () => minimizeToTray);
ipcMain.handle("moosik:get-player-state", () => {
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), "player-state.json"), "utf8"));
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : null;
  } catch {
    return null;
  }
});
ipcMain.handle("moosik:save-player-state", (_event, state) => {
  if (!state || typeof state !== "object" || Array.isArray(state)) throw new Error("Invalid player state");
  const serialized = JSON.stringify(state);
  if (serialized.length > 5 * 1024 * 1024) throw new Error("Player state is too large");
  const target = path.join(app.getPath("userData"), "player-state.json");
  const temporary = `${target}.tmp`;
  fs.writeFileSync(temporary, serialized, "utf8");
  try {
    fs.renameSync(temporary, target);
  } catch (error) {
    fs.rmSync(target, { force: true });
    fs.renameSync(temporary, target);
  }
  return true;
});
ipcMain.handle("moosik:set-minimize-to-tray", (_event, enabled) => {
  minimizeToTray = enabled === true;
  const settingsFile = path.join(app.getPath("userData"), "desktop.json");
  fs.writeFileSync(settingsFile, JSON.stringify({ minimizeToTray }, null, 2), "utf8");
  return minimizeToTray;
});
ipcMain.on("moosik:window-minimize", () => mainWindow?.minimize());
ipcMain.on("moosik:window-close", () => mainWindow?.close());
ipcMain.handle("moosik:window-toggle-maximize", () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
  return mainWindow.isMaximized();
});
ipcMain.handle("moosik:window-is-maximized", () => mainWindow?.isMaximized() ?? false);
ipcMain.handle("moosik:open-release", (_event, url) => {
  if (typeof url === "string" && url.startsWith("https://github.com/NamanKatewa/moosik/releases/")) return shell.openExternal(url);
});
ipcMain.handle("moosik:get-pending-update", () => pendingUpdate);
ipcMain.handle("moosik:download-update", async () => {
  if (!canAutoInstallUpdate()) {
    return { started: false, reason: "Manual install required on this OS." };
  }
  if (!pendingUpdate) {
    await autoUpdater.checkForUpdates();
  }
  if (!pendingUpdate) {
    return { started: false, reason: "No update available." };
  }
  if (pendingUpdate.status === "downloaded") {
    return { started: true, downloaded: true };
  }
  pendingUpdate = { ...pendingUpdate, status: "downloading", percent: pendingUpdate.percent || 0 };
  emitUpdateStatus();
  autoUpdater.downloadUpdate().catch((error) => {
    const msg = summarizeError(error);
    appendUpdaterLog("error", `download failed: ${msg}`);
    if (pendingUpdate) {
      pendingUpdate = { ...pendingUpdate, status: "error", error: msg };
      emitUpdateStatus();
    }
  });
  return { started: true };
});
ipcMain.handle("moosik:install-update", () => {
  if (installingUpdate) return false;
  installingUpdate = true;
  quitting = true;
  if (updaterTimer) { clearInterval(updaterTimer); updaterTimer = null; }
  appendUpdaterLog("info", "installing downloaded update and restarting");
  autoUpdater.quitAndInstall(false, true);
  return true;
});
ipcMain.handle("moosik:check-for-updates", async () => {
  const currentVersion = app.getVersion();
  if (!app.isPackaged) {
    return { available: false, currentVersion, message: `Running in development mode (v${currentVersion}).` };
  }
  try {
    const result = await autoUpdater.checkForUpdates();
    const nextVersion = result?.updateInfo?.version;
    if (nextVersion && nextVersion !== currentVersion && pendingUpdate) {
      return { available: true, currentVersion, ...pendingUpdate };
    }
    return { available: false, currentVersion, message: `You are up to date (v${currentVersion}).` };
  } catch (error) {
    return { available: false, currentVersion, error: summarizeError(error) };
  }
});
