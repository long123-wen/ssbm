# 星跃跳绳赛事报名系统 · 微信小程序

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

## 服务器域名（真机必配）

微信对「代开发小程序」有硬性规则：**服务器域名不能在 mp.weixin.qq.com 手动配置**，
只能由第三方平台通过接口配置。官方提供两条路径：

| 方式 | 接口 | 前提 |
|---|---|---|
| 方式一 | `modify_domain` | 域名需先登记到第三方平台的「小程序服务器域名」列表 |
| 方式二 | `modify_domain_directly` | **无需登记到第三方平台**，可直接为授权小程序配置 |

本项目用到的域名只有一个（三类请求同域）：

```
https://www.dztsbmxt.top
```

覆盖 `wx.request`（登录/查询/报名）、`wx.uploadFile`（头像）、`<image src>`（微信群二维码）。
该域名已完成 ICP 备案，EdgeOne 安全加速前置、回源 Cloudflare Pages。

### 配置脚本

```bash
# 自动按 方式二 → 方式一 尝试
npm run mp:domain -- --token <authorizer_access_token>

# 只读查询当前配置的域名
npm run mp:domain -- --token <token> --check
```

脚本内置错误码中文提示（`45082` 未备案 / `61007` 未登记到平台列表 / `86102` 每月 50 次上限等）。

⚠️ **官方明确要求：域名配好后必须重新发布小程序才会真正生效**
（"配置成功后，需要发布上线后才会真正生效"）。

### 当前实际方案：平台反向代理（miniprogram-proxy/）

本项目最终**没有**依赖平台代配域名，而是加了一层反向代理：

```
小程序 → 平台域名(+sharecode) → 平台代理 → Cloudflare Pages 后端 → D1
```

原因：微信公众平台显示「服务器域名已禁用」——这是**代开发小程序（权限集 id 18）的正常表现**，
官方明确说明这类小程序的域名无法自行配置，只能由第三方平台配置；实测平台侧未登记任何域名，
`www` 与裸域两个候选在真机上均被拦。走平台自有域名则天然在白名单内，无需任何域名配置，
且**数据零迁移**（后端仍是 D1，Web 端完全不受影响）。

#### ⚠️ 两个必须知道的坑

**1. 网关会替换 Authorization 头**

WorkBuddy 分享链接网关会把标准 `Authorization: Bearer <token>` 替换成它自己的会话 token
（`sit_` 前缀），客户端 token 丢失 → 后端返回 `Read access denied`（表现为经代理查不到任何数据）。

解法：自定义头能正常透传，客户端把 token 放在 `x-rj-authorization`，
由代理还原成标准 `Authorization` 再转发给真实后端。

**2. gzip 透传会破坏响应体**

上游若返回 gzip，代理必须同时透传 `content-encoding` 头，否则客户端拿到无法解压的字节、
JSON 解析直接失败。代理已改为要求上游 `accept-encoding: identity`，并在兜底分支解压 + 去掉该头。

#### 代理运维

```bash
# 本地起代理
cd miniprogram-proxy && PORT=8899 node server.js

# 验证代理链路（12 项）
node miniprogram/test/proxy-test.cjs
```

关键配置在 `miniprogram/utils/api.js`：`CANDIDATE_BASE_URLS`（仅白名单内主域名），
第三方平台代理已停用，`PROXY_BASE_URL` / `PROXY_SHARE_CODE` 仅保留空占位常量。

### 域名相关约束

- **裸域 `dztsbmxt.top` 的 TLS 证书链不完整**（握手失败），只有 `www` 可用
- 微信把裸域与 www 视为**两个不同域名**，白名单需精确匹配
- 当前只使用唯一主域名 `https://www.dztsbmxt.top`；登录与注册直接发业务请求，
  不再先用 `__probe__` 假账号打一次 `/api/auth/club/login`（既省约 1 秒，
  又不白白消耗登录限流计数）；`resolveBaseUrl()` 仅保留作兜底探测，且同一会话只探测一次
- 赛事首页使用本地缓存秒开（2 分钟内免请求，过期先展示缓存再后台刷新），
  点击「重新加载」或触发错误重试时强制拉全量

### 本地调试不需要域名

`project.config.json` 的 `urlCheck: false` + `project.private.config.json` 的
`urlCheck: false`，开发者工具里不校验合法域名，可直接连线上后端。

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
