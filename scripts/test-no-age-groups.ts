/**
 * 测试「不限年龄组」预设：男子组 / 女子组 / 混合组（不卡年龄）。
 *
 * 验证点：
 *  1. 三个组都存在于 PRESET_COMBINED_GROUPS
 *  2. ageMin / ageMax 均为 undefined（不卡年龄）
 *  3. 性别分别为 male / female / mixed
 *  4. displayCategory === 'no_age'（在弹窗里单独归类，不与年龄组混淆）
 *  5. isStandalone === true（独立项，不参与「年龄组×性别」笛卡尔积）
 *  6. 报名匹配：任意年龄的运动员都能进入对应性别的组别
 */
import { PRESET_COMBINED_GROUPS } from '../src/lib/presets';
import { isGroupEligible, canEnterGroup } from '../src/lib/groupMatcher';

let pass = 0;
let fail = 0;

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    pass++;
    console.log('  ✅ ' + name + (detail ? '  (' + detail + ')' : ''));
  } else {
    fail++;
    console.log('  ❌ ' + name + (detail ? '  (' + detail + ')' : ''));
  }
}

const CASES = [
  { id: 'comb_noage_gender_m', name: '男子组', gender: 'male' as const },
  { id: 'comb_noage_gender_f', name: '女子组', gender: 'female' as const },
  { id: 'comb_noage_gender_x', name: '混合组', gender: 'mixed' as const },
];

console.log('\n=== 不限年龄组预设测试 ===\n');

console.log('[1] 预设存在性与字段');
for (const c of CASES) {
  const g = PRESET_COMBINED_GROUPS.find((x) => x.id === c.id);
  check(`${c.name} 存在`, !!g, g ? g.name : '未找到');
  if (!g) continue;
  check(`${c.name} 名称正确`, g.name === c.name, g.name);
  check(`${c.name} 不限年龄（ageMin/ageMax 均空）`, g.ageMin === undefined && g.ageMax === undefined,
    `ageMin=${g.ageMin} ageMax=${g.ageMax}`);
  check(`${c.name} 性别正确`, g.gender === c.gender, String(g.gender));
  check(`${c.name} 归类到 no_age`, g.displayCategory === 'no_age', String(g.displayCategory));
  check(`${c.name} 是独立项`, g.isStandalone === true, String(g.isStandalone));
}

console.log('\n[2] 不与年龄组命名冲突');
const male = PRESET_COMBINED_GROUPS.find((x) => x.id === 'comb_noage_gender_m')!;
const ageBasedMale = PRESET_COMBINED_GROUPS.filter(
  (x) => x.gender === 'male' && x.displayCategory !== 'no_age'
);
check('存在按年龄的男子组（原有体系未被破坏）', ageBasedMale.length > 0, ageBasedMale.length + ' 个');
check(
  '不限年龄组与按年龄组 id 不重复',
  ageBasedMale.every((x) => x.id !== male.id)
);

console.log('\n[3] 报名匹配（任意年龄都能进对应性别组）');
const COMP_DATE = '2026-12-15';
const BIRTH_DATES = [
  '2018-05-12', // 8 岁
  '2012-08-03', // 14 岁
  '2005-11-20', // 21 岁
  '1998-01-01', // 28 岁
];
for (const c of CASES) {
  const g = PRESET_COMBINED_GROUPS.find((x) => x.id === c.id)!;
  for (const bd of BIRTH_DATES) {
    const gender: 'male' | 'female' = 'male';
    const ok = isGroupEligible(
      { ageMin: g.ageMin, ageMax: g.ageMax, gender: g.gender },
      bd,
      gender,
      COMP_DATE,
      1,
      true
    );
    const expect = c.gender === 'mixed' || c.gender === gender;
    check(`${c.name} 允许 ${bd} 出生（${gender}）`, ok === expect, `实际=${ok}`);
  }
}

console.log('\n[4] 性别隔离校验');
const maleGroup = PRESET_COMBINED_GROUPS.find((x) => x.id === 'comb_noage_gender_m')!;
check(
  '男子组不接受女生',
  !isGroupEligible({ ageMin: maleGroup.ageMin, ageMax: maleGroup.ageMax, gender: maleGroup.gender }, '2015-01-01', 'female', COMP_DATE, 1, true)
);
check(
  '男子组接受男生',
  isGroupEligible({ ageMin: maleGroup.ageMin, ageMax: maleGroup.ageMax, gender: maleGroup.gender }, '2015-01-01', 'male', COMP_DATE, 1, true)
);
const mixedGroup = PRESET_COMBINED_GROUPS.find((x) => x.id === 'comb_noage_gender_x')!;
check(
  '混合组接受女生',
  isGroupEligible({ ageMin: mixedGroup.ageMin, ageMax: mixedGroup.ageMax, gender: mixedGroup.gender }, '2015-01-01', 'female', COMP_DATE, 1, true)
);

console.log('\n[5] 集体项目（canEnterGroup）同样不限年龄');
for (const bd of BIRTH_DATES) {
  const ok = canEnterGroup(
    { ageMin: maleGroup.ageMin, ageMax: maleGroup.ageMax, gender: maleGroup.gender },
    bd,
    'male',
    COMP_DATE
  );
  check(`集体项目允许 ${bd} 出生`, ok);
}

console.log('\n=== 结果: ' + pass + ' 通过, ' + fail + ' 失败 ===\n');
if (fail > 0) process.exit(1);
