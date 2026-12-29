import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import AdmZip from 'adm-zip';
import archiver from 'archiver';
import type { Response } from 'express';
import type { AppDatabaseContext } from '../db/database.js';

const SQLITE_MAGIC = 'SQLite format 3\0';
const REQUIRED_TABLES = ['users', 'majors', 'chapters', 'questions', 'app_settings'];

export async function createBackupZipFile(
  ctx: AppDatabaseContext,
  targetZipPath: string
): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-backup-file-'));
  const snapshotPath = path.join(tmpDir, 'question-bank.db');

  try {
    const escapedPath = snapshotPath.replace(/'/g, "''");
    ctx.db.exec(`VACUUM INTO '${escapedPath}'`);

    fs.mkdirSync(path.dirname(targetZipPath), { recursive: true });
    const output = fs.createWriteStream(targetZipPath);
    const archive = archiver('zip', { zlib: { level: 6 } });

    await new Promise<void>((resolve, reject) => {
      output.on('close', resolve);
      output.on('error', reject);
      archive.on('error', reject);
      archive.pipe(output);
      archive.file(snapshotPath, { name: 'question-bank.db' });
      if (fs.existsSync(ctx.uploadsDir)) {
        archive.directory(ctx.uploadsDir, 'uploads');
      }
      void archive.finalize();
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function streamBackupZip(ctx: AppDatabaseContext, res: Response): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-backup-'));
  const snapshotPath = path.join(tmpDir, 'question-bank.db');

  try {
    const escapedPath = snapshotPath.replace(/'/g, "''");
    ctx.db.exec(`VACUUM INTO '${escapedPath}'`);

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="question-bank-backup-${stamp}.zip"`
    );

    const archive = archiver('zip', { zlib: { level: 6 } });
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        if (err) reject(err);
        else resolve();
      };
      archive.on('error', (err) => done(err));
      res.on('error', (err) => done(err));
      res.on('finish', () => done());
      res.on('close', () => done());
      archive.pipe(res);
      archive.file(snapshotPath, { name: 'question-bank.db' });
      if (fs.existsSync(ctx.uploadsDir)) {
        archive.directory(ctx.uploadsDir, 'uploads');
      }
      archive.finalize().catch((err) => done(err as Error));
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export interface BackupValidationInfo {
  questionCount: number;
  majorCount: number;
  uploadFileCount: number;
}

export function validateBackupZip(zipPath: string): BackupValidationInfo {
  if (!fs.existsSync(zipPath)) {
    throw new Error('备份文件不存在');
  }

  let zip: AdmZip;
  try {
    zip = new AdmZip(zipPath);
  } catch {
    throw new Error('所选文件不是有效的 ZIP 压缩包');
  }

  const dbEntry = zip.getEntry('question-bank.db');
  if (!dbEntry || dbEntry.isDirectory) {
    throw new Error('备份包内缺少 question-bank.db 数据库文件');
  }

  const dbBuf = dbEntry.getData();
  if (dbBuf.length < 100 || dbBuf.subarray(0, 16).toString('latin1') !== SQLITE_MAGIC) {
    throw new Error('备份包中的 question-bank.db 不是有效的 SQLite 数据库');
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-validate-'));
  const tmpDbPath = path.join(tmpDir, 'check.db');
  try {
    fs.writeFileSync(tmpDbPath, dbBuf);
    const testDb = new DatabaseSync(tmpDbPath, { readOnly: true });
    try {
      const tableRows = testDb
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>;
      const tables = new Set(tableRows.map((r) => r.name));
      for (const req of REQUIRED_TABLES) {
        if (!tables.has(req)) {
          throw new Error(`备份数据库缺少核心数据表：${req}`);
        }
      }
      const qCnt = testDb
        .prepare('SELECT COUNT(*) as cnt FROM questions WHERE is_deleted = 0')
        .get() as { cnt: number };
      const mCnt = testDb.prepare('SELECT COUNT(*) as cnt FROM majors').get() as { cnt: number };

      const uploadEntries = zip
        .getEntries()
        .filter((e) => !e.isDirectory && e.entryName.replace(/\\/g, '/').startsWith('uploads/'));

      return {
        questionCount: qCnt.cnt,
        majorCount: mCnt.cnt,
        uploadFileCount: uploadEntries.length,
      };
    } finally {
      testDb.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function applyBackupZipToClosedDataDir(zipPath: string, targetDataDir: string): void {
  validateBackupZip(zipPath);
  const zip = new AdmZip(zipPath);
  const dbEntry = zip.getEntry('question-bank.db')!;

  fs.mkdirSync(targetDataDir, { recursive: true });
  const dbPath = path.join(targetDataDir, 'question-bank.db');

  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${dbPath}${suffix}`;
    if (fs.existsSync(p)) {
      fs.unlinkSync(p);
    }
  }

  fs.writeFileSync(dbPath, dbEntry.getData());

  const uploadsDir = path.join(targetDataDir, 'uploads');
  fs.rmSync(uploadsDir, { recursive: true, force: true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  const resolvedUploadsRoot = path.resolve(uploadsDir);
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const norm = entry.entryName.replace(/\\/g, '/');
    if (!norm.startsWith('uploads/')) continue;
    const rel = norm.slice('uploads/'.length);
    if (!rel || rel.includes('..') || path.isAbsolute(rel)) continue;
    const destPath = path.resolve(uploadsDir, rel);
    if (!destPath.startsWith(resolvedUploadsRoot + path.sep)) continue;
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, entry.getData());
  }
}
