import type { AppDatabaseContext } from '../db/database.js';
import { getTeacherAllowedChapterIds } from '../auth/middleware.js';
import { getThreeYearCutoffISO } from './chapterService.js';
import type {
  ChoiceOptions,
  Difficulty,
  DuplicateCheckResult,
  DuplicateMatchDTO,
  QuestionDTO,
  QuestionInput,
  QuestionType,
  UserDTO,
} from '../../shared/types.js';

export function normalizeStemForCompare(stem: string): string {
  return (stem ?? '')
    .replace(/!\[[^\]]*\]\(\/api\/assets\/[a-zA-Z0-9_-]+\)/g, '')
    .replace(/[\s，。！？、；：""''（）()【】\[\],.!?;:\-_~·《》<>]+/g, '')
    .toLowerCase();
}

export function computeStemSimilarity(aNorm: string, bNorm: string): number {
  if (!aNorm || !bNorm) return 0;
  if (aNorm === bNorm) return 1;
  if (aNorm.length < 2 || bNorm.length < 2) return 0;
  const bigrams = new Map<string, number>();
  for (let i = 0; i < aNorm.length - 1; i++) {
    const bg = aNorm.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) ?? 0) + 1);
  }
  let intersection = 0;
  for (let i = 0; i < bNorm.length - 1; i++) {
    const bg = bNorm.slice(i, i + 2);
    const cnt = bigrams.get(bg) ?? 0;
    if (cnt > 0) {
      intersection += 1;
      bigrams.set(bg, cnt - 1);
    }
  }
  return (2 * intersection) / (aNorm.length - 1 + (bNorm.length - 1));
}

export class ServiceError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface QuestionJoinedRow {
  id: number;
  major_id: number;
  major_name: string;
  chapter_id: number;
  chapter_code: string;
  chapter_title: string;
  parent_code: string | null;
  parent_title: string | null;
  type: QuestionType;
  difficulty: Difficulty;
  stem: string;
  options_json: string | null;
  answer: string;
  analysis: string;
  source_note: string;
  created_by: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
  finalized_use_count: number;
}

export function normalizeAndValidateQuestionInput(input: QuestionInput): {
  chapterId: number;
  type: QuestionType;
  difficulty: Difficulty;
  stem: string;
  options: ChoiceOptions | null;
  answer: string;
  analysis: string;
  sourceNote: string;
} {
  const stem = (input.stem ?? '').trim();
  const analysis = (input.analysis ?? '').trim();
  const sourceNote = (input.sourceNote ?? '').trim().slice(0, 200);
  const rawAnswer = (input.answer ?? '').trim();

  if (!Number.isInteger(input.chapterId) || input.chapterId <= 0) {
    throw new ServiceError(400, 'VALIDATION_ERROR', '请选择有效的所属章节');
  }
  if (!['choice', 'short_answer', 'practical'].includes(input.type)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', '无效的题型');
  }
  if (!['easy', 'medium', 'hard'].includes(input.difficulty)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', '无效的难度等级');
  }
  if (!stem) {
    throw new ServiceError(400, 'VALIDATION_ERROR', '题干不能为空');
  }

  if (input.type === 'choice') {
    const opts = input.options;
    const A = (opts?.A ?? '').trim();
    const B = (opts?.B ?? '').trim();
    const C = (opts?.C ?? '').trim();
    const D = (opts?.D ?? '').trim();
    if (!A || !B || !C || !D) {
      throw new ServiceError(400, 'VALIDATION_ERROR', '选择题必须填写完整的 A、B、C、D 四个选项');
    }
    const upperAns = rawAnswer.toUpperCase();
    if (!['A', 'B', 'C', 'D'].includes(upperAns)) {
      throw new ServiceError(400, 'VALIDATION_ERROR', '选择题参考答案必须为 A、B、C 或 D');
    }
    return {
      chapterId: input.chapterId,
      type: input.type,
      difficulty: input.difficulty,
      stem,
      options: { A, B, C, D },
      answer: upperAns,
      analysis,
      sourceNote,
    };
  }

  if (!rawAnswer) {
    throw new ServiceError(400, 'VALIDATION_ERROR', '参考答案不能为空');
  }

  return {
    chapterId: input.chapterId,
    type: input.type,
    difficulty: input.difficulty,
    stem,
    options: null,
    answer: rawAnswer,
    analysis,
    sourceNote,
  };
}

function mapQuestionRow(row: QuestionJoinedRow, cutoffISO: string): QuestionDTO {
  let options: ChoiceOptions | null = null;
  if (row.options_json) {
    try {
      options = JSON.parse(row.options_json) as ChoiceOptions;
    } catch {
      options = null;
    }
  }
  return {
    id: row.id,
    majorId: row.major_id,
    majorName: row.major_name,
    chapterId: row.chapter_id,
    chapterCode: row.chapter_code,
    chapterTitle: row.chapter_title,
    parentChapterCode: row.parent_code,
    parentChapterTitle: row.parent_title,
    type: row.type,
    difficulty: row.difficulty,
    stem: row.stem,
    options,
    answer: row.answer,
    analysis: row.analysis,
    sourceNote: row.source_note ?? '',
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    isLocked: row.finalized_use_count > 0,
    lastUsedAt: row.last_used_at,
    isUsedWithin3Years: Boolean(row.last_used_at && row.last_used_at >= cutoffISO),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface ListQuestionsFilter {
  majorId?: number;
  chapterId?: number;
  includeChildSections?: boolean;
  type?: QuestionType;
  difficulty?: Difficulty;
  createdBy?: number;
  keyword?: string;
  usageStatus?: 'all' | 'available3yr' | 'used3yr';
}

export function listQuestionsForUser(
  ctx: AppDatabaseContext,
  user: UserDTO,
  filter: ListQuestionsFilter,
  now: Date = new Date()
): QuestionDTO[] {
  const cutoffISO = getThreeYearCutoffISO(now);
  const conditions: string[] = ['q.is_deleted = 0'];
  const params: Array<string | number> = [];

  if (user.role === 'teacher') {
    conditions.push('q.created_by = ?');
    params.push(user.id);
  } else if (filter.createdBy !== undefined) {
    conditions.push('q.created_by = ?');
    params.push(filter.createdBy);
  }

  if (filter.majorId !== undefined) {
    conditions.push('q.major_id = ?');
    params.push(filter.majorId);
  }

  if (filter.chapterId !== undefined) {
    if (filter.includeChildSections !== false) {
      const childRows = ctx.db
        .prepare('SELECT id FROM chapters WHERE id = ? OR parent_id = ?')
        .all(filter.chapterId, filter.chapterId) as Array<{ id: number }>;
      const ids = childRows.map((r) => r.id);
      if (ids.length === 0) {
        return [];
      }
      conditions.push(`q.chapter_id IN (${ids.map(() => '?').join(',')})`);
      params.push(...ids);
    } else {
      conditions.push('q.chapter_id = ?');
      params.push(filter.chapterId);
    }
  }

  if (filter.type) {
    conditions.push('q.type = ?');
    params.push(filter.type);
  }

  if (filter.difficulty) {
    conditions.push('q.difficulty = ?');
    params.push(filter.difficulty);
  }

  if (filter.keyword && filter.keyword.trim()) {
    conditions.push('(q.stem LIKE ? OR q.answer LIKE ? OR q.source_note LIKE ?)');
    const kw = `%${filter.keyword.trim()}%`;
    params.push(kw, kw, kw);
  }

  const sql = `
    SELECT
      q.id, q.major_id, m.name AS major_name,
      q.chapter_id, c.code AS chapter_code, c.title AS chapter_title,
      pc.code AS parent_code, pc.title AS parent_title,
      q.type, q.difficulty, q.stem, q.options_json, q.answer, q.analysis, q.source_note,
      q.created_by, u.display_name AS created_by_name,
      q.created_at, q.updated_at,
      (
        SELECT MAX(pq.used_at)
        FROM paper_questions pq
        JOIN papers p ON p.id = pq.paper_id
        WHERE pq.question_id = q.id AND p.status = 'finalized' AND pq.used_at IS NOT NULL
      ) AS last_used_at,
      (
        SELECT COUNT(*)
        FROM paper_questions pq
        JOIN papers p ON p.id = pq.paper_id
        WHERE pq.question_id = q.id AND p.status = 'finalized'
      ) AS finalized_use_count
    FROM questions q
    JOIN majors m ON m.id = q.major_id
    JOIN chapters c ON c.id = q.chapter_id
    LEFT JOIN chapters pc ON pc.id = c.parent_id
    JOIN users u ON u.id = q.created_by
    WHERE ${conditions.join(' AND ')}
    ORDER BY q.id DESC
  `;

  const rows = ctx.db.prepare(sql).all(...params) as unknown as QuestionJoinedRow[];
  let items = rows.map((r) => mapQuestionRow(r, cutoffISO));

  if (filter.usageStatus === 'available3yr') {
    items = items.filter((q) => !q.isUsedWithin3Years);
  } else if (filter.usageStatus === 'used3yr') {
    items = items.filter((q) => q.isUsedWithin3Years);
  }

  return items;
}

export function getQuestionByIdForUser(
  ctx: AppDatabaseContext,
  user: UserDTO,
  questionId: number,
  now: Date = new Date()
): QuestionDTO {
  const cutoffISO = getThreeYearCutoffISO(now);
  const row = ctx.db
    .prepare(
      `SELECT
        q.id, q.major_id, m.name AS major_name,
        q.chapter_id, c.code AS chapter_code, c.title AS chapter_title,
        pc.code AS parent_code, pc.title AS parent_title,
        q.type, q.difficulty, q.stem, q.options_json, q.answer, q.analysis, q.source_note,
        q.created_by, u.display_name AS created_by_name,
        q.created_at, q.updated_at,
        (
          SELECT MAX(pq.used_at)
          FROM paper_questions pq
          JOIN papers p ON p.id = pq.paper_id
          WHERE pq.question_id = q.id AND p.status = 'finalized' AND pq.used_at IS NOT NULL
        ) AS last_used_at,
        (
          SELECT COUNT(*)
          FROM paper_questions pq
          JOIN papers p ON p.id = pq.paper_id
          WHERE pq.question_id = q.id AND p.status = 'finalized'
        ) AS finalized_use_count
      FROM questions q
      JOIN majors m ON m.id = q.major_id
      JOIN chapters c ON c.id = q.chapter_id
      LEFT JOIN chapters pc ON pc.id = c.parent_id
      JOIN users u ON u.id = q.created_by
      WHERE q.id = ? AND q.is_deleted = 0`
    )
    .get(questionId) as QuestionJoinedRow | undefined;

  if (!row) {
    throw new ServiceError(404, 'QUESTION_NOT_FOUND', '题目不存在');
  }
  if (user.role === 'teacher' && row.created_by !== user.id) {
    throw new ServiceError(403, 'FORBIDDEN', '无权查看其他教师上传的题目');
  }
  return mapQuestionRow(row, cutoffISO);
}

export function createQuestionForUser(
  ctx: AppDatabaseContext,
  user: UserDTO,
  input: QuestionInput
): QuestionDTO {
  const clean = normalizeAndValidateQuestionInput(input);
  const chapter = ctx.db
    .prepare('SELECT id, major_id FROM chapters WHERE id = ?')
    .get(clean.chapterId) as { id: number; major_id: number } | undefined;

  if (!chapter) {
    throw new ServiceError(404, 'CHAPTER_NOT_FOUND', '所选章节不存在');
  }

  if (user.role === 'teacher') {
    const allowed = getTeacherAllowedChapterIds(ctx, user.id);
    if (!allowed.has(chapter.id)) {
      throw new ServiceError(403, 'CHAPTER_NOT_AUTHORIZED', '您没有权限向该章节录入题目');
    }
  }

  const now = new Date().toISOString();
  const result = ctx.db
    .prepare(
      `INSERT INTO questions (major_id, chapter_id, type, difficulty, stem, options_json, answer, analysis, source_note, created_by, is_deleted, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    )
    .run(
      chapter.major_id,
      chapter.id,
      clean.type,
      clean.difficulty,
      clean.stem,
      clean.options ? JSON.stringify(clean.options) : null,
      clean.answer,
      clean.analysis,
      clean.sourceNote,
      user.id,
      now,
      now
    );

  return getQuestionByIdForUser(ctx, user, Number(result.lastInsertRowid));
}

export function updateQuestionForUser(
  ctx: AppDatabaseContext,
  user: UserDTO,
  questionId: number,
  input: QuestionInput
): QuestionDTO {
  const existing = ctx.db
    .prepare('SELECT id, created_by FROM questions WHERE id = ? AND is_deleted = 0')
    .get(questionId) as { id: number; created_by: number } | undefined;

  if (!existing) {
    throw new ServiceError(404, 'QUESTION_NOT_FOUND', '题目不存在');
  }

  if (user.role === 'teacher') {
    if (existing.created_by !== user.id) {
      throw new ServiceError(403, 'FORBIDDEN', '无权修改其他教师上传的题目');
    }
    const usedCnt = ctx.db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM paper_questions pq
         JOIN papers p ON p.id = pq.paper_id
         WHERE pq.question_id = ? AND p.status = 'finalized'`
      )
      .get(questionId) as { cnt: number };
    if (usedCnt.cnt > 0) {
      throw new ServiceError(409, 'QUESTION_LOCKED', '该题目已被正式归档试卷采用，已锁定无法修改');
    }
  }

  const clean = normalizeAndValidateQuestionInput(input);
  const chapter = ctx.db
    .prepare('SELECT id, major_id FROM chapters WHERE id = ?')
    .get(clean.chapterId) as { id: number; major_id: number } | undefined;

  if (!chapter) {
    throw new ServiceError(404, 'CHAPTER_NOT_FOUND', '所选章节不存在');
  }

  if (user.role === 'teacher') {
    const allowed = getTeacherAllowedChapterIds(ctx, user.id);
    if (!allowed.has(chapter.id)) {
      throw new ServiceError(403, 'CHAPTER_NOT_AUTHORIZED', '您没有权限将题目移动至未授权章节');
    }
  }

  const now = new Date().toISOString();
  ctx.db
    .prepare(
      `UPDATE questions
       SET major_id = ?, chapter_id = ?, type = ?, difficulty = ?, stem = ?, options_json = ?, answer = ?, analysis = ?, source_note = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      chapter.major_id,
      chapter.id,
      clean.type,
      clean.difficulty,
      clean.stem,
      clean.options ? JSON.stringify(clean.options) : null,
      clean.answer,
      clean.analysis,
      clean.sourceNote,
      now,
      questionId
    );

  return getQuestionByIdForUser(ctx, user, questionId);
}

export function deleteQuestionForUser(
  ctx: AppDatabaseContext,
  user: UserDTO,
  questionId: number
): void {
  const existing = ctx.db
    .prepare('SELECT id, created_by FROM questions WHERE id = ? AND is_deleted = 0')
    .get(questionId) as { id: number; created_by: number } | undefined;

  if (!existing) {
    throw new ServiceError(404, 'QUESTION_NOT_FOUND', '题目不存在');
  }

  if (user.role === 'teacher') {
    if (existing.created_by !== user.id) {
      throw new ServiceError(403, 'FORBIDDEN', '无权删除其他教师上传的题目');
    }
    const usedCnt = ctx.db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM paper_questions pq
         JOIN papers p ON p.id = pq.paper_id
         WHERE pq.question_id = ? AND p.status = 'finalized'`
      )
      .get(questionId) as { cnt: number };
    if (usedCnt.cnt > 0) {
      throw new ServiceError(409, 'QUESTION_LOCKED', '该题目已被正式归档试卷采用，已锁定无法删除');
    }
  }

  const now = new Date().toISOString();
  ctx.db
    .prepare('UPDATE questions SET is_deleted = 1, updated_at = ? WHERE id = ?')
    .run(now, questionId);
}

export function checkDuplicateQuestionsForUser(
  ctx: AppDatabaseContext,
  user: UserDTO,
  input: {
    chapterId: number;
    stem: string;
    excludeQuestionId?: number;
  }
): DuplicateCheckResult {
  const normInput = normalizeStemForCompare(input.stem ?? '');
  if (!normInput || !Number.isInteger(input.chapterId) || input.chapterId <= 0) {
    return { hasDuplicate: false, exactCount: 0, similarCount: 0, matches: [] };
  }

  const chapter = ctx.db
    .prepare('SELECT id, major_id FROM chapters WHERE id = ?')
    .get(input.chapterId) as { id: number; major_id: number } | undefined;
  if (!chapter) {
    return { hasDuplicate: false, exactCount: 0, similarCount: 0, matches: [] };
  }

  if (user.role === 'teacher') {
    const allowed = getTeacherAllowedChapterIds(ctx, user.id);
    if (!allowed.has(chapter.id)) {
      return { hasDuplicate: false, exactCount: 0, similarCount: 0, matches: [] };
    }
  }

  const rows = ctx.db
    .prepare(
      `SELECT
        q.id, q.chapter_id, q.stem, q.source_note, q.created_by,
        c.code AS chapter_code, c.title AS chapter_title,
        pc.code AS parent_code, pc.title AS parent_title
       FROM questions q
       JOIN chapters c ON c.id = q.chapter_id
       LEFT JOIN chapters pc ON pc.id = c.parent_id
       WHERE q.major_id = ? AND q.is_deleted = 0`
    )
    .all(chapter.major_id) as unknown as Array<{
    id: number;
    chapter_id: number;
    stem: string;
    source_note: string;
    created_by: number;
    chapter_code: string;
    chapter_title: string;
    parent_code: string | null;
    parent_title: string | null;
  }>;

  const matches: DuplicateMatchDTO[] = [];
  for (const r of rows) {
    if (input.excludeQuestionId && r.id === input.excludeQuestionId) continue;
    const normExisting = normalizeStemForCompare(r.stem);
    if (!normExisting) continue;
    const sim = computeStemSimilarity(normInput, normExisting);
    const isExact = sim >= 0.999;
    const isSimilar = !isExact && normInput.length >= 6 && normExisting.length >= 6 && sim >= 0.75;
    if (!isExact && !isSimilar) continue;

    const selfLabel = `${r.chapter_code} ${r.chapter_title}`.trim();
    const parentLabel = r.parent_title ? `${r.parent_code ?? ''} ${r.parent_title}`.trim() : '';
    const chapterLabel = parentLabel ? `${parentLabel} / ${selfLabel}` : selfLabel;
    const isOwn = r.created_by === user.id;
    const canSeeText = user.role === 'admin' || isOwn;
    const rawPreview = r.stem.replace(/\s+/g, ' ').trim();
    const stemPreview = canSeeText
      ? rawPreview.length > 80
        ? `${rawPreview.slice(0, 80)}...`
        : rawPreview
      : '（由其他教师录入，因权限隔离隐藏具体内容）';

    matches.push({
      id: r.id,
      similarity: Math.round(sim * 100),
      matchType: isExact ? 'exact' : 'similar',
      sameChapter: r.chapter_id === chapter.id,
      isOwn,
      chapterLabel,
      stemPreview,
      sourceNote: canSeeText ? (r.source_note ?? '') : '',
    });
  }

  matches.sort((a, b) => {
    if (b.similarity !== a.similarity) return b.similarity - a.similarity;
    if (a.sameChapter !== b.sameChapter) return a.sameChapter ? -1 : 1;
    return b.id - a.id;
  });

  const exactCount = matches.filter((m) => m.matchType === 'exact').length;
  const similarCount = matches.filter((m) => m.matchType === 'similar').length;

  return {
    hasDuplicate: matches.length > 0,
    exactCount,
    similarCount,
    matches: matches.slice(0, 5),
  };
}
