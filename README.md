# DSH Rolling Chat

一个面向 DeepSeek Harness 桌面端的新聊天模式与配套插件。它不修改任何系统插件或已有插件，只作为本地 add-on 安装到 profile。

## 功能

- **滚动聊天模式** (`rolling-chat`)：基于自带的「聊天模式」，在模型上下文中只保留最近的滚动窗口消息。
- **窗口大小可调**：`windowMessages` 默认 `6`，允许 `3` 到 `10`。首次人为发送的消息永远保留在最前面，作为该会话持续生效的 prompt/rule，并且不占用滚动窗口计数。
- **联网搜索开关**：输入框左侧提供 **联网搜索 开/关** 按钮，同时支持 `/rolling-websearch on|off`。关闭时通过 per-agent 的 `tools.restrict` 真正隐藏 `web_search` 和 `web_fetch`，而不是只隐藏按钮。
- **极简上下文**：新 preset 不挂载 AGENTS.md、skills、latest-reminder 等注入插件；工作目录上下文关闭；模型切换提示和 runtime-context 快照消息会从模型输入中过滤。自动摘要压缩关闭（`auto: false`）。
- **状态恢复**：联网搜索开关状态会从 session 的命令日志恢复；按钮的显示状态使用浏览器本地存储辅助。

## 目录

```text
dsh-rolling-chat/
  host/   # 模式定义（preset）和 host 插件：窗口滚动、上下文过滤、命令、工具限制
  ui/     # 浏览器插件：输入框左侧的联网搜索按钮
```

两个目录都是独立的本地插件包：

- `host/` 作为 `dsh-rolling-chat` bundle，注册新的 `滚动聊天` preset，并在 preset 的 generation 作用域内挂载 host 插件。
- `ui/` 作为 `dsh-rolling-chat-ui` 顶层 bundle，提供浏览器端按钮组件。

## 安装

以下以 Windows 桌面端 profile `%USERPROFILE%\.dsh\profiles\desktop` 为例。把 `<repo>` 替换成本仓库的克隆目录，例如 `E:\deepseek-harness\workstation\dsh-rolling-chat`。

1. 克隆本仓库：

   ```powershell
   git clone https://github.com/qwaszxopklnmso/dsh-rolling-chat.git "$HOME\dsh-rolling-chat"
   ```

2. 编辑 `%USERPROFILE%\.dsh\profiles\desktop\package.json`：

   - 在 `dependencies` 中加入：

     ```json
     "dsh-rolling-chat": "link:<repo>/host",
     "dsh-rolling-chat-ui": "link:<repo>/ui"
     ```

   - 在 `dsh.profile.bundles` 末尾加入：

     ```json
     "dsh-rolling-chat",
     "dsh-rolling-chat-ui"
     ```

3. 在 profile 的 `node_modules` 中建立链接（如果使用 pnpm 安装，则执行 `pnpm install` 即可）：

   ```powershell
   New-Item -ItemType Junction -Path "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-rolling-chat" -Target "<repo>\host"
   New-Item -ItemType Junction -Path "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-rolling-chat-ui" -Target "<repo>\ui"
   ```

   目标已存在时先移除旧链接再创建。

4. 重启桌面端：点击 DSH 的**热重启**按钮，或退出后重新打开程序。重启后新建一个聊天，在模式选择里选择 **滚动聊天**。

已有的旧聊天不能中途切换 preset，需要新建会话。

## 配置

窗口大小在 [host/cordis.patch.yml](host/cordis.patch.yml) 的 rolling-chat 插件配置中：

```yaml
- id: rolling-chat
  name: dsh-rolling-chat
  config:
    windowMessages: 6
```

修改后需要重启桌面端或重新加载 preset。

## 使用

- 新建 **滚动聊天** 会话后，第一条用户消息作为常驻规则保留；之后只保留最近 `windowMessages` 条消息。
- 输入框左侧的 **联网搜索 开/关** 按钮会调用 `/rolling-websearch on|off`。
- 也可以直接在输入框输入命令：

  ```text
  /rolling-websearch on
  /rolling-websearch off
  ```

- 关闭联网搜索后，本会话的 `web_search` 和 `web_fetch` 工具会被隐藏；重新打开后恢复。

## 开发与验证

- host 逻辑可在纯 Node 环境中模拟 `agent/pre-step` 进行单元测试：覆盖窗口裁剪、首条消息固定、模型切换与 runtime-context 过滤、tool-call / tool-result 边界以及联网搜索命令切换。
- 浏览器 bundle 是手写的 `window.__ModuleLoader__.load` 模块，只依赖 React 和 DSH 客户端基线服务。
- 安装或修改 bundle 后必须重启桌面端，热重启前不会加载新模块。

## 说明

本仓库只新增插件和模式，不包含对 DSH 系统插件的修改。安装时只会修改你自己的 profile 配置和指向本仓库的链接。

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
