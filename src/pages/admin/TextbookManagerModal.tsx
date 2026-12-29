import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookPlus,
  Check,
  FileText,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type { ChapterNode, MajorWithChapters } from '@shared/types';
import { api } from '@/api/client';
import { NativeDialog } from '@/components/NativeDialog';
import { SegmentedControl } from '@/components/SegmentedControl';
import { useToast } from '@/components/Toast';

interface TextbookManagerModalProps {
  open: boolean;
  onClose: () => void;
  majors: MajorWithChapters[];
  initialMajorId?: number | null;
  onChanged: () => Promise<void>;
}

export function TextbookManagerModal({
  open,
  onClose,
  majors,
  initialMajorId,
  onChanged,
}: TextbookManagerModalProps) {
  const { showToast } = useToast();

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [rightTab, setRightTab] = useState<'tree' | 'outline'>('tree');

  const [addingMajor, setAddingMajor] = useState(false);
  const [newMajorName, setNewMajorName] = useState('');
  const [newMajorBook, setNewMajorBook] = useState('');
  const [newMajorMeta, setNewMajorMeta] = useState('');

  const [editMajorName, setEditMajorName] = useState('');
  const [editMajorBook, setEditMajorBook] = useState('');
  const [editMajorMeta, setEditMajorMeta] = useState('');
  const [savingMajor, setSavingMajor] = useState(false);

  const [newTopCode, setNewTopCode] = useState('');
  const [newTopTitle, setNewTopTitle] = useState('');
  const [addingSectionFor, setAddingSectionFor] = useState<number | null>(null);
  const [newSecCode, setNewSecCode] = useState('');
  const [newSecTitle, setNewSecTitle] = useState('');

  const [editingNodeId, setEditingNodeId] = useState<number | null>(null);
  const [editNodeCode, setEditNodeCode] = useState('');
  const [editNodeTitle, setEditNodeTitle] = useState('');

  const [outlineText, setOutlineText] = useState('');
  const [importingOutline, setImportingOutline] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (initialMajorId && majors.some((m) => m.id === initialMajorId)) {
      setSelectedId(initialMajorId);
    } else if (!selectedId || !majors.some((m) => m.id === selectedId)) {
      setSelectedId(majors[0]?.id ?? null);
    }
  }, [open, initialMajorId, majors, selectedId]);

  const currentMajor = majors.find((m) => m.id === selectedId) ?? majors[0] ?? null;

  useEffect(() => {
    if (currentMajor) {
      setEditMajorName(currentMajor.name);
      setEditMajorBook(currentMajor.textbookTitle);
      setEditMajorMeta(currentMajor.textbookMeta);
    }
  }, [currentMajor]);

  const handleCreateMajor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMajorName.trim()) return;
    try {
      const res = await api.createMajor({
        name: newMajorName.trim(),
        textbookTitle: newMajorBook.trim(),
        textbookMeta: newMajorMeta.trim(),
      });
      showToast(`已新增专业/教材「${res.major.name}」`, 'success');
      setNewMajorName('');
      setNewMajorBook('');
      setNewMajorMeta('');
      setAddingMajor(false);
      await onChanged();
      setSelectedId(res.major.id);
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleSaveMajor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentMajor || !editMajorName.trim()) return;
    setSavingMajor(true);
    try {
      await api.updateMajor(currentMajor.id, {
        name: editMajorName.trim(),
        textbookTitle: editMajorBook.trim(),
        textbookMeta: editMajorMeta.trim(),
      });
      showToast('教材与专业信息已保存', 'success');
      await onChanged();
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setSavingMajor(false);
    }
  };

  const handleDeleteMajor = async () => {
    if (!currentMajor) return;
    try {
      await api.deleteMajor(currentMajor.id);
      showToast(`已删除「${currentMajor.name}」`, 'success');
      setSelectedId(null);
      await onChanged();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleAddTopChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentMajor || !newTopTitle.trim()) return;
    try {
      await api.createChapter({
        majorId: currentMajor.id,
        parentId: null,
        code: newTopCode.trim(),
        title: newTopTitle.trim(),
      });
      setNewTopCode('');
      setNewTopTitle('');
      showToast('已添加新章节', 'success');
      await onChanged();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleAddSection = async (e: React.FormEvent, parentId: number) => {
    e.preventDefault();
    if (!currentMajor || !newSecTitle.trim()) return;
    try {
      await api.createChapter({
        majorId: currentMajor.id,
        parentId,
        code: newSecCode.trim(),
        title: newSecTitle.trim(),
      });
      setNewSecCode('');
      setNewSecTitle('');
      setAddingSectionFor(null);
      showToast('已添加小节', 'success');
      await onChanged();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const startEditNode = (node: ChapterNode) => {
    setEditingNodeId(node.id);
    setEditNodeCode(node.code);
    setEditNodeTitle(node.title);
  };

  const handleSaveNode = async (id: number) => {
    if (!editNodeTitle.trim()) {
      showToast('章节标题不能为空', 'error');
      return;
    }
    try {
      await api.updateChapter(id, {
        code: editNodeCode.trim(),
        title: editNodeTitle.trim(),
      });
      setEditingNodeId(null);
      showToast('章节已更新', 'success');
      await onChanged();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleMoveNode = async (id: number, direction: 'up' | 'down') => {
    try {
      await api.moveChapter(id, direction);
      await onChanged();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleDeleteNode = async (node: ChapterNode) => {
    try {
      await api.deleteChapter(node.id);
      showToast(`已删除「${node.code} ${node.title}」`, 'success');
      await onChanged();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleImportOutline = async () => {
    if (!currentMajor || !outlineText.trim()) return;
    setImportingOutline(true);
    try {
      const res = await api.batchImportChapters(currentMajor.id, outlineText);
      showToast(`成功导入 ${res.createdChapters} 章 ${res.createdSections} 节`, 'success');
      setOutlineText('');
      setRightTab('tree');
      await onChanged();
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setImportingOutline(false);
    }
  };

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="自定义教材与章节管理"
      subtitle="自由新增、修改或删除任意专业教材，支持手动增删改排序或直接粘贴教材目录一键导入"
      maxWidthClass="max-w-5xl"
    >
      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 min-h-[520px]">
        <div className="md:col-span-4 border border-black/[0.08] rounded-xl bg-[#fafafa] p-3 flex flex-col gap-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-[12.5px] font-semibold text-[#6e6e73]">
              全部专业 / 教材（{majors.length}）
            </span>
            <button
              type="button"
              onClick={() => setAddingMajor((v) => !v)}
              className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#0071e3] hover:underline cursor-pointer"
            >
              <BookPlus className="w-3.5 h-3.5" />
              新增教材
            </button>
          </div>

          {addingMajor && (
            <form
              onSubmit={handleCreateMajor}
              className="rounded-xl bg-white border border-[#0071e3]/30 p-3 space-y-2 shadow-sm"
            >
              <input
                type="text"
                required
                value={newMajorName}
                onChange={(e) => setNewMajorName(e.target.value)}
                placeholder="专业或科目名称（必填）"
                className="hig-input min-h-[34px] text-[13px]"
              />
              <input
                type="text"
                value={newMajorBook}
                onChange={(e) => setNewMajorBook(e.target.value)}
                placeholder="教材名称（选填）"
                className="hig-input min-h-[34px] text-[13px]"
              />
              <input
                type="text"
                value={newMajorMeta}
                onChange={(e) => setNewMajorMeta(e.target.value)}
                placeholder="主编 / 出版社备注（选填）"
                className="hig-input min-h-[34px] text-[13px]"
              />
              <div className="flex justify-end gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setAddingMajor(false)}
                  className="hig-btn-secondary min-h-[30px] px-2.5 text-[12px]"
                >
                  取消
                </button>
                <button type="submit" className="hig-btn-primary min-h-[30px] px-3 text-[12px]">
                  创建
                </button>
              </div>
            </form>
          )}

          <div className="space-y-1 flex-1 scroll-region">
            {majors.map((m) => {
              const active = currentMajor?.id === m.id;
              const secCount = m.chapters.reduce((acc, c) => acc + c.children.length, 0);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(m.id);
                    setEditingNodeId(null);
                    setAddingSectionFor(null);
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-xl transition-colors cursor-pointer ${
                    active ? 'bg-white shadow-sm ring-1 ring-[#0071e3]/35' : 'hover:bg-black/[0.04]'
                  }`}
                >
                  <div
                    className={`text-[13.5px] font-semibold truncate ${
                      active ? 'text-[#0071e3]' : 'text-[#1d1d1f]'
                    }`}
                  >
                    {m.name}
                  </div>
                  <div className="text-[11.5px] text-[#86868b] truncate mt-0.5">
                    {m.textbookTitle ? `《${m.textbookTitle}》` : '未填写教材名'} · {m.chapters.length} 章{' '}
                    {secCount} 节
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="md:col-span-8 flex flex-col gap-4 min-w-0">
          {!currentMajor ? (
            <div className="flex-1 flex items-center justify-center text-[#86868b]">
              请先在左侧选择或新增一本教材。
            </div>
          ) : (
            <>
              <form
                onSubmit={handleSaveMajor}
                className="rounded-xl border border-black/[0.08] bg-white p-4 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-medium text-[#6e6e73] mb-1">
                      专业 / 科目名称
                    </label>
                    <input
                      type="text"
                      required
                      value={editMajorName}
                      onChange={(e) => setEditMajorName(e.target.value)}
                      className="hig-input min-h-[34px] text-[13px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-[#6e6e73] mb-1">
                      对应教材书名
                    </label>
                    <input
                      type="text"
                      value={editMajorBook}
                      onChange={(e) => setEditMajorBook(e.target.value)}
                      placeholder="例如：生物医药信息学"
                      className="hig-input min-h-[34px] text-[13px]"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    type="text"
                    value={editMajorMeta}
                    onChange={(e) => setEditMajorMeta(e.target.value)}
                    placeholder="主编、出版社或版本备注（选填）"
                    className="hig-input min-h-[34px] text-[13px] flex-1 min-w-[200px]"
                  />
                  <button
                    type="submit"
                    disabled={savingMajor}
                    className="hig-btn-primary min-h-[34px] px-3.5 text-[12.5px]"
                  >
                    <Save className="w-3.5 h-3.5" />
                    保存教材信息
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteMajor}
                    title="仅当该专业下无题目时可删除"
                    className="hig-btn-danger min-h-[34px] px-3 text-[12.5px]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    删除
                  </button>
                </div>
              </form>

              <div className="flex items-center justify-between gap-2">
                <SegmentedControl<'tree' | 'outline'>
                  ariaLabel="切换章节维护方式"
                  value={rightTab}
                  onChange={setRightTab}
                  options={[
                    { value: 'tree', label: '章节目录编辑' },
                    { value: 'outline', label: '粘贴目录批量导入' },
                  ]}
                />
                <span className="text-[12px] text-[#86868b]">
                  共 {currentMajor.chapters.length} 章
                </span>
              </div>

              {rightTab === 'tree' ? (
                <div className="space-y-3">
                  <form
                    onSubmit={handleAddTopChapter}
                    className="flex flex-wrap items-center gap-2 bg-[#f5f5f7] rounded-xl p-2.5"
                  >
                    <input
                      type="text"
                      value={newTopCode}
                      onChange={(e) => setNewTopCode(e.target.value)}
                      placeholder="编号（留空自动）"
                      className="hig-input w-[124px] min-h-[34px] text-[13px]"
                    />
                    <input
                      type="text"
                      required
                      value={newTopTitle}
                      onChange={(e) => setNewTopTitle(e.target.value)}
                      placeholder="输入新的一级「章」标题..."
                      className="hig-input flex-1 min-w-[180px] min-h-[34px] text-[13px]"
                    />
                    <button
                      type="submit"
                      className="hig-btn-primary min-h-[34px] px-3.5 text-[12.5px]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      新增章
                    </button>
                  </form>

                  <div className="space-y-2.5 max-h-[340px] scroll-region pr-1">
                    {currentMajor.chapters.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-black/15 p-8 text-center text-[13px] text-[#86868b]">
                        当前教材暂无章节，可在上方逐章添加，或切换到「粘贴目录批量导入」一键生成。
                      </div>
                    ) : (
                      currentMajor.chapters.map((ch, chIdx) => (
                        <div
                          key={ch.id}
                          className="rounded-xl border border-black/[0.08] bg-white overflow-hidden"
                        >
                          <div className="px-3.5 py-2.5 bg-[#fafafa] flex items-center justify-between gap-2">
                            {editingNodeId === ch.id ? (
                              <div className="flex items-center gap-2 flex-1">
                                <input
                                  type="text"
                                  value={editNodeCode}
                                  onChange={(e) => setEditNodeCode(e.target.value)}
                                  className="hig-input w-24 min-h-[30px] text-[12.5px] py-1"
                                />
                                <input
                                  type="text"
                                  value={editNodeTitle}
                                  onChange={(e) => setEditNodeTitle(e.target.value)}
                                  className="hig-input flex-1 min-h-[30px] text-[12.5px] py-1"
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleSaveNode(ch.id)}
                                  className="p-1.5 rounded-md bg-[#0071e3] text-white cursor-pointer"
                                  title="保存"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingNodeId(null)}
                                  className="p-1.5 rounded-md bg-black/5 text-[#6e6e73] cursor-pointer"
                                  title="取消"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <>
                                <div className="font-semibold text-[13.5px] text-[#1d1d1f] truncate">
                                  <span className="text-[#0071e3] mr-1.5">{ch.code}</span>
                                  {ch.title}
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAddingSectionFor(addingSectionFor === ch.id ? null : ch.id);
                                      setNewSecCode('');
                                      setNewSecTitle('');
                                    }}
                                    className="px-2 h-7 rounded-md bg-[#0071e3]/10 text-[#0071e3] text-[12px] font-medium hover:bg-[#0071e3]/15 cursor-pointer"
                                  >
                                    + 加小节
                                  </button>
                                  <button
                                    type="button"
                                    disabled={chIdx === 0}
                                    onClick={() => void handleMoveNode(ch.id, 'up')}
                                    title="上移"
                                    className="w-7 h-7 inline-flex items-center justify-center rounded-md text-[#6e6e73] hover:bg-black/5 disabled:opacity-30 cursor-pointer"
                                  >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={chIdx === currentMajor.chapters.length - 1}
                                    onClick={() => void handleMoveNode(ch.id, 'down')}
                                    title="下移"
                                    className="w-7 h-7 inline-flex items-center justify-center rounded-md text-[#6e6e73] hover:bg-black/5 disabled:opacity-30 cursor-pointer"
                                  >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => startEditNode(ch)}
                                    title="重命名"
                                    className="w-7 h-7 inline-flex items-center justify-center rounded-md text-[#6e6e73] hover:bg-black/5 cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteNode(ch)}
                                    title="删除章（仅空章可删）"
                                    className="w-7 h-7 inline-flex items-center justify-center rounded-md text-[#d70015] hover:bg-[#d70015]/10 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </>
                            )}
                          </div>

                          {addingSectionFor === ch.id && (
                            <form
                              onSubmit={(e) => handleAddSection(e, ch.id)}
                              className="px-4 py-2 bg-[#0071e3]/[0.04] border-t border-black/[0.06] flex items-center gap-2"
                            >
                              <input
                                type="text"
                                value={newSecCode}
                                onChange={(e) => setNewSecCode(e.target.value)}
                                placeholder="节号（留空自动）"
                                className="hig-input w-28 min-h-[30px] text-[12.5px] py-1"
                              />
                              <input
                                type="text"
                                required
                                autoFocus
                                value={newSecTitle}
                                onChange={(e) => setNewSecTitle(e.target.value)}
                                placeholder="输入小节名称..."
                                className="hig-input flex-1 min-h-[30px] text-[12.5px] py-1"
                              />
                              <button
                                type="submit"
                                className="hig-btn-primary min-h-[30px] px-3 text-[12px]"
                              >
                                添加
                              </button>
                              <button
                                type="button"
                                onClick={() => setAddingSectionFor(null)}
                                className="hig-btn-secondary min-h-[30px] px-2.5 text-[12px]"
                              >
                                取消
                              </button>
                            </form>
                          )}

                          {ch.children.length > 0 && (
                            <div className="divide-y divide-black/[0.05] border-t border-black/[0.06]">
                              {ch.children.map((sec, secIdx) => (
                                <div
                                  key={sec.id}
                                  className="pl-8 pr-3.5 py-2 flex items-center justify-between gap-2 text-[13px]"
                                >
                                  {editingNodeId === sec.id ? (
                                    <div className="flex items-center gap-2 flex-1">
                                      <input
                                        type="text"
                                        value={editNodeCode}
                                        onChange={(e) => setEditNodeCode(e.target.value)}
                                        className="hig-input w-24 min-h-[28px] text-[12.5px] py-0.5"
                                      />
                                      <input
                                        type="text"
                                        value={editNodeTitle}
                                        onChange={(e) => setEditNodeTitle(e.target.value)}
                                        className="hig-input flex-1 min-h-[28px] text-[12.5px] py-0.5"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => void handleSaveNode(sec.id)}
                                        className="p-1 rounded-md bg-[#0071e3] text-white cursor-pointer"
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingNodeId(null)}
                                        className="p-1 rounded-md bg-black/5 text-[#6e6e73] cursor-pointer"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  ) : (
                                    <>
                                      <div className="text-[#424245] truncate">
                                        <span className="text-[#86868b] mr-2">{sec.code}</span>
                                        {sec.title}
                                      </div>
                                      <div className="flex items-center gap-0.5 shrink-0">
                                        <button
                                          type="button"
                                          disabled={secIdx === 0}
                                          onClick={() => void handleMoveNode(sec.id, 'up')}
                                          title="上移"
                                          className="w-6 h-6 inline-flex items-center justify-center rounded text-[#6e6e73] hover:bg-black/5 disabled:opacity-30 cursor-pointer"
                                        >
                                          <ArrowUp className="w-3 h-3" />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={secIdx === ch.children.length - 1}
                                          onClick={() => void handleMoveNode(sec.id, 'down')}
                                          title="下移"
                                          className="w-6 h-6 inline-flex items-center justify-center rounded text-[#6e6e73] hover:bg-black/5 disabled:opacity-30 cursor-pointer"
                                        >
                                          <ArrowDown className="w-3 h-3" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => startEditNode(sec)}
                                          title="重命名"
                                          className="w-6 h-6 inline-flex items-center justify-center rounded text-[#6e6e73] hover:bg-black/5 cursor-pointer"
                                        >
                                          <Pencil className="w-3 h-3" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => void handleDeleteNode(sec)}
                                          title="删除小节"
                                          className="w-6 h-6 inline-flex items-center justify-center rounded text-[#d70015] hover:bg-[#d70015]/10 cursor-pointer"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      </div>
                                    </>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-xl bg-[#f5f5f7] p-3.5 text-[12.5px] text-[#424245] flex items-start gap-2.5">
                    <FileText className="w-4 h-4 text-[#0071e3] shrink-0 mt-0.5" />
                    <div>
                      直接从 PDF 或 Word 教材目录复制粘贴即可：系统自动识别「第一章 / 第一节 / 1.1 / 缩进」层级，并自动清理行尾的省略号与页码数字（如 <code className="bg-white px-1 rounded">…… 12</code>）。
                    </div>
                  </div>
                  <textarea
                    rows={10}
                    value={outlineText}
                    onChange={(e) => setOutlineText(e.target.value)}
                    placeholder={
                      '第一章 生物医药导论 …… 1\n第一节 生物医药发展概述 …… 1\n第二节 生物医药核心技术 …… 14\n第二章 生物制药工程 …… 32\n  第一节 基因工程药物 …… 32\n  第二节 抗体药物研发 …… 48'
                    }
                    className="hig-textarea font-mono text-[12.5px]"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={importingOutline || !outlineText.trim()}
                      onClick={handleImportOutline}
                      className="hig-btn-primary"
                    >
                      {importingOutline ? '正在导入...' : `解析并导入到「${currentMajor.name}」`}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </NativeDialog>
  );
}
