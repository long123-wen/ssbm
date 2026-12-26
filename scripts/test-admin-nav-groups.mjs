/**
 * 管理端分组导航完整性测试
 * 确保分类折叠后 11 个页面入口一个不丢、不重复，且导航定义与页面渲染一致
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(path.join(root, 'src/sections/admin/AdminDashboard.tsx'), 'utf8');

const union = src.match(/type AdminPage = ([^;]+);/)?.[1] || '';
const pages = [...union.matchAll(/'([a-z]+)'/g)].map(m => m[1]);

const navSection = src.slice(src.indexOf('const overviewNav'), src.indexOf('const allNavItems'));
const navIds = [...navSection.matchAll(/\{ id: '([a-z]+)', label:/g)].map(m => m[1]);
const groupIds = [...navSection.matchAll(/id: '(registration|roster|output|system)',\s+label:/g)].map(m => m[1]);
const renderIds = [...src.matchAll(/\{page === '([a-z]+)' &&/g)].map(m => m[1]);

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

console.log('管理端分组导航:');

test('AdminPage 联合类型共 11 个页面', () => {
  assert.equal(pages.length, 11);
});

test('导航定义覆盖全部页面且无重复', () => {
  assert.deepEqual([...navIds].sort(), [...pages].sort());
});

test('四个分类下拉分组均已定义', () => {
  assert.deepEqual(groupIds, ['registration', 'roster', 'output', 'system']);
  assert.match(src, /aria-expanded=\{isOpen\}/, '分组按钮需暴露展开状态');
  assert.match(src, /setOpenGroups\(prev => \(\{ \.\.\.prev, \[group\.id\]: !prev\[group\.id\] \}\)\)/, '分组需可展开/收起');
});

test('页面渲染分支覆盖全部页面', () => {
  assert.deepEqual([...renderIds].sort(), [...pages].sort());
});

test('跳转时自动展开目标分组', () => {
  assert.match(src, /const group = navGroups\.find\(g => g\.items\.some\(item => item\.id === target\)\)/);
  assert.match(src, /setOpenGroups\(prev => \(\{ \.\.\.prev, \[group\.id\]: true \}\)\)/);
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
