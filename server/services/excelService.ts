import ExcelJS from 'exceljs';
import type { AppDatabaseContext } from '../db/database.js';
import { getTeacherAllowedChapterIds } from '../auth/middleware.js';
import { getMajorsWithChaptersForUser } from './chapterService.js';
import { computeStemSimilarity, normalizeStemForCompare } from './questionService.js';
import { saveImageAsset } from '../routes/assetRoutes.js';
import type {
  ChoiceOptions,
  Difficulty,
  ExcelImportResult,
  ExcelPreviewRow,
  QuestionType,
  UserDTO,
} from '../../shared/types.js';

interface FlattenedChapterEntry {
  chapterId: number;
  majorId: number;
  majorName: string;
  parentLabel: string | null;
  selfLabel: string;
  fullPath: string;
  shortPath: string;
  code: string;
  title: string;
}

function formatCodeTitle(code: string, title: string): string {
  const c = code.trim();
  const t = title.trim();
  return c ? `${c} ${t}` : t;
}

function collectAllowedEntries(
  ctx: AppDatabaseContext,
  user: UserDTO,
  majorIdFilter?: number
): FlattenedChapterEntry[] {
  const majors = getMajorsWithChaptersForUser(ctx.db, user);
  const entries: FlattenedChapterEntry[] = [];

  for (const major of majors) {
    if (majorIdFilter !== undefined && major.id !== majorIdFilter) continue;
    for (const ch of major.chapters) {
      const chLabel = formatCodeTitle(ch.code, ch.title);
      if (ch.canSubmit) {
        entries.push({
          chapterId: ch.id,
          majorId: major.id,
          majorName: major.name,
          parentLabel: null,
          selfLabel: chLabel,
          fullPath: `${major.name} / ${chLabel}`,
          shortPath: chLabel,
          code: ch.code,
          title: ch.title,
        });
      }
      for (const sec of ch.children) {
        if (!sec.canSubmit) continue;
        const secLabel = formatCodeTitle(sec.code, sec.title);
        entries.push({
          chapterId: sec.id,
          majorId: major.id,
          majorName: major.name,
          parentLabel: chLabel,
          selfLabel: secLabel,
          fullPath: `${major.name} / ${chLabel} / ${secLabel}`,
          shortPath: `${chLabel} / ${secLabel}`,
          code: sec.code,
          title: sec.title,
        });
      }
    }
  }
  return entries;
}

function collectAllDbChapterEntries(ctx: AppDatabaseContext): FlattenedChapterEntry[] {
  const majors = ctx.db
    .prepare('SELECT id, name FROM majors ORDER BY sort_order ASC, id ASC')
    .all() as Array<{ id: number; name: string }>;
  const majorMap = new Map(majors.map((m) => [m.id, m.name]));

  const chapters = ctx.db
    .prepare('SELECT id, major_id, parent_id, code, title FROM chapters ORDER BY sort_order ASC, id ASC')
    .all() as Array<{
    id: number;
    major_id: number;
    parent_id: number | null;
    code: string;
    title: string;
  }>;

  const chMap = new Map(chapters.map((c) => [c.id, c]));
  const entries: FlattenedChapterEntry[] = [];

  for (const c of chapters) {
    const majorName = majorMap.get(c.major_id) ?? '';
    const selfLabel = formatCodeTitle(c.code, c.title);
    if (c.parent_id === null) {
      entries.push({
        chapterId: c.id,
        majorId: c.major_id,
        majorName,
        parentLabel: null,
        selfLabel,
        fullPath: `${majorName} / ${selfLabel}`,
        shortPath: selfLabel,
        code: c.code,
        title: c.title,
      });
    } else {
      const parent = chMap.get(c.parent_id);
      const parentLabel = parent ? formatCodeTitle(parent.code, parent.title) : '';
      entries.push({
        chapterId: c.id,
        majorId: c.major_id,
        majorName,
        parentLabel,
        selfLabel,
        fullPath: `${majorName} / ${parentLabel} / ${selfLabel}`,
        shortPath: `${parentLabel} / ${selfLabel}`,
        code: c.code,
        title: c.title,
      });
    }
  }
  return entries;
}

export async function generateImportTemplateBuffer(
  ctx: AppDatabaseContext,
  user: UserDTO,
  majorIdFilter?: number
): Promise<Buffer> {
  const entries = collectAllowedEntries(ctx, user, majorIdFilter);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '学院题库与组卷系统';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('录题表', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = [
    { header: '所属章节', key: 'chapter', width: 42 },
    { header: '题型', key: 'type', width: 12 },
    { header: '难度', key: 'difficulty', width: 10 },
    { header: '题干', key: 'stem', width: 48 },
    { header: '选项A', key: 'optA', width: 20 },
    { header: '选项B', key: 'optB', width: 20 },
    { header: '选项C', key: 'optC', width: 20 },
    { header: '选项D', key: 'optD', width: 20 },
    { header: '参考答案', key: 'answer', width: 34 },
    { header: '解析（选填）', key: 'analysis', width: 28 },
    { header: '来源备注（教材页码，选填）', key: 'sourceNote', width: 24 },
  ];

  const headerRow = sheet.getRow(1);
  headerRow.height = 28;
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Microsoft YaHei', size: 10, bold: true, color: { argb: 'FF1D1D1F' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F5F7' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      bottom: { style: 'thin', color: { argb: 'FFD2D2D7' } },
      right: { style: 'hair', color: { argb: 'FFE5E5EA' } },
    };
  });

  const sampleChapter = entries[0]?.fullPath ?? '请先在管理员端分配或添加章节';

  const sampleRows = [
    {
      chapter: sampleChapter,
      type: '选择题',
      difficulty: '简单',
      stem: '（示例行，上传前请替换为真实题目）下列哪项属于中医药信息学的核心研究内容？',
      optA: '中医药信息标准化与数据库构建',
      optB: '单一化学合成工艺',
      optC: '纯金融量化交易',
      optD: '土木工程结构设计',
      answer: 'A',
      analysis: '选择题需填齐选项 A~D，参考答案填单个大写字母 A/B/C/D。',
      sourceNote: '教材第 12 页',
    },
    {
      chapter: sampleChapter,
      type: '问答题',
      difficulty: '适中',
      stem: '（示例行）简述数据标准化公式 $z = \\frac{x - \\mu}{\\sigma}$ 在中医临床特征预处理中的作用。',
      optA: '',
      optB: '',
      optC: '',
      optD: '',
      answer: '可消除不同生理与检验指标量纲差异，使各特征处于同一数量级，提升模型收敛速度与稳定性。',
      analysis: '支持在题干与答案中直接书写 LaTeX 公式（行内用 $...$，独立公式用 $$...$$）。',
      sourceNote: '教材第 45 页',
    },
    {
      chapter: sampleChapter,
      type: '实践题',
      difficulty: '困难',
      stem: '（示例行）请结合本章节知识，设计一套面向名老中医医案的数据清洗与证候挖掘实践流程。',
      optA: '',
      optB: '',
      optC: '',
      optD: '',
      answer: '1. 医案文本采集与脱敏；2. 术语规范化映射；3. 关联规则或聚类建模；4. 临床专家复核验证。',
      analysis: '实践题与问答题均无需填写选项 A~D。',
      sourceNote: '教材第 88 页案例',
    },
  ];

  for (const sr of sampleRows) {
    const r = sheet.addRow(sr);
    r.height = 32;
    r.eachCell((cell) => {
      cell.font = { name: 'Microsoft YaHei', size: 10, color: { argb: 'FF424245' } };
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
  }

  const refSheet = workbook.addWorksheet('可用章节清单');
  refSheet.columns = [
    { header: '章节完整路径（下拉选项）', key: 'fullPath', width: 52 },
    { header: '专业', key: 'majorName', width: 20 },
    { header: '章', key: 'chapter', width: 28 },
    { header: '节', key: 'section', width: 32 },
  ];
  const refHeader = refSheet.getRow(1);
  refHeader.height = 26;
  refHeader.eachCell((cell) => {
    cell.font = { name: 'Microsoft YaHei', size: 10, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F5F7' } };
    cell.alignment = { vertical: 'middle' };
  });

  for (const entry of entries) {
    refSheet.addRow({
      fullPath: entry.fullPath,
      majorName: entry.majorName,
      chapter: entry.parentLabel ?? entry.selfLabel,
      section: entry.parentLabel ? entry.selfLabel : '（整章综合）',
    });
  }

  const maxRefRow = Math.max(2, entries.length + 1);
  for (let rowNum = 2; rowNum <= 500; rowNum++) {
    if (entries.length > 0) {
      sheet.getCell(`A${rowNum}`).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`'可用章节清单'!$A$2:$A$${maxRefRow}`],
        showErrorMessage: false,
      };
    }
    sheet.getCell(`B${rowNum}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['"选择题,问答题,实践题"'],
      showErrorMessage: true,
      errorTitle: '题型无效',
      error: '请从下拉列表中选择：选择题、问答题 或 实践题',
    };
    sheet.getCell(`C${rowNum}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['"简单,适中,困难"'],
      showErrorMessage: true,
      errorTitle: '难度无效',
      error: '请从下拉列表中选择：简单、适中 或 困难',
    };
  }

  const arrBuf = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}

function cellToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val).trim();
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((rt) => rt.text).join('').trim();
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text.trim();
    }
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return String(val.result).trim();
    }
  }
  return String(val).trim();
}

function parseTypeCell(raw: string): QuestionType | null {
  const s = raw.trim().toLowerCase();
  if (['选择题', '单选', '单选题', 'choice'].includes(s)) return 'choice';
  if (['问答题', '简答题', '解答题', '论述题', 'short_answer'].includes(s)) return 'short_answer';
  if (['实践题', '实操题', '操作题', '应用题', 'practical'].includes(s)) return 'practical';
  return null;
}

function parseDifficultyCell(raw: string): Difficulty | null {
  const s = raw.trim().toLowerCase();
  if (['简单', '易', '容易', 'easy'].includes(s)) return 'easy';
  if (['适中', '中等', '中', '一般', 'medium'].includes(s)) return 'medium';
  if (['困难', '难', '较难', 'hard'].includes(s)) return 'hard';
  return null;
}

function normalizeMatchKey(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[／\\]/g, '/')
    .replace(/\s*\/\s*/g, ' / ');
}

function extToMime(ext: string): string | null {
  const e = ext.toLowerCase().replace(/^\./, '');
  if (e === 'png') return 'image/png';
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg';
  if (e === 'gif') return 'image/gif';
  return null;
}

const MAX_EXCEL_ROWS = 2000;

export async function parseAndImportExcel(
  ctx: AppDatabaseContext,
  user: UserDTO,
  buffer: Buffer,
  mode: 'preview' | 'commit',
  skipInvalid: boolean = false,
  skipDuplicates: boolean = false
): Promise<ExcelImportResult> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

  const worksheet = workbook.getWorksheet('录题表') ?? workbook.worksheets[0];
  if (!worksheet) {
    throw new Error('Excel 文件中未找到有效的工作表');
  }

  const headerRow = worksheet.getRow(1);
  const colIndex: Record<string, number> = {};
  headerRow.eachCell((cell, colNum) => {
    const label = cellToString(cell.value)
      .replace(/[（(].*?[)）]/g, '')
      .replace(/\s+/g, '');
    if (label === '所属章节' || label === '章节') colIndex.chapter = colNum;
    else if (label === '题型' || label === '题目类型') colIndex.type = colNum;
    else if (label === '难度' || label === '难易度') colIndex.difficulty = colNum;
    else if (label === '题干' || label === '题目' || label === '题目内容') colIndex.stem = colNum;
    else if (label === '选项A' || label === 'A') colIndex.optA = colNum;
    else if (label === '选项B' || label === 'B') colIndex.optB = colNum;
    else if (label === '选项C' || label === 'C') colIndex.optC = colNum;
    else if (label === '选项D' || label === 'D') colIndex.optD = colNum;
    else if (label === '参考答案' || label === '答案') colIndex.answer = colNum;
    else if (label === '解析' || label === '题目解析') colIndex.analysis = colNum;
    else if (
      label === '来源备注' ||
      label === '教材页码' ||
      label === '页码' ||
      label === '出处' ||
      label === '备注'
    ) {
      colIndex.sourceNote = colNum;
    }
  });

  const idx = {
    chapter: colIndex.chapter ?? 1,
    type: colIndex.type ?? 2,
    difficulty: colIndex.difficulty ?? 3,
    stem: colIndex.stem ?? 4,
    optA: colIndex.optA ?? 5,
    optB: colIndex.optB ?? 6,
    optC: colIndex.optC ?? 7,
    optD: colIndex.optD ?? 8,
    answer: colIndex.answer ?? 9,
    analysis: colIndex.analysis ?? 10,
    sourceNote: colIndex.sourceNote ?? 11,
  };

  interface EmbeddedImg {
    targetField: 'stem' | 'answer';
    buffer: Buffer;
    mimeType: string;
    name: string;
  }
  const imagesByRow = new Map<number, EmbeddedImg[]>();
  const unsupportedImageRows = new Set<number>();
  const wsImages = worksheet.getImages();
  for (const img of wsImages) {
    const media = workbook.getImage(Number(img.imageId));
    if (!media || !media.buffer) continue;
    const tl = img.range?.tl;
    if (!tl) continue;
    const rowNumber = Math.floor(tl.nativeRow) + 1;
    const mime = extToMime(media.extension ?? '');
    if (!mime) {
      unsupportedImageRows.add(rowNumber);
      continue;
    }
    const colNumber = Math.floor(tl.nativeCol) + 1;
    const targetField: 'stem' | 'answer' = colNumber >= idx.answer ? 'answer' : 'stem';
    const list = imagesByRow.get(rowNumber) ?? [];
    list.push({
      targetField,
      buffer: Buffer.from(media.buffer as unknown as Uint8Array),
      mimeType: mime,
      name: `excel-row-${rowNumber}.${media.extension}`,
    });
    imagesByRow.set(rowNumber, list);
  }

  const allEntries = collectAllDbChapterEntries(ctx);
  const allowedSet =
    user.role === 'teacher' ? getTeacherAllowedChapterIds(ctx, user.id) : null;

  function resolveChapter(raw: string): {
    entry: FlattenedChapterEntry | null;
    error: string | null;
  } {
    const norm = normalizeMatchKey(raw);
    if (!norm) {
      return { entry: null, error: '所属章节不能为空' };
    }

    const matchCandidates = (predicate: (e: FlattenedChapterEntry) => boolean) => {
      const matches = allEntries.filter(predicate);
      if (matches.length === 1) return matches;
      if (matches.length > 1 && allowedSet) {
        const scoped = matches.filter((m) => allowedSet.has(m.chapterId));
        if (scoped.length === 1) return scoped;
      }
      return matches;
    };

    let matched = matchCandidates((e) => normalizeMatchKey(e.fullPath) === norm);
    if (matched.length === 0) {
      matched = matchCandidates((e) => normalizeMatchKey(e.shortPath) === norm);
    }
    if (matched.length === 0) {
      matched = matchCandidates((e) => normalizeMatchKey(e.selfLabel) === norm);
    }
    if (matched.length === 0) {
      matched = matchCandidates((e) => normalizeMatchKey(e.title) === norm);
    }

    if (matched.length === 0) {
      return {
        entry: null,
        error: `未找到章节「${raw}」，请从模板下拉框选择或参照「可用章节清单」`,
      };
    }
    if (matched.length > 1) {
      return {
        entry: null,
        error: `章节名称「${raw}」存在重名，请使用完整路径（如：专业 / 章 / 节）`,
      };
    }

    const chosen = matched[0];
    if (allowedSet && !allowedSet.has(chosen.chapterId)) {
      return {
        entry: null,
        error: `无权向章节「${chosen.fullPath}」录题（未分配给您）`,
      };
    }

    return { entry: chosen, error: null };
  }

  const parsedRows: ExcelPreviewRow[] = [];
  const rowImagesRef = new Map<number, EmbeddedImg[]>();

  const existingByMajor = new Map<number, string[]>();
  const existingQRows = ctx.db
    .prepare('SELECT major_id, stem FROM questions WHERE is_deleted = 0')
    .all() as Array<{ major_id: number; stem: string }>;
  for (const eq of existingQRows) {
    const norm = normalizeStemForCompare(eq.stem);
    if (!norm) continue;
    const list = existingByMajor.get(eq.major_id) ?? [];
    list.push(norm);
    existingByMajor.set(eq.major_id, list);
  }
  const seenInSheetByMajor = new Map<number, Array<{ rowNumber: number; norm: string }>>();

  let processedNonEmpty = 0;

  worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    if (processedNonEmpty >= MAX_EXCEL_ROWS) return;

    const chapterRaw = cellToString(row.getCell(idx.chapter).value);
    const typeRaw = cellToString(row.getCell(idx.type).value);
    const diffRaw = cellToString(row.getCell(idx.difficulty).value);
    const stemRaw = cellToString(row.getCell(idx.stem).value);
    const optA = cellToString(row.getCell(idx.optA).value);
    const optB = cellToString(row.getCell(idx.optB).value);
    const optC = cellToString(row.getCell(idx.optC).value);
    const optD = cellToString(row.getCell(idx.optD).value);
    const answerRaw = cellToString(row.getCell(idx.answer).value);
    const analysisRaw = cellToString(row.getCell(idx.analysis).value);
    const sourceNoteRaw = cellToString(row.getCell(idx.sourceNote).value).slice(0, 200);

    if (
      !chapterRaw &&
      !typeRaw &&
      !diffRaw &&
      !stemRaw &&
      !optA &&
      !optB &&
      !optC &&
      !optD &&
      !answerRaw &&
      !analysisRaw &&
      !sourceNoteRaw
    ) {
      return;
    }

    processedNonEmpty += 1;

    const errors: string[] = [];
    const warnings: string[] = [];
    if (unsupportedImageRows.has(rowNumber)) {
      warnings.push('包含不支持的嵌入图片格式（仅支持 PNG/JPG/GIF），该图片已跳过');
    }
    const chRes = resolveChapter(chapterRaw);
    if (chRes.error) errors.push(chRes.error);

    const parsedType = parseTypeCell(typeRaw);
    if (!parsedType) {
      errors.push(`题型无效「${typeRaw || '空'}」（仅支持：选择题、问答题、实践题）`);
    }

    const parsedDiff = parseDifficultyCell(diffRaw);
    if (!parsedDiff) {
      errors.push(`难度无效「${diffRaw || '空'}」（仅支持：简单、适中、困难）`);
    }

    if (!stemRaw) {
      errors.push('题干不能为空');
    }

    let options: ChoiceOptions | null = null;
    let cleanAnswer = answerRaw;

    if (parsedType === 'choice') {
      if (!optA || !optB || !optC || !optD) {
        errors.push('选择题必须填齐选项 A、B、C、D');
      }
      options = { A: optA, B: optB, C: optC, D: optD };
      const upper = answerRaw.toUpperCase();
      if (!['A', 'B', 'C', 'D'].includes(upper)) {
        errors.push('选择题参考答案必须为 A、B、C 或 D');
      } else {
        cleanAnswer = upper;
      }
    } else if (parsedType) {
      if (!answerRaw) {
        errors.push('参考答案不能为空');
      }
    }

    const imgs = imagesByRow.get(rowNumber);
    if (imgs && imgs.length > 0) {
      rowImagesRef.set(rowNumber, imgs);
    }

    let isDuplicate = false;
    if (errors.length === 0 && chRes.entry && parsedType && stemRaw) {
      const normStem = normalizeStemForCompare(stemRaw);
      const dbPool = existingByMajor.get(chRes.entry.majorId) ?? [];
      let bestDbSim = 0;
      for (const existingNorm of dbPool) {
        const sim = computeStemSimilarity(normStem, existingNorm);
        if (sim > bestDbSim) bestDbSim = sim;
        if (bestDbSim >= 0.999) break;
      }

      if (bestDbSim >= 0.999) {
        isDuplicate = true;
        warnings.push('题库中已存在相同题干（重复度 100%）');
      } else if (normStem.length >= 6 && bestDbSim >= 0.8) {
        isDuplicate = true;
        warnings.push(`题库中已存在高度相似题目（相似度 ${Math.round(bestDbSim * 100)}%）`);
      } else {
        const sheetPool = seenInSheetByMajor.get(chRes.entry.majorId) ?? [];
        let matchedSheetRow: { rowNumber: number; sim: number } | null = null;
        for (const item of sheetPool) {
          const sim = computeStemSimilarity(normStem, item.norm);
          if (sim >= 0.999 || (normStem.length >= 6 && item.norm.length >= 6 && sim >= 0.85)) {
            matchedSheetRow = { rowNumber: item.rowNumber, sim };
            break;
          }
        }
        if (matchedSheetRow) {
          isDuplicate = true;
          warnings.push(
            `与当前表格第 ${matchedSheetRow.rowNumber} 行题干重复/高度相似（${Math.round(matchedSheetRow.sim * 100)}%）`
          );
        } else if (normStem) {
          sheetPool.push({ rowNumber, norm: normStem });
          seenInSheetByMajor.set(chRes.entry.majorId, sheetPool);
        }
      }
    }

    parsedRows.push({
      rowNumber,
      chapterRaw,
      chapterId: chRes.entry?.chapterId ?? null,
      chapterLabel: chRes.entry?.fullPath ?? chapterRaw,
      majorId: chRes.entry?.majorId ?? null,
      type: parsedType,
      difficulty: parsedDiff,
      stem: stemRaw,
      options,
      answer: cleanAnswer,
      analysis: analysisRaw,
      sourceNote: sourceNoteRaw,
      valid: errors.length === 0,
      isDuplicate,
      warnings,
      errors,
    });
  });

  const validRows = parsedRows.filter((r) => r.valid);
  const invalidRows = parsedRows.filter((r) => !r.valid);
  const duplicateRows = validRows.filter((r) => r.isDuplicate);
  const rowsToInsert = skipDuplicates ? validRows.filter((r) => !r.isDuplicate) : validRows;
  const skippedDuplicateCount = skipDuplicates ? duplicateRows.length : 0;

  let importedCount = 0;
  if (mode === 'commit' && rowsToInsert.length > 0 && (skipInvalid || invalidRows.length === 0)) {
    const now = new Date().toISOString();
    const insertStmt = ctx.db.prepare(
      `INSERT INTO questions (major_id, chapter_id, type, difficulty, stem, options_json, answer, analysis, source_note, created_by, is_deleted, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    );

    ctx.db.exec('BEGIN');
    try {
      for (const r of rowsToInsert) {
        let finalStem = r.stem;
        let finalAnswer = r.answer;

        const imgs = rowImagesRef.get(r.rowNumber) ?? [];
        for (const img of imgs) {
          const saved = saveImageAsset(ctx, img.buffer, img.mimeType, img.name, user.id);
          const md = `\n![插图](${saved.url})`;
          if (img.targetField === 'answer') {
            finalAnswer += md;
          } else {
            finalStem += md;
          }
        }

        insertStmt.run(
          r.majorId!,
          r.chapterId!,
          r.type!,
          r.difficulty!,
          finalStem,
          r.options ? JSON.stringify(r.options) : null,
          finalAnswer,
          r.analysis,
          r.sourceNote,
          user.id,
          now,
          now
        );
        importedCount += 1;
      }
      ctx.db.exec('COMMIT');
    } catch (err) {
      ctx.db.exec('ROLLBACK');
      throw err;
    }
  }

  return {
    mode,
    totalRows: parsedRows.length,
    validCount: validRows.length,
    invalidCount: invalidRows.length,
    duplicateCount: duplicateRows.length,
    skippedDuplicateCount: mode === 'commit' ? skippedDuplicateCount : 0,
    importedCount,
    rows: parsedRows,
  };
}
