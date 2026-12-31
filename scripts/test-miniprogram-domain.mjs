/**
 * 小程序服务器域名白名单一致性回归测试
 * 确保候选域名与微信后台 request 合法域名完全一致，且图片上传走 wx.request
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const api = readFileSync(path.join(root, 'miniprogram/utils/api.js'), 'utf8');
const WHITELIST = 'https://www.dztsbmxt.top';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log('  ✓', name);
    passed += 1;
  } catch (err) {
    console.error('  ✗', name, '->', err.message);
    failed += 1;
  }
}

console.log('小程序域名白名单一致性:');

test('候选域名与微信后台 request 合法域名一致且唯一', () => {
  const m = api.match(/const CANDIDATE_BASE_URLS = \[([\s\S]*?)\];/);
  assert.ok(m, '未找到 CANDIDATE_BASE_URLS');
  const urls = [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
  assert.deepEqual(urls, [WHITELIST]);
});

test('不再拼接未登记白名单的旧域名或平台代理', () => {
  assert.match(api, /const PROXY_BASE_URL = '';/);
  assert.doesNotMatch(api, /ropejumpcpy\.top|app\.workbuddy\.host/);
  assert.match(api, /function allCandidates\(\) \{\s*return CANDIDATE_BASE_URLS\.slice\(\);\s*\}/);
  assert.match(api, /if \(saved && allCandidates\(\)\.indexOf\(saved\) >= 0\) return saved;/);
});

test('图片上传走 wx.request PUT，业务页不调用 wx.uploadFile', () => {
  const uploadImage = api.slice(api.indexOf('function uploadImage'));
  assert.match(uploadImage, /wx\.request\(\{/);
  assert.match(uploadImage, /method: 'PUT'/);
  const pagesDir = path.join(root, 'miniprogram/pages');
  for (const dir of readdirSync(pagesDir)) {
    const full = path.join(pagesDir, dir, dir + '.js');
    try {
      const code = readFileSync(full, 'utf8');
      assert.doesNotMatch(code, /wx\.uploadFile|api\.uploadFile\(/, `${dir} 存在未配置 uploadFile 合法域名的调用`);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
});

test('域名探测接口与微信后台真实响应一致', () => {
  assert.match(api, /candidate \+ '\/api\/auth\/club\/login'/);
  assert.match(api, /res\.statusCode < 500/);
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
