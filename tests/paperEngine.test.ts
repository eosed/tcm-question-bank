import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initDatabase, type AppDatabaseContext } from '../server/db/database.js';
import {
  allocateDifficultyCounts,
  finalizePaperBatch,
  generatePaperBatch,
  getBucketAvailability,
  swapDraftPaperQuestion,
} from '../server/services/paperEngine.js';
import type { Difficulty, QuestionType } from '../shared/types.js';

function makeSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('3-year non-repeat AB paper engine & Hamilton difficulty allocation', () => {
  const cleanups: Array<() => void> = [];

  function setupPopulatedDb(): { ctx: AppDatabaseContext; majorId: number; adminId: number } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-paper-'));
    const ctx = initDatabase(dir);
    cleanups.push(() => {
      ctx.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });

    const major = ctx.db
      .prepare('SELECT id FROM majors WHERE name = ?')
      .get('中医药信息学') as { id: number };
    const admin = ctx.db
      .prepare('SELECT id FROM users WHERE username = ?')
      .get('admin') as { id: number };

    const topChapters = ctx.db
      .prepare('SELECT id FROM chapters WHERE major_id = ? AND parent_id IS NULL ORDER BY sort_order')
      .all(major.id) as Array<{ id: number }>;

    const sectionIds: number[] = [];
    for (const tc of topChapters.slice(0, 6)) {
      const sec = ctx.db
        .prepare('SELECT id FROM chapters WHERE parent_id = ? ORDER BY sort_order LIMIT 1')
        .get(tc.id) as { id: number };
      sectionIds.push(sec.id);
    }

    const now = new Date('2026-01-01T00:00:00.000Z').toISOString();
    const insertQ = ctx.db.prepare(
      `INSERT INTO questions (major_id, chapter_id, type, difficulty, stem, options_json, answer, analysis, created_by, is_deleted, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, 0, ?, ?)`
    );

    const plan: Array<{ type: QuestionType; diff: Difficulty; count: number }> = [
      { type: 'choice', diff: 'easy', count: 24 },
      { type: 'choice', diff: 'medium', count: 12 },
      { type: 'choice', diff: 'hard', count: 6 },
      { type: 'short_answer', diff: 'easy', count: 6 },
      { type: 'short_answer', diff: 'medium', count: 6 },
      { type: 'short_answer', diff: 'hard', count: 6 },
      { type: 'practical', diff: 'easy', count: 6 },
      { type: 'practical', diff: 'medium', count: 6 },
      { type: 'practical', diff: 'hard', count: 6 },
    ];

    let seq = 1;
    for (const p of plan) {
      for (let i = 0; i < p.count; i++) {
        const chId = sectionIds[i % sectionIds.length];
        const opts =
          p.type === 'choice'
            ? JSON.stringify({ A: '甲', B: '乙', C: '丙', D: '丁' })
            : null;
        const ans = p.type === 'choice' ? 'A' : `参考答案 #${seq}`;
        insertQ.run(
          major.id,
          chId,
          p.type,
          p.diff,
          `${p.type}-${p.diff} 题干 #${seq}`,
          opts,
          ans,
          admin.id,
          now,
          now
        );
        seq++;
      }
    }

    return { ctx, majorId: major.id, adminId: admin.id };
  }

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  it('allocates difficulty ratios accurately with Hamilton largest-remainder rounding', () => {
    expect(allocateDifficultyCounts(10, { easy: 100, medium: 0, hard: 0 })).toEqual({
      easy: 10,
      medium: 0,
      hard: 0,
    });
    expect(allocateDifficultyCounts(10, { easy: 60, medium: 30, hard: 10 })).toEqual({
      easy: 6,
      medium: 3,
      hard: 1,
    });
    expect(allocateDifficultyCounts(5, { easy: 33, medium: 33, hard: 34 })).toEqual({
      easy: 1,
      medium: 2,
      hard: 2,
    });
    expect(() => allocateDifficultyCounts(5, { easy: 50, medium: 30, hard: 10 })).toThrow();
  });

  it('generates zero-overlap AB papers with independent difficulty ratios, swaps questions cleanly, and enforces exact 3-year cooldown boundary', () => {
    const { ctx, majorId, adminId } = setupPopulatedDb();
    const baseTime = new Date('2026-06-01T08:00:00.000Z');

    const batch = generatePaperBatch(
      ctx,
      adminId,
      {
        majorId,
        title: '2026年中医药信息学期末考试',
        durationMinutes: 120,
        mode: 'ab',
        chapterIds: [],
        sectionsA: [
          { type: 'choice', enabled: true, count: 10, scorePerQuestion: 3, ratio: { easy: 60, medium: 30, hard: 10 } },
          { type: 'short_answer', enabled: true, count: 3, scorePerQuestion: 10, ratio: { easy: 34, medium: 33, hard: 33 } },
          { type: 'practical', enabled: true, count: 2, scorePerQuestion: 20, ratio: { easy: 0, medium: 50, hard: 50 } },
        ],
        useSeparateRatioForB: true,
        sectionsB: [
          { type: 'choice', enabled: true, count: 10, scorePerQuestion: 3, ratio: { easy: 100, medium: 0, hard: 0 } },
          { type: 'short_answer', enabled: true, count: 3, scorePerQuestion: 10, ratio: { easy: 34, medium: 33, hard: 33 } },
          { type: 'practical', enabled: true, count: 2, scorePerQuestion: 20, ratio: { easy: 50, medium: 50, hard: 0 } },
        ],
      },
      { now: baseTime, rng: makeSeededRng(42) }
    );

    expect(batch.status).toBe('draft');
    expect(batch.papers).toHaveLength(2);
    const paperA = batch.papers.find((p) => p.variant === 'A')!;
    const paperB = batch.papers.find((p) => p.variant === 'B')!;

    expect(paperA.totalScore).toBe(100);
    expect(paperB.totalScore).toBe(100);

    const aChoices = paperA.questions.filter((q) => q.sectionType === 'choice');
    expect(aChoices.filter((q) => q.snapshot.difficulty === 'easy')).toHaveLength(6);
    expect(aChoices.filter((q) => q.snapshot.difficulty === 'medium')).toHaveLength(3);
    expect(aChoices.filter((q) => q.snapshot.difficulty === 'hard')).toHaveLength(1);

    const bChoices = paperB.questions.filter((q) => q.sectionType === 'choice');
    expect(bChoices.filter((q) => q.snapshot.difficulty === 'easy')).toHaveLength(10);
    expect(bChoices.filter((q) => q.snapshot.difficulty === 'medium')).toHaveLength(0);
    expect(bChoices.filter((q) => q.snapshot.difficulty === 'hard')).toHaveLength(0);

    const idsA = new Set(paperA.questions.map((q) => q.questionId));
    const idsB = new Set(paperB.questions.map((q) => q.questionId));
    expect(idsA.size).toBe(15);
    expect(idsB.size).toBe(15);
    for (const id of idsA) {
      expect(idsB.has(id)).toBe(false);
    }

    const aEasyChapters = new Set(
      aChoices.filter((q) => q.snapshot.difficulty === 'easy').map((q) => q.snapshot.topChapterId)
    );
    expect(aEasyChapters.size).toBe(6);

    const availWhileDraft = getBucketAvailability(ctx, majorId, [], baseTime);
    const choiceEasyBucket = availWhileDraft.find((b) => b.type === 'choice' && b.difficulty === 'easy')!;
    expect(choiceEasyBucket.available3Yr).toBe(24);

    const targetPQ = paperA.questions[0];
    const swappedBatch = swapDraftPaperQuestion(ctx, targetPQ.id, {
      now: baseTime,
      rng: makeSeededRng(99),
    });
    const swappedA = swappedBatch.papers.find((p) => p.variant === 'A')!;
    const swappedItem = swappedA.questions.find((q) => q.id === targetPQ.id)!;
    expect(swappedItem.questionId).not.toBe(targetPQ.questionId);
    expect(swappedItem.snapshot.difficulty).toBe(targetPQ.snapshot.difficulty);
    expect(idsB.has(swappedItem.questionId)).toBe(false);

    const finalized = finalizePaperBatch(ctx, batch.id, baseTime);
    expect(finalized.status).toBe('finalized');
    expect(finalized.papers.every((p) => p.status === 'finalized')).toBe(true);

    const within3Yr = new Date('2029-05-31T08:00:00.000Z');
    const availWithin = getBucketAvailability(ctx, majorId, [], within3Yr);
    const easyWithin = availWithin.find((b) => b.type === 'choice' && b.difficulty === 'easy')!;
    expect(easyWithin.available3Yr).toBe(8);

    let caughtErr: unknown;
    try {
      generatePaperBatch(
        ctx,
        adminId,
        {
          majorId,
          title: '2029年春季考卷',
          durationMinutes: 120,
          mode: 'ab',
          chapterIds: [],
          sectionsA: [
            { type: 'choice', enabled: true, count: 5, scorePerQuestion: 2, ratio: { easy: 100, medium: 0, hard: 0 } },
          ],
          useSeparateRatioForB: false,
        },
        { now: within3Yr }
      );
    } catch (e) {
      caughtErr = e;
    }
    expect(caughtErr).toBeTruthy();
    expect((caughtErr as { code: string }).code).toBe('INSUFFICIENT_QUESTIONS');
    const details = (caughtErr as { details: { shortages: Array<{ shortage: number; available: number; requiredTotal: number }> } }).details;
    expect(details.shortages[0]).toMatchObject({ requiredTotal: 10, available: 8, shortage: 2 });

    const after3Yr = new Date('2029-06-02T08:00:00.000Z');
    const availAfter = getBucketAvailability(ctx, majorId, [], after3Yr);
    const easyAfter = availAfter.find((b) => b.type === 'choice' && b.difficulty === 'easy')!;
    expect(easyAfter.available3Yr).toBe(24);
  });
});
