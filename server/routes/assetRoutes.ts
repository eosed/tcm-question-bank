import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppDatabaseContext } from '../db/database.js';
import { createAuthMiddleware, sendError, type AuthRequest } from '../auth/middleware.js';

const ALLOWED_MIME_TO_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
  },
});

export function saveImageAsset(
  ctx: AppDatabaseContext,
  buffer: Buffer,
  mimeType: string,
  originalName: string,
  uploadedBy: number
): { id: string; url: string; filename: string } {
  const ext = ALLOWED_MIME_TO_EXT[mimeType];
  if (!ext) {
    throw new Error('仅支持 PNG、JPG、GIF 格式图片（兼容 Word 与 PDF 导出）');
  }
  const id = crypto.randomUUID().replace(/-/g, '');
  const filename = `${id}${ext}`;
  const fullPath = path.join(ctx.uploadsDir, filename);
  fs.writeFileSync(fullPath, buffer);

  const now = new Date().toISOString();
  ctx.db
    .prepare(
      `INSERT INTO question_assets (id, filename, original_name, mime_type, size_bytes, uploaded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, filename, originalName || filename, mimeType, buffer.length, uploadedBy, now);

  return {
    id,
    url: `/api/assets/${id}`,
    filename,
  };
}

export function createAssetRoutes(ctx: AppDatabaseContext): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(ctx);

  router.post('/', requireAuth(), upload.single('file'), (req: AuthRequest, res) => {
    const file = req.file;
    if (!file) {
      sendError(res, 400, 'NO_FILE', '请选择要上传的图片文件');
      return;
    }
    if (!ALLOWED_MIME_TO_EXT[file.mimetype]) {
      sendError(res, 400, 'UNSUPPORTED_IMAGE', '仅支持 PNG、JPG、GIF 格式图片（兼容 Word 与 PDF 导出）');
      return;
    }

    const asset = saveImageAsset(
      ctx,
      file.buffer,
      file.mimetype,
      file.originalname,
      req.user!.id
    );
    res.status(201).json({ asset });
  });

  router.get('/:id', requireAuth({ allowQueryToken: true }), (req: AuthRequest, res) => {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const row = ctx.db
      .prepare('SELECT id, filename, mime_type, uploaded_by FROM question_assets WHERE id = ?')
      .get(id) as unknown as
      | { id: string; filename: string; mime_type: string; uploaded_by: number }
      | undefined;

    if (!row) {
      sendError(res, 404, 'ASSET_NOT_FOUND', '图片不存在');
      return;
    }

    if (req.user!.role !== 'admin' && row.uploaded_by !== req.user!.id) {
      sendError(res, 403, 'FORBIDDEN', '无权访问他人上传的图片资源');
      return;
    }

    const fullPath = path.join(ctx.uploadsDir, row.filename);
    if (!fs.existsSync(fullPath)) {
      sendError(res, 404, 'ASSET_FILE_MISSING', '图片文件缺失');
      return;
    }

    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(fullPath);
  });

  return router;
}
