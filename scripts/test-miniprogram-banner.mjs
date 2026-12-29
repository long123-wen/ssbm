/** 小程序首页淡入式轮播与防回弹回归测试 */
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

await test('首页使用淡入交叉切换容器，移除受控 swiper 回弹源', () => {
  const wxml = read('pages/competition/competition.wxml');
  assert.match(wxml, /class="ev-swiper ev-fade-stage"/);
  assert.match(wxml, /class="ev-fade-slide \{\{bannerIndex === index \? 'ev-fade-active' : ''\}\}"/);
  const hero = wxml.split('<view class="ev-body')[0];
  assert.doesNotMatch(hero, /<swiper[\s>]/);
  assert.doesNotMatch(wxml, /current="\{\{bannerIndex\}\}"/);
  assert.doesNotMatch(wxml, /bindchange="onBannerChange"/);
  assert.match(wxml, /bindtap="onBannerDotTap"/);
});

await test('WXSS 提供淡入过渡与激活态透明度', () => {
  const wxss = read('pages/competition/competition.wxss');
  assert.match(wxss, /\.ev-fade-slide\s*\{[\s\S]*opacity:\s*0;[\s\S]*transition:\s*opacity/);
  assert.match(wxss, /\.ev-fade-slide\.ev-fade-active\s*\{[\s\S]*opacity:\s*1;/);
});

await test('JS 单一定时器自动播放，页面隐藏时停止', () => {
  const js = read('pages/competition/competition.js');
  assert.match(js, /_startBannerTimer/);
  assert.match(js, /_stopBannerTimer/);
  assert.match(js, /_stepBanner/);
  assert.match(js, /onLoad: function/);
  assert.match(js, /onHide: function/);
  assert.match(js, /onUnload: function/);
  assert.match(js, /onBannerTouchStart/);
  assert.match(js, /onBannerTouchEnd/);
  assert.match(js, /onBannerDotTap/);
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
