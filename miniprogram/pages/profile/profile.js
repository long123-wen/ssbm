const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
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
    const comp = app.globalData.competition;
    this.setData({ club: club, competition: comp });

    if (!club || !comp) {
      this.setData({ loading: false });
      return;
    }

    Promise.all([
      data.listTeamProfiles(club.id, comp.id),
      data.listAthletes(club.id, comp.id),
    ]).then((res) => {
      const teams = res[0].data || [];
      const athletes = res[1].data || [];
      let team = app.globalData.teamProfile;
      if (!team || !teams.some((t) => t.id === team.id)) team = teams[0] || null;
      app.setContext(undefined, team);
      this.setData({
        loading: false,
        teams: teams,
        teamProfile: team,
        athleteCount: athletes.length,
      });
    });
  },

  /** 切换当前队伍（与 Web 端顶栏队伍切换一致） */
  onSelectTeam: function (e) {
    const id = e.currentTarget.dataset.id;
    const team = this.data.teams.find((t) => t.id === id);
    if (!team) return;
    getApp().setContext(undefined, team);
    this.setData({ teamProfile: team });
    wx.showToast({ title: '已切换队伍', icon: 'success' });
  },

  onGoTeam: function () {
    wx.switchTab({ url: '/pages/team/team' });
  },

  /** 深浅主题切换（对齐 Web 端 ThemeToggle） */
  onToggleTheme: function () {
    pageBehavior.methods.onToggleTheme.call(this);
    this.setData({ themeDark: store.state.themeClass === 'theme-dark' });
  },

  /** 复用赛事页的改密弹层 */
  onGoChangePassword: function () {
    try { wx.setStorageSync('rj_open_change_password', '1'); } catch (e) { /* 忽略 */ }
    wx.reLaunch({ url: '/pages/competition/competition' });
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
