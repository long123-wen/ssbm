/**
 * 小程序启动速度回归测试
 * 用 mock wx 环境驱动真实页面与 utils/api.js，断言：
 *  - 登录/注册不再额外打 __probe__ 假登录请求（既省时又不白占登录限流）
 *  - 已登录打开登录页零请求直接进首页
 *  - 首页缓存秒开 + 过期缓存后台刷新，不闪骨架屏
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MP = path.join(ROOT, 'miniprogram');
const requireFromHere = createRequire(import.meta.url);
const read = (p) => readFileSync(path.join(MP, p), 'utf8');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log('  ✓', name);
    passed += 1;
  } catch (err) {
    console.error('  ✗', name, '->', err.message);
    failed += 1;
  }
}

function makeEnv({ storage = {}, routes = {} } = {}) {
  const reqs = [];
  const store = Object.assign({}, storage);
  const launched = [];
  const wx = {
    getStorageSync: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : ''),
    setStorageSync: (k, v) => { store[k] = v; },
    removeStorageSync: (k) => { delete store[k]; },
    reLaunch: (o) => launched.push(o.url),
    navigateTo: () => {},
    showToast: () => {},
    setNavigationBarTitle: () => {},
    request: (o) => {
      reqs.push(o);
      const route = o.url.replace(/^https:\/\/[^/]+/, '');
      const handler = routes[route] || routes.default;
      if (handler) handler(o);
      else o.success({ statusCode: 200, data: { data: [] } });
    },
  };
  globalThis.wx = wx;
  globalThis.Behavior = (d) => d;
  const app = {
    globalData: { competition: null, club: null },
    setClub: (club) => { app.globalData.club = club; },
    setContext: () => {},
  };
  globalThis.getApp = () => app;
  return { reqs, store, launched, wx };
}

function loadModule(relPath) {
  const full = path.join(MP, relPath);
  const Module = requireFromHere('module');
  const m = new Module(full);
  m.filename = full;
  m.paths = Module._nodeModulePaths(path.dirname(full));
  m.require = (id) => {
    if (id.startsWith('.') || id.startsWith('/')) {
      const resolved = id.startsWith('/') ? path.join(MP, id.slice(1)) : path.resolve(path.dirname(full), id);
      const target = resolved.endsWith('.js') ? resolved : resolved + '.js';
      return loadModule(path.relative(MP, target));
    }
    return requireFromHere(id);
  };
  m._compile(readFileSync(full, 'utf8'), full);
  return m.exports;
}

function loadPage(relPath) {
  let def = null;
  globalThis.Page = (d) => { def = d; };
  loadModule(relPath);
  assert.ok(def, `未捕获 Page 定义: ${relPath}`);
  const page = Object.assign({}, def);
  page.data = Object.assign({}, def.data);
  page.setData = function (patch, cb) {
    Object.assign(this.data, patch);
    if (typeof cb === 'function') cb();
  };
  return page;
}

const SAMPLE_COMPS = [
  {
    id: 'comp-open', name: '开放赛事', status: 'open',
    start_date: '2027-05-01', end_date: '2027-05-02',
    registration_deadline: '2027-04-20T12:00', force_open: 0,
  },
  {
    id: 'comp-expired', name: '已结束赛事', status: 'open',
    start_date: '2026-12-05', end_date: '2026-12-05',
    registration_deadline: '2026-12-03T12:00', force_open: 0,
  },
];

const homeRoutes = {
  '/api/data/competitions/query': (o) => o.success({ statusCode: 200, data: { data: SAMPLE_COMPS } }),
  '/api/data/competition_banners/query': (o) => o.success({ statusCode: 200, data: { data: [] } }),
};

console.log('小程序启动速度:');

await test('登录/注册已移除域名探测，首页图片启用 lazy-load', () => {
  const loginJs = read('pages/login/login.js');
  const regJs = read('pages/account-register/account-register.js');
  const wxml = read('pages/competition/competition.wxml');
  assert.doesNotMatch(loginJs, /resolveBaseUrl/);
  assert.doesNotMatch(regJs, /resolveBaseUrl/);
  assert.doesNotMatch(loginJs, /username: '__probe__'/);
  assert.match(loginJs, /wx\.reLaunch\(\{ url: '\/pages\/competition\/competition' \}\);\s*\n\s*return;/);
  assert.equal((wxml.match(/lazy-load/g) || []).length, 3);
});

await test('赛事卡片已移除「当前赛事」标签与专属高亮', () => {
  const wxml = read('pages/competition/competition.wxml');
  const wxss = read('pages/competition/competition.wxss');
  const js = read('pages/competition/competition.js');
  assert.doesNotMatch(wxml, /当前赛事|currentCompId|ev-card-current|ev-tag-solid/);
  assert.doesNotMatch(wxss, /\.ev-card-current|\.ev-tag-solid/);
  assert.doesNotMatch(js, /currentCompId/);
});

await test('resolveBaseUrl 同一会话只探测一次域名白名单', async () => {
  const env = makeEnv({
    routes: { '/api/auth/club/login': (o) => o.success({ statusCode: 401, data: { error: { message: 'bad' } } }) },
  });
  const api = loadModule('utils/api.js');
  const first = await api.resolveBaseUrl();
  const second = await api.resolveBaseUrl();
  assert.equal(first.ok, true);
  assert.equal(second.cached, true);
  assert.equal(env.reqs.length, 1, '会话内第二次探测不应发网络请求');
});

await test('登录只发一次真实登录请求，不消耗 __probe__ 限流计数', async () => {
  const env = makeEnv({
    routes: {
      '/api/auth/club/login': (o) => o.success({
        statusCode: 200,
        data: { data: { token: 'tk-1', user: { id: 'c1', club_name: '测试单位' } } },
      }),
      '/api/individual/config': (o) => o.success({ statusCode: 200, data: { data: { enabled: false } } }),
    },
  });
  const page = loadPage('pages/login/login.js');
  page.setData({ username: 'club1', password: 'secret123' });
  await page.onLogin();
  assert.equal(env.reqs.length, 1, '登录应只有一次请求');
  const req = env.reqs[0];
  assert.equal(req.url.endsWith('/api/auth/club/login'), true);
  assert.equal(req.data.username, 'club1');
  assert.notEqual(req.data.password, '__probe__');
  assert.equal(env.store.rj_club_token, 'tk-1');
  assert.ok(env.launched.includes('/pages/competition/competition'));
});

await test('已登录打开登录页零网络请求直接进入首页；未登录才查个人通道开关', async () => {
  const env = makeEnv({ storage: { rj_club_token: 'tk-existing' } });
  const page = loadPage('pages/login/login.js');
  page.onLoad();
  assert.equal(env.reqs.length, 0, '已登录用户不应发起任何启动请求');
  assert.ok(env.launched.includes('/pages/competition/competition'));

  const env2 = makeEnv({
    routes: { '/api/individual/config': (o) => o.success({ statusCode: 200, data: { data: { enabled: true } } }) },
  });
  const page2 = loadPage('pages/login/login.js');
  page2.onLoad();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(env2.reqs.length, 1);
  assert.equal(env2.reqs[0].url.endsWith('/api/individual/config'), true);
  assert.equal(page2.data.individualEnabled, true);
});

await test('注册不再额外探测域名，直接注册并自动登录', async () => {
  const env = makeEnv({
    routes: {
      '/api/data/clubs/query': (o) => o.success({ statusCode: 201, data: { data: { id: 'c2' } } }),
      '/api/auth/club/login': (o) => o.success({ statusCode: 200, data: { data: { token: 'tk-2', user: { id: 'c2' } } } }),
    },
  });
  const page = loadPage('pages/account-register/account-register.js');
  page.setData({ clubName: '新单位', contactName: '张三', phone: '13800138000', password: 'abc123', confirmPassword: 'abc123' });
  await page.onRegister();
  assert.equal(env.reqs.length, 2);
  assert.equal(env.reqs[0].url.endsWith('/api/data/clubs/query'), true);
  assert.equal(env.reqs[1].url.endsWith('/api/auth/club/login'), true);
  assert.equal(env.reqs[1].data.password, 'abc123');
});

await test('首页缓存新鲜时零请求秒开，且实时计算赛事状态', async () => {
  const env = makeEnv({
    storage: {
      rj_club_token: 'tk-existing',
      rj_home_cache_v1: { at: Date.now() - 1000, competitions: SAMPLE_COMPS, banners: [] },
    },
    routes: homeRoutes,
  });
  const page = loadPage('pages/competition/competition.js');
  await page.onShow();
  assert.equal(env.reqs.length, 0, '2 分钟内的缓存不应发请求');
  assert.equal(page.data.loading, false);
  assert.equal(page.data.displayComps.length, 2);
  assert.equal(page.data.displayComps[0].statusLabel, '报名中');
  assert.equal(page.data.displayComps[1].statusLabel, '已结束');
});

await test('首页过期缓存先秒开再后台刷新，不闪骨架屏', async () => {
  const env = makeEnv({
    storage: {
      rj_club_token: 'tk-existing',
      rj_home_cache_v1: { at: Date.now() - 3 * 60000, competitions: SAMPLE_COMPS.slice(0, 1), banners: [] },
    },
    routes: homeRoutes,
  });
  const page = loadPage('pages/competition/competition.js');
  const pending = page.onShow();
  assert.equal(page.data.loading, false, '有缓存时不应进入骨架加载态');
  assert.equal(page.data.displayComps.length, 1, '应先展示缓存内容');
  await pending;
  assert.equal(env.reqs.length, 2, '后台应并发刷新赛事与轮播');
  assert.equal(page.data.displayComps.length, 2);
  assert.ok(env.store.rj_home_cache_v1.at > Date.now() - 5000, '刷新后应更新缓存时间');
});

await test('无缓存时显示骨架，强制刷新可绕过缓存', async () => {
  const env = makeEnv({ storage: { rj_club_token: 'tk-existing' }, routes: homeRoutes });
  const page = loadPage('pages/competition/competition.js');
  const pending = page.onShow();
  assert.equal(page.data.loading, true);
  await pending;
  assert.equal(page.data.loading, false);
  assert.equal(env.reqs.length, 2);

  await page.loadData(true);
  assert.equal(env.reqs.length, 4, 'force=true 应强制重新拉全量数据');
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
process.exit(failed ? 1 : 0);
