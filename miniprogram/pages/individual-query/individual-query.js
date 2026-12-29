const theme = require('../../utils/theme.js');
const deadline = require('../../utils/deadline.js');
const individual = require('../../utils/individualRegistration.js');
const privacy = require('../../utils/privacy.js');

const ID_CARD_RE = /^\d{17}[\dX]$/;
const PHONE_RE = /^1\d{10}$/;

function statusBadgeClass(status) {
  if (status === 'confirmed') return 'badge-success';
  if (status === 'rejected') return 'badge-danger';
  return 'badge-warning';
}

function formatCreatedAt(raw) {
  if (!raw) return '-';
  return String(raw).replace('T', ' ').slice(0, 19);
}

function decorateResult(result) {
  if (!result) return null;
  const records = (result.records || []).map((comp) => {
    const start = deadline.formatDeadlineValue(comp.startDate || '');
    const end = deadline.formatDeadlineValue(comp.endDate || '');
    return {
      competitionId: comp.competitionId,
      competitionName: comp.competitionName || '',
      competitionDateText: (start || end) ? ('比赛日期：' + start + (end ? (' ~ ' + end) : '')) : '',
      items: (comp.items || []).map((item) => Object.assign({}, item, {
        badgeClass: statusBadgeClass(item.status),
        timeText: formatCreatedAt(item.createdAt),
      })),
    };
  });
  const totalItems = records.reduce((sum, r) => sum + r.items.length, 0);
  return {
    found: !!result.found,
    name: result.name || '本人',
    idCardMasked: result.idCardMasked || '',
    phoneMasked: result.phoneMasked || '',
    totalItems: totalItems,
    records: records,
  };
}

Page({
  data: {
    themeClass: '',
    channelDisabled: false,
    idCard: '',
    phone: '',
    loading: false,
    result: null,
    alert: { open: false, message: '' },
  },

  onLoad: function () {
    theme.apply(this);
    privacy.isAuthorized().then((authorized) => {
      if (!authorized) {
        wx.reLaunch({ url: '/pages/login/login' });
        return;
      }
      individual.getChannelEnabled().then((res) => {
        if (res.error || !res.enabled) this.setData({ channelDisabled: true });
      });
    });
  },

  onIdCardInput: function (e) {
    const cleaned = String(e.detail.value || '').toUpperCase().replace(/[^0-9X]/g, '').slice(0, 18);
    this.setData({ idCard: cleaned });
  },

  onPhoneInput: function (e) {
    this.setData({ phone: String(e.detail.value || '').replace(/\D/g, '').slice(0, 11) });
  },

  onQuery: function () {
    const idCard = String(this.data.idCard || '').trim().toUpperCase();
    const phone = String(this.data.phone || '').trim();
    if (!ID_CARD_RE.test(idCard)) return this.showAlert('请填写正确的 18 位身份证号');
    if (!PHONE_RE.test(phone)) return this.showAlert('请填写报名时使用的 11 位手机号');
    this.setData({ loading: true });
    individual.queryRegistration(idCard, phone).then((res) => {
      this.setData({ loading: false });
      if (res.error) return this.showAlert(res.error.message || '查询失败，请稍后重试');
      this.setData({ result: decorateResult(res.result) });
    }).catch(() => {
      this.setData({ loading: false });
      this.showAlert('查询失败，请稍后重试');
    });
  },

  onToRegister: function () {
    wx.navigateTo({ url: '/pages/individual-register/individual-register' });
  },

  onCloseAlert: function () {
    this.setData({ alert: { open: false, message: '' } });
  },

  noop: function () {},

  showAlert: function (message) {
    this.setData({ alert: { open: true, message: message } });
  },
});
