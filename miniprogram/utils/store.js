/**
 * 小程序全局状态层
 * 统一缓存 club / competition / team / teams / wechat / theme，页面通过 subscribe 订阅。
 * 目的：减少每个页面 onShow 重复请求，写操作后只做局部刷新。
 */
const api = require('./api.js');
const data = require('./data.js');
const wechat = require('./wechat.js');
const theme = require('./theme.js');

const state = {
  club: null,
  competition: null,
  teamProfile: null,
  teams: [],
  wechatVisible: null,
  wechatTitle: '',
  themeClass: 'theme-light',
  ready: false,
};

const listeners = [];

function emit() {
  listeners.slice().forEach(function (fn) {
    try { fn(state); } catch (e) { console.error('[store] listener error', e); }
  });
}

function subscribe(fn) {
  if (typeof fn !== 'function') return function () {};
  if (listeners.indexOf(fn) < 0) listeners.push(fn);
  fn(state);
  return function () {
    const idx = listeners.indexOf(fn);
    if (idx >= 0) listeners.splice(idx, 1);
  };
}

function syncFromApp() {
  const app = typeof getApp === 'function' ? getApp() : null;
  state.club = (app && app.globalData.club) || api.getStoredUser() || null;
  state.competition = (app && app.globalData.competition) || null;
  state.teamProfile = (app && app.globalData.teamProfile) || null;
  state.themeClass = theme.isDark() ? 'theme-dark' : 'theme-light';
  state.ready = true;
  emit();
}

function setCompetition(competition) {
  const app = getApp();
  if (app) app.setContext(competition || null, undefined);
  state.competition = competition || null;
  state.teamProfile = null;
  state.teams = [];
  emit();
}

function setTeam(team) {
  const app = getApp();
  if (app) app.setContext(undefined, team || null);
  state.teamProfile = team || null;
  emit();
}

function contextKey() {
  return [
    state.club && state.club.id,
    state.competition && state.competition.id,
    state.teamProfile && state.teamProfile.id,
  ].join('|');
}

/** 刷新队伍列表；当前队伍失效时自动回退到第一支 */
function refreshTeams() {
  if (!state.club || !state.competition) return Promise.resolve();
  return data.listTeamProfiles(state.club.id, state.competition.id).then(function (res) {
    if (res.error) return;
    const teams = res.data || [];
    let team = state.teamProfile;
    if (!team || !teams.some(function (t) { return t.id === team.id; })) team = teams[0] || null;
    setTeam(team);
    state.teams = teams;
    emit();
  });
}

function refreshWechat(force) {
  if (state.wechatVisible !== null && !force) return Promise.resolve();
  return wechat.getWechatConfig().then(function (res) {
    const wc = (res && res.data) || {};
    state.wechatVisible = !!wc.visible;
    state.wechatTitle = wc.title || '';
    emit();
  });
}

function refreshTheme() {
  state.themeClass = theme.isDark() ? 'theme-dark' : 'theme-light';
  emit();
}

function refreshAll() {
  syncFromApp();
  return Promise.all([refreshTeams(), refreshWechat(false)]);
}

module.exports = {
  state: state,
  subscribe: subscribe,
  emit: emit,
  syncFromApp: syncFromApp,
  setCompetition: setCompetition,
  setTeam: setTeam,
  contextKey: contextKey,
  refreshTeams: refreshTeams,
  refreshWechat: refreshWechat,
  refreshTheme: refreshTheme,
  refreshAll: refreshAll,
};
