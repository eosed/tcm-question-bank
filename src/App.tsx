import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  BookMarked,
  FileCheck2,
  FilePlus2,
  ListChecks,
  Users,
  AlertTriangle,
} from 'lucide-react';
import type { MajorWithChapters, SystemInfoDTO, UpdateCheckResult, UserDTO } from '@shared/types';
import { api, getStoredToken, setAuthRevokedHandler, setStoredToken } from '@/api/client';
import { AppShell, type NavItem } from '@/components/AppShell';
import { ToastProvider, useToast } from '@/components/Toast';
import { UpdateDialog } from '@/components/UpdateDialog';
import { LoginPage } from '@/pages/LoginPage';
import { CoverageDashboard } from '@/pages/admin/CoverageDashboard';
import { QuestionBankPage } from '@/pages/admin/QuestionBankPage';
import { PaperCenterPage } from '@/pages/admin/PaperCenterPage';
import { TeacherManagePage } from '@/pages/admin/TeacherManagePage';
import { ChangePasswordModal, SettingsModal } from '@/pages/admin/SettingsModal';
import { TeacherSubmitPage } from '@/pages/teacher/TeacherSubmitPage';
import { TeacherQuestionsPage } from '@/pages/teacher/TeacherQuestionsPage';

function WorkspaceApp() {
  const { showToast } = useToast();
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<UserDTO | null>(null);
  const [majors, setMajors] = useState<MajorWithChapters[]>([]);
  const [systemInfo, setSystemInfo] = useState<SystemInfoDTO | null>(null);
  const [activeNav, setActiveNav] = useState<string>('coverage');
  const [jumpMajorId, setJumpMajorId] = useState<number | null>(null);
  const [teacherRefreshTick, setTeacherRefreshTick] = useState(0);

  const [showSettings, setShowSettings] = useState(false);
  const [showChangePwd, setShowChangePwd] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [togglingLan, setTogglingLan] = useState(false);

  const handleLogout = useCallback(() => {
    setStoredToken('');
    setUser(null);
    setMajors([]);
  }, []);

  useEffect(() => {
    setAuthRevokedHandler((message) => {
      setStoredToken('');
      setUser(null);
      setMajors([]);
      showToast(message || '登录已失效，请重新登录', 'error');
    });
    return () => setAuthRevokedHandler(null);
  }, [showToast]);

  useEffect(() => {
    if (!user || user.role !== 'teacher') return;
    const interval = window.setInterval(() => {
      api.me().catch(() => {});
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [user]);

  const runUpdateCheck = useCallback(async (silent = false) => {
    if (!window.electronAPI?.checkForUpdates) return;
    if (!silent) {
      setShowUpdateModal(true);
    }
    setCheckingUpdate(true);
    try {
      const res = await window.electronAPI.checkForUpdates();
      setUpdateResult(res);
    } catch (err) {
      if (!silent) {
        showToast((err as Error).message, 'error');
      }
    } finally {
      setCheckingUpdate(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (!window.electronAPI?.getUpdaterConfig) return;
    const timer = window.setTimeout(() => {
      window.electronAPI
        ?.getUpdaterConfig()
        .then((cfg) => {
          if (cfg.autoCheckOnStartup) {
            void runUpdateCheck(true);
          }
        })
        .catch(() => {});
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [runUpdateCheck]);

  const loadWorkspaceData = useCallback(async () => {
    const [chRes, sysRes] = await Promise.all([api.getChapters(), api.getSystemInfo()]);
    setMajors(chRes.majors);
    setSystemInfo(sysRes);
  }, []);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }
    api
      .me()
      .then(async (res) => {
        setUser(res.user);
        setActiveNav(res.user.role === 'admin' ? 'coverage' : 'submit');
        await loadWorkspaceData();
      })
      .catch(() => {
        setStoredToken('');
        setUser(null);
      })
      .finally(() => setBooting(false));
  }, [loadWorkspaceData]);

  const handleLoggedIn = async (loggedUser: UserDTO) => {
    setUser(loggedUser);
    setActiveNav(loggedUser.role === 'admin' ? 'coverage' : 'submit');
    try {
      await loadWorkspaceData();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleKickAllTeachers = async () => {
    try {
      const res = await api.kickAllTeachers();
      showToast(`已将所有教师强制踢下线（共 ${res.affectedCount} 个教师账号）`, 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleToggleLanAccess = async (nextEnabled: boolean) => {
    setTogglingLan(true);
    try {
      const res = await api.setLanAccess(nextEnabled, !nextEnabled);
      setSystemInfo((prev) => (prev ? { ...prev, lanAccessEnabled: res.lanAccessEnabled } : prev));
      if (!nextEnabled) {
        showToast(
          `已关闭局域网外部连接并断开全部教师会话（共 ${res.kickedCount} 个教师账号）`,
          'info'
        );
      } else {
        showToast('已重新开启局域网连接，教师端现可正常接入', 'success');
      }
      window.setTimeout(() => {
        void loadWorkspaceData().catch(() => {});
      }, 300);
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setTogglingLan(false);
    }
  };

  const handleBackup = async () => {
    const url = api.getBackupUrl();
    if (window.electronAPI?.saveDownloadFile) {
      const stamp = new Date().toISOString().slice(0, 10);
      const res = await window.electronAPI.saveDownloadFile({
        defaultName: `题库完整备份-${stamp}.zip`,
        url,
        token: getStoredToken(),
      });
      if (res.error) showToast(res.error, 'error');
      else if (!res.canceled) showToast('完整数据备份已保存', 'success');
      return;
    }
    window.open(url, '_blank');
  };

  if (booting) {
    return (
      <div className="h-full flex items-center justify-center bg-[#f5f5f7] text-[#6e6e73] text-[14px]">
        正在加载题库系统...
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <LoginPage
          onLoggedIn={handleLoggedIn}
          hasUpdate={Boolean(updateResult?.hasUpdate)}
          latestVersion={updateResult?.latestVersion}
          onCheckUpdate={
            window.electronAPI ? () => void runUpdateCheck(false) : undefined
          }
        />
        <UpdateDialog
          open={showUpdateModal}
          onClose={() => setShowUpdateModal(false)}
          result={updateResult}
          checking={checkingUpdate}
          onCheckAgain={() => void runUpdateCheck(false)}
        />
      </>
    );
  }

  const adminNav: NavItem[] = [
    { id: 'coverage', label: '覆盖概览', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'bank', label: '题库管理', icon: <BookMarked className="w-4 h-4" /> },
    { id: 'papers', label: '组卷中心', icon: <FileCheck2 className="w-4 h-4" /> },
    { id: 'teachers', label: '教师权限', icon: <Users className="w-4 h-4" /> },
  ];

  const teacherNav: NavItem[] = [
    { id: 'submit', label: '录入新题', icon: <FilePlus2 className="w-4 h-4" /> },
    { id: 'my-questions', label: '我的题目', icon: <ListChecks className="w-4 h-4" /> },
  ];

  return (
    <AppShell
      user={user}
      navItems={user.role === 'admin' ? adminNav : teacherNav}
      activeNav={activeNav}
      onSelectNav={setActiveNav}
      systemInfo={systemInfo}
      onOpenSettings={user.role === 'admin' ? () => setShowSettings(true) : undefined}
      onDownloadBackup={user.role === 'admin' ? () => void handleBackup() : undefined}
      onKickAllTeachers={user.role === 'admin' ? () => void handleKickAllTeachers() : undefined}
      onToggleLanAccess={
        user.role === 'admin' ? (nextEnabled) => void handleToggleLanAccess(nextEnabled) : undefined
      }
      togglingLan={togglingLan}
      onOpenChangePassword={() => setShowChangePwd(true)}
      onCheckUpdate={window.electronAPI ? () => void runUpdateCheck(false) : undefined}
      hasUpdate={Boolean(updateResult?.hasUpdate)}
      latestVersion={updateResult?.latestVersion}
      onLogout={handleLogout}
    >
      {user.mustChangePassword && (
        <div className="mb-5 rounded-xl bg-[#b25e09]/10 border border-[#b25e09]/20 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#8a4706]">
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            当前仍在使用默认管理员初始密码，建议立即修改以确保题库安全。
          </span>
          <button
            type="button"
            onClick={() => setShowChangePwd(true)}
            className="text-[#0071e3] font-medium hover:underline cursor-pointer"
          >
            立即修改密码
          </button>
        </div>
      )}

      {user.role === 'admin' ? (
        <>
          {activeNav === 'coverage' && (
            <CoverageDashboard
              majors={majors}
              onGoToQuestionBank={(_mId) => {
                setActiveNav('bank');
              }}
              onRefreshMajors={loadWorkspaceData}
            />
          )}
          {activeNav === 'bank' && (
            <QuestionBankPage
              majors={majors}
              initialMajorId={jumpMajorId}
              onRefreshMajors={loadWorkspaceData}
            />
          )}
          {activeNav === 'papers' && <PaperCenterPage majors={majors} />}
          {activeNav === 'teachers' && <TeacherManagePage majors={majors} />}
        </>
      ) : (
        <>
          {activeNav === 'submit' && (
            <TeacherSubmitPage
              majors={majors}
              onQuestionCreated={() => setTeacherRefreshTick((n) => n + 1)}
            />
          )}
          {activeNav === 'my-questions' && (
            <TeacherQuestionsPage majors={majors} refreshTick={teacherRefreshTick} />
          )}
        </>
      )}

      <SettingsModal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        onSaved={() => void loadWorkspaceData()}
        onRestored={handleLogout}
        onTriggerCheckUpdate={() => void runUpdateCheck(false)}
      />
      <ChangePasswordModal
        open={showChangePwd}
        onClose={() => setShowChangePwd(false)}
        onChanged={() => setUser((u) => (u ? { ...u, mustChangePassword: false } : null))}
      />
      <UpdateDialog
        open={showUpdateModal}
        onClose={() => setShowUpdateModal(false)}
        result={updateResult}
        checking={checkingUpdate}
        onCheckAgain={() => void runUpdateCheck(false)}
        onOpenSettings={user.role === 'admin' ? () => setShowSettings(true) : undefined}
      />
    </AppShell>
  );
}

export function App() {
  return (
    <ToastProvider>
      <WorkspaceApp />
    </ToastProvider>
  );
}
