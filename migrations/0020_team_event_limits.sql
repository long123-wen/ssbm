-- 0020: 队伍 × 项目 × 组别 组合限报
-- 背景：原 limit_configs 的 team/event/group 三个独立维度无法满足
--       「每个队伍在某个个人项目某组别限报几人 / 某个集体项目限报几队」的细粒度需求。
--       本迁移新建独立表，不触碰 limit_configs 及其触发器，旧配置数据原样保留。
-- 口径：
--   个人项目：group_id = 具体组别 ID，计数 = 该队伍在该组别的报名记录数（一条=一人）
--   集体项目：group_id = ''（空串），计数 = 该队伍在该项目的报名记录数（一条=一队次）
--   队伍身份 = COALESCE(NULLIF(team_profile_id,''), club_id)，与 registrations 一致。
--   必须与 functions/_shared/workflows.ts 的 assertLimits() 完全一致。

CREATE TABLE IF NOT EXISTS team_event_limits (
  id TEXT PRIMARY KEY NOT NULL,
  competition_id TEXT NOT NULL,
  team_key TEXT NOT NULL,
  event_id TEXT NOT NULL,
  group_id TEXT NOT NULL DEFAULT '',
  max_registrations INTEGER NOT NULL CHECK (max_registrations > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (competition_id) REFERENCES competitions(id) ON UPDATE CASCADE ON DELETE CASCADE,
  UNIQUE (competition_id, team_key, event_id, group_id)
);

CREATE INDEX IF NOT EXISTS idx_team_event_limits_lookup
  ON team_event_limits (competition_id, team_key, event_id, group_id);

CREATE TRIGGER IF NOT EXISTS trg_team_event_limits_before_registration_insert
BEFORE INSERT ON registrations
WHEN NEW.status IN ('pending', 'confirmed')
 AND EXISTS (
   SELECT 1 FROM team_event_limits lc
   WHERE lc.competition_id = NEW.competition_id
     AND lc.event_id = NEW.event_id
     AND lc.team_key = COALESCE(NULLIF(NEW.team_profile_id, ''), NEW.club_id)
     AND (lc.group_id = '' OR lc.group_id = NEW.group_id)
     AND lc.max_registrations > 0
     AND (SELECT COUNT(*) FROM registrations r
          WHERE r.competition_id = NEW.competition_id
            AND r.event_id = NEW.event_id
            AND COALESCE(NULLIF(r.team_profile_id, ''), r.club_id)
                = COALESCE(NULLIF(NEW.team_profile_id, ''), NEW.club_id)
            AND (lc.group_id = '' OR r.group_id = NEW.group_id)
            AND r.status IN ('pending', 'confirmed')
            AND r.id <> NEW.id) >= lc.max_registrations
 )
BEGIN
  SELECT RAISE(ABORT, 'TEAM_EVENT_LIMIT_EXCEEDED');
END;

CREATE TRIGGER IF NOT EXISTS trg_team_event_limits_before_registration_activate
BEFORE UPDATE OF status ON registrations
WHEN OLD.status NOT IN ('pending', 'confirmed')
 AND NEW.status IN ('pending', 'confirmed')
 AND EXISTS (
   SELECT 1 FROM team_event_limits lc
   WHERE lc.competition_id = NEW.competition_id
     AND lc.event_id = NEW.event_id
     AND lc.team_key = COALESCE(NULLIF(NEW.team_profile_id, ''), NEW.club_id)
     AND (lc.group_id = '' OR lc.group_id = NEW.group_id)
     AND lc.max_registrations > 0
     AND (SELECT COUNT(*) FROM registrations r
          WHERE r.competition_id = NEW.competition_id
            AND r.event_id = NEW.event_id
            AND COALESCE(NULLIF(r.team_profile_id, ''), r.club_id)
                = COALESCE(NULLIF(NEW.team_profile_id, ''), NEW.club_id)
            AND (lc.group_id = '' OR r.group_id = NEW.group_id)
            AND r.status IN ('pending', 'confirmed')) >= lc.max_registrations
 )
BEGIN
  SELECT RAISE(ABORT, 'TEAM_EVENT_LIMIT_EXCEEDED');
END;
