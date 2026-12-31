import type {
  UpdateCheckResult,
  UpdateDownloadProgress,
  UpdaterConfig,
} from '@shared/types';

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

export interface ElectronAPI {
  isDesktop: boolean;
  getHostStatus: () => Promise<HostStatus>;
  restartHost: (port: number) => Promise<HostStatus>;
  setLanAccess: (enabled: boolean) => Promise<HostStatus>;
  openDataDir: () => Promise<void>;
  openFolder: (folderPath: string) => Promise<void>;
  openExternalUrl: (url: string) => Promise<void>;
  exportBatchBundle: (req: ExportBundleRequest) => Promise<ExportBundleResponse>;
  saveDownloadFile: (req: {
    defaultName: string;
    url: string;
    token: string;
  }) => Promise<{ canceled?: boolean; filePath?: string; error?: string }>;
  restoreBackupZip: () => Promise<RestoreBackupResponse>;
  getUpdaterConfig: () => Promise<UpdaterConfig>;
  saveUpdaterConfig: (cfg: UpdaterConfig) => Promise<UpdaterConfig>;
  checkForUpdates: (overrideConfig?: UpdaterConfig) => Promise<UpdateCheckResult>;
  downloadUpdate: (req: {
    downloadUrl: string;
    assetName: string;
  }) => Promise<UpdateDownloadProgress>;
  cancelUpdateDownload: () => Promise<boolean>;
  installUpdate: (
    filePath: string
  ) => Promise<{ launched?: boolean; revealed?: boolean; error?: string }>;
  onUpdateProgress: (cb: (progress: UpdateDownloadProgress) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}
