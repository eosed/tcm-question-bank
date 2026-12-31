import type {
  AppSettingsDTO,
  BucketAvailability,
  DuplicateCheckResult,
  ExcelImportResult,
  MajorCoverageSummary,
  MajorDTO,
  MajorWithChapters,
  PaperBatchDTO,
  PaperGenerateConfig,
  QuestionDTO,
  QuestionInput,
  SystemInfoDTO,
  TeacherSummaryDTO,
  UserDTO,
} from '@shared/types';

type AuthRevokedHandler = (message: string, code: string) => void;
let authRevokedHandler: AuthRevokedHandler | null = null;

export function setAuthRevokedHandler(handler: AuthRevokedHandler | null): void {
  authRevokedHandler = handler;
}

const STORAGE_TOKEN_KEY = 'qb_auth_token';
const STORAGE_SERVER_KEY = 'qb_server_url';
const STORAGE_MODE_KEY = 'qb_login_mode';

export class ApiError extends Error {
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

export function getStoredToken(): string {
  return localStorage.getItem(STORAGE_TOKEN_KEY) ?? '';
}

export function setStoredToken(token: string): void {
  if (token) localStorage.setItem(STORAGE_TOKEN_KEY, token);
  else localStorage.removeItem(STORAGE_TOKEN_KEY);
}

export function getStoredServerUrl(): string {
  const saved = localStorage.getItem(STORAGE_SERVER_KEY);
  if (saved) return saved;
  if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    return window.location.origin;
  }
  return 'http://127.0.0.1:18080';
}

export function setStoredServerUrl(url: string): void {
  localStorage.setItem(STORAGE_SERVER_KEY, url.replace(/\/+$/, ''));
}

export function getStoredLoginMode(): 'host' | 'client' {
  return localStorage.getItem(STORAGE_MODE_KEY) === 'client' ? 'client' : 'host';
}

export function setStoredLoginMode(mode: 'host' | 'client'): void {
  localStorage.setItem(STORAGE_MODE_KEY, mode);
}

export function buildAuthedAssetUrl(assetPath: string): string {
  const base = getStoredServerUrl().replace(/\/+$/, '');
  const token = getStoredToken();
  if (!assetPath.startsWith('/api/')) return assetPath;
  const sep = assetPath.includes('?') ? '&' : '?';
  return `${base}${assetPath}${token ? `${sep}token=${encodeURIComponent(token)}` : ''}`;
}

async function requestJson<T>(
  path: string,
  options?: RequestInit & { baseUrlOverride?: string; skipAuth?: boolean }
): Promise<T> {
  const base = (options?.baseUrlOverride ?? getStoredServerUrl()).replace(/\/+$/, '');
  const headers = new Headers(options?.headers);
  if (!options?.skipAuth) {
    const token = getStoredToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }
  if (options?.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { ...options, headers });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      '无法连接到主机服务，请确认管理员端已启动且双方处于同一局域网'
    );
  }

  const contentType = res.headers.get('content-type') ?? '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    const errObj = data?.error;
    const errCode = errObj?.code ?? `HTTP_${res.status}`;
    const errMsg = errObj?.message ?? `请求失败 (${res.status})`;
    if (
      !options?.skipAuth &&
      authRevokedHandler &&
      (res.status === 401 ||
        errCode === 'ACCOUNT_DISABLED' ||
        errCode === 'LAN_ACCESS_CLOSED')
    ) {
      authRevokedHandler(errMsg, errCode);
    }
    throw new ApiError(res.status, errCode, errMsg, errObj?.details);
  }

  return data as T;
}

export const api = {
  health: (baseUrlOverride?: string) =>
    requestJson<{ ok: boolean; institutionName: string; timestamp: string }>('/api/auth/health', {
      baseUrlOverride,
      skipAuth: true,
    }),

  login: (username: string, password: string, baseUrlOverride?: string) =>
    requestJson<{ token: string; user: UserDTO }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
      baseUrlOverride,
      skipAuth: true,
    }),

  me: () => requestJson<{ user: UserDTO }>('/api/auth/me'),

  changePassword: async (currentPassword: string, newPassword: string) => {
    const res = await requestJson<{ ok: boolean; token?: string }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    if (res.token) setStoredToken(res.token);
    return res;
  },

  getChapters: () => requestJson<{ majors: MajorWithChapters[] }>('/api/chapters'),

  createMajor: (payload: { name: string; textbookTitle: string; textbookMeta: string }) =>
    requestJson<{ major: MajorDTO }>('/api/majors', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateMajor: (id: number, payload: { name: string; textbookTitle: string; textbookMeta: string }) =>
    requestJson<{ major: MajorDTO }>(`/api/majors/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteMajor: (id: number) =>
    requestJson<{ ok: boolean }>(`/api/majors/${id}`, { method: 'DELETE' }),

  createChapter: (payload: {
    majorId: number;
    parentId?: number | null;
    code?: string;
    title: string;
  }) =>
    requestJson<{ chapter: unknown }>('/api/chapters', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateChapter: (id: number, payload: { code?: string; title?: string }) =>
    requestJson<{ ok: boolean }>(`/api/chapters/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteChapter: (id: number) =>
    requestJson<{ ok: boolean }>(`/api/chapters/${id}`, { method: 'DELETE' }),

  moveChapter: (id: number, direction: 'up' | 'down') =>
    requestJson<{ ok: boolean }>(`/api/chapters/${id}/move`, {
      method: 'POST',
      body: JSON.stringify({ direction }),
    }),

  batchImportChapters: (majorId: number, outline: string) =>
    requestJson<{ createdChapters: number; createdSections: number }>(
      `/api/majors/${majorId}/chapters/batch-import`,
      { method: 'POST', body: JSON.stringify({ outline }) }
    ),

  getCoverage: (majorId?: number) =>
    majorId !== undefined
      ? requestJson<{ summary: MajorCoverageSummary }>(`/api/stats/coverage?majorId=${majorId}`)
      : requestJson<{ summaries: MajorCoverageSummary[] }>('/api/stats/coverage'),

  getTeachers: () => requestJson<{ teachers: TeacherSummaryDTO[] }>('/api/teachers'),

  createTeacher: (payload: {
    username: string;
    displayName: string;
    password: string;
    assignedChapterIds: number[];
  }) =>
    requestJson<{ teacher: TeacherSummaryDTO }>('/api/teachers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateTeacher: (id: number, payload: { displayName?: string; isActive?: boolean }) =>
    requestJson<{ ok: boolean }>(`/api/teachers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  setTeacherPermissions: (id: number, chapterIds: number[]) =>
    requestJson<{ ok: boolean; assignedChapterIds: number[] }>(`/api/teachers/${id}/permissions`, {
      method: 'PUT',
      body: JSON.stringify({ chapterIds }),
    }),

  resetTeacherPassword: (id: number, newPassword: string) =>
    requestJson<{ ok: boolean }>(`/api/teachers/${id}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    }),

  kickAllTeachers: () =>
    requestJson<{ ok: boolean; affectedCount: number }>('/api/teachers/kick-all', {
      method: 'POST',
    }),

  kickTeacher: (id: number) =>
    requestJson<{ ok: boolean }>(`/api/teachers/${id}/kick`, {
      method: 'POST',
    }),

  deleteTeacher: (id: number) =>
    requestJson<{ ok: boolean }>(`/api/teachers/${id}`, { method: 'DELETE' }),

  checkDuplicateQuestion: (payload: {
    chapterId: number;
    stem: string;
    excludeQuestionId?: number;
  }) =>
    requestJson<DuplicateCheckResult>('/api/questions/check-duplicate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listQuestions: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    const query = qs.toString();
    return requestJson<{ questions: QuestionDTO[] }>(`/api/questions${query ? `?${query}` : ''}`);
  },

  createQuestion: (input: QuestionInput) =>
    requestJson<{ question: QuestionDTO }>('/api/questions', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateQuestion: (id: number, input: QuestionInput) =>
    requestJson<{ question: QuestionDTO }>(`/api/questions/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  deleteQuestion: (id: number) =>
    requestJson<{ ok: boolean }>(`/api/questions/${id}`, { method: 'DELETE' }),

  uploadImage: async (file: File): Promise<{ id: string; url: string }> => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await requestJson<{ asset: { id: string; url: string } }>('/api/assets', {
      method: 'POST',
      body: fd,
    });
    return res.asset;
  },

  getImportTemplateUrl: (majorId?: number): string => {
    const base = getStoredServerUrl().replace(/\/+$/, '');
    const qs = new URLSearchParams();
    const token = getStoredToken();
    if (token) qs.set('token', token);
    if (majorId) qs.set('majorId', String(majorId));
    return `${base}/api/questions/import-template?${qs.toString()}`;
  },

  importExcel: (
    file: File,
    mode: 'preview' | 'commit',
    skipInvalid = false,
    skipDuplicates = false
  ) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('mode', mode);
    fd.append('skipInvalid', String(skipInvalid));
    fd.append('skipDuplicates', String(skipDuplicates));
    return requestJson<ExcelImportResult>('/api/questions/import-excel', {
      method: 'POST',
      body: fd,
    });
  },

  getPaperAvailability: (majorId: number, chapterIds: number[], allChapters = true) =>
    requestJson<{ buckets: BucketAvailability[] }>('/api/papers/availability', {
      method: 'POST',
      body: JSON.stringify({ majorId, chapterIds, allChapters }),
    }),

  listPaperBatches: (majorId?: number) =>
    requestJson<{ batches: PaperBatchDTO[] }>(
      `/api/papers/batches${majorId ? `?majorId=${majorId}` : ''}`
    ),

  generatePaperBatch: (config: PaperGenerateConfig) =>
    requestJson<{ batch: PaperBatchDTO }>('/api/papers/generate', {
      method: 'POST',
      body: JSON.stringify(config),
    }),

  swapPaperQuestion: (paperQuestionId: number) =>
    requestJson<{ batch: PaperBatchDTO }>(`/api/papers/questions/${paperQuestionId}/swap`, {
      method: 'POST',
    }),

  finalizePaperBatch: (batchId: number) =>
    requestJson<{ batch: PaperBatchDTO }>(`/api/papers/batches/${batchId}/finalize`, {
      method: 'POST',
    }),

  deleteDraftBatch: (batchId: number) =>
    requestJson<{ ok: boolean }>(`/api/papers/batches/${batchId}`, { method: 'DELETE' }),

  getDocxExportUrl: (paperId: number, kind: 'exam' | 'answer') => {
    const base = getStoredServerUrl().replace(/\/+$/, '');
    const token = getStoredToken();
    return `${base}/api/papers/${paperId}/export/docx?kind=${kind}&token=${encodeURIComponent(token)}`;
  },

  getHtmlExportUrl: (paperId: number, kind: 'exam' | 'answer') => {
    const base = getStoredServerUrl().replace(/\/+$/, '');
    const token = getStoredToken();
    return `${base}/api/papers/${paperId}/export/html?kind=${kind}&token=${encodeURIComponent(token)}`;
  },

  getSystemInfo: () => requestJson<SystemInfoDTO>('/api/system/info'),
  setLanAccess: (enabled: boolean, kickTeachers = true) =>
    requestJson<{ ok: boolean; lanAccessEnabled: boolean; kickedCount: number }>(
      '/api/system/lan-access',
      {
        method: 'POST',
        body: JSON.stringify({ enabled, kickTeachers }),
      }
    ),
  getSettings: () => requestJson<{ settings: AppSettingsDTO }>('/api/system/settings'),
  updateSettings: (settings: AppSettingsDTO) =>
    requestJson<{ settings: AppSettingsDTO }>('/api/system/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  getBackupUrl: () => {
    const base = getStoredServerUrl().replace(/\/+$/, '');
    const token = getStoredToken();
    return `${base}/api/system/backup?token=${encodeURIComponent(token)}`;
  },
};
