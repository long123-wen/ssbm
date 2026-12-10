const api = require('../../utils/api.js');

Page({
  data: {
    username: '',
    password: '',
    showPass: false,
    loading: false,
    error: '',
  },

  onLoad: function () {
    // 已登录则直接进首页
    if (api.getToken()) {
      wx.switchTab({ url: '/pages/competition/competition' });
    }
  },

  onUsernameInput: function (e) {
    this.setData({ username: e.detail.value, error: '' });
  },

  onPasswordInput: function (e) {
    this.setData({ password: e.detail.value, error: '' });
  },

  togglePass: function () {
    this.setData({ showPass: !this.data.showPass });
  },

  onLogin: function () {
    const username = (this.data.username || '').trim();
    const password = this.data.password || '';
    if (!username) {
      this.setData({ error: '请输入参赛单位名称' });
      return;
    }
    if (!password) {
      this.setData({ error: '请输入密码' });
      return;
    }

    this.setData({ loading: true, error: '' });
    api.login(username, password).then((res) => {
      this.setData({ loading: false });
      if (res.error) {
        this.setData({ error: res.error.message || '登录失败' });
        return;
      }
      const app = getApp();
      app.setClub(res.data.user || null);
      wx.switchTab({ url: '/pages/competition/competition' });
    });
  },
});
