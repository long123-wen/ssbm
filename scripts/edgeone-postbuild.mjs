/**
 * EdgeOne Makers 构建后处理（仅由 edgeone.json 的 buildCommand 调用）
 *
 * Cloudflare Pages 的构建命令仍是 `npm run build`，不会执行本脚本，
 * 因此生产环境的 dist/functions（Cloudflare Pages Functions）逐字节不变。
 *
 * Makers 不能执行 Cloudflare Functions（缺 D1/R2/KV 绑定，会白屏），
 * 所以这里把 dist/functions 整体替换为 Makers 专用的同源 /api/* 代理函数：
 * 前端与后端保持同源，数据请求转发到 Cloudflare 权威源站。
 */
import { cp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const dest = path.join(root, 'dist', 'functions');
const proxySrc = path.join(root, 'edgeone-proxy', 'functions');

if (!existsSync(proxySrc)) {
  throw new Error(`[edgeone-postbuild] 缺少代理函数目录: ${proxySrc}`);
}

await rm(dest, { recursive: true, force: true });
await mkdir(dest, { recursive: true });
await cp(proxySrc, dest, { recursive: true });
console.log('[edgeone-postbuild] 已用 Makers 同源代理函数替换 dist/functions');
