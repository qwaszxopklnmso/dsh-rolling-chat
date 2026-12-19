# DSH Rolling Chat

一个面向 DeepSeek Harness 桌面端的新聊天模式与配套插件。它不修改任何系统插件或已有插件，只作为本地 add-on 安装到 profile。

## 功能

- **滚动聊天模式** (`rolling-chat`)：基于自带的「聊天模式」，按**用户发送的消息**滚动上下文；助手回复、pwsh 等工具调用与工具返回都不单独计数，始终跟随所属用户消息一起保留。
- **窗口大小可调**：`windowMessages`（即 `n`）默认 `12`，允许 `3` 到 `100`。首次人为发送的消息永远保留在最前面，作为该会话持续生效的 prompt/rule，并且不占用滚动窗口计数。滚动上下文只统计用户消息，工具调用与返回不会占用窗口名额。
- **联网搜索开关**：输入框左侧提供 **联网搜索 开/关** 按钮，同时支持 `/rolling-websearch on|off`。关闭时通过 per-agent 的 `tools.restrict` 真正隐藏 `web_search` 和 `web_fetch`，而不是只隐藏按钮。
- **pwsh 开关**：输入框左侧提供 **pwsh 开/关** 按钮，同时支持 `/rolling-pwsh on|off`。默认关闭；开启后模型才能调用 `pwsh` 工具。该工具在 Windows 上由 `pwsh-sandbox` 提供，实际启动的是 PowerShell 7 的 `pwsh`，不是 Windows 自带的 `powershell.exe`。关闭时会隐藏 `pwsh` 工具。
- **极简上下文**：新 preset 不挂载 AGENTS.md、skills、latest-reminder 等注入插件；工作目录上下文关闭；模型切换提示和 runtime-context 快照消息会从模型输入中过滤。自动摘要压缩关闭（`auto: false`）。
- **状态恢复**：联网搜索和 pwsh 的开关状态会从 session 的命令日志恢复；按钮的显示状态使用浏览器本地存储辅助。

## 一键安装

需要已安装 DSH（桌面端或终端端）以及 Node.js 22 或更新版本。安装器是跨平台的同一个 Node 脚本，不依赖平台特定的命令。

```powershell
git clone https://github.com/qwaszxopklnmso/dsh-rolling-chat.git
cd dsh-rolling-chat
node install.mjs
```

不带 `--profile` 时，脚本会读取 `$DSH_HOME`（未设置则为 `~/.dsh`）下的 `profiles` 目录：

- 只有一个 profile：直接使用；
- 有多个 profile：交互式列出并让你选择；
- 非交互环境：用 `--profile` 明确指定。

也可以直接指定 profile 名称或完整路径：

```powershell
# 按名称（位于 ~/.dsh/profiles/<name>）
node install.mjs --profile desktop

# 按完整 profile 路径（适用于任何平台）
node install.mjs --profile "C:\Users\me\.dsh\profiles\desktop"
node install.mjs --profile "$HOME/.dsh/profiles/default"

# 明确定义 DSH 主目录
node install.mjs --dsh-home "D:\my-dsh" --profile desktop
```

Windows 还可以使用 PowerShell 包装脚本：

```powershell
.\install.ps1 -Profile desktop
.\install.ps1 -Profile "C:\Users\me\.dsh\profiles\desktop"
```

Linux / macOS 可以使用 shell 包装脚本：

```sh
./install.sh --profile default
./install.sh --profile "$HOME/.dsh/profiles/default"
```

其他选项：

- `--dry-run`：只显示将要做的修改，不写入文件；
- `--force`：当 `node_modules/<包名>` 已经是真实目录时，允许删除并替换成指向本仓库的链接。

安装器只会修改指定 profile 的：

1. `package.json` 中的 `dependencies` 和 `dsh.profile.bundles`；
2. `node_modules/dsh-rolling-chat` 与 `node_modules/dsh-rolling-chat-ui` 两个链接（Windows 使用 junction，Linux / macOS 使用目录 symlink）。

它不会运行包管理器，不会修改 DSH 系统插件，也不会重启正在运行的 DSH。安装完成后重启桌面端（点击热重启按钮，或退出后重新打开），或者启动新的终端会话，然后新建聊天并选择 **滚动聊天** preset。

已有的旧聊天不能中途切换 preset，需要新建会话。

## 手动安装（备选）

如果不使用脚本，以 Windows 桌面端 profile `%USERPROFILE%\.dsh\profiles\desktop` 为例：

1. 在 profile 的 `package.json` 的 `dependencies` 中加入：

   ```json
   "dsh-rolling-chat": "link:<repo>/host",
   "dsh-rolling-chat-ui": "link:<repo>/ui"
   ```

2. 在 `dsh.profile.bundles` 末尾加入 `"dsh-rolling-chat"` 和 `"dsh-rolling-chat-ui"`。
3. 在 profile 的 `node_modules` 中建立两个链接，分别指向本仓库的 `host/` 和 `ui/` 目录。
4. 重启桌面端，新建聊天并选择 **滚动聊天**。

## 目录

```text
dsh-rolling-chat/
  host/   # 模式定义（preset）和 host 插件：窗口滚动、上下文过滤、命令、工具限制
  ui/     # 浏览器插件：输入框左侧的联网搜索与 pwsh 按钮
```

两个目录都是独立的本地插件包：

- `host/` 作为 `dsh-rolling-chat` bundle，注册新的 `滚动聊天` preset，并在 preset 的 generation 作用域内挂载 host 插件。
- `ui/` 作为 `dsh-rolling-chat-ui` 顶层 bundle，提供浏览器端按钮组件。

## 配置

窗口大小在 [host/cordis.patch.yml](host/cordis.patch.yml) 的 rolling-chat 插件配置中：

```yaml
- id: rolling-chat
  name: dsh-rolling-chat
  config:
    windowMessages: 12
```

修改后需要重启桌面端或重新加载 preset。

`tool-registry-native` 的 `allow` 列表包含 `web_search`、`web_fetch` 和 `pwsh`。`tool-pwsh` 行只在 Windows 上挂载；模型默认不能调用它，直到在会话中打开 **pwsh 开/关**（或执行 `/rolling-pwsh on`）。

## 使用

- 新建 **滚动聊天** 会话后，第一条用户消息作为常驻规则保留；之后只保留最近 `windowMessages` 条**用户消息**，以及每条保留用户消息之后的助手回复、工具调用和工具返回。每次 pwsh 调用和返回都不算一条消息。
- 输入框左侧的 **联网搜索 开/关** 按钮会调用 `/rolling-websearch on|off`。
- 输入框左侧的 **pwsh 开/关** 按钮会调用 `/rolling-pwsh on|off`；默认是关闭状态。
- 也可以直接在输入框输入命令：

  ```text
  /rolling-websearch on
  /rolling-websearch off
  /rolling-pwsh on
  /rolling-pwsh off
  ```

- 关闭联网搜索后，本会话的 `web_search` 和 `web_fetch` 工具会被隐藏；重新打开后恢复。
- 开启 pwsh 后，本会话的模型可以看到并调用 `pwsh` 工具（仅 Windows，依赖已安装的 PowerShell 7 `pwsh`）；关闭后隐藏。这个模式不会提供 `powershell` 或 `bash` 工具。

## 开发与验证

- host 逻辑可在纯 Node 环境中模拟 `agent/pre-step` / `agent/request` 进行单元测试：覆盖按用户消息计数裁剪、首条消息固定、工具调用与返回不计数、模型切换与 runtime-context 过滤以及联网搜索 / pwsh 命令切换。
- 浏览器 bundle 是手写的 `window.__ModuleLoader__.load` 模块，只依赖 React 和 DSH 客户端基线服务。
- 安装或修改 bundle 后必须重启桌面端，热重启前不会加载新模块。

## 说明

本仓库只新增插件和模式，不包含对 DSH 系统插件的修改。安装时只会修改你自己的 profile 配置和指向本仓库的链接。

## License

[MIT](LICENSE)

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
