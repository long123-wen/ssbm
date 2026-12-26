/**
 * 个人报名通道开关「首屏不闪现」回归测试
 * 1) 配置读取失败不得伪装成开启
 * 2) 登录页未确认开启前初始状态必须为 false，失败兜底也为 false
 * 3) 管理端读取失败需禁用开关并提示，不得展示误导性的默认状态
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundlePath = path.join(root, '.tmp/test-individual-channel-config-bundle.mjs');

const stub = `
export function apiWorkflow() {
  return Promise.resolve(globalThis.__individualConfigResult);
}
`;

await build({
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: bundlePath,
  entryPoints: [path.join(root, 'src/lib/individualRegistration.ts')],
  plugins: [{
    name: 'stub-supabase',
    setup(b) {
      b.onResolve({ filter: /^@\/lib\/supabase$/ }, () => ({ path: 'stub-supabase', namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: stub, loader: 'js' }));
    },
  }],
});
const client = await import('file://' + bundlePath.replace(/\\/g, '/') + '?t=' + Date.now());
const loginSrc = readFileSync(path.join(root, 'src/sections/club/ClubLogin.tsx'), 'utf8');
const adminSrc = readFileSync(path.join(root, 'src/sections/admin/AdminIndividualChannel.tsx'), 'utf8');
const clientSrc = readFileSync(path.join(root, 'src/lib/individualRegistration.ts'), 'utf8');

let passed = 0;
let failed = 0;
async function testAsync(name, fn) {
  try {
    await fn();
    console.log('  ✓', name);
    passed += 1;
  } catch (err) {
    console.error('  ✗', name, '->', err.message);
    failed += 1;
  }
}

console.log('个人报名通道首屏不闪现:');

await testAsync('服务端返回 enabled=true 时读取为开启', async () => {
  globalThis.__individualConfigResult = { data: { enabled: true }, error: null };
  assert.equal(await client.getIndividualChannelEnabled(), true);
});

await testAsync('服务端返回 enabled=false 时读取为关闭', async () => {
  globalThis.__individualConfigResult = { data: { enabled: false }, error: null };
  assert.equal(await client.getIndividualChannelEnabled(), false);
});

await testAsync('配置读取失败时抛出错误而不伪装成开启', async () => {
  globalThis.__individualConfigResult = { data: null, error: new Error('network timeout') };
  await assert.rejects(() => client.getIndividualChannelEnabled(), /network timeout/);
});

await testAsync('登录页首屏与失败兜底均为关闭（不闪现入口）', () => {
  assert.match(loginSrc, /useState\(false\)/, 'individualEnabled 初始值必须为 false');
  assert.doesNotMatch(loginSrc, /useState\(true\)/, '不得默认开启个人入口');
  assert.match(loginSrc, /catch\(\(\) => setIndividualEnabled\(false\)\)/, '读取失败兜底必须为 false');
  assert.match(loginSrc, /\{individualEnabled && \(/, '仅在确认为开启时渲染入口');
});

await testAsync('管理端读取失败时禁用开关并提示错误', () => {
  assert.match(adminSrc, /setLoadError\(true\)/, '需记录读取失败');
  assert.match(adminSrc, /disabled=\{loading \|\| saving \|\| loadError\}/, '失败时禁用开关');
  assert.match(adminSrc, /variant: 'error'/, '失败时展示错误提示');
});

await testAsync('前端配置读取不再有 fail-open 返回 true 的分支', () => {
  assert.doesNotMatch(clientSrc, /if \(error\) return true/, '不得在读取失败时返回 true');
  assert.match(clientSrc, /data\.enabled === true/, '仅严格等于 true 才视为开启');
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
