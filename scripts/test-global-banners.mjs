/**
 * 首页轮播图「全系统通用」口径回归测试
 * 覆盖管理端、Store、小程序与不删数据约束
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(path.join(root, p), 'utf8');
const store = read('src/lib/store.ts');
const admin = read('src/sections/admin/AdminCompetitionBanners.tsx');
const dashboard = read('src/sections/admin/AdminDashboard.tsx');
const mpData = read('miniprogram/utils/data.js');
const mpComp = read('miniprogram/pages/competition/competition.js');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n    ' + e.message); }
}

console.log('首页轮播图全系统口径:');
test('Store 提供 listAll 且按赛事过滤的 listByCompetition 已移除', () => {
  assert.match(store, /async listAll\(\)/);
  assert.doesNotMatch(store, /listByCompetition/);
  const listAll = store.slice(store.indexOf('async listAll()'), store.indexOf('async listEnabled()'));
  assert.doesNotMatch(listAll, /competition_id/);
});
test('新增轮播统一写入 global 作用域，不要求传入 competitionId', () => {
  assert.match(store, /GLOBAL_BANNER_SCOPE = 'global'/);
  const create = store.slice(store.indexOf('async create(input: {'), store.indexOf('async update(id: string, patch: {'));
  assert.match(create, /competition_id: GLOBAL_BANNER_SCOPE/);
  assert.doesNotMatch(create, /input\.competitionId/);
});
test('管理端轮播页无赛事参数，加载全量并上传至 global 目录', () => {
  assert.match(admin, /export default function AdminCompetitionBanners\(\)/);
  assert.match(admin, /competitionBannerStore\.listAll\(\)/);
  assert.match(admin, /competition-banner\/global\//);
  assert.doesNotMatch(admin, /comp\.id/);
  assert.match(admin, /全系统通用/);
});
test('AdminDashboard 以无参方式挂载轮播页', () => {
  assert.match(dashboard, /<AdminCompetitionBanners \/>/);
  assert.doesNotMatch(dashboard, /<AdminCompetitionBanners comp=/);
});
test('小程序读取启用轮播不按赛事过滤，自定义轮播不绑定赛事跳转', () => {
  const fn = mpData.slice(mpData.indexOf('function listEnabledBanners()'), mpData.indexOf('/** 某赛事的项目列表 */'));
  assert.match(fn, /eq.*is_enabled/);
  assert.doesNotMatch(fn, /competition_id/);
  const build = mpComp.slice(mpComp.indexOf('buildBanner: function'), mpComp.indexOf('resolveBannerImage: function'));
  assert.match(build, /compId: ''/);
  assert.doesNotMatch(build, /compId: b\.competition_id/);
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
