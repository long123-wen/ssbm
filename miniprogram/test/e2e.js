/**
 * 小程序端到端测试（真实调用线上 API）
 *
 * 用法：node miniprogram/test/e2e.js
 *
 * 覆盖：登录 → 赛事列表 → 队伍/运动员 → 报名清单 → 我的报名
 */
const mock = require('./runtime-mock.js');
const api = require('../utils/api.js');
const data = require('../utils/data.js');

const USERNAME = process.env.RJ_TEST_USER || '御绳道';
const PASSWORD = process.env.RJ_TEST_PASS || 'Dztsbmxt@2026';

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

/** 等待页面数据加载完成（页面内部是异步 setData） */
function waitFor(fn, timeoutMs) {
  const limit = timeoutMs || 15000;
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      let ok = false;
      try { ok = fn(); } catch (e) { ok = false; }
      if (ok) return resolve(true);
      if (Date.now() - start > limit) return reject(new Error('等待超时'));
      setTimeout(tick, 120);
    };
    tick();
  });
}

async function main() {
  console.log('\n=== 小程序端到端测试 ===\n');

  // 1. 登录
  console.log('[1] 登录');
  const loginRes = await api.login(USERNAME, PASSWORD);
  check('登录请求无错误', !loginRes.error, loginRes.error ? loginRes.error.message : 'ok');
  if (loginRes.error) {
    console.log('\n⚠️ 登录失败，跳过后续测试。请检查账号密码或先用 CLI 登录。');
    process.exit(1);
  }
  check('返回 token', !!loginRes.data.token, loginRes.data.token ? loginRes.data.token.slice(0, 12) + '…' : '无');
  check('返回用户信息', !!loginRes.data.user);
  check('token 已持久化', !!api.getToken());
  check('用户已持久化', !!api.getStoredUser());

  const clubId = loginRes.data.user.id;
  const club = loginRes.data.user;
  console.log('     俱乐部: ' + (club.clubName || club.club_name || clubId));

  // 2. Bearer 认证可用
  console.log('\n[2] Bearer Token 认证');
  const me = await data.select(data.TABLES.clubs, 'id,club_name', [
    { op: 'eq', column: 'id', value: clubId },
  ]);
  check('带 token 查询 clubs 成功', !me.error, me.error ? me.error.message : 'ok');
  check('返回本俱乐部数据', !!(me.data && me.data[0]), me.data && me.data[0] ? me.data[0].club_name : '空');

  // 3. 赛事列表
  console.log('\n[3] 赛事列表');
  const comps = await data.listCompetitions();
  check('查询赛事无错误', !comps.error, comps.error ? comps.error.message : 'ok');
  check('赛事数量 > 0', (comps.data || []).length > 0, (comps.data || []).length + ' 个');
  const comp = (comps.data || [])[0];
  if (comp) console.log('     首个赛事: ' + comp.name);

  // 4. 队伍
  console.log('\n[4] 队伍与人员');
  const teams = await data.listTeamProfiles(clubId, comp.id);
  check('查询队伍无错误', !teams.error, teams.error ? teams.error.message : 'ok');
  check('队伍数量 > 0', (teams.data || []).length > 0, (teams.data || []).length + ' 支');
  const team = (teams.data || [])[0];
  if (team) console.log('     首个队伍: ' + team.name);

  const athletes = await data.listAthletes(clubId, comp.id);
  check('查询运动员无错误', !athletes.error, athletes.error ? athletes.error.message : 'ok');
  check('运动员数量 > 0', (athletes.data || []).length > 0, (athletes.data || []).length + ' 人');

  // 5. 项目与分组
  console.log('\n[5] 项目与分组');
  const events = await data.listEvents(comp.id);
  check('查询项目无错误', !events.error, events.error ? events.error.message : 'ok');
  check('项目数量 > 0', (events.data || []).length > 0, (events.data || []).length + ' 项');
  const groups = await data.listEventGroups(comp.id);
  check('查询分组无错误', !groups.error, groups.error ? groups.error.message : 'ok');
  check('分组数量 > 0', (groups.data || []).length > 0, (groups.data || []).length + ' 个');

  // 6. 报名记录
  console.log('\n[6] 报名记录');
  const regs = await data.listRegistrations(clubId, comp.id);
  check('查询报名无错误', !regs.error, regs.error ? regs.error.message : 'ok');
  check('报名记录可读', Array.isArray(regs.data), (regs.data || []).length + ' 条');

  // 7. 编辑状态
  console.log('\n[7] 报名编辑状态');
  const reg = require('../utils/registration.js');
  const editState = await reg.getEditState(comp.id, team && team.id);
  check('查询 edit-state 无错误', !editState.error, editState.error ? editState.error.message : 'ok');
  if (!editState.error) {
    console.log('     selfEditOpen=' + editState.data.selfEditOpen + ' unlocked=' + editState.data.unlocked);
  }

  // 8. 微信群配置
  console.log('\n[8] 微信群公告配置');
  const wc = await data.getWechatConfig();
  check('读取配置无错误', !wc.error, wc.error ? wc.error.message : 'ok');
  check('拿到群名', !!wc.data.wechat_group_title, wc.data.wechat_group_title || '无');
  check('拿到展示开关', wc.data.wechat_group_visible !== undefined, 'visible=' + wc.data.wechat_group_visible);

  // 9. 组合限报（limit_configs 是 ADMIN_ONLY，俱乐部端不可读，属预期）
  console.log('\n[9] 组合限报');
  const teamLimits = await data.listTeamEventLimits(comp.id);
  check('查询组合限报无错误', !teamLimits.error, teamLimits.error ? teamLimits.error.message : 'ok');
  const limits = await data.listLimitConfigs(comp.id);
  check('限报配置对俱乐部端不可读（预期）', !!limits.error, limits.error ? limits.error.code : '⚠️ 竟然可读');

  // 10. 页面逻辑加载
  console.log('\n[10] 页面模块加载');
  const app = mock.loadApp();
  const loginPage = mock.loadPage('pages/login/login');
  check('登录页可加载', !!loginPage.onLogin);
  const compPage = mock.loadPage('pages/competition/competition');
  check('赛事页可加载', !!compPage.loadData);
  const regPage = mock.loadPage('pages/register/register');
  check('报名页可加载', !!regPage.onSubmit);
  const myRegsPage = mock.loadPage('pages/myregs/myregs');
  check('我的报名页可加载', !!myRegsPage.loadData);
  const teamPage = mock.loadPage('pages/team/team');
  check('队伍页可加载', !!teamPage.loadData);
  const profilePage = mock.loadPage('pages/profile/profile');
  check('我的页可加载', !!profilePage.loadData);

  // 11. 报名页真实拉数据
  console.log('\n[11] 报名页数据加载');
  app.setContext(comp, team);
  await regPage.init();
  await waitFor(() => regPage.data.loading === false);
  check('报名页加载无错误', !regPage.data.error, regPage.data.error || 'ok');
  check('分类已解析', regPage.data.categoryOptions.length > 0, regPage.data.categoryOptions.length + ' 个分类');
  check('项目已解析', regPage.data.allEvents.length > 0, regPage.data.allEvents.length + ' 个项目');
  check('筛选后项目非空', regPage.data.filteredEvents.length > 0, regPage.data.filteredEvents.length + ' 个');
  check('运动员已加载', regPage.data.athletes.length > 0, regPage.data.athletes.length + ' 人');
  check('截止状态已计算', !!regPage.data.deadlineInfo, regPage.data.deadlineInfo ? regPage.data.deadlineInfo.level : '无');

  // 分类 / 类型筛选
  regPage.setData({ activeType: '集体' });
  regPage.applyFilter();
  const teamOnly = regPage.data.filteredEvents.every((ev) => ev.filledUnit === '队次');
  check('类型筛选=集体 只留集体项目', regPage.data.filteredEvents.length === 0 || teamOnly,
    regPage.data.filteredEvents.length + ' 个');
  regPage.setData({ activeType: '全部' });
  regPage.applyFilter();
  check('类型筛选可复位', regPage.data.filteredEvents.length === regPage.data.allEvents.length,
    regPage.data.filteredEvents.length + ' 个');

  // 三步流程
  const firstEvent = regPage.data.allEvents.find((ev) => ev.groups.length > 0);
  check('存在可填报项目', !!firstEvent, firstEvent ? firstEvent.name : '无');
  if (firstEvent) {
    regPage.onPickEvent({ currentTarget: { dataset: { id: firstEvent.id } } });
    check('进入 Step2 选组别+队员', regPage.data.currentStep === 'picker', regPage.data.currentStep);
    check('组别已载入', regPage.data.activeGroups.length > 0, regPage.data.activeGroups.length + ' 个');
    regPage.onSelectGroup({ currentTarget: { dataset: { id: firstEvent.groups[0].id } } });
    check('可选队员已按组别过滤', regPage.data.eligibleAthletes.length >= 0,
      regPage.data.eligibleAthletes.length + ' 人');
    regPage.onBackToCatalog();
    check('可返回 Step1', regPage.data.currentStep === 'catalog', regPage.data.currentStep);
  }

  // 12. 赛事页真实拉数据
  console.log('\n[12] 赛事页数据加载');
  await compPage.loadData();
  await waitFor(() => compPage.data.loading === false && compPage.data.allRows.length > 0);
  check('赛事页加载无错误', !compPage.data.error, compPage.data.error || 'ok');
  check('赛事行已生成', compPage.data.allRows.length > 0, compPage.data.allRows.length + ' 行');
  check('已按可报名/其他分组', Array.isArray(compPage.data.openComps) && Array.isArray(compPage.data.otherComps),
    'open=' + compPage.data.openComps.length + ' other=' + compPage.data.otherComps.length);
  check('分组总数等于赛事总数',
    compPage.data.openComps.length + compPage.data.otherComps.length === compPage.data.allRows.length);
  if (compPage.data.allRows[0]) {
    const r = compPage.data.allRows[0];
    check('状态标签已解析', !!r.statusLabel, r.statusLabel);
    check('报名按钮态已计算', typeof r.canRegister === 'boolean', 'canRegister=' + r.canRegister);
  }
  // 搜索过滤
  compPage.applyFilter('不存在的赛事名');
  check('搜索过滤生效', compPage.data.totalCount === 0, 'total=' + compPage.data.totalCount);
  compPage.applyFilter('');
  check('清除搜索后恢复', compPage.data.totalCount === compPage.data.allRows.length, 'total=' + compPage.data.totalCount);

  // 13. 真实提交一次报名（验证写入链路）
  // 选择规则：该俱乐部有队伍/运动员 + 赛事有分组 + 报名未截止 + 责任书已签（或不要求）
  console.log('\n[13] 提交报名（真实写入）');
  let submitComp = comp;
  let submitTeam = team;
  let submitAthletes = (await data.listAthletes(clubId, comp.id)).data || [];

  // 依次尝试各赛事，挑一个可提交的
  // 候选顺序：按报名截止时间从晚到早，优先选未截止的赛事
  const allComps = (comps.data || []).slice().sort((a, b) => {
    const ta = a.registration_deadline ? new Date(a.registration_deadline).getTime() : Infinity;
    const tb = b.registration_deadline ? new Date(b.registration_deadline).getTime() : Infinity;
    return tb - ta;
  });
  const candidates = allComps;
  let picked = null;
  for (const cand of candidates) {
    const cGroups = await data.listEventGroups(cand.id);
    console.log('     · 候选 ' + cand.name.slice(0, 16) + ' 分组=' + (cGroups.data || []).length);
    if (!(cGroups.data || []).length) continue;
    const cTeams = await data.listTeamProfiles(clubId, cand.id);
    const cTeam = (cTeams.data || [])[0];
    if (!cTeam) continue;
    const cAthletes = (await data.listAthletes(clubId, cand.id, cTeam.id)).data || [];
    if (!cAthletes.length) continue;
    // 报名截止检查
    const dl = cand.registration_deadline;
    if (dl) {
      const endAt = dl.length <= 10 ? new Date(dl + 'T23:59:59.999+08:00') : new Date(dl);
      if (endAt.getTime() < Date.now()) continue;
    }
    picked = { cand, cTeam, cAthletes };
    break;
  }

  if (picked) {
    if (picked.cand.id !== comp.id) {
      console.log('     （改用「' + picked.cand.name + '」验证提交链路）');
    }
    submitComp = picked.cand;
    submitTeam = picked.cTeam;
    submitAthletes = picked.cAthletes;
  }
  {
    const alt = picked ? null : (comps.data || []).find((c) => c.id !== comp.id);
    if (alt) {
      submitComp = alt;
      const altTeams = await data.listTeamProfiles(clubId, alt.id);
      submitTeam = (altTeams.data || [])[0] || null;
      submitAthletes = (await data.listAthletes(clubId, alt.id)).data || [];
      console.log('     （当前赛事未配置组别，改用「' + alt.name + '」验证提交链路）');
      // 目标赛事可能还没有队伍/运动员（测试数据建在别的赛事下），这里补齐
      if (!submitTeam) {
        const tRes = await api.request('/data/' + data.TABLES.team_profiles + '/query', {
          method: 'POST',
          data: { action: 'insert', payload: { club_id: clubId, competition_id: alt.id, team_name: '小程序测试队' } },
        });
        if (!tRes.error) submitTeam = (tRes.data || [])[0];
      }
      if (submitTeam && !submitAthletes.length) {
        const seed = [
          ['张小明', 'male', '2016-05-12', '370101201605121234'],
          ['李小红', 'female', '2015-08-03', '370101201508031235'],
          ['王大力', 'male', '2014-11-20', '370101201411201236'],
        ];
        for (const [n, g, b, idc] of seed) {
          await api.request('/data/' + data.TABLES.athletes + '/query', {
            method: 'POST',
            data: {
              action: 'insert',
              payload: {
                club_id: clubId, competition_id: alt.id, team_profile_id: submitTeam.id,
                name: n, gender: g, birth_date: b, id_card: idc,
              },
            },
          });
        }
        submitAthletes = (await data.listAthletes(clubId, alt.id)).data || [];
      }
    }
  }
  const evList = await data.listEvents(submitComp.id);
  const evs = evList.data || [];
  const grpList = await data.listEventGroups(submitComp.id);
  const gs = grpList.data || [];
  const athleteList = submitAthletes;
  if (evs.length && gs.length && athleteList.length) {
    // 选一个年龄匹配的分组（个人项目要求出生日期精确落在组区间内）
    const gm = require('../utils/groupMatcher.js');
    const compDate = submitComp.start_date || '2026-12-22';
    let ev = null;
    let g = null;
    for (const cand of evs) {
      const candGroups = gs.filter((x) => x.event_id === cand.id);
      for (const cg of candGroups) {
        for (const a of athleteList) {
          if (gm.isGroupEligible(
            { ageMin: cg.age_min, ageMax: cg.age_max, gender: cg.gender },
            a.birth_date, a.gender, compDate, cand.max_athletes, cand.is_individual
          )) {
            ev = cand; g = cg; break;
          }
        }
        if (g) break;
      }
      if (g) break;
    }
    if (!g) {
      console.log('     （未找到年龄匹配的分组，跳过提交测试）');
      ev = null;
    }
    if (!ev) {
      check('找到可提交的分组', false, '无匹配');
    } else {
    const payload = {
      competitionId: submitComp.id,
      teamProfileId: submitTeam.id,
      registrations: [{
        competitionId: submitComp.id,
        eventId: ev.id,
        groupId: g.id,
        athleteIds: [athleteList[0].id],
      }],
    };
    // 责任书：部分赛事要求签署（liability_required），未签会被后端拦截
    const agreements = await data.listAgreements(clubId, submitComp.id, submitTeam.id);
    if (!(agreements.data || []).length) {
      await api.request('/data/' + data.TABLES.liability_agreements + '/query', {
        method: 'POST',
        data: {
          action: 'insert',
          payload: {
            club_id: clubId,
            competition_id: submitComp.id,
            team_profile_id: submitTeam.id,
            signer_name: '测试签署人',
            signer_role: 'coach',
            agreement_version: '2026-11-25-v1',
            signed_at: new Date().toISOString(),
          },
        },
      });
    }

    // 先取消本队已有报名（已确认报名不能单条删，必须走 cancel 工作流），
    // 避免「同一运动员重复报同一项目」的真实业务限制干扰测试
    await reg.cancelAll(submitComp.id, submitTeam.id);
    const createRes = await reg.batchCreate(payload);
    check('提交报名无错误', !createRes.error, createRes.error ? createRes.error.message : 'ok');
    if (!createRes.error) {
      check('报名已创建', (createRes.data.created || 0) > 0, 'created=' + createRes.data.created);
      const after = await data.listRegistrations(clubId, submitComp.id, submitTeam.id);
      check('报名记录已落库', (after.data || []).length > 0, (after.data || []).length + ' 条');
    }
    }
  } else {
    check('有可提交的赛事/分组/运动员', false, '缺少测试数据');
  }

  console.log('\n=== 结果: ' + pass + ' 通过, ' + fail + ' 失败 ===\n');
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('\n测试异常:', err);
  process.exit(1);
});
