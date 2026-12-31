import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  FolderPlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  Clock,
} from 'lucide-react';
import {
  DIFFICULTY_LABELS,
  QUESTION_TYPE_LABELS,
  type Difficulty,
  type MajorWithChapters,
  type QuestionDTO,
  type QuestionType,
  type TeacherSummaryDTO,
} from '@shared/types';
import { api } from '@/api/client';
import { SegmentedControl } from '@/components/SegmentedControl';
import { RichContent } from '@/components/RichContent';
import { NativeDialog } from '@/components/NativeDialog';
import { QuestionEditor } from '@/components/QuestionEditor';
import { ExcelImportPanel } from '@/components/ExcelImportPanel';
import { useToast } from '@/components/Toast';
import { TextbookManagerModal } from './TextbookManagerModal';

interface QuestionBankPageProps {
  majors: MajorWithChapters[];
  initialMajorId?: number | null;
  onRefreshMajors: () => Promise<void>;
}

const PAGE_SIZE = 5;

const DIFF_BADGE: Record<Difficulty, string> = {
  easy: 'bg-[#d70015]/10 text-[#d70015]',
  medium: 'bg-[#b25e09]/10 text-[#b25e09]',
  hard: 'bg-[#1b8a4b]/10 text-[#1b8a4b]',
};

export function QuestionBankPage({
  majors,
  initialMajorId,
  onRefreshMajors,
}: QuestionBankPageProps) {
  const { showToast } = useToast();
  const [selectedMajorId, setSelectedMajorId] = useState<string>(() =>
    String(initialMajorId ?? majors[0]?.id ?? '')
  );
  const [selectedChapterId, setSelectedChapterId] = useState<number | null>(null);
  const [expandedCh, setExpandedCh] = useState<Set<number>>(new Set());

  const [typeFilter, setTypeFilter] = useState('');
  const [diffFilter, setDiffFilter] = useState('');
  const [authorFilter, setAuthorFilter] = useState('');
  const [usageFilter, setUsageFilter] = useState<'all' | 'available3yr' | 'used3yr'>('all');
  const [keyword, setKeyword] = useState('');
  const [debouncedKeyword, setDebouncedKeyword] = useState('');
  const [isComposing, setIsComposing] = useState(false);
  const [page, setPage] = useState(1);

  const [questions, setQuestions] = useState<QuestionDTO[]>([]);
  const [teachers, setTeachers] = useState<TeacherSummaryDTO[]>([]);
  const [loading, setLoading] = useState(false);

  const [showCreateQ, setShowCreateQ] = useState(false);
  const [showExcel, setShowExcel] = useState(false);
  const [editingQ, setEditingQ] = useState<QuestionDTO | null>(null);
  const [deletingQ, setDeletingQ] = useState<QuestionDTO | null>(null);
  const [showTextbookMgr, setShowTextbookMgr] = useState(false);

  useEffect(() => {
    if (initialMajorId) {
      setSelectedMajorId(String(initialMajorId));
      setSelectedChapterId(null);
    }
  }, [initialMajorId]);

  useEffect(() => {
    if (majors.length > 0 && (!selectedMajorId || !majors.some((m) => String(m.id) === selectedMajorId))) {
      setSelectedMajorId(String(majors[0].id));
      setSelectedChapterId(null);
    }
  }, [majors, selectedMajorId]);

  useEffect(() => {
    api
      .getTeachers()
      .then((res) => setTeachers(res.teachers))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (isComposing) return;
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keyword.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [keyword, isComposing]);

  const currentMajor = majors.find((m) => String(m.id) === selectedMajorId) ?? majors[0];

  const loadQuestions = useCallback(async () => {
    if (!currentMajor) return;
    setLoading(true);
    try {
      const res = await api.listQuestions({
        majorId: currentMajor.id,
        chapterId: selectedChapterId ?? undefined,
        type: (typeFilter as QuestionType) || undefined,
        difficulty: (diffFilter as Difficulty) || undefined,
        createdBy: authorFilter ? Number(authorFilter) : undefined,
        usageStatus: usageFilter,
      });
      setQuestions(res.questions);
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [
    currentMajor,
    selectedChapterId,
    typeFilter,
    diffFilter,
    authorFilter,
    usageFilter,
    debouncedKeyword,
    showToast,
  ]);

  const totalPages = Math.max(1, Math.ceil(questions.length / PAGE_SIZE));
  const safePage = page;
  const pagedQuestions = useMemo(
    () => questions.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [questions, safePage]
  );

  useEffect(() => {
    void loadQuestions();
  }, [loadQuestions]);

  const toggleExpand = (id: number) => {
    setExpandedCh((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDeleteQ = async () => {
    if (!deletingQ) return;
    try {
      await api.deleteQuestion(deletingQ.id);
      showToast('题目已删除', 'success');
      setDeletingQ(null);
      void loadQuestions();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight text-[#1d1d1f] m-0">
            题库与章节管理
          </h1>
          <p className="text-[13.5px] text-[#6e6e73] mt-1 mb-0">
            查看全学院全部教师提交的题目，支持按章节、难度、3 年防重状态检索与维护
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowExcel(true)}
            className="hig-btn-secondary"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#1b8a4b]" />
            Excel 批量导入
          </button>
          <button
            type="button"
            onClick={() => setShowCreateQ(true)}
            className="hig-btn-primary"
          >
            <Plus className="w-4 h-4" />
            新增题目
          </button>
        </div>
      </div>

      {majors.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl<string>
            ariaLabel="切换专业题库"
            value={currentMajor ? String(currentMajor.id) : ''}
            onChange={(v) => {
              setSelectedMajorId(v);
              setSelectedChapterId(null);
            }}
            options={majors.map((m) => ({ value: String(m.id), label: m.name }))}
          />
          <button
            type="button"
            onClick={() => setShowTextbookMgr(true)}
            className="hig-btn-secondary min-h-[34px] text-[12.5px]"
          >
            <FolderPlus className="w-3.5 h-3.5 text-[#0071e3]" />
            自定义教材与章节
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-4 xl:col-span-3 hig-card p-3 max-h-[680px] scroll-region">
          <button
            type="button"
            onClick={() => setSelectedChapterId(null)}
            className={`w-full text-left px-3 py-2 rounded-lg text-[13px] font-medium cursor-pointer mb-1 ${
              selectedChapterId === null
                ? 'bg-[#0071e3]/12 text-[#0071e3]'
                : 'text-[#1d1d1f] hover:bg-black/[0.04]'
            }`}
          >
            全部章节
          </button>

          {currentMajor && currentMajor.chapters.length === 0 ? (
            <div className="px-3 py-6 text-center text-[12.5px] text-[#86868b]">
              暂无章节目录，点击上方「自定义教材与章节」快速添加或粘贴导入。
            </div>
          ) : (
            <div className="space-y-0.5">
              {currentMajor?.chapters.map((ch) => {
                const open = expandedCh.has(ch.id);
                const active = selectedChapterId === ch.id;
                return (
                  <div key={ch.id}>
                    <div
                      className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-[13px] cursor-pointer ${
                        active
                          ? 'bg-[#0071e3]/12 text-[#0071e3] font-medium'
                          : 'text-[#1d1d1f] hover:bg-black/[0.04]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleExpand(ch.id)}
                        aria-label="展开或收起节"
                        className="p-0.5 text-[#86868b] hover:text-[#1d1d1f] cursor-pointer"
                      >
                        {open ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedChapterId(ch.id)}
                        className="flex-1 text-left truncate cursor-pointer"
                        title={`${ch.code} ${ch.title}`}
                      >
                        {ch.code} {ch.title}
                      </button>
                    </div>

                    {open && ch.children.length > 0 && (
                      <div className="pl-6 mt-0.5 space-y-0.5">
                        {ch.children.map((sec) => {
                          const secActive = selectedChapterId === sec.id;
                          return (
                            <button
                              key={sec.id}
                              type="button"
                              onClick={() => setSelectedChapterId(sec.id)}
                              title={`${sec.code} ${sec.title}`}
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[12.5px] truncate cursor-pointer ${
                                secActive
                                  ? 'bg-[#0071e3]/12 text-[#0071e3] font-medium'
                                  : 'text-[#6e6e73] hover:bg-black/[0.04] hover:text-[#1d1d1f]'
                              }`}
                            >
                              {sec.code} {sec.title}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-8 xl:col-span-9 space-y-4 min-w-0">
          <search className="hig-card p-3.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setDebouncedKeyword(keyword.trim());
              }}
              className="grid grid-cols-2 md:grid-cols-12 gap-2.5 items-center"
            >
              <select
                aria-label="筛选题型"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="hig-input md:col-span-2 text-[13px]"
              >
                <option value="">全部题型</option>
                <option value="choice">选择题</option>
                <option value="short_answer">问答题</option>
                <option value="practical">实践题</option>
              </select>

              <select
                aria-label="筛选难度"
                value={diffFilter}
                onChange={(e) => setDiffFilter(e.target.value)}
                className="hig-input md:col-span-2 text-[13px]"
              >
                <option value="">全部难度</option>
                <option value="easy">简单</option>
                <option value="medium">适中</option>
                <option value="hard">困难</option>
              </select>

              <select
                aria-label="筛选出题教师"
                value={authorFilter}
                onChange={(e) => setAuthorFilter(e.target.value)}
                className="hig-input md:col-span-2 text-[13px]"
              >
                <option value="">全部出题人</option>
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.displayName}
                  </option>
                ))}
              </select>

              <select
                aria-label="筛选3年防重状态"
                value={usageFilter}
                onChange={() => setUsageFilter('all')}
                className="hig-input md:col-span-2 text-[13px]"
              >
                <option value="all">全部状态</option>
                <option value="available3yr">3年未用</option>
                <option value="used3yr">3年内已出</option>
              </select>

              <div className="col-span-2 md:col-span-4 relative">
                <Search className="w-4 h-4 text-[#86868b] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  aria-label="搜索题干或答案"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  onCompositionStart={() => setIsComposing(true)}
                  onCompositionEnd={(e) => {
                    setIsComposing(false);
                    setKeyword(e.currentTarget.value);
                  }}
                  placeholder="搜索题干关键词..."
                  className="hig-input pl-9 text-[13px]"
                />
              </div>
            </form>
          </search>

          <div className="flex items-center justify-between text-[12.5px] text-[#86868b] px-1">
            <span>共找到 {questions.length} 道题目</span>
            {totalPages > 1 && (
              <span>
                第 {safePage} / {totalPages} 页
              </span>
            )}
          </div>

          {loading ? (
            <div className="hig-card p-10 text-center text-[#86868b]">正在加载题目...</div>
          ) : questions.length === 0 ? (
            <div className="hig-card p-12 text-center text-[#6e6e73]">
              当前筛选条件下暂无题目
            </div>
          ) : (
            <div className="space-y-3">
              {pagedQuestions.map((q) => {
                const chText = [
                  q.parentChapterCode ? `${q.parentChapterCode} ${q.parentChapterTitle}` : null,
                  `${q.chapterCode ?? ''} ${q.chapterTitle ?? ''}`.trim(),
                ]
                  .filter(Boolean)
                  .join(' / ');

                return (
                  <article key={q.id} className="hig-card p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-[12px]">
                        <span className="px-2 py-0.5 rounded-md bg-[#0071e3]/10 text-[#0071e3] font-medium">
                          {QUESTION_TYPE_LABELS[q.type]}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md font-medium ${DIFF_BADGE[q.difficulty]}`}
                        >
                          {DIFFICULTY_LABELS[q.difficulty]}
                        </span>
                        <span className="text-[#6e6e73]">{chText}</span>
                        {q.sourceNote && (
                          <span className="px-2 py-0.5 rounded-md bg-black/[0.05] text-[#424245]">
                            出处：{q.sourceNote}
                          </span>
                        )}
                        <span className="text-[#86868b]">· 出题人：{q.createdByName}</span>
                        {q.isUsedWithin3Years && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#b25e09]/10 text-[#b25e09]">
                            <Clock className="w-3 h-3" /> 3年内已出卷
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingQ(q)}
                          className="hig-btn-secondary min-h-[30px] px-2.5 text-[12px]"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          编辑
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingQ(q)}
                          className="hig-btn-danger min-h-[30px] px-2.5 text-[12px]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          删除
                        </button>
                      </div>
                    </div>

                    <RichContent content={q.stem} className="text-[14px]" />

                    {q.type === 'choice' && q.options && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 pl-2 text-[13.5px] text-[#424245]">
                        {(['A', 'B', 'C', 'D'] as const).map((k) => (
                          <div key={k} className="flex items-baseline gap-1.5">
                            <span
                              className={`font-semibold ${
                                q.answer === k ? 'text-[#1b8a4b]' : 'text-[#6e6e73]'
                              }`}
                            >
                              {k}.
                            </span>
                            <RichContent content={q.options![k]} />
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="pt-2.5 border-t border-black/[0.06] text-[13px] space-y-1">
                      <div className="flex items-baseline gap-2">
                        <span className="font-medium text-[#1b8a4b] shrink-0">参考答案：</span>
                        <RichContent content={q.answer} />
                      </div>
                      {q.analysis && (
                        <div className="flex items-baseline gap-2 text-[#6e6e73]">
                          <span className="font-medium shrink-0">解析：</span>
                          <RichContent content={q.analysis} />
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}

              {totalPages > 1 && (
                <div className="flex items-center justify-between pt-2">
                  <span className="text-[12.5px] text-[#6e6e73]">
                    显示第 {(safePage - 1) * PAGE_SIZE + 1} -{' '}
                    {Math.min(safePage * PAGE_SIZE, questions.length)} 题（共 {questions.length}{' '}
                    题）
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="hig-btn-secondary min-h-[32px] px-3 text-[12.5px]"
                    >
                      上一页
                    </button>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="hig-btn-secondary min-h-[32px] px-3 text-[12.5px]"
                    >
                      下一页
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <NativeDialog
        open={showCreateQ}
        onClose={() => setShowCreateQ(false)}
        title="新增题目"
        maxWidthClass="max-w-4xl"
      >
        <QuestionEditor
          majors={currentMajor ? [currentMajor] : majors}
          defaultChapterId={selectedChapterId ?? undefined}
          showKeepAddingToggle
          onCancel={() => setShowCreateQ(false)}
          onSuccess={(_q, keepAdding) => {
            void loadQuestions();
            if (!keepAdding) setShowCreateQ(false);
          }}
        />
      </NativeDialog>

      <NativeDialog
        open={Boolean(editingQ)}
        onClose={() => setEditingQ(null)}
        title="编辑题目"
        maxWidthClass="max-w-4xl"
      >
        {editingQ && (
          <QuestionEditor
            majors={majors}
            initialQuestion={editingQ}
            onCancel={() => setEditingQ(null)}
            onSuccess={() => {
              setEditingQ(null);
              void loadQuestions();
            }}
          />
        )}
      </NativeDialog>

      <NativeDialog
        open={showExcel}
        onClose={() => setShowExcel(false)}
        title={`Excel 批量导入题库${currentMajor ? `（${currentMajor.name}）` : ''}`}
        maxWidthClass="max-w-5xl"
      >
        <ExcelImportPanel
          majorId={currentMajor?.id}
          onImported={() => {
            void loadQuestions();
          }}
        />
      </NativeDialog>

      <TextbookManagerModal
        open={showTextbookMgr}
        onClose={() => setShowTextbookMgr(false)}
        majors={majors}
        initialMajorId={currentMajor?.id ?? null}
        onChanged={async () => {
          await onRefreshMajors();
          await loadQuestions();
        }}
      />

      <NativeDialog
        open={Boolean(deletingQ)}
        onClose={() => setDeletingQ(null)}
        title="确认删除题目？"
        maxWidthClass="max-w-md"
        footer={
          <>
            <button type="button" autoFocus onClick={() => setDeletingQ(null)} className="hig-btn-secondary">
              取消
            </button>
            <button type="button" onClick={handleDeleteQ} className="hig-btn-danger">
              确认删除
            </button>
          </>
        }
      >
        <p className="text-[13.5px] text-[#6e6e73] m-0">
          删除后该题目不再参与后续组卷（历史已归档试卷中的快照仍会完整保留）。
        </p>
      </NativeDialog>
    </div>
  );
}
