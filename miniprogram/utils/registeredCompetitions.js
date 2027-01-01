/**
 * 本账号「已报名赛事」作用域。
 * 以 registrations.club_id 为唯一依据（与 Web 端俱乐部隔离口径一致），
 * 反推出已报名赛事及每个赛事下已报名的队伍，供「我的报名」「计分表」直接展示。
 * 报名记录与赛事列表无依赖关系，并行请求缩短加载耗时。
 */
const api = require('./api.js');
const data = require('./data.js');

function emptyScope() {
  return { competitions: [], teamIdsByComp: {} };
}

function loadRegisteredScope() {
  const app = typeof getApp === 'function' ? getApp() : null;
  const club = (app && app.globalData && app.globalData.club) || api.getStoredUser() || {};
  const clubId = club.id;
  if (!clubId) return Promise.resolve({ data: emptyScope(), error: null });

  const pageSize = 500;
  const loadPage = (offset, all) => data.select('registrations', 'id,competition_id,team_profile_id', [
    { op: 'eq', column: 'club_id', value: clubId },
  ], { limit: pageSize, offset: offset, order: [{ column: 'created_at', ascending: false }] }).then((res) => {
    if (res.error) return { data: null, error: res.error };
    const rows = all.concat(res.data || []);
    if ((res.data || []).length < pageSize) return { data: rows, error: null };
    return loadPage(offset + pageSize, rows);
  });

  return Promise.all([loadPage(0, []), data.listCompetitions()]).then((results) => {
    const regRes = results[0];
    const compRes = results[1];
    if (regRes.error) return { data: emptyScope(), error: regRes.error };
    if (compRes.error) return { data: emptyScope(), error: compRes.error };
    const teamIdsByComp = {};
    const compIds = new Set();
    (regRes.data || []).forEach((r) => {
      if (!r.competition_id) return;
      compIds.add(r.competition_id);
      if (!teamIdsByComp[r.competition_id]) teamIdsByComp[r.competition_id] = [];
      if (r.team_profile_id && teamIdsByComp[r.competition_id].indexOf(r.team_profile_id) < 0) {
        teamIdsByComp[r.competition_id].push(r.team_profile_id);
      }
    });
    if (!compIds.size) return { data: emptyScope(), error: null };
    const competitions = (compRes.data || []).filter((c) => compIds.has(c.id));
    return { data: { competitions: competitions, teamIdsByComp: teamIdsByComp }, error: null };
  });
}

module.exports = {
  loadRegisteredScope: loadRegisteredScope,
};
