import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import katex from 'katex';
import type { AppDatabaseContext } from '../db/database.js';
import { parseRichBlocks, type InlineToken } from './richTextParser.js';
import {
  QUESTION_TYPES,
  QUESTION_TYPE_LABELS,
  type PaperDetailDTO,
  type PaperQuestionItemDTO,
  type QuestionType,
} from '../../shared/types.js';

const require = createRequire(import.meta.url);
const CN_SECTION_NUMS = ['一', '二', '三', '四', '五'];

let cachedKatexCss: string | null = null;

function getInlineKatexCss(): string {
  if (cachedKatexCss !== null) return cachedKatexCss;
  try {
    const cssPath = require.resolve('katex/dist/katex.min.css');
    const fontsDir = path.join(path.dirname(cssPath), 'fonts');
    let css = fs.readFileSync(cssPath, 'utf8');
    css = css.replace(/url\(fonts\/([^)]+\.woff2)\)/g, (match, filename: string) => {
      const fp = path.join(fontsDir, filename);
      if (fs.existsSync(fp)) {
        const b64 = fs.readFileSync(fp).toString('base64');
        return `url(data:font/woff2;base64,${b64})`;
      }
      return match;
    });
    cachedKatexCss = css;
    return css;
  } catch {
    cachedKatexCss = '';
    return '';
  }
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderLatexHtml(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return `<code>${escapeHtml(latex)}</code>`;
  }
}

function loadAssetDataUri(ctx: AppDatabaseContext, assetId: string): string | null {
  const row = ctx.db
    .prepare('SELECT filename, mime_type FROM question_assets WHERE id = ?')
    .get(assetId) as { filename: string; mime_type: string } | undefined;
  if (!row) return null;
  const fullPath = path.join(ctx.uploadsDir, row.filename);
  if (!fs.existsSync(fullPath)) return null;
  const b64 = fs.readFileSync(fullPath).toString('base64');
  return `data:${row.mime_type};base64,${b64}`;
}

function renderTokensHtml(ctx: AppDatabaseContext, tokens: InlineToken[]): string {
  return tokens
    .map((tok) => {
      if (tok.kind === 'text') {
        const esc = escapeHtml(tok.value);
        return tok.bold ? `<strong>${esc}</strong>` : esc;
      }
      if (tok.kind === 'math') {
        return renderLatexHtml(tok.latex, false);
      }
      const dataUri = loadAssetDataUri(ctx, tok.assetId);
      if (dataUri) {
        return `<img class="inline-img" src="${dataUri}" alt="${escapeHtml(tok.alt)}" />`;
      }
      return `<span class="missing-img">[图片缺失]</span>`;
    })
    .join('');
}

function renderRichHtml(
  ctx: AppDatabaseContext,
  rawText: string,
  options?: { prefixHtml?: string; suffixHtml?: string }
): string {
  const blocks = parseRichBlocks(rawText);
  if (blocks.length === 0) {
    return `<p>${options?.prefixHtml ?? ''}${options?.suffixHtml ?? ''}</p>`;
  }

  let prefixDone = false;
  const parts: string[] = [];

  blocks.forEach((blk, idx) => {
    const isLast = idx === blocks.length - 1;
    if (blk.kind === 'paragraph') {
      const prefix = !prefixDone && options?.prefixHtml ? ((prefixDone = true), options.prefixHtml) : '';
      const suffix = isLast && options?.suffixHtml ? options.suffixHtml : '';
      parts.push(`<p>${prefix}${renderTokensHtml(ctx, blk.tokens)}${suffix}</p>`);
    } else if (blk.kind === 'display_math') {
      if (!prefixDone && options?.prefixHtml) {
        parts.push(`<p>${options.prefixHtml}</p>`);
        prefixDone = true;
      }
      parts.push(`<div class="display-math">${renderLatexHtml(blk.latex, true)}</div>`);
    } else if (blk.kind === 'image') {
      if (!prefixDone && options?.prefixHtml) {
        parts.push(`<p>${options.prefixHtml}</p>`);
        prefixDone = true;
      }
      const dataUri = loadAssetDataUri(ctx, blk.assetId);
      if (dataUri) {
        parts.push(
          `<div class="block-img-wrap"><img class="block-img" src="${dataUri}" alt="${escapeHtml(blk.alt)}" /></div>`
        );
      } else {
        parts.push(`<div class="missing-img">[图片缺失]</div>`);
      }
    }
  });

  if (options?.suffixHtml && blocks[blocks.length - 1]?.kind !== 'paragraph') {
    parts.push(`<p>${options.suffixHtml}</p>`);
  }

  return parts.join('\n');
}

function variantSuffix(variant: PaperDetailDTO['variant']): string {
  if (variant === 'A') return '（A卷）';
  if (variant === 'B') return '（B卷）';
  return '';
}

function groupQuestionsBySection(
  paper: PaperDetailDTO
): Array<{ type: QuestionType; items: PaperQuestionItemDTO[] }> {
  const groups: Array<{ type: QuestionType; items: PaperQuestionItemDTO[] }> = [];
  for (const t of QUESTION_TYPES) {
    const items = paper.questions.filter((q) => q.sectionType === t);
    if (items.length > 0) {
      groups.push({ type: t, items });
    }
  }
  return groups;
}

export interface HtmlRenderOptions {
  institutionName: string;
  majorName: string;
  answerSpaceLines?: number;
  kind: 'exam' | 'answer';
}

export function renderPaperHtml(
  ctx: AppDatabaseContext,
  paper: PaperDetailDTO,
  opts: HtmlRenderOptions
): string {
  const groups = groupQuestionsBySection(paper);
  const suffix = variantSuffix(paper.variant);
  const answerSpaceHeightMm = Math.max(24, (opts.answerSpaceLines ?? 8) * 7.5);
  const katexCss = getInlineKatexCss();

  const mainTitle =
    opts.kind === 'exam'
      ? `${paper.title}${suffix}`
      : `${paper.title}${suffix} — 参考答案及评分参考`;

  const scoreTableHtml =
    opts.kind === 'exam'
      ? `
      <div class="student-info">
        <span>专业班级：________________</span>
        <span>学号：________________</span>
        <span>姓名：________________</span>
      </div>
      <table class="score-table">
        <thead>
          <tr>
            <th>题号</th>
            ${groups.map((g, i) => `<th>${CN_SECTION_NUMS[i]}、${QUESTION_TYPE_LABELS[g.type]}</th>`).join('')}
            <th>总分</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>得分</td>
            ${groups.map(() => '<td>&nbsp;</td>').join('')}
            <td>&nbsp;</td>
          </tr>
        </tbody>
      </table>`
      : '';

  const sectionsHtml = groups
    .map((group, secIdx) => {
      const sectionTotal = Number(group.items.reduce((acc, q) => acc + q.score, 0).toFixed(2));
      const perScore = group.items[0]?.score ?? 0;

      const itemsHtml = group.items
        .map((item, qIdx) => {
          const qNo = qIdx + 1;
          const snap = item.snapshot;

          if (opts.kind === 'exam') {
            if (group.type === 'choice') {
              const optsHtml = snap.options
                ? `<div class="options-grid">
                    ${(['A', 'B', 'C', 'D'] as const)
                      .map(
                        (k) =>
                          `<div class="option-item">${renderRichHtml(ctx, snap.options![k], {
                            prefixHtml: `<span class="opt-key">${k}.</span> `,
                          })}</div>`
                      )
                      .join('')}
                  </div>`
                : '';
              return `<div class="question-item">
                <div class="question-stem">${renderRichHtml(ctx, snap.stem, {
                  prefixHtml: `<span class="q-num">${qNo}.</span> `,
                  suffixHtml: '（　　）',
                })}</div>
                ${optsHtml}
              </div>`;
            }

            return `<div class="question-item">
              <div class="question-stem">${renderRichHtml(ctx, snap.stem, {
                prefixHtml: `<span class="q-num">${qNo}.</span> <span class="q-score">（${item.score} 分）</span>`,
              })}</div>
              <div class="answer-space" style="height: ${answerSpaceHeightMm}mm;"></div>
            </div>`;
          }

          if (group.type === 'choice') {
            return `<div class="question-item answer-item">
              <p><strong>${qNo}. 参考答案：${escapeHtml(snap.answer)}</strong> <span class="q-score">（${item.score} 分）</span></p>
              ${
                snap.analysis.trim()
                  ? `<div class="analysis-box">${renderRichHtml(ctx, snap.analysis, {
                      prefixHtml: '<strong>解析：</strong>',
                    })}</div>`
                  : ''
              }
            </div>`;
          }

          return `<div class="question-item answer-item">
            <div class="answer-stem">${renderRichHtml(ctx, snap.stem, {
              prefixHtml: `<strong>${qNo}. 【题目】</strong>（${item.score} 分）`,
            })}</div>
            <div class="answer-body">${renderRichHtml(ctx, snap.answer, {
              prefixHtml: '<strong>【参考答案】</strong>',
            })}</div>
            ${
              snap.analysis.trim()
                ? `<div class="analysis-box">${renderRichHtml(ctx, snap.analysis, {
                    prefixHtml: '<strong>【评分与解析】</strong>',
                  })}</div>`
                : ''
            }
          </div>`;
        })
        .join('\n');

      return `<section class="exam-section">
        <h2 class="section-title">${CN_SECTION_NUMS[secIdx]}、${QUESTION_TYPE_LABELS[group.type]}（本大题共 ${group.items.length} 小题，每小题 ${perScore} 分，共 ${sectionTotal} 分）</h2>
        ${itemsHtml}
      </section>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(mainTitle)}</title>
  <style>
    ${katexCss}
    @page {
      size: A4;
      margin: 18mm 18mm 20mm 18mm;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      color: #111827;
      font-family: "SimSun", "Songti SC", "Microsoft YaHei", serif;
      font-size: 10.5pt;
      line-height: 1.7;
      background: #fff;
    }
    .paper-header {
      text-align: center;
      margin-bottom: 14px;
    }
    .inst-name {
      font-family: "SimHei", "Microsoft YaHei", sans-serif;
      font-size: 14pt;
      font-weight: 700;
      margin: 0 0 4px;
      letter-spacing: 1px;
    }
    .paper-title {
      font-family: "SimHei", "Microsoft YaHei", sans-serif;
      font-size: 16pt;
      font-weight: 700;
      margin: 0 0 8px;
    }
    .paper-meta {
      font-size: 9.5pt;
      color: #374151;
      margin: 0 0 12px;
    }
    .student-info {
      display: flex;
      justify-content: center;
      gap: 24px;
      font-size: 10.5pt;
      margin-bottom: 12px;
    }
    .score-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 16px;
      font-size: 10pt;
    }
    .score-table th, .score-table td {
      border: 1px solid #1f2937;
      padding: 5px 8px;
      text-align: center;
    }
    .score-table td {
      height: 26px;
    }
    .exam-section {
      margin-top: 14px;
    }
    .section-title {
      font-family: "SimHei", "Microsoft YaHei", sans-serif;
      font-size: 12pt;
      font-weight: 700;
      margin: 14px 0 10px;
      break-after: avoid;
    }
    .question-item {
      margin-bottom: 10px;
      break-inside: avoid;
    }
    .question-item p {
      margin: 0 0 4px;
    }
    .q-num {
      font-weight: 600;
    }
    .q-score {
      color: #374151;
    }
    .options-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px 20px;
      padding-left: 20px;
      margin-top: 4px;
    }
    .option-item p {
      margin: 0;
    }
    .opt-key {
      font-weight: 600;
    }
    .answer-space {
      border-bottom: 1px dashed #d1d5db;
      margin-top: 6px;
    }
    .display-math {
      text-align: center;
      margin: 8px 0;
    }
    .block-img-wrap {
      text-align: center;
      margin: 8px 0;
    }
    .block-img {
      max-width: 135mm;
      max-height: 90mm;
      object-fit: contain;
    }
    .inline-img {
      max-width: 120mm;
      max-height: 60mm;
      vertical-align: middle;
    }
    .answer-body {
      padding-left: 14px;
      margin-top: 4px;
    }
    .analysis-box {
      padding-left: 14px;
      color: #374151;
      font-size: 9.8pt;
      margin-top: 3px;
    }
  </style>
</head>
<body>
  <header class="paper-header">
    <p class="inst-name">${escapeHtml(opts.institutionName)}</p>
    <h1 class="paper-title">${escapeHtml(mainTitle)}</h1>
    <p class="paper-meta">适用专业：${escapeHtml(opts.majorName)} &nbsp;&nbsp;|&nbsp;&nbsp; 考试时长：${paper.durationMinutes} 分钟 &nbsp;&nbsp;|&nbsp;&nbsp; 卷面满分：${paper.totalScore} 分</p>
    ${scoreTableHtml}
  </header>
  <main>
    ${sectionsHtml}
  </main>
</body>
</html>`;
}
