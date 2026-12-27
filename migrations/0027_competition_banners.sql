-- 0027: 赛事轮播图（小程序首页顶部轮播，支持自定义图片）
-- 一个赛事可配置多张轮播图，按 sort_order 升序；is_enabled=0 表示停用
-- 已在生产库手工执行（d1_migrations 只登记到 0009，migrations apply 勿用）
CREATE TABLE IF NOT EXISTS competition_banners (
  id TEXT PRIMARY KEY,
  competition_id TEXT NOT NULL,
  image_url TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  subtitle TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_competition_banners_comp ON competition_banners (competition_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_competition_banners_enabled ON competition_banners (is_enabled, sort_order);
