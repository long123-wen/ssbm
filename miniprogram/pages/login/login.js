const api = require('../../utils/api.js');
const theme = require('../../utils/theme.js');

Page({
  data: {
    username: '',
    password: '',
    showPass: false,
    loading: false,
    error: '',
    themeClass: '',
    /** 域名未配置等平台级问题，需要醒目提示 */
    configError: '',
    /** 已尝试的域名，便于排查 */
    domainInfo: '',
    /** 探测时实际尝试过的域名列表 */
    probedDomains: [],
  },

  onLoad: function () {
    theme.apply(this);
    // 已登录则直接进首页
    if (api.getToken()) {
      wx.switchTab({ url: '/pages/competition/competition' });
    }
  },

  onUsernameInput: function (e) {
    this.setData({ username: e.detail.value, error: '', configError: '', domainInfo: '' });
  },

  onPasswordInput: function (e) {
    this.setData({ password: e.detail.value, error: '', configError: '', domainInfo: '' });
  },

  togglePass: function () {
    this.setData({ showPass: !this.data.showPass });
  },

  /** 前往注册（对齐 Web 端 ClubLogin 的「立即注册」） */
  onToRegister: function () {
    wx.showModal({
      title: '参赛单位注册',
      content: '账号由赛事管理员创建，或联系赛事管理方开通。',
      showCancel: false,
      confirmText: '知道了',
    });
  },

  onLogin: function () {
    const username = (this.data.username || '').trim();
    const password = this.data.password || '';
    if (!username) {
      this.setData({ error: '请输入登录账号' });
      return;
    }
    if (!password) {
      this.setData({ error: '请输入密码' });
      return;
    }

    this.setData({ loading: true, error: '' });

    // 先探测可用域名（微信域名白名单可能只放行了裸域或只放行了 www）
    api.resolveBaseUrl().then(function (probe) {
      return api.login(username, password).then(function (res) {
        return { res: res, probe: probe };
      });
    }).then(({ res, probe }) => {
      this.setData({ probedDomains: (probe && probe.tried) || [] });
      this.setData({ loading: false });
      if (res.error) {
        const isConfig = res.error.code === 'NETWORK_ERROR'
          && /未配置服务器域名|网络连接不安全/.test(res.error.message || '');
        this.setData({
          error: res.error.message || '登录失败',
          configError: isConfig ? res.error.message : '',
          domainInfo: isConfig
            ? '已尝试域名：' + ((this.data.probedDomains && this.data.probedDomains.length)
                ? this.data.probedDomains.join('、')
                : api.ALL_CANDIDATE_BASE_URLS.join('、'))
            : '',
        });
        return;
      }
      this.setData({ configError: '', domainInfo: '' });
      const app = getApp();
      app.setClub(res.data.user || null);
      wx.switchTab({ url: '/pages/competition/competition' });
    });
  },
});
