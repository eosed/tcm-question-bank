import { contextBridge, ipcRenderer } from 'electron';
import type {
  UpdateCheckResult,
  UpdateDownloadProgress,
  UpdaterConfig,
} from '../shared/types.js';

export interface HostStatus {
  running: boolean;
  port: number;
  localUrl: string;
  lanUrls: string[];
  lanAccessEnabled: boolean;
  dataDir: string;
  error?: string;
}

export interface ExportBundleRequest {
  batchId: number;
  formats: Array<'docx' | 'pdf'>;
  includeExam: boolean;
  includeAnswer: boolean;
  token: string;
  serverUrl: string;
}

export interface ExportBundleResponse {
  canceled?: boolean;
  folderPath?: string;
  files?: string[];
  error?: string;
}

export interface RestoreBackupResponse {
  canceled?: boolean;
  restored?: boolean;
  info?: { questionCount: number; majorCount: number; uploadFileCount: number };
  autoBackupPath?: string;
  error?: string;
}

const api = {
  isDesktop: true,
  getHostStatus: (): Promise<HostStatus> => ipcRenderer.invoke('host:getStatus'),
  restartHost: (port: number): Promise<HostStatus> => ipcRenderer.invoke('host:restart', port),
  setLanAccess: (enabled: boolean): Promise<HostStatus> =>
    ipcRenderer.invoke('host:setLanAccess', enabled),
  openDataDir: (): Promise<void> => ipcRenderer.invoke('shell:openDataDir'),
  openFolder: (folderPath: string): Promise<void> => ipcRenderer.invoke('shell:openFolder', folderPath),
  openExternalUrl: (url: string): Promise<void> => ipcRenderer.invoke('shell:openExternal', url),
  exportBatchBundle: (req: ExportBundleRequest): Promise<ExportBundleResponse> =>
    ipcRenderer.invoke('export:batchBundle', req),
  saveDownloadFile: (req: {
    defaultName: string;
    url: string;
    token: string;
  }): Promise<{ canceled?: boolean; filePath?: string; error?: string }> =>
    ipcRenderer.invoke('export:saveDownloadFile', req),
  restoreBackupZip: (): Promise<RestoreBackupResponse> =>
    ipcRenderer.invoke('backup:restoreZip'),
  getUpdaterConfig: (): Promise<UpdaterConfig> => ipcRenderer.invoke('updater:getConfig'),
  saveUpdaterConfig: (cfg: UpdaterConfig): Promise<UpdaterConfig> =>
    ipcRenderer.invoke('updater:saveConfig', cfg),
  checkForUpdates: (overrideConfig?: UpdaterConfig): Promise<UpdateCheckResult> =>
    ipcRenderer.invoke('updater:check', overrideConfig),
  downloadUpdate: (req: {
    downloadUrl: string;
    assetName: string;
  }): Promise<UpdateDownloadProgress> => ipcRenderer.invoke('updater:download', req),
  cancelUpdateDownload: (): Promise<boolean> => ipcRenderer.invoke('updater:cancelDownload'),
  installUpdate: (
    filePath: string
  ): Promise<{ launched?: boolean; revealed?: boolean; error?: string }> =>
    ipcRenderer.invoke('updater:install', filePath),
  onUpdateProgress: (cb: (progress: UpdateDownloadProgress) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: UpdateDownloadProgress) => {
      cb(progress);
    };
    ipcRenderer.on('updater:progress', listener);
    return () => {
      ipcRenderer.removeListener('updater:progress', listener);
    };
  },
};

contextBridge.exposeInMainWorld('electronAPI', api);
