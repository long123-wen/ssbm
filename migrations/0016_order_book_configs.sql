-- 0016: 出场顺序「可人工调节」支持
-- 新增 order_configs：每个赛事一份排序配置（排序维度顺序、性别顺序、项目顺序、场地数）
-- 说明：
--   - 只 CREATE TABLE IF NOT EXISTS，不改动/删除任何现有数据
--   - 手动调整（逐条位置/场次/场地）直接写入 order_book_entries，不需要额外表
--   - sort_dimensions / gender_order / event_order 均为 JSON 文本，后端生成时按白名单解析

CREATE TABLE IF NOT EXISTS order_configs (
  competition_id   TEXT PRIMARY KEY NOT NULL,
  venue_count      INTEGER NOT NULL DEFAULT 8 CHECK (venue_count >= 1 AND venue_count <= 100),
  sort_dimensions  TEXT NOT NULL DEFAULT '["event","age","gender","group","time"]',
  gender_order     TEXT NOT NULL DEFAULT '["male","female","mixed"]',
  event_order      TEXT,
  updated_at       TEXT NOT NULL,
  updated_by       TEXT,
  FOREIGN KEY (competition_id) REFERENCES competitions(id) ON DELETE CASCADE
);
