import React, { useEffect, useState } from 'react';
import { FolderOpen, RefreshCw, RotateCcw } from 'lucide-react';
import type { AppSettingsDTO, UpdaterConfig, UpdateSourceMode } from '@shared/types';
import { api } from '@/api/client';
import { NativeDialog } from '@/components/NativeDialog';
import { useToast } from '@/components/Toast';

export function SettingsModal({
  open,
  onClose,
  onSaved,
  onRestored,
  onTriggerCheckUpdate,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  onRestored?: () => void;
  onTriggerCheckUpdate?: () => void;
}) {
  const { showToast } = useToast();
  const [settings, setSettings] = useState<AppSettingsDTO>({
    institutionName: '智能医学学院',
    lanPort: 18080,
    answerSpaceLines: 8,
  });
  const [updaterCfg, setUpdaterCfg] = useState<UpdaterConfig>({
    source: 'github',
    githubRepo: 'eosed/tcm-question-bank',
    customManifestUrl: '',
    autoCheckOnStartup: true,
  });
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [dataDir, setDataDir] = useState('');

  useEffect(() => {
    if (!open) return;
    api
      .getSettings()
      .then((res) => setSettings(res.settings))
      .catch(() => {});
    window.electronAPI
      ?.getHostStatus()
      .then((st) => setDataDir(st.dataDir ?? ''))
      .catch(() => {});
    window.electronAPI
      ?.getUpdaterConfig()
      .then((cfg) => setUpdaterCfg(cfg))
      .catch(() => {});
  }, [open]);

  const handleRestore = async () => {
    if (!window.electronAPI?.restoreBackupZip) return;
    setRestoring(true);
    try {
      const res = await window.electronAPI.restoreBackupZip();
      if (res.error) {
        showToast(res.error, 'error');
      } else if (res.restored) {
        showToast(
          `备份恢复成功（共 ${res.info?.questionCount ?? 0} 题），请使用恢复后的账号重新登录`,
          'success'
        );
        onClose();
        onRestored?.();
      }
    } finally {
      setRestoring(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.updateSettings(settings);
      if (window.electronAPI?.saveUpdaterConfig) {
        await window.electronAPI.saveUpdaterConfig(updaterCfg);
      }
      if (window.electronAPI?.restartHost) {
        await window.electronAPI.restartHost(settings.lanPort);
      }
      showToast('系统设置已保存', 'success');
      onSaved();
      onClose();
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <NativeDialog open={open} onClose={onClose} title="系统设置" maxWidthClass="max-w-lg">
      <form onSubmit={handleSave} className="space-y-4">
        <div>
          <label htmlFor="st-inst" className="block text-[13px] font-medium text-[#1d1d1f] mb-1">
            试卷抬头学院名称
          </label>
          <input
            id="st-inst"
            type="text"
            required
            value={settings.institutionName}
            onChange={(e) => setSettings((s) => ({ ...s, institutionName: e.target.value }))}
            className="hig-input"
          />
        </div>

        <div>
          <label htmlFor="st-port" className="block text-[13px] font-medium text-[#1d1d1f] mb-1">
            局域网服务端口（默认 18080）
          </label>
          <input
            id="st-port"
            type="number"
            min={1024}
            max={65535}
            value={settings.lanPort}
            onChange={(e) => setSettings((s) => ({ ...s, lanPort: Number(e.target.value) || 18080 }))}
            className="hig-input"
          />
        </div>

        <div>
          <label htmlFor="st-lines" className="block text-[13px] font-medium text-[#1d1d1f] mb-1">
            问答题 / 实践题默认作答留白行数
          </label>
          <input
            id="st-lines"
            type="number"
            min={3}
            max={20}
            value={settings.answerSpaceLines}
            onChange={(e) =>
              setSettings((s) => ({ ...s, answerSpaceLines: Number(e.target.value) || 8 }))
            }
            className="hig-input"
          />
        </div>

        {Boolean(window.electronAPI) && (
          <div className="pt-3 border-t border-black/[0.06] space-y-3">
            <div className="rounded-xl bg-[#f5f5f7] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[#1d1d1f]">软件更新源配置</span>
                {onTriggerCheckUpdate && (
                  <button
                    type="button"
                    onClick={async () => {
                      await window.electronAPI!.saveUpdaterConfig(updaterCfg);
                      onClose();
                      onTriggerCheckUpdate();
                    }}
                    className="inline-flex items-center gap-1 text-[12px] text-[#0071e3] font-medium hover:underline cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    保存并立即检查
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 text-[12.5px]">
                {(
                  [
                    { value: 'github', label: 'GitHub Releases（默认）' },
                    { value: 'custom', label: '自定义更新源 (JSON)' },
                  ] as Array<{ value: UpdateSourceMode; label: string }>
                ).map((opt) => (
                  <label
                    key={opt.value}
                    className={`flex items-center gap-2 rounded-lg px-2.5 py-2 border cursor-pointer ${
                      updaterCfg.source === opt.value
                        ? 'bg-white border-[#0071e3] text-[#0071e3] font-medium'
                        : 'bg-white/60 border-black/[0.08] text-[#424245]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="updateSource"
                      checked={updaterCfg.source === opt.value}
                      onChange={() => setUpdaterCfg((c) => ({ ...c, source: opt.value }))}
                      className="accent-[#0071e3]"
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>

              {updaterCfg.source === 'github' ? (
                <div>
                  <label htmlFor="st-gh-repo" className="block text-[12px] text-[#6e6e73] mb-1">
                    GitHub 仓库（格式：用户名/仓库名）
                  </label>
                  <input
                    id="st-gh-repo"
                    type="text"
                    value={updaterCfg.githubRepo}
                    onChange={(e) =>
                      setUpdaterCfg((c) => ({ ...c, githubRepo: e.target.value }))
                    }
                    placeholder="eosed/tcm-question-bank"
                    className="hig-input font-mono text-[12.5px]"
                  />
                </div>
              ) : (
                <div>
                  <label htmlFor="st-custom-url" className="block text-[12px] text-[#6e6e73] mb-1">
                    自定义更新清单 URL（JSON 文件地址）
                  </label>
                  <input
                    id="st-custom-url"
                    type="url"
                    value={updaterCfg.customManifestUrl}
                    onChange={(e) =>
                      setUpdaterCfg((c) => ({ ...c, customManifestUrl: e.target.value }))
                    }
                    placeholder="http://192.168.1.100:8080/update-manifest.json"
                    className="hig-input font-mono text-[12.5px]"
                  />
                </div>
              )}

              <label className="inline-flex items-center gap-2 text-[12px] text-[#424245] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={updaterCfg.autoCheckOnStartup}
                  onChange={(e) =>
                    setUpdaterCfg((c) => ({ ...c, autoCheckOnStartup: e.target.checked }))
                  }
                  className="w-3.5 h-3.5 accent-[#0071e3]"
                />
                启动软件时自动检查新版本
              </label>
            </div>

            {dataDir && (
              <div className="rounded-lg bg-[#f5f5f7] px-3 py-2 text-[11.5px] text-[#6e6e73] space-y-1">
                <div className="font-medium text-[#1d1d1f]">本机题库数据目录</div>
                <div className="font-mono break-all text-[#424245]">{dataDir}</div>
                <div>便携版与安装版均保存于本机此目录；更换电脑请使用备份与恢复迁移。</div>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => window.electronAPI!.openDataDir()}
                className="hig-btn-secondary w-full text-[12.5px]"
              >
                <FolderOpen className="w-4 h-4 text-[#0071e3]" />
                打开本地数据目录
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={() => void handleRestore()}
                className="hig-btn-secondary w-full text-[12.5px] text-[#b25e09]"
              >
                <RotateCcw className="w-4 h-4" />
                {restoring ? '正在恢复...' : '从备份恢复 (.zip)'}
              </button>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="hig-btn-secondary">
            取消
          </button>
          <button type="submit" disabled={saving} className="hig-btn-primary">
            {saving ? '保存中...' : '保存设置'}
          </button>
        </div>
      </form>
    </NativeDialog>
  );
}

export function ChangePasswordModal({
  open,
  onClose,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const { showToast } = useToast();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      showToast('两次输入的新密码不一致', 'error');
      return;
    }
    setSaving(true);
    try {
      await api.changePassword(currentPassword, newPassword);
      showToast('密码已更新', 'success');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onChanged?.();
      onClose();
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <NativeDialog open={open} onClose={onClose} title="修改登录密码" maxWidthClass="max-w-sm">
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label htmlFor="cp-old" className="block text-[13px] font-medium text-[#1d1d1f] mb-1">
            当前密码
          </label>
          <input
            id="cp-old"
            type="password"
            required
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="hig-input"
          />
        </div>
        <div>
          <label htmlFor="cp-new" className="block text-[13px] font-medium text-[#1d1d1f] mb-1">
            新密码（至少 6 位）
          </label>
          <input
            id="cp-new"
            type="text"
            required
            minLength={6}
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="hig-input"
          />
        </div>
        <div>
          <label htmlFor="cp-cfm" className="block text-[13px] font-medium text-[#1d1d1f] mb-1">
            确认新密码
          </label>
          <input
            id="cp-cfm"
            type="password"
            required
            minLength={6}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="hig-input"
          />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="hig-btn-secondary">
            取消
          </button>
          <button type="submit" disabled={saving} className="hig-btn-primary">
            {saving ? '更新中...' : '确认修改'}
          </button>
        </div>
      </form>
    </NativeDialog>
  );
}
