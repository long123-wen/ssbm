-- 0029: 审计时间线、计分表显式开关、个人报名照片生命周期
ALTER TABLE events ADD COLUMN requires_scorecard INTEGER NOT NULL DEFAULT 0 CHECK (requires_scorecard IN (0,1));
UPDATE events SET requires_scorecard = CASE WHEN category = '计数赛' THEN 1 ELSE 0 END WHERE requires_scorecard = 0;

CREATE TABLE IF NOT EXISTS individual_uploads (
  id TEXT PRIMARY KEY NOT NULL,
  competition_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('avatar','idcard')),
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (competition_id) REFERENCES competitions(id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_individual_uploads_cleanup ON individual_uploads(used_at, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_timeline ON audit_logs(created_at DESC, actor_type, action);
