export type UserRole = 'admin' | 'teacher';

export type QuestionType = 'choice' | 'short_answer' | 'practical';

export type Difficulty = 'easy' | 'medium' | 'hard';

export type PaperMode = 'single' | 'ab';

export type PaperVariant = 'SINGLE' | 'A' | 'B';

export type PaperStatus = 'draft' | 'finalized';

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  choice: '选择题',
  short_answer: '问答题',
  practical: '实践题',
};

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  easy: '简单',
  medium: '适中',
  hard: '困难',
};

export const QUESTION_TYPES: QuestionType[] = ['choice', 'short_answer', 'practical'];

export const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard'];

export interface UserDTO {
  id: number;
  username: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MajorDTO {
  id: number;
  name: string;
  textbookTitle: string;
  textbookMeta: string;
  sortOrder: number;
  createdAt: string;
}

export interface ChapterNode {
  id: number;
  majorId: number;
  parentId: number | null;
  code: string;
  title: string;
  sortOrder: number;
  canSubmit?: boolean;
  children: ChapterNode[];
}

export interface MajorWithChapters extends MajorDTO {
  chapters: ChapterNode[];
}

export interface ChoiceOptions {
  A: string;
  B: string;
  C: string;
  D: string;
}

export interface QuestionDTO {
  id: number;
  majorId: number;
  majorName?: string;
  chapterId: number;
  chapterCode?: string;
  chapterTitle?: string;
  parentChapterCode?: string | null;
  parentChapterTitle?: string | null;
  type: QuestionType;
  difficulty: Difficulty;
  stem: string;
  options: ChoiceOptions | null;
  answer: string;
  analysis: string;
  sourceNote: string;
  createdBy: number;
  createdByName?: string;
  isLocked: boolean;
  lastUsedAt: string | null;
  isUsedWithin3Years: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface QuestionInput {
  majorId?: number;
  chapterId: number;
  type: QuestionType;
  difficulty: Difficulty;
  stem: string;
  options?: ChoiceOptions | null;
  answer: string;
  analysis?: string;
  sourceNote?: string;
}

export interface DuplicateMatchDTO {
  id: number;
  similarity: number;
  matchType: 'exact' | 'similar';
  sameChapter: boolean;
  isOwn: boolean;
  chapterLabel: string;
  stemPreview: string;
  sourceNote: string;
}

export interface DuplicateCheckResult {
  hasDuplicate: boolean;
  exactCount: number;
  similarCount: number;
  matches: DuplicateMatchDTO[];
}

export interface ChapterCoverageNode {
  id: number;
  majorId: number;
  parentId: number | null;
  code: string;
  title: string;
  sortOrder: number;
  totalCount: number;
  directCount: number;
  available3YrCount: number;
  covered: boolean;
  byType: Record<QuestionType, number>;
  byDifficulty: Record<Difficulty, number>;
  children: ChapterCoverageNode[];
}

export interface MajorCoverageSummary {
  major: MajorDTO;
  totalQuestions: number;
  available3YrQuestions: number;
  totalTopChapters: number;
  coveredTopChapters: number;
  uncoveredTopChapters: number;
  totalSections: number;
  coveredSections: number;
  uncoveredSections: number;
  byType: Record<QuestionType, number>;
  byDifficulty: Record<Difficulty, number>;
  chapters: ChapterCoverageNode[];
}

export interface TeacherSummaryDTO extends UserDTO {
  assignedChapterIds: number[];
  questionCount: number;
}

export interface ExcelPreviewRow {
  rowNumber: number;
  chapterRaw: string;
  chapterId: number | null;
  chapterLabel: string;
  majorId: number | null;
  type: QuestionType | null;
  difficulty: Difficulty | null;
  stem: string;
  options: ChoiceOptions | null;
  answer: string;
  analysis: string;
  sourceNote: string;
  valid: boolean;
  isDuplicate: boolean;
  warnings: string[];
  errors: string[];
}

export interface ExcelImportResult {
  mode: 'preview' | 'commit';
  totalRows: number;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  skippedDuplicateCount: number;
  importedCount: number;
  rows: ExcelPreviewRow[];
}

export interface DifficultyRatio {
  easy: number;
  medium: number;
  hard: number;
}

export interface SectionPaperConfig {
  type: QuestionType;
  enabled: boolean;
  count: number;
  scorePerQuestion: number;
  ratio: DifficultyRatio;
}

export interface PaperGenerateConfig {
  majorId: number;
  title: string;
  subtitle?: string;
  durationMinutes: number;
  mode: PaperMode;
  chapterIds: number[];
  allChapters?: boolean;
  sectionsA: SectionPaperConfig[];
  useSeparateRatioForB: boolean;
  sectionsB?: SectionPaperConfig[];
}

export interface BucketAvailability {
  type: QuestionType;
  difficulty: Difficulty;
  available3Yr: number;
  total: number;
}

export interface ShortageDetail {
  type: QuestionType;
  difficulty: Difficulty;
  requiredA: number;
  requiredB: number;
  requiredTotal: number;
  available: number;
  shortage: number;
}

export interface PaperQuestionSnapshot {
  questionId: number;
  majorId: number;
  chapterId: number;
  chapterLabel: string;
  topChapterId: number;
  topChapterLabel: string;
  type: QuestionType;
  difficulty: Difficulty;
  stem: string;
  options: ChoiceOptions | null;
  answer: string;
  analysis: string;
  sourceNote?: string;
}

export interface PaperQuestionItemDTO {
  id: number;
  paperId: number;
  questionId: number;
  sectionType: QuestionType;
  questionOrder: number;
  score: number;
  usedAt: string | null;
  snapshot: PaperQuestionSnapshot;
}

export interface PaperDetailDTO {
  id: number;
  batchId: number;
  majorId: number;
  variant: PaperVariant;
  title: string;
  subtitle: string;
  totalScore: number;
  durationMinutes: number;
  status: PaperStatus;
  createdAt: string;
  finalizedAt: string | null;
  questions: PaperQuestionItemDTO[];
}

export interface PaperBatchDTO {
  id: number;
  majorId: number;
  majorName: string;
  title: string;
  mode: PaperMode;
  status: PaperStatus;
  config: PaperGenerateConfig;
  createdBy: number;
  createdByName: string;
  createdAt: string;
  finalizedAt: string | null;
  papers: PaperDetailDTO[];
}

export interface AppSettingsDTO {
  institutionName: string;
  lanPort: number;
  answerSpaceLines: number;
}

export interface SystemInfoDTO {
  lanUrls: string[];
  port: number;
  institutionName: string;
  version: string;
  lanAccessEnabled: boolean;
}

export type UpdateSourceMode = 'github' | 'custom';

export interface UpdaterConfig {
  source: UpdateSourceMode;
  githubRepo: string;
  customManifestUrl: string;
  autoCheckOnStartup: boolean;
}

export interface UpdateCheckResult {
  checkedAt: string;
  source: UpdateSourceMode;
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseNotes: string;
  publishedAt: string;
  releasePageUrl: string;
  downloadUrl: string;
  assetName: string;
  assetSize?: number;
  error?: string;
}

export interface UpdateDownloadProgress {
  status: 'downloading' | 'completed' | 'canceled' | 'error';
  percent: number;
  transferredBytes: number;
  totalBytes: number;
  filePath?: string;
  error?: string;
}
