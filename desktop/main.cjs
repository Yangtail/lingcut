const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const { spawn } = require('node:child_process');

const rootDir = path.join(__dirname, '..');
let serverChild = null;
let mainWindow = null;
app.setName('LingCut');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  function startBackend() {
    return new Promise((resolve, reject) => {
      const isPackaged = app.isPackaged;
      const userDataDir = app.getPath('userData');
      let args;
      const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT: '0' };
      if (isPackaged) {
        args = [path.join(rootDir, 'dist-server', 'server.cjs')];
        env.LINGCUT_DATA_DIR = path.join(userDataDir, 'data');
        env.LINGCUT_RESOURCE_DIR = process.resourcesPath;
      } else {
        const tsxCli = path.join(rootDir, 'node_modules', 'tsx', 'dist', 'cli.mjs');
        args = [tsxCli, path.join(rootDir, 'server', 'index.ts')];
      }
      serverChild = spawn(process.execPath, args, {
        cwd: isPackaged ? userDataDir : rootDir,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
      });
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('后端服务启动超时'));
        }
      }, 30000);

      serverChild.stdout.on('data', (chunk) => {
        const text = chunk.toString();
        process.stdout.write(`[server] ${text}`);
        const m = text.match(/LINGCUT_PORT=(\d+)/);
        if (m && !settled) {
          settled = true;
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      });
      serverChild.stderr.on('data', (chunk) => {
        process.stderr.write(`[server:err] ${chunk.toString()}`);
      });
      serverChild.on('exit', (code) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(`后端进程提前退出，退出码 ${code}`));
        } else if (mainWindow) {
          mainWindow.loadURL('about:blank');
        }
      });
    });
  }

  function killBackend() {
    if (serverChild && !serverChild.killed) {
      try {
        spawn('taskkill', ['/pid', String(serverChild.pid), '/T', '/F'], { windowsHide: true });
      } catch {
        serverChild.kill();
      }
      serverChild = null;
    }
  }

  app.whenReady().then(async () => {
    ipcMain.handle('media:pick', async () => {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: '选择要导入的本地视频 / 音频 / 图片文件',
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: '媒体文件', extensions: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v', 'mp3', 'wav', 'm4a', 'aac', 'jpg', 'jpeg', 'png', 'webp'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });
      return res.canceled ? [] : res.filePaths;
    });
    ipcMain.handle('path:reveal', async (_e, filePath) => {
      if (typeof filePath === 'string' && filePath) shell.showItemInFolder(filePath);
    });
    ipcMain.handle('path:open', async (_e, filePath) => {
      if (typeof filePath === 'string' && filePath) return shell.openPath(filePath);
      return '';
    });

    try {
      const port = await startBackend();
      mainWindow = new BrowserWindow({
        width: 1520,
        height: 940,
        minWidth: 1180,
        minHeight: 740,
        title: '灵剪 AI',
        backgroundColor: '#0f1115',
        autoHideMenuBar: true,
        webPreferences: {
          preload: path.join(__dirname, 'preload.cjs'),
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      mainWindow.setMenuBarVisibility(false);
      await mainWindow.loadURL(`http://127.0.0.1:${port}`);
      console.log(`LINGCUT_READY=http://127.0.0.1:${port}`);
    } catch (err) {
      dialog.showErrorBox('启动失败', err instanceof Error ? err.message : String(err));
      killBackend();
      app.quit();
    }
  });

  app.on('before-quit', killBackend);
  app.on('window-all-closed', () => {
    killBackend();
    app.quit();
  });
}
