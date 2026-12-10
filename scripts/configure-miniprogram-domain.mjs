/**
 * 配置微信小程序服务器域名（request / uploadFile / downloadFile）
 *
 * 用微信官方接口 modify_domain，以第三方平台身份代小程序配置。
 * 前提：
 *   1. 该域名已登记到「微信开放平台 → 管理中心 → 第三方平台 → 开发信息 →
 *      小程序服务器域名」列表中（否则接口会报错）
 *   2. 具备第三方平台的 component_access_token
 *
 * 用法：
 *   node scripts/configure-miniprogram-domain.mjs --token <component_access_token>
 *   或
 *   COMPONENT_ACCESS_TOKEN=xxx node scripts/configure-miniprogram-domain.mjs
 *
 * 也支持 --check 只读查询当前生效的域名列表。
 */
import { execFileSync } from 'node:child_process';

const DOMAIN = 'https://www.dztsbmxt.top';
const APPID = 'wx8e248848aa48527f';
const API = 'https://api.weixin.qq.com/wxa/modify_domain';

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : '';
}

const token = arg('token') || process.env.COMPONENT_ACCESS_TOKEN || '';
const checkOnly = process.argv.includes('--check');

if (!token) {
  console.error('缺少 component_access_token');
  console.error('用法: node scripts/configure-miniprogram-domain.mjs --token <token> [--check]');
  console.error('或设置环境变量 COMPONENT_ACCESS_TOKEN');
  process.exit(1);
}

// 用平台自身的 component_access_token 调用；代小程序操作需 authorizer_access_token，
// 这里同时接受两种 token：由调用方按实际场景传入。
const authorizerToken = arg('authorizer-token') || process.env.AUTHORIZER_ACCESS_TOKEN || token;

async function callApi(accessToken) {
  const body = {
    action: checkOnly ? 'get' : 'set',
    requestdomain: [DOMAIN],
    wsrequestdomain: [],
    uploaddomain: [DOMAIN],
    downloaddomain: [DOMAIN],
  };
  const res = await fetch(`${API}?access_token=${encodeURIComponent(accessToken)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

async function main() {
  console.log(checkOnly ? '查询当前生效域名…' : `配置域名 ${DOMAIN} …`);
  const j = await callApi(authorizerToken);

  if (j.errcode) {
    console.error('❌ 失败:', j.errcode, j.errmsg);
    const hints = {
      40001: 'component_access_token 无效或已过期',
      61007: '该域名未登记到第三方平台的「小程序服务器域名」列表，需先在微信开放平台添加',
      40007: '域名格式不合法（需 https 开头、无路径、无端口、无末尾斜杠）',
      48001: 'api.weixin.qq.com 不能被配置为服务器域名',
    };
    if (hints[j.errcode]) console.error('   → ' + hints[j.errcode]);
    process.exit(1);
  }

  console.log('✅ 成功:', JSON.stringify(j, null, 2));
  if (!checkOnly) {
    console.log('\n现在可以在小程序里重试登录了。');
    console.log('若仍报 url not in domain list，请等待 5~10 分钟（微信 CDN 缓存）后重试。');
  }
}

main().catch((e) => {
  console.error('请求异常:', e.message);
  process.exit(1);
});
