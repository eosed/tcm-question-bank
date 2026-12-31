import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import type { AppDatabaseContext } from './db/database.js';
import { sendError } from './auth/middleware.js';
import { createAuthRoutes } from './routes/authRoutes.js';
import { createMajorChapterRoutes } from './routes/majorChapterRoutes.js';
import { createTeacherRoutes } from './routes/teacherRoutes.js';
import { createAssetRoutes } from './routes/assetRoutes.js';
import { createQuestionRoutes } from './routes/questionRoutes.js';
import { createPaperRoutes } from './routes/paperRoutes.js';
import { createSystemRoutes, getLanAccessEnabled } from './routes/systemRoutes.js';

export interface CreateAppOptions {
  staticDir?: string;
  getActivePort?: () => number;
  onLanAccessChanged?: (enabled: boolean) => Promise<void> | void;
  getClientIp?: (req: Request) => string;
}

export function isLoopbackAddress(addr: string | undefined): boolean {
  if (!addr) return true;
  const clean = addr.trim().toLowerCase();
  return (
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean === '::ffff:127.0.0.1' ||
    clean === 'localhost'
  );
}

export function createApp(ctx: AppDatabaseContext, options?: CreateAppOptions): Express {
  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '10mb' }));

  app.use((req, res, next) => {
    if (!getLanAccessEnabled(ctx)) {
      const clientIp = options?.getClientIp
        ? options.getClientIp(req)
        : req.socket?.remoteAddress;
      if (!isLoopbackAddress(clientIp)) {
        sendError(
          res,
          503,
          'LAN_ACCESS_CLOSED',
          '管理员已关闭局域网外部连接，当前仅允许主机管理员操作'
        );
        return;
      }
    }
    next();
  });

  const getPort = options?.getActivePort ?? (() => 18080);

  app.use('/api/auth', createAuthRoutes(ctx));
  app.use('/api', createMajorChapterRoutes(ctx));
  app.use('/api/teachers', createTeacherRoutes(ctx));
  app.use('/api/assets', createAssetRoutes(ctx));
  app.use('/api/questions', createQuestionRoutes(ctx));
  app.use('/api/papers', createPaperRoutes(ctx));
  app.use('/api/system', createSystemRoutes(ctx, getPort, options?.onLanAccessChanged));

  if (options?.staticDir && fs.existsSync(options.staticDir)) {
    app.use(express.static(options.staticDir));
    app.get(/^(?!\/api).*/, (_req, res) => {
      const indexFile = path.join(options.staticDir!, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).end();
      }
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : '服务器内部错误';
    if (message.includes('File too large')) {
      sendError(res, 413, 'FILE_TOO_LARGE', '上传文件超过大小限制');
      return;
    }
    sendError(res, 500, 'INTERNAL_ERROR', message);
  });

  return app;
}
