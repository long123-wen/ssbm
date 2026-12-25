/**
 * 批量导入前置校验 + Excel 统一样式回归测试
 * 覆盖：照片必填、身份证重复、多错误展示、幂等校验、样式真正写入 xlsx
 */
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundlePath = path.join(root, '.tmp/test-batch-import-bundle.mjs');
const excelBundlePath = path.join(root, '.tmp/test-excel-export-bundle.mjs');

const commonBuild = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  external: ['xlsx', 'exceljs'],
};
await build({ ...commonBuild, entryPoints: [path.join(root, 'src/lib/athleteBatchImport.ts')], outfile: bundlePath });
await build({ ...commonBuild, entryPoints: [path.join(root, 'src/lib/excelExport.ts')], outfile: excelBundlePath });
const mod = await import('file://' + bundlePath.replace(/\\/g, '/') + '?t=' + Date.now());
const excelMod = await import('file://' + excelBundlePath.replace(/\\/g, '/') + '?t=' + Date.now());
const { validateBatchImportRows, buildTemplateWorkbook } = mod;
const { buildStyledExcelBuffer } = excelMod;

function makeIdCard(prefix17) {
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const map = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
  let sum = 0;
  for (let i = 0; i < 17; i += 1) sum += Number(prefix17[i]) * weights[i];
  return prefix17 + map[sum % 11];
}
const ID_A = makeIdCard('37140220150601123');
const ID_B = makeIdCard('37140220160315234');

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

function row(overrides = {}) {
  return {
    rowIndex: 1,
    name: '张三',
    gender: 'male',
    birthDate: '2015-06-01',
    idCard: ID_A,
    avatarDataUrl: 'data:image/jpeg;base64,/9j/avatar',
    idCardDataUrl: 'data:image/jpeg;base64,/9j/idcard',
    errors: [],
    ...overrides,
  };
}

console.log('批量导入前置校验 + Excel 样式:');

test('完整行校验通过', () => {
  const [r] = validateBatchImportRows([row()]);
  assert.equal(r.errors.length, 0);
});

test('缺免冠照标红', () => {
  const [r] = validateBatchImportRows([row({ avatarDataUrl: undefined })]);
  assert.ok(r.errors.includes('缺少免冠照片（必填）'));
});

test('缺身份证照标红', () => {
  const [r] = validateBatchImportRows([row({ idCardDataUrl: undefined })]);
  assert.ok(r.errors.includes('缺少身份证照片（必填）'));
});

test('两张照片同时缺失展示两条错误', () => {
  const [r] = validateBatchImportRows([row({ avatarDataUrl: undefined, idCardDataUrl: undefined })]);
  assert.equal(r.errors.filter(e => e.includes('必填')).length, 2);
});

test('同批次身份证重复时两行均标红', () => {
  const [r1, r2] = validateBatchImportRows([row({ rowIndex: 1 }), row({ rowIndex: 2, name: '张三2' })]);
  assert.ok(r1.errors.includes('身份证号在本表中重复'));
  assert.ok(r2.errors.includes('身份证号在本表中重复'));
});

test('不同身份证不误判重复', () => {
  const res = validateBatchImportRows([row({ rowIndex: 1 }), row({ rowIndex: 2, idCard: ID_B, name: '李四' })]);
  assert.ok(res.every(r => r.errors.length === 0));
});

test('身份证大小写不敏感去重', () => {
  const res = validateBatchImportRows([row({ rowIndex: 1 }), row({ rowIndex: 2, idCard: ID_A.toLowerCase(), name: '张三2' })]);
  assert.ok(res.every(r => r.errors.includes('身份证号在本表中重复')));
});

test('重复调用校验不叠加重复错误', () => {
  const once = validateBatchImportRows([row({ avatarDataUrl: undefined })]);
  const twice = validateBatchImportRows(once);
  assert.equal(twice[0].errors.length, 1);
});

test('多错误同时保留（缺姓名 + 缺两张照片）', () => {
  const [r] = validateBatchImportRows([row({ name: '', avatarDataUrl: undefined, idCardDataUrl: undefined })]);
  assert.ok(r.errors.includes('缺少姓名'));
  assert.ok(r.errors.filter(e => e.includes('必填')).length === 2);
});

await testAsync('统一样式 Excel 真正写入居中与文本格式', async () => {
  const buffer = await buildStyledExcelBuffer({
    sheetName: '测试',
    fileName: 't.xlsx',
    columns: [{ header: '姓名', width: 12 }, { header: '身份证号', width: 22 }],
    rows: [['张三', ID_A]],
  });
  const xlsxPath = path.join(root, '.tmp/test-styled-export.xlsx');
  writeFileSync(xlsxPath, Buffer.from(buffer));
  const py = spawnSync('python', ['-c', `
import zipfile, re
z = zipfile.ZipFile(r'${xlsxPath.replace(/\\/g, '/')}')
styles = z.read('xl/styles.xml').decode('utf-8')
sheet = z.read('xl/worksheets/sheet1.xml').decode('utf-8')
print('CENTER', 'horizontal="center"' in styles)
print('TEXT_FMT', 'formatCode="@"' in styles or 'numFmtId="49"' in styles)
print('CELL_STYLE', bool(re.search(r'<c [^>]* s="[1-9]', sheet)))
`], { encoding: 'utf8' });
  assert.equal(py.status, 0, py.stderr);
  assert.ok(py.stdout.includes('CENTER True'), '未写入居中样式');
  assert.ok(py.stdout.includes('TEXT_FMT True'), '未写入文本格式 @');
  assert.ok(py.stdout.includes('CELL_STYLE True'), '单元格未引用样式');
});

await testAsync('模板生成包含文本格式身份证列', async () => {
  const blob = await buildTemplateWorkbook();
  assert.ok(blob.size > 1000, '模板文件过小');
  const buf = await blob.arrayBuffer();
  const xlsxPath = path.join(root, '.tmp/test-template-export.xlsx');
  writeFileSync(xlsxPath, Buffer.from(buf));
  const py = spawnSync('python', ['-c', `
import zipfile
z = zipfile.ZipFile(r'${xlsxPath.replace(/\\/g, '/')}')
styles = z.read('xl/styles.xml').decode('utf-8')
sheet = z.read('xl/worksheets/sheet1.xml').decode('utf-8')
shared = z.read('xl/sharedStrings.xml').decode('utf-8') if 'xl/sharedStrings.xml' in z.namelist() else ''
print('TEXT_FMT', 'formatCode="@"' in styles or 'numFmtId="49"' in styles)
print('HAS_HEADER', '身份证号' in sheet or '身份证号' in shared)
`], { encoding: 'utf8' });
  assert.equal(py.status, 0, py.stderr);
  assert.ok(py.stdout.includes('TEXT_FMT True'));
  assert.ok(py.stdout.includes('HAS_HEADER True'));
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
