import type { DataQueryRequest, Env, PagesFunction, Row, SessionPrincipal } from './_shared/types';
import { executeDataQuery } from './_shared/db';
import {
  createClubRegistration,
  cancelClubRegistrations,
  replaceClubRegistrations,
  adminUnlockClubRegistration,
  deleteClubRegistration,
  generateOrderBook,
  importScorecardOrderBook,
  getCurrentScorecardImport,
  unpublishScorecardImport,
  getClubScorecardEntries,
  exportClubScorecardPdf,
  getAdminScorecardEntries,
  exportAdminScorecardPdf,
  adminManageRegistrations,
  getCurrentOrderBook,
  getOrderConfig,
  saveOrderConfig,
  adjustOrderEntries,
  getClubRegistrationEditState,
  listAdminRegistrations,
  resubmitClubRegistration,
  reviewBatch,
  updateClubRegistration,
  batchCreateClubRegistrations,
  inheritClubAthletes,
} from './_shared/workflows';
import {
  submitIndividualRegistration,
  uploadIndividualPhoto,
  queryIndividualRegistration,
  getIndividualChannelConfig,
  setIndividualChannelConfig,
} from './_shared/individualRegistration';
import {
  audit,
  changeClubPassword as changeClubPasswordHelper,
  clearSessionCookies,
  createSession,
  getSession,
  loadSessionUser,
  portalPreference,
  requireSession,
  revokeCurrentSession,
  resetAdminPassword,
  sessionCookie,
  sha256,
  stripSecrets,
  verifyPassword,
  withQueryToken,
} from './_shared/auth';
import {
  HttpError,
  allowedOrigin,
  assertMethod,
  corsPreflight,
  errorResponse,
  jsonResponse,
  readJson,
  requestId,
  responseHeaders,
  supabaseResponse,
} from './_shared/http';
import {
  PUBLIC_CACHE_TABLES,
  buildPublicCacheKey,
  invalidatePublicCache,
  isPublicCacheableRequest,
  publicCacheScopeForTable,
  readPublicCache,
  withPublicCacheHeaders,
  writePublicCache,
  type PublicCacheScope,
} from './_shared/publicCache';
import { fetchWpsImages } from './_shared/wpsImageProxy';
import { processBatchMedia, validateBatchMediaPayload } from './_shared/batchMedia';
import { adminBatchRenameTeams } from './_shared/adminTeamRename';
import {
  clearAuthFailures,
  enforceRateLimit,
  recordAuthFailure,
} from './_shared/rate-limit';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
const PDF_TYPE = 'application/pdf';
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_USERNAME_LENGTH = 100;
const MAX_PASSWORD_LENGTH = 256;

/** 身份证照片存放在 idcard/<clubId>/...，归属段应取第二段而不是 idcard */
function storageOwnerSegment(pathOnly: string): string {
  const parts = pathOnly.split('/').filter(Boolean);
  return parts[0] === 'idcard' ? (parts[1] || '') : (parts[0] || '');
}

function pathSegments(request: Request): string[] {
  return new URL(request.url).pathname.split('/').filter(Boolean).map(segment => {
    try { return decodeURIComponent(segment); } catch { throw new HttpError(400, 'Invalid URL encoding', 'INVALID_PATH'); }
  });
}

function validateCredentials(body: unknown): { username: string; password: string } {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Credentials are required', 'INVALID_CREDENTIALS');
  const input = body as Record<string, unknown>;
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  const password = typeof input.password === 'string' ? input.password : '';
  if (!username || username.length > MAX_USERNAME_LENGTH || !password || password.length > MAX_PASSWORD_LENGTH) {
    throw new HttpError(400, 'Invalid username or password format', 'INVALID_CREDENTIALS');
  }
  return { username, password };
}

async function login(
  request: Request,
  env: Env,
  id: string,
  role: 'admin' | 'club',
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<Response> {
  assertMethod(request, 'POST');
  const { username, password } = validateCredentials(await readJson<unknown>(request, 16 * 1024));
  // Check rate limit *after* validating payload so we never burn a counter
  // entry on malformed requests, but *before* touching the DB so the
  // expensive password verification is skipped during an active lockout.
  await enforceRateLimit(env, request, 'login', { username });
  const table = role === 'admin' ? 'admin_users' : 'clubs';
  const activeColumn = role === 'admin' ? 'is_active' : 'is_approved';
  const user = await env.REGISTRATION_DB.prepare(
    `SELECT * FROM ${table} WHERE username = ? COLLATE NOCASE AND ${activeColumn} = 1 LIMIT 1`,
  ).bind(username).first<Row>();
  const fallbackHash = 'd9e744e5eb53588ee2dc852c290cea3b27de7bcc6a02fba81d5683165fe12586';
  const storedHash = user && typeof user.password_hash === 'string' ? user.password_hash : fallbackHash;
  const passwordMatches = await verifyPassword(password, storedHash);
  if (!user || !passwordMatches) {
    waitUntil(recordAuthFailure(env, request, 'login', { username }));
    throw new HttpError(401, 'Invalid username or password', 'INVALID_CREDENTIALS');
  }
  if (!/^[a-f0-9]{64}$/i.test(storedHash)) {
    await env.REGISTRATION_DB.prepare(`UPDATE ${table} SET password_hash = ?, updated_at = ? WHERE id = ?`)
      .bind(await sha256(password), new Date().toISOString(), user.id).run();
  }
  const token = await createSession(env, role, String(user.id), request);
  const mustResetPassword = role === 'admin' && Number(user.reset_required) === 1;
  const safeUser = stripSecrets(user);
  waitUntil(audit(env, id, request, { role, userId: String(user.id), sessionId: '', expiresAt: '', ...(mustResetPassword ? { mustResetPassword: true } : {}) }, 'auth.login', table, String(user.id)));
  waitUntil(clearAuthFailures(env, request, 'login', { username }));
  // 微信小程序无法存储 Cookie：客户端声明 X-Client: miniprogram 时，
  // 直接把 token 返回到响应体，由小程序保存并通过 Authorization 头回传。
  const isMiniProgram = (request.headers.get('X-Client') || '').toLowerCase() === 'miniprogram';
  const payload = isMiniProgram
    ? { role, user: safeUser, must_reset_password: mustResetPassword, token }
    : { role, user: safeUser, must_reset_password: mustResetPassword };
  return jsonResponse(request, env, id, { data: payload, error: null }, 200, isMiniProgram ? {} : {
    'Set-Cookie': sessionCookie(token, env, role),
  });
}

async function logout(request: Request, env: Env, id: string): Promise<Response> {
  assertMethod(request, 'POST');
  await revokeCurrentSession(request, env);
  return jsonResponse(request, env, id, { data: null, error: null }, 200, clearSessionCookies());
}

async function resetPassword(request: Request, env: Env, id: string): Promise<Response> {
  assertMethod(request, 'POST');
  const session = await requireSession(request, env, ['admin'], true);
  const body = await readJson<Record<string, unknown>>(request, 16 * 1024);
  const password = typeof body.password === 'string' ? body.password : '';
  const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
  if (password.length < 12 || password.length > MAX_PASSWORD_LENGTH) {
    throw new HttpError(422, 'Password must be 12-256 characters', 'INVALID_PASSWORD');
  }
  if (password !== confirmPassword) throw new HttpError(422, 'Passwords do not match', 'PASSWORD_MISMATCH');
  const user = await resetAdminPassword(env, session, password);
  return jsonResponse(request, env, id, { data: { role: 'admin', user, must_reset_password: false }, error: null }, 200);
}

/**
 * 俱乐部账号自助修改密码：必须提供正确的旧密码。
 * 旧密码错误会计入限流（reset scope），防止暴力猜测。
 */
async function changeClubPassword(
  request: Request,
  env: Env,
  id: string,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<Response> {
  assertMethod(request, 'POST');
  const actor = await requireSession(request, env, ['club']);
  const body = await readJson<Record<string, unknown>>(request, 16 * 1024);
  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
  if (!currentPassword) throw new HttpError(400, 'Current password is required', 'INVALID_CREDENTIALS');
  if (!newPassword || newPassword.length < 6 || newPassword.length > MAX_PASSWORD_LENGTH) {
    throw new HttpError(422, 'Password must be 6-256 characters', 'PASSWORD_TOO_SHORT');
  }
  if (newPassword !== confirmPassword) throw new HttpError(422, 'Passwords do not match', 'PASSWORD_MISMATCH');
  if (newPassword === currentPassword) {
    throw new HttpError(422, 'New password must be different from the current one', 'PASSWORD_UNCHANGED');
  }
  // 限流：按账号维度限制旧密码猜测次数
  await enforceRateLimit(env, request, 'reset', { username: actor.userId });
  try {
    const user = await changeClubPasswordHelper(env, actor, currentPassword, newPassword);
    waitUntil(audit(env, id, request, actor, 'auth.club.password_changed', 'clubs', actor.userId));
    waitUntil(clearAuthFailures(env, request, 'reset', { username: actor.userId }));
    return jsonResponse(request, env, id, { data: { role: 'club', user }, error: null }, 200);
  } catch (error) {
    if (error instanceof HttpError && error.code === 'CURRENT_PASSWORD_MISMATCH') {
      waitUntil(recordAuthFailure(env, request, 'reset', { username: actor.userId }));
    }
    throw error;
  }
}

async function sessionInfo(request: Request, env: Env, id: string): Promise<Response> {  assertMethod(request, 'GET');
  const session = await getSession(request, env, portalPreference(request));
  if (!session) return jsonResponse(request, env, id, { data: null, error: null }, 200);
  const user = await loadSessionUser(env, session);
  if (!user) throw new HttpError(401, 'Session user no longer exists', 'INVALID_SESSION');
  return jsonResponse(request, env, id, { data: { role: session.role, user, expires_at: session.expiresAt, must_reset_password: Boolean(session.mustResetPassword) }, error: null });
}

function objectKey(segments: string[]): { bucket: string; key: string } {
  const bucket = segments[2] || '';
  const objectSegments = segments.slice(4);
  if (segments[3] !== 'object' || bucket !== 'athlete-avatars') {
    throw new HttpError(404, 'Storage bucket not found', 'BUCKET_NOT_ALLOWED');
  }
  if (!objectSegments.length || objectSegments.some(value => !value || value === '.' || value === '..' || value.includes('\\'))) {
    throw new HttpError(400, 'Invalid object key', 'INVALID_OBJECT_KEY');
  }
  const path = objectSegments.join('/');
  if (path.length > 900) throw new HttpError(400, 'Object key is too long', 'INVALID_OBJECT_KEY');
  return { bucket, key: `${bucket}/${path}` };
}

async function storage(request: Request, env: Env, id: string, segments: string[], waitUntil: (promise: Promise<unknown>) => void): Promise<Response> {
  if (!env.REGISTRATION_MEDIA) {
    throw new HttpError(503, '媒体存储尚未启用，请先在 Cloudflare 账户中开通 R2', 'MEDIA_STORAGE_UNAVAILABLE');
  }
  const { bucket, key } = objectKey(segments);
  if (request.method === 'GET') {
    // Athlete photos are private. We require a session and verify that the
    // owner segment of the object key equals the club owner (for club
    // sessions) or accept any admin. ID-card photos use idcard/<clubId>/...,
    // so the owner segment is the second part. The WeChat group QR and
    // competition logos and configured homepage banners are public assets and
    // deliberately skipped from session checks so visitors can see event covers
    // and custom carousel slides (their DB rows are admin-managed only).
    const pathOnly = key.slice(bucket.length + 1);
    const isPublicLogo = pathOnly.startsWith('competition-logo/');
    const isPublicBanner = pathOnly.startsWith('competition-banner/');
    const isPublicPdf = pathOnly.startsWith('competition-pdf/');
    const isPublicNotice = pathOnly === 'wechat-group/qr.jpg' || isPublicLogo || isPublicBanner || isPublicPdf;
    // 小程序 <image> 组件无法携带 Authorization 头，允许用 ?token= 传入会话；
    // withQueryToken 仅在无头且 token 合法时注入，之后仍是同一套会话与归属校验。
    const authRequest = withQueryToken(request);
    const session = isPublicNotice ? null : await requireSession(authRequest, env, ['club', 'admin']);
    if (!isPublicNotice) {
      const ownerSegment = storageOwnerSegment(pathOnly);
      if (!ownerSegment || ownerSegment.includes('\\') || ownerSegment === '.' || ownerSegment === '..') {
        throw new HttpError(400, 'Invalid object key', 'INVALID_OBJECT_KEY');
      }
      if (session?.role === 'club' && ownerSegment !== session.userId) {
        waitUntil(audit(env, id, request, session, 'storage.get.forbidden', bucket, key));
        throw new HttpError(403, 'You do not have access to this resource', 'FORBIDDEN_RESOURCE');
      }
    }
    const object = await env.REGISTRATION_MEDIA.get(key);
    if (!object || !object.body) throw new HttpError(404, 'Object not found', 'OBJECT_NOT_FOUND');
    const headers = responseHeaders(request, env, id);
    object.writeHttpMetadata(headers);
    headers.set('Content-Type', object.httpMetadata?.contentType || headers.get('Content-Type') || 'application/octet-stream');
    // Public logos/notices may be cached briefly; athlete photos stay private.
    headers.set('Cache-Control', isPublicNotice ? 'public, max-age=300' : 'private, max-age=300');
    headers.set('X-Robots-Tag', 'noindex, nofollow');
    if (object.httpEtag) headers.set('ETag', object.httpEtag);
    return new Response(object.body, { status: 200, headers });
  }

  const actor = await requireSession(request, env);
  if (request.method === 'PUT') {
    // Writes also enforce club ownership: path's first segment must match the
    // club session's userId. Admins can write on behalf of any club.
    const session = actor;
    const pathOnly = key.slice(bucket.length + 1);
    const ownerSegment = storageOwnerSegment(pathOnly);
    if (!ownerSegment) {
      throw new HttpError(400, 'Invalid object key', 'INVALID_OBJECT_KEY');
    }
    if (session.role === 'club' && ownerSegment !== session.userId) {
      throw new HttpError(403, 'You do not have access to this resource', 'FORBIDDEN_RESOURCE');
    }
    const mime = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    // 竞赛规程 PDF 仅管理员可上传（第一段 ownerSegment 为 competition-pdf，俱乐部写会被上方归属校验拦截）
    const isPdfUpload = pathOnly.startsWith('competition-pdf/') && session.role === 'admin';
    const maxBytes = isPdfUpload ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
    if (isPdfUpload) {
      if (mime !== PDF_TYPE) throw new HttpError(415, 'Only PDF files are accepted for competition regulations', 'INVALID_FILE_TYPE');
    } else if (!IMAGE_TYPES.has(mime)) {
      throw new HttpError(415, 'Only JPEG, PNG, WebP, GIF and AVIF images are accepted', 'INVALID_IMAGE_TYPE');
    }
    const declaredLength = Number(request.headers.get('Content-Length') || '0');
    if (declaredLength > maxBytes) throw new HttpError(413, 'File exceeds size limit', 'FILE_TOO_LARGE');
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > maxBytes) throw new HttpError(413, 'File must be between 1 byte and the size limit', 'FILE_TOO_LARGE');
    await env.REGISTRATION_MEDIA.put(key, bytes, {
      httpMetadata: { contentType: mime, cacheControl: 'private, max-age=300' },
      customMetadata: { uploadedBy: actor.userId, actorRole: actor.role },
    });
    waitUntil(audit(env, id, request, actor, 'storage.put', bucket, key, { bytes: bytes.byteLength, mime }));
    return jsonResponse(request, env, id, { data: { bucket, path: key.slice(bucket.length + 1) }, error: null });
  }
  if (request.method === 'DELETE') {
    // Deletes also enforce club ownership.
    const pathOnly = key.slice(bucket.length + 1);
    const ownerSegment = storageOwnerSegment(pathOnly);
    if (!ownerSegment) {
      throw new HttpError(400, 'Invalid object key', 'INVALID_OBJECT_KEY');
    }
    if (actor.role === 'club' && ownerSegment !== actor.userId) {
      throw new HttpError(403, 'You do not have access to this resource', 'FORBIDDEN_RESOURCE');
    }
    await env.REGISTRATION_MEDIA.delete(key);
    waitUntil(audit(env, id, request, actor, 'storage.delete', bucket, key));
    return jsonResponse(request, env, id, { data: null, error: null });
  }
  throw new HttpError(405, 'Storage method is not allowed', 'METHOD_NOT_ALLOWED');
}

async function dataQuery(
  request: Request,
  env: Env,
  id: string,
  table: string,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<Response> {
  assertMethod(request, 'POST');
  const body = await readJson<DataQueryRequest>(request);
  // 匿名、公开只读表的 select 请求优先走边缘缓存，命中时完全跳过会话校验与 D1 查询。
  const cacheScope = isPublicCacheableRequest(request) ? publicCacheScopeForTable(table, body) : null;
  const cacheKey = cacheScope
    ? await buildPublicCacheKey(cacheScope, request, env, { table, body })
    : null;
  if (cacheScope && cacheKey) {
    const hit = await readPublicCache(cacheKey);
    if (hit) return hit;
  }
  const session = await getSession(request, env, portalPreference(request));
  // 强制改密期间，管理员只允许访问改密与登出端点；通用数据 API 一律拒绝。
  if (session?.mustResetPassword) {
    throw new HttpError(403, 'Password reset is required before continuing', 'PASSWORD_RESET_REQUIRED');
  }
  const result = await executeDataQuery(env, table, body, session, waitUntil);
  if (body.action !== 'select') {
    const recordId = !Array.isArray(result.data) && result.data && typeof result.data === 'object'
      ? String((result.data as Row).id || '') || undefined
      : undefined;
    waitUntil(audit(env, id, request, session, `data.${body.action}`, table, recordId));
    // 管理端改了赛事/轮播后主动失效对应边缘缓存（其他节点由 30 秒 TTL 兜底）。
    if (PUBLIC_CACHE_TABLES.has(table)) invalidatePublicCache(table as PublicCacheScope, waitUntil);
  }
  const response = supabaseResponse(request, env, id, result.data, null, result.count);
  if (cacheScope && cacheKey) {
    const cached = withPublicCacheHeaders(response);
    await writePublicCache(cacheScope, cacheKey, cached, waitUntil);
    return cached;
  }
  return response;
}

function ensureOriginAllowed(request: Request, env: Env): void {
  const origin = request.headers.get('Origin');
  if (origin && !allowedOrigin(request, env)) throw new HttpError(403, 'Origin is not allowed', 'CORS_ORIGIN_DENIED');
}

export const onRequest: PagesFunction<Env> = async context => {
  const { request, env, next } = context;
  const id = requestId(request);
  const segments = pathSegments(request);
  const isDataContract = segments[0] === 'api' && segments[1] === 'data';
  // 兜底：根路径与非 API/非 storage 路径交给 Pages 静态层（index.html / admin.html / club.html 等 SPA 入口）
  if (segments[0] !== 'api' && segments[0] !== 'storage') {
    if (next) return next();
    throw new HttpError(404, 'Not found', 'NOT_FOUND');
  }
  try {
    if (!env.REGISTRATION_DB) {
      throw new HttpError(503, 'Required D1 binding is missing', 'BINDING_MISSING');
    }
    if (request.method === 'OPTIONS') return corsPreflight(request, env, id);
    ensureOriginAllowed(request, env);

    // R2 兼容层 storage 路径优先：/storage/<bucket>/object/<key...>
    // 该 URL 直接出现在 avatar_url 字段里（被浏览器 <img> 拉取），
    // 因此必须以根路径方式暴露，不能强制要求 /api/ 前缀。
    if (segments[0] === 'storage' && segments.length >= 4) {
      const storageSegments = ['', ...segments]; // 对齐 segments[1]='storage' 的下标期望
      return await storage(request, env, id, storageSegments, context.waitUntil.bind(context));
    }
    if (segments[1] === 'data' && segments.length === 4 && segments[3] === 'query') {
      return await dataQuery(request, env, id, segments[2], context.waitUntil.bind(context));
    }
    // WPS 在线表格的嵌入图片是云端外链，浏览器受 CORS 限制无法直接取，
    // 由服务端代理拉取并存入 R2，前端拿到的就是自家域名下的图片。
    if (segments[1] === 'club' && segments[2] === 'athletes' && segments[3] === 'fetch-images' && segments.length === 4 && request.method === 'POST') {
      const actor = await requireSession(request, env, ['club', 'admin']);
      const result = await fetchWpsImages(request, env, actor);
      return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
    }
    // 运动员跨赛事自动继承：把该账号历史赛事运动员复制到当前赛事+队伍（只增不改不删，幂等）
    if (segments[1] === 'club' && segments[2] === 'athletes' && segments[3] === 'inherit' && segments.length === 4 && request.method === 'POST') {
      const actor = await requireSession(request, env, ['club']);
      const result = await inheritClubAthletes(request, env, actor, id);
      return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
    }
    // Critical registration writes are deliberately isolated from the generic data API.
    if (segments[1] === 'club' && segments[2] === 'registrations') {
      const actor = await requireSession(request, env, ['club']);
      let result: { status: number; data: unknown };
      if (segments.length === 4 && segments[3] === 'edit-state' && request.method === 'GET') result = await getClubRegistrationEditState(request, env, actor);
      else if (segments.length === 4 && segments[3] === 'replace' && request.method === 'POST') result = await replaceClubRegistrations(request, env, actor, id);
      else if (segments.length === 4 && segments[3] === 'batch' && request.method === 'POST') result = await batchCreateClubRegistrations(request, env, actor, id);
      else if (segments.length === 3 && request.method === 'POST') result = await createClubRegistration(request, env, actor, id);
      else if (segments.length === 3 && segments[3] === undefined && request.method === 'DELETE') result = await cancelClubRegistrations(request, env, actor, id);
      else if (segments.length === 4 && request.method === 'PUT') result = await updateClubRegistration(request, env, actor, segments[3], id);
      else if (segments.length === 5 && segments[4] === 'resubmit' && request.method === 'POST') result = await resubmitClubRegistration(request, env, actor, segments[3], id);
      else if (segments.length === 4 && request.method === 'DELETE') result = await deleteClubRegistration(request, env, actor, segments[3], id);
      else throw new HttpError(405, 'Registration method is not allowed', 'METHOD_NOT_ALLOWED');
      return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
    }
    // 个人报名通道（含查询）一体开关：公开读取 / 管理员设置
    if (segments[1] === 'individual' && segments[2] === 'config' && segments.length === 3) {
      if (request.method !== 'GET') throw new HttpError(405, 'Config method is not allowed', 'METHOD_NOT_ALLOWED');
      const cacheScope = isPublicCacheableRequest(request) ? 'individual-config' as const : null;
      const cacheKey = cacheScope
        ? await buildPublicCacheKey(cacheScope, request, env, { path: 'config' })
        : null;
      if (cacheScope && cacheKey) {
        const hit = await readPublicCache(cacheKey);
        if (hit) return hit;
      }
      const plain = jsonResponse(request, env, id, { data: (await getIndividualChannelConfig(env)).data, error: null });
      if (!cacheScope || !cacheKey) return plain;
      const cached = withPublicCacheHeaders(plain);
      await writePublicCache(cacheScope, cacheKey, cached, context.waitUntil.bind(context));
      return cached;
    }
    if (segments[1] === 'admin' && segments[2] === 'individual-channel' && segments.length === 3) {
      if (request.method !== 'PUT') throw new HttpError(405, 'Config method is not allowed', 'METHOD_NOT_ALLOWED');
      const actor = await requireSession(request, env, ['admin']);
      const result = await setIndividualChannelConfig(request, env, actor, id);
      invalidatePublicCache('individual-config', context.waitUntil.bind(context));
      return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
    }
    // 个人报名通道：匿名上传两张必填照片 + 提交个人信息与个人项目（写入同一套业务表）
    if (segments[1] === 'individual' && segments[2] === 'photo' && segments.length === 3) {
      if (request.method !== 'POST') throw new HttpError(405, 'Photo method is not allowed', 'METHOD_NOT_ALLOWED');
      return jsonResponse(request, env, id, { data: (await uploadIndividualPhoto(request, env, id)).data, error: null }, 201);
    }
    if (segments[1] === 'individual' && segments[2] === 'register' && segments.length === 3) {
      if (request.method !== 'POST') throw new HttpError(405, 'Registration method is not allowed', 'METHOD_NOT_ALLOWED');
      const result = await submitIndividualRegistration(request, env, id);
      return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
    }
    if (segments[1] === 'individual' && segments[2] === 'query' && segments.length === 3) {
      if (request.method !== 'POST') throw new HttpError(405, 'Query method is not allowed', 'METHOD_NOT_ALLOWED');
      const result = await queryIndividualRegistration(request, env, id);
      return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
    }
    // 俱乐部已报名赛事摘要：一次查询返回所有赛事的项目数和队伍数，避免小程序 N+1 请求。
    if (segments[1] === 'club' && segments[2] === 'registration-summary' && segments.length === 3 && request.method === 'GET') {
      const actor = await requireSession(request, env, ['club']);
      const rows = await env.REGISTRATION_DB.prepare(
        `SELECT competition_id, COUNT(*) AS registration_count, COUNT(DISTINCT COALESCE(team_profile_id, club_id)) AS team_count
         FROM registrations WHERE club_id = ? GROUP BY competition_id`,
      ).bind(actor.userId).all<Row>();
      return jsonResponse(request, env, id, { data: rows.results || [], error: null });
    }
    // 管理员数据变更审计时间线
    if (segments[1] === 'admin' && segments[2] === 'audit-logs' && segments.length === 3 && request.method === 'GET') {
      const actor = await requireSession(request, env, ['admin']);
      const url = new URL(request.url);
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50)));
      const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
      const action = (url.searchParams.get('action') || '').trim().slice(0, 100);
      const values: unknown[] = [];
      const clauses = ["actor_type IN ('admin','system')"];
      if (action) { clauses.push('action LIKE ?'); values.push(`%${action}%`); }
      const rows = await env.REGISTRATION_DB.prepare(
        `SELECT id, actor_type, actor_id, action, table_name, record_id, request_id, metadata, created_at
         FROM audit_logs WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      ).bind(...values, limit, offset).all<Row>();
      const data = (rows.results || []).map(row => {
        let metadata: unknown = {};
        try { metadata = row.metadata ? JSON.parse(String(row.metadata)) : {}; } catch { metadata = {}; }
        return { ...row, metadata };
      });
      return jsonResponse(request, env, id, { data: { items: data, limit, offset, actorId: actor.userId }, error: null });
    }
    // 批量规范化参赛队伍名称（管理端）
    if (segments[1] === 'admin' && segments[2] === 'teams' && segments[3] === 'batch-rename' && segments.length === 4 && request.method === 'POST') {
      const actor = await requireSession(request, env, ['admin']);
      const result = await adminBatchRenameTeams(request, env, actor, id);
      return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
    }
    if (segments[1] === 'admin' && segments[2] === 'registrations') {
      const actor = await requireSession(request, env, ['admin']);
      if (segments.length === 3 && request.method === 'GET') {
        const result = await listAdminRegistrations(request, env);
        return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
      }
      if (segments.length === 4 && segments[3] === 'unlock' && request.method === 'POST') {
        const result = await adminUnlockClubRegistration(request, env, actor, id);
        return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
      }
      if (segments.length === 4 && segments[3] === 'review' && request.method === 'POST') {
        const result = await reviewBatch(request, env, actor, id);
        return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
      }
      if (segments.length === 4 && segments[3] === 'manage' && request.method === 'POST') {
        const result = await adminManageRegistrations(request, env, actor, id);
        return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
      }
      throw new HttpError(405, 'Admin registration method is not allowed', 'METHOD_NOT_ALLOWED');
    }
    if (segments[1] === 'admin' && segments[2] === 'scorecards' && segments[3] === 'current' && segments.length === 4) {
      if (request.method === 'GET') {
        await requireSession(request, env, ['admin']);
        const competitionId = new URL(request.url).searchParams.get('competitionId')?.trim() || '';
        if (!competitionId) throw new HttpError(422, 'competitionId is required', 'INVALID_FIELD');
        const result = await getCurrentScorecardImport(request, env, competitionId);
        return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
      }
      if (request.method === 'DELETE') {
        const actor = await requireSession(request, env, ['admin']);
        const competitionId = new URL(request.url).searchParams.get('competitionId')?.trim() || '';
        if (!competitionId) throw new HttpError(422, 'competitionId is required', 'INVALID_FIELD');
        const result = await unpublishScorecardImport(env, actor, competitionId, id, request);
        return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
      }
      throw new HttpError(405, 'Scorecard method is not allowed', 'METHOD_NOT_ALLOWED');
    }
    if (segments[1] === 'admin' && segments[2] === 'scorecards' && segments[3] === 'import' && segments.length === 4) {
      if (request.method !== 'POST') throw new HttpError(405, 'Scorecard method is not allowed', 'METHOD_NOT_ALLOWED');
      const actor = await requireSession(request, env, ['admin']);
      const result = await importScorecardOrderBook(request, env, actor, id);
      return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
    }
    if (segments[1] === 'admin' && segments[2] === 'scorecards' && segments[3] === 'entries' && segments.length === 4) {
      if (request.method !== 'GET') throw new HttpError(405, 'Scorecard method is not allowed', 'METHOD_NOT_ALLOWED');
      await requireSession(request, env, ['admin']);
      const result = await getAdminScorecardEntries(request, env);
      return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
    }
    if (segments[1] === 'admin' && segments[2] === 'scorecards' && segments[3] === 'export-pdf' && segments.length === 4) {
      if (request.method !== 'GET') throw new HttpError(405, 'Scorecard method is not allowed', 'METHOD_NOT_ALLOWED');
      await requireSession(request, env, ['admin']);
      const bytes = await exportAdminScorecardPdf(request, env);
      const headers = responseHeaders(request, env, id);
      headers.set('Content-Type', 'application/pdf');
      headers.set('Content-Disposition', 'attachment; filename="scorecards.pdf"');
      headers.set('X-Content-Type-Options', 'nosniff');
      return new Response(bytes as BodyInit, { status: 200, headers });
    }
    if (segments[1] === 'club' && segments[2] === 'scorecards' && segments[3] === 'entries' && segments.length === 4) {
      if (request.method !== 'GET') throw new HttpError(405, 'Scorecard method is not allowed', 'METHOD_NOT_ALLOWED');
      const actor = await requireSession(request, env, ['club']);
      const result = await getClubScorecardEntries(request, env, actor);
      return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
    }
    if (segments[1] === 'club' && segments[2] === 'scorecards' && segments[3] === 'export-pdf' && segments.length === 4) {
      if (request.method !== 'GET') throw new HttpError(405, 'Scorecard method is not allowed', 'METHOD_NOT_ALLOWED');
      const actor = await requireSession(request, env, ['club']);
      const bytes = await exportClubScorecardPdf(request, env, actor);
      const headers = responseHeaders(request, env, id);
      headers.set('Content-Type', 'application/pdf');
      headers.set('Content-Disposition', 'attachment; filename="scorecards.pdf"');
      headers.set('X-Content-Type-Options', 'nosniff');
      return new Response(bytes as BodyInit, { status: 200, headers });
    }
    if (segments[1] === 'admin' && segments[2] === 'order-books' && segments[3] === 'current' && segments.length === 4) {
      if (request.method !== 'GET') throw new HttpError(405, 'Order book method is not allowed', 'METHOD_NOT_ALLOWED');
      await requireSession(request, env, ['admin']);
      const result = await getCurrentOrderBook(request, env);
      return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
    }
    if (segments[1] === 'admin' && segments[2] === 'order-books' && segments[3] === 'generate' && segments.length === 4) {
      if (request.method !== 'POST') throw new HttpError(405, 'Order book method is not allowed', 'METHOD_NOT_ALLOWED');
      const actor = await requireSession(request, env, ['admin']);
      const result = await generateOrderBook(request, env, actor, id);
      return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
    }
    if (segments[1] === 'admin' && segments[2] === 'order-books' && segments[3] === 'config' && segments.length === 4) {
      const actor = await requireSession(request, env, ['admin']);
      if (request.method === 'GET') {
        const result = await getOrderConfig(request, env);
        return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
      }
      if (request.method === 'POST') {
        const result = await saveOrderConfig(request, env, actor, id);
        return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
      }
      throw new HttpError(405, 'Order config method is not allowed', 'METHOD_NOT_ALLOWED');
    }
    if (segments[1] === 'admin' && segments[2] === 'order-books' && segments[3] === 'adjust' && segments.length === 4) {
      if (request.method !== 'POST') throw new HttpError(405, 'Order adjust method is not allowed', 'METHOD_NOT_ALLOWED');
      const actor = await requireSession(request, env, ['admin']);
      const result = await adjustOrderEntries(request, env, actor, id);
      return jsonResponse(request, env, id, { data: result.data, error: null }, result.status);
    }
    if (segments[1] === 'auth' && segments[2] === 'admin' && segments[3] === 'login' && segments.length === 4) {
      return await login(request, env, id, 'admin', context.waitUntil.bind(context));
    }
    if (segments[1] === 'auth' && segments[2] === 'club' && segments[3] === 'login' && segments.length === 4) {
      return await login(request, env, id, 'club', context.waitUntil.bind(context));
    }
    if (segments[1] === 'auth' && segments[2] === 'logout' && segments.length === 3) return await logout(request, env, id);
    if (segments[1] === 'auth' && segments[2] === 'admin' && segments[3] === 'reset-password' && segments.length === 4) return await resetPassword(request, env, id);
    if (segments[1] === 'auth' && segments[2] === 'club' && segments[3] === 'change-password' && segments.length === 4) {
      return await changeClubPassword(request, env, id, context.waitUntil.bind(context));
    }
    if (segments[1] === 'auth' && segments[2] === 'session' && segments.length === 3) return await sessionInfo(request, env, id);
    if (segments[1] === 'media' && segments[2] === 'batch-upload' && segments.length === 3) {
      if (request.method !== 'POST') throw new HttpError(405, 'Batch upload method is not allowed', 'METHOD_NOT_ALLOWED');
      const actor = await requireSession(request, env, ['club', 'admin']);
      const body = await readJson<unknown>(request, 4 * 1024 * 1024);
      const items = validateBatchMediaPayload(body, actor);
      const results = await processBatchMedia(env, items, actor, id, request, context.waitUntil.bind(context));
      return jsonResponse(request, env, id, { data: { results }, error: null });
    }
    if (segments[1] === 'storage' && segments.length >= 5) {
      return await storage(request, env, id, segments, context.waitUntil.bind(context));
    }
    throw new HttpError(404, 'API route not found', 'NOT_FOUND');
  } catch (error) {
    return errorResponse(request, env, id, error, isDataContract);
  }
};
