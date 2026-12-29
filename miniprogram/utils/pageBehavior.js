/**
 * 页面通用 Behavior
 * 统一处理：登录校验、主题、赛事/队伍上下文、微信群公告、通用跳转。
 * 页面自身只需保留业务加载逻辑。
 */
const api = require('./api.js');
const store = require('./store.js');
const theme = require('./theme.js');
const privacy = require('./privacy.js');

module.exports = Behavior({
  data: {
    themeClass: 'theme-light',
    club: null,
    competition: null,
    teamProfile: null,
    teams: [],
    teamIndex: 0,
    wechatVisible: null,
    wechatTitle: '',
    wechatPanelOpen: false,
    wechatPanelTitle: '',
    wechatQr: '',
  },

  attached: function () {
    if (!api.getToken()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    // 进入任何登录后业务页前，都必须完成微信隐私保护指引同步。
    privacy.isAuthorized().then((authorized) => {
      if (!authorized) {
        wx.reLaunch({ url: '/pages/login/login' });
        return;
      }
      store.syncFromApp();
      this._unsubscribeStore = store.subscribe(this._applyStoreState.bind(this));
      store.refreshWechat(false);
    });
  },

  detached: function () {
    if (this._unsubscribeStore) {
      this._unsubscribeStore();
      this._unsubscribeStore = null;
    }
  },

  methods: {
    _applyStoreState: function (state) {
      // 只回填全局展示型字段。业务数据（competition/team/teams/teamIndex）由各页面
      // 自己的 loadData / onSwitchTeam 维护，避免微信群配置的异步 emit 用 store 的
      // 空 teams 覆盖页面刚加载的真实数据（竞态）。
      this.setData({
        themeClass: state.themeClass,
        wechatVisible: state.wechatVisible,
        wechatTitle: state.wechatTitle,
      });
    },

    onStoreRefresh: function () {
      store.refreshAll();
    },

    onSwitchCompetition: function () {
      wx.switchTab({ url: '/pages/competition/competition' });
    },

    onSwitchTeam: function (e) {
      const idx = e.detail.value;
      const team = store.state.teams[idx];
      if (team) store.setTeam(team);
    },

    onGoProfile: function () {
      wx.switchTab({ url: '/pages/profile/profile' });
    },

    onToggleTheme: function () {
      const next = theme.toggle();
      store.refreshTheme();
      wx.showToast({ title: next === 'dark' ? '已切换到深色模式' : '已切换到浅色模式', icon: 'none' });
    },

    showWechatPanel: function (title) {
      this.setData({
        wechatPanelOpen: true,
        wechatQr: require('./wechat.js').wechatQrUrl(),
        wechatPanelTitle: title || '报名后请加入微信群',
      });
    },

    onWechatTap: function () {
      if (!this.data.wechatVisible) return;
      this.showWechatPanel('报名后请加入微信群');
    },

    onCloseWechat: function () {
      this.setData({ wechatPanelOpen: false });
    },

    noop: function () {},
  },
});
