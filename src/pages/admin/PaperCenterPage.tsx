import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  Printer,
  RefreshCw,
  Sparkles,
  Trash2,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  FolderOpen,
} from 'lucide-react';
import {
  DIFFICULTIES,
  DIFFICULTY_LABELS,
  QUESTION_TYPES,
  QUESTION_TYPE_LABELS,
  type BucketAvailability,
  type Difficulty,
  type DifficultyRatio,
  type MajorWithChapters,
  type PaperBatchDTO,
  type PaperMode,
  type QuestionType,
  type SectionPaperConfig,
} from '@shared/types';
import { api, getStoredServerUrl, getStoredToken } from '@/api/client';
import { SegmentedControl } from '@/components/SegmentedControl';
import { RichContent } from '@/components/RichContent';
import { NativeDialog } from '@/components/NativeDialog';
import { useToast } from '@/components/Toast';

interface PaperCenterPageProps {
  majors: MajorWithChapters[];
}

function clientAllocateCounts(total: number, ratio: DifficultyRatio): Record<Difficulty, number> {
  if (total <= 0 || ratio.easy + ratio.medium + ratio.hard !== 100) {
    return { easy: 0, medium: 0, hard: 0 };
  }
  const tieOrder: Difficulty[] = ['medium', 'easy', 'hard'];
  const items = tieOrder.map((d, priority) => {
    const exact = (total * ratio[d]) / 100;
    const base = Math.floor(exact);
    return { d, base, rem: exact - base, priority };
  });
  const res: Record<Difficulty, number> = { easy: 0, medium: 0, hard: 0 };
  let sum = 0;
  for (const it of items) {
    res[it.d] = it.base;
    sum += it.base;
  }
  const left = total - sum;
  const sorted = [...items].sort((a, b) =>
    Math.abs(b.rem - a.rem) > 1e-9 ? b.rem - a.rem : a.priority - b.priority
  );
  for (let i = 0; i < left; i++) {
    res[sorted[i].d] += 1;
  }
  return res;
}

const RATIO_PRESETS: Array<{ label: string; ratio: DifficultyRatio }> = [
  { label: '100% 简单', ratio: { easy: 100, medium: 0, hard: 0 } },
  { label: '60 / 30 / 10', ratio: { easy: 60, medium: 30, hard: 10 } },
  { label: '50 / 30 / 20', ratio: { easy: 50, medium: 30, hard: 20 } },
  { label: '30 / 50 / 20', ratio: { easy: 30, medium: 50, hard: 20 } },
];

function makeDefaultSections(): SectionPaperConfig[] {
  return [
    {
      type: 'choice',
      enabled: true,
      count: 10,
      scorePerQuestion: 3,
      ratio: { easy: 60, medium: 30, hard: 10 },
    },
    {
      type: 'short_answer',
      enabled: true,
      count: 4,
      scorePerQuestion: 10,
      ratio: { easy: 50, medium: 30, hard: 20 },
    },
    {
      type: 'practical',
      enabled: true,
      count: 2,
      scorePerQuestion: 15,
      ratio: { easy: 0, medium: 50, hard: 50 },
    },
  ];
}

export function PaperCenterPage({ majors }: PaperCenterPageProps) {
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState<'create' | 'history'>('create');

  const [majorId, setMajorId] = useState<number>(() => majors[0]?.id ?? 0);
  const [title, setTitle] = useState(() =>
    majors[0] ? `2026-2027学年《${majors[0].textbookTitle || majors[0].name}》期末试卷` : ''
  );
  const [durationMinutes, setDurationMinutes] = useState(120);
  const [mode, setMode] = useState<PaperMode>('ab');
  const [selectedChapterIds, setSelectedChapterIds] = useState<Set<number>>(new Set());
  const [showChapterPicker, setShowChapterPicker] = useState(false);

  const [sectionsA, setSectionsA] = useState<SectionPaperConfig[]>(makeDefaultSections);
  const [useSeparateB, setUseSeparateB] = useState(false);
  const [sectionsB, setSectionsB] = useState<SectionPaperConfig[]>(makeDefaultSections);

  const [availability, setAvailability] = useState<BucketAvailability[]>([]);
  const [generating, setGenerating] = useState(false);

  const [activeBatch, setActiveBatch] = useState<PaperBatchDTO | null>(null);
  const [activeVariant, setActiveVariant] = useState<'A' | 'B'>('A');
  const [swappingId, setSwappingId] = useState<number | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const [batches, setBatches] = useState<PaperBatchDTO[]>([]);

  const [exportBatch, setExportBatch] = useState<PaperBatchDTO | null>(null);
  const [exportDocx, setExportDocx] = useState(true);
  const [exportPdf, setExportPdf] = useState(true);
  const [exportExam, setExportExam] = useState(true);
  const [exportAnswer, setExportAnswer] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [lastExportFolder, setLastExportFolder] = useState<string | null>(null);

  const currentMajor = useMemo(
    () => majors.find((m) => m.id === majorId) ?? majors[0],
    [majors, majorId]
  );

  useEffect(() => {
    if (majors.length > 0 && !majors.some((m) => m.id === majorId)) {
      setMajorId(majors[0].id);
    }
  }, [majors, majorId]);

  useEffect(() => {
    if (!currentMajor) return;
    const allIds = new Set<number>();
    for (const ch of currentMajor.chapters) {
      allIds.add(ch.id);
      for (const sec of ch.children) allIds.add(sec.id);
    }
    setSelectedChapterIds(allIds);
  }, [currentMajor]);

  useEffect(() => {
    if (!currentMajor) return;
    const ids = Array.from(selectedChapterIds);
    api
      .getPaperAvailability(currentMajor.id, ids, false)
      .then((res) => setAvailability(res.buckets))
      .catch(() => {});
  }, [currentMajor, selectedChapterIds, activeBatch]);

  const loadHistory = useCallback(async () => {
    try {
      const res = await api.listPaperBatches();
      setBatches(res.batches);
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  }, [showToast]);

  useEffect(() => {
    if (subTab === 'history') {
      void loadHistory();
    }
  }, [subTab, loadHistory]);

  const availMap = useMemo(() => {
    const m = new Map<string, BucketAvailability>();
    for (const b of availability) m.set(`${b.type}:${b.difficulty}`, b);
    return m;
  }, [availability]);

  const updateSection = (
    target: 'A' | 'B',
    type: QuestionType,
    updater: (s: SectionPaperConfig) => SectionPaperConfig
  ) => {
    const setter = target === 'A' ? setSectionsA : setSectionsB;
    setter((prev) => prev.map((s) => (s.type === type ? updater(s) : s)));
  };

  const combinedNeeds = useMemo(() => {
    const need = new Map<string, number>();
    const effB = mode === 'ab' ? (useSeparateB ? sectionsB : sectionsA) : [];
    for (const sec of sectionsA) {
      if (!sec.enabled) continue;
      const alloc = clientAllocateCounts(sec.count, sec.ratio);
      for (const d of DIFFICULTIES) {
        need.set(`${sec.type}:${d}`, (need.get(`${sec.type}:${d}`) ?? 0) + alloc[d]);
      }
    }
    for (const sec of effB) {
      if (!sec.enabled) continue;
      const alloc = clientAllocateCounts(sec.count, sec.ratio);
      for (const d of DIFFICULTIES) {
        need.set(`${sec.type}:${d}`, (need.get(`${sec.type}:${d}`) ?? 0) + alloc[d]);
      }
    }
    return need;
  }, [mode, useSeparateB, sectionsA, sectionsB]);

  const totalScoreA = useMemo(
    () =>
      sectionsA.reduce((acc, s) => acc + s.count * s.scorePerQuestion, 0),
    [sectionsA]
  );

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentMajor) return;
    if (selectedChapterIds.size === 0) {
      showToast('请至少勾选一个参与抽题的章节', 'error');
      setShowChapterPicker(true);
      return;
    }
    setGenerating(true);
    try {
      const res = await api.generatePaperBatch({
        majorId: currentMajor.id,
        title: title.trim() || `${currentMajor.name}试卷`,
        durationMinutes,
        mode,
        chapterIds: Array.from(selectedChapterIds),
        allChapters: false,
        sectionsA,
        useSeparateRatioForB: mode === 'ab' && useSeparateB,
        sectionsB: mode === 'ab' && useSeparateB ? sectionsB : undefined,
      });
      setActiveBatch(res.batch);
      setActiveVariant('A');
      showToast(
        mode === 'ab'
          ? 'A/B 两套无重复试卷草稿已生成，可预览换题后定稿'
          : '试卷草稿已生成，可预览换题后定稿',
        'success'
      );
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleSwap = async (pqId: number) => {
    setSwappingId(pqId);
    try {
      const res = await api.swapPaperQuestion(pqId);
      setActiveBatch(res.batch);
      showToast('已更换为另一道符合 3 年防重条件的同难度题目', 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setSwappingId(null);
    }
  };

  const handleFinalize = async () => {
    if (!activeBatch) return;
    setFinalizing(true);
    try {
      const res = await api.finalizePaperBatch(activeBatch.id);
      setActiveBatch(res.batch);
      showToast('试卷已定稿归档，入选题目已正式记入 3 年防重记录', 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setFinalizing(false);
    }
  };

  const handleDiscardDraft = async () => {
    if (!activeBatch) return;
    try {
      await api.deleteDraftBatch(activeBatch.id);
      setActiveBatch(null);
      showToast('草稿已删除（未消耗任何 3 年冷却记录）', 'info');
      if (subTab === 'history') void loadHistory();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleRunExport = async () => {
    if (!exportBatch) return;
    const formats: Array<'docx' | 'pdf'> = [];
    if (exportDocx) formats.push('docx');
    if (exportPdf) formats.push('pdf');
    if (formats.length === 0 || (!exportExam && !exportAnswer)) {
      showToast('请至少选择一种文件格式和文档类型', 'error');
      return;
    }

    if (window.electronAPI?.exportBatchBundle) {
      setExporting(true);
      setLastExportFolder(null);
      try {
        const res = await window.electronAPI.exportBatchBundle({
          batchId: exportBatch.id,
          formats,
          includeExam: exportExam,
          includeAnswer: exportAnswer,
          token: getStoredToken(),
          serverUrl: getStoredServerUrl(),
        });
        if (res.error) {
          showToast(res.error, 'error');
        } else if (!res.canceled && res.files) {
          setLastExportFolder(res.folderPath ?? null);
          showToast(`已成功导出 ${res.files.length} 份试卷文档`, 'success');
        }
      } finally {
        setExporting(false);
      }
      return;
    }

    for (const paper of exportBatch.papers) {
      if (exportDocx && exportExam) window.open(api.getDocxExportUrl(paper.id, 'exam'), '_blank');
      if (exportDocx && exportAnswer) window.open(api.getDocxExportUrl(paper.id, 'answer'), '_blank');
      if (exportPdf && exportExam) window.open(api.getHtmlExportUrl(paper.id, 'exam'), '_blank');
      if (exportPdf && exportAnswer) window.open(api.getHtmlExportUrl(paper.id, 'answer'), '_blank');
    }
    showToast('已在浏览器中打开导出文件（PDF 请按 Ctrl+P 另存为 PDF）', 'info');
  };

  const renderRatioRows = (target: 'A' | 'B', list: SectionPaperConfig[]) => (
    <div className="space-y-4">
      {list.map((sec) => {
        const sum = sec.ratio.easy + sec.ratio.medium + sec.ratio.hard;
        const alloc = clientAllocateCounts(sec.count, sec.ratio);
        const isValidSum = sum === 100;

        return (
          <div
            key={`${target}-${sec.type}`}
            className={`rounded-xl border p-4 transition-colors ${
              sec.enabled
                ? 'border-black/[0.08] bg-white'
                : 'border-black/[0.05] bg-[#f5f5f7]/60 opacity-70'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-[14px] font-semibold text-[#1d1d1f] cursor-pointer">
                <input
                  type="checkbox"
                  checked={sec.enabled}
                  disabled={target === 'B'}
                  onChange={(e) => {
                    const enabled = e.target.checked;
                    updateSection('A', sec.type, (s) => ({ ...s, enabled }));
                    updateSection('B', sec.type, (s) => ({ ...s, enabled }));
                  }}
                  className="w-4 h-4 accent-[#0071e3]"
                />
                {QUESTION_TYPE_LABELS[sec.type]}
              </label>

              {sec.enabled && (
                <div className="flex flex-wrap items-center gap-3 text-[13px]">
                  <label className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
                    <span className="text-[#6e6e73] whitespace-nowrap shrink-0">题数</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={sec.count}
                      disabled={target === 'B'}
                      onChange={(e) => {
                        const c = Math.max(1, Number(e.target.value) || 1);
                        updateSection('A', sec.type, (s) => ({ ...s, count: c }));
                        updateSection('B', sec.type, (s) => ({ ...s, count: c }));
                      }}
                      className="hig-input !w-[72px] shrink-0 min-h-[32px] py-1 text-center"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
                    <span className="text-[#6e6e73] whitespace-nowrap shrink-0">每题</span>
                    <input
                      type="number"
                      min={0.5}
                      step={0.5}
                      max={100}
                      value={sec.scorePerQuestion}
                      disabled={target === 'B'}
                      onChange={(e) => {
                        const sc = Math.max(0.5, Number(e.target.value) || 1);
                        updateSection('A', sec.type, (s) => ({ ...s, scorePerQuestion: sc }));
                        updateSection('B', sec.type, (s) => ({ ...s, scorePerQuestion: sc }));
                      }}
                      className="hig-input !w-[72px] shrink-0 min-h-[32px] py-1 text-center"
                    />
                    <span className="text-[#6e6e73] whitespace-nowrap shrink-0">分</span>
                  </label>
                  <span className="text-[#1d1d1f] font-medium whitespace-nowrap shrink-0">
                    小计 {Number((sec.count * sec.scorePerQuestion).toFixed(1))} 分
                  </span>
                </div>
              )}
            </div>

            {sec.enabled && (
              <div className="mt-3.5 pt-3 border-t border-black/[0.06] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3 text-[13px]">
                    {DIFFICULTIES.map((d) => (
                      <label key={d} className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
                        <span className="text-[#6e6e73] whitespace-nowrap shrink-0">{DIFFICULTY_LABELS[d]}</span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={sec.ratio[d]}
                          onChange={(e) => {
                            const val = Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0)));
                            updateSection(target, sec.type, (s) => ({
                              ...s,
                              ratio: { ...s.ratio, [d]: val },
                            }));
                          }}
                          className="hig-input !w-[68px] shrink-0 min-h-[32px] py-1 text-center"
                        />
                        <span className="text-[#86868b] shrink-0">%</span>
                      </label>
                    ))}
                    {!isValidSum && (
                      <span className="text-[12px] font-medium text-[#d70015]">
                        当前合计 {sum}%（需等于 100%）
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {RATIO_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() =>
                          updateSection(target, sec.type, (s) => ({
                            ...s,
                            ratio: { easy: p.ratio.hard, medium: p.ratio.medium, hard: p.ratio.easy },
                          }))
                        }
                        className="px-2 py-1 rounded-md bg-[#f5f5f7] hover:bg-[#e8e8ed] text-[11.5px] text-[#424245] cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {isValidSum && (
                  <div className="flex flex-wrap items-center gap-4 text-[12px]">
                    {DIFFICULTIES.map((d) => {
                      const needTotal = combinedNeeds.get(`${sec.type}:${d}`) ?? 0;
                      const avail = availMap.get(`${sec.type}:${d}`)?.available3Yr ?? 0;
                      const lacking = needTotal > avail;
                      return (
                        <span
                          key={d}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md ${
                            lacking
                              ? 'bg-[#d70015]/10 text-[#d70015] font-medium'
                              : 'bg-[#f5f5f7] text-[#424245]'
                          }`}
                        >
                          {lacking && <AlertTriangle className="w-3 h-3" />}
                          {DIFFICULTY_LABELS[d]}：本卷 {alloc[d]} 题（
                          {mode === 'ab' ? `AB共需 ${needTotal} / ` : ''}
                          3年未用库存 {avail}）
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  const previewPaper = activeBatch ? activeBatch.papers[0] ?? null : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight text-[#1d1d1f] m-0">
            智能抽题与 AB 卷组卷
          </h1>
          <p className="text-[13.5px] text-[#6e6e73] mt-1 mb-0">
            严格保障 3 年内题目不重复，自由设定各题型难度比例，一键生成并导出 Word / PDF 试卷与参考答案
          </p>
        </div>

        <SegmentedControl<'create' | 'history'>
          ariaLabel="切换组卷视图"
          value={subTab}
          onChange={(v) => {
            setSubTab(v);
            if (v === 'history') setActiveBatch(null);
          }}
          options={[
            { value: 'create', label: '新建组卷' },
            { value: 'history', label: '历史试卷' },
          ]}
        />
      </div>

      {activeBatch && previewPaper ? (
        <div className="space-y-5">
          <div className="hig-card p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-[18px] font-semibold text-[#1d1d1f] m-0">
                  {activeBatch.title}
                </h2>
                {activeBatch.status === 'finalized' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[12px] font-medium bg-[#1b8a4b]/10 text-[#1b8a4b]">
                    <CheckCircle2 className="w-3.5 h-3.5" /> 已定稿归档
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[12px] font-medium bg-[#b25e09]/10 text-[#b25e09]">
                    草稿预览（定稿前不消耗 3 年冷却期）
                  </span>
                )}
              </div>
              <div className="text-[13px] text-[#6e6e73]">
                {activeBatch.majorName} · {activeBatch.mode === 'ab' ? 'A/B 双套卷（完全互斥零重题）' : '单套卷'} · 满分 {previewPaper.totalScore} 分 · 时长 {previewPaper.durationMinutes} 分钟
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveBatch(null)}
                className="hig-btn-secondary"
              >
                返回
              </button>
              {activeBatch.status === 'draft' && (
                <>
                  <button
                    type="button"
                    onClick={handleDiscardDraft}
                    className="hig-btn-danger"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    放弃草稿
                  </button>
                  <button
                    type="button"
                    disabled={finalizing}
                    onClick={handleFinalize}
                    className="hig-btn-primary"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {finalizing ? '归档中...' : '定稿归档'}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setLastExportFolder(null);
                  setExportBatch(activeBatch);
                }}
                className={
                  activeBatch.status === 'finalized' ? 'hig-btn-primary' : 'hig-btn-secondary'
                }
              >
                <Download className="w-4 h-4" />
                导出 Word / PDF
              </button>
            </div>
          </div>

          {activeBatch.mode === 'ab' && (
            <div className="flex items-center justify-between">
              <SegmentedControl<'A' | 'B'>
                ariaLabel="切换预览 A 卷或 B 卷"
                value={activeVariant}
                onChange={setActiveVariant}
                options={[
                  { value: 'A', label: 'A 卷预览', badge: `${activeBatch.papers.find((p) => p.variant === 'A')?.questions.length ?? 0}题` },
                  { value: 'B', label: 'B 卷预览', badge: `${activeBatch.papers.find((p) => p.variant === 'B')?.questions.length ?? 0}题` },
                ]}
              />
              <span className="text-[12.5px] text-[#6e6e73]">
                当前卷实际难度：简{' '}
                {previewPaper.questions.filter((q) => q.snapshot.difficulty === 'easy').length} · 中{' '}
                {previewPaper.questions.filter((q) => q.snapshot.difficulty === 'medium').length} ·
                难 {previewPaper.questions.filter((q) => q.snapshot.difficulty === 'hard').length}
              </span>
            </div>
          )}

          <div className="space-y-5">
            {QUESTION_TYPES.map((qType) => {
              const items = previewPaper.questions.filter((q) => q.sectionType === qType);
              if (items.length === 0) return null;
              return (
                <div key={qType} className="hig-card overflow-hidden">
                  <div className="px-5 py-3 bg-[#f5f5f7] border-b border-black/[0.07] flex items-center justify-between">
                    <span className="font-semibold text-[14px] text-[#1d1d1f]">
                      {QUESTION_TYPE_LABELS[qType]}（共 {items.length} 题，每题 {items[0].score} 分）
                    </span>
                  </div>
                  <div className="divide-y divide-black/[0.06]">
                    {items.map((item, idx) => (
                      <div key={item.id} className="p-5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-[#1d1d1f] text-[13.5px]">
                              第 {idx + 1} 题
                            </span>
                            <span className="px-2 py-0.5 rounded bg-black/5 text-[#424245]">
                              {DIFFICULTY_LABELS[item.snapshot.difficulty]}
                            </span>
                            <span className="text-[#86868b]">{item.snapshot.chapterLabel}</span>
                          </div>

                          {activeBatch.status === 'draft' && (
                            <button
                              type="button"
                              disabled={swappingId === item.id}
                              onClick={() => void handleSwap(item.id)}
                              className="hig-btn-secondary min-h-[28px] px-2.5 text-[12px]"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${swappingId === item.id ? 'animate-spin' : ''}`}
                              />
                              换一题
                            </button>
                          )}
                        </div>

                        <RichContent content={item.snapshot.stem} />

                        {item.snapshot.type === 'choice' && item.snapshot.options && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 pl-3 text-[13.5px] text-[#424245]">
                            {(['A', 'B', 'C', 'D'] as const).map((k) => (
                              <div key={k} className="flex items-baseline gap-1.5">
                                <span
                                  className={`font-semibold ${
                                    item.snapshot.answer === k ? 'text-[#1b8a4b]' : 'text-[#6e6e73]'
                                  }`}
                                >
                                  {k}.
                                </span>
                                <RichContent content={item.snapshot.options![k]} />
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="text-[12.5px] text-[#1b8a4b] bg-[#1b8a4b]/[0.05] rounded-lg px-3 py-2">
                          <span className="font-medium">参考答案：</span>
                          <RichContent content={item.snapshot.answer} className="inline" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : subTab === 'history' ? (
        <div className="hig-card overflow-hidden">
          {batches.length === 0 ? (
            <div className="p-12 text-center text-[#6e6e73]">
              暂无组卷记录，点击「新建组卷」即可开始抽题。
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-[13.5px]">
              <thead className="bg-[#f5f5f7] text-[#6e6e73] text-[12px] border-b border-black/[0.07]">
                <tr>
                  <th className="py-3 px-5 font-medium">试卷名称</th>
                  <th className="py-3 px-3 font-medium">专业</th>
                  <th className="py-3 px-3 font-medium">类型</th>
                  <th className="py-3 px-3 font-medium">状态</th>
                  <th className="py-3 px-3 font-medium">创建时间</th>
                  <th className="py-3 px-5 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06]">
                {batches.map((b) => (
                  <tr key={b.id} className="hover:bg-[#fafafa]">
                    <td className="py-3.5 px-5 font-medium text-[#1d1d1f]">{b.title}</td>
                    <td className="py-3.5 px-3 text-[#6e6e73]">{b.majorName}</td>
                    <td className="py-3.5 px-3 text-[#424245]">
                      {b.mode === 'ab' ? 'A/B 双卷' : '单卷'}
                    </td>
                    <td className="py-3.5 px-3">
                      {b.status === 'finalized' ? (
                        <span className="px-2 py-0.5 rounded-full text-[12px] bg-[#1b8a4b]/10 text-[#1b8a4b] font-medium">
                          已定稿
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[12px] bg-[#b25e09]/10 text-[#b25e09] font-medium">
                          草稿
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-[#86868b] text-[12.5px]">
                      {new Date(b.finalizedAt ?? b.createdAt).toLocaleString('zh-CN')}
                    </td>
                    <td className="py-3.5 px-5 text-right space-x-2">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveBatch(b);
                          setActiveVariant('A');
                        }}
                        className="hig-btn-secondary min-h-[30px] px-3 text-[12.5px]"
                      >
                        查看
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setLastExportFolder(null);
                          setExportBatch(b);
                        }}
                        className="hig-btn-primary min-h-[30px] px-3 text-[12.5px]"
                      >
                        <Download className="w-3.5 h-3.5" />
                        导出
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <form onSubmit={handleGenerate} className="space-y-5">
          <div className="hig-card p-6 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-4">
                <label htmlFor="pc-major" className="block text-[13px] font-medium text-[#1d1d1f] mb-1.5">
                  所属专业
                </label>
                <select
                  id="pc-major"
                  value={majorId}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    setMajorId(id);
                    const m = majors.find((x) => x.id === id);
                    if (m) {
                      setTitle(`2026-2027学年《${m.textbookTitle || m.name}》期末试卷`);
                    }
                  }}
                  className="hig-input"
                >
                  {majors.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-6">
                <label htmlFor="pc-title" className="block text-[13px] font-medium text-[#1d1d1f] mb-1.5">
                  试卷标题
                </label>
                <input
                  id="pc-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="hig-input"
                />
              </div>

              <div className="md:col-span-2">
                <label htmlFor="pc-duration" className="block text-[13px] font-medium text-[#1d1d1f] mb-1.5">
                  时长（分钟）
                </label>
                <input
                  id="pc-duration"
                  type="number"
                  min={30}
                  max={300}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value) || 120)}
                  className="hig-input"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-black/[0.06]">
              <div className="flex items-center gap-3">
                <span className="text-[13px] font-medium text-[#1d1d1f]">出卷模式：</span>
                <SegmentedControl<PaperMode>
                  ariaLabel="选择出卷模式"
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: 'ab', label: '一次出两套（A/B 卷）' },
                    { value: 'single', label: '单套试卷' },
                  ]}
                />
              </div>

              <button
                type="button"
                onClick={() => setShowChapterPicker((v) => !v)}
                aria-expanded={showChapterPicker}
                className={`inline-flex items-center gap-1.5 text-[13px] hover:underline cursor-pointer ${
                  selectedChapterIds.size === 0 ? 'text-[#d70015] font-medium' : 'text-[#0071e3]'
                }`}
              >
                {showChapterPicker ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
                {selectedChapterIds.size === 0
                  ? '请至少勾选 1 个抽题章节'
                  : `抽题章节范围（已勾选 ${selectedChapterIds.size} 个章节节点）`}
              </button>
            </div>

            {showChapterPicker && currentMajor && (
              <div className="rounded-xl bg-[#f5f5f7] p-4 space-y-2.5 max-h-[260px] scroll-region">
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="font-medium text-[#1d1d1f]">勾选本次参与抽题的章节：</span>
                  <div className="space-x-3">
                    <button
                      type="button"
                      onClick={() => {
                        const all = new Set<number>();
                        for (const ch of currentMajor.chapters) {
                          all.add(ch.id);
                          for (const s of ch.children) all.add(s.id);
                        }
                        setSelectedChapterIds(all);
                      }}
                      className="text-[#0071e3] hover:underline cursor-pointer"
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedChapterIds(new Set())}
                      className="text-[#6e6e73] hover:underline cursor-pointer"
                    >
                      清空
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {currentMajor.chapters.map((ch) => {
                    const groupIds = [ch.id, ...ch.children.map((s) => s.id)];
                    const allChecked = groupIds.every((id) => selectedChapterIds.has(id));
                    return (
                      <label
                        key={ch.id}
                        className="flex items-center gap-2 bg-white rounded-lg px-3 py-2 text-[13px] border border-black/[0.06] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={allChecked}
                          onChange={(e) => {
                            const next = new Set(selectedChapterIds);
                            if (e.target.checked) {
                              groupIds.forEach((id) => next.add(id));
                            } else {
                              groupIds.forEach((id) => next.delete(id));
                            }
                            setSelectedChapterIds(next);
                          }}
                          className="w-4 h-4 accent-[#0071e3]"
                        />
                        <span className="truncate">
                          {ch.code} {ch.title}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="hig-card p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[16px] font-semibold text-[#1d1d1f] m-0">
                {mode === 'ab' && useSeparateB
                  ? 'A 卷题型与难度比例设置'
                  : '题型、分值与难度比例设置'}
              </h2>
              {mode === 'ab' && (
                <label className="inline-flex items-center gap-2 text-[13px] font-medium text-[#0071e3] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={useSeparateB}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setUseSeparateB(next);
                      if (next) {
                        setSectionsB(sectionsA.map((s) => ({ ...s, ratio: { ...s.ratio } })));
                      }
                    }}
                    className="w-4 h-4 accent-[#0071e3]"
                  />
                  为 B 卷单独设置难度比例
                </label>
              )}
            </div>

            {renderRatioRows('A', sectionsA)}

            {mode === 'ab' && useSeparateB && (
              <div className="pt-4 border-t border-black/[0.08] space-y-3">
                <h3 className="text-[15px] font-semibold text-[#1d1d1f] m-0">
                  B 卷独立难度比例设置（题型数量与分值与 A 卷保持一致）
                </h3>
                {renderRatioRows('B', sectionsB)}
              </div>
            )}
          </div>

          <div className="hig-card px-6 py-4 flex flex-wrap items-center justify-between gap-4">
            <div className="text-[14px] text-[#424245]">
              卷面满分：
              <span className="text-[20px] font-semibold text-[#1d1d1f] mx-1">
                {Number(totalScoreA.toFixed(1))}
              </span>
              分
              {mode === 'ab' && (
                <span className="ml-3 text-[13px] text-[#6e6e73]">
                  将同时生成互不重复的 A 卷与 B 卷（自动排除近 3 年已定稿题目）
                </span>
              )}
            </div>
            <button
              type="submit"
              disabled={generating || selectedChapterIds.size === 0}
              className="hig-btn-primary min-h-[42px] px-6 text-[14.5px]"
            >
              <Sparkles className="w-4 h-4" />
              {generating ? '正在抽题组卷...' : mode === 'ab' ? '一键生成 AB 卷草稿' : '一键生成试卷草稿'}
            </button>
          </div>
        </form>
      )}

      <NativeDialog
        open={Boolean(exportBatch)}
        onClose={() => setExportBatch(null)}
        title="导出 Word 与 PDF 试卷"
        subtitle={
          exportBatch
            ? `${exportBatch.title}（${exportBatch.mode === 'ab' ? '含 A/B 两套卷' : '单套卷'}）`
            : ''
        }
        maxWidthClass="max-w-lg"
        footer={
          <>
            <button type="button" onClick={() => setExportBatch(null)} className="hig-btn-secondary">
              关闭
            </button>
            {lastExportFolder && window.electronAPI?.openFolder && (
              <button
                type="button"
                onClick={() => window.electronAPI!.openFolder(lastExportFolder)}
                className="hig-btn-secondary"
              >
                <FolderOpen className="w-4 h-4 text-[#0071e3]" />
                打开导出文件夹
              </button>
            )}
            <button
              type="button"
              disabled={exporting}
              onClick={handleRunExport}
              className="hig-btn-primary"
            >
              <Download className="w-4 h-4" />
              {exporting ? '正在生成文档...' : '选择目录并导出'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <fieldset className="border border-black/[0.08] rounded-xl p-4 space-y-2.5">
            <legend className="text-[13px] font-semibold text-[#1d1d1f] px-1">
              导出文件格式
            </legend>
            <label className="flex items-center gap-2.5 text-[13.5px] cursor-pointer">
              <input
                type="checkbox"
                checked={exportDocx}
                onChange={(e) => setExportDocx(e.target.checked)}
                className="w-4 h-4 accent-[#0071e3]"
              />
              <FileText className="w-4 h-4 text-[#0071e3]" />
              <span>Word 文档（.docx，含嵌入图片与可编辑原生公式）</span>
            </label>
            <label className="flex items-center gap-2.5 text-[13.5px] cursor-pointer">
              <input
                type="checkbox"
                checked={exportPdf}
                onChange={(e) => setExportPdf(e.target.checked)}
                className="w-4 h-4 accent-[#0071e3]"
              />
              <Printer className="w-4 h-4 text-[#d70015]" />
              <span>PDF 打印版（.pdf，A4 规范排版、KaTeX 公式与自动页码）</span>
            </label>
          </fieldset>

          <fieldset className="border border-black/[0.08] rounded-xl p-4 space-y-2.5">
            <legend className="text-[13px] font-semibold text-[#1d1d1f] px-1">
              导出文档内容
            </legend>
            <label className="flex items-center gap-2.5 text-[13.5px] cursor-pointer">
              <input
                type="checkbox"
                checked={exportExam}
                onChange={(e) => setExportExam(e.target.checked)}
                className="w-4 h-4 accent-[#0071e3]"
              />
              <span>试题卷（含考生信息栏、得分表与问答/实践题作答空白）</span>
            </label>
            <label className="flex items-center gap-2.5 text-[13.5px] cursor-pointer">
              <input
                type="checkbox"
                checked={exportAnswer}
                onChange={(e) => setExportAnswer(e.target.checked)}
                className="w-4 h-4 accent-[#0071e3]"
              />
              <span>独立参考答案卷（含各题标准答案与评分解析）</span>
            </label>
          </fieldset>

          {lastExportFolder && (
            <div className="rounded-lg bg-[#1b8a4b]/10 px-3.5 py-2.5 text-[13px] text-[#1b8a4b]">
              已全部导出至：{lastExportFolder}
            </div>
          )}
        </div>
      </NativeDialog>
    </div>
  );
}
