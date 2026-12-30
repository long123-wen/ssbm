/** 公开只读接口边缘缓存回归测试 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLE = path.join(ROOT, '.test-bundle-public-cache.mjs');
await build({
  entryPoints: [path.join(ROOT, 'functions/_shared/publicCache.ts')],
  outfile: BUNDLE,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
const m = await import(pathToFileURL(BUNDLE).href);

const route = readFileSync(path.join(ROOT, 'functions/[[path]].ts'), 'utf8');

function makeMockCache() {
  const store = new Map();
  let puts = 0;
  let deletes = 0;
  return {
    store,
    get puts() { return puts; },
    get deletes() { return deletes; },
    async match(req) { return store.get(new Request(req.url, { method: 'GET' }).url); },
    async put(req, res) {
      puts += 1;
      store.set(new Request(req.url, { method: 'GET' }).url, res);
    },
    async delete(req) {
      deletes += 1;
      return store.delete(new Request(req.url, { method: 'GET' }).url);
    },
  };
}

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

await test('缓存头为 public + 15s 浏览器 / 30s 边缘 / 60s 陈旧可用', () => {
  assert.equal(m.PUBLIC_CACHE_CONTROL, 'public, max-age=15, s-maxage=30, stale-while-revalidate=60');
});

await test('仅匿名请求可缓存，任何会话凭证一律跳过缓存', () => {
  const plain = new Request('https://www.ropejumpcpy.top/api/individual/config');
  assert.equal(m.isPublicCacheableRequest(plain), true);
  for (const header of [
    ['Authorization', 'Bearer ' + 'a'.repeat(64)],
    ['Cookie', '__Host-rj_admin_session=' + 'a'.repeat(64)],
    ['Cookie', '__Host-rj_club_session=' + 'a'.repeat(64)],
    ['Cookie', '__Host-rj_session=' + 'a'.repeat(64)],
  ]) {
    const req = new Request('https://www.ropejumpcpy.top/api/individual/config', { headers: [header] });
    assert.equal(m.isPublicCacheableRequest(req), false, JSON.stringify(header));
  }
});

await test('仅白名单表的 select 可缓存，写操作与私有表不可缓存', () => {
  assert.equal(m.publicCacheScopeForTable('competitions', { action: 'select' }), 'competitions');
  assert.equal(m.publicCacheScopeForTable('competition_banners', { action: 'select' }), 'competition_banners');
  assert.equal(m.publicCacheScopeForTable('competitions', { action: 'update' }), null);
  assert.equal(m.publicCacheScopeForTable('athletes', { action: 'select' }), null);
  assert.equal(m.publicCacheScopeForTable('registrations', { action: 'select' }), null);
  assert.equal(m.publicCacheScopeForTable('clubs', { action: 'select' }), null);
});

await test('缓存键稳定且按作用域、载荷与来源隔离', async () => {
  const req = new Request('https://www.ropejumpcpy.top/api/data/competitions/query', {
    headers: { Origin: 'https://www.ropejumpcpy.top' },
  });
  const env = { ALLOWED_ORIGINS: '' };
  const k1 = await m.buildPublicCacheKey('competitions', req, env, { action: 'select', table: 'competitions' });
  const k2 = await m.buildPublicCacheKey('competitions', req, env, { action: 'select', table: 'competitions' });
  const k3 = await m.buildPublicCacheKey('competitions', req, env, { action: 'select', table: 'competitions', limit: 10 });
  const k4 = await m.buildPublicCacheKey('competition_banners', req, env, { action: 'select', table: 'competitions' });
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
  assert.notEqual(k1, k4);
  assert.ok(k1.startsWith(m.PUBLIC_CACHE_NAMESPACE + 'competitions/'));
  const wxReq = new Request('https://www.ropejumpcpy.top/api/data/competitions/query', {
    headers: { Origin: 'https://servicewechat.com' },
  });
  const k5 = await m.buildPublicCacheKey('competitions', wxReq, env, { action: 'select', table: 'competitions' });
  assert.notEqual(k1, k5, '不同 Origin 的 CORS 响应不能共用缓存键');
});

await test('写入缓存后命中返回 X-Public-Cache: HIT，失效后重新回源', async () => {
  const mock = makeMockCache();
  globalThis.caches = { default: mock };
  const req = new Request('https://www.ropejumpcpy.top/api/individual/config');
  const key = await m.buildPublicCacheKey('individual-config', req, {}, { path: 'config' });
  assert.equal(await m.readPublicCache(key), null);
  const raw = new Response(JSON.stringify({ data: { enabled: true }, error: null }), {
    status: 200,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' },
  });
  const cached = m.withPublicCacheHeaders(raw);
  assert.equal(cached.headers.get('Cache-Control'), m.PUBLIC_CACHE_CONTROL);
  assert.equal(cached.headers.get(m.PUBLIC_CACHE_HEADER), 'MISS');
  await m.writePublicCache('individual-config', key, cached);
  assert.equal(mock.puts, 1);
  const hit = await m.readPublicCache(key);
  assert.ok(hit);
  assert.equal(hit.headers.get(m.PUBLIC_CACHE_HEADER), 'HIT');
  assert.equal(await hit.text(), await cached.clone().text());
  await m.invalidatePublicCache('individual-config');
  assert.equal(mock.deletes, 1);
  assert.equal(await m.readPublicCache(key), null);
  delete globalThis.caches;
});

await test('缓存 API 不可用时静默降级，不影响业务', async () => {
  delete globalThis.caches;
  const req = new Request('https://www.ropejumpcpy.top/api/individual/config');
  assert.equal(await m.readPublicCache('https://rj-public-cache.internal/x'), null);
  const res = new Response('{}', { status: 200 });
  await m.writePublicCache('individual-config', 'https://rj-public-cache.internal/x', res);
  await m.invalidatePublicCache('individual-config');
});

await test('路由接入：公开读走缓存、管理端写入主动失效', () => {
  assert.match(route, /buildPublicCacheKey\(cacheScope, request, env/);
  assert.match(route, /if \(hit\) return hit;/);
  assert.match(route, /withPublicCacheHeaders\(/);
  assert.match(route, /invalidatePublicCache\(table as PublicCacheScope, waitUntil\)/);
  assert.match(route, /invalidatePublicCache\('individual-config'/);
  assert.match(route, /if \(!cacheScope \|\| !cacheKey\) return plain;/);
});

console.log(`\n公开只读接口边缘缓存：${passed} 通过，${failed} 失败`);
if (failed) process.exit(1);
