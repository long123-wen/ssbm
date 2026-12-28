/**
 * 个人报名单位显示「个人」回归测试
 * 口径：src/lib/teamNameRules.ts PERSONAL_TEAM_NAME = '个人'
 *  - 新提交：functions/_shared/individualRegistration.ts 写入 club_name / team_name = '个人'
 *  - 历史数据：functions/_shared/db.ts 读取层归一化，不改写生产库
 */
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(path.join(root, p), 'utf8');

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

console.log('个人报名单位显示「个人」:');

await test('新提交写入的 club_name / team_name 固定为「个人」', () => {
  const src = read('functions/_shared/individualRegistration.ts');
  assert.match(src, /const displayName = '个人';/);
  assert.doesNotMatch(src, /displayName = `\$\{body\.name\}（个人报名）`/);
  assert.match(read('src/lib/teamNameRules.ts'), /export const PERSONAL_TEAM_NAME = '个人';/);
});

const bundlePath = path.join(root, '.tmp/test-personal-unit-name-bundle.mjs');
await build({ bundle: true, platform: 'node', format: 'esm', outfile: bundlePath, entryPoints: [path.join(root, 'functions/_shared/db.ts')] });
const dbMod = await import('file://' + bundlePath.replace(/\\/g, '/') + '?t=' + Date.now());

function makeEnv() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE clubs (id TEXT PRIMARY KEY, username TEXT, password_hash TEXT, club_name TEXT);`);
  let queries = 0;
  const env = {
    REGISTRATION_DB: {
      prepare: (sql) => {
        queries += 1;
        return {
          all: () => ({ results: db.prepare(sql).all() }),
          first: () => db.prepare(sql).get(),
        };
      },
    },
  };
  return { env, db, countQueries: () => queries };
}

await test('历史个人报名的单位与队名在读取层归一化为「个人」，正式单位不变', async () => {
  const { env, db, countQueries } = makeEnv();
  db.exec(`INSERT INTO clubs VALUES
    ('p1','ind_p1','disabled$aaa','王文龙（个人报名）'),
    ('c1','school-1','hash123','测试第一小学');`);
  const before = countQueries();

  const clubRows = await dbMod.normalizePersonalUnitNames(env, 'clubs', [
    { id: 'p1', club_name: '王文龙（个人报名）' },
    { id: 'c1', club_name: '测试第一小学' },
  ]);
  assert.equal(clubRows[0].club_name, '个人');
  assert.equal(clubRows[1].club_name, '测试第一小学');
  assert.equal(countQueries() - before, 1, '一次请求只应查询一次个人账号集合');

  const regRows = await dbMod.normalizePersonalUnitNames(env, 'registrations', [
    { club_id: 'p1', club_name: '王文龙（个人报名）' },
    { club_id: 'c1', club_name: '测试第一小学' },
  ]);
  assert.equal(regRows[0].club_name, '个人');
  assert.equal(regRows[1].club_name, '测试第一小学');

  const scoreRows = await dbMod.normalizePersonalUnitNames(env, 'scorecard_entries', [
    { club_id: 'p1', club_name: '王文龙（个人报名）', team_name: '王文龙（个人报名）' },
  ]);
  assert.equal(scoreRows[0].club_name, '个人');
  assert.equal(scoreRows[0].team_name, '个人');

  const untouched = await dbMod.normalizePersonalUnitNames(env, 'competitions', [{ id: 'comp-1', name: '测试赛' }]);
  assert.equal(untouched[0].name, '测试赛');
});

await test('非目标表或无名称字段的查询不触发额外查询，空输入直接返回', async () => {
  const { env, countQueries } = makeEnv();
  const before = countQueries();
  assert.deepEqual(await dbMod.normalizePersonalUnitNames(env, 'clubs', []), []);
  assert.deepEqual(await dbMod.normalizePersonalUnitNames(env, 'clubs', [{ id: 'p1', username: 'ind_p1' }]), [{ id: 'p1', username: 'ind_p1' }]);
  assert.equal(countQueries() - before, 0);
});

await test('读取层归一化覆盖 6 张含单位/队名的业务表', () => {
  const src = read('functions/_shared/db.ts');
  for (const table of ['clubs', 'team_profiles', 'registrations', 'order_entries', 'order_book_entries', 'scorecard_entries']) {
    assert.ok(src.includes("'" + table + "'"), `未覆盖 ${table}`);
  }
  assert.match(src, /substr\(username,1,4\)='ind_' AND substr\(password_hash,1,9\)='disabled\$'/);
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
