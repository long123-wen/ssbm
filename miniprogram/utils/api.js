/**
 * 小程序 API 适配层
 *
 * 与 Web 端共用同一套后端（CF Pages Functions + D1）：
 *  - 认证：登录时用 X-Client: miniprogram 让后端返回 token，之后用 Authorization: Bearer 头
 *  - 数据查询：/api/data/<table>/query 与 Web 端完全一致的请求体格式
 *
 * 域名说明：
 *  微信要求 request 合法域名必须与「已登记的服务器域名」完全一致（协议+主机名），
 *  且裸域与 www 视为两个不同域名。本项目的裸域 dztsbmxt.top 的 TLS 证书链不完整
 *  （握手失败），只有 www 可用，因此默认且首选 www。
 *  若微信开放平台登记的是裸域，可在此把候选顺序调换，或由 resolveBaseUrl() 自动探测。
 */

const CANDIDATE_BASE_URLS = [
  'https://www.dztsbmxt.top',
  'https://dztsbmxt.top',
];

const TOKEN_KEY = 'rj_club_token';
const USER_KEY = 'rj_club_user';
const BASE_URL_KEY = 'rj_base_url';

// 微信 wx.request 的 timeout 上限为 60 秒，超过会被客户端截断到 60s。
const TIMEOUT_MS = 60000;

// 探测域名用的短超时
const PROBE_TIMEOUT_MS = 8000;

/** 当前生效的基址：优先用上次探测成功的，否则用候选列表第一个 */
function currentBaseUrl() {
  try {
    const saved = wx.getStorageSync(BASE_URL_KEY);
    if (saved && CANDIDATE_BASE_URLS.indexOf(saved) >= 0) return saved;
  } catch (e) { /* 忽略 */ }
  return CANDIDATE_BASE_URLS[0];
}

/** 探测哪个候选域名在当前微信环境下可用（域名白名单通过） */
function resolveBaseUrl() {
  const saved = currentBaseUrl();
  // 已缓存且就是首选 → 直接用，避免每次启动都发探测请求
  return new Promise(function (resolve) {
    const candidates = CANDIDATE_BASE_URLS.slice();
    const tryNext = function (index) {
      if (index >= candidates.length) {
        resolve({ baseUrl: saved, ok: false, error: 'ALL_DOMAINS_BLOCKED' });
        return;
      }
      const candidate = candidates[index];
      wx.request({
        url: candidate + '/api/auth/club/login',
        method: 'POST',
        header: { 'Content-Type': 'application/json', 'X-Client': 'miniprogram' },
        data: { username: '__probe__', password: '__probe__' },
        timeout: PROBE_TIMEOUT_MS,
        success: function (res) {
          // 能收到 HTTP 响应（含 401）说明域名白名单已放行，请求确实发出去了
          try { wx.setStorageSync(BASE_URL_KEY, candidate); } catch (e) { /* 忽略 */ }
          resolve({ baseUrl: candidate, ok: true, status: res.statusCode });
        },
        fail: function () {
          // 域名被拦截 / 网络失败 → 试下一个
          tryNext(index + 1);
        },
      });
    };
    tryNext(0);
  });
}

/** 读取本地保存的 token */
function getToken() {
  try {
    return wx.getStorageSync(TOKEN_KEY) || '';
  } catch (e) {
    return '';
  }
}

/** 保存 token */
function setToken(token) {
  try {
    wx.setStorageSync(TOKEN_KEY, token || '');
  } catch (e) { /* 忽略存储失败 */ }
}

/** 清除登录态 */
function clearAuth() {
  try {
    wx.removeStorageSync(TOKEN_KEY);
    wx.removeStorageSync(USER_KEY);
  } catch (e) { /* 忽略 */ }
}

/** 读取当前登录用户 */
function getStoredUser() {
  try {
    return wx.getStorageSync(USER_KEY) || null;
  } catch (e) {
    return null;
  }
}

/** 保存当前登录用户 */
function setStoredUser(user) {
  try {
    wx.setStorageSync(USER_KEY, user || null);
  } catch (e) { /* 忽略 */ }
}

/**
 * 统一的请求封装。
 * 返回 { data, error } 结构，与 Web 端 supabase.ts 保持一致，
 * 这样业务代码的判断逻辑可以平移。
 */
function request(path, options) {
  const opts = options || {};
  const API_BASE = currentBaseUrl() + '/api';
  const method = opts.method || 'GET';
  const header = Object.assign(
    {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Client': 'miniprogram',
      'X-RJ-Portal': 'club',
    },
    opts.header || {}
  );

  const token = getToken();
  if (token) header.Authorization = 'Bearer ' + token;

  return new Promise(function (resolve) {
    wx.request({
      url: API_BASE + path,
      method: method,
      data: opts.data,
      header: header,
      timeout: opts.timeout || TIMEOUT_MS,
      success: function (res) {
        const body = res.data || {};
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve({ data: body.data === undefined ? body : body.data, error: null, status: res.statusCode });
        } else {
          const err = body.error || {};
          resolve({
            data: null,
            error: {
              message: err.message || '请求失败（' + res.statusCode + '）',
              code: err.code || 'HTTP_' + res.statusCode,
              status: res.statusCode,
              details: err.details || null,
            },
            status: res.statusCode,
          });
        }
      },
      fail: function (err) {
        resolve({
          data: null,
          error: {
            message: friendlyNetworkMessage(err),
            code: 'NETWORK_ERROR',
            status: 0,
            raw: (err && err.errMsg) || '',
          },
          status: 0,
        });
      },
    });
  });
}

/**
 * 把微信原生的英文错误翻译成用户能看懂的中文。
 *
 * 最常见的是「url not in domain list」——这是微信平台的域名白名单拦截，
 * 请求在客户端层就被拦下，根本没发到服务器，属于配置问题而非代码问题。
 */
function friendlyNetworkMessage(err) {
  const raw = String((err && err.errMsg) || '');
  if (/url not in domain list/i.test(raw)) {
    return '当前小程序未配置服务器域名（微信域名白名单未包含该域名），登录暂时无法使用。请联系管理员在微信开放平台登记域名后重试。';
  }
  if (/timeout/i.test(raw)) {
    return '网络请求超时，请检查网络后重试';
  }
  if (/fail abort/i.test(raw)) {
    return '请求已中断，请重试';
  }
  if (/ssl|https|certificate/i.test(raw)) {
    return '网络连接不安全，请检查网络设置';
  }
  return raw ? '网络请求失败，请检查网络后重试' : '网络请求失败，请检查网络后重试';
}

/** GET 查询（后端 query 接口用 POST，这里统一走 POST） */
function query(table, body) {
  return request('/data/' + table + '/query', {
    method: 'POST',
    data: Object.assign({ action: 'select' }, body || {}),
  });
}

/** 登录 */
function login(username, password) {
  return request('/auth/club/login', {
    method: 'POST',
    data: { username: username, password: password },
  }).then(function (res) {
    if (!res.error && res.data && res.data.token) {
      setToken(res.data.token);
      setStoredUser(res.data.user || null);
    }
    return res;
  });
}

/** 退出登录 */
function logout() {
  return request('/auth/logout', { method: 'POST' }).then(function (res) {
    clearAuth();
    return res;
  });
}

/** 文件上传（头像、Excel 等） */
function uploadFile(path, filePath, formData) {
  const API_BASE = currentBaseUrl() + '/api';
  return new Promise(function (resolve) {
    const header = { 'X-Client': 'miniprogram', 'X-RJ-Portal': 'club' };
    const token = getToken();
    if (token) header.Authorization = 'Bearer ' + token;
    wx.uploadFile({
      url: API_BASE + path,
      filePath: filePath,
      name: 'file',
      formData: formData || {},
      header: header,
      timeout: TIMEOUT_MS,
      success: function (res) {
        let body = {};
        try {
          body = JSON.parse(res.data);
        } catch (e) {
          body = {};
        }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve({ data: body.data === undefined ? body : body.data, error: null, status: res.statusCode });
        } else {
          const err = body.error || {};
          resolve({
            data: null,
            error: {
              message: err.message || '上传失败（' + res.statusCode + '）',
              code: err.code || 'HTTP_' + res.statusCode,
              status: res.statusCode,
            },
            status: res.statusCode,
          });
        }
      },
      fail: function (err) {
        resolve({
          data: null,
          error: { message: (err && err.errMsg) || '上传失败', code: 'NETWORK_ERROR', status: 0 },
          status: 0,
        });
      },
    });
  });
}

module.exports = {
  BASE_URL: currentBaseUrl,
  API_BASE: currentBaseUrl() + '/api',
  CANDIDATE_BASE_URLS: CANDIDATE_BASE_URLS,
  resolveBaseUrl: resolveBaseUrl,
  currentBaseUrl: currentBaseUrl,
  request: request,
  query: query,
  login: login,
  logout: logout,
  uploadFile: uploadFile,
  getToken: getToken,
  setToken: setToken,
  clearAuth: clearAuth,
  getStoredUser: getStoredUser,
  setStoredUser: setStoredUser,
};
