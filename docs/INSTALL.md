# BREVESS 1.0.3 RC91 · 安装与首次配置

## 安装扩展

GitHub 源码位于 `extension/`：如果下载的是仓库源码，加载该子目录；如果下载的是 Release 浏览器 ZIP，按下面步骤直接加载解压目录。现有已安装扩展不需要因为源码整理而重新安装。

1. [下载 Chrome / Edge 公开预览包](https://github.com/coolcoldplay/Brevess/releases/download/v1.0.3-rc91/Brevess-v1.0.3.91-rc91-Chrome-Edge.zip)，解压到长期保留的文件夹。
2. 在 Edge 打开 `edge://extensions/`，或在 Chrome 打开 `chrome://extensions/`。
3. 开启右上角“开发人员模式”。
4. 点击“加载解压缩的扩展程序”。
5. 选择解压后、直接包含 `manifest.json` 的文件夹。
6. 在论文页点击 BREVESS 图标并打开侧栏。首次进入设置可以选择本地保存目录、确认隐私提示并接入默认模型。
7. 更新前请先保存编辑，按需备份。将新版文件覆盖到原安装目录，在扩展管理页重新加载 BREVESS，确认版本为 **1.0.3 RC91**（`1.0.3.91`），再刷新论文页。

在「设置概览」切换中英文，在「图表与 PDF」中配置图解提取。要更换保存位置，请打开「数据与备份 → 保存目录与加密备份」，选择新目录并完成浏览器授权。更换目录后请检查同步状态。

## 本机 Codex（2.4.15）

浏览器 ZIP 仅含扩展。接入本机 Agent 请先参阅[快速接入指南](AGENT_QUICK_CONNECT.md)。以下步骤适用于单独安装的 Windows 本机组件。

如需在全文问答中使用本机 Codex，先在扩展管理页复制 Brevess 当前显示的扩展 ID，再
进入构建目录的 `native-host` 文件夹，以 PowerShell 运行
`install.ps1 -ExtensionId 实际扩展ID`，然后重新加载扩展。设置页中新建 Profile，Provider
选择“本机 Codex”，在该 Profile 内点击“登录 / 重新登录”完成插件专用授权，再点击
“测试连接”。插件登录与普通的 `codex login` 相互隔离；连接测试会执行一次真实短
模型回合，不再只检查账户对象。完整步骤和权限边界见
[CODEX_LOCAL_SETUP.md](CODEX_LOCAL_SETUP.md)。

2.4.15 起，本机 Codex 同时支持 Figure 图片像素输入；解图进度与结果会写入
`%LOCALAPPDATA%\BrevessCodexBridge\reader-events`。升级时必须重新运行新版
`native-host\install.ps1` 并重新加载扩展，否则旧的 1.1 桥接程序只能处理文本。

如果浏览器提示清单错误，请确认选择的不是 ZIP 文件，也不是多套了一层的父文件夹。

## 不使用 API

无需配置。点击扩展图标打开右侧栏，保留“正则模式”，勾选类别并点击“应用高亮”即可。“论文导航”同样无需 API，可直接生成当前 HTML 论文的标题树和高亮分布。

## 配置 LLM 模式

1. 点击扩展图标打开右侧栏，再点击“API 设置”。
2. 选择 OpenAI、Anthropic、Gemini、DeepSeek 或 OpenAI 兼容接口。
3. 填写模型 ID 和 API Key。
4. 阅读并勾选正文发送许可。
5. 点击“保存设置”或“测试连接”。
6. 回到论文页面，点击扩展图标，在侧栏选择分析模式。
7. 正文准备完成后直接点击“分析全文”，不要求先选择文献类型。

“测试连接”只发送合成测试句。真实分析会发送排除了参考文献和非正文元素后的论文正文分块。

默认模型 ID 为 `gpt-5-mini`、`claude-sonnet-4-6`、`gemini-3.5-flash` 和 `deepseek-v4-flash`；也可以直接填写账户实际可用的其他模型 ID。模型清单可能随服务商更新，以各自 API 控制台为准。

## 自定义接口

- Base URL 必须是 HTTPS。
- 本机开发服务可使用 `http://localhost` 或 `http://127.0.0.1`。
- 可调整鉴权请求头、Key 前缀和 JSON 模式。
- 保存或测试时，浏览器会请求对应域名的访问权限。

## 更新

替换扩展文件后，在扩展管理页点击“重新加载”。API Key 和设置保存在扩展本地存储中；卸载或更换电脑前，请在设置页导出“整机迁移”文件，并按需导出单篇文献档案。整机迁移文件包含 API Key，需妥善保管；导入后要重新选择本地保存目录。

## 常见问题

- 系统页面、新标签页和浏览器商店页面不允许内容脚本运行。
- PDF 请在 Brevess 原页阅读器打开。含文字层的 PDF 可直接划选、标注和建立正文索引；扫描件需要配置增强文本识别，显示始终使用原 PDF。外站自定义 Canvas 阅读器需取得 PDF 原文件。
- LLM 失败时插件会自动重试临时错误，并尝试回退到已保存的正则规则。
- 只勾选当前关心的 LLM 类别可以减少 Token 消耗；其他类别不会进入提示词。
- 如果顶部超过 15 秒仍未连接，侧栏会显示“提取超时”和“重新提取”。也可以立即点击顶部“导出适配诊断包”，把生成的 `.json.gz`、截图和缺失内容说明发给开发者。该导出不要求 `documentHash` 已完成。
- 如果显示“Extension manifest must request permission to access the respective host”，说明仍在使用 2.1.1 或更早的清单。请加载 2.1.3 的完整目录，而不是只覆盖部分脚本，并在扩展管理页重新加载。
