/**
 * 个人报名通道（无需单位账号）
 *
 * 数据直接写入既有 clubs / team_profiles / athletes / liability_agreements /
 * registrations / registration_athletes 表，与单位报名完全同源；
 * 管理端出场顺序、计分表、限报、责任书与统计自动同步，无需任何双写。
 *
 * 每位个人报名者映射为一个独立的「个人单位 + 个人队伍」：
 *   club_name / team_name = "个人"（单位列统一显示「个人」，不展示姓名）
 *   password_hash = "disabled$<uuid>"（不可登录，避免产生可冒用的账号）
 */
import type { D1PreparedStatement, Env, Row, SessionPrincipal } from './types';
import { audit } from './auth';
import { HttpError, readJson } from './http';
import { assertCompetitionOpen } from './deadline';
import { isAthletePhotoUrl } from './db';
import { deleteR2ByKeys } from './r2';
import { buildClubRegistration, createRegistrationBuildCache, type ClubRegistrationInput } from './workflows';

const ID = /^[a-zA-Z0-9_-]{1,128}$/;
const ID_CARD_RE = /^\d{17}[\dXx]$/;
const PHONE_RE = /^1\d{10}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PERSONAL_PHOTO_PREFIX = '/api/storage/athlete-avatars/object/individual/';
const PERSONAL_PHOTO_RE = /^\/api\/storage\/athlete-avatars\/object\/individual\/[a-zA-Z0-9_-]{8,64}\/(avatar|idcard)\.(jpg|jpeg|png|webp)$/;
const AGREEMENT_VERSION = '2026-11-25-v1';
export const INDIVIDUAL_CHANNEL_CONFIG_KEY = 'individual_channel_enabled';
const MAX_ITEMS = 10;
const MAX_PHOTO_JSON_BYTES = 3 * 1024 * 1024;
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const RATE_WINDOW_SECONDS = 300;
const RATE_MAX_PER_IP = 40;

export interface IndividualRegistrationPayload {
  competitionId: string;
  name: string;
  gender: 'male' | 'female';
  birthDate: string;
  idCard: string;
  phone: string;
  avatarUrl: string;
  idCardPhoto: string;
  agreed: boolean;
  items: Array<{ eventId: string; groupId: string }>;
}

function requiredText(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new HttpError(422, `${field} 不能为空或超出长度限制`, 'INVALID_FIELD');
  }
  return value.trim();
}

function checkIdCard(idCard: string): void {
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const map = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
  let sum = 0;
  for (let i = 0; i < 17; i += 1) sum += Number(idCard[i]) * weights[i];
  if (map[sum % 11] !== idCard[17].toUpperCase()) {
    throw new HttpError(422, '身份证号校验位不正确，请核对后重试', 'INVALID_ID_CARD');
  }
  const birth = `${idCard.slice(6, 10)}-${idCard.slice(10, 12)}-${idCard.slice(12, 14)}`;
  if (!DATE_RE.test(birth) || Number.isNaN(Date.parse(birth))) {
    throw new HttpError(422, '身份证号中的出生日期无效', 'INVALID_ID_CARD');
  }
}

export function parseIndividualPayload(raw: unknown): IndividualRegistrationPayload {
  if (!raw || typeof raw !== 'object') throw new HttpError(422, '请求内容无效', 'INVALID_BODY');
  const body = raw as Record<string, unknown>;
  const competitionId = requiredText(body.competitionId, '赛事', 128);
  if (!ID.test(competitionId)) throw new HttpError(422, '赛事标识无效', 'INVALID_FIELD');
  const name = requiredText(body.name, '姓名', 40);
  const gender = body.gender === 'male' || body.gender === 'female' ? body.gender : null;
  if (!gender) throw new HttpError(422, '请选择性别', 'INVALID_FIELD');
  const birthDate = requiredText(body.birthDate, '出生日期', 10);
  if (!DATE_RE.test(birthDate) || Number.isNaN(Date.parse(birthDate))) {
    throw new HttpError(422, '出生日期格式应为 YYYY-MM-DD', 'INVALID_FIELD');
  }
  const idCard = requiredText(body.idCard, '身份证号', 18).toUpperCase();
  if (!ID_CARD_RE.test(idCard)) throw new HttpError(422, '请输入 18 位身份证号', 'INVALID_ID_CARD');
  checkIdCard(idCard);
  const phone = requiredText(body.phone, '联系电话', 11);
  if (!PHONE_RE.test(phone)) throw new HttpError(422, '请输入 11 位手机号', 'INVALID_PHONE');
  const avatarUrl = requiredText(body.avatarUrl, '免冠照片', 256);
  const idCardPhoto = requiredText(body.idCardPhoto, '身份证照片', 256);
  if (!isAthletePhotoUrl(avatarUrl) || !PERSONAL_PHOTO_RE.test(avatarUrl)) {
    throw new HttpError(422, '请上传免冠照片', 'PHOTO_REQUIRED');
  }
  if (!isAthletePhotoUrl(idCardPhoto) || !PERSONAL_PHOTO_RE.test(idCardPhoto)) {
    throw new HttpError(422, '请上传身份证照片', 'PHOTO_REQUIRED');
  }
  if (body.agreed !== true) {
    throw new HttpError(422, '请阅读并同意《自愿参赛安全承诺责任书》', 'AGREEMENT_NOT_SIGNED');
  }
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > MAX_ITEMS) {
    throw new HttpError(422, `请至少选择 1 个、最多 ${MAX_ITEMS} 个报名项目`, 'INVALID_ITEMS');
  }
  const seen = new Set<string>();
  const items = body.items.map(item => {
    if (!item || typeof item !== 'object') throw new HttpError(422, '报名项目无效', 'INVALID_ITEMS');
    const eventId = requiredText((item as Record<string, unknown>).eventId, '项目', 128);
    const groupId = requiredText((item as Record<string, unknown>).groupId, '组别', 128);
    if (!ID.test(eventId) || !ID.test(groupId)) throw new HttpError(422, '项目或组别标识无效', 'INVALID_ITEMS');
    const key = `${eventId}:${groupId}`;
    if (seen.has(key)) throw new HttpError(422, '请勿重复选择同一项目组别', 'DUPLICATE_ENTRY');
    seen.add(key);
    return { eventId, groupId };
  });
  return { competitionId, name, gender, birthDate, idCard, phone, avatarUrl, idCardPhoto, agreed: true, items };
}

function detectImageExt(bytes: Uint8Array): 'jpg' | 'png' | 'webp' | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes.length > 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'webp';
  return null;
}

function decodeBase64(raw: string): Uint8Array {
  const cleaned = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned) || cleaned.length % 4 !== 0) {
    throw new HttpError(422, '图片数据格式无效', 'INVALID_IMAGE');
  }
  try {
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    throw new HttpError(422, '图片数据解码失败', 'INVALID_IMAGE');
  }
}

/** 个人报名通道（含查询）一体开关：配置不存在时默认开启，不打断现有测试 */
export async function isIndividualChannelEnabled(env: Env): Promise<boolean> {
  const row = await env.REGISTRATION_DB.prepare('SELECT config_value FROM app_configs WHERE config_key = ?')
    .bind(INDIVIDUAL_CHANNEL_CONFIG_KEY).first<Row>();
  return !row || String(row.config_value) !== '0';
}

export async function assertIndividualChannelEnabled(env: Env): Promise<void> {
  if (!(await isIndividualChannelEnabled(env))) {
    throw new HttpError(409, '当前未开放个人报名通道', 'INDIVIDUAL_CHANNEL_DISABLED');
  }
}

export async function getIndividualChannelConfig(env: Env): Promise<{ status: number; data: unknown }> {
  return { status: 200, data: { enabled: await isIndividualChannelEnabled(env) } };
}

export async function setIndividualChannelConfig(
  request: Request,
  env: Env,
  actor: SessionPrincipal,
  requestId: string,
): Promise<{ status: number; data: unknown }> {
  const body = await readJson<Record<string, unknown>>(request, 1024);
  if (typeof body.enabled !== 'boolean') throw new HttpError(422, '开关参数无效', 'INVALID_FIELD');
  const enabled = body.enabled;
  const now = new Date().toISOString();
  const value = enabled ? '1' : '0';
  await env.REGISTRATION_DB.batch([
    env.REGISTRATION_DB.prepare(`INSERT OR IGNORE INTO app_configs (id,config_key,config_value,created_at,updated_at) VALUES (?,?,?,?,?)`)
      .bind(INDIVIDUAL_CHANNEL_CONFIG_KEY, INDIVIDUAL_CHANNEL_CONFIG_KEY, value, now, now),
    env.REGISTRATION_DB.prepare('UPDATE app_configs SET config_value = ?, updated_at = ? WHERE config_key = ?')
      .bind(value, now, INDIVIDUAL_CHANNEL_CONFIG_KEY),
  ]);
  await audit(env, requestId, request, actor, 'individual.channel.config.set', 'app_configs', INDIVIDUAL_CHANNEL_CONFIG_KEY, { enabled });
  return { status: 200, data: { enabled } };
}

async function checkPublicRateLimit(request: Request, env: Env, scope: 'photo' | 'query', max: number): Promise<void> {
  if (!env.RATE_LIMIT_KV || env.ENABLE_RATE_LIMIT === '0') return;
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0] || 'unknown';
  const key = `rl:ind_${scope}:${ip.trim()}`;
  try {
    const raw = await env.RATE_LIMIT_KV.get(key);
    const now = Math.floor(Date.now() / 1000);
    const state = raw ? JSON.parse(raw) as { count: number; windowStart: number } : { count: 0, windowStart: now };
    const count = now - state.windowStart < RATE_WINDOW_SECONDS ? state.count + 1 : 1;
    await env.RATE_LIMIT_KV.put(key, JSON.stringify({ count, windowStart: now }), { expirationTtl: RATE_WINDOW_SECONDS });
    if (count > max) {
      throw new HttpError(429, '操作过于频繁，请稍后再试', 'RATE_LIMITED');
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    // KV 不可用时 fail-open，不阻断正常报名
  }
}

/** 匿名照片上传：压缩后以 base64 提交，服务端校验魔数并写入 R2 私有桶 */
export async function uploadIndividualPhoto(request: Request, env: Env, requestId: string): Promise<{ status: number; data: unknown }> {
  await assertIndividualChannelEnabled(env);
  if (!env.REGISTRATION_MEDIA) throw new HttpError(503, '媒体存储尚未启用', 'MEDIA_STORAGE_UNAVAILABLE');
  await checkPublicRateLimit(request, env, 'photo', RATE_MAX_PER_IP);
  // 机会式回收 24 小时未使用的匿名照片，避免用户中途退出造成 R2 孤儿文件。
  if (env.REGISTRATION_MEDIA) {
    try {
      const stale = await env.REGISTRATION_DB.prepare("SELECT object_key FROM individual_uploads WHERE used_at IS NULL AND created_at < datetime('now','-24 hours') LIMIT 100").all<{ object_key: string }>();
      const staleKeys = (stale.results || []).map(row => String(row.object_key)).filter(Boolean);
      if (staleKeys.length) await deleteR2ByKeys(env, staleKeys).catch(() => undefined);
      await env.REGISTRATION_DB.prepare("DELETE FROM individual_uploads WHERE used_at IS NULL AND created_at < datetime('now','-24 hours')").run();
    } catch {
      // 迁移尚未执行时保持兼容，不影响个人报名主流程。
    }
  }
  const body = await readJson<Record<string, unknown>>(request, MAX_PHOTO_JSON_BYTES);
  const competitionId = requiredText(body.competitionId, '赛事', 128);
  const comp = await env.REGISTRATION_DB.prepare('SELECT status, registration_deadline, force_open FROM competitions WHERE id = ?').bind(competitionId).first<Row>();
  if (!comp) throw new HttpError(404, '赛事不存在', 'COMPETITION_NOT_FOUND');
  assertCompetitionOpen(comp);
  const kind = body.kind === 'avatar' || body.kind === 'idcard' ? body.kind : null;
  if (!kind) throw new HttpError(422, '请选择照片类型', 'INVALID_FIELD');
  const mime = typeof body.contentType === 'string' ? body.contentType.split(';')[0].trim().toLowerCase() : '';
  if (!IMAGE_TYPES.has(mime)) throw new HttpError(415, '仅支持 JPEG / PNG / WebP 图片', 'INVALID_IMAGE_TYPE');
  const bytes = decodeBase64(typeof body.base64 === 'string' ? body.base64 : '');
  if (bytes.byteLength < 100 || bytes.byteLength > MAX_PHOTO_BYTES) {
    throw new HttpError(413, '图片大小应在 100 字节至 3 MB 之间', 'IMAGE_TOO_LARGE');
  }
  const ext = detectImageExt(bytes);
  if (!ext) throw new HttpError(415, '图片内容与声明类型不符', 'INVALID_IMAGE_TYPE');
  const pathOnly = `individual/${crypto.randomUUID()}/${kind}.${ext}`;
  const key = `athlete-avatars/${pathOnly}`;
  await env.REGISTRATION_MEDIA.put(key, bytes, {
    httpMetadata: { contentType: mime, cacheControl: 'private, max-age=300' },
    customMetadata: { uploadedBy: 'individual', actorRole: 'public', competitionId },
  });
  try {
    await env.REGISTRATION_DB.prepare(
      'INSERT INTO individual_uploads (id, competition_id, object_key, kind) VALUES (?, ?, ?, ?)',
    ).bind(crypto.randomUUID(), competitionId, key, kind).run();
  } catch {
    // 迁移尚未执行时保持旧环境兼容，R2 文件仍可用于本次报名。
  }
  await audit(env, requestId, request, null, 'individual.photo.upload', 'athlete-avatars', key, { kind, bytes: bytes.byteLength });
  return { status: 201, data: { url: `/api/storage/athlete-avatars/object/${pathOnly}` } };
}

/** 提交个人报名：个人信息 + 两张必填照片 + 个人项目，全部落到单位报名同一套表 */
export async function submitIndividualRegistration(request: Request, env: Env, requestId: string): Promise<{ status: number; data: unknown }> {
  await assertIndividualChannelEnabled(env);
  const body = parseIndividualPayload(await readJson<unknown>(request, 96 * 1024));
  const competition = await env.REGISTRATION_DB.prepare('SELECT * FROM competitions WHERE id = ?').bind(body.competitionId).first<Row>();
  if (!competition) throw new HttpError(404, '赛事不存在', 'COMPETITION_NOT_FOUND');
  assertCompetitionOpen(competition);

  // 校验两张照片确实存在于 R2（防止伪造 URL 绕过必填）
  if (!env.REGISTRATION_MEDIA) throw new HttpError(503, '媒体存储尚未启用', 'MEDIA_STORAGE_UNAVAILABLE');
  const photoKey = (url: string) => `athlete-avatars/${url.slice('/api/storage/athlete-avatars/object/'.length)}`;
  const [avatarObj, idCardObj] = await Promise.all([
    env.REGISTRATION_MEDIA.get(photoKey(body.avatarUrl)),
    env.REGISTRATION_MEDIA.get(photoKey(body.idCardPhoto)),
  ]);
  if (!avatarObj) throw new HttpError(422, '免冠照片已失效，请重新上传', 'PHOTO_REQUIRED');
  if (!idCardObj) throw new HttpError(422, '身份证照片已失效，请重新上传', 'PHOTO_REQUIRED');

  const now = new Date().toISOString();
  const existing = await env.REGISTRATION_DB.prepare(`SELECT a.id, a.club_id, a.team_profile_id, c.username, c.password_hash
    FROM athletes a JOIN clubs c ON c.id = a.club_id WHERE a.competition_id = ? AND a.id_card = ?`)
    .bind(body.competitionId, body.idCard).first<Row>();

  let clubId: string;
  let teamProfileId: string;
  let athleteId: string;
  if (existing) {
    const isPersonalAccount = String(existing.username || '').startsWith('ind_') && String(existing.password_hash || '').startsWith('disabled$');
    if (!isPersonalAccount) {
      throw new HttpError(409, '该身份证号已由参赛单位在本赛事报名，请联系原报名单位修改', 'ALREADY_REGISTERED_BY_CLUB');
    }
    clubId = String(existing.club_id);
    teamProfileId = String(existing.team_profile_id || '');
    athleteId = String(existing.id);
    if (!teamProfileId) throw new HttpError(409, '个人报名资料不完整，请重新提交', 'INVALID_PERSONAL_PROFILE');
  } else {
    clubId = crypto.randomUUID();
    teamProfileId = crypto.randomUUID();
    athleteId = crypto.randomUUID();
    // 单位与队名统一为「个人」，与 src/lib/teamNameRules.ts 的 PERSONAL_TEAM_NAME 一致
    const displayName = '个人';
    const statements: D1PreparedStatement[] = [
      env.REGISTRATION_DB.prepare(`INSERT INTO clubs (id,username,password_hash,club_name,contact_name,phone,is_approved,created_at,updated_at)
        VALUES (?,?,?,?,?,?,1,?,?)`).bind(clubId, `ind_${clubId.replace(/-/g, '').slice(0, 24)}`, `disabled$${crypto.randomUUID()}`, displayName, body.name, body.phone, now, now),
      env.REGISTRATION_DB.prepare(`INSERT INTO team_profiles (id,club_id,competition_id,team_name,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
        .bind(teamProfileId, clubId, body.competitionId, displayName, now, now),
      env.REGISTRATION_DB.prepare(`INSERT INTO athletes (id,club_id,competition_id,team_profile_id,name,gender,birth_date,id_card,phone,avatar_url,id_card_photo,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(athleteId, clubId, body.competitionId, teamProfileId, body.name, body.gender, body.birthDate, body.idCard, body.phone, body.avatarUrl, body.idCardPhoto, now, now),
      env.REGISTRATION_DB.prepare(`INSERT INTO liability_agreements (id,club_id,competition_id,team_profile_id,signer_name,signer_role,agreement_version,signed_at,created_at,updated_at)
        VALUES (?,?,?,?,?,'individual',?,?,?,?)`).bind(crypto.randomUUID(), clubId, body.competitionId, teamProfileId, body.name, AGREEMENT_VERSION, now, now, now),
    ];
    await env.REGISTRATION_DB.batch(statements);
  }

  const actor: SessionPrincipal = { role: 'club', userId: clubId, sessionId: 'individual', expiresAt: now };
  const cache = createRegistrationBuildCache();
  const prepared = [];
  try {
    for (const item of body.items) {
      const input: ClubRegistrationInput = { competitionId: body.competitionId, eventId: item.eventId, groupId: item.groupId, athleteIds: [athleteId], teamProfileId };
      prepared.push(await buildClubRegistration(env, actor, input, [], undefined, { requireAgreement: true, cache }));
    }
  } catch (error) {
    if (!existing) {
      await env.REGISTRATION_DB.batch([
        env.REGISTRATION_DB.prepare('DELETE FROM liability_agreements WHERE club_id = ? AND competition_id = ?').bind(clubId, body.competitionId),
        env.REGISTRATION_DB.prepare('DELETE FROM athletes WHERE id = ?').bind(athleteId),
        env.REGISTRATION_DB.prepare('DELETE FROM team_profiles WHERE id = ?').bind(teamProfileId),
        env.REGISTRATION_DB.prepare('DELETE FROM clubs WHERE id = ?').bind(clubId),
      ]).catch(() => undefined);
    }
    throw error;
  }

  const statements: D1PreparedStatement[] = [];
  for (const { registration } of prepared) {
    statements.push(env.REGISTRATION_DB.prepare(`INSERT INTO registrations (id,competition_id,club_id,team_profile_id,club_name,event_id,event_name,group_id,group_name,athletes,coach_id,coach_name,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'confirmed',?,?)`).bind(
      registration.id, registration.competition_id, registration.club_id, registration.team_profile_id,
      registration.club_name, registration.event_id, registration.event_name, registration.group_id,
      registration.group_name, registration.athletes, registration.coach_id, registration.coach_name, now, now,
    ));
    statements.push(env.REGISTRATION_DB.prepare('INSERT INTO registration_athletes (registration_id, athlete_id) VALUES (?, ?)').bind(registration.id, athleteId));
    statements.push(env.REGISTRATION_DB.prepare(`INSERT INTO registration_state_transitions (id,registration_type,registration_id,from_status,to_status,actor_type,actor_id,request_id,reason)
      VALUES (?,'individual',?,NULL,'confirmed','system',?,?,'individual_submission_auto_confirmed')`).bind(crypto.randomUUID(), registration.id, clubId, requestId));
  }
  try {
    await env.REGISTRATION_DB.batch(statements);
  } catch (error) {
    if (!existing) {
      await env.REGISTRATION_DB.batch([
        env.REGISTRATION_DB.prepare('DELETE FROM registration_athletes WHERE athlete_id = ?').bind(athleteId),
        env.REGISTRATION_DB.prepare('DELETE FROM registrations WHERE club_id = ? AND competition_id = ?').bind(clubId, body.competitionId),
        env.REGISTRATION_DB.prepare('DELETE FROM liability_agreements WHERE club_id = ? AND competition_id = ?').bind(clubId, body.competitionId),
        env.REGISTRATION_DB.prepare('DELETE FROM athletes WHERE id = ?').bind(athleteId),
        env.REGISTRATION_DB.prepare('DELETE FROM team_profiles WHERE id = ?').bind(teamProfileId),
        env.REGISTRATION_DB.prepare('DELETE FROM clubs WHERE id = ?').bind(clubId),
      ]).catch(() => undefined);
    }
    throw error;
  }
  const usedAt = new Date().toISOString();
  try {
    await env.REGISTRATION_DB.prepare(
      'UPDATE individual_uploads SET used_at = ? WHERE competition_id = ? AND object_key IN (?, ?)',
    ).bind(usedAt, body.competitionId, photoKey(body.avatarUrl), photoKey(body.idCardPhoto)).run();
  } catch {
    // 迁移尚未执行时跳过生命周期标记，不影响报名结果。
  }
  await audit(env, requestId, request, null, 'individual.registration.create', 'registrations', prepared.map(p => p.registration.id).join(','), { competitionId: body.competitionId, count: prepared.length });
  return { status: 201, data: { created: prepared.length, registrationIds: prepared.map(p => p.registration.id), clubId, athleteId } };
}

const STATUS_LABELS: Record<string, string> = {
  confirmed: '报名成功',
  pending: '待审核',
  rejected: '未通过',
};

function maskIdCard(value: string): string {
  return `${value.slice(0, 6)}********${value.slice(-4)}`;
}

function maskPhone(value: string): string {
  return `${value.slice(0, 3)}****${value.slice(-4)}`;
}

/** 个人报名查询：身份证号 + 报名手机号精确匹配，仅返回本人个人报名记录（不含照片） */
export async function queryIndividualRegistration(request: Request, env: Env, requestId: string): Promise<{ status: number; data: unknown }> {
  await assertIndividualChannelEnabled(env);
  await checkPublicRateLimit(request, env, 'query', 30);
  const body = await readJson<Record<string, unknown>>(request, 8 * 1024);
  const idCard = requiredText(body.idCard, '身份证号', 18).toUpperCase();
  if (!ID_CARD_RE.test(idCard)) throw new HttpError(422, '请输入 18 位身份证号', 'INVALID_ID_CARD');
  checkIdCard(idCard);
  const phone = requiredText(body.phone, '联系电话', 11);
  if (!PHONE_RE.test(phone)) throw new HttpError(422, '请输入 11 位手机号', 'INVALID_PHONE');

  const rows = await env.REGISTRATION_DB.prepare(`SELECT a.name, a.id_card, a.phone,
      r.id AS registration_id, r.competition_id, r.event_name, r.group_name, r.status, r.reject_reason, r.created_at,
      comp.name AS competition_name, comp.start_date, comp.end_date
    FROM athletes a
    JOIN clubs c ON c.id = a.club_id
    JOIN registrations r ON r.club_id = a.club_id AND r.competition_id = a.competition_id
    JOIN competitions comp ON comp.id = r.competition_id
    WHERE a.id_card = ? AND a.phone = ?
      AND substr(c.username, 1, 4) = 'ind_' AND substr(c.password_hash, 1, 9) = 'disabled$'
    ORDER BY comp.start_date DESC, r.created_at DESC`)
    .bind(idCard, phone).all<Row>();

  const list = rows.results || [];
  const byCompetition = new Map<string, {
    competitionId: string;
    competitionName: string;
    startDate: string | null;
    endDate: string | null;
    items: Array<{
      registrationId: string;
      eventName: string;
      groupName: string;
      status: string;
      statusLabel: string;
      rejectReason: string | null;
      createdAt: string;
    }>;
  }>();
  for (const row of list) {
    const cid = String(row.competition_id);
    let record = byCompetition.get(cid);
    if (!record) {
      record = {
        competitionId: cid,
        competitionName: String(row.competition_name || ''),
        startDate: row.start_date ? String(row.start_date) : null,
        endDate: row.end_date ? String(row.end_date) : null,
        items: [],
      };
      byCompetition.set(cid, record);
    }
    const status = String(row.status || 'pending');
    record.items.push({
      registrationId: String(row.registration_id),
      eventName: String(row.event_name || ''),
      groupName: String(row.group_name || ''),
      status,
      statusLabel: STATUS_LABELS[status] || status,
      rejectReason: row.reject_reason ? String(row.reject_reason) : null,
      createdAt: String(row.created_at || ''),
    });
  }
  await audit(env, requestId, request, null, 'individual.registration.query', 'registrations', maskIdCard(idCard), { count: list.length });
  return {
    status: 200,
    data: {
      found: list.length > 0,
      name: list.length ? String(list[0].name) : '',
      idCardMasked: maskIdCard(idCard),
      phoneMasked: maskPhone(phone),
      records: [...byCompetition.values()],
    },
  };
}
