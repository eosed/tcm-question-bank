import fs from 'node:fs';
import path from 'node:path';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  ImageRun,
  ImportedXmlComponent,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ParagraphChild,
} from 'docx';
import temml from 'temml';
import { mml2omml } from 'mathml2omml';
import { imageSize } from 'image-size';
import type { AppDatabaseContext } from '../db/database.js';
import { parseRichBlocks, type InlineToken } from './richTextParser.js';
import {
  QUESTION_TYPES,
  QUESTION_TYPE_LABELS,
  type PaperDetailDTO,
  type PaperQuestionItemDTO,
  type QuestionType,
} from '../../shared/types.js';

const CN_SECTION_NUMS = ['一', '二', '三', '四', '五'];

function variantSuffix(variant: PaperDetailDTO['variant']): string {
  if (variant === 'A') return '（A卷）';
  if (variant === 'B') return '（B卷）';
  return '';
}

function latexToOmmlNode(latex: string, displayMode: boolean): ParagraphChild {
  try {
    const mathml = temml.renderToString(latex, {
      xml: true,
      displayMode,
      throwOnError: true,
    });
    const omml = mml2omml(mathml);
    if (omml && omml.includes('oMath')) {
      const imported = ImportedXmlComponent.fromXmlString(omml);
      return imported as unknown as ParagraphChild;
    }
  } catch {
  }
  return new TextRun({
    text: displayMode ? `$$${latex}$$` : `$${latex}$`,
    font: 'Cambria Math',
    size: 21,
  });
}

function loadAssetImageRun(
  ctx: AppDatabaseContext,
  assetId: string,
  maxWidthPx: number = 460
): ImageRun | null {
  const row = ctx.db
    .prepare('SELECT filename, mime_type FROM question_assets WHERE id = ?')
    .get(assetId) as { filename: string; mime_type: string } | undefined;
  if (!row) return null;

  const fullPath = path.join(ctx.uploadsDir, row.filename);
  if (!fs.existsSync(fullPath)) return null;

  const data = fs.readFileSync(fullPath);
  let width = 320;
  let height = 200;
  try {
    const dims = imageSize(data);
    if (dims.width && dims.height) {
      width = dims.width;
      height = dims.height;
    }
  } catch {
  }

  if (width > maxWidthPx) {
    const ratio = maxWidthPx / width;
    width = Math.round(width * ratio);
    height = Math.round(height * ratio);
  }
  const maxHeightPx = 360;
  if (height > maxHeightPx) {
    const ratio = maxHeightPx / height;
    width = Math.round(width * ratio);
    height = Math.round(height * ratio);
  }

  let imgType: 'png' | 'jpg' | 'gif' | 'bmp' = 'png';
  if (row.mime_type === 'image/jpeg') imgType = 'jpg';
  else if (row.mime_type === 'image/gif') imgType = 'gif';

  return new ImageRun({
    data,
    type: imgType,
    transformation: { width, height },
  });
}

function tokensToChildren(
  ctx: AppDatabaseContext,
  tokens: InlineToken[],
  fontSize: number = 21
): ParagraphChild[] {
  const children: ParagraphChild[] = [];
  for (const tok of tokens) {
    if (tok.kind === 'text') {
      children.push(
        new TextRun({
          text: tok.value,
          bold: tok.bold,
          font: '宋体',
          size: fontSize,
        })
      );
    } else if (tok.kind === 'math') {
      children.push(latexToOmmlNode(tok.latex, false));
    } else if (tok.kind === 'image') {
      const imgRun = loadAssetImageRun(ctx, tok.assetId, 420);
      if (imgRun) {
        children.push(imgRun);
      } else {
        children.push(new TextRun({ text: `[图片: ${tok.alt || tok.assetId}]`, size: fontSize }));
      }
    }
  }
  return children;
}

function richTextToParagraphs(
  ctx: AppDatabaseContext,
  rawText: string,
  options?: {
    prefixText?: string;
    suffixText?: string;
    indentLeft?: number;
    fontSize?: number;
    spacingAfter?: number;
  }
): Paragraph[] {
  const fontSize = options?.fontSize ?? 21;
  const indentLeft = options?.indentLeft ?? 0;
  const spacingAfter = options?.spacingAfter ?? 80;
  const blocks = parseRichBlocks(rawText);

  if (blocks.length === 0) {
    const fallbackRuns: ParagraphChild[] = [];
    if (options?.prefixText) {
      fallbackRuns.push(new TextRun({ text: options.prefixText, font: '宋体', size: fontSize, bold: false }));
    }
    if (options?.suffixText) {
      fallbackRuns.push(new TextRun({ text: options.suffixText, font: '宋体', size: fontSize }));
    }
    return [
      new Paragraph({
        children: fallbackRuns,
        indent: indentLeft ? { left: indentLeft } : undefined,
        spacing: { after: spacingAfter, line: 340 },
      }),
    ];
  }

  const paragraphs: Paragraph[] = [];
  let prefixApplied = false;

  blocks.forEach((blk, idx) => {
    const isLast = idx === blocks.length - 1;
    if (blk.kind === 'paragraph') {
      const children: ParagraphChild[] = [];
      if (!prefixApplied && options?.prefixText) {
        children.push(new TextRun({ text: options.prefixText, font: '宋体', size: fontSize }));
        prefixApplied = true;
      }
      children.push(...tokensToChildren(ctx, blk.tokens, fontSize));
      if (isLast && options?.suffixText) {
        children.push(new TextRun({ text: options.suffixText, font: '宋体', size: fontSize }));
      }
      paragraphs.push(
        new Paragraph({
          children,
          indent: indentLeft ? { left: indentLeft } : undefined,
          spacing: { after: spacingAfter, line: 340 },
        })
      );
    } else if (blk.kind === 'display_math') {
      if (!prefixApplied && options?.prefixText) {
        paragraphs.push(
          new Paragraph({
            children: [new TextRun({ text: options.prefixText, font: '宋体', size: fontSize })],
            indent: indentLeft ? { left: indentLeft } : undefined,
            spacing: { after: 40 },
          })
        );
        prefixApplied = true;
      }
      paragraphs.push(
        new Paragraph({
          children: [latexToOmmlNode(blk.latex, true)],
          alignment: AlignmentType.CENTER,
          spacing: { before: 60, after: spacingAfter },
        })
      );
    } else if (blk.kind === 'image') {
      if (!prefixApplied && options?.prefixText) {
        paragraphs.push(
          new Paragraph({
            children: [new TextRun({ text: options.prefixText, font: '宋体', size: fontSize })],
            indent: indentLeft ? { left: indentLeft } : undefined,
            spacing: { after: 40 },
          })
        );
        prefixApplied = true;
      }
      const imgRun = loadAssetImageRun(ctx, blk.assetId, 460);
      paragraphs.push(
        new Paragraph({
          children: imgRun
            ? [imgRun]
            : [new TextRun({ text: `[图片: ${blk.alt || blk.assetId}]`, size: fontSize })],
          alignment: AlignmentType.CENTER,
          spacing: { before: 60, after: spacingAfter },
        })
      );
    }
  });

  if (options?.suffixText && blocks[blocks.length - 1]?.kind !== 'paragraph') {
    paragraphs.push(
      new Paragraph({
        children: [new TextRun({ text: options.suffixText, font: '宋体', size: fontSize })],
        indent: indentLeft ? { left: indentLeft } : undefined,
        spacing: { after: spacingAfter },
      })
    );
  }

  return paragraphs;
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

export interface DocxExportOptions {
  institutionName: string;
  majorName: string;
  answerSpaceLines?: number;
  kind: 'exam' | 'answer';
}

export async function buildPaperDocxBuffer(
  ctx: AppDatabaseContext,
  paper: PaperDetailDTO,
  opts: DocxExportOptions
): Promise<Buffer> {
  const groups = groupQuestionsBySection(paper);
  const children: Array<Paragraph | Table> = [];
  const suffix = variantSuffix(paper.variant);
  const answerSpaceLines = opts.answerSpaceLines ?? 8;

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: opts.institutionName,
          font: '黑体',
          size: 28,
          bold: true,
        }),
      ],
    })
  );

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
      children: [
        new TextRun({
          text:
            opts.kind === 'exam'
              ? `${paper.title}${suffix}`
              : `${paper.title}${suffix} — 参考答案及评分参考`,
          font: '黑体',
          size: 32,
          bold: true,
        }),
      ],
    })
  );

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 160 },
      children: [
        new TextRun({
          text: `适用专业：${opts.majorName}    考试时长：${paper.durationMinutes} 分钟    卷面满分：${paper.totalScore} 分`,
          font: '宋体',
          size: 20,
        }),
      ],
    })
  );

  if (opts.kind === 'exam') {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 180 },
        children: [
          new TextRun({
            text: '专业班级：_______________    学号：_______________    姓名：_______________',
            font: '宋体',
            size: 21,
          }),
        ],
      })
    );

    const headerCells = [
      new TableCell({
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: '题号', font: '黑体', size: 20, bold: true })],
          }),
        ],
      }),
      ...groups.map(
        (g, i) =>
          new TableCell({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: `${CN_SECTION_NUMS[i]}、${QUESTION_TYPE_LABELS[g.type]}`,
                    font: '黑体',
                    size: 20,
                    bold: true,
                  }),
                ],
              }),
            ],
          })
      ),
      new TableCell({
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: '总分', font: '黑体', size: 20, bold: true })],
          }),
        ],
      }),
    ];

    const scoreCells = [
      new TableCell({
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: '得分', font: '宋体', size: 20 })],
          }),
        ],
      }),
      ...groups.map(
        () =>
          new TableCell({
            children: [new Paragraph({ children: [new TextRun({ text: '', size: 20 })] })],
          })
      ),
      new TableCell({
        children: [new Paragraph({ children: [new TextRun({ text: '', size: 20 })] })],
      }),
    ];

    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: {
          top: { style: BorderStyle.SINGLE, size: 6, color: '333333' },
          bottom: { style: BorderStyle.SINGLE, size: 6, color: '333333' },
          left: { style: BorderStyle.SINGLE, size: 6, color: '333333' },
          right: { style: BorderStyle.SINGLE, size: 6, color: '333333' },
          insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: '666666' },
          insideVertical: { style: BorderStyle.SINGLE, size: 4, color: '666666' },
        },
        rows: [new TableRow({ children: headerCells }), new TableRow({ children: scoreCells })],
      })
    );

    children.push(new Paragraph({ spacing: { after: 160 } }));
  }

  groups.forEach((group, secIdx) => {
    const sectionTotal = Number(group.items.reduce((acc, q) => acc + q.score, 0).toFixed(2));
    const perScore = group.items[0]?.score ?? 0;

    children.push(
      new Paragraph({
        spacing: { before: 200, after: 120 },
        children: [
          new TextRun({
            text: `${CN_SECTION_NUMS[secIdx]}、${QUESTION_TYPE_LABELS[group.type]}（本大题共 ${group.items.length} 小题，每小题 ${perScore} 分，共 ${sectionTotal} 分）`,
            font: '黑体',
            size: 24,
            bold: true,
          }),
        ],
      })
    );

    group.items.forEach((item, qIdx) => {
      const qNo = qIdx + 1;
      const snap = item.snapshot;

      if (opts.kind === 'exam') {
        if (group.type === 'choice') {
          children.push(
            ...richTextToParagraphs(ctx, snap.stem, {
              prefixText: `${qNo}. `,
              suffixText: '（　　）',
              spacingAfter: 60,
            })
          );
          if (snap.options) {
            (['A', 'B', 'C', 'D'] as const).forEach((key) => {
              children.push(
                ...richTextToParagraphs(ctx, snap.options![key], {
                  prefixText: `${key}. `,
                  indentLeft: 420,
                  spacingAfter: 40,
                })
              );
            });
          }
          children.push(new Paragraph({ spacing: { after: 80 } }));
        } else {
          children.push(
            ...richTextToParagraphs(ctx, snap.stem, {
              prefixText: `${qNo}. （${item.score} 分）`,
              spacingAfter: 100,
            })
          );
          for (let line = 0; line < answerSpaceLines; line++) {
            children.push(new Paragraph({ spacing: { after: 180 }, children: [new TextRun('')] }));
          }
        }
      } else {
        if (group.type === 'choice') {
          children.push(
            new Paragraph({
              spacing: { after: 60 },
              children: [
                new TextRun({
                  text: `${qNo}. 参考答案：${snap.answer}（${item.score} 分）`,
                  font: '宋体',
                  size: 21,
                  bold: true,
                }),
              ],
            })
          );
          if (snap.analysis.trim()) {
            children.push(
              ...richTextToParagraphs(ctx, snap.analysis, {
                prefixText: '解析：',
                indentLeft: 360,
                fontSize: 20,
                spacingAfter: 100,
              })
            );
          }
        } else {
          children.push(
            ...richTextToParagraphs(ctx, snap.stem, {
              prefixText: `${qNo}. 【题目】（${item.score} 分）`,
              fontSize: 20,
              spacingAfter: 40,
            })
          );
          children.push(
            ...richTextToParagraphs(ctx, snap.answer, {
              prefixText: '【参考答案】',
              indentLeft: 240,
              fontSize: 21,
              spacingAfter: 80,
            })
          );
          if (snap.analysis.trim()) {
            children.push(
              ...richTextToParagraphs(ctx, snap.analysis, {
                prefixText: '【评分与解析】',
                indentLeft: 240,
                fontSize: 20,
                spacingAfter: 120,
              })
            );
          }
        }
      }
    });
  });

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1134,
              bottom: 1134,
              left: 1134,
              right: 1134,
            },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ text: '第 ', font: '宋体', size: 18 }),
                  new TextRun({ children: [PageNumber.CURRENT], font: '宋体', size: 18 }),
                  new TextRun({ text: ' 页 / 共 ', font: '宋体', size: 18 }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], font: '宋体', size: 18 }),
                  new TextRun({ text: ' 页', font: '宋体', size: 18 }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
