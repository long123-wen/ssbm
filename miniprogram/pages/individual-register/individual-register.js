const theme = require('../../utils/theme.js');
const data = require('../../utils/data.js');
const deadline = require('../../utils/deadline.js');
const competitionStatus = require('../../utils/competitionStatus.js');
const gm = require('../../utils/groupMatcher.js');
const agreement = require('../../utils/agreement.js');
const individual = require('../../utils/individualRegistration.js');
const privacy = require('../../utils/privacy.js');

const EMPTY_PHOTO = { url: '', preview: '', uploading: false, error: '' };
const ID_CARD_RE = /^\d{17}[\dX]$/;
const PHONE_RE = /^1\d{10}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ITEMS = 10;

function field(row, camel, snake) {
  if (!row) return undefined;
  const c = row[camel];
  if (c !== undefined && c !== null) return c;
  return row[snake];
}

function todayISO() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

Page({
  data: {
    themeClass: '',
    channelReady: false,
    channelDisabled: false,
    compLoading: true,
    competitions: [],
    comp: null,
    dataLoading: false,
    events: [],
    groupsByEvent: {},
    eligibleOptions: [],
    name: '',
    gender: 'male',
    birthDate: '',
    idCard: '',
    phone: '',
    maxBirthDate: todayISO(),
    avatar: Object.assign({}, EMPTY_PHOTO),
    idCardPhoto: Object.assign({}, EMPTY_PHOTO),
    selected: {},
    selectedCount: 0,
    agreed: false,
    showAgreement: false,
    agreementTitle: agreement.getAgreementTitle(''),
    agreementIntro: agreement.getAgreementIntro(''),
    agreementClauses: agreement.AGREEMENT_CLAUSES,
    agreementConclusion: agreement.AGREEMENT_CONCLUSION,
    submitting: false,
    doneCount: 0,
    alert: { open: false, title: '', message: '', variant: 'error' },
  },

  onLoad: function (options) {
    theme.apply(this);
    this._rawCompetitions = [];
    this._rawEvents = [];
    const opts = options || {};
    privacy.isAuthorized().then((authorized) => {
      if (!authorized) {
        wx.reLaunch({ url: '/pages/login/login' });
        return;
      }
      individual.getChannelEnabled().then((res) => {
        if (res.error || !res.enabled) {
          this.setData({ channelDisabled: true, compLoading: false });
          return;
        }
        this.setData({ channelReady: true });
        this.loadCompetitions(opts.competition || '');
      });
    });
  },

  /** 加载开放报名的赛事（与 Web 端 competitionStore.getAll + isCompetitionRegOpen 一致） */
  loadCompetitions: function (linkedId) {
    this.setData({ compLoading: true });
    data.listCompetitions().then((res) => {
      if (res.error) {
        this.setData({ compLoading: false, competitions: [] });
        this.showAlert('', res.error.message || '赛事加载失败', 'error');
        return;
      }
      const all = res.data || [];
      this._rawCompetitions = all;
      // 与赛事首页 canRegister 同口径：按 D1 原始行正确识别报名截止与比赛结束
      const open = all.filter((row) => competitionStatus.isRegOpen(row));
      const list = open.map((row) => ({
        id: row.id,
        name: row.name || '',
        dateText: deadline.formatDeadlineValue(field(row, 'startDate', 'start_date') || ''),
        deadlineText: deadline.formatDeadlineValue(row.registration_deadline || ''),
      }));
      this.setData({ competitions: list, compLoading: false });
      const matched = linkedId ? open.find((row) => row.id === linkedId) : null;
      if (matched) this.chooseComp(matched);
    }).catch(() => this.setData({ compLoading: false, competitions: [] }));
  },

  /** 选中赛事，重置表单并加载个人项目与分组 */
  chooseComp: function (arg) {
    const id = typeof arg === 'string' ? arg : (arg && arg.currentTarget && arg.currentTarget.dataset.id);
    const raw = (this._rawCompetitions || []).find((row) => row.id === id);
    if (!raw) return;
    if (!competitionStatus.isRegOpen(raw)) {
      this.showAlert('', '该赛事报名已截止或已结束，无法报名', 'error');
      return;
    }
    this._compRaw = raw;
    this.resetForm();
    this.setData({
      comp: { id: raw.id, name: raw.name || '' },
      agreementTitle: agreement.getAgreementTitle(raw.name || ''),
      agreementIntro: agreement.getAgreementIntro(raw.name || ''),
    });
    this.loadEvents(raw);
  },

  /** 只保留单人个人项目（is_individual !== false 且 max_athletes <= 1） */
  loadEvents: function (comp) {
    this.setData({ dataLoading: true });
    data.listEvents(comp.id).then((evRes) => {
      if (evRes.error) {
        this.setData({ dataLoading: false, events: [], eligibleOptions: [] });
        return;
      }
      const allEvents = evRes.data || [];
      const events = allEvents.filter((ev) =>
        field(ev, 'isIndividual', 'is_individual') !== false &&
        Number(field(ev, 'maxAthletes', 'max_athletes') || 0) <= 1
      ).map((ev) => ({
        id: ev.id,
        name: ev.name || '',
        maxAthletes: Number(field(ev, 'maxAthletes', 'max_athletes') || 1),
      }));
      this._rawEvents = allEvents;
      this.setData({ events: events });
      const eventIds = events.map((ev) => ev.id);
      if (!eventIds.length) {
        this.setData({ groupsByEvent: {}, eligibleOptions: [], dataLoading: false });
        return;
      }
      return data.listGroupsByEventIds(eventIds).then((gRes) => {
        const map = {};
        (gRes.data || []).forEach((g) => {
          if (!map[g.event_id]) map[g.event_id] = [];
          map[g.event_id].push(g);
        });
        this.setData({ groupsByEvent: map, dataLoading: false }, () => this.recomputeEligible());
      });
    }).catch(() => this.setData({ dataLoading: false, events: [], eligibleOptions: [] }));
  },

  /** 按出生日期 + 性别匹配可报的「项目 × 组别」（与 Web 端 eligibleOptions 同口径） */
  recomputeEligible: function () {
    const comp = this.data.comp;
    const birthDate = this.data.birthDate;
    const gender = this.data.gender;
    const selected = this.data.selected || {};
    if (!comp || !birthDate || !DATE_RE.test(birthDate)) {
      this.setData({ eligibleOptions: [], selected: {}, selectedCount: 0 });
      return;
    }
    const compDate = field(comp, 'startDate', 'start_date') || '';
    const rawById = {};
    (this._rawEvents || []).forEach((ev) => { rawById[ev.id] = ev; });
    const options = [];
    const validKeys = {};
    (this.data.events || []).forEach((ev) => {
      const groups = (this.data.groupsByEvent[ev.id] || []).filter((g) =>
        String(g.gender || '').toLowerCase() !== 'mixed' &&
        !String(g.name || '').includes('混合') &&
        gm.isGroupEligible(g, birthDate, gender, compDate, ev.maxAthletes, true)
      );
      if (!groups.length) return;
      options.push({
        eventId: ev.id,
        eventName: ev.name,
        groups: groups.map((g) => {
          const key = ev.id + '|' + g.id;
          validKeys[key] = true;
          return { id: g.id, name: g.name || '', key: key, checked: !!selected[key] };
        }),
      });
    });
    const pruned = {};
    let count = 0;
    Object.keys(selected).forEach((key) => {
      if (validKeys[key] && selected[key]) { pruned[key] = true; count += 1; }
    });
    this.setData({ eligibleOptions: options, selected: pruned, selectedCount: count });
  },

  onIdCardInput: function (e) {
    const cleaned = String(e.detail.value || '').toUpperCase().replace(/[^0-9X]/g, '').slice(0, 18);
    const patch = { idCard: cleaned };
    const info = individual.extractIdCardInfo(cleaned);
    if (info) { patch.birthDate = info.birthDate; patch.gender = info.gender; }
    this.setData(patch, () => {
      if (info) this.recomputeEligible();
    });
  },

  onNameInput: function (e) {
    this.setData({ name: e.detail.value || '' });
  },

  onPhoneInput: function (e) {
    this.setData({ phone: String(e.detail.value || '').replace(/\D/g, '').slice(0, 11) });
  },

  onBirthDateChange: function (e) {
    this.setData({ birthDate: e.detail.value || '' }, () => this.recomputeEligible());
  },

  onGenderTap: function (e) {
    const g = e.currentTarget.dataset.gender;
    if (g !== 'male' && g !== 'female') return;
    this.setData({ gender: g }, () => this.recomputeEligible());
  },

  onToggleItem: function (e) {
    const key = e.currentTarget.dataset.key;
    if (!key) return;
    const selected = Object.assign({}, this.data.selected || {});
    selected[key] = !selected[key];
    const count = Object.keys(selected).filter((k) => selected[k]).length;
    if (count > MAX_ITEMS) {
      this.showAlert('', '最多选择 ' + MAX_ITEMS + ' 个报名项目', 'error');
      return;
    }
    this.setData({ selected: selected, selectedCount: count }, () => this.recomputeEligible());
  },

  /** 选择并压缩上传免冠照 / 身份证照 */
  onChoosePhoto: function (e) {
    const kind = e.currentTarget.dataset.kind;
    if (kind !== 'avatar' && kind !== 'idcard') return;
    const key = kind === 'avatar' ? 'avatar' : 'idCardPhoto';
    if (this.data[key].uploading || !this.data.comp) return;
    const choose = (typeof wx.chooseMedia === 'function')
      ? () => new Promise((resolve, reject) => wx.chooseMedia({
          count: 1, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['compressed'],
          success: resolve, fail: reject,
        }))
      : () => new Promise((resolve, reject) => wx.chooseImage({
          count: 1, sizeType: ['compressed'], sourceType: ['album', 'camera'],
          success: resolve, fail: reject,
        }));
    choose().then((res) => {
      const filePath = (res.tempFiles && res.tempFiles[0] && res.tempFiles[0].tempFilePath)
        || (res.tempFilePaths && res.tempFilePaths[0]);
      if (!filePath) return;
      this.setData({ [key]: { url: '', preview: filePath, uploading: true, error: '' } });
      return individual.uploadPhoto(this.data.comp.id, kind, filePath).then((out) => {
        if (out.error) {
          this.setData({ [key]: { url: '', preview: filePath, uploading: false, error: out.error.message } });
        } else {
          this.setData({ [key]: { url: out.url, preview: filePath, uploading: false, error: '' } });
        }
      });
    }).catch((err) => {
      // 用户主动取消选择不报错
      if (err && /cancel/i.test(err.errMsg || err.message || '')) return;
      this.setData({ [key]: Object.assign({}, EMPTY_PHOTO) });
    });
  },

  onToggleAgreement: function () {
    this.setData({ showAgreement: !this.data.showAgreement });
  },

  onToggleAgreed: function () {
    this.setData({ agreed: !this.data.agreed });
  },

  onSwitchComp: function () {
    this.setData({ comp: null, doneCount: 0 });
  },

  onToQuery: function () {
    wx.navigateTo({ url: '/pages/individual-query/individual-query' });
  },

  onCloseAlert: function () {
    this.setData({ alert: { open: false, title: '', message: '', variant: 'error' } });
  },

  noop: function () {},

  showAlert: function (title, message, variant) {
    this.setData({ alert: { open: true, title: title || '', message: message || '', variant: variant || 'error' } });
  },

  resetForm: function () {
    this.setData({
      doneCount: 0, name: '', gender: 'male', birthDate: '', idCard: '', phone: '',
      avatar: Object.assign({}, EMPTY_PHOTO),
      idCardPhoto: Object.assign({}, EMPTY_PHOTO),
      eligibleOptions: [], selected: {}, selectedCount: 0, agreed: false, showAgreement: false,
    });
  },

  onResetForm: function () {
    this.resetForm();
  },

  onSubmit: function () {
    const d = this.data;
    if (!d.comp) return;
    if (this._compRaw && !competitionStatus.isRegOpen(this._compRaw)) {
      return this.showAlert('', '该赛事报名已截止或已结束，无法提交', 'error');
    }
    if (!String(d.name || '').trim()) return this.showAlert('', '请填写真实姓名', 'error');
    if (!ID_CARD_RE.test(d.idCard)) return this.showAlert('', '请填写正确的 18 位身份证号', 'error');
    if (!DATE_RE.test(d.birthDate)) return this.showAlert('', '请填写出生日期', 'error');
    if (!PHONE_RE.test(d.phone)) return this.showAlert('', '请填写 11 位联系电话', 'error');
    if (!d.avatar.url || !d.idCardPhoto.url) {
      return this.showAlert('', '免冠照片和身份证照片均为必填，请上传后再提交', 'error');
    }
    const items = Object.keys(d.selected || {}).filter((k) => d.selected[k]).map((k) => {
      const parts = k.split('|');
      return { eventId: parts[0], groupId: parts[1] };
    }).filter((it) => it.eventId && it.groupId);
    if (!items.length) return this.showAlert('', '请至少选择 1 个可报的个人项目', 'error');
    if (items.length > MAX_ITEMS) return this.showAlert('', '最多选择 ' + MAX_ITEMS + ' 个报名项目', 'error');
    if (!d.agreed) return this.showAlert('', '请先阅读并同意《自愿参赛安全承诺责任书》', 'error');

    this.setData({ submitting: true });
    individual.submitRegistration({
      competitionId: d.comp.id,
      name: String(d.name).trim(),
      gender: d.gender,
      birthDate: d.birthDate,
      idCard: d.idCard,
      phone: d.phone,
      avatarUrl: d.avatar.url,
      idCardPhoto: d.idCardPhoto.url,
      agreed: true,
      items: items,
    }).then((res) => {
      this.setData({ submitting: false });
      if (res.error) {
        this.showAlert('', res.error.message || '提交失败，请重试', 'error');
        return;
      }
      this.setData({ doneCount: res.created });
      wx.showToast({ title: '报名成功', icon: 'success' });
    }).catch(() => {
      this.setData({ submitting: false });
      this.showAlert('', '提交失败，请重试', 'error');
    });
  },
});
