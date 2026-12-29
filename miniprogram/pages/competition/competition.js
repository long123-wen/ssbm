const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const deadline = require('../../utils/deadline.js');
const competitionStatus = require('../../utils/competitionStatus.js');
const pageBehavior = require('../../utils/pageBehavior.js');

const STATUS_LABEL = {
  open: { label: '报名中', cls: 'ev-badge-open' },
  draft: { label: '筹备中', cls: 'ev-badge-draft' },
  closed: { label: '已截止', cls: 'ev-badge-closed' },
  completed: { label: '已结束', cls: 'ev-badge-done' },
};

/** 首页缓存：秒开 + 后台刷新，避免每次切回首页都闪骨架并等两个接口 */
const HOME_CACHE_KEY = 'rj_home_cache_v1';
const HOME_CACHE_FRESH_MS = 120000;      // 2 分钟内直接用缓存，不发网络请求
const HOME_CACHE_MAX_AGE_MS = 6 * 3600000; // 本地缓存最多保留 6 小时用于冷启动秒开
let memoryHomeCache = null;

function readHomeCache() {
  const now = Date.now();
  let cache = memoryHomeCache;
  if (!cache) {
    try {
      const saved = wx.getStorageSync(HOME_CACHE_KEY);
      if (saved && saved.at && Array.isArray(saved.competitions)) cache = saved;
    } catch (e) { /* 忽略 */ }
    if (cache) memoryHomeCache = cache;
  }
  if (!cache || !cache.at || now - cache.at > HOME_CACHE_MAX_AGE_MS) return null;
  return { data: cache, fresh: now - cache.at < HOME_CACHE_FRESH_MS };
}

function writeHomeCache(competitions, banners) {
  const cache = { at: Date.now(), competitions: competitions, banners: banners };
  memoryHomeCache = cache;
  try { wx.setStorageSync(HOME_CACHE_KEY, cache); } catch (e) { /* 忽略 */ }
}

Page({
  behaviors: [pageBehavior],
  data: {
    loading: true,
    error: '',
    allRows: [],
    displayComps: [],
    totalCount: 0,
    search: '',
    showSearch: false,
    activeFilter: 'all',
    filters: [
      { key: 'all', label: '全部' },
      { key: 'open', label: '报名中' },
      { key: 'closed', label: '已截止' },
    ],
    clubName: '',
    contactName: '',
    openCount: 0,
    closedCount: 0,
    /** 顶部轮播：custom=管理员自定义图片，fallback=赛事信息卡 */
    bannerMode: 'fallback',
    bannerItems: [],
    bannerIndex: 0,
    /** 赛事卡片左右滑动选择 */
    cardIndex: 0,
  },

  onLoad: function () {
    this._startBannerTimer();
  },

  onShow: function () {
    if (!api.getToken()) {
      this._stopBannerTimer();
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    this._startBannerTimer();
    return this.loadData();
  },

  onHide: function () {
    this._stopBannerTimer();
  },

  onUnload: function () {
    this._stopBannerTimer();
  },

  /** 淡入轮播自动播放：单一定时器，页面隐藏即停 */
  _startBannerTimer: function () {
    this._stopBannerTimer();
    this._bannerTimer = setInterval(() => {
      if ((this.data.bannerItems || []).length > 1) this._stepBanner(1);
    }, 5000);
  },

  _stopBannerTimer: function () {
    if (this._bannerTimer) {
      clearInterval(this._bannerTimer);
      this._bannerTimer = null;
    }
  },

  _stepBanner: function (delta) {
    const list = this.data.bannerItems || [];
    if (list.length < 2) return;
    const next = (this.data.bannerIndex + delta + list.length) % list.length;
    this.setData({ bannerIndex: next });
  },

  loadData: function (force) {
    const cached = force ? null : readHomeCache();
    const user = api.getStoredUser() || {};
    this.setData({
      clubName: user.club_name || user.clubName || '',
      contactName: user.contact_name || user.contactName || '',
    });

    if (cached) {
      // 先秒开缓存内容；即使缓存仍新鲜，也要后台刷新轮播配置，
      // 避免管理端刚更新宣传图后，小程序继续停留在旧轮播缓存。
      this.renderHome(cached.data.competitions, cached.data.banners || []);
    } else {
      this.setData({ loading: true, error: '' });
    }

    return Promise.all([data.listCompetitions(), data.listEnabledBanners()]).then((results) => {
      const res = results[0];
      const bannerRes = results[1] || {};
      if (res.error) {
        this.setData({ loading: false });
        // 已有缓存展示时不切换到错误页
        if (cached) return;
        this.setData({ error: res.error.message || '加载赛事失败' });
        return;
      }
      const competitions = res.data || [];
      const banners = bannerRes.data || [];
      writeHomeCache(competitions, banners);
      this.renderHome(competitions, banners);
    }).catch(() => {
      this.setData({ loading: false });
      if (cached) return;
      this.setData({ error: '加载赛事失败，请重试' });
    });
  },

  /** 把赛事与轮播原始数据渲染到页面（缓存与网络结果共用同一路径） */
  renderHome: function (competitions, customBanners) {
    const rows = (competitions || []).map((c) => {
      const status = competitionStatus.getDisplayStatus(c);
      const st = STATUS_LABEL[status] || STATUS_LABEL.draft;
      const start = deadline.formatDeadlineValue(c.start_date || '');
      const end = deadline.formatDeadlineValue(c.end_date || '');
      return {
        id: c.id,
        raw: c,
        name: c.name,
        subtitle: c.subtitle || '',
        venue: c.venue || '',
        logoUrl: api.mediaUrl(c.logo_url || ''),
        statusLabel: st.label,
        statusCls: st.cls,
        canRegister: status === 'open',
        regText: deadline.formatDeadlineValue(c.registration_deadline || null),
        eventText: start && end ? (start === end ? start : start + ' ~ ' + end) : (start || end || '待定'),
      };
    });
    // 报名中的排在前面，其次按赛事时间倒序（数据本身已按 start_date 倒序）
    rows.sort((a, b) => (b.canRegister ? 1 : 0) - (a.canRegister ? 1 : 0));
    this.setData({
      loading: false,
      error: '',
      allRows: rows,
      showSearch: rows.length > 5,
      openCount: rows.filter((r) => r.canRegister).length,
      closedCount: rows.filter((r) => !r.canRegister).length,
    });
    this.applyFilter();
    this.buildBanner(rows, customBanners || []);
  },

  /**
   * 构造顶部轮播。
   * 全系统轮播图面向整个报名系统，不绑定具体赛事；
   * 管理员配置了启用中的自定义图片时优先播放，一张都没配时回退展示赛事信息卡。
   */
  buildBanner: function (rows, customBanners) {
    const custom = (customBanners || [])
      .filter((b) => b && b.image_url)
      .map((b) => ({
        id: 'banner-' + b.id,
        kind: 'custom',
        compId: '',
        imageUrl: this.resolveBannerImage(b.image_url),
        title: b.title || '',
        subtitle: b.subtitle || '',
      }));
    let mode;
    let items;
    if (custom.length) {
      mode = 'custom';
      items = custom.slice(0, 8);
    } else {
      const list = (rows || []).filter((r) => r && r.name);
      mode = 'fallback';
      items = list.slice(0, 5).map((r) => ({
        id: r.id,
        kind: 'competition',
        compId: r.id,
        name: r.name,
        subtitle: r.subtitle || '',
        logoUrl: r.logoUrl || '',
        statusLabel: r.statusLabel,
        statusCls: r.statusCls,
        canRegister: r.canRegister,
        regText: r.regText || '',
        eventText: r.eventText || '',
      }));
    }
    // 后台刷新时轮播集合未变化则不重建视图，避免闪烁或跳回第一张
    const signature = mode + ':' + items.map((item) => item.id).join('|');
    if (signature === this._bannerSignature) return;
    this._bannerSignature = signature;
    const nextIndex = Math.min(this.data.bannerIndex || 0, Math.max(items.length - 1, 0));
    this.setData({ bannerMode: mode, bannerItems: items, bannerIndex: nextIndex });
  },

  /** 轮播图片地址：R2 私有路径补鉴权 token，外链原样展示 */
  resolveBannerImage: function (url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw) && raw.indexOf('/api/storage/') < 0) return raw;
    return api.mediaUrl(raw);
  },

  /** 淡入轮播触摸滑动切换 */
  onBannerTouchStart: function (e) {
    const t = e.touches && e.touches[0];
    this._touchStartX = t ? t.clientX : 0;
  },

  onBannerTouchEnd: function (e) {
    const startX = this._touchStartX;
    this._touchStartX = 0;
    const t = e.changedTouches && e.changedTouches[0];
    if (typeof startX !== 'number' || !t) return;
    const dx = t.clientX - startX;
    if (Math.abs(dx) < 40) return;
    this._stepBanner(dx < 0 ? 1 : -1);
    this._startBannerTimer();
  },

  /** 点击指示器跳转并重置自动播放计时 */
  onBannerDotTap: function (e) {
    const idx = Number(e.currentTarget.dataset.index);
    const list = this.data.bannerItems || [];
    if (isNaN(idx) || idx < 0 || idx >= list.length) return;
    this.setData({ bannerIndex: idx });
    this._startBannerTimer();
  },

  /** 点击轮播：全系统自定义图为宣传展示，不跳转具体赛事；回退赛事卡可点选赛事 */
  onBannerTap: function () {
    const item = this.data.bannerItems[this.data.bannerIndex];
    if (!item || !item.compId) return;
    const row = this.data.allRows.find((r) => r.id === item.compId);
    if (!row) return;
    this.onSelect({ currentTarget: { dataset: { id: item.compId } } });
  },

  applyFilter: function () {
    const kw = (this.data.search || '').trim().toLowerCase();
    const filter = this.data.activeFilter;
    const list = this.data.allRows.filter((c) => {
      if (filter === 'open' && !c.canRegister) return false;
      if (filter === 'closed' && c.canRegister) return false;
      if (!kw) return true;
      return (c.name || '').toLowerCase().includes(kw) || (c.venue || '').toLowerCase().includes(kw);
    });
    this.setData({ displayComps: list, totalCount: list.length, cardIndex: 0 });
  },

  /** 左右滑动切换赛事卡片 */
  onCardChange: function (e) {
    this.setData({ cardIndex: e.detail.current });
  },

  /** 点击分页指示器跳转赛事卡片 */
  onCardDotTap: function (e) {
    const idx = Number(e.currentTarget.dataset.index) || 0;
    this.setData({ cardIndex: idx });
  },

  onSearchInput: function (e) {
    this.setData({ search: e.detail.value });
    this.applyFilter();
  },

  onClearSearch: function () {
    this.setData({ search: '' });
    this.applyFilter();
  },

  onFilterChange: function (e) {
    this.setData({ activeFilter: e.currentTarget.dataset.key });
    this.applyFilter();
  },

  /** 点击卡片内「去报名 / 已截止」按钮或关联轮播 → 统一进入赛事详情页 */
  onSelect: function (e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: '/pages/competition-detail/competition-detail?id=' + encodeURIComponent(id) });
  },

  noop: function () {},
});
