import React, { useCallback, useEffect, useState } from 'react';
import {
  KeyRound,
  LogOut,
  Save,
  UserPlus,
  UserX,
  UserCheck,
  Trash2,
  Shield,
} from 'lucide-react';
import type { MajorWithChapters, TeacherSummaryDTO } from '@shared/types';
import { api } from '@/api/client';
import { SegmentedControl } from '@/components/SegmentedControl';
import { NativeDialog } from '@/components/NativeDialog';
import { useToast } from '@/components/Toast';

interface TeacherManagePageProps {
  majors: MajorWithChapters[];
}

export function TeacherManagePage({ majors }: TeacherManagePageProps) {
  const { showToast } = useToast();
  const [teachers, setTeachers] = useState<TeacherSummaryDTO[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [activeMajorId, setActiveMajorId] = useState<string>(() =>
    majors[0] ? String(majors[0].id) : ''
  );
  const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set());
  const [savingPerm, setSavingPerm] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [resetTarget, setResetTarget] = useState<TeacherSummaryDTO | null>(null);
  const [resetPwd, setResetPwd] = useState('');

  const loadTeachers = useCallback(async () => {
    try {
      const res = await api.getTeachers();
      setTeachers(res.teachers);
      setSelectedId((prev) => {
        if (prev && res.teachers.some((t) => t.id === prev)) return prev;
        return res.teachers[0]?.id ?? null;
      });
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  }, [showToast]);

  useEffect(() => {
    void loadTeachers();
  }, [loadTeachers]);

  const selectedTeacher = teachers.find((t) => t.id === selectedId) ?? null;

  useEffect(() => {
    if (selectedTeacher) {
      setCheckedIds(new Set(selectedTeacher.assignedChapterIds));
    } else {
      setCheckedIds(new Set());
    }
  }, [selectedTeacher]);

  const currentMajor = majors.find((m) => String(m.id) === activeMajorId) ?? majors[0];

  useEffect(() => {
    if (majors.length > 0 && (!activeMajorId || !majors.some((m) => String(m.id) === activeMajorId))) {
      setActiveMajorId(String(majors[0].id));
    }
  }, [majors, activeMajorId]);

  const handleSavePermissions = async () => {
    if (!selectedTeacher) return;
    setSavingPerm(true);
    try {
      await api.setTeacherPermissions(selectedTeacher.id, Array.from(checkedIds));
      showToast(`已保存「${selectedTeacher.displayName}」的章节授权`, 'success');
      await loadTeachers();
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setSavingPerm(false);
    }
  };

  const handleCreateTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.createTeacher({
        username: newUsername.trim(),
        displayName: newDisplayName.trim(),
        password: newPassword,
        assignedChapterIds: [],
      });
      showToast(`已创建教师账号「${res.teacher.displayName}」，请在右侧为其勾选负责章节`, 'success');
      setShowCreate(false);
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      await loadTeachers();
      setSelectedId(res.teacher.id);
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleToggleActive = async (teacher: TeacherSummaryDTO) => {
    try {
      await api.updateTeacher(teacher.id, { isActive: !teacher.isActive });
      showToast(teacher.isActive ? '已停用该教师账号' : '已重新启用该教师账号', 'success');
      await loadTeachers();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleResetPwd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    try {
      await api.resetTeacherPassword(resetTarget.id, resetPwd);
      showToast(`已重置「${resetTarget.displayName}」的登录密码`, 'success');
      setResetTarget(null);
      setResetPwd('');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleDeleteTeacher = async (teacher: TeacherSummaryDTO) => {
    try {
      await api.deleteTeacher(teacher.id);
      showToast('教师账号已删除', 'success');
      await loadTeachers();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleKickOne = async (teacher: TeacherSummaryDTO) => {
    try {
      await api.kickTeacher(teacher.id);
      showToast(`已将「${teacher.displayName}」强制踢下线`, 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleKickAll = async () => {
    try {
      const res = await api.kickAllTeachers();
      showToast(`已强制所有教师下线（共使 ${res.affectedCount} 个教师账号会话失效）`, 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const toggleMajorAll = (select: boolean) => {
    if (!currentMajor) return;
    const next = new Set(checkedIds);
    for (const ch of currentMajor.chapters) {
      if (select) next.add(ch.id);
      else next.delete(ch.id);
      for (const s of ch.children) {
        if (select) next.add(s.id);
        else next.delete(s.id);
      }
    }
    setCheckedIds(next);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight text-[#1d1d1f] m-0">
            教师账号与分章授权
          </h1>
          <p className="text-[13.5px] text-[#6e6e73] mt-1 mb-0">
            出题教师登录后仅能看到被勾选授权的章节，且仅能管理自己上传的题目
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleKickAll()}
            className="hig-btn-secondary text-[#b25e09]"
          >
            <LogOut className="w-4 h-4" />
            全部教师踢下线
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="hig-btn-primary"
          >
            <UserPlus className="w-4 h-4" />
            新建教师账号
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-4 hig-card p-3 space-y-1">
          {teachers.length === 0 ? (
            <div className="p-8 text-center text-[13px] text-[#86868b]">
              尚未创建教师账号，点击右上角「新建教师账号」开始分配。
            </div>
          ) : (
            teachers.map((t) => {
              const active = t.id === selectedId;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedId(t.id)}
                  className={`w-full text-left px-3.5 py-3 rounded-xl transition-colors cursor-pointer ${
                    active ? 'bg-[#0071e3]/12' : 'hover:bg-black/[0.04]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[14px] font-medium ${
                        active ? 'text-[#0071e3]' : 'text-[#1d1d1f]'
                      }`}
                    >
                      {t.displayName}
                    </span>
                    {!t.isActive && (
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-[#d70015]/10 text-[#d70015]">
                        已停用
                      </span>
                    )}
                  </div>
                  <div className="text-[12px] text-[#86868b] mt-0.5 flex items-center justify-between">
                    <span>@{t.username}</span>
                    <span>
                      授权 {t.assignedChapterIds.length} 项 · 已出 {t.questionCount} 题
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="lg:col-span-8">
          {!selectedTeacher ? (
            <div className="hig-card p-12 text-center text-[#86868b]">
              请在左侧选择一位教师，或新建教师账号以分配章节权限。
            </div>
          ) : (
            <div className="hig-card overflow-hidden">
              <div className="px-6 py-4 border-b border-black/[0.07] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[16px] font-semibold text-[#1d1d1f]">
                    {selectedTeacher.displayName}
                    <span className="ml-2 text-[13px] font-normal text-[#86868b]">
                      @{selectedTeacher.username}
                    </span>
                  </div>
                  <div className="text-[12.5px] text-[#6e6e73] mt-0.5">
                    当前勾选 {checkedIds.size} 个章节节点 · 已上传 {selectedTeacher.questionCount}{' '}
                    道题
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleKickOne(selectedTeacher)}
                    className="hig-btn-secondary min-h-[32px] px-3 text-[12.5px] text-[#b25e09]"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    踢下线
                  </button>
                  <button
                    type="button"
                    onClick={() => setResetTarget(selectedTeacher)}
                    className="hig-btn-secondary min-h-[32px] px-3 text-[12.5px]"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    重置密码
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleActive(selectedTeacher)}
                    className="hig-btn-secondary min-h-[32px] px-3 text-[12.5px]"
                  >
                    {selectedTeacher.isActive ? (
                      <>
                        <UserX className="w-3.5 h-3.5 text-[#b25e09]" /> 停用
                      </>
                    ) : (
                      <>
                        <UserCheck className="w-3.5 h-3.5 text-[#1b8a4b]" /> 启用
                      </>
                    )}
                  </button>
                  {selectedTeacher.questionCount === 0 && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteTeacher(selectedTeacher)}
                      className="hig-btn-danger min-h-[32px] px-3 text-[12.5px]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      删除
                    </button>
                  )}
                </div>
              </div>

              <div className="px-6 py-3.5 bg-[#fafafa] border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-3">
                <SegmentedControl<string>
                  ariaLabel="切换授权专业"
                  value={currentMajor ? String(currentMajor.id) : ''}
                  onChange={setActiveMajorId}
                  options={majors.map((m) => ({ value: String(m.id), label: m.name }))}
                />
                <div className="flex items-center gap-3 text-[12.5px]">
                  <button
                    type="button"
                    onClick={() => toggleMajorAll(true)}
                    className="text-[#0071e3] hover:underline cursor-pointer"
                  >
                    全选本专业
                  </button>
                  <span className="text-black/20">|</span>
                  <button
                    type="button"
                    onClick={() => toggleMajorAll(false)}
                    className="text-[#6e6e73] hover:underline cursor-pointer"
                  >
                    清空本专业
                  </button>
                </div>
              </div>

              <div className="p-5 space-y-3.5 max-h-[380px] scroll-region">
                {currentMajor && currentMajor.chapters.length === 0 ? (
                  <div className="text-center py-8 text-[13px] text-[#86868b]">
                    「{currentMajor.name}」暂未导入章节目录。
                  </div>
                ) : (
                  currentMajor?.chapters.map((ch) => {
                    const groupIds = [ch.id, ...ch.children.map((s) => s.id)];
                    const allChecked = groupIds.every((id) => checkedIds.has(id));
                    return (
                      <div
                        key={ch.id}
                        className="rounded-xl border border-black/[0.07] p-4 space-y-2.5"
                      >
                        <label className="flex items-center gap-2.5 font-semibold text-[14px] text-[#1d1d1f] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={checkedIds.has(ch.id)}
                            onChange={(e) => {
                              const next = new Set(checkedIds);
                              if (e.target.checked) {
                                next.add(ch.id);
                              } else {
                                next.delete(ch.id);
                              }
                              setCheckedIds(next);
                            }}
                            className="w-4 h-4 accent-[#0071e3]"
                          />
                          <span>
                            {ch.code} {ch.title}
                          </span>
                          <span className="text-[11.5px] font-normal text-[#86868b]">
                            （勾选整章自动联动全部小节）
                          </span>
                        </label>

                        {ch.children.length > 0 && (
                          <div className="pl-6 grid grid-cols-1 md:grid-cols-2 gap-1.5">
                            {ch.children.map((sec) => (
                              <label
                                key={sec.id}
                                className="flex items-center gap-2 text-[13px] text-[#424245] py-1 cursor-pointer select-none"
                              >
                                <input
                                  type="checkbox"
                                  checked={checkedIds.has(sec.id)}
                                  onChange={(e) => {
                                    const next = new Set(checkedIds);
                                    if (e.target.checked) next.add(sec.id);
                                    else {
                                      next.delete(sec.id);
                                      next.delete(ch.id);
                                    }
                                    setCheckedIds(next);
                                  }}
                                  className="w-3.5 h-3.5 accent-[#0071e3]"
                                />
                                <span className="truncate">
                                  {sec.code} {sec.title}
                                </span>
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              <div className="px-6 py-4 border-t border-black/[0.07] bg-[#fafafa] flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#6e6e73]">
                  <Shield className="w-4 h-4 text-[#0071e3]" />
                  保存后立即在服务端生效，教师端仅可见上述已勾选章节
                </span>
                <button
                  type="button"
                  disabled={savingPerm}
                  onClick={handleSavePermissions}
                  className="hig-btn-primary"
                >
                  <Save className="w-4 h-4" />
                  {savingPerm ? '保存中...' : '保存章节权限'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <NativeDialog
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title="新建出题教师账号"
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleCreateTeacher} className="space-y-4">
          <div>
            <label htmlFor="nt-name" className="block text-[13px] font-medium text-[#1d1d1f] mb-1">
              教师姓名 *
            </label>
            <input
              id="nt-name"
              type="text"
              required
              value={newDisplayName}
              onChange={(e) => setNewDisplayName(e.target.value)}
              placeholder="例如：张敏"
              className="hig-input"
            />
          </div>
          <div>
            <label htmlFor="nt-user" className="block text-[13px] font-medium text-[#1d1d1f] mb-1">
              登录账号 *
            </label>
            <input
              id="nt-user"
              type="text"
              required
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder="仅支持字母/数字，例如：zhangmin"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="hig-input"
            />
          </div>
          <div>
            <label htmlFor="nt-pwd" className="block text-[13px] font-medium text-[#1d1d1f] mb-1">
              初始登录密码 *（至少 6 位）
            </label>
            <input
              id="nt-pwd"
              type="text"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="例如：Tcm123456"
              className="hig-input"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowCreate(false)} className="hig-btn-secondary">
              取消
            </button>
            <button type="submit" className="hig-btn-primary">
              创建账号
            </button>
          </div>
        </form>
      </NativeDialog>

      <NativeDialog
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={`重置密码 · ${resetTarget?.displayName ?? ''}`}
        maxWidthClass="max-w-sm"
      >
        <form onSubmit={handleResetPwd} className="space-y-4">
          <div>
            <label htmlFor="rp-pwd" className="block text-[13px] font-medium text-[#1d1d1f] mb-1">
              新密码（至少 6 位）
            </label>
            <input
              id="rp-pwd"
              type="text"
              required
              minLength={6}
              value={resetPwd}
              onChange={(e) => setResetPwd(e.target.value)}
              className="hig-input"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setResetTarget(null)} className="hig-btn-secondary">
              取消
            </button>
            <button type="submit" className="hig-btn-primary">
              确认重置
            </button>
          </div>
        </form>
      </NativeDialog>
    </div>
  );
}
