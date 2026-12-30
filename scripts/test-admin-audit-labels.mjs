/** 管理端数据变更审计中文表格回归测试 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLE = path.join(ROOT, '.test-bundle-audit-labels.mjs');
await build({
  entryPoints: [path.join(ROOT, 'src/lib/auditLabels.ts')],
  outfile: BUNDLE,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
const m = await import(pathToFileURL(BUNDLE).href);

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

await test('英文操作编码映射为中文操作名称', () => {
  assert.equal(m.actionLabel('data.insert'), '新增数据');
  assert.equal(m.actionLabel('data.update'), '修改数据');
  assert.equal(m.actionLabel('data.delete'), '删除数据');
  assert.equal(m.actionLabel('storage.put'), '上传文件');
  assert.equal(m.actionLabel('storage.delete'), '删除文件');
  assert.equal(m.actionLabel('auth.login'), '登录系统');
  assert.equal(m.actionCategory('data.insert'), 'data');
  assert.equal(m.actionCategory('storage.put'), 'storage');
  assert.equal(m.CATEGORY_LABELS.business, '业务操作');
});

await test('表名与文件对象映射为中文业务对象', () => {
  assert.equal(
    m.targetLabel({ action: 'data.insert', table_name: 'competition_banners', record_id: 'f170b4e3-e444-438d-b7f3-0607522bb48f' }),
    '首页轮播图 · f170b4e3…',
  );
  const banner = m.targetLabel({
    action: 'storage.put',
    table_name: 'athlete-avatars',
    record_id: 'athlete-avatars/competition-banner/global/1798585808059-7hiz0.jpg',
  });
  assert.equal(banner, '首页轮播图 · 1798585808059-7hiz0.jpg');
  assert.equal(
    m.targetLabel({ action: 'storage.put', table_name: 'athlete-avatars', record_id: 'athlete-avatars/idcard/abc/1.jpg' }),
    '运动员身份证照片 · 1.jpg',
  );
  assert.equal(m.targetLabel({ action: 'auth.login', table_name: 'admin_users', record_id: null }), '管理员账号');
});

await test('元数据转换为可读中文详情', () => {
  const detail = m.detailLabel({
    action: 'storage.put',
    metadata: {
      method: 'PUT',
      path: '/api/storage/athlete-avatars/object/competition-banner/global/1798585808059-7hiz0.jpg',
      bytes: 144801,
      mime: 'image/jpeg',
    },
  });
  assert.match(detail, /141\.4 KB/);
  assert.match(detail, /image\/jpeg/);
  assert.match(detail, /接口 PUT/);
  const insert = m.detailLabel({
    action: 'data.insert',
    metadata: { method: 'POST', path: '/api/data/competition_banners/query' },
  });
  assert.equal(insert, '新增 1 条 · 接口 POST /api/data/competition_banners/query');
});

await test('操作人与时间显示为中文格式', () => {
  assert.equal(m.actorLabel('admin', '00000000-0000-4000-8000-000000000001'), '管理员（00000000…）');
  assert.equal(m.actorLabel('public', null), '访客');
  assert.match(m.formatAuditTime('2026-12-29T15:35:09.000Z'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
});

await test('审计页面以中文表格展示并提供筛选与原始记录展开', () => {
  const source = readFileSync(path.join(ROOT, 'src/sections/admin/AdminAuditTimeline.tsx'), 'utf8');
  assert.match(source, /<table/);
  for (const header of ['操作时间', '操作人', '操作类型', '操作对象', '具体内容', '原始记录']) {
    assert.ok(source.includes(header), `缺少表头：${header}`);
  }
  assert.match(source, /actionLabel\(item\.action\)/);
  assert.match(source, /targetLabel\(item\)/);
  assert.match(source, /detailLabel\(item\)/);
  assert.match(source, /formatAuditTime\(item\.created_at\)/);
  assert.match(source, /JSON\.stringify\(item\.metadata/);
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
process.exit(failed ? 1 : 0);
