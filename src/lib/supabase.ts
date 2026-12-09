import { lookupErrorMessage } from './errorMessages';

export type ApiError = {
  message: string;
  code?: string;
  details?: string;
  hint?: string;
  status?: number;
};

type QueryAction = 'select' | 'insert' | 'update' | 'delete';
type FilterOperator = 'eq' | 'neq' | 'in' | 'not_eq' | 'ilike';
type SingleMode = 'single' | 'maybeSingle';

type QueryFilter = {
  op: FilterOperator;
  column: string;
  value: unknown;
};

type QueryOrder = {
  column: string;
  ascending: boolean;
};

type QueryRequest = {
  action: QueryAction;
  columns?: string;
  filters?: QueryFilter[];
  order?: QueryOrder[];
  limit?: number;
  offset?: number;
  single?: SingleMode;
  payload?: Record<string, unknown> | Record<string, unknown>[];
  count?: 'exact';
  head?: boolean;
};

export type ApiResult<T = unknown> = {
  data: T | null;
  error: ApiError | null;
  count: number | null;
};

type SelectOptions = {
  count?: 'exact';
  head?: boolean;
};

type UploadOptions = {
  upsert?: boolean;
  contentType?: string;
};

const API_TIMEOUT_MS = 60_000;
/**
 * 上传文件的体积上限。音乐（自备伴奏）允许到 24MB，与后端 MAX_AUDIO_BYTES 一致；
 * 图片类由各自的压缩流程控制在 10MB 以内。
 */
const MAX_UPLOAD_BYTES = 24 * 1024 * 1024;
/**
 * 上传专用超时。普通接口 60s 足够，但 20MB 音乐在移动网络（上传带宽 1-2Mbps）
 * 需要 80-160 秒，用 60s 必然超时。按「基础时间 + 按体积折算」动态计算：
 *   每分钟至少按 6MB 计（≈0.8Mbps 的保守下界），并给 30 秒握手/校验余量。
 */
function uploadTimeoutMs(bytes: number): number {
  const MB = 1024 * 1024;
  const perMb = 10_000;              // 每 MB 预留 10 秒（≈0.8Mbps 下界）
  const floor = 60_000;
  const ceil = 15 * 60_000;
  const estimate = 30_000 + Math.ceil(bytes / MB) * perMb;
  return Math.min(ceil, Math.max(floor, estimate));
}
const configuredApiBase = String(import.meta.env.VITE_API_BASE_URL || '/api').trim();
const API_BASE_URL = (configuredApiBase || '/api').replace(/\/+$/, '');

function apiUrl(path: string): string {
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * 当前所在门户（club / admin），作为 X-RJ-Portal 头发给后端。
 *
 * 同一个浏览器可以同时登录管理端和参赛单位端（两枚角色 Cookie 并存）。
 * 后端据此挑选对应角色的会话；不带这个头时后端只能按"最近使用"竞争，
 * 导致在另一个标签页操作后刷新当前页会被误判为未登录、踢回登录页。
 */
function currentPortal(): 'admin' | 'club' | undefined {
  if (typeof window === 'undefined') return undefined;
  const hash = (window.location.hash || '').toLowerCase();
  if (hash.includes('#admin')) return 'admin';
  if (hash.includes('#club')) return 'club';
  return undefined;
}

function publicApiUrl(path: string): string {
  const url = apiUrl(path);
  if (/^https?:\/\//i.test(url)) return url;
  if (typeof window !== 'undefined') return new URL(url, window.location.origin).toString();
  return url;
}

function encodePath(path: string): string {
  return path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
}

function normalizeError(value: unknown, status?: number, fallback = '请求失败'): ApiError {
  let rawMessage = fallback;
  let code: string | undefined;
  let details: string | undefined;
  let hint: string | undefined;

  if (typeof value === 'string' && value.trim()) {
    rawMessage = value;
  } else if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const nested = source.error && typeof source.error === 'object'
      ? source.error as Record<string, unknown>
      : source;
    const candidate = nested.message ?? nested.detail ?? source.message ?? source.detail
      ?? (typeof source.error === 'string' ? source.error : undefined);
    if (typeof candidate === 'string' && candidate.trim()) rawMessage = candidate;
    if (typeof nested.code === 'string') code = nested.code;
    if (typeof nested.details === 'string') details = nested.details;
    if (typeof nested.hint === 'string') hint = nested.hint;
  }

  // 按后端 code 查字典，把英文 message 翻译成中文
  const message = lookupErrorMessage(code, rawMessage);
  return { message, code, details, hint, status };
}

function timeoutError(): ApiError {
  return { message: '请求超时，请检查网络连接后重试', code: 'REQUEST_TIMEOUT', status: 408 };
}

function networkError(error: unknown): ApiError {
  const message = error instanceof Error && error.message ? error.message : '无法连接服务器，请检查网络';
  return { message, code: 'NETWORK_ERROR' };
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function request<T>(path: string, init: RequestInit, timeoutMs: number = API_TIMEOUT_MS): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const portal = currentPortal();
    // 用 Headers 实例合并，保证 Content-Type / 幂等键 / 身份头都不丢
    const headers = new Headers(init.headers as HeadersInit | undefined);
    if (!headers.has('Accept')) headers.set('Accept', 'application/json');
    // 声明当前门户，让后端在双会话并存时取对应角色的会话（防止刷新被踢回登录页）
    if (portal) headers.set('X-RJ-Portal', portal);

    const response = await fetch(apiUrl(path), {
      ...init,
      credentials: 'include',
      signal: controller.signal,
      headers,
    });
    const body = await parseResponse(response);

    if (!response.ok) {
      return {
        data: null,
        error: normalizeError(body, response.status, `请求失败（${response.status}）`),
        count: null,
      };
    }

    if (body && typeof body === 'object' && ('data' in body || 'error' in body || 'count' in body)) {
      const result = body as { data?: T | null; error?: unknown; count?: number | null };
      return {
        data: result.data ?? null,
        error: result.error ? normalizeError(result.error, response.status) : null,
        count: typeof result.count === 'number' ? result.count : null,
      };
    }

    return { data: body as T, error: null, count: null };
  } catch (error) {
    return {
      data: null,
      error: error instanceof DOMException && error.name === 'AbortError' ? timeoutError() : networkError(error),
      count: null,
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * 带真实上传进度的 PUT。
 *
 * 为什么不用 fetch：fetch 无法上报上传进度，20MB 音乐在弱网下要 1-2 分钟，
 * 用户看不到任何反馈会以为卡死并反复重试。XHR 的 upload.onprogress 能给出百分比。
 *
 * 超时按文件体积动态放宽（见 uploadTimeoutMs），不再用固定 60s 卡死大文件。
 */
function uploadWithProgress<T>(
  path: string,
  file: Blob,
  contentType: string,
  upsert: string,
  onProgress?: (percent: number) => void,
  extraQuery?: Record<string, string>,
): Promise<ApiResult<T>> {
  return new Promise(resolve => {
    const portal = currentPortal();
    const query = new URLSearchParams({ upsert, ...(extraQuery || {}) });
    const url = apiUrl(path) + `?${query.toString()}`;
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.setRequestHeader('X-Upsert', upsert);
    xhr.setRequestHeader('Accept', 'application/json');
    if (portal) xhr.setRequestHeader('X-RJ-Portal', portal);
    xhr.timeout = uploadTimeoutMs(file.size);

    xhr.upload.onprogress = event => {
      if (!onProgress) return;
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.upload.onload = () => onProgress?.(100);

    xhr.onload = () => {
      let parsed: unknown = null;
      try { parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { parsed = xhr.responseText; }
      if (xhr.status >= 200 && xhr.status < 300) {
        const body = parsed as { data?: T } | null;
        resolve({ data: (body && typeof body === 'object' && 'data' in body ? body.data : parsed) as T, error: null, count: null });
        return;
      }
      resolve({ data: null, error: normalizeError(parsed, xhr.status, `上传失败（${xhr.status}）`), count: null });
    };
    xhr.onerror = () => resolve({ data: null, error: networkError(new Error('上传中断')), count: null });
    xhr.ontimeout = () => resolve({
      data: null,
      error: {
        message: `上传超时（已等待 ${Math.round(xhr.timeout / 1000)} 秒）。文件较大或网络较慢时请更换网络后重试，或换用更小的音频文件`,
        code: 'REQUEST_TIMEOUT',
        status: 408,
      },
      count: null,
    });
    xhr.onabort = () => resolve({
      data: null,
      error: { message: '上传已取消', code: 'UPLOAD_ABORTED', status: 499 },
      count: null,
    });
    xhr.send(file);
  });
}

function jsonRequest<T>(path: string, body?: unknown, init: RequestInit = {}, timeoutMs: number = API_TIMEOUT_MS): Promise<ApiResult<T>> {
  // 用 Headers 实例合并，避免 apiWorkflow 传入的 Headers 对象被对象展开丢字段
  // （幂等键 / Content-Type 会静默消失）
  const headers = new Headers(init.headers as HeadersInit | undefined);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return request<T>(path, {
    ...init,
    method: init.method || 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  }, timeoutMs);
}

type ApiWorkflowOptions = Omit<RequestInit, 'body' | 'headers'> & {
  headers?: HeadersInit;
  idempotency?: boolean;
  /** 大批量写入可单独放宽超时；默认 60s */
  timeoutMs?: number;
};

function createIdempotencyKey(): string {
  return crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

/**
 * Typed transport for server-owned workflows. It always sends session cookies,
 * normalizes errors through the existing compatibility layer, and protects every
 * mutation with a fresh Idempotency-Key.
 */
export function apiWorkflow<T>(path: string, body?: unknown, options: ApiWorkflowOptions = {}): Promise<ApiResult<T>> {
  const { timeoutMs, idempotency, ...requestInit } = options;
  const method = (requestInit.method || (body === undefined ? 'GET' : 'POST')).toUpperCase();
  const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  const headers = new Headers(requestInit.headers);
  if (mutation && idempotency !== false) headers.set('Idempotency-Key', createIdempotencyKey());

  if (body === undefined) {
    return request<T>(path, { ...requestInit, method, headers }, timeoutMs);
  }
  return jsonRequest<T>(path, body, { ...requestInit, method, headers }, timeoutMs);
}

class QueryBuilder implements PromiseLike<ApiResult<any>> {
  private readonly table: string;
  private readonly request: QueryRequest;

  constructor(table: string, request?: QueryRequest) {
    this.table = table;
    this.request = request || { action: 'select' };
  }

  private next(patch: Partial<QueryRequest>): QueryBuilder {
    return new QueryBuilder(this.table, { ...this.request, ...patch });
  }

  private addFilter(op: FilterOperator, column: string, value: unknown): QueryBuilder {
    return this.next({ filters: [...(this.request.filters || []), { op, column, value }] });
  }

  select(columns = '*', options: SelectOptions = {}): QueryBuilder {
    return this.next({
      columns,
      count: options.count ?? this.request.count,
      head: options.head ?? this.request.head,
    });
  }

  insert(payload: Record<string, unknown> | Record<string, unknown>[]): QueryBuilder {
    return this.next({ action: 'insert', payload });
  }

  update(payload: Record<string, unknown>): QueryBuilder {
    return this.next({ action: 'update', payload });
  }

  delete(): QueryBuilder {
    return this.next({ action: 'delete' });
  }

  eq(column: string, value: unknown): QueryBuilder {
    return this.addFilter('eq', column, value);
  }

  neq(column: string, value: unknown): QueryBuilder {
    return this.addFilter('neq', column, value);
  }

  in(column: string, values: unknown[]): QueryBuilder {
    return this.addFilter('in', column, values);
  }

  not(column: string, operator: 'eq', value: unknown): QueryBuilder {
    if (operator !== 'eq') {
      throw new Error(`Unsupported not() operator: ${operator}`);
    }
    return this.addFilter('not_eq', column, value);
  }

  ilike(column: string, value: string): QueryBuilder {
    return this.addFilter('ilike', column, value);
  }

  order(column: string, options: { ascending?: boolean } = {}): QueryBuilder {
    return this.next({
      order: [...(this.request.order || []), { column, ascending: options.ascending ?? true }],
    });
  }

  limit(value: number): QueryBuilder {
    return this.next({ limit: value });
  }

  /** 偏移量（配合 order + limit 分页使用） */
  offset(value: number): QueryBuilder {
    return this.next({ offset: value });
  }

  /** 分页区间：从 from 开始取 to - from + 1 条（含首尾） */
  range(from: number, to: number): QueryBuilder {
    return this.next({ offset: from, limit: Math.max(0, to - from + 1) });
  }

  single(): QueryBuilder {
    return this.next({ single: 'single' });
  }

  maybeSingle(): QueryBuilder {
    return this.next({ single: 'maybeSingle' });
  }

  private execute(): Promise<ApiResult<any>> {
    return jsonRequest(`/data/${encodeURIComponent(this.table)}/query`, this.request);
  }

  then<TResult1 = ApiResult<any>, TResult2 = never>(
    onfulfilled?: ((value: ApiResult<any>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

class StorageBucket {
  private readonly bucket: string;

  constructor(bucket: string) {
    this.bucket = bucket;
  }

  private objectPath(path: string): string {
    const normalizedPath = path.replace(/^\/+/, '').replace(/^object\//, '');
    return `/storage/${encodeURIComponent(this.bucket)}/object/${encodePath(normalizedPath)}`;
  }

  async upload(
    path: string,
    file: Blob,
    options: UploadOptions = {},
    onProgress?: (percent: number) => void,
    extraQuery?: Record<string, string>,
  ): Promise<ApiResult<{ path: string; fullPath: string }>> {
    if (file.size > MAX_UPLOAD_BYTES) {
      return {
        data: null,
        error: { message: '文件大小不能超过 24MiB', code: 'FILE_TOO_LARGE', status: 413 },
        count: null,
      };
    }

    const upsert = options.upsert ? 'true' : 'false';
    const contentType = options.contentType || file.type || 'application/octet-stream';
    return uploadWithProgress(this.objectPath(path), file, contentType, upsert, onProgress, extraQuery).then(result => ({
      ...result,
      data: result.error ? null : { path, fullPath: `${this.bucket}/${path}` },
    }));
  }

  /**
   * 分片并发上传：把一片 PUT 到 .uploads/<uploadId>/<序号>，不直接覆盖最终对象。
   * 单连接上行被限速到约 16KB/s，多片并发可数倍提速。
   */
  async uploadPart(
    path: string,
    part: Blob,
    uploadId: string,
    index: number,
    contentType: string,
  ): Promise<ApiResult<{ path: string; fullPath: string }>> {
    return this.upload(path, part, { upsert: true, contentType }, undefined, {
      upload: uploadId,
      part: String(index),
    });
  }

  /** 通知后端把全部分片按顺序合并成最终对象并清理分片。 */
  async completeUpload(
    path: string,
    uploadId: string,
    parts: number,
    bytes: number,
    mime: string,
  ): Promise<ApiResult<{ path: string; bytes: number }>> {
    const query = new URLSearchParams({
      complete: '1',
      upload: uploadId,
      parts: String(parts),
      bytes: String(bytes),
      mime,
    });
    return request<{ path: string; bytes: number }>(`${this.objectPath(path)}?${query.toString()}`, {
      method: 'POST',
    });
  }

  async remove(paths: string[]): Promise<ApiResult<{ name: string }[]>> {
    const removed: { name: string }[] = [];
    for (const path of paths) {
      const result = await request<unknown>(this.objectPath(path), { method: 'DELETE' });
      if (result.error) return { data: null, error: result.error, count: removed.length };
      removed.push({ name: path });
    }
    return { data: removed, error: null, count: removed.length };
  }

  getPublicUrl(path: string): { data: { publicUrl: string } } {
    return { data: { publicUrl: publicApiUrl(this.objectPath(path)) } };
  }
}

export const apiAuth = {
  adminLogin: (username: string, password: string) =>
    jsonRequest<Record<string, unknown>>('/auth/admin/login', { username, password }),
  adminResetPassword: (password: string, confirmPassword: string) =>
    jsonRequest<Record<string, unknown>>('/auth/admin/reset-password', { password, confirmPassword }),
  clubLogin: (username: string, password: string) =>
    jsonRequest<Record<string, unknown>>('/auth/club/login', { username, password }),
  clubChangePassword: (currentPassword: string, newPassword: string, confirmPassword: string) =>
    jsonRequest<Record<string, unknown>>('/auth/club/change-password', { currentPassword, newPassword, confirmPassword }),
  logout: () => jsonRequest<null>('/auth/logout'),
  session: () => request<Record<string, unknown>>('/auth/session', { method: 'GET' }),
  logoutKeepalive(): void {
    void fetch(apiUrl('/auth/logout'), {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers: { Accept: 'application/json' },
    }).catch(() => undefined);
  },
};

export const supabase = {
  from(table: string): QueryBuilder {
    return new QueryBuilder(table);
  },
  storage: {
    from(bucket: string): StorageBucket {
      return new StorageBucket(bucket);
    },
  },
  rpc(name: string, _params?: Record<string, unknown>): Promise<ApiResult<null>> {
    return Promise.resolve({
      data: null,
      error: {
        message: `RPC ${name} is not supported by the HTTP compatibility adapter`,
        code: 'RPC_NOT_SUPPORTED',
      },
      count: null,
    });
  },
};

export const TABLES = {
  competitions: 'competitions',
  events: 'events',
  event_groups: 'event_groups',
  clubs: 'clubs',
  team_leaders: 'team_leaders',
  coaches: 'coaches',
  athletes: 'athletes',
  registrations: 'registrations',
  order_entries: 'order_entries',
  scorecard_entries: 'scorecard_entries',
  order_book_entries: 'order_book_entries',
  admin_users: 'admin_users',
  team_profiles: 'team_profiles',
  limit_configs: 'limit_configs',
  liability_agreements: 'liability_agreements',
  app_configs: 'app_configs',
  registration_drafts: 'registration_drafts',
  team_event_limits: 'team_event_limits',
} as const;
