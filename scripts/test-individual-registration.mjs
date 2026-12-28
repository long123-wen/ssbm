/**
 * 个人报名通道回归测试
 * 覆盖：个人信息/照片必填、身份证校验、匿名照片魔数校验、与单位报名同表写入、
 *       重复报名拦截、已由单位报名拦截、赛事截止拦截、前端身份证解析
 */
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundlePath = path.join(root, '.tmp/test-individual-registration-bundle.mjs');

await build({ bundle: true, platform: 'node', format: 'esm', outfile: bundlePath, entryPoints: [path.join(root, 'functions/_shared/individualRegistration.ts')] });
const mod = await import('file://' + bundlePath.replace(/\\/g, '/') + '?t=' + Date.now());

const SCHEMA = `
CREATE TABLE competitions (id TEXT PRIMARY KEY, name TEXT, status TEXT, start_date TEXT, end_date TEXT, registration_deadline TEXT, force_open INTEGER DEFAULT 0, liability_required INTEGER DEFAULT 1, max_individual_events INTEGER DEFAULT 0, max_team_events INTEGER DEFAULT 0);
CREATE TABLE events (id TEXT PRIMARY KEY, competition_id TEXT, name TEXT, is_individual INTEGER DEFAULT 1, min_athletes INTEGER DEFAULT 1, max_athletes INTEGER DEFAULT 1);
CREATE TABLE event_groups (id TEXT PRIMARY KEY, event_id TEXT, name TEXT, gender TEXT, age_min INTEGER, age_max INTEGER, max_registrations INTEGER, current_count INTEGER DEFAULT 0);
CREATE TABLE clubs (id TEXT PRIMARY KEY, username TEXT UNIQUE, password_hash TEXT, club_name TEXT, contact_name TEXT, phone TEXT, is_approved INTEGER DEFAULT 1, created_at TEXT, updated_at TEXT);
CREATE TABLE team_profiles (id TEXT PRIMARY KEY, club_id TEXT, competition_id TEXT, team_name TEXT, slogan TEXT, logo_url TEXT, max_athletes INTEGER, created_at TEXT, updated_at TEXT, UNIQUE(club_id,competition_id,team_name));
CREATE TABLE coaches (id TEXT PRIMARY KEY, club_id TEXT, competition_id TEXT, name TEXT);
CREATE TABLE athletes (id TEXT PRIMARY KEY, club_id TEXT, competition_id TEXT, team_profile_id TEXT, name TEXT, gender TEXT, birth_date TEXT, id_card TEXT, phone TEXT, avatar_url TEXT, id_card_photo TEXT, created_at TEXT, updated_at TEXT, UNIQUE(competition_id,id_card));
CREATE TABLE liability_agreements (id TEXT PRIMARY KEY, club_id TEXT, competition_id TEXT, team_profile_id TEXT, signer_name TEXT, signer_role TEXT, agreement_version TEXT, signed_at TEXT, created_at TEXT, updated_at TEXT, UNIQUE(competition_id,team_profile_id));
CREATE TABLE registrations (id TEXT PRIMARY KEY, competition_id TEXT, club_id TEXT, team_profile_id TEXT, club_name TEXT, event_id TEXT, event_name TEXT, group_id TEXT, group_name TEXT, athletes TEXT, coach_id TEXT, coach_name TEXT, status TEXT, reject_reason TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE registration_athletes (registration_id TEXT, athlete_id TEXT);
CREATE TABLE registration_state_transitions (id TEXT PRIMARY KEY, registration_type TEXT CHECK(registration_type IN ('club','individual')), registration_id TEXT, from_status TEXT, to_status TEXT CHECK(to_status IN ('pending','confirmed','rejected')), reason TEXT, actor_type TEXT NOT NULL CHECK(actor_type IN ('club','admin','system')), actor_id TEXT, request_id TEXT NOT NULL, created_at TEXT);
CREATE TABLE limit_configs (id TEXT PRIMARY KEY, competition_id TEXT, scope TEXT, target_id TEXT, max_registrations INTEGER);
CREATE TABLE team_event_limits (id TEXT PRIMARY KEY, competition_id TEXT, team_key TEXT, event_id TEXT, group_id TEXT, max_registrations INTEGER);
CREATE TABLE audit_logs (id TEXT PRIMARY KEY, actor_type TEXT, actor_id TEXT, action TEXT, table_name TEXT, record_id TEXT, request_id TEXT, metadata TEXT, created_at TEXT);
CREATE TABLE workflow_idempotency (actor_type TEXT, actor_id TEXT, idempotency_key TEXT, operation TEXT, response_status INTEGER, response_json TEXT);
CREATE TABLE app_configs (id TEXT PRIMARY KEY NOT NULL, config_key TEXT NOT NULL UNIQUE, config_value TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
`;

function makeIdCard(prefix17) {
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const map = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
  let sum = 0;
  for (let i = 0; i < 17; i += 1) sum += Number(prefix17[i]) * weights[i];
  return prefix17 + map[sum % 11];
}
const ID_A = makeIdCard('37140220210501122'); // 偶数 → female
const ID_B = makeIdCard('37140220200315233');

const AVATAR_URL = '/api/storage/athlete-avatars/object/individual/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/avatar.jpg';
const ID_CARD_URL = '/api/storage/athlete-avatars/object/individual/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/idcard.jpg';

function makeEnv() {
  const db = new DatabaseSync(':memory:');
  db.exec(SCHEMA);
  // 夹具日期相对当前时间生成，避免测试随时间推移因固定截止日过期而失效
  const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  db.prepare(`INSERT INTO competitions (id,name,status,start_date,end_date,registration_deadline,force_open,liability_required) VALUES (?,?,?,?,?,?,?,?)`)
    .run('comp-1', '测试赛事', 'open', day(30), day(32), day(20), 0, 1);
  db.prepare(`INSERT INTO events (id,competition_id,name,is_individual,min_athletes,max_athletes) VALUES (?,?,?,?,?,?)`)
    .run('ev-1', 'comp-1', '30秒单摇跳', 1, 1, 1);
  db.prepare(`INSERT INTO events (id,competition_id,name,is_individual,min_athletes,max_athletes) VALUES (?,?,?,?,?,?)`)
    .run('ev-2', 'comp-1', '1分钟并脚跳', 1, 1, 1);
  db.prepare(`INSERT INTO event_groups (id,event_id,name,gender,age_min,age_max,max_registrations) VALUES (?,?,?,?,?,?,?)`)
    .run('grp-1', 'ev-1', '儿童甲组女子组', 'female', 4, 6, 0);
  db.prepare(`INSERT INTO event_groups (id,event_id,name,gender,age_min,age_max,max_registrations) VALUES (?,?,?,?,?,?,?)`)
    .run('grp-2', 'ev-2', '儿童甲组女子组', 'female', 4, 6, 0);
  const r2 = new Map();
  r2.set('athlete-avatars/individual/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/avatar.jpg', new Uint8Array([0xff, 0xd8, 0xff]));
  r2.set('athlete-avatars/individual/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/idcard.jpg', new Uint8Array([0xff, 0xd8, 0xff]));

  const d1 = {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        bind(...args) {
          return {
            first: async () => stmt.get(...args) ?? null,
            all: async () => ({ results: stmt.all(...args) }),
            run: async () => stmt.run(...args),
            _exec: () => stmt.run(...args),
          };
        },
      };
    },
    async batch(statements) {
      db.exec('BEGIN');
      try {
        for (const s of statements) s._exec();
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
  const env = {
    REGISTRATION_DB: d1,
    REGISTRATION_MEDIA: {
      get: async key => r2.get(key) || null,
      put: async (key, bytes) => { r2.set(key, bytes); },
    },
  };
  return { env, db, r2 };
}

function request(body) {
  return new Request('https://www.ropejumpcpy.top/api/individual/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function validBody(overrides = {}) {
  return {
    competitionId: 'comp-1',
    name: '王小花',
    gender: 'female',
    birthDate: '2021-05-01',
    idCard: ID_A,
    phone: '13800138000',
    avatarUrl: AVATAR_URL,
    idCardPhoto: ID_CARD_URL,
    agreed: true,
    items: [{ eventId: 'ev-1', groupId: 'grp-1' }],
    ...overrides,
  };
}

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
async function expectCode(fn, code) {
  try { await fn(); } catch (err) {
    if (err.code !== code) throw new Error(`期望 ${code}，实际 ${err.code || err.message}`);
    return;
  }
  throw new Error(`期望抛出 ${code}，但执行成功`);
}

console.log('个人报名通道:');

test('身份证校验位错误被拦截', () => {
  const bad = ID_A.slice(0, 17) + (ID_A[17] === 'X' ? '1' : 'X');
  assert.throws(() => mod.parseIndividualPayload(validBody({ idCard: bad })), /校验位/);
});

test('免冠照片缺失被拦截（PHOTO_REQUIRED）', () => {
  assert.throws(() => mod.parseIndividualPayload(validBody({ avatarUrl: '' })), /免冠照片/);
});

test('身份证照片缺失被拦截（PHOTO_REQUIRED）', () => {
  assert.throws(() => mod.parseIndividualPayload(validBody({ idCardPhoto: '' })), /身份证照片/);
});

test('伪造照片 URL 被拦截', () => {
  assert.throws(() => mod.parseIndividualPayload(validBody({ avatarUrl: 'https://evil.example/a.jpg' })), /免冠照片/);
});

test('未勾选责任书被拦截', () => {
  assert.throws(() => mod.parseIndividualPayload(validBody({ agreed: false })), /责任书/);
});

test('重复项目组被拦截', () => {
  const items = [{ eventId: 'ev-1', groupId: 'grp-1' }, { eventId: 'ev-1', groupId: 'grp-1' }];
  assert.throws(() => mod.parseIndividualPayload(validBody({ items })), /重复选择/);
});

await testAsync('匿名照片上传校验 JPEG 魔数并写入 R2', async () => {
  const { env, r2 } = makeEnv();
  const jpeg = new Uint8Array(256);
  jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
  const base64 = Buffer.from(jpeg).toString('base64');
  const req = new Request('https://www.ropejumpcpy.top/api/individual/photo', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ competitionId: 'comp-1', kind: 'avatar', base64, contentType: 'image/jpeg' }),
  });
  const res = await mod.uploadIndividualPhoto(req, env, 'req-1');
  assert.equal(res.status, 201);
  assert.match(res.data.url, /^\/api\/storage\/athlete-avatars\/object\/individual\/[a-f0-9-]+\/avatar\.jpg$/);
  assert.ok(r2.has(`athlete-avatars/${res.data.url.slice('/api/storage/athlete-avatars/object/'.length)}`));
});

await testAsync('拒绝伪造图片魔数', async () => {
  const { env } = makeEnv();
  const fake = Buffer.alloc(256, 0x41).toString('base64');
  const req = new Request('https://www.ropejumpcpy.top/api/individual/photo', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ competitionId: 'comp-1', kind: 'avatar', base64: fake, contentType: 'image/jpeg' }),
  });
  await expectCode(() => mod.uploadIndividualPhoto(req, env, 'req-2'), 'INVALID_IMAGE_TYPE');
});

await testAsync('个人报名写入与单位报名同一套业务表', async () => {
  const { env, db } = makeEnv();
  const res = await mod.submitIndividualRegistration(request(validBody()), env, 'req-3');
  assert.equal(res.status, 201);
  assert.equal(res.data.created, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM clubs').get().c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM team_profiles').get().c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM athletes').get().c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM liability_agreements').get().c, 1);
  const reg = db.prepare('SELECT * FROM registrations').get();
  assert.equal(reg.competition_id, 'comp-1');
  assert.equal(reg.club_name, '个人');
  assert.equal(reg.event_id, 'ev-1');
  assert.equal(reg.status, 'confirmed');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM registration_athletes').get().c, 1);
  const tr = db.prepare('SELECT * FROM registration_state_transitions').get();
  assert.equal(tr.registration_type, 'individual');
  const club = db.prepare('SELECT * FROM clubs').get();
  assert.equal(club.club_name, '个人');
  assert.equal(db.prepare('SELECT * FROM team_profiles').get().team_name, '个人');
  assert.match(club.password_hash, /^disabled\$/);
});

await testAsync('同一人同赛事重复项目被拦截', async () => {
  const { env } = makeEnv();
  await mod.submitIndividualRegistration(request(validBody()), env, 'req-4');
  await expectCode(() => mod.submitIndividualRegistration(request(validBody()), env, 'req-5'), 'DUPLICATE_ENTRY');
});

await testAsync('单位已报名的身份证不能走个人通道冒报', async () => {
  const { env, db } = makeEnv();
  db.prepare(`INSERT INTO clubs (id,username,password_hash,club_name,contact_name,phone) VALUES ('club-x','club-x','hash','测试学校','张老师','13900139000')`).run();
  db.prepare(`INSERT INTO team_profiles (id,club_id,competition_id,team_name) VALUES ('team-x','club-x','comp-1','测试学校一队')`).run();
  db.prepare(`INSERT INTO athletes (id,club_id,competition_id,team_profile_id,name,gender,birth_date,id_card,avatar_url,id_card_photo) VALUES ('ath-x','club-x','comp-1','team-x','王小花','female','2021-05-01',?,?,?)`)
    .run(ID_A, AVATAR_URL, ID_CARD_URL);
  await expectCode(() => mod.submitIndividualRegistration(request(validBody()), env, 'req-6'), 'ALREADY_REGISTERED_BY_CLUB');
});

await testAsync('已截止赛事拒绝个人报名', async () => {
  const { env, db } = makeEnv();
  db.prepare(`UPDATE competitions SET registration_deadline = '2020-01-01' WHERE id = 'comp-1'`).run();
  await expectCode(() => mod.submitIndividualRegistration(request(validBody()), env, 'req-7'), 'DEADLINE_PASSED');
});

await testAsync('照片 R2 对象缺失被拒绝', async () => {
  const { env, r2 } = makeEnv();
  r2.delete('athlete-avatars/individual/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/avatar.jpg');
  await expectCode(() => mod.submitIndividualRegistration(request(validBody()), env, 'req-8'), 'PHOTO_REQUIRED');
});

await testAsync('已有个人账号追加项目时复用账号与运动员，不重复建档', async () => {
  const { env, db } = makeEnv();
  const first = await mod.submitIndividualRegistration(request(validBody()), env, 'req-9');
  const second = await mod.submitIndividualRegistration(request(validBody({ items: [{ eventId: 'ev-2', groupId: 'grp-2' }] })), env, 'req-10');
  assert.equal(second.status, 201);
  assert.equal(second.data.clubId, first.data.clubId);
  assert.equal(second.data.athleteId, first.data.athleteId);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM clubs').get().c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM athletes').get().c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM registrations').get().c, 2);
});

function queryRequest(body) {
  return new Request('https://www.ropejumpcpy.top/api/individual/query', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

await testAsync('凭身份证号+手机号查询到本人全部个人报名项目', async () => {
  const { env } = makeEnv();
  await mod.submitIndividualRegistration(request(validBody({ items: [
    { eventId: 'ev-1', groupId: 'grp-1' }, { eventId: 'ev-2', groupId: 'grp-2' },
  ] })), env, 'req-11');
  const res = await mod.queryIndividualRegistration(queryRequest({ idCard: ID_A, phone: '13800138000' }), env, 'req-12');
  assert.equal(res.status, 200);
  assert.equal(res.data.found, true);
  assert.equal(res.data.name, '王小花');
  assert.equal(res.data.idCardMasked, `${ID_A.slice(0, 6)}********${ID_A.slice(-4)}`);
  assert.equal(res.data.phoneMasked, '138****8000');
  assert.equal(res.data.records.length, 1);
  assert.equal(res.data.records[0].competitionName, '测试赛事');
  assert.equal(res.data.records[0].items.length, 2);
  assert.ok(res.data.records[0].items.every(i => i.status === 'confirmed' && i.statusLabel === '报名成功'));
  assert.ok(!JSON.stringify(res.data).includes('avatar_url') && !JSON.stringify(res.data).includes('id_card_photo'));
});

await testAsync('手机号不匹配时查不到记录', async () => {
  const { env } = makeEnv();
  await mod.submitIndividualRegistration(request(validBody()), env, 'req-13');
  const res = await mod.queryIndividualRegistration(queryRequest({ idCard: ID_A, phone: '13900139000' }), env, 'req-14');
  assert.equal(res.data.found, false);
  assert.equal(res.data.records.length, 0);
});

await testAsync('单位报名的身份证不会被个人查询接口返回', async () => {
  const { env, db } = makeEnv();
  db.prepare(`INSERT INTO clubs (id,username,password_hash,club_name,contact_name,phone) VALUES ('club-x','club-x','hash','测试学校','张老师','13900139000')`).run();
  db.prepare(`INSERT INTO team_profiles (id,club_id,competition_id,team_name) VALUES ('team-x','club-x','comp-1','测试学校一队')`).run();
  db.prepare(`INSERT INTO athletes (id,club_id,competition_id,team_profile_id,name,gender,birth_date,id_card,phone,avatar_url,id_card_photo) VALUES ('ath-x','club-x','comp-1','team-x','王小花','female','2021-05-01',?,?,?,?)`)
    .run(ID_A, '13800138000', AVATAR_URL, ID_CARD_URL);
  db.prepare(`INSERT INTO registrations (id,competition_id,club_id,team_profile_id,club_name,event_id,event_name,group_id,group_name,athletes,status,created_at,updated_at)
    VALUES ('reg-x','comp-1','club-x','team-x','测试学校','ev-1','30秒单摇跳','grp-1','儿童甲组女子组','[]','confirmed','2026-12-26T00:00:00Z','2026-12-26T00:00:00Z')`).run();
  const res = await mod.queryIndividualRegistration(queryRequest({ idCard: ID_A, phone: '13800138000' }), env, 'req-15');
  assert.equal(res.data.found, false);
});

await testAsync('查询接口校验身份证与手机号格式', async () => {
  const { env } = makeEnv();
  await expectCode(() => mod.queryIndividualRegistration(queryRequest({ idCard: '123', phone: '13800138000' }), env, 'req-16'), 'INVALID_ID_CARD');
  await expectCode(() => mod.queryIndividualRegistration(queryRequest({ idCard: ID_A, phone: '123' }), env, 'req-17'), 'INVALID_PHONE');
});

// 一体开关：个人报名 + 个人报名查询同时受控
const adminActor = { role: 'admin', userId: 'admin-1', sessionId: 'sess-1', expiresAt: new Date(Date.now() + 60000).toISOString() };
function configRequest(enabled) {
  return new Request('https://www.ropejumpcpy.top/api/admin/individual-channel', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
  });
}

await testAsync('开关配置不存在时默认开启', async () => {
  const { env } = makeEnv();
  assert.equal((await mod.getIndividualChannelConfig(env)).data.enabled, true);
  assert.equal(await mod.isIndividualChannelEnabled(env), true);
});

await testAsync('管理员关闭开关后三个个人接口统一返回 INDIVIDUAL_CHANNEL_DISABLED', async () => {
  const { env, db } = makeEnv();
  const res = await mod.setIndividualChannelConfig(configRequest(false), env, adminActor, 'req-18');
  assert.equal(res.status, 200);
  assert.equal(res.data.enabled, false);
  assert.equal((await mod.getIndividualChannelConfig(env)).data.enabled, false);
  assert.equal(db.prepare('SELECT config_value FROM app_configs WHERE config_key = ?').get(mod.INDIVIDUAL_CHANNEL_CONFIG_KEY).config_value, '0');

  const jpeg = new Uint8Array(256);
  jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
  const photoReq = new Request('https://www.ropejumpcpy.top/api/individual/photo', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ competitionId: 'comp-1', kind: 'avatar', base64: Buffer.from(jpeg).toString('base64'), contentType: 'image/jpeg' }),
  });
  await expectCode(() => mod.uploadIndividualPhoto(photoReq, env, 'req-19'), 'INDIVIDUAL_CHANNEL_DISABLED');
  await expectCode(() => mod.submitIndividualRegistration(request(validBody()), env, 'req-20'), 'INDIVIDUAL_CHANNEL_DISABLED');
  await expectCode(() => mod.queryIndividualRegistration(queryRequest({ idCard: ID_A, phone: '13800138000' }), env, 'req-21'), 'INDIVIDUAL_CHANNEL_DISABLED');
});

await testAsync('开关重新开启后报名与查询恢复正常，已有数据保留', async () => {
  const { env, db } = makeEnv();
  await mod.submitIndividualRegistration(request(validBody()), env, 'req-22');
  const off = await mod.setIndividualChannelConfig(configRequest(false), env, adminActor, 'req-23');
  assert.equal(off.data.enabled, false);
  const on = await mod.setIndividualChannelConfig(configRequest(true), env, adminActor, 'req-24');
  assert.equal(on.data.enabled, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM registrations').get().c, 1);
  const res = await mod.queryIndividualRegistration(queryRequest({ idCard: ID_A, phone: '13800138000' }), env, 'req-25');
  assert.equal(res.data.found, true);
  assert.equal(res.data.records.length, 1);
});

await testAsync('开关参数非布尔值被拦截', async () => {
  const { env } = makeEnv();
  await expectCode(() => mod.setIndividualChannelConfig(configRequest('0'), env, adminActor, 'req-26'), 'INVALID_FIELD');
});

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (failed) process.exit(1);
