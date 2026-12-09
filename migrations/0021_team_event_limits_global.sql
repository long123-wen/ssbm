-- 0021: 组合限报改为「全局规则，对所有队伍生效」
-- 背景：0020 的 team_event_limits 表带 team_key 字段，原设计是「每个队伍一条规则」。
--       用户明确：限报不需要选择队伍，一条规则对所有队伍生效，但各队伍之间互不影响
--       （计数仍按队伍身份 COALESCE(team_profile_id, club_id) 分组）。
-- 做法：不改表结构、不动任何数据（0020 上线时表为空）。
--       team_key 统一使用哨兵值 '*' 表示「所有队伍」；UNIQUE(competition, team_key, event, group)
--       天然保证「每赛事 × 每项目 × 每组别」只有一条全局规则。
--       重建两个触发器：匹配条件由「team_key = 当前队伍」改为「team_key = '*'」，
--       计数条件保持「按当前报名记录的队伍身份分组」不变。
-- 与 functions/_shared/workflows.ts 的 assertLimits() 完全一致（后端本就不按 team_key 过滤配置，
-- 只按 event/group 匹配并按队伍身份计数，只需保证写入的 team_key 为 '*' 即可）。

DROP TRIGGER IF EXISTS trg_team_event_limits_before_registration_insert;
DROP TRIGGER IF EXISTS trg_team_event_limits_before_registration_activate;

CREATE TRIGGER trg_team_event_limits_before_registration_insert
BEFORE INSERT ON registrations
WHEN NEW.status IN ('pending', 'confirmed')
 AND EXISTS (
   SELECT 1 FROM team_event_limits lc
   WHERE lc.competition_id = NEW.competition_id
     AND lc.event_id = NEW.event_id
     AND lc.team_key = '*'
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

CREATE TRIGGER trg_team_event_limits_before_registration_activate
BEFORE UPDATE OF status ON registrations
WHEN OLD.status NOT IN ('pending', 'confirmed')
 AND NEW.status IN ('pending', 'confirmed')
 AND EXISTS (
   SELECT 1 FROM team_event_limits lc
   WHERE lc.competition_id = NEW.competition_id
     AND lc.event_id = NEW.event_id
     AND lc.team_key = '*'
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
