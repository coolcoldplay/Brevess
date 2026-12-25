# Agent 快速接入

打开工具栏的「本机 Agent」，或进入「设置 → 模型与连接」。在检测到的应用旁点「一键连接」。首次使用需了解隐私风险，并在需要时完成官方登录。只有收到预期的测试回复才会记录通过。简短的测试可能消耗服务额度，不包含论文。普通问答无需 MCP，不改客户端的 MCP 配置，不自动授予正文发送许可。

每个浏览器分别保存已验证的客户端和问答选择。重开侧栏或工作台可以直接使用。原生客户端的模型列表在本机最多缓存 6 小时，实际提问始终交给当前客户端。账号过期、应用卸载或策略阻止时按提示处理。连接中断不会自动重发用户的问题。

### 首次安装或更新

只在使用本机 Agent 的电脑上装一次。浏览器插件和本机组件分开安装。换电脑后要重新安装组件，浏览器里原有的插件请保留。

1. 先确认装有 [Node.js 22 或更新版本](https://nodejs.org/en/download)。从插件的「本机 Agent」窗口下载配套组件。使用 RC145 时也可以直接[下载 RC145 组件包](https://github.com/coolcoldplay/Brevess/releases/download/v1.0.4-rc145/Brevess-Agent-1.0.4-RC145.zip)并[核对文件校验值](https://github.com/coolcoldplay/Brevess/releases/download/v1.0.4-rc145/SHA256SUMS.txt)。
2. 完整解压到单独文件夹。Windows 先点「全部解压」，再双击 `Install-Windows.cmd`。Mac 双击 `Install-Mac.command`。按窗口提示完成安装。安装器找不到 Node.js 时可选择已安装的 `node.exe` 或 `node`。
3. 回到插件点「重新检测」。选中 Agent，确认隐私提示，点「一键连接」。Codex 如提示登录，请点「登录 Codex」完成官方授权。BREVESS 使用独立会话，可能需要再次登录。
4. 看到「已连接，问答测试通过」再开始提问。只看到组件版本说明浏览器能找到组件，仍需登录并测试。

**遇到问题**

提示需要更新组件时请安装和插件同版的包。能看到组件版本却找不到 Codex 时，Windows 请确认安装了 Codex 命令行，保存工作后退出并重开浏览器，再点「重新检测应用」。浏览器不允许连接时先核对扩展来源和管理策略，请勿关闭安全防护。文献工具握手失败时单独检查 MCP 配对。普通直连问答无需配置文献工具。

**开发者选项**

运行 `npm run build:agent` 生成 `dist/agent/Brevess-Agent-*.zip`，构建机需有 zip。也可从解压目录或匹配版本的代码仓库运行 `node scripts/setup-agent-connection.mjs --host-only --extension-id <浏览器中的扩展ID>`。加 `--dry-run` 预览。组件与浏览器包分开安装，原理见 [Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) 和 [Edge Native Messaging](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/native-messaging)。

### 第一次登录

选择 Agent 并展开登录指南。遇到登录失败时，指南会自动展开。已安装配套组件并检测到兼容的命令行时，点「打开登录终端」即可运行第一条命令。Mac 组件安装时会准备好固定的登录入口。Windows 组件使用 PowerShell 打开独立控制台。没有按钮时，可复制命令手动执行。

- Mac 按 ⌘ + 空格，搜索并打开「终端」，按 ⌘ + V 粘贴命令后回车。
- Windows 按 Win + R，输入 `powershell` 并回车，按 Ctrl + V 粘贴命令后回车。
- 看见“找不到命令”时，请先从客户端的官方页面安装命令行工具，再重新打开终端。需要设备码时，只在该服务的官方授权页输入。
- 成功后返回 BREVESS，点「已登录，继续连接」或「一键连接」。收到测试回复才会保存。遇到登录过期时，在研读侧栏点「登录指南」，或在工作台点「连接设置」，会直接定位到当前客户端。

| 客户端及官方说明 | 系统终端中执行 | 下一步 |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/cli-reference) | `claude auth login` | 在官方网页登录并授权 |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/configuration/auth/) | `qwen` | 进入客户端后输入 `/auth`，选择订阅或服务 |
| [Gemini CLI](https://geminicli.com/docs/get-started/authentication/) | `gemini` | 进入客户端后输入 `/auth`，选择 Login with Google |
| [CodeBuddy Code](https://www.codebuddy.cn/docs/cli/quickstart) | `codebuddy` | 进入客户端后若未提示登录，输入 [`/login`](https://www.codebuddy.cn/docs/cli/slash-commands) |
| [Kimi Code](https://moonshotai.github.io/kimi-code/en/reference/kimi-command) | `kimi login` | 按终端提示完成授权 |
| [ZCode](https://github.com/zai-org/ZCode/blob/main/apps/zcode-cli/docs/usage/01-quickstart.md) | `zcode login`（国内智谱可用 `zcode login bigmodel`） | 也可直接使用桌面版内置命令行，登录后在 ZCode 选择默认模型 |
| [Qoder](https://docs.qoder.com/cli/authentication) | `qoder login` | 在浏览器登录，旧版本可进入客户端后输入 `/login` |
| [TRAE CLI 2.0](https://docs.trae.cn/cli_command-line-parameters) | `traecli login` | 登录后可用 `traecli login status` 确认 |
| [Cursor](https://cursor.com/docs/cli) | `cursor-agent login` | 若仅有 `agent`，先确认它属于 Cursor，再运行 `agent login` |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli) | `copilot login` | 在浏览器授权，若有设备码则按提示输入 |
| [OpenCode](https://opencode.ai/docs/cli/providers) | `opencode auth login` | 选择模型服务并按提示登录 |

[Codex](https://developers.openai.com/codex/auth/) 使用插件独立会话，请在窗口内点「登录 Codex」。[Antigravity](https://antigravity.google/docs/cli/reference/) 提供 Google 授权按钮。[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 在桌面应用中登录。检测到 [WorkBuddy](https://open.workbuddy.cn/docs/connector) 内置的非交互命令行时，优先推荐桌面接单。已验证的直连方式会保留。需要交互式命令行的用户可另装 CodeBuddy Code。

### 可选的客户端文献工具

从「查看所有 Agent → 高级选项」选择「配置并连接文献工具」以登记所选客户端并配对。升级组件后，旧客户端若仍使用历史版本的路径，可在该处单独更新。已配对的本机组件可在离线时自动恢复，恢复前核对原配对。主动断开、移除、手动指定地址、严格本地模式、鉴权失败及协议冲突时不会自动启动新服务。

已配对的浏览器可以在工作台和设置均关闭时响应连接状态、能力和文献总库查询。操作某个具体课题时，打开对应的工作台并按原流程授权。多个工作台同时打开时，连接继续提供总库读取，课题操作等待选定唯一目标。

### 单独启动本机 MCP 服务

在扩展设置的「管理配对与连接 → 高级选项」打开手动配对。把服务终端显示的本机 HTTP 地址和令牌分别填入两个框。令牌保存在终端 `token file` 一行指向的本机文件中；若由启动者指定，使用该令牌。旧版配套程序给出的配对链接仍可直接粘贴到地址框。完成配对后，可在客户端调用 `brevess.status` 和只读总库查询来确认连接。

## 客户端能力

| 客户端 | MCP 配置 | BREVESS 问答通道 |
| --- | --- | --- |
| Codex、DeepSeek Harness | 设置中增量配置 | 官方 app-server 或 Harness SDK |
| Google Antigravity、Cursor、Gemini CLI、Copilot CLI、Qwen Code、Kimi Code | 设置中增量配置 | 官方 CLI 的 ACP 接口 |
| Claude Code、CodeBuddy Code | 设置中增量配置 | 本机客户端的流式 JSON 接口 |
| OpenCode | 识别本机 CLI 的主版本，按 v1 或 v2 配置结构写入 | 本机 ACP 接口 |
| WorkBuddy | 设置中增量配置 | 桌面客户端接单，或使用已登录的命令行直连 |
| [ZCode](https://zcode.z.ai/cn/docs/mcp-services) | 设置中增量配置 `~/.zcode/cli/config.json` 的 `mcp.servers`，请在 ZCode 中确认已启用 MCP | 官方发行包或桌面版自带的 `zcode.cjs`，使用默认模型进行文本问答 |
| [Qoder](https://docs.qoder.com/cli/acp) | 设置中增量配置 | 官方 CLI 的 ACP 接口 |
| [TRAE CLI](https://docs.trae.cn/cli_command-line-parameters) | 手动导入 | exec 文本问答，需支持只读和临时会话选项 |
| 通用 MCP 客户端，或版本无法识别的 OpenCode | 从设置复制配置，到客户端导入 | 取决于客户端已启用的工具 |

使用 WorkBuddy 桌面版时，在连接器管理中信任并启用 `brevess` 和 `brevess-presentations`。回到 BREVESS 选择「桌面客户端接单」，点击「连接并测试接单」，将页面上的接单指令复制到 WorkBuddy 新会话并发送。收到回复后，BREVESS 会自动更新连接状态。

Antigravity 使用 `agy acp`。设置可复用已有 CLI，也可按需下载并校验 Google 官方发布的 CLI。登录按钮打开 Google 官方页面，一次性授权码只交给正在等待的 CLI。模型和推理强度由客户端当前会话返回。只安装桌面 App 时，MCP 配置和 CLI 模型登录分别显示。参考 [Google ACP 说明](https://antigravity.google/docs/cli/acp/) 和 [T3 Code 的 Provider 实现](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-antigravity.md)。

MCP 当前开放文献总库查询、阅读素材、课题、假说梳理和组图规划等工具。以 `brevess.capabilities` 的运行时结果为准，不承诺尚无接口的任意网页高亮、翻译或解图操作。写操作还需要 BREVESS 中的短期任务权限，安装器不自动批准研究写入。

## 给接入 Agent 的操作说明

要求 Node.js 22+，复用已安装的运行时。安装器无需 npm 依赖、不下载软件、不接触密码库。先确认正在加载的插件源码及扩展 ID，从[本版源码](https://github.com/coolcoldplay/Brevess/archive/refs/tags/v1.0.2-r27-reader-r23.19.9.zip)解压后的仓库根目录运行以下命令，将占位符替换为扩展管理页显示的 ID。

```sh
node scripts/setup-agent-connection.mjs --client qwen --extension-id <扩展ID> --dry-run
node scripts/setup-agent-connection.mjs --client qwen --extension-id <扩展ID>
```

多个客户端用逗号分隔，例如 `--client codex,dsh`。可用值：`codex,dsh,antigravity,qwen,kimi,zcode,qoder,workbuddy,codebuddy,trae,claude,gemini,cursor,copilot,opencode,generic`。

需要授权课题写入时使用 `--allow-write`；只读使用 `--read-only`。未指定时保留已安装组件的写能力，新安装默认只读。安装器不会更改 BREVESS 的默认模型、功能路由或隐私许可。

macOS 注册 Chrome / Edge 用户级 Native Messaging。Windows 注册对应 HKCU 项，不需要管理员权限。内部组件只监听 `127.0.0.1`，多个客户端共用同一服务，空闲退出。安装器只输出路径和结果状态，不输出配对令牌。

### 客户端差异

- Codex：只增量添加带标记的 `mcp_servers.brevess` TOML 块，保留其他配置。
- DSH：只在 `$DSH_HOME/cordis.patch.yml`（默认 `~/.dsh/cordis.patch.yml`）添加一个 `insert` 补丁，不改写官方应用内部文件。完全退出再打开 DSH 后验证。
- JSON/JSONC 客户端：只插入 `mcpServers.brevess`，保留注释、其他服务和现有配置内容。同名非托管条目存在时停止，不覆盖。
- Kimi：当前 Kimi Code 使用 `~/.kimi-code/mcp.json`，支持 `KIMI_CODE_HOME`。若本机实际是旧 Kimi CLI（`~/.kimi/mcp.json`），先用该版本官方 `kimi mcp add` 导入生成的命令，不能只写新路径然后声称成功。
- CodeBuddy：遵循官方文件优先级 `.codebuddy/.mcp.json`、`.codebuddy/mcp.json`、`.codebuddy.json`，保留现有有效文件。
- Qoder：这里对应当前统一客户端 / CLI 的 `~/.qoder/settings.json`。旧 IDE 或 Qoder CN 路径以其官方 MCP 界面为准，不能仅凭同名产品推断。
- TRAE / 通用客户端：安装器生成 stdio JSON 后返回 `client-setup-required`；由 Agent 在官方 MCP 设置中导入并检查启用状态。
- OpenCode：V1 与 V2 配置层级不同，设置页按本机 CLI 主版本选择配置。识别失败时，可使用官方 `mcp add` 和生成的命令、参数。两代配置分别使用 `mcp.brevess` 和 `mcp.servers.brevess`。

安装后回到设置页选择客户端并点击「一键连接」。手动配对、断开与移除入口收在「高级选项」。安装器的 `configured-not-tested` 只代表文件写入成功。必须继续调用真实工具和模型才算完成。

### 恢复

每次实际改变文件都会生成私有备份与 `receipt.json`，路径由安装器返回。备份可能包含客户端原配置，禁止上传或放入公开验收包。

```sh
node scripts/setup-agent-connection.mjs --restore "/绝对路径/receipt.json"
```

恢复前校验全部文件和备份哈希；如果安装后有新的用户修改，停止恢复以免覆盖。恢复不会删除研究资料、登录信息或聊天历史。已连接客户端应先关闭连接，再恢复配置。安装器依赖的 Node 路径失效时重新运行接入提示词修复。

## 官方参考

核对日期：2026-11-26。模型与推理能力以当前客户端的实际响应为准。

- [Codex MCP](https://developers.openai.com/codex/mcp)
- [DSH MCP](https://deepseek-harness.github.io/deepseek-harness/subsystems/mcp) · [用户补丁示例](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/mcp-memory.md)
- [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/configuration/settings/)
- [Kimi Code MCP](https://moonshotai.github.io/kimi-code/en/customization/mcp.html) · [数据位置](https://moonshotai.github.io/kimi-code/en/configuration/data-locations.html)
- [Qoder](https://docs.qoder.com/cli/mcp-reference)
- [CodeBuddy Code](https://www.codebuddy.ai/docs/cli/mcp)
- [TRAE](https://docs.trae.ai/ide/model-context-protocol)
- [Claude Code](https://code.claude.com/docs/en/mcp) · [Gemini CLI](https://geminicli.com/docs/tools/mcp-server/)
- [Cursor](https://cursor.com/docs/mcp) · [Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers)
- [OpenCode](https://opencode.ai/docs/mcp-servers/)
