import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { initDatabase } from '../server/db/database.js';
import { seedInitialTextbooks } from '../server/db/seedTextbooks.js';
import { createApp } from '../server/app.js';

describe('Database initialization and verified textbook seeding', () => {
  const tempDirs: string[] = [];

  function makeTempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-seed-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('seeds all 3 majors with exact verified chapter and section counts', () => {
    const ctx = initDatabase(makeTempDir());
    try {
      const majors = ctx.db.prepare('SELECT * FROM majors ORDER BY sort_order').all() as Array<{
        id: number;
        name: string;
        textbook_title: string;
      }>;

      expect(majors.map((m) => m.name)).toEqual([
        '中医药信息学',
        '中医药人工智能',
        '生物医药',
      ]);

      const infoChapters = ctx.db
        .prepare('SELECT * FROM chapters WHERE major_id = ? AND parent_id IS NULL ORDER BY sort_order')
        .all(majors[0].id) as Array<{ id: number; code: string; title: string }>;
      const infoSections = ctx.db
        .prepare('SELECT * FROM chapters WHERE major_id = ? AND parent_id IS NOT NULL')
        .all(majors[0].id) as Array<{ id: number }>;

      expect(infoChapters).toHaveLength(8);
      expect(infoSections).toHaveLength(39);
      expect(infoChapters[0].title).toBe('中医药信息学概论');
      expect(infoChapters[7].title).toBe('中医药情报学');

      const aiChapters = ctx.db
        .prepare('SELECT * FROM chapters WHERE major_id = ? AND parent_id IS NULL ORDER BY sort_order')
        .all(majors[1].id) as Array<{ id: number; code: string; title: string }>;
      const aiSections = ctx.db
        .prepare('SELECT * FROM chapters WHERE major_id = ? AND parent_id IS NOT NULL')
        .all(majors[1].id) as Array<{ id: number }>;

      expect(aiChapters).toHaveLength(7);
      expect(aiSections).toHaveLength(28);
      expect(aiChapters[0].title).toBe('人工智能技术基础理论');
      expect(aiChapters[6].title).toBe('针灸推拿数据分析');

      const bioChapters = ctx.db
        .prepare('SELECT * FROM chapters WHERE major_id = ?')
        .all(majors[2].id);
      expect(bioChapters).toHaveLength(0);

      seedInitialTextbooks(ctx.db);
      const totalMajors = ctx.db.prepare('SELECT COUNT(*) as cnt FROM majors').get() as { cnt: number };
      expect(totalMajors.cnt).toBe(3);

      const admin = ctx.db.prepare('SELECT username, role, must_change_password FROM users WHERE username = ?').get('admin') as {
        username: string;
        role: string;
        must_change_password: number;
      };
      expect(admin).toEqual({ username: 'admin', role: 'admin', must_change_password: 1 });
    } finally {
      ctx.close();
    }
  });

  it('supports full custom textbook/major CRUD, TOC import with page-number stripping, chapter rename, reorder, and delete', async () => {
    const ctx = initDatabase(makeTempDir());
    const app = createApp(ctx);
    try {
      const login = await request(app)
        .post('/api/auth/login')
        .send({ username: 'admin', password: 'Admin@123456' });
      const token = login.body.token as string;

      const createMajor = await request(app)
        .post('/api/majors')
        .set('Authorization', `Bearer ${token}`)
        .send({
          name: '中药制药工程',
          textbookTitle: '现代中药制药学',
          textbookMeta: '自定义教材测试',
        });
      expect(createMajor.status).toBe(201);
      const majorId = createMajor.body.major.id as number;

      const updateMajor = await request(app)
        .put(`/api/majors/${majorId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          name: '中药制药工程',
          textbookTitle: '现代中药制药学（第二版）',
          textbookMeta: '人民卫生出版社',
        });
      expect(updateMajor.status).toBe(200);
      expect(updateMajor.body.major.textbookTitle).toBe('现代中药制药学（第二版）');

      const imp = await request(app)
        .post(`/api/majors/${majorId}/chapters/batch-import`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          outline: [
            '第一章 中药提取技术 …… 1',
            '  第一节 传统煎煮与浸渍 ... 3',
            '  第二节 超临界萃取 18',
            '第二章 制剂成型工艺 …… 45',
          ].join('\n'),
        });
      expect(imp.status).toBe(201);
      expect(imp.body).toEqual({ createdChapters: 2, createdSections: 2 });

      let treeRes = await request(app).get('/api/chapters').set('Authorization', `Bearer ${token}`);
      let customMajor = treeRes.body.majors.find((m: { id: number }) => m.id === majorId);
      expect(customMajor.chapters).toHaveLength(2);
      expect(customMajor.chapters[0].title).toBe('中药提取技术');
      expect(customMajor.chapters[0].children[0].title).toBe('传统煎煮与浸渍');
      expect(customMajor.chapters[0].children[1].title).toBe('超临界萃取');
      expect(customMajor.chapters[1].title).toBe('制剂成型工艺');

      const ch2Id = customMajor.chapters[1].id as number;
      const renameRes = await request(app)
        .put(`/api/chapters/${ch2Id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ code: '第一章', title: '制剂总论与成型工艺' });
      expect(renameRes.status).toBe(200);

      const moveRes = await request(app)
        .post(`/api/chapters/${ch2Id}/move`)
        .set('Authorization', `Bearer ${token}`)
        .send({ direction: 'up' });
      expect(moveRes.status).toBe(200);

      treeRes = await request(app).get('/api/chapters').set('Authorization', `Bearer ${token}`);
      customMajor = treeRes.body.majors.find((m: { id: number }) => m.id === majorId);
      expect(customMajor.chapters[0].id).toBe(ch2Id);
      expect(customMajor.chapters[0].title).toBe('制剂总论与成型工艺');

      const delCh = await request(app)
        .delete(`/api/chapters/${ch2Id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(delCh.status).toBe(200);

      const delMajor = await request(app)
        .delete(`/api/majors/${majorId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(delMajor.status).toBe(200);
    } finally {
      ctx.close();
    }
  });
});
