/** 小程序首页滑动淡入淡出轮播与防回弹回归测试 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(path.join(ROOT, 'miniprogram', p), 'utf8');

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

await test('首页保留原生 swiper 滑动切换并叠加淡入淡出层', () => {
  const wxml = read('pages/competition/competition.wxml');
  const hero = wxml.split('<view class="ev-body')[0];
  assert.match(hero, /<swiper[\s>]/);
  assert.match(hero, /circular/);
  assert.match(hero, /autoplay="\{\{bannerItems\.length > 1\}\}"/);
  assert.match(hero, /duration="\{\{600\}\}"/);
  assert.match(hero, /current="\{\{bannerIndex\}\}"/);
  assert.match(hero, /bindchange="onBannerChange"/);
  assert.match(hero, /class="ev-fade-slide \{\{bannerIndex === index \? 'ev-fade-active' : ''\}\}"/);
  assert.match(hero, /bindtap="onBannerDotTap"/);
});

await test('WXSS 透明度过渡与 swiper 600ms 滑动同步', () => {
  const wxss = read('pages/competition/competition.wxss');
  assert.match(wxss, /\.ev-fade-slide\s*\{[\s\S]*opacity:\s*0;[\s\S]*transition:\s*opacity 600ms/);
  assert.match(wxss, /\.ev-fade-slide\.ev-fade-active\s*\{[\s\S]*opacity:\s*1;/);
  assert.match(wxss, /\.ev-swiper\s*\{[\s\S]*background:/);
});

await test('JS 仅同步指示器状态，不引入自定义定时器或触摸手势', () => {
  const js = read('pages/competition/competition.js');
  assert.match(js, /onBannerChange: function/);
  assert.match(js, /onBannerDotTap: function/);
  assert.doesNotMatch(js, /_startBannerTimer|_stepBanner|onBannerTouchStart/);
});

await test('后台刷新不重建相同轮播且保留当前索引', () => {
  const js = read('pages/competition/competition.js');
  assert.match(js, /_bannerSignature/);
  assert.match(js, /if \(signature === this\._bannerSignature\) return;/);
  assert.match(js, /const nextIndex = Math\.min\(this\.data\.bannerIndex \|\| 0/);
  assert.doesNotMatch(js, /bannerIndex: 0\s*\}\);/);
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
process.exit(failed ? 1 : 0);
