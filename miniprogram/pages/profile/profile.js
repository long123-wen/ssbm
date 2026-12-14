const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const deadline = require('../../utils/deadline.js');
const pageBehavior = require('../../utils/pageBehavior.js');
const store = require('../../utils/store.js');

Page({
  behaviors: [pageBehavior],

  data: {
    club: null,
    competition: null,
    teamProfile: null,
    teams: [],
    athleteCount: 0,
    loading: true,
    themeDark: false,
    /** 修改密码弹层 */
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
    this.setData({ themeDark: store.state.themeClass === 'theme-dark' });
    if (!api.getToken()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    this.loadData();
  },

  loadData: function () {
    const app = getApp();
    const club = app.globalData.club || api.getStoredUser();
    this.setData({ club: club, loading: true });

    if (!club) {
      this.setData({ loading: false, teams: [], teamProfile: null, athleteCount: 0 });
      return Promise.resolve();
    }

    // 教练、运动员、队伍都属于赛事公共数据：未显式选赛事时，自动选中当前正在报名的赛事
    const ensureCompetition = app.globalData.competition
      ? Promise.resolve()
      : data.listCompetitions().then((res) => {
          if (res.error) return;
          const rows = res.data || [];
          const open = rows.find((c) => deadline.getCompetitionDisplayStatus(c) === 'open');
          const target = open || rows[0];
          if (target) store.setCompetition(target);
        });

    return ensureCompetition.then(() => {
      const comp = getApp().globalData.competition;
      this.setData({ competition: comp });
      if (!comp) {
        this.setData({ loading: false, teams: [], teamProfile: null, athleteCount: 0 });
        return;
      }
      return Promise.all([
        data.listTeamProfiles(club.id, comp.id),
        data.listAthletes(club.id, comp.id),
      ]).then((res) => {
        const teams = res[0].data || [];
        const athletes = res[1].data || [];
        let team = getApp().globalData.teamProfile;
        if (!team || !teams.some((t) => t.id === team.id)) team = teams[0] || null;
        store.setTeam(team);
        this.setData({
          loading: false,
          teams: teams,
          teamProfile: team,
          athleteCount: athletes.length,
        });
      });
    }).catch(() => {
      this.setData({ loading: false });
    });
  },

  /** 公共功能入口都需要先选中赛事 */
  _requireCompetition: function () {
    if (this.data.competition) return true;
    wx.showToast({ title: '请先到「赛事」选择赛事', icon: 'none' });
    return false;
  },

  /** 切换当前队伍（与 Web 端顶栏队伍切换一致） */
  onSelectTeam: function (e) {
    const id = e.currentTarget.dataset.id;
    const team = this.data.teams.find((t) => t.id === id);
    if (!team) return;
    store.setTeam(team);
    this.setData({ teamProfile: team });
    wx.showToast({ title: '已切换队伍', icon: 'success' });
  },

  onGoTeam: function () {
    if (this._requireCompetition()) wx.navigateTo({ url: '/pages/team/team' });
  },

  onGoRegister: function () {
    if (this._requireCompetition()) wx.navigateTo({ url: '/pages/register/register' });
  },

  onGoMyRegs: function () {
    if (this._requireCompetition()) wx.navigateTo({ url: '/pages/myregs/myregs' });
  },

  onGoScorecards: function () {
    if (this._requireCompetition()) wx.navigateTo({ url: '/pages/scorecards/scorecards' });
  },

  /** 深浅主题切换 */
  onToggleTheme: function () {
    pageBehavior.methods.onToggleTheme.call(this);
    this.setData({ themeDark: store.state.themeClass === 'theme-dark' });
  },

  /** 修改密码（从赛事页迁入） */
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
      const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter(function (re) {
        return re.test(value);
      }).length;
      if (!value) patch.pwdHint = '';
      else if (value.length < 12) patch.pwdHint = '新密码至少需要 12 位字符';
      else if (kinds < 3) patch.pwdHint = '需包含至少 3 类字符：小写、大写、数字或符号';
      else patch.pwdHint = '密码强度符合要求';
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
    const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter(function (re) {
      return re.test(next);
    }).length;
    if (!current) return this.setData({ pwdError: '请输入当前密码' });
    if (!next) return this.setData({ pwdError: '请输入新密码' });
    if (next.length < 12) return this.setData({ pwdError: '新密码至少需要 12 位字符' });
    if (kinds < 3) return this.setData({ pwdError: '新密码需包含至少 3 类字符' });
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

  onLogout: function () {
    wx.showModal({
      title: '退出登录',
      content: '确定要退出当前账号吗？',
      confirmText: '退出',
      confirmColor: '#dc2626',
      success: (res) => {
        if (!res.confirm) return;
        api.logout();
        getApp().logout();
      },
    });
  },
});
