const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const deadline = require('../../utils/deadline.js');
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
        const status = deadline.getCompetitionDisplayStatus(c);
        const st = STATUS_LABEL[status] || STATUS_LABEL.draft;
        const start = deadline.formatDeadlineValue(c.start_date || '');
        const end = deadline.formatDeadlineValue(c.end_date || '');
        return {
          id: c.id,
          raw: c,
          name: c.name,
          subtitle: c.subtitle || '',
          venue: c.venue || '',
          statusLabel: st.label,
          statusCls: st.cls,
          canRegister: status === 'open',
          regText: deadline.formatDeadlineValue(c.registration_deadline || null),
          eventText: start && end ? (start === end ? start : start + ' ~ ' + end) : (start || end || '待定'),
        };
      });
      // 报名中的排在前面，其次按赛事时间倒序（数据本身已按 start_date 倒序）
      rows.sort((a, b) => (b.canRegister ? 1 : 0) - (a.canRegister ? 1 : 0));
      this.setData({ allRows: rows, showSearch: rows.length > 5 });
      this.applyFilter();
    });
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
    // 点击「去报名」直接进入该赛事的在线报名界面，不再先跳队伍管理
    store.setCompetition(row.raw || { id: row.id, name: row.name, venue: row.venue });
    store.refreshTeams().then(function () {
      wx.navigateTo({ url: '/pages/register/register' });
    });
  },

  noop: function () {},
});
