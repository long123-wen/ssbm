/**
 * 管理端侧边栏浅色/暗色主题区分回归测试
 * 防止 :root 侧边栏令牌被写回深色、主题偏好在刷新时被覆盖
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(path.join(root, rel), 'utf8');
const css = read('src/index.css');
const dashboard = read('src/sections/admin/AdminDashboard.tsx');
const toggle = read('src/components/ThemeToggle.tsx');

function block(startMarker) {
  const start = css.indexOf(startMarker);
  assert.ok(start >= 0, `未找到 ${startMarker}`);
  const end = css.indexOf('\n  }', start);
  return css.slice(start, end);
}
function token(blockText, name) {
  const m = blockText.match(new RegExp(`--${name}:\\s*([^;]+);`));
  assert.ok(m, `未找到 --${name}`);
  return m[1].trim();
}
function hslLightness(value) {
  const m = value.match(/^\d+(?:\.\d+)?\s+[\d.]+%\s+([\d.]+)%$/);
  assert.ok(m, `无法解析 HSL 亮度：${value}`);
  return Number(m[1]);
}

const light = block(':root {');
const dark = block('.dark {');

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

console.log('后台导航栏主题区分:');

test('浅色模式侧边栏为浅底深字', () => {
  assert.ok(hslLightness(token(light, 'sidebar-background')) >= 90, '浅色侧边栏背景亮度应 >=90%');
  assert.ok(hslLightness(token(light, 'sidebar-foreground')) <= 35, '浅色侧边栏文字亮度应 <=35%');
});

test('暗色模式侧边栏为深底浅字', () => {
  assert.ok(hslLightness(token(dark, 'sidebar-background')) <= 15, '暗色侧边栏背景亮度应 <=15%');
  assert.ok(hslLightness(token(dark, 'sidebar-foreground')) >= 75, '暗色侧边栏文字亮度应 >=75%');
});

test('两种模式侧边栏背景确实不同', () => {
  assert.notEqual(token(light, 'sidebar-background'), token(dark, 'sidebar-background'));
  assert.notEqual(token(light, 'sidebar-accent'), token(dark, 'sidebar-accent'));
  assert.notEqual(token(light, 'sidebar-border'), token(dark, 'sidebar-border'));
});

test('侧边栏使用主题语义类而非硬编码深色背景', () => {
  assert.match(dashboard, /bg-sidebar text-sidebar-foreground/);
  assert.doesNotMatch(dashboard, /bg-\[#0[0-9a-fA-F]{5}\]/);
  assert.doesNotMatch(dashboard, /bg-slate-9\d\d|bg-gray-9\d\d/);
});

test('主题切换同步读取偏好且仅在点击时写入', () => {
  assert.match(toggle, /const \[dark, setDark\] = useState\(readInitialDark\)/);
  assert.match(toggle, /localStorage\.getItem\('rj-theme'\)/);
  assert.match(toggle, /setItem\('rj-theme', next \? 'dark' : 'light'\)/);
  assert.doesNotMatch(toggle, /setItem\('rj-theme'[\s\S]*\}, \[dark\]\)/, '挂载副作用不得覆盖已保存偏好');
});

test('三个 HTML 入口均在首屏渲染前恢复暗色 class', () => {
  for (const file of ['index.html', 'admin.html', 'club.html']) {
    const html = read(file);
    assert.match(html, /localStorage\.getItem\('rj-theme'\)/, `${file} 缺少主题恢复脚本`);
    assert.match(html, /classList\.add\('dark'\)/, `${file} 缺少 dark class 注入`);
  }
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
