-- 责任书签署开关：赛事级配置，控制该赛事是否需要线上签署《自愿参赛安全承诺责任书》
-- 默认 1（启用），保证现有赛事行为不变；设为 0 时前端不卡签署、后端不校验。
-- 只加列，不改现有数据。
ALTER TABLE competitions ADD COLUMN liability_required INTEGER NOT NULL DEFAULT 1;
