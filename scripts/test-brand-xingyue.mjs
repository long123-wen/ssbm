/**
 * 品牌统一回归测试：品牌名与 LOGO 与裁判员系统「星跃跳绳赛事管理系统」对齐为
 * 「星跃跳绳赛事报名系统」，覆盖网页端（三入口 / 组件 / manifest / 说明文档 / 图标）
 * 与微信小程序端（标题 / 登录页 / 赛事页 / 图标资源）。
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BRAND = '星跃跳绳赛事报名系统';
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const buf = (rel) => readFileSync(path.join(root, rel));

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

/** 读取 PNG 宽高（IHDR 位于固定偏移） */
function pngSize(fileBuffer) {
  assert.equal(fileBuffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', '不是合法 PNG 文件');
  return { width: fileBuffer.readUInt32BE(16), height: fileBuffer.readUInt32BE(20) };
}

console.log('品牌统一（星跃跳绳赛事报名系统）:');

test('网页三入口标题均为星跃品牌', () => {
  assert.match(read('index.html'), new RegExp(`<title>${BRAND}</title>`));
  assert.match(read('admin.html'), new RegExp(`<title>${BRAND} - 管理后台</title>`));
  assert.match(read('club.html'), new RegExp(`<title>${BRAND} - 在线报名</title>`));
  assert.match(read('index.html'), /<meta name="apple-mobile-web-app-title" content="星跃跳绳" \/>/);
});

test('三入口站点图标指向品牌 LOGO 且不再引用旧矢量图标', () => {
  for (const file of ['index.html', 'admin.html', 'club.html']) {
    const html = read(file);
    assert.match(html, /href="\/favicon\.ico\?v=xingyue-20261227"/, `${file} 未引用品牌 favicon.ico`);
    assert.match(html, /href="\/icons\/icon-192x192\.png\?v=xingyue-20261227"/, `${file} 未引用品牌 192 图标`);
    assert.doesNotMatch(html, /favicon\.svg/, `${file} 仍引用旧 favicon.svg`);
  }
  assert.equal(existsSync(path.join(root, 'public/favicon.svg')), false, '旧品牌 favicon.svg 应已移除');
});

test('BrandLogo 组件使用品牌 LOGO 图片而非旧 SVG 图形', () => {
  const src = read('src/components/BrandLogo.tsx');
  assert.match(src, /src=\{`\/brand\/\$\{dark \? 'logo-icon-dark' : 'logo-icon'\}\.png\?v=xingyue-20261227`\}/);
  assert.match(src, new RegExp(`alt="${BRAND}"`));
  assert.doesNotMatch(src, /<svg/, '不应再内联自绘 SVG 标识');
});

test('品牌 LOGO 资源齐备且尺寸正确', () => {
  const icon = pngSize(buf('public/brand/logo-icon.png'));
  assert.deepEqual(icon, { width: 512, height: 512 });
  for (const f of ['logo-icon-dark.png', 'logo-horizontal.png', 'logo-vertical.png', 'logo-horizontal-dark.png', 'logo-horizontal-dark-transparent.png']) {
    assert.ok(existsSync(path.join(root, 'public/brand', f)), `缺少品牌资源 public/brand/${f}`);
  }
  for (const [rel, size] of [
    ['public/icons/favicon-16x16.png', 16],
    ['public/icons/favicon-32x32.png', 32],
    ['public/icons/apple-touch-icon.png', 180],
    ['public/icons/icon-192x192.png', 192],
    ['public/icons/icon-512x512.png', 512],
  ]) {
    assert.deepEqual(pngSize(buf(rel)), { width: size, height: size }, `${rel} 尺寸不符`);
  }
  const ico = buf('public/favicon.ico');
  assert.equal(ico.subarray(0, 4).toString('hex'), '00000100', 'favicon.ico 不是合法 ICO');
  assert.ok(buf('public/icons/favicon.ico').equals(ico), 'icons/favicon.ico 应与 favicon.ico 一致');
});

test('PWA manifest 与裁判员系统品牌口径一致', () => {
  const manifest = JSON.parse(read('public/site.webmanifest'));
  assert.equal(manifest.name, BRAND);
  assert.equal(manifest.short_name, '星跃跳绳报名');
  assert.equal(manifest.theme_color, '#0c447c');
  assert.match(manifest.description, /^星跃跳绳赛事报名系统/);
});

test('前端页面品牌文案统一且无旧品牌名残留', () => {
  const targets = [
    'src/sections/LandingPage.tsx',
    'src/sections/club/ClubLogin.tsx',
    'src/sections/admin/AdminLogin.tsx',
    'src/sections/club/ClubDashboard.tsx',
    'src/sections/club/IndividualQuery.tsx',
    'src/sections/club/IndividualRegistration.tsx',
  ];
  for (const rel of targets) {
    assert.ok(read(rel).includes(BRAND), `${rel} 未出现星跃品牌名`);
    assert.doesNotMatch(read(rel), /(?<!星跃)跳绳赛事报名系统/, `${rel} 残留旧品牌名`);
  }
  assert.match(read('src/sections/admin/CompetitionSelector.tsx'), new RegExp(`${BRAND} · 赛事管理后台`));
});

test('用户使用说明文档同步品牌名', () => {
  const html = read('public/用户使用说明.html');
  assert.match(html, new RegExp(`<title>${BRAND} — 用户使用说明</title>`));
  assert.match(html, new RegExp(`<h1>${BRAND}</h1>`));
  assert.doesNotMatch(html, /(?<!星跃)跳绳赛事报名系统/);
  assert.doesNotMatch(html, /(?<!星跃)跳绳赛事管理系统/);
});

test('小程序标题与品牌文案统一', () => {
  assert.match(read('miniprogram/app.js'), new RegExp(`appName: '${BRAND}'`));
  assert.match(read('miniprogram/app.json'), /"navigationBarTitleText": "星跃跳绳赛事报名"/);
  assert.match(read('miniprogram/project.config.json'), new RegExp(`${BRAND} · 微信小程序`));
  assert.match(read('miniprogram/pages/login/login.wxml'), new RegExp(`>${BRAND}<`));
  assert.match(read('miniprogram/pages/competition/competition.wxml'), new RegExp(`>${BRAND}<`));
  assert.match(read('miniprogram/pages/profile/profile.wxml'), /'星跃跳绳赛事报名系统'/);
});

test('小程序登录页与赛事页改用品牌 LOGO 图片', () => {
  const login = read('miniprogram/pages/login/login.wxml');
  assert.match(login, /<image class="login-logo-img" src="\/assets\/brand\/logo-icon\.png" mode="aspectFit" \/>/);
  assert.doesNotMatch(login, /brand-mark|brand-cross/, '登录页不应继续使用旧 CSS 图形标识');
  const comp = read('miniprogram/pages/competition/competition.wxml');
  assert.match(comp, /<image class="ev-brand-logo" src="\/assets\/brand\/logo-icon\.png" mode="aspectFit" \/>/);
  assert.doesNotMatch(comp, /ev-brand-mark|ev-rope/, '赛事页不应继续使用旧 CSS 图形标识');
  assert.match(read('miniprogram/pages/login/login.wxss'), /\.login-logo-img\s*\{/);
  assert.match(read('miniprogram/pages/competition/competition.wxss'), /\.ev-brand-logo\s*\{/);
  assert.doesNotMatch(read('miniprogram/app.wxss'), /\.brand-cross\s*\{/, 'app.wxss 旧品牌标记样式应已清理');
  const img = pngSize(buf('miniprogram/assets/brand/logo-icon.png'));
  assert.deepEqual(img, { width: 512, height: 512 });
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
