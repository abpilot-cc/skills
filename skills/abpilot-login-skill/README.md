# ABPilot Login Skill

ABPilot UI 的 Account 扩展，提供：

- 邮箱验证码登录与退出。
- iroh endpoint 注册、查看和删除。
- 账号下的工作区发现与打开。
- 邮箱邀请、自定义角色及逐 skill app 的只读/读写权限。

## 安装（免提示）

在目标工作区目录执行：

```bash
npx -y skills add abpilot-cc/skills --skill abpilot-login-skill --agent '*' --yes
```

`npx -y` 和 `--yes` 分别跳过 npm 与 skills 确认；`--agent '*'` 安装到所有支持的 AI 助手。追加 `--global` 可改为全局安装。

## 使用

1. 从 [abpilot.cc](https://abpilot.cc) 下载 ABPilot，并打开目标工作区。
2. 安装后启动或重启工作区的 ABPilot UI，让宿主扫描并加载该 skill 的 `app/`。
3. 在 **Account** 页面使用邮箱验证码登录；在 **Permissions** 中管理角色、邀请与权限。

默认连接生产认证服务；自定义服务可通过 `ABPILOT_AUTH_URL` 或账号页的 **Auth server** 设置。凭证保存在宿主的共享 `ctx.store`，不应提交到仓库。

完整行为、宿主 API 和安全边界见 [SKILL.md](./SKILL.md)。安装 skill 本身不会安装 ABPilot 客户端或自动启动宿主。

## 开发与测试

`app/` 包含插件及运行所需的前端资源，`web/` 为 React + Tailwind CSS 源码，`test/` 为回归测试。

在本 skill 目录运行：

```bash
npm test
```

## 下载

ABPilot 桌面端、移动端及相关下载：[https://abpilot.cc](https://abpilot.cc)。
