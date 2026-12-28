/**
 * 赛事展示状态适配层。
 *
 * miniprogram/utils/deadline.js 由 Web 端自动转译生成，其
 * getCompetitionDisplayStatus 期望 camelCase 字段（registrationDeadline /
 * endDate / forceOpen）。但 data.listCompetitions() 返回的是 D1 原始行，
 * 字段是 snake_case（registration_deadline / end_date / force_open）。
 * 直接把原始行传进去会因字段缺失判定为「无截止时间」，导致已截止赛事
 * 仍显示「报名中」。
 *
 * 这里做字段映射后再交给 deadline 判断，语义与 Web 端 store 映射保持一致。
 */
const deadline = require('./deadline.js');

function pick(row, camelKey, snakeKey) {
  if (!row) return undefined;
  const camel = row[camelKey];
  if (camel !== undefined && camel !== null) return camel;
  return row[snakeKey];
}

/** 传入 D1 原始赛事行，返回与 Web 端一致的展示状态：open/closed/completed/draft */
function getDisplayStatus(row, now) {
  return deadline.getCompetitionDisplayStatus({
    status: row && row.status,
    registrationDeadline: pick(row, 'registrationDeadline', 'registration_deadline'),
    endDate: pick(row, 'endDate', 'end_date'),
    forceOpen: pick(row, 'forceOpen', 'force_open'),
  }, now);
}

/**
 * 传入 D1 原始赛事行，判断是否可报名。
 * 与赛事首页 canRegister 完全同口径：同时拦截报名截止与比赛已结束，
 * 不直接把原始行交给 deadline.isCompetitionRegOpen（该函数期望 camelCase 字段）。
 */
function isRegOpen(row, now) {
  if (getDisplayStatus(row, now) !== 'open') return false;
  const force = row && (row.force_open !== undefined ? row.force_open : row.forceOpen);
  if (force === 1 || force === true || force === '1') return true;
  // 兜底：若未配置报名截止时间但比赛结束日期已过，也不应继续开放报名
  const endAt = deadline.parseDeadlineAt(pick(row, 'endDate', 'end_date'));
  const current = now || new Date();
  if (endAt && endAt.getTime() <= current.getTime()) return false;
  return true;
}

module.exports = {
  getDisplayStatus: getDisplayStatus,
  isRegOpen: isRegOpen,
};
