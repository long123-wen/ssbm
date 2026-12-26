-- 0026: 个人报名通道 + 个人报名查询一体开关（默认开启，关闭写 '0'）
INSERT OR IGNORE INTO app_configs (id, config_key, config_value)
VALUES ('individual_channel_enabled', 'individual_channel_enabled', '1');
