/**
 * 配置微信小程序服务器域名（request / uploadFile / downloadFile）
 *
 * 微信官方对「代开发小程序」提供两种配置方式：
 *   方式一 modify_domain        —— 需先把域名登记到第三方平台的服务器域名列表
 *   方式二 modify_domain_directly —— **无需登记到第三方平台**，可直接为授权小程序配置
 * 本脚本按 方式二 → 方式一 的顺序自动尝试。
 *
 * 前提：具备第三方平台代该小程序调用所需的 authorizer_access_token
 *      （或 component_access_token，取决于平台实现）。
 *
 * 用法：
 *   node scripts/configure-miniprogram-domain.mjs --token <access_token>
 *   node scripts/configure-miniprogram-domain.mjs --token <access_token> --check
 *   COMPONENT_ACCESS_TOKEN=xxx node scripts/configure-miniprogram-domain.mjs
 *
 * ⚠️ 关键：域名配好后**必须重新发布小程序**才会真正生效
 *    （官方原文：「配置成功后，需要发布上线后才会真正生效」）。
 */
const DOMAIN = 'https://www.dztsbmxt.top';
const APPID = 'wx8e248848aa48527f';
const API_DIRECT = 'https://api.weixin.qq.com/wxa/modify_domain_directly';
const API_NORMAL = 'https://api.weixin.qq.com/wxa/modify_domain';

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : '';
}

const token =
  arg('token') || process.env.AUTHORIZER_ACCESS_TOKEN || process.env.COMPONENT_ACCESS_TOKEN || '';
const checkOnly = process.argv.includes('--check');
const force = arg('mode'); // 'direct' | 'normal'，不传则自动

if (!token) {
  console.error('缺少 access_token');
  console.error('用法: node scripts/configure-miniprogram-domain.mjs --token <authorizer_access_token> [--check]');
  console.error('或设置环境变量 AUTHORIZER_ACCESS_TOKEN / COMPONENT_ACCESS_TOKEN');
  process.exit(1);
}

const ERRCODE_HINTS = {
  40001: 'access_token 无效或已过期',
  40007: '域名格式不合法（需 https 开头、无路径、无端口、无末尾斜杠）',
  45082: '该域名未完成 ICP 备案',
  61007: '该域名未登记到第三方平台的服务器域名列表（方式一需要；可改用方式二 modify_domain_directly）',
  85015: '该账号不是小程序账号',
  85016: '域名数量超限制',
  86100: 'URL 协议头有误',
  86101: '不支持配置 api.weixin.qq.com',
  86102: '每月只能修改 50 次，已超限',
  48001: 'api.weixin.qq.com 不能被配置为服务器域名',
};

async function callApi(url, body) {
  const res = await fetch(`${url}?access_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { errcode: -1, errmsg: text.slice(0, 200) };
  }
}

/** 方式二：快速配置，无需登记到第三方平台 */
async function viaDirect(action) {
  return callApi(API_DIRECT, {
    action,
    requestdomain: [DOMAIN],
    wsrequestdomain: [],
    uploaddomain: [DOMAIN],
    downloaddomain: [DOMAIN],
    udpdomain: [],
    tcpdomain: [],
  });
}

/** 方式一：需域名已登记到第三方平台 */
async function viaNormal(action) {
  return callApi(API_NORMAL, {
    action,
    requestdomain: [DOMAIN],
    wsrequestdomain: [],
    uploaddomain: [DOMAIN],
    downloaddomain: [DOMAIN],
  });
}

function report(label, j) {
  if (j.errcode) {
    console.log(`❌ ${label} 失败: ${j.errcode} ${j.errmsg}`);
    if (ERRCODE_HINTS[j.errcode]) console.log(`   → ${ERRCODE_HINTS[j.errcode]}`);
    return false;
  }
  console.log(`✅ ${label} 成功: ${j.errmsg || 'ok'}`);
  const dom = j.requestdomain || j.request_domain;
  if (dom) console.log('   当前 request 合法域名:', JSON.stringify(dom));
  return true;
}

async function main() {
  const action = checkOnly ? 'get' : 'set';
  console.log(`${checkOnly ? '查询' : '配置'}服务器域名 ${DOMAIN}（AppID ${APPID}）\n`);

  const order =
    force === 'normal'
      ? [['方式一 modify_domain', viaNormal]]
      : force === 'direct'
        ? [['方式二 modify_domain_directly', viaDirect]]
        : [
            ['方式二 modify_domain_directly', viaDirect],
            ['方式一 modify_domain', viaNormal],
          ];

  for (const [label, fn] of order) {
    const j = await fn(action);
    if (report(label, j)) {
      if (!checkOnly) {
        console.log('\n下一步：重新发布小程序，域名才会生效（官方要求发布后才真正生效）。');
        console.log('在 WorkBuddy 小程序预览面板右上角「分享 / Share」→ 重新发布。');
      }
      return;
    }
    console.log('   尝试下一种方式…\n');
  }

  console.error('\n两种方式都失败，请根据上方错误码排查。');
  process.exit(1);
}

main().catch((e) => {
  console.error('请求异常:', e.message);
  process.exit(1);
});
