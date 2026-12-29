import type { Request, Response, NextFunction } from 'express';
import type { AppDatabaseContext } from '../db/database.js';
import type { UserDTO, UserRole } from '../../shared/types.js';
import { verifyAuthToken } from './jwt.js';

export interface AuthRequest extends Request {
  user?: UserDTO;
}

export function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown
): void {
  res.status(status).json({
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  });
}

interface UserRow {
  id: number;
  username: string;
  display_name: string;
  role: UserRole;
  is_active: number;
  must_change_password: number;
  token_version?: number;
  created_at: string;
  updated_at: string;
}

export function mapUserRow(row: UserRow): UserDTO {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    isActive: row.is_active === 1,
    mustChangePassword: row.must_change_password === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getTeacherAllowedChapterIds(
  ctx: AppDatabaseContext,
  teacherId: number
): Set<number> {
  const rows = ctx.db
    .prepare('SELECT chapter_id FROM teacher_chapter_permissions WHERE teacher_id = ?')
    .all(teacherId) as Array<{ chapter_id: number }>;
  return new Set(rows.map((r) => r.chapter_id));
}

export function createAuthMiddleware(ctx: AppDatabaseContext) {
  function requireAuth(options?: { allowQueryToken?: boolean }) {
    return (req: AuthRequest, res: Response, next: NextFunction): void => {
      let token: string | undefined;
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.slice(7).trim();
      } else if (options?.allowQueryToken && typeof req.query.token === 'string') {
        token = req.query.token.trim();
      }

      if (!token) {
        sendError(res, 401, 'UNAUTHORIZED', '请先登录');
        return;
      }

      try {
        const payload = verifyAuthToken(token, ctx.jwtSecret);
        const row = ctx.db
          .prepare(
            `SELECT id, username, display_name, role, is_active, must_change_password, token_version, created_at, updated_at
             FROM users WHERE id = ?`
          )
          .get(payload.userId) as unknown as UserRow | undefined;

        if (!row) {
          sendError(res, 401, 'UNAUTHORIZED', '账号不存在或已被删除');
          return;
        }
        if (row.is_active !== 1) {
          sendError(res, 403, 'ACCOUNT_DISABLED', '账号已被停用，请联系管理员');
          return;
        }
        if (
          typeof payload.tokenVersion !== 'number' ||
          payload.tokenVersion !== row.token_version
        ) {
          sendError(res, 401, 'TOKEN_REVOKED', '密码已变更或登录已失效，请重新登录');
          return;
        }
        req.user = mapUserRow(row);
        next();
      } catch {
        sendError(res, 401, 'INVALID_TOKEN', '登录凭证已失效，请重新登录');
      }
    };
  }

  function requireAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
    if (!req.user) {
      sendError(res, 401, 'UNAUTHORIZED', '请先登录');
      return;
    }
    if (req.user.role !== 'admin') {
      sendError(res, 403, 'FORBIDDEN', '仅管理员可执行此操作');
      return;
    }
    next();
  }

  return { requireAuth, requireAdmin };
}
