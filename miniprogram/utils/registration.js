/**
 * 报名相关接口封装（对应 Web 端 src/lib/store.ts 的 registrationStore）
 */
const api = require('./api.js');

/** 查询可编辑状态（管理员解锁 / 自助修改窗口） */
function getEditState(competitionId, teamProfileId) {
  const params = [ 'competitionId=' + encodeURIComponent(competitionId) ];
  if (teamProfileId) params.push('teamProfileId=' + encodeURIComponent(teamProfileId));
  return api.request('/club/registrations/edit-state?' + params.join('&'), { method: 'GET' });
}

/**
 * 批量新增报名（正常报名路径）。
 * 一次请求提交整份清单，服务端单事务写入。
 */
function mutationKey(prefix) {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function batchCreate(input) {
  return api.request('/club/registrations/batch', {
    method: 'POST',
    header: { 'Idempotency-Key': mutationKey('batch') },
    data: {
      competitionId: input.competitionId,
      ...(input.teamProfileId ? { teamProfileId: input.teamProfileId } : {}),
      registrations: input.registrations,
    },
    timeout: 60000,
  });
}

/** 整单替换（自助修改窗口内） */
function replace(input) {
  return api.request('/club/registrations/replace', {
    method: 'POST',
    header: { 'Idempotency-Key': mutationKey('replace') },
    data: {
      competitionId: input.competitionId,
      ...(input.teamProfileId ? { teamProfileId: input.teamProfileId } : {}),
      registrations: input.registrations,
    },
    timeout: 60000,
  });
}

/** 取消本队全部报名 */
function cancelAll(competitionId, teamProfileId) {
  return api.request('/club/registrations', {
    method: 'DELETE',
    data: {
      competitionId,
      ...(teamProfileId ? { teamProfileId } : {}),
    },
    timeout: 60000,
  });
}

/** 删除单条报名 */
function removeOne(registrationId) {
  return api.request('/club/registrations/' + encodeURIComponent(registrationId), {
    method: 'DELETE',
  });
}

/** 修改待审核报名的运动员 / 教练 */
function updateOne(registrationId, input) {
  return api.request('/club/registrations/' + encodeURIComponent(registrationId), {
    method: 'PUT',
    data: {
      ...(input.athleteIds !== undefined ? { athleteIds: input.athleteIds } : {}),
      ...(input.coachId !== undefined ? { coachId: input.coachId } : {}),
    },
    timeout: 60000,
  });
}

/** 重新提交（被驳回后） */
function resubmit(registrationId) {
  return api.request('/club/registrations/' + encodeURIComponent(registrationId) + '/resubmit', {
    method: 'POST',
    data: {},
  });
}

module.exports = {
  getEditState: getEditState,
  batchCreate: batchCreate,
  replace: replace,
  cancelAll: cancelAll,
  removeOne: removeOne,
  updateOne: updateOne,
  resubmit: resubmit,
};
