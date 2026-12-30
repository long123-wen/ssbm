/**
 * 小程序数据服务层
 *
 * 封装对后端 /api/data/<table>/query 的常用查询，语义与 Web 端 src/lib/store.ts 对齐。
 * 所有查询都会自动带上登录 token。
 */
const api = require('./api.js');

const TABLES = {
  competitions: 'competitions',
  events: 'events',
  event_groups: 'event_groups',
  clubs: 'clubs',
  team_leaders: 'team_leaders',
  coaches: 'coaches',
  athletes: 'athletes',
  registrations: 'registrations',
  order_entries: 'order_entries',
  scorecard_entries: 'scorecard_entries',
  order_book_entries: 'order_book_entries',
  team_profiles: 'team_profiles',
  liability_agreements: 'liability_agreements',
  app_configs: 'app_configs',
  registration_drafts: 'registration_drafts',
  team_event_limits: 'team_event_limits',
  competition_banners: 'competition_banners',
};

/** 通用查询：filters 语法与后端一致 [{op:'eq',column,value}] */
function select(table, columns, filters, options) {
  const opts = options || {};
  return api.query(table, {
    columns: columns,
    filters: filters || [],
    // order 必须是数组：[{ column, ascending }]
    ...(opts.order ? { order: opts.order } : {}),
    ...(opts.limit ? { limit: opts.limit } : {}),
    ...(opts.offset ? { offset: opts.offset } : {}),
  });
}

/** 取全部可报名赛事（俱乐部端可见） */
function listCompetitions() {
  return select(TABLES.competitions, '*', [], { order: [{ column: 'start_date', ascending: false }] }).then(function (res) {
    if (res.error) return res;
    return { data: res.data || [], error: null };
  });
}

/** 按 id 读取赛事最新配置，避免小程序全局缓存与管理端开关不同步 */
function getCompetition(id) {
  return select(TABLES.competitions, '*', [
    { op: 'eq', column: 'id', value: id },
  ], { limit: 1 }).then(function (res) {
    if (res.error) return res;
    return { data: (res.data && res.data[0]) || null, error: null };
  });
}

/** 全系统启用的首页轮播图（按 sort_order 升序，不按赛事过滤） */
function listEnabledBanners() {
  return select(TABLES.competition_banners, '*', [
    { op: 'eq', column: 'is_enabled', value: true },
  ], { order: [{ column: 'sort_order', ascending: true }] }).then(function (res) {
    if (res.error) return res;
    return { data: res.data || [], error: null };
  });
}

/** 某赛事的项目列表 */
function listEvents(competitionId) {
  return select(TABLES.events, '*', [
    { op: 'eq', column: 'competition_id', value: competitionId },
  ], { order: [{ column: 'order_index', ascending: true }] });
}

/**
 * 某赛事的分组列表
 * 注意：event_groups 表没有 competition_id 列，只能通过 event_id 关联。
 */
function listEventGroups(competitionId, eventId) {
  return listEvents(competitionId).then(function (res) {
    if (res.error) return res;
    const eventIds = (res.data || []).map(function (ev) { return ev.id; });
    if (eventId) {
      const only = eventIds.filter(function (id) { return id === eventId; });
      return listGroupsByEventIds(only);
    }
    if (!eventIds.length) return { data: [], error: null };
    return listGroupsByEventIds(eventIds);
  });
}

/** 按项目 id 批量查分组（单次 in 查询，避免 N+1） */
function listGroupsByEventIds(eventIds) {
  return select(TABLES.event_groups, '*', [
    { op: 'in', column: 'event_id', value: eventIds },
  ], { order: [{ column: 'order_index', ascending: true }] });
}

/** 当前俱乐部的队伍列表 */
function listTeamProfiles(clubId, competitionId) {
  const filters = [
    { op: 'eq', column: 'club_id', value: clubId },
    { op: 'eq', column: 'competition_id', value: competitionId },
  ];
  return select(TABLES.team_profiles, '*', filters);
}

/** 某队伍的运动员 */
function listAthletes(clubId, competitionId, teamProfileId) {
  const filters = [
    { op: 'eq', column: 'club_id', value: clubId },
    { op: 'eq', column: 'competition_id', value: competitionId },
  ];
  if (teamProfileId) filters.push({ op: 'eq', column: 'team_profile_id', value: teamProfileId });
  return select(TABLES.athletes, '*', filters);
}

/** 某队伍的教练 / 领队 */
function listCoaches(clubId, competitionId, teamProfileId) {
  const filters = [
    { op: 'eq', column: 'club_id', value: clubId },
    { op: 'eq', column: 'competition_id', value: competitionId },
  ];
  if (teamProfileId) filters.push({ op: 'eq', column: 'team_profile_id', value: teamProfileId });
  return select(TABLES.coaches, '*', filters);
}

function listTeamLeaders(clubId, competitionId, teamProfileId) {
  const filters = [
    { op: 'eq', column: 'club_id', value: clubId },
    { op: 'eq', column: 'competition_id', value: competitionId },
  ];
  if (teamProfileId) filters.push({ op: 'eq', column: 'team_profile_id', value: teamProfileId });
  return select(TABLES.team_leaders, '*', filters);
}

/** 当前俱乐部某赛事的报名记录 */
function listRegistrations(clubId, competitionId, teamProfileId) {
  const filters = [
    { op: 'eq', column: 'club_id', value: clubId },
    { op: 'eq', column: 'competition_id', value: competitionId },
  ];
  if (teamProfileId) filters.push({ op: 'eq', column: 'team_profile_id', value: teamProfileId });
  return select(TABLES.registrations, '*', filters);
}

/** 某赛事的出场顺序（order_book_entries） */
function listOrderBook(competitionId) {
  return select(TABLES.order_book_entries, '*', [
    { op: 'eq', column: 'competition_id', value: competitionId },
  ]);
}

/** 某赛事的计分表数据 */
function listScorecards(competitionId) {
  return select(TABLES.scorecard_entries, '*', [
    { op: 'eq', column: 'competition_id', value: competitionId },
  ]);
}

/** 限报配置（用于前端预校验） */
function listLimitConfigs(competitionId) {
  return select(TABLES.limit_configs, '*', [
    { op: 'eq', column: 'competition_id', value: competitionId },
  ]);
}

/** 项目×组别 全局限报规则 */
function listTeamEventLimits(competitionId) {
  return select(TABLES.team_event_limits, '*', [
    { op: 'eq', column: 'competition_id', value: competitionId },
  ]);
}

/** 责任书签署状态 */
function listAgreements(clubId, competitionId, teamProfileId) {
  const filters = [
    { op: 'eq', column: 'club_id', value: clubId },
    { op: 'eq', column: 'competition_id', value: competitionId },
  ];
  if (teamProfileId) filters.push({ op: 'eq', column: 'team_profile_id', value: teamProfileId });
  return select(TABLES.liability_agreements, '*', filters);
}

/**
 * 签署责任书（一队一签，对齐 Web 端 liabilityAgreementStore.sign）。
 * 写入走通用 insert；若并发撞唯一约束，由调用方回读已有记录兜底。
 */
function signAgreement(input) {
  return api.request('/data/' + TABLES.liability_agreements + '/query', {
    method: 'POST',
    data: {
      action: 'insert',
      payload: [{
        club_id: input.clubId,
        competition_id: input.competitionId,
        team_profile_id: input.teamProfileId,
        signer_name: input.signerName,
        signer_role: input.signerRole,
        agreement_version: input.agreementVersion,
        signed_at: input.signedAt,
      }],
      single: 'single',
    },
  });
}

/** 报名草稿（云端草稿） */
function getDraft(clubId, competitionId, teamProfileId) {
  return select(TABLES.registration_drafts, '*', [
    { op: 'eq', column: 'club_id', value: clubId },
    { op: 'eq', column: 'competition_id', value: competitionId },
    { op: 'eq', column: 'team_profile_id', value: teamProfileId },
  ]).then(function (res) {
    if (res.error) return res;
    return { data: (res.data && res.data[0]) || null, error: null };
  });
}

/**
 * 保存报名草稿（账号级别，存云端 D1；空清单删除记录）
 * 后端仅支持 select/insert/update/delete，不支持 upsert，因此先查后写。
 */
function saveDraft(clubId, competitionId, teamProfileId, items) {
  const scope = teamProfileId || '';
  return getDraft(clubId, competitionId, scope).then(function (res) {
    if (res.error) return res;
    const existing = res.data;
    if (!items || !items.length) {
      if (!existing) return { data: null, error: null };
      return api.request('/data/' + TABLES.registration_drafts + '/query', {
        method: 'POST',
        data: {
          action: 'delete',
          filters: [
            { op: 'eq', column: 'club_id', value: clubId },
            { op: 'eq', column: 'competition_id', value: competitionId },
            { op: 'eq', column: 'team_profile_id', value: scope },
          ],
        },
      });
    }
    if (existing) {
      return api.request('/data/' + TABLES.registration_drafts + '/query', {
        method: 'POST',
        data: {
          action: 'update',
          payload: { items: items },
          filters: [{ op: 'eq', column: 'id', value: existing.id }],
        },
      });
    }
    return api.request('/data/' + TABLES.registration_drafts + '/query', {
      method: 'POST',
      data: {
        action: 'insert',
        payload: {
          club_id: clubId,
          competition_id: competitionId,
          team_profile_id: scope,
          items: items,
        },
      },
    });
  });
}

/** 微信群公告配置（群名 + 是否展示） */
function getWechatConfig() {
  return select(TABLES.app_configs, 'config_key,config_value', [
    { op: 'in', column: 'config_key', value: ['wechat_group_title', 'wechat_group_visible'] },
  ]).then(function (res) {
    if (res.error) return res;
    const map = {};
    (res.data || []).forEach(function (row) {
      map[row.config_key] = row.config_value;
    });
    return { data: map, error: null };
  });
}

module.exports = {
  TABLES: TABLES,
  select: select,
  listCompetitions: listCompetitions,
  getCompetition: getCompetition,
  listEnabledBanners: listEnabledBanners,
  listEvents: listEvents,
  listEventGroups: listEventGroups,
  listGroupsByEventIds: listGroupsByEventIds,
  listTeamProfiles: listTeamProfiles,
  listAthletes: listAthletes,
  listCoaches: listCoaches,
  listTeamLeaders: listTeamLeaders,
  listRegistrations: listRegistrations,
  listOrderBook: listOrderBook,
  listScorecards: listScorecards,
  listLimitConfigs: listLimitConfigs,
  listTeamEventLimits: listTeamEventLimits,
  listAgreements: listAgreements,
  signAgreement: signAgreement,
  getDraft: getDraft,
  saveDraft: saveDraft,
  getWechatConfig: getWechatConfig,
};
