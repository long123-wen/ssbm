const api = require('../../utils/api.js');
const theme = require('../../utils/theme.js');
const { sha256 } = require('../../utils/sha256.js');

Page({
  data: {
    clubName: '',
    contactName: '',
    phone: '',
    password: '',
    confirmPassword: '',
    showPassword: false,
    loading: false,
    error: '',
    themeClass: '',
  },

  onLoad: function () {
    theme.apply(this);
  },

  onFieldInput: function (e) {
    const key = e.currentTarget.dataset.key;
    if (!key) return;
    this.setData({
      [key]: e.detail.value || '',
      error: '',
    });
  },

  togglePassword: function () {
    this.setData({ showPassword: !this.data.showPassword });
  },

  onToLogin: function () {
    wx.navigateBack({
      delta: 1,
      fail: function () {
        wx.reLaunch({ url: '/pages/login/login' });
      },
    });
  },

  onRegister: function () {
    if (this.data.loading) return;

    const clubName = (this.data.clubName || '').trim();
    const contactName = (this.data.contactName || '').trim();
    const phone = (this.data.phone || '').trim();
    const password = this.data.password || '';
    const confirmPassword = this.data.confirmPassword || '';

    if (!clubName) return this.setData({ error: '请输入参赛单位名称' });
    if (!contactName) return this.setData({ error: '请输入联系人姓名' });
    if (!phone) return this.setData({ error: '请输入联系电话' });
    if (password.length < 6) return this.setData({ error: '登录密码至少6位' });
    if (password !== confirmPassword) return this.setData({ error: '两次输入的密码不一致' });

    const that = this;
    this.setData({ loading: true, error: '' });

    api.resolveBaseUrl().then(function () {
      return api.registerClub({
        username: clubName,
        password_hash: sha256(password),
        club_name: clubName,
        contact_name: contactName,
        phone: phone,
      });
    }).then(function (res) {
      if (res.error) {
        const raw = res.error.message || '注册失败，请重试';
        if (/UNIQUE|duplicate|already exists|已存在|已被注册/i.test(raw)) {
          throw new Error('该参赛单位名称已被注册，请更换名称或联系管理员');
        }
        throw new Error(raw);
      }
      // 与网页端一致：注册成功后自动登录
      return api.login(clubName, password);
    }).then(function (loginRes) {
      if (loginRes.error) {
        throw new Error('账号已创建，但自动登录失败，请返回登录页重新登录');
      }
      const app = getApp();
      if (app && app.setClub) app.setClub(loginRes.data.user || null);
      wx.showToast({ title: '注册成功', icon: 'success', duration: 1200 });
      setTimeout(function () {
        wx.reLaunch({ url: '/pages/competition/competition' });
      }, 600);
    }).catch(function (err) {
      that.setData({ error: (err && err.message) || '注册失败，请重试' });
    }).then(function () {
      that.setData({ loading: false });
    });
  },
});
