import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Server, CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react';
import type { UserDTO } from '@shared/types';
import {
  api,
  getStoredLoginMode,
  getStoredServerUrl,
  setStoredLoginMode,
  setStoredServerUrl,
  setStoredToken,
} from '@/api/client';
import { SegmentedControl } from '@/components/SegmentedControl';

interface LoginPageProps {
  onLoggedIn: (user: UserDTO) => void;
  hasUpdate?: boolean;
  latestVersion?: string;
  onCheckUpdate?: () => void;
}

export function LoginPage({
  onLoggedIn,
  hasUpdate,
  latestVersion,
  onCheckUpdate,
}: LoginPageProps) {
  const isDesktop = Boolean(window.electronAPI?.isDesktop);
  const [mode, setMode] = useState<'host' | 'client'>(() =>
    isDesktop ? getStoredLoginMode() : 'client'
  );
  const [hostLocalUrl, setHostLocalUrl] = useState('http://127.0.0.1:18080');
  const [hostLanUrls, setHostLanUrls] = useState<string[]>([]);
  const [hostError, setHostError] = useState<string | undefined>();

  const [serverUrl, setServerUrl] = useState(() => getStoredServerUrl());
  const [testState, setTestState] = useState<'idle' | 'ok' | 'fail'>('idle');
  const [testMsg, setTestMsg] = useState('');

  const [username, setUsername] = useState(() => (mode === 'host' ? 'admin' : ''));
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (window.electronAPI?.getHostStatus) {
      window.electronAPI.getHostStatus().then((status) => {
        setHostLocalUrl(status.localUrl);
        setHostLanUrls(status.lanUrls);
        setHostError(status.error);
      });
    }
  }, []);

  const handleModeChange = (next: 'host' | 'client') => {
    setMode(next);
    setStoredLoginMode(next);
    setErrorMsg('');
    setTestState('idle');
    if (next === 'host' && !username) setUsername('admin');
    if (next === 'client' && username === 'admin') setUsername('');
  };

  const targetUrl =
    isDesktop && mode === 'host'
      ? hostLocalUrl
      : serverUrl.trim().replace(/\/+$/, '') || window.location.origin;

  const handleTestConnection = async () => {
    setTestState('idle');
    setTestMsg('');
    try {
      const res = await api.health(targetUrl);
      setTestState('ok');
      setTestMsg(`连接成功 · ${res.institutionName}`);
    } catch (err) {
      setTestState('fail');
      setTestMsg((err as Error).message);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSubmitting(true);
    try {
      const res = await api.login(username.trim(), password, targetUrl);
      setStoredServerUrl(targetUrl);
      setStoredLoginMode(mode);
      setStoredToken(res.token);
      onLoggedIn(res.user);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-full w-full flex items-center justify-center bg-[#f5f5f7] px-6 py-10">
      <div className="w-full max-w-[432px] space-y-6">
        <div className="text-center space-y-2.5">
          <img
            src="./logo.png"
            alt="智能医学学院院徽"
            className="w-16 h-16 mx-auto rounded-full object-contain drop-shadow-sm"
          />
          <h1 className="text-[22px] font-semibold tracking-tight text-[#1d1d1f] m-0">
            智能医学学学院 · 题库与组卷系统
          </h1>
          <p className="text-[13px] text-[#6e6e73] m-0">
            多专业教材题库 · 分章权限隔离 · 三年防重 AB 卷
          </p>
        </div>

        <div className="hig-card p-7 space-y-5">
          {isDesktop && (
            <SegmentedControl<'host' | 'client'>
              ariaLabel="选择登录形态"
              value={mode}
              onChange={handleModeChange}
              fullWidth
              options={[
                { value: 'host', label: '管理员主机（本机）' },
                { value: 'client', label: '连接局域网主机（教师）' },
              ]}
            />
          )}

          {isDesktop && mode === 'host' && (
            <div className="rounded-[10px] bg-[#f5f5f7] px-3.5 py-2.5 text-[12.5px] text-[#424245]">
              {hostError ? (
                <div className="text-[#b25e09]">{hostError}</div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[#1b8a4b] font-medium">
                    <Server className="w-3.5 h-3.5" />
                    本机局域网服务已就绪
                  </span>
                  <span className="font-mono text-[12px] text-[#6e6e73] truncate">
                    {hostLanUrls[0] ?? hostLocalUrl}
                  </span>
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {(!isDesktop || mode === 'client') && (
              <div>
                <label
                  htmlFor="login-server"
                  className="block text-[13px] font-medium text-[#1d1d1f] mb-1.5"
                >
                  管理员主机地址
                </label>
                <div className="flex gap-2">
                  <input
                    id="login-server"
                    name="serverUrl"
                    type="url"
                    required
                    value={serverUrl}
                    onChange={(e) => {
                      setServerUrl(e.target.value);
                      setTestState('idle');
                    }}
                    placeholder="例如 http://192.168.1.105:18080"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="hig-input font-mono text-[13px]"
                  />
                  <button
                    type="button"
                    onClick={handleTestConnection}
                    className="hig-btn-secondary shrink-0 text-[13px]"
                  >
                    测连通
                  </button>
                </div>
                {testState !== 'idle' && (
                  <p
                    className={`mt-1.5 text-[12px] flex items-center gap-1 mb-0 ${
                      testState === 'ok' ? 'text-[#1b8a4b]' : 'text-[#d70015]'
                    }`}
                  >
                    {testState === 'ok' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    {testMsg}
                  </p>
                )}
              </div>
            )}

            <div>
              <label
                htmlFor="login-username"
                className="block text-[13px] font-medium text-[#1d1d1f] mb-1.5"
              >
                登录账号
              </label>
              <input
                id="login-username"
                name="username"
                type="text"
                required
                autoComplete="username"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={mode === 'host' ? 'admin' : '请输入管理员发放的教师账号'}
                className="hig-input"
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-[13px] font-medium text-[#1d1d1f] mb-1.5"
              >
                登录密码
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入密码"
                  className="hig-input pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-pressed={showPassword}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 inline-flex items-center justify-center rounded-md text-[#6e6e73] hover:text-[#1d1d1f] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="rounded-lg bg-[#d70015]/8 border border-[#d70015]/20 px-3.5 py-2.5 text-[13px] text-[#d70015]"
              >
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="hig-btn-primary w-full min-h-[42px] text-[14.5px]"
            >
              {submitting ? '正在登录...' : '登录进入系统'}
            </button>
          </form>

          {mode === 'host' && (
            <p className="text-[12px] text-[#86868b] text-center m-0">
              首次使用管理员默认账号 <code className="text-[#424245]">admin</code>，初始密码{' '}
              <code className="text-[#424245]">Admin@123456</code>
            </p>
          )}
        </div>

        <div className="flex items-center justify-center gap-3 text-[12px] text-[#86868b]">
          <span>版本 v0.9.0-beta</span>
          {onCheckUpdate && (
            <>
              <span>·</span>
              <button
                type="button"
                onClick={onCheckUpdate}
                className={`inline-flex items-center gap-1 cursor-pointer hover:underline ${
                  hasUpdate ? 'text-[#0071e3] font-medium' : 'text-[#6e6e73]'
                }`}
              >
                <RefreshCw className="w-3 h-3" />
                {hasUpdate && latestVersion ? `发现新版本 v${latestVersion}` : '检查更新'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
