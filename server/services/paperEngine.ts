import type { AppDatabaseContext } from '../db/database.js';
import {
  getThreeYearCutoffISO,
  getUsedQuestionIdsWithin3Years,
} from './chapterService.js';
import { ServiceError } from './questionService.js';
import {
  DIFFICULTIES,
  DIFFICULTY_LABELS,
  QUESTION_TYPES,
  QUESTION_TYPE_LABELS,
  type BucketAvailability,
  type ChoiceOptions,
  type Difficulty,
  type DifficultyRatio,
  type PaperBatchDTO,
  type PaperDetailDTO,
  type PaperGenerateConfig,
  type PaperQuestionItemDTO,
  type PaperQuestionSnapshot,
  type PaperStatus,
  type PaperVariant,
  type QuestionType,
  type SectionPaperConfig,
  type ShortageDetail,
} from '../../shared/types.js';

export function allocateDifficultyCounts(
  total: number,
  ratio: DifficultyRatio
): Record<Difficulty, number> {
  if (!Number.isInteger(total) || total < 0) {
    throw new ServiceError(400, 'INVALID_COUNT', '题目数量必须为非负整数');
  }
  const sum = ratio.easy + ratio.medium + ratio.hard;
  if (
    !Number.isInteger(ratio.easy) ||
    !Number.isInteger(ratio.medium) ||
    !Number.isInteger(ratio.hard) ||
    ratio.easy < 0 ||
    ratio.medium < 0 ||
    ratio.hard < 0 ||
    sum !== 100
  ) {
    throw new ServiceError(400, 'INVALID_RATIO', '简单、适中、困难的难度比例必须为非负整数且总和为 100%');
  }

  if (total === 0) {
    return { easy: 0, medium: 0, hard: 0 };
  }

  const tieOrder: Difficulty[] = ['medium', 'easy', 'hard'];
  const items = tieOrder.map((diff, priority) => {
    const exact = (total * ratio[diff]) / 100;
    const base = Math.floor(exact);
    return {
      diff,
      base,
      remainder: exact - base,
      priority,
    };
  });

  const result: Record<Difficulty, number> = { easy: 0, medium: 0, hard: 0 };
  let allocated = 0;
  for (const it of items) {
    result[it.diff] = it.base;
    allocated += it.base;
  }

  const remaining = total - allocated;
  if (remaining > 0) {
    const sorted = [...items].sort((a, b) => {
      if (Math.abs(b.remainder - a.remainder) > 1e-9) {
        return b.remainder - a.remainder;
      }
      return a.priority - b.priority;
    });
    for (let i = 0; i < remaining; i++) {
      result[sorted[i].diff] += 1;
    }
  }

  return result;
}

interface CandidateRow {
  id: number;
  major_id: number;
  chapter_id: number;
  chapter_code: string;
  chapter_title: string;
  parent_id: number | null;
  parent_code: string | null;
  parent_title: string | null;
  type: QuestionType;
  difficulty: Difficulty;
  stem: string;
  options_json: string | null;
  answer: string;
  analysis: string;
  source_note: string;
}

function shuffleInPlace<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildSnapshotFromCandidate(row: CandidateRow): PaperQuestionSnapshot {
  const selfLabel = row.chapter_code ? `${row.chapter_code} ${row.chapter_title}` : row.chapter_title;
  const parentLabel = row.parent_id
    ? row.parent_code
      ? `${row.parent_code} ${row.parent_title ?? ''}`.trim()
      : (row.parent_title ?? '')
    : null;
  const topChapterId = row.parent_id ?? row.chapter_id;
  const topChapterLabel = parentLabel ?? selfLabel;
  const chapterLabel = parentLabel ? `${parentLabel} / ${selfLabel}` : selfLabel;

  let options: ChoiceOptions | null = null;
  if (row.options_json) {
    try {
      options = JSON.parse(row.options_json) as ChoiceOptions;
    } catch {
      options = null;
    }
  }

  return {
    questionId: row.id,
    majorId: row.major_id,
    chapterId: row.chapter_id,
    chapterLabel,
    topChapterId,
    topChapterLabel,
    type: row.type,
    difficulty: row.difficulty,
    stem: row.stem,
    options,
    answer: row.answer,
    analysis: row.analysis,
    sourceNote: row.source_note ?? '',
  };
}

function resolveEffectiveChapterIds(
  ctx: AppDatabaseContext,
  majorId: number,
  requestedIds: number[],
  allChapters: boolean = true
): number[] {
  if (requestedIds.length > 0) {
    return Array.from(new Set(requestedIds));
  }
  if (!allChapters) {
    return [];
  }
  const rows = ctx.db
    .prepare('SELECT id FROM chapters WHERE major_id = ?')
    .all(majorId) as Array<{ id: number }>;
  return rows.map((r) => r.id);
}

export function getBucketAvailability(
  ctx: AppDatabaseContext,
  majorId: number,
  requestedChapterIds: number[],
  now: Date = new Date(),
  allChapters: boolean = true
): BucketAvailability[] {
  const chapterIds = resolveEffectiveChapterIds(ctx, majorId, requestedChapterIds, allChapters);
  const used3Yr = getUsedQuestionIdsWithin3Years(ctx.db, now);

  const counts = new Map<string, { total: number; available3Yr: number }>();
  for (const t of QUESTION_TYPES) {
    for (const d of DIFFICULTIES) {
      counts.set(`${t}:${d}`, { total: 0, available3Yr: 0 });
    }
  }

  if (chapterIds.length > 0) {
    const placeholders = chapterIds.map(() => '?').join(',');
    const rows = ctx.db
      .prepare(
        `SELECT id, type, difficulty FROM questions
         WHERE major_id = ? AND is_deleted = 0 AND chapter_id IN (${placeholders})`
      )
      .all(majorId, ...chapterIds) as Array<{
      id: number;
      type: QuestionType;
      difficulty: Difficulty;
    }>;

    for (const r of rows) {
      const key = `${r.type}:${r.difficulty}`;
      const bucket = counts.get(key);
      if (bucket) {
        bucket.total += 1;
        if (!used3Yr.has(r.id)) {
          bucket.available3Yr += 1;
        }
      }
    }
  }

  const result: BucketAvailability[] = [];
  for (const t of QUESTION_TYPES) {
    for (const d of DIFFICULTIES) {
      const b = counts.get(`${t}:${d}`)!;
      result.push({
        type: t,
        difficulty: d,
        total: b.total,
        available3Yr: b.available3Yr,
      });
    }
  }
  return result;
}

function pickRoundRobin(
  pool: CandidateRow[],
  count: number,
  rng: () => number
): CandidateRow[] {
  if (count <= 0) return [];
  const byTopChapter = new Map<number, CandidateRow[]>();
  for (const q of pool) {
    const topId = q.parent_id ?? q.chapter_id;
    const list = byTopChapter.get(topId) ?? [];
    list.push(q);
    byTopChapter.set(topId, list);
  }

  const groups = Array.from(byTopChapter.values()).map((list) => shuffleInPlace([...list], rng));
  shuffleInPlace(groups, rng);

  const picked: CandidateRow[] = [];
  let cursor = 0;
  while (picked.length < count && groups.length > 0) {
    const group = groups[cursor];
    const item = group.pop();
    if (item) {
      picked.push(item);
    }
    if (group.length === 0) {
      groups.splice(cursor, 1);
      if (groups.length > 0) {
        cursor = cursor % groups.length;
      }
    } else {
      cursor = (cursor + 1) % groups.length;
    }
  }
  return picked;
}

function validateSectionConfigs(sections: SectionPaperConfig[]): SectionPaperConfig[] {
  const normalized: SectionPaperConfig[] = [];
  for (const sec of sections) {
    if (!QUESTION_TYPES.includes(sec.type)) {
      throw new ServiceError(400, 'INVALID_SECTION', '包含未知题型');
    }
    if (sec.enabled) {
      if (!Number.isInteger(sec.count) || sec.count <= 0) {
        throw new ServiceError(
          400,
          'INVALID_COUNT',
          `${QUESTION_TYPE_LABELS[sec.type]}的抽题数量必须大于 0`
        );
      }
      if (typeof sec.scorePerQuestion !== 'number' || sec.scorePerQuestion <= 0) {
        throw new ServiceError(
          400,
          'INVALID_SCORE',
          `${QUESTION_TYPE_LABELS[sec.type]}的每题分值必须大于 0`
        );
      }
      allocateDifficultyCounts(sec.count, sec.ratio);
    }
    normalized.push(sec);
  }
  const enabledAny = normalized.some((s) => s.enabled && s.count > 0);
  if (!enabledAny) {
    throw new ServiceError(400, 'NO_SECTIONS_ENABLED', '请至少启用一种题型并设置抽题数量');
  }
  return normalized;
}

function loadCandidates(
  ctx: AppDatabaseContext,
  majorId: number,
  chapterIds: number[],
  excludeIds: Set<number>
): CandidateRow[] {
  if (chapterIds.length === 0) return [];
  const placeholders = chapterIds.map(() => '?').join(',');
  const rows = ctx.db
    .prepare(
      `SELECT
        q.id, q.major_id, q.chapter_id,
        c.code AS chapter_code, c.title AS chapter_title, c.parent_id,
        pc.code AS parent_code, pc.title AS parent_title,
        q.type, q.difficulty, q.stem, q.options_json, q.answer, q.analysis, q.source_note
       FROM questions q
       JOIN chapters c ON c.id = q.chapter_id
       LEFT JOIN chapters pc ON pc.id = c.parent_id
       WHERE q.major_id = ? AND q.is_deleted = 0 AND q.chapter_id IN (${placeholders})`
    )
    .all(majorId, ...chapterIds) as unknown as CandidateRow[];

  return rows.filter((r) => !excludeIds.has(r.id));
}

export function generatePaperBatch(
  ctx: AppDatabaseContext,
  userId: number,
  config: PaperGenerateConfig,
  options?: { now?: Date; rng?: () => number }
): PaperBatchDTO {
  const now = options?.now ?? new Date();
  const rng = options?.rng ?? Math.random;

  if (!config.title || !config.title.trim()) {
    throw new ServiceError(400, 'VALIDATION_ERROR', '请填写试卷标题');
  }
  const major = ctx.db.prepare('SELECT id, name FROM majors WHERE id = ?').get(config.majorId) as
    | { id: number; name: string }
    | undefined;
  if (!major) {
    throw new ServiceError(404, 'MAJOR_NOT_FOUND', '所选专业不存在');
  }

  const sectionsA = validateSectionConfigs(config.sectionsA);
  const sectionsB =
    config.mode === 'ab'
      ? validateSectionConfigs(
          config.useSeparateRatioForB && config.sectionsB ? config.sectionsB : sectionsA
        )
      : [];

  const chapterIds = resolveEffectiveChapterIds(
    ctx,
    config.majorId,
    config.chapterIds,
    config.allChapters !== false
  );
  if (chapterIds.length === 0) {
    throw new ServiceError(
      400,
      'NO_CHAPTERS',
      config.allChapters === false ? '请至少勾选一个参与抽题的章节' : '所选专业暂无可用章节'
    );
  }

  const used3Yr = getUsedQuestionIdsWithin3Years(ctx.db, now);
  const candidates = loadCandidates(ctx, config.majorId, chapterIds, used3Yr);

  const pools = new Map<string, CandidateRow[]>();
  for (const t of QUESTION_TYPES) {
    for (const d of DIFFICULTIES) {
      pools.set(`${t}:${d}`, []);
    }
  }
  for (const c of candidates) {
    pools.get(`${c.type}:${c.difficulty}`)?.push(c);
  }

  const reqA = new Map<string, number>();
  const reqB = new Map<string, number>();

  for (const sec of sectionsA) {
    if (!sec.enabled) continue;
    const alloc = allocateDifficultyCounts(sec.count, sec.ratio);
    for (const d of DIFFICULTIES) {
      reqA.set(`${sec.type}:${d}`, (reqA.get(`${sec.type}:${d}`) ?? 0) + alloc[d]);
    }
  }
  for (const sec of sectionsB) {
    if (!sec.enabled) continue;
    const alloc = allocateDifficultyCounts(sec.count, sec.ratio);
    for (const d of DIFFICULTIES) {
      reqB.set(`${sec.type}:${d}`, (reqB.get(`${sec.type}:${d}`) ?? 0) + alloc[d]);
    }
  }

  const shortages: ShortageDetail[] = [];
  for (const t of QUESTION_TYPES) {
    for (const d of DIFFICULTIES) {
      const key = `${t}:${d}`;
      const needA = reqA.get(key) ?? 0;
      const needB = reqB.get(key) ?? 0;
      const requiredTotal = needA + needB;
      if (requiredTotal === 0) continue;
      const available = pools.get(key)?.length ?? 0;
      if (available < requiredTotal) {
        shortages.push({
          type: t,
          difficulty: d,
          requiredA: needA,
          requiredB: needB,
          requiredTotal,
          available,
          shortage: requiredTotal - available,
        });
      }
    }
  }

  if (shortages.length > 0) {
    const summaryText = shortages
      .map(
        (s) =>
          `${QUESTION_TYPE_LABELS[s.type]}-${DIFFICULTY_LABELS[s.difficulty]}需${s.requiredTotal}题（3年内未用仅${s.available}题，缺${s.shortage}题）`
      )
      .join('；');
    throw new ServiceError(409, 'INSUFFICIENT_QUESTIONS', `可用题库不足（已排除3年内已用题）：${summaryText}`, {
      shortages,
    });
  }

  const samplePaper = (
    sections: SectionPaperConfig[]
  ): Array<{ sectionType: QuestionType; score: number; row: CandidateRow }> => {
    const selected: Array<{ sectionType: QuestionType; score: number; row: CandidateRow }> = [];
    for (const t of QUESTION_TYPES) {
      const sec = sections.find((s) => s.type === t && s.enabled);
      if (!sec) continue;
      const alloc = allocateDifficultyCounts(sec.count, sec.ratio);
      const sectionPicked: CandidateRow[] = [];

      for (const d of DIFFICULTIES) {
        const need = alloc[d];
        if (need <= 0) continue;
        const key = `${t}:${d}`;
        const bucket = pools.get(key) ?? [];
        const chosen = pickRoundRobin(bucket, need, rng);
        const chosenIds = new Set(chosen.map((c) => c.id));
        pools.set(
          key,
          bucket.filter((c) => !chosenIds.has(c.id))
        );
        sectionPicked.push(...chosen);
      }

      const diffRank: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2 };
      sectionPicked.sort((a, b) => diffRank[a.difficulty] - diffRank[b.difficulty]);

      for (const row of sectionPicked) {
        selected.push({ sectionType: t, score: sec.scorePerQuestion, row });
      }
    }
    return selected;
  };

  const pickedA = samplePaper(sectionsA);
  const pickedB = config.mode === 'ab' ? samplePaper(sectionsB) : [];

  const computeTotalScore = (
    items: Array<{ score: number }>
  ): number => Number(items.reduce((acc, it) => acc + it.score, 0).toFixed(2));

  const nowISO = now.toISOString();
  const normalizedConfig: PaperGenerateConfig = {
    ...config,
    title: config.title.trim(),
    subtitle: (config.subtitle ?? '').trim(),
    chapterIds,
    sectionsA,
    sectionsB: config.mode === 'ab' ? sectionsB : undefined,
  };

  ctx.db.exec('BEGIN');
  try {
    const batchRes = ctx.db
      .prepare(
        `INSERT INTO paper_batches (major_id, title, mode, config_json, status, created_by, created_at)
         VALUES (?, ?, ?, ?, 'draft', ?, ?)`
      )
      .run(
        config.majorId,
        normalizedConfig.title,
        config.mode,
        JSON.stringify(normalizedConfig),
        userId,
        nowISO
      );
    const batchId = Number(batchRes.lastInsertRowid);

    const insertPaper = ctx.db.prepare(
      `INSERT INTO papers (batch_id, major_id, variant, title, subtitle, total_score, duration_minutes, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?)`
    );
    const insertPQ = ctx.db.prepare(
      `INSERT INTO paper_questions (paper_id, question_id, section_type, question_order, score, snapshot_json, used_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL)`
    );

    const saveVariant = (
      variant: PaperVariant,
      items: Array<{ sectionType: QuestionType; score: number; row: CandidateRow }>
    ) => {
      const pRes = insertPaper.run(
        batchId,
        config.majorId,
        variant,
        normalizedConfig.title,
        normalizedConfig.subtitle ?? '',
        computeTotalScore(items),
        config.durationMinutes || 120,
        nowISO
      );
      const paperId = Number(pRes.lastInsertRowid);
      let order = 1;
      for (const item of items) {
        const snap = buildSnapshotFromCandidate(item.row);
        insertPQ.run(
          paperId,
          item.row.id,
          item.sectionType,
          order++,
          item.score,
          JSON.stringify(snap)
        );
      }
    };

    if (config.mode === 'single') {
      saveVariant('SINGLE', pickedA);
    } else {
      saveVariant('A', pickedA);
      saveVariant('B', pickedB);
    }

    ctx.db.exec('COMMIT');
    return getPaperBatchById(ctx, batchId)!;
  } catch (err) {
    ctx.db.exec('ROLLBACK');
    throw err;
  }
}

export function getPaperBatchById(
  ctx: AppDatabaseContext,
  batchId: number
): PaperBatchDTO | null {
  const batchRow = ctx.db
    .prepare(
      `SELECT pb.*, m.name AS major_name, u.display_name AS created_by_name
       FROM paper_batches pb
       JOIN majors m ON m.id = pb.major_id
       JOIN users u ON u.id = pb.created_by
       WHERE pb.id = ?`
    )
    .get(batchId) as
    | {
        id: number;
        major_id: number;
        major_name: string;
        title: string;
        mode: 'single' | 'ab';
        config_json: string;
        status: PaperStatus;
        created_by: number;
        created_by_name: string;
        created_at: string;
        finalized_at: string | null;
      }
    | undefined;

  if (!batchRow) return null;

  const paperRows = ctx.db
    .prepare('SELECT * FROM papers WHERE batch_id = ? ORDER BY id ASC')
    .all(batchId) as Array<{
    id: number;
    batch_id: number;
    major_id: number;
    variant: PaperVariant;
    title: string;
    subtitle: string;
    total_score: number;
    duration_minutes: number;
    status: PaperStatus;
    created_at: string;
    finalized_at: string | null;
  }>;

  const papers: PaperDetailDTO[] = paperRows.map((p) => {
    const pqRows = ctx.db
      .prepare(
        `SELECT * FROM paper_questions WHERE paper_id = ? ORDER BY question_order ASC, id ASC`
      )
      .all(p.id) as Array<{
      id: number;
      paper_id: number;
      question_id: number;
      section_type: QuestionType;
      question_order: number;
      score: number;
      snapshot_json: string;
      used_at: string | null;
    }>;

    const questions: PaperQuestionItemDTO[] = pqRows.map((pq) => ({
      id: pq.id,
      paperId: pq.paper_id,
      questionId: pq.question_id,
      sectionType: pq.section_type,
      questionOrder: pq.question_order,
      score: pq.score,
      usedAt: pq.used_at,
      snapshot: JSON.parse(pq.snapshot_json) as PaperQuestionSnapshot,
    }));

    return {
      id: p.id,
      batchId: p.batch_id,
      majorId: p.major_id,
      variant: p.variant,
      title: p.title,
      subtitle: p.subtitle,
      totalScore: p.total_score,
      durationMinutes: p.duration_minutes,
      status: p.status,
      createdAt: p.created_at,
      finalizedAt: p.finalized_at,
      questions,
    };
  });

  return {
    id: batchRow.id,
    majorId: batchRow.major_id,
    majorName: batchRow.major_name,
    title: batchRow.title,
    mode: batchRow.mode,
    status: batchRow.status,
    config: JSON.parse(batchRow.config_json) as PaperGenerateConfig,
    createdBy: batchRow.created_by,
    createdByName: batchRow.created_by_name,
    createdAt: batchRow.created_at,
    finalizedAt: batchRow.finalized_at,
    papers,
  };
}

export function listPaperBatches(
  ctx: AppDatabaseContext,
  majorId?: number
): PaperBatchDTO[] {
  const rows =
    majorId !== undefined
      ? (ctx.db
          .prepare('SELECT id FROM paper_batches WHERE major_id = ? ORDER BY id DESC')
          .all(majorId) as Array<{ id: number }>)
      : (ctx.db.prepare('SELECT id FROM paper_batches ORDER BY id DESC').all() as Array<{
          id: number;
        }>);

  return rows
    .map((r) => getPaperBatchById(ctx, r.id))
    .filter((b): b is PaperBatchDTO => b !== null);
}

export function swapDraftPaperQuestion(
  ctx: AppDatabaseContext,
  paperQuestionId: number,
  options?: { now?: Date; rng?: () => number }
): PaperBatchDTO {
  const now = options?.now ?? new Date();
  const rng = options?.rng ?? Math.random;

  const pqRow = ctx.db
    .prepare(
      `SELECT pq.id, pq.paper_id, pq.question_id, pq.section_type, pq.snapshot_json,
              p.batch_id, p.major_id, p.status, pb.config_json
       FROM paper_questions pq
       JOIN papers p ON p.id = pq.paper_id
       JOIN paper_batches pb ON pb.id = p.batch_id
       WHERE pq.id = ?`
    )
    .get(paperQuestionId) as
    | {
        id: number;
        paper_id: number;
        question_id: number;
        section_type: QuestionType;
        snapshot_json: string;
        batch_id: number;
        major_id: number;
        status: PaperStatus;
        config_json: string;
      }
    | undefined;

  if (!pqRow) {
    throw new ServiceError(404, 'PAPER_QUESTION_NOT_FOUND', '未找到该试卷题目');
  }
  if (pqRow.status !== 'draft') {
    throw new ServiceError(409, 'PAPER_FINALIZED', '已定稿归档的试卷不能再换题');
  }

  const currentSnap = JSON.parse(pqRow.snapshot_json) as PaperQuestionSnapshot;
  const config = JSON.parse(pqRow.config_json) as PaperGenerateConfig;
  const chapterIds = resolveEffectiveChapterIds(ctx, pqRow.major_id, config.chapterIds);

  const forbidden = getUsedQuestionIdsWithin3Years(ctx.db, now);
  const batchQRows = ctx.db
    .prepare(
      `SELECT pq.question_id
       FROM paper_questions pq
       JOIN papers p ON p.id = pq.paper_id
       WHERE p.batch_id = ?`
    )
    .all(pqRow.batch_id) as Array<{ question_id: number }>;
  for (const r of batchQRows) {
    forbidden.add(r.question_id);
  }

  const candidates = loadCandidates(ctx, pqRow.major_id, chapterIds, forbidden).filter(
    (c) => c.type === pqRow.section_type && c.difficulty === currentSnap.difficulty
  );

  if (candidates.length === 0) {
    throw new ServiceError(
      409,
      'NO_REPLACEMENT_AVAILABLE',
      '该题型与难度下暂无更多符合 3 年不重复条件的备选题'
    );
  }

  const picked = candidates[Math.floor(rng() * candidates.length)];
  const newSnap = buildSnapshotFromCandidate(picked);

  ctx.db
    .prepare('UPDATE paper_questions SET question_id = ?, snapshot_json = ? WHERE id = ?')
    .run(picked.id, JSON.stringify(newSnap), paperQuestionId);

  return getPaperBatchById(ctx, pqRow.batch_id)!;
}

export function finalizePaperBatch(
  ctx: AppDatabaseContext,
  batchId: number,
  now: Date = new Date()
): PaperBatchDTO {
  const cutoffISO = getThreeYearCutoffISO(now);
  const nowISO = now.toISOString();

  ctx.db.exec('BEGIN');
  try {
    const batch = ctx.db
      .prepare('SELECT id, status FROM paper_batches WHERE id = ?')
      .get(batchId) as { id: number; status: PaperStatus } | undefined;

    if (!batch) {
      throw new ServiceError(404, 'BATCH_NOT_FOUND', '试卷批次不存在');
    }
    if (batch.status === 'finalized') {
      throw new ServiceError(409, 'ALREADY_FINALIZED', '该批次试卷已定稿归档');
    }

    const pqRows = ctx.db
      .prepare(
        `SELECT pq.id, pq.question_id, pq.paper_id
         FROM paper_questions pq
         JOIN papers p ON p.id = pq.paper_id
         WHERE p.batch_id = ?`
      )
      .all(batchId) as Array<{ id: number; question_id: number; paper_id: number }>;

    if (pqRows.length === 0) {
      throw new ServiceError(400, 'EMPTY_BATCH', '空试卷无法定稿');
    }

    const seen = new Set<number>();
    const checkUsedStmt = ctx.db.prepare(
      `SELECT COUNT(*) as cnt
       FROM paper_questions pq
       JOIN papers p ON p.id = pq.paper_id
       WHERE pq.question_id = ? AND p.status = 'finalized' AND pq.used_at >= ?`
    );

    const fetchCandidateStmt = ctx.db.prepare(
      `SELECT
        q.id, q.major_id, q.chapter_id,
        c.code AS chapter_code, c.title AS chapter_title, c.parent_id,
        pc.code AS parent_code, pc.title AS parent_title,
        q.type, q.difficulty, q.stem, q.options_json, q.answer, q.analysis, q.source_note
       FROM questions q
       JOIN chapters c ON c.id = q.chapter_id
       LEFT JOIN chapters pc ON pc.id = c.parent_id
       WHERE q.id = ? AND q.is_deleted = 0`
    );
    const updatePQStmt = ctx.db.prepare(
      'UPDATE paper_questions SET snapshot_json = ?, used_at = ? WHERE id = ?'
    );

    for (const row of pqRows) {
      if (seen.has(row.question_id)) {
        throw new ServiceError(409, 'DUPLICATE_IN_BATCH', '同一批次（含 AB 卷）中存在重复题目');
      }
      seen.add(row.question_id);

      const used = checkUsedStmt.get(row.question_id, cutoffISO) as { cnt: number };
      if (used.cnt > 0) {
        throw new ServiceError(
          409,
          'QUESTION_USED_WITHIN_3_YEARS',
          `题目 #${row.question_id} 已在其他已归档试卷中近 3 年内使用过，请先更换该题后再定稿`
        );
      }

      const fresh = fetchCandidateStmt.get(row.question_id) as CandidateRow | undefined;
      if (!fresh) {
        throw new ServiceError(
          409,
          'QUESTION_DELETED',
          `题目 #${row.question_id} 已被删除，请先更换该题后再定稿`
        );
      }
      const freshSnap = buildSnapshotFromCandidate(fresh);
      updatePQStmt.run(JSON.stringify(freshSnap), nowISO, row.id);
    }

    ctx.db
      .prepare(`UPDATE papers SET status = 'finalized', finalized_at = ? WHERE batch_id = ?`)
      .run(nowISO, batchId);
    ctx.db
      .prepare(`UPDATE paper_batches SET status = 'finalized', finalized_at = ? WHERE id = ?`)
      .run(nowISO, batchId);

    ctx.db.exec('COMMIT');
    return getPaperBatchById(ctx, batchId)!;
  } catch (err) {
    ctx.db.exec('ROLLBACK');
    throw err;
  }
}

export function deleteDraftBatch(ctx: AppDatabaseContext, batchId: number): void {
  const batch = ctx.db
    .prepare('SELECT id, status FROM paper_batches WHERE id = ?')
    .get(batchId) as { id: number; status: PaperStatus } | undefined;
  if (!batch) {
    throw new ServiceError(404, 'BATCH_NOT_FOUND', '试卷批次不存在');
  }
  if (batch.status === 'finalized') {
    throw new ServiceError(409, 'CANNOT_DELETE_FINALIZED', '已归档试卷涉及 3 年防重记录，不允许删除');
  }
  ctx.db.prepare('DELETE FROM paper_batches WHERE id = ?').run(batchId);
}
