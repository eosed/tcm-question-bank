import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock, Pencil, Search, Trash2 } from 'lucide-react';
import {
  DIFFICULTY_LABELS,
  QUESTION_TYPE_LABELS,
  type Difficulty,
  type MajorWithChapters,
  type QuestionDTO,
  type QuestionType,
} from '@shared/types';
import { api } from '@/api/client';
import { RichContent } from '@/components/RichContent';
import { NativeDialog } from '@/components/NativeDialog';
import { QuestionEditor } from '@/components/QuestionEditor';
import { useToast } from '@/components/Toast';

interface TeacherQuestionsPageProps {
  majors: MajorWithChapters[];
  refreshTick: number;
}

const PAGE_SIZE = 20;

const DIFF_BADGE: Record<Difficulty, string> = {
  easy: 'bg-[#d70015]/10 text-[#d70015]',
  medium: 'bg-[#b25e09]/10 text-[#b25e09]',
  hard: 'bg-[#1b8a4b]/10 text-[#1b8a4b]',
};

export function TeacherQuestionsPage({ majors, refreshTick }: TeacherQuestionsPageProps) {
  const { showToast } = useToast();
  const [questions, setQuestions] = useState<QuestionDTO[]>([]);
  const [loading, setLoading] = useState(true);

  const [chapterFilter, setChapterFilter] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [diffFilter, setDiffFilter] = useState<string>('');
  const [keyword, setKeyword] = useState('');
  const [debouncedKeyword, setDebouncedKeyword] = useState('');
  const [isComposing, setIsComposing] = useState(false);
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<QuestionDTO | null>(null);
  const [deleting, setDeleting] = useState<QuestionDTO | null>(null);

  const flatChapters = useMemo(() => {
    const out: Array<{ id: number; label: string }> = [];
    for (const m of majors) {
      for (const ch of m.chapters) {
        const chLabel = `${ch.code} ${ch.title}`.trim();
        out.push({ id: ch.id, label: `${m.name} / ${chLabel}` });
        for (const sec of ch.children) {
          out.push({
            id: sec.id,
            label: `${m.name} / ${chLabel} / ${sec.code} ${sec.title}`.trim(),
          });
        }
      }
    }
    return out;
  }, [majors]);

  useEffect(() => {
    if (isComposing) return;
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keyword.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [keyword, isComposing]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listQuestions({
        chapterId: chapterFilter ? Number(chapterFilter) : undefined,
        type: (typeFilter as QuestionType) || undefined,
        difficulty: (diffFilter as Difficulty) || undefined,
        keyword: debouncedKeyword || undefined,
      });
      setQuestions(res.questions);
      setPage(1);
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [chapterFilter, typeFilter, diffFilter, debouncedKeyword, showToast]);

  const totalPages = Math.max(1, Math.ceil(questions.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedQuestions = useMemo(
    () => questions.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [questions, safePage]
  );

  useEffect(() => {
    void load();
  }, [load, refreshTick]);

  const handleConfirmDelete = async () => {
    if (!deleting) return;
    try {
      await api.deleteQuestion(deleting.id);
      showToast('题目已删除', 'success');
      setDeleting(null);
      void load();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight text-[#1d1d1f] m-0">
            我的题目
          </h1>
          <p className="text-[13.5px] text-[#6e6e73] mt-1 mb-0">
            仅展示您本人上传的题目（共 {questions.length} 题），已被正式试卷采用的题目将自动锁定
          </p>
        </div>
      </div>

      <search className="hig-card p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setDebouncedKeyword(keyword.trim());
          }}
          className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center"
        >
          <div className="md:col-span-4">
            <select
              aria-label="按章节筛选"
              value={chapterFilter}
              onChange={(e) => setChapterFilter(e.target.value)}
              className="hig-input"
            >
              <option value="">全部已分配章节</option>
              {flatChapters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2">
            <select
              aria-label="按题型筛选"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="hig-input"
            >
              <option value="">全部题型</option>
              <option value="choice">选择题</option>
              <option value="short_answer">问答题</option>
              <option value="practical">实践题</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <select
              aria-label="按难度筛选"
              value={diffFilter}
              onChange={(e) => setDiffFilter(e.target.value)}
              className="hig-input"
            >
              <option value="">全部难度</option>
              <option value="easy">简单</option>
              <option value="medium">适中</option>
              <option value="hard">困难</option>
            </select>
          </div>
          <div className="md:col-span-4 relative">
            <Search className="w-4 h-4 text-[#86868b] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              aria-label="搜索题干关键词"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onCompositionStart={() => setIsComposing(true)}
              onCompositionEnd={(e) => {
                setIsComposing(false);
                setKeyword(e.currentTarget.value);
              }}
              placeholder="搜索题干或答案关键词..."
              className="hig-input pl-9"
            />
          </div>
        </form>
      </search>

      {loading ? (
        <div className="hig-card p-10 text-center text-[#86868b]">正在加载题目...</div>
      ) : questions.length === 0 ? (
        <div className="hig-card p-12 text-center text-[#6e6e73]">
          暂无符合条件的题目，请前往「录入新题」添加或批量上传 Excel。
        </div>
      ) : (
        <div className="space-y-3">
          {pagedQuestions.map((q) => {
            const chapterPath = [
              q.majorName,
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
                    <span className={`px-2 py-0.5 rounded-md font-medium ${DIFF_BADGE[q.difficulty]}`}>
                      {DIFFICULTY_LABELS[q.difficulty]}
                    </span>
                    <span className="text-[#6e6e73]">{chapterPath}</span>
                    {q.sourceNote && (
                      <span className="px-2 py-0.5 rounded-md bg-black/[0.05] text-[#424245]">
                        出处：{q.sourceNote}
                      </span>
                    )}
                    {q.isLocked && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/5 text-[#6e6e73]">
                        <Lock className="w-3 h-3" /> 已入卷锁定
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {!q.isLocked && (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditing(q)}
                          className="hig-btn-secondary min-h-[30px] px-2.5 text-[12.5px]"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          编辑
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleting(q)}
                          className="hig-btn-danger min-h-[30px] px-2.5 text-[12.5px]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          删除
                        </button>
                      </>
                    )}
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
                第 {safePage} / {totalPages} 页 · 显示第 {(safePage - 1) * PAGE_SIZE + 1} -{' '}
                {Math.min(safePage * PAGE_SIZE, questions.length)} 题（共 {questions.length} 题）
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

      <NativeDialog
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="编辑题目"
        maxWidthClass="max-w-4xl"
      >
        {editing && (
          <QuestionEditor
            majors={majors}
            initialQuestion={editing}
            onCancel={() => setEditing(null)}
            onSuccess={() => {
              setEditing(null);
              void load();
            }}
          />
        )}
      </NativeDialog>

      <NativeDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="确认删除这道题目？"
        maxWidthClass="max-w-md"
        footer={
          <>
            <button type="button" autoFocus onClick={() => setDeleting(null)} className="hig-btn-secondary">
              取消
            </button>
            <button type="button" onClick={handleConfirmDelete} className="hig-btn-danger">
              确认删除
            </button>
          </>
        }
      >
        <p className="text-[13.5px] text-[#6e6e73] m-0">
          删除后该题目将不再出现在题库中，请确认是否继续。
        </p>
      </NativeDialog>
    </div>
  );
}
