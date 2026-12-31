import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { seedInitialTextbooks } from './seedTextbooks.js';

export interface AppDatabaseContext {
  db: DatabaseSync;
  dbPath: string;
  uploadsDir: string;
  jwtSecret: string;
  close: () => void;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'teacher')),
  is_active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  token_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS majors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  textbook_title TEXT NOT NULL DEFAULT '',
  textbook_meta TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  major_id INTEGER NOT NULL REFERENCES majors(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES chapters(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS teacher_chapter_permissions (
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  PRIMARY KEY (teacher_id, chapter_id)
);

CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  major_id INTEGER NOT NULL REFERENCES majors(id),
  chapter_id INTEGER NOT NULL REFERENCES chapters(id),
  type TEXT NOT NULL CHECK (type IN ('choice', 'short_answer', 'practical')),
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  stem TEXT NOT NULL,
  options_json TEXT,
  answer TEXT NOT NULL,
  analysis TEXT NOT NULL DEFAULT '',
  source_note TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL REFERENCES users(id),
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS question_assets (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS paper_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  major_id INTEGER NOT NULL REFERENCES majors(id),
  title TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('single', 'ab')),
  config_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'finalized')) DEFAULT 'draft',
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  finalized_at TEXT
);

CREATE TABLE IF NOT EXISTS papers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES paper_batches(id) ON DELETE CASCADE,
  major_id INTEGER NOT NULL REFERENCES majors(id),
  variant TEXT NOT NULL CHECK (variant IN ('SINGLE', 'A', 'B')),
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  total_score REAL NOT NULL DEFAULT 100,
  duration_minutes INTEGER NOT NULL DEFAULT 120,
  status TEXT NOT NULL CHECK (status IN ('draft', 'finalized')) DEFAULT 'draft',
  created_at TEXT NOT NULL,
  finalized_at TEXT
);

CREATE TABLE IF NOT EXISTS paper_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id),
  section_type TEXT NOT NULL CHECK (section_type IN ('choice', 'short_answer', 'practical')),
  question_order INTEGER NOT NULL,
  score REAL NOT NULL,
  snapshot_json TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chapters_major_parent ON chapters(major_id, parent_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_questions_filter ON questions(major_id, chapter_id, type, difficulty, is_deleted);
CREATE INDEX IF NOT EXISTS idx_questions_author ON questions(created_by, is_deleted);
CREATE INDEX IF NOT EXISTS idx_paper_questions_usage ON paper_questions(question_id, used_at);
CREATE INDEX IF NOT EXISTS idx_paper_questions_paper ON paper_questions(paper_id, section_type, question_order);
`;

export function initDatabase(dataDir: string): AppDatabaseContext {
  fs.mkdirSync(dataDir, { recursive: true });
  const uploadsDir = path.join(dataDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });

  const dbPath = path.join(dataDir, 'question-bank.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA_SQL);

  const userCols = db.prepare('PRAGMA table_info(users)').all() as unknown as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'token_version')) {
    db.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;');
  }

  const questionCols = db.prepare('PRAGMA table_info(questions)').all() as unknown as Array<{ name: string }>;
  if (!questionCols.some((c) => c.name === 'source_note')) {
    db.exec("ALTER TABLE questions ADD COLUMN source_note TEXT NOT NULL DEFAULT '';");
  }

  const getSetting = db.prepare('SELECT value FROM app_settings WHERE key = ?');
  const upsertSetting = db.prepare('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)');

  upsertSetting.run('institution_name', '智能医学学院');
  db.prepare(
    `UPDATE app_settings SET value = '智能医学学院' WHERE key = 'institution_name' AND value = '中医药信息与人工智能学院'`
  ).run();
  upsertSetting.run('lan_port', '18080');
  upsertSetting.run('lan_access_enabled', '1');
  upsertSetting.run('answer_space_lines', '8');
  upsertSetting.run('jwt_secret', crypto.randomBytes(32).toString('hex'));

  const jwtRow = getSetting.get('jwt_secret') as { value: string };
  const jwtSecret = jwtRow.value;

  const userCnt = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (userCnt.cnt === 0) {
    const now = new Date().toISOString();
    const hash = bcrypt.hashSync('Admin@123456', 10);
    db.prepare(
      `INSERT INTO users (username, display_name, password_hash, role, is_active, must_change_password, created_at, updated_at)
       VALUES (?, ?, ?, 'admin', 1, 1, ?, ?)`
    ).run('admin', '系统管理员', hash, now, now);
  }

  seedInitialTextbooks(db);

  return {
    db,
    dbPath,
    uploadsDir,
    jwtSecret,
    close: () => db.close(),
  };
}
