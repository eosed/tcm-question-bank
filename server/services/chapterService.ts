import type { DatabaseSync } from 'node:sqlite';
import type {
  ChapterCoverageNode,
  ChapterNode,
  Difficulty,
  MajorCoverageSummary,
  MajorDTO,
  MajorWithChapters,
  QuestionType,
  UserDTO,
} from '../../shared/types.js';

interface MajorRow {
  id: number;
  name: string;
  textbook_title: string;
  textbook_meta: string;
  sort_order: number;
  created_at: string;
}

interface ChapterRow {
  id: number;
  major_id: number;
  parent_id: number | null;
  code: string;
  title: string;
  sort_order: number;
  created_at: string;
}

export function subtractYears(baseDate: Date, years: number): Date {
  const d = new Date(baseDate.getTime());
  const targetYear = d.getUTCFullYear() - years;
  const origMonth = d.getUTCMonth();
  d.setUTCFullYear(targetYear);
  if (d.getUTCMonth() !== origMonth) {
    d.setUTCDate(0);
  }
  return d;
}

export function getThreeYearCutoffISO(now: Date = new Date()): string {
  return subtractYears(now, 3).toISOString();
}

export function mapMajorRow(row: MajorRow): MajorDTO {
  return {
    id: row.id,
    name: row.name,
    textbookTitle: row.textbook_title,
    textbookMeta: row.textbook_meta,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

export function getUsedQuestionIdsWithin3Years(db: DatabaseSync, now: Date = new Date()): Set<number> {
  const cutoff = getThreeYearCutoffISO(now);
  const rows = db
    .prepare(
      `SELECT DISTINCT pq.question_id
       FROM paper_questions pq
       JOIN papers p ON p.id = pq.paper_id
       WHERE p.status = 'finalized' AND pq.used_at IS NOT NULL AND pq.used_at >= ?`
    )
    .all(cutoff) as Array<{ question_id: number }>;
  return new Set(rows.map((r) => r.question_id));
}

export function getMajorsWithChaptersForUser(
  db: DatabaseSync,
  user: UserDTO
): MajorWithChapters[] {
  const majors = (
    db.prepare('SELECT * FROM majors ORDER BY sort_order ASC, id ASC').all() as unknown as MajorRow[]
  ).map(mapMajorRow);

  const allChapters = db
    .prepare('SELECT * FROM chapters ORDER BY sort_order ASC, id ASC')
    .all() as unknown as ChapterRow[];

  let allowedSet: Set<number> | null = null;
  if (user.role === 'teacher') {
    const permRows = db
      .prepare('SELECT chapter_id FROM teacher_chapter_permissions WHERE teacher_id = ?')
      .all(user.id) as Array<{ chapter_id: number }>;
    allowedSet = new Set(permRows.map((r) => r.chapter_id));
  }

  const chaptersByMajor = new Map<number, ChapterRow[]>();
  for (const ch of allChapters) {
    const list = chaptersByMajor.get(ch.major_id) ?? [];
    list.push(ch);
    chaptersByMajor.set(ch.major_id, list);
  }

  const result: MajorWithChapters[] = [];

  for (const major of majors) {
    const rows = chaptersByMajor.get(major.id) ?? [];
    const topRows = rows.filter((r) => r.parent_id === null);
    const childrenByParent = new Map<number, ChapterRow[]>();

    for (const r of rows) {
      if (r.parent_id !== null) {
        const list = childrenByParent.get(r.parent_id) ?? [];
        list.push(r);
        childrenByParent.set(r.parent_id, list);
      }
    }

    const chapterNodes: ChapterNode[] = [];
    for (const top of topRows) {
      const childRows = childrenByParent.get(top.id) ?? [];
      if (allowedSet === null) {
        chapterNodes.push({
          id: top.id,
          majorId: top.major_id,
          parentId: null,
          code: top.code,
          title: top.title,
          sortOrder: top.sort_order,
          canSubmit: true,
          children: childRows.map((c) => ({
            id: c.id,
            majorId: c.major_id,
            parentId: c.parent_id,
            code: c.code,
            title: c.title,
            sortOrder: c.sort_order,
            canSubmit: true,
            children: [],
          })),
        });
      } else {
        const allowedChildren = childRows.filter((c) => allowedSet!.has(c.id));
        const topAllowed = allowedSet.has(top.id);
        if (topAllowed || allowedChildren.length > 0) {
          chapterNodes.push({
            id: top.id,
            majorId: top.major_id,
            parentId: null,
            code: top.code,
            title: top.title,
            sortOrder: top.sort_order,
            canSubmit: topAllowed,
            children: allowedChildren.map((c) => ({
              id: c.id,
              majorId: c.major_id,
              parentId: c.parent_id,
              code: c.code,
              title: c.title,
              sortOrder: c.sort_order,
              canSubmit: true,
              children: [],
            })),
          });
        }
      }
    }

    if (allowedSet === null || chapterNodes.length > 0) {
      result.push({
        ...major,
        chapters: chapterNodes,
      });
    }
  }

  return result;
}

function emptyTypeCounts(): Record<QuestionType, number> {
  return { choice: 0, short_answer: 0, practical: 0 };
}

function emptyDifficultyCounts(): Record<Difficulty, number> {
  return { easy: 0, medium: 0, hard: 0 };
}

export function getMajorCoverageSummary(
  db: DatabaseSync,
  majorId: number,
  now: Date = new Date()
): MajorCoverageSummary | null {
  const majorRow = db.prepare('SELECT * FROM majors WHERE id = ?').get(majorId) as
    | MajorRow
    | undefined;
  if (!majorRow) return null;

  const chapterRows = db
    .prepare('SELECT * FROM chapters WHERE major_id = ? ORDER BY sort_order ASC, id ASC')
    .all(majorId) as unknown as ChapterRow[];

  const questions = db
    .prepare(
      `SELECT id, chapter_id, type, difficulty
       FROM questions
       WHERE major_id = ? AND is_deleted = 0`
    )
    .all(majorId) as Array<{
    id: number;
    chapter_id: number;
    type: QuestionType;
    difficulty: Difficulty;
  }>;

  const used3Yr = getUsedQuestionIdsWithin3Years(db, now);

  interface BucketStats {
    directCount: number;
    available3Yr: number;
    byType: Record<QuestionType, number>;
    byDifficulty: Record<Difficulty, number>;
  }

  const statsByChapter = new Map<number, BucketStats>();
  const ensureBucket = (chapterId: number): BucketStats => {
    let b = statsByChapter.get(chapterId);
    if (!b) {
      b = {
        directCount: 0,
        available3Yr: 0,
        byType: emptyTypeCounts(),
        byDifficulty: emptyDifficultyCounts(),
      };
      statsByChapter.set(chapterId, b);
    }
    return b;
  };

  const majorByType = emptyTypeCounts();
  const majorByDifficulty = emptyDifficultyCounts();
  let majorAvailable3Yr = 0;

  for (const q of questions) {
    const b = ensureBucket(q.chapter_id);
    b.directCount += 1;
    b.byType[q.type] += 1;
    b.byDifficulty[q.difficulty] += 1;

    majorByType[q.type] += 1;
    majorByDifficulty[q.difficulty] += 1;

    if (!used3Yr.has(q.id)) {
      b.available3Yr += 1;
      majorAvailable3Yr += 1;
    }
  }

  const topRows = chapterRows.filter((c) => c.parent_id === null);
  const sectionsByParent = new Map<number, ChapterRow[]>();
  for (const c of chapterRows) {
    if (c.parent_id !== null) {
      const list = sectionsByParent.get(c.parent_id) ?? [];
      list.push(c);
      sectionsByParent.set(c.parent_id, list);
    }
  }

  let coveredTopChapters = 0;
  let totalSections = 0;
  let coveredSections = 0;

  const chapters: ChapterCoverageNode[] = topRows.map((top) => {
    const direct = statsByChapter.get(top.id) ?? {
      directCount: 0,
      available3Yr: 0,
      byType: emptyTypeCounts(),
      byDifficulty: emptyDifficultyCounts(),
    };
    const secRows = sectionsByParent.get(top.id) ?? [];
    totalSections += secRows.length;

    const children: ChapterCoverageNode[] = secRows.map((sec) => {
      const sb = statsByChapter.get(sec.id) ?? {
        directCount: 0,
        available3Yr: 0,
        byType: emptyTypeCounts(),
        byDifficulty: emptyDifficultyCounts(),
      };
      const secCovered = sb.directCount > 0;
      if (secCovered) coveredSections += 1;
      return {
        id: sec.id,
        majorId: sec.major_id,
        parentId: sec.parent_id,
        code: sec.code,
        title: sec.title,
        sortOrder: sec.sort_order,
        totalCount: sb.directCount,
        directCount: sb.directCount,
        available3YrCount: sb.available3Yr,
        covered: secCovered,
        byType: { ...sb.byType },
        byDifficulty: { ...sb.byDifficulty },
        children: [],
      };
    });

    const rolledType = { ...direct.byType };
    const rolledDiff = { ...direct.byDifficulty };
    let rolledTotal = direct.directCount;
    let rolledAvail = direct.available3Yr;

    for (const ch of children) {
      rolledTotal += ch.totalCount;
      rolledAvail += ch.available3YrCount;
      rolledType.choice += ch.byType.choice;
      rolledType.short_answer += ch.byType.short_answer;
      rolledType.practical += ch.byType.practical;
      rolledDiff.easy += ch.byDifficulty.easy;
      rolledDiff.medium += ch.byDifficulty.medium;
      rolledDiff.hard += ch.byDifficulty.hard;
    }

    const topCovered = rolledTotal > 0;
    if (topCovered) coveredTopChapters += 1;

    return {
      id: top.id,
      majorId: top.major_id,
      parentId: null,
      code: top.code,
      title: top.title,
      sortOrder: top.sort_order,
      totalCount: rolledTotal,
      directCount: direct.directCount,
      available3YrCount: rolledAvail,
      covered: topCovered,
      byType: rolledType,
      byDifficulty: rolledDiff,
      children,
    };
  });

  return {
    major: mapMajorRow(majorRow),
    totalQuestions: questions.length,
    available3YrQuestions: majorAvailable3Yr,
    totalTopChapters: topRows.length,
    coveredTopChapters,
    uncoveredTopChapters: topRows.length - coveredTopChapters,
    totalSections,
    coveredSections,
    uncoveredSections: totalSections - coveredSections,
    byType: majorByType,
    byDifficulty: majorByDifficulty,
    chapters,
  };
}

export function batchImportChaptersFromOutline(
  db: DatabaseSync,
  majorId: number,
  outlineText: string
): { createdChapters: number; createdSections: number } {
  const lines = outlineText
    .split(/\r?\n/)
    .map((line) => line.replace(/\t/g, '  '))
    .filter((line) => line.trim().length > 0);

  if (lines.length === 0) {
    return { createdChapters: 0, createdSections: 0 };
  }

  const now = new Date().toISOString();
  const maxTopRow = db
    .prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM chapters WHERE major_id = ? AND parent_id IS NULL')
    .get(majorId) as { m: number };
  let topSort = maxTopRow.m;
  let currentTopId: number | null = null;
  let sectionSort = 0;

  let createdChapters = 0;
  let createdSections = 0;

  const insertStmt = db.prepare(
    'INSERT INTO chapters (major_id, parent_id, code, title, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );

  const stripTrailingPageNum = (s: string): string => {
    return s
      .replace(/[\s.·…•\-—_]{2,}\s*\d+\s*$/, '')
      .replace(/\s+\d+\s*$/, '')
      .trim();
  };

  const splitCodeTitle = (raw: string): { code: string; title: string } => {
    const trimmed = stripTrailingPageNum(raw.trim());
    const m = trimmed.match(/^(第[一二三四五六七八九十百0-9]+[章节篇单元]|\d+(?:\.\d+)?)\s*[、.．:\s]\s*(.+)$/);
    if (m) {
      return { code: m[1].trim(), title: m[2].trim() };
    }
    const m2 = trimmed.match(/^(第[一二三四五六七八九十百0-9]+[章节])\s*(.+)$/);
    if (m2) {
      return { code: m2[1].trim(), title: m2[2].trim() };
    }
    return { code: '', title: trimmed };
  };

  db.exec('BEGIN');
  try {
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      const isIndented = rawLine.startsWith('  ') || rawLine.startsWith('- ');
      const cleanLine = trimmed.replace(/^[-*•]\s*/, '');
      const isExplicitSection = /^第[一二三四五六七八九十百0-9]+节/.test(cleanLine) || /^\d+\.\d+/.test(cleanLine);
      const isExplicitChapter = /^第[一二三四五六七八九十百0-9]+章/.test(cleanLine);

      const asSection = !isExplicitChapter && (isExplicitSection || isIndented) && currentTopId !== null;
      const { code, title } = splitCodeTitle(cleanLine);

      if (asSection && currentTopId !== null) {
        sectionSort += 1;
        insertStmt.run(
          majorId,
          currentTopId,
          code || `第${sectionSort}节`,
          title,
          sectionSort,
          now
        );
        createdSections += 1;
      } else {
        topSort += 1;
        sectionSort = 0;
        const res = insertStmt.run(
          majorId,
          null,
          code || `第${topSort}章`,
          title,
          topSort,
          now
        );
        currentTopId = Number(res.lastInsertRowid);
        createdChapters += 1;
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { createdChapters, createdSections };
}

export function moveChapterOrder(
  db: DatabaseSync,
  chapterId: number,
  direction: 'up' | 'down'
): boolean {
  const target = db
    .prepare('SELECT id, major_id, parent_id, sort_order FROM chapters WHERE id = ?')
    .get(chapterId) as
    | { id: number; major_id: number; parent_id: number | null; sort_order: number }
    | undefined;

  if (!target) return false;

  const siblings = (
    target.parent_id === null
      ? db
          .prepare(
            'SELECT id, sort_order FROM chapters WHERE major_id = ? AND parent_id IS NULL ORDER BY sort_order ASC, id ASC'
          )
          .all(target.major_id)
      : db
          .prepare(
            'SELECT id, sort_order FROM chapters WHERE major_id = ? AND parent_id = ? ORDER BY sort_order ASC, id ASC'
          )
          .all(target.major_id, target.parent_id)
  ) as unknown as Array<{ id: number; sort_order: number }>;

  const idx = siblings.findIndex((s) => s.id === target.id);
  if (idx === -1) return false;
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= siblings.length) return true;

  const reordered = [...siblings];
  [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];

  const updateStmt = db.prepare('UPDATE chapters SET sort_order = ? WHERE id = ?');
  db.exec('BEGIN');
  try {
    reordered.forEach((item, i) => {
      updateStmt.run(i + 1, item.id);
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return true;
}
