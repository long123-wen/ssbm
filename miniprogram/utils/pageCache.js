/**
 * 页面级「秒开缓存 + 后台刷新」工具。
 * 进入页面先渲染上一次成功加载的数据（无 loading），同时后台请求最新数据并覆盖缓存。
 * 按登录账号隔离存储，同一台手机切换账号不会串数据。
 * 登录态接口带 token 不能走边缘缓存，这里用本地缓存实现无感秒开。
 */
const KEY_PREFIX = 'rj_page_cache_v1';
/** 超过 6 小时的缓存视为过期，不参与秒开（避免长期旧数据误导） */
const MAX_AGE_MS = 6 * 60 * 60 * 1000;

function clubSegment() {
  try {
    const app = typeof getApp === 'function' ? getApp() : null;
    const club = app && app.globalData && app.globalData.club;
    if (club && club.id) return club.id;
  } catch (e) { /* getApp 未就绪时忽略 */ }
  try {
    const api = require('./api.js');
    const user = api.getStoredUser();
    if (user && user.id) return user.id;
  } catch (e) { /* 未登录时忽略 */ }
  return 'anon';
}

function fullKey(key) {
  return KEY_PREFIX + ':' + clubSegment() + ':' + key;
}

/** 读取缓存；过期或异常时返回 null */
function readCache(key) {
  try {
    const raw = wx.getStorageSync(fullKey(key));
    if (!raw || typeof raw !== 'object' || !raw.t || raw.v === undefined || raw.v === null) return null;
    if (Date.now() - raw.t > MAX_AGE_MS) return null;
    return raw.v;
  } catch (e) {
    return null;
  }
}

/** 写入缓存；存储失败静默忽略，不影响页面 */
function writeCache(key, value) {
  try {
    wx.setStorageSync(fullKey(key), { t: Date.now(), v: value });
  } catch (e) { /* 忽略 */ }
}

function clearCache(key) {
  try {
    wx.removeStorageSync(fullKey(key));
  } catch (e) { /* 忽略 */ }
}

module.exports = {
  readCache: readCache,
  writeCache: writeCache,
  clearCache: clearCache,
  MAX_AGE_MS: MAX_AGE_MS,
};
