/**
 * 回归测试：小程序新增运动员的照片上传 key 必须与后端 R2 key 完全一致。
 *
 * 事故背景：小程序队伍页旧代码把对象 key 拼成 `athlete-avatars/<clubId>/...`，
 * 但后端 storage 路由的 key 固定是 `athlete-avatars/<path>`（path 为 URL object 段之后的内容），
 * 上传时 uploadImage 又把前缀剥掉，结果 R2 实际写了 `athlete-avatars/<clubId>/...`，
 * 入库地址却是 `/api/storage/athlete-avatars/object/athlete-avatars/<clubId>/...` → 网页端 404 图片打不开。
 *
 * 覆盖：
 *  1) miniprogram/pages/team/team.js 生成正确的对象 key 与相对入库地址
 *  2) 读取层（web normalizeMediaUrl / 后端 parseAthleteAvatarKey）可自愈历史重复前缀地址
 *  3) 写入 key 与后端解析 key 一致（上传 → 入库 → 展示/删除 全链路闭环）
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

async function loadTs(entry, outName) {
  const outfile = join(tmpdir(), `photo-path-${outName}-${process.pid}.mjs`);
  await esbuild({
    entryPoints: [entry],
    bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'silent',
    define: { 'import.meta.env': '{}' },
  });
  return import(`file://${outfile.replace(/\\/g, '/')}`);
}

const teamJs = readFileSync('miniprogram/pages/team/team.js', 'utf8');
const apiJs = readFileSync('miniprogram/utils/api.js', 'utf8');
const media = await loadTs('src/lib/mediaUrl.ts', 'media');
const r2 = await loadTs('functions/_shared/r2.ts', 'r2');

console.log('\n[1] 小程序队伍页照片 key 与入库地址');
{
  check('不再在 key 前多拼 athlete-avatars/ 前缀', !/['"]athlete-avatars\/['"]\s*\+\s*club\.id/.test(teamJs) && !/path\s*=\s*'athlete-avatars\//.test(teamJs));
  check('头像 key 以 <clubId>/ 开头', /const path = club\.id \+ '\/' \+ Date\.now\(\) \+ '-' \+ randSuffix\(\) \+ extOf\(this\.data\.avatarTempPath\)/.test(teamJs));
  check('证件照 key 以 idcard/<clubId>/ 开头', /const path = 'idcard\/' \+ club\.id \+ '\/' \+ Date\.now\(\) \+ '-' \+ randSuffix\(\) \+ extOf\(this\.data\.idCardTempPath\)/.test(teamJs));
  check('入库地址为相对路径常量 OBJECT_BASE 拼接', /const OBJECT_BASE = '\/api\/storage\/athlete-avatars\/object\/'/.test(teamJs)
    && /payload\.avatar_url = OBJECT_BASE \+ path/.test(teamJs)
    && /payload\.id_card_photo = OBJECT_BASE \+ path/.test(teamJs));
  check('入库地址不再写死域名', !/payload\.(avatar_url|id_card_photo)\s*=\s*canonicalBase/.test(teamJs) && !/canonicalBase/.test(teamJs));
  check('上传函数仍会剥离可能的前缀后发起 PUT', /replace\(\/\^athlete-avatars\\\/object\\\/\/, ''\)\.replace\(\/\^athlete-avatars\\\/\/, ''\)/.test(apiJs));
}

console.log('\n[2] 全链路 key 一致性（上传 → 入库 → 解析）');
{
  const clubId = 'da1e240f-bd71-4aff-9cf6-bd41a7ec3170';
  const file = '1798379378385-63h5eq.jpg';
  const idFile = '1798379378390-lipp2g.jpg';
  // 小程序：上传路径（uploadImage 归一化后）与入库地址
  const uploadAvatarPath = `${clubId}/${file}`.replace(/^\/+/, '').replace(/^athlete-avatars\/object\//, '').replace(/^athlete-avatars\//, '');
  const uploadIdcardPath = `idcard/${clubId}/${idFile}`.replace(/^\/+/, '').replace(/^athlete-avatars\/object\//, '').replace(/^athlete-avatars\//, '');
  const storedAvatar = `/api/storage/athlete-avatars/object/${uploadAvatarPath}`;
  const storedIdcard = `/api/storage/athlete-avatars/object/${uploadIdcardPath}`;
  // 后端 storage 路由：key = bucket + '/' + 对象路径；r2.ts 解析用于删除
  const backendKeyFor = (pathOnly) => `athlete-avatars/${pathOnly}`;
  check('头像上传 key 与后端解析 key 一致',
    backendKeyFor(uploadAvatarPath) === r2.parseAthleteAvatarKey(storedAvatar)
    && r2.parseAthleteAvatarKey(storedAvatar) === `athlete-avatars/${clubId}/${file}`,
    r2.parseAthleteAvatarKey(storedAvatar));
  check('证件照上传 key 与后端解析 key 一致',
    backendKeyFor(uploadIdcardPath) === r2.parseAthleteAvatarKey(storedIdcard)
    && r2.parseAthleteAvatarKey(storedIdcard) === `athlete-avatars/idcard/${clubId}/${idFile}`,
    r2.parseAthleteAvatarKey(storedIdcard));
  check('入库地址不包含重复桶名前缀', !storedAvatar.includes('/object/athlete-avatars/') && !storedIdcard.includes('/object/athlete-avatars/'));
  check('入库地址不带域名', storedAvatar.startsWith('/api/storage/') && storedIdcard.startsWith('/api/storage/'));
}

console.log('\n[3] 读取层自愈历史重复前缀地址');
{
  const brokenAbs = 'https://www.ropejumpcpy.top/api/storage/athlete-avatars/object/athlete-avatars/da1e240f-bd71-4aff-9cf6-bd41a7ec3170/1798379378385-63h5eq.jpg';
  const fixed = '/api/storage/athlete-avatars/object/da1e240f-bd71-4aff-9cf6-bd41a7ec3170/1798379378385-63h5eq.jpg';
  check('web normalizeMediaUrl 收口重复前缀（绝对 URL）', media.normalizeMediaUrl(brokenAbs) === fixed, media.normalizeMediaUrl(brokenAbs));
  check('web normalizeMediaUrl 收口重复前缀（相对路径）', media.normalizeMediaUrl(fixed.replace('/object/', '/object/athlete-avatars/')) === fixed);
  const brokenIdcard = 'https://www.ropejumpcpy.top/api/storage/athlete-avatars/object/athlete-avatars/idcard/da1e240f-bd71-4aff-9cf6-bd41a7ec3170/1798379378390-lipp2g.jpg';
  const fixedIdcard = '/api/storage/athlete-avatars/object/idcard/da1e240f-bd71-4aff-9cf6-bd41a7ec3170/1798379378390-lipp2g.jpg';
  check('web normalizeMediaUrl 收口证件照重复前缀', media.normalizeMediaUrl(brokenIdcard) === fixedIdcard);
  check('extractStorageObjectPath 还原真实对象 key',
    media.extractStorageObjectPath(brokenAbs) === 'da1e240f-bd71-4aff-9cf6-bd41a7ec3170/1798379378385-63h5eq.jpg');
  check('正常地址归一化行为不变',
    media.normalizeMediaUrl('https://www.dztsbmxt.top/api/storage/athlete-avatars/object/club-a/av1.jpg') === '/api/storage/athlete-avatars/object/club-a/av1.jpg');
  check('后端 parseAthleteAvatarKey 收口重复前缀（头像）', r2.parseAthleteAvatarKey(brokenAbs) === 'athlete-avatars/da1e240f-bd71-4aff-9cf6-bd41a7ec3170/1798379378385-63h5eq.jpg');
  check('后端 parseAthleteAvatarKey 收口重复前缀（证件照）', r2.parseAthleteAvatarKey(brokenIdcard) === 'athlete-avatars/idcard/da1e240f-bd71-4aff-9cf6-bd41a7ec3170/1798379378390-lipp2g.jpg');
  check('其它对象（赛事 LOGO）不受影响',
    r2.parseAthleteAvatarKey('/api/storage/athlete-avatars/object/competition-logo/abc.png') === 'athlete-avatars/competition-logo/abc.png');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
