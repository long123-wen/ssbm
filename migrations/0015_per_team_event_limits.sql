-- 0015: 集体项目限报改为「每队最多报 N 队次」
-- 背景：0014 把集体项目的项目/分组维度限额改成统计
--       COUNT(DISTINCT COALESCE(NULLIF(team_profile_id,''), club_id))，
--       语义是「整个赛事该项目最多 N 支队伍」，填 1 就变成全场只有 1 队能报。
--       实际业务需求是「每个单位限报 1 队长绳集体项目」——即每支队伍在该项目
--       最多只能报 1 队次，队伍之间互不影响。
-- 口径：集体项目（events.is_individual = 0）在项目/分组维度只统计**当前队伍**
--       的报名记录数；个人项目仍按全场报名记录数（人）统计；队伍维度不变。
-- 必须与 functions/_shared/workflows.ts 的 assertLimits() 完全一致。

DROP TRIGGER IF EXISTS trg_limit_configs_before_registration_insert;
DROP TRIGGER IF EXISTS trg_limit_configs_before_registration_activate;

CREATE TRIGGER trg_limit_configs_before_registration_insert
BEFORE INSERT ON registrations
WHEN NEW.status IN ('pending', 'confirmed')
 AND (
   EXISTS (
     SELECT 1 FROM limit_configs lc
     WHERE lc.competition_id = NEW.competition_id
       AND lc.scope = 'group'
       AND lc.target_id = NEW.group_id
       AND lc.max_registrations > 0
       AND (
         SELECT CASE
           WHEN EXISTS (SELECT 1 FROM events e WHERE e.id = NEW.event_id AND e.is_individual = 0)
           THEN (SELECT COUNT(*) FROM registrations r
                 WHERE r.competition_id = NEW.competition_id
                   AND r.group_id = NEW.group_id
                   AND r.status IN ('pending', 'confirmed')
                   AND (CASE WHEN NEW.team_profile_id IS NOT NULL AND NEW.team_profile_id <> ''
                             THEN r.team_profile_id = NEW.team_profile_id
                             ELSE (r.team_profile_id IS NULL OR r.team_profile_id = '') AND r.club_id = NEW.club_id END))
           ELSE (SELECT COUNT(*) FROM registrations r
                 WHERE r.competition_id = NEW.competition_id
                   AND r.group_id = NEW.group_id
                   AND r.status IN ('pending', 'confirmed'))
         END
       ) >= lc.max_registrations
   )
   OR EXISTS (
     SELECT 1 FROM limit_configs lc
     WHERE lc.competition_id = NEW.competition_id
       AND lc.scope = 'event'
       AND lc.target_id = NEW.event_id
       AND lc.max_registrations > 0
       AND (
         SELECT CASE
           WHEN EXISTS (SELECT 1 FROM events e WHERE e.id = NEW.event_id AND e.is_individual = 0)
           THEN (SELECT COUNT(*) FROM registrations r
                 WHERE r.competition_id = NEW.competition_id
                   AND r.event_id = NEW.event_id
                   AND r.status IN ('pending', 'confirmed')
                   AND (CASE WHEN NEW.team_profile_id IS NOT NULL AND NEW.team_profile_id <> ''
                             THEN r.team_profile_id = NEW.team_profile_id
                             ELSE (r.team_profile_id IS NULL OR r.team_profile_id = '') AND r.club_id = NEW.club_id END))
           ELSE (SELECT COUNT(*) FROM registrations r
                 WHERE r.competition_id = NEW.competition_id
                   AND r.event_id = NEW.event_id
                   AND r.status IN ('pending', 'confirmed'))
         END
       ) >= lc.max_registrations
   )
   OR EXISTS (
     SELECT 1 FROM limit_configs lc
     WHERE lc.competition_id = NEW.competition_id
       AND lc.scope = 'team'
       AND lc.target_id = COALESCE(NULLIF(NEW.team_profile_id, ''), NEW.club_id)
       AND lc.max_registrations > 0
       AND (SELECT COUNT(*) FROM registrations r
            WHERE r.competition_id = NEW.competition_id
              AND r.status IN ('pending', 'confirmed')
              AND r.id <> NEW.id
              AND ((NEW.team_profile_id IS NOT NULL AND NEW.team_profile_id <> '' AND r.team_profile_id = NEW.team_profile_id)
                OR ((NEW.team_profile_id IS NULL OR NEW.team_profile_id = '') AND r.club_id = NEW.club_id))) >= lc.max_registrations
   )
 )
BEGIN
  SELECT RAISE(ABORT, 'LIMIT_CONFIGS_QUOTA_EXCEEDED');
END;

CREATE TRIGGER trg_limit_configs_before_registration_activate
BEFORE UPDATE OF status ON registrations
WHEN OLD.status NOT IN ('pending', 'confirmed')
 AND NEW.status IN ('pending', 'confirmed')
 AND (
   EXISTS (
     SELECT 1 FROM limit_configs lc
     WHERE lc.competition_id = NEW.competition_id
       AND lc.scope = 'group'
       AND lc.target_id = NEW.group_id
       AND lc.max_registrations > 0
       AND (
         SELECT CASE
           WHEN EXISTS (SELECT 1 FROM events e WHERE e.id = NEW.event_id AND e.is_individual = 0)
           THEN (SELECT COUNT(*) FROM registrations r
                 WHERE r.competition_id = NEW.competition_id
                   AND r.group_id = NEW.group_id
                   AND r.status IN ('pending', 'confirmed')
                   AND (CASE WHEN NEW.team_profile_id IS NOT NULL AND NEW.team_profile_id <> ''
                             THEN r.team_profile_id = NEW.team_profile_id
                             ELSE (r.team_profile_id IS NULL OR r.team_profile_id = '') AND r.club_id = NEW.club_id END))
           ELSE (SELECT COUNT(*) FROM registrations r
                 WHERE r.competition_id = NEW.competition_id
                   AND r.group_id = NEW.group_id
                   AND r.status IN ('pending', 'confirmed'))
         END
       ) >= lc.max_registrations
   )
   OR EXISTS (
     SELECT 1 FROM limit_configs lc
     WHERE lc.competition_id = NEW.competition_id
       AND lc.scope = 'event'
       AND lc.target_id = NEW.event_id
       AND lc.max_registrations > 0
       AND (
         SELECT CASE
           WHEN EXISTS (SELECT 1 FROM events e WHERE e.id = NEW.event_id AND e.is_individual = 0)
           THEN (SELECT COUNT(*) FROM registrations r
                 WHERE r.competition_id = NEW.competition_id
                   AND r.event_id = NEW.event_id
                   AND r.status IN ('pending', 'confirmed')
                   AND (CASE WHEN NEW.team_profile_id IS NOT NULL AND NEW.team_profile_id <> ''
                             THEN r.team_profile_id = NEW.team_profile_id
                             ELSE (r.team_profile_id IS NULL OR r.team_profile_id = '') AND r.club_id = NEW.club_id END))
           ELSE (SELECT COUNT(*) FROM registrations r
                 WHERE r.competition_id = NEW.competition_id
                   AND r.event_id = NEW.event_id
                   AND r.status IN ('pending', 'confirmed'))
         END
       ) >= lc.max_registrations
   )
   OR EXISTS (
     SELECT 1 FROM limit_configs lc
     WHERE lc.competition_id = NEW.competition_id
       AND lc.scope = 'team'
       AND lc.target_id = COALESCE(NULLIF(NEW.team_profile_id, ''), NEW.club_id)
       AND lc.max_registrations > 0
       AND (SELECT COUNT(*) FROM registrations r
            WHERE r.competition_id = NEW.competition_id
              AND r.status IN ('pending', 'confirmed')
              AND ((NEW.team_profile_id IS NOT NULL AND NEW.team_profile_id <> '' AND r.team_profile_id = NEW.team_profile_id)
                OR ((NEW.team_profile_id IS NULL OR NEW.team_profile_id = '') AND r.club_id = NEW.club_id))) >= lc.max_registrations
   )
 )
BEGIN
  SELECT RAISE(ABORT, 'LIMIT_CONFIGS_QUOTA_EXCEEDED');
END;
