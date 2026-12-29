/** 小程序隐私授权整改回归测试 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MP = path.join(ROOT, 'miniprogram');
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

await test('隐私工具使用微信官方状态接口，查询失败不会伪造已同意', async () => {
  const source = read('utils/privacy.js');
  assert.match(source, /wx\.getPrivacySetting/);
  assert.match(source, /wx\.openPrivacyContract/);
  assert.match(source, /needAuthorization: true/);
  assert.match(source, /supported: false/);
});

await test('登录页包含官方查看隐私指引与同意授权按钮', () => {
  const js = read('pages/login/login.js');
  const wxml = read('pages/login/login.wxml');
  assert.match(js, /checkPrivacyAuthorization/);
  assert.match(js, /onOpenPrivacyContract/);
  assert.match(js, /onAgreePrivacy/);
  assert.match(wxml, /open-type="agreePrivacyAuthorization"/);
  assert.match(wxml, /bindagreeprivacyauthorization="onAgreePrivacy"/);
  assert.match(wxml, /bindtap="onOpenPrivacyContract"/);
  assert.match(wxml, /privacyRequired/);
});

await test('登录页在隐私未同意时拦截登录、注册和个人报名入口', () => {
  const source = read('pages/login/login.js');
  assert.equal((source.match(/if \(this\.data\.privacyChecking\) return;/g) || []).length, 4);
  assert.equal((source.match(/if \(this\.data\.privacyRequired\)/g) || []).length, 4);
  assert.match(source, /\/\/ 查询微信授权状态期间静默等待[^\n]*\n\s*if \(this\.data\.privacyChecking\) return;/);
});

await test('后台查询隐私状态期间不显示弹窗，仅微信明确未同意时展示', () => {
  const wxml = read('pages/login/login.wxml');
  assert.match(wxml, /wx:if="\{\{privacyRequired\}\}" class="privacy-mask"/);
  assert.doesNotMatch(wxml, /privacyChecking \|\| privacyRequired/);
});

await test('已登录启动直达首页，后台静默核对隐私状态', () => {
  const appJson = JSON.parse(readFileSync(path.join(MP, 'app.json'), 'utf8'));
  assert.equal(appJson.pages[0], 'pages/competition/competition');
  const app = read('app.js');
  assert.match(app, /privacy\.isAuthorized\(\)/);
  assert.match(app, /if \(!token\) \{\s*wx\.reLaunch\(\{ url: '\/pages\/login\/login' \}\)/);
});

await test('公共业务页面在未同意时回到登录页', () => {
  const behavior = read('utils/pageBehavior.js');
  assert.match(behavior, /require\('\.\/privacy\.js'\)/);
  assert.match(behavior, /privacy\.isAuthorized\(\)/);
  assert.match(behavior, /wx\.reLaunch\(\{ url: '\/pages\/login\/login' \}\)/);
  assert.match(read('pages/individual-register/individual-register.js'), /privacy\.isAuthorized\(\)/);
  assert.match(read('pages/individual-query/individual-query.js'), /privacy\.isAuthorized\(\)/);
});

await test('隐私声明页面文案覆盖真实报名处理目的', () => {
  const wxml = read('pages/login/login.wxml');
  assert.match(wxml, /身份证号码/);
  assert.match(wxml, /联系电话/);
  assert.match(wxml, /报名照片/);
  assert.match(wxml, /隐私保护指引/);
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
process.exit(failed ? 1 : 0);
