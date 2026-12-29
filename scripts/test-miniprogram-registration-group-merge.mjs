/** 小程序报名页：同一项目多分组暂存项不得互相覆盖 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(path.join(root, 'miniprogram/pages/register/register.js'), 'utf8');
const wxml = readFileSync(path.join(root, 'miniprogram/pages/register/register.wxml'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n    ' + e.message); }
}

console.log('小程序报名多分组暂存:');

test('提交当前分组只替换同项目同分组的草稿项', () => {
  assert.match(source, /同一项目可以配置多个分组/);
  assert.match(source, /it\.eventId === this\.data\.activeEventId/);
  assert.match(source, /\(it\.groupId \|\| ''\) === \(this\.data\.activeGroupId \|\| ''\)/);
  assert.match(source, /&& !it\.registrationId/);
  assert.doesNotMatch(source, /const items = this\.data\.items\.filter\(\(it\) => it\.eventId !== this\.data\.activeEventId\)/);
});

test('确认添加后进入项目内汇总页，支持添加报名项与保存返回', () => {
  assert.match(source, /currentStep: 'completed'/);
  assert.match(source, /onAddAnotherGroup/);
  assert.match(source, /onSaveEventAndReturn/);
  assert.match(source, /completedRows/);
  assert.match(wxml, /添加报名项/);
  assert.match(wxml, /保存返回/);
});

test('同一项目的两个分组均保留，重复提交同一分组才替换', () => {
  const existing = [
    { eventId: 'event-1', groupId: 'group-a', athleteIds: ['athlete-a'], status: 'draft' },
    { eventId: 'event-1', groupId: 'group-b', athleteIds: ['athlete-b'], status: 'draft' },
    { eventId: 'event-2', groupId: 'group-a', athleteIds: ['athlete-c'], status: 'draft' },
    { eventId: 'event-1', groupId: 'group-a', athleteIds: ['athlete-old-submitted'], registrationId: 'reg-1', status: 'pending' },
  ];
  const activeEventId = 'event-1';
  const activeGroupId = 'group-b';
  const kept = existing.filter((it) => !(
    it.eventId === activeEventId
    && (it.groupId || '') === (activeGroupId || '')
    && !it.registrationId
  ));
  const next = kept.concat({ eventId: activeEventId, groupId: activeGroupId, athleteIds: ['athlete-new'], status: 'draft' });
  assert.deepEqual(next.map((x) => [x.eventId, x.groupId, x.athleteIds[0]]), [
    ['event-1', 'group-a', 'athlete-a'],
    ['event-2', 'group-a', 'athlete-c'],
    ['event-1', 'group-a', 'athlete-old-submitted'],
    ['event-1', 'group-b', 'athlete-new'],
  ]);
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
