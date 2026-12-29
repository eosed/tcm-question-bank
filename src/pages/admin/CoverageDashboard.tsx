import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Layers,
  ShieldCheck,
} from 'lucide-react';
import type { MajorCoverageSummary, MajorWithChapters } from '@shared/types';
import { api } from '@/api/client';
import { SegmentedControl } from '@/components/SegmentedControl';
import { useToast } from '@/components/Toast';
import { TextbookManagerModal } from './TextbookManagerModal';

interface CoverageDashboardProps {
  majors: MajorWithChapters[];
  onGoToQuestionBank: (majorId: number) => void;
  onRefreshMajors: () => Promise<void>;
}

export function CoverageDashboard({
  majors,
  onGoToQuestionBank,
  onRefreshMajors,
}: CoverageDashboardProps) {
  const { showToast } = useToast();
  const [selectedMajorId, setSelectedMajorId] = useState<string>(() =>
    majors[0] ? String(majors[0].id) : ''
  );
  const [summary, setSummary] = useState<MajorCoverageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [onlyUncovered, setOnlyUncovered] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [showTextbookMgr, setShowTextbookMgr] = useState(false);

  useEffect(() => {
    if (majors.length > 0 && (!selectedMajorId || !majors.some((m) => String(m.id) === selectedMajorId))) {
      setSelectedMajorId(String(majors[0].id));
    }
  }, [majors, selectedMajorId]);

  const loadSummary = useCallback(async () => {
    if (!selectedMajorId) return;
    setLoading(true);
    try {
      const res = await api.getCoverage(Number(selectedMajorId));
      if ('summary' in res) {
        setSummary(res.summary);
      }
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [selectedMajorId, showToast]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const toggleExpand = (id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const expandAll = () => {
    if (!summary) return;
    setExpandedIds(new Set(summary.chapters.map((c) => c.id)));
  };

  const collapseAll = () => setExpandedIds(new Set());

  const visibleChapters = (summary?.chapters ?? []).filter((ch) => {
    if (!onlyUncovered) return true;
    return !ch.covered || ch.children.some((s) => !s.covered);
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight text-[#1d1d1f] m-0">
            章节覆盖概览
          </h1>
          <p className="text-[13.5px] text-[#6e6e73] mt-1 mb-0">
            实时查看各专业教材每章每节的出题数量、难度分布与未覆盖空白章节
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {majors.length > 0 && (
            <SegmentedControl<string>
              ariaLabel="切换专业"
              value={selectedMajorId}
              onChange={(v) => {
                setSelectedMajorId(v);
                setExpandedIds(new Set());
              }}
              options={majors.map((m) => ({ value: String(m.id), label: m.name }))}
            />
          )}
          <button
            type="button"
            onClick={() => setShowTextbookMgr(true)}
            className="hig-btn-secondary min-h-[38px] text-[13px]"
          >
            <BookOpen className="w-4 h-4 text-[#0071e3]" />
            自定义教材与章节
          </button>
        </div>
      </div>

      {loading && !summary ? (
        <div className="hig-card p-12 text-center text-[#86868b]">正在加载统计数据...</div>
      ) : !summary ? null : (
        <>
          <div className="hig-card px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="text-[13.5px] text-[#424245]">
              <span className="font-semibold text-[#1d1d1f]">{summary.major.name}</span>
              {summary.major.textbookTitle ? (
                <>
                  <span className="mx-2 text-black/20">|</span>
                  <span>教材：《{summary.major.textbookTitle}》</span>
                  {summary.major.textbookMeta && (
                    <span className="text-[#86868b] ml-2 text-[12.5px]">
                      （{summary.major.textbookMeta}）
                    </span>
                  )}
                </>
              ) : (
                <span className="ml-2 text-[#86868b]">暂未导入教材章节目录</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onGoToQuestionBank(summary.major.id)}
              className="hig-btn-secondary min-h-[32px] text-[12.5px]"
            >
              管理题库与章节
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="hig-card p-5 space-y-1.5">
              <div className="flex items-center justify-between text-[12.5px] text-[#6e6e73]">
                <span>总题量</span>
                <Layers className="w-4 h-4 text-[#0071e3]" />
              </div>
              <div className="text-[28px] font-semibold tracking-tight text-[#1d1d1f]">
                {summary.totalQuestions}
              </div>
              <div className="text-[12px] text-[#86868b]">
                选择 {summary.byType.choice} · 问答 {summary.byType.short_answer} · 实践{' '}
                {summary.byType.practical}
              </div>
            </div>

            <div className="hig-card p-5 space-y-1.5">
              <div className="flex items-center justify-between text-[12.5px] text-[#6e6e73]">
                <span>已覆盖章节</span>
                <CheckCircle2 className="w-4 h-4 text-[#1b8a4b]" />
              </div>
              <div className="text-[28px] font-semibold tracking-tight text-[#1b8a4b]">
                {summary.totalTopChapters}
                <span className="text-[15px] font-normal text-[#86868b] ml-1.5">
                  / {summary.coveredTopChapters} 章
                </span>
              </div>
              <div className="text-[12px] text-[#86868b]">
                已覆盖 {summary.coveredSections} / {summary.totalSections} 节
              </div>
            </div>

            <div className="hig-card p-5 space-y-1.5">
              <div className="flex items-center justify-between text-[12.5px] text-[#6e6e73]">
                <span>未覆盖空白章</span>
                <AlertCircle className="w-4 h-4 text-[#d70015]" />
              </div>
              <div
                className={`text-[28px] font-semibold tracking-tight ${
                  summary.uncoveredTopChapters > 0 ? 'text-[#d70015]' : 'text-[#1b8a4b]'
                }`}
              >
                {summary.uncoveredTopChapters}
                <span className="text-[15px] font-normal text-[#86868b] ml-1">章</span>
              </div>
              <div className="text-[12px] text-[#86868b]">
                尚有 {summary.coveredSections} 节为 0 题
              </div>
            </div>

            <div className="hig-card p-5 space-y-1.5">
              <div className="flex items-center justify-between text-[12.5px] text-[#6e6e73]">
                <span>3 年未用可抽题</span>
                <ShieldCheck className="w-4 h-4 text-[#0071e3]" />
              </div>
              <div className="text-[28px] font-semibold tracking-tight text-[#1d1d1f]">
                {summary.available3YrQuestions}
              </div>
              <div className="text-[12px] text-[#86868b]">
                简 {summary.byDifficulty.easy} · 中 {summary.byDifficulty.medium} · 难{' '}
                {summary.byDifficulty.hard}
              </div>
            </div>
          </div>

          {summary.chapters.length === 0 ? (
            <div className="hig-card p-12 text-center space-y-3">
              <div className="w-12 h-12 mx-auto rounded-full bg-[#f5f5f7] flex items-center justify-center">
                <FolderPlus className="w-6 h-6 text-[#86868b]" />
              </div>
              <h2 className="text-[16px] font-semibold text-[#1d1d1f] m-0">
                「{summary.major.name}」尚未导入教材章节
              </h2>
              <p className="text-[13.5px] text-[#6e6e73] m-0">
                拿到电子教材目录后，前往「题库管理」一键粘贴导入章/节即可开始分章出题。
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowTextbookMgr(true)}
                  className="hig-btn-primary"
                >
                  自定义 / 导入教材章节
                </button>
              </div>
            </div>
          ) : (
            <div className="hig-card overflow-hidden">
              <div className="px-5 py-3.5 border-b border-black/[0.07] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-5">
                  <span className="text-[14px] font-semibold text-[#1d1d1f]">
                    各章节出题分布明细
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[12.5px] text-[#6e6e73] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={onlyUncovered}
                      onChange={(e) => setOnlyUncovered(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[#0071e3]"
                    />
                    仅看含未覆盖空白的章节
                  </label>
                </div>
                <div className="flex items-center gap-2 text-[12.5px]">
                  <button
                    type="button"
                    onClick={expandAll}
                    className="text-[#0071e3] hover:underline cursor-pointer"
                  >
                    全部展开
                  </button>
                  <span className="text-black/20">|</span>
                  <button
                    type="button"
                    onClick={collapseAll}
                    className="text-[#6e6e73] hover:text-[#1d1d1f] cursor-pointer"
                  >
                    全部折叠
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="bg-[#f5f5f7] text-[#6e6e73] text-[12px] border-b border-black/[0.07]">
                    <tr>
                      <th className="py-2.5 px-5 font-medium whitespace-nowrap">章 / 节</th>
                      <th className="py-2.5 px-3 font-medium w-24 text-center whitespace-nowrap">覆盖状态</th>
                      <th className="py-2.5 px-3 font-medium w-20 text-right whitespace-nowrap">总题数</th>
                      <th className="py-2.5 px-3 font-medium w-24 text-right whitespace-nowrap">3年可用</th>
                      <th className="py-2.5 px-3 font-medium w-40 text-center whitespace-nowrap">
                        题型（选/问/实）
                      </th>
                      <th className="py-2.5 px-5 font-medium w-40 text-center whitespace-nowrap">
                        难度（简/中/难）
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05]">
                    {visibleChapters.map((ch) => {
                      const isExpanded = expandedIds.has(ch.id);
                      const childList = onlyUncovered
                        ? ch.children.filter((s) => !s.covered)
                        : ch.children;
                      return (
                        <React.Fragment key={ch.id}>
                          <tr
                            onClick={() => toggleExpand(ch.id)}
                            className="hover:bg-[#fafafa] cursor-pointer transition-colors"
                          >
                            <td className="py-3 px-5 font-medium text-[#1d1d1f]">
                              <div className="flex items-center gap-2">
                                {ch.children.length > 0 ? (
                                  isExpanded ? (
                                    <ChevronDown className="w-4 h-4 text-[#86868b] shrink-0" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4 text-[#86868b] shrink-0" />
                                  )
                                ) : (
                                  <span className="w-4 inline-block" />
                                )}
                                <span>
                                  {ch.code} {ch.title}
                                </span>
                                <span className="text-[11.5px] font-normal text-[#86868b]">
                                  ({ch.children.filter((s) => s.covered).length}/{ch.children.length}
                                  节)
                                </span>
                              </div>
                            </td>
                            <td className="py-3 px-3 text-center">
                              {ch.covered ? (
                                <span className="inline-block px-2 py-0.5 rounded-full text-[11.5px] font-medium bg-[#1b8a4b]/10 text-[#1b8a4b]">
                                  已覆盖
                                </span>
                              ) : (
                                <span className="inline-block px-2 py-0.5 rounded-full text-[11.5px] font-medium bg-[#d70015]/10 text-[#d70015]">
                                  未覆盖
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-semibold tabular-nums">
                              {ch.totalCount}
                            </td>
                            <td className="py-3 px-3 text-right text-[#6e6e73] tabular-nums">
                              {ch.available3YrCount}
                            </td>
                            <td className="py-3 px-3 text-center text-[#424245] tabular-nums">
                              {ch.byType.choice} / {ch.byType.short_answer} / {ch.byType.practical}
                            </td>
                            <td className="py-3 px-5 text-center text-[#424245] tabular-nums">
                              {ch.byDifficulty.easy} / {ch.byDifficulty.medium} /{' '}
                              {ch.byDifficulty.hard}
                            </td>
                          </tr>

                          {isExpanded &&
                            childList.map((sec) => (
                              <tr key={sec.id} className="bg-[#fafafa]/80 text-[#424245]">
                                <td className="py-2.5 pl-12 pr-5">
                                  <span className="text-[#86868b] mr-2">{sec.code}</span>
                                  <span>{sec.title}</span>
                                </td>
                                <td className="py-2.5 px-3 text-center">
                                  {sec.covered ? (
                                    <span className="inline-block px-2 py-0.5 rounded-full text-[11px] bg-[#1b8a4b]/10 text-[#1b8a4b]">
                                      已有题
                                    </span>
                                  ) : (
                                    <span className="inline-block px-2 py-0.5 rounded-full text-[11px] bg-black/5 text-[#86868b]">
                                      0 题
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-right tabular-nums">
                                  {sec.totalCount}
                                </td>
                                <td className="py-2.5 px-3 text-right text-[#86868b] tabular-nums">
                                  {sec.available3YrCount}
                                </td>
                                <td className="py-2.5 px-3 text-center text-[#6e6e73] tabular-nums">
                                  {sec.byType.choice} / {sec.byType.short_answer} /{' '}
                                  {sec.byType.practical}
                                </td>
                                <td className="py-2.5 px-5 text-center text-[#6e6e73] tabular-nums">
                                  {sec.byDifficulty.easy} / {sec.byDifficulty.medium} /{' '}
                                  {sec.byDifficulty.hard}
                                </td>
                              </tr>
                            ))}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      <TextbookManagerModal
        open={showTextbookMgr}
        onClose={() => setShowTextbookMgr(false)}
        majors={majors}
        initialMajorId={selectedMajorId ? Number(selectedMajorId) : null}
        onChanged={async () => {
          await onRefreshMajors();
          await loadSummary();
        }}
      />
    </div>
  );
}
