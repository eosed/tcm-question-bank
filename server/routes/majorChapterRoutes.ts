import { Router } from 'express';
import { z } from 'zod';
import type { AppDatabaseContext } from '../db/database.js';
import { createAuthMiddleware, sendError, type AuthRequest } from '../auth/middleware.js';
import {
  batchImportChaptersFromOutline,
  getMajorCoverageSummary,
  getMajorsWithChaptersForUser,
  mapMajorRow,
  moveChapterOrder,
} from '../services/chapterService.js';

const majorSchema = z.object({
  name: z.string().trim().min(1, '专业名称不能为空').max(80),
  textbookTitle: z.string().trim().max(120).optional().default(''),
  textbookMeta: z.string().trim().max(240).optional().default(''),
});

const chapterSchema = z.object({
  majorId: z.number().int().positive(),
  parentId: z.number().int().positive().nullable().optional().default(null),
  code: z.string().trim().max(40).optional().default(''),
  title: z.string().trim().min(1, '章节标题不能为空').max(150),
  sortOrder: z.number().int().optional(),
});

const updateChapterSchema = z.object({
  code: z.string().trim().max(40).optional(),
  title: z.string().trim().min(1, '章节标题不能为空').max(150).optional(),
  sortOrder: z.number().int().optional(),
});

export function createMajorChapterRoutes(ctx: AppDatabaseContext): Router {
  const router = Router();
  const { requireAuth, requireAdmin } = createAuthMiddleware(ctx);

  router.get('/chapters', requireAuth(), (req: AuthRequest, res) => {
    const majors = getMajorsWithChaptersForUser(ctx.db, req.user!);
    res.json({ majors });
  });

  router.get('/stats/coverage', requireAuth(), requireAdmin, (req, res) => {
    const majorIdParam = req.query.majorId;
    if (majorIdParam !== undefined) {
      const majorId = Number(majorIdParam);
      if (!Number.isInteger(majorId) || majorId <= 0) {
        sendError(res, 400, 'INVALID_MAJOR_ID', '无效的专业 ID');
        return;
      }
      const summary = getMajorCoverageSummary(ctx.db, majorId);
      if (!summary) {
        sendError(res, 404, 'MAJOR_NOT_FOUND', '专业不存在');
        return;
      }
      res.json({ summary });
      return;
    }

    const majorRows = ctx.db
      .prepare('SELECT id FROM majors ORDER BY sort_order ASC, id ASC')
      .all() as Array<{ id: number }>;
    const summaries = majorRows
      .map((m) => getMajorCoverageSummary(ctx.db, m.id))
      .filter((s) => s !== null);
    res.json({ summaries });
  });

  router.post('/majors', requireAuth(), requireAdmin, (req, res) => {
    const parsed = majorSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? '参数有误');
      return;
    }

    try {
      const maxRow = ctx.db
        .prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM majors')
        .get() as { m: number };
      const now = new Date().toISOString();
      const result = ctx.db
        .prepare(
          'INSERT INTO majors (name, textbook_title, textbook_meta, sort_order, created_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(
          parsed.data.name,
          parsed.data.textbookTitle,
          parsed.data.textbookMeta,
          maxRow.m + 1,
          now
        );
      const created = ctx.db
        .prepare('SELECT * FROM majors WHERE id = ?')
        .get(Number(result.lastInsertRowid)) as {
        id: number;
        name: string;
        textbook_title: string;
        textbook_meta: string;
        sort_order: number;
        created_at: string;
      };
      res.status(201).json({ major: mapMajorRow(created) });
    } catch (err) {
      if (String(err).includes('UNIQUE')) {
        sendError(res, 409, 'DUPLICATE_MAJOR', '该专业名称已存在');
        return;
      }
      throw err;
    }
  });

  router.put('/majors/:id', requireAuth(), requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const parsed = majorSchema.safeParse(req.body);
    if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', '参数无效');
      return;
    }

    const existing = ctx.db.prepare('SELECT id FROM majors WHERE id = ?').get(id);
    if (!existing) {
      sendError(res, 404, 'MAJOR_NOT_FOUND', '专业不存在');
      return;
    }

    try {
      ctx.db
        .prepare('UPDATE majors SET name = ?, textbook_title = ?, textbook_meta = ? WHERE id = ?')
        .run(parsed.data.name, parsed.data.textbookTitle, parsed.data.textbookMeta, id);
      const updated = ctx.db.prepare('SELECT * FROM majors WHERE id = ?').get(id) as {
        id: number;
        name: string;
        textbook_title: string;
        textbook_meta: string;
        sort_order: number;
        created_at: string;
      };
      res.json({ major: mapMajorRow(updated) });
    } catch (err) {
      if (String(err).includes('UNIQUE')) {
        sendError(res, 409, 'DUPLICATE_MAJOR', '该专业名称已存在');
        return;
      }
      throw err;
    }
  });

  router.delete('/majors/:id', requireAuth(), requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      sendError(res, 400, 'INVALID_ID', '无效的专业 ID');
      return;
    }

    const activeQCnt = ctx.db
      .prepare('SELECT COUNT(*) as cnt FROM questions WHERE major_id = ? AND is_deleted = 0')
      .get(id) as { cnt: number };
    if (activeQCnt.cnt > 0) {
      sendError(res, 409, 'MAJOR_HAS_QUESTIONS', `该专业下已有 ${activeQCnt.cnt} 道题目，不能删除`);
      return;
    }

    const batchCnt = ctx.db
      .prepare('SELECT COUNT(*) as cnt FROM paper_batches WHERE major_id = ?')
      .get(id) as { cnt: number };
    if (batchCnt.cnt > 0) {
      sendError(
        res,
        409,
        'MAJOR_HAS_PAPERS',
        `该专业下存在 ${batchCnt.cnt} 份试卷或草稿记录，为保留出卷记录不能删除`
      );
      return;
    }

    const referencedDeletedCnt = ctx.db
      .prepare(
        `SELECT COUNT(*) as cnt FROM questions q
         WHERE q.major_id = ? AND EXISTS (SELECT 1 FROM paper_questions pq WHERE pq.question_id = q.id)`
      )
      .get(id) as { cnt: number };
    if (referencedDeletedCnt.cnt > 0) {
      sendError(
        res,
        409,
        'MAJOR_HAS_ARCHIVED_REFS',
        '该专业下有题目曾被历史试卷引用，不能删除'
      );
      return;
    }

    ctx.db.exec('BEGIN');
    try {
      ctx.db.prepare('DELETE FROM questions WHERE major_id = ? AND is_deleted = 1').run(id);
      ctx.db.prepare('DELETE FROM majors WHERE id = ?').run(id);
      ctx.db.exec('COMMIT');
      res.json({ ok: true });
    } catch (err) {
      ctx.db.exec('ROLLBACK');
      throw err;
    }
  });

  router.post('/chapters', requireAuth(), requireAdmin, (req, res) => {
    const parsed = chapterSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? '参数有误');
      return;
    }

    const major = ctx.db.prepare('SELECT id FROM majors WHERE id = ?').get(parsed.data.majorId);
    if (!major) {
      sendError(res, 404, 'MAJOR_NOT_FOUND', '专业不存在');
      return;
    }

    if (parsed.data.parentId !== null) {
      const parent = ctx.db
        .prepare('SELECT id, major_id, parent_id FROM chapters WHERE id = ?')
        .get(parsed.data.parentId) as
        | { id: number; major_id: number; parent_id: number | null }
        | undefined;
      if (!parent || parent.major_id !== parsed.data.majorId || parent.parent_id !== null) {
        sendError(res, 400, 'INVALID_PARENT', '父章节无效（仅支持章→节两级目录）');
        return;
      }
    }

    let sortOrder = parsed.data.sortOrder;
    if (sortOrder === undefined) {
      const maxRow =
        parsed.data.parentId === null
          ? (ctx.db
              .prepare(
                'SELECT COALESCE(MAX(sort_order), 0) as m FROM chapters WHERE major_id = ? AND parent_id IS NULL'
              )
              .get(parsed.data.majorId) as { m: number })
          : (ctx.db
              .prepare(
                'SELECT COALESCE(MAX(sort_order), 0) as m FROM chapters WHERE major_id = ? AND parent_id = ?'
              )
              .get(parsed.data.majorId, parsed.data.parentId) as { m: number });
      sortOrder = maxRow.m + 1;
    }

    const code =
      parsed.data.code ||
      (parsed.data.parentId === null ? `第${sortOrder}章` : `第${sortOrder}节`);
    const now = new Date().toISOString();

    const result = ctx.db
      .prepare(
        'INSERT INTO chapters (major_id, parent_id, code, title, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(parsed.data.majorId, parsed.data.parentId, code, parsed.data.title, sortOrder, now);

    res.status(201).json({
      chapter: {
        id: Number(result.lastInsertRowid),
        majorId: parsed.data.majorId,
        parentId: parsed.data.parentId,
        code,
        title: parsed.data.title,
        sortOrder,
        canSubmit: true,
        children: [],
      },
    });
  });

  router.put('/chapters/:id', requireAuth(), requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const parsed = updateChapterSchema.safeParse(req.body);
    if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', '参数有误');
      return;
    }

    const existing = ctx.db.prepare('SELECT * FROM chapters WHERE id = ?').get(id) as
      | { id: number; code: string; title: string; sort_order: number }
      | undefined;
    if (!existing) {
      sendError(res, 404, 'CHAPTER_NOT_FOUND', '章节不存在');
      return;
    }

    ctx.db
      .prepare('UPDATE chapters SET code = ?, title = ?, sort_order = ? WHERE id = ?')
      .run(
        parsed.data.code ?? existing.code,
        parsed.data.title ?? existing.title,
        parsed.data.sortOrder ?? existing.sort_order,
        id
      );

    res.json({ ok: true });
  });

  router.post('/chapters/:id/move', requireAuth(), requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const direction = req.body?.direction;
    if (!Number.isInteger(id) || id <= 0 || (direction !== 'up' && direction !== 'down')) {
      sendError(res, 400, 'VALIDATION_ERROR', '参数无效');
      return;
    }
    const ok = moveChapterOrder(ctx.db, id, direction);
    if (!ok) {
      sendError(res, 404, 'CHAPTER_NOT_FOUND', '章节不存在');
      return;
    }
    res.json({ ok: true });
  });

  router.delete('/chapters/:id', requireAuth(), requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const subRows = ctx.db
      .prepare('SELECT id FROM chapters WHERE id = ? OR parent_id = ?')
      .all(id, id) as Array<{ id: number }>;
    if (subRows.length === 0) {
      sendError(res, 404, 'CHAPTER_NOT_FOUND', '章节不存在');
      return;
    }
    const ids = subRows.map((r) => r.id);
    const placeholders = ids.map(() => '?').join(',');
    const qCnt = ctx.db
      .prepare(
        `SELECT COUNT(*) as cnt FROM questions WHERE chapter_id IN (${placeholders}) AND is_deleted = 0`
      )
      .get(...ids) as { cnt: number };

    if (qCnt.cnt > 0) {
      sendError(res, 409, 'CHAPTER_HAS_QUESTIONS', `该章节或其下属节已有 ${qCnt.cnt} 道题目，不能删除`);
      return;
    }

    const refDeleted = ctx.db
      .prepare(
        `SELECT COUNT(*) as cnt FROM questions q
         WHERE q.chapter_id IN (${placeholders})
           AND EXISTS (SELECT 1 FROM paper_questions pq WHERE pq.question_id = q.id)`
      )
      .get(...ids) as { cnt: number };
    if (refDeleted.cnt > 0) {
      sendError(
        res,
        409,
        'CHAPTER_HAS_ARCHIVED_REFS',
        '该章节下曾有题目被历史试卷引用，为保障历史试卷追溯不能删除'
      );
      return;
    }

    ctx.db.exec('BEGIN');
    try {
      ctx.db
        .prepare(`DELETE FROM questions WHERE chapter_id IN (${placeholders}) AND is_deleted = 1`)
        .run(...ids);
      ctx.db.prepare('DELETE FROM chapters WHERE id = ?').run(id);
      ctx.db.exec('COMMIT');
      res.json({ ok: true });
    } catch (err) {
      ctx.db.exec('ROLLBACK');
      throw err;
    }
  });

  router.post('/majors/:majorId/chapters/batch-import', requireAuth(), requireAdmin, (req, res) => {
    const majorId = Number(req.params.majorId);
    const outline = typeof req.body?.outline === 'string' ? req.body.outline : '';
    if (!Number.isInteger(majorId) || majorId <= 0 || !outline.trim()) {
      sendError(res, 400, 'VALIDATION_ERROR', '请提供有效的章节目录文本');
      return;
    }
    const major = ctx.db.prepare('SELECT id FROM majors WHERE id = ?').get(majorId);
    if (!major) {
      sendError(res, 404, 'MAJOR_NOT_FOUND', '专业不存在');
      return;
    }
    const result = batchImportChaptersFromOutline(ctx.db, majorId, outline);
    res.status(201).json(result);
  });

  return router;
}
