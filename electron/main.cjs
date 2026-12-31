const { app, BrowserWindow, dialog, ipcMain, session, shell } = require('electron');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const PORT = Number(process.env.PORT || 3456);
const APP_URL = `http://127.0.0.1:${PORT}`;
const APP_USER_MODEL_ID = 'com.philosophique.reader';

// Keep Windows taskbar pin identity strictly matched with NSIS shortcut AppUserModelID
if (process.platform === 'win32') {
  app.setAppUserModelId(APP_USER_MODEL_ID);
}

let mainWindow = null;
let serverProc = null;

function killBackendServer() {
  if (!serverProc || serverProc.exitCode !== null) return;
  try {
    serverProc.kill();
  } catch {
    // ignore
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function isServerUp(timeoutMs = 800) {
  return new Promise((resolve) => {
    const req = http.get(`${APP_URL}/api/info`, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function ensureBackendServer() {
  if (await isServerUp()) return { ok: true };

  const projectRoot = path.resolve(__dirname, '..');
  const bundledServer = path.join(projectRoot, 'dist-server', 'index.cjs');
  const fs = require('fs');
  let spawnErr = null;
  let exitInfo = null;
  let logPath = null;

  if (app.isPackaged || fs.existsSync(bundledServer)) {
    const userDataDir = path.join(app.getPath('userData'), 'philosophique-data');
    try {
      fs.mkdirSync(userDataDir, { recursive: true });
    } catch {
      // ignore
    }
    logPath = path.join(userDataDir, 'server.log');
    let logFd = 'ignore';
    try {
      logFd = fs.openSync(logPath, 'w');
    } catch {
      logFd = 'ignore';
    }
    const distDir = path.join(projectRoot, 'dist');
    serverProc = spawn(process.execPath, [bundledServer], {
      cwd: userDataDir,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        PORT: String(PORT),
        STUDYREADER_DATA_DIR: userDataDir,
        STUDYREADER_DIST_DIR: distDir,
      },
      stdio: ['ignore', logFd, logFd],
      windowsHide: true,
    });
    serverProc.on('error', (err) => {
      spawnErr = err ? String(err.message || err) : 'unknown spawn error';
    });
    serverProc.on('exit', (code, signal) => {
      exitInfo = `code=${code}, signal=${signal}`;
    });
  } else {
    const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    serverProc = spawn(npxCmd, ['tsx', 'server/index.ts'], {
      cwd: projectRoot,
      env: { ...process.env, PORT: String(PORT) },
      stdio: 'ignore',
      windowsHide: true,
    });
    serverProc.on('error', (err) => {
      spawnErr = err ? String(err.message || err) : 'unknown spawn error';
    });
    serverProc.on('exit', (code, signal) => {
      exitInfo = `code=${code}, signal=${signal}`;
    });
  }

  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (spawnErr || exitInfo) break;
    if (await isServerUp(600)) return { ok: true };
    await new Promise((r) => setTimeout(r, 300));
  }

  let logTail = '';
  if (logPath && fs.existsSync(logPath)) {
    try {
      logTail = fs.readFileSync(logPath, 'utf8').slice(-800);
    } catch {
      // ignore
    }
  }
  return {
    ok: false,
    error: [
      `本地服务未能启动 (http://127.0.0.1:${PORT})`,
      spawnErr ? `Spawn 错误: ${spawnErr}` : '',
      exitInfo ? `进程提前退出: ${exitInfo}` : '',
      `服务入口: ${bundledServer}`,
      logTail ? `\n日志:\n${logTail}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

function getCleanChromeUserAgent() {
  const base = app.userAgentFallback || '';
  return base
    .replace(/\s*Electron\/[\d.]+/g, '')
    .replace(/\s*study-reader\/[\d.]+/g, '')
    .trim();
}

function configureGoogleAiSession() {
  const aiSession = session.fromPartition('persist:google-ai');
  const cleanUa = getCleanChromeUserAgent();
  if (cleanUa) {
    aiSession.setUserAgent(cleanUa);
  }

  // Ensure Google/AI webview requests use a clean Chrome UA header
  aiSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };
    if (cleanUa) headers['User-Agent'] = cleanUa;
    callback({ requestHeaders: headers });
  });
}

async function createWindow() {
  const backend = await ensureBackendServer();
  if (!backend.ok) {
    dialog.showErrorBox('philosophique 启动失败', backend.error || '未知错误');
    app.quit();
    return;
  }
  configureGoogleAiSession();

  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    title: 'philosophique',
    icon: path.join(__dirname, '..', 'public', 'icon.png'),
    backgroundColor: '#161618',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      spellcheck: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  // Allow OAuth popups (e.g. Google Sign-In) inside webview while keeping normal links inside
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() === 'webview') {
      const cleanUa = getCleanChromeUserAgent();
      if (cleanUa) contents.setUserAgent(cleanUa);

      contents.setWindowOpenHandler(({ url }) => {
        if (
          /^https:\/\/(accounts\.google\.com|gemini\.google\.com|notebooklm\.google\.com|myaccount\.google\.com)/i.test(
            url
          )
        ) {
          return {
            action: 'allow',
            overrideBrowserWindowOptions: {
              width: 520,
              height: 680,
              autoHideMenuBar: true,
              webPreferences: {
                partition: 'persist:google-ai',
              },
            },
          };
        }
        if (/^https?:\/\//i.test(url)) {
          contents.loadURL(url);
        }
        return { action: 'deny' };
      });
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  try {
    await mainWindow.loadURL(APP_URL);
  } catch (err) {
    dialog.showErrorBox(
      'philosophique 加载界面失败',
      `无法打开 ${APP_URL}\n${err ? String(err.message || err) : ''}`
    );
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('studyreader:pick-directory', async () => {
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    title: '选择要导入的文档文件夹',
    properties: ['openDirectory'],
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return null;
  }
  return result.filePaths[0];
});

function downloadFileWithProgress(url, destPath, onProgress, redirectsLeft = 6) {
  const fs = require('fs');
  const https = require('https');
  return new Promise((resolve, reject) => {
    const client = /^http:/i.test(url) ? http : https;
    const req = client.get(url, { headers: { 'User-Agent': 'philosophique-updater' } }, (res) => {
      if (
        res.statusCode >= 300 &&
        res.statusCode < 400 &&
        res.headers.location &&
        redirectsLeft > 0
      ) {
        res.resume();
        const nextUrl = new URL(res.headers.location, url).toString();
        resolve(downloadFileWithProgress(nextUrl, destPath, onProgress, redirectsLeft - 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`下载失败 (HTTP ${res.statusCode})`));
        return;
      }
      const total = Number(res.headers['content-length'] || 0);
      let received = 0;
      let lastEmit = 0;
      const out = fs.createWriteStream(destPath);
      res.on('data', (chunk) => {
        received += chunk.length;
        const now = Date.now();
        if (now - lastEmit >= 120 || (total > 0 && received >= total)) {
          lastEmit = now;
          onProgress({
            received,
            total,
            pct: total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0,
          });
        }
      });
      res.pipe(out);
      out.on('finish', () => {
        out.close(() => resolve({ received, total }));
      });
      out.on('error', (err) => {
        try { fs.unlinkSync(destPath); } catch { /* ignore */ }
        reject(err);
      });
    });
    req.on('error', (err) => {
      try { fs.unlinkSync(destPath); } catch { /* ignore */ }
      reject(err);
    });
    req.setTimeout(120000, () => {
      req.destroy(new Error('下载超时，请尝试国内加速通道或重试'));
    });
  });
}

ipcMain.handle('studyreader:install-update', async (_event, payload) => {
  const fs = require('fs');
  const url = payload && typeof payload.url === 'string' ? payload.url.trim() : '';
  const version = payload && typeof payload.version === 'string' ? payload.version.replace(/[^a-zA-Z0-9._-]/g, '') : 'latest';
  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error('无效的更新下载地址');
  }
  const destFile = path.join(app.getPath('temp'), `philosophique-setup-v${version}.exe`);
  try {
    if (fs.existsSync(destFile)) fs.unlinkSync(destFile);
  } catch {
    // ignore
  }

  await downloadFileWithProgress(url, destFile, (prog) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('studyreader:update-progress', {
        stage: 'downloading',
        ...prog,
      });
    }
  });

  // Verify downloaded file is a real Windows PE executable (MZ header & >= 10 MB)
  const stat = fs.statSync(destFile);
  if (stat.size < 10 * 1024 * 1024) {
    try { fs.unlinkSync(destFile); } catch { /* ignore */ }
    throw new Error('下载的安装包不完整（可能被网络拦截），请切换国内加速通道重试。');
  }
  const fd = fs.openSync(destFile, 'r');
  const hdr = Buffer.alloc(2);
  fs.readSync(fd, hdr, 0, 2, 0);
  fs.closeSync(fd);
  if (hdr[0] !== 0x4d || hdr[1] !== 0x5a) {
    try { fs.unlinkSync(destFile); } catch { /* ignore */ }
    throw new Error('下载的文件不是有效安装包，请重试。');
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('studyreader:update-progress', {
      stage: 'installing',
      received: stat.size,
      total: stat.size,
      pct: 100,
    });
  }

  // Write detached updater script: wait for current app & backend to exit, run silent NSIS in-place upgrade
  // Passing `--updated` sets NSIS `${isKeepShortcuts}` so the uninstaller preserves Windows taskbar pins & shortcuts!
  const exePath = process.execPath;
  const cmdPath = path.join(app.getPath('temp'), 'philosophique-apply-update.cmd');
  const cmdScript = [
    '@echo off',
    'chcp 65001 >nul',
    'timeout /t 2 /nobreak >nul',
    `start /wait "" "${destFile}" --updated /S`,
    `if exist "${exePath}" start "" "${exePath}"`,
    `del /f /q "${destFile}" >nul 2>&1`,
    'del /f /q "%~f0" >nul 2>&1',
  ].join('\r\n');
  fs.writeFileSync(cmdPath, cmdScript, 'utf8');

  // Release file locks before silent installer runs
  killBackendServer();

  const updater = spawn('cmd.exe', ['/c', cmdPath], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  updater.unref();

  setTimeout(() => {
    app.quit();
  }, 350);

  return { ok: true };
});

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  void createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on('before-quit', () => {
  killBackendServer();
});

app.on('window-all-closed', () => {
  killBackendServer();
  if (process.platform !== 'darwin') app.quit();
});
