/**
 * 「我的报名」「计分表」按本账号已报名赛事直接展示的回归测试
 * 用 mock wx 环境驱动真实页面与 registeredCompetitions.js。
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

const COMP_A = { id: 'comp-A', name: '已报名赛事A', start_date: '2027-05-01' };
const COMP_B = { id: 'comp-B', name: '已报名赛事B', start_date: '2027-04-01' };
const COMP_OTHER = { id: 'comp-Other', name: '未报名赛事C', start_date: '2027-06-01' };
const TEAM_A1 = { id: 'team-A1', competition_id: 'comp-A', team_name: 'A队' };
const TEAM_B1 = { id: 'team-B1', competition_id: 'comp-B', team_name: 'B一队' };
const TEAM_B2 = { id: 'team-B2', competition_id: 'comp-B', team_name: 'B二队' };

const FULL_REGS = [
  { id: 'reg-1', competition_id: 'comp-A', team_profile_id: 'team-A1', event_id: 'ev-1', event_name: '30秒单摇', group_name: 'U9', status: 'pending', athletes: [{ id: 'ath-1', name: '张三' }], coach_id: '', coach_name: '', reject_reason: '', created_at: '2026-12-20' },
  { id: 'reg-2', competition_id: 'comp-B', team_profile_id: 'team-B1', event_id: 'ev-2', event_name: '1分钟并脚跳', group_name: 'U12', status: 'confirmed', athletes: [{ id: 'ath-2', name: '李四' }], coach_id: '', coach_name: '', reject_reason: '', created_at: '2026-12-18' },
  { id: 'reg-3', competition_id: 'comp-B', team_profile_id: 'team-B2', event_id: 'ev-2', event_name: '1分钟并脚跳', group_name: 'U12', status: 'rejected', athletes: [{ id: 'ath-3', name: '王五' }], coach_id: '', coach_name: '', reject_reason: '照片不合格', created_at: '2026-12-17' },
];

function makeEnv({ hasRegistrations = true } = {}) {
  const reqs = [];
  const navs = [];
  const store = { rj_club_token: 'tk-1', rj_club_user: { id: 'club-1', username: '测试单位' } };
  const app = {
    globalData: { competition: null, club: { id: 'club-1', username: '测试单位' }, teamProfile: null },
    setClub: (c) => { app.globalData.club = c; },
    setContext: (c, t) => { if (c !== undefined) app.globalData.competition = c; if (t !== undefined) app.globalData.teamProfile = t; },
  };
  globalThis.getApp = () => app;
  globalThis.Behavior = (d) => d;
  globalThis.Component = (d) => d;

  const wx = {
    env: { USER_DATA_PATH: '/mock-user' },
    getStorageSync: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : ''),
    setStorageSync: (k, v) => { store[k] = v; },
    removeStorageSync: (k) => { delete store[k]; },
    reLaunch: () => {},
    navigateTo: (o) => { navs.push(o.url); },
    setNavigationBarTitle: () => {},
    switchTab: () => {},
    stopPullDownRefresh: () => {},
    showToast: () => {},
    showModal: () => {},
    showLoading: () => {},
    hideLoading: () => {},
    setClipboardData: () => {},
    getFileSystemManager: () => ({ writeFileSync: () => {} }),
    request: (o) => {
      reqs.push(o);
      const route = o.url.replace(/^https:\/\/[^/]+/, '').split('?')[0];
      const body = o.data || {};
      const reply = (data) => o.success({ statusCode: 200, data: { data: data } });
      if (route === '/api/data/registrations/query') {
        const cid = (body.filters || []).find((f) => f.column === 'competition_id');
        const rows = (hasRegistrations ? FULL_REGS : []).filter((r) => !cid || r.competition_id === cid.value);
        if (body.columns && body.columns.indexOf('competition_id') >= 0 && body.columns.indexOf('athletes') < 0) {
          reply(rows.map((r) => ({ id: r.id, competition_id: r.competition_id, team_profile_id: r.team_profile_id })));
        } else reply(rows);
      } else if (route === '/api/data/competitions/query') {
        reply([COMP_A, COMP_B, COMP_OTHER]);
      } else if (route === '/api/data/team_profiles/query') {
        const cid = (body.filters || []).find((f) => f.column === 'competition_id');
        reply([TEAM_A1, TEAM_B1, TEAM_B2].filter((t) => !cid || t.competition_id === cid.value));
      } else if (route === '/api/data/events/query') {
        reply([
          { id: 'ev-1', name: '30秒单摇', category: '计数赛', max_athletes: 1 },
          { id: 'ev-2', name: '1分钟并脚跳', category: '计数赛', max_athletes: 1 },
          { id: 'ev-3', name: '花样跳绳', category: '表演赛', max_athletes: 8 },
        ]);
      } else if (route === '/api/data/athletes/query') {
        reply([{ id: 'ath-1', name: '张三' }, { id: 'ath-2', name: '李四' }, { id: 'ath-3', name: '王五' }]);
      } else if (route === '/api/data/coaches/query') {
        reply([]);
      } else if (route === '/api/club/registrations/edit-state') {
        reply({ selfEditOpen: true, unlocked: false, selfEditDeadline: '' });
      } else if (route === '/api/club/scorecards/entries') {
        const url = new URL(o.url);
        const cid = url.searchParams.get('competitionId');
        const tid = url.searchParams.get('teamProfileId');
        const name = (url.searchParams.get('athleteName') || '').trim();
        let entries = [];
        if (cid === 'comp-A' && tid === 'team-A1') {
          entries = [{ id: 'sc-1', event_name: '30秒单摇', group_name: 'U9', session_label: '第1场', team_name: 'A队', athlete_names: '张三', venue_number: '1' }];
        } else if (cid === 'comp-B' && tid === 'team-B1') {
          entries = [
            { id: 'sc-2', event_name: '1分钟并脚跳', group_name: 'U12', session_label: '第2场', team_name: 'B一队', athlete_names: '李四', venue_number: '2' },
            { id: 'sc-3', event_name: '花样跳绳', group_name: 'U12', session_label: '第2场', team_name: 'B一队', athlete_names: '李四', venue_number: '3' },
          ];
        }
        if (name) entries = entries.filter((e) => e.athlete_names.includes(name));
        reply({ import: { id: 'imp-' + cid, source_order_book_version: 1 }, entries: entries });
      } else {
        reply([]);
      }
    },
  };
  globalThis.wx = wx;
  return { reqs, navs, store, wx, app };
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

function loadPage(relPath) {
  let def = null;
  globalThis.Page = (d) => { def = d; };
  loadModule(relPath);
  const page = Object.assign({}, def);
  page.data = Object.assign({}, def.data);
  page.setData = function (patch, cb) {
    Object.keys(patch).forEach((key) => {
      const match = key.match(/^([^[]+)\[(\d+)\]\.(.+)$/);
      if (match) {
        const arr = this.data[match[1]].slice();
        const item = Object.assign({}, arr[Number(match[2])]);
        const parts = match[3].split('.');
        let cursor = item;
        for (let i = 0; i < parts.length - 1; i += 1) cursor = cursor[parts[i]];
        cursor[parts[parts.length - 1]] = patch[key];
        arr[Number(match[2])] = item;
        this.data[match[1]] = arr;
      } else {
        this.data[key] = patch[key];
      }
    });
    if (typeof cb === 'function') cb();
  };
  return page;
}

console.log('已报名赛事直接展示:');

await test('两页已移除赛事选择器与「无」字，「我的」入口常驻且无赛事微信群', () => {
  assert.doesNotMatch(read('pages/myregs/myregs.wxml'), /onCompetitionChange|请选择赛事|当前赛事|title="无"/);
  assert.doesNotMatch(read('pages/scorecards/scorecards.wxml'), /onCompetitionChange|请选择赛事|当前赛事|title="无"/);
  assert.match(read('pages/myregs/myregs.wxml'), /desc="当前账号暂无已报名的赛事"/);
  assert.match(read('pages/scorecards/scorecards.wxml'), /desc="当前账号暂无已报名的赛事"/);
  const profile = read('pages/profile/profile.wxml');
  assert.doesNotMatch(profile, /registeredCount|赛事微信群|onWechatTap/);
  assert.match(profile, /onGoMyRegs[\s\S]*我的报名/);
  assert.match(profile, /onGoScorecards[\s\S]*计分表导出/);
});

await test('已报名作用域只返回本账号有报名的赛事与对应已报名队伍', async () => {
  makeEnv();
  const util = loadModule('utils/registeredCompetitions.js');
  const res = await util.loadRegisteredScope();
  assert.equal(res.error, null);
  assert.deepEqual(res.data.competitions.map((c) => c.id), ['comp-B', 'comp-A'].sort());
  assert.deepEqual(res.data.teamIdsByComp['comp-A'], ['team-A1']);
  assert.deepEqual(res.data.teamIdsByComp['comp-B'].sort(), ['team-B1', 'team-B2']);
});

await test('「我的」页入口常驻，不再为入口显隐额外查询作用域', async () => {
  const env = makeEnv();
  const profile = loadPage('pages/profile/profile.js');
  await profile.loadData();
  assert.equal(profile.data.loading, false);
  assert.equal(env.reqs.length, 0);
});

await test('「我的报名」直接展示两个已报名赛事分组，无需先选赛事', async () => {
  makeEnv();
  const page = loadPage('pages/myregs/myregs.js');
  await page.onShow();
  assert.equal(page.data.loading, false);
  assert.equal(page.data.sections.length, 2);
  const names = page.data.sections.map((s) => s.comp.name).sort();
  assert.deepEqual(names, ['已报名赛事A', '已报名赛事B']);
  const b = page.data.sections.find((s) => s.comp.id === 'comp-B');
  assert.equal(b.registrations.length, 2, '应包含该赛事下本账号两个队伍的报名');
  assert.equal(b.eventGroups.length, 1);
  assert.equal(b.canCancelAll, true);
  assert.equal(b.teams.length, 2);
});

await test('无已报名赛事时「我的报名」为空且不报错', async () => {
  makeEnv({ hasRegistrations: false });
  const page = loadPage('pages/myregs/myregs.js');
  await page.onShow();
  assert.equal(page.data.loading, false);
  assert.equal(page.data.error, '');
  assert.deepEqual(page.data.sections, []);
});

await test('「我的报名」修改弹层按报名所属赛事和队伍加载运动员', async () => {
  const env = makeEnv();
  const page = loadPage('pages/myregs/myregs.js');
  await page.onShow();
  await page.onOpenEdit({ currentTarget: { dataset: { id: 'reg-3' } } });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(page.data.editOpen, true);
  assert.equal(page.data.editTarget.id, 'reg-3');
  assert.equal(page.data.editSectionIndex, 1);
  const athleteReq = env.reqs.find((r) => r.url.indexOf('/api/data/athletes/query') >= 0);
  assert.ok(athleteReq, '应加载运动员列表');
  const teamFilter = (athleteReq.data.filters || []).find((f) => f.column === 'team_profile_id');
  assert.equal(teamFilter.value, 'team-B2');
});

await test('「计分表」直接展示两个已报名赛事并仅保留计数赛项目', async () => {
  makeEnv();
  const page = loadPage('pages/scorecards/scorecards.js');
  await page.onShow();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(page.data.loading, false);
  assert.equal(page.data.sections.length, 2);
  const a = page.data.sections.find((s) => s.comp.id === 'comp-A');
  const b = page.data.sections.find((s) => s.comp.id === 'comp-B');
  assert.equal(a.displayEntries.length, 1);
  assert.equal(b.displayEntries.length, 1, '表演赛应被过滤，仅保留计数赛');
  assert.equal(b.displayEntries[0].eventName, '1分钟并脚跳');
  assert.equal(a.teamId, 'team-A1');
});

await test('「计分表」切换某赛事队伍只刷新该赛事，选择状态各赛事独立', async () => {
  const env = makeEnv();
  const page = loadPage('pages/scorecards/scorecards.js');
  await page.onShow();
  await new Promise((r) => setTimeout(r, 0));
  await page.onToggleEntry({ currentTarget: { dataset: { sectionIndex: 0, id: 'sc-1' } } });
  assert.equal(page.data.sections[0].selectedCount, 1);
  assert.equal(page.data.sections[1].selectedCount, 0);

  await page.onTeamChange({ currentTarget: { dataset: { sectionIndex: 1 } }, detail: { value: 1 } });
  await new Promise((r) => setTimeout(r, 0));
  const entryReqs = env.reqs.filter((r) => r.url.indexOf('/api/club/scorecards/entries') >= 0);
  const last = new URL(entryReqs[entryReqs.length - 1].url);
  assert.equal(last.searchParams.get('competitionId'), 'comp-B');
  assert.equal(last.searchParams.get('teamProfileId'), 'team-B2');
  assert.equal(page.data.sections[0].selectedCount, 1, '其他赛事的选择不应被清空');
});

await test('「计分表」预览与导出 PDF 使用对应赛事和队伍参数', async () => {
  const env = makeEnv();
  const page = loadPage('pages/scorecards/scorecards.js');
  await page.onShow();
  await new Promise((r) => setTimeout(r, 0));
  await page.onPreview({ currentTarget: { dataset: { sectionIndex: 0 } } });
  assert.equal(page.data.previewOpen, true);
  assert.match(page.data.previewText, /30秒单摇/);
  assert.deepEqual(page.data.previewSection, { index: 0 });
  await page.onExportPdf();
  await new Promise((r) => setTimeout(r, 0));
  const pdfReq = env.reqs.find((r) => r.url.indexOf('/club/scorecards/export-pdf') >= 0);
  assert.ok(pdfReq, '应发起 PDF 导出请求');
  assert.match(pdfReq.url, /competitionId=comp-A/);
  assert.match(pdfReq.url, /teamProfileId=team-A1/);
  assert.match(pdfReq.url, /ids=sc-1/);
});

await test('无已报名赛事时「计分表」为空', async () => {
  makeEnv({ hasRegistrations: false });
  const page = loadPage('pages/scorecards/scorecards.js');
  await page.onShow();
  assert.equal(page.data.loading, false);
  assert.deepEqual(page.data.sections, []);
});

await test('「我的」「计分表」入口先进入选择已报名赛事页并按模式区分', () => {
  const env = makeEnv();
  const profile = loadPage('pages/profile/profile.js');
  profile.onGoMyRegs();
  profile.onGoScorecards();
  assert.deepEqual(env.navs, [
    '/pages/registered-comps/registered-comps?mode=myregs',
    '/pages/registered-comps/registered-comps?mode=scorecards',
  ]);
  assert.match(read('pages/registered-comps/registered-comps.js'), /查看报名/);
  assert.match(read('pages/registered-comps/registered-comps.wxml'), /class="card rc-card"/);
  assert.match(read('pages/registered-comps/registered-comps.wxml'), /meta\.actionText/);
});

await test('选择已报名赛事页用长条卡片列出已报名赛事并摘要报名项与队伍', async () => {
  const env = makeEnv();
  const page = loadPage('pages/registered-comps/registered-comps.js');
  page.onLoad({ mode: 'myregs' });
  await page.onShow();
  assert.equal(page.data.loading, false);
  assert.equal(page.data.error, '');
  assert.equal(page.data.meta.title, '我的报名');
  assert.equal(page.data.meta.actionText, '查看报名');
  assert.deepEqual(page.data.competitions.map((c) => c.id).sort(), ['comp-A', 'comp-B']);
  const a = page.data.competitions.find((c) => c.id === 'comp-A');
  assert.equal(a.registrationCount, 1);
  assert.equal(a.teamCount, 1);
  assert.equal(a.countText, '已报 1 项 · 涉及 1 支队伍');
  const b = page.data.competitions.find((c) => c.id === 'comp-B');
  assert.equal(b.registrationCount, 2, 'comp-B 下两个队伍的报名都应计入');
  assert.equal(b.teamCount, 2);
});

await test('计分表模式的选择页使用计分表文案与图标', async () => {
  const env = makeEnv();
  const page = loadPage('pages/registered-comps/registered-comps.js');
  page.onLoad({ mode: 'scorecards' });
  assert.equal(page.data.meta.title, '计分表');
  assert.equal(page.data.meta.actionText, '查看计分表');
  await page.onShow();
  assert.equal(page.data.competitions.length, 2);
  assert.match(read('pages/registered-comps/registered-comps.js'), /mode === 'scorecards'[\s\S]*pages\/scorecards\/scorecards/);
});

await test('选择页点击查看后带 competitionId 进入对应详情页', async () => {
  const env = makeEnv();
  const page = loadPage('pages/registered-comps/registered-comps.js');
  page.onLoad({ mode: 'scorecards' });
  await page.onShow();
  page.onOpenDetail({ currentTarget: { dataset: { id: 'comp-B' } } });
  assert.deepEqual(env.navs, ['/pages/scorecards/scorecards?competitionId=comp-B']);
});

await test('选择已报名赛事页无报名时为空态且不显示「无」字', async () => {
  const env = makeEnv({ hasRegistrations: false });
  const page = loadPage('pages/registered-comps/registered-comps.js');
  page.onLoad({ mode: 'myregs' });
  await page.onShow();
  assert.equal(page.data.loading, false);
  assert.deepEqual(page.data.competitions, []);
  assert.match(read('pages/registered-comps/registered-comps.wxml'), /desc="当前账号暂无已报名的赛事"/);
  assert.doesNotMatch(read('pages/registered-comps/registered-comps.wxml'), /title="无"/);
});

await test('详情页带 competitionId 时只展示选中的那场赛事', async () => {
  const env = makeEnv();
  const myregs = loadPage('pages/myregs/myregs.js');
  myregs.onLoad({ competitionId: 'comp-B' });
  await myregs.onShow();
  assert.equal(myregs.data.sections.length, 1);
  assert.equal(myregs.data.sections[0].comp.id, 'comp-B');
  assert.equal(myregs.data.sections[0].registrations.length, 2);

  const score = loadPage('pages/scorecards/scorecards.js');
  score.onLoad({ competitionId: 'comp-A' });
  await score.onShow();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(score.data.sections.length, 1);
  assert.equal(score.data.sections[0].comp.id, 'comp-A');
  assert.equal(score.data.sections[0].displayEntries.length, 1);
});

await test('未带参数或传入未报名赛事时详情页口径正确', async () => {
  const env = makeEnv();
  const all = loadPage('pages/myregs/myregs.js');
  all.onLoad({});
  await all.onShow();
  assert.equal(all.data.sections.length, 2, '未传参数时保留全部已报名赛事');

  const none = loadPage('pages/myregs/myregs.js');
  none.onLoad({ competitionId: 'comp-Other' });
  await none.onShow();
  assert.equal(none.data.loading, false);
  assert.deepEqual(none.data.sections, [], '未报名赛事不展示任何内容');
});

await test('报名成功与赛事详情「查看我的报名」均带当前赛事 id 进入详情', () => {
  const regJs = read('pages/register/register.js');
  assert.match(regJs, /'\/pages\/myregs\/myregs' \+ \(compId \? '\?competitionId=' \+ encodeURIComponent\(compId\) : ''\)/);
  const detailJs = read('pages/competition-detail/competition-detail.js');
  assert.match(detailJs, /pages\/myregs\/myregs\?competitionId=' \+ encodeURIComponent\(this\.data\.comp\.id\)/);
});

await test('我的报名单赛事详情显示切换赛事条，无返回栈时重定向回选择页', async () => {
  const env = makeEnv();
  const myregs = loadPage('pages/myregs/myregs.js');
  myregs.onLoad({ competitionId: 'comp-B' });
  assert.equal(myregs.data.scoped, true);
  globalThis.getCurrentPages = () => [{}];
  const redirects = [];
  env.wx.redirectTo = (o) => redirects.push(o.url);
  await myregs.onShow();
  myregs.onBackToPicker();
  assert.deepEqual(redirects, ['/pages/registered-comps/registered-comps?mode=myregs']);

  const all = loadPage('pages/myregs/myregs.js');
  all.onLoad({});
  assert.equal(all.data.scoped, false);
  assert.match(read('pages/myregs/myregs.wxml'), /wx:if="\{\{scoped\}\}"[\s\S]*bindtap="onBackToPicker"/);
});

await test('计分表单赛事详情只保留查询条件卡与查询结果单卡，隐藏其余查询与列表区块', () => {
  const wxml = read('pages/scorecards/scorecards.wxml');
  assert.match(wxml, /class="page score-page \{\{themeClass\}\} \{\{scoped \? 'score-page-scoped' : ''\}\}"/);
  assert.match(wxml, /<page-header wx:if="\{\{!scoped\}\}"/);
  assert.match(wxml, /class="card query-card score-global-query"/);
  assert.match(wxml, /按队伍查询[\s\S]*按运动员姓名/);
  assert.match(wxml, /wx:if="\{\{!scoped\}\}" class="card score-comp-card"/);
  assert.match(wxml, /wx:if="\{\{!scoped && mode === 'team'\}\}" class="card query-card"/);
  assert.match(wxml, /class="card score-result-card"/);
  assert.match(wxml, /wx:if="\{\{!scoped && sec\.displayEntries\.length\}\}" class="select-bar"/);
  assert.match(wxml, /wx:elif="\{\{!scoped\}\}" class="entry-list"/);
  assert.doesNotMatch(wxml, /onBackToPicker|scoped-bar|切换赛事/);
  const wxss = read('pages/scorecards/scorecards.wxss');
  assert.match(wxss, /\.score-page-scoped\s*\{\s*padding-top:\s*24rpx/);
});

await test('已报名作用域并行请求赛事列表与报名记录', async () => {
  const env = makeEnv();
  const registered = loadModule('utils/registeredCompetitions.js');
  const pending = registered.loadRegisteredScope();
  const routes = env.reqs.map((r) => r.url.replace(/^https:\/\/[^/]+/, '').split('?')[0]);
  assert.ok(routes.includes('/api/data/registrations/query'), '报名记录查询已发出');
  assert.ok(routes.includes('/api/data/competitions/query'), '赛事列表查询与报名记录并行发出');
  const res = await pending;
  assert.equal(res.error, null);
  assert.equal(res.data.competitions.length, 2);
  assert.deepEqual(res.data.teamIdsByComp['comp-B'].sort(), ['team-B1', 'team-B2']);
});

await test('计分表有秒开缓存时立即渲染，后台静默刷新', async () => {
  const env = makeEnv();
  const first = loadPage('pages/scorecards/scorecards.js');
  first.onLoad({ competitionId: 'comp-A' });
  await first.onShow();
  const cacheKey = 'rj_page_cache_v1:club-1:scorecards:comp-A';
  const stored = env.store[cacheKey];
  assert.ok(stored && Array.isArray(stored.v) && stored.v.length === 1, '首次加载完成后写入秒开缓存');
  assert.equal(stored.v[0].selectedCount, 0, '缓存不携带选择状态');

  const second = loadPage('pages/scorecards/scorecards.js');
  second.onLoad({ competitionId: 'comp-A' });
  const showing = second.onShow();
  assert.equal(second.data.loading, false, '缓存命中时跳过 loading 直接渲染');
  assert.equal(second.data.sections.length, 1);
  assert.equal(second.data.sections[0].displayEntries.length, 1, '秒开渲染缓存中的出场记录');
  await showing;
  assert.equal(second.data.loading, false);
  assert.equal(second.data.sections[0].displayEntries.length, 1, '后台刷新完成后数据仍正确');
});

await test('我的报名有秒开缓存时立即渲染', async () => {
  const env = makeEnv();
  const first = loadPage('pages/myregs/myregs.js');
  first.onLoad({});
  await first.onShow();
  const cacheKey = 'rj_page_cache_v1:club-1:myregs:all';
  const stored = env.store[cacheKey];
  assert.ok(stored && Array.isArray(stored.v) && stored.v.length === 2, '首次加载完成后写入秒开缓存');

  const second = loadPage('pages/myregs/myregs.js');
  second.onLoad({});
  const showing = second.onShow();
  assert.equal(second.data.loading, false, '缓存命中时跳过 loading 直接渲染');
  assert.equal(second.data.sections.length, 2);
  assert.ok(second.data.sections[0].registrations.length >= 1, '秒开渲染缓存中的报名记录');
  await showing;
  assert.equal(second.data.sections.length, 2, '后台刷新完成后数据仍正确');
});

await test('选择已报名赛事有秒开缓存时立即渲染', async () => {
  const env = makeEnv();
  const first = loadPage('pages/registered-comps/registered-comps.js');
  first.onLoad({ mode: 'myregs' });
  await first.onShow();
  const cacheKey = 'rj_page_cache_v1:club-1:picker';
  const stored = env.store[cacheKey];
  assert.ok(stored && Array.isArray(stored.v) && stored.v.length === 2, '首次加载完成后写入秒开缓存');

  const second = loadPage('pages/registered-comps/registered-comps.js');
  second.onLoad({ mode: 'scorecards' });
  const showing = second.onShow();
  assert.equal(second.data.loading, false, '缓存命中时跳过 loading 直接渲染');
  assert.equal(second.data.competitions.length, 2);
  assert.equal(second.data.meta.actionText, '查看计分表', 'mode 文案不受缓存影响');
  await showing;
  assert.equal(second.data.competitions.length, 2, '后台刷新完成后数据仍正确');
});

await test('赛事详情有秒开缓存时立即渲染且两查询并行', async () => {
  const env = makeEnv();
  const first = loadPage('pages/competition-detail/competition-detail.js');
  first.onLoad({ id: 'comp-A' });
  await first.onShow();
  const cacheKey = 'rj_page_cache_v1:club-1:detail:comp-A';
  const stored = env.store[cacheKey];
  assert.ok(stored && stored.v.comp && stored.v.comp.id === 'comp-A', '首次加载完成后写入秒开缓存');
  assert.equal(stored.v.hasRegistered, true);

  const second = loadPage('pages/competition-detail/competition-detail.js');
  second.onLoad({ id: 'comp-A' });
  const showing = second.onShow();
  assert.equal(second.data.loading, false, '缓存命中时跳过 loading 直接渲染');
  assert.equal(second.data.comp.id, 'comp-A');
  assert.equal(second.data.ctaText, '查看我的报名');
  const routes = env.reqs.map((r) => r.url.replace(/^https:\/\/[^/]+/, '').split('?')[0]);
  assert.ok(routes.includes('/api/data/competitions/query'), '赛事列表查询已发出');
  assert.ok(routes.includes('/api/data/registrations/query'), '报名记录查询与赛事列表并行发出');
  await showing;
  assert.equal(second.data.loading, false, '后台刷新完成后数据仍正确');
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
process.exit(failed ? 1 : 0);
