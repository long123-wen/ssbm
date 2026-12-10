/**
 * 审计 D1 表结构与 functions/_shared/db.ts 列白名单是否一致。
 *
 * 背景：迁移给表加了新列后，若忘记同步 db.ts 的 columns 白名单，
 * 前端写入该列会被后端拒绝（表现为「保存失败」），很难排查。
 * 真实案例：迁移 0017 加了 competitions.self_edit_deadline，
 * 但 db.ts 白名单没同步 → 管理端保存赛事一直失败。
 *
 * 用法：node scripts/audit-db-columns.mjs
 *
 * 实现说明：SQL 里把结果拼成 "表名:列名" 单列，避免多列 JSON 在不同
 * wrangler 版本下键名大小写不一致导致的解析问题。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DB = 'rope-jump-registration-d1-20260814';
const TMP = path.join(ROOT, '.tmp');
mkdirSync(TMP, { recursive: true });

// ── 1. 解析 db.ts 的列白名单 ──
const src = readFileSync(path.join(ROOT, 'functions/_shared/db.ts'), 'utf8');
const conf = {};
const tableRe = /(\w+):\s*\{([^{}]*)\}/g;
let tm;
while ((tm = tableRe.exec(src))) {
  const cm = /columns:\s*\[([^\]]+)\]/.exec(tm[2]);
  if (!cm) continue;
  conf[tm[1]] = cm[1].match(/'([^']+)'/g).map((x) => x.slice(1, -1));
}
if (!Object.keys(conf).length) {
  console.error('未能从 db.ts 解析出表配置');
  process.exit(1);
}

// ── 2. 拉取实际表结构（单列拼接，避免 JSON 键名差异） ──
// SQL 里避免使用 || 与 : —— Windows shell 会把 || 当管道、: 当驱动器符。
// 改用 printf 风格拼接（%s / %c），并且整条 SQL 不含空格敏感的特殊符号。
const SQL =
  "SELECT printf('%s:%s',m.name,p.name) FROM sqlite_master m, pragma_table_info(m.name) p " +
  "WHERE m.type='table' AND m.name NOT LIKE 'sqlite_%' AND m.name NOT LIKE '_cf_%' ORDER BY m.name";

// Windows 下 npx.cmd 需要 shell；但 shell:true 会把 SQL 按空格拆词。
// 解法：把整条 SQL 包在双引号里作为一个参数传给 cmd（cmd.exe 保留引号内的空格），
// 再把引号去掉后交给 wrangler。
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';

function d1(sql) {
  const quoted = '"' + sql.replace(/"/g, '\\"') + '"';
  const out = execFileSync(
    NPX,
    ['wrangler', 'd1', 'execute', DB, '--remote', '--command', quoted, '--json'],
    { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 }
  );
  const start = out.indexOf('[');
  const end = out.lastIndexOf(']');
  if (start < 0 || end < 0) return [];
  let parsed;
  try {
    parsed = JSON.parse(out.slice(start, end + 1));
  } catch {
    return [];
  }
  const rows = [];
  for (const chunk of parsed) {
    if (Array.isArray(chunk.results)) rows.push(...chunk.results);
  }
  return rows;
}

console.log('拉取实际表结构…');
let rawRows = [];
try {
  rawRows = d1(SQL);
} catch (e) {
  console.error('执行 wrangler 失败:', (e.stderr || e.message || '').toString().slice(0, 500));
  process.exit(1);
}
if (!rawRows.length) {
  console.error('未能读取到表结构（wrangler 输出格式可能已变化）');
  process.exit(1);
}

const actual = {};
for (const r of rawRows) {
  const key = Object.values(r)[0];
  if (typeof key !== 'string' || !key.includes(':')) continue;
  const idx = key.indexOf(':');
  const tbl = key.slice(0, idx);
  const col = key.slice(idx + 1);
  (actual[tbl] = actual[tbl] || []).push(col);
}

// ── 3. 比对 ──
const problems = [];
const SERVER_OWNED = new Set(['created_at', 'updated_at']);

for (const [table, confCols] of Object.entries(conf)) {
  const realCols = actual[table];
  if (!realCols) {
    problems.push(`表 ${table}: 数据库里不存在（配置有误）`);
    continue;
  }
  const missing = realCols.filter(
    (c) => !confCols.includes(c) && !SERVER_OWNED.has(c) && !c.startsWith('_cf_')
  );
  if (missing.length) {
    problems.push(
      `表 ${table}: 白名单缺少 → ${missing.join(', ')}（写入这些列会被后端拒绝）`
    );
  }
}

// ── 4. 报告 ──
writeFileSync(
  path.join(TMP, 'db-columns-audit.json'),
  JSON.stringify({ conf, actual }, null, 2)
);

console.log('\n=== 列白名单审计 ===');
if (problems.length) {
  console.log('❌ 发现 ' + problems.length + ' 处不一致：');
  problems.forEach((p) => console.log('   ' + p));
  process.exit(1);
}
const total = Object.values(actual).reduce((n, c) => n + c.length, 0);
console.log(`✅ 全部 ${Object.keys(conf).length} 张表一致（共比对 ${total} 列）`);
