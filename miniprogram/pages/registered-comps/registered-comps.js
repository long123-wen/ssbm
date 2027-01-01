/**
 * 选择已报名赛事 —— 「我的报名」「计分表」的统一前置选择页。
 *
 * 只列出当前账号已报名的赛事（以 registrations.club_id 为准），
 * 以长条卡片展示赛事摘要，点击「查看报名」后再进入对应详情页。
 */
const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const deadline = require('../../utils/deadline.js');
const competitionStatus = require('../../utils/competitionStatus.js');
const registered = require('../../utils/registeredCompetitions.js');
const pageBehavior = require('../../utils/pageBehavior.js');
const pageCache = require('../../utils/pageCache.js');

const STATUS_LABEL = {
  open: { label: '报名中', cls: 'badge-success' },
  draft: { label: '筹备中', cls: 'badge-muted' },
  closed: { label: '已截止', cls: 'badge-warning' },
  completed: { label: '已结束', cls: 'badge-muted' },
};

/** 两种入口共用一个页面，用 mode 区分文案与跳转目标 */
const MODE_META = {
  myregs: {
    title: '我的报名',
    subtitle: '选择已报名赛事，查看报名详情',
    emptyDesc: '当前账号暂无已报名的赛事',
    actionText: '查看报名',
    iconSrc: '/assets/icons/ic-signup.png',
  },
  scorecards: {
    title: '计分表',
    subtitle: '选择已报名赛事，查看出场顺序与计分表',
    emptyDesc: '当前账号暂无已报名的赛事',
    actionText: '查看计分表',
    iconSrc: '/assets/icons/ic-scorecard.png',
  },
};

Page({
  behaviors: [pageBehavior],
  data: {
    loading: true,
    error: '',
    mode: 'myregs',
    meta: MODE_META.myregs,
    /** 已报名赛事长条卡片：[{ id, name, statusLabel, statusCls, eventText, regText, countText }] */
    competitions: [],
  },

  onLoad: function (options) {
    const mode = options && options.mode === 'scorecards' ? 'scorecards' : 'myregs';
    const meta = MODE_META[mode] || MODE_META.myregs;
    this.setData({ mode: mode, meta: meta });
    // 导航栏说明当前是选择步骤，与页头功能名区分，避免两层标题重复
    wx.setNavigationBarTitle({ title: '选择已报名赛事' });
  },

  onShow: function () {
    if (!api.getToken()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    return this.loadCompetitions();
  },

  onPullDownRefresh: function () {
    this.loadCompetitions().then(() => wx.stopPullDownRefresh());
  },

  /** 已报名赛事 + 每个赛事的报名项/队伍数摘要；有缓存时先秒开再后台刷新 */
  loadCompetitions: function () {
    const cacheKey = 'picker';
    const cached = pageCache.readCache(cacheKey);
    this._cacheRendered = false;
    if (cached && cached.length) {
      this._cacheRendered = true;
      this.setData({ loading: false, error: '', competitions: cached });
    } else {
      this.setData({ loading: true, error: '' });
    }
    return registered.loadRegisteredScope().then((scope) => {
      if (scope.error) {
        if (!this._cacheRendered) {
          this.setData({ loading: false, error: scope.error.message || '赛事加载失败' });
        }
        return;
      }
      const comps = scope.data.competitions || [];
      if (!comps.length) {
        this.setData({ loading: false, competitions: [] });
        pageCache.writeCache(cacheKey, []);
        return;
      }
      const summaryPromise = api.request('/club/registration-summary', { method: 'GET' });
      return summaryPromise.then((summaryRes) => {
        const summaryRows = Array.isArray(summaryRes.data) ? summaryRes.data : [];
        if (summaryRes.error || !summaryRows.length) {
          // 兼容旧后端未部署聚合接口：暂时回退逐赛事查询，不影响功能。
          const club = getApp().globalData.club || api.getStoredUser() || {};
          return Promise.all(comps.map((comp) => data.listRegistrations(club.id, comp.id).then((res) => ({ comp: comp, rows: res.error ? [] : (res.data || []) })))).then((fallbackRows) => {
            const summaryMap = {};
            fallbackRows.forEach((item) => { summaryMap[item.comp.id] = { registration_count: item.rows.length, team_count: (scope.data.teamIdsByComp[item.comp.id] || []).length }; });
            return { summaryMap: summaryMap, comps: comps };
          });
        }
        const summaryMap = {};
        summaryRows.forEach((row) => { summaryMap[row.competition_id] = row; });
        return Promise.resolve({ summaryMap: summaryMap, comps: comps });
      }).then(({ summaryMap, comps: summaryComps }) => {
        return Promise.all(summaryComps.map((comp) => {
          const registeredTeams = scope.data.teamIdsByComp[comp.id] || [];
          const summary = summaryMap[comp.id] || {};
          const status = competitionStatus.getDisplayStatus(comp);
          const st = STATUS_LABEL[status] || STATUS_LABEL.draft;
          const start = deadline.formatDeadlineValue(comp.start_date || '');
          const end = deadline.formatDeadlineValue(comp.end_date || '');
          return {
            id: comp.id,
            name: comp.name || '未命名赛事',
            subtitle: comp.subtitle || '',
            venue: comp.venue || '',
            statusLabel: st.label,
            statusCls: st.cls,
            regText: deadline.formatDeadlineValue(comp.registration_deadline || '') || '待定',
            eventText: start && end
              ? (start === end ? start : start + ' ~ ' + end)
              : (start || end || '待定'),
            registrationCount: Number(summary.registration_count || 0),
            teamCount: Number(summary.team_count || registeredTeams.length || 0),
            countText: '已报 ' + Number(summary.registration_count || 0) + ' 项 · 涉及 ' + Number(summary.team_count || registeredTeams.length || 0) + ' 支队伍',
          };
        }));
      }).then((rows) => {
        this.setData({ loading: false, competitions: rows });
        pageCache.writeCache(cacheKey, rows);
      });
    }).catch((err) => {
      if (!this._cacheRendered) {
        this.setData({ loading: false, error: (err && err.message) || '赛事加载失败' });
      }
    });
  },

  /** 点击「查看报名 / 查看计分表」：带赛事 id 进入对应详情页 */
  onOpenDetail: function (e) {
    const id = e.currentTarget.dataset.id;
    const comp = (this.data.competitions || []).find((c) => c.id === id);
    if (!comp) return;
    const target = this.data.mode === 'scorecards'
      ? '/pages/scorecards/scorecards'
      : '/pages/myregs/myregs';
    wx.navigateTo({ url: target + '?competitionId=' + encodeURIComponent(id) });
  },
});
