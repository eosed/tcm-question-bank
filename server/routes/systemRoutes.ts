import { Router } from 'express';
import os from 'node:os';
import { z } from 'zod';
import type { AppDatabaseContext } from '../db/database.js';
import { createAuthMiddleware, sendError } from '../auth/middleware.js';
import { streamBackupZip } from '../services/backupService.js';
import type { AppSettingsDTO, SystemInfoDTO } from '../../shared/types.js';

const settingsSchema = z.object({
  institutionName: z.string().trim().min(1, '学院抬头不能为空').max(100),
  lanPort: z.number().int().min(1024).max(65535),
  answerSpaceLines: z.number().int().min(3).max(20),
});

const VIRTUAL_IFACE_RE =
  /vethernet|vmware|virtualbox|vbox|docker|wsl|hyper-v|loopback|zerotier|tailscale|clash|mihomo|tun|tap|utun|bridge|awdl|llw/i;

function scoreLanInterface(ifaceName: string, address: string): number {
  if (address.startsWith('169.254.')) return -100;
  let score = 0;
  if (VIRTUAL_IFACE_RE.test(ifaceName)) score -= 50;
  if (/wi-?fi|wlan|ethernet|以太网|en0|en1/i.test(ifaceName)) score += 20;
  if (address.startsWith('192.168.')) score += 30;
  else if (address.startsWith('10.')) score += 20;
  else if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) score += 5;
  return score;
}

export function getLanUrls(port: number): string[] {
  const candidates: Array<{ url: string; score: number }> = [];
  const interfaces = os.networkInterfaces();
  for (const [ifaceName, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
        candidates.push({
          url: `http://${info.address}:${port}`,
          score: scoreLanInterface(ifaceName, info.address),
        });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const urls = Array.from(new Set(candidates.map((c) => c.url)));
  if (urls.length === 0) {
    urls.push(`http://127.0.0.1:${port}`);
  }
  return urls;
}

export function getAppSettings(ctx: AppDatabaseContext): AppSettingsDTO {
  const rows = ctx.db.prepare('SELECT key, value FROM app_settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    institutionName: map.get('institution_name') ?? '智能医学学院',
    lanPort: Number(map.get('lan_port') ?? '18080') || 18080,
    answerSpaceLines: Number(map.get('answer_space_lines') ?? '8') || 8,
  };
}

export function getLanAccessEnabled(ctx: AppDatabaseContext): boolean {
  const row = ctx.db
    .prepare("SELECT value FROM app_settings WHERE key = 'lan_access_enabled'")
    .get() as { value: string } | undefined;
  return row?.value !== '0';
}

export function setLanAccessEnabledInDb(ctx: AppDatabaseContext, enabled: boolean): void {
  ctx.db
    .prepare(
      "INSERT INTO app_settings (key, value) VALUES ('lan_access_enabled', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    )
    .run(enabled ? '1' : '0');
}

export function createSystemRoutes(
  ctx: AppDatabaseContext,
  getActivePort: () => number,
  onLanAccessChanged?: (enabled: boolean) => Promise<void> | void
): Router {
  const router = Router();
  const { requireAuth, requireAdmin } = createAuthMiddleware(ctx);

  router.get('/info', requireAuth(), (_req, res) => {
    const settings = getAppSettings(ctx);
    const port = getActivePort();
    const info: SystemInfoDTO = {
      lanUrls: getLanUrls(port),
      port,
      institutionName: settings.institutionName,
      version: '1.3.0',
      lanAccessEnabled: getLanAccessEnabled(ctx),
    };
    res.json(info);
  });

  router.post('/lan-access', requireAuth(), requireAdmin, async (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    const kickTeachers = req.body?.kickTeachers !== false;

    setLanAccessEnabledInDb(ctx, enabled);

    let kickedCount = 0;
    if (!enabled && kickTeachers) {
      const now = new Date().toISOString();
      const info = ctx.db
        .prepare(
          `UPDATE users SET token_version = token_version + 1, updated_at = ? WHERE role = 'teacher'`
        )
        .run(now);
      kickedCount = Number(info.changes ?? 0);
    }

    if (onLanAccessChanged) {
      await onLanAccessChanged(enabled);
    }

    res.json({
      ok: true,
      lanAccessEnabled: enabled,
      kickedCount,
    });
  });

  router.get('/settings', requireAuth(), requireAdmin, (_req, res) => {
    res.json({ settings: getAppSettings(ctx) });
  });

  router.put('/settings', requireAuth(), requireAdmin, (req, res) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? '设置参数无效');
      return;
    }

    const upsert = ctx.db.prepare(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    ctx.db.exec('BEGIN');
    try {
      upsert.run('institution_name', parsed.data.institutionName);
      upsert.run('lan_port', String(parsed.data.lanPort));
      upsert.run('answer_space_lines', String(parsed.data.answerSpaceLines));
      ctx.db.exec('COMMIT');
    } catch (err) {
      ctx.db.exec('ROLLBACK');
      throw err;
    }

    res.json({ settings: parsed.data });
  });

  router.get('/backup', requireAuth({ allowQueryToken: true }), requireAdmin, async (_req, res) => {
    try {
      await streamBackupZip(ctx, res);
    } catch (err) {
      if (!res.headersSent) {
        sendError(res, 500, 'BACKUP_FAILED', `备份失败: ${(err as Error).message}`);
      }
    }
  });

  return router;
}
