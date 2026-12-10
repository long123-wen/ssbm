/**
 * 断言 db.ts 的列白名单包含关键列（快速回归检查，无需访问数据库）。
 *
 * 用法：node scripts/check-columns-assert.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'functions/_shared/db.ts'), 'utf8');

function columnsOf(table) {
  const re = new RegExp(table + ':\\s*\\{[^}]*columns:\\s*\\[([^\\]]+)\\]');
  const m = re.exec(src);
  if (!m) return null;
  return m[1].match(/'([^']+)'/g).map((x) => x.slice(1, -1));
}

// 已知的历史坑：迁移加了列但忘记同步 db.ts 白名单 → 前端保存失败
const EXPECTED = {
  competitions: ['self_edit_deadline', 'liability_required', 'force_open'],
  events: ['requires_music', 'is_individual', 'order_index'],
  registrations: ['music_url', 'bib_number', 'start_order'],
  athletes: ['id_card', 'id_card_photo', 'avatar_url'],
  team_profiles: ['team_name', 'max_athletes'],
};

let bad = 0;
for (const [table, expect] of Object.entries(EXPECTED)) {
  const cols = columnsOf(table);
  if (!cols) {
    console.log('✗ 未找到表配置: ' + table);
    bad++;
    continue;
  }
  const missing = expect.filter((c) => !cols.includes(c));
  if (missing.length) {
    console.log('✗ ' + table + ' 缺少: ' + missing.join(', '));
    bad++;
  } else {
    console.log('✓ ' + table + ' (' + cols.length + ' 列)');
  }
}

if (bad) {
  console.log('\n❌ ' + bad + ' 处缺失');
  process.exit(1);
}
console.log('\n✅ 关键列白名单检查通过');
