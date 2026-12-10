/**
 * 主题切换 —— 对齐 Web 端 ThemeToggle
 * 与 app.wxss 的 .theme-light / .theme-dark 变量配套。
 */
const KEY = 'rj_theme';

function getTheme() {
  try {
    return wx.getStorageSync(KEY) === 'dark' ? 'dark' : 'light';
  } catch (e) {
    return 'light';
  }
}

/** 把当前主题写到页面 data.themeClass，页面根 view 需绑定 class="{{themeClass}}" */
function apply(page) {
  if (!page || !page.setData) return;
  page.setData({ themeClass: getTheme() === 'dark' ? 'theme-dark' : 'theme-light' });
}

function toggle() {
  const next = getTheme() === 'dark' ? 'light' : 'dark';
  try { wx.setStorageSync(KEY, next); } catch (e) { /* 忽略 */ }
  return next;
}

function isDark() {
  return getTheme() === 'dark';
}

module.exports = {
  getTheme: getTheme,
  apply: apply,
  toggle: toggle,
  isDark: isDark,
};
