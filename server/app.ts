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
import { createSystemRoutes } from './routes/systemRoutes.js';

export interface CreateAppOptions {
  staticDir?: string;
  getActivePort?: () => number;
}

export function createApp(ctx: AppDatabaseContext, options?: CreateAppOptions): Express {
  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '10mb' }));

  const getPort = options?.getActivePort ?? (() => 18080);

  app.use('/api/auth', createAuthRoutes(ctx));
  app.use('/api', createMajorChapterRoutes(ctx));
  app.use('/api/teachers', createTeacherRoutes(ctx));
  app.use('/api/assets', createAssetRoutes(ctx));
  app.use('/api/questions', createQuestionRoutes(ctx));
  app.use('/api/papers', createPaperRoutes(ctx));
  app.use('/api/system', createSystemRoutes(ctx, getPort));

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
