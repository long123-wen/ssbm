-- 0024: 微信群公告显示开关
-- app_configs.config_value = '1' 展示，'0' 隐藏
-- 已在生产库手工执行（d1_migrations 只登记到 0009，migrations apply 勿用）
-- 备份：.tmp/backups/d1-before-wechat-visible-20261210-1042.sql
INSERT OR IGNORE INTO app_configs (id, config_key, config_value)
VALUES ('wechat_group_visible', 'wechat_group_visible', '1');
