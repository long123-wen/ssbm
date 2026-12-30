import type { D1PreparedStatement, Env, Row, SessionPrincipal } from './types';
import { audit } from './auth';
import { HttpError, readJson } from './http';
import { assertCompetitionOpen, evaluateSelfEditWindow } from './deadline';
import { isAthletePhotoUrl, normalizePersonalUnitNames } from './db';
import { createScorecardPdf } from './scorecardPdf';

const MAX_MUTATION_BYTES = 96 * 1024;
const MAX_REVIEW_IDS = 50;
const MAX_PAGE_SIZE = 100;
/** 报名清单（整单替换 / 批量新增）单次允许的最大项数。
 *  200 项 × 1 人的请求体约 13KB，200 项 × 10 人约 32KB，均远低于 MAX_MUTATION_BYTES(96KB)，
 *  瓶颈是校验往返次数而非体积，因此上限放到 200 足够覆盖极端队伍。 */
const MAX_REGISTRATION_ITEMS = 200;
// D1 batch() 原子上限为 1000 条语句。整单替换必须在一次原子批次内完成，
// 超过上限直接拒绝，避免先删后插跨批次导致部分成功。
const MAX_ATOMIC_REGISTRATION_STATEMENTS = 900;
const ID = /^[a-zA-Z0-9_-]{1,128}$/;

export type ClubRegistrationInput = { competitionId: string; eventId: string; groupId: string; athleteIds: string[]; coachId?: string; teamProfileId?: string };
type ClubRegistrationReplaceInput = { competitionId: string; teamProfileId?: string; registrations: ClubRegistrationInput[] };

/** 整单替换场景的只读查询缓存：同一请求内重复查询只打一次 D1，避免 86 项超时。 */
export type RegistrationBuildCache = {
  competitions: Map<string, Row>;
  eventGroups: Map<string, Row>;
  clubs: Map<string, Row>;
  teams: Map<string, Row>;
  coaches: Map<string, Row>;
  athletes: Map<string, Row>;
  limits: Map<string, Row[]>;
  limitCounts: Map<string, number>;
  duplicates: Map<string, Row | null>;
  athleteQuotaCounts: Map<string, number>;
  teamEventLimits: Map<string, Row[]>;
};

export function createRegistrationBuildCache(): RegistrationBuildCache {
  return {
    competitions: new Map(), eventGroups: new Map(), clubs: new Map(), teams: new Map(),
    coaches: new Map(), athletes: new Map(), limits: new Map(), limitCounts: new Map(),
    duplicates: new Map(), athleteQuotaCounts: new Map(), teamEventLimits: new Map(),
  };
}

type ReviewType = 'club';
type ReviewAction = 'confirmed' | 'rejected';

function requiredId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !ID.test(value)) throw new HttpError(422, `${field} is required`, 'INVALID_FIELD');
  return value;
}
function optionalId(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  return requiredId(value, field);
}
function requiredText(value: unknown, field: string, max = 256): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new HttpError(422, `${field} is required`, 'INVALID_FIELD');
  return value.trim();
}
function parseAthletes(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function athleteNames(value: unknown): string[] {
  return parseAthletes(value)
    .map(item => typeof item === 'string' ? item : item && typeof item === 'object' && typeof (item as Row).name === 'string' ? String((item as Row).name) : '')
    .map(name => name.trim())
    .filter(Boolean);
}
function ageAt(birthDate: string, referenceDate: string): number {
  const birth = new Date(`${birthDate}T00:00:00Z`);
  const reference = new Date(`${referenceDate}T00:00:00Z`);
  if (Number.isNaN(birth.getTime()) || Number.isNaN(reference.getTime())) return -1;
  let age = reference.getUTCFullYear() - birth.getUTCFullYear();
  if (reference.getUTCMonth() < birth.getUTCMonth() || (reference.getUTCMonth() === birth.getUTCMonth() && reference.getUTCDate() < birth.getUTCDate())) age -= 1;
  return age;
}
function parseClubInput(raw: unknown): ClubRegistrationInput {
  if (!raw || typeof raw !== 'object') throw new HttpError(422, 'A registration payload is required', 'INVALID_PAYLOAD');
  const body = raw as Record<string, unknown>;
  const athleteIds = Array.isArray(body.athleteIds) ? body.athleteIds.map(value => requiredId(value, 'athleteIds')) : [];
  if (!athleteIds.length || athleteIds.length > 50 || new Set(athleteIds).size !== athleteIds.length) {
    throw new HttpError(422, 'athleteIds must contain 1-50 unique athlete IDs', 'INVALID_ATHLETES');
  }
  return { competitionId: requiredId(body.competitionId, 'competitionId'), eventId: requiredId(body.eventId, 'eventId'), groupId: requiredId(body.groupId, 'groupId'), athleteIds, coachId: optionalId(body.coachId, 'coachId') || undefined, teamProfileId: optionalId(body.teamProfileId, 'teamProfileId') || undefined };
}
function parseClubRegistrationReplaceInput(raw: unknown): ClubRegistrationReplaceInput {
  if (!raw || typeof raw !== 'object') throw new HttpError(422, 'A replacement registration payload is required', 'INVALID_PAYLOAD');
  const body = raw as Record<string, unknown>;
  const competitionId = requiredId(body.competitionId, 'competitionId');
  const teamProfileId = optionalId(body.teamProfileId, 'teamProfileId') || undefined;
  if (!Array.isArray(body.registrations) || !body.registrations.length || body.registrations.length > MAX_REGISTRATION_ITEMS) {
    throw new HttpError(422, `registrations must contain 1-${MAX_REGISTRATION_ITEMS} selections`, 'INVALID_REGISTRATIONS');
  }
  // 替换接口的赛事和队伍作用域由外层请求体统一提供；兼容客户端清单项只携带项目、组别和运动员 ID。
  const registrations = body.registrations.map(item => {
    if (!item || typeof item !== 'object') return parseClubInput(item);
    const entry = item as Record<string, unknown>;
    return parseClubInput({
      ...entry,
      competitionId,
      ...(teamProfileId ? { teamProfileId } : {}),
    });
  });
  if (registrations.some(item => item.competitionId !== competitionId || (item.teamProfileId || undefined) !== teamProfileId)) {
    throw new HttpError(422, 'Every registration must use the selected competition and team', 'INVALID_REGISTRATIONS');
  }
  return { competitionId, teamProfileId, registrations };
}
async function getCompetition(env: Env, competitionId: string): Promise<Row> {
  const row = await env.REGISTRATION_DB.prepare('SELECT * FROM competitions WHERE id = ? LIMIT 1').bind(competitionId).first<Row>();
  if (!row) throw new HttpError(422, 'Competition does not exist', 'INVALID_COMPETITION');
  return row;
}
async function getEventGroup(env: Env, competitionId: string, eventId: string, groupId: string): Promise<Row> {
  const row = await env.REGISTRATION_DB.prepare(`SELECT e.*, g.id AS group_id, g.name AS group_name, g.gender AS group_gender, g.age_min, g.age_max, g.max_registrations, g.current_count
    FROM events e JOIN event_groups g ON g.event_id = e.id WHERE e.competition_id = ? AND e.id = ? AND g.id = ? LIMIT 1`).bind(competitionId, eventId, groupId).first<Row>();
  if (!row) throw new HttpError(422, 'Event and group must belong to the selected competition', 'INVALID_EVENT_GROUP');
  return row;
}
/**
 * 大集体门槛：每队 5 人及以上视为大集体，不设年龄分组（自由组队）
 */
const BIG_TEAM_MIN_SIZE = 5;

function isBigTeam(maxAthletes: unknown): boolean {
  const n = Number(maxAthletes);
  return Number.isFinite(n) && n >= BIG_TEAM_MIN_SIZE;
}

/**
 * ISO 8601 日期格式校验：YYYY-MM-DD，且能被 Date 正确解析
 * 防御场景：'not-a-date' / '2020-13-01' / '2050-12-31' / '9999-12-31' 等任意字符串
 * 必须与前端 src/lib/groupMatcher.ts 的 isValidISODate 保持完全一致
 */
function isValidISODate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return false;
  return d.toISOString().slice(0, 10) === value;
}

/**
 * 校验运动员是否可以报该组别。
 *
 * 跨组别规则（2026-08-29 修订，与前端 src/lib/groupMatcher.ts 保持一致）：
 *  - 5 人及以上大集体：不设年龄分组，自由组队 → 只校验性别，跳过年龄校验
 *  - 个人项目 / 2-4 人小集体：只允许报高，不许报低
 *      · 只校验年龄上限（年龄 ≤ age_max 即可），不校验下限
 *      · 年龄小的可升到更大年龄组；年龄大的严禁降组报更小的组
 *
 * @param group  事件 + 组别行（含 group_gender / age_min / age_max / max_athletes）
 * @param athlete 运动员行（含 gender / birth_date）
 * @param startDate 赛事开始日期，用于计算周岁
 * @param isIndividual 是否个人项目
 */
/**
 * 按赛事年份推算某年龄组的出生日期起始日（下限年份的 1 月 1 日）。
 * 规则：出生年份 = 赛事年份 − 年龄；年龄上限 age_max 对应最早出生年份。
 *  例：2026 年赛事，儿童乙组 10-12 岁 → 起始日 2014-01-01（2026 − 12）
 *      2027 年赛事自动变为 2015-01-01
 */
function birthStartOf(group: Row, startDate: string): string {
  const year = startDate ? new Date(startDate).getFullYear() : new Date().getFullYear();
  const ageMax = group.age_max === null || group.age_max === undefined ? null : Number(group.age_max);
  if (ageMax === null || !Number.isFinite(ageMax)) return '1900-01-01';
  return `${year - ageMax}-01-01`;
}

/** 年龄组的出生日期结束日：出生年份 = 赛事年份 − age_min，取该年 12 月 31 日 */
function birthEndOf(group: Row, startDate: string): string {
  const year = startDate ? new Date(startDate).getFullYear() : new Date().getFullYear();
  const ageMin = group.age_min === null || group.age_min === undefined ? null : Number(group.age_min);
  if (ageMin === null || !Number.isFinite(ageMin)) return `${year}-12-31`;
  return `${year - ageMin}-12-31`;
}

function assertEligible(group: Row, athlete: Row, startDate: string, isIndividual: boolean): void {
  if (group.group_gender && group.group_gender !== 'mixed' && athlete.gender !== group.group_gender) throw new HttpError(422, 'Athlete gender is not eligible for this group', 'ATHLETE_INELIGIBLE');
  // 大集体（5 人及以上）：不设年龄分组，自由组队，跳过年龄校验
  if (!isIndividual && isBigTeam(group.max_athletes)) return;
  const birthDate = String(athlete.birth_date || '');
  if (!birthDate) throw new HttpError(422, 'Athlete birth date is required', 'ATHLETE_INELIGIBLE');
  // ISO 日期合法性校验：防止 'not-a-date' / '2050-12-31' / '9999-12-31' 等任意字符串绕过年龄检查
  if (!isValidISODate(birthDate)) {
    throw new HttpError(422, `Athlete birth date is not a valid ISO date: ${birthDate}`, 'ATHLETE_INELIGIBLE');
  }
  // 报高不报低：出生日期须不早于该组起始日（起始日越早 = 年龄组越大）
  const start = birthStartOf(group, startDate);
  if (birthDate < start) {
    throw new HttpError(422, `Athlete birth date ${birthDate} is earlier than this group start date ${start} (only entering an older age group is allowed)`, 'ATHLETE_INELIGIBLE');
  }
  // 个人项目：不允许跨组别报名（2026-09-20 规则）—— 出生日期不得晚于该组结束日
  if (isIndividual) {
    const end = birthEndOf(group, startDate);
    if (birthDate > end) {
      throw new HttpError(422, `Individual events do not allow cross-group registration: athlete birth date ${birthDate} is later than this group end date ${end}`, 'ATHLETE_INELIGIBLE');
    }
  }
}
async function assertLimits(
  env: Env,
  input: ClubRegistrationInput,
  event: Row,
  clubId: string,
  excludeRegistrationIds: string[] = [],
  quotaReservations?: Map<string, number>,
  cache?: RegistrationBuildCache,
): Promise<void> {
  const count = input.athleteIds.length;
  // 上限：每队最多参赛人数
  if (count > Number(event.max_athletes)) throw new HttpError(422, 'Selected athletes exceed this event capacity', 'EVENT_ATHLETE_LIMIT');
  // 下限：集体套路类项目有最少人数要求（如 6-12 人 / 9-18 人）。
  // min_athletes 为 0 或缺省表示不限制，保持旧行为。
  const minAthletes = Number(event.min_athletes || 0);
  if (Number.isFinite(minAthletes) && minAthletes > 0 && count < minAthletes) {
    throw new HttpError(422, `This event requires at least ${minAthletes} athletes`, 'EVENT_ATHLETE_MIN');
  }
  // 集体项目（is_individual = 0）的限额按「队伍」计数；个人项目仍按报名记录（人）计数。
  // 队伍身份优先 team_profile_id，旧数据无队伍时回退 club_id，与 D1 触发器保持一致。
  const individualEvent = event.is_individual !== false && Number(event.is_individual) !== 0;
  const scopeTarget = input.teamProfileId || clubId;
  const exclusionKey = excludeRegistrationIds.join(',');
  const limitsKey = `${input.competitionId}:${input.eventId}:${input.groupId}:${scopeTarget}`;
  let limits = cache?.limits.get(limitsKey);
  if (!limits) {
    const result = await env.REGISTRATION_DB.prepare(`SELECT scope, target_id, max_registrations FROM limit_configs
      WHERE competition_id = ? AND ((scope = 'event' AND target_id = ?) OR (scope = 'group' AND target_id = ?) OR (scope = 'team' AND target_id = ?))`)
      .bind(input.competitionId, input.eventId, input.groupId, scopeTarget).all<Row>();
    limits = result.results || [];
    cache?.limits.set(limitsKey, limits);
  }
  for (const limit of limits) {
    const max = Number(limit.max_registrations);
    // 留空 / 0 表示不限制（与管理端界面文案一致）
    if (!Number.isFinite(max) || max <= 0) continue;
    const where = limit.scope === 'event' ? 'event_id = ?' : limit.scope === 'group' ? 'group_id = ?' : input.teamProfileId ? 'team_profile_id = ?' : 'club_id = ?';
    const target = limit.scope === 'event' ? input.eventId : limit.scope === 'group' ? input.groupId : scopeTarget;
    const exclusionSql = excludeRegistrationIds.length ? ` AND r.id NOT IN (${excludeRegistrationIds.map(() => '?').join(',')})` : '';
    /**
     * 限额口径（三种）：
     * - 集体项目（is_individual = 0）在项目/分组维度：语义为「每队最多报 N 队次」，
     *   只统计**当前队伍**在该项目/分组下已有的报名记录数，队伍之间互不影响。
     * - 个人项目在项目/分组维度：按全场报名记录数（人）统计，不做队伍过滤。
     * - 队伍维度（scope = 'team'）：按该队报名记录数统计。
     * 口径必须与 D1 触发器 trg_limit_configs_before_registration_* 完全一致。
     */
    const perTeamScope = !individualEvent && limit.scope !== 'team';
    const teamScopeSql = perTeamScope
      ? (input.teamProfileId
        ? ' AND r.team_profile_id = ?'
        : ' AND (r.team_profile_id IS NULL OR r.team_profile_id = \'\') AND r.club_id = ?')
      : '';
    const teamScopeParams: unknown[] = perTeamScope ? [input.teamProfileId || clubId] : [];
    const countExpr = 'COUNT(*)';
    const countKey = `${limit.scope}:${target}:${individualEvent ? 'individual' : 'team'}:${scopeTarget}:${excludeRegistrationIds.join(',')}`;
    let used = cache?.limitCounts.get(countKey);
    if (used === undefined) {
      const row = await env.REGISTRATION_DB.prepare(`SELECT ${countExpr} AS total FROM registrations r
        WHERE r.competition_id = ? AND ${where.replace(/^(\w+)/, 'r.$1')} AND r.status IN ('pending','confirmed')${exclusionSql}${teamScopeSql}`)
        .bind(input.competitionId, target, ...excludeRegistrationIds, ...teamScopeParams).first<Row>();
      used = Number(row?.total || 0);
      cache?.limitCounts.set(countKey, used);
    }
    // 同一份替换清单里的多项要互相预留名额，避免逐项校验时都看到旧记录被排除后的空位。
    const reservationKey = `${limit.scope}:${target}:${scopeTarget}`;
    const reserved = quotaReservations?.get(reservationKey) || 0;
    if (used + reserved >= max) {
      throw new HttpError(
        409,
        individualEvent ? 'Registration quota has been reached' : `每队在该项目最多可报 ${max} 队次，当前已达上限`,
        'REGISTRATION_QUOTA_EXCEEDED',
      );
    }
    quotaReservations?.set(reservationKey, reserved + 1);
  }

  // 队伍 × 项目 × 组别 组合限报（迁移 0020）：
  // 个人项目 group_id=具体组别 → 该队伍该组别报名记录数（一条=一人）；
  // 集体项目 group_id='' → 该队伍该项目报名记录数（一条=一队次）。
  // 口径与 trg_team_event_limits_before_registration_* 触发器一致。
  const teamKey = input.teamProfileId || clubId;
  let comboLimits = cache?.teamEventLimits.get(input.competitionId);
  if (!comboLimits) {
    const result = await env.REGISTRATION_DB.prepare(
      'SELECT team_key, event_id, group_id, max_registrations FROM team_event_limits WHERE competition_id = ?',
    ).bind(input.competitionId).all<Row>();
    comboLimits = result.results || [];
    cache?.teamEventLimits.set(input.competitionId, comboLimits);
  }
  for (const limit of comboLimits) {
    if (String(limit.event_id) !== input.eventId) continue;
    const limitGroupId = String(limit.group_id || '');
    if (limitGroupId && limitGroupId !== input.groupId) continue;
    const max = Number(limit.max_registrations);
    if (!Number.isFinite(max) || max <= 0) continue;
    const exclusionSql = excludeRegistrationIds.length
      ? ` AND r.id NOT IN (${excludeRegistrationIds.map(() => '?').join(',')})`
      : '';
    const countKey = `combo:${teamKey}:${input.eventId}:${limitGroupId || '*'}:${exclusionKey}`;
    let used = cache?.limitCounts.get(countKey);
    if (used === undefined) {
      const row = await env.REGISTRATION_DB.prepare(`SELECT COUNT(*) AS total FROM registrations r
        WHERE r.competition_id = ? AND r.event_id = ?
          AND COALESCE(NULLIF(r.team_profile_id, ''), r.club_id) = ?
          ${limitGroupId ? 'AND r.group_id = ?' : ''}
          AND r.status IN ('pending','confirmed')${exclusionSql}`)
        .bind(input.competitionId, input.eventId, teamKey, ...(limitGroupId ? [limitGroupId] : []), ...excludeRegistrationIds)
        .first<Row>();
      used = Number(row?.total || 0);
      cache?.limitCounts.set(countKey, used);
    }
    const reservationKey = `combo:${teamKey}:${input.eventId}:${limitGroupId || '*'}`;
    const reserved = quotaReservations?.get(reservationKey) || 0;
    if (used + reserved >= max) {
      const unit = individualEvent ? '人' : '队次';
      const scopeLabel = limitGroupId ? '该组别' : '该项目';
      throw new HttpError(
        409,
        `本队${scopeLabel}限报已达上限（每队最多 ${max} ${unit}）`,
        'TEAM_EVENT_LIMIT_EXCEEDED',
      );
    }
    quotaReservations?.set(reservationKey, reserved + 1);
  }
}
/**
 * 责任书签署兜底校验（仅新报名 create 路径启用）：
 * 队伍未签署《自愿参赛安全承诺责任书》时拒绝创建报名，防止前端绕过。
 * 已报名锁定 / 管理员解锁修改 / 重提 不调用此校验。
 */
async function assertAgreementSigned(env: Env, actor: SessionPrincipal, competitionId: string, teamProfileId?: string): Promise<void> {
  // 赛事关闭线上签署 → 直接放行（有的比赛不需要线上签署责任书）
  const comp = await env.REGISTRATION_DB.prepare(
    'SELECT liability_required FROM competitions WHERE id = ?',
  ).bind(competitionId).first<Row>();
  if (comp && Number(comp.liability_required) === 0) return;
  if (!teamProfileId) {
    throw new HttpError(422, '报名前请先以队伍为单位签署《自愿参赛安全承诺责任书》', 'AGREEMENT_NOT_SIGNED');
  }
  const signed = await env.REGISTRATION_DB.prepare(
    'SELECT 1 FROM liability_agreements WHERE club_id = ? AND competition_id = ? AND team_profile_id = ? LIMIT 1',
  ).bind(actor.userId, competitionId, teamProfileId).first<Row>();
  if (!signed) {
    throw new HttpError(422, '报名前请先以队伍为单位签署《自愿参赛安全承诺责任书》', 'AGREEMENT_NOT_SIGNED');
  }
}

export async function buildClubRegistration(
  env: Env,
  actor: SessionPrincipal,
  input: ClubRegistrationInput,
  excludeRegistrationIds: string[] = [],
  quotaReservations?: Map<string, number>,
  options: { lockDeadline?: boolean; requireAgreement?: boolean; cache?: RegistrationBuildCache } = {},
): Promise<{ registration: Row; athletes: Row[] }> {
  const cache = options.cache || createRegistrationBuildCache();
  const exclusionKey = excludeRegistrationIds.join(',');

  let competition = cache.competitions.get(input.competitionId);
  if (!competition) {
    competition = await getCompetition(env, input.competitionId);
    cache.competitions.set(input.competitionId, competition);
  }
  assertCompetitionOpen(competition, new Date(), { lockDeadline: options.lockDeadline !== false });
  if (options.requireAgreement) await assertAgreementSigned(env, actor, input.competitionId, input.teamProfileId);

  const eventKey = `${input.competitionId}:${input.eventId}:${input.groupId}`;
  let event = cache.eventGroups.get(eventKey);
  if (!event) {
    event = await getEventGroup(env, input.competitionId, input.eventId, input.groupId);
    cache.eventGroups.set(eventKey, event);
  }

  let club = cache.clubs.get(actor.userId);
  if (!club) {
    club = await env.REGISTRATION_DB.prepare('SELECT club_name FROM clubs WHERE id = ? AND is_approved = 1').bind(actor.userId).first<Row>();
    if (club) cache.clubs.set(actor.userId, club);
  }
  if (!club) throw new HttpError(403, 'Club is not approved', 'CLUB_NOT_ELIGIBLE');

  if (input.teamProfileId) {
    const teamKey = `${actor.userId}:${input.competitionId}:${input.teamProfileId}`;
    let team = cache.teams.get(teamKey);
    if (!team) {
      team = await env.REGISTRATION_DB.prepare('SELECT id FROM team_profiles WHERE id = ? AND club_id = ? AND competition_id = ?').bind(input.teamProfileId, actor.userId, input.competitionId).first<Row>();
      if (team) cache.teams.set(teamKey, team);
    }
    if (!team) throw new HttpError(422, 'Team does not belong to this club and competition', 'INVALID_OWNED_REFERENCE');
  }

  if (input.coachId) {
    const coachKey = `${actor.userId}:${input.competitionId}:${input.coachId}`;
    let coach = cache.coaches.get(coachKey);
    if (!coach) {
      coach = await env.REGISTRATION_DB.prepare('SELECT id, name FROM coaches WHERE id = ? AND club_id = ? AND competition_id = ?').bind(input.coachId, actor.userId, input.competitionId).first<Row>();
      if (coach) cache.coaches.set(coachKey, coach);
    }
    if (!coach) throw new HttpError(422, 'Coach does not belong to this club and competition', 'INVALID_OWNED_REFERENCE');
  }

  const missingAthleteIds = input.athleteIds.filter(id => !cache.athletes.has(id));
  if (missingAthleteIds.length) {
    const placeholders = missingAthleteIds.map(() => '?').join(',');
    const rows = await env.REGISTRATION_DB.prepare(`SELECT id, name, gender, birth_date, team_profile_id FROM athletes WHERE id IN (${placeholders}) AND club_id = ? AND competition_id = ?`)
      .bind(...missingAthleteIds, actor.userId, input.competitionId).all<Row>();
    for (const row of rows.results || []) cache.athletes.set(String(row.id), row);
  }
  const athletes = input.athleteIds.map(id => cache.athletes.get(id)).filter((row): row is Row => Boolean(row));
  if (athletes.length !== input.athleteIds.length) throw new HttpError(422, 'Every athlete must belong to the current club and competition', 'INVALID_ATHLETE_OWNERSHIP');

  const isIndividual = event.is_individual !== false && Number(event.is_individual) !== 0;
  for (const athlete of athletes) {
    if (input.teamProfileId && athlete.team_profile_id !== input.teamProfileId) throw new HttpError(422, 'Athlete does not belong to the selected team', 'INVALID_ATHLETE_OWNERSHIP');
    assertEligible(event, athlete, String(competition.start_date), isIndividual);

    const duplicateKey = `${athlete.id}:${input.eventId}:${exclusionKey}`;
    let duplicate = cache.duplicates.get(duplicateKey);
    if (duplicate === undefined) {
      const exclusionSql = excludeRegistrationIds.length ? ` AND r.id NOT IN (${excludeRegistrationIds.map(() => '?').join(',')})` : '';
      duplicate = await env.REGISTRATION_DB.prepare(`SELECT r.id FROM registration_athletes ra JOIN registrations r ON r.id = ra.registration_id
        WHERE ra.athlete_id = ? AND r.competition_id = ? AND r.event_id = ? AND r.status IN ('pending','confirmed')${exclusionSql} LIMIT 1`)
        .bind(athlete.id, input.competitionId, input.eventId, ...excludeRegistrationIds).first<Row>() || null;
      cache.duplicates.set(duplicateKey, duplicate);
    }
    if (duplicate) throw new HttpError(409, 'An athlete is already entered in this event', 'DUPLICATE_ENTRY');

    const max = Number(isIndividual ? competition.max_individual_events || 0 : competition.max_team_events || 0);
    if (max > 0) {
      const quotaCountKey = `${athlete.id}:${isIndividual ? 'individual' : 'team'}:${exclusionKey}`;
      let used = cache.athleteQuotaCounts.get(quotaCountKey);
      if (used === undefined) {
        const exclusionSql = excludeRegistrationIds.length ? ` AND r.id NOT IN (${excludeRegistrationIds.map(() => '?').join(',')})` : '';
        const row = await env.REGISTRATION_DB.prepare(`SELECT COUNT(DISTINCT r.event_id) AS total
          FROM registration_athletes ra
          JOIN registrations r ON r.id = ra.registration_id
          JOIN events historical_event ON historical_event.id = r.event_id
          WHERE ra.athlete_id = ? AND r.competition_id = ? AND r.status IN ('pending','confirmed')
            AND historical_event.is_individual = ?${exclusionSql}`)
          .bind(athlete.id, input.competitionId, isIndividual ? 1 : 0, ...excludeRegistrationIds).first<Row>();
        used = Number(row?.total || 0);
        cache.athleteQuotaCounts.set(quotaCountKey, used);
      }
      const quotaKey = `${athlete.id}:${isIndividual ? 'individual' : 'team'}`;
      const reserved = quotaReservations?.get(quotaKey) || 0;
      if (used + reserved >= max) {
        throw new HttpError(
          409,
          isIndividual ? 'Individual event quota has been reached' : 'Team event quota has been reached',
          isIndividual ? 'INDIVIDUAL_EVENT_QUOTA_EXCEEDED' : 'TEAM_EVENT_QUOTA_EXCEEDED',
        );
      }
      quotaReservations?.set(quotaKey, reserved + 1);
    }
  }

  // 混合组必须男女都有：按组别名含「混合」或组别性别为 mixed 判定
  const groupIsMixed = String(event.group_name || '').includes('混合') || String(event.group_gender || '').toLowerCase() === 'mixed';
  if (groupIsMixed) {
    const genders = new Set(athletes.map(a => String(a.gender || '').toLowerCase()));
    if (!genders.has('male') || !genders.has('female')) {
      throw new HttpError(422, '混合组必须至少包含一名男运动员和一名女运动员，请调整队员', 'MIXED_GROUP_NEEDS_BOTH_GENDERS');
    }
  }

  await assertLimits(env, input, event, actor.userId, excludeRegistrationIds, quotaReservations, cache);

  let coach: Row | null = null;
  if (input.coachId) {
    coach = cache.coaches.get(input.coachId) || null;
    if (!coach) {
      coach = await env.REGISTRATION_DB.prepare('SELECT name FROM coaches WHERE id = ?').bind(input.coachId).first<Row>();
      if (coach) cache.coaches.set(input.coachId, coach);
    }
  }
  return { athletes, registration: { id: crypto.randomUUID(), competition_id: input.competitionId, club_id: actor.userId, team_profile_id: input.teamProfileId || null, club_name: String(club.club_name), event_id: input.eventId, event_name: String(event.name), group_id: input.groupId, group_name: String(event.group_name), athletes: JSON.stringify(input.athleteIds.map(athleteId => ({ athleteId, name: cache.athletes.get(athleteId)?.name }))), coach_id: input.coachId || null, coach_name: coach?.name || null, status: 'pending' } };
}

async function cachedResponse(env: Env, actorType: string, actorId: string, operation: string, key: string | null): Promise<{ status: number; data: unknown } | null> {
  if (!key) return null;
  const cached = await env.REGISTRATION_DB.prepare('SELECT response_status, response_json FROM workflow_idempotency WHERE actor_type = ? AND actor_id = ? AND operation = ? AND idempotency_key = ?')
    .bind(actorType, actorId, operation, key).first<Row>();
  return cached ? { status: Number(cached.response_status), data: JSON.parse(String(cached.response_json)) } : null;
}
async function saveResponse(env: Env, actorType: string, actorId: string, operation: string, key: string | null, status: number, data: unknown): Promise<void> {
  if (!key) return;
  await env.REGISTRATION_DB.prepare(`INSERT OR IGNORE INTO workflow_idempotency (actor_type, actor_id, idempotency_key, operation, response_status, response_json)
    VALUES (?, ?, ?, ?, ?, ?)`).bind(actorType, actorId, key, operation, status, JSON.stringify(data)).run();
}
function idempotencyKey(request: Request): string | null {
  const key = request.headers.get('Idempotency-Key');
  if (!key) return null;
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) throw new HttpError(422, 'Invalid Idempotency-Key header', 'INVALID_IDEMPOTENCY_KEY');
  return key;
}

export async function createClubRegistration(request: Request, env: Env, actor: SessionPrincipal, requestId: string): Promise<{ status: number; data: unknown }> {
  const key = idempotencyKey(request); const operation = 'club.registration.create';
  const cached = await cachedResponse(env, actor.role, actor.userId, operation, key); if (cached) return cached;
  // 新报名必须先签署责任书（仅 create 路径；replace/update/resubmit 不卡）
  const prepared = await buildClubRegistration(env, actor, parseClubInput(await readJson(request, MAX_MUTATION_BYTES)), [], undefined, { requireAgreement: true });
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [env.REGISTRATION_DB.prepare(`INSERT INTO registrations (id,competition_id,club_id,team_profile_id,club_name,event_id,event_name,group_id,group_name,athletes,coach_id,coach_name,status,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(prepared.registration.id, prepared.registration.competition_id, prepared.registration.club_id, prepared.registration.team_profile_id, prepared.registration.club_name, prepared.registration.event_id, prepared.registration.event_name, prepared.registration.group_id, prepared.registration.group_name, prepared.registration.athletes, prepared.registration.coach_id, prepared.registration.coach_name, 'confirmed', now, now)];
  for (const athlete of prepared.athletes) statements.push(env.REGISTRATION_DB.prepare('INSERT INTO registration_athletes (registration_id, athlete_id) VALUES (?, ?)').bind(prepared.registration.id, athlete.id));
  statements.push(env.REGISTRATION_DB.prepare(`INSERT INTO registration_state_transitions (id,registration_type,registration_id,from_status,to_status,actor_type,actor_id,request_id,reason) VALUES (?,'club',?,NULL,'confirmed','system',NULL,?,'club_submission_auto_confirmed')`).bind(crypto.randomUUID(), prepared.registration.id, requestId));
  await env.REGISTRATION_DB.batch(statements);
  const data = { id: prepared.registration.id, status: 'confirmed' }; await saveResponse(env, actor.role, actor.userId, operation, key, 201, data);
  await audit(env, requestId, request, actor, operation, 'registrations', String(prepared.registration.id)); return { status: 201, data };
}

/**
 * 整单替换的校验数据一次性预加载。
 * 原逐项校验中 duplicates / athleteQuotaCounts / limits / limitCounts 的缓存 key 含
 * 「运动员×项目」「项目×组别」，大量清单几乎全不命中，86 项会产生 300~600 次跨区域 D1 往返，
 * 超过网关 100s 触发 524。这里用固定 6 条 SQL 把所有会被查询的 key 预先灌满，
 * buildClubRegistration / assertLimits 无需改动即变成纯内存校验。
 * 填值严格等价于各自原 SQL（含 existingIds 排除、按队去重计数、status 过滤）。
 */
async function preloadReplaceValidationCache(
  env: Env,
  cache: RegistrationBuildCache,
  competitionId: string,
  clubId: string,
  registrations: ClubRegistrationInput[],
  excludeRegistrationIds: string[],
): Promise<void> {
  const exclusionKey = excludeRegistrationIds.join(',');
  const exclusionSql = excludeRegistrationIds.length
    ? ` AND r.id NOT IN (${excludeRegistrationIds.map(() => '?').join(',')})`
    : '';
  const excluded = excludeRegistrationIds;

  // 1) 全赛事有效报名（排除本次要替换的旧记录）——用于限报计数、重复报名
  const existingRows = await env.REGISTRATION_DB.prepare(
    `SELECT r.id, r.event_id, r.group_id, r.team_profile_id, r.club_id
     FROM registrations r
     WHERE r.competition_id = ? AND r.status IN ('pending','confirmed')${exclusionSql}`
  ).bind(competitionId, ...excluded).all<Row>();
  const existingRegs = existingRows.results || [];

  // 2) 已存在的 (运动员, 项目) 组合：原查询为 LIMIT 1，只需知道是否存在。
  // 查全赛事分组，避免 IN 列表参数逼近 D1 上限；赛事报名量仅数百条。
  const conflictRows = await env.REGISTRATION_DB.prepare(
    `SELECT ra.athlete_id, r.event_id, MIN(r.id) AS id
     FROM registration_athletes ra JOIN registrations r ON r.id = ra.registration_id
     WHERE r.competition_id = ? AND r.status IN ('pending','confirmed')${exclusionSql}
     GROUP BY ra.athlete_id, r.event_id`
  ).bind(competitionId, ...excluded).all<Row>();
  const conflictMap = new Map<string, Row>();
  for (const row of conflictRows.results || []) {
    conflictMap.set(`${String(row.athlete_id)}:${String(row.event_id)}`, { id: String(row.id) } as Row);
  }

  // 3) 每个运动员已报的个人 / 集体项目数（与原 SQL 的 is_individual = 1 / = 0 两次查询等价）
  const quotaMaps: Record<'individual' | 'team', Map<string, number>> = { individual: new Map(), team: new Map() };
  for (const [kind, flag] of [['individual', 1], ['team', 0]] as const) {
    const rows = await env.REGISTRATION_DB.prepare(
      `SELECT ra.athlete_id, COUNT(DISTINCT r.event_id) AS total
       FROM registration_athletes ra
       JOIN registrations r ON r.id = ra.registration_id
       JOIN events e ON e.id = r.event_id
       WHERE r.competition_id = ? AND r.status IN ('pending','confirmed')${exclusionSql}
         AND e.is_individual = ?
       GROUP BY ra.athlete_id`
    ).bind(competitionId, ...excluded, flag).all<Row>();
    for (const row of rows.results || []) quotaMaps[kind].set(String(row.athlete_id), Number(row.total || 0));
  }

  // 4) 赛事下全部限报配置（通常个位数）
  const [limitRows, comboLimitRows] = await Promise.all([
    env.REGISTRATION_DB.prepare(
      'SELECT scope, target_id, max_registrations FROM limit_configs WHERE competition_id = ?'
    ).bind(competitionId).all<Row>(),
    env.REGISTRATION_DB.prepare(
      'SELECT team_key, event_id, group_id, max_registrations FROM team_event_limits WHERE competition_id = ?'
    ).bind(competitionId).all<Row>(),
  ]);
  const allLimits = limitRows.results || [];
  const comboLimits = comboLimitRows.results || [];
  cache.teamEventLimits.set(competitionId, comboLimits);

  // 5) 逐项把「会被查询的 key」全部预填，保证后续校验不再打 D1
  for (const item of registrations) {
    const scopeTarget = item.teamProfileId || clubId;
    for (const athleteId of item.athleteIds) {
      const dupKey = `${athleteId}:${item.eventId}:${exclusionKey}`;
      if (!cache.duplicates.has(dupKey)) cache.duplicates.set(dupKey, conflictMap.get(`${athleteId}:${item.eventId}`) || null);
      cache.athleteQuotaCounts.set(`${athleteId}:individual:${exclusionKey}`, quotaMaps.individual.get(athleteId) || 0);
      cache.athleteQuotaCounts.set(`${athleteId}:team:${exclusionKey}`, quotaMaps.team.get(athleteId) || 0);
    }
    const limitsKey = `${competitionId}:${item.eventId}:${item.groupId}:${scopeTarget}`;
    if (!cache.limits.has(limitsKey)) {
      cache.limits.set(limitsKey, allLimits.filter(limit =>
        (limit.scope === 'event' && limit.target_id === item.eventId) ||
        (limit.scope === 'group' && limit.target_id === item.groupId) ||
        (limit.scope === 'team' && limit.target_id === scopeTarget)));
    }
    const event = cache.eventGroups.get(`${competitionId}:${item.eventId}:${item.groupId}`);
    const individualEvent = !event || (event.is_individual !== false && Number(event.is_individual) !== 0);
    for (const limit of cache.limits.get(limitsKey) || []) {
      const scope = String(limit.scope);
      const target = scope === 'event' ? item.eventId : scope === 'group' ? item.groupId : scopeTarget;
      const countKey = `${scope}:${target}:${individualEvent ? 'individual' : 'team'}:${scopeTarget}:${exclusionKey}`;
      if (cache.limitCounts.has(countKey)) continue;
      const matched = existingRegs.filter(row => {
        if (scope === 'event') return String(row.event_id) === target;
        if (scope === 'group') return String(row.group_id) === target;
        return item.teamProfileId
          ? String(row.team_profile_id || '') === target
          : String(row.club_id) === target;
      });
      /**
       * 口径与 assertLimits 一致：
       * - 集体项目（is_individual = 0）在项目/分组维度 = 该队已报队次数（不跨队去重）
       * - 个人项目 / 队伍维度 = 记录数
       * existingRegs 是全赛事记录，集体项目的 event/group 维度必须再按「本队」过滤，
       * 否则会把其他队伍的记录算进本队配额。
       */
      const total = (!individualEvent && scope !== 'team')
        ? matched.filter(row => (item.teamProfileId
            ? String(row.team_profile_id || '') === item.teamProfileId
            : String(row.club_id) === clubId)).length
        : matched.length;
      cache.limitCounts.set(countKey, total);
    }
    // 组合限报（队伍×项目×组别）计数预填，口径与 assertLimits / 触发器一致
    for (const tel of comboLimits) {
      if (String(tel.event_id) !== item.eventId) continue;
      const telGroupId = String(tel.group_id || '');
      if (telGroupId && telGroupId !== item.groupId) continue;
      const telCountKey = `combo:${scopeTarget}:${item.eventId}:${telGroupId || '*'}:${exclusionKey}`;
      if (cache.limitCounts.has(telCountKey)) continue;
      const total = existingRegs.filter(row => {
        const rowTeamKey = String(row.team_profile_id || '') || String(row.club_id);
        return rowTeamKey === scopeTarget
          && String(row.event_id) === item.eventId
          && (!telGroupId || String(row.group_id) === telGroupId);
      }).length;
      cache.limitCounts.set(telCountKey, total);
    }
  }
}

/**
 * 整单替换 / 批量新增共用的只读数据预加载。
 * 把赛事、项目分组、俱乐部、队伍、教练、运动员一次性灌进 cache，
 * 后续逐项校验全部走内存，避免 N 次跨区域 D1 往返。
 */
async function preloadRegistrationReadCache(
  env: Env,
  cache: RegistrationBuildCache,
  competitionId: string,
  clubId: string,
  teamProfileId: string | undefined,
): Promise<void> {
  const competition = await getCompetition(env, competitionId);
  cache.competitions.set(competitionId, competition);
  const club = await env.REGISTRATION_DB.prepare('SELECT club_name FROM clubs WHERE id = ? AND is_approved = 1').bind(clubId).first<Row>();
  if (club) cache.clubs.set(clubId, club);
  if (teamProfileId) {
    const team = await env.REGISTRATION_DB.prepare('SELECT id FROM team_profiles WHERE id = ? AND club_id = ? AND competition_id = ?')
      .bind(teamProfileId, clubId, competitionId).first<Row>();
    if (team) cache.teams.set(`${clubId}:${competitionId}:${teamProfileId}`, team);
  }
  // 按「赛事 / 俱乐部」全量预加载，不用 IN(...) 拼接：D1 单查询最多 100 个绑定参数，
  // 200 项清单的去重运动员数很容易超限；全量行数仅数百，且缓存 key 精确到行，不会串数据。
  const eventRows = await env.REGISTRATION_DB.prepare(`SELECT e.*, g.id AS group_id, g.name AS group_name, g.gender AS group_gender, g.age_min, g.age_max, g.max_registrations, g.current_count
    FROM events e JOIN event_groups g ON g.event_id = e.id
    WHERE e.competition_id = ?`).bind(competitionId).all<Row>();
  for (const row of eventRows.results || []) cache.eventGroups.set(`${competitionId}:${row.id}:${row.group_id}`, row);
  const athleteRows = await env.REGISTRATION_DB.prepare(
    'SELECT id, name, gender, birth_date, team_profile_id FROM athletes WHERE club_id = ? AND competition_id = ?'
  ).bind(clubId, competitionId).all<Row>();
  for (const row of athleteRows.results || []) cache.athletes.set(String(row.id), row);
  const coachRows = await env.REGISTRATION_DB.prepare(
    'SELECT id, name FROM coaches WHERE club_id = ? AND competition_id = ?'
  ).bind(clubId, competitionId).all<Row>();
  for (const row of coachRows.results || []) {
    const coachId = String(row.id);
    cache.coaches.set(coachId, row);
    cache.coaches.set(`${clubId}:${competitionId}:${coachId}`, row);
  }
}

export async function replaceClubRegistrations(request: Request, env: Env, actor: SessionPrincipal, requestId: string): Promise<{ status: number; data: unknown }> {
  const key = idempotencyKey(request); const operation = 'club.registration.replace';
  const cached = await cachedResponse(env, actor.role, actor.userId, operation, key); if (cached) return cached;
  const input = parseClubRegistrationReplaceInput(await readJson(request, MAX_MUTATION_BYTES));
  const scope = input.teamProfileId || '';
  // 自助修改窗口内，俱乐部可直接整单替换；窗口关闭后仍须管理员解锁（管理员特权保留）。
  const competition = await getCompetition(env, input.competitionId);
  const selfEdit = evaluateSelfEditWindow(competition);
  if (!selfEdit.ok) {
    const unlock = await env.REGISTRATION_DB.prepare(`SELECT 1 FROM club_registration_edit_unlocks
      WHERE competition_id = ? AND club_id = ? AND team_scope = ? LIMIT 1`).bind(input.competitionId, actor.userId, scope).first<Row>();
    if (!unlock) throw new HttpError(409, 'Self-service edit window is closed and this registration is not unlocked by an administrator', 'SELF_EDIT_CLOSED');
  }
  const existing = await env.REGISTRATION_DB.prepare(`SELECT id, status FROM registrations
    WHERE competition_id = ? AND club_id = ? AND COALESCE(team_profile_id, '') = ?`).bind(input.competitionId, actor.userId, scope).all<Row>();
  const existingIds = (existing.results || []).map(row => String(row.id));

  // 整单替换只读数据预加载：86 项逐项重复查赛事/项目/运动员会让请求超过网关 100s 限制。
  const cache = createRegistrationBuildCache();
  await preloadRegistrationReadCache(env, cache, input.competitionId, actor.userId, input.teamProfileId);

  // 86 项级整单：一次性预灌全部校验缓存，后续逐项循环纯内存，不再产生跨区域 D1 往返。
  await preloadReplaceValidationCache(env, cache, input.competitionId, actor.userId, input.registrations, existingIds);

  const prepared = [] as Array<{ registration: Row; athletes: Row[] }>;
  // 同一份替换清单会在删除旧记录前逐项预校验，预留计数防止多项合计绕过个人/集体限额。
  const quotaReservations = new Map<string, number>();
  const seenEntries = new Set<string>();
  const seenAthleteEvents = new Set<string>();
  for (const item of input.registrations) {
    const entryKey = `${item.eventId}:${item.groupId}:${[...item.athleteIds].sort().join(',')}`;
    if (seenEntries.has(entryKey)) throw new HttpError(409, 'Duplicate registration selections are not allowed', 'DUPLICATE_ENTRY');
    seenEntries.add(entryKey);
    for (const athleteId of item.athleteIds) {
      const athleteEventKey = `${athleteId}:${item.eventId}`;
      if (seenAthleteEvents.has(athleteEventKey)) throw new HttpError(409, 'An athlete may only enter an event once', 'DUPLICATE_ENTRY');
      seenAthleteEvents.add(athleteEventKey);
    }
    // replace 是「修改已提交报名」路径：已通过自助窗口或管理员解锁校验，
    // 不再重复卡报名截止时间（与 update/adminManage 的 lockDeadline:false 语义一致）。
    prepared.push(await buildClubRegistration(env, actor, item, existingIds, quotaReservations, { cache, lockDeadline: false }));
  }
  const now = new Date().toISOString();
  /**
   * 写入必须拆成「先删后插」两个批次。
   *
   * 原因：D1 的 batch() 并行执行语句，DELETE 旧记录与 INSERT 新记录同时在跑时，
   * 触发器 trg_registration_athlete_duplicate_event（BEFORE INSERT ON registration_athletes）
   * 会在插入新关联行时查到「旧记录尚未删除」，把**同一运动员同一项目的重新报名**
   * （replace 场景的正常情况）误判为重复，RAISE(ABORT,'DUPLICATE_ENTRY') → 整批回滚 → 500。
   * 拆批后 DELETE 一定先完成，触发器检查时旧记录已不存在。
   */
  const deleteStatements: D1PreparedStatement[] = [env.REGISTRATION_DB.prepare(`UPDATE order_books SET is_stale = 1, stale_at = ? WHERE competition_id = ? AND is_current = 1`).bind(now, input.competitionId)];
  for (const row of existing.results || []) {
    const registrationId = String(row.id);
    deleteStatements.push(env.REGISTRATION_DB.prepare(`INSERT INTO registration_state_transitions
      (id,registration_type,registration_id,from_status,to_status,actor_type,actor_id,request_id,reason)
      VALUES (?,'club',? ,?,'rejected','club',?,?, 'club_registration_replaced')`).bind(crypto.randomUUID(), registrationId, row.status, actor.userId, requestId));
    deleteStatements.push(env.REGISTRATION_DB.prepare('DELETE FROM order_book_entries WHERE registration_id = ?').bind(registrationId));
    // registration_athletes 对 registrations 是 ON DELETE RESTRICT，必须先删关联行
    deleteStatements.push(env.REGISTRATION_DB.prepare('DELETE FROM registration_athletes WHERE registration_id = ?').bind(registrationId));
    deleteStatements.push(env.REGISTRATION_DB.prepare('DELETE FROM registrations WHERE id = ? AND club_id = ?').bind(registrationId, actor.userId));
  }
  const insertStatements: D1PreparedStatement[] = [];
  for (const item of prepared) {
    insertStatements.push(env.REGISTRATION_DB.prepare(`INSERT INTO registrations
      (id,competition_id,club_id,team_profile_id,club_name,event_id,event_name,group_id,group_name,athletes,coach_id,coach_name,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(item.registration.id, item.registration.competition_id, item.registration.club_id, item.registration.team_profile_id, item.registration.club_name, item.registration.event_id, item.registration.event_name, item.registration.group_id, item.registration.group_name, item.registration.athletes, item.registration.coach_id, item.registration.coach_name, 'confirmed', now, now));
    for (const athlete of item.athletes) insertStatements.push(env.REGISTRATION_DB.prepare('INSERT INTO registration_athletes (registration_id, athlete_id) VALUES (?, ?)').bind(item.registration.id, athlete.id));
    insertStatements.push(env.REGISTRATION_DB.prepare(`INSERT INTO registration_state_transitions
      (id,registration_type,registration_id,from_status,to_status,actor_type,actor_id,request_id,reason)
      VALUES (?,'club',?,NULL,'confirmed','club',?,?, 'club_registration_replaced')`).bind(crypto.randomUUID(), item.registration.id, actor.userId, requestId));
  }
  insertStatements.push(env.REGISTRATION_DB.prepare('DELETE FROM club_registration_edit_unlocks WHERE competition_id = ? AND club_id = ? AND team_scope = ?').bind(input.competitionId, actor.userId, scope));

  const totalStatements = deleteStatements.length + insertStatements.length;
  if (totalStatements > MAX_ATOMIC_REGISTRATION_STATEMENTS) {
    throw new HttpError(413, `本次报名修改涉及 ${totalStatements} 条数据操作，超过单次原子提交上限，请分批保存`, 'REGISTRATION_BATCH_TOO_LARGE');
  }
  // D1 batch() 在单批内原子执行；D1 会按数组顺序执行语句，先完成删除再插入，
  // 触发器不会把替换误判为重复，且任一语句失败都会整体回滚。
  await env.REGISTRATION_DB.batch([...deleteStatements, ...insertStatements]);
  const data = { replaced: prepared.length, deleted: (existing.results || []).length, status: 'confirmed' };
  await saveResponse(env, actor.role, actor.userId, operation, key, 200, data);
  await audit(env, requestId, request, actor, operation, 'registrations', undefined, { competitionId: input.competitionId, teamProfileId: input.teamProfileId || null, replaced: prepared.length });
  return { status: 200, data };
}

/**
 * 批量新增报名（正常报名路径，一次请求提交 N 项）。
 *
 * 与 replace 的差异：
 * - 只新增，不删除：不会碰已有报名记录（excludeRegistrationIds 恒为空）
 * - 不要求管理员解锁：走正常报名流程，需已签署责任书
 * - 单事务写入：全部校验通过后一次 batch 落库，失败整体回滚，不会半截数据
 *
 * 性能：复用 replace 已验证的预加载架构，D1 往返与项数无关（固定约 20 次），
 * 200 项从「串行 200 次请求 × 12 次往返 = 2400 次」降到约 20 次，往返从数分钟降到数秒。
 */
export async function batchCreateClubRegistrations(request: Request, env: Env, actor: SessionPrincipal, requestId: string): Promise<{ status: number; data: unknown }> {
  const key = idempotencyKey(request); const operation = 'club.registration.batch';
  const cached = await cachedResponse(env, actor.role, actor.userId, operation, key); if (cached) return cached;
  const input = parseClubRegistrationReplaceInput(await readJson(request, MAX_MUTATION_BYTES));
  const scope = input.teamProfileId || '';

  const cache = createRegistrationBuildCache();
  await preloadRegistrationReadCache(env, cache, input.competitionId, actor.userId, input.teamProfileId);

  // 责任书卡点：与单条 create 一致，队伍未签署则整批拒绝
  await assertAgreementSigned(env, actor, input.competitionId, input.teamProfileId);

  // 校验数据一次性预灌：重复报名 / 运动员项目配额 / 限报计数
  await preloadReplaceValidationCache(env, cache, input.competitionId, actor.userId, input.registrations, []);

  const prepared = [] as Array<{ registration: Row; athletes: Row[] }>;
  const seenEntries = new Set<string>();
  const seenAthleteEvents = new Set<string>();
  // 同一批次内的多项要互相预留名额，否则批量提交会绕过「限报 N 队/组」的额度。
  // 这与 replaceClubRegistrations 的 quotaReservations 语义保持一致。
  const quotaReservations = new Map<string, number>();
  for (const item of input.registrations) {
    const entryKey = `${item.eventId}:${item.groupId}:${[...item.athleteIds].sort().join(',')}`;
    if (seenEntries.has(entryKey)) throw new HttpError(409, 'Duplicate registration selections are not allowed', 'DUPLICATE_ENTRY');
    seenEntries.add(entryKey);
    for (const athleteId of item.athleteIds) {
      const athleteEventKey = `${athleteId}:${item.eventId}`;
      if (seenAthleteEvents.has(athleteEventKey)) throw new HttpError(409, 'An athlete may only enter an event once', 'DUPLICATE_ENTRY');
      seenAthleteEvents.add(athleteEventKey);
    }
    prepared.push(await buildClubRegistration(env, actor, item, [], quotaReservations, { cache }));
  }

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  for (const item of prepared) {
    statements.push(env.REGISTRATION_DB.prepare(`INSERT INTO registrations
      (id,competition_id,club_id,team_profile_id,club_name,event_id,event_name,group_id,group_name,athletes,coach_id,coach_name,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(item.registration.id, item.registration.competition_id, item.registration.club_id, item.registration.team_profile_id, item.registration.club_name, item.registration.event_id, item.registration.event_name, item.registration.group_id, item.registration.group_name, item.registration.athletes, item.registration.coach_id, item.registration.coach_name, 'confirmed', now, now));
    for (const athlete of item.athletes) statements.push(env.REGISTRATION_DB.prepare('INSERT INTO registration_athletes (registration_id, athlete_id) VALUES (?, ?)').bind(item.registration.id, athlete.id));
    statements.push(env.REGISTRATION_DB.prepare(`INSERT INTO registration_state_transitions
      (id,registration_type,registration_id,from_status,to_status,actor_type,actor_id,request_id,reason)
      VALUES (?,'club',?,NULL,'confirmed','system',NULL,?,'club_submission_auto_confirmed')`).bind(crypto.randomUUID(), item.registration.id, requestId));
  }
  // 一次事务写入全部报名；D1 batch 单次调用上限 1000 条语句，超过则分批。
  for (let index = 0; index < statements.length; index += 1000) {
    await env.REGISTRATION_DB.batch(statements.slice(index, index + 1000));
  }
  const data = { created: prepared.length, status: 'confirmed' };
  await saveResponse(env, actor.role, actor.userId, operation, key, 201, data);
  await audit(env, requestId, request, actor, operation, 'registrations', undefined, { competitionId: input.competitionId, teamProfileId: input.teamProfileId || null, created: prepared.length });
  return { status: 201, data };
}

export async function adminUnlockClubRegistration(request: Request, env: Env, actor: SessionPrincipal, requestId: string): Promise<{ status: number; data: unknown }> {
  const body = await readJson<Record<string, unknown>>(request, MAX_MUTATION_BYTES);
  const competitionId = requiredId(body.competitionId, 'competitionId');
  const clubId = requiredId(body.clubId, 'clubId');
  const teamProfileId = optionalId(body.teamProfileId, 'teamProfileId');
  const scope = teamProfileId || '';
  const count = await env.REGISTRATION_DB.prepare(`SELECT COUNT(*) AS total FROM registrations
    WHERE competition_id = ? AND club_id = ? AND COALESCE(team_profile_id, '') = ?`).bind(competitionId, clubId, scope).first<Row>();
  if (!Number(count?.total || 0)) throw new HttpError(404, 'No submitted registrations found for this team', 'NOT_FOUND');
  const now = new Date().toISOString();
  await env.REGISTRATION_DB.prepare(`INSERT INTO club_registration_edit_unlocks
    (competition_id,club_id,team_scope,unlocked_by,unlocked_at) VALUES (?,?,?,?,?)
    ON CONFLICT(competition_id,club_id,team_scope) DO UPDATE SET unlocked_by=excluded.unlocked_by, unlocked_at=excluded.unlocked_at`).bind(competitionId, clubId, scope, actor.userId, now).run();
  await audit(env, requestId, request, actor, 'admin.club_registration.unlock', 'registrations', undefined, { competitionId, clubId, teamProfileId: teamProfileId || null });
  return { status: 200, data: { competitionId, clubId, teamProfileId, unlocked: true, unlockedAt: now } };
}

export async function updateClubRegistration(request: Request, env: Env, actor: SessionPrincipal, registrationId: string, requestId: string): Promise<{ status: number; data: unknown }> {
  const key = idempotencyKey(request); const operation = 'club.registration.update';
  const cached = await cachedResponse(env, actor.role, actor.userId, `${operation}:${registrationId}`, key); if (cached) return cached;
  const existing = await env.REGISTRATION_DB.prepare('SELECT * FROM registrations WHERE id = ? AND club_id = ?').bind(registrationId, actor.userId).first<Row>();
  if (!existing) throw new HttpError(404, 'Registration not found', 'NOT_FOUND');
  if (existing.status !== 'pending') throw new HttpError(409, 'Only pending registrations may be edited; rejected registrations must be resubmitted', 'REGISTRATION_IMMUTABLE');
  const body = await readJson<Record<string, unknown>>(request, MAX_MUTATION_BYTES);
  if ('competitionId' in body || 'eventId' in body || 'groupId' in body || 'teamProfileId' in body) throw new HttpError(422, 'Competition, event, group, and team are immutable after submission', 'IMMUTABLE_FIELD');
  const athleteIds = Array.isArray(body.athleteIds) ? body.athleteIds.map(value => requiredId(value, 'athleteIds')) : null;
  const coachId = body.coachId === undefined ? undefined : optionalId(body.coachId, 'coachId');
  if (!athleteIds && coachId === undefined) throw new HttpError(422, 'Only athleteIds and coachId can be updated', 'EMPTY_UPDATE');
  if (athleteIds && (!athleteIds.length || athleteIds.length > 50 || new Set(athleteIds).size !== athleteIds.length)) throw new HttpError(422, 'athleteIds must contain 1-50 unique IDs', 'INVALID_ATHLETES');
  const statements: D1PreparedStatement[] = []; const now = new Date().toISOString();
  if (athleteIds) {
    const validation = await buildClubRegistration(env, actor, { competitionId: String(existing.competition_id), eventId: String(existing.event_id), groupId: String(existing.group_id), athleteIds, coachId: coachId === undefined ? String(existing.coach_id || '') || undefined : coachId || undefined, teamProfileId: String(existing.team_profile_id || '') || undefined }, [registrationId], undefined, { lockDeadline: false });
    statements.push(env.REGISTRATION_DB.prepare('DELETE FROM registration_athletes WHERE registration_id = ?').bind(registrationId));
    for (const athlete of validation.athletes) statements.push(env.REGISTRATION_DB.prepare('INSERT INTO registration_athletes (registration_id, athlete_id) VALUES (?, ?)').bind(registrationId, athlete.id));
    statements.push(env.REGISTRATION_DB.prepare('UPDATE registrations SET athletes = ?, coach_id = ?, coach_name = ?, updated_at = ? WHERE id = ? AND status = \'pending\'').bind(validation.registration.athletes, validation.registration.coach_id, validation.registration.coach_name, now, registrationId));
  } else if (coachId !== undefined) {
    let coachName: string | null = null;
    if (coachId) { const coach = await env.REGISTRATION_DB.prepare('SELECT name FROM coaches WHERE id = ? AND club_id = ? AND competition_id = ?').bind(coachId, actor.userId, existing.competition_id).first<Row>(); if (!coach) throw new HttpError(422, 'Coach does not belong to this club and competition', 'INVALID_OWNED_REFERENCE'); coachName = String(coach.name); }
    statements.push(env.REGISTRATION_DB.prepare('UPDATE registrations SET coach_id = ?, coach_name = ?, updated_at = ? WHERE id = ? AND status = \'pending\'').bind(coachId, coachName, now, registrationId));
  }
  await env.REGISTRATION_DB.batch(statements); const data = { id: registrationId, status: 'pending' }; await saveResponse(env, actor.role, actor.userId, `${operation}:${registrationId}`, key, 200, data); await audit(env, requestId, request, actor, operation, 'registrations', registrationId); return { status: 200, data };
}

export async function resubmitClubRegistration(request: Request, env: Env, actor: SessionPrincipal, registrationId: string, requestId: string): Promise<{ status: number; data: unknown }> {
  const key = idempotencyKey(request); const operation = `club.registration.resubmit:${registrationId}`; const cached = await cachedResponse(env, actor.role, actor.userId, operation, key); if (cached) return cached;
  const existing = await env.REGISTRATION_DB.prepare('SELECT * FROM registrations WHERE id = ? AND club_id = ?').bind(registrationId, actor.userId).first<Row>();
  if (!existing) throw new HttpError(404, 'Registration not found', 'NOT_FOUND'); if (existing.status !== 'rejected') throw new HttpError(409, 'Only rejected registrations may be resubmitted', 'INVALID_STATE_TRANSITION');
  assertCompetitionOpen(await getCompetition(env, String(existing.competition_id)));
  const result = await env.REGISTRATION_DB.batch([env.REGISTRATION_DB.prepare(`UPDATE registrations SET status = 'pending', reject_reason = NULL, updated_at = ? WHERE id = ? AND club_id = ? AND status = 'rejected'`).bind(new Date().toISOString(), registrationId, actor.userId), env.REGISTRATION_DB.prepare(`INSERT INTO registration_state_transitions (id,registration_type,registration_id,from_status,to_status,actor_type,actor_id,request_id) VALUES (?,'club',?,'rejected','pending','club',?,?)`).bind(crypto.randomUUID(), registrationId, actor.userId, requestId)]);
  if (!result[0].meta?.changes) throw new HttpError(409, 'Registration state changed; reload before resubmitting', 'STATE_CONFLICT'); const data = { id: registrationId, status: 'pending' }; await saveResponse(env, actor.role, actor.userId, operation, key, 200, data); await audit(env, requestId, request, actor, operation, 'registrations', registrationId); return { status: 200, data };
}

export async function deleteClubRegistration(request: Request, env: Env, actor: SessionPrincipal, registrationId: string, requestId: string): Promise<{ status: number; data: unknown }> {
  const existing = await env.REGISTRATION_DB.prepare('SELECT status FROM registrations WHERE id = ? AND club_id = ?').bind(registrationId, actor.userId).first<Row>();
  if (!existing) throw new HttpError(404, 'Registration not found', 'NOT_FOUND'); if (existing.status !== 'pending' && existing.status !== 'rejected') throw new HttpError(409, 'Confirmed registrations can only be withdrawn through the cancel-registration workflow', 'REGISTRATION_IMMUTABLE');
  await env.REGISTRATION_DB.prepare(`DELETE FROM registrations WHERE id = ? AND club_id = ? AND status IN ('pending','rejected')`).bind(registrationId, actor.userId).run(); await audit(env, requestId, request, actor, 'club.registration.delete', 'registrations', registrationId); return { status: 200, data: { id: registrationId, deleted: true } };
}

export async function cancelClubRegistrations(request: Request, env: Env, actor: SessionPrincipal, requestId: string): Promise<{ status: number; data: unknown }> {
  const body = await readJson<Record<string, unknown>>(request, MAX_MUTATION_BYTES);
  const competitionId = requiredId(body.competitionId, 'competitionId');
  const teamProfileId = optionalId(body.teamProfileId, 'teamProfileId');
  // 自助窗口内可直接取消；窗口关闭后须管理员解锁该队（保留管理员特权路径）。
  const competition = await getCompetition(env, competitionId);
  const selfEdit = evaluateSelfEditWindow(competition);
  if (!selfEdit.ok) {
    const unlock = await env.REGISTRATION_DB.prepare(`SELECT 1 FROM club_registration_edit_unlocks
      WHERE competition_id = ? AND club_id = ? AND team_scope = ? LIMIT 1`).bind(competitionId, actor.userId, teamProfileId || '').first<Row>();
    if (!unlock) throw new HttpError(409, 'Self-service edit window is closed', 'SELF_EDIT_CLOSED');
  }
  const rows = await env.REGISTRATION_DB.prepare(`SELECT id FROM registrations WHERE club_id = ? AND competition_id = ? AND COALESCE(team_profile_id, '') = COALESCE(?, '') AND status IN ('pending','confirmed','rejected')`).bind(actor.userId, competitionId, teamProfileId).all<Row>();
  const ids = (rows.results || []).map(row => String(row.id));
  if (!ids.length) return { status: 200, data: { deleted: 0, ids: [] } };
  const statements: D1PreparedStatement[] = [env.REGISTRATION_DB.prepare(
    'UPDATE order_books SET is_stale = 1, stale_at = ? WHERE competition_id = ? AND is_current = 1'
  ).bind(new Date().toISOString(), competitionId)];
  for (const id of ids) {
    statements.push(env.REGISTRATION_DB.prepare(`INSERT INTO registration_state_transitions (id,registration_type,registration_id,from_status,to_status,actor_type,actor_id,request_id,reason) SELECT ?, 'club', id, status, 'rejected', 'club', ?, ?, 'club_cancelled' FROM registrations WHERE id = ?`).bind(crypto.randomUUID(), actor.userId, requestId, id));
    statements.push(env.REGISTRATION_DB.prepare('DELETE FROM order_book_entries WHERE registration_id = ?').bind(id));
    statements.push(env.REGISTRATION_DB.prepare('DELETE FROM registrations WHERE id = ? AND club_id = ?').bind(id, actor.userId));
  }
  await env.REGISTRATION_DB.batch(statements);
  for (const id of ids) await audit(env, requestId, request, actor, 'club.registration.cancel', 'registrations', id);
  return { status: 200, data: { deleted: ids.length, ids } };
}

function parseReview(requestBody: Record<string, unknown>): { registrationType: ReviewType; action: ReviewAction; rejectReason: string | null; ids: string[] } {
  const action = requestBody.action === 'confirmed' || requestBody.action === 'rejected' ? requestBody.action : null;
  if (!action) throw new HttpError(422, 'action is required', 'INVALID_REVIEW'); const rejectReason = action === 'rejected' ? requiredText(requestBody.rejectReason, 'rejectReason', 1000) : null; const ids = Array.isArray(requestBody.ids) ? requestBody.ids.map(value => requiredId(value, 'ids')) : [];
  if (!ids.length || ids.length > MAX_REVIEW_IDS || new Set(ids).size !== ids.length) throw new HttpError(422, `ids must contain 1-${MAX_REVIEW_IDS} unique IDs`, 'INVALID_REVIEW'); return { registrationType: 'club', action, rejectReason, ids };
}
export async function reviewBatch(request: Request, env: Env, actor: SessionPrincipal, requestId: string): Promise<{ status: number; data: unknown }> {
  const key = idempotencyKey(request); const body = await readJson<Record<string, unknown>>(request, MAX_MUTATION_BYTES); const input = parseReview(body); const operation = `admin.review.batch:${input.registrationType}`; const cached = await cachedResponse(env, actor.role, actor.userId, operation, key); if (cached) return cached;
  const table = 'registrations'; const jobId = crypto.randomUUID(); const now = new Date().toISOString(); const statements: D1PreparedStatement[] = [env.REGISTRATION_DB.prepare(`INSERT INTO review_jobs (id,registration_type,competition_id,requested_action,reject_reason,requested_by,request_id,total_count,status,completed_at) VALUES (?,?,?,?,?,?,?,?,?,'completed',?)`).bind(jobId,input.registrationType,typeof body.competitionId === 'string' ? body.competitionId : null,input.action,input.rejectReason,actor.userId,requestId,input.ids.length,now)];
  for (const registrationId of input.ids) { const transitionId = crypto.randomUUID(); statements.push(env.REGISTRATION_DB.prepare(`INSERT INTO registration_state_transitions (id,registration_type,registration_id,from_status,to_status,reason,actor_type,actor_id,request_id)
    SELECT ?,'${input.registrationType}',id,status,?,?, 'admin', ?, ? FROM ${table} WHERE id = ? AND status = 'pending'`).bind(transitionId,input.action,input.rejectReason,actor.userId,requestId,registrationId));
    const updateSql = `UPDATE registrations SET status = ?, reject_reason = ?, updated_at = ? WHERE id = ? AND status = 'pending'`;
    const updateValues = [input.action, input.rejectReason, now, registrationId];
    statements.push(env.REGISTRATION_DB.prepare(updateSql).bind(...updateValues)); statements.push(env.REGISTRATION_DB.prepare(`INSERT INTO review_job_items (job_id,registration_id,result,detail) VALUES (?,?,CASE WHEN EXISTS(SELECT 1 FROM registration_state_transitions WHERE id = ?) THEN 'updated' ELSE 'skipped' END,CASE WHEN EXISTS(SELECT 1 FROM registration_state_transitions WHERE id = ?) THEN NULL ELSE 'not_pending_or_not_found' END)`).bind(jobId,registrationId,transitionId,transitionId)); }
  statements.push(env.REGISTRATION_DB.prepare(`UPDATE review_jobs SET processed_count = (SELECT COUNT(*) FROM review_job_items WHERE job_id = ? AND result = 'updated'), skipped_count = (SELECT COUNT(*) FROM review_job_items WHERE job_id = ? AND result = 'skipped') WHERE id = ?`).bind(jobId,jobId,jobId)); await env.REGISTRATION_DB.batch(statements); const items = await env.REGISTRATION_DB.prepare('SELECT registration_id, result, detail FROM review_job_items WHERE job_id = ? ORDER BY registration_id').bind(jobId).all<Row>(); const data = { jobId, registrationType: input.registrationType, action: input.action, results: items.results || [] }; await saveResponse(env, actor.role, actor.userId, operation, key, 200, data); await audit(env, requestId, request, actor, operation, 'review_jobs', jobId, { count: input.ids.length }); return { status: 200, data };
}

export async function getClubRegistrationEditState(request: Request, env: Env, actor: SessionPrincipal): Promise<{ status: number; data: unknown }> {
  const url = new URL(request.url);
  const competitionId = requiredId(url.searchParams.get('competitionId'), 'competitionId');
  const teamProfileId = optionalId(url.searchParams.get('teamProfileId'), 'teamProfileId');
  const scope = teamProfileId || '';
  const competition = await getCompetition(env, competitionId);
  const selfEdit = evaluateSelfEditWindow(competition);
  const unlocked = await env.REGISTRATION_DB.prepare(`SELECT unlocked_at FROM club_registration_edit_unlocks
    WHERE competition_id = ? AND club_id = ? AND team_scope = ? LIMIT 1`).bind(competitionId, actor.userId, scope).first<Row>();
  return { status: 200, data: {
    unlocked: Boolean(unlocked),
    unlockedAt: unlocked?.unlocked_at || null,
    selfEditOpen: selfEdit.ok,
    selfEditDeadline: competition.self_edit_deadline ? String(competition.self_edit_deadline) : null,
  } };
}

/**
 * 管理员代队伍管理报名（截止后补报/改项专用）。
 * 复用 buildClubRegistration 的全部校验，仅把 actor 代理为目标俱乐部；
 * lockDeadline:false 绕过报名截止（管理员特权），操作全程 audit 留痕。
 *
 * action:
 *   add    - 为指定 club/team 新增一个项目报名（直接 confirmed）
 *   update - 调整已有报名的运动员/教练（不换项目/组别）
 *   delete - 删除指定报名
 */
export async function adminManageRegistrations(request: Request, env: Env, actor: SessionPrincipal, requestId: string): Promise<{ status: number; data: unknown }> {
  const body = await readJson<Record<string, unknown>>(request, MAX_MUTATION_BYTES);
  const action = body.action;
  if (action !== 'add' && action !== 'update' && action !== 'delete') throw new HttpError(422, 'action must be add/update/delete', 'INVALID_FIELD');

  // ---- delete：最简单，先处理 ----
  if (action === 'delete') {
    const registrationId = requiredId(body.registrationId, 'registrationId');
    const existing = await env.REGISTRATION_DB.prepare('SELECT * FROM registrations WHERE id = ?').bind(registrationId).first<Row>();
    if (!existing) throw new HttpError(404, 'Registration not found', 'NOT_FOUND');
    const now = new Date().toISOString();
    const stmts: D1PreparedStatement[] = [
      env.REGISTRATION_DB.prepare(`INSERT INTO registration_state_transitions (id,registration_type,registration_id,from_status,to_status,actor_type,actor_id,request_id,reason)
        VALUES (?,'club',?,?,'rejected','admin',?,?,'admin_managed_delete')`).bind(crypto.randomUUID(), registrationId, String(existing.status), actor.userId, requestId),
      env.REGISTRATION_DB.prepare('DELETE FROM registration_athletes WHERE registration_id = ?').bind(registrationId),
      env.REGISTRATION_DB.prepare('DELETE FROM order_book_entries WHERE registration_id = ?').bind(registrationId),
      env.REGISTRATION_DB.prepare('DELETE FROM registrations WHERE id = ?').bind(registrationId),
    ];
    for (let i = 0; i < stmts.length; i += 100) await env.REGISTRATION_DB.batch(stmts.slice(i, i + 100));
    await env.REGISTRATION_DB.prepare('UPDATE order_books SET is_stale = 1, stale_at = ? WHERE competition_id = ? AND is_current = 1').bind(now, String(existing.competition_id)).run();
    await audit(env, requestId, request, actor, 'admin.registration.manage_delete', 'registrations', registrationId, { competitionId: String(existing.competition_id), clubId: String(existing.club_id) });
    return { status: 200, data: { action, id: registrationId, deleted: true } };
  }

  // ---- 目标俱乐部：校验存在且已批准 ----
  let clubId: string;
  let competitionId: string;
  let registrationId: string | null = null;
  if (action === 'add') {
    competitionId = requiredId(body.competitionId, 'competitionId');
    clubId = requiredId(body.clubId, 'clubId');
  } else {
    registrationId = requiredId(body.registrationId, 'registrationId');
    const existing = await env.REGISTRATION_DB.prepare('SELECT competition_id, club_id, event_id, group_id, team_profile_id, status FROM registrations WHERE id = ?').bind(registrationId).first<Row>();
    if (!existing) throw new HttpError(404, 'Registration not found', 'NOT_FOUND');
    if (!['pending', 'confirmed'].includes(String(existing.status))) throw new HttpError(409, 'Only pending/confirmed registrations may be edited', 'REGISTRATION_IMMUTABLE');
    competitionId = String(existing.competition_id);
    clubId = String(existing.club_id);
  }
  const club = await env.REGISTRATION_DB.prepare('SELECT id, club_name FROM clubs WHERE id = ? AND is_approved = 1').bind(clubId).first<Row>();
  if (!club) throw new HttpError(404, 'Approved club not found', 'CLUB_NOT_ELIGIBLE');

  const athleteIds = Array.isArray(body.athleteIds) ? body.athleteIds.map(v => requiredId(v, 'athleteIds')) : [];
  if (!athleteIds.length || athleteIds.length > 50 || new Set(athleteIds).size !== athleteIds.length) throw new HttpError(422, 'athleteIds must contain 1-50 unique IDs', 'INVALID_ATHLETES');
  const coachId = body.coachId === undefined || body.coachId === null || body.coachId === '' ? undefined : optionalId(body.coachId, 'coachId');
  const teamProfileId = body.teamProfileId === undefined || body.teamProfileId === null || body.teamProfileId === '' ? undefined : optionalId(body.teamProfileId, 'teamProfileId');

  // 代理 actor：复用 buildClubRegistration 的归属/年龄/性别/限报/重复校验
  const proxy: SessionPrincipal = { role: 'club', userId: clubId, sessionId: `admin-proxy:${actor.userId}`, expiresAt: actor.expiresAt };
  const now = new Date().toISOString();

  if (action === 'add') {
    const eventId = requiredId(body.eventId, 'eventId');
    const groupId = requiredId(body.groupId, 'groupId');
    const validation = await buildClubRegistration(env, proxy, { competitionId, eventId, groupId, athleteIds, coachId, teamProfileId }, [], undefined, { lockDeadline: false });
    const r = validation.registration;
    const stmts: D1PreparedStatement[] = [
      env.REGISTRATION_DB.prepare(`INSERT INTO registrations (id,competition_id,club_id,team_profile_id,club_name,event_id,event_name,group_id,group_name,athletes,coach_id,coach_name,status,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'confirmed',?,?)`).bind(r.id, r.competition_id, r.club_id, r.team_profile_id, r.club_name, r.event_id, r.event_name, r.group_id, r.group_name, r.athletes, r.coach_id, r.coach_name, now, now),
    ];
    for (const a of validation.athletes) stmts.push(env.REGISTRATION_DB.prepare('INSERT INTO registration_athletes (registration_id, athlete_id) VALUES (?, ?)').bind(r.id, a.id));
    stmts.push(env.REGISTRATION_DB.prepare(`INSERT INTO registration_state_transitions (id,registration_type,registration_id,from_status,to_status,actor_type,actor_id,request_id,reason)
      VALUES (?,'club',?,NULL,'confirmed','admin',?,?,'admin_managed_add')`).bind(crypto.randomUUID(), r.id, actor.userId, requestId));
    stmts.push(env.REGISTRATION_DB.prepare('UPDATE order_books SET is_stale = 1, stale_at = ? WHERE competition_id = ? AND is_current = 1').bind(now, competitionId));
    for (let i = 0; i < stmts.length; i += 100) await env.REGISTRATION_DB.batch(stmts.slice(i, i + 100));
    await audit(env, requestId, request, actor, 'admin.registration.manage_add', 'registrations', String(r.id), { competitionId, clubId, teamProfileId: teamProfileId || null, eventId, groupId, athletes: athleteIds.length });
    return { status: 201, data: { action, id: r.id, eventName: r.event_name, groupName: r.group_name, athletes: athleteIds.length, status: 'confirmed' } };
  }

  // action === 'update'：复用校验但排除自身，避免自撞重复
  const currentId = String(registrationId);
  const current = await env.REGISTRATION_DB.prepare('SELECT event_id, group_id FROM registrations WHERE id = ?').bind(currentId).first<Row>();
  if (!current) throw new HttpError(404, 'Registration not found', 'NOT_FOUND');
  const validation = await buildClubRegistration(env, proxy, {
    competitionId, eventId: String(current.event_id), groupId: String(current.group_id),
    athleteIds, coachId, teamProfileId,
  }, [currentId], undefined, { lockDeadline: false });
  const v = validation.registration;
  const stmts: D1PreparedStatement[] = [
    env.REGISTRATION_DB.prepare('DELETE FROM registration_athletes WHERE registration_id = ?').bind(currentId),
  ];
  for (const a of validation.athletes) stmts.push(env.REGISTRATION_DB.prepare('INSERT INTO registration_athletes (registration_id, athlete_id) VALUES (?, ?)').bind(currentId, a.id));
  stmts.push(env.REGISTRATION_DB.prepare(`UPDATE registrations SET athletes=?, coach_id=?, coach_name=?, updated_at=? WHERE id=?`).bind(v.athletes, v.coach_id, v.coach_name, now, currentId));
  stmts.push(env.REGISTRATION_DB.prepare('UPDATE order_books SET is_stale = 1, stale_at = ? WHERE competition_id = ? AND is_current = 1').bind(now, competitionId));
  for (let i = 0; i < stmts.length; i += 100) await env.REGISTRATION_DB.batch(stmts.slice(i, i + 100));
  await audit(env, requestId, request, actor, 'admin.registration.manage_update', 'registrations', currentId, { competitionId, clubId, athletes: athleteIds.length });
  return { status: 200, data: { action, id: currentId, athletes: athleteIds.length, status: 'confirmed' } };
}

export async function listAdminRegistrations(request: Request, env: Env): Promise<{ status: number; data: unknown }> {
  const url = new URL(request.url); const competitionId = requiredId(url.searchParams.get('competitionId'), 'competitionId'); const page = Math.max(1, Number(url.searchParams.get('page') || '1')); const pageSize = Number(url.searchParams.get('pageSize') || '50'); if (!Number.isInteger(page) || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) throw new HttpError(422, `pageSize must be 1-${MAX_PAGE_SIZE}`, 'INVALID_PAGINATION');
  const filters: string[] = ['r.competition_id = ?']; const values: unknown[] = [competitionId]; for (const [param,column] of [['status','r.status'],['eventId','r.event_id'],['groupId','r.group_id'],['clubId','r.club_id']] as const) { const value = url.searchParams.get(param); if (value) { filters.push(`${column} = ?`); values.push(requiredId(value,param)); } }
  const where = `WHERE ${filters.join(' AND ')}`;
  // groupBy=team：按「队伍」分页而不是按「报名行」分页。
  // 否则一条队伍报名很多项时会被切到不同页，前端按队伍分组渲染就会出现同一队伍在多页重复出现、条数被拆开。
  if (url.searchParams.get('groupBy') === 'team') {
    // 队伍维度分页：先分页出「本页队伍」，再一次性取回这些队伍的全部报名行。
    // 用 CTE + JOIN 而不是 IN (...) 拼队伍 id，避免撞上 D1 单查询 100 个绑定参数上限。
    const teamRows = await env.REGISTRATION_DB.prepare(`SELECT r.club_id AS club_id, COALESCE(r.team_profile_id, '') AS team_id,
        COUNT(*) AS row_cnt, MAX(r.created_at) AS last_at
      FROM registrations r ${where}
      GROUP BY r.club_id, COALESCE(r.team_profile_id, '')
      ORDER BY last_at DESC, club_id ASC`).bind(...values).all<Row>();
    const teams = teamRows.results || [];
    const totalTeams = teams.length;
    const totalPages = Math.max(1, Math.ceil(totalTeams / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;
    const totalRows = teams.reduce((sum, team) => sum + Number(team.row_cnt || 0), 0);
    if (!teams.length) {
      return { status: 200, data: { items: [], page: safePage, pageSize, total: 0, totalTeams: 0, totalPages, groupedByTeam: true } };
    }
    const rows = await env.REGISTRATION_DB.prepare(`WITH page_teams AS (
        SELECT club_id, team_id FROM (
          SELECT r.club_id AS club_id, COALESCE(r.team_profile_id, '') AS team_id, MAX(r.created_at) AS last_at
          FROM registrations r ${where}
          GROUP BY r.club_id, COALESCE(r.team_profile_id, '')
          ORDER BY last_at DESC, club_id ASC
          LIMIT ? OFFSET ?
        )
      )
      SELECT r.*, CASE WHEN u.competition_id IS NULL THEN 0 ELSE 1 END AS edit_unlocked, u.unlocked_at
      FROM registrations r
      JOIN page_teams pt ON pt.club_id = r.club_id AND pt.team_id = COALESCE(r.team_profile_id, '')
      LEFT JOIN club_registration_edit_unlocks u ON u.competition_id = r.competition_id AND u.club_id = r.club_id AND u.team_scope = COALESCE(r.team_profile_id, '')
      ${where} ORDER BY r.created_at DESC, r.id DESC`).bind(...values, pageSize, offset, ...values).all<Row>();
    const items = (rows.results || []).map(row => ({ ...row, athletes: parseAthletes(row.athletes) }));
    return { status: 200, data: { items, page: safePage, pageSize, total: totalRows, totalTeams, totalPages, groupedByTeam: true } };
  }
  const count = await env.REGISTRATION_DB.prepare(`SELECT COUNT(*) AS total FROM registrations r ${where}`).bind(...values).first<Row>(); const rows = await env.REGISTRATION_DB.prepare(`SELECT r.*, CASE WHEN u.competition_id IS NULL THEN 0 ELSE 1 END AS edit_unlocked, u.unlocked_at
    FROM registrations r LEFT JOIN club_registration_edit_unlocks u ON u.competition_id = r.competition_id AND u.club_id = r.club_id AND u.team_scope = COALESCE(r.team_profile_id, '')
    ${where} ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`).bind(...values,pageSize,(page - 1) * pageSize).all<Row>(); const items = (rows.results || []).map(row => ({ ...row, athletes: parseAthletes(row.athletes) })); return { status: 200, data: { items, page, pageSize, total: Number(count?.total || 0) } };
}

export async function getCurrentOrderBook(request: Request, env: Env): Promise<{ status: number; data: unknown }> {
  const url = new URL(request.url);
  const competitionId = requiredId(url.searchParams.get('competitionId'), 'competitionId');
  const book = await env.REGISTRATION_DB.prepare(`SELECT id, version, status, is_stale, entry_count, generated_at, published_at
    FROM order_books WHERE competition_id = ? AND is_current = 1 LIMIT 1`).bind(competitionId).first<Row>();
  if (!book) return { status: 200, data: { entries: [], book: null } };
  const rows = await env.REGISTRATION_DB.prepare(`SELECT id, competition_id, event_id, event_name, group_id, group_name,
    start_order, bib_number, session_label, session_number, venue_number, club_id, club_name, athletes, coach_name
    FROM order_book_entries WHERE order_book_id = ? ORDER BY start_order ASC LIMIT 5000`).bind(book.id).all<Row>();
  const entries = (rows.results || []).map(row => ({ ...row, athletes: typeof row.athletes === 'string' ? JSON.parse(String(row.athletes)) : row.athletes }));
  return { status: 200, data: { book, entries } };
}

export async function importScorecardOrderBook(request: Request, env: Env, actor: SessionPrincipal, requestId: string): Promise<{ status: number; data: unknown }> {
  const body = await readJson<Record<string, unknown>>(request, 16 * 1024);
  const competitionId = requiredId(body.competitionId, 'competitionId');
  const book = await env.REGISTRATION_DB.prepare(`SELECT id, version, status, is_current, is_stale, entry_count
    FROM order_books WHERE competition_id = ? AND is_current = 1 AND status = 'published' LIMIT 1`).bind(competitionId).first<Row>();
  if (!book) throw new HttpError(409, '请先生成并发布出场顺序', 'ORDER_BOOK_NOT_PUBLISHED');
  const existing = await env.REGISTRATION_DB.prepare('SELECT id, is_current, status FROM scorecard_imports WHERE competition_id = ? AND source_order_book_id = ? LIMIT 1').bind(competitionId, book.id).first<Row>();
  if (existing) {
    // 复用：把曾经取消发布（status=unpublished/is_current=0）的记录重新激活
    if (!existing.is_current || existing.status !== 'published') {
      await env.REGISTRATION_DB.prepare(`UPDATE scorecard_imports SET is_current = 0 WHERE competition_id = ?`).bind(competitionId).run();
      await env.REGISTRATION_DB.prepare(`UPDATE scorecard_imports SET is_current = 1, status = 'published', imported_at = ?, imported_by = ? WHERE id = ?`).bind(new Date().toISOString(), actor.userId, existing.id).run();
      await audit(env, requestId, request, actor, 'admin.scorecards.republish', 'scorecard_imports', String(existing.id), { competitionId, sourceOrderBookId: book.id });
    }
    const count = Number(book.entry_count || 0);
    return { status: 200, data: { id: existing.id, competitionId, sourceOrderBookId: book.id, sourceOrderBookVersion: Number(book.version || 0), entryCount: count, reused: true } };
  }
  const rows = await env.REGISTRATION_DB.prepare(`SELECT obe.id AS order_book_entry_id, obe.registration_id, obe.competition_id,
      obe.club_id, obe.club_name, obe.event_name, obe.group_name, obe.session_label, obe.session_number, obe.venue_number,
      obe.athletes, r.team_profile_id, tp.team_name
    FROM order_book_entries obe
    LEFT JOIN registrations r ON r.id = obe.registration_id
    LEFT JOIN team_profiles tp ON tp.id = r.team_profile_id
    WHERE obe.order_book_id = ? ORDER BY obe.start_order ASC`).bind(book.id).all<Row>();
  const importId = crypto.randomUUID();
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [
    env.REGISTRATION_DB.prepare(`UPDATE scorecard_imports SET is_current = 0 WHERE competition_id = ?`).bind(competitionId),
    env.REGISTRATION_DB.prepare(`INSERT INTO scorecard_imports (id,competition_id,source_order_book_id,source_order_book_version,status,is_current,entry_count,imported_by,imported_at) VALUES (?,?,?,?,?,?,?,?,?)`).bind(importId, competitionId, book.id, Number(book.version || 0), 'published', 1, rows.results?.length || 0, actor.userId, now),
  ];
  for (const row of rows.results || []) {
    statements.push(env.REGISTRATION_DB.prepare(`INSERT INTO scorecard_entries (id,scorecard_import_id,competition_id,order_book_entry_id,registration_id,team_profile_id,club_id,club_name,team_name,event_name,group_name,session_label,session_number,venue_number,athlete_names) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
      crypto.randomUUID(), importId, competitionId, row.order_book_entry_id, row.registration_id, row.team_profile_id || null, row.club_id, row.club_name, row.team_name || null, row.event_name, row.group_name, row.session_label, Number(row.session_number || 0), Number(row.venue_number || 0), JSON.stringify(athleteNames(row.athletes)), 
    ));
  }
  for (let index = 0; index < statements.length; index += 100) await env.REGISTRATION_DB.batch(statements.slice(index, index + 100));
  await audit(env, requestId, request, actor, 'admin.scorecards.import', 'scorecard_imports', importId, { competitionId, sourceOrderBookId: book.id, entryCount: rows.results?.length || 0 });
  return { status: 201, data: { id: importId, competitionId, sourceOrderBookId: book.id, sourceOrderBookVersion: Number(book.version || 0), entryCount: rows.results?.length || 0, reused: false } };
}

export async function unpublishScorecardImport(env: Env, actor: SessionPrincipal, competitionId: string, requestId: string, request: Request): Promise<{ status: number; data: unknown }> {
  const existing = await env.REGISTRATION_DB.prepare('SELECT id FROM scorecard_imports WHERE competition_id = ? AND is_current = 1 LIMIT 1').bind(competitionId).first<Row>();
  if (!existing) throw new HttpError(404, '当前没有已发布的计分表数据', 'NO_CURRENT_IMPORT');
  const importId = String(existing.id);
  await env.REGISTRATION_DB.prepare(`UPDATE scorecard_imports SET is_current = 0, status = 'unpublished' WHERE id = ?`).bind(importId).run();
  await audit(env, requestId, request, actor, 'admin.scorecards.unpublish', 'scorecard_imports', importId, { competitionId });
  return { status: 200, data: { id: importId, competitionId, unpublished: true } };
}

export async function getCurrentScorecardImport(request: Request, env: Env, competitionId: string): Promise<{ status: number; data: unknown }> {
  const imported = await env.REGISTRATION_DB.prepare(`SELECT id, competition_id, source_order_book_id, source_order_book_version, status, entry_count, imported_at
    FROM scorecard_imports WHERE competition_id = ? AND is_current = 1 LIMIT 1`).bind(competitionId).first<Row>();
  return { status: 200, data: { import: imported || null } };
}

export async function queryClubScorecardEntries(
  env: Env,
  actor: SessionPrincipal,
  competitionId: string,
  teamProfileId?: string,
  athleteName = '',
): Promise<{ imported: Row | null; entries: Row[] }> {
  const imported = await env.REGISTRATION_DB.prepare(`SELECT id, source_order_book_version, entry_count, imported_at
    FROM scorecard_imports WHERE competition_id = ? AND is_current = 1 AND status = 'published' LIMIT 1`).bind(competitionId).first<Row>();
  if (!imported) return { imported: null, entries: [] };
  if (!teamProfileId) throw new HttpError(422, 'teamProfileId is required for club scorecard queries', 'TEAM_REQUIRED');
  const filters = ['se.competition_id = ?', 'se.club_id = ?', 'se.team_profile_id = ?', 'se.scorecard_import_id = ?'];
  const values: unknown[] = [competitionId, actor.userId, teamProfileId, imported.id];
  const rows = await env.REGISTRATION_DB.prepare(`SELECT id, competition_id, registration_id, team_profile_id, club_name, team_name, event_name, group_name, session_label, session_number, venue_number, athlete_names
    FROM scorecard_entries se WHERE ${filters.join(' AND ')} ORDER BY session_number ASC, venue_number ASC, id ASC`).bind(...values).all<Row>();
  const normalized = await normalizePersonalUnitNames(env, 'scorecard_entries', rows.results || []);
  const entries = normalized.map(row => ({ ...row, athlete_names: athleteNames(row.athlete_names) })).filter(row => {
    if (!athleteName) return true;
    return (row.athlete_names as string[]).some(name => name.includes(athleteName));
  });
  return { imported, entries };
}

export async function getClubScorecardEntries(request: Request, env: Env, actor: SessionPrincipal): Promise<{ status: number; data: unknown }> {
  const url = new URL(request.url);
  const competitionId = requiredId(url.searchParams.get('competitionId'), 'competitionId');
  const teamProfileId = optionalId(url.searchParams.get('teamProfileId'), 'teamProfileId');
  const athleteName = (url.searchParams.get('athleteName') || '').trim().slice(0, 64);
  const result = await queryClubScorecardEntries(env, actor, competitionId, teamProfileId, athleteName);
  return { status: 200, data: { import: result.imported, entries: result.entries } };
}

/**
 * 管理员端：按队伍查询计分表条目。
 * 与俱乐部端的区别：不按 actor.userId 过滤 club_id（管理员可查看全部队伍），
 * 但强制校验 team_profile_id 属于 competition_id，防止跨赛事数据泄露。
 */
export async function queryAdminScorecardEntries(
  env: Env,
  competitionId: string,
  teamProfileId: string,
  athleteName = '',
): Promise<{ imported: Row | null; entries: Row[] }> {
  // 归属校验：队伍必须属于该赛事，否则拒绝
  const team = await env.REGISTRATION_DB.prepare(
    'SELECT id FROM team_profiles WHERE id = ? AND competition_id = ? LIMIT 1',
  ).bind(teamProfileId, competitionId).first<Row>();
  if (!team) throw new HttpError(404, '该队伍不属于当前赛事', 'TEAM_NOT_IN_COMPETITION');

  const imported = await env.REGISTRATION_DB.prepare(
    `SELECT id, source_order_book_version, entry_count, imported_at
     FROM scorecard_imports WHERE competition_id = ? AND is_current = 1 AND status = 'published' LIMIT 1`,
  ).bind(competitionId).first<Row>();
  if (!imported) return { imported: null, entries: [] };

  const rows = await env.REGISTRATION_DB.prepare(
    `SELECT id, competition_id, registration_id, team_profile_id, club_name, team_name, event_name, group_name, session_label, session_number, venue_number, athlete_names
     FROM scorecard_entries
     WHERE competition_id = ? AND team_profile_id = ? AND scorecard_import_id = ?
     ORDER BY session_number ASC, venue_number ASC, id ASC`,
  ).bind(competitionId, teamProfileId, imported.id).all<Row>();
  const normalized = await normalizePersonalUnitNames(env, 'scorecard_entries', rows.results || []);
  const entries = normalized.map(row => ({ ...row, athlete_names: athleteNames(row.athlete_names) })).filter(row => {
    if (!athleteName) return true;
    return (row.athlete_names as string[]).some(name => name.includes(athleteName));
  });
  return { imported, entries };
}

export async function getAdminScorecardEntries(request: Request, env: Env): Promise<{ status: number; data: unknown }> {
  const url = new URL(request.url);
  const competitionId = requiredId(url.searchParams.get('competitionId'), 'competitionId');
  const teamProfileId = requiredId(url.searchParams.get('teamProfileId'), 'teamProfileId');
  const athleteName = (url.searchParams.get('athleteName') || '').trim().slice(0, 64);
  const result = await queryAdminScorecardEntries(env, competitionId, teamProfileId, athleteName);
  return { status: 200, data: { import: result.imported, entries: result.entries } };
}

/** 管理员端计分表 PDF 导出：按队伍查询，支持勾选 id 子集，复用三联模板。 */
export async function exportAdminScorecardPdf(request: Request, env: Env): Promise<Uint8Array> {
  const url = new URL(request.url);
  const competitionId = requiredId(url.searchParams.get('competitionId'), 'competitionId');
  const teamProfileId = requiredId(url.searchParams.get('teamProfileId'), 'teamProfileId');
  const idsParam = (url.searchParams.get('ids') || '').trim();
  const selectedIds = new Set(idsParam.split(',').map(v => v.trim()).filter(Boolean));
  const result = await queryAdminScorecardEntries(env, competitionId, teamProfileId);
  let rows = result.entries;
  if (selectedIds.size > 0) rows = rows.filter(row => selectedIds.has(String(row.id)));
  if (!rows.length) throw new HttpError(422, '没有可导出的计分表记录', 'NO_SCORECARD_ROWS');
  if (rows.length > 600) throw new HttpError(422, '单次导出不能超过 600 条记录', 'TOO_MANY_ROWS');
  return await createScorecardPdf(url.origin, rows);
}

/** 俱乐部端计分表 PDF 导出：与网页端共用查询与三联模板，仅返回二进制 PDF。 */
export async function exportClubScorecardPdf(
  request: Request,
  env: Env,
  actor: SessionPrincipal,
): Promise<Uint8Array> {
  const url = new URL(request.url);
  const competitionId = requiredId(url.searchParams.get('competitionId'), 'competitionId');
  const teamProfileId = requiredId(url.searchParams.get('teamProfileId'), 'teamProfileId');
  const athleteName = (url.searchParams.get('athleteName') || '').trim().slice(0, 64);
  // ids：网页端/小程序勾选的 id 列表，逗号分隔；留空表示导出当前筛选下的全部条目。
  const idsParam = (url.searchParams.get('ids') || '').trim();
  const selectedIds = new Set(idsParam.split(',').map((value) => value.trim()).filter(Boolean));

  const result = await queryClubScorecardEntries(env, actor, competitionId, teamProfileId, athleteName);
  let rows = result.entries;
  if (selectedIds.size > 0) rows = rows.filter((row) => selectedIds.has(String(row.id)));
  if (!rows.length) throw new HttpError(422, '没有可导出的计分表记录', 'NO_SCORECARD_ROWS');
  if (rows.length > 600) throw new HttpError(422, '单次导出不能超过 600 条记录', 'TOO_MANY_ROWS');

  return await createScorecardPdf(url.origin, rows);
}

/** 出场顺序可配置排序：合法维度白名单（防止 ORDER BY 注入） */
const ORDER_DIMENSIONS = ['event', 'age', 'age_desc', 'gender', 'group', 'time'] as const;
type OrderDimension = typeof ORDER_DIMENSIONS[number];
const GENDER_CODES = ['male', 'female', 'mixed'] as const;

type OrderConfig = {
  venueCount: number;
  dimensions: OrderDimension[];
  genderOrder: string[];
  eventOrder: string[];
  /** 每个项目单独使用的场地数：{ eventId: number }。缺省/为空时回退到全局 venueCount。 */
  eventVenues: Record<string, number>;
};

/** 读取赛事的出场顺序配置；无配置或解析失败时返回默认值 */
async function loadOrderConfig(env: Env, competitionId: string): Promise<OrderConfig> {
  const fallback: OrderConfig = { venueCount: 8, dimensions: [...ORDER_DIMENSIONS], genderOrder: [...GENDER_CODES], eventOrder: [], eventVenues: {} };
  const row = await env.REGISTRATION_DB.prepare('SELECT venue_count, sort_dimensions, gender_order, event_order, event_venues FROM order_configs WHERE competition_id = ?').bind(competitionId).first<Row>();
  if (!row) return fallback;
  try {
    const dims = JSON.parse(String(row.sort_dimensions || '[]'));
    const dimensions = Array.isArray(dims) ? dims.filter((d): d is OrderDimension => ORDER_DIMENSIONS.includes(d)) : [];
    const genders = JSON.parse(String(row.gender_order || '[]'));
    const genderOrder = Array.isArray(genders) ? genders.filter(g => typeof g === 'string' && GENDER_CODES.includes(g as typeof GENDER_CODES[number])) : [];
    const events = row.event_order ? JSON.parse(String(row.event_order)) : [];
    const eventOrder = Array.isArray(events) ? events.filter((e): e is string => typeof e === 'string' && ID.test(e)) : [];
    const parsedVenues = row.event_venues ? JSON.parse(String(row.event_venues)) : {};
    const eventVenues: Record<string, number> = {};
    if (parsedVenues && typeof parsedVenues === 'object' && !Array.isArray(parsedVenues)) {
      for (const [eid, val] of Object.entries(parsedVenues)) {
        const n = Number(val);
        if (ID.test(eid) && Number.isInteger(n) && n >= 1 && n <= 100) eventVenues[eid] = n;
      }
    }
    return {
      venueCount: Number(row.venue_count) > 0 ? Number(row.venue_count) : 8,
      dimensions: dimensions.length ? dimensions : fallback.dimensions,
      genderOrder: genderOrder.length ? genderOrder : fallback.genderOrder,
      eventOrder,
      eventVenues,
    };
  } catch {
    return fallback;
  }
}

/** 依据配置生成安全的 ORDER BY 片段 */
function buildOrderBy(config: OrderConfig): string {
  const parts: string[] = [];
  for (const dim of config.dimensions) {
    if (dim === 'event') {
      // 自定义项目顺序优先；否则用项目自带 order_index
      if (config.eventOrder.length) {
        const cases = config.eventOrder.map((id, i) => `WHEN '${id.replace(/'/g, "''")}' THEN ${i + 1}`).join(' ');
        parts.push(`CASE e.id ${cases} ELSE 999 END ASC`);
      } else {
        parts.push('e.order_index ASC');
      }
    } else if (dim === 'age') {
      parts.push('g.age_min ASC, g.age_max ASC');
    } else if (dim === 'age_desc') {
      parts.push('g.age_min DESC, g.age_max DESC');
    } else if (dim === 'gender') {
      const cases = config.genderOrder.map(g => `WHEN '${g.replace(/'/g, "''")}' THEN ${GENDER_CODES.indexOf(g as typeof GENDER_CODES[number]) + 1}`).join(' ');
      parts.push(`CASE g.gender ${cases} ELSE 999 END ASC`);
    } else if (dim === 'group') {
      parts.push('g.order_index ASC');
    } else if (dim === 'time') {
      parts.push('r.created_at ASC, r.id ASC');
    }
  }
  parts.push('r.id ASC'); // 唯一兜底，保证排序稳定
  return parts.join(', ');
}

/** 读取出场顺序配置（管理端） */
export async function getOrderConfig(request: Request, env: Env): Promise<{ status: number; data: unknown }> {
  const url = new URL(request.url);
  const competitionId = requiredId(url.searchParams.get('competitionId'), 'competitionId');
  const config = await loadOrderConfig(env, competitionId);
  return { status: 200, data: {
    competitionId,
    venueCount: config.venueCount,
    sortDimensions: config.dimensions,
    genderOrder: config.genderOrder,
    eventOrder: config.eventOrder,
    eventVenues: config.eventVenues,
  } };
}

/** 保存出场顺序配置（管理端） */
export async function saveOrderConfig(request: Request, env: Env, actor: SessionPrincipal, requestId: string): Promise<{ status: number; data: unknown }> {
  const body = await readJson<Record<string, unknown>>(request, 32 * 1024);
  const competitionId = requiredId(body.competitionId, 'competitionId');
  const venueCount = Number(body.venueCount ?? 8);
  if (!Number.isInteger(venueCount) || venueCount < 1 || venueCount > 100) throw new HttpError(422, 'venueCount must be 1-100', 'INVALID_FIELD');
  const dims = Array.isArray(body.sortDimensions) ? (body.sortDimensions as unknown[]).filter((d): d is OrderDimension => typeof d === 'string' && ORDER_DIMENSIONS.includes(d as OrderDimension)) : [];
  if (!dims.length) throw new HttpError(422, 'sortDimensions must not be empty', 'INVALID_FIELD');
  const genders = Array.isArray(body.genderOrder) ? (body.genderOrder as unknown[]).filter(g => typeof g === 'string' && GENDER_CODES.includes(g as typeof GENDER_CODES[number])) as string[] : [];
  const events = Array.isArray(body.eventOrder) ? (body.eventOrder as unknown[]).filter((e): e is string => typeof e === 'string' && ID.test(e)) : [];
  // 每个项目的场地数：只接受合法的 eventId + 1-100 整数，其它一律忽略。
  const eventVenues: Record<string, number> = {};
  if (body.eventVenues && typeof body.eventVenues === 'object' && !Array.isArray(body.eventVenues)) {
    for (const [eid, val] of Object.entries(body.eventVenues as Record<string, unknown>)) {
      const n = Number(val);
      if (typeof eid === 'string' && ID.test(eid) && Number.isInteger(n) && n >= 1 && n <= 100) eventVenues[eid] = n;
    }
  }
  const now = new Date().toISOString();
  await env.REGISTRATION_DB.prepare(`INSERT INTO order_configs (competition_id,venue_count,sort_dimensions,gender_order,event_order,event_venues,updated_at,updated_by)
    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(competition_id) DO UPDATE SET
    venue_count=excluded.venue_count, sort_dimensions=excluded.sort_dimensions, gender_order=excluded.gender_order,
    event_order=excluded.event_order, event_venues=excluded.event_venues, updated_at=excluded.updated_at, updated_by=excluded.updated_by`)
    .bind(competitionId, venueCount, JSON.stringify(dims), JSON.stringify(genders.length ? genders : [...GENDER_CODES]), events.length ? JSON.stringify(events) : null, JSON.stringify(eventVenues), now, actor.userId).run();
  const data = { competitionId, venueCount, sortDimensions: dims, genderOrder: genders.length ? genders : [...GENDER_CODES], eventOrder: events, eventVenues };
  await audit(env, requestId, request, actor, 'admin.orderbook.config.save', 'order_configs', competitionId, { competitionId, venueCount, eventVenueOverrides: Object.keys(eventVenues).length });
  return { status: 200, data };
}

/** 手动调整出场顺序：接收当前版本的完整条目顺序，整体重排 start_order + 场次/场地 */
export async function adjustOrderEntries(request: Request, env: Env, actor: SessionPrincipal, requestId: string): Promise<{ status: number; data: unknown }> {
  // 精简数组格式 [id, sessionNumber, venueNumber][]，显著降低大批量请求体积
  const body = await readJson<{ competitionId?: string; rows?: [string, number, number][] }>(request, 512 * 1024);
  const competitionId = requiredId(body.competitionId, 'competitionId');
  const rows = body.rows;
  if (!Array.isArray(rows) || !rows.length) throw new HttpError(422, 'rows must not be empty', 'INVALID_FIELD');
  if (rows.length > 5000) throw new HttpError(422, 'too many entries', 'INVALID_FIELD');
  const book = await env.REGISTRATION_DB.prepare('SELECT id FROM order_books WHERE competition_id = ? AND is_current = 1 LIMIT 1').bind(competitionId).first<Row>();
  if (!book) throw new HttpError(404, 'No current order book', 'ORDER_BOOK_NOT_FOUND');
  const entries = rows.map(r => ({ id: r?.[0], sessionNumber: r?.[1], venueNumber: r?.[2] }));
  // 校验所有 id 都属于当前版本，且场次/场地合法
  for (const e of entries) {
    if (typeof e.id !== 'string' || !ID.test(e.id)) throw new HttpError(422, 'invalid entry id', 'INVALID_FIELD');
    if (!Number.isInteger(e.sessionNumber) || e.sessionNumber < 1 || e.sessionNumber > 10000) throw new HttpError(422, 'invalid sessionNumber', 'INVALID_FIELD');
    if (!Number.isInteger(e.venueNumber) || e.venueNumber < 1 || e.venueNumber > 100) throw new HttpError(422, 'invalid venueNumber', 'INVALID_FIELD');
  }
  // 不用 IN (2150 个 ?)：D1 单查询有绑定参数上限。改为拉取当前版本全部 id 到 Set 在应用层比对。
  const allRows = await env.REGISTRATION_DB.prepare('SELECT id FROM order_book_entries WHERE order_book_id = ?').bind(book.id).all<Row>();
  const ownedIds = new Set((allRows.results || []).map(r => String(r.id)));
  const ids = entries.map(e => e.id);
  if (ids.some(id => !ownedIds.has(id))) throw new HttpError(422, 'some entries do not belong to current order book', 'INVALID_FIELD');
  const now = new Date().toISOString();
  const OFFSET = 1000000; // 先整体平移，避开 UNIQUE(order_book_id,start_order) 中间态冲突
  const s1: D1PreparedStatement[] = [env.REGISTRATION_DB.prepare('UPDATE order_book_entries SET start_order = start_order + ? WHERE order_book_id = ?').bind(OFFSET, book.id)];
  const s2: D1PreparedStatement[] = [];
  entries.forEach((e, i) => {
    const label = `${e.sessionNumber}-${e.venueNumber}`;
    s2.push(env.REGISTRATION_DB.prepare(`UPDATE order_book_entries SET start_order = ?, session_number = ?, venue_number = ?, session_label = ?, bib_number = ?, created_at = created_at WHERE order_book_id = ? AND id = ?`)
      .bind(i + 1, e.sessionNumber, e.venueNumber, label, label, book.id, e.id));
  });
  for (let i = 0; i < s1.length; i += 100) await env.REGISTRATION_DB.batch(s1.slice(i, i + 100));
  for (let i = 0; i < s2.length; i += 100) await env.REGISTRATION_DB.batch(s2.slice(i, i + 100));
  await env.REGISTRATION_DB.prepare('UPDATE order_books SET published_at = ?, is_stale = 0 WHERE id = ?').bind(now, book.id).run();
  const data = { adjusted: entries.length, version: 0 };
  await audit(env, requestId, request, actor, 'admin.orderbook.adjust', 'order_books', String(book.id), { competitionId, adjusted: entries.length });
  return { status: 200, data };
}

export async function generateOrderBook(request: Request, env: Env, actor: SessionPrincipal, requestId: string): Promise<{ status: number; data: unknown }> {
  const body = await readJson<Record<string, unknown>>(request, 16 * 1024); const competitionId = requiredId(body.competitionId, 'competitionId'); const config = await loadOrderConfig(env, competitionId); const venueCount = Number(body.venueCount ?? config.venueCount); if (!Number.isInteger(venueCount) || venueCount < 1 || venueCount > 100) throw new HttpError(422, 'venueCount must be 1-100', 'INVALID_FIELD'); const key = idempotencyKey(request); const operation = `admin.orderbook.generate:${competitionId}`; const cached = await cachedResponse(env, actor.role, actor.userId, operation, key); if (cached) return cached;
  const token = crypto.randomUUID(); const now = new Date().toISOString(); const lock = await env.REGISTRATION_DB.prepare(`INSERT INTO order_generation_locks (competition_id,lock_token,locked_by,acquired_at,expires_at) VALUES (?,?,?,?,?)
    ON CONFLICT(competition_id) DO UPDATE SET lock_token=excluded.lock_token, locked_by=excluded.locked_by, acquired_at=excluded.acquired_at, expires_at=excluded.expires_at WHERE order_generation_locks.expires_at < excluded.acquired_at RETURNING lock_token`).bind(competitionId,token,actor.userId,now,new Date(Date.now() + 5 * 60_000).toISOString()).first<Row>();
  if (!lock || lock.lock_token !== token) throw new HttpError(409, 'Order generation is already running for this competition', 'ORDER_GENERATION_LOCKED');
  try {
    const competition = await getCompetition(env, competitionId); const versions = await env.REGISTRATION_DB.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM order_books WHERE competition_id = ?').bind(competitionId).first<Row>(); const orderBookId = crypto.randomUUID(); const version = Number(versions?.version || 0) + 1;
    await env.REGISTRATION_DB.prepare(`INSERT INTO order_books (id,competition_id,version,status,is_current,is_stale,generated_by,generated_at) VALUES (?,?,?,'building',0,0,?,?)`).bind(orderBookId,competitionId,version,actor.userId,now).run();
    const registrations = await env.REGISTRATION_DB.prepare(`SELECT r.*, e.category AS category FROM registrations r JOIN events e ON e.id = r.event_id JOIN event_groups g ON g.id = r.group_id WHERE r.competition_id = ? AND r.status = 'confirmed' ORDER BY ${buildOrderBy(config)}`).bind(competitionId).all<Row>();
    const rows = registrations.results || []; let order = 1; let session = 1; let venue = 1; let currentEventId = ''; const statements: D1PreparedStatement[] = [];
    // 每个项目的场地数：优先取该项目的独立配置。
    // 未配置时：计数赛回退全局 venueCount；非计数赛（花样/规定/民族跳绳操）默认 1 场地
    //（保持"一个场次一人/一组"的原行为，但管理员可自由改成任意场地数）。
    const venueCountFor = (eventId: string, category: string): number => {
      const n = config.eventVenues[eventId];
      if (Number.isInteger(n) && n >= 1 && n <= 100) return n;
      return category === '计数赛' ? venueCount : 1;
    };
    for (const registration of rows) {
      // 切换项目时，无论上一项目使用了多少场地，均从下一场次的 1 号场地重新开始。
      if (currentEventId && currentEventId !== String(registration.event_id)) {
        if (venue !== 1) session += 1;
        venue = 1;
      }
      currentEventId = String(registration.event_id);
      const category = String(registration.category || '');
      const eventVenueCount = venueCountFor(currentEventId, category);
      const label = `${session}-${venue}`;
      statements.push(env.REGISTRATION_DB.prepare(`INSERT INTO order_book_entries (id,order_book_id,registration_id,competition_id,event_id,event_name,group_id,group_name,start_order,session_label,session_number,venue_number,bib_number,club_id,club_name,athletes,coach_name) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),orderBookId,registration.id,competitionId,registration.event_id,registration.event_name,registration.group_id,registration.group_name,order,label,session,venue,label,registration.club_id,registration.club_name,registration.athletes,registration.coach_name));
      order += 1;
      // 所有项目统一按各自场地数轮询：本项目场地用满后进入下一场次、场地回到 1 号。
      // 非计数赛未配置场地数时 eventVenueCount 默认 1，效果仍是"一场次一人/一组"。
      venue += 1;
      if (venue > eventVenueCount) { session += 1; venue = 1; }
    }
    for (let index = 0; index < statements.length; index += 100) await env.REGISTRATION_DB.batch(statements.slice(index,index + 100));
    await env.REGISTRATION_DB.batch([env.REGISTRATION_DB.prepare(`UPDATE order_books SET is_current = 0 WHERE competition_id = ? AND is_current = 1`).bind(competitionId), env.REGISTRATION_DB.prepare(`UPDATE order_books SET status = 'published', is_current = 1, is_stale = 0, entry_count = ?, published_at = ? WHERE id = ? AND status = 'building'`).bind(rows.length,new Date().toISOString(),orderBookId)]);
    const data = { id: orderBookId, competitionId, version, entryCount: rows.length, status: 'published', stale: false, competition: competition.name }; await saveResponse(env, actor.role, actor.userId, operation, key, 201, data); await audit(env, requestId, request, actor, operation, 'order_books', orderBookId, { version, entryCount: rows.length }); return { status: 201, data };
  } catch (error) { throw error; } finally { await env.REGISTRATION_DB.prepare('DELETE FROM order_generation_locks WHERE competition_id = ? AND lock_token = ?').bind(competitionId,token).run(); }
}

/**
 * 运动员跨赛事自动继承（迁移无关，纯 INSERT，绝不修改/删除任何现有记录）。
 * 场景：某单位报名新赛事时，自动把该账号历史赛事报过名/上传过的运动员复制到当前赛事+队伍下，
 *       避免重复上传。按身份证号去重：同一身份证在历史多条只取最近 created_at 的一条；
 *       若当前赛事下已存在该身份证（UNIQUE(competition_id,id_card)）则跳过。
 * 安全：只按 actor.userId(club_id) 取自己的运动员；team_profile_id 必须属于该 club；
 *       全程幂等——重复调用只会返回 copied=0。
 */
export async function inheritClubAthletes(request: Request, env: Env, actor: SessionPrincipal, requestId: string): Promise<{ status: number; data: unknown }> {
  if (actor.role !== 'club') throw new HttpError(403, 'Only club accounts can inherit athletes', 'FORBIDDEN');
  const body = await readJson<{ competitionId?: unknown; teamProfileId?: unknown }>(request);
  const competitionId = requiredId(body.competitionId, 'competitionId');
  const teamProfileId = requiredId(body.teamProfileId, 'teamProfileId');

  // 校验赛事存在且属于可见范围
  const competition = await env.REGISTRATION_DB.prepare('SELECT id, name FROM competitions WHERE id = ?').bind(competitionId).first<Row>();
  if (!competition) throw new HttpError(404, 'Competition not found', 'COMPETITION_NOT_FOUND');

  // 校验目标队伍必须属于本俱乐部且属于当前赛事（防止把运动员建到错误赛事）
  const team = await env.REGISTRATION_DB.prepare('SELECT id FROM team_profiles WHERE id = ? AND club_id = ? AND competition_id = ?').bind(teamProfileId, actor.userId, competitionId).first<Row>();
  if (!team) throw new HttpError(403, 'Team profile does not belong to current club/competition', 'INVALID_TEAM');

  // 当前赛事下已有的身份证集合（跳过，避免 UNIQUE(competition_id,id_card) 冲突）
  const existingRows = await env.REGISTRATION_DB.prepare('SELECT id_card FROM athletes WHERE club_id = ? AND competition_id = ?').bind(actor.userId, competitionId).all<Row>();
  const existingCards = new Set((existingRows.results || []).map(r => String(r.id_card || '')));

  // 历史所有赛事的运动员（排除当前赛事），按 id_card 去重取最新一条
  const historyRows = await env.REGISTRATION_DB.prepare(`SELECT id, name, gender, birth_date, id_card, phone, avatar_url, id_card_photo, created_at
    FROM athletes WHERE club_id = ? AND competition_id <> ? ORDER BY created_at ASC`).bind(actor.userId, competitionId).all<Row>();
  const byCard = new Map<string, Row>();
  let skippedNoPhoto = 0;
  for (const row of historyRows.results || []) {
    const card = String(row.id_card || '');
    if (!card || existingCards.has(card)) continue;
    // 免冠照与身份证照均为必填：历史无照片记录不得继承到新赛事
    if (!isAthletePhotoUrl(row.avatar_url) || !isAthletePhotoUrl(row.id_card_photo)) {
      skippedNoPhoto++;
      continue;
    }
    // ORDER BY created_at ASC：后写覆盖先写，最终保留最新一条
    byCard.set(card, row);
  }

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  for (const row of byCard.values()) {
    statements.push(env.REGISTRATION_DB.prepare(`INSERT INTO athletes
      (id, club_id, competition_id, team_profile_id, name, gender, birth_date, id_card, phone, avatar_url, id_card_photo, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(crypto.randomUUID(), actor.userId, competitionId, teamProfileId,
        row.name, row.gender, row.birth_date, row.id_card,
        row.phone ?? null, row.avatar_url ?? null, row.id_card_photo ?? null, now, now));
  }
  for (let i = 0; i < statements.length; i += 100) await env.REGISTRATION_DB.batch(statements.slice(i, i + 100));

  const data = { competitionId, teamProfileId, copied: statements.length, totalAvailable: byCard.size, skippedNoPhoto };
  if (statements.length) await audit(env, requestId, request, actor, 'athletes.inherit', 'athletes', competitionId, { copied: statements.length });
  return { status: 200, data };
}
