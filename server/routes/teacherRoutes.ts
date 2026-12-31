import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { AppDatabaseContext } from '../db/database.js';
import { hashPassword } from '../auth/jwt.js';
import { createAuthMiddleware, mapUserRow, sendError } from '../auth/middleware.js';
import type { TeacherSummaryDTO, UserRole } from '../../shared/types.js';

const createTeacherSchema = z.object({
  username: z
    .string()
    .trim()
    .min(2, '账号至少 2 个字符')
    .max(40)
    .regex(/^[a-zA-Z0-9._-]+$/, '账号仅支持字母、数字、点、下划线或连字符'),
  displayName: z.string().trim().min(1, '请填写教师姓名').max(40),
  password: z.string().min(6, '初始密码至少 6 位').max(64),
  assignedChapterIds: z.array(z.number().int().positive()).optional().default([]),
});

const updateTeacherSchema = z.object({
  displayName: z.string().trim().min(1).max(40).optional(),
  isActive: z.boolean().optional(),
});

const permissionsSchema = z.object({
  chapterIds: z.array(z.number().int().positive()),
});

const resetPasswordSchema = z.object({
  newPassword: z.string().min(6, '新密码至少 6 位').max(64),
});

export function createTeacherRoutes(ctx: AppDatabaseContext): Router {
  const router = Router();
  const { requireAuth, requireAdmin } = createAuthMiddleware(ctx);

  router.use(requireAuth(), requireAdmin);

  router.get('/', (_req, res) => {
    const rows = ctx.db
      .prepare(
        `SELECT id, username, display_name, role, is_active, must_change_password, created_at, updated_at
         FROM users WHERE role = 'teacher' ORDER BY id ASC`
      )
      .all() as Array<{
      id: number;
      username: string;
      display_name: string;
      role: UserRole;
      is_active: number;
      must_change_password: number;
      created_at: string;
      updated_at: string;
    }>;

    const perms = ctx.db
      .prepare('SELECT teacher_id, chapter_id FROM teacher_chapter_permissions')
      .all() as Array<{ teacher_id: number; chapter_id: number }>;

    const qCounts = ctx.db
      .prepare(
        `SELECT created_by, COUNT(*) as cnt FROM questions WHERE is_deleted = 0 GROUP BY created_by`
      )
      .all() as Array<{ created_by: number; cnt: number }>;

    const permMap = new Map<number, number[]>();
    for (const p of perms) {
      const list = permMap.get(p.teacher_id) ?? [];
      list.push(p.chapter_id);
      permMap.set(p.teacher_id, list);
    }

    const qCountMap = new Map<number, number>(qCounts.map((q) => [q.created_by, q.cnt]));

    const teachers: TeacherSummaryDTO[] = rows.map((row) => ({
      ...mapUserRow(row),
      assignedChapterIds: permMap.get(row.id) ?? [],
      questionCount: qCountMap.get(row.id) ?? 0,
    }));

    res.json({ teachers });
  });

  router.post('/', (req, res) => {
    const parsed = createTeacherSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? '参数有误');
      return;
    }

    const now = new Date().toISOString();
    const hash = hashPassword(parsed.data.password);

    ctx.db.exec('BEGIN');
    try {
      const result = ctx.db
        .prepare(
          `INSERT INTO users (username, display_name, password_hash, role, is_active, must_change_password, created_at, updated_at)
           VALUES (?, ?, ?, 'teacher', 1, 0, ?, ?)`
        )
        .run(parsed.data.username, parsed.data.displayName, hash, now, now);

      const teacherId = Number(result.lastInsertRowid);
      const uniqueChapterIds = Array.from(new Set(parsed.data.assignedChapterIds));
      if (uniqueChapterIds.length > 0) {
        const insertPerm = ctx.db.prepare(
          'INSERT OR IGNORE INTO teacher_chapter_permissions (teacher_id, chapter_id) VALUES (?, ?)'
        );
        for (const chId of uniqueChapterIds) {
          insertPerm.run(teacherId, chId);
        }
      }
      ctx.db.exec('COMMIT');

      res.status(201).json({
        teacher: {
          id: teacherId,
          username: parsed.data.username,
          displayName: parsed.data.displayName,
          role: 'teacher',
          isActive: true,
          mustChangePassword: false,
          createdAt: now,
          updatedAt: now,
          assignedChapterIds: uniqueChapterIds,
          questionCount: 0,
        } satisfies TeacherSummaryDTO,
      });
    } catch (err) {
      ctx.db.exec('ROLLBACK');
      if (String(err).includes('UNIQUE')) {
        sendError(res, 409, 'DUPLICATE_USERNAME', '该教师登录账号已存在');
        return;
      }
      if (String(err).includes('FOREIGN KEY')) {
        sendError(res, 400, 'INVALID_CHAPTER', '包含不存在的章节 ID');
        return;
      }
      throw err;
    }
  });

  router.put('/:id', (req, res) => {
    const id = Number(req.params.id);
    const parsed = updateTeacherSchema.safeParse(req.body);
    if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', '参数有误');
      return;
    }

    const existing = ctx.db
      .prepare(`SELECT id, display_name, is_active FROM users WHERE id = ? AND role = 'teacher'`)
      .get(id) as { id: number; display_name: string; is_active: number } | undefined;

    if (!existing) {
      sendError(res, 404, 'TEACHER_NOT_FOUND', '教师账号不存在');
      return;
    }

    const now = new Date().toISOString();
    const nextActive =
      parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : existing.is_active;
    ctx.db
      .prepare(
        `UPDATE users
         SET display_name = ?, is_active = ?,
             token_version = CASE WHEN ? = 0 THEN token_version + 1 ELSE token_version END,
             updated_at = ?
         WHERE id = ?`
      )
      .run(parsed.data.displayName ?? existing.display_name, nextActive, nextActive, now, id);

    res.json({ ok: true });
  });

  router.put('/:id/permissions', (req, res) => {
    const id = Number(req.params.id);
    const parsed = permissionsSchema.safeParse(req.body);
    if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', '参数有误');
      return;
    }

    const existing = ctx.db
      .prepare(`SELECT id FROM users WHERE id = ? AND role = 'teacher'`)
      .get(id);
    if (!existing) {
      sendError(res, 404, 'TEACHER_NOT_FOUND', '教师账号不存在');
      return;
    }

    const uniqueIds = Array.from(new Set(parsed.data.chapterIds));
    ctx.db.exec('BEGIN');
    try {
      ctx.db.prepare('DELETE FROM teacher_chapter_permissions WHERE teacher_id = ?').run(id);
      const insertStmt = ctx.db.prepare(
        'INSERT INTO teacher_chapter_permissions (teacher_id, chapter_id) VALUES (?, ?)'
      );
      for (const chId of uniqueIds) {
        insertStmt.run(id, chId);
      }
      ctx.db.exec('COMMIT');
      res.json({ ok: true, assignedChapterIds: uniqueIds });
    } catch (err) {
      ctx.db.exec('ROLLBACK');
      if (String(err).includes('FOREIGN KEY')) {
        sendError(res, 400, 'INVALID_CHAPTER', '包含不存在的章节 ID');
        return;
      }
      throw err;
    }
  });

  router.post('/kick-all', (_req, res) => {
    const now = new Date().toISOString();
    const info = ctx.db
      .prepare(
        `UPDATE users
         SET token_version = token_version + 1, updated_at = ?
         WHERE role = 'teacher'`
      )
      .run(now);
    res.json({ ok: true, affectedCount: Number(info.changes ?? 0) });
  });

  router.post('/:id/kick', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      sendError(res, 400, 'VALIDATION_ERROR', '参数有误');
      return;
    }
    const existing = ctx.db
      .prepare(`SELECT id FROM users WHERE id = ? AND role = 'teacher'`)
      .get(id);
    if (!existing) {
      sendError(res, 404, 'TEACHER_NOT_FOUND', '教师账号不存在');
      return;
    }
    const now = new Date().toISOString();
    ctx.db
      .prepare('UPDATE users SET token_version = token_version + 1, updated_at = ? WHERE id = ?')
      .run(now, id);
    res.json({ ok: true });
  });

  router.post('/:id/reset-password', (req, res) => {
    const id = Number(req.params.id);
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', parsed.error?.issues[0]?.message ?? '参数有误');
      return;
    }

    const existing = ctx.db
      .prepare(`SELECT id FROM users WHERE id = ? AND role = 'teacher'`)
      .get(id);
    if (!existing) {
      sendError(res, 404, 'TEACHER_NOT_FOUND', '教师账号不存在');
      return;
    }

    const now = new Date().toISOString();
    ctx.db
      .prepare(
        'UPDATE users SET password_hash = ?, token_version = token_version + 1, updated_at = ? WHERE id = ?'
      )
      .run(hashPassword(parsed.data.newPassword), now, id);

    res.json({ ok: true });
  });

  router.delete('/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = ctx.db
      .prepare(`SELECT id FROM users WHERE id = ? AND role = 'teacher'`)
      .get(id);
    if (!existing) {
      sendError(res, 404, 'TEACHER_NOT_FOUND', '教师账号不存在');
      return;
    }

    const qCnt = ctx.db
      .prepare('SELECT COUNT(*) as cnt FROM questions WHERE created_by = ?')
      .get(id) as { cnt: number };
    if (qCnt.cnt > 0) {
      sendError(
        res,
        409,
        'TEACHER_HAS_QUESTIONS',
        `该教师已上传 ${qCnt.cnt} 道题目，为保留出题记录请改为「停用账号」`
      );
      return;
    }

    const batchCnt = ctx.db
      .prepare('SELECT COUNT(*) as cnt FROM paper_batches WHERE created_by = ?')
      .get(id) as { cnt: number };
    if (batchCnt.cnt > 0) {
      sendError(res, 409, 'TEACHER_HAS_PAPERS', '该账号存在历史组卷记录，请改为「停用账号」');
      return;
    }

    const assets = ctx.db
      .prepare('SELECT filename FROM question_assets WHERE uploaded_by = ?')
      .all(id) as Array<{ filename: string }>;

    ctx.db.exec('BEGIN');
    try {
      ctx.db.prepare('DELETE FROM question_assets WHERE uploaded_by = ?').run(id);
      ctx.db.prepare('DELETE FROM users WHERE id = ?').run(id);
      ctx.db.exec('COMMIT');
    } catch (err) {
      ctx.db.exec('ROLLBACK');
      throw err;
    }

    for (const a of assets) {
      const fp = path.join(ctx.uploadsDir, a.filename);
      if (fs.existsSync(fp)) {
        try {
          fs.unlinkSync(fp);
        } catch {
        }
      }
    }
    res.json({ ok: true });
  });

  return router;
}
