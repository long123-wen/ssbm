const api = require('../../utils/api.js');
const theme = require('../../utils/theme.js');
const individual = require('../../utils/individualRegistration.js');
const privacy = require('../../utils/privacy.js');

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
    /** 个人报名与查询一体开关，未确认开启前不渲染入口 */
    individualEnabled: false,
    /** 微信隐私保护指引授权状态；后台查询期间不显示弹窗 */
    privacyChecking: true,
    privacyRequired: false,
    privacyContractName: '小程序隐私保护指引',
  },

  onLoad: function () {
    theme.apply(this);
    this.checkPrivacyAuthorization();
  },

  checkPrivacyAuthorization: function () {
    return privacy.getPrivacyStatus().then((status) => {
      this.setData({
        privacyChecking: false,
        privacyRequired: !!status.needAuthorization,
        privacyContractName: status.privacyContractName || '小程序隐私保护指引',
      });
      if (status.needAuthorization) return;
      // 已登录则直接进首页，不再白请求一次个人通道开关。
      if (api.getToken()) {
        wx.reLaunch({ url: '/pages/competition/competition' });
        return;
      }
      this.loadIndividualChannel();
    });
  },

  onOpenPrivacyContract: function () {
    privacy.openPrivacyContract();
  },

  onAgreePrivacy: function () {
    // 该回调仅在用户点击微信官方 agreePrivacyAuthorization 按钮后触发。
    this.setData({ privacyChecking: true });
    return privacy.getPrivacyStatus().then((status) => {
      if (status.needAuthorization) {
        this.setData({ privacyChecking: false, privacyRequired: true });
        wx.showToast({ title: '请先同意隐私保护指引', icon: 'none' });
        return;
      }
      this.setData({ privacyChecking: false, privacyRequired: false });
      if (api.getToken()) {
        wx.reLaunch({ url: '/pages/competition/competition' });
      } else {
        this.loadIndividualChannel();
      }
    });
  },

  onRejectPrivacy: function () {
    this.setData({ privacyRequired: true });
    wx.showToast({ title: '同意后才能使用报名功能', icon: 'none' });
  },

  noop: function () {},

  /** 对齐 Web 端 ClubLogin：按后端开关展示个人报名与查询入口 */
  loadIndividualChannel: function () {
    individual.getChannelEnabled().then((res) => {
      if (!res.error) this.setData({ individualEnabled: res.enabled });
    });
  },

  /** 前往个人报名通道（无需单位账号） */
  onToIndividual: function () {
    if (this.data.privacyChecking) return;
    if (this.data.privacyRequired) return this.onRejectPrivacy();
    wx.navigateTo({ url: '/pages/individual-register/individual-register' });
  },

  /** 前往个人报名查询 */
  onToIndividualQuery: function () {
    if (this.data.privacyChecking) return;
    if (this.data.privacyRequired) return this.onRejectPrivacy();
    wx.navigateTo({ url: '/pages/individual-query/individual-query' });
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
    if (this.data.privacyChecking) return;
    if (this.data.privacyRequired) return this.onRejectPrivacy();
    wx.navigateTo({ url: '/pages/account-register/account-register' });
  },

  onLogin: function () {
    // 查询微信授权状态期间静默等待，不弹出隐私遮罩。
    if (this.data.privacyChecking) return;
    if (this.data.privacyRequired) {
      this.onRejectPrivacy();
      return;
    }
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

    // 白名单内仅一个主域名，直接登录；避免先用 __probe__ 假账号打一次
    // /api/auth/club/login（既多耗约 1 秒，又白白占一次登录限流计数）
    return api.login(username, password).then((res) => {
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
      wx.reLaunch({ url: '/pages/competition/competition' });
    });
  },
});
