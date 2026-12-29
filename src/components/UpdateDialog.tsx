import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  RefreshCw,
  Rocket,
  AlertCircle,
  XCircle,
} from 'lucide-react';
import type { UpdateCheckResult, UpdateDownloadProgress } from '@shared/types';
import { NativeDialog } from './NativeDialog';
import { useToast } from './Toast';

interface UpdateDialogProps {
  open: boolean;
  onClose: () => void;
  result: UpdateCheckResult | null;
  checking: boolean;
  onCheckAgain: () => void;
  onOpenSettings?: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

export function UpdateDialog({
  open,
  onClose,
  result,
  checking,
  onCheckAgain,
  onOpenSettings,
}: UpdateDialogProps) {
  const { showToast } = useToast();
  const [downloadState, setDownloadState] = useState<UpdateDownloadProgress | null>(null);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (!window.electronAPI?.onUpdateProgress) return;
    const unsub = window.electronAPI.onUpdateProgress((progress) => {
      setDownloadState(progress);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (checking) {
      setDownloadState(null);
    }
  }, [checking]);

  const handleDownload = async () => {
    if (!result?.downloadUrl || !window.electronAPI?.downloadUpdate) return;
    setDownloadState({
      status: 'downloading',
      percent: 0,
      transferredBytes: 0,
      totalBytes: result.assetSize ?? 0,
    });
    const finalState = await window.electronAPI.downloadUpdate({
      downloadUrl: result.downloadUrl,
      assetName: result.assetName || `学院题库与组卷系统-${result.latestVersion}.exe`,
    });
    setDownloadState(finalState);
    if (finalState.status === 'error' && finalState.error) {
      showToast(`下载失败：${finalState.error}`, 'error');
    } else if (finalState.status === 'completed') {
      showToast('新版本安装包已下载完成', 'success');
    }
  };

  const handleCancelDownload = async () => {
    await window.electronAPI?.cancelUpdateDownload();
  };

  const handleInstall = async () => {
    if (!downloadState?.filePath || !window.electronAPI?.installUpdate) return;
    setInstalling(true);
    try {
      const res = await window.electronAPI.installUpdate(downloadState.filePath);
      if (res.error) {
        showToast(res.error, 'error');
      } else if (res.revealed) {
        showToast('已在文件夹中打开下载好的新版本安装包', 'success');
      }
    } finally {
      setInstalling(false);
    }
  };

  const handleOpenExternal = async (url: string) => {
    if (!url) return;
    if (window.electronAPI?.openExternalUrl) {
      await window.electronAPI.openExternalUrl(url);
    } else {
      window.open(url, '_blank');
    }
  };

  const isDownloading = downloadState?.status === 'downloading';
  const isCompleted = downloadState?.status === 'completed' && Boolean(downloadState.filePath);

  return (
    <NativeDialog
      open={open}
      onClose={() => {
        if (!isDownloading) onClose();
      }}
      title="软件更新中心"
      subtitle={
        result
          ? `更新源：${result.source === 'github' ? 'GitHub Releases' : '自定义更新源'}`
          : '检查最新稳定版本与问题修复'
      }
      maxWidthClass="max-w-lg"
      footer={
        <>
          {onOpenSettings && !isDownloading && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="hig-btn-secondary mr-auto text-[12.5px]"
            >
              切换更新源
            </button>
          )}
          {!isDownloading && (
            <button type="button" onClick={onClose} className="hig-btn-secondary">
              关闭
            </button>
          )}
          {isDownloading ? (
            <button type="button" onClick={() => void handleCancelDownload()} className="hig-btn-danger">
              <XCircle className="w-4 h-4" />
              取消下载
            </button>
          ) : isCompleted ? (
            <button
              type="button"
              disabled={installing}
              onClick={() => void handleInstall()}
              className="hig-btn-primary"
            >
              {downloadState?.filePath?.toLowerCase().endsWith('.exe') ? (
                <>
                  <Rocket className="w-4 h-4" />
                  {installing ? '正在启动安装...' : '立即安装并重启'}
                </>
              ) : (
                <>
                  <FolderOpen className="w-4 h-4" />
                  在文件夹中打开安装包
                </>
              )}
            </button>
          ) : result?.hasUpdate && result.downloadUrl ? (
            <button type="button" onClick={() => void handleDownload()} className="hig-btn-primary">
              <Download className="w-4 h-4" />
              立即下载 v{result.latestVersion}
            </button>
          ) : (
            <button
              type="button"
              disabled={checking}
              onClick={onCheckAgain}
              className="hig-btn-primary"
            >
              <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
              {checking ? '正在检查...' : '重新检查'}
            </button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {checking ? (
          <div className="py-8 text-center space-y-2.5 text-[#6e6e73]">
            <RefreshCw className="w-7 h-7 mx-auto text-[#0071e3] animate-spin" />
            <div className="text-[13.5px]">正在连接更新源检查最新版本...</div>
          </div>
        ) : !result ? (
          <div className="py-6 text-center text-[13.5px] text-[#6e6e73]">
            点击下方「重新检查」获取最新版本信息。
          </div>
        ) : result.error ? (
          <div className="rounded-xl bg-[#b25e09]/[0.08] border border-[#b25e09]/20 p-4 space-y-2">
            <div className="flex items-start gap-2 text-[13.5px] font-medium text-[#8a4706]">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{result.error}</span>
            </div>
            <div className="text-[12px] text-[#6e6e73] pl-6">
              当前运行版本：<span className="font-mono font-medium">v{result.currentVersion}</span>
            </div>
            {result.releasePageUrl && (
              <div className="pl-6 pt-1">
                <button
                  type="button"
                  onClick={() => void handleOpenExternal(result.releasePageUrl)}
                  className="inline-flex items-center gap-1 text-[12.5px] text-[#0071e3] hover:underline cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  在浏览器中查看发布页
                </button>
              </div>
            )}
          </div>
        ) : !result.hasUpdate ? (
          <div className="rounded-xl bg-[#1b8a4b]/[0.07] border border-[#1b8a4b]/20 p-5 text-center space-y-1.5">
            <CheckCircle2 className="w-8 h-8 mx-auto text-[#1b8a4b]" />
            <div className="text-[15px] font-semibold text-[#1d1d1f]">当前已是最新版本</div>
            <div className="text-[13px] text-[#6e6e73]">
              本地版本 <span className="font-mono font-medium">v{result.currentVersion}</span> · 远程最新{' '}
              <span className="font-mono font-medium">v{result.latestVersion}</span>
            </div>
          </div>
        ) : (
          <div className="space-y-3.5">
            <div className="rounded-xl bg-[#0071e3]/[0.07] border border-[#0071e3]/20 p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[15px] font-semibold text-[#1d1d1f]">
                  发现新版本 v{result.latestVersion}
                </div>
                <div className="text-[12.5px] text-[#6e6e73] mt-0.5">
                  当前版本 v{result.currentVersion}
                  {result.publishedAt
                    ? ` · 发布于 ${new Date(result.publishedAt).toLocaleDateString('zh-CN')}`
                    : ''}
                </div>
              </div>
              {result.releasePageUrl && (
                <button
                  type="button"
                  onClick={() => void handleOpenExternal(result.releasePageUrl)}
                  className="inline-flex items-center gap-1 text-[12px] text-[#0071e3] hover:underline shrink-0 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  发布页
                </button>
              )}
            </div>

            <div className="rounded-xl bg-[#f5f5f7] p-4 space-y-1.5">
              <div className="text-[12px] font-semibold text-[#6e6e73]">更新内容（{result.releaseName}）</div>
              <div className="text-[13px] text-[#1d1d1f] whitespace-pre-wrap leading-relaxed max-h-[180px] scroll-region">
                {result.releaseNotes}
              </div>
            </div>

            {!result.downloadUrl && (
              <div className="text-[12.5px] text-[#b25e09]">
                该 Release 暂未匹配到当前系统架构的安装包，请点击右上角「发布页」手动下载。
              </div>
            )}

            {downloadState && downloadState.status === 'downloading' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[12px] text-[#424245]">
                  <span>正在下载：{result.assetName || '更新安装包'}</span>
                  <span className="font-mono">
                    {formatBytes(downloadState.transferredBytes)}
                    {downloadState.totalBytes > 0
                      ? ` / ${formatBytes(downloadState.totalBytes)} (${downloadState.percent}%)`
                      : ''}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-black/[0.08] overflow-hidden">
                  <div
                    className="h-full bg-[#0071e3] transition-all duration-150"
                    style={{ width: `${Math.max(4, downloadState.percent)}%` }}
                  />
                </div>
              </div>
            )}

            {isCompleted && (
              <div className="rounded-lg bg-[#1b8a4b]/10 px-3.5 py-2.5 text-[12.5px] text-[#1b8a4b]">
                安装包已保存至：<span className="font-mono break-all">{downloadState.filePath}</span>
              </div>
            )}

            {downloadState?.status === 'error' && downloadState.error && (
              <div className="rounded-lg bg-[#d70015]/10 px-3.5 py-2.5 text-[12.5px] text-[#d70015]">
                下载出错：{downloadState.error}
              </div>
            )}
          </div>
        )}
      </div>
    </NativeDialog>
  );
}
