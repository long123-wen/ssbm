/**
 * 小程序运行时模拟器 —— 端到端验证页面逻辑（真实调用线上 API）
 *
 * 用法：node miniprogram/test/runtime-mock.js
 *
 * 提供最小的 wx.* 运行时（request / storage / showToast / showModal / switchTab 等），
 * 让页面模块能被 require 并驱动，验证数据流与交互分支。
 */
const path = require('path');
const Module = require('module');

// ── 迷你 wx 运行时 ──
const storage = {};
const toasts = [];
const modals = [];
const navigated = [];

function wxRequest(opts) {
  const url = opts.url;
  const method = opts.method || 'GET';
  const header = Object.assign({}, opts.header);
  const body = opts.data ? JSON.stringify(opts.data) : null;

  return fetch(url, {
    method,
    headers: header,
    body,
  })
    .then((res) =>
      res.text().then((text) => {
        let parsed = {};
        try {
          parsed = JSON.parse(text);
        } catch (e) {
          parsed = { raw: text };
        }
        if (opts.success) opts.success({ statusCode: res.status, data: parsed });
      })
    )
    .catch((err) => {
      if (opts.fail) opts.fail({ errMsg: String(err && err.message) });
      else if (opts.complete) opts.complete();
    });
}

global.wx = {
  request: wxRequest,
  getStorageSync: (k) => storage[k],
  setStorageSync: (k, v) => { storage[k] = v; },
  removeStorageSync: (k) => { delete storage[k]; },
  showToast: (o) => { toasts.push(o); },
  showModal: (o) => { modals.push(o); if (o.success) o.success({ confirm: false }); },
  showLoading: () => {},
  hideLoading: () => {},
  switchTab: (o) => { navigated.push(o.url); },
  navigateTo: (o) => { navigated.push(o.url); },
  reLaunch: (o) => { navigated.push(o.url); },
  showActionSheet: () => {},
  previewImage: () => {},
  chooseMedia: () => {},
};

// ── 小程序 App() ──
const appInstance = {};
global.App = function (opts) {
  Object.assign(appInstance, opts);
  if (opts.onLaunch) opts.onLaunch({});
};
global.getApp = function () { return appInstance; };

// ── 小程序 Page() ──
const pages = {};
global.Page = function (opts) {
  // 微信运行时里 Page() 会把配置注册到当前页面；
  // 这里既注册也返回，方便测试直接拿到页面实例。
  pages[opts.__path || ''] = opts;
  return opts;
};

const MINIPROGRAM_ROOT = path.resolve(__dirname, '..');

/** 加载一个页面模块并返回其 Page 定义 */
function loadPage(relPath, name) {
  delete require.cache[require.resolve(path.join(MINIPROGRAM_ROOT, relPath + '.js'))];
  let captured = null;
  const prevPage = global.Page;
  global.Page = function (opts) { captured = opts; return opts; };
  require(path.join(MINIPROGRAM_ROOT, relPath + '.js'));
  global.Page = prevPage;
  const opts = captured;
  const page = Object.assign({}, opts);
  page.data = JSON.parse(JSON.stringify(opts.data || {}));
  page.setData = function (patch) {
    Object.keys(patch).forEach((k) => {
      const v = patch[k];
      if (typeof v === 'object' && v !== null && !Array.isArray(v) && typeof page.data[k] === 'object' && page.data[k] !== null) {
        page.data[k] = Object.assign({}, page.data[k], v);
      } else {
        page.data[k] = v;
      }
    });
  };
  page.__name = name || relPath;
  return page;
}

/** 载入 app.js */
function loadApp() {
  delete require.cache[require.resolve(path.join(MINIPROGRAM_ROOT, 'app.js'))];
  require(path.join(MINIPROGRAM_ROOT, 'app.js'));
  return appInstance;
}

module.exports = {
  loadPage,
  loadApp,
  toasts,
  modals,
  navigated,
  storage,
  appInstance,
};
