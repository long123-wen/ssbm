/**
 * 小程序后端反向代理
 *
 * 背景：微信小程序受「服务器域名」白名单限制，只能请求白名单内的域名。
 * 本项目后端在 Cloudflare Pages（www.dztsbmxt.top），该域名需由第三方平台
 * （WorkBuddy）登记进白名单后才能被小程序访问。
 *
 * 本代理把请求转发到真实后端，部署到 WorkBuddy 平台域名下，
 * 小程序改为请求平台域名 —— 平台自己的域名天然在白名单内，无需额外配置。
 *
 * 环境变量：
 *   PORT        监听端口（平台注入）
 *   UPSTREAM    真实后端地址，默认 https://www.dztsbmxt.top
 *   PROXY_TOKEN 可选：请求需带 x-proxy-token 头（防止被当作开放代理滥用）
 */
const http = require('http');
const https = require('https');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 3000);
const UPSTREAM = (process.env.UPSTREAM || 'https://www.dztsbmxt.top').replace(/\/+$/, '');
const PROXY_TOKEN = process.env.PROXY_TOKEN || '';

/** 需要放行的响应头 */
const PASS_RESPONSE_HEADERS = [
  'content-type',
  'content-encoding',
  'cache-control',
  'etag',
  'last-modified',
  'x-request-id',
  'content-disposition',
  'content-length',
  'accept-ranges',
];

function log(...args) {
  console.log('[proxy]', ...args);
}

const server = http.createServer((req, res) => {
  // 可选的访问令牌校验
  if (PROXY_TOKEN && req.headers['x-proxy-token'] !== PROXY_TOKEN) {
    log('拒绝：缺少或错误的 x-proxy-token', req.method, req.url);
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Forbidden', code: 'PROXY_FORBIDDEN' } }));
    return;
  }

  // 健康检查
  if (req.url === '/proxy-health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, upstream: UPSTREAM }));
    return;
  }

  // 调试：回显收到的请求头，用于排查 Authorization 是否被中间层剥离
  if (req.url === '/proxy-echo-headers') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ headers: req.headers }, null, 2));
    return;
  }

  const target = new URL(UPSTREAM + req.url);
  // ⚠️ req.url 里的查询参数属于「代理自己的鉴权参数」（如 sharecode），
  // 不应该转发给真实后端 —— 否则后端会收到不认识的参数。
  // 真实后端需要的查询参数由客户端放在请求体或经 x-forwarded-query 指定。
  target.search = '';

  const parsed = target;
  const client = parsed.protocol === 'http:' ? http : https;

  const headers = { ...req.headers };
  delete headers.host;

  // ⚠️ 关键：WorkBuddy 平台的分享链接网关会把标准 Authorization 头
  // 替换成它自己的会话 token（sit_ 前缀），客户端的 Bearer token 会丢失，
  // 导致后端收到无效凭证而返回 "Read access denied"。
  // 规避：客户端把 token 放在 x-rj-authorization 自定义头里（自定义头能正常透传），
  // 代理在这里还原成标准 Authorization 再转发给真实后端。
  const clientToken = req.headers['x-rj-authorization'];
  if (clientToken) {
    headers.authorization = /^Bearer\s+/i.test(String(clientToken))
      ? String(clientToken)
      : 'Bearer ' + String(clientToken);
  }
  delete headers['x-rj-authorization'];
  // 告诉上游这是代理转发
  headers['x-forwarded-host'] = parsed.host;
  headers['x-forwarded-proto'] = parsed.protocol.replace(':', '');
  // 要求上游不压缩：代理层自己控制编码，避免 content-encoding 头与实际字节不一致
  // 导致小程序端拿到无法解压的响应体。
  delete headers['accept-encoding'];
  headers['accept-encoding'] = 'identity';

  const upstreamReq = client.request(
    {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.pathname + parsed.search,
      method: req.method,
      headers,
    },
    (upstreamRes) => {
      const outHeaders = {};
      for (const key of PASS_RESPONSE_HEADERS) {
        if (upstreamRes.headers[key] !== undefined) outHeaders[key] = upstreamRes.headers[key];
      }

      // 上游可能仍返回 gzip：此时必须解压并去掉 content-encoding，
      // 否则客户端拿到的字节与头不一致，小程序端解析必然失败。
      const encoding = String(upstreamRes.headers['content-encoding'] || '').toLowerCase();
      if (encoding.includes('gzip')) {
        const zlib = require('zlib');
        const chunks = [];
        upstreamRes.on('data', (c) => chunks.push(c));
        upstreamRes.on('end', () => {
          const raw = Buffer.concat(chunks);
          zlib.gunzip(raw, (err, plain) => {
            if (err) {
              log('解压失败:', err.message);
              res.writeHead(502, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: { message: '代理解压失败', code: 'PROXY_GUNZIP_ERROR' } }));
              return;
            }
            delete outHeaders['content-encoding'];
            delete outHeaders['content-length'];
            outHeaders['content-length'] = String(plain.length);
            res.writeHead(upstreamRes.statusCode || 502, outHeaders);
            res.end(plain);
          });
        });
        return;
      }

      res.writeHead(upstreamRes.statusCode || 502, outHeaders);
      upstreamRes.pipe(res);
    }
  );

  // 批量报名可能耗时较久，给足超时
  upstreamReq.setTimeout(120000, () => {
    log('上游超时:', req.method, req.url);
    upstreamReq.destroy(new Error('upstream timeout'));
  });

  upstreamReq.on('error', (err) => {
    log('上游错误:', err.message, req.method, req.url);
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: { message: '后端暂时不可用，请稍后重试', code: 'UPSTREAM_ERROR' },
        })
      );
    } else {
      res.destroy();
    }
  });

  req.pipe(upstreamReq);
});

server.listen(PORT, '0.0.0.0', () => {
  log(`代理已启动，监听 ${PORT}，上游 ${UPSTREAM}`);
});

process.on('SIGTERM', () => {
  log('收到 SIGTERM，关闭服务');
  server.close(() => process.exit(0));
});
