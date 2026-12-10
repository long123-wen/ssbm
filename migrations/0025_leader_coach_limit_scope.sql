-- 0025: limit_configs.scope 支持 leader / coach（领队、教练员人数限报）
--
-- 背景：管理端「领队 / 教练员人数限报」按赛事存储规则：
--   scope = 'leader' | 'coach'，target_id = competition_id。
-- 原表 CHECK (scope IN ('team','event','group')) 会拒绝写入，
-- 报错「保存失败：提交的数据违反数据库约束」。
--
-- 本迁移只扩展 CHECK 取值，不删除、不修改任何现有配置数据。
-- 表结构、唯一约束、外键、索引均保持原样；依赖 limit_configs 的两个
-- registrations 触发器在 DROP/重建同名表后继续有效。
--
-- 注意：生产 d1_migrations 仅登记到 0009，后续迁移均为手工执行；
--       切勿使用 `wrangler d1 migrations apply` 重跑历史迁移。
--       执行前备份：.tmp/backups/d1-full-backup-20261210-223806.sql

-- 保留 registrations 上依赖 limit_configs 的触发器定义：
-- 重建同名表时若按新规则改写触发器引用会导致触发器指向临时表，
-- 这里开启 legacy 模式，保证 DROP/ALTER 不改写已有触发器 SQL。
PRAGMA legacy_alter_table=ON;

CREATE TABLE limit_configs_new (
  id TEXT PRIMARY KEY NOT NULL,
  competition_id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('team','event','group','leader','coach')),
  target_id TEXT NOT NULL,
  max_registrations INTEGER CHECK (max_registrations IS NULL OR max_registrations >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (competition_id) REFERENCES competitions(id) ON UPDATE CASCADE ON DELETE CASCADE,
  UNIQUE (competition_id, scope, target_id)
);

INSERT INTO limit_configs_new (
  id, competition_id, scope, target_id, max_registrations, created_at, updated_at
)
SELECT id, competition_id, scope, target_id, max_registrations, created_at, updated_at
FROM limit_configs;

DROP TABLE limit_configs;

ALTER TABLE limit_configs_new RENAME TO limit_configs;

CREATE INDEX idx_limit_configs_comp_scope ON limit_configs(competition_id, scope);
CREATE INDEX idx_limit_configs_target ON limit_configs(target_id);

PRAGMA legacy_alter_table=OFF;
