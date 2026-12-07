-- 自助修改截止时间：报名提交后，用户可在此时间前自行取消/增删/更改报名项目
-- null = 不开放自助修改（保持原有「管理员解锁」路径）
-- 格式与 registration_deadline 一致：YYYY-MM-DD 或 YYYY-MM-DDTHH:mm（北京时间）
ALTER TABLE competitions ADD COLUMN self_edit_deadline TEXT;
