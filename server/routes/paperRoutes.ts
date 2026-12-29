import { Router } from 'express';
import type { AppDatabaseContext } from '../db/database.js';
import { createAuthMiddleware, sendError, type AuthRequest } from '../auth/middleware.js';
import { ServiceError } from '../services/questionService.js';
import {
  deleteDraftBatch,
  finalizePaperBatch,
  generatePaperBatch,
  getBucketAvailability,
  getPaperBatchById,
  listPaperBatches,
  swapDraftPaperQuestion,
} from '../services/paperEngine.js';
import { buildPaperDocxBuffer } from '../services/docxExporter.js';
import { renderPaperHtml } from '../services/paperHtmlRenderer.js';
import { getAppSettings } from './systemRoutes.js';

export function createPaperRoutes(ctx: AppDatabaseContext): Router {
  const router = Router();
  const { requireAuth, requireAdmin } = createAuthMiddleware(ctx);

  router.post('/availability', requireAuth(), requireAdmin, (req, res) => {
    const majorId = Number(req.body?.majorId);
    const chapterIds = Array.isArray(req.body?.chapterIds)
      ? (req.body.chapterIds as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0)
      : [];
    const allChapters = req.body?.allChapters !== false;
    if (!Number.isInteger(majorId) || majorId <= 0) {
      sendError(res, 400, 'INVALID_MAJOR_ID', '请选择有效专业');
      return;
    }
    const buckets = getBucketAvailability(ctx, majorId, chapterIds, new Date(), allChapters);
    res.json({ buckets });
  });

  router.get('/batches', requireAuth(), requireAdmin, (req, res) => {
    const majorId = req.query.majorId ? Number(req.query.majorId) : undefined;
    const batches = listPaperBatches(
      ctx,
      majorId && Number.isInteger(majorId) ? majorId : undefined
    );
    res.json({ batches });
  });

  router.post('/generate', requireAuth(), requireAdmin, (req: AuthRequest, res) => {
    try {
      const batch = generatePaperBatch(ctx, req.user!.id, req.body);
      res.status(201).json({ batch });
    } catch (err) {
      if (err instanceof ServiceError) {
        sendError(res, err.status, err.code, err.message, err.details);
        return;
      }
      throw err;
    }
  });

  router.get('/batches/:id', requireAuth(), requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const batch = getPaperBatchById(ctx, id);
    if (!batch) {
      sendError(res, 404, 'BATCH_NOT_FOUND', '试卷批次不存在');
      return;
    }
    res.json({ batch });
  });

  router.delete('/batches/:id', requireAuth(), requireAdmin, (req, res) => {
    try {
      const id = Number(req.params.id);
      deleteDraftBatch(ctx, id);
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof ServiceError) {
        sendError(res, err.status, err.code, err.message, err.details);
        return;
      }
      throw err;
    }
  });

  router.post('/questions/:paperQuestionId/swap', requireAuth(), requireAdmin, (req, res) => {
    try {
      const pqId = Number(req.params.paperQuestionId);
      const batch = swapDraftPaperQuestion(ctx, pqId);
      res.json({ batch });
    } catch (err) {
      if (err instanceof ServiceError) {
        sendError(res, err.status, err.code, err.message, err.details);
        return;
      }
      throw err;
    }
  });

  router.post('/batches/:id/finalize', requireAuth(), requireAdmin, (req, res) => {
    try {
      const id = Number(req.params.id);
      const batch = finalizePaperBatch(ctx, id);
      res.json({ batch });
    } catch (err) {
      if (err instanceof ServiceError) {
        sendError(res, err.status, err.code, err.message, err.details);
        return;
      }
      throw err;
    }
  });

  router.get(
    '/:paperId/export/docx',
    requireAuth({ allowQueryToken: true }),
    requireAdmin,
    async (req, res) => {
      try {
        const paperId = Number(req.params.paperId);
        const kind = req.query.kind === 'answer' ? 'answer' : 'exam';
        const paperRow = ctx.db
          .prepare('SELECT batch_id FROM papers WHERE id = ?')
          .get(paperId) as { batch_id: number } | undefined;
        if (!paperRow) {
          sendError(res, 404, 'PAPER_NOT_FOUND', '试卷不存在');
          return;
        }
        const batch = getPaperBatchById(ctx, paperRow.batch_id);
        const paper = batch?.papers.find((p) => p.id === paperId);
        if (!batch || !paper) {
          sendError(res, 404, 'PAPER_NOT_FOUND', '试卷不存在');
          return;
        }

        const settings = getAppSettings(ctx);
        const buf = await buildPaperDocxBuffer(ctx, paper, {
          institutionName: settings.institutionName,
          majorName: batch.majorName,
          answerSpaceLines: settings.answerSpaceLines,
          kind,
        });

        const variantTag = paper.variant === 'SINGLE' ? '' : `-${paper.variant}卷`;
        const kindTag = kind === 'answer' ? '（参考答案）' : '（试题）';
        const fileName = `${paper.title}${variantTag}${kindTag}.docx`;

        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        );
        res.setHeader(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`
        );
        res.send(buf);
      } catch (err) {
        sendError(res, 500, 'DOCX_EXPORT_FAILED', `导出 Word 失败：${(err as Error).message}`);
      }
    }
  );

  router.get(
    '/:paperId/export/html',
    requireAuth({ allowQueryToken: true }),
    requireAdmin,
    (req, res) => {
      const paperId = Number(req.params.paperId);
      const kind = req.query.kind === 'answer' ? 'answer' : 'exam';
      const paperRow = ctx.db
        .prepare('SELECT batch_id FROM papers WHERE id = ?')
        .get(paperId) as { batch_id: number } | undefined;
      if (!paperRow) {
        sendError(res, 404, 'PAPER_NOT_FOUND', '试卷不存在');
        return;
      }
      const batch = getPaperBatchById(ctx, paperRow.batch_id);
      const paper = batch?.papers.find((p) => p.id === paperId);
      if (!batch || !paper) {
        sendError(res, 404, 'PAPER_NOT_FOUND', '试卷不存在');
        return;
      }

      const settings = getAppSettings(ctx);
      const html = renderPaperHtml(ctx, paper, {
        institutionName: settings.institutionName,
        majorName: batch.majorName,
        answerSpaceLines: settings.answerSpaceLines,
        kind,
      });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(html);
    }
  );

  return router;
}
