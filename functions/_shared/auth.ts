import type { Env, Row, SessionPrincipal } from './types';
import { HttpError } from './http';

// Role-scoped cookies: admin and club sessions live in SEPARATE cookies so
// that logging into one portal never overwrites the other. Previously a single
// shared cookie meant a club login (e.g. in another tab) silently destroyed
// the admin session, surfacing as random 403 FORBIDDEN in the admin console.
const LEGACY_COOKIE_NAME = '__Host-rj_session';
const ROLE_COOKIE_NAME: Record<'admin' | 'club', string> = {
  admin: '__Host-rj_admin_session',
  club: '__Host-rj_club_session',
};
const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const HEX_64 = /^[a-f0-9]{64}$/i;
const PBKDF2_PREFIX = 'pbkdf2$';
// Cloudflare workerd enforces PBKDF2 iteration count <= 100000.
// 100000 is still within OWASP's recommended range (>= 1000 iterations for SHA-256).
const PBKDF2_ITERATIONS = 100_000;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function pbkdf2(password: string, salt: Uint8Array, iterations = PBKDF2_ITERATIONS): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password) as BufferSource, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const digest = await pbkdf2(password, salt);
  return `${PBKDF2_PREFIX}${PBKDF2_ITERATIONS}$${bytesToBase64(salt)}$${bytesToBase64(digest)}`;
}

function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let result = 0;
  for (let i = 0; i < left.length; i += 1) result |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return result === 0;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (stored.startsWith(PBKDF2_PREFIX)) {
    const [, rawIterations, encodedSalt, encodedDigest] = stored.split('$');
    const iterations = Number(rawIterations);
    if (!Number.isInteger(iterations) || iterations < 60_000 || iterations > 100_000 || !encodedSalt || !encodedDigest) return false;
    try {
      const digest = await pbkdf2(password, base64ToBytes(encodedSalt), iterations);
      return constantTimeEqual(bytesToBase64(digest), encodedDigest);
    } catch {
      return false;
    }
  }
  if (!HEX_64.test(stored)) return false;
  return constantTimeEqual(await sha256(password), stored.toLowerCase());
}

function parseCookies(request: Request): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

function ttlSeconds(env: Env): number {
  const configured = Number(env.SESSION_TTL_SECONDS || DEFAULT_SESSION_TTL_SECONDS);
  return Number.isInteger(configured) && configured >= 300 && configured <= 60 * 60 * 24 * 30
    ? configured
    : DEFAULT_SESSION_TTL_SECONDS;
}

export function sessionCookie(token: string, env: Env, role: 'admin' | 'club'): string {
  return `${ROLE_COOKIE_NAME[role]}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${ttlSeconds(env)}`;
}

/** Clear every possible session cookie (both roles + legacy shared cookie). */
export function clearSessionCookies(): [string, string][] {
  return [ROLE_COOKIE_NAME.admin, ROLE_COOKIE_NAME.club, LEGACY_COOKIE_NAME].map(name => [
    'Set-Cookie',
    `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
  ]);
}

export async function createSession(env: Env, role: 'admin' | 'club', userId: string, request: Request): Promise<string> {
  const token = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await sha256(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlSeconds(env) * 1000).toISOString();
  await env.REGISTRATION_DB.prepare(
    `INSERT INTO sessions (id, token_hash, user_type, user_id, expires_at, created_at, last_seen_at, ip_hash, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    crypto.randomUUID(),
    tokenHash,
    role,
    userId,
    expiresAt,
    now.toISOString(),
    now.toISOString(),
    request.headers.get('CF-Connecting-IP') ? await sha256(request.headers.get('CF-Connecting-IP') as string) : null,
    (request.headers.get('User-Agent') || '').slice(0, 512) || null,
  ).run();
  return token;
}

type CookieRole = 'admin' | 'club' | 'legacy';

/**
 * Bearer token 支持（微信小程序等无 Cookie 环境）。
 * 小程序用 wx.request 无法携带 Cookie，但可以自定义请求头，
 * 因此这里额外接受 `Authorization: Bearer <token>`。
 * token 与 Cookie 会话共用 sessions 表，Web 端与小程序可同时登录。
 */
function bearerToken(request: Request): { cookieRole: CookieRole; token: string } | null {
  const raw = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  if (!match) return null;
  const token = match[1].trim();
  if (!HEX_64.test(token)) return null;
  // Bearer 不带角色信息，用 'bearer' 标记；角色最终以 sessions.user_type 为准
  return { cookieRole: 'bearer' as CookieRole, token };
}

/**
 * 供小程序 <image>/<video> 组件加载私有资源使用：这些组件无法携带自定义
 * 请求头，只能把 token 放在 URL 查询参数里。此函数仅在请求本身没有
 * Authorization 头、且 token 是合法 64 位 hex 时，克隆请求并注入 Bearer 头，
 * 之后仍走完全相同的 requireSession / 归属校验，不放宽任何权限。
 * 调用方必须限定在只读 GET 场景，且不可用于敏感写操作。
 */
export function withQueryToken(request: Request): Request {
  if (request.headers.has('Authorization')) return request;
  const token = new URL(request.url).searchParams.get('token') || '';
  if (!HEX_64.test(token)) return request;
  const headers = new Headers(request.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return new Request(request.url, { method: request.method, headers });
}

function candidateTokens(request: Request): Array<{ cookieRole: CookieRole; token: string }> {
  const cookies = parseCookies(request);
  const candidates: Array<{ cookieRole: CookieRole; token: string }> = [];
  for (const role of ['admin', 'club'] as const) {
    const token = cookies[ROLE_COOKIE_NAME[role]];
    if (token && HEX_64.test(token)) candidates.push({ cookieRole: role, token });
  }
  const legacy = cookies[LEGACY_COOKIE_NAME];
  if (legacy && HEX_64.test(legacy)) candidates.push({ cookieRole: 'legacy', token: legacy });
  const bearer = bearerToken(request);
  if (bearer) candidates.push(bearer);
  return candidates;
}

/**
 * FE 门户标识头：admin 端 / club 端各自声明身份，双会话并存时用于消歧。
 */
export function portalPreference(request: Request): 'admin' | 'club' | undefined {
  const raw = (request.headers.get('X-RJ-Portal') || '').toLowerCase();
  return raw === 'admin' || raw === 'club' ? raw : undefined;
}

/**
 * Resolve the current session from any of the role-scoped cookies.
 *
 * With `prefer` (from requireSession's role list or the X-RJ-Portal header),
 * only sessions from the matching role cookie (plus the legacy shared cookie)
 * are considered — a wrong-role session yields null (→ 401) instead of a
 * misleading 403 INSUFFICIENT_PERMISSIONS.
 *
 * Without a preference (generic data API), all candidates compete and the
 * most recently used session wins — this keeps both portals usable side by
 * side in the same browser.
 */
export async function getSession(request: Request, env: Env, prefer?: 'admin' | 'club'): Promise<SessionPrincipal | null> {
  const candidates = candidateTokens(request);
  if (!candidates.length) return null;
  const now = new Date().toISOString();
  const hashes = await Promise.all(candidates.map(c => sha256(c.token)));
  const byHash = new Map<string, CookieRole>();
  candidates.forEach((c, i) => byHash.set(hashes[i], c.cookieRole));

  const placeholders = hashes.map(() => '?').join(',');
  const { results } = await env.REGISTRATION_DB.prepare(
    `SELECT id, token_hash, user_type, user_id, expires_at, last_seen_at FROM sessions
     WHERE token_hash IN (${placeholders}) AND revoked_at IS NULL AND expires_at > ?`,
  ).bind(...hashes, now).all<Row>();
  const rows = (results || []) as Array<Record<string, unknown>>;
  if (!rows.length) return null;

  let pool = rows;
  if (prefer) {
    const filtered = rows.filter(row => {
      const cookieRole = byHash.get(String(row.token_hash));
      // Bearer 候选不按门户角色过滤：它的角色由 sessions.user_type 决定，
      // 交给下面的 user_type 校验兜底，避免小程序端被误判 401。
      if (cookieRole === 'bearer') return true;
      return cookieRole === prefer || cookieRole === 'legacy';
    });
    // 只有当过滤结果里确实存在 prefer 角色的会话时才收窄；否则保留全部候选，
    // 让下面的角色校验（user_type）兜底，避免 legacy cookie 角色不符时误判。
    if (filtered.some(row => row.user_type === prefer)) pool = filtered;
  }
  // 双会话并存时，取最近活跃的那个（当前正在使用的门户）
  pool.sort((a, b) => String(b.last_seen_at || '').localeCompare(String(a.last_seen_at || '')));
  const row = pool[0];

  if (row.user_type !== 'admin' && row.user_type !== 'club') return null;

  let mustResetPassword = false;
  if (row.user_type === 'admin') {
    const user = await env.REGISTRATION_DB.prepare('SELECT is_active, reset_required FROM admin_users WHERE id = ? LIMIT 1')
      .bind(row.user_id).first<Row>();
    if (!user || Number(user.is_active) !== 1) return null;
    mustResetPassword = Number(user.reset_required) === 1;
  } else {
    const club = await env.REGISTRATION_DB.prepare('SELECT is_approved FROM clubs WHERE id = ? LIMIT 1')
      .bind(row.user_id).first<Row>();
    if (!club || Number(club.is_approved) !== 1) return null;
  }

  const principal: SessionPrincipal = {
    sessionId: String(row.id),
    role: row.user_type,
    userId: String(row.user_id),
    expiresAt: String(row.expires_at),
    ...(mustResetPassword ? { mustResetPassword: true } : {}),
  };
  await env.REGISTRATION_DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?')
    .bind(now, principal.sessionId).run();
  return principal;
}

export async function requireSession(
  request: Request,
  env: Env,
  roles: Array<'admin' | 'club'> = ['admin', 'club'],
  allowPasswordReset = false,
): Promise<SessionPrincipal> {
  const prefer = roles.includes('admin') && !roles.includes('club')
    ? 'admin'
    : roles.includes('club') && !roles.includes('admin')
      ? 'club'
      : undefined;
  const session = await getSession(request, env, prefer);
  if (!session) throw new HttpError(401, 'Authentication required', 'UNAUTHENTICATED');
  if (!roles.includes(session.role)) throw new HttpError(403, 'Insufficient permissions', 'FORBIDDEN');
  if (session.mustResetPassword && !allowPasswordReset) {
    throw new HttpError(403, 'Password reset is required before continuing', 'PASSWORD_RESET_REQUIRED');
  }
  return session;
}

export async function revokeCurrentSession(request: Request, env: Env): Promise<void> {
  const candidates = candidateTokens(request);
  if (!candidates.length) return;
  const hashes = await Promise.all(candidates.map(c => sha256(c.token)));
  const placeholders = hashes.map(() => '?').join(',');
  await env.REGISTRATION_DB.prepare(
    `UPDATE sessions SET revoked_at = ? WHERE token_hash IN (${placeholders}) AND revoked_at IS NULL`,
  ).bind(new Date().toISOString(), ...hashes).run();
}

export function stripSecrets(row: Row | null): Row | null {
  if (!row) return null;
  const safe = { ...row };
  delete safe.password_hash;
  delete safe.reset_metadata;
  delete safe.ip_hash;
  delete safe.token_hash;
  return safe;
}

export async function resetAdminPassword(env: Env, session: SessionPrincipal, password: string): Promise<Row | null> {
  if (session.role !== 'admin') throw new HttpError(403, 'Only administrators can reset a password', 'FORBIDDEN');
  const hashed = await hashPassword(password);
  const now = new Date().toISOString();
  const result = await env.REGISTRATION_DB.prepare(
    `UPDATE admin_users SET password_hash = ?, reset_required = 0, reset_metadata = ?, updated_at = ?
     WHERE id = ? AND is_active = 1`,
  ).bind(hashed, JSON.stringify({ changed_at: now, changed_by: session.userId }), now, session.userId).run();
  if (!result.meta?.changes) throw new HttpError(409, 'Password reset could not be completed', 'PASSWORD_RESET_FAILED');
  await env.REGISTRATION_DB.prepare('UPDATE sessions SET revoked_at = ? WHERE user_type = \'admin\' AND user_id = ? AND id <> ? AND revoked_at IS NULL')
    .bind(now, session.userId, session.sessionId).run();
  return loadSessionUser(env, session);
}

export async function loadSessionUser(env: Env, session: SessionPrincipal): Promise<Row | null> {
  const table = session.role === 'admin' ? 'admin_users' : 'clubs';
  const row = await env.REGISTRATION_DB.prepare(`SELECT * FROM ${table} WHERE id = ? LIMIT 1`)
    .bind(session.userId).first<Row>();
  return stripSecrets(row);
}

/**
 * 俱乐部账号自助修改密码：必须提供正确的旧密码。
 * - 旧密码校验通过后，密码以 PBKDF2(100k) 重新哈希写入
 * - 旧哈希若为 SHA-256 旧格式，会在本次改密时自动升级为 PBKDF2
 * - 改密后吊销该账号的其他会话（当前会话保留，用户可继续操作）
 */
export async function changeClubPassword(
  env: Env,
  session: SessionPrincipal,
  currentPassword: string,
  newPassword: string,
): Promise<Row | null> {
  if (session.role !== 'club') throw new HttpError(403, 'Only club accounts can change this password', 'FORBIDDEN');
  const row = await env.REGISTRATION_DB.prepare('SELECT id, password_hash FROM clubs WHERE id = ? LIMIT 1')
    .bind(session.userId).first<Row>();
  if (!row || typeof row.password_hash !== 'string') {
    throw new HttpError(404, 'Account not found', 'NOT_FOUND');
  }
  if (!(await verifyPassword(currentPassword, row.password_hash))) {
    throw new HttpError(403, 'Current password is incorrect', 'CURRENT_PASSWORD_MISMATCH');
  }
  const hashed = await hashPassword(newPassword);
  const now = new Date().toISOString();
  const result = await env.REGISTRATION_DB.prepare(
    'UPDATE clubs SET password_hash = ?, updated_at = ? WHERE id = ? AND is_approved = 1',
  ).bind(hashed, now, session.userId).run();
  if (!result.meta?.changes) {
    throw new HttpError(409, 'Password change could not be completed', 'PASSWORD_CHANGE_FAILED');
  }
  // 改密后吊销该账号的其他活跃会话，防止旧会话被盗用
  await env.REGISTRATION_DB.prepare(
    'UPDATE sessions SET revoked_at = ? WHERE user_type = \'club\' AND user_id = ? AND id <> ? AND revoked_at IS NULL',
  ).bind(now, session.userId, session.sessionId).run();
  return loadSessionUser(env, session);
}

export async function audit(
  env: Env,
  requestId: string,
  request: Request,
  actor: SessionPrincipal | null,
  action: string,
  tableName?: string,
  recordId?: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await env.REGISTRATION_DB.prepare(
    `INSERT INTO audit_logs (id, actor_type, actor_id, action, table_name, record_id, request_id, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    crypto.randomUUID(),
    actor?.role || 'public',
    actor?.userId || null,
    action,
    tableName || null,
    recordId || null,
    requestId,
    JSON.stringify({ method: request.method, path: new URL(request.url).pathname, ...metadata }),
    new Date().toISOString(),
  ).run();
}
