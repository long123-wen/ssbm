const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const deadline = require('../../utils/deadline.js');
const competitionStatus = require('../../utils/competitionStatus.js');
const registrationEntry = require('../../utils/registrationEntry.js');
const pageBehavior = require('../../utils/pageBehavior.js');
const pageCache = require('../../utils/pageCache.js');
const store = require('../../utils/store.js');

const STATUS_LABEL = {
  open: { label: '报名中', cls: 'cd-badge-open' },
  draft: { label: '筹备中', cls: 'cd-badge-draft' },
  closed: { label: '已截止', cls: 'cd-badge-closed' },
  completed: { label: '已结束', cls: 'cd-badge-done' },
};

/**
 * 把数据库里的规程地址归一化成 downloadFile 需要的 path。
 * downloadFile 内部会拼 `${base}/api` + path，因此这里必须去掉开头的 `/api`，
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
    hasRegistered: false,
    ctaActive: false,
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
    return this.loadData();
  },

  loadData: function () {
    const self = this;
    if (!this.compId) {
      this.setData({ loading: false, error: '缺少赛事编号，请返回赛事列表重新选择' });
      return Promise.resolve();
    }
    // 秒开缓存：先渲染上次成功加载的详情，再后台刷新
    const cacheKey = 'detail:' + this.compId;
    const cached = pageCache.readCache(cacheKey);
    this._cacheRendered = false;
    if (cached && cached.comp) {
      this._cacheRendered = true;
      this.setData({
        loading: false,
        error: '',
        comp: cached.comp,
        canRegister: cached.canRegister,
        hasRegistered: cached.hasRegistered,
        ctaActive: cached.ctaActive,
        ctaText: cached.ctaText,
      });
      wx.setNavigationBarTitle({ title: cached.comp.name || '赛事详情' });
    } else {
      this.setData({ loading: true, error: '' });
    }
    const clubId = (getApp().globalData.club || api.getStoredUser() || {}).id;
    // 赛事列表与报名记录互不依赖，并行请求，缩短首次进入耗时
    return Promise.all([
      data.listCompetitions(),
      clubId ? data.listRegistrations(clubId, this.compId) : Promise.resolve({ data: [], error: null }),
    ]).then(function (results) {
      const compRes = results[0];
      const regRes = results[1];
      if (compRes.error) {
        if (!self._cacheRendered) {
          self.setData({ loading: false, error: compRes.error.message || '加载赛事详情失败' });
        }
        return;
      }
      const raw = (compRes.data || []).find(function (c) { return c.id === self.compId; });
      if (!raw) {
        if (!self._cacheRendered) {
          self.setData({ error: '未找到该赛事，可能已被移除' });
        }
        return;
      }
      const status = competitionStatus.getDisplayStatus(raw);
      const st = STATUS_LABEL[status] || STATUS_LABEL.draft;
      const canRegister = status === 'open';
      const start = deadline.formatDeadlineValue(raw.start_date || '');
      const end = deadline.formatDeadlineValue(raw.end_date || '');
      const eventText = start && end ? (start === end ? start : start + ' ~ ' + end) : (start || end || '待定');
      // 已提交报名（不限审核状态）的赛事，底部按钮改为「查看我的报名」，避免重复填报误导
      const hasRegistered = !!(regRes && !regRes.error && (regRes.data || []).length > 0);
      const ctaActive = hasRegistered || canRegister;
      const ctaText = hasRegistered ? '查看我的报名' : (canRegister ? '立即报名' : st.label);
      const payload = {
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
        hasRegistered: hasRegistered,
        ctaActive: ctaActive,
        ctaText: ctaText,
      };
      self.setData(Object.assign({ loading: false }, payload));
      pageCache.writeCache(cacheKey, payload);
      wx.setNavigationBarTitle({ title: raw.name || '赛事详情' });
    }).catch(function () {
      if (!self._cacheRendered) {
        self.setData({ loading: false, error: '加载赛事详情失败，请重试' });
      }
    });
  },

  /** 已报名 → 查看我的报名；未报名且开放中 → 进入在线报名界面 */
  onRegisterTap: function () {
    if (!this.data.comp) return;
    if (this.data.hasRegistered) {
      store.setCompetition(this.data.comp);
      wx.navigateTo({ url: '/pages/myregs/myregs?competitionId=' + encodeURIComponent(this.data.comp.id) });
      return;
    }
    if (!this.data.canRegister) return;
    registrationEntry.enterRegistration(this.data.comp);
  },

  /**
   * 规程本地缓存路径：由完整文件地址生成稳定文件名。
   * 管理员重新上传后 URL 带新时间戳，缓存自然失效，不需要手动清理。
   */
  pdfCachePath: function (url) {
    let hash = 5381;
    for (let i = 0; i < url.length; i += 1) {
      hash = ((hash << 5) + hash + url.charCodeAt(i)) >>> 0;
    }
    return wx.env.USER_DATA_PATH + '/regulation-' + hash.toString(16) + '.pdf';
  },

  /** 调起微信内置 PDF 查看器；打开失败时清掉可能损坏的缓存 */
  openPdfFile: function (filePath, cachePath) {
    const self = this;
    wx.openDocument({
      filePath: filePath,
      fileType: 'pdf',
      showMenu: true,
      success: function () { self.setData({ pdfOpening: false }); },
      fail: function () {
        if (cachePath && filePath === cachePath) {
          try { wx.getFileSystemManager().unlink({ filePath: cachePath }); } catch (e) { /* 忽略 */ }
        }
        self.setData({ pdfOpening: false });
        wx.showToast({ title: '打开 PDF 失败，请重新下载', icon: 'none' });
      },
    });
  },

  /**
   * 打开竞赛规程 PDF：先查本地缓存 → 未命中走 wx.downloadFile 流式下载并缓存。
   * 规程文件可能数 MB，旧实现用 wx.request arraybuffer 全量读进内存，
   * 弱网下容易超过 60 秒超时；缓存后重复打开无需再次联网。
   */
  onOpenPdf: function () {
    const self = this;
    const url = this.data.comp && this.data.comp.regulationPdfUrl;
    if (!url || this.data.pdfOpening) return;
    const path = storageDownloadPath(url);
    if (!path || path === '/storage/') {
      wx.showToast({ title: '规程文件地址无效', icon: 'none' });
      return;
    }
    const cachePath = this.pdfCachePath(url);
    const fs = wx.getFileSystemManager();
    try {
      fs.access({
        path: cachePath,
        success: function () { self.openPdfFile(cachePath, cachePath); },
        fail: function () { self.downloadPdf(path, cachePath); },
      });
    } catch (e) {
      this.downloadPdf(path, cachePath);
    }
  },

  /** 流式下载规程 → 落本地缓存 → 打开 */
  downloadPdf: function (path, cachePath) {
    const self = this;
    this.setData({ pdfOpening: true });
    wx.showLoading({ title: '下载规程中...', mask: true });
    api.downloadFile(path).then(function (res) {
      if (res.error || !res.filePath) {
        throw new Error((res.error && res.error.message) || '下载规程失败');
      }
      return new Promise(function (resolve) {
        try {
          wx.getFileSystemManager().copyFile({
            srcPath: res.filePath,
            destPath: cachePath,
            success: function () { resolve({ filePath: cachePath, cached: true }); },
            fail: function () { resolve({ filePath: res.filePath, cached: false }); },
          });
        } catch (e) {
          resolve({ filePath: res.filePath, cached: false });
        }
      });
    }).then(function (out) {
      wx.hideLoading();
      self.openPdfFile(out.filePath, out.cached ? cachePath : '');
    }).catch(function (err) {
      wx.hideLoading();
      self.setData({ pdfOpening: false });
      const msg = (err && err.message) || '';
      const tip = /超时|timeout/i.test(msg)
        ? '网络较慢，规程下载超时，请切换网络重试'
        : (msg.indexOf('下载失败') >= 0 ? '规程下载失败，请检查网络' : '打开规程失败，请重试');
      wx.showToast({ title: tip, icon: 'none' });
    });
  },

  onGoBack: function () {
    wx.navigateBack({
      fail: function () { wx.switchTab({ url: '/pages/competition/competition' }); },
    });
  },
});
