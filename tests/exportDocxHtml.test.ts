import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { initDatabase } from '../server/db/database.js';
import { saveImageAsset } from '../server/routes/assetRoutes.js';
import { generatePaperBatch, finalizePaperBatch } from '../server/services/paperEngine.js';
import { buildPaperDocxBuffer } from '../server/services/docxExporter.js';
import { renderPaperHtml } from '../server/services/paperHtmlRenderer.js';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64'
);

describe('Word (.docx + OMML + images) and A4 HTML/KaTeX paper exporters', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  it('exports valid .docx with native OMML math, embedded PNG image, and graceful fallback on broken LaTeX, plus self-contained A4 HTML', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-export-'));
    const ctx = initDatabase(dir);
    cleanups.push(() => {
      ctx.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });

    const major = ctx.db.prepare('SELECT id FROM majors WHERE name = ?').get('中医药人工智能') as { id: number };
    const chapter = ctx.db.prepare('SELECT id FROM chapters WHERE major_id = ? AND parent_id IS NOT NULL LIMIT 1').get(major.id) as { id: number };
    const admin = ctx.db.prepare('SELECT id FROM users WHERE username = ?').get('admin') as { id: number };

    const asset = saveImageAsset(ctx, TINY_PNG, 'image/png', 'pulse.png', admin.id);
    const now = new Date().toISOString();

    const insertQ = ctx.db.prepare(
      `INSERT INTO questions (major_id, chapter_id, type, difficulty, stem, options_json, answer, analysis, created_by, is_deleted, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    );

    insertQ.run(
      major.id,
      chapter.id,
      'choice',
      'easy',
      '已知脉象特征标准化公式为 $z = \\frac{x - \\mu}{\\sigma}$，则下列说法正确的是',
      JSON.stringify({ A: '均值为0方差为1', B: '均值为1方差为0', C: '仅适用文本', D: '无法归一化' }),
      'A',
      '标准正态化处理使特征零均值单位方差。',
      admin.id,
      now,
      now
    );

    insertQ.run(
      major.id,
      chapter.id,
      'short_answer',
      'medium',
      `请推导以下目标函数并结合图示说明：\n$$L(\\theta) = \\sum_{i=1}^{n} (y_i - \\hat{y}_i)^2$$\n![脉图示例](${asset.url})`,
      null,
      '对 $\\theta$ 求偏导并令其为零即可得到最小二乘闭式解。',
      '答出求导步骤得满分。',
      admin.id,
      now,
      now
    );

    insertQ.run(
      major.id,
      chapter.id,
      'practical',
      'hard',
      '针对异常公式占位 $\\notarealcommand{{{$ 请给出数据清洗实践步骤。',
      null,
      '1. 异常值剔除；2. 缺失值插补；3. 交叉验证评估。',
      '',
      admin.id,
      now,
      now
    );

    const draft = generatePaperBatch(ctx, admin.id, {
      majorId: major.id,
      title: '人工智能与中医信息技术导论期末考试',
      durationMinutes: 120,
      mode: 'single',
      chapterIds: [],
      sectionsA: [
        { type: 'choice', enabled: true, count: 1, scorePerQuestion: 20, ratio: { easy: 100, medium: 0, hard: 0 } },
        { type: 'short_answer', enabled: true, count: 1, scorePerQuestion: 40, ratio: { easy: 0, medium: 100, hard: 0 } },
        { type: 'practical', enabled: true, count: 1, scorePerQuestion: 40, ratio: { easy: 0, medium: 0, hard: 100 } },
      ],
      useSeparateRatioForB: false,
    });
    const batch = finalizePaperBatch(ctx, draft.id);
    const paper = batch.papers[0];

    const examDocx = await buildPaperDocxBuffer(ctx, paper, {
      institutionName: '中医药学院',
      majorName: '中医药人工智能',
      answerSpaceLines: 6,
      kind: 'exam',
    });
    expect(examDocx.length).toBeGreaterThan(2000);

    const zip = new AdmZip(examDocx);
    const entries = zip.getEntries().map((e) => e.entryName);
    expect(entries).toContain('word/document.xml');
    expect(entries.some((e) => e.startsWith('word/media/'))).toBe(true);

    const docXml = zip.readAsText('word/document.xml');
    expect(docXml).toContain('人工智能与中医信息技术导论期末考试');
    expect(docXml).toContain('oMath');
    expect(docXml).toContain('notarealcommand');

    const answerDocx = await buildPaperDocxBuffer(ctx, paper, {
      institutionName: '中医药学院',
      majorName: '中医药人工智能',
      kind: 'answer',
    });
    const ansZip = new AdmZip(answerDocx);
    const ansXml = ansZip.readAsText('word/document.xml');
    expect(ansXml).toContain('参考答案');
    expect(ansXml).toContain('最小二乘闭式解');

    const examHtml = renderPaperHtml(ctx, paper, {
      institutionName: '中医药学院',
      majorName: '中医药人工智能',
      answerSpaceLines: 6,
      kind: 'exam',
    });
    expect(examHtml).toContain('class="katex"');
    expect(examHtml).toContain('data:image/png;base64,');
    expect(examHtml).toContain('answer-space');
    expect(examHtml).toContain('score-table');

    const ansHtml = renderPaperHtml(ctx, paper, {
      institutionName: '中医药学院',
      majorName: '中医药人工智能',
      kind: 'answer',
    });
    expect(ansHtml).toContain('参考答案及评分参考');
    expect(ansHtml).toContain('最小二乘闭式解');
  });
});
