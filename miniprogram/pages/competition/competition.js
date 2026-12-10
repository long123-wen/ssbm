const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const deadline = require('../../utils/deadline.js');
const pageBehavior = require('../../utils/pageBehavior.js');
const store = require('../../utils/store.js');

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
  behaviors: [pageBehavior],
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
    /** 修改密码弹层（对齐 Web 端 ClubChangePasswordDialog） */
    pwdOpen: false,
    pwdCurrent: '',
    pwdNew: '',
    pwdConfirm: '',
    showCurrent: false,
    showNew: false,
    showConfirm: false,
    pwdHint: '',
    pwdError: '',
    pwdSaving: false,
  },

  onShow: function () {
    if (!api.getToken()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    // 从「我的」页跳转过来时自动打开改密弹层
    try {
      if (wx.getStorageSync('rj_open_change_password') === '1') {
        wx.removeStorageSync('rj_open_change_password');
        this.onChangePassword();
      }
    } catch (e) { /* 忽略 */ }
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
    store.setCompetition({
      id: row.id,
      name: row.name,
      venue: row.venue,
      start_date: row.startDate,
      end_date: row.endDate,
    });
    store.refreshTeams().then(function () {
      wx.switchTab({ url: '/pages/team/team' });
    });
  },

  /** 修改密码（对齐 Web 端顶栏钥匙图标） */
  onChangePassword: function () {
    this.setData({
      pwdOpen: true,
      pwdCurrent: '',
      pwdNew: '',
      pwdConfirm: '',
      showCurrent: false,
      showNew: false,
      showConfirm: false,
      pwdHint: '',
      pwdError: '',
    });
  },

  onPwdInput: function (e) {
    const field = e.currentTarget.dataset.field;
    const value = e.detail.value;
    const patch = { [field]: value, pwdError: '' };
    if (field === 'pwdNew') {
      if (!value) patch.pwdHint = '';
      else if (value.length < 6) patch.pwdHint = '新密码至少需要 6 位字符';
      else {
        const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter(function (re) { return re.test(value); }).length;
        patch.pwdHint = kinds < 2 ? '建议使用字母与数字组合，安全性更高' : '';
      }
    }
    this.setData(patch);
  },

  onTogglePwdVisible: function (e) {
    const field = e.currentTarget.dataset.field;
    this.setData({ [field]: !this.data[field] });
  },

  onClosePwd: function () {
    if (this.data.pwdSaving) return;
    this.setData({ pwdOpen: false });
  },

  onSavePwd: function () {
    if (this.data.pwdSaving) return;
    const current = this.data.pwdCurrent || '';
    const next = this.data.pwdNew || '';
    const confirm = this.data.pwdConfirm || '';
    if (!current) return this.setData({ pwdError: '请输入当前密码' });
    if (!next) return this.setData({ pwdError: '请输入新密码' });
    if (next.length < 6) return this.setData({ pwdError: '新密码至少需要 6 位字符' });
    if (next !== confirm) return this.setData({ pwdError: '两次输入的新密码不一致' });
    if (next === current) return this.setData({ pwdError: '新密码不能与当前密码相同' });

    this.setData({ pwdSaving: true, pwdError: '' });
    api.changePassword(current, next, confirm).then((res) => {
      this.setData({ pwdSaving: false });
      if (res.error) {
        this.setData({ pwdError: res.error.message || '密码修改失败，请稍后重试' });
        return;
      }
      this.setData({ pwdOpen: false });
      wx.showToast({ title: '密码已修改', icon: 'success' });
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

  noop: function () {},
});
