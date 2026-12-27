/**
 * 从 Feather Icons（真实矢量图标库）拉取 SVG 并渲染成小程序用 PNG。
 *
 * Feather 24×24 viewBox、stroke-width 2、圆头圆角 —— 与参考图风格一致。
 * 渲染器：@resvg/resvg-js（无系统依赖的 Rust SVG 光栅化器）
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { Resvg } = require('@resvg/resvg-js');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'miniprogram', 'assets', 'icons');
const SVG_DIR = path.join(ROOT, '.tmp', 'feather');
const CDN = 'https://unpkg.com/feather-icons@4.29.0/dist/icons/{name}.svg';

// 目标文件名 -> feather 图标名
const ICONS = {
  'ic-team': 'users',
  'ic-signup': 'file-text',
  'ic-scorecard': 'clipboard',
  'ic-group': 'message-circle',
  'ic-key': 'key',
  'ic-logout': 'log-out',
  'ic-edit': 'edit-3',
  'ic-opinion': 'message-square',
  'ic-contact': 'phone',
  'ic-notice': 'bell',
  'ic-heart': 'heart',
  'ic-calendar': 'calendar',
  'ic-gift': 'gift',
  'ic-person': 'user',
  'ic-award': 'award',
  'ic-shield': 'shield',
  'ic-user-plus': 'user-plus',
  'ic-list': 'list',
  'ic-clock': 'clock',
};

const COLOR = '#1FC794';
const DANGER = '#D64545';
const SIZE = 72;

function ensureDir(d) { fs.mkdirSync(d, { recursive: true }); }

function fetchSvg(name) {
  const file = path.join(SVG_DIR, name + '.svg');
  if (fs.existsSync(file) && fs.statSync(file).size > 50) return file;
  try {
    execFileSync('curl', ['-sL', '--max-time', '40', CDN.replace('{name}', name), '-o', file],
      { stdio: 'pipe', timeout: 60000 });
  } catch (e) { /* 网络失败 */ }
  if (fs.existsSync(file) && fs.statSync(file).size > 50) return file;
  return null;
}

function render(svgPath, outPath, color, strokeWidth) {
  let svg = fs.readFileSync(svgPath, 'utf8');
  svg = svg.replace(/stroke="currentColor"/g, `stroke="${color}"`);
  svg = svg.replace(/stroke-width="2"/g, `stroke-width="${strokeWidth}"`);
  // 提升分辨率后再渲染，保证边缘锐利
  svg = svg.replace(/width="24"/, `width="${SIZE * 4}"`).replace(/height="24"/, `height="${SIZE * 4}"`);
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: SIZE } });
  fs.writeFileSync(outPath, resvg.render().asPng());
}

function main() {
  ensureDir(OUT_DIR);
  ensureDir(SVG_DIR);
  const ok = [];
  const fail = [];
  for (const [target, feather] of Object.entries(ICONS)) {
    const svg = fetchSvg(feather);
    if (!svg) { fail.push([target, feather, '下载失败']); continue; }
    try {
      render(svg, path.join(OUT_DIR, target + '.png'), COLOR, 1.8);
      ok.push(target);
    } catch (e) {
      fail.push([target, feather, '渲染失败 ' + e.message]);
    }
  }
  // 退出登录用危险色
  try {
    const svg = fetchSvg('log-out');
    render(svg, path.join(OUT_DIR, 'ic-logout-danger.png'), DANGER, 1.8);
    ok.push('ic-logout-danger');
  } catch (e) { /* 忽略 */ }

  // 底部 tabBar：赛事（calendar）/ 我的（user），默认灰与选中薄荷绿
  const TAB_COLOR = '#9AAEA7';
  for (const [feather, base] of [['calendar', 'tab-competition'], ['user', 'tab-profile']]) {
    try {
      const svg = fetchSvg(feather);
      render(svg, path.join(OUT_DIR, base + '.png'), TAB_COLOR, 1.9);
      render(svg, path.join(OUT_DIR, base + '-active.png'), COLOR, 1.9);
      ok.push(base, base + '-active');
    } catch (e) { fail.push([base, feather, '渲染失败 ' + e.message]); }
  }

  // 表单与提示图标：按语义着色，均为 Feather 真实矢量
  const SEMANTIC_ICONS = [
    ['user', 'login-user', '#47645A'],
    ['lock', 'login-lock', '#47645A'],
    ['sliders', 'ic-limit', '#FFFFFF'],
    ['clock', 'ic-notice-clock', '#47645A'],
    ['alert-triangle', 'ic-alert', '#C2761A'],
    ['rotate-ccw', 'ic-undo', '#D64545'],
    ['file-text', 'ic-file-pdf', '#D64545'],
    ['map-pin', 'ic-map-pin', '#1FC794'],
  ];
  for (const [feather, target, color] of SEMANTIC_ICONS) {
    try {
      const svg = fetchSvg(feather);
      render(svg, path.join(OUT_DIR, target + '.png'), color, 1.9);
      ok.push(target);
    } catch (e) { fail.push([target, feather, '渲染失败 ' + e.message]); }
  }

  console.log('成功 ' + ok.length + ': ' + ok.join(', '));
  if (fail.length) {
    console.log('失败 ' + fail.length + ':');
    fail.forEach((f) => console.log('  ', f.join(' <- ')));
    process.exitCode = 1;
  }
}

main();
