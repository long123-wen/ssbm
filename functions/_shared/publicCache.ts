/**
 * 公开只读接口的边缘缓存（Cloudflare Cache API）。
 *
 * 背景：/api/data/<table>/query 是 POST 请求，且默认响应为 Cache-Control: no-store，
 * 因此浏览器与 CDN 都无法复用结果。对于赛事列表、轮播配置、个人报名开关这类
 * 匿名只读、变更频率极低的数据，可用合成 GET 请求作为 Cache API 的键，
 * 让响应直接由边缘节点返回，跳过 D1 往返与跨境链路。
 *
 * 安全边界（必须全部满足才允许缓存）：
 *   1. 请求不带任何会话凭证（Cookie / Authorization）；
 *   2. 仅 action === 'select'；
 *   3. 表在 PUBLIC_CACHE_TABLES 白名单内（均为 publicRead，不含任何个人数据）；
 *   4. 响应状态为 200，由调用方在确认成功后才写入缓存。
 *
 * 失效策略：
 *   - 缓存头 s-maxage=30，保证任意边缘节点最多 30 秒后自然过期；
 *   - 管理端写入成功后调用 invalidatePublicCache(scope)，立即删除当前 isolate
 *     登记过的缓存键（Cache API 按节点生效，其他节点由 30 秒 TTL 兜底）。
 */
import { allowedOrigin } from './http';
import type { Env } from './types';

export const PUBLIC_CACHE_CONTROL = 'public, max-age=15, s-maxage=30, stale-while-revalidate=60';
export const PUBLIC_CACHE_HEADER = 'X-Public-Cache';
export const PUBLIC_CACHE_NAMESPACE = 'https://rj-public-cache.internal/';

/** 允许匿名读取且可缓存的表（均为 publicRead，不含个人信息） */
export const PUBLIC_CACHE_TABLES: ReadonlySet<string> = new Set(['competitions', 'competition_banners']);

export type PublicCacheScope = 'individual-config' | 'competitions' | 'competition_banners';

const MAX_KEYS_PER_SCOPE = 64;
/** 当前 isolate 内登记过的缓存键，用于管理端写入后主动失效 */
const scopeKeys = new Map<string, string[]>();

type CacheLike = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
  delete(request: Request): Promise<boolean>;
};

function defaultCache(): CacheLike | null {
  try {
    const caches = (globalThis as { caches?: { default?: CacheLike } }).caches;
    return caches?.default || null;
  } catch {
    return null;
  }
}

/** 是否存在会话凭证；带凭证的请求一律不进缓存，避免跨账号串数据 */
export function isPublicCacheableRequest(request: Request): boolean {
  if (request.headers.get('Authorization')) return false;
  const cookie = request.headers.get('Cookie') || '';
  if (/__Host-rj_(admin_session|club_session|session)=/.test(cookie)) return false;
  return true;
}

/** 仅匿名 select 且命中白名单表时才返回缓存作用域 */
export function publicCacheScopeForTable(table: string, body: { action?: unknown }): PublicCacheScope | null {
  if (body.action !== 'select') return null;
  return PUBLIC_CACHE_TABLES.has(table) ? (table as PublicCacheScope) : null;
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

/** 构造稳定的合成 GET 缓存键；包含 origin 以隔离不同 CORS 响应头 */
export async function buildPublicCacheKey(
  scope: PublicCacheScope,
  request: Request,
  env: Env,
  payload: unknown,
): Promise<string> {
  const origin = allowedOrigin(request, env) || '';
  const digest = await sha256Hex(JSON.stringify({ scope, origin, payload }));
  return `${PUBLIC_CACHE_NAMESPACE}${scope}/${digest}`;
}

/** 把默认 no-store 的响应转为可缓存响应 */
export function withPublicCacheHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', PUBLIC_CACHE_CONTROL);
  headers.set(PUBLIC_CACHE_HEADER, 'MISS');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function markHit(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set(PUBLIC_CACHE_HEADER, 'HIT');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** 命中缓存返回带 X-Public-Cache: HIT 的响应；未命中或 Cache API 不可用时返回 null */
export async function readPublicCache(keyUrl: string): Promise<Response | null> {
  try {
    const cache = defaultCache();
    if (!cache) return null;
    const hit = await cache.match(new Request(keyUrl, { method: 'GET' }));
    if (!hit || hit.status !== 200) return null;
    return markHit(hit);
  } catch {
    return null;
  }
}

/** 写入缓存；失败时静默降级为直连，不影响业务响应 */
export async function writePublicCache(
  scope: PublicCacheScope,
  keyUrl: string,
  response: Response,
  waitUntil?: (promise: Promise<unknown>) => void,
): Promise<void> {
  try {
    const cache = defaultCache();
    if (!cache) return;
    const keys = scopeKeys.get(scope) || [];
    keys.push(keyUrl);
    scopeKeys.set(scope, keys.slice(-MAX_KEYS_PER_SCOPE));
    const task = cache.put(new Request(keyUrl, { method: 'GET' }), response.clone())
      .catch(() => undefined);
    if (waitUntil) waitUntil(task);
    else await task;
  } catch {
    // Cache API 不可用时静默降级
  }
}

/** 管理端写入成功后主动失效该作用域的缓存键 */
export async function invalidatePublicCache(
  scope: PublicCacheScope,
  waitUntil?: (promise: Promise<unknown>) => void,
): Promise<void> {
  const keys = scopeKeys.get(scope) || [];
  scopeKeys.delete(scope);
  try {
    const cache = defaultCache();
    if (!cache || !keys.length) return;
    const task = Promise.all(keys.map(keyUrl =>
      cache.delete(new Request(keyUrl, { method: 'GET' })).catch(() => false),
    )).then(() => undefined);
    if (waitUntil) waitUntil(task);
    else await task;
  } catch {
    // 失效失败时由 30 秒 TTL 兜底
  }
}
