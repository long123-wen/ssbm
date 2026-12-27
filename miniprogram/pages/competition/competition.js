const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const deadline = require('../../utils/deadline.js');
const competitionStatus = require('../../utils/competitionStatus.js');
const pageBehavior = require('../../utils/pageBehavior.js');
const store = require('../../utils/store.js');

const STATUS_LABEL = {
  open: { label: '报名中', cls: 'ev-badge-open' },
  draft: { label: '筹备中', cls: 'ev-badge-draft' },
  closed: { label: '已截止', cls: 'ev-badge-closed' },
  completed: { label: '已结束', cls: 'ev-badge-done' },
};

Page({
  behaviors: [pageBehavior],
  data: {
    loading: true,
    error: '',
    allRows: [],
    displayComps: [],
    totalCount: 0,
    search: '',
    showSearch: false,
    activeFilter: 'all',
    filters: [
      { key: 'all', label: '全部' },
      { key: 'open', label: '报名中' },
      { key: 'closed', label: '已截止' },
    ],
    clubName: '',
    contactName: '',
    currentCompId: '',
    openCount: 0,
    closedCount: 0,
    /** 顶部轮播（赛事） */
    bannerItems: [],
    bannerIndex: 0,
  },

  onShow: function () {
    if (!api.getToken()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    this.loadData();
  },

  onPullDownRefresh: function () {
    this.loadData().then(() => wx.stopPullDownRefresh());
  },

  loadData: function () {
    this.setData({ loading: true, error: '' });
    const user = api.getStoredUser() || {};
    this.setData({
      clubName: user.club_name || user.clubName || '',
      contactName: user.contact_name || user.contactName || '',
      currentCompId: (getApp().globalData.competition || {}).id || '',
    });

    return data.listCompetitions().then((res) => {
      this.setData({ loading: false });
      if (res.error) {
        this.setData({ error: res.error.message || '加载赛事失败' });
        return;
      }
      const rows = (res.data || []).map((c) => {
        const status = competitionStatus.getDisplayStatus(c);
        const st = STATUS_LABEL[status] || STATUS_LABEL.draft;
        const start = deadline.formatDeadlineValue(c.start_date || '');
        const end = deadline.formatDeadlineValue(c.end_date || '');
        return {
          id: c.id,
          raw: c,
          name: c.name,
          subtitle: c.subtitle || '',
          venue: c.venue || '',
          logoUrl: api.mediaUrl(c.logo_url || ''),
          statusLabel: st.label,
          statusCls: st.cls,
          canRegister: status === 'open',
          regText: deadline.formatDeadlineValue(c.registration_deadline || null),
          eventText: start && end ? (start === end ? start : start + ' ~ ' + end) : (start || end || '待定'),
        };
      });
      // 报名中的排在前面，其次按赛事时间倒序（数据本身已按 start_date 倒序）
      rows.sort((a, b) => (b.canRegister ? 1 : 0) - (a.canRegister ? 1 : 0));
      this.setData({
        allRows: rows,
        showSearch: rows.length > 5,
        openCount: rows.filter((r) => r.canRegister).length,
        closedCount: rows.filter((r) => !r.canRegister).length,
      });
      this.applyFilter();
      this.buildBanner(rows);
    });
  },

  /**
   * 构造顶部轮播。
   * 优先展示报名中的赛事，其次按时间顺序，最多 5 张；当前赛事排最前。
   */
  buildBanner: function (rows) {
    const list = (rows || []).filter((r) => r && r.name);
    const currentId = this.data.currentCompId;
    const current = currentId ? list.filter((r) => r.id === currentId) : [];
    const rest = currentId ? list.filter((r) => r.id !== currentId) : list;
    const picked = current.concat(rest).slice(0, 5);
    this.setData({
      bannerItems: picked.map((r) => ({
        id: r.id,
        name: r.name,
        subtitle: r.subtitle || '',
        logoUrl: r.logoUrl || '',
        statusLabel: r.statusLabel,
        statusCls: r.statusCls,
        canRegister: r.canRegister,
        regText: r.regText || '',
        eventText: r.eventText || '',
      })),
      bannerIndex: 0,
    });
  },

  /** 轮播切换 */
  onBannerChange: function (e) {
    this.setData({ bannerIndex: e.detail.current });
  },

  /** 点击轮播卡片 → 进入该赛事（报名中则走报名流程） */
  onBannerTap: function (e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    const row = this.data.allRows.find((r) => r.id === id);
    if (!row) return;
    this.onSelect({ currentTarget: { dataset: { id: id } } });
  },

  applyFilter: function () {
    const kw = (this.data.search || '').trim().toLowerCase();
    const filter = this.data.activeFilter;
    const list = this.data.allRows.filter((c) => {
      if (filter === 'open' && !c.canRegister) return false;
      if (filter === 'closed' && c.canRegister) return false;
      if (!kw) return true;
      return (c.name || '').toLowerCase().includes(kw) || (c.venue || '').toLowerCase().includes(kw);
    });
    this.setData({ displayComps: list, totalCount: list.length });
  },

  onSearchInput: function (e) {
    this.setData({ search: e.detail.value });
    this.applyFilter();
  },

  onClearSearch: function () {
    this.setData({ search: '' });
    this.applyFilter();
  },

  onFilterChange: function (e) {
    this.setData({ activeFilter: e.currentTarget.dataset.key });
    this.applyFilter();
  },

  /** 点击「去报名」→ 设置赛事上下文 → 直达该赛事在线报名界面 */
  onSelect: function (e) {
    const id = e.currentTarget.dataset.id;
    const row = this.data.allRows.find((r) => r.id === id);
    if (!row) return;
    if (!row.canRegister) {
      wx.showToast({ title: '该赛事当前' + row.statusLabel, icon: 'none' });
      return;
    }
    // 按赛事隔离：报名前必须有该赛事下的队伍，否则引导去「我的 → 队伍管理」创建
    const comp = row.raw || { id: row.id, name: row.name, venue: row.venue };
    const club = getApp().globalData.club || api.getStoredUser();
    if (!club || !club.id) {
      wx.showToast({ title: '请先登录', icon: 'none' });
      return;
    }
    wx.showLoading({ title: '检查队伍...' });
    data.listTeamProfiles(club.id, row.id).then((res) => {
      wx.hideLoading();
      if (res.error) {
        wx.showToast({ title: res.error.message || '检查队伍失败', icon: 'none' });
        return;
      }
      if (!res.data || res.data.length === 0) {
        wx.showModal({
          title: '请先创建队伍',
          content: '本次赛事还没有创建队伍。请先到「我的 → 队伍管理」选择该赛事，创建队伍并上传运动员、教练员、领队信息，再来报名。',
          showCancel: true,
          confirmText: '去队伍管理',
          cancelText: '稍后',
          success: (r) => {
            if (!r.confirm) return;
            // 预选该赛事，直接进入队伍管理创建队伍（队伍管理入口归属「我的」）
            store.setCompetition(comp);
            wx.navigateTo({ url: '/pages/team/team' });
          },
        });
        return;
      }
      store.setCompetition(comp);
      store.refreshTeams().then(function () {
        wx.navigateTo({ url: '/pages/register/register' });
      });
    });
  },

  noop: function () {},
});
