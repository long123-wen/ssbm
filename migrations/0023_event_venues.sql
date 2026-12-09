-- 出场顺序：按项目自定义场地数
-- order_configs.event_venues 存 JSON: { "<eventId>": <场地数> }
--   缺省 / NULL / 空对象 => 所有项目使用全局 venue_count（兼容旧行为）
-- 手工 ALTER 执行（d1_migrations 仅登记到 0009，migrations apply 会重跑历史迁移，勿用）。
ALTER TABLE order_configs ADD COLUMN event_venues TEXT;
