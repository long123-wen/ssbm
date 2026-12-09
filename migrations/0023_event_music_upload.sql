-- 0023 自备音乐上传
--
-- 背景：花样类项目（个人花样、民族跳绳操自编套路等）需要参赛队自备伴奏音乐。
-- 管理端在项目上开启「需自备音乐」开关后，报名端必须上传音乐文件才能提交。
--
-- 变更：
--   1) events.requires_music  —— 项目级开关，0=不需要，1=必须上传音乐
--   2) registrations.music_url —— 每条报名记录携带的音乐文件（R2 object path）
--
-- 说明：music_url 存 R2 相对路径（不含桶名），例如
--   event-music/<clubId>/<competitionId>/<eventId>/<uuid>.mp3
-- 由前端拼成 https://<host>/storage/athlete-avatars/object/<path> 访问；
-- 后端按 clubId 归属校验，只有本队/管理员可读写。

ALTER TABLE events ADD COLUMN requires_music INTEGER NOT NULL DEFAULT 0;

ALTER TABLE registrations ADD COLUMN music_url TEXT;

CREATE INDEX IF NOT EXISTS idx_registrations_music ON registrations (music_url);
