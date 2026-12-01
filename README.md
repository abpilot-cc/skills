# ABPilot Skills

ABPilot 官方 skills：为 AI 编程助手提供 UI 开发规范，以及工作区账号与权限管理扩展。

ABPilot 桌面端、移动端及相关下载请访问 **[https://abpilot.cc](https://abpilot.cc)**。

## 安装（免提示）

需要 Node.js 和 npm。在目标工作区目录执行：

```bash
npx -y skills add abpilot-cc/skills --skill abpilot-ui-skill abpilot-login-skill --agent '*' --yes
```

`npx -y` 跳过 npm 下载确认，`--yes` 跳过 skills 确认，`--agent '*'` 为所有支持的 AI 编程助手安装，避免交互选择。默认安装到当前项目；需要全局安装时追加 `--global`。

也可以单独安装：

```bash
npx -y skills add abpilot-cc/skills --skill abpilot-ui-skill --agent '*' --yes
npx -y skills add abpilot-cc/skills --skill abpilot-login-skill --agent '*' --yes
```

## Skills

| Skill | 用途 |
| --- | --- |
| [abpilot-ui-skill](./skills/abpilot-ui-skill/README.md) | 使用 React + Tailwind CSS 开发 ABPilot UI skill app，遵循相对 URL、外部访问和移动端适配规范。 |
| [abpilot-login-skill](./skills/abpilot-login-skill/README.md) | 邮箱验证码登录、设备 endpoint 注册、工作区角色与 skill app 权限管理。 |

安装后可让 AI 助手按对应 `SKILL.md` 工作。UI skill 是开发指南；Login skill 还包含可由 ABPilot UI 加载的 `app/` 插件和前端源码。

`npx skills` 安装的是 skill，不会安装 ABPilot 客户端或自动启动工作区。请先从 [abpilot.cc](https://abpilot.cc) 下载 ABPilot，再使用目标工作区。
