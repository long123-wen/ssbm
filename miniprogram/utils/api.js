/**
 * 小程序 API 适配层
 *
 * 与 Web 端共用同一套后端（CF Pages Functions + D1）：
 *  - 认证：登录时用 X-Client: miniprogram 让后端返回 token，之后用 Authorization: Bearer 头
 *  - 数据查询：/api/data/<table>/query 与 Web 端完全一致的请求体格式
 *
 * 注意：小程序 wx.request 不发送 Origin 头，后端 CORS 校验不会拦截。
 */

const BASE_URL = 'https://www.dztsbmxt.top';
const API_BASE = BASE_URL + '/api';
const TOKEN_KEY = 'rj_club_token';
const USER_KEY = 'rj_club_user';

const TIMEOUT_MS = 60000;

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
            message: (err && err.errMsg) || '网络请求失败，请检查网络',
            code: 'NETWORK_ERROR',
            status: 0,
          },
          status: 0,
        });
      },
    });
  });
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
  BASE_URL: BASE_URL,
  API_BASE: API_BASE,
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
