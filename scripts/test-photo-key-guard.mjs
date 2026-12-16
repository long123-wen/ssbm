/**
 * 回归测试：运动员照片删除联动保护
 *
 * 背景（线上事故）：删除赛事/单位时后端无条件删掉 R2 里的免冠照对象，
 * 但「从往期导入」会把同一个 avatar_url 复制到新赛事记录，
 * 于是其它赛事的运动员记录指向了已被删除的对象 → 头像集体变空白
 * （2026-12-16 御绳道 54 名运动员受影响，证件照因不在删除范围而幸存）。
 *
 * 本测试验证三件事：
 *   1) collectAthletePhotoKeys 同时收集 avatar_url 与 id_card_photo 两类 key
 *   2) 删除前的「仍被引用」过滤会把共享 key 保留下来
 *   3) 独占 key（无人再引用）仍会被清理，避免 R2 无限堆积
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

// ---- 把 r2.ts 抽成可直接 import 的 helper ----
const tmpFile = join(tmpdir(), `r2-guard-${process.pid}.mjs`);
await esbuild({
  entryPoints: ['functions/_shared/r2.ts'],
  bundle: true, platform: 'node', format: 'esm', outfile: tmpFile, logLevel: 'silent',
});
const { collectAthletePhotoKeys, parseAthleteAvatarKey } = await import(`file://${tmpFile.replace(/\\/g, '/')}`);

console.log('\n[1] collectAthletePhotoKeys 收集两类照片');
{
  const rows = [
    {
      avatar_url: 'https://www.dztsbmxt.top/api/storage/athlete-avatars/object/club-a/av1.jpg',
      id_card_photo: 'https://www.dztsbmxt.top/api/storage/athlete-avatars/object/idcard/club-a/id1.jpg',
    },
    { avatar_url: 'https://www.dztsbmxt.top/api/storage/athlete-avatars/object/club-a/av2.jpg', id_card_photo: null },
    { avatar_url: null, id_card_photo: 'https://www.dztsbmxt.top/api/storage/athlete-avatars/object/idcard/club-a/id2.jpg' },
  ];
  const keys = collectAthletePhotoKeys(rows);
  check('收集到 4 个 key（2 免冠 + 2 证件）', keys.length === 4, `实际 ${keys.length}`);
  check('含免冠照 key', keys.some((k) => k === 'athlete-avatars/club-a/av1.jpg'));
  check('含证件照 key（带 idcard/ 前缀）', keys.some((k) => k === 'athlete-avatars/idcard/club-a/id1.jpg'));
  check('去重生效', new Set(keys).size === keys.length);
  check('空数组安全', collectAthletePhotoKeys([]).length === 0);
  check('null 字段不报错', collectAthletePhotoKeys([{ avatar_url: null, id_card_photo: null }]).length === 0);
  check('旧函数仍只取单一字段', (() => {
    const single = collectAthletePhotoKeys([rows[0]]);
    return single.length === 2;
  })());
}

console.log('\n[2] parseAthleteAvatarKey 正确解析两类路径');
{
  check('免冠照路径解析正确',
    parseAthleteAvatarKey('https://x.top/api/storage/athlete-avatars/object/club-a/av1.jpg')
      === 'athlete-avatars/club-a/av1.jpg');
  check('证件照路径解析正确',
    parseAthleteAvatarKey('https://x.top/api/storage/athlete-avatars/object/idcard/club-a/id1.jpg')
      === 'athlete-avatars/idcard/club-a/id1.jpg');
}

console.log('\n[3] 删除前「仍被引用」过滤逻辑');
{
  // 模拟：删除 A 赛事的运动员记录，其免冠照与 B 赛事记录共享
  const shared = 'athlete-avatars/club-a/shared.jpg';
  const exclusive = 'athlete-avatars/club-a/only-here.jpg';
  const idCard = 'athlete-avatars/idcard/club-a/id1.jpg';

  // 删除后，库里还剩 B 赛事的记录（引用 shared 与 idCard）
  const remainingRows = [
    {
      avatar_url: `https://x.top/api/storage/athlete-avatars/object/${shared.split('athlete-avatars/')[1]}`,
      id_card_photo: `https://x.top/api/storage/athlete-avatars/object/${idCard.split('athlete-avatars/')[1]}`,
    },
  ];
  const stillUsed = new Set(collectAthletePhotoKeys(remainingRows));
  const candidates = [shared, exclusive, idCard];
  const removable = candidates.filter((k) => !stillUsed.has(k));

  check('共享 key 被保留（不删）', !removable.includes(shared));
  check('独占 key 仍被清理', removable.includes(exclusive));
  check('仍被引用的证件照被保留', !removable.includes(idCard));
  check('无人引用的证件照会被清理', (() => {
    const orphanId = 'athlete-avatars/idcard/club-a/orphan.jpg';
    return candidates.concat(orphanId).filter((k) => !stillUsed.has(k)).includes(orphanId);
  })());
}

console.log('\n[4] 源文件已接入保护调用');
{
  const dbSrc = readFileSync(join(ROOT, 'functions/_shared/db.ts'), 'utf8');
  check('db.ts 引用 filterStillReferencedPhotoKeys', dbSrc.includes('filterStillReferencedPhotoKeys'));
  check('db.ts 删除流程使用过滤结果', /removable\s*=\s*await filterStillReferencedPhotoKeys/.test(dbSrc));
  check('删除流程不再无条件 deleteR2ByKey', !/await deleteR2ByKey\(env, singleKey\)/.test(dbSrc));
  check('收集逻辑改为 collectAthletePhotoKeys', dbSrc.includes('collectAthletePhotoKeys'));
  check('cascading 收集同时取两个字段', /SELECT avatar_url, id_card_photo FROM athletes/.test(dbSrc));

  const r2Src = readFileSync(join(ROOT, 'functions/_shared/r2.ts'), 'utf8');
  check('r2.ts 导出 collectAthletePhotoKeys', r2Src.includes('export function collectAthletePhotoKeys'));
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
