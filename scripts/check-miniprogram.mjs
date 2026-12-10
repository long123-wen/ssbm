/**
 * 小程序工程完整性自检
 *
 * 检查微信开发者工具会直接报错的问题：
 *  - 页面 js/json/wxml/wxss 四件套是否齐全
 *  - tabBar 页面是否在 app.json 的 pages 列表里
 *  - 各页面 json 是否合法
 *  - WXML 的 {{ }} 插值是否配对
 *  - JS 里 require() 的相对路径是否存在
 *  - app.json 引用的 sitemap 是否存在
 *
 * 用法：npm run mp:check
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const MP = path.join(ROOT, 'miniprogram');
const errors = [];
const warns = [];

function rel(p) {
  return path.relative(ROOT, p).replace(/\\/g, '/');
}

// 1. 读 app.json
const appJsonPath = path.join(MP, 'app.json');
if (!existsSync(appJsonPath)) {
  console.error('❌ 找不到 miniprogram/app.json');
  process.exit(1);
}
let app;
try {
  app = JSON.parse(readFileSync(appJsonPath, 'utf8'));
} catch (e) {
  console.error('❌ app.json 解析失败: ' + e.message);
  process.exit(1);
}

// 2. 页面四件套
for (const page of app.pages || []) {
  for (const ext of ['js', 'json', 'wxml', 'wxss']) {
    const f = path.join(MP, page + '.' + ext);
    if (!existsSync(f)) errors.push(`缺少文件: ${rel(f)}`);
  }
}

// 3. tabBar
for (const t of (app.tabBar && app.tabBar.list) || []) {
  if (!(app.pages || []).includes(t.pagePath)) {
    errors.push(`tabBar 页面未注册到 pages: ${t.pagePath}`);
  }
}

// 4. 各页面 json 合法性
for (const page of app.pages || []) {
  const jf = path.join(MP, page + '.json');
  if (!existsSync(jf)) continue;
  try {
    JSON.parse(readFileSync(jf, 'utf8'));
  } catch (e) {
    errors.push(`JSON 非法: ${rel(jf)} — ${e.message}`);
  }
}

// 5. WXML 插值配对
for (const page of app.pages || []) {
  const wf = path.join(MP, page + '.wxml');
  if (!existsSync(wf)) continue;
  const s = readFileSync(wf, 'utf8');
  const open = (s.match(/\{\{/g) || []).length;
  const close = (s.match(/\}\}/g) || []).length;
  if (open !== close) {
    errors.push(`WXML 插值不配对: ${rel(wf)} ({{=${open} }}=${close})`);
  }
}

// 6. require 相对路径
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) {
      return e.name === 'node_modules' || e.name === '.workbuddy' ? [] : walk(f);
    }
    return f.endsWith('.js') ? [f] : [];
  });
}
const jsFiles = walk(MP);
for (const f of jsFiles) {
  const s = readFileSync(f, 'utf8');
  const re = /require\(['"]([^'"]+)['"]\)/g;
  let m;
  while ((m = re.exec(s))) {
    const r = m[1];
    if (!r.startsWith('.')) continue;
    const base = path.resolve(path.dirname(f), r);
    if (!existsSync(base) && !existsSync(base + '.js')) {
      errors.push(`require 目标缺失: ${rel(f)} → ${r}`);
    }
  }
}

// 7. sitemap
if (app.sitemapLocation && !existsSync(path.join(MP, app.sitemapLocation))) {
  errors.push(`sitemap 缺失: ${app.sitemapLocation}`);
}

// 8. appid 不能还是游客模式（发布前必须换成真实 AppID）
const pc = path.join(MP, 'project.config.json');
if (existsSync(pc)) {
  const cfg = JSON.parse(readFileSync(pc, 'utf8'));
  if (!cfg.appid || cfg.appid === 'touristappid') {
    warns.push('appid 仍是 touristappid（游客模式），正式发布前必须替换为真实 AppID');
  }
}

// 9. WXML 事件绑定 → JS 方法（含 Behavior 注入的方法）
//    真机上 WXML 绑定了不存在的方法会直接报错，必须在提交前拦截。
function extractObjectBlock(source, key) {
  const idx = source.indexOf(key + ':');
  if (idx < 0) return '';
  const open = source.indexOf('{', idx);
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  return '';
}
function methodNames(source) {
  const names = new Set();
  const re = /(?:^|[,{\s])([A-Za-z_$][\w$]*)\s*:\s*function\b/gm;
  let m;
  while ((m = re.exec(source))) names.add(m[1]);
  const re2 = /^\s{2}([A-Za-z_$][\w$]*)\s*\(/gm;
  while ((m = re2.exec(source))) names.add(m[1]);
  return names;
}
// 收集所有 Behavior 文件里 methods 块的方法名（当前场景页面只注入 pageBehavior）
const behaviorMethods = new Set();
for (const f of jsFiles) {
  if (!/[\\/]utils[\\/].*Behavior\.js$/.test(f)) continue;
  const s = readFileSync(f, 'utf8');
  const block = extractObjectBlock(s, 'methods');
  methodNames(block).forEach((n) => behaviorMethods.add(n));
}
for (const page of app.pages || []) {
  const wf = path.join(MP, page + '.wxml');
  const jf = path.join(MP, page + '.js');
  if (!existsSync(wf) || !existsSync(jf)) continue;
  const wxml = readFileSync(wf, 'utf8');
  const js = readFileSync(jf, 'utf8');
  const available = methodNames(js);
  behaviorMethods.forEach((n) => available.add(n));
  const handlerRe = /\b(?:bind|catch):?[A-Za-z]+\s*=\s*"([^"]+)"/g;
  let hm;
  while ((hm = handlerRe.exec(wxml))) {
    const handler = hm[1];
    if (!handler || handler.indexOf('{{') >= 0) continue;
    if (!available.has(handler)) {
      errors.push(`事件方法缺失: ${rel(wf)} → "${handler}" 未在页面 JS 或 Behavior 中定义`);
    }
  }
}

if (warns.length) {
  console.log('⚠️  提醒：');
  warns.forEach((w) => console.log('   ' + w));
}
if (errors.length) {
  console.log('\n❌ 发现 ' + errors.length + ' 个问题：');
  errors.forEach((e) => console.log('   ' + e));
  process.exit(1);
}
console.log(`✅ 小程序工程检查通过（页面 ${(app.pages || []).length} 个 / JS ${jsFiles.length} 个）`);
