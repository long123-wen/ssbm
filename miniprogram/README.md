# 跳绳赛事报名系统 · 微信小程序

参赛单位（俱乐部）侧的微信小程序版本，与 Web 端**共用同一套后端**（CF Pages Functions + D1 + R2），
不重复实现任何业务规则。

## 目录结构

```
miniprogram/
├── app.js / app.json / app.wxss      # 全局逻辑 / 页面注册 / 全局样式
├── pages/
│   ├── login/          登录（参赛单位名称 + 密码）
│   ├── competition/    赛事列表与选择
│   ├── register/       在线报名（选项目 → 选人 → 提交）
│   ├── myregs/         我的报名（查看 / 重提 / 取消全部）
│   ├── team/           队伍管理（队伍 / 运动员 / 教练）
│   └── profile/        我的（账号信息 / 入口 / 退出）
├── utils/
│   ├── api.js          API 适配层（wx.request + Bearer token）
│   ├── data.js         数据服务层（D1 查询封装）
│   ├── registration.js 报名接口（batch / replace / cancel / resubmit）
│   ├── wechat.js       微信群公告（二维码 + 开关）
│   ├── presets.js      ← 自动生成（勿手改）
│   ├── groupMatcher.js ← 自动生成（勿手改）
│   ├── deadline.js     ← 自动生成（勿手改）
│   └── errorMessages.js← 自动生成（勿手改）
└── test/
    ├── runtime-mock.js 小程序运行时模拟器（wx.* API）
    └── e2e.js          端到端测试（真实调用线上 API）
```

## 认证机制

小程序无法存储 Cookie，因此采用 **Bearer Token**：

1. 登录时请求头带 `X-Client: miniprogram`
2. 后端在响应体里返回 `token`（与 Web 端 Cookie 会话**共用同一张 sessions 表**）
3. 后续请求带 `Authorization: Bearer <token>`
4. token 存 `wx.setStorageSync`，有效期与 Web 端一致（7 天）

后端改动仅两处（`functions/_shared/auth.ts` + `functions/[[path]].ts`），**Web 端行为完全不受影响**。

## 业务逻辑一致性

年龄分组、限报、截止时间、错误提示等规则**不允许手抄**，全部由构建期脚本从 Web 端 TS 源码转译生成：

```bash
npm run mp:gen     # 重新生成 utils/presets.js 等 4 个文件
```

| 小程序文件 | 来源 |
|---|---|
| `utils/presets.js` | `src/lib/presets.ts` |
| `utils/groupMatcher.js` | `src/lib/groupMatcher.ts` |
| `utils/deadline.js` | `src/lib/deadline.ts` |
| `utils/errorMessages.js` | `src/lib/errorMessages.ts` |

修改 Web 端规则后必须重新执行 `npm run mp:gen`。

## 本地运行与调试

### 用微信开发者工具

1. 打开微信开发者工具 → 导入项目 → 选择 `miniprogram/` 目录
2. AppID 先用「测试号」，正式发布时换成真实 AppID（`miniprogram/project.config.json`）
3. 开发者工具需勾选「不校验合法域名」（本地调试用），发布前在微信后台配置 request 合法域名：
   - `https://www.dztsbmxt.top`（API）
   - `https://www.dztsbmxt.top`（图片 / 二维码）

### 命令行校验

```bash
npm run mp:gen      # 生成共享业务逻辑
npm run mp:test     # 端到端测试（需设置环境变量）
```

测试账号：

```bash
RJ_TEST_USER='小程序测试单位' RJ_TEST_PASS='RjTest@2026' npm run mp:test
```

测试会真实调用线上 API，并**真实写入一条报名记录**（测试前会自动取消本队旧报名）。

## 与 Web 端的差异

小程序端**暂未实现**以下 Web 端功能（后续按需补充）：

- Excel 批量导入运动员（小程序用 `wx.chooseMessageFile` 替代，实现成本较高）
- 运动员头像 / 身份证照片上传
- 出场顺序表与计分表查看
- 报名草稿云端保存
- 责任书签署（Web 端为弹窗签署，小程序需重新设计交互）

## 关键约束

- `app_configs` 表的 `id` 无默认值且后端会过滤前端传入的 id → **新增配置键必须同时补数据库迁移**
- 已确认的报名不能单条删除，必须走 `cancelAll`（取消本队全部）后重新填报
- `limit_configs` 是管理员专属，俱乐部端不可读（前端预校验需依赖后端返回的错误码）
- `event_groups` 表没有 `competition_id`，需通过 `event_id` 关联查询
- `team_profiles` 的队名列是 `team_name`（不是 `name`）
- `events` 表排序列是 `order_index`（不是 `sort_order`），且没有 `sub_category`
- 通用 data API 的 `order` 必须是数组：`[{ column, ascending }]`
- 通用 data API 的 `in` 过滤器值放在 `filter.value`（数组），不是 `filter.values`
