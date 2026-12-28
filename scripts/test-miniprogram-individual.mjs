/**
 * 小程序个人报名通道 / 个人报名查询 回归测试
 * 对标 Web 端 src/lib/individualRegistration.ts、
 * src/sections/club/IndividualRegistration.tsx 与 IndividualQuery.tsx。
 *
 * 既有静态一致性校验，也有用 mock wx 环境驱动的真实请求体断言。
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MP = path.join(ROOT, 'miniprogram');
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

console.log('小程序个人报名与查询:');

await test('两个新页面已注册到 app.json 且四件套齐全', () => {
  const app = JSON.parse(read('app.json'));
  for (const p of ['pages/individual-register/individual-register', 'pages/individual-query/individual-query']) {
    assert.ok(app.pages.includes(p), `${p} 未注册`);
    for (const ext of ['js', 'json', 'wxml', 'wxss']) {
      assert.ok(read(p + '.' + ext).length > 0, `${p}.${ext} 缺失或为空`);
    }
  }
});

await test('登录页按一体开关展示「个人报名通道」与「查询个人报名结果」', () => {
  const wxml = read('pages/login/login.wxml');
  const js = read('pages/login/login.js');
  assert.match(wxml, /wx:if="\{\{individualEnabled\}\}"/);
  assert.match(wxml, /个人报名通道（无需单位账号）/);
  assert.match(wxml, /查询个人报名结果/);
  assert.match(wxml, /bindtap="onToIndividual"/);
  assert.match(wxml, /bindtap="onToIndividualQuery"/);
  assert.match(js, /individual\.getChannelEnabled\(\)/);
  assert.match(js, /pages\/individual-register\/individual-register/);
  assert.match(js, /pages\/individual-query\/individual-query/);
});

await test('匿名 API 封装对齐后端四个接口且 skipAuth 不携带单位 token', () => {
  const util = read('utils/individualRegistration.js');
  const api = read('utils/api.js');
  assert.match(api, /const token = opts\.skipAuth \? '' : getToken\(\);/);
  for (const route of ['/individual/config', '/individual/photo', '/individual/register', '/individual/query']) {
    assert.ok(util.includes("'" + route + "'"), `缺少 ${route}`);
  }
  assert.equal((util.match(/skipAuth: true/g) || []).length, 4);
  assert.doesNotMatch(util, /wx\.uploadFile|api\.uploadFile\(/);
});

await test('提交页字段与校验对标网页版（两张照片必填、责任书、个人项目）', () => {
  const js = read('pages/individual-register/individual-register.js');
  const wxml = read('pages/individual-register/individual-register.wxml');
  for (const field of ['competitionId', 'name', 'gender', 'birthDate', 'idCard', 'phone', 'avatarUrl', 'idCardPhoto', 'agreed', 'items']) {
    assert.ok(js.includes(field), `提交载荷缺少 ${field}`);
  }
  assert.match(js, /身份证号/);
  assert.match(js, /免冠照片和身份证照片均为必填/);
  assert.match(js, /请先阅读并同意《自愿参赛安全承诺责任书》/);
  assert.match(js, /isGroupEligible\(/);
  assert.match(js, /!String\(g\.name \|\| ''\)\.includes\('混合'\)/);
  assert.match(wxml, /data-kind="avatar"/);
  assert.match(wxml, /data-kind="idcard"/);
  assert.match(wxml, /mode="date"/);
  assert.match(wxml, /查询我的报名/);
});

await test('查询页对标网页版（身份证+手机号、按赛事分组、状态徽章与空态跳转）', () => {
  const js = read('pages/individual-query/individual-query.js');
  const wxml = read('pages/individual-query/individual-query.wxml');
  assert.match(js, /individual\.queryRegistration\(idCard, phone\)/);
  assert.match(js, /status === 'confirmed'.*'badge-success'/);
  assert.match(js, /status === 'rejected'.*'badge-danger'/);
  assert.match(wxml, /未查询到个人报名记录/);
  assert.match(wxml, /bindtap="onToRegister"/);
  assert.match(wxml, /\{\{item\.statusLabel\}\}/);
  assert.match(wxml, /\{\{item\.rejectReason\}\}/);
});

// 用 mock wx 运行时验证 utils/individualRegistration.js 的真实请求体
const requireFromHere = createRequire(import.meta.url);
const utilPath = path.join(MP, 'utils', 'individualRegistration.js');
const captured = [];
const mockWx = {
  getFileInfo: (o) => o.success({ size: 2048 }),
  getImageInfo: (o) => o.success({ width: 1600, height: 1200 }),
  compressImage: (o) => o.success({ tempFilePath: '/tmp/compressed.jpg' }),
  getFileSystemManager: () => ({
    // 最小 JPEG base64 前缀（后接合法 padding）
    readFileSync: () => '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//2wBDAQ==',
  }),
  request: (o) => {
    captured.push(o);
    if (o.url.endsWith('/individual/config')) o.success({ statusCode: 200, data: { data: { enabled: true } } });
    else if (o.url.endsWith('/individual/photo')) o.success({ statusCode: 201, data: { data: { url: '/api/storage/athlete-avatars/object/individual/abc/avatar.jpg' } } });
    else if (o.url.endsWith('/individual/register')) o.success({ statusCode: 201, data: { data: { created: 2, registrationIds: ['r1', 'r2'] } } });
    else if (o.url.endsWith('/individual/query')) o.success({ statusCode: 200, data: { data: { found: true, name: '测试', records: [] } } });
    else o.fail({ errMsg: 'unexpected url' });
  },
};

function loadUtil() {
  globalThis.wx = mockWx;
  delete requireFromHere.cache[utilPath];
  const Module = requireFromHere('module');
  const m = new Module(utilPath);
  m.filename = utilPath;
  m.paths = Module._nodeModulePaths(path.dirname(utilPath));
  m.require = (id) => {
    if (id === './api.js') {
      return {
        request: (route, opts) => new Promise((resolve) => {
          mockWx.request({
            url: 'https://www.ropejumpcpy.top/api' + route,
            method: opts.method,
            header: opts.skipAuth ? {} : { Authorization: 'Bearer should-not-exist' },
            data: opts.data,
            success: (res) => resolve({
              data: res.data && res.data.data !== undefined ? res.data.data : res.data,
              error: null,
              status: res.statusCode,
            }),
            fail: () => resolve({ data: null, error: { message: '请求失败' } }),
          });
        }),
      };
    }
    if (id.startsWith('./')) return requireFromHere(path.resolve(path.dirname(utilPath), id));
    return requireFromHere(id);
  };
  m._compile(read('utils/individualRegistration.js'), utilPath);
  return m.exports;
}

await test('身份证号解析出生日期与性别（18 位校验）', () => {
  const util = loadUtil();
  assert.deepEqual(util.extractIdCardInfo('110101201603051234'), { birthDate: '2016-03-05', gender: 'male' });
  assert.deepEqual(util.extractIdCardInfo('110101201603051225'), { birthDate: '2016-03-05', gender: 'female' });
  assert.equal(util.extractIdCardInfo('11010120160305123'), null);
});

await test('照片压缩后按 base64 提交并记录真实 MIME，不携带单位鉴权头', async () => {
  const util = loadUtil();
  captured.length = 0;
  const out = await util.uploadPhoto('comp-1', 'avatar', '/tmp/src.jpg');
  assert.equal(out.error, null);
  assert.match(out.url, /individual\/abc\/avatar\.jpg/);
  const photoReq = captured.find((r) => r.url.endsWith('/individual/photo'));
  assert.ok(photoReq, '未发起照片上传请求');
  assert.equal(photoReq.method, 'POST');
  assert.deepEqual(photoReq.header, {});
  assert.equal(photoReq.data.competitionId, 'comp-1');
  assert.equal(photoReq.data.kind, 'avatar');
  assert.equal(photoReq.data.contentType, 'image/jpeg');
  assert.ok(photoReq.data.base64.startsWith('/9j/'));
});

await test('开关、提交与查询请求体对接后端同名字段', async () => {
  const util = loadUtil();
  captured.length = 0;
  const cfg = await util.getChannelEnabled();
  assert.equal(cfg.enabled, true);
  assert.ok(captured.some((r) => r.url.endsWith('/individual/config') && r.method === 'GET'));

  const payload = {
    competitionId: 'comp-1', name: '测试', gender: 'male', birthDate: '2016-03-05',
    idCard: '110101201603051234', phone: '13800138000',
    avatarUrl: '/api/storage/athlete-avatars/object/individual/abc/avatar.jpg',
    idCardPhoto: '/api/storage/athlete-avatars/object/individual/abc/idcard.jpg',
    agreed: true, items: [{ eventId: 'e1', groupId: 'g1' }],
  };
  const submitted = await util.submitRegistration(payload);
  assert.equal(submitted.created, 2);
  assert.deepEqual(captured.find((r) => r.url.endsWith('/individual/register')).data, payload);

  const queried = await util.queryRegistration('110101201603051234', '13800138000');
  assert.equal(queried.result.found, true);
  assert.deepEqual(captured.find((r) => r.url.endsWith('/individual/query')).data, {
    idCard: '110101201603051234', phone: '13800138000',
  });
});

// 赛事开放判定：必须识别 D1 snake_case 原始行，不能把已截止/已结束赛事列为可报名
const statusPath = path.join(MP, 'utils', 'competitionStatus.js');
delete requireFromHere.cache[statusPath];
const competitionStatus = requireFromHere(statusPath);
const NOW = new Date('2026-12-28T19:22:54+08:00');

await test('已截止且已结束的赛事不再判定为可报名（D1 原始 snake_case 行）', () => {
  const expired = [
    {
      id: 'c1', name: '2026年“绳舞飞扬，逐梦德州”大学生跳绳比赛',
      status: 'open', start_date: '2026-12-22', end_date: '2026-12-22',
      registration_deadline: '2026-12-15T12:00', force_open: 0,
    },
    {
      id: 'c2', name: '德州市首届全民跳绳大赛',
      status: 'open', start_date: '2026-12-05', end_date: '2026-12-05',
      registration_deadline: '2026-12-03T12:00', force_open: 0,
    },
  ];
  for (const row of expired) {
    assert.equal(competitionStatus.isRegOpen(row, NOW), false, `${row.name} 不应可报名`);
    assert.notEqual(competitionStatus.getDisplayStatus(row, NOW), 'open');
  }
});

await test('开放中、强制开放、无截止但已结束、已关闭赛事判定正确', () => {
  assert.equal(competitionStatus.isRegOpen({
    status: 'open', end_date: '2027-01-10', registration_deadline: '2027-01-05T12:00', force_open: 0,
  }, NOW), true);
  assert.equal(competitionStatus.isRegOpen({
    status: 'open', end_date: '2027-01-10', registration_deadline: '2026-12-01T12:00', force_open: 1,
  }, NOW), true);
  assert.equal(competitionStatus.isRegOpen({
    status: 'open', end_date: '2026-12-05', registration_deadline: null, force_open: 0,
  }, NOW), false);
  assert.equal(competitionStatus.isRegOpen({
    status: 'closed', end_date: '2027-01-10', registration_deadline: '2027-01-05T12:00', force_open: 0,
  }, NOW), false);
});

await test('个人报名页用 competitionStatus.isRegOpen 过滤并在进入/提交时复核', () => {
  const js = read('pages/individual-register/individual-register.js');
  assert.match(js, /require\('..\/..\/utils\/competitionStatus\.js'\)/);
  assert.match(js, /all\.filter\(\(row\) => competitionStatus\.isRegOpen\(row\)\)/);
  assert.doesNotMatch(js, /deadline\.isCompetitionRegOpen\(/);
  assert.ok((js.match(/competitionStatus\.isRegOpen\(raw\)/g) || []).length >= 1, 'chooseComp 未复核开放状态');
  assert.match(js, /competitionStatus\.isRegOpen\(this\._compRaw\)/);
});

await test('页面级复现：两个已结束赛事被过滤且无法进入', async () => {
  const pagePath = path.join(MP, 'pages', 'individual-register', 'individual-register.js');
  delete requireFromHere.cache[pagePath];
  const Module = requireFromHere('module');
  const m = new Module(pagePath);
  m.filename = pagePath;
  m.paths = Module._nodeModulePaths(path.dirname(pagePath));
  const expiredRows = [
    { id: '5fcf4316-d41a-4741-ba7b-231c7e1e38e4', name: '2026年“绳舞飞扬，逐梦德州”大学生跳绳比赛', status: 'open', start_date: '2026-12-22', end_date: '2026-12-22', registration_deadline: '2026-12-15T12:00', force_open: 0 },
    { id: 'cc79d864-0e04-46c7-9515-eb1f8cb41870', name: '德州市首届全民跳绳大赛', status: 'open', start_date: '2026-12-05', end_date: '2026-12-05', registration_deadline: '2026-12-03T12:00', force_open: 0 },
  ];
  const resolved = (v) => Promise.resolve(v);
  m.require = (id) => {
    if (id === '../../utils/data.js') {
      return {
        listCompetitions: () => resolved({ data: expiredRows, error: null }),
        listEvents: () => resolved({ data: [], error: null }),
        listGroupsByEventIds: () => resolved({ data: [], error: null }),
      };
    }
    if (id === '../../utils/individualRegistration.js') {
      return { getChannelEnabled: () => resolved({ enabled: true, error: null }) };
    }
    if (id === '../../utils/theme.js') return { apply: () => {} };
    if (id.startsWith('.')) return requireFromHere(path.resolve(path.dirname(pagePath), id));
    return requireFromHere(id);
  };
  let def = null;
  globalThis.Page = (d) => { def = d; };
  m._compile(read('pages/individual-register/individual-register.js'), pagePath);
  delete globalThis.Page;
  assert.ok(def, '页面未注册');
  const page = Object.assign({}, def, {
    data: JSON.parse(JSON.stringify(def.data)),
    setData(patch, cb) { Object.assign(this.data, patch); if (cb) cb(); },
    showAlert(title, message, variant) { this.shownAlert = { title, message, variant }; },
  });
  page.onLoad({});
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(page.data.compLoading, false);
  assert.equal(page.data.competitions.length, 0, '已截止赛事不应出现在选择列表');
  page.chooseComp(expiredRows[0].id);
  assert.equal(page.data.comp, null, '已截止赛事不应可进入');
  assert.match(page.shownAlert.message, /已截止|已结束/);
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
