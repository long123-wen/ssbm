const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const deadline = require('../../utils/deadline.js');
const competitionStatus = require('../../utils/competitionStatus.js');
const registrationEntry = require('../../utils/registrationEntry.js');
const pageBehavior = require('../../utils/pageBehavior.js');

const STATUS_LABEL = {
  open: { label: '报名中', cls: 'cd-badge-open' },
  draft: { label: '筹备中', cls: 'cd-badge-draft' },
  closed: { label: '已截止', cls: 'cd-badge-closed' },
  completed: { label: '已结束', cls: 'cd-badge-done' },
};

/**
 * 把数据库里的规程地址归一化成 downloadBinary 需要的 path。
 * downloadBinary 内部会拼 `${base}/api` + path，因此这里必须去掉开头的 `/api`，
 * 否则会请求 `/api/api/storage/...` 并返回「API route not found」。
 */
function storageDownloadPath(raw) {
  const url = String(raw || '').trim().split('?')[0];
  const idx = url.indexOf('/api/storage/');
  if (idx >= 0) return '/storage/' + url.slice(idx + '/api/storage/'.length);
  const clean = url.replace(/^\/+/, '');
  if (clean.indexOf('storage/') === 0) return '/' + clean;
  if (clean.indexOf('api/storage/') === 0) return '/' + clean.slice(4);
  return '/storage/' + clean;
}

Page({
  behaviors: [pageBehavior],

  data: {
    loading: true,
    error: '',
    comp: null,
    canRegister: false,
    ctaText: '立即报名',
    pdfOpening: false,
  },

  onLoad: function (options) {
    this.compId = options && options.id ? decodeURIComponent(options.id) : '';
  },

  onShow: function () {
    if (!api.getToken()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    this.loadData();
  },

  loadData: function () {
    const self = this;
    this.setData({ loading: true, error: '' });
    if (!this.compId) {
      this.setData({ loading: false, error: '缺少赛事编号，请返回赛事列表重新选择' });
      return;
    }
    data.listCompetitions().then(function (res) {
      self.setData({ loading: false });
      if (res.error) {
        self.setData({ error: res.error.message || '加载赛事详情失败' });
        return;
      }
      const raw = (res.data || []).find(function (c) { return c.id === self.compId; });
      if (!raw) {
        self.setData({ error: '未找到该赛事，可能已被移除' });
        return;
      }
      const status = competitionStatus.getDisplayStatus(raw);
      const st = STATUS_LABEL[status] || STATUS_LABEL.draft;
      const canRegister = status === 'open';
      const start = deadline.formatDeadlineValue(raw.start_date || '');
      const end = deadline.formatDeadlineValue(raw.end_date || '');
      const eventText = start && end ? (start === end ? start : start + ' ~ ' + end) : (start || end || '待定');
      self.setData({
        comp: {
          id: raw.id,
          name: raw.name || '',
          subtitle: raw.subtitle || '',
          venue: raw.venue || '',
          logoUrl: api.mediaUrl(raw.logo_url || ''),
          eventText: eventText,
          regDeadlineText: deadline.formatDeadlineValue(raw.registration_deadline || '') || '待定',
          description: (raw.description || '').trim(),
          regulationPdfUrl: (raw.regulation_pdf_url || '').trim(),
          statusLabel: st.label,
          statusCls: st.cls,
        },
        canRegister: canRegister,
        ctaText: canRegister ? '立即报名' : st.label,
      });
      wx.setNavigationBarTitle({ title: raw.name || '赛事详情' });
    }).catch(function () {
      self.setData({ loading: false, error: '加载赛事详情失败，请重试' });
    });
  },

  /** 点击「立即报名」→ 进入该赛事在线报名界面（队伍检查由共用入口完成） */
  onRegisterTap: function () {
    if (!this.data.canRegister || !this.data.comp) return;
    registrationEntry.enterRegistration(this.data.comp);
  },

  /** 打开竞赛规程 PDF：request 二进制 → 写入本地 → 微信内置文档查看器 */
  onOpenPdf: function () {
    const self = this;
    const url = this.data.comp && this.data.comp.regulationPdfUrl;
    if (!url || this.data.pdfOpening) return;
    const path = storageDownloadPath(url);
    if (!path || path === '/storage/') {
      wx.showToast({ title: '规程文件地址无效', icon: 'none' });
      return;
    }
    this.setData({ pdfOpening: true });
    wx.showLoading({ title: '打开规程中...', mask: true });
    api.downloadBinary(path).then(function (res) {
      if (res.error || !res.data) {
        throw new Error((res.error && res.error.message) || '下载规程失败');
      }
      const filePath = wx.env.USER_DATA_PATH + '/competition-regulation.pdf';
      wx.getFileSystemManager().writeFile({
        filePath: filePath,
        data: res.data,
        success: function () {
          wx.hideLoading();
          self.setData({ pdfOpening: false });
          wx.openDocument({
            filePath: filePath,
            fileType: 'pdf',
            showMenu: true,
            fail: function () {
              wx.showToast({ title: '打开 PDF 失败，请稍后重试', icon: 'none' });
            },
          });
        },
        fail: function () {
          wx.hideLoading();
          self.setData({ pdfOpening: false });
          wx.showToast({ title: '保存规程文件失败', icon: 'none' });
        },
      });
    }).catch(function (err) {
      wx.hideLoading();
      self.setData({ pdfOpening: false });
      wx.showToast({ title: (err && err.message) || '打开规程失败', icon: 'none' });
    });
  },

  onGoBack: function () {
    wx.navigateBack({
      fail: function () { wx.switchTab({ url: '/pages/competition/competition' }); },
    });
  },
});
