/**
 * 验证「领队 / 教练员 人数限报」后端强制校验。
 *
 * 用管理员接口创建一个临时俱乐部 + 队伍，跑完后完整清理，不碰任何现有数据。
 *
 * 用法：node scripts/test-personnel-limit.cjs
 */
const { execFileSync } = require('child_process');
const crypto = require('crypto');

const BASE = 'https://www.dztsbmxt.top';
const ADMIN = { username: '17653420201', password: 'Dztsbmxt@2026' };
const COMP = '5fcf4316-d41a-4741-ba7b-231c7e1e38e4';
const TEST_CLUB = 'zz限报测试临时单位';
const TEST_PASS = 'ZzTest@2026';

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) {
    pass++;
    console.log('  ✅ ' + name + (detail ? '  (' + detail + ')' : ''));
  } else {
    fail++;
    console.log('  ❌ ' + name + (detail ? '  (' + detail + ')' : ''));
  }
}

function api(path, body, token, method) {
  const out = execFileSync('curl', [
    '-s', '--noproxy', '*', '-X', method || 'POST',
    BASE + path,
    '-H', 'Content-Type: application/json',
    ...(token ? ['-H', 'Authorization: Bearer ' + token] : []),
    '-d', JSON.stringify(body),
  ], { encoding: 'utf8' });
  try { return JSON.parse(out); } catch { return { raw: out }; }
}

function login(username, password, role) {
  const r = api('/api/auth/' + role + '/login', { username, password }, null);
  if (r.error) throw new Error(role + ' 登录失败: ' + r.error.message);
  return r.data.token;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

(async () => {
  console.log('\n=== 领队/教练员 人数限报测试 ===\n');

  const adminToken = login(ADMIN.username, ADMIN.password, 'admin');
  console.log('管理员登录成功');

  // ── 清理可能残留的同名俱乐部 ──
  const stale = api('/api/data/clubs/query', {
    action: 'select', columns: 'id',
    filters: [{ op: 'eq', column: 'username', value: TEST_CLUB }],
  }, adminToken);
  for (const row of stale.data || []) {
    for (const t of ['team_leaders', 'coaches', 'athletes', 'team_profiles']) {
      api('/api/data/' + t + '/query', {
        action: 'delete',
        filters: [{ op: 'eq', column: 'club_id', value: row.id }],
      }, adminToken);
    }
    api('/api/data/clubs/query', { action: 'delete', filters: [{ op: 'eq', column: 'id', value: row.id }] }, adminToken);
  }

  // ── 创建临时俱乐部 ──
  const clubRes = api('/api/data/clubs/query', {
    action: 'insert',
    payload: {
      username: TEST_CLUB,
      password_hash: sha256(TEST_PASS),
      club_name: TEST_CLUB,
      contact_name: '测试联系人',
      phone: '13800009999',
      is_approved: 1,
    },
  }, adminToken);
  if (clubRes.error) { console.log('❌ 创建临时俱乐部失败：' + clubRes.error.message); process.exit(1); }
  const clubId = clubRes.data[0].id;
  console.log('临时俱乐部已创建：' + TEST_CLUB);

  const created = { team_leaders: [], coaches: [] };
  let teamId = '';

  try {
    // ── 创建队伍 ──
    const teamRes = api('/api/data/team_profiles/query', {
      action: 'insert',
      payload: { club_id: clubId, competition_id: COMP, team_name: '限报测试队' },
    }, adminToken);
    if (teamRes.error) { console.log('❌ 创建队伍失败：' + teamRes.error.message); process.exit(1); }
    teamId = teamRes.data[0].id;
    console.log('测试队伍已创建\n');

    const clubToken = login(TEST_CLUB, TEST_PASS, 'club');
    console.log('俱乐部登录成功\n');

    console.log('[1] 管理员设置限报：领队 1 人、教练员 1 人');
    for (const scope of ['leader', 'coach']) {
      const r = api('/api/data/limit_configs/query', {
        action: 'insert',
        payload: { competition_id: COMP, scope, target_id: COMP, max_registrations: 1 },
      }, adminToken);
      if (r.error) console.log('  ⚠️ ' + scope + ' 设置失败：' + r.error.message);
    }
    const chk = api('/api/data/limit_configs/query', {
      action: 'select', columns: 'scope,target_id,max_registrations',
      filters: [{ op: 'eq', column: 'competition_id', value: COMP }, { op: 'eq', column: 'target_id', value: COMP }],
    }, adminToken);
    const personnel = (chk.data || []).filter((c) => c.scope === 'leader' || c.scope === 'coach');
    check('限报规则已保存', personnel.length === 2, personnel.map((c) => c.scope + '=' + c.max_registrations).join(','));

    console.log('\n[2] 俱乐部添加第 1 名领队 → 应成功');
    const l1 = api('/api/data/team_leaders/query', {
      action: 'insert',
      payload: { club_id: clubId, competition_id: COMP, team_profile_id: teamId, name: '测试领队甲', phone: '13800000001', position: '领队' },
    }, clubToken);
    check('第 1 名领队添加成功', !l1.error, l1.error ? l1.error.message : 'ok');
    if (l1.data && l1.data[0]) created.team_leaders.push(l1.data[0].id);

    console.log('\n[3] 俱乐部添加第 2 名领队 → 应被拒绝');
    const l2 = api('/api/data/team_leaders/query', {
      action: 'insert',
      payload: { club_id: clubId, competition_id: COMP, team_profile_id: teamId, name: '测试领队乙', phone: '13800000002', position: '副领队' },
    }, clubToken);
    check('第 2 名领队被拒绝', !!l2.error, l2.error ? l2.error.code : '❌ 未被拒绝');
    check('错误码为 PERSONNEL_LIMIT_EXCEEDED', l2.error && l2.error.code === 'PERSONNEL_LIMIT_EXCEEDED', l2.error ? l2.error.code : '无');

    console.log('\n[4] 教练员同样受限');
    const c1 = api('/api/data/coaches/query', {
      action: 'insert',
      payload: { club_id: clubId, competition_id: COMP, team_profile_id: teamId, name: '测试教练甲', phone: '13800000003' },
    }, clubToken);
    check('第 1 名教练员添加成功', !c1.error, c1.error ? c1.error.message : 'ok');
    if (c1.data && c1.data[0]) created.coaches.push(c1.data[0].id);

    const c2 = api('/api/data/coaches/query', {
      action: 'insert',
      payload: { club_id: clubId, competition_id: COMP, team_profile_id: teamId, name: '测试教练乙', phone: '13800000004' },
    }, clubToken);
    check('第 2 名教练员被拒绝', !!c2.error, c2.error ? c2.error.code : '❌ 未被拒绝');

    console.log('\n[5] 管理员添加 → 不受限报约束');
    const l3 = api('/api/data/team_leaders/query', {
      action: 'insert',
      payload: { club_id: clubId, competition_id: COMP, team_profile_id: teamId, name: '管理员领队', phone: '13800000005', position: '领队' },
    }, adminToken);
    check('管理员可越过限报', !l3.error, l3.error ? l3.error.message : 'ok');
    if (l3.data && l3.data[0]) created.team_leaders.push(l3.data[0].id);

    console.log('\n[6] 赛事级规则 → 另一支队伍同样受限（规则全局生效）');
    const team2 = api('/api/data/team_profiles/query', {
      action: 'insert',
      payload: { club_id: clubId, competition_id: COMP, team_name: '限报测试队二' },
    }, adminToken);
    const team2Id = team2.data && team2.data[0] ? team2.data[0].id : '';
    if (team2Id) {
      const l2b = api('/api/data/team_leaders/query', {
        action: 'insert',
        payload: { club_id: clubId, competition_id: COMP, team_profile_id: team2Id, name: '另一队领队', phone: '13800000007', position: '领队' },
      }, clubToken);
      check('另一支队伍第 1 名领队可添加（计数独立）', !l2b.error, l2b.error ? l2b.error.code : 'ok');
      if (l2b.data && l2b.data[0]) created.team_leaders.push(l2b.data[0].id);
      const l2c = api('/api/data/team_leaders/query', {
        action: 'insert',
        payload: { club_id: clubId, competition_id: COMP, team_profile_id: team2Id, name: '另一队领队2', phone: '13800000008', position: '领队' },
      }, clubToken);
      check('另一支队伍第 2 名领队被拒（规则全局生效）', !!l2c.error, l2c.error ? l2c.error.code : '❌ 未被拒绝');
      if (l2c.data && l2c.data[0]) created.team_leaders.push(l2c.data[0].id);
    } else {
      check('创建第二支测试队伍', false, team2.error ? team2.error.message : '无 id');
    }

    console.log('\n[7] 取消限报后 → 俱乐部可再加');
    for (const scope of ['leader', 'coach']) {
      api('/api/data/limit_configs/query', {
        action: 'update',
        filters: [{ op: 'eq', column: 'competition_id', value: COMP }, { op: 'eq', column: 'scope', value: scope }, { op: 'eq', column: 'target_id', value: COMP }],
        payload: { max_registrations: null },
      }, adminToken);
    }
    const l4 = api('/api/data/team_leaders/query', {
      action: 'insert',
      payload: { club_id: clubId, competition_id: COMP, team_profile_id: teamId, name: '测试领队丙', phone: '13800000006', position: '领队' },
    }, clubToken);
    check('取消限报后可继续添加', !l4.error, l4.error ? l4.error.code : 'ok');
    if (l4.data && l4.data[0]) created.team_leaders.push(l4.data[0].id);
  } finally {
    console.log('\n[清理] 删除测试数据');
    for (const id of created.team_leaders) {
      api('/api/data/team_leaders/query', { action: 'delete', filters: [{ op: 'eq', column: 'id', value: id }] }, adminToken);
    }
    for (const id of created.coaches) {
      api('/api/data/coaches/query', { action: 'delete', filters: [{ op: 'eq', column: 'id', value: id }] }, adminToken);
    }
    for (const scope of ['leader', 'coach']) {
      api('/api/data/limit_configs/query', {
        action: 'delete',
        filters: [{ op: 'eq', column: 'competition_id', value: COMP }, { op: 'eq', column: 'scope', value: scope }, { op: 'eq', column: 'target_id', value: COMP }],
      }, adminToken);
    }
    api('/api/data/team_profiles/query', { action: 'delete', filters: [{ op: 'eq', column: 'club_id', value: clubId }] }, adminToken);
    api('/api/data/clubs/query', { action: 'delete', filters: [{ op: 'eq', column: 'id', value: clubId }] }, adminToken);
    console.log('  已清理（含临时俱乐部）');
  }

  console.log('\n=== 结果: ' + pass + ' 通过, ' + fail + ' 失败 ===\n');
  process.exit(fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error('测试异常:', e.message);
  process.exit(1);
});
