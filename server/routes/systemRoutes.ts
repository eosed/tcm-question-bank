import { Router } from 'express';
import { execFile } from 'node:child_process';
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
  /vethernet|wsl|hyper-v|default switch|vmware|vmnet|virtualbox|vbox|parallels|vnic|qemu|virbr|virtual|docker|podman|orbstack|colima|lima|utm|\bbr-[a-z0-9]+\b|\bveth|\bcni\d*|flannel|kube|loopback|km-test|npcap|zerotier|tailscale|headscale|hamachi|radmin|softether|tinc|nebula|clash|mihomo|flclash|verge|sing-?box|v2ray|nekobox|nekoray|shadowsocks|shadowrocket|surge|outline|proton|mullvad|astrill|expressvpn|wintun|tap-windows|wireguard|\bwg\d*\b|openvpn|nordlynx|anyconnect|sangfor|easyconnect|ruijie|hillstone|fortinet|globalprotect|sslvpn|l2tp|pptp|ikev2|ipsec|proxifier|leigod|accelerator|\btun\d*\b|\btap\d*\b|\butun\d*\b|\bfeth\d*\b|\bvmenet\d*\b|\bgif\d*\b|\bstf\d*\b|\bppp\d*\b|\bvpn\b|wi-?fi direct|bridge|awdl|llw|anpi|teredo|isatap|bluetooth|虚拟|环回|隧道|蓝牙|加速器|代理/i;

const VIRTUAL_MAC_PREFIXES = [
  '00:15:5d',
  '00:05:69',
  '00:0c:29',
  '00:1c:14',
  '00:50:56',
  '08:00:27',
  '0a:00:27',
  '00:1c:42',
  '52:54:00',
  '02:42:',
  '00:ff:',
  '00:03:ff',
  '00:16:3e',
];

const MAC_VIRTUAL_PORT_RE = /bluetooth|bridge|vpn|virtual|tunnel|firewire/i;

let cachedPhysicalNics: Set<string> | null = null;
let lastPhysicalRefreshAt = 0;
let refreshInFlight = false;
const PHYSICAL_CACHE_TTL_MS = 30_000;

export function parseMacHardwarePorts(output: string): Set<string> {
  const result = new Set<string>();
  let currentPort = '';
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('Hardware Port:')) {
      currentPort = line.slice('Hardware Port:'.length).trim();
    } else if (line.startsWith('Device:')) {
      const dev = line.slice('Device:'.length).trim();
      if (dev && currentPort && !MAC_VIRTUAL_PORT_RE.test(currentPort)) {
        result.add(dev.toLowerCase());
      }
      currentPort = '';
    }
  }
  return result;
}

export function refreshPhysicalNicCache(): void {
  if (refreshInFlight) return;
  if (process.platform === 'win32') {
    refreshInFlight = true;
    const cmd =
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' -and -not $_.Virtual } | ForEach-Object { $_.Name }";
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', cmd],
      { encoding: 'utf8', timeout: 6000, windowsHide: true },
      (err, stdout) => {
        refreshInFlight = false;
        lastPhysicalRefreshAt = Date.now();
        if (!err && stdout) {
          const names = stdout
            .split(/\r?\n/)
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);
          if (names.length > 0) {
            cachedPhysicalNics = new Set(names);
          }
        }
      }
    );
    return;
  }

  if (process.platform === 'darwin') {
    refreshInFlight = true;
    execFile(
      'networksetup',
      ['-listallhardwareports'],
      { encoding: 'utf8', timeout: 3000 },
      (err, stdout) => {
        refreshInFlight = false;
        lastPhysicalRefreshAt = Date.now();
        if (!err && stdout) {
          const ports = parseMacHardwarePorts(stdout);
          if (ports.size > 0) {
            cachedPhysicalNics = ports;
          }
        }
      }
    );
  }
}

export function isVirtualNetworkInterface(
  ifaceName: string,
  address: string,
  mac?: string
): boolean {
  if (
    address.startsWith('169.254.') ||
    address.startsWith('198.18.') ||
    address.startsWith('198.19.')
  ) {
    return true;
  }
  if (VIRTUAL_IFACE_RE.test(ifaceName)) {
    return true;
  }
  if (mac) {
    const normMac = mac.trim().toLowerCase().replace(/-/g, ':');
    if (normMac === '00:00:00:00:00:00') return true;
    if (VIRTUAL_MAC_PREFIXES.some((prefix) => normMac.startsWith(prefix))) {
      return true;
    }
  }
  return false;
}

function scoreLanInterface(ifaceName: string, address: string): number {
  let score = 0;
  if (/wi-?fi|wlan|ethernet|以太网|en0|en1/i.test(ifaceName)) score += 20;
  if (address.startsWith('192.168.')) score += 30;
  else if (address.startsWith('10.')) score += 20;
  else if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) score += 5;
  return score;
}

export interface NetworkEntryLike {
  family: string | number;
  internal: boolean;
  address: string;
  mac?: string;
}

export function extractLanUrls(
  interfaces: Record<string, NetworkEntryLike[] | undefined>,
  port: number,
  physicalNicAllowlist?: Set<string> | null
): string[] {
  const candidates: Array<{ ifaceName: string; url: string; score: number }> = [];
  for (const [ifaceName, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      const isIPv4 = info.family === 'IPv4' || info.family === 4;
      if (!isIPv4 || info.internal) continue;
      if (isVirtualNetworkInterface(ifaceName, info.address, info.mac)) continue;
      candidates.push({
        ifaceName,
        url: `http://${info.address}:${port}`,
        score: scoreLanInterface(ifaceName, info.address),
      });
    }
  }

  let filtered = candidates;
  if (physicalNicAllowlist && physicalNicAllowlist.size > 0) {
    const hardwareOnly = candidates.filter((c) =>
      physicalNicAllowlist.has(c.ifaceName.trim().toLowerCase())
    );
    if (hardwareOnly.length > 0) {
      filtered = hardwareOnly;
    }
  }

  filtered.sort((a, b) => b.score - a.score);
  const urls = Array.from(new Set(filtered.map((c) => c.url)));
  if (urls.length === 0) {
    urls.push(`http://127.0.0.1:${port}`);
  }
  return urls;
}

export function getLanUrls(port: number): string[] {
  if (
    process.env.NODE_ENV !== 'test' &&
    Date.now() - lastPhysicalRefreshAt > PHYSICAL_CACHE_TTL_MS
  ) {
    refreshPhysicalNicCache();
  }
  return extractLanUrls(
    os.networkInterfaces() as Record<string, NetworkEntryLike[] | undefined>,
    port,
    cachedPhysicalNics
  );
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
      version: '1.3.1',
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
