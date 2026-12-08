-- 0019: 报名草稿云端化。原草稿只在浏览器 localStorage，换浏览器/设备看不到。
-- 每个「俱乐部 + 赛事 + 队伍」一份草稿，俱乐部账号登录后任意设备都能续填。
CREATE TABLE IF NOT EXISTS registration_drafts (
  id TEXT PRIMARY KEY NOT NULL,
  club_id TEXT NOT NULL,
  competition_id TEXT NOT NULL,
  team_profile_id TEXT NOT NULL DEFAULT '',
  items TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (club_id, competition_id, team_profile_id)
);

CREATE INDEX IF NOT EXISTS idx_registration_drafts_scope
  ON registration_drafts (club_id, competition_id, team_profile_id);
