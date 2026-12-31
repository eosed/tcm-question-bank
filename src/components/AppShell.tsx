import React, { useState } from 'react';
import {
  Copy,
  Database,
  LogOut,
  Settings,
  Wifi,
  WifiOff,
  UserX,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import type { SystemInfoDTO, UserDTO } from '@shared/types';
import { useToast } from './Toast';

export interface NavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
}

interface AppShellProps {
  user: UserDTO;
  navItems: NavItem[];
  activeNav: string;
  onSelectNav: (id: string) => void;
  systemInfo: SystemInfoDTO | null;
  onOpenSettings?: () => void;
  onDownloadBackup?: () => void;
  onKickAllTeachers?: () => void;
  onToggleLanAccess?: (nextEnabled: boolean) => void;
  togglingLan?: boolean;
  onOpenChangePassword: () => void;
  onCheckUpdate?: () => void;
  hasUpdate?: boolean;
  latestVersion?: string;
  onLogout: () => void;
  children: React.ReactNode;
}

export function AppShell({
  user,
  navItems,
  activeNav,
  onSelectNav,
  systemInfo,
  onOpenSettings,
  onDownloadBackup,
  onKickAllTeachers,
  onToggleLanAccess,
  togglingLan,
  onOpenChangePassword,
  onCheckUpdate,
  hasUpdate,
  latestVersion,
  onLogout,
  children,
}: AppShellProps) {
  const { showToast } = useToast();
  const [selectedUrlIdx, setSelectedUrlIdx] = useState(0);
  const lanUrls = systemInfo?.lanUrls ?? [];
  const lanOpen = systemInfo?.lanAccessEnabled !== false;
  const safeIdx = Math.min(selectedUrlIdx, Math.max(0, lanUrls.length - 1));
  const primaryLanUrl = lanUrls[safeIdx] ?? '';

  const handleCopyLan = async () => {
    if (!primaryLanUrl) return;
    try {
      await navigator.clipboard.writeText('http://localhost:18080');
      showToast(`已复制局域网地址：${primaryLanUrl}`, 'success');
    } catch {
      showToast(`局域网地址：${primaryLanUrl}`, 'info');
    }
  };

  return (
    <div className="flex h-full w-full overflow-hidden bg-[#fafafa]">
      <aside className="w-[232px] shrink-0 flex flex-col bg-[#f5f5f7] border-r border-black/[0.08] select-none">
        <div className="px-4 pt-5 pb-4">
          <div className="flex items-center gap-2.5">
            <img
              src="./logo.png"
              alt="智能医学学院院徽"
              className="w-9 h-9 rounded-full object-contain shrink-0"
            />
            <div className="min-w-0">
              <div className="text-[13.5px] font-semibold text-[#1d1d1f] truncate">
                智能医学学院
              </div>
              <div className="text-[11px] text-[#6e6e73] truncate">
                {user.role === 'admin' ? '题库管理端' : '出题教师端'}
              </div>
            </div>
          </div>
        </div>

        <nav aria-label="主导航" className="px-3 flex-1 flex flex-col gap-1 scroll-region">
          {navItems.map((item) => {
            const active = item.id === activeNav;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectNav(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 min-h-[38px] rounded-[9px] text-[13.5px] font-medium cursor-pointer transition-colors text-left ${
                  !active
                    ? 'bg-[#0071e3]/10 text-[#1d1d1f]'
                    : 'text-[#6e6e73] hover:bg-black/[0.04]'
                }`}
              >
                <span className={!active ? 'text-[#0071e3]' : 'text-[#86868b]'}>{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-black/[0.07] space-y-2.5">
          {user.role === 'admin' && primaryLanUrl && (
            <div className="rounded-[10px] bg-white/85 border border-black/[0.06] px-3 py-2.5 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[#6e6e73]">
                {lanOpen ? (
                  <span className="inline-flex items-center gap-1 font-medium text-[#1b8a4b]">
                    <Wifi className="w-3 h-3" />
                    局域网服务在线
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-medium text-[#d70015]">
                    <WifiOff className="w-3 h-3" />
                    外部连接已关闭
                  </span>
                )}
                {lanOpen && (
                  <button
                    type="button"
                    onClick={handleCopyLan}
                    className="inline-flex items-center gap-1 text-[#0071e3] hover:underline cursor-pointer"
                    title="复制局域网连接地址发给教师"
                  >
                    <Copy className="w-3 h-3" />
                    复制
                  </button>
                )}
              </div>
              {lanOpen ? (
                lanUrls.length > 1 ? (
                  <select
                    aria-label="切换局域网网卡地址"
                    value={safeIdx}
                    onChange={(e) => setSelectedUrlIdx(Number(e.target.value))}
                    className="w-full text-[11px] font-mono text-[#1d1d1f] bg-[#f5f5f7] border border-black/[0.08] rounded-md px-1.5 py-1 outline-none focus:border-[#0071e3]"
                  >
                    {lanUrls.map((url, idx) => (
                      <option key={url} value={idx}>
                        {url}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="text-[11.5px] font-mono text-[#1d1d1f] truncate" title={primaryLanUrl}>
                    {primaryLanUrl}
                  </div>
                )
              ) : (
                <div className="text-[11px] text-[#86868b]">
                  当前仅限本机管理员使用，教师无法连入
                </div>
              )}

              {(onKickAllTeachers || onToggleLanAccess) && (
                <div className="flex items-center gap-1.5 pt-1 border-t border-black/[0.05]">
                  {onKickAllTeachers && (
                    <button
                      type="button"
                      onClick={onKickAllTeachers}
                      className="flex-1 inline-flex items-center justify-center gap-1 min-h-[26px] rounded-md bg-[#f5f5f7] hover:bg-[#b25e09]/12 hover:text-[#b25e09] text-[11px] text-[#424245] cursor-pointer transition-colors"
                      title="强制所有已登录的教师立即下线"
                    >
                      <UserX className="w-3 h-3" />
                      踢下线
                    </button>
                  )}
                  {onToggleLanAccess && (
                    <button
                      type="button"
                      disabled={togglingLan}
                      onClick={() => onToggleLanAccess(!lanOpen)}
                      className={`flex-1 inline-flex items-center justify-center gap-1 min-h-[26px] rounded-md text-[11px] cursor-pointer transition-colors ${
                        lanOpen
                          ? 'bg-[#d70015]/10 text-[#d70015] hover:bg-[#d70015]/15'
                          : 'bg-[#0071e3] text-white hover:bg-[#0077ed]'
                      }`}
                    >
                      {lanOpen ? <WifiOff className="w-3 h-3" /> : <Wifi className="w-3 h-3" />}
                      {togglingLan ? '处理中' : lanOpen ? '关闭连接' : '重开连接'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {user.role === 'admin' && (
            <div className="flex items-center gap-1.5">
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[32px] rounded-lg bg-white/80 hover:bg-white border border-black/[0.08] text-[12px] text-[#1d1d1f] cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5 text-[#6e6e73]" />
                  设置
                </button>
              )}
              {onDownloadBackup && (
                <button
                  type="button"
                  onClick={onDownloadBackup}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[32px] rounded-lg bg-white/80 hover:bg-white border border-black/[0.08] text-[12px] text-[#1d1d1f] cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5 text-[#6e6e73]" />
                  备份
                </button>
              )}
            </div>
          )}

          {onCheckUpdate && (
            <button
              type="button"
              onClick={onCheckUpdate}
              className={`w-full inline-flex items-center justify-center gap-1.5 min-h-[32px] rounded-lg border text-[12px] cursor-pointer transition-colors ${
                hasUpdate
                  ? 'bg-[#0071e3] text-white border-[#0071e3] hover:bg-[#0077ed] font-medium'
                  : 'bg-white/80 hover:bg-white border-black/[0.08] text-[#424245]'
              }`}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {hasUpdate && latestVersion
                ? `发现新版本 v${latestVersion}`
                : `检查更新 (v${systemInfo?.version ?? '1.3.1'})`}
            </button>
          )}

          <div className="flex items-center justify-between px-1 pt-1">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[#1d1d1f] truncate">
                {user.displayName}
              </div>
              <div className="text-[11px] text-[#86868b] truncate">@{user.username}</div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onOpenChangePassword}
                title="修改密码"
                aria-label="修改密码"
                className="w-7 h-7 inline-flex items-center justify-center rounded-lg text-[#6e6e73] hover:bg-black/5 hover:text-[#1d1d1f] cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onLogout}
                title="退出登录"
                aria-label="退出登录"
                className="w-7 h-7 inline-flex items-center justify-center rounded-lg text-[#6e6e73] hover:bg-[#d70015]/10 hover:text-[#d70015] cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      <main className="flex-1 min-w-0 h-full scroll-region">
        <div className="max-w-[1160px] mx-auto px-8 py-7">{children}</div>
      </main>
    </div>
  );
}
