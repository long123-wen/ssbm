const api = require('./utils/api.js');
const privacy = require('./utils/privacy.js');

App({
  globalData: {
    appName: '星跃跳绳赛事报名系统',
    /** 当前登录用户（俱乐部） */
    club: null,
    /** 当前选中的赛事 */
    competition: null,
    /** 当前选中的队伍 */
    teamProfile: null,
  },

  onLaunch: function () {
    // 恢复登录态：本地有 token 就算已登录
    const token = api.getToken();
    if (!token) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    this.globalData.club = api.getStoredUser();
    // 已登录用户直接进入首页；后台静默核对隐私授权状态，不弹检查框。
    // 仅当微信明确返回未同意时才回登录页展示官方授权按钮。
    privacy.isAuthorized().then((authorized) => {
      if (!authorized) wx.reLaunch({ url: '/pages/login/login' });
    });
  },

  /** 登录成功后写入全局态 */
  setClub: function (club) {
    this.globalData.club = club || null;
  },

  /** 记录当前赛事 / 队伍 */
  setContext: function (competition, teamProfile) {
    if (competition !== undefined) this.globalData.competition = competition || null;
    if (teamProfile !== undefined) this.globalData.teamProfile = teamProfile || null;
  },

  /** 退出登录并回到登录页 */
  logout: function () {
    api.clearAuth();
    this.globalData.club = null;
    this.globalData.competition = null;
    this.globalData.teamProfile = null;
    wx.reLaunch({ url: '/pages/login/login' });
  },
});
