/**
 * 验证小程序经「平台反向代理」访问后端的完整链路。
 *
 * 链路：小程序 → 平台域名(+sharecode) → 平台代理 → Cloudflare Pages 后端
 *
 * 用法：node miniprogram/test/proxy-test.cjs
 */
const https = require('https');
const http = require('http');

const PROXY = 'https://rope-jump-registration-mp-73436.app.workbuddy.host';
const SHARE = 'SFXOK6XUSD';
const DIRECT = 'https://www.ropejumpcpy.top';

function req(url, method, headers, body) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const r = lib.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method: method || 'GET',
        headers: headers || {},
        timeout: 45000,
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode, body: data }));
      }
    );
    r.on('timeout', () => {
      r.destroy();
      resolve({ status: 0, body: 'TIMEOUT' });
    });
    r.on('error', (e) => resolve({ status: 0, body: e.message }));
    if (body) r.write(body);
    r.end();
  });
}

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

(async () => {
  console.log('\n=== 平台反向代理链路验证 ===\n');

  console.log('[1] 代理健康检查');
  const h = await req(`${PROXY}/proxy-health?sharecode=${SHARE}`, 'GET');
  check('代理可达', h.status === 200, 'HTTP=' + h.status);
  check('返回 JSON', h.body.trim().startsWith('{'), h.body.slice(0, 80));

  console.log('\n[2] 经代理登录');
  const login = await req(
    `${PROXY}/api/auth/club/login?sharecode=${SHARE}`,
    'POST',
    { 'Content-Type': 'application/json', 'X-Client': 'miniprogram' },
    JSON.stringify({ username: '小程序测试单位', password: 'RjTest@2026' })
  );
  check('登录 HTTP 200', login.status === 200, 'HTTP=' + login.status);
  let token = null;
  try {
    const j = JSON.parse(login.body);
    check('登录成功', !j.error, j.error ? j.error.message : 'ok');
    token = j.data && j.data.token;
    check('拿到 token', !!token, token ? token.slice(0, 12) + '…' : '无');
  } catch (e) {
    check('响应是 JSON', false, login.body.slice(0, 100));
  }

  console.log('\n[3] 经代理查数据（Bearer 认证）');
  if (token) {
    const q = await req(
      `${PROXY}/api/data/competitions/query?sharecode=${SHARE}`,
      'POST',
      // 经平台代理时网关会替换标准 Authorization，必须用自定义头
      { 'Content-Type': 'application/json', 'x-rj-authorization': token, 'X-Client': 'miniprogram' },
      JSON.stringify({ action: 'select', columns: 'id,name', filters: [] })
    );
    check('查询 HTTP 200', q.status === 200, 'HTTP=' + q.status);
    try {
      const j = JSON.parse(q.body);
      check('查询成功', !j.error, j.error ? j.error.message : 'ok');
      check('返回赛事数据', Array.isArray(j.data) && j.data.length > 0, (j.data || []).length + ' 条');
    } catch (e) {
      check('响应是 JSON', false, q.body.slice(0, 100));
    }
  }

  console.log('\n[3b] 经代理查队伍（归属过滤验证）');
  if (token) {
    const tm = await req(
      `${PROXY}/api/data/team_profiles/query?sharecode=${SHARE}`,
      'POST',
      { 'Content-Type': 'application/json', 'x-rj-authorization': token, 'X-Client': 'miniprogram' },
      JSON.stringify({ action: 'select', columns: 'id,team_name', filters: [] })
    );
    check('队伍查询 HTTP 200', tm.status === 200, 'HTTP=' + tm.status);
    try {
      const j = JSON.parse(tm.body);
      check('队伍查询成功（归属过滤生效）', !j.error, j.error ? j.error.message : 'ok');
      check('返回队伍数据', Array.isArray(j.data) && j.data.length > 0, (j.data || []).length + ' 支');
    } catch (e) {
      check('响应是 JSON', false, tm.body.slice(0, 100));
    }
  }

  console.log('\n[4] 代理与直连结果一致性');
  const direct = await req(
    `${DIRECT}/api/auth/club/login`,
    'POST',
    { 'Content-Type': 'application/json', 'X-Client': 'miniprogram' },
    JSON.stringify({ username: '小程序测试单位', password: 'RjTest@2026' })
  );
  let dOk = false;
  let pOk = false;
  try { dOk = !JSON.parse(direct.body).error; } catch (e) {}
  try { pOk = !JSON.parse(login.body).error; } catch (e) {}
  check('直连与代理都登录成功', dOk && pOk, 'direct=' + dOk + ' proxy=' + pOk);

  console.log('\n=== 结果: ' + pass + ' 通过, ' + fail + ' 失败 ===\n');
  process.exit(fail > 0 ? 1 : 0);
})();
