import { Router } from 'express';
import multer from 'multer';
import type { AppDatabaseContext } from '../db/database.js';
import { createAuthMiddleware, sendError, type AuthRequest } from '../auth/middleware.js';
import {
  checkDuplicateQuestionsForUser,
  createQuestionForUser,
  deleteQuestionForUser,
  getQuestionByIdForUser,
  listQuestionsForUser,
  ServiceError,
  updateQuestionForUser,
} from '../services/questionService.js';
import {
  generateImportTemplateBuffer,
  parseAndImportExcel,
} from '../services/excelService.js';
import type { Difficulty, QuestionType } from '../../shared/types.js';

const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024,
  },
});

export function createQuestionRoutes(ctx: AppDatabaseContext): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(ctx);

  router.get(
    '/import-template',
    requireAuth({ allowQueryToken: true }),
    async (req: AuthRequest, res) => {
      try {
        const majorId =
          req.query.majorId !== undefined ? Number(req.query.majorId) : undefined;
        const buf = await generateImportTemplateBuffer(
          ctx,
          req.user!,
          majorId && Number.isInteger(majorId) ? majorId : undefined
        );
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        res.setHeader(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent('题库批量录题模板.xlsx')}`
        );
        res.send(buf);
      } catch (err) {
        sendError(res, 500, 'TEMPLATE_ERROR', `模板生成失败: ${(err as Error).message}`);
      }
    }
  );

  router.post(
    '/import-excel',
    requireAuth(),
    excelUpload.single('file'),
    async (req: AuthRequest, res) => {
      try {
        const file = req.file;
        if (!file) {
          sendError(res, 400, 'NO_FILE', '请上传 .xlsx 格式的 Excel 表格文件');
          return;
        }
        const mode = req.body?.mode === 'commit' ? 'commit' : 'preview';
        const skipInvalid =
          req.body?.skipInvalid === 'true' || req.body?.skipInvalid === true;
        const skipDuplicates =
          req.body?.skipDuplicates === 'true' || req.body?.skipDuplicates === true;

        const result = await parseAndImportExcel(
          ctx,
          req.user!,
          file.buffer,
          mode,
          skipInvalid,
          skipDuplicates
        );

        if (mode === 'commit' && result.invalidCount > 0 && !skipInvalid) {
          res.status(400).json({
            error: {
              code: 'EXCEL_VALIDATION_ERRORS',
              message: `发现 ${result.invalidCount} 行存在校验错误，请修正后重试或选择跳过异常行导入`,
              details: result,
            },
          });
          return;
        }

        res.json(result);
      } catch (err) {
        sendError(res, 400, 'EXCEL_PARSE_ERROR', `解析 Excel 失败：${(err as Error).message}`);
      }
    }
  );

  router.post('/check-duplicate', requireAuth(), (req: AuthRequest, res) => {
    const chapterId = Number(req.body?.chapterId);
    const stem = typeof req.body?.stem === 'string' ? req.body.stem : '';
    const excludeQuestionId =
      req.body?.excludeQuestionId !== undefined ? Number(req.body.excludeQuestionId) : undefined;
    const result = checkDuplicateQuestionsForUser(ctx, req.user!, {
      chapterId,
      stem,
      excludeQuestionId:
        excludeQuestionId && Number.isInteger(excludeQuestionId) ? excludeQuestionId : undefined,
    });
    res.json(result);
  });

  router.get('/', requireAuth(), (req: AuthRequest, res) => {
    const majorId = req.query.majorId ? Number(req.query.majorId) : undefined;
    const chapterId = req.query.chapterId ? Number(req.query.chapterId) : undefined;
    const createdBy = req.query.createdBy ? Number(req.query.createdBy) : undefined;
    const type = req.query.type as QuestionType | undefined;
    const difficulty = req.query.difficulty as Difficulty | undefined;
    const keyword = typeof req.query.keyword === 'string' ? req.query.keyword : undefined;
    const usageStatus =
      req.query.usageStatus === 'available3yr' || req.query.usageStatus === 'used3yr'
        ? req.query.usageStatus
        : 'all';

    const questions = listQuestionsForUser(ctx, req.user!, {
      majorId: majorId && Number.isInteger(majorId) ? majorId : undefined,
      chapterId: chapterId && Number.isInteger(chapterId) ? chapterId : undefined,
      type,
      difficulty,
      createdBy: createdBy && Number.isInteger(createdBy) ? createdBy : undefined,
      keyword,
      usageStatus,
    });
    res.json({ questions });
  });

  router.get('/:id', requireAuth(), (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        sendError(res, 400, 'INVALID_ID', '无效的题目 ID');
        return;
      }
      const question = getQuestionByIdForUser(ctx, req.user!, id);
      res.json({ question });
    } catch (err) {
      if (err instanceof ServiceError) {
        sendError(res, err.status, err.code, err.message, err.details);
        return;
      }
      throw err;
    }
  });

  router.post('/', requireAuth(), (req: AuthRequest, res) => {
    try {
      const question = createQuestionForUser(ctx, req.user!, req.body);
      res.status(201).json({ question });
    } catch (err) {
      if (err instanceof ServiceError) {
        sendError(res, err.status, err.code, err.message, err.details);
        return;
      }
      throw err;
    }
  });

  router.put('/:id', requireAuth(), (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        sendError(res, 400, 'INVALID_ID', '无效的题目 ID');
        return;
      }
      const question = updateQuestionForUser(ctx, req.user!, id, req.body);
      res.json({ question });
    } catch (err) {
      if (err instanceof ServiceError) {
        sendError(res, err.status, err.code, err.message, err.details);
        return;
      }
      throw err;
    }
  });

  router.delete('/:id', requireAuth(), (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        sendError(res, 400, 'INVALID_ID', '无效的题目 ID');
        return;
      }
      deleteQuestionForUser(ctx, req.user!, id);
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof ServiceError) {
        sendError(res, err.status, err.code, err.message, err.details);
        return;
      }
      throw err;
    }
  });

  return router;
}
