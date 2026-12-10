const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const deadline = require('../../utils/deadline.js');

/**
 * 状态标签 —— 对齐 Web 端 ClubCompetitionSelect 的 statusLabel
 * Web: bg-successbg / bg-muted / bg-dangerbg / bg-primary/10
 */
const STATUS_LABEL = {
  open: { label: '报名中', cls: 'badge-success' },
  draft: { label: '筹备中', cls: 'badge-muted' },
  closed: { label: '已截止', cls: 'badge-danger' },
  completed: { label: '已结束', cls: 'badge-info' },
};

Page({
  data: {
    loading: true,
    error: '',
    /** 全部赛事（过滤前） */
    allRows: [],
    /** 可报名赛事 */
    openComps: [],
    /** 其他赛事 */
    otherComps: [],
    /** 过滤后总数 */
    totalCount: 0,
    /** 搜索词 */
    search: '',
    /** 赛事数 > 6 时显示搜索框（对齐 Web 端） */
    showSearch: false,
    /** 顶栏 */
    clubName: '',
    contactName: '',
    /** 微信群公告 */
    wechat: { visible: false, title: '' },
  },

  onShow: function () {
    if (!api.getToken()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    this.loadData();
  },

  loadData: function () {
    this.setData({ loading: true, error: '' });
    const user = api.getStoredUser() || {};
    this.setData({
      clubName: user.club_name || user.clubName || '',
      contactName: user.contact_name || user.contactName || '',
    });

    Promise.all([
      data.listCompetitions(),
      data.getWechatConfig(),
    ]).then((results) => {
      const compRes = results[0];
      const wechatRes = results[1];
      this.setData({ loading: false });

      if (compRes.error) {
        this.setData({ error: compRes.error.message || '加载赛事失败' });
        return;
      }

      const rows = (compRes.data || []).map((c) => {
        const status = deadline.getCompetitionDisplayStatus(c);
        const st = STATUS_LABEL[status] || STATUS_LABEL.draft;
        return {
          id: c.id,
          name: c.name,
          subtitle: c.subtitle || '',
          venue: c.venue || '',
          startDate: c.start_date || '',
          endDate: c.end_date || '',
          statusLabel: st.label,
          statusCls: st.cls,
          canRegister: status === 'open',
          deadlineText: deadline.formatDeadlineValue(c.registration_deadline || null),
        };
      });

      const wc = (wechatRes && wechatRes.data) || {};
      this.setData({
        allRows: rows,
        showSearch: rows.length > 6,
        wechat: {
          visible: wc.wechat_group_visible !== '0',
          title: wc.wechat_group_title || '',
        },
      });
      this.applyFilter(this.data.search);
    });
  },

  /** 搜索 + 分组（对齐 Web 端 filtered / openComps / otherComps） */
  applyFilter: function (keyword) {
    const kw = (keyword || '').trim().toLowerCase();
    const filtered = kw
      ? this.data.allRows.filter(
          (c) =>
            (c.name || '').toLowerCase().includes(kw) ||
            (c.venue || '').toLowerCase().includes(kw)
        )
      : this.data.allRows;

    this.setData({
      openComps: filtered.filter((c) => c.canRegister),
      otherComps: filtered.filter((c) => !c.canRegister),
      totalCount: filtered.length,
    });
  },

  onSearchInput: function (e) {
    this.setData({ search: e.detail.value });
    this.applyFilter(e.detail.value);
  },

  onClearSearch: function () {
    this.setData({ search: '' });
    this.applyFilter('');
  },

  onSelect: function (e) {
    const id = e.currentTarget.dataset.id;
    const row = this.data.allRows.find((r) => r.id === id);
    if (!row) return;
    if (!row.canRegister) {
      wx.showToast({ title: '该赛事当前' + row.statusLabel, icon: 'none' });
      return;
    }
    const app = getApp();
    app.setContext(
      {
        id: row.id,
        name: row.name,
        venue: row.venue,
        start_date: row.startDate,
        end_date: row.endDate,
      },
      undefined
    );
    wx.switchTab({ url: '/pages/register/register' });
  },

  /** 修改密码（对齐 Web 端顶栏钥匙图标） */
  onChangePassword: function () {
    wx.showModal({
      title: '修改密码',
      content: '如需修改密码，请联系赛事管理员重置。',
      showCancel: false,
      confirmText: '知道了',
    });
  },

  /** 退出登录（对齐 Web 端顶栏退出图标） */
  onLogout: function () {
    wx.showModal({
      title: '退出登录',
      content: '确定要退出当前账号吗？',
      confirmText: '退出',
      cancelText: '取消',
      success: (res) => {
        if (!res.confirm) return;
        api.logout();
        wx.reLaunch({ url: '/pages/login/login' });
      },
    });
  },

  onWechatTap: function () {
    if (!this.data.wechat.visible) return;
    wx.showModal({
      title: this.data.wechat.title || '赛事通知群',
      content: '请在报名成功后，通过报名成功页的二维码加入微信群。',
      showCancel: false,
      confirmText: '知道了',
    });
  },
});
