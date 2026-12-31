import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDatabase, type AppDatabaseContext } from '../server/db/database.js';
import { createApp, isLoopbackAddress } from '../server/app.js';
import {
  getAppSettings,
  getLanAccessEnabled,
  getLanUrls,
  refreshPhysicalNicCache,
  setLanAccessEnabledInDb,
} from '../server/routes/systemRoutes.js';
import {
  applyBackupZipToClosedDataDir,
  createBackupZipFile,
  validateBackupZip,
} from '../server/services/backupService.js';
import {
  cancelActiveDownload,
  checkForUpdates,
  downloadUpdateFile,
  loadUpdaterConfig,
  saveUpdaterConfig,
} from './updater.js';
import type { PaperBatchDTO, UpdaterConfig } from '../shared/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow: BrowserWindow | null = null;
let dbCtx: AppDatabaseContext | null = null;
let httpServer: http.Server | null = null;
const activeSockets = new Set<net.Socket>();
let activePort = 18080;
let lanAccessEnabled = true;
let hostRunning = false;
let hostError: string | undefined;
let dataDir = '';

const allowMulti = process.argv.includes('--allow-multi-instance');
if (!allowMulti) {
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
  }
}

function sanitizeFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim() || '未命名试卷';
}

function writeFileSafely(filePath: string, data: Buffer): void {
  try {
    fs.writeFileSync(filePath, data);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
      throw new Error(
        `文件「${path.basename(filePath)}」正被 Word 或 PDF 阅读器占用，请先关闭该文件后再重试`
      );
    }
    throw err;
  }
}

function getDistWebDir(): string {
  return path.resolve(__dirname, '..', '..', 'dist');
}

function destroyNonLoopbackSockets(): void {
  for (const socket of activeSockets) {
    if (!isLoopbackAddress(socket.remoteAddress)) {
      try {
        socket.destroy();
      } catch {
      }
    }
  }
}

async function stopEmbeddedServerAndDb(): Promise<void> {
  if (httpServer) {
    for (const socket of activeSockets) {
      try {
        socket.destroy();
      } catch {
      }
    }
    activeSockets.clear();
    await new Promise<void>((resolve) => {
      httpServer!.close(() => resolve());
    });
    httpServer = null;
    hostRunning = false;
  }
  if (dbCtx) {
    try {
      dbCtx.close();
    } catch {
    }
    dbCtx = null;
  }
}

async function startEmbeddedServer(port: number, allowLan?: boolean): Promise<void> {
  if (!dbCtx) {
    dbCtx = initDatabase(dataDir);
  }
  if (httpServer) {
    for (const socket of activeSockets) {
      try {
        socket.destroy();
      } catch {
      }
    }
    activeSockets.clear();
    await new Promise<void>((resolve) => {
      httpServer!.close(() => resolve());
    });
    httpServer = null;
    hostRunning = false;
  }

  activePort = port;
  lanAccessEnabled = allowLan !== undefined ? allowLan : getLanAccessEnabled(dbCtx);
  hostError = undefined;
  const expressApp = createApp(dbCtx, {
    staticDir: getDistWebDir(),
    getActivePort: () => activePort,
    onLanAccessChanged: (enabled) => {
      lanAccessEnabled = enabled;
      if (!enabled) {
        destroyNonLoopbackSockets();
      }
      setTimeout(() => {
        void startEmbeddedServer(activePort, enabled);
      }, 100);
    },
  });

  const bindHost = lanAccessEnabled ? '0.0.0.0' : '127.0.0.1';
  await new Promise<void>((resolve) => {
    const server = http.createServer(expressApp);
    server.on('connection', (socket) => {
      activeSockets.add(socket);
      socket.on('close', () => {
        activeSockets.delete(socket);
      });
    });
    server.on('error', (err: NodeJS.ErrnoException) => {
      hostRunning = false;
      hostError =
        err.code === 'EADDRINUSE'
          ? `端口 ${port} 已被占用（如本机已运行另一个管理员主机，可直接作为客户端连接）`
          : err.message;
      resolve();
    });
    server.listen(port, bindHost, () => {
      httpServer = server;
      hostRunning = true;
      hostError = undefined;
      resolve();
    });
  });
}

async function renderHtmlToPdfBuffer(html: string): Promise<Buffer> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-pdf-'));
  const htmlPath = path.join(tmpDir, 'paper.html');
  fs.writeFileSync(htmlPath, html, 'utf8');

  const pdfWin = new BrowserWindow({
    show: false,
    width: 794,
    height: 1123,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
    },
  });

  try {
    await pdfWin.loadFile(htmlPath);
    await pdfWin.webContents.executeJavaScript(
      'document.fonts ? document.fonts.ready.then(() => true) : Promise.resolve(true)'
    );
    const pdfBuf = await pdfWin.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate:
        '<div style="width:100%;font-size:9px;color:#555555;text-align:center;font-family:\'SimSun\',\'Microsoft YaHei\',sans-serif;">第 <span class="pageNumber"></span> 页 / 共 <span class="totalPages"></span> 页</div>',
    });
    return Buffer.from(pdfBuf);
  } finally {
    pdfWin.destroy();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('host:getStatus', () => ({
    running: hostRunning,
    port: activePort,
    localUrl: `http://127.0.0.1:${activePort}`,
    lanUrls: getLanUrls(activePort),
    lanAccessEnabled,
    dataDir,
    error: hostError,
  }));

  ipcMain.handle('host:restart', async (_event, newPort: number) => {
    const port = Number(newPort);
    if (Number.isInteger(port) && port >= 1024 && port <= 65535) {
      await startEmbeddedServer(port);
    }
    return {
      running: hostRunning,
      port: activePort,
      localUrl: `http://127.0.0.1:${activePort}`,
      lanUrls: getLanUrls(activePort),
      lanAccessEnabled,
      dataDir,
      error: hostError,
    };
  });

  ipcMain.handle('host:setLanAccess', async (_event, enabled: boolean) => {
    if (dbCtx) {
      setLanAccessEnabledInDb(dbCtx, Boolean(enabled));
    }
    if (!enabled) {
      destroyNonLoopbackSockets();
    }
    await startEmbeddedServer(activePort, Boolean(enabled));
    return {
      running: hostRunning,
      port: activePort,
      localUrl: `http://127.0.0.1:${activePort}`,
      lanUrls: getLanUrls(activePort),
      lanAccessEnabled,
      dataDir,
      error: hostError,
    };
  });

  ipcMain.handle('shell:openDataDir', async () => {
    if (dataDir && fs.existsSync(dataDir)) {
      await shell.openPath(dataDir);
    }
  });

  ipcMain.handle('shell:openFolder', async (_event, folderPath: string) => {
    if (folderPath && fs.existsSync(folderPath)) {
      await shell.openPath(folderPath);
    }
  });

  ipcMain.handle('shell:openExternal', async (_event, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
    }
  });

  const getUpdaterConfigPath = () => path.join(app.getPath('userData'), 'updater-config.json');

  ipcMain.handle('updater:getConfig', () => loadUpdaterConfig(getUpdaterConfigPath()));

  ipcMain.handle('updater:saveConfig', (_event, cfg: UpdaterConfig) =>
    saveUpdaterConfig(getUpdaterConfigPath(), cfg)
  );

  ipcMain.handle('updater:check', async (_event, overrideConfig?: UpdaterConfig) => {
    const cfg = overrideConfig ?? loadUpdaterConfig(getUpdaterConfigPath());
    return checkForUpdates(cfg, app.getVersion());
  });

  ipcMain.handle(
    'updater:download',
    async (_event, req: { downloadUrl: string; assetName: string }) => {
      const destDir = path.join(app.getPath('downloads'), 'TCM-Question-Bank-Updates');
      return downloadUpdateFile(req.downloadUrl, destDir, req.assetName, (progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('updater:progress', progress);
        }
      });
    }
  );

  ipcMain.handle('updater:cancelDownload', () => cancelActiveDownload());

  ipcMain.handle('updater:install', async (_event, filePath: string) => {
    try {
      if (!filePath || !fs.existsSync(filePath)) {
        return { error: '找不到已下载的安装包文件' };
      }
      if (process.platform === 'win32' && filePath.toLowerCase().endsWith('.exe')) {
        const openErr = await shell.openPath(filePath);
        if (openErr) {
          shell.showItemInFolder(filePath);
          return { revealed: true };
        }
        setTimeout(() => {
          app.quit();
        }, 600);
        return { launched: true };
      }
      shell.showItemInFolder(filePath);
      return { revealed: true };
    } catch (err) {
      return { error: (err as Error).message };
    }
  });

  ipcMain.handle('backup:restoreZip', async () => {
    try {
      const openOpts: Electron.OpenDialogOptions = {
        title: '选择要恢复的题库备份压缩包 (.zip)',
        properties: ['openFile'],
        filters: [{ name: '题库备份压缩包', extensions: ['zip'] }],
      };
      const pick = mainWindow
        ? await dialog.showOpenDialog(mainWindow, openOpts)
        : await dialog.showOpenDialog(openOpts);
      if (pick.canceled || pick.filePaths.length === 0) {
        return { canceled: true };
      }

      const zipPath = pick.filePaths[0];
      const info = validateBackupZip(zipPath);

      const confirmOpts: Electron.MessageBoxOptions = {
        type: 'warning',
        title: '确认从备份恢复数据',
        message: '确定要用所选备份覆盖当前本机题库吗？',
        detail: `备份包内容：${info.majorCount} 个专业、${info.questionCount} 道有效题目、${info.uploadFileCount} 张插图。\n\n恢复前系统会自动将当前数据另存一份安全备份到 auto-backups 目录。恢复完成后需重新登录。`,
        buttons: ['取消', '确认恢复'],
        defaultId: 0,
        cancelId: 0,
      };
      const confirmRes = mainWindow
        ? await dialog.showMessageBox(mainWindow, confirmOpts)
        : await dialog.showMessageBox(confirmOpts);
      if (confirmRes.response !== 1) {
        return { canceled: true };
      }

      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const autoBackupPath = path.join(dataDir, 'auto-backups', `pre-restore-${stamp}.zip`);
      if (dbCtx) {
        await createBackupZipFile(dbCtx, autoBackupPath);
      }

      const previousPort = activePort;
      await stopEmbeddedServerAndDb();
      try {
        applyBackupZipToClosedDataDir(zipPath, dataDir);
      } finally {
        dbCtx = initDatabase(dataDir);
        const settings = getAppSettings(dbCtx);
        await startEmbeddedServer(settings.lanPort || previousPort || 18080);
      }

      return { restored: true, info, autoBackupPath };
    } catch (err) {
      return { error: (err as Error).message };
    }
  });

  ipcMain.handle(
    'export:saveDownloadFile',
    async (
      _event,
      req: { defaultName: string; url: string; token: string }
    ): Promise<{ canceled?: boolean; filePath?: string; error?: string }> => {
      try {
        const saveOpts = {
          title: '保存文件',
          defaultPath: sanitizeFileName(req.defaultName),
        };
        const pick = mainWindow
          ? await dialog.showSaveDialog(mainWindow, saveOpts)
          : await dialog.showSaveDialog(saveOpts);
        if (pick.canceled || !pick.filePath) {
          return { canceled: true };
        }
        const res = await fetch(req.url, {
          headers: { Authorization: `Bearer ${req.token}` },
        });
        if (!res.ok) {
          return { error: `下载失败 (HTTP ${res.status})` };
        }
        const buf = Buffer.from(await res.arrayBuffer());
        writeFileSafely(pick.filePath, buf);
        return { filePath: pick.filePath };
      } catch (err) {
        return { error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(
    'export:batchBundle',
    async (
      _event,
      req: {
        batchId: number;
        formats: Array<'docx' | 'pdf'>;
        includeExam: boolean;
        includeAnswer: boolean;
        token: string;
        serverUrl: string;
      }
    ) => {
      try {
        const base = req.serverUrl.replace(/\/$/, '');
        const batchRes = await fetch(`${base}/api/papers/batches/${req.batchId}`, {
          headers: { Authorization: `Bearer ${req.token}` },
        });
        if (!batchRes.ok) {
          return { error: `获取试卷信息失败 (HTTP ${batchRes.status})` };
        }
        const { batch } = (await batchRes.json()) as { batch: PaperBatchDTO };

        const openOpts: Electron.OpenDialogOptions = {
          title: '选择试卷导出文件夹',
          properties: ['openDirectory', 'createDirectory'],
        };
        const pick = mainWindow
          ? await dialog.showOpenDialog(mainWindow, openOpts)
          : await dialog.showOpenDialog(openOpts);
        if (pick.canceled || pick.filePaths.length === 0) {
          return { canceled: true };
        }

        const outFolder = pick.filePaths[0];
        const savedFiles: string[] = [];
        const kinds: Array<'exam' | 'answer'> = [];
        if (req.includeExam) kinds.push('exam');
        if (req.includeAnswer) kinds.push('answer');

        for (const paper of batch.papers) {
          const variantTag = paper.variant === 'SINGLE' ? '' : `-${paper.variant}卷`;
          for (const kind of kinds) {
            const kindTag = kind === 'answer' ? '（参考答案）' : '（试题）';
            const stemName = sanitizeFileName(`${paper.title}${variantTag}${kindTag}`);

            if (req.formats.includes('docx')) {
              const docRes = await fetch(
                `${base}/api/papers/${paper.id}/export/docx?kind=${kind}`,
                { headers: { Authorization: `Bearer ${req.token}` } }
              );
              if (!docRes.ok) {
                throw new Error(`导出 Word 失败 (HTTP ${docRes.status})`);
              }
              const docPath = path.join(outFolder, `${stemName}.docx`);
              writeFileSafely(docPath, Buffer.from(await docRes.arrayBuffer()));
              savedFiles.push(docPath);
            }

            if (req.formats.includes('pdf')) {
              const htmlRes = await fetch(
                `${base}/api/papers/${paper.id}/export/html?kind=${kind}`,
                { headers: { Authorization: `Bearer ${req.token}` } }
              );
              if (!htmlRes.ok) {
                throw new Error(`渲染 PDF 模板失败 (HTTP ${htmlRes.status})`);
              }
              const html = await htmlRes.text();
              const pdfBuf = await renderHtmlToPdfBuffer(html);
              const pdfPath = path.join(outFolder, `${stemName}.pdf`);
              writeFileSafely(pdfPath, pdfBuf);
              savedFiles.push(pdfPath);
            }
          }
        }

        return { folderPath: outFolder, files: savedFiles };
      } catch (err) {
        return { error: (err as Error).message };
      }
    }
  );
}

async function createMainWindow(): Promise<void> {
  const iconPath = path.resolve(__dirname, '..', '..', 'build', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1340,
    height: 860,
    minWidth: 1080,
    minHeight: 700,
    title: '智能医学学院 · 题库与组卷系统',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#F5F5F7',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    await mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    Menu.setApplicationMenu(null);
    const indexHtml = path.join(getDistWebDir(), 'index.html');
    await mainWindow.loadFile(indexHtml);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  refreshPhysicalNicCache();
  dataDir = process.env.QB_DATA_DIR || path.join(app.getPath('userData'), 'data');
  dbCtx = initDatabase(dataDir);
  const settings = getAppSettings(dbCtx);
  await startEmbeddedServer(settings.lanPort || 18080);

  registerIpcHandlers();
  await createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow();
    }
  });
});

app.on('before-quit', () => {
  if (httpServer) {
    httpServer.close();
    httpServer = null;
    hostRunning = false;
  }
  if (dbCtx) {
    try {
      dbCtx.close();
    } catch {
    }
    dbCtx = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
