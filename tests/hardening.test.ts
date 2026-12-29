import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import ExcelJS from 'exceljs';
import AdmZip from 'adm-zip';
import { initDatabase, type AppDatabaseContext } from '../server/db/database.js';
import { createApp } from '../server/app.js';
import {
  applyBackupZipToClosedDataDir,
  createBackupZipFile,
  validateBackupZip,
} from '../server/services/backupService.js';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64'
);

describe('v1.1.0 production hardening regressions', () => {
  const cleanups: Array<() => void> = [];

  function setup() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-harden-'));
    const ctx = initDatabase(dir);
    const app = createApp(ctx);
    let closed = false;
    const closeCtx = () => {
      if (!closed) {
        closed = true;
        ctx.close();
      }
    };
    cleanups.push(() => {
      closeCtx();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    return { dir, ctx, app, closeCtx };
  }

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  async function loginAs(app: ReturnType<typeof createApp>, username: string, password: string) {
    const res = await request(app).post('/api/auth/login').send({ username, password });
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  it('revokes old JWT on password change / admin reset / disable, and rate-limits login failures', async () => {
    const { app } = setup();
    const oldAdminToken = await loginAs(app, 'admin', 'Admin@123456');

    const changeRes = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${oldAdminToken}`)
      .send({ currentPassword: 'Admin@123456', newPassword: 'NewAdmin@123456' });
    expect(changeRes.status).toBe(200);
    expect(typeof changeRes.body.token).toBe('string');
    const newAdminToken = changeRes.body.token as string;

    const oldMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${oldAdminToken}`);
    expect(oldMe.status).toBe(401);
    expect(oldMe.body.error.code).toBe('TOKEN_REVOKED');

    const newMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${newAdminToken}`);
    expect(newMe.status).toBe(200);

    const createT = await request(app)
      .post('/api/teachers')
      .set('Authorization', `Bearer ${newAdminToken}`)
      .send({
        username: 't_revoke',
        displayName: '撤销测试教师',
        password: 'Password123',
        assignedChapterIds: [],
      });
    expect(createT.status).toBe(201);
    const teacherId = createT.body.teacher.id as number;

    const teacherToken1 = await loginAs(app, 't_revoke', 'Password123');
    const resetRes = await request(app)
      .post(`/api/teachers/${teacherId}/reset-password`)
      .set('Authorization', `Bearer ${newAdminToken}`)
      .send({ newPassword: 'Password456' });
    expect(resetRes.status).toBe(200);

    const revokedTeacher = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${teacherToken1}`);
    expect(revokedTeacher.status).toBe(401);
    expect(revokedTeacher.body.error.code).toBe('TOKEN_REVOKED');

    const teacherToken2 = await loginAs(app, 't_revoke', 'Password456');
    const disableRes = await request(app)
      .put(`/api/teachers/${teacherId}`)
      .set('Authorization', `Bearer ${newAdminToken}`)
      .send({ isActive: false });
    expect(disableRes.status).toBe(200);

    const disabledMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${teacherToken2}`);
    expect(disabledMe.status).toBe(403);
    expect(disabledMe.body.error.code).toBe('ACCOUNT_DISABLED');

    await request(app)
      .put(`/api/teachers/${teacherId}`)
      .set('Authorization', `Bearer ${newAdminToken}`)
      .send({ isActive: true });
    const postReenableOldToken = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${teacherToken2}`);
    expect(postReenableOldToken.status).toBe(401);
    expect(postReenableOldToken.body.error.code).toBe('TOKEN_REVOKED');

    const rateUser = 't_ratelimit_user';
    await request(app)
      .post('/api/teachers')
      .set('Authorization', `Bearer ${newAdminToken}`)
      .send({
        username: rateUser,
        displayName: '限流测试',
        password: 'CorrectPassword1',
        assignedChapterIds: [],
      });

    for (let i = 0; i < 8; i++) {
      const fail = await request(app)
        .post('/api/auth/login')
        .send({ username: rateUser, password: `WrongPass_${i}` });
      expect(fail.status).toBe(401);
    }

    const blocked = await request(app)
      .post('/api/auth/login')
      .send({ username: rateUser, password: 'CorrectPassword1' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });

  it('safely deletes chapters, majors, and teachers even after soft-deleted questions or orphan assets', async () => {
    const { ctx, app } = setup();
    const adminToken = await loginAs(app, 'admin', 'Admin@123456');

    const mRes = await request(app)
      .post('/api/majors')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: '临时测试专业', textbookTitle: '测试教材', textbookMeta: '' });
    expect(mRes.status).toBe(201);
    const majorId = mRes.body.major.id as number;

    const chRes = await request(app)
      .post('/api/chapters')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ majorId, code: '第一章', title: '测试章' });
    expect(chRes.status).toBe(201);
    const chapterId = chRes.body.chapter.id as number;

    const qRes = await request(app)
      .post('/api/questions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        chapterId,
        type: 'short_answer',
        difficulty: 'easy',
        stem: '即将被软删除的题目',
        answer: '测试答案',
      });
    expect(qRes.status).toBe(201);
    const qId = qRes.body.question.id as number;

    const delQ = await request(app)
      .delete(`/api/questions/${qId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delQ.status).toBe(200);

    const delCh = await request(app)
      .delete(`/api/chapters/${chapterId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delCh.status).toBe(200);

    const delMajor = await request(app)
      .delete(`/api/majors/${majorId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delMajor.status).toBe(200);

    const allChapters = await request(app)
      .get('/api/chapters')
      .set('Authorization', `Bearer ${adminToken}`);
    const infoMajor = allChapters.body.majors.find((m: { name: string }) => m.name === '中医药信息学');
    const targetSecId = infoMajor.chapters[0].children[0].id as number;

    const q2 = await request(app)
      .post('/api/questions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        chapterId: targetSecId,
        type: 'short_answer',
        difficulty: 'easy',
        stem: '将被定稿引用的题目',
        answer: '答案',
      });
    expect(q2.status).toBe(201);

    const gen = await request(app)
      .post('/api/papers/generate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        majorId: infoMajor.id,
        title: '归档锁测试卷',
        durationMinutes: 90,
        mode: 'single',
        chapterIds: [targetSecId],
        allChapters: false,
        sectionsA: [
          {
            type: 'short_answer',
            enabled: true,
            count: 1,
            scorePerQuestion: 10,
            ratio: { easy: 100, medium: 0, hard: 0 },
          },
        ],
        useSeparateRatioForB: false,
      });
    expect(gen.status).toBe(201);
    await request(app)
      .post(`/api/papers/batches/${gen.body.batch.id}/finalize`)
      .set('Authorization', `Bearer ${adminToken}`);

    await request(app)
      .delete(`/api/questions/${q2.body.question.id}`)
      .set('Authorization', `Bearer ${adminToken}`);

    const blockedChDel = await request(app)
      .delete(`/api/chapters/${targetSecId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(blockedChDel.status).toBe(409);

    const tRes = await request(app)
      .post('/api/teachers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        username: 't_orphan_asset',
        displayName: '孤立图片教师',
        password: 'Password123',
        assignedChapterIds: [targetSecId],
      });
    expect(tRes.status).toBe(201);
    const tId = tRes.body.teacher.id as number;
    const tToken = await loginAs(app, 't_orphan_asset', 'Password123');

    const up = await request(app)
      .post('/api/assets')
      .set('Authorization', `Bearer ${tToken}`)
      .attach('file', TINY_PNG, { filename: 'orphan.png', contentType: 'image/png' });
    expect(up.status).toBe(201);
    const assetRow = ctx.db
      .prepare('SELECT filename FROM question_assets WHERE id = ?')
      .get(up.body.asset.id) as { filename: string };
    const assetDiskPath = path.join(ctx.uploadsDir, assetRow.filename);
    expect(fs.existsSync(assetDiskPath)).toBe(true);

    const delTeacher = await request(app)
      .delete(`/api/teachers/${tId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delTeacher.status).toBe(200);
    expect(fs.existsSync(assetDiskPath)).toBe(false);
  });

  it('honors explicit allChapters=false when chapterIds is empty', async () => {
    const { app } = setup();
    const adminToken = await loginAs(app, 'admin', 'Admin@123456');

    const chRes = await request(app)
      .get('/api/chapters')
      .set('Authorization', `Bearer ${adminToken}`);
    const infoMajor = chRes.body.majors.find((m: { name: string }) => m.name === '中医药信息学');
    const secId = infoMajor.chapters[0].children[0].id as number;

    await request(app)
      .post('/api/questions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        chapterId: secId,
        type: 'short_answer',
        difficulty: 'easy',
        stem: '章节校验题',
        answer: '答案',
      });

    const availEmpty = await request(app)
      .post('/api/papers/availability')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ majorId: infoMajor.id, chapterIds: [], allChapters: false });
    expect(availEmpty.status).toBe(200);
    expect(
      availEmpty.body.buckets.every(
        (b: { available3Yr: number; total: number }) => b.available3Yr === 0 && b.total === 0
      )
    ).toBe(true);

    const genEmpty = await request(app)
      .post('/api/papers/generate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        majorId: infoMajor.id,
        title: '空章节测试卷',
        durationMinutes: 60,
        mode: 'single',
        chapterIds: [],
        allChapters: false,
        sectionsA: [
          {
            type: 'short_answer',
            enabled: true,
            count: 1,
            scorePerQuestion: 10,
            ratio: { easy: 100, medium: 0, hard: 0 },
          },
        ],
        useSeparateRatioForB: false,
      });
    expect(genEmpty.status).toBe(400);
    expect(genEmpty.body.error.code).toBe('NO_CHAPTERS');
  });

  it('detects duplicate Excel stems and skips them cleanly when skipDuplicates=true', async () => {
    const { app } = setup();
    const adminToken = await loginAs(app, 'admin', 'Admin@123456');

    const chRes = await request(app)
      .get('/api/chapters')
      .set('Authorization', `Bearer ${adminToken}`);
    const infoMajor = chRes.body.majors.find((m: { name: string }) => m.name === '中医药信息学');
    const ch1 = infoMajor.chapters[0];
    const sec1 = ch1.children[0];
    const chapterPath = `中医药信息学 / ${ch1.code} ${ch1.title} / ${sec1.code} ${sec1.title}`;

    const makeWorkbook = async (stems: string[]) => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('录题表');
      ws.addRow(['所属章节', '题型', '难度', '题干', '选项A', '选项B', '选项C', '选项D', '参考答案', '解析']);
      for (const s of stems) {
        ws.addRow([chapterPath, '问答题', '简单', s, '', '', '', '', '标准答案', '']);
      }
      return Buffer.from(await wb.xlsx.writeBuffer());
    };

    const buf1 = await makeWorkbook(['重复检测题干一']);
    const firstCommit = await request(app)
      .post('/api/questions/import-excel')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('mode', 'commit')
      .field('skipInvalid', 'false')
      .field('skipDuplicates', 'true')
      .attach('file', buf1, 'first.xlsx');
    expect(firstCommit.status).toBe(200);
    expect(firstCommit.body.importedCount).toBe(1);

    const buf2 = await makeWorkbook(['重复检测题干一', '全新题干二', '全新题干二']);
    const preview2 = await request(app)
      .post('/api/questions/import-excel')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('mode', 'preview')
      .attach('file', buf2, 'second.xlsx');
    expect(preview2.status).toBe(200);
    expect(preview2.body.duplicateCount).toBe(2);
    expect(preview2.body.rows[0].isDuplicate).toBe(true);
    expect(preview2.body.rows[1].isDuplicate).toBe(false);
    expect(preview2.body.rows[2].isDuplicate).toBe(true);

    const commitSkip = await request(app)
      .post('/api/questions/import-excel')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('mode', 'commit')
      .field('skipInvalid', 'false')
      .field('skipDuplicates', 'true')
      .attach('file', buf2, 'second.xlsx');
    expect(commitSkip.status).toBe(200);
    expect(commitSkip.body.importedCount).toBe(1);
    expect(commitSkip.body.skippedDuplicateCount).toBe(2);
  });

  it('creates, validates, and cleanly restores full backup ZIPs while rejecting corrupt archives', async () => {
    const { dir, ctx, app, closeCtx } = setup();
    const adminToken = await loginAs(app, 'admin', 'Admin@123456');

    const chRes = await request(app)
      .get('/api/chapters')
      .set('Authorization', `Bearer ${adminToken}`);
    const infoMajor = chRes.body.majors.find((m: { name: string }) => m.name === '中医药信息学');
    const secId = infoMajor.chapters[0].children[0].id as number;

    const up = await request(app)
      .post('/api/assets')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', TINY_PNG, { filename: 'keep.png', contentType: 'image/png' });
    expect(up.status).toBe(201);
    const assetFilename = (
      ctx.db
        .prepare('SELECT filename FROM question_assets WHERE id = ?')
        .get(up.body.asset.id) as { filename: string }
    ).filename;

    await request(app)
      .post('/api/questions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        chapterId: secId,
        type: 'short_answer',
        difficulty: 'medium',
        stem: '备份恢复基准题目',
        answer: '基准答案',
      });

    const backupZipPath = path.join(dir, 'snapshot.zip');
    await createBackupZipFile(ctx, backupZipPath);
    const info = validateBackupZip(backupZipPath);
    expect(info.questionCount).toBe(1);
    expect(info.uploadFileCount).toBe(1);

    await request(app)
      .post('/api/questions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        chapterId: secId,
        type: 'short_answer',
        difficulty: 'hard',
        stem: '恢复后应消失的脏题目',
        answer: '脏答案',
      });
    fs.unlinkSync(path.join(ctx.uploadsDir, assetFilename));

    closeCtx();
    applyBackupZipToClosedDataDir(backupZipPath, dir);

    const restoredCtx: AppDatabaseContext = initDatabase(dir);
    cleanups.push(() => restoredCtx.close());

    const countRow = restoredCtx.db
      .prepare('SELECT COUNT(*) AS cnt FROM questions WHERE is_deleted = 0')
      .get() as { cnt: number };
    expect(countRow.cnt).toBe(1);
    expect(fs.existsSync(path.join(restoredCtx.uploadsDir, assetFilename))).toBe(true);

    const badZipPath = path.join(dir, 'corrupt.zip');
    const badZip = new AdmZip();
    badZip.addFile('question-bank.db', Buffer.from('not a real sqlite file'));
    badZip.writeZip(badZipPath);
    expect(() => validateBackupZip(badZipPath)).toThrow();
  });
});
