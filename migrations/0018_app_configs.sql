-- 0018: 通用应用配置（key/value），当前用于「微信群公告」群名称，可在管理端直接修改，无需改代码重新部署
CREATE TABLE IF NOT EXISTS app_configs (
  id TEXT PRIMARY KEY NOT NULL,
  config_key TEXT NOT NULL UNIQUE,
  config_value TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT OR IGNORE INTO app_configs (id, config_key, config_value)
VALUES ('wechat_group_title', 'wechat_group_title', '德州市首届跳绳比赛通知群');
