# ABPilot UI Skill

为 AI 编程助手提供 ABPilot UI skill app 开发规范：React + Tailwind CSS、插件 API、iframe 页面、相对 URL、外部访问策略和移动端 WebView 适配。

## 安装（免提示）

在目标工作区目录执行：

```bash
npx -y skills add abpilot-cc/skills --skill abpilot-ui-skill --agent '*' --yes
```

`npx -y` 和 `--yes` 分别跳过 npm 与 skills 确认；`--agent '*'` 安装到所有支持的 AI 助手。追加 `--global` 可改为全局安装。

## 使用

在 AI 编程助手中提出需求，例如：

> 使用 abpilot-ui-skill，为当前 ABPilot 工作区创建一个 React + Tailwind CSS 的任务看板。

完整开发规范见 [SKILL.md](./SKILL.md)。本 skill 只提供开发指南，不包含可直接运行的 UI app；创建的插件由 ABPilot UI 加载。

## 下载

ABPilot 桌面端、移动端及相关下载：[https://abpilot.cc](https://abpilot.cc)。
