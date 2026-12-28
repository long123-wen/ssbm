/**
 * 报名截止时间统一校验（前端镜像）。
 *
 * 必须与 functions/_shared/deadline.ts 保持完全一致的语义：
 *  1. status !== 'open'  → COMPETITION_NOT_OPEN
 *  2. deadline='YYYY-MM-DD' → 该日 23:59:59.999 之前可报，之后 → DEADLINE_PASSED
 *  3. deadline 为 null/空/非法 → 不做时间校验
 *
 * 前端不抛错，只返回 decision 对象；由调用方决定禁用按钮 / 弹 toast / 隐藏入口。
 */

export type DeadlineErrorCode = 'COMPETITION_NOT_OPEN' | 'DEADLINE_PASSED';
export type DeadlineLevel = 'safe' | 'warning' | 'urgent' | 'expired';

export interface DeadlineDecision {
  ok: boolean;
  /** 错误码：'COMPETITION_NOT_OPEN' | 'DEADLINE_PASSED' | null（ok=true） */
  reason: DeadlineErrorCode | null;
  /** 距截止的剩余毫秒数；负数=已过；null=未设置 */
  remaining_ms: number | null;
  /** UI 倒计时档位 */
  level: DeadlineLevel;
  /** 截止时刻 Date 对象；null=未设置 */
  deadlineAt: Date | null;
  /** 用户可读的中文 message（仅在 ok=false 时有值） */
  message: string | null;
}

const ONE_DAY = 24 * 60 * 60 * 1000;
const THREE_DAYS = 3 * ONE_DAY;

/**
 * 解析截止时间值（存储格式），统一按北京时间（UTC+8）解释：
 *  - 'YYYY-MM-DD'               → 当日 23:59:59.999（北京时间）
 *  - 'YYYY-MM-DDTHH:mm[:ss]'    → 该时刻（北京时间，datetime-local 值）
 *  - 其他/null/非法             → null（不做时间校验）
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

/** 存储值 → 用户可读显示（'2026-09-19T18:00' → '2026-09-19 18:00'；日期保持原样） */
export function formatDeadlineValue(raw: string | null | undefined): string {
  if (!raw) return '';
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2})?$/.exec(raw.trim());
  if (m) return `${m[1]} ${m[2]}`;
  return raw;
}

/** 存储值 → datetime-local 输入框值（'YYYY-MM-DD' → 'YYYY-MM-DDT23:59'，其余原样） */
export function toDatetimeLocalValue(raw: string | null | undefined): string {
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) return `${raw.trim()}T23:59`;
  return raw.trim();
}

/**
 * 仅返回判定结果，不抛错。
 * @param row  包含 status 与 registration_deadline 的对象
 * @param now  可选测试用当前时间，默认 new Date()
 */
export function evaluateDeadline(
  row: { status?: unknown; registration_deadline?: unknown; force_open?: unknown },
  now: Date = new Date(),
): DeadlineDecision {
  const status = typeof row.status === 'string' ? row.status : '';
  if (status !== 'open') {
    return {
      ok: false,
      reason: 'COMPETITION_NOT_OPEN',
      remaining_ms: null,
      level: 'expired',
      deadlineAt: null,
      message: '该赛事当前未开放报名',
    };
  }
  // 管理端「特殊情况强制开放」：force_open=1 时跳过截止时间校验（状态仍须为 open）
  if (row.force_open === 1 || row.force_open === true || row.force_open === '1') {
    return {
      ok: true,
      reason: null,
      remaining_ms: null,
      level: 'safe',
      deadlineAt: null,
      message: null,
    };
  }
  const raw = row.registration_deadline;
  const deadlineAt = parseDeadlineAt(raw);
  if (!deadlineAt) {
    return {
      ok: true,
      reason: null,
      remaining_ms: null,
      level: 'safe',
      deadlineAt: null,
      message: null,
    };
  }
  const remaining_ms = deadlineAt.getTime() - now.getTime();
  if (remaining_ms <= 0) {
    return {
      ok: false,
      reason: 'DEADLINE_PASSED',
      remaining_ms,
      level: 'expired',
      deadlineAt,
      message: '报名已截止',
    };
  }
  const level: DeadlineLevel =
    remaining_ms > THREE_DAYS ? 'safe' : remaining_ms > ONE_DAY ? 'warning' : 'urgent';
  return {
    ok: true,
    reason: null,
    remaining_ms,
    level,
    deadlineAt,
    message: null,
  };
}

/**
 * 把 remaining_ms 渲染成「距截止还剩 X 天 Y 小时」等用户可读文案。
 * level='expired' 时返回 '报名已截止'。
 */
export function formatDeadlineRemaining(decision: DeadlineDecision): string {
  if (decision.level === 'expired') return '报名已截止';
  if (decision.remaining_ms === null) return '';
  const days = Math.floor(decision.remaining_ms / ONE_DAY);
  const hours = Math.floor((decision.remaining_ms % ONE_DAY) / (60 * 60 * 1000));
  if (days > 3) return `距截止还剩 ${days} 天`;
  if (days > 0) return `距截止还剩 ${days} 天 ${hours} 小时`;
  if (hours > 0) return `距截止还剩 ${hours} 小时`;
  const minutes = Math.max(1, Math.floor(decision.remaining_ms / (60 * 1000)));
  return `距截止还剩 ${minutes} 分钟`;
}

/**
 * 赛事是否处于「自助修改期」：报名截止后，管理端仍开放了一段自助修改窗口。
 * 与后端 evaluateSelfEditWindow 同语义：仅看 self_edit_deadline，状态须为 open。
 * 用于让截止后的赛事仍出现在报名表单的可选列表中（否则用户无法进入自助修改）。
 */
export function isCompetitionSelfEditOpen(comp: {
  status?: string | null;
  forceOpen?: unknown;
  selfEditDeadline?: string | null;
}): boolean {
  if (comp.status !== 'open') return false;
  // 与后端 evaluateSelfEditWindow 一致：特殊开放通道同步放行自助修改
  if (comp.forceOpen === 1 || comp.forceOpen === true || comp.forceOpen === '1') return true;
  const at = parseDeadlineAt(comp.selfEditDeadline);
  return at !== null && at.getTime() > Date.now();
}

/**
 * 根据错误码返回用户可读的中文提示（用于 toast / 横幅）。
 */
export function deadlineErrorMessage(code: DeadlineErrorCode | null): string {
  if (code === 'COMPETITION_NOT_OPEN') return '该赛事当前未开放报名';
  if (code === 'DEADLINE_PASSED') return '报名已截止';
  return '';
}

/**
 * 便捷判断：赛事当前是否可报名（status=open 且未过截止，或管理端强制开放）。
 * 传入 camelCase 的 Competition 对象，用于客户端过滤赛事列表。
 */
export function isCompetitionRegOpen(comp: {
  status?: string | null;
  registrationDeadline?: string | null;
  forceOpen?: boolean | number | null;
}): boolean {
  return evaluateDeadline({
    status: comp.status ?? undefined,
    registration_deadline: comp.registrationDeadline ?? undefined,
    force_open: comp.forceOpen ?? undefined,
  }).ok;
}

/**
 * 赛事卡片展示状态：按真实截止时间动态判定，不直接读静态 status。
 * 解决「报名早已截止/比赛已结束，但 status 还是 open → 卡片仍显示报名中」的问题。
 * - status=draft/closed/completed → 原样
 * - status=open 且报名未截止（或 force_open 强制开放）→ 报名中
 * - status=open 但报名截止已过、比赛结束日期也过了 → 已结束
 * - status=open 但仅报名截止已过 → 已截止
 */
export type CompetitionDisplayStatus = 'draft' | 'open' | 'closed' | 'completed';
export function getCompetitionDisplayStatus(
  comp: {
    status?: string | null;
    registrationDeadline?: string | null;
    endDate?: string | null;
    forceOpen?: boolean | number | null;
  },
  now: Date = new Date(),
): CompetitionDisplayStatus {
  const status = comp.status;
  if (status !== 'open') {
    if (status === 'closed' || status === 'completed' || status === 'draft') return status;
    return 'draft';
  }
  // status=open：报名开放中（含 force_open 强制开放）→ 报名中
  const decision = evaluateDeadline({
    status: 'open',
    registration_deadline: comp.registrationDeadline ?? undefined,
    force_open: comp.forceOpen ?? undefined,
  }, now);
  if (decision.ok) return 'open';
  // 报名截止已过：若比赛结束日期也已过 → 已结束，否则已截止
  const endAt = parseDeadlineAt(comp.endDate);
  if (endAt && endAt.getTime() <= now.getTime()) return 'completed';
  return 'closed';
}
