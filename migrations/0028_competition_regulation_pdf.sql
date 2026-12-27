-- 0028: 赛事竞赛规程 PDF（管理员上传，小程序赛事详情页查看）
-- 仅新增列，不改动任何既有数据；生产库 D1 已手工执行 ALTER TABLE
-- d1_migrations 仍只登记到 0009，migrations apply 勿用
ALTER TABLE competitions ADD COLUMN regulation_pdf_url TEXT NOT NULL DEFAULT '';
