/**
 * 回归测试：运动员免冠照 + 身份证照必填（服务端权威校验）
 *
 * 背景：必填规则原先只写在网页端「单个新增运动员」表单，Excel 批量导入、小程序、
 * 直接调用 /api/data/athletes/query 等路径都能绕过，导致「山东华宇工学院」队
 * 15 名运动员两张照片全空仍成功入库。本测试直接调用 executeDataQuery 验证：
 *  1) club 新增缺任一照片 → 400 PHOTO_REQUIRED
 *  2) club 新增两张照片齐全（相对路径或绝对 URL）→ 成功
 *  3) club 更新将照片置空 → 400 PHOTO_REQUIRED
 *  4) club 更新历史无照片运动员（即使只改姓名）→ 400 PHOTO_REQUIRED
 *  5) club 更新照片齐全运动员的姓名 → 成功
 *  6) admin 更新历史无照片运动员 → 成功（保留管理端维护能力）
 */
import { build as esbuild } from 'esbuild';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const ROOT = process.cwd();
let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const outfile = join(tmpdir(), `photo-required-${process.pid}.mjs`);
await esbuild({
  entryPoints: ['functions/_shared/db.ts'],
  bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'silent',
});
const { executeDataQuery, isAthletePhotoUrl } = await import(`file://${outfile.replace(/\\/g, '/')}`);

const AVATAR = '/api/storage/athlete-avatars/object/club-a/av.jpg';
const IDCARD = '/api/storage/athlete-avatars/object/idcard/club-a/id.jpg';
const AVATAR_ABS = 'https://www.dztsbmxt.top/api/storage/athlete-avatars/object/club-a/av2.jpg';
const IDCARD_ABS = 'https://www.dztsbmxt.top/api/storage/athlete-avatars/object/idcard/club-a/id2.jpg';

/** 极简内存 D1：仅支持 athletes 的 INSERT / UPDATE / SELECT 以便离线确定性验证 */
function makeEnv(initialRows = []) {
  const rows = new Map(initialRows.map(r => [r.id, { ...r }]));
  const match = (row, where) => {
    if (!where) return true;
    if (where === 'id = ?') return true; // 测试只操作单条
    return false;
  };
  const db = {
    prepare(sql) {
      const bind = (...args) => ({
        async all() {
          const setMatch = /^UPDATE athletes SET (.+?) WHERE /.exec(sql);
          const setCols = setMatch ? setMatch[1].split(',').map(part => part.trim().split('=')[0].trim()) : [];
          const wherePart = /WHERE (.+?)(?: RETURNING| ORDER| LIMIT|$)/.exec(sql)?.[1] || '';
          const whereCols = [...wherePart.matchAll(/(\w+)\s*=\s*\?/g)].map(m => m[1]);
          const list = [...rows.values()].filter(r => whereCols.every((col, i) => r[col] === args[setCols.length + i]));
          for (const row of list) {
            setCols.forEach((col, i) => { row[col] = args[i]; });
          }
          return { results: list.map(r => ({ ...r })) };
        },
        async first() {
          const res = await this.all();
          return res.results[0] || null;
        },
        async run() { return { success: true }; },
      });
      return { bind, async all() { return bind().all(); }, async first() { return bind().first(); } };
    },
    batch(statements) {
      return Promise.all(statements.map(async s => {
        const sql = s._sql || '';
        const args = s._args || [];
        const colsMatch = /INSERT INTO athletes \(([^)]+)\) VALUES/.exec(sql);
        if (colsMatch) {
          const cols = colsMatch[1].split(',').map(c => c.trim());
          const row = {};
          cols.forEach((c, i) => { row[c] = args[i]; });
          rows.set(row.id, row);
          return { results: [{ ...row }] };
        }
        return { results: [] };
      }));
    },
  };
  // 记录 prepare 的 SQL 与 bind 参数，供 batch 回放
  const origPrepare = db.prepare;
  db.prepare = (sql) => {
    const stmt = origPrepare(sql);
    const origBind = stmt.bind;
    stmt.bind = (...args) => {
      const bound = origBind(...args);
      bound._sql = sql;
      bound._args = args;
      return bound;
    };
    return stmt;
  };
  return { env: { REGISTRATION_DB: db }, rows };
}

const clubSession = { role: 'club', userId: 'club-a' };
const adminSession = { role: 'admin', userId: 'admin-1' };
const call = (env, action, payload, filters, session) =>
  executeDataQuery(env, 'athletes', { action, payload, filters: filters || [] }, session);

console.log('\n[1] isAthletePhotoUrl 形态校验');
{
  check('相对路径有效', isAthletePhotoUrl(AVATAR));
  check('绝对 URL 有效', isAthletePhotoUrl(IDCARD_ABS));
  check('空字符串无效', !isAthletePhotoUrl(''));
  check('null 无效', !isAthletePhotoUrl(null));
  check('第三方 URL 无效', !isAthletePhotoUrl('https://example.com/a.jpg'));
  check('base64 无效', !isAthletePhotoUrl('data:image/jpeg;base64,AAAA'));
}

console.log('\n[2] club 新增运动员照片必填');
{
  const { env } = makeEnv();
  const base = { name: '张三', gender: 'male', birth_date: '2018-01-01', id_card: '371402201801010011' };
  for (const [label, payload] of [
    ['两张照片都为空', base],
    ['缺免冠照', { ...base, id_card_photo: IDCARD }],
    ['缺身份证照', { ...base, avatar_url: AVATAR }],
    ['照片为第三方链接', { ...base, avatar_url: 'https://example.com/a.jpg', id_card_photo: IDCARD }],
  ]) {
    let code = '';
    try { await call(env, 'insert', payload, [], clubSession); } catch (e) { code = e.code || ''; }
    check(`${label} → 拒绝 PHOTO_REQUIRED`, code === 'PHOTO_REQUIRED', code || '未拒绝');
  }
  const ok1 = await call(env, 'insert', { ...base, avatar_url: AVATAR, id_card_photo: IDCARD }, [], clubSession);
  check('相对路径两照齐全 → 入库成功', Array.isArray(ok1.data) && ok1.data.length === 1);
  const ok2 = await call(env, 'insert', { ...base, id_card: '371402201801010022', avatar_url: AVATAR_ABS, id_card_photo: IDCARD_ABS }, [], clubSession);
  check('绝对 URL 两照齐全 → 入库成功', Array.isArray(ok2.data) && ok2.data.length === 1);
}

console.log('\n[3] club 更新运动员不得清空照片或保留历史空照');
{
  const { env, rows } = makeEnv([
    { id: 'full-1', club_id: 'club-a', name: '完整照', avatar_url: AVATAR, id_card_photo: IDCARD },
    { id: 'empty-1', club_id: 'club-a', name: '历史无照', avatar_url: null, id_card_photo: null },
  ]);
  const f = (id) => [{ op: 'eq', column: 'id', value: id }];
  let code = '';
  try { await call(env, 'update', { avatar_url: null }, f('full-1'), clubSession); } catch (e) { code = e.code || ''; }
  check('清空免冠照 → 拒绝 PHOTO_REQUIRED', code === 'PHOTO_REQUIRED', code || '未拒绝');

  code = '';
  try { await call(env, 'update', { id_card_photo: '' }, f('full-1'), clubSession); } catch (e) { code = e.code || ''; }
  check('清空身份证照 → 拒绝 PHOTO_REQUIRED', code === 'PHOTO_REQUIRED', code || '未拒绝');

  code = '';
  try { await call(env, 'update', { name: '改名' }, f('empty-1'), clubSession); } catch (e) { code = e.code || ''; }
  check('历史无照仅改姓名 → 拒绝 PHOTO_REQUIRED', code === 'PHOTO_REQUIRED', code || '未拒绝');

  const r = await call(env, 'update', { name: '新名字' }, f('full-1'), clubSession);
  check('照片齐全仅改姓名 → 成功', Array.isArray(r.data) && r.data[0]?.name === '新名字');
  check('照片字段保持不变', rows.get('full-1').avatar_url === AVATAR && rows.get('full-1').id_card_photo === IDCARD);

  const adminFix = await call(env, 'update', { name: '管理员维护' }, f('empty-1'), adminSession);
  check('管理员维护历史无照记录 → 不被阻塞', Array.isArray(adminFix.data) && adminFix.data[0]?.name === '管理员维护');
}

console.log('\n[4] 批量导入 / 小程序 / 继承入口已接入必填约束');
{
  const batch = readFileSync(join(ROOT, 'src/sections/club/ClubAthleteBatchDialog.tsx'), 'utf8');
  const batchLib = readFileSync(join(ROOT, 'src/lib/athleteBatchImport.ts'), 'utf8');
  check('批量导入预览缺照标红', batch.includes('validateBatchImportRows') && batchLib.includes('缺少免冠照片（必填）') && batchLib.includes('缺少身份证照片（必填）'));
  check('批量导入上传前拦截缺照', batch.includes('缺少${!r.avatarDataUrl ? \'免冠照片\' : \'身份证照片\'}，无法导入'));
  const mp = readFileSync(join(ROOT, 'miniprogram/pages/team/team.js'), 'utf8');
  check('小程序新增/编辑校验两张照片', mp.includes('请上传免冠照片（必填）') && mp.includes('请上传身份证照片（必填）'));
  const wf = readFileSync(join(ROOT, 'functions/_shared/workflows.ts'), 'utf8');
  check('跨赛事继承跳过无照片历史记录', wf.includes('skippedNoPhoto') && wf.includes('isAthletePhotoUrl(row.avatar_url)'));
  const dict = readFileSync(join(ROOT, 'src/lib/errorMessages.ts'), 'utf8');
  check('错误码字典补充 PHOTO_REQUIRED', dict.includes("PHOTO_REQUIRED: '运动员免冠照片和身份证照片均为必填"));
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
