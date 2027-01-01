---
name: abpilot-desktop-skill
description: ABPilot Desktop 更新与网关操作。Use when 用户需要查询 Desktop 版本、检查更新、查看更新内容或发起升级、管理网络代理或网络共享、查询同账号 Endpoint、配置 Clash/Mihomo 域名/IP 路由和出口、测试或断开代理连接、打开/分享工作区、排查 Desktop 连接、读取本机连接信息、重启某个工作区服务或查看其日志，或按托盘菜单完成 About/日志/重启操作。无界面，不指导构建 Desktop 产品本身。工作区本地 Unity Preview 与 app/app-content 内容工程由 abpilot-app-unity-skill 负责。
---

# ABPilot Desktop 网关

操作已安装的 Desktop 本地网关：发现并打开工作区、读取连接信息、按服务重启与
查看日志，以及管理本机网络代理和同账号设备间的网络共享。本 skill 没有侧边栏界面。

Preview、`./app` Unity 宿主、`app-content` 内容包与三条 npm 命令不属于本 skill，
见 `abpilot-app-unity-skill`。

## Desktop updates

For version, release notes or upgrade requests, follow [Desktop updates](references/desktop.md#desktop-updates).
Use authenticated local `GET /built-in/v1/updates/status` for inspection,
`POST /built-in/v1/updates/check` to check and download, and only on an
upgrade request `POST /built-in/v1/updates/open` for user confirmation.
Leave **Restart & Update** to the user. A check or a ready package never
proves installation. Desktop updates do not require workspace registration.

## Choose the guide

| User task | Guide |
| --- | --- |
| Desktop version, update check or upgrade | [Desktop updates](references/desktop.md#desktop-updates) |
| Desktop gateway, open/share a workspace, troubleshoot connectivity | [Desktop gateway](references/desktop.md#desktop-gateway) |
| Restart the selected workspace or inspect its logs | [Restart a workspace](references/desktop.md#restart-the-current-workspace) |
| Network Proxy, Network Sharing, same-account endpoints, routing rules and connections | [Network API and routing](references/network.md) |
| Build or run a local Unity Preview, author app-content | `abpilot-app-unity-skill` |

## Operating rules

- Ordinary gateway use needs no Unity, SDK or source checkout. Do not rebuild
  Desktop as a workaround for a workspace problem.
- Read connection information locally and disclose only what the requested
  operation needs. Never print tokens, place them in URLs or share connection
  files. Do not send management requests to a gateway or workspace URL.
- A workspace can have several worktrees. Select the exact service by canonical
  path; stop and clarify when the match is missing or ambiguous.
- A workspace restart affects only that workspace; warn that chat/windows may
  disconnect. It is not a substitute for restarting a Preview process.
- If a request's response never arrives (tool/session disconnect), the result is
  unknown. Reconnect and inspect status/logs before retrying.
- Do not enable remote access, install updates or delete user data without
  authorization.
- Read the network guide before editing routes. Keep existing rules and use
  validated, revision-checked API writes. Enabling sharing or expanding its
  destination range requires explicit approval on the exit device.

## Reporting results

Report the workspace and the observed outcome: status, the service/URL you used,
and any log excerpt needed to explain a failure. Do not expose credentials and do
not describe Desktop product-source details. Never claim a restart or open
succeeded when the status was not observed.
