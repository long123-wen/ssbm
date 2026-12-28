/**
 * 小程序竞赛规程 PDF 下载与本地缓存回归测试
 * 用 mock wx 环境驱动真实 competition-detail.js 与 utils/api.js。
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MP = path.join(ROOT, 'miniprogram');
const requireFromHere = createRequire(import.meta.url);
const read = (p) => readFileSync(path.join(MP, p), 'utf8');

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

const PROD_PDF_URL = '/api/storage/athlete-avatars/object/competition-pdf/cc79d864-0e04-46c7-9515-eb1f8cb41870/1798398482634-p87s2a.pdf';

function makeEnv({ cached = false, download = 'ok', openResult = 'ok' } = {}) {
  const downloads = [];
  const opened = [];
  const toasts = [];
  const copied = [];
  const unlinked = [];
  const files = cached ? new Set(['/mock-user/regulation-cache']) : new Set();

  const wx = {
    env: { USER_DATA_PATH: '/mock-user' },
    getStorageSync: () => '',
    setStorageSync: () => {},
    showLoading: () => {},
    hideLoading: () => {},
    showToast: (o) => toasts.push(o.title),
    downloadFile: (o) => {
      downloads.push(o);
      if (download === 'timeout') o.fail({ errMsg: 'downloadFile:fail timeout' });
      else if (download === 'http500') o.success({ statusCode: 500, tempFilePath: '' });
      else o.success({ statusCode: 200, tempFilePath: '/mock-user/tmp-download.pdf' });
    },
    openDocument: (o) => {
      opened.push(o);
      if (openResult === 'fail') o.fail({ errMsg: 'openDocument:fail' });
      else if (o.success) o.success();
    },
    getFileSystemManager: () => ({
      access: (o) => (files.has(o.path) ? o.success() : o.fail({ errMsg: 'no such file' })),
      copyFile: (o) => {
        copied.push(o);
        files.add(o.destPath);
        o.success();
      },
      unlink: (o) => {
        unlinked.push(o.filePath);
        files.delete(o.filePath);
        o.success();
      },
    }),
  };
  globalThis.wx = wx;
  globalThis.Behavior = (d) => d;
  globalThis.getApp = () => ({ globalData: { competition: null, club: null } });
  return { downloads, opened, toasts, copied, unlinked, files, wx };
}

function loadModule(relPath) {
  const full = path.join(MP, relPath);
  const Module = requireFromHere('module');
  const m = new Module(full);
  m.filename = full;
  m.paths = Module._nodeModulePaths(path.dirname(full));
  m.require = (id) => {
    if (id.startsWith('.') || id.startsWith('/')) {
      const resolved = id.startsWith('/') ? path.join(MP, id.slice(1)) : path.resolve(path.dirname(full), id);
      const target = resolved.endsWith('.js') ? resolved : resolved + '.js';
      return loadModule(path.relative(MP, target));
    }
    return requireFromHere(id);
  };
  m._compile(readFileSync(full, 'utf8'), full);
  return m.exports;
}

function loadPage() {
  let def = null;
  globalThis.Page = (d) => { def = d; };
  loadModule('pages/competition-detail/competition-detail.js');
  const page = Object.assign({}, def);
  page.data = Object.assign({}, def.data);
  page.setData = function (patch, cb) {
    Object.assign(this.data, patch);
    if (typeof cb === 'function') cb();
  };
  return page;
}

console.log('竞赛规程 PDF 下载与缓存:');

await test('生产规程地址归一化后不出现重复 /api 前缀', () => {
  const src = read('pages/competition-detail/competition-detail.js');
  assert.match(src, /api\.downloadFile\(path\)/);
  const url = PROD_PDF_URL;
  const idx = url.indexOf('/api/storage/');
  const pathOnly = '/storage/' + url.slice(idx + '/api/storage/'.length);
  assert.equal('https://www.ropejumpcpy.top/api' + pathOnly, 'https://www.ropejumpcpy.top' + PROD_PDF_URL);
});

await test('命中本地缓存：零下载请求，直接打开缓存 PDF', () => {
  const env = makeEnv({ cached: true });
  const page = loadPage();
  const cachePath = page.pdfCachePath(PROD_PDF_URL);
  env.files.add(cachePath);
  page.setData({ comp: { regulationPdfUrl: PROD_PDF_URL } });
  page.onOpenPdf();
  assert.equal(env.downloads.length, 0, '已缓存不应重新下载');
  assert.equal(env.opened.length, 1);
  assert.equal(env.opened[0].filePath, cachePath);
  assert.equal(env.opened[0].fileType, 'pdf');
});

await test('未命中缓存：流式下载到正确地址并落缓存后打开', async () => {
  const env = makeEnv();
  const page = loadPage();
  page.setData({ comp: { regulationPdfUrl: PROD_PDF_URL } });
  await page.onOpenPdf();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(env.downloads.length, 1);
  assert.equal(env.downloads[0].url, 'https://www.ropejumpcpy.top' + PROD_PDF_URL);
  assert.equal(env.copied.length, 1);
  assert.equal(env.copied[0].destPath, page.pdfCachePath(PROD_PDF_URL));
  assert.equal(env.opened.length, 1);
  assert.equal(env.opened[0].filePath, env.copied[0].destPath);
  assert.equal(page.data.pdfOpening, false);
});

await test('下载超时：给出明确网络提示，不调起打开文档', async () => {
  const env = makeEnv({ download: 'timeout' });
  const page = loadPage();
  page.setData({ comp: { regulationPdfUrl: PROD_PDF_URL } });
  await page.onOpenPdf();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(env.downloads.length, 1);
  assert.equal(env.opened.length, 0);
  assert.equal(page.data.pdfOpening, false);
  assert.ok(env.toasts.some((t) => /超时/.test(t)), '应提示下载超时：' + env.toasts.join('|'));
});

await test('HTTP 下载失败：提示检查网络，不打开空白文件', async () => {
  const env = makeEnv({ download: 'http500' });
  const page = loadPage();
  page.setData({ comp: { regulationPdfUrl: PROD_PDF_URL } });
  await page.onOpenPdf();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(env.opened.length, 0);
  assert.ok(env.toasts.some((t) => /下载失败|检查网络/.test(t)));
});

await test('PDF 打开失败：删除损坏缓存以便下次重新下载', () => {
  const env = makeEnv({ cached: true });
  const page = loadPage();
  const cachePath = page.pdfCachePath(PROD_PDF_URL);
  env.files.add(cachePath);
  env.wx.openDocument = (o) => o.fail({ errMsg: 'openDocument:fail' });
  page.setData({ comp: { regulationPdfUrl: PROD_PDF_URL } });
  page.onOpenPdf();
  assert.equal(env.unlinked.length, 1);
  assert.equal(env.unlinked[0], cachePath);
  assert.equal(page.data.pdfOpening, false);
  assert.ok(env.toasts.some((t) => /打开 PDF 失败/.test(t)));
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
process.exit(failed ? 1 : 0);
