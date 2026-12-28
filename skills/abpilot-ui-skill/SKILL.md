---
name: abpilot-ui-skill
description: 创建 ABPilot UI skill app（React + Tailwind CSS）。Use when 用户要为 abpilot ui 开发/创建 web 插件、skill app、编写 app/package.json、index.js、iframe 页面，或需要兼容 ABPilot 外部访问与移动端 WebView 的界面规则。
---

# ABPilot UI Skill

`abpilot ui` 会扫描 skills 目录，把带 `app/` 的 skill 加载为界面入口。
标题栏的在线账户头像和 endpoint 弹窗由宿主管理；skill iframe 无需另开连接来登记在线状态。
ABPilot UI 是「左侧入口 + 右侧 iframe + 可选 AI 对话」的宿主：

桌面端由托盘菜单打开独立的首次引导、工作区初始化和日志窗口，没有综合管理界面。
Desktop 不再内置或管理 Unity Preview；内容开发通过 `abpilot-app-unity-skill`
在用户工作区的 `./app` 构建本地 Preview，由工作区工具启动和控制，不调用 Desktop
Preview API，生成的可执行文件、资源包和运行凭据不提交 Git。
每次实际启动（含自动恢复/重启）前执行 `npm i`；UI、登录、Desktop 三个 skill 中缺少任意一个时，再执行
`npx -y skills add abpilot-cc/skills --skill abpilot-ui-skill abpilot-login-skill abpilot-desktop-skill --agent opencode --yes`。
任一安装失败都不会启动工作区，成功后固定执行 `npm run daemon`。
缺失的 package.json、`abpilot: "latest"` 依赖及 `daemon: "abpilot ui"`
脚本会自动补齐；已有脚本和依赖版本保持不变。工作区脚本必须遵守桌面分配的
`PORT` / `ABPILOT_PORT`，不要依赖可配置的默认启动命令。安装可能执行 npm
生命周期脚本，用户应只添加可信目录；安装与服务输出可在桌面独立启动日志窗口查看，
该窗口按服务复用并自动刷新，关闭窗口不会停止工作区。

宿主 AI 对话在运行时接收的新消息会进入 OpenCode 服务端队列，当前回合结束后按顺序执行；未投递的消息可在输入框上方删除。输入框有文字或附件时显示发送按钮，运行中且输入框为空时显示停止按钮。切换会话或重连会恢复服务端队列，skill 无需自行维护。

- **React skill app（新 UI 默认）**：`web/` 使用 React + Tailwind CSS，构建到 `app/` 后作为 iframe 页面。
- **静态 skill app**：`app/index.html` 直接作为 iframe 页面；仅用于最小调试或已有项目。
- **JS skill app**：`app/package.json` 的 `abpilot.plugin` 指向 Node.js 入口，入口可以挂 API、WebSocket、事件和额外页面。

ABPilot 的规则与早期版本不完全相同，尤其是：

- **不要给资源写死根路径**。ABPilot 可能把 UI 挂在 `/<endpoint>/<workdir>/` 前缀下，资源必须使用相对路径。
- **不要自己拼接外部前缀**。daemon 会在转发前剥离外部前缀，浏览器侧只需要相对 URL。
- **凭证代理的二进制下载**：像 Google Play `generatedapks.download` 这类接口，浏览器链接从运行时 API root 派生，token/key 只在服务端使用；服务端流式转发、处理背压和断连取消，设置 `no-store` 与 attachment，不把二进制解析为 JSON，不接受任意上游 URL，也不将下载等同于设备安装或发布操作。
- **节点自动发现仅使用局域网 mDNS**；跨网络使用完整 EndpointId 或 `abpilot://open/...` 工作区链接，不提供种子发现配置。
- **外部工作区深链需用户确认**：桌面端与移动端接收 `abpilot://open/...` 时，先展示与官网一致的安全警告、endpoint、工作区和完整链接；确认后才启动本地服务或打开目标，移动端也在确认后才保存工作区。剪贴板启动入口走同一个确认流程。不要依赖深链自动打开，也不要将分享链接视为身份验证或访问授权。
- **桌面端复制分享链接**：托盘 `Copy Deep Link` 复制 `https://abpilot.cc/s/<endpointId>/<workhash>/`，使用完整 endpoint ID 和 16 位 workdir hash；接收端仍支持 `abpilot://open/...`，分享链接不改变外部访问权限。
- **桌面端深链确认窗口**：使用独立 Window，沿用 Welcome 的柔和渐变与卡片风格，分区显示安全警告、endpoint、工作区 hash 和完整链接；链接仅作文本展示。取消、Escape、关闭窗口均拒绝，只有明确点击 Open workspace 才可连接或启动服务，IPC 仅限当前本地确认窗口及当前请求。
- **桌面浏览器登录**：Desktop 自有独立邮箱验证码窗口和系统凭据存储，CLI 只镜像公开 profile。经本机网关访问时，宿主与登录拦截页可调用该网关 origin 的 `GET auth/session` / `POST auth/login`（POST 带同 origin 的 Origin 与 `X-ABPilot-Client: cli-ui`），轮询完成后重载原工作区 URL；关闭窗口即取消。它们是网关自身接口，不是工作区 API，不拼接 endpoint/workdir 前缀，不调用远端桌面登录、不跨 origin 扫描端口、不传 JWT，也不放宽外部权限。iframe 优先使用宿主 bridge；移动端仍走 `ABPILOT.login()`。
- **iframe 根地址是 `/<name>/iframe/`，不是 `/<name>/`**。
- **主 URL 与内部 iframe 地址必须分离**：侧栏主入口注册 `app.reg({ url: "/" })`，不要注册 `"/iframe/"`。宿主主 URL 使用 `#/<name 去掉末尾 -skill>/`，不包含 `-skill` 后缀或 `/iframe/`；例如 `abpilot-rebot-skill` → `#/abpilot-rebot/`、`abpilot-scheduler-skill` → `#/abpilot-scheduler/`。子页面、查询参数和 hash 保留，旧主链接由宿主自动规范化。
- **不要为了精简主 URL 重命名 skill 或修改 API / 存储命名空间**：`package.json.name`、`ctx.name`、`ctx.mountPath`、内部 iframe、API、外部权限路径和共享存储仍使用完整 skill 名。纯静态 app 的默认入口同样遵守主 URL 规则。
- **外部访问默认关闭**，并且由宿主统一判断；skill 不自行做权限处理。

## 技术栈规则（必须）

### 工作区角色权限

登录扩展可注册 `ctx.external.permissions(async ({endpointId,skillApp}) => result)`，
返回 `{uid,roles,permission:"none"|"read"|"write",admin:boolean}`。宿主以此作为最终
权限判断，不允许旧 authorizer 或外部开关绕过拒绝；异常/超时拒绝。外部访问统一走
这套 `checkPermissions`：同账号调用者是工作区 admin，可以看到并访问全部 skill。
skill 不要再自行添加 host-only/本地接口守卫（例如一律拒绝带 `x-abpilot-*` 头的
请求），否则会挡住同账号设备并绕过统一的权限判断。
`ctx.external.permission(endpointId,skillApp)` 可在服务端查询同一结果，
`ctx.external.skills()` 列出已发现的 app。宿主也提供仅本机可用的
`GET /api/permissions?endpointId=...&skillApp=...`。

宿主在调用 `checkPermissions` 前会验证调用方身份：`x-abpilot-identity` 是 account
service 为本 endpoint 签发的短期 Ed25519 断言，网关会剥离客户端自带的副本并注入内嵌
宿主的 token。宿主离线验签（JWKS 或 `ABPILOT_IDENTITY_PUBLIC_KEY`），要求断言里的
`ep` 等于传输层认证的 `x-abpilot-endpoint-id`，通过后把 `sub` 作为 uid；没有有效断言
才回退到 endpoint→uid 注册表。skill 不直接解析这个头，只消费 `checkPermissions` 的
`uid`/角色结果。

**统一权限规则（必须）**：任何权限判断都走宿主的 `checkPermissions`，skill 不要
自己再写一套准入逻辑。具体地：

- 不要在路由或中间件里根据 `x-abpilot-endpoint-id`、`x-abpilot-daemon`、
  `x-abpilot-owner` 等请求头自行放行/拒绝，也不要把 skill 标记成“仅本机”
  （例如用 `403 local_only` 拦下所有带外部头的请求）。这些判断会挡住同账号设备，
  并绕过宿主统一的权限结论。
- 面向 AI 的接口（`/api/ai/**`）与 UI 接口使用同一规则：宿主以“当前 endpoint”
  作为调用者调用 `checkPermissions`，不再为 AI 路由单独保留 local-only 例外。
  因此同账号 admin 可以访问 `/api/ai/**`，无权限调用者同样被拒绝。
- 宿主已在请求进入 skill 前完成准入；skill 只需在需要资源级授权（例如文件共享的
  单资源 ACL）时调用 `ctx.external.permission`，不要重复做账号/角色准入。
- 唯一保留的本机约束是 login skill 的安全边界：账号写入（登出、删除 endpoint、
  触发验证邮件）和权限管理仍需 host-only 校验。账号凭证类 skill 不再自行做
  local-only 检查，统一由 `checkPermissions` 决定准入。

Account skill 提供每工作区/所有者隔离的角色、email 邀请和多角色关联；当前登录
所有者在所有工作区自动是 admin。anonymous 必须已登录，默认无权限。
仅 admin 可用 AI 对话和 gateway 代理。只读角色只能 GET/HEAD/OPTIONS，以及 skill
内的 WebDAV PROPFIND，禁止写入
和 WebSocket；读写角色可以升级 skill WebSocket。**读取路由必须无副作用**，
不要用 GET 执行写入、调用 AI 或运行命令。无权限 app 会从菜单隐藏。
宿主在每次请求/建连时检查，不追溯已打开的流。Account skill 的角色/用户授权/邀请
管理允许同账号远端设备访问，每次强制重新验证 endpoint 所属 UID，不能仅信任
admin/owner 标记；其他账号的受邀 admin 仍不可修改权限。账号写入和权限管理是
login 保留的 host-only 安全边界。

文件共享等资源型 skill 应在服务端查询上述宿主权限，并与资源自身的
`none/read/write` 上限取交集。不能把同账号、admin/owner 标记、分享链接或可伪造的
客户端参数当作数据权限兜底。文件写入与共享配置管理必须分开，普通读写成员不能
通过修改资源权限扩大自己的访问范围。

面向 iframe / workspace 的 skill UI 统一使用：

- **React 19+**
- **Tailwind CSS**（新项目使用 v4 + `@tailwindcss/vite`；已有项目可沿用 v3 的 PostCSS 配置）
- **Vite** + `@vitejs/plugin-react`
- `react-router-dom` 的 `HashRouter`

硬性规则：

- 不要为新 UI 引入 Vue、Svelte、Angular 或手写 DOM 渲染。
- 已有非 React skill 可以继续维护；新增页面、重构或重写必须迁移到 React + Tailwind CSS。
- Tailwind 用于布局、间距、颜色、响应式、暗色模式和状态样式；不要使用 Tailwind CDN，不要引入第二套 CSS 框架或组件库。
- 允许保留少量全局 CSS：`@import "tailwindcss";`、字体、根元素、安全区，以及确实无法用 utility 表达的规则。
- 纯 API / WebSocket、不提供页面的 skill 使用 `app.noUI()`，不需要前端技术栈。

## 目标目录结构

React skill app（新 UI 必须使用）：

```text
<skills-root>/<skill-name>/
├── SKILL.md
├── web/                  # React + Tailwind 源码；不会被宿主直接访问
│   ├── package.json
│   ├── index.html
│   ├── vite.config.ts
│   └── src/
│       ├── main.tsx
│       └── index.css
└── app/                  # 运行时产物 + 插件元数据
    ├── package.json
    ├── index.js          # 可选：API / WebSocket 入口
    ├── index.html        # Vite 构建产物，不要手改
    └── assets/
```

静态 app（仅用于最小调试或已有项目）：

```text
<skills-root>/<skill-name>/
├── SKILL.md
└── app/
    ├── package.json       # 可选，但推荐：标题、图标、外部策略
    ├── index.html
    └── assets/
```

`<skills-root>` 包括项目根目录下的 `.abpilot/skills`、`skills`、`.agents/skills`、`.opencode/skills`、`.claude/skills`、`.cursor/skills`、`.codex/skills`，以及 `~/.abpilot/skills` 等常见目录。CLI 也支持 `--skills-dir` 追加目录。

## 1. `app/package.json`

需要 API / WebSocket 的 app 必须声明入口；纯静态构建产物可以省略：

```json
{
  "name": "my-skill",
  "version": "0.1.0",
  "type": "module",
  "description": "What this skill app does",
  "abpilot": {
    "plugin": "index.js",
    "title": "My Skill",
    "section": "Tools",
    "icon": "dashboard",
    "description": "Shown in the sidebar",
    "external": {
      "enabled": false,
      "allow": ["/my-skill/iframe", "/my-skill/api/public"],
      "deny": ["/my-skill/api/private"]
    }
  }
}
```

字段说明：

- `name`：决定路由 `/<name>`、`/<name>/iframe/`、`/<name>/api/...` 和 `/<name>/ws`。
  只保留小写字母、数字和连字符；与 `api`、`assets`、`opencode`、`gateway`、`plugins`、`favicon.ico` 冲突的会被跳过。
- `type`：必须是 `"module"`。
- `abpilot.plugin`：入口文件，相对 `app/`；静态 app 可以省略。
- `abpilot.title` / `icon` / `description`：侧栏展示。`icon` 可以用内置图标名，也可以用 `https://...` 或绝对路径图片。
- `abpilot.section`：可选的侧栏分组名，静态和 JS 应用均支持。`app.reg({ section: "Tools" })` 可单独覆盖入口，空字符串取消分组。分组按首次出现排序，组内保留应用顺序，未分组入口归到末尾的 `Other`。可见入口都未分组时不显示标题。搜索支持组名，侧栏折叠后隐藏标题。
- `abpilot.external`：该 skill 的外部访问默认策略。完整路径、从站点根开始写；详见「外部访问」。
- `abpilot.auth`：可选。声明登录入口后，宿主会在侧栏底部显示登录/用户信息；详见「登录」。
- `abpilot.plugin` / `abpilot.title` 等字段统一写在 `abpilot` 下，侧栏与入口都读这一份。

内置图标名：

```text
app chat doc calendar mail todo table chart search settings robot
wiki folder link dashboard cloud star heart bell user
```

静态 app 也建议放 `package.json`，否则标题默认取目录名，外部策略也只能在代码里配置。

## 2. JS 入口

```js
export default function init(app, ctx) {
  // ctx: {
  //   name, mountPath, appDir, express, port, cwd,
  //   ai, gateway, external, auth, store, manifest
  // }

  // 注册侧栏入口；可多次调用注册多个入口
  app.reg({
    title: "My Skill",
    icon: "dashboard",
    description: "Does something useful",
    url: "/", // 相对插件挂载路径，最终 iframe 为 /<name>/iframe/
  });

  // API 挂在 /<name>/api/...，不要自己再拼 /<name>
  app.get("/api/items", (req, res) => {
    res.json({ items: [] });
  });

  // WebSocket 挂在 /<name>/ws
  app.ws("/ws", (socket) => {
    socket.send(JSON.stringify({ hello: "world" }));
  });
}
```

上下文要点：

- `ctx.name`：清洗后的 skill 名。
- `ctx.mountPath`：`/<name>`。
- `ctx.appDir`：`app/` 的绝对路径，静态文件、模板、数据文件都从这里取。
- `ctx.express`：Express 模块，用于 `static` 等中间件。
- `ctx.port`：当前 UI 端口。
- Desktop 启动工作区前会检查端口：只重启已确认属于同一 worktree、同一命令的占用进程；其他占用或无法确认归属时自动换端口。服务必须使用 `PORT` / `ABPILOT_PORT` 或 `{port}`，不能硬编码监听端口；skill 使用运行时的 `ctx.port`。
- `ctx.ai`：宿主 AI 对话能力。
  `await ctx.ai.telemetry(sessionID)` 可读取本工作区明确指定会话的用量快照，
  返回模型、`agent`、`context`（usedTokens/limitTokens/percent/compactions/
  cacheReadTokens/cacheTotalTokens/cacheHitPercent）、`sessionUsage`
  （cost/currency/scope:"session-cumulative"）、capturedAt/messageID/complete。
  Context 与缓存命中率沿用宿主聊天栏算法，计入回退和最近完成的压缩；
  数据是最近已上报快照，不是生成中实时估算。缺失测量为 `null`；
  分页读取不完整时 compactions 为 `null`。必须传真实 sessionID，不可用
  活跃标签页冒充当前工具所属会话；非本工作区会话拒绝访问。只返回用量和
  标题，不返回对话正文或凭据。涉及会话日志的 HTTP 接口由宿主
  `checkPermissions` 准入，并将会话累计成本与单次访问成本分开，不能重复相加。
  `agent` 优先取会话当前选择，缺失时取回退点之前最近助手消息的 agent；
  未知为 `null`。日志应保存访问时的 agent 快照，不得将当前 agent 回填到历史日志。
  模型提供器由宿主 AI 面板模型选择旁的 **Manage model providers** 图标管理；密钥、OAuth 和账号切换交给
  OpenCode 保存。`/api/opencode/providers` 与 AI 对话使用相同权限，获准聊天的远端
  用户也能添加、切换和移除提供器账号；变更影响宿主所有工作区的 OpenCode。
  仅本机可用 **Add provider** 新增 OpenAI 兼容端点（`action: "add"`），写入 OpenCode 全局配置，
  密钥由 OpenCode 单独保存。接口的 `canAdd` 表示是否可新增端点。
  此接口仅返回脱敏元数据，原始代理的 credential/integration 路由仍仅限本机。
  skill 不应将凭证放入浏览器或 `ctx.store` 来替代它。
- iframe 按钮要在当前标签页打开会话时，拿到 sessionID 后调用
  `window.parent.postMessage({ type: "abpilot:ai:focus", sessionID }, location.origin)`。
  宿主仅接受当前 iframe 的同源消息并展开 AI 面板；不要仅凭后端返回成功就提示对话已打开。
- `ctx.gateway`：把 loopback 网关能力暴露给 skill 服务端。
- `ctx.notifications`：宿主共享的有界领域事件通道（本机 UI、所有 skill、同账号
  endpoint 共用）。`subscribe(type, handler)` 返回取消函数，`type="*"` 订阅全部；
  `await publish(type, payload)` 或 `publish({type,payload})`，在本机订阅者执行后
  resolve（受宿主超时限制，不会 reject）；`recent(limit)` 只用于本机诊断。
  事件形如 `{id,type,source,local,at,payload}`：`source` 是 daemon 注入的可信
  endpoint id，`local:false` 表示由对端送达。`payload` 只是提示（JSON，<16KB），
  接收方必须重新读取账号/权限等权威状态，不能直接信任其中的 uid 或权限。
- 声明 `abpilot.auth` 的账号 provider 可选用服务端 `ctx.desktopAccount`：`available()`、
  `session()`（资料和会话代次）及 `request()`（受限的账号操作）。不要把它直接转发给
  浏览器；客户端登录优先使用当前设备的原生 `ABPILOT.login()`。
- `abpilot-srv-skill` 专用的服务端 `ctx.desktopSrv(req, operation)` 复用 Desktop
  登录。省略 operation 读取公开账号；业务请求带 `X-Srv-Account` 防止误用已切换的账号。
  宿主将外部调用的 `checkPermissions` UID 与 Desktop 账号绑定。Desktop 校验会话代次，
  向固定的 srv 地址转发 `{method, path, body?}` 并附加登录凭证，返回
  `{status, body, retryAfter?}`。新增 JSON 业务路由在 skill 注册并校验参数，权限由
  srv 判断，无需修改 Desktop。账号相关的 `/auth`、`/endpoints` 和 `/invitations`
  保留原有专用流程。不要声明第二个登录 provider 或直接转发浏览器指定的任意路径。
  Service Admin 的 UI 与 AI 共用路由实现，`api/ai/manifest` 列出全部操作。
  Athena 查询使用 `v2/apps/:id/events/query`，积分账单读取使用 `v2/billing/`，
  分别授权。直接展示 srv 返回的六位小数积分，`null` 表示尚未计量。
  事件 SQL 只经 Desktop 提交给 srv，不能传入 `ctx.db`；提交可能计费，遇到
  `202` 要保留 `queryId`，按照 `Retry-After` 用 GET 轮询，禁止自动重发 POST。
- `ctx.external`：当前 skill 的外部访问状态与策略。
- `ctx.store`：ABPilot UI 的共享本地存储，按 skill 名隔离（见「本地存储」）。
- `ctx.db`：宿主管理的共享 SurrealDB 服务端能力，提供
  `query(sql, bindings)`，适合业务表和原生 `RELATE` 图索引。同一工作区
  共用一个嵌入式引擎和 SurrealKV 目录，不同 skill 使用独立 SQL database/session。
  不得自行再开嵌入式引擎、连接私有数据库文件，或向浏览器/外部调用者暴露原始 SQL。
  此能力仅供可信 Node 插件代码；SQL database 分离不是恶意插件的安全沙箱。
  Knowledge 的节点/类型/附件元信息和树形/属性引用图边为 Markdown 派生索引：
  Markdown 是唯一数据真相，API 是唯一运行时修改入口，启动/Rebuild 从文件
  事务性重建；API 成功前同步文件，重建失败不回写覆盖源文件。
  同时提供树/图视图时，图的结构只读限制必须覆盖拖拽、按钮、快捷键和
  Undo/Redo 重放，不能仅隐藏画布拖拽手柄；可继续允许正文、属性和附件编辑。
  Knowledge 使用 `structureReadOnly=1` 对重放时的实际历史操作再次校验，
  并以 URL 参数 `view=graph` 保留显示方式。
- `ctx.manifest`：工作区标题文档（等同 `app.manifest`，见下文）。

工作区通过网关打开时，即使浏览器地址是 `127.0.0.1`，请求仍携带外部身份。
外部准入统一由宿主 `checkPermissions` 决定；skill 不应从客户端 header 推断
owner，也不应自行放行或拒绝同账号设备。未获授权的调用仍被宿主拒绝，AI 专用
接口与 UI 接口遵循同一规则。

`app.reg` 规则：

- 不调用 `app.reg` 且没有 `app.noUI()` 时，宿主会自动添加默认入口，`url` 为 `/`。
- 主入口必须使用 `app.reg({ url: "/" })`，不可使用 `"/iframe/"`。主 URL 是 `#/<name 去掉末尾 -skill>/`；宿主仍从 `/<name>/iframe/` 加载页面。iframe 内部路由用 hash，不要自己处理宿主前缀。
- 如果写 `app.reg({ url: "/settings" })`，宿主会加载 `/<name>/iframe/settings`，静态 app 需要自己提供该路径的 fallback，通常不建议。
- `app.reg({ url: "https://example.com" })` 会让 iframe 指向远程页面，宿主不代理该页面；外部策略也管不到远程页面本身。
- 纯 API / WebSocket、不需要侧栏入口时调用 `app.noUI()`。
- `app.reg` 的别名是 `app.register`。

工作区标题与屏幕方向：

- 宿主在 `GET /manifest.json` 返回本工作区的标题文档，默认 `{"title": "<目录名> · <短 hash>", "orientation": "portrait"}`。
- 短 hash 是工作区 workdir hash 的前 8 位（与 `abpilot://open/<endpoint>/<hash>/` 和桌面端托盘标签一致），这样同名目录的不同 worktree 也能区分；CLI UI 的侧栏标题和浏览器标签页标题也用这个值。
- 该路径不受外部访问策略限制（外部客户端要拿到标题和方向才能列出、打开工作区），其余路径仍然默认拒绝；文档里只放标题、方向这类元数据，不要塞 UI、数据或内部路由。
- 移动端用它作为工作区名称（并本地缓存），没有这个接口的服务不会显示；所以需要自定义名称时改这里。
- `orientation` 取 `"portrait"`（默认）或 `"landscape"`，大小写和首尾空格会被忽略，其他值一律按 `portrait` 处理。移动端打开工作区时按它锁定屏幕方向，关闭后恢复竖屏。
- 只有在页面确实能在横屏下正常使用时才写 `"landscape"`：横屏更宽更矮，要检查滚动、固定高度和左右安全区（刘海）；竖屏下不要依赖横屏专用布局。
- skill 可以用 `app.manifest.replace({...})` 覆盖整体或部分字段，例如 `app.manifest.replace({ orientation: "landscape" })`；`app.manifest.get()` 读取当前值，`app.manifest.clear()` 还原。
- 多个 skill 按加载顺序合并，后面的覆盖前面的；只传要改的字段，不要拼 URL 或路由信息。

ABPilot 没有宿主级登录体系，兼容接口固定返回：

```js
app.token();    // null
app.baseURL();  // "/"
```

不要移植依赖旧版 token / 服务端 baseURL 的代码；需要网关时用 `ctx.gateway`。

如果 skill 自己需要登录，用 `app.auth` 把登录结果上报给宿主（见「登录」），不要伪造 `app.token()`。

事件：

```js
app.on("skill:loaded", (payload) => {});
app.once("my:event", (payload) => {});
app.broadcast("my:event", { ok: true });
```

事件是进程内 EventEmitter，不持久化；长任务自行异步处理。

### 本地存储

需要持久化（token、会话、缓存）时用 `ctx.store`，不要自己再建数据库或散落的
文件。它是**当前工作区内** UI 与 skills 的共享本地 **SurrealDB** 数据库，
由宿主使用嵌入式 SurrealDB + SurrealKV 持久化，不启动网络监听，
不可改为 JSON 快照存储。默认数据库目录为
`~/.abpilot/cli/workspaces/<workhash>/state.surrealdb/`；`workhash` 为规范化工作区路径
SHA-256 的前 16 位，不同工作区 / worktree 使用不同文件，软链接别名使用同一文件。
旧全局 `~/.abpilot/cli/state.json` 保留但不自动复制，避免跨工作区传播凭据或权限。
当前工作区旧 `state.json` 可事务性导入一次，原文件保留，不覆盖已有数据库。
显式 `--state-file` / `ABPILOT_CLI_STATE` 可覆盖数据库路径；旧 `.json` 参数
会使用旁边的 `<file>.json.surrealdb/` 并导入该指定文件，不能让不同工作区共用覆盖路径。
UI 状态与 skill 状态使用同一数据库，独立记录写入，不以整文件快照覆盖，
写入错误会返回调用方。自动按 skill 名隔离：

```js
export default async function init(app, ctx) {
  await ctx.store.set("session", { token: "..." });
  await ctx.store.get("session");   // 值或 null
  await ctx.store.keys();           // 当前 skill 的 key 列表
  await ctx.store.all();            // 当前 skill 的完整对象
  await ctx.store.delete("session");
}
```

- 值必须是可 JSON 序列化的数据；不要存函数、Buffer 或循环引用。
- `ctx.store` 是异步 API，`init` 需要 `async` 时记得 `await`。
- 不同 skill 的 key 互不可见；不要用 `ctx.store` 存宿主或其他 skill 的配置。
- 只有确实需要跨重启保留的数据才写入；高频变化的内存状态放进程内。
- Chrome 等外部程序必须自管的原生 Profile 目录不属于 skill 元数据存储：
  `abpilot-chrome-skill` 将其放在 `~/.abpilot/chrome/workspaces/<workhash>/profiles/<id>/`，
  绝不放入工程目录。Profile 名称/ID 等元数据仍仅用 `ctx.store`，不得另建 JSON
  索引或私有数据库；禁止复用日常 Chrome 默认 Profile，浏览器控制和登录态管理
  API 的准入由宿主 `checkPermissions` 决定，skill 不再自行判定本机或远端。
- AI 访问审计也使用 `ctx.store` 并按工作区隔离，不得另建日志数据库。
  通过显式 POST 记录带工具、对话 ID、原因和 tags 的 AI 操作，普通 GET / UI
  读取不得写日志。Context、压缩次数和成本标明宿主快照或调用方上报，未知值为 `null`，
  不得伪造或把会话累计成本重复求和。含对话正文的日志查询、分析和清除同样由
  宿主 `checkPermissions` 准入，skill 不额外限制本机；清除必须明确确认，
  界面应提供搜索和预览。
  日志保留期应明确展示；Knowledge 默认 7 天，设置存入共享数据库，
  启动/定时/写入时清理过期记录。GET 只过滤过期项，不执行清理写入；
  缩短保留时间前提示永久删除的后果。

## 3. 路由与 URL 规则（新版 ABPilot 规则）

命名空间：

| 路径 | 用途 |
| --- | --- |
| `/<name>` | 宿主 SPA 的地址栏路由（HashRouter，不会请求服务器） |
| `/<name>/iframe/` | skill UI 页面与静态资源 |
| `/<name>/api/...` | skill HTTP API |
| `/<name>/ws` | skill WebSocket |

外部访问时，完整地址会变成：

```text
https://<gateway>/<endpoint>/<workdir>/<name>/iframe/
https://<gateway>/<endpoint>/<workdir>/<name>/api/items
```

daemon 会在转发给 UI 前剥离 `/<endpoint>/<workdir>`，所以 **skill 代码里永远不要拼这个前缀**，也不要假设 `location.pathname` 是 `/`。

### React + Tailwind 构建

前端源码放在 `web/`，构建产物放在 `app/`。宿主只读取 `app/`，`web/` 不会被直接访问。

`web/package.json`（版本跟随仓库当前锁定版本）：

```json
{
  "name": "my-skill-ui",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build"
  },
  "dependencies": {
    "react": "^19.1.0",
    "react-dom": "^19.1.0",
    "react-router-dom": "^7.18.3"
  },
  "devDependencies": {
    "@tailwindcss/vite": "^4.1.0",
    "@types/react": "^19.1.0",
    "@types/react-dom": "^19.1.0",
    "@vitejs/plugin-react": "^5.0.0",
    "tailwindcss": "^4.1.0",
    "typescript": "^5.9.0",
    "vite": "^7.0.0"
  }
}
```

`web/vite.config.ts`：

```ts
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  build: {
    // 从 web/ 输出到 skill 的 app/，保留 package.json 和 index.js
    outDir: "../app",
    emptyOutDir: false,
  },
});
```

`web/index.html`：

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta
      name="viewport"
      content="width=device-width, initial-scale=1, viewport-fit=cover"
    />
    <title>My Skill</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

`web/src/index.css` 只保留 Tailwind 入口和必要的全局规则：

```css
@import "tailwindcss";

html,
body,
#root {
  min-height: 100%;
}
```

`web/src/main.tsx`：

```tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>
);
```

构建：

```bash
cd web
npm install
npm run build
```

宿主不会运行 Vite 构建。提交前必须执行 `npm run build`，把 `app/index.html` 和 `app/assets/` 一起提交；`web/node_modules` 不提交（`web/.gitignore` 至少包含 `node_modules/`）。`app/` 中必须有构建后的 `index.html` 和相对资源，不要手改 `app/index.html`。

### 静态资源

- Vite 的 `base` 必须是 `"./"`，不要写 `"/"` 或 `"/<name>/"`。
- 构建产物输出到 `app/`，`index.html` 和 `assets/` 使用相对路径。
- 不要使用 `/assets/app.js`、`/<name>/assets/app.js` 这类根绝对路径。
- Vite 生成的 `index.html` 和 `assets/` 由构建负责；`app/package.json` 和 `app/index.js` 要保留。

### 前端路由

iframe 内部必须使用 `react-router-dom` 的 `HashRouter`：

```tsx
<HashRouter>
  <Routes>
    <Route path="/" element={<Home />} />
    <Route path="/settings" element={<Settings />} />
    <Route path="*" element={<Home />} />
  </Routes>
</HashRouter>
```

原因：

- 不需要服务端 SPA fallback。
- 外部前缀变化时不会影响路由。
- 不会和宿主的 `/<name>` 地址栏路由冲突。

不要使用 `BrowserRouter`；它需要动态计算 basename，容易在 iframe、外部前缀和移动端 workspace 根路径下出错。

### API 与 WebSocket

在 iframe 页面里一律使用相对路径。页面地址是 `/<name>/iframe/` 时：

```js
// /<name>/iframe/ -> /<name>/api/items
const items = await fetch(new URL("../api/items", document.baseURI));

// 外部访问时自动变成
// /<gateway>/<endpoint>/<workdir>/<name>/api/items
```

但**同一套前端作为 workspace 根页面被移动端 WebView 打开时，API 是子路径而不是兄弟路径**：

```text
iframe:      /<name>/iframe/      -> ../api/items -> /<name>/api/items
workspace:   /<endpoint>/<workdir>/ -> api/items   -> /<endpoint>/<workdir>/api/items
```

所以不要无条件写 `../api`。用下面的 helper 同时兼容两种承载方式：

```js
const embedded = window.self !== window.top;
const iframeSurface = embedded || /\/iframe\/?$/.test(location.pathname);
const base = embedded
  ? document.baseURI
  : `${location.origin}${location.pathname.replace(/\/?$/, "/")}`;
const apiRoot = new URL(iframeSurface ? "../api/" : "api/", base);

const items = await fetch(new URL("items", apiRoot));
```

WebSocket 同理：

```js
const wsRoot = new URL(iframeSurface ? "../ws" : "ws", base);
wsRoot.protocol = wsRoot.protocol === "https:" ? "wss:" : "ws:";
const socket = new WebSocket(wsRoot);
```

`iframeSurface` 同时覆盖“嵌在宿主里”和“直接打开 `/<name>/iframe/`”两种调试方式；只看 `window.self !== window.top` 会在直接打开 iframe URL 时把 API 拼错。

`<endpoint>/<workdir>/` 是外部前缀；daemon 会在转发前剥离它。helper 只负责让浏览器请求带上当前前缀，不要自己解析或拼接 endpoint/workdir。

不要使用：

```js
fetch("/api/items");             // 外部访问时会丢前缀
fetch("/my-skill/api/items");    // 硬编码，外部前缀下也错
new WebSocket("/my-skill/ws");   // 同上
```

### 服务端转发

skill 前端不要直接访问网关。由 skill 服务端通过 `ctx.gateway` 转发：

```js
app.get("/api/proxy", async (req, res) => {
  try {
    const upstream = await ctx.gateway.fetch("/<endpoint>/<workdir>/api/data");
    res.status(upstream.status).json(await upstream.json());
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});
```

这样浏览器只请求同源的 `/<name>/api/proxy`，外部访问时也保持一致。

网关还提供与账号无关的 peer 原语，用于「列出某个 endpoint 的工作区」：

```js
const manifest = await ctx.gateway.peerManifest(endpointId);
// { endpointId, online, workspaces: [{ workhash, title? }], error }

await ctx.gateway.pinPeer(endpointId);   // 让 daemon 持续拨号（例如蜂窝网络）
await ctx.gateway.unpinPeer(endpointId); // 释放 pin
```

`ctx.gateway` 不知道账号或归属：哪些 endpoint 属于当前用户由 skill 自己决定。
对端离线返回 `online:false`（带 `error`），不要把它当成本地 API 失败；标题在
各工作区自己的 `/manifest.json` 里，可用 `ctx.gateway.fetch("/<endpoint>/<workdir>/manifest.json")`
读取。宿主会在启动时清理上一轮遗留的 pin。

### 通知

`ctx.notifications` 提供宿主级的有界事件通道，用于「账号变化」这类跨进程、跨
endpoint 的提示。调用方身份以 `x-abpilot-identity` 断言为主，通知只是尽力而为的
补充，不再承担权限刷新：

```js
export default function init(app, ctx) {
  const stop = ctx.notifications.subscribe("account", (message) => {
    // message.source 是 daemon 注入的可信 endpoint；message.local=false 表示对端送达
    void refreshAuthoritativeState(); // 不要信任 payload 里的 uid/权限
  });
  await ctx.notifications.publish("account", { event: "signed_in" });
  // stop() 取消订阅
}
```

`publish` 只在本机订阅者执行后 resolve（受宿主超时限制，不会 reject）；`recent()`
仅用于本机诊断。payload 是 JSON 且小于 16 KB，只是提示，必须重新读取账号/权限。
跨 endpoint 发送时由 skill 自己通过 `ctx.gateway.fetch` 调用对端的
`/<endpoint>/<workhash>/api/notifications`，对端宿主只接受同账号 owner 的调用。

## 4. 界面规则

移动端工作区顶层页面可监听 `window` 的 `abpilot:resume` 事件，在网关检查后补拉状态、恢复已断开的 WebSocket 或 SSE。事件不携带身份信息，也不保证对端在线；保留正常连接与草稿。iframe 内仍需处理自身的连接关闭、重试和可见性变化。

skill 页面位于 ABPilot 的右侧 iframe，移动端 WebView 中则可能直接占满内容区。布局和样式使用 Tailwind utility；不要新增组件级 CSS 文件或内联 `style`，除非是 Tailwind 无法表达的安全区、第三方样式适配等少数情况。

### 不要做标题栏（必须）

- **不要**自绘顶部应用名栏、返回栏、通知铃铛、AI 对话按钮。
- 桌面端宿主已经提供：左侧栏、内容标题、AI 对话入口。
- 桌面端和移动端都不要做标题栏；移动端只有右上角宿主三点菜单，也不要因此补一个标题栏。内容标题可以放在正文中。
- 页面直接从内容区开始。
- 功能工具栏、搜索框、Tab、筛选器可以保留，但不要把它们做成「第二个应用标题栏」。

### 允许底部状态栏

底部状态栏 / 工具条 / 统计条是允许的，建议贴底并占满宽度。用 Tailwind 实现：

```tsx
<footer className="sticky bottom-0 mt-auto w-full border-t border-slate-200 bg-white/95 px-4 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] text-xs text-slate-500 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95 dark:text-slate-400">
  Ready
</footer>
```

不要把状态栏放到顶部。

**底部安全区由页面自己负责。** 宿主把 iframe 铺到屏幕底部，不在 iframe 外面预留
home indicator 的高度，所以页面里的 `env(safe-area-inset-bottom)` 就是真实值：

- 有底部状态栏时，把它写成 `pb-[calc(0.5rem+env(safe-area-inset-bottom))]`（见上面的例子）；不要为了安全区再套一层固定高度的占位，否则会多出一条空白带。
- 没有底部状态栏的页面，给最外层容器加 `pb-[env(safe-area-inset-bottom)]`，否则最后一行内容会压到 home indicator 下面。

### 自适应铺满

- **界面内容不要限制宽度**：页面根容器、主内容区随 iframe / WebView 铺满可用宽度，不要设置固定宽度或 `max-width` 上限。
- 不要用 `max-w-*`、Tailwind `container` 或 `mx-auto` 搭配限宽容器把主内容居中收窄；允许正常的内边距，以及弹窗等局部组件的尺寸约束。
- 内容区要在 iframe / WebView 内自适应。
- 使用 Grid / Flex 的流式布局，不要依赖桌面固定列宽。
- 表格、代码块、宽图表放进可横向滚动的容器，不要让整个页面横向滚动。

### 主题

iframe 不会自动继承宿主主题，至少支持系统主题。Tailwind 的 `dark:` 默认跟随 `prefers-color-scheme`：

```tsx
<main className="min-h-dvh bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
  <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900">
    ...
  </section>
</main>
```

`web/src/index.css`：

```css
@import "tailwindcss";

html,
body,
#root {
  min-height: 100%;
}
```

不要在页面里写死白色背景或只适配亮色；不要用 Tailwind CDN 或运行时 `<style>` 注入主题。

## 5. 移动端 WebView 兼容规则

Desktop 仅向同账户注册的远端设备列出工作区；无法确认归属时，端点的
`/manifest.json` 返回 HTTP 200 和 `workspaces: []`。空列表不能用来判断设备离线。
已知链接仍由工作区服务执行访问控制，工作区自己的标题文档不受此发现规则影响。

ABPilot 移动端会从 `GET <gateway>/manifest.json` 读取 `endpointId` 和工作区 hash，然后直接打开：

```text
<gateway>/<endpointId>/<workhash>/
```

移动端打开工作区时没有原生标题栏：WebView 占满整屏，宿主只在右上角浮出一个三点菜单（复制 `abpilot://open/<endpointId>/<workhash>/...` 链接、关闭）。页面直接展示内容，不要补做标题栏；需要时在正文中提供内容标题和导航，并按下面规则处理安全区。右上角约 48×48 的区域留给宿主的菜单按钮，不要在那里放关键操作或会遮挡的浮层。

本节用 CSS 说明行为约束；React + Tailwind 项目用 utility 实现：`min-h-dvh`、`pb-[env(safe-area-inset-bottom)]`、`min-h-11`、`text-base`、`touch-manipulation`、`overflow-x-auto`、`max-w-[92vw]` 等。不要为了这些规则新增组件级 CSS。

### 屏幕方向

工作区默认竖屏。需要在横屏展示时，在本工作区的 `GET /manifest.json` 里声明方向（见上文「工作区标题与屏幕方向」）：

```json
{ "title": "my-project", "orientation": "landscape" }
```

移动端打开该工作区时按这个值锁定屏幕方向，关闭工作区后恢复竖屏；其他页面始终竖屏。

- 只有页面在横屏（更宽更矮）下确实可用时才写 `"landscape"`：内容要能纵向滚动，不要依赖只有竖屏才够用的固定高度或 `vh` 布局。
- 横屏时刘海在左右两侧，宿主已经用原生安全区留白，页面不要再自己加左右 padding 补偿；底部 home indicator 由页面用 `env(safe-area-inset-bottom)` 处理（宿主不预留）。
- 不要用 JS 自己调用屏幕方向 API；方向由宿主按 manifest 统一管理，skill 端只声明。

### 运行环境：User-Agent 与 `window.ABPILOT`

移动端 WebView 会在页面脚本执行前注入宿主标识，并把 `Abpilot/<版本>` 追加到 User-Agent（例如 `... Mobile/15E148 Abpilot/0.1.0`）。同时同步挂上 `window.ABPILOT`：

```js
window.ABPILOT.host       // 'abpilot'
window.ABPILOT.version    // '0.1.0'
window.ABPILOT.platform   // 'ios' | 'android'
window.ABPILOT.workspace  // { endpointId, workhash, base }，普通网页下为 null
window.ABPILOT.user       // { id, name, email } | null，当前登录用户快照
window.ABPILOT.open(url)  // 在新的应用内 WebView 中打开 url，返回是否已发起
window.ABPILOT.getLoginUser() // Promise<{ id, name, email } | null>
window.ABPILOT.login()    // Promise<{ id, name, email } | null>，取消时为 null
```

- 判断是否运行在 ABPilot 内：`navigator.userAgent.includes('Abpilot/')` 或 `!!window.ABPILOT`；`document.documentElement.dataset.abpilot` 也是版本号。
- **登录信息**：`getLoginUser()` 用 `await` 读取当前用户；未登录、普通浏览器或桌面 iframe 中降级为 `null`。`user` 字段只有 `id`、`name`、`email`，**token 和登录服务地址不会进入页面**。
- **发起登录**：`await ABPILOT.login()` 会拉起 App 内置的邮箱验证码登录，成功后返回用户信息，用户取消返回 `null`。普通 skill 页面应在用户点击等手势里调用，不要自动弹出；CLI 宿主页（`cli/ui`）在首次加载且 App 未登录时会提示一次，之后由底部账号入口重试。
- 登录状态可能在页面打开后变化（例如用户在设置里退出）。监听 `abpilot:user` 事件，`event.detail.user` 与 `getLoginUser()` 的返回值同形；同时 `abpilot:ready` 在 `DOMContentLoaded` 触发一次。
- 需要初始化时机时可以监听一次 `abpilot:ready` 事件（`event.detail` 与上面字段一致，包含 `user`）。桌面 iframe 和普通浏览器里没有这个对象，功能必须能降级。
- **打开新的 WebView**：用 `ABPILOT.open(url)`。相对路径按当前页面解析；以 `/` 开头的路径按当前工作区解析（不是网关根）。工作区内的地址会作为新的工作区视图打开（仍可复制 `abpilot://` 深链）；其他源的地址在通用 WebView 中打开。新页面同样有右上角三点菜单（复制 URL、关闭），栈式叠加，关闭即返回上一页。
- 兜底：iOS 上不调用 API 时，`target="_blank"` 与 `window.open(...)` 也会打开新的 WebView（Android 暂不支持），但它们无法补全工作区前缀，因此**推荐显式调用 `ABPILOT.open()`**，并避免使用根路径 `/xxx`。
- 移动端支持 `ABPILOT.open("abpilot://open/<endpoint>/<workhash>/")`，用户确认后打开工作区，保留深链的路径、查询参数和锚点。
- 不要把 `ABPILOT.open()` 当作唯一入口：核心跳转仍要能用普通 `<a href>` / `location` 在桌面环境工作。

### viewport 与安全区

```html
<meta
  name="viewport"
  content="width=device-width, initial-scale=1, viewport-fit=cover"
/>
```

```css
html,
body,
#root {
  min-height: 100%;
}

body {
  min-height: 100vh;
  min-height: 100dvh;
  -webkit-text-size-adjust: 100%;
  overscroll-behavior: contain;
}

/* 底部固定栏必须给内容留出安全区空间 */
.screen {
  min-height: 100dvh;
  padding-bottom: env(safe-area-inset-bottom);
}
```

- 用 `100dvh`，不要只写 `100vh`（iOS 地址栏/键盘会裁切）。
- 顶部安全区由宿主处理；**底部安全区由页面处理**（宿主不在 iframe 外面预留）。底部栏加 `env(safe-area-inset-bottom)`，没有底部栏就给最外层容器加 `env(safe-area-inset-bottom)`；左右贴边元素可加 `env(safe-area-inset-left/right)`。
- 不要做 `position: fixed` 的顶部栏；移动端由宿主处理顶部安全区，页面内容从状态栏下方开始。

### 触摸与可读性

- 按钮、链接、开关等点击区域至少 **44 × 44 px**。
- 表单控件 `font-size: 16px`，避免 iOS 聚焦时自动放大。
- 交互不要依赖 hover；同时提供 `:active` / focus 状态：

```css
button,
a,
input,
select,
textarea {
  min-height: 44px;
  font-size: 16px;
  touch-action: manipulation;
}

@media (hover: hover) {
  button:hover {
    filter: brightness(1.05);
  }
}
```

- 不要用超小字号（建议正文 ≥ 14px，辅助信息 ≥ 12px）。
- 列表项之间留出足够间距，避免误触。

### 下拉框箭头位置（必须）

- 所有单选下拉框统一使用原生 `<select>` + 自绘箭头，保留原生键盘操作和移动端选择器；不要为了箭头重写成自制菜单。
- `<select>` 使用 `appearance-none`（必要时补 `-webkit-appearance: none`）隐藏系统箭头，避免各浏览器默认三角贴住右边框或出现双箭头。**仅增加 padding 不能可靠移动系统箭头。**
- 外层使用 `relative min-w-0`，且只包裹控件，不包含标签、提示或错误文本。箭头相对此容器 `absolute right-3 top-1/2 -translate-y-1/2`，保证距右边框 **12px**、始终垂直居中；不要靠空格、字符 `▼`、固定 `top` 像素或外层整行高度定位。
- 箭头大小统一 **16 × 16px**，设 `pointer-events-none`、`aria-hidden="true"`；`select` 使用 `w-full min-w-0 pl-3 pr-10`，为文本与箭头预留独立空间，长选项不得覆盖箭头。控件高度至少 44px，字号至少 16px。
- 提取为共享 Select 组件供各页面复用；亮/暗主题、禁用和 focus 状态都要清晰可见。不要将这套单箭头样式用于 `multiple` 或多行 `size` 列表。

```jsx
<label className="grid min-w-0 gap-2">
  <span>Visibility</span>
  <div className="relative min-w-0">
    <select
      className="min-h-11 w-full min-w-0 appearance-none rounded-lg border border-slate-300 bg-white py-2 pl-3 pr-10 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
    >
      <option value="private">Private</option>
      <option value="public">Public</option>
    </select>
    <svg
      className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500 dark:text-slate-400"
      viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.5" aria-hidden="true" focusable="false"
    >
      <path d="m4 6 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </div>
</label>
```

验收时检查桌面浏览器和移动端 WebView，在 390px 宽度、长选项、亮/暗主题及禁用状态下，箭头都应居中、距右边框 12px、不与文本重叠；点击箭头区域仍应打开原生选择器。

### 响应式断点

```css
.grid {
  display: grid;
  gap: 12px;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

@media (max-width: 640px) {
  .screen {
    padding-left: 12px;
    padding-right: 12px;
  }

  .desktop-only {
    display: none;
  }

  h1 {
    font-size: 20px;
  }
}
```

### 表格与横向滚动

```css
.table-scroll {
  width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}

.table-scroll table {
  min-width: 640px;
}
```

只让容器滚动，不要设置 `body { overflow-x: hidden }` 来掩盖布局问题。

### 弹窗与键盘

```css
.dialog {
  width: min(92vw, 560px);
  max-height: calc(100dvh - 32px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
  overflow: auto;
}
```

- 弹窗内容自己滚动，不要超出屏幕。
- 底部按钮不要被键盘遮住；必要时 `scroll-padding-bottom` 或聚焦时滚动到可视区。

### WebView 行为

- 需要打开新页面时用 `ABPILOT.open(url)`（见上文「运行环境」）；`target="_blank"` / `window.open` 只是 iOS 上的兜底。
- 不要拦截 Android 返回键；让宿主 WebView 处理历史后退，前端使用 hash 路由即可自然工作。
- 不要自己读取设备安全区做顶部留白；宿主已经处理顶部安全区。底部相反：宿主不预留底部安全区，页面必须自己用 `env(safe-area-inset-bottom)` 处理。
- 右上角约 48×48 的区域属于宿主菜单，不要在那里放关键操作或浮层。

## 6. 外部访问

外部访问由 ABPilot UI 的所有者控制，默认关闭。

### 默认策略

- 外部访问总开关默认关闭：UI 不发布 daemon 路由，外部请求也会被拒绝。
- 开启后默认只放行 `chat` / `gateway`；`skills` 是 opt-in，必须在策略里显式设为
  `true` 才会对外暴露 skill 应用（账号、凭据类接口不应默认对外）。
- skill 默认 enabled；外部访问统一由宿主的 `checkPermissions`（权限 provider 或常规
  外部策略）判断，同账号调用者作为工作区 admin 可看到并使用全部 skill。skill 不要
  再单独添加 host-only/本地接口守卫。
- 策略路径在匹配前会解码、折叠斜杠、拒绝 `..` 段并转为小写，所以 `/OPENCODE`
  或 `/%6fpenode` 不能绕过 `/opencode` 的 allow/deny 规则。
- 外部用户只能看到启用的 skill，不能修改外部策略。

### 声明策略

在 `package.json` 中：

```json
{
  "abpilot": {
    "plugin": "index.js",
    "external": {
      "enabled": true,
      "allow": ["/my-skill/iframe", "/my-skill/api/public"],
      "deny": ["/my-skill/api/private"]
    }
  }
}
```

或在 JS 初始化时：

```js
export default async function init(app, ctx) {
  app.get("/api/public", (req, res) => res.json({ ok: true }));
  app.get("/api/private", (req, res) => res.json({ secret: true }));

  await ctx.external.configure({
    enabled: true,
    allow: ["/my-skill/iframe", "/my-skill/api/public"],
    deny: ["/my-skill/api/private"],
  });
}
```

规则：

- 安装登录权限 provider 时，准入完全由 `checkPermissions` 决定，本节
  `external` 的 `enabled` / `allow` / `deny` 只作为未安装 provider 时的旧默认策略使用。
- skill 的 `enabled` 只控制该 skill 是否对外部可见，**不会**打开全局外部总开关；总开关仍由 UI 所有者控制。
- `allow` / `deny` 是**完整站点路径**，从 `/` 开始，不是相对 `app/` 的路径。
- 非空 `allow` 是白名单：只允许列出的前缀；`/my-skill/iframe` 会匹配 `/my-skill/iframe/...`。
- `deny` 永远优先。
- 静态页面需要把 `/<name>/iframe` 写进 `allow`，否则外部用户打不开 UI。
- 只暴露只读、窄接口；不要把写库、代理转发、带密钥的接口开放出去。

### `ctx.external` API

ABPilot 没有旧版的 `app.external` / `app.externalWs`；外部策略统一用 `ctx.external`，WebSocket 用 `app.ws`。

```js
ctx.external.status();                 // 可用性、enabled、endpoint、外部 URL、capabilities
ctx.external.enabled();
ctx.external.policy();                 // 当前 skill 的 allow/deny/enabled
ctx.external.capabilities();           // { chat, gateway, skills }
ctx.external.url("/api/public");       // 完整外部 URL；无外部路由时为 null
ctx.external.configure({ ... });       // 修改本 skill 的对外策略

// 额外放行某些外部调用者；传 null 撤销
ctx.external.authorize(async ({ endpointId, path, method }) => {
  return endpointId === allowedEndpoint;
});

// 登录扩展：接管被拒绝的外部门面导航（未登录 / 已登录无权限）
ctx.external.gate((req, res) => {
  res.setHeader("Cache-Control", "no-store");
  // 宿主已附加权限 provider 的决定：uid 为空 = 未登录，非空 = 已登录
  res.status(200).type("html").send(
    req.abpilotPermission?.uid ? noPermissionPage : signInPage
  );
  return true; // 已响应；返回 false 时宿主回落到 403
});
```

`ctx.external.configureCapabilities()` 和 `ctx.external.allowSkill()` 是宿主级扩展接口，skill 一般不应主动修改；需要权限时读取状态并降级即可。

`ctx.external.authorize` 用于「登录同一账号的 endpoint 可完全访问」这类按调用者
判定的场景：

- 对每个外部请求都会运行，全局外部访问总开关关闭时也不例外；但不能自己打开外部访问。
- 返回 `true` 时宿主把请求当作工作区所有者：路径/skill 的 deny 被绕过、skill
  列表不再过滤，`req.abpilotOwner === true`。
- 仍不能访问宿主本地 API（`/api/external`、`/api/auth/logout`、`/api/config`
  等）——这些接口在通过守卫后会再次拒绝外部请求。
- 抛错或超时按拒绝处理；每个外部请求都会调用，判定时要使用本地缓存，避免每次
  访问远端接口。
- login skill 的账号写入（登录、登出、刷新、增删 endpoint、触发验证邮件）和权限
  管理仍须 host-only 校验（例如检查 `x-abpilot-endpoint-id` 头）；authorizer 接受
  同账号调用者只代表可以访问工作区，不能让远端注销宿主或删除 endpoint。其他
  账号/凭据类 skill 不再自行加本地校验，统一由 `checkPermissions` 准入。

`ctx.external.gate` 用于「登录扩展接管被拒绝的外部导航」的三种状态：

- **未登录**（没有 `req.abpilotPermission.uid`）：显示登录页，页面里放 **Sign in**
  按钮，点击后再调用 `ABPILOT.login()` 让宿主 App 弹出登录；**不要在加载时自动
  弹**。登录后设备 endpoint 注册到该账号，authorizer 在下一次加载时放行。页面应在
  登录后重试同一 URL（宿主对未知 endpoint 有短暂负缓存）。
- **已登录无权限**（`uid` 非空但权限 provider 返回 `none`）：显示无权限页，说明当前
  账号，提供重试/换账号，但不要再次自动登录，否则已登录用户会被困在登录循环。
- **已登录有权限**：正常放行工作区，gate 不会被调用。权限 provider 在工作区 shell
  （`skillApp` 为空）上也要返回调用者的最佳授权，否则无授权的已登录账号会看到
  无权限页而不是空工作区。

其余 gate 约定：

- 只在外部导航（`Accept: text/html` 的 `GET`/`HEAD`）且调用者被拒绝时调用；未登录
  的非导航请求收到 `401 sign_in_required`，已登录无权限的收到 `403
  permission_denied`。
- 直接在**请求的路径**上响应，不要重定向：daemon 会在转发前剥掉
  `/<endpoint>/<workdir>` 前缀，绝对路径的 `Location` 会丢掉工作区前缀。
- 没有注册 gate 时宿主保持原来的 403 页面；gate 抛错或返回 `false` 时同样回落。
- gate 不改变外部策略，也不放行 `/api/*`：账号接口仍然只允许本机和 authorizer
  接受的调用者。

### AI / 网关能力的注意事项

AI 对话中可用工作区相对路径引用预览图，例如 `![预览](.abpilot/preview/result.png)`。拥有 `chat` 权限的调用方可通过宿主的 `api/opencode/workspace-image` 读取工作区内的 PNG、JPEG、GIF 或 WebP（最大 20 MB）。不要把敏感图片放在共享工作区内。

在 AI 对话中用工作区相对路径链接文件，例如 `[报告](docs/report.md)`。拥有 `chat` 权限的用户可通过 `api/opencode/workspace-file` 读取工作区内的 UTF-8 文本（按纯文本显示）和上述图片，单个文件最大 20 MB。文件和图片均拒绝路径越界、符号链接、硬链接、隐藏文件和常见敏感路径。文本检查只能识别部分凭据格式，不能依赖它保护所有秘密。

外部策略的 `chat` 和 `gateway` 是全局能力。如果 skill 自己的 API 会调用 `ctx.ai` 或 `ctx.gateway`，先检查：

```js
const caps = ctx.external.capabilities();
if (!caps.chat) {
  return res.status(403).json({ error: "External AI chat is disabled" });
}
```

不要把「外部可访问的 skill 接口」变成绕过 `chat` / `gateway` 能力的后门。

## 7. 登录（可选）

宿主没有自己的账号体系：登录由 skill 自己实现（自己的表单、cookie / token、
登录页）。宿主只在侧栏底部显示登录入口和当前用户，状态来自 skill 上报。

### 声明登录入口

在 `app/package.json` 里声明，宿主无需等待 JS 执行就能显示登录入口：

```json
{
  "abpilot": {
    "plugin": "index.js",
    "auth": {
      "login": "/login",
      "logout": "/logout"
    }
  }
}
```

- `login`：未登录时侧栏「Sign in」按钮打开的页面，相对 skill 挂载路径，最终为
  `/<name>/iframe/login`。写绝对 `https://...` 会在新标签页打开。
- `logout`：可选；退出后打开的页面，用于让 skill 展示退出结果。
- 简写 `"auth": "/login"` 等价于 `{ "login": "/login" }`。
- 使用 HashRouter 的应用应声明 `"login": "/#/login"`；宿主会把 hash 传给 iframe，保持 iframe 根路径及网关前缀不变。
- 没有声明 `auth` 的 skill 不会占用侧栏底部的位置。

### 上报登录用户

登录成功后调用 `app.auth.setUser()`；退出时调用 `app.auth.clear()`：

```js
export default function init(app, ctx) {
  // 没有 manifest 声明时，也可以在代码里声明；ctx.auth 是同一个对象
  app.auth.require({ login: "/login" });

  app.auth.onLogout(async () => {
    // 宿主侧栏点了 Sign out 时执行：清理该 skill 自己的会话
  });

  app.post("/api/login", (req, res) => {
    const user = authenticate(req); // 你自己的认证逻辑
    app.auth.setUser({
      id: user.id,
      name: user.name,
      nickname: user.nickname, // 可选，非空时优先用作侧栏显示名。权限判断仍使用稳定的 id。
      avatar: user.avatar, // 可选，http(s) 或相对路径
      email: user.email,   // 可选
    });
    res.json({ ok: true });
  });

  app.post("/api/logout", (req, res) => {
    app.auth.clear();
    res.json({ ok: true });
  });
}
```

`app.auth` API：

```text
require({ login, logout, title })  // 声明登录入口
setUser({ id, name, avatar, email }) // 上报当前用户
clear()                            // 清除当前用户
user() / status()                  // 读取当前状态
login(path) / logoutPath(path)      // 更新登录 / 退出页面
onLogout(handler)                  // 宿主触发退出时回调
```

规则：

- 宿主不保存密码、不代理登录请求，也不持久化用户；进程重启后需要 skill 重新上报。
- skill 自己的会话/token 可以放在 `ctx.store`（UI 共享本地存储）里，启动时读取并
  重新 `setUser()`；不要伪造宿主登录态。
- 侧栏只显示一个账号：优先显示已上报用户的那个 skill，否则显示第一个声明了登录的 skill。
- 账号信息只在本机可见；外部访问的 `/api/auth` 固定返回 `{ apps: [] }`，
  `/api/auth/logout` 也只接受本机 UI 调用。
- 登录页在 iframe 内打开，因此仍然遵守相对 URL / hash 路由规则。

## 8. 最小静态示例（仅调试）

> 这个示例只用于理解最小静态加载，不作为新 UI 模板。新 skill UI 必须按「技术栈规则」使用 React + Tailwind CSS。

```text
my-skill/
├── SKILL.md
└── app/
    ├── package.json
    ├── index.html
    └── assets/
        ├── app.css
        └── app.js
```

`app/package.json`：

```json
{
  "name": "my-skill",
  "version": "0.1.0",
  "type": "module",
  "description": "A small ABPilot UI skill app",
  "abpilot": {
    "title": "My Skill",
    "icon": "dashboard",
    "description": "A small ABPilot UI skill app",
    "external": {
      "enabled": false,
      "allow": ["/my-skill/iframe", "/my-skill/api/public"],
      "deny": []
    }
  }
}
```

`app/index.html`：

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta
      name="viewport"
      content="width=device-width, initial-scale=1, viewport-fit=cover"
    />
    <title>My Skill</title>
    <link rel="stylesheet" href="./assets/app.css" />
  </head>
  <body>
    <main class="screen">
      <section class="grid" id="content" aria-live="polite"></section>
      <footer class="statusbar" id="status">Ready</footer>
    </main>
    <script type="module" src="./assets/app.js"></script>
  </body>
</html>
```

`app/assets/app.js`：

```js
const status = document.querySelector("#status");
const content = document.querySelector("#content");

async function load() {
  status.textContent = "Loading...";
  try {
    const res = await fetch(new URL("../api/public", document.baseURI));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    content.innerHTML = "";
    for (const item of data.items ?? []) {
      const card = document.createElement("article");
      card.className = "card";
      card.textContent = item.title ?? String(item);
      content.append(card);
    }
    status.textContent = `${data.items?.length ?? 0} item(s)`;
  } catch (err) {
    status.textContent = err.message;
  }
}

load();
```

`app/assets/app.css`：

```css
:root {
  color-scheme: light dark;
  --bg: #fff;
  --panel: #f6f7f9;
  --text: #17181c;
  --muted: #6b7280;
  --border: #e5e7eb;
  --accent: #2563eb;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #111318;
    --panel: #181b22;
    --text: #f3f4f6;
    --muted: #9ca3af;
    --border: #2a2f3a;
    --accent: #60a5fa;
  }
}

* {
  box-sizing: border-box;
}

html,
body {
  min-height: 100%;
}

body {
  margin: 0;
  min-height: 100vh;
  min-height: 100dvh;
  background: var(--bg);
  color: var(--text);
  font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
  -webkit-text-size-adjust: 100%;
}

.screen {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  padding-bottom: calc(16px + env(safe-area-inset-bottom));
}

.grid {
  display: grid;
  gap: 12px;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
}

.card {
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--panel);
}

.statusbar {
  margin-top: auto;
  position: sticky;
  bottom: 0;
  padding: 8px 0;
  color: var(--muted);
  font-size: 12px;
  background: linear-gradient(transparent, var(--bg) 30%);
}
```

这个示例没有自绘标题栏，使用相对资源，API 也使用相对路径，因此本地、外部前缀和移动端 WebView 都能工作。

## 9. 验证

先构建 React UI，再启动宿主：

```bash
cd web
npm run build
cd ..
abpilot ui
```

确认：

1. 左侧出现 skill 入口，标题/图标正确。
2. iframe 地址为 `/<name>/iframe/`，页面资源不 404。
3. 页面内 API 请求不出现根路径 `/api/...`。
4. 调整浏览器宽度到 390px 左右，检查：
   - 没有横向滚动
   - 按钮可点击区域足够
   - 底部栏不被安全区遮挡
   - 表单聚焦不乱跳
5. 外部访问：
   - 默认关闭时外部 URL 不可达
   - 开启后只访问 `allow` 中的路径
   - `deny` 路径返回 403
6. 如果同时用于移动端 WebView，在模拟器/真机中检查：右上角不被页面元素遮挡、底部不被 home indicator 遮挡；用 `ABPILOT.open()` 打开的新页面能正常显示并可通过右上角菜单关闭。

## 10. 常见问题

**iframe 空白**

- React app 没有先执行 `cd web && npm run build`，或 `app/index.html` 不是最新构建。
- 静态 app 必须有 `app/index.html`。
- JS-only app 没有静态 `index.html` 时，要么自己挂载 `/iframe` 路由，要么调用 `app.noUI()` 做成纯 API skill。
- 静态文件在 `/<name>/iframe/`，不是 `/<name>/`。

**底部多出一条空白带**

- 页面为底部安全区重复留白：宿主不再在 iframe 外面预留 home indicator 的高度，`env(safe-area-inset-bottom)` 只应由页面自己的底部栏或最外层容器消费一次。别再套一层固定高度的占位。

**资源 404**

- Vite `base` 写成了 `/` 或 `/<name>/`；改为 `"./"`。
- `outDir` 没有指向 `../app`，或 `emptyOutDir: true` 删掉了 `app/package.json` / `app/index.js`。
- HTML 里用了 `/assets/...`；改为 `./assets/...`。

**可以用 Vue / 原生 HTML 吗？**

- 新 UI 不可以。统一使用 React + Tailwind CSS；静态 HTML 示例只用于最小调试或维护已有项目。
- 纯 API / WebSocket skill 不需要 UI，调用 `app.noUI()` 即可。

**Tailwind 样式不生效**

- 没有在 `web/src/index.css` 写 `@import "tailwindcss";`。
- Vite 没有配置 `@tailwindcss/vite`（v4）或 v3 的 PostCSS 配置。
- 修改后没有重新执行 `npm run build`，`app/assets` 还是旧产物。

**API 404 / 外部访问 404**

- 前端用了根绝对路径 `/api/...` 或硬编码 `/<name>/api/...`。
- 改为相对路径 `new URL("../api/...", document.baseURI)`。
- 外部访问时检查 `allow` 是否包含 `/<name>/iframe` 和对应 API。

**外部 403**

- 总开关未开启。
- 该 skill 被设为 `enabled: false`。
- 全局 `skills` 能力被关闭。
- `allow` 白名单没有覆盖目标路径，或 `deny` 命中了目标路径。

**侧栏没有入口**

- 没有调用 `app.reg` 且调用了 `app.noUI()`。
- skill 名与保留路由冲突。
- `app/index.html` 或 `abpilot.plugin` 指向的入口不存在。

**出现两个标题栏**

- 页面自己画了顶部标题/返回/通知栏。删除它，只保留内容区工具栏或底部状态栏。

## 11. 提交前检查清单

- [ ] `app/package.json` 的 `name` 只含小写字母、数字、连字符。
- [ ] UI 使用 React + Tailwind CSS，没有引入 Vue / Svelte / 其他 CSS 或组件框架。
- [ ] 前端源码在 `web/`，已执行 `npm run build`，`app/index.html` 和 `app/assets/` 已提交。
- [ ] `app/index.html` 是 Vite 生成产物，不是手写或旧文件。
- [ ] Vite `base: "./"`、`outDir: "../app"`、`emptyOutDir: false`。
- [ ] Tailwind 通过 `@tailwindcss/vite`（v4）或 v3 PostCSS 构建，未使用 CDN。
- [ ] `web/src/index.css` 包含 `@import "tailwindcss";`。
- [ ] iframe 内使用 `react-router-dom` 的 `HashRouter`，未使用 `BrowserRouter`。
- [ ] API / WS 使用相对 URL，不硬编码 `/<name>` 或 `/api`。
- [ ] 没有自绘应用标题栏。
- [ ] 宽度自适应，无固定 `max-width`，无整页横向滚动。
- [ ] 移动端：`viewport-fit=cover`、`min-h-dvh`、安全区、44px 点击区域、16px 表单字号。
- [ ] 单选下拉框隐藏系统箭头，统一使用右侧 12px、垂直居中的 16px 自绘箭头；文本预留 `pr-10`，无贴边、双箭头或文本重叠，点击箭头仍能打开选择器。
- [ ] 支持 ABPilot 内运行：能识别 `Abpilot/` UA 或 `window.ABPILOT`，新窗口通过 `ABPILOT.open()` 打开并在桌面环境降级。
- [ ] 需要 App 登录信息时用 `ABPILOT.getLoginUser()` / `ABPILOT.login()` 并监听 `abpilot:user`；页面拿不到 token，桌面环境降级为未登录。
- [ ] 需要横屏时在 `/manifest.json` 声明 `orientation: "landscape"`，并确认页面在横屏下不裁切、可滚动；不需要时不要声明。
- [ ] 外部策略默认关闭或显式收窄；`allow` 包含 `/<name>/iframe`。
- [ ] 外部可访问接口不泄露密钥、不提供写操作、不绕过 `chat` / `gateway` 能力。
- [ ] 需要登录时用 `abpilot.auth` 声明入口，并通过 `app.auth.setUser()` / `clear()` 上报状态。
- [ ] 需要持久化时使用 `ctx.store`，没有另建数据库或私有状态文件。
- [ ] 需要按调用者放宽外部访问时使用 `ctx.external.authorize`，判定结果有缓存，失败/超时按拒绝处理。

### Launch a standalone workspace game

From a workspace WebView use `window.ABPILOT.launchGame({gameId:
"abpilot-game", entryPath: "game/ios/catelog.json"})`. Choose the platform
directory using `ABPILOT.platform`; the path is relative to the workspace, not
the skill iframe. In a same-origin hosted skill iframe use the parent shell's
bridge when the frame does not have one. A missing method or `"failed"`
result means the page should keep its current view. Never put a ticket in
page state or construct the external app URL yourself.

The desktop Mono player reads the Addressables `app.json`. Optional managed DLLs use
`hotUpdate.assemblies` in dependency order; publish signed DLL TextAssets as
described in `abp-unity/packages/abp.launch/README.md`. The native launcher,
not the workspace page, owns conflict recovery and the per-workspace wasm DB.
# Unity Preview display controls

Preview content must match the selected Player Profile's target (`macos` or
`windows`), architecture (`arm64`/`universal` on macOS, `x64` on Windows),
publisher and configuration. A universal Player is not compatible with an
ARM64-only Profile merely because it can run on ARM64. Desktop release CI
builds its Preview from the same commit with an explicit publisher key; never
substitute a different Profile. Preview is desktop Mono only; mobile and IL2CPP
are unsupported. DLL changes require a process restart, not an in-process swap. Build/CI details
belong in maintainer documentation, not the release-facing desktop skill.

For development Unity Player automation, use `playerctl.mjs rpc <run-id>
--method display.get` to inspect the actual rendering size and safe area.
`display.set` accepts paired integer `width`/`height` (64–8192 actual Unity
window pixels), optional `pixelRatio` (0.25–4, default 1), and optional
`insets: {top, right, bottom, left}` in top-left simulated display pixels.
`IUiDisplay` dimensions equal window dimensions × pixelRatio (rounded);
390×844 at ratio 3 simulates 1170×2532. This does not override OS DPI or
increase screenshot/render-buffer resolution. Hit coordinates stay in actual
window pixels. Responses include actual `width`/`height` plus `pixelRatio`
and simulated `displayWidth`/`displayHeight`.
All four insets are required, nonnegative, and must leave a nonempty area.
`insets: null` restores the platform display provider. This reuses
`AbpUi.IUiDisplay.Instance`; direct `Screen.safeArea` readers are not overridden.
Window resizing is standalone-only. Production Players omit these controls.
