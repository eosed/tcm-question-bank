import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, Sigma, ChevronDown, ChevronRight } from 'lucide-react';
import type {
  ChoiceOptions,
  Difficulty,
  MajorWithChapters,
  QuestionDTO,
  QuestionInput,
  QuestionType,
} from '@shared/types';
import { api } from '@/api/client';
import { SegmentedControl } from './SegmentedControl';
import { RichContent } from './RichContent';
import { useToast } from './Toast';

interface SelectableChapterOption {
  id: number;
  label: string;
  majorName: string;
}

function flattenSubmittableChapters(majors: MajorWithChapters[]): SelectableChapterOption[] {
  const list: SelectableChapterOption[] = [];
  for (const m of majors) {
    for (const ch of m.chapters) {
      const chName = ch.code ? `${ch.code} ${ch.title}` : ch.title;
      if (ch.canSubmit) {
        list.push({ id: ch.id, label: `${chName}（整章）`, majorName: m.name });
      }
      for (const sec of ch.children) {
        if (sec.canSubmit) {
          const secName = sec.code ? `${sec.code} ${sec.title}` : sec.title;
          list.push({ id: sec.id, label: `${chName} / ${secName}`, majorName: m.name });
        }
      }
    }
  }
  return list;
}

const FORMULA_SNIPPETS = [
  { label: '$行内$', snippet: '$x$' },
  { label: '$$独立$$', snippet: '\n$$\n\\sum_{i=1}^{n} x_i\n$$\n' },
  { label: '分式', snippet: '$\\frac{a}{b}$' },
  { label: '根号', snippet: '$\\sqrt{x}$' },
  { label: '上下标', snippet: '$x_i^2$' },
];

interface QuestionEditorProps {
  majors: MajorWithChapters[];
  initialQuestion?: QuestionDTO | null;
  defaultChapterId?: number;
  submitLabel?: string;
  onSuccess: (q: QuestionDTO, keepAdding: boolean) => void;
  onCancel?: () => void;
  showKeepAddingToggle?: boolean;
}

export function QuestionEditor({
  majors,
  initialQuestion,
  defaultChapterId,
  submitLabel,
  onSuccess,
  onCancel,
  showKeepAddingToggle = false,
}: QuestionEditorProps) {
  const { showToast } = useToast();
  const options = useMemo(() => flattenSubmittableChapters(majors), [majors]);

  const [chapterId, setChapterId] = useState<number>(() => {
    if (initialQuestion) return initialQuestion.chapterId;
    if (defaultChapterId && options.some((o) => o.id === defaultChapterId)) return defaultChapterId;
    return options[0]?.id ?? 0;
  });

  useEffect(() => {
    if (initialQuestion) return;
    if (options.length > 0 && !options.some((o) => o.id === chapterId)) {
      setChapterId(options[0].id);
    }
  }, [options, chapterId, initialQuestion]);
  const [type, setType] = useState<QuestionType>(initialQuestion?.type ?? 'choice');
  const [difficulty, setDifficulty] = useState<Difficulty>(initialQuestion?.difficulty ?? 'easy');
  const [stem, setStem] = useState(initialQuestion?.stem ?? '');
  const [choiceOpts, setChoiceOpts] = useState<ChoiceOptions>(
    initialQuestion?.options ?? { A: '', B: '', C: '', D: '' }
  );
  const [choiceAnswer, setChoiceAnswer] = useState<'A' | 'B' | 'C' | 'D'>(
    initialQuestion?.type === 'choice' &&
      ['A', 'B', 'C', 'D'].includes(initialQuestion.answer)
      ? (initialQuestion.answer as 'A' | 'B' | 'C' | 'D')
      : 'A'
  );
  const [textAnswer, setTextAnswer] = useState(
    initialQuestion && initialQuestion.type !== 'choice' ? initialQuestion.answer : ''
  );
  const [analysis, setAnalysis] = useState(initialQuestion?.analysis ?? '');
  const [showAnalysis, setShowAnalysis] = useState(Boolean(initialQuestion?.analysis?.trim()));
  const [keepAdding, setKeepAdding] = useState(true);
  const [formResetKey, setFormResetKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingField, setUploadingField] = useState<'stem' | 'answer' | null>(null);

  const stemRef = useRef<HTMLTextAreaElement>(null);
  const answerRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTargetRef = useRef<'stem' | 'answer'>('stem');

  const insertAtCursor = (target: 'stem' | 'answer', text: string) => {
    const el = target === 'stem' ? stemRef.current : answerRef.current;
    const current = target === 'stem' ? stem : textAnswer;
    const setter = target === 'stem' ? setStem : setTextAnswer;

    if (!el) {
      setter(current + text);
      return;
    }
    const start = el.selectionStart ?? current.length;
    const end = el.selectionEnd ?? current.length;
    const next = current.slice(0, start) + text + current.slice(end);
    setter(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + text.length, start + text.length);
    });
  };

  const handleImageFile = async (file: File, target: 'stem' | 'answer') => {
    setUploadingField(target);
    try {
      const asset = await api.uploadImage(file);
      insertAtCursor(target, `\n![插图](${asset.url})\n`);
      showToast('图片上传成功', 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setUploadingField(null);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>, target: 'stem' | 'answer') => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void handleImageFile(file, target);
          return;
        }
      }
    }
  };

  const triggerUpload = (target: 'stem' | 'answer') => {
    uploadTargetRef.current = target;
    fileInputRef.current?.click();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chapterId) {
      showToast('请先选择所属章节', 'error');
      return;
    }
    const payload: QuestionInput = {
      chapterId,
      type,
      difficulty,
      stem,
      options: type === 'choice' ? choiceOpts : null,
      answer: type === 'choice' ? choiceAnswer : textAnswer,
      analysis,
    };

    setSubmitting(true);
    try {
      const res = initialQuestion
        ? await api.updateQuestion(initialQuestion.id, payload)
        : await api.createQuestion(payload);

      showToast(initialQuestion ? '题目已更新' : '题目已录入题库', 'success');
      if (!initialQuestion && showKeepAddingToggle && keepAdding) {
        setFormResetKey((k) => k + 1);
      }
      onSuccess(res.question, keepAdding);
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const groupedByMajor = useMemo(() => {
    const map = new Map<string, SelectableChapterOption[]>();
    for (const opt of options) {
      const arr = map.get(opt.majorName) ?? [];
      arr.push(opt);
      map.set(opt.majorName, arr);
    }
    return Array.from(map.entries());
  }, [options]);

  return (
    <form key={formResetKey} onSubmit={handleSubmit} className="space-y-5">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImageFile(f, uploadTargetRef.current);
          e.target.value = '';
        }}
      />

      <div className="hig-card p-5 space-y-4">
        <div>
          <label htmlFor="qe-chapter" className="block text-[13px] font-medium text-[#1d1d1f] mb-1.5">
            所属章节 <span className="text-[#d70015]">*</span>
          </label>
          <select
            id="qe-chapter"
            name="chapterId"
            value={chapterId}
            onChange={(e) => setChapterId(Number(e.target.value))}
            required
            className="hig-input"
          >
            {options.length === 0 && <option value={0}>暂无可录入章节</option>}
            {groupedByMajor.map(([majorName, opts]) => (
              <optgroup key={majorName} label={majorName}>
                {opts.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <span className="block text-[13px] font-medium text-[#1d1d1f] mb-1.5">
              题型 <span className="text-[#d70015]">*</span>
            </span>
            <SegmentedControl<QuestionType>
              ariaLabel="选择题型"
              value={type}
              onChange={setType}
              fullWidth
              options={[
                { value: 'choice', label: '选择题' },
                { value: 'short_answer', label: '问答题' },
                { value: 'practical', label: '实践题' },
              ]}
            />
          </div>

          <div>
            <span className="block text-[13px] font-medium text-[#1d1d1f] mb-1.5">
              难易度 <span className="text-[#d70015]">*</span>
            </span>
            <SegmentedControl<Difficulty>
              ariaLabel="选择难易度"
              value={difficulty}
              onChange={setDifficulty}
              fullWidth
              options={[
                { value: 'easy', label: '简单' },
                { value: 'medium', label: '适中' },
                { value: 'hard', label: '困难' },
              ]}
            />
          </div>
        </div>
      </div>

      <div className="hig-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="qe-stem" className="text-[13px] font-medium text-[#1d1d1f]">
            题干内容 <span className="text-[#d70015]">*</span>
            <span className="ml-2 text-[12px] font-normal text-[#86868b]">
              支持直接 Ctrl+V 粘贴截图，行内公式用 $...$
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => triggerUpload('stem')}
              disabled={uploadingField === 'stem'}
              className="inline-flex items-center gap-1 px-2.5 h-7 rounded-md bg-[#f5f5f7] hover:bg-[#e8e8ed] text-[12px] text-[#1d1d1f] cursor-pointer"
            >
              <ImagePlus className="w-3.5 h-3.5 text-[#0071e3]" />
              {uploadingField === 'stem' ? '上传中...' : '插图'}
            </button>
            {FORMULA_SNIPPETS.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => insertAtCursor('stem', item.snippet)}
                className="inline-flex items-center gap-1 px-2 h-7 rounded-md bg-[#f5f5f7] hover:bg-[#e8e8ed] text-[12px] text-[#424245] cursor-pointer"
              >
                <Sigma className="w-3 h-3 text-[#6e6e73]" />
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <textarea
            ref={stemRef}
            id="qe-stem"
            name="stem"
            rows={5}
            value={stem}
            onChange={(e) => setStem(e.target.value)}
            onPaste={(e) => handlePaste(e, 'stem')}
            required
            placeholder="请输入题干文字，可按 Ctrl+V 直接粘贴图片，或输入如 $z = \frac{x-\mu}{\sigma}$ ..."
            className="hig-textarea font-normal"
          />
          <div className="rounded-[8px] border border-black/[0.07] bg-[#fafafa] p-3.5 min-h-[122px]">
            <div className="text-[11px] font-medium text-[#86868b] mb-2">实时排版预览</div>
            <RichContent content={stem} placeholder="输入题干后，公式与插图效果将实时显示在此处" />
          </div>
        </div>
      </div>

      <div className="hig-card p-5 space-y-4">
        {type === 'choice' ? (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {(['A', 'B', 'C', 'D'] as const).map((k) => (
                <div key={k}>
                  <label htmlFor={`qe-opt-${k}`} className="block text-[13px] font-medium text-[#1d1d1f] mb-1">
                    选项 {k} <span className="text-[#d70015]">*</span>
                  </label>
                  <input
                    id={`qe-opt-${k}`}
                    type="text"
                    required
                    value={choiceOpts[k]}
                    onChange={(e) => setChoiceOpts((prev) => ({ ...prev, [k]: e.target.value }))}
                    placeholder={`请输入选项 ${k} 内容（支持 $公式$）`}
                    className="hig-input"
                  />
                </div>
              ))}
            </div>

            <div className="pt-1 flex flex-wrap items-center gap-4">
              <span className="text-[13px] font-medium text-[#1d1d1f]">
                正确选项 <span className="text-[#d70015]">*</span>
              </span>
              <SegmentedControl<'A' | 'B' | 'C' | 'D'>
                ariaLabel="选择正确答案"
                value={choiceAnswer}
                onChange={setChoiceAnswer}
                options={[
                  { value: 'A', label: 'A' },
                  { value: 'B', label: 'B' },
                  { value: 'C', label: 'C' },
                  { value: 'D', label: 'D' },
                ]}
              />
            </div>
          </>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="qe-answer" className="text-[13px] font-medium text-[#1d1d1f]">
                参考答案 <span className="text-[#d70015]">*</span>
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => triggerUpload('answer')}
                  disabled={uploadingField === 'answer'}
                  className="inline-flex items-center gap-1 px-2.5 h-7 rounded-md bg-[#f5f5f7] hover:bg-[#e8e8ed] text-[12px] text-[#1d1d1f] cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5 text-[#0071e3]" />
                  {uploadingField === 'answer' ? '上传中...' : '答案插图'}
                </button>
                <button
                  type="button"
                  onClick={() => insertAtCursor('answer', '$x$')}
                  className="inline-flex items-center gap-1 px-2 h-7 rounded-md bg-[#f5f5f7] hover:bg-[#e8e8ed] text-[12px] text-[#424245] cursor-pointer"
                >
                  <Sigma className="w-3 h-3 text-[#6e6e73]" />
                  公式
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <textarea
                ref={answerRef}
                id="qe-answer"
                name="answer"
                rows={5}
                required
                value={textAnswer}
                onChange={(e) => setTextAnswer(e.target.value)}
                onPaste={(e) => handlePaste(e, 'answer')}
                placeholder="请输入标准参考答案与要点（支持粘贴截图与 LaTeX 公式）..."
                className="hig-textarea"
              />
              <div className="rounded-[8px] border border-black/[0.07] bg-[#fafafa] p-3.5 min-h-[122px]">
                <div className="text-[11px] font-medium text-[#86868b] mb-2">参考答案预览</div>
                <RichContent content={textAnswer} placeholder="参考答案实时预览" />
              </div>
            </div>
          </div>
        )}

        <div className="pt-2 border-t border-black/[0.06]">
          <button
            type="button"
            onClick={() => setShowAnalysis((v) => !v)}
            aria-expanded={showAnalysis}
            className="inline-flex items-center gap-1 text-[13px] text-[#6e6e73] hover:text-[#1d1d1f] cursor-pointer"
          >
            {showAnalysis ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            解析 / 评分要点（选填）
          </button>
          {showAnalysis && (
            <textarea
              id="qe-analysis"
              rows={2}
              value={analysis}
              onChange={(e) => setAnalysis(e.target.value)}
              placeholder="可选填写解题思路、知识点出处或给分细则..."
              className="hig-textarea mt-2"
            />
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {showKeepAddingToggle && !initialQuestion && (
            <label className="inline-flex items-center gap-2 text-[13px] text-[#6e6e73] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={keepAdding}
                onChange={(e) => setKeepAdding(e.target.checked)}
                className="w-4 h-4 accent-[#0071e3] rounded"
              />
              提交后保留当前章节，继续录入下一题
            </label>
          )}
        </div>
        <div className="flex items-center gap-2.5">
          {onCancel && (
            <button type="button" onClick={onCancel} className="hig-btn-secondary">
              取消
            </button>
          )}
          <button
            type="submit"
            disabled={submitting || options.length === 0}
            className="hig-btn-primary min-w-[120px]"
          >
            {submitting ? '提交中...' : submitLabel ?? (initialQuestion ? '保存修改' : '提交录入')}
          </button>
        </div>
      </div>
    </form>
  );
}
