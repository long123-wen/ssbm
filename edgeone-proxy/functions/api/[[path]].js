/**
 * EdgeOne Makers 同源 API 代理
 *
 * 把 /api/* 原样转发到 Cloudflare Pages 生产后端（www.ropejumpcpy.top），
 * 使 Makers 上的前端与后端保持同源，Cookie（SameSite=Lax）与自定义头
 * （X-RJ-Portal / Idempotency-Key / X-Upsert）均可正常工作。
 * Cloudflare 侧代码、D1、R2、KV 完全不变。
 */
const UPSTREAM = 'https://www.ropejumpcpy.top';

export async function onRequest(context) {
  const req = context.request;
  const url = new URL(req.url);
  const target = UPSTREAM + url.pathname + url.search;

  const headers = new Headers(req.headers);
  headers.delete('host');
  // 同源请求经代理后，原始 Origin 属于 EdgeOne 域名，Cloudflare 侧
  // allowedOrigin() 会拒绝；剥离后后端按同源请求处理，不影响鉴权。
  headers.delete('origin');
  headers.delete('referer');

  const init = { method: req.method, headers, redirect: 'manual' };
  if (!['GET', 'HEAD'].includes(req.method.toUpperCase())) {
    init.body = await req.arrayBuffer();
  }

  const res = await fetch(target, init);
  const out = new Headers(res.headers);
  out.delete('content-encoding');
  out.delete('transfer-encoding');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
}
