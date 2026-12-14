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

module.exports = {
  getDisplayStatus: getDisplayStatus,
};
