/**
 * 管理端侧边栏可收起 + 主界面自适应回归测试
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(path.join(root, 'src/sections/admin/AdminDashboard.tsx'), 'utf8');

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

console.log('后台导航栏收起/展开:');

test('收起状态持久化到本地存储且默认展开', () => {
  assert.match(src, /SIDEBAR_COLLAPSED_KEY = 'rj-admin-sidebar-collapsed'/);
  assert.match(src, /useState\(readSidebarCollapsed\)/);
  assert.match(src, /localStorage\.getItem\(SIDEBAR_COLLAPSED_KEY\) === '1'/);
  assert.match(src, /localStorage\.setItem\(SIDEBAR_COLLAPSED_KEY, next \? '1' : '0'\)/);
});

test('桌面端在 w-64 与 lg:w-[68px] 间平滑切换，移动端抽屉保持完整宽度', () => {
  assert.match(src, /transition-\[width,transform\]/);
  assert.match(src, /fixed inset-y-0 left-0 z-50 w-64 bg-sidebar/);
  assert.match(src, /\$\{collapsed \? 'lg:w-\[68px\]' : ''\}/);
});

test('顶部栏提供桌面端收起/展开按钮', () => {
  assert.match(src, /PanelLeftClose, PanelLeftOpen/);
  assert.match(src, /onClick=\{toggleCollapsed\}/);
  assert.match(src, /hidden lg:flex p-2 rounded-lg/);
  assert.match(src, /\{collapsed \? '展开导航栏' : '收起导航栏'\}/);
});

test('收起态隐藏文字与分组子项，仅保留图标与悬浮提示', () => {
  assert.match(src, /className=\{collapsed \? 'lg:hidden' : ''\}/);
  assert.match(src, /className=\{collapsed \? 'lg:hidden' : ''\}>\s*<div className="flex items-center gap-3"/, '展开态品牌区在桌面收起时隐藏');
  assert.doesNotMatch(src, /hidden lg:inline/, '不得在桌面端反而显示收起态文字');
  assert.match(src, /title=\{collapsed \? group\.label : undefined\}/);
  assert.match(src, /lg:justify-center lg:px-0/);
});

test('收起态点击分组图标自动展开并打开对应分组', () => {
  assert.match(src, /if \(collapsed\) \{\s*setCollapsed\(false\);\s*setOpenGroups\(prev => \(\{ \.\.\.prev, \[groupId\]: true \}\)\);\s*return;/);
});

test('主内容区采用弹性布局随侧边栏宽度自适应', () => {
  assert.match(src, /<div className="flex-1 flex flex-col min-w-0">/);
  assert.match(src, /<main className="flex-1 overflow-auto">/);
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
