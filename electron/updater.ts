import fs from 'node:fs';
import path from 'node:path';
import type {
  UpdateCheckResult,
  UpdateDownloadProgress,
  UpdaterConfig,
} from '../shared/types.js';

export const DEFAULT_GITHUB_REPO = 'eosed/tcm-question-bank';

export const DEFAULT_UPDATER_CONFIG: UpdaterConfig = {
  source: 'github',
  githubRepo: DEFAULT_GITHUB_REPO,
  customManifestUrl: '',
  autoCheckOnStartup: true,
};

export type PlatformTarget = 'win-installer' | 'win-portable' | 'mac-arm64' | 'mac-x64-unsupported';

export function detectPlatformTarget(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  isPortable: boolean = Boolean(process.env.PORTABLE_EXECUTABLE_DIR)
): PlatformTarget {
  if (platform === 'darwin') {
    return arch === 'arm64' ? 'mac-arm64' : 'mac-x64-unsupported';
  }
  return isPortable ? 'win-portable' : 'win-installer';
}

export function normalizeVersion(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/^[vV]+/, '');
}

export function compareSemver(aRaw: string, bRaw: string): number {
  const cleanA = normalizeVersion(aRaw);
  const cleanB = normalizeVersion(bRaw);
  const [aMain, aPre] = cleanA.split('-', 2);
  const [bMain, bPre] = cleanB.split('-', 2);

  const aParts = aMain.split('.').map((n) => parseInt(n, 10) || 0);
  const bParts = bMain.split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(aParts.length, bParts.length, 3);

  for (let i = 0; i < len; i++) {
    const av = aParts[i] ?? 0;
    const bv = bParts[i] ?? 0;
    if (av !== bv) return av - bv;
  }

  if (!aPre && bPre) return 1;
  if (aPre && !bPre) return -1;
  if (aPre && bPre) return aPre.localeCompare(bPre);
  return 0;
}

export interface GitHubAssetLike {
  name: string;
  browser_download_url: string;
  size?: number;
}

export interface GitHubReleaseLike {
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
  assets?: GitHubAssetLike[];
}

export function pickPlatformAsset(
  assets: GitHubAssetLike[],
  target: PlatformTarget
): GitHubAssetLike | null {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const lower = (s: string) => s.toLowerCase();

  if (target === 'win-installer') {
    const exes = assets.filter((a) => lower(a.name).endsWith('.exe'));
    return (
      exes.find((a) => /安装|setup|installer/i.test(a.name)) ??
      exes.find((a) => !/便携|portable/i.test(a.name)) ??
      exes[0] ??
      null
    );
  }

  if (target === 'win-portable') {
    const exes = assets.filter((a) => lower(a.name).endsWith('.exe'));
    return exes.find((a) => /便携|portable/i.test(a.name)) ?? exes[0] ?? null;
  }

  if (target === 'mac-x64-unsupported') {
    return null;
  }

  const macPkgs = assets.filter(
    (a) => lower(a.name).endsWith('.zip') || lower(a.name).endsWith('.dmg')
  );
  return (
    macPkgs.find((a) => /苹果|m系列|arm64|apple/i.test(a.name)) ??
    macPkgs.find((a) => /mac|darwin/i.test(a.name) && !/intel|x64/i.test(a.name)) ??
    null
  );
}

export function parseGitHubRelease(
  data: GitHubReleaseLike,
  currentVersion: string,
  target: PlatformTarget
): UpdateCheckResult {
  const latestVersion = normalizeVersion(data.tag_name || data.name || '');
  if (!latestVersion) {
    throw new Error('GitHub Release 缺少有效的版本号标签（tag_name）');
  }
  const picked = pickPlatformAsset(data.assets ?? [], target);
  const cur = normalizeVersion(currentVersion);

  return {
    checkedAt: new Date().toISOString(),
    source: 'github',
    currentVersion: cur,
    latestVersion,
    hasUpdate: compareSemver(latestVersion, cur) > 0,
    releaseName: data.name?.trim() || `v${latestVersion}`,
    releaseNotes: (data.body ?? '').trim() || '包含常规问题修复与体验优化。',
    publishedAt: data.published_at ?? '',
    releasePageUrl: data.html_url ?? '',
    downloadUrl: picked?.browser_download_url ?? '',
    assetName: picked?.name ?? '',
    assetSize: picked?.size,
  };
}

export interface CustomUpdateManifestLike {
  version?: string;
  releaseName?: string;
  releaseNotes?: string;
  notes?: string;
  releaseDate?: string;
  publishedAt?: string;
  releasePageUrl?: string;
  url?: string;
  downloadUrl?: string;
  downloads?: Partial<Record<PlatformTarget, string>>;
}

export function parseCustomManifest(
  data: CustomUpdateManifestLike,
  currentVersion: string,
  target: PlatformTarget,
  manifestUrl: string
): UpdateCheckResult {
  const latestVersion = normalizeVersion(data.version || '');
  if (!latestVersion) {
    throw new Error('自定义更新清单 JSON 缺少有效的 version 字段');
  }

  const rawDl =
    target === 'mac-x64-unsupported' ? '' : (data.downloads?.[target] ?? data.downloadUrl ?? '');
  let resolvedUrl = '';
  let assetName = '';
  if (rawDl) {
    try {
      const parsed = new URL(rawDl, manifestUrl);
      resolvedUrl = parsed.toString();
      assetName = decodeURIComponent(path.basename(parsed.pathname)) || `update-${latestVersion}`;
    } catch {
      resolvedUrl = rawDl;
      assetName = `update-${latestVersion}`;
    }
  }

  const cur = normalizeVersion(currentVersion);
  return {
    checkedAt: new Date().toISOString(),
    source: 'custom',
    currentVersion: cur,
    latestVersion,
    hasUpdate: compareSemver(latestVersion, cur) > 0,
    releaseName: data.releaseName?.trim() || `v${latestVersion}`,
    releaseNotes: (data.releaseNotes ?? data.notes ?? '').trim() || '包含问题修复与功能改进。',
    publishedAt: data.releaseDate ?? data.publishedAt ?? '',
    releasePageUrl: data.releasePageUrl ?? data.url ?? resolvedUrl,
    downloadUrl: resolvedUrl,
    assetName,
  };
}

export function loadUpdaterConfig(configFilePath: string): UpdaterConfig {
  try {
    if (fs.existsSync(configFilePath)) {
      const raw = JSON.parse(fs.readFileSync(configFilePath, 'utf8')) as Partial<UpdaterConfig>;
      return {
        source: raw.source === 'custom' ? 'custom' : 'github',
        githubRepo:
          typeof raw.githubRepo === 'string' && raw.githubRepo.trim()
            ? raw.githubRepo.trim()
            : DEFAULT_GITHUB_REPO,
        customManifestUrl:
          typeof raw.customManifestUrl === 'string' ? raw.customManifestUrl.trim() : '',
        autoCheckOnStartup: raw.autoCheckOnStartup !== false,
      };
    }
  } catch {
  }
  return { ...DEFAULT_UPDATER_CONFIG };
}

export function saveUpdaterConfig(configFilePath: string, next: UpdaterConfig): UpdaterConfig {
  const normalized: UpdaterConfig = {
    source: next.source === 'custom' ? 'custom' : 'github',
    githubRepo: next.githubRepo.trim() || DEFAULT_GITHUB_REPO,
    customManifestUrl: next.customManifestUrl.trim(),
    autoCheckOnStartup: Boolean(next.autoCheckOnStartup),
  };
  fs.mkdirSync(path.dirname(configFilePath), { recursive: true });
  fs.writeFileSync(configFilePath, JSON.stringify(normalized, null, 2), 'utf8');
  return normalized;
}

export async function checkForUpdates(
  config: UpdaterConfig,
  currentVersion: string,
  target: PlatformTarget = detectPlatformTarget()
): Promise<UpdateCheckResult> {
  const cur = normalizeVersion(currentVersion);

  if (target === 'mac-x64-unsupported') {
    return {
      checkedAt: new Date().toISOString(),
      source: config.source,
      currentVersion: cur,
      latestVersion: cur,
      hasUpdate: false,
      releaseName: '',
      releaseNotes: '',
      publishedAt: '',
      releasePageUrl: '',
      downloadUrl: '',
      assetName: '',
      error: '自 v1.3.0 起已停止兼容 Intel 芯片 Mac，仅支持 Apple 芯片（M 系列）Mac 与 Windows；Intel Mac 教师可直接使用浏览器访问局域网地址。',
    };
  }

  if (config.source === 'custom') {
    const manifestUrl = config.customManifestUrl.trim();
    if (!manifestUrl || !/^https?:\/\//i.test(manifestUrl)) {
      return {
        checkedAt: new Date().toISOString(),
        source: 'custom',
        currentVersion: cur,
        latestVersion: cur,
        hasUpdate: false,
        releaseName: '',
        releaseNotes: '',
        publishedAt: '',
        releasePageUrl: '',
        downloadUrl: '',
        assetName: '',
        error: '请先在「系统设置 → 软件更新」中填写有效的自定义更新源 URL（http:// 或 https://）',
      };
    }
    try {
      const res = await fetch(manifestUrl, {
        headers: {
          Accept: 'application/json',
          'User-Agent': `TCM-Question-Bank/${cur}`,
        },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        throw new Error(`更新服务器返回状态码 HTTP ${res.status}`);
      }
      const data = (await res.json()) as CustomUpdateManifestLike;
      return parseCustomManifest(data, cur, target, manifestUrl);
    } catch (err) {
      return {
        checkedAt: new Date().toISOString(),
        source: 'custom',
        currentVersion: cur,
        latestVersion: cur,
        hasUpdate: false,
        releaseName: '',
        releaseNotes: '',
        publishedAt: '',
        releasePageUrl: '',
        downloadUrl: '',
        assetName: '',
        error: `检查自定义更新源失败：${(err as Error).message}`,
      };
    }
  }

  const repo = (config.githubRepo || DEFAULT_GITHUB_REPO).trim().replace(/^\/+|\/+$/g, '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    return {
      checkedAt: new Date().toISOString(),
      source: 'github',
      currentVersion: cur,
      latestVersion: cur,
      hasUpdate: false,
      releaseName: '',
      releaseNotes: '',
      publishedAt: '',
      releasePageUrl: '',
      downloadUrl: '',
      assetName: '',
      error: 'GitHub 仓库格式不正确，应为「用户名/仓库名」',
    };
  }

  const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
  try {
    const res = await fetch(apiUrl, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `TCM-Question-Bank/${cur}`,
      },
      signal: AbortSignal.timeout(12_000),
    });
    if (res.status === 404) {
      return {
        checkedAt: new Date().toISOString(),
        source: 'github',
        currentVersion: cur,
        latestVersion: cur,
        hasUpdate: false,
        releaseName: '',
        releaseNotes: '',
        publishedAt: '',
        releasePageUrl: `https://github.com/${repo}/releases`,
        downloadUrl: '',
        assetName: '',
        error: '远程仓库暂未发布正式 Release 版本，当前已是本地最新版本',
      };
    }
    if (res.status === 403) {
      throw new Error('GitHub API 访问受限或触发频率限制，请稍后重试或改用自定义更新源');
    }
    if (!res.ok) {
      throw new Error(`GitHub 接口返回异常 (HTTP ${res.status})`);
    }
    const data = (await res.json()) as GitHubReleaseLike;
    return parseGitHubRelease(data, cur, target);
  } catch (err) {
    return {
      checkedAt: new Date().toISOString(),
      source: 'github',
      currentVersion: cur,
      latestVersion: cur,
      hasUpdate: false,
      releaseName: '',
      releaseNotes: '',
      publishedAt: '',
      releasePageUrl: `https://github.com/${repo}/releases`,
      downloadUrl: '',
      assetName: '',
      error: `无法连接 GitHub 检查更新：${(err as Error).message}`,
    };
  }
}

let activeDownloadController: AbortController | null = null;

export function cancelActiveDownload(): boolean {
  if (activeDownloadController) {
    activeDownloadController.abort();
    activeDownloadController = null;
    return true;
  }
  return false;
}

export async function downloadUpdateFile(
  downloadUrl: string,
  destDir: string,
  suggestedName: string,
  onProgress: (progress: UpdateDownloadProgress) => void
): Promise<UpdateDownloadProgress> {
  if (!downloadUrl || !/^https?:\/\//i.test(downloadUrl)) {
    const errRes: UpdateDownloadProgress = {
      status: 'error',
      percent: 0,
      transferredBytes: 0,
      totalBytes: 0,
      error: '缺少有效的安装包下载地址',
    };
    onProgress(errRes);
    return errRes;
  }

  cancelActiveDownload();
  const controller = new AbortController();
  activeDownloadController = controller;

  const safeName =
    suggestedName.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim() || 'tcm-question-bank-update.exe';
  fs.mkdirSync(destDir, { recursive: true });
  const finalPath = path.join(destDir, safeName);
  const partPath = `${finalPath}.part`;

  try {
    const res = await fetch(downloadUrl, {
      redirect: 'follow',
      headers: { 'User-Agent': 'TCM-Question-Bank-Updater' },
      signal: controller.signal,
    });
    if (!res.ok || !res.body) {
      throw new Error(`下载失败 (HTTP ${res.status})`);
    }

    const totalBytes = Number(res.headers.get('content-length') ?? '0') || 0;
    let transferredBytes = 0;
    let lastEmit = 0;

    const writer = fs.createWriteStream(partPath);
    const reader = res.body.getReader();

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          transferredBytes += value.byteLength;
          if (!writer.write(Buffer.from(value))) {
            await new Promise<void>((resolve) => writer.once('drain', resolve));
          }
          const now = Date.now();
          if (now - lastEmit >= 120) {
            lastEmit = now;
            const percent =
              totalBytes > 0 ? Math.min(99, Math.round((transferredBytes / totalBytes) * 100)) : 0;
            onProgress({
              status: 'downloading',
              percent,
              transferredBytes,
              totalBytes,
            });
          }
        }
      }
    } finally {
      await new Promise<void>((resolve) => writer.end(() => resolve()));
    }

    if (fs.existsSync(finalPath)) {
      fs.unlinkSync(finalPath);
    }
    fs.renameSync(partPath, finalPath);

    const doneState: UpdateDownloadProgress = {
      status: 'completed',
      percent: 100,
      transferredBytes,
      totalBytes: totalBytes || transferredBytes,
      filePath: finalPath,
    };
    onProgress(doneState);
    return doneState;
  } catch (err) {
    if (fs.existsSync(partPath)) {
      try {
        fs.unlinkSync(partPath);
      } catch {
      }
    }
    if ((err as Error).name === 'AbortError') {
      const canceled: UpdateDownloadProgress = {
        status: 'canceled',
        percent: 0,
        transferredBytes: 0,
        totalBytes: 0,
      };
      onProgress(canceled);
      return canceled;
    }
    const failed: UpdateDownloadProgress = {
      status: 'error',
      percent: 0,
      transferredBytes: 0,
      totalBytes: 0,
      error: (err as Error).message,
    };
    onProgress(failed);
    return failed;
  } finally {
    if (activeDownloadController === controller) {
      activeDownloadController = null;
    }
  }
}
