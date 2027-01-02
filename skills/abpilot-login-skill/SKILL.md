---
name: abpilot-login-skill
description: ABPilot 账号（Account）skill。Use when 需要 email + 验证码登录 abpilot UI、注册/删除 iroh endpoint、邀请 email、管理工作区角色与 skill app 权限，或让同一登录用户的 endpoint 以 admin 访问工作区。对接同仓库/同目录的 cc_abpilot auth service（srv）。
---

# ABPilot Login Skill (Account)

`abpilot-login-skill` 是 ABPilot UI 的账号入口：用邮箱验证码登录
`cc_abpilot` auth service（同目录的 `srv` 项目），登录后把本机的 iroh
endpoint 注册到账号名下；退出时删除该 endpoint 并清掉本地 token。

它同时把「endpoint → uid」的查询结果缓存到 ABPilot UI 的共享本地存储，并用
`ctx.external.permissions` 对工作区进行角色授权；**当前登录账号**的所有 endpoint
自动拥有每个工作区的 `admin` 权限。工作区宿主优先用调用方请求携带的短期 Ed25519
网关身份断言（`x-abpilot-identity`，由 auth service 为本 endpoint 签发）离线确认 uid；
无法验证时才回退到「endpoint → uid」缓存/查询。旧宿主仍通过
`ctx.external.authorize` 支持同账号访问。

## 工作区权限管理

账号页 **Account** 显示昵称、邮箱和 UID。本机可编辑昵称，去掉首尾空白后须为
1–254 个字符的非空单行文本。保存后同步更新 CLI 侧栏。旧账号未返回昵称时，
显示名回退到邮箱前缀或 UID。昵称仅用于展示，权限始终按 UID 判断。

账号页 **Permissions**：

- 默认角色 `admin`（所有 skill app 读写、AI 对话）和 `anonymous`（必须已登录，
  默认无权限；不是未登录访客）。内置角色不可删除，admin 权限不可修改。
- 可以创建/删除自定义角色，逐个 skill app 设置 `none`（无权限）、`read`（只读）、
  `write`（读写）。用户可关联多个角色，取最高权限；没有关联角色时使用 anonymous。
- **Invite by email** 调用 srv `POST /invitations`，用返回的 UID 保存角色关联。
  保存邀请响应中的昵称并在用户列表显示。服务返回 `429` 且包含 UID 时仍可保存
  昵称和角色，不重复发送邮件（`sent:false`）。
  之后可在 Users 中调整多个角色；取消全部角色退回 anonymous。
- 共享 `ctx.store` 中使用 `permissions:<workspace-sha256>:<owner-uid>` 隔离工作区和
  所有者。退出不会删除角色；重新登录同账号恢复，换账号不会继承旧账号授权。
- 宿主接口 `GET /api/permissions?endpointId=<id>&skillApp=<name>`（本机查询）
  返回 `{endpointId,skillApp,uid,roles,permission,admin,chat}`；由本 skill 注册实现。
- 本 skill 管理 API：`GET /api/permissions`、`PUT /api/roles/:name`
  （`{permissions:{"skill-name":"read"}}`）、`DELETE /api/roles/:name`、
  `PUT /api/users/:uid/roles`（`{roles:[...]}`）、`POST /api/invitations`
  （`{email,roles:[...]}`）。允许本机或**同账号的远端设备**管理权限；远端操作每次
  绕过 UID 缓存校验 endpoint 归属。其他账号即使被授予 admin 也不能管理权限，
  账号失效、归属校验异常或超时一律拒绝。登录/退出、设备删除、auth server 设置等
  账号凭证操作仍仅本机可用。
- Permissions 页的 **Permission cache** 卡片显示当前缓存的 endpoint→uid 查询数，并提供
  **Clear permission cache**：`POST /api/cache/clear`（本机或同账号远端设备）立即清空
  `uid-cache`，不退出登录、不修改角色；下一次权限检查会重新向 auth service 查询。
- 安装权限 provider 后，角色结果优先于外部开关、静态策略和旧 authorizer。
  未登录/未知 endpoint 拒绝；异常、过期会话和超时拒绝。未安装 provider 的宿主保留旧策略。
- 只读仅放行 GET/HEAD/OPTIONS，禁止写方法和所有 WebSocket 升级；读写允许 skill
  WebSocket。skill 的 GET/HEAD 必须无副作用；写操作不得藏在读取路由中。
- **仅 admin 可访问 AI 对话**（包括 OpenCode HTTP、SSE 和 WebSocket）。
  非 admin 无法访问 gateway 代理，以免绕过工作区权限；无权限 skill 不出现在菜单中。

## 文件结构

```text
skills/abpilot-login-skill/
├── SKILL.md
├── package.json              # 仅测试脚本
├── app/
│   ├── package.json          # abpilot 元数据、auth 入口、external 声明
│   ├── index.js              # HTTP API、SPA fallback、宿主集成
│   ├── service.js            # 登录 / endpoint / uid 缓存 / 外部授权
│   ├── identity.js           # 网关身份断言（Ed25519 JWT）离线验签
│   ├── permissions.js        # 工作区角色权限 provider
│   ├── gate.html             # 外部未登录设备的登录门（点击进入登录）
│   ├── denied.html           # 外部已登录但无权限的限制页
│   ├── index.html            # Vite 构建产物
│   └── assets/               # Vite 构建产物
├── web/                      # React 19 + Tailwind CSS v4 源码
│   ├── package.json
│   ├── index.html
│   ├── vite.config.ts
│   └── src/
└── test/                     # service.js 与登录门的 node:test 用例
```

## Auth service（`../srv`）

默认使用生产 URL，也可通过 `ABPILOT_AUTH_URL` 或账号页的 **Auth server** 卡片
切换。地址只保存在服务端：账号页只显示当前用的是默认还是自定义服务，不展示
具体 URL。接口来自 `cc_abpilot` auth service：

| Method | Path | 用途 |
| --- | --- | --- |
| POST | `/auth/request-code` | `{email}` → 发送 6 位验证码 |
| POST | `/auth/verify-code` | `{email, code}` → `{token, token_type, expires_in, user}` |
| GET | `/auth/me` | `Bearer` → 当前用户（启动时校验） |
| PUT | `/auth/me` | `Bearer` + `{nickname}` → 更新后的当前用户，需要 `/auth/me` 授权 |
| POST | `/auth/identity` | `Bearer + {endpoint}` → 绑定该 endpoint 的短期 Ed25519 断言（约 10 分钟） |
| GET | `/.well-known/abpilot-identity.json` | JWKS，工作区宿主离线验签用 |
| POST | `/endpoints` | `{endpoint}` → 注册当前 endpoint，返回 `uid` |
| GET | `/endpoints/{endpoint}` | 任意登录用户可查 endpoint 的 `uid` |
| DELETE | `/endpoints/{endpoint}` | 仅所有者可删除 |
| POST | `/invitations` | `{email}` → `{uid,sent}`，邀请或查找账号 UID |

endpoint 名称使用本机 iroh endpoint id（64 位十六进制），满足服务端
`[A-Za-z0-9][A-Za-z0-9._-]{0,127}` 的约束。

## 登录流程

Account 页和 `/#/login` 按**当前设备**选择登录：移动 WebView（包括同源 iframe）调用
`ABPILOT.getLoginUser()` / `ABPILOT.login()`；桌面网关打开本机 Desktop 的原生登录窗口。
直接打开本机 CLI 地址时，通过仅本机可用的 skill 接口打开同一窗口。取消登录可手动重试。
设备资料仅用于页面展示，不用来证明工作区所有权。移动端在 App 设置中退出。

新版 Desktop 管理的工作区从受保护的本地接口读取宿主会话，Desktop 持有 JWT 并负责
endpoint 注册、注销及受限的账号查询。skill 不保存第二份 token，不重复发送验证码。
权限检查用的 endpoint→uid 查询也走同一份本地缓存：Desktop 只负责代理那次查询，
缓存未命中才会真正访问 auth service；Desktop 会话 key 变化（登录、退出、切换账号）
时缓存立即清空，因此每个外部请求不会都变成一次远端查询。
独立 CLI 或不支持该能力的旧宿主保留原来的工作区账号流程：

1. `POST /auth/request-code`：本地先校验邮箱格式，再由服务端限流/发信。
2. `POST /auth/verify-code`：成功后：
   - 把 token、user、过期时间写入 `ctx.store`；
   - `app.auth.setUser({ id: user.user_id, ... })` 上报给宿主侧栏；
   - `POST /endpoints` 注册当前 endpoint；`409` 时用 `GET /endpoints/{name}`
     确认是否属于当前 uid，属于则视为已注册，否则报 `endpoint_conflict`；
   - 预热本 endpoint 的 uid 缓存。
3. 启动时从 `ctx.store` 恢复账号，先上报缓存的用户，再后台
   `GET /auth/me` 校验；失效则清理本地会话。
4. 退出（侧栏 Sign out 或账号页按钮）：
   - `DELETE /endpoints/{endpoint}`（404 视为已删除，401/403 只记录提示）；
   - 无论远端是否成功，都删除本地 token/账号和 uid 缓存；
   - `app.auth.clear()`。

在同一 endpoint 上切换账号时，会先用旧 token 删除旧 endpoint，再写入新会话。

账号页的 **Workspaces** 卡片把账号下的 endpoint 与每个 endpoint 自己发布的工作区
合并成一个列表，并允许逐个删除 endpoint：

- 工作区属于 endpoint，不属于账号；skill 只做「账号 endpoint 列表 + 每个
  endpoint 的 `/manifest.json`」的拼接，daemon 本身没有账号概念。
- 通过宿主提供的通用 `ctx.gateway.peerManifest` / `peerManifests` / `pinPeer`
  / `unpinPeer` 读取和保持连接；先 pin 再读，蜂窝网络或未被发现的对端也能读到。
- 对端休眠时显示为 offline（并给出 `error`），不影响其他设备；标题取该工作区
  自己的 `/manifest.json`，取不到时退回 workhash。
- 宿主没有 daemon 能力时登录照常可用，列表返回 `warning`，不报错。
- 每个设备行提供 **Delete**：删除任意 endpoint 时同步清掉它的 uid 缓存并
  `unpinPeer`，避免已删除的 endpoint 继续通过 authorizer 或继续拨号。
- 删除本机 endpoint 时只清掉本地注册信息并保留登录态，卡片顶部出现
  **Register this endpoint** 按钮可重新注册；删除其他账号的 endpoint 由服务端
  返回 403，页面提示 `not_your_endpoint`。
- “Open” 和 “Copy” 使用同一条 `abpilot://open/<endpoint>/<hash>/` 深链。
  点击 “Open” 由系统唤起 ABPilot，无需网关 URL。

换一个登录 skill（或完全不装）不影响 daemon、桌面端和移动端：它们只提供
endpoint / manifest / pin 原语，账号归属只存在于本 skill。

## 本地存储

全部走 ABPilot UI 的共享存储 `ctx.store`（默认
`~/.abpilot/cli/state.json`），按 skill 名隔离，不另建文件或数据库：

| Key | 内容 |
| --- | --- |
| `account` | token、tokenType、user、obtainedAt、expiresAt、endpoint、endpointUid、endpointRegisteredAt、endpointError |
| `config` | `{ authUrl }`（服务端读取；接口从不返回该地址） |
| `uid-cache` | `{ endpoints: { [endpoint]: { uid, at } }, updatedAt }` |

uid 缓存策略（独立 CLI 与 Desktop 托管模式一致）：

- 命中（含「不存在」）时直接返回，不发请求；例外：无法证明身份的权限检查（断言
  缺失或验签失败）会跳过正结果缓存并重新查询（负结果仍复用），见「网关身份断言
  与账号变化」；
- 正结果 TTL 5 分钟，负结果 TTL 10 秒（登录门重试要尽快看到新注册的 endpoint）；
- 本机 endpoint 直接由当前会话返回，不查询也不写入缓存；
- 同 endpoint 的并发查询合并为一个请求；
- `force=1` 可绕过缓存；
- 本机账号变化（登录、退出、切换）清空整个缓存；旧版对端通知只清除发送方那一条；
  Desktop 模式还会在宿主会话 key 变化时清空，避免跨账号复用。

endpoint 列表（`GET /endpoints`）在内存中缓存 60 秒，登录/退出、注册/删除 endpoint
以及任意账号变化通知都会立即失效；需要权威列表时使用不写缓存的新鲜读取。
这样设备页、工作区页或 AI 轮询不会每次都打 auth service。

## 网关身份断言与账号变化

调用方 uid 的主路径是随外部请求携带的短期 Ed25519 断言，而不是通知：

1. App/Desktop 登录后（以及断言到期前）用会话 token 调 srv
   `POST /auth/identity {endpoint}`，拿到绑定本 endpoint、约 10 分钟有效的断言，
   再由各自的网关模块注入 `x-abpilot-identity`。会话 token 永远不跨网关。
2. 发送方网关会剥离客户端自带的 `x-abpilot-identity`，只注入内嵌宿主设置的值；
   接收方 daemon 用传输层认证的 `x-abpilot-endpoint-id` 标记真实调用方。
3. 本 skill 用 srv 的 JWKS（`GET /.well-known/abpilot-identity.json`，缓存 1 小时；
   或宿主环境变量 `ABPILOT_IDENTITY_PUBLIC_KEY`）离线验签，检查 `aud`/`scope`、
   `exp`/`iat`，并要求断言里的 `ep === x-abpilot-endpoint-id`；通过后把 `sub`
   当作调用方 uid。
4. 断言缺失、过期或验签失败时回退到 endpoint→uid 缓存与
   `GET /endpoints/{endpoint}` 查询，旧客户端仍可工作。无法证明身份的调用方每次
   权限检查都会跳过已缓存的正结果、重新查询注册表：设备退出会删除自己的注册却不
   通知宿主，否则该设备在缓存 TTL（最长 5 分钟）内仍会被放行；只按请求头是否携带
   断言来判断会允许调用方发送伪造断言来保住旧缓存。新鲜的负结果仍按 10 秒复用，
   避免已退出或未知设备为每个资源请求都访问一次 auth service；断言验签通过的调用
   方仍离线放行。
5. `ctx.notifications` 的 `account` 事件保留为尽力而为的旧提示：本机来源重新校验
   会话并补注册 endpoint；对端来源只失效发送方的缓存条目。它不再 fan-out，也不再
   是权限刷新的必要条件。

`POST /api/login/verify` 返回 `state + warning`；`POST /api/logout` 返回
`endpointRemoved + message`。账号切换沿用「先删旧 endpoint，再写新会话」。

## HTTP API

所有响应对齐 `{ error, message }` 错误格式。

| Method | Path | 说明 |
| --- | --- | --- |
| GET | `/api/state` | 账号、endpoint 注册状态、外部访问状态、缓存统计；不含 token 和 auth server 地址 |
| GET | `/api/ai/account` | 面向 AI：登录信息 + 本机 endpoint（不含 token/authUrl） |
| GET | `/api/ai/endpoints` | 面向 AI：当前账号的 endpoint 列表（未登录返回空列表） |
| GET | `/api/ai/workspaces` | 面向 AI：账号下各 endpoint 及其工作区（未登录返回空列表） |
| POST | `/api/refresh` | `GET /auth/me` 校验会话，并补注册 endpoint |
| PUT | `/api/nickname` | 仅本机，`{nickname}` → 更新后的账号状态；`GET /api/state` 的 `canEditNickname` 指示是否为本机 |
| POST | `/api/cache/clear` | 清空 endpoint→uid 权限缓存（本机或同账号远端设备），不退出登录；返回 `cleared + state` |
| POST | `/api/login/request-code` | `{email}` |
| POST | `/api/login/verify` | `{email, code}`；返回 `state + warning` |
| POST | `/api/logout` | 删除 endpoint、清 token；返回 `endpointRemoved + message` |
| GET | `/api/endpoints` | 列出账号下的 endpoint（标记本机/当前注册） |
| GET | `/api/workspaces` | 账号下各 endpoint 的工作区合并列表（含 offline 状态与打开 URL） |
| POST | `/api/endpoints` | 重新注册本机 endpoint（例如删除后又想恢复） |
| DELETE | `/api/endpoints/:endpoint` | 删除账号下的任意 endpoint；删除本机时保留登录态 |
| GET | `/api/endpoints/:endpoint` | endpoint → uid（缓存优先，`?force=1` 强制刷新） |
| GET | `/api/config` | `{ custom }`：是否使用自定义 auth server；不返回地址 |
| POST | `/api/config` | `{authUrl}` 或 `{reset:true}`，仅本机可改；修改后自动退出登录 |

## 面向 AI 的接口

供 AI / agent 直接读取的精简只读接口。它们都返回 `200` JSON，不包含 token、
验证码或 auth service 地址；未登录是正常状态而不是错误，AI 一次请求即可判断
下一步。

### `GET /api/ai/account`

登录信息 + 本机 endpoint：

```json
{
  "signedIn": true,
  "user": { "user_id": "usr_3k8pq7zr4m2n", "email": "user@example.com", "nickname": "小明" },
  "expiresAt": "2026-12-16T08:00:00.000Z",
  "endpoint": {
    "local": "6a26025b0375bfb57ffb4573e94cf88ae2ade84a4e929810b08426218932d797",
    "name": "6a26025b0375bfb57ffb4573e94cf88ae2ade84a4e929810b08426218932d797",
    "registered": true,
    "uid": "usr_3k8pq7zr4m2n",
    "registeredAt": "2026-11-16T08:00:00.000Z"
  }
}
```

未登录时 `signedIn` 为 `false`、`user` 为 `null`、`endpoint.name` 和
`endpoint.registered` 为空，但 `endpoint.local` 仍然给出本机 endpoint id。

### `GET /api/ai/endpoints`

当前账号名下的 endpoint 列表（来自 auth service 的 `GET /endpoints`）：

```json
{
  "signedIn": true,
  "user_id": "usr_3k8pq7zr4m2n",
  "endpoints": [
    {
      "endpoint": "6a26025b0375bfb57ffb4573e94cf88ae2ade84a4e929810b08426218932d797",
      "created_at": "2026-11-16T08:00:00.000Z",
      "current": true,
      "registered": true
    }
  ]
}
```

未登录时返回 `{ "signedIn": false, "user_id": null, "endpoints": [] }`，不会请求
auth service；`created_at` 可能为 `null`。返回项不包含其他账号的 endpoint，也不
包含 uid。

调用示例（宿主挂载在 `/<name>` 下）：

```bash
curl "$UI/abpilot-login-skill/api/ai/account"
curl "$UI/abpilot-login-skill/api/ai/endpoints"
curl "$UI/abpilot-login-skill/api/ai/workspaces"
```

### `GET /api/ai/workspaces`

账号下每个 endpoint 及其发布的工作区。工作区来自各 endpoint 自己的
`/manifest.json`，不是 auth service：

```json
{
  "signedIn": true,
  "user_id": "usr_3k8pq7zr4m2n",
  "endpoint": "6a26025b0375bfb57ffb4573e94cf88ae2ade84a4e929810b08426218932d797",
  "gateway": "http://127.0.0.1:49405",
  "warning": null,
  "devices": [
    {
      "endpoint": "6a26025b0375bfb57ffb4573e94cf88ae2ade84a4e929810b08426218932d797",
      "current": true,
      "online": true,
      "created_at": null,
      "error": null,
      "workspaces": [
        {
          "workhash": "b4b83dac52",
          "title": "daemon · b4b83dac",
          "url": "http://127.0.0.1:49405/6a26025b.../b4b83dac52/",
          "deepLink": "abpilot://open/6a26025b.../b4b83dac52/"
        }
      ]
    }
  ]
}
```

未登录返回 `devices: []`；宿主没有 daemon 原语时 `devices` 为空并带 `warning`；
对端休眠时该 device 为 `online: false` 并带 `error`，其他 device 正常返回。


## 外部访问：同一登录用户的 endpoint（旧宿主兼容）

`app/package.json` 声明：

```json
"external": {
  "enabled": true,
  "allow": [],
  "deny": ["/abpilot-login-skill"]
}
```

普通外部 peer 默认被拒绝。初始化时注册：

```js
ctx.external.authorize(({ endpointId }) => service.authorize({ endpointId }));
```

`service.authorize` 的判定：

1. 未登录 → `false`；
2. 调用方就是本机 endpoint（独立 CLI 与 Desktop 托管模式都成立）→ `true`；
3. 请求带 `x-abpilot-identity`，离线验签通过且 `ep` 等于调用方 endpoint →
   `sub === 当前 user_id`；
4. 否则调 `GET /endpoints/{caller}`（走本地缓存）取 uid，
   `caller.uid === 当前 user_id` → `true`，否则 `false`；
5. 异常/超时 → `false`。

宿主对每个外部请求都会调用该 authorizer，全局外部访问关闭时也一样；返回
`true` 后按工作区所有者处理：绕过路径/skill deny、不过滤 skill 列表，并标记
`req.abpilotOwner`。它不能打开全局外部开关（其他 peer 依旧被拒绝），也不影响
宿主本地 API（外部请求仍会被 `/api/external`、`/api/auth/logout` 等接口拒绝）。

### 外部访问的三种状态（gate）

外部调用者按“未登录 / 已登录无权限 / 已登录有权限”分成三种状态，gate 只负责前两种：

```js
ctx.external.gate((req, res) => {
  res.setHeader("Cache-Control", "no-store");
  // req.abpilotPermission.uid 由宿主设置：null = 未登录，非空 = 已登录
  // 工作区技能位于 `.agents/` 下，sendFile 必须允许 dotfiles。
  res.sendFile(req.abpilotPermission?.uid ? deniedFile : signInFile, { dotfiles: "allow" });
  return true;
});
```

1. **未登录**（endpoint 没有 uid）：宿主返回 `app/gate.html`，页面显示 **Sign in**
   按钮，**不自动弹登录**；点击后调用 `ABPILOT.login()`，由 App 弹出登录并把**这台
   设备**的 endpoint 注册到账号，随后重载当前 URL；仍被拒绝时按退避重试（宿主对未知
   endpoint 有 10 秒负缓存）。本机 Desktop 网关通过同源 `/auth/session` 和
   `/auth/login` 打开原生窗口，其他浏览器提示在 ABPilot 中打开。
2. **已登录无权限**（uid 非空但工作区没有授予）：宿主返回 `app/denied.html`，显示
   当前账号、**Try again** 和可选的 **Switch account**；页面不会自动登录，避免把
   已经登录的用户困在登录循环里。
3. **已登录有权限**：`ctx.external.permissions` 返回非 `none`（admin 或某个 skill 的
   `read`/`write`），宿主直接放行工作区，按角色权限工作；gate 不会被调用。

`denied.html` 的判断来自宿主附加在请求上的 `req.abpilotPermission`：登录 skill 的
permission provider 是权威来源。工作区 shell 也要求至少一个有效授权；已登录但所有
skill 都是 `none` 的账号会看到 `denied.html` 而不是空工作区。

宿主只在**外部门面导航**（`Accept: text/html` 的 `GET`/`HEAD`）被拒绝时调用 gate，
并直接在原路径上响应（不重定向，否则会丢掉 daemon 的 `/<endpoint>/<workdir>`
前缀）。非导航请求（`fetch`、XHR）保持机器可读的 `401 { "error":
"sign_in_required" }` 或 `403 { "error": "permission_denied" }`；没有注册
gate 的工作区仍返回原来的 403 页面。gate 不放开 `/api/*`：账号接口依旧只允许
本机或 authorizer 接受的调用者。

## UI

页面提供 Account / Workspaces / Permissions 三个 tab 和一个状态栏，
界面文案全部为英文。

- `/#/`（或 `/<name>/iframe/`）：未登录时只有 **Signed out** 卡片和登录入口。
- 已登录：顶部 tab **Account** / **Workspaces** / **Permissions**：
  - **Account**：邮箱、User ID、会话过期时间，以及 Refresh / Sign out；
  - **Workspaces**：各 endpoint 及其工作区；本机 endpoint 未注册时显示提示与
    **Register this endpoint**，每个设备行可复制 endpoint、复制深链、打开工作区以及
    **Delete**（二次确认后删除该 endpoint）；底部 **Refresh workspaces**。
  - **Permissions**：角色、邀请和用户管理；顶部的 **Permission cache** 卡片显示缓存
    条目数和缓存时间，并提供 **Clear permission cache** 强制重新查询。
- `/#/login`（兼容旧 `/iframe/login` 链接）：App / Desktop 走当前设备原生登录；
  无原生能力的独立宿主保留邮箱 → 验证码两步，支持重发倒计时和错误提示。
- 不提供 same-account 访问说明、endpoint owner 查询和 auth server 设置卡片；auth
  service 地址始终留在服务端（用 `ABPILOT_AUTH_URL` 或 `POST /api/config` 切换）。
- 技术栈：React 19 + Tailwind CSS v4 + Vite + `HashRouter`；相对 API 路径，
  兼容 iframe 和 workspace 根页面；移动端 44px 点击区、16px 表单字号、底部安全区。
- 不自绘应用标题栏；页面只提供 tab、内容卡片和底部状态栏。

## 构建

```bash
cd skills/abpilot-login-skill/web
npm install
npm run build
```

构建产物输出到 `../app`，不会删除 `app/package.json`、`app/index.js`、
`app/service.js`。`web/node_modules` 不提交。

## 测试

```bash
cd skills/abpilot-login-skill
npm test
```

用例覆盖：登录并注册 endpoint、uid 缓存命中/负缓存/强制刷新/手动清空、
同账号授权、endpoint 列表与删除（含删除本机后重新注册、清 uid 缓存、跨账号 403）、
AI 账号/endpoint 列表（未登录空状态、不泄露 token/authUrl）、
退出删除 endpoint 与本地 token、失效 token 清理、邮箱校验、切换/恢复 auth
server（接口与状态都不暴露地址）。

宿主侧（共享存储 + authorizer）的回归在：

```bash
cd cli
npm test
```

## 配置

| 变量 | 说明 |
| --- | --- |
| `ABPILOT_AUTH_URL` | 覆盖默认 auth service base URL（优先级低于账号页保存的值） |

默认值（生产 alias）：

```text
https://5btchlheby6u46iaq7ttx62qdy0tzmut.lambda-url.us-east-1.on.aws
```

开发/测试环境使用 `srv` README 中的 Dev URL，在账号页 **Auth server** 卡片里
粘贴新地址保存即可（地址不会回显）。

## 安全注意

- 独立模式的 token 只存在本机共享存储中；原生模式的 token 由对应客户端保管，`/api/state` 永不返回 token。
- auth service 地址只存在于服务端配置、`ABPILOT_AUTH_URL` 和 `srv` 文档中；
  `/api/state`、`/api/config`、AI 接口和账号页 UI 都不返回、不展示该地址。
- 外部 authorizer 依赖 daemon 注入的 `x-abpilot-endpoint-id`；客户端伪造的同名
  header 会被 daemon 丢弃。判定失败/超时一律拒绝。
- 全局外部访问关闭时 authorizer 仍然生效：同一账号的 endpoint 可以访问，但其他
  peer 仍按拒绝处理；它不会打开全局外部访问。
- 只对 `ctx.store` 写入 token 和 uid 缓存，不记录验证码、不把验证码写入日志。
- 修改 auth server 会清空本地会话，避免把旧服务的 token 发给新服务。
