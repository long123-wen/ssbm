/**
 * 小程序队伍弹层个人主体合规回归测试
 * 个人主体不支持「社交-笔记」，队伍资料不得包含用户自定义口号或队徽上传
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'miniprogram', 'pages', 'team');
const wxml = readFileSync(path.join(dir, 'team.wxml'), 'utf8');
const js = readFileSync(path.join(dir, 'team.js'), 'utf8');
const wxss = readFileSync(path.join(dir, 'team.wxss'), 'utf8');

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

console.log('小程序队伍弹层 UGC 收敛:');

test('队伍弹层仅保留队伍名称字段，无口号与队徽上传', () => {
  const dialog = wxml.slice(wxml.indexOf('wx:if="{{teamDialogOpen}}"'));
  assert.match(dialog, /队伍名称/);
  assert.doesNotMatch(dialog, /队伍口号|队徽图片|上传队徽|展示在队伍卡片|slogan|logoUrl|teamLogoTempPath/);
});

test('队伍卡片不再展示 slogan', () => {
  assert.doesNotMatch(wxml, /teamProfile\.slogan/);
});

test('队伍保存逻辑不写 slogan/logo_url，也不上传队徽', () => {
  const save = js.slice(js.indexOf('onSaveTeam:'), js.indexOf('onFormInput:'));
  assert.match(save, /payload\s*=\s*\{\s*team_name:\s*name\s*\}/);
  assert.doesNotMatch(save, /slogan|logo_url|teamLogoTempPath|onChooseTeamLogo/);
  assert.doesNotMatch(js, /onChooseTeamLogo|onRemoveTeamLogo|previewLogoUrl|_originalLogoUrl|teamLogoTempPath/);
});

test('样式表已清理队徽移除入口', () => {
  assert.doesNotMatch(wxss, /\.logo-remove/);
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
