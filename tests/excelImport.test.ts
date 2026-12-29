import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { initDatabase } from '../server/db/database.js';
import { createApp } from '../server/app.js';

describe('Personalized Excel template and batch question import', () => {
  const cleanups: Array<() => void> = [];

  function setup() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-excel-'));
    const ctx = initDatabase(dir);
    const app = createApp(ctx);
    cleanups.push(() => {
      ctx.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    return { ctx, app };
  }

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  it('generates chapter-scoped template for teacher and strictly validates/imports uploaded xlsx rows', async () => {
    const { app } = setup();

    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'Admin@123456' });
    const adminToken = adminLogin.body.token as string;

    const chRes = await request(app)
      .get('/api/chapters')
      .set('Authorization', `Bearer ${adminToken}`);
    const infoMajor = chRes.body.majors.find((m: { name: string }) => m.name === '中医药信息学');
    const ch1 = infoMajor.chapters[0];
    const ch2 = infoMajor.chapters[1];
    const ch1Ids = [ch1.id, ...ch1.children.map((c: { id: number }) => c.id)];

    await request(app)
      .post('/api/teachers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        username: 't_excel',
        displayName: '王老师',
        password: 'Password123',
        assignedChapterIds: ch1Ids,
      });

    const tLogin = await request(app)
      .post('/api/auth/login')
      .send({ username: 't_excel', password: 'Password123' });
    const teacherToken = tLogin.body.token as string;

    const tplRes = await request(app)
      .get('/api/questions/import-template')
      .set('Authorization', `Bearer ${teacherToken}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(tplRes.status).toBe(200);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tplRes.body as unknown as ArrayBuffer);
    const refSheet = wb.getWorksheet('可用章节清单');
    expect(refSheet).toBeTruthy();

    const refPaths: string[] = [];
    refSheet!.eachRow((row, rowNum) => {
      if (rowNum > 1) {
        refPaths.push(String(row.getCell(1).value));
      }
    });
    expect(refPaths).toHaveLength(5);
    expect(refPaths.every((p) => p.includes('第一章 中医药信息学概论'))).toBe(true);
    expect(refPaths.some((p) => p.includes('第二章'))).toBe(false);

    const uploadWb = new ExcelJS.Workbook();
    const sheet = uploadWb.addWorksheet('录题表');
    sheet.addRow([
      '所属章节',
      '题型',
      '难度',
      '题干',
      '选项A',
      '选项B',
      '选项C',
      '选项D',
      '参考答案',
      '解析（选填）',
    ]);
    sheet.addRow([
      refPaths[1],
      '选择题',
      '简单',
      '计算 $\\alpha + \\beta$ 的基础选择题',
      '选项甲',
      '选项乙',
      '选项丙',
      '选项丁',
      'b',
      '小写 b 自动规范为 B',
    ]);
    sheet.addRow([
      refPaths[2],
      '问答题',
      '适中',
      '简述中医药信息学的研究对象。',
      '',
      '',
      '',
      '',
      '包括中医药信息产生、传播、组织与利用规律。',
      '',
    ]);
    sheet.addRow([
      refPaths[3],
      '实践题',
      '困难',
      '设计一个古籍文献元数据采集实践方案。',
      '',
      '',
      '',
      '',
      '建立标准字段表并执行结构化校验。',
      '重点考察实践步骤完整性',
    ]);
    sheet.addRow([
      `中医药信息学 / ${ch2.code} ${ch2.title} / ${ch2.children[0].code} ${ch2.children[0].title}`,
      '问答题',
      '简单',
      '越权章节题目',
      '',
      '',
      '',
      '',
      '答案',
      '',
    ]);
    sheet.addRow([
      refPaths[1],
      '选择题',
      '简单',
      '缺少选项 D 的题',
      'A1',
      'B1',
      'C1',
      '',
      'A',
      '',
    ]);

    const uploadBuf = Buffer.from(await uploadWb.xlsx.writeBuffer());

    const previewRes = await request(app)
      .post('/api/questions/import-excel')
      .set('Authorization', `Bearer ${teacherToken}`)
      .field('mode', 'preview')
      .attach('file', uploadBuf, {
        filename: 'batch.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.totalRows).toBe(5);
    expect(previewRes.body.validCount).toBe(3);
    expect(previewRes.body.invalidCount).toBe(2);
    expect(previewRes.body.importedCount).toBe(0);
    expect(previewRes.body.rows[3].errors.join(' ')).toContain('无权向章节');
    expect(previewRes.body.rows[4].errors.join(' ')).toContain('选项 A、B、C、D');

    const strictCommit = await request(app)
      .post('/api/questions/import-excel')
      .set('Authorization', `Bearer ${teacherToken}`)
      .field('mode', 'commit')
      .field('skipInvalid', 'false')
      .attach('file', uploadBuf, 'batch.xlsx');
    expect(strictCommit.status).toBe(400);

    const skipCommit = await request(app)
      .post('/api/questions/import-excel')
      .set('Authorization', `Bearer ${teacherToken}`)
      .field('mode', 'commit')
      .field('skipInvalid', 'true')
      .attach('file', uploadBuf, 'batch.xlsx');
    expect(skipCommit.status).toBe(200);
    expect(skipCommit.body.importedCount).toBe(3);

    const listRes = await request(app)
      .get('/api/questions')
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(listRes.body.questions).toHaveLength(3);
    const choiceQ = listRes.body.questions.find((q: { type: string }) => q.type === 'choice');
    expect(choiceQ.answer).toBe('B');
  });
});
