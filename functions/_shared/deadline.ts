/**
 * 报名截止时间统一校验（中心函数）。
 *
 * 语义（2026-08-29 拍板，与前端 src/lib/deadline.ts 保持完全一致）：
 *  1. 状态优先：status !== 'open'  → COMPETITION_NOT_OPEN（409）
 *  2. 时间次之：deadline='YYYY-MM-DD' 表示该日 23:59:59 之前仍可报，
 *     进入 23:59:59.001 起视为已过 → DEADLINE_PASSED（409）
 *  3. status===null/''/undefined → 当作 'draft' 走 COMPETITION_NOT_OPEN
 *  4. deadline 为 null/空/非法 → 不做时间校验（只看状态）
 *
 * 错误码策略：保留旧 REGISTRATION_CLOSED 兼容路径（仅当 status≠open 时仍抛旧码）
 *  新增更细粒度的 COMPETITION_NOT_OPEN / DEADLINE_PASSED 供前端差异化提示。
 *
 * 调用方：仅限 create / bulk / resubmit 三类"新建/重提"提交路径；
 * unlock / review / delete / cancel / update 等管理动作不调用本函数。
 *
 * @example
 *   assertCompetitionOpen({ status: 'open', registration_deadline: '2026-08-30' });
 *   // 当 2026-08-30T23:59:59.000Z 之前不抛；之后抛 DEADLINE_PASSED
 */
import { HttpError } from './http';
import type { Row } from './types';

export type DeadlineErrorCode = 'COMPETITION_NOT_OPEN' | 'DEADLINE_PASSED';
export type DeadlineCompatCode = 'REGISTRATION_CLOSED';

export interface DeadlineDecision {
  /** 距截止的剩余毫秒数；负数表示已过。null = 未设置 deadline */
  remaining_ms: number | null;
  /** 用于前端倒计时档位提示 */
  level: 'safe' | 'warning' | 'urgent' | 'expired';
  /** 截止时刻 Date 对象；null = 未设置 deadline */
  deadlineAt: Date | null;
}

/**
 * 仅返回判定结果（不抛错），给前端展示/倒计时用。
 * 与 assertCompetitionOpen 在语义上必须完全一致。
 */
export function evaluateDeadline(
  row: { status?: unknown; registration_deadline?: unknown; force_open?: unknown },
  now: Date = new Date(),
): DeadlineDecision & { ok: boolean; reason?: DeadlineErrorCode | 'OK' } {
  const status = typeof row.status === 'string' ? row.status : '';
  if (status !== 'open') {
    return { ok: false, reason: 'COMPETITION_NOT_OPEN', remaining_ms: null, level: 'expired', deadlineAt: null };
  }
  // 管理端「特殊情况强制开放」：force_open=1 时跳过截止时间校验（状态仍须为 open）
  if (row.force_open === 1 || row.force_open === true || row.force_open === '1') {
    return { ok: true, reason: 'OK', remaining_ms: null, level: 'safe', deadlineAt: null };
  }
  const raw = row.registration_deadline;
  const deadlineAt = parseDeadlineAt(raw);
  if (!deadlineAt) {
    return { ok: true, remaining_ms: null, level: 'safe', deadlineAt: null };
  }
  const remaining_ms = deadlineAt.getTime() - now.getTime();
  if (remaining_ms <= 0) {
    return { ok: false, reason: 'DEADLINE_PASSED', remaining_ms, level: 'expired', deadlineAt };
  }
  // 三档阈值：3 天以上 safe、24h~3d warning、<24h urgent
  const ONE_DAY = 24 * 60 * 60 * 1000;
  const THREE_DAYS = 3 * ONE_DAY;
  const level: DeadlineDecision['level'] =
    remaining_ms > THREE_DAYS ? 'safe' : remaining_ms > ONE_DAY ? 'warning' : 'urgent';
  return { ok: true, remaining_ms, level, deadlineAt };
}

/**
 * 解析截止时间存储值，统一按北京时间（UTC+8）解释（与前端 src/lib/deadline.ts 一致）：
 *  - 'YYYY-MM-DD'            → 当日 23:59:59.999（北京时间）
 *  - 'YYYY-MM-DDTHH:mm[:ss]' → 该时刻（北京时间，管理端 datetime-local 值）
 *  - 其他/null/非法          → null（不做时间校验）
 */
export function parseDeadlineAt(raw: unknown): Date | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(raw.trim());
  if (!m) return null;
  const [, date, hh, mm, ss] = m;
  const time = hh && mm
    ? `${hh}:${mm}:${ss ?? '00'}.000`
    : '23:59:59.999';
  const at = new Date(`${date}T${time}+08:00`);
  return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * 抛错版：用于后端写入路径。
 *
 * 错误码：
 *  - status≠'open'         → 409 COMPETITION_NOT_OPEN
 *  - deadline 已过         → 409 DEADLINE_PASSED
 *
 * @param lockDeadline=false 时跳过时间检查（仅检查 status）。
 *   用于 update/edit pending registration 的场景：deadline 已过后，
 *   管理员已 unlock 的待审核记录仍允许调整运动员名单。
 *
 * 兼容：仍然抛出与旧版同名的 HttpError 形态（status 409 + 中文 message），
 * 但 code 字段切换为新码；旧版 REGISTRATION_CLOSED 仅在 message 字符串中保留，
 * 不作为独立 code 返回，避免双码歧义。
 */
export function assertCompetitionOpen(row: Row, now: Date = new Date(), options: { lockDeadline?: boolean } = {}): void {
  const lockDeadline = options.lockDeadline !== false; // 默认锁
  if (!lockDeadline) {
    const status = typeof row.status === 'string' ? row.status : '';
    if (status !== 'open') {
      throw new HttpError(409, 'Competition is not open for registration', 'COMPETITION_NOT_OPEN');
    }
    return;
  }
  const decision = evaluateDeadline(row, now);
  if (decision.ok) return;
  if (decision.reason === 'COMPETITION_NOT_OPEN') {
    throw new HttpError(409, 'Competition is not open for registration', 'COMPETITION_NOT_OPEN');
  }
  if (decision.reason === 'DEADLINE_PASSED') {
    throw new HttpError(409, 'Registration deadline has passed', 'DEADLINE_PASSED');
  }
  // 理论上不可达；兜底保持旧码
  throw new HttpError(409, 'Competition is not open for registration', 'REGISTRATION_CLOSED');
}

/**
 * 自助修改窗口判定（2026-12-08 新增）。
 *
 * 语义：报名提交后，俱乐部可在 self_edit_deadline 之前自助取消/增删/更改报名项目，
 * 无需管理员解锁。窗口用尽后仍走原有管理员 unlock 路径（管理员特权保留）。
 *
 * - self_edit_deadline 为 null/空/非法 → 不开放自助修改（保守，默认锁）
 * - 时间解释与 parseDeadlineAt 一致（北京时间）
 * - 时间未到/正好等于截止时刻 → 开放；之后 → 关闭
 */
export function evaluateSelfEditWindow(
  row: { status?: unknown; force_open?: unknown; self_edit_deadline?: unknown },
  now: Date = new Date(),
): { ok: boolean; reason?: 'SELF_EDIT_CLOSED'; deadlineAt: Date | null; remaining_ms: number | null } {
  // 管理端「特殊情况强制开放」：force_open=1 时报名链路（含取消/替换）同步放行，
  // 避免出现「能提交新报名却不能取消旧报名」的半开放状态（状态仍须为 open）。
  if (row.status === 'open' && (row.force_open === 1 || row.force_open === true || row.force_open === '1')) {
    return { ok: true, reason: undefined, deadlineAt: null, remaining_ms: null };
  }
  const deadlineAt = parseDeadlineAt(row.self_edit_deadline);
  if (!deadlineAt) {
    return { ok: false, reason: 'SELF_EDIT_CLOSED', deadlineAt: null, remaining_ms: null };
  }
  const remaining_ms = deadlineAt.getTime() - now.getTime();
  if (remaining_ms <= 0) {
    return { ok: false, reason: 'SELF_EDIT_CLOSED', deadlineAt, remaining_ms };
  }
  return { ok: true, deadlineAt, remaining_ms };
}

/** 抛错版：自助修改窗口已关闭时抛 409 SELF_EDIT_CLOSED */
export function assertSelfEditOpen(row: Row, now: Date = new Date()): void {
  const decision = evaluateSelfEditWindow(row, now);
  if (!decision.ok) {
    throw new HttpError(409, 'Self-service edit window is closed', 'SELF_EDIT_CLOSED');
  }
}

/**
 * 仅在需要保留旧 code 字符串时使用（仅限给前端字符串匹配用，非主路径）。
 * 当前统一改用 COMPETITION_NOT_OPEN / DEADLINE_PASSED 即可。
 */
export function assertCompetitionOpenCompat(row: Row, now: Date = new Date()): void {
  const status = typeof row.status === 'string' ? row.status : '';
  if (status !== 'open') {
    throw new HttpError(409, 'Competition is not open for registration', 'REGISTRATION_CLOSED');
  }
  const decision = evaluateDeadline(row, now);
  if (!decision.ok && decision.reason === 'DEADLINE_PASSED') {
    throw new HttpError(409, 'Registration deadline has passed', 'REGISTRATION_CLOSED');
  }
}
