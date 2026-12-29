import { Router } from 'express';
import { z } from 'zod';
import type { AppDatabaseContext } from '../db/database.js';
import { hashPassword, signAuthToken, verifyPassword } from '../auth/jwt.js';
import {
  createAuthMiddleware,
  mapUserRow,
  sendError,
  type AuthRequest,
} from '../auth/middleware.js';
import type { UserRole } from '../../shared/types.js';

const loginSchema = z.object({
  username: z.string().trim().min(1, '请输入用户名'),
  password: z.string().min(1, '请输入密码'),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, '请输入当前密码'),
  newPassword: z.string().min(6, '新密码至少 6 位'),
});

const MAX_FAILED_ATTEMPTS = 8;
const LOCK_WINDOW_MS = 5 * 60 * 1000;

interface AttemptRecord {
  count: number;
  windowStart: number;
  lockedUntil: number;
}

export function createAuthRoutes(ctx: AppDatabaseContext): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(ctx);
  const attempts = new Map<string, AttemptRecord>();

  function getRateKey(ip: string | undefined, username: string): string {
    return `${ip || 'local'}::${username.toLowerCase()}`;
  }

  function checkLocked(key: string, now: number): number {
    const rec = attempts.get(key);
    if (!rec) return 0;
    if (rec.lockedUntil > now) {
      return Math.ceil((rec.lockedUntil - now) / 1000);
    }
    if (now - rec.windowStart > LOCK_WINDOW_MS) {
      attempts.delete(key);
    }
    return 0;
  }

  function recordFailure(key: string, now: number): void {
    const rec = attempts.get(key);
    if (!rec || now - rec.windowStart > LOCK_WINDOW_MS) {
      attempts.set(key, { count: 1, windowStart: now, lockedUntil: 0 });
      return;
    }
    rec.count += 1;
    if (rec.count >= MAX_FAILED_ATTEMPTS) {
      rec.lockedUntil = now + LOCK_WINDOW_MS;
    }
  }

  router.get('/health', (_req, res) => {
    const inst = ctx.db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get('institution_name') as { value: string } | undefined;
    res.json({
      ok: true,
      institutionName: inst?.value ?? '智能医学学院',
      timestamp: new Date().toISOString(),
    });
  });

  router.post('/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? '参数有误');
      return;
    }

    const nowMs = Date.now();
    const rateKey = getRateKey(req.ip, parsed.data.username);
    const remainSec = checkLocked(rateKey, nowMs);
    if (remainSec > 0) {
      const mins = Math.max(1, Math.ceil(remainSec / 60));
      sendError(
        res,
        429,
        'RATE_LIMITED',
        `连续登录失败次数过多，请 ${mins} 分钟后再试`
      );
      return;
    }

    const row = ctx.db
      .prepare(
        `SELECT id, username, display_name, password_hash, role, is_active, must_change_password, token_version, created_at, updated_at
         FROM users WHERE username = ?`
      )
      .get(parsed.data.username) as unknown as
      | {
          id: number;
          username: string;
          display_name: string;
          password_hash: string;
          role: UserRole;
          is_active: number;
          must_change_password: number;
          token_version: number;
          created_at: string;
          updated_at: string;
        }
      | undefined;

    if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
      recordFailure(rateKey, nowMs);
      sendError(res, 401, 'INVALID_CREDENTIALS', '用户名或密码错误');
      return;
    }

    if (row.is_active !== 1) {
      sendError(res, 403, 'ACCOUNT_DISABLED', '该账号已被停用，请联系管理员');
      return;
    }

    attempts.delete(rateKey);
    const user = mapUserRow(row);
    const token = signAuthToken(
      {
        userId: user.id,
        username: user.username,
        role: user.role,
        tokenVersion: row.token_version,
      },
      ctx.jwtSecret
    );
    res.json({ token, user });
  });

  router.get('/me', requireAuth(), (req: AuthRequest, res) => {
    res.json({ user: req.user });
  });

  router.post('/change-password', requireAuth(), (req: AuthRequest, res) => {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? '参数有误');
      return;
    }

    const row = ctx.db
      .prepare('SELECT password_hash, token_version FROM users WHERE id = ?')
      .get(req.user!.id) as { password_hash: string; token_version: number } | undefined;

    if (!row || !verifyPassword(parsed.data.currentPassword, row.password_hash)) {
      sendError(res, 400, 'WRONG_PASSWORD', '当前密码不正确');
      return;
    }

    const now = new Date().toISOString();
    const newHash = hashPassword(parsed.data.newPassword);
    const nextVersion = (row.token_version || 1) + 1;

    ctx.db
      .prepare(
        `UPDATE users
         SET password_hash = ?, must_change_password = 0, token_version = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(newHash, nextVersion, now, req.user!.id);

    const token = signAuthToken(
      {
        userId: req.user!.id,
        username: req.user!.username,
        role: req.user!.role,
        tokenVersion: nextVersion,
      },
      ctx.jwtSecret
    );

    res.json({ ok: true, token });
  });

  return router;
}
