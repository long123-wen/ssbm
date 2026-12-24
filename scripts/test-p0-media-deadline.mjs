/**
 * P0 回归测试：媒体 URL 去域名硬编码 + 赛事状态与截止时间口径对齐
 *
 * 覆盖：
 *  1) src/lib/mediaUrl.ts 归一化存量绝对 URL、提取相对路径对象 key
 *  2) functions/_shared/r2.ts 兼容相对路径与绝对 URL 的 R2 key 解析
 *  3) functions/_shared/wpsImageProxy.ts 不再把 www.dztsbmxt.top 写进数据库
 *  4) src/lib/deadline.ts 展示状态按截止时间判定（截止后未过比赛日 → closed 已截止；
 *     超过比赛结束日 → completed 已结束）
 *  5) miniprogram/utils/deadline.js 与 Web 端口径一致
 */
import { build as esbuild } from 'esbuild';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);
let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function loadTs(entry, outName, extra = {}) {
  const outfile = join(tmpdir(), `p0-${outName}-${process.pid}.mjs`);
  await esbuild({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile,
    logLevel: 'silent',
    define: { 'import.meta.env': '{}' },
    ...extra,
  });
  return import(`file://${outfile.replace(/\\/g, '/')}`);
}

const media = await loadTs('src/lib/mediaUrl.ts', 'media');
const deadline = await loadTs('src/lib/deadline.ts', 'deadline');
const r2 = await loadTs('functions/_shared/r2.ts', 'r2');

console.log('\n[1] normalizeMediaUrl / storagePublicUrl / extractStorageObjectPath');
{
  const absolute = 'https://www.dztsbmxt.top/api/storage/athlete-avatars/object/club-a/av1.jpg';
  const relative = '/api/storage/athlete-avatars/object/club-a/av1.jpg';
  check('存量绝对 URL 归一化为相对路径', media.normalizeMediaUrl(absolute) === relative,
    media.normalizeMediaUrl(absolute));
  check('已是相对路径保持不变', media.normalizeMediaUrl(relative) === relative);
  check('其它域名下的同样对象路径也归一化',
    media.normalizeMediaUrl('https://rope-jump-registration.pages.dev/api/storage/athlete-avatars/object/idcard/club-a/id1.jpg')
      === '/api/storage/athlete-avatars/object/idcard/club-a/id1.jpg');
  check('data: URI 原样保留', media.normalizeMediaUrl('data:image/png;base64,AAAA') === 'data:image/png;base64,AAAA');
  check('空值安全', media.normalizeMediaUrl(null) === undefined && media.normalizeMediaUrl('') === undefined);
  check('storagePublicUrl 输出相对路径',
    media.storagePublicUrl('club-a/中文 名.jpg') === '/api/storage/athlete-avatars/object/club-a/%E4%B8%AD%E6%96%87%20%E5%90%8D.jpg',
    media.storagePublicUrl('club-a/中文 名.jpg'));
  check('extractStorageObjectPath 兼容绝对路径',
    media.extractStorageObjectPath(absolute) === 'club-a/av1.jpg');
  check('extractStorageObjectPath 兼容相对路径',
    media.extractStorageObjectPath(relative) === 'club-a/av1.jpg');
  check('extractStorageObjectPath 兼容中文编码',
    media.extractStorageObjectPath('/api/storage/athlete-avatars/object/club-a/%E5%BC%A0%E4%B8%89.jpg') === 'club-a/张三.jpg');
}

console.log('\n[2] 后端 parseAthleteAvatarKey 兼容相对路径');
{
  check('相对路径解析出 R2 key',
    r2.parseAthleteAvatarKey('/api/storage/athlete-avatars/object/club-a/av1.jpg') === 'athlete-avatars/club-a/av1.jpg');
  check('绝对路径解析出 R2 key',
    r2.parseAthleteAvatarKey('https://www.dztsbmxt.top/api/storage/athlete-avatars/object/club-a/av1.jpg') === 'athlete-avatars/club-a/av1.jpg');
  check('证件照相对路径解析正确',
    r2.parseAthleteAvatarKey('/api/storage/athlete-avatars/object/idcard/club-a/id1.jpg') === 'athlete-avatars/idcard/club-a/id1.jpg');
  check('data: / blob: 安全跳过',
    r2.parseAthleteAvatarKey('data:image/jpeg;base64,AA') === null
    && r2.parseAthleteAvatarKey('blob:https://x/abc') === null);
}

console.log('\n[3] WPS 图片代理不再写死绝对域名');
{
  const src = readFileSync(join(ROOT, 'functions/_shared/wpsImageProxy.ts'), 'utf8');
  check('publicMediaUrl 默认相对路径',
    src.includes("|| '/api/storage/athlete-avatars/object'"));
  check('默认分支不含 www.dztsbmxt.top',
    !/_PUBLIC_MEDIA_BASE[\s\S]{0,120}www\.dztsbmxt\.top/.test(src));
}

console.log('\n[4] 赛事展示状态与截止时间口径（Web）');
{
  const now = new Date('2026-12-23T15:48:00Z');
  const finished = { status: 'open', registrationDeadline: '2026-12-15T12:00', endDate: '2026-12-22', forceOpen: false };
  const onlyClosed = { ...finished, endDate: '2026-12-25' };
  check('报名截止已过且超过比赛结束日 → completed（已结束）',
    deadline.getCompetitionDisplayStatus(finished, now) === 'completed',
    deadline.getCompetitionDisplayStatus(finished, now));
  check('报名截止已过但比赛日期未过 → closed（已截止）',
    deadline.getCompetitionDisplayStatus(onlyClosed, now) === 'closed',
    deadline.getCompetitionDisplayStatus(onlyClosed, now));
  check('未配置比赛结束日期时按已截止处理',
    deadline.getCompetitionDisplayStatus({ ...finished, endDate: '' }, now) === 'closed');
  check('同一赛事 isCompetitionRegOpen=false', deadline.isCompetitionRegOpen(finished) === false);
  check('force_open=true → 仍可报名',
    deadline.getCompetitionDisplayStatus({ ...finished, forceOpen: true }, now) === 'open'
    && deadline.isCompetitionRegOpen({ ...finished, forceOpen: true }) === true);
  check('未过截止时间 → open（报名中）',
    deadline.getCompetitionDisplayStatus({ ...finished, registrationDeadline: '2026-12-31T12:00' }, now) === 'open');
  check('status=closed → closed',
    deadline.getCompetitionDisplayStatus({ ...finished, status: 'closed', registrationDeadline: '2026-12-31T12:00' }, now) === 'closed');
  check('status=completed → completed（管理员显式置为结束）',
    deadline.getCompetitionDisplayStatus({ ...finished, status: 'completed' }, now) === 'completed');
  check('status=draft → draft',
    deadline.getCompetitionDisplayStatus({ ...finished, status: 'draft' }, now) === 'draft');
}

console.log('\n[5] 小程序生成版 deadline.js 与 Web 口径一致');
{
  const mp = require(join(ROOT, 'miniprogram/utils/deadline.js'));
  const now = new Date('2026-12-23T15:48:00Z');
  const finished = { status: 'open', registrationDeadline: '2026-12-15T12:00', endDate: '2026-12-22', forceOpen: false };
  const onlyClosed = { ...finished, endDate: '2026-12-25' };
  check('超过比赛日 → completed（已结束）', mp.getCompetitionDisplayStatus(finished, now) === 'completed');
  check('仅报名截止 → closed（已截止）', mp.getCompetitionDisplayStatus(onlyClosed, now) === 'closed');
  check('已截止赛事不可报名', mp.isCompetitionRegOpen(onlyClosed) === false);
  check('status=closed 且未过时间也不可报名（不再写死 status=open）',
    mp.evaluateDeadline({ status: 'closed', registration_deadline: '2026-12-31T12:00' }, now).ok === false);
  check('force_open=true 可报名', mp.getCompetitionDisplayStatus({ ...finished, forceOpen: true }, now) === 'open');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
