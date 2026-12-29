import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { initDatabase, type AppDatabaseContext } from '../server/db/database.js';
import { createApp } from '../server/app.js';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64'
);

describe('Strict role & chapter permission isolation', () => {
  const cleanups: Array<() => void> = [];

  function setupTestEnv() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-perm-'));
    const ctx: AppDatabaseContext = initDatabase(dir);
    const app = createApp(ctx);
    cleanups.push(() => {
      ctx.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    return { ctx, app };
  }

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
  });

  async function loginAs(app: ReturnType<typeof createApp>, username: string, password: string) {
    const res = await request(app).post('/api/auth/login').send({ username, password });
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  it('enforces chapter visibility, cross-teacher question/asset isolation, admin-only endpoints, and finalized question lock', async () => {
    const { ctx, app } = setupTestEnv();
    const adminToken = await loginAs(app, 'admin', 'Admin@123456');

    const chaptersRes = await request(app)
      .get('/api/chapters')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(chaptersRes.status).toBe(200);
    const infoMajor = chaptersRes.body.majors.find((m: { name: string }) => m.name === '中医药信息学');
    const ch1 = infoMajor.chapters[0];
    const ch2 = infoMajor.chapters[1];

    const ch1AllowedIds = [ch1.id, ...ch1.children.map((c: { id: number }) => c.id)];
    const ch2AllowedIds = [ch2.id, ...ch2.children.map((c: { id: number }) => c.id)];

    const createA = await request(app)
      .post('/api/teachers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        username: 'teacher_a',
        displayName: '张老师',
        password: 'Password123',
        assignedChapterIds: ch1AllowedIds,
      });
    expect(createA.status).toBe(201);

    const createB = await request(app)
      .post('/api/teachers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        username: 'teacher_b',
        displayName: '李老师',
        password: 'Password123',
        assignedChapterIds: ch2AllowedIds,
      });
    expect(createB.status).toBe(201);

    const tokenA = await loginAs(app, 'teacher_a', 'Password123');
    const tokenB = await loginAs(app, 'teacher_b', 'Password123');

    const aChapters = await request(app)
      .get('/api/chapters')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(aChapters.status).toBe(200);
    expect(aChapters.body.majors).toHaveLength(1);
    expect(aChapters.body.majors[0].name).toBe('中医药信息学');
    expect(aChapters.body.majors[0].chapters).toHaveLength(1);
    expect(aChapters.body.majors[0].chapters[0].id).toBe(ch1.id);

    const forbiddenSubmit = await request(app)
      .post('/api/questions')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        chapterId: ch2.children[0].id,
        type: 'short_answer',
        difficulty: 'easy',
        stem: '越权测试题',
        answer: '测试答案',
      });
    expect(forbiddenSubmit.status).toBe(403);
    expect(forbiddenSubmit.body.error.code).toBe('CHAPTER_NOT_AUTHORIZED');

    const uploadRes = await request(app)
      .post('/api/assets')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', TINY_PNG, { filename: 'diagram.png', contentType: 'image/png' });
    expect(uploadRes.status).toBe(201);
    const assetUrl = uploadRes.body.asset.url as string;

    const assetOwn = await request(app).get(assetUrl).set('Authorization', `Bearer ${tokenA}`);
    expect(assetOwn.status).toBe(200);
    const assetAdmin = await request(app).get(assetUrl).set('Authorization', `Bearer ${adminToken}`);
    expect(assetAdmin.status).toBe(200);
    const assetOther = await request(app).get(assetUrl).set('Authorization', `Bearer ${tokenB}`);
    expect(assetOther.status).toBe(403);

    const createQ = await request(app)
      .post('/api/questions')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        chapterId: ch1.children[0].id,
        type: 'choice',
        difficulty: 'easy',
        stem: `中医药信息学基础题\n![示意图](${assetUrl})`,
        options: { A: '选项1', B: '选项2', C: '选项3', D: '选项4' },
        answer: 'A',
      });
    expect(createQ.status).toBe(201);
    const qId = createQ.body.question.id as number;

    const bList = await request(app)
      .get('/api/questions')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(bList.status).toBe(200);
    expect(bList.body.questions).toHaveLength(0);

    const bGet = await request(app)
      .get(`/api/questions/${qId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(bGet.status).toBe(403);

    const bPut = await request(app)
      .put(`/api/questions/${qId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({
        chapterId: ch2.children[0].id,
        type: 'short_answer',
        difficulty: 'hard',
        stem: '恶意篡改',
        answer: '篡改答案',
      });
    expect(bPut.status).toBe(403);

    const bDel = await request(app)
      .delete(`/api/questions/${qId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(bDel.status).toBe(403);

    for (const adminPath of [
      `/api/stats/coverage?majorId=${infoMajor.id}`,
      '/api/teachers',
      '/api/papers/batches',
      '/api/system/settings',
    ]) {
      const r = await request(app).get(adminPath).set('Authorization', `Bearer ${tokenA}`);
      expect(r.status).toBe(403);
    }

    const covRes = await request(app)
      .get(`/api/stats/coverage?majorId=${infoMajor.id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(covRes.status).toBe(200);
    expect(covRes.body.summary.totalQuestions).toBe(1);
    expect(covRes.body.summary.coveredTopChapters).toBe(1);
    expect(covRes.body.summary.uncoveredTopChapters).toBe(7);
    expect(covRes.body.summary.coveredSections).toBe(1);
    expect(covRes.body.summary.uncoveredSections).toBe(38);

    const genRes = await request(app)
      .post('/api/papers/generate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        majorId: infoMajor.id,
        title: '期末测试卷',
        durationMinutes: 120,
        mode: 'single',
        chapterIds: [],
        sectionsA: [
          {
            type: 'choice',
            enabled: true,
            count: 1,
            scorePerQuestion: 10,
            ratio: { easy: 100, medium: 0, hard: 0 },
          },
        ],
        useSeparateRatioForB: false,
      });
    expect(genRes.status).toBe(201);
    const batchId = genRes.body.batch.id as number;

    const finRes = await request(app)
      .post(`/api/papers/batches/${batchId}/finalize`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(finRes.status).toBe(200);

    const lockedEdit = await request(app)
      .put(`/api/questions/${qId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        chapterId: ch1.children[0].id,
        type: 'choice',
        difficulty: 'easy',
        stem: '试图修改已定稿题目',
        options: { A: '1', B: '2', C: '3', D: '4' },
        answer: 'A',
      });
    expect(lockedEdit.status).toBe(409);
    expect(lockedEdit.body.error.code).toBe('QUESTION_LOCKED');

    const lockedDel = await request(app)
      .delete(`/api/questions/${qId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(lockedDel.status).toBe(409);
    expect(lockedDel.body.error.code).toBe('QUESTION_LOCKED');

    expect(ctx.dbPath).toBeTruthy();
  });
});
