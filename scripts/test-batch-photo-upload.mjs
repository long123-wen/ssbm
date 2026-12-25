/**
 * 批量照片上传提速回归测试
 * 覆盖：后端批量上传校验/并发写入/部分失败，前端任务构造/并发池
 */
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const beBundle = path.join(root, '.tmp/test-batch-media-be.mjs');
const feBundle = path.join(root, '.tmp/test-batch-media-fe.mjs');

const beStub = {
  name: 'be-stubs',
  setup(b) {
    b.onResolve({ filter: /^\.\/(auth|http)$/ }, args => ({ path: 'stub:' + args.path.slice(2), namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({
      contents: args.path === 'stub:auth'
        ? 'export async function audit(){}'
        : 'export class HttpError extends Error { constructor(status, message, code){ super(message); this.status = status; this.code = code; } }',
      loader: 'js',
    }));
  },
};
const feStub = {
  name: 'fe-stubs',
  setup(b) {
    b.onResolve({ filter: /^\.\/(supabase|store|imageCompress|athleteBatchImport)$/ }, () => ({ path: 'stub', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      contents: 'export const supabase = {}; export const athleteStore = {}; export async function compressImageFile(){}; export function dataUrlToBlob(){ return new Blob(); }',
      loader: 'js',
    }));
  },
};

await build({ entryPoints: [path.join(root, 'functions/_shared/batchMedia.ts')], bundle: true, platform: 'node', format: 'esm', outfile: beBundle, plugins: [beStub] });
await build({ entryPoints: [path.join(root, 'src/lib/athletePhotoUpload.ts')], bundle: true, platform: 'node', format: 'esm', outfile: feBundle, plugins: [feStub] });

const be = await import('file://' + beBundle.replace(/\\/g, '/') + '?t=' + Date.now());
const fe = await import('file://' + feBundle.replace(/\\/g, '/') + '?t=' + Date.now());

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed += 1; }
  catch (err) { console.error('  ✗', name, '->', err.message); failed += 1; }
}
async function testAsync(name, fn) {
  try { await fn(); console.log('  ✓', name); passed += 1; }
  catch (err) { console.error('  ✗', name, '->', err.message); failed += 1; }
}

const CLUB = 'club-001';
const clubSession = { role: 'club', userId: CLUB, sessionId: 's1', expiresAt: '2099-01-01' };
const adminSession = { role: 'admin', userId: 'admin-1', sessionId: 's2', expiresAt: '2099-01-01' };
const smallB64 = Buffer.from('fake-jpeg-bytes').toString('base64');

console.log('批量照片上传提速:');

test('storageOwnerSegment 正确识别 idcard 第二段', () => {
  assert.equal(be.storageOwnerSegment(`${CLUB}/a.jpg`), CLUB);
  assert.equal(be.storageOwnerSegment(`idcard/${CLUB}/a.jpg`), CLUB);
});

test('encodeObjectPath 保留目录结构并编码特殊字符', () => {
  assert.equal(be.encodeObjectPath(`${CLUB}/a b.jpg`), `${CLUB}/a%20b.jpg`);
});

test('校验通过：俱乐部自有目录（含 idcard）', () => {
  const items = be.validateBatchMediaPayload({
    items: [
      { path: `${CLUB}/a.jpg`, base64: smallB64, contentType: 'image/jpeg' },
      { path: `idcard/${CLUB}/b.png`, base64: smallB64, contentType: 'image/png' },
    ],
  }, clubSession);
  assert.equal(items.length, 2);
});

test('拒绝跨俱乐部越权路径', () => {
  assert.throws(() => be.validateBatchMediaPayload({
    items: [{ path: 'club-other/a.jpg', base64: smallB64, contentType: 'image/jpeg' }],
  }, clubSession), /FORBIDDEN_RESOURCE|access/);
});

test('管理员可代写任意俱乐部路径', () => {
  const items = be.validateBatchMediaPayload({
    items: [{ path: 'club-other/a.jpg', base64: smallB64, contentType: 'image/jpeg' }],
  }, adminSession);
  assert.equal(items.length, 1);
});

test('拒绝非法类型与路径穿越', () => {
  assert.throws(() => be.validateBatchMediaPayload({
    items: [{ path: `${CLUB}/a.exe`, base64: smallB64, contentType: 'application/octet-stream' }],
  }, clubSession));
  assert.throws(() => be.validateBatchMediaPayload({
    items: [{ path: `${CLUB}/../a.jpg`, base64: smallB64, contentType: 'image/jpeg' }],
  }, clubSession));
});

test('拒绝非法 base64 与超出 24 张上限', () => {
  assert.throws(() => be.validateBatchMediaPayload({
    items: [{ path: `${CLUB}/a.jpg`, base64: '@@@not-base64', contentType: 'image/jpeg' }],
  }, clubSession));
  assert.throws(() => be.validateBatchMediaPayload({
    items: Array.from({ length: 25 }, () => ({ path: `${CLUB}/a.jpg`, base64: smallB64, contentType: 'image/jpeg' })),
  }, clubSession));
});

await testAsync('后端 mapWithConcurrency 保序且并发不超上限', async () => {
  let active = 0;
  let peak = 0;
  const delays = [30, 5, 20, 1, 10, 2, 15, 3];
  const out = await be.mapWithConcurrency(delays, 3, async d => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise(r => setTimeout(r, d));
    active -= 1;
    return d * 2;
  });
  assert.deepEqual(out, delays.map(d => d * 2));
  assert.ok(peak <= 3, `峰值并发 ${peak} 超过 3`);
  assert.ok(peak >= 2, '未实际并发');
});

await testAsync('processBatchMedia 并发写 R2 并返回相对 URL', async () => {
  const keys = [];
  const env = {
    REGISTRATION_MEDIA: {
      async put(key, bytes, opts) {
        keys.push(key);
        assert.ok(bytes.byteLength > 0);
        assert.equal(opts.httpMetadata.contentType, 'image/jpeg');
      },
    },
  };
  const items = Array.from({ length: 18 }, (_, i) => ({
    path: `${CLUB}/p${i}.jpg`, base64: smallB64, contentType: 'image/jpeg',
  }));
  const results = await be.processBatchMedia(env, items, clubSession, 'req-1', new Request('https://example.com'), () => {});
  assert.equal(results.length, 18);
  assert.ok(results.every(r => r.ok && r.publicUrl.startsWith(`/api/storage/athlete-avatars/object/${CLUB}/`)));
  assert.equal(keys.length, 18);
});

await testAsync('processBatchMedia 单项失败不影响整批', async () => {
  let n = 0;
  const env = {
    REGISTRATION_MEDIA: {
      async put(key) { n += 1; if (n === 2) throw new Error('simulated R2 error'); },
    },
  };
  const items = Array.from({ length: 4 }, (_, i) => ({
    path: `${CLUB}/p${i}.jpg`, base64: smallB64, contentType: 'image/jpeg',
  }));
  const results = await be.processBatchMedia(env, items, clubSession, 'req-2', new Request('https://example.com'), () => {});
  assert.equal(results.filter(r => r.ok).length, 3);
  assert.equal(results.filter(r => !r.ok).length, 1);
});

test('前端 buildPhotoTasks 为每行生成 2 个任务', () => {
  const rows = [
    { rowIndex: 1, name: '张三', avatarDataUrl: 'data:a', idCardDataUrl: 'data:b' },
    { rowIndex: 2, name: '李四', avatarDataUrl: 'data:c', idCardDataUrl: undefined },
  ];
  const tasks = fe.buildPhotoTasks(rows);
  assert.equal(tasks.length, 3);
  assert.deepEqual(tasks.map(t => t.key), ['1:avatar', '1:idcard', '2:avatar']);
});

test('前端 buildObjectPath 区分免冠与身份证目录且归属段正确', () => {
  const base = { rowIndex: 3, kind: 'avatar', dataUrl: 'x', name: '张三' };
  const avatar = fe.buildObjectPath(CLUB, base, 'jpg');
  const idcard = fe.buildObjectPath(CLUB, { ...base, kind: 'idcard' }, 'png');
  assert.ok(avatar.startsWith(`${CLUB}/`));
  assert.ok(idcard.startsWith(`idcard/${CLUB}/`));
  assert.equal(be.storageOwnerSegment(idcard), CLUB);
});

await testAsync('前端 mapWithConcurrency 保序且并发不超上限', async () => {
  let active = 0;
  let peak = 0;
  const out = await fe.mapWithConcurrency([5, 1, 3, 2], 2, async v => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise(r => setTimeout(r, v));
    active -= 1;
    return v + 10;
  });
  assert.deepEqual(out, [15, 11, 13, 12]);
  assert.ok(peak <= 2);
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
