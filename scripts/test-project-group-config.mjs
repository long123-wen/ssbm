/**
 * 「项目-分组配置」统一界面与多项目统一分组分配逻辑回归测试
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(path.join(root, p), 'utf8');

const { code } = await transform(read('src/lib/projectGroupConfig.ts'), { loader: 'ts', format: 'esm' });
const { planGroupAssignment, findNamingSystemConflicts, coverageByPreset } =
  await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

const presets = [
  { id: 'g1', name: '儿童甲组男子组', namingSystem: 'zh', type: 'age', gender: 'male' },
  { id: 'g2', name: '儿童甲组女子组', namingSystem: 'zh', type: 'age', gender: 'female' },
  { id: 'g3', name: '不分组别', namingSystem: 'common', type: 'age' },
  { id: 'u1', name: 'U9 男子组', namingSystem: 'u', type: 'age', gender: 'male' },
];

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n    ' + e.message); }
}

console.log('项目-分组统一配置:');

test('多项目统一分配：逐项目去重且 orderIndex 从各自现有分组数续排', () => {
  const existing = { e1: ['儿童甲组男子组'], e2: [], e3: ['不分组别', '儿童甲组女子组'] };
  const plan = planGroupAssignment(['e1', 'e2', 'e3'], presets.slice(0, 3), existing);
  assert.equal(plan.eventCount, 3);
  assert.equal(plan.skippedCount, 3); // e1:g1, e3:g3, e3:g2
  assert.equal(plan.tasks.length, 6);
  assert.deepEqual(
    plan.tasks.map(t => `${t.eventId}:${t.preset.id}:${t.orderIndex}`),
    [
      'e1:g2:1', 'e1:g3:2',
      'e2:g1:0', 'e2:g2:1', 'e2:g3:2',
      'e3:g1:2',
    ],
  );
});

test('重复项目与重复分组不会重复创建', () => {
  const plan = planGroupAssignment(['e1', 'e1'], [presets[0], presets[0]], { e1: [] });
  assert.equal(plan.eventCount, 1);
  assert.equal(plan.tasks.length, 1);
  assert.equal(plan.tasks[0].preset.id, 'g1');
});

test('未选项目或未选分组时不生成任何任务', () => {
  assert.deepEqual(planGroupAssignment([], presets, {}).tasks, []);
  assert.deepEqual(planGroupAssignment(['e1'], [], { e1: [] }).tasks, []);
});

test('命名体系冲突检测保留通用组别并拦截其他体系', () => {
  assert.deepEqual(findNamingSystemConflicts([presets[0], presets[2]], 'zh'), []);
  assert.deepEqual(findNamingSystemConflicts([presets[0], presets[3]], 'zh'), [presets[3]]);
  assert.deepEqual(findNamingSystemConflicts([presets[3]], null), []);
});

test('分组覆盖率按已选项目逐一统计（已全部添加 / 部分已有）', () => {
  const cov = coverageByPreset(['e1', 'e2'], presets.slice(0, 2), { e1: ['儿童甲组男子组'], e2: [] });
  assert.deepEqual(cov, { g1: 1, g2: 0 });
  const full = coverageByPreset(['e1'], presets.slice(0, 1), { e1: ['儿童甲组男子组'] });
  assert.equal(full.g1, 1);
});

test('统一界面：单入口两步流程、多选项目统一配置、原名已替换', () => {
  const src = read('src/sections/admin/AdminEvents.tsx');
  assert.match(src, /项目-分组配置/);
  assert.match(src, /先在「项目配置」添加竞赛项目，再到「分组配置」多选已配置项目统一分配分组/);
  assert.match(src, /已配置项目（可多选）/);
  assert.match(src, /下一步：分组配置/);
  assert.match(src, /上一步：项目配置/);
  assert.match(src, /统一配置分组（\$\{effectiveSelectedGroupCount\} 组 × \$\{selConfigEventIds\.length\} 项目）/);
  assert.match(src, /planGroupAssignment\(selConfigEventIds, selected, existingNamesByEvent\)/);
  assert.doesNotMatch(src, /从预设添加项目|从预设选择分组|从预设选择竞赛项目/);
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
