import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { initDatabase } from '../server/db/database.js';
import { createApp } from '../server/app.js';
import { extractLanUrls, parseMacHardwarePorts } from '../server/routes/systemRoutes.js';

describe('v1.3.0 features: sourceNote, teacher kick & LAN close, and upload duplicate detection', () => {
  const cleanups: Array<() => void> = [];

  function setup(getClientIp?: (req: { headers: Record<string, string | string[] | undefined> }) => string) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-v13-'));
    const ctx = initDatabase(dir);
    const app = createApp(ctx, {
      getClientIp: getClientIp
        ? (req) => getClientIp({ headers: req.headers })
        : undefined,
    });
    cleanups.push(() => {
      ctx.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    return { dir, ctx, app };
  }

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  async function loginAs(app: ReturnType<typeof createApp>, username: string, password: string) {
    const res = await request(app).post('/api/auth/login').send({ username, password });
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  it('persists textbook sourceNote across create, edit, keyword search, Excel import, and legacy DB migration', async () => {
    const { app } = setup();
    const adminToken = await loginAs(app, 'admin', 'Admin@123456');

    const chRes = await request(app)
      .get('/api/chapters')
      .set('Authorization', `Bearer ${adminToken}`);
    const infoMajor = chRes.body.majors.find((m: { name: string }) => m.name === '中医药信息学');
    const ch1 = infoMajor.chapters[0];
    const sec1 = ch1.children[0];

    const created = await request(app)
      .post('/api/questions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        chapterId: sec1.id,
        type: 'short_answer',
        difficulty: 'easy',
        stem: '请说明中医术语标准化的意义。',
        answer: '促进数据共享与临床科研协同。',
        sourceNote: '教材第 28 页第 2 段',
      });
    expect(created.status).toBe(201);
    expect(created.body.question.sourceNote).toBe('教材第 28 页第 2 段');

    const searchByPage = await request(app)
      .get('/api/questions?keyword=第 28 页')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(searchByPage.status).toBe(200);
    expect(searchByPage.body.questions).toHaveLength(1);
    expect(searchByPage.body.questions[0].sourceNote).toBe('教材第 28 页第 2 段');

    const updated = await request(app)
      .put(`/api/questions/${created.body.question.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        chapterId: sec1.id,
        type: 'short_answer',
        difficulty: 'easy',
        stem: '请说明中医术语标准化的意义。',
        answer: '促进数据共享与临床科研协同。',
        sourceNote: '教材第 31 页表 1-2',
      });
    expect(updated.status).toBe(200);
    expect(updated.body.question.sourceNote).toBe('教材第 31 页表 1-2');

    const chapterPath = `中医药信息学 / ${ch1.code} ${ch1.title} / ${sec1.code} ${sec1.title}`;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('录题表');
    ws.addRow([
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
      '来源备注（教材页码，选填）',
    ]);
    ws.addRow([
      chapterPath,
      '问答题',
      '适中',
      '请说明中医药文献元数据著录的核心原则。',
      '',
      '',
      '',
      '',
      '准确性、规范性、一致性与可扩展性。',
      '',
      '教材第 56 页',
    ]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const imp = await request(app)
      .post('/api/questions/import-excel')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('mode', 'commit')
      .attach('file', buf, 'with-note.xlsx');
    expect(imp.status).toBe(200);
    expect(imp.body.importedCount).toBe(1);
    expect(imp.body.rows[0].sourceNote).toBe('教材第 56 页');

    const migrateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-v12-migrate-'));
    const legacyDb = new DatabaseSync(path.join(migrateDir, 'question-bank.db'));
    legacyDb.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, display_name TEXT, password_hash TEXT, role TEXT, is_active INTEGER DEFAULT 1, must_change_password INTEGER DEFAULT 0, created_at TEXT, updated_at TEXT);
      CREATE TABLE majors (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, textbook_title TEXT DEFAULT '', textbook_meta TEXT DEFAULT '', sort_order INTEGER DEFAULT 0, created_at TEXT);
      CREATE TABLE chapters (id INTEGER PRIMARY KEY AUTOINCREMENT, major_id INTEGER, parent_id INTEGER, code TEXT, title TEXT, sort_order INTEGER DEFAULT 0, created_at TEXT);
      CREATE TABLE questions (id INTEGER PRIMARY KEY AUTOINCREMENT, major_id INTEGER, chapter_id INTEGER, type TEXT, difficulty TEXT, stem TEXT, options_json TEXT, answer TEXT, analysis TEXT DEFAULT '', created_by INTEGER, is_deleted INTEGER DEFAULT 0, created_at TEXT, updated_at TEXT);
      CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT);
    `);
    legacyDb.close();

    const upgraded = initDatabase(migrateDir);
    cleanups.push(() => {
      upgraded.close();
      fs.rmSync(migrateDir, { recursive: true, force: true });
    });
    const cols = upgraded.db
      .prepare('PRAGMA table_info(questions)')
      .all() as unknown as Array<{ name: string }>;
    expect(cols.some((c) => c.name === 'source_note')).toBe(true);
  });

  it('kicks individual or all teachers offline and blocks external LAN requests when closed while keeping host admin online', async () => {
    const { app } = setup((req) => String(req.headers['x-mock-ip'] ?? '127.0.0.1'));
    const adminToken = await loginAs(app, 'admin', 'Admin@123456');

    const t1Res = await request(app)
      .post('/api/teachers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        username: 'teacher_k1',
        displayName: '张老师',
        password: 'Password123',
        assignedChapterIds: [],
      });
    const t2Res = await request(app)
      .post('/api/teachers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        username: 'teacher_k2',
        displayName: '李老师',
        password: 'Password123',
        assignedChapterIds: [],
      });
    expect(t1Res.status).toBe(201);
    expect(t2Res.status).toBe(201);

    const token1 = await loginAs(app, 'teacher_k1', 'Password123');
    const token2 = await loginAs(app, 'teacher_k2', 'Password123');

    const kickOne = await request(app)
      .post(`/api/teachers/${t1Res.body.teacher.id}/kick`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(kickOne.status).toBe(200);

    const t1Check = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token1}`);
    expect(t1Check.status).toBe(401);
    expect(t1Check.body.error.code).toBe('TOKEN_REVOKED');

    const t2StillOk = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token2}`);
    expect(t2StillOk.status).toBe(200);

    const token1Re = await loginAs(app, 'teacher_k1', 'Password123');
    const kickAll = await request(app)
      .post('/api/teachers/kick-all')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(kickAll.status).toBe(200);
    expect(kickAll.body.affectedCount).toBe(2);

    const t1Gone = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token1Re}`);
    const t2Gone = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token2}`);
    expect(t1Gone.status).toBe(401);
    expect(t2Gone.status).toBe(401);

    const adminStillOk = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminStillOk.status).toBe(200);

    const token2Re = await loginAs(app, 'teacher_k2', 'Password123');
    const closeLan = await request(app)
      .post('/api/system/lan-access')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: false, kickTeachers: true });
    expect(closeLan.status).toBe(200);
    expect(closeLan.body.lanAccessEnabled).toBe(false);

    const remoteBlocked = await request(app)
      .get('/api/auth/health')
      .set('x-mock-ip', '192.168.1.88');
    expect(remoteBlocked.status).toBe(503);
    expect(remoteBlocked.body.error.code).toBe('LAN_ACCESS_CLOSED');

    const teacherTokenRevokedToo = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token2Re}`);
    expect(teacherTokenRevokedToo.status).toBe(401);

    const hostAdminWorks = await request(app)
      .get('/api/system/info')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-mock-ip', '127.0.0.1');
    expect(hostAdminWorks.status).toBe(200);
    expect(hostAdminWorks.body.lanAccessEnabled).toBe(false);

    const reopenLan = await request(app)
      .post('/api/system/lan-access')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: true });
    expect(reopenLan.status).toBe(200);

    const remoteOk = await request(app)
      .get('/api/auth/health')
      .set('x-mock-ip', '192.168.1.88');
    expect(remoteOk.status).toBe(200);
  });

  it('detects exact and high-similarity duplicates during single-question upload and Excel import while preserving cross-teacher privacy', async () => {
    const { app } = setup();
    const adminToken = await loginAs(app, 'admin', 'Admin@123456');

    const chRes = await request(app)
      .get('/api/chapters')
      .set('Authorization', `Bearer ${adminToken}`);
    const aiMajor = chRes.body.majors.find((m: { name: string }) => m.name === '中医药人工智能');
    const ch1 = aiMajor.chapters[0];
    const sec1 = ch1.children[0];

    await request(app)
      .post('/api/teachers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        username: 't_dup_a',
        displayName: '甲老师',
        password: 'Password123',
        assignedChapterIds: [ch1.id, sec1.id],
      });
    await request(app)
      .post('/api/teachers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        username: 't_dup_b',
        displayName: '乙老师',
        password: 'Password123',
        assignedChapterIds: [ch1.id, sec1.id],
      });

    const tokenA = await loginAs(app, 't_dup_a', 'Password123');
    const tokenB = await loginAs(app, 't_dup_b', 'Password123');

    const qA = await request(app)
      .post('/api/questions')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        chapterId: sec1.id,
        type: 'choice',
        difficulty: 'easy',
        stem: '以下哪项不是人工智能在中医辅助诊疗中的典型定义方式？',
        options: { A: '让机器模拟思维', B: '专家规则推理', C: '仅指机械打字', D: '机器学习建模' },
        answer: 'C',
        sourceNote: '教材第 12 页',
      });
    expect(qA.status).toBe(201);

    const exactOwn = await request(app)
      .post('/api/questions/check-duplicate')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        chapterId: sec1.id,
        stem: '以下哪项不是人工智能在中医辅助诊疗中的典型定义方式?',
      });
    expect(exactOwn.status).toBe(200);
    expect(exactOwn.body.hasDuplicate).toBe(true);
    expect(exactOwn.body.exactCount).toBe(1);
    expect(exactOwn.body.matches[0].isOwn).toBe(true);
    expect(exactOwn.body.matches[0].stemPreview).toContain('中医辅助诊疗');

    const similarOther = await request(app)
      .post('/api/questions/check-duplicate')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({
        chapterId: sec1.id,
        stem: '下列哪项不是人工智能在中医辅助诊疗中的典型定义方式？',
      });
    expect(similarOther.status).toBe(200);
    expect(similarOther.body.hasDuplicate).toBe(true);
    expect(similarOther.body.similarCount).toBe(1);
    expect(similarOther.body.matches[0].isOwn).toBe(false);
    expect(similarOther.body.matches[0].stemPreview).toContain('权限隔离');

    const selfEdit = await request(app)
      .post('/api/questions/check-duplicate')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        chapterId: sec1.id,
        stem: '以下哪项不是人工智能在中医辅助诊疗中的典型定义方式？',
        excludeQuestionId: qA.body.question.id,
      });
    expect(selfEdit.status).toBe(200);
    expect(selfEdit.body.hasDuplicate).toBe(false);

    const chapterPath = `中医药人工智能 / ${ch1.code} ${ch1.title} / ${sec1.code} ${sec1.title}`;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('录题表');
    ws.addRow(['所属章节', '题型', '难度', '题干', '选项A', '选项B', '选项C', '选项D', '参考答案', '解析']);
    ws.addRow([
      chapterPath,
      '问答题',
      '简单',
      '下列哪项不是人工智能在中医辅助诊疗中的典型定义方式？',
      '',
      '',
      '',
      '',
      '测试答案',
      '',
    ]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const preview = await request(app)
      .post('/api/questions/import-excel')
      .set('Authorization', `Bearer ${tokenB}`)
      .field('mode', 'preview')
      .attach('file', buf, 'sim-dup.xlsx');
    expect(preview.status).toBe(200);
    expect(preview.body.duplicateCount).toBe(1);
    expect(preview.body.rows[0].isDuplicate).toBe(true);
    expect(preview.body.rows[0].warnings[0]).toContain('高度相似');
  });

  it('strictly filters out virtual network adapters across any Windows/macOS machine via OS hardware allowlist + heuristic rules', () => {
    const urls = extractLanUrls(
      {
        '以太网': [{ family: 'IPv4', internal: false, address: '10.213.125.68', mac: 'c8:7f:54:57:13:2d' }],
        WLAN: [{ family: 'IPv4', internal: false, address: '192.168.0.109', mac: '68:8f:c9:3d:79:52' }],
        'vEthernet (WSL (Hyper-V firewall))': [
          { family: 'IPv4', internal: false, address: '172.19.0.1', mac: '00:15:5d:10:0f:61' },
        ],
        'VMware Network Adapter VMnet8': [
          { family: 'IPv4', internal: false, address: '192.168.137.1', mac: '00:50:56:c0:00:08' },
        ],
        'VirtualBox Host-Only Network': [
          { family: 'IPv4', internal: false, address: '192.168.56.1', mac: '0a:00:27:00:00:01' },
        ],
        Meta: [{ family: 'IPv4', internal: false, address: '198.18.0.1', mac: '00:00:00:00:00:00' }],
        utun4: [{ family: 'IPv4', internal: false, address: '100.64.1.2', mac: '00:00:00:00:00:00' }],
        docker0: [{ family: 'IPv4', internal: false, address: '172.17.0.1', mac: '02:42:ac:11:00:01' }],
        '本地连接 2': [{ family: 'IPv4', internal: false, address: '172.28.0.1', mac: 'aa:bb:cc:dd:ee:01' }],
      },
      18080,
      new Set(['wlan', '以太网'])
    );

    expect(urls).toEqual(['http://192.168.0.109:18080', 'http://10.213.125.68:18080']);

    const macPorts = parseMacHardwarePorts(`
Hardware Port: Wi-Fi
Device: en0
Ethernet Address: a4:83:e7:11:22:33

Hardware Port: USB 10/100/1000 LAN
Device: en5
Ethernet Address: 00:e0:4c:68:01:02

Hardware Port: Thunderbolt Bridge
Device: bridge0
Ethernet Address: 82:11:22:33:44:55

Hardware Port: Bluetooth PAN
Device: en6
Ethernet Address: a4:83:e7:aa:bb:cc
`);
    expect(Array.from(macPorts).sort()).toEqual(['en0', 'en5']);
  });
});
