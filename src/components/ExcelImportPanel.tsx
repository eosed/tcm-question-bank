import React, { useRef, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';
import {
  DIFFICULTY_LABELS,
  QUESTION_TYPE_LABELS,
  type ExcelImportResult,
} from '@shared/types';
import { api, getStoredToken } from '@/api/client';
import { useToast } from './Toast';

interface ExcelImportPanelProps {
  majorId?: number;
  onImported: (count: number) => void;
}

export function ExcelImportPanel({ majorId, onImported }: ExcelImportPanelProps) {
  const { showToast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [preview, setPreview] = useState<ExcelImportResult | null>(null);
  const [skipDuplicates, setSkipDuplicates] = useState(true);

  const handleDownloadTemplate = async () => {
    const url = api.getImportTemplateUrl(majorId);
    if (window.electronAPI?.saveDownloadFile) {
      const res = await window.electronAPI.saveDownloadFile({
        defaultName: '题库批量录题模板.xlsx',
        url,
        token: getStoredToken(),
      });
      if (res.error) {
        showToast(res.error, 'error');
      } else if (!res.canceled) {
        showToast('专属 Excel 模板已保存', 'success');
      }
      return;
    }
    window.open(url, '_blank');
  };

  const runPreview = async (selectedFile: File) => {
    if (!selectedFile.name.toLowerCase().endsWith('.xlsx')) {
      showToast('请上传 .xlsx 格式的 Excel 表格文件', 'error');
      return;
    }
    setFile(selectedFile);
    setLoading(true);
    setPreview(null);
    setSkipDuplicates(true);
    try {
      const result = await api.importExcel(selectedFile, 'preview');
      setPreview(result);
      if (result.totalRows === 0) {
        showToast('表格中没有检测到可导入的题目行', 'info');
      }
    } catch (err) {
      showToast((err as Error).message, 'error');
      setFile(null);
    } finally {
      setLoading(false);
    }
  };

  const effectiveImportCount = preview
    ? Math.max(0, preview.validCount - (skipDuplicates ? preview.duplicateCount : 0))
    : 0;

  const handleCommit = async (skipInvalid: boolean) => {
    if (!file) return;
    setCommitting(true);
    try {
      const result = await api.importExcel(file, 'commit', skipInvalid, skipDuplicates);
      if (result.skippedDuplicateCount > 0) {
        showToast(
          `成功导入 ${result.importedCount} 道题（已自动跳过 ${result.skippedDuplicateCount} 道疑似重复题）`,
          'success'
        );
      } else {
        showToast(`成功批量导入 ${result.importedCount} 道题目`, 'success');
      }
      setFile(null);
      setPreview(null);
      onImported(result.importedCount);
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setCommitting(false);
    }
  };

  const reset = () => {
    setFile(null);
    setPreview(null);
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="hig-card p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-[12px] font-semibold text-[#0071e3]">
              <span className="w-5 h-5 rounded-full bg-[#0071e3]/12 inline-flex items-center justify-center">
                1
              </span>
              第一步 · 下载专属模板
            </div>
            <h2 className="text-[16px] font-semibold text-[#1d1d1f] m-0">
              获取含您可用章节下拉框的 Excel 模板
            </h2>
            <p className="text-[13px] text-[#6e6e73] m-0 leading-relaxed">
              模板已自动带入您有权出题的章节列表、题型与难易度下拉选项，并附带 3 行填写示范。支持在单元格中直接书写 LaTeX 公式（如 <code className="text-[12px] bg-[#f5f5f7] px-1 rounded">$x^2$</code>）及嵌入图片。
            </p>
          </div>
          <div>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="hig-btn-secondary"
            >
              <Download className="w-4 h-4 text-[#0071e3]" />
              下载 Excel 录题模板 (.xlsx)
            </button>
          </div>
        </div>

        <div className="hig-card p-6 flex flex-col justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-[12px] font-semibold text-[#0071e3]">
              <span className="w-5 h-5 rounded-full bg-[#0071e3]/12 inline-flex items-center justify-center">
                2
              </span>
              第二步 · 上传填好的表格
            </div>
            <h2 className="text-[16px] font-semibold text-[#1d1d1f] m-0">
              选择或拖拽 .xlsx 文件自动校验
            </h2>
          </div>

          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void runPreview(f);
              e.target.value = '';
            }}
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) void runPreview(f);
            }}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            className={`rounded-xl border-2 border-dashed px-5 py-6 text-center cursor-pointer transition-colors ${
              dragging
                ? 'border-[#0071e3] bg-[#0071e3]/5'
                : 'border-black/15 hover:border-[#0071e3]/60 bg-[#fafafa]'
            }`}
          >
            <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-white shadow-sm border border-black/[0.06] mb-2">
              {file ? (
                <FileSpreadsheet className="w-5 h-5 text-[#1b8a4b]" />
              ) : (
                <Upload className="w-5 h-5 text-[#0071e3]" />
              )}
            </div>
            <div className="text-[13.5px] font-medium text-[#1d1d1f]">
              {loading
                ? '正在解析并校验表格内容...'
                : file
                  ? file.name
                  : '点击选择文件，或将 .xlsx 表格拖到此处'}
            </div>
            <div className="text-[12px] text-[#86868b] mt-1">
              上传后会先展示校验结果，确认无误后再正式入库
            </div>
          </div>
        </div>
      </div>

      {preview && (
        <div className="hig-card overflow-hidden">
          <div className="px-6 py-4 border-b border-black/[0.07] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#0071e3]">
                <span className="w-5 h-5 rounded-full bg-[#0071e3]/12 inline-flex items-center justify-center">
                  3
                </span>
                校验预览
              </span>
              <span className="text-[13px] text-[#6e6e73]">共 {preview.totalRows} 行</span>
              <span className="inline-flex items-center gap-1 text-[12.5px] px-2.5 py-0.5 rounded-full bg-[#1b8a4b]/10 text-[#1b8a4b] font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                通过 {preview.validCount} 行
              </span>
              {preview.duplicateCount > 0 && (
                <span className="inline-flex items-center gap-1 text-[12.5px] px-2.5 py-0.5 rounded-full bg-[#b25e09]/10 text-[#b25e09] font-medium">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  疑似重复 {preview.duplicateCount} 行
                </span>
              )}
              {preview.invalidCount > 0 && (
                <span className="inline-flex items-center gap-1 text-[12.5px] px-2.5 py-0.5 rounded-full bg-[#d70015]/10 text-[#d70015] font-medium">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  异常 {preview.invalidCount} 行
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {preview.duplicateCount > 0 && (
                <label className="inline-flex items-center gap-1.5 text-[12.5px] text-[#8a4706] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={skipDuplicates}
                    onChange={(e) => setSkipDuplicates(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#0071e3]"
                  />
                  跳过重复题（{preview.duplicateCount} 行）
                </label>
              )}
              <button type="button" onClick={reset} className="hig-btn-secondary">
                <RotateCcw className="w-3.5 h-3.5" />
                重新选择
              </button>
              {preview.validCount > 0 && preview.invalidCount === 0 && (
                <button
                  type="button"
                  disabled={committing || effectiveImportCount === 0}
                  onClick={() => void handleCommit(false)}
                  className="hig-btn-primary"
                >
                  {committing ? '正在导入...' : `确认导入 ${effectiveImportCount} 道题`}
                </button>
              )}
              {preview.validCount > 0 && preview.invalidCount > 0 && (
                <button
                  type="button"
                  disabled={committing || effectiveImportCount === 0}
                  onClick={() => void handleCommit(true)}
                  className="hig-btn-primary"
                >
                  {committing
                    ? '正在导入...'
                    : `跳过异常行，导入 ${effectiveImportCount} 道题`}
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto max-h-[380px] scroll-region">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead className="sticky top-0 bg-[#f5f5f7] text-[#6e6e73] text-[12px] border-b border-black/[0.07]">
                <tr>
                  <th className="py-2.5 px-4 font-medium w-16">行号</th>
                  <th className="py-2.5 px-3 font-medium w-24">状态</th>
                  <th className="py-2.5 px-3 font-medium min-w-[180px]">所属章节</th>
                  <th className="py-2.5 px-3 font-medium w-20">题型</th>
                  <th className="py-2.5 px-3 font-medium w-16">难度</th>
                  <th className="py-2.5 px-4 font-medium">题干摘要 / 异常原因</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06]">
                {preview.rows.map((r) => (
                  <tr
                    key={r.rowNumber}
                    className={
                      !r.valid
                        ? 'bg-[#d70015]/[0.03]'
                        : r.isDuplicate
                          ? 'bg-[#b25e09]/[0.04]'
                          : 'bg-white'
                    }
                  >
                    <td className="py-2.5 px-4 text-[#6e6e73] font-mono">第 {r.rowNumber} 行</td>
                    <td className="py-2.5 px-3">
                      {!r.valid ? (
                        <span className="inline-flex items-center gap-1 text-[#d70015] font-medium">
                          <AlertTriangle className="w-3.5 h-3.5" /> 异常
                        </span>
                      ) : r.isDuplicate ? (
                        <span className="inline-flex items-center gap-1 text-[#b25e09] font-medium">
                          <AlertTriangle className="w-3.5 h-3.5" /> 重复
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#1b8a4b] font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" /> 通过
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[#1d1d1f] max-w-[240px] truncate" title={r.chapterLabel}>
                      {r.chapterLabel || '（空）'}
                    </td>
                    <td className="py-2.5 px-3 text-[#424245]">
                      {r.type ? QUESTION_TYPE_LABELS[r.type] : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-[#424245]">
                      {r.difficulty ? DIFFICULTY_LABELS[r.difficulty] : '—'}
                    </td>
                    <td className="py-2.5 px-4">
                      {r.valid ? (
                        <div className="space-y-1">
                          <span className="text-[#1d1d1f] line-clamp-2">{r.stem}</span>
                          {r.warnings?.length > 0 && (
                            <div className="text-[12px] text-[#b25e09] space-y-0.5">
                              {r.warnings.map((w, i) => (
                                <div key={i}>⚠ {w}</div>
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-0.5 text-[#d70015]">
                          {r.errors.map((err, i) => (
                            <div key={i}>• {err}</div>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
