<p align="center"><img src="extension/icons/Brevess-logo.svg" alt="BREVESS logo" width="72"></p>
<h1 align="center">BREVESS · 布理维思</h1>
<p align="center"><strong>Brevity · Evidence · Essence</strong></p>
<p align="center">面向科研论文阅读与课题整理的 Chrome / Edge 浏览器扩展。</p>
<p align="center">Chrome / Edge · 免费开源 · 中文 / English · 自备模型 API / 本机 Agent</p>
<p align="center"><a href="https://coolcoldplay.github.io/Brevess/"><strong>官网 · 交互体验</strong></a> · <a href="https://github.com/coolcoldplay/Brevess/releases/tag/v1.0.4-rc145"><strong>1.0.4 RC145</strong></a> · <a href="docs/使用教程.md">使用教程</a> · <a href="docs/AGENT_QUICK_CONNECT.md">Agent 接入</a></p>

<p align="center">
  <a href="https://coolcoldplay.github.io/Brevess/#film"><img src="docs/assets/site/brevess-research.png" width="760" alt="播放 BREVESS 宣传片，从文献雷达到假说梳理，时长 2 分 50 秒"></a>
</p>
<p align="center">
  <a href="https://coolcoldplay.github.io/Brevess/#film"><strong>▶ 观看宣传片 · 02:50</strong></a>　·　<a href="https://coolcoldplay.github.io/Brevess/assets/site/brevess-research.mp4">直接播放 MP4</a>　·　<a href="docs/assets/site/README.md#research-film">论文与制作说明</a>
</p>

读论文时，划线、看图、问答和记笔记往往分散在不同工具里，关掉网页后很难再串回自己的课题。BREVESS 把**单篇精读**和**课题整理**放在同一套浏览器流程里：先在侧栏把单篇论文拆透，保存后的标注、图解和笔记会直接进入本地工作台，供后续梳理假说、规划组图时复用，每一条都能跳回原文核对。

**大部分功能可纯手动完成，AI 按需开启。** 大纲导航、缩写表、离线正则、手动标注、笔记编辑和课题工作台都不需要 API Key；需要 AI 辅助时，可以填自己的模型 API，也可以连接电脑上已有的本机 Agent。

> [查看 1.0.3 RC88 实装截图](https://coolcoldplay.github.io/Brevess/#installed)。想试操作，可直接打开 **[官网交互体验](https://coolcoldplay.github.io/Brevess/#features)**：基于真实侧栏与工作台界面，可试划句、翻译备注、展开 Figure / Panel、问答、编辑笔记并把材料拖入课题。无需登录或填 Key，AI 结果为预置示例。

---

## 一、单篇精读：侧栏五个模块

**大纲 → 高亮 → 解图 → 问答 → 笔记**

打开论文网页后点击扩展图标，右侧会呼出侧栏。五个模块按读一篇论文的自然顺序排列，所有摘要、高亮和问答引用都保留到原文的跳转锚点。

下图截自 **1.0.3 RC88** 在 macOS 上的 Chrome for Testing 和 Microsoft Edge。网页侧栏与 PDF 阅读器打开的是同一篇 AlphaFold 原论文，工作台展示围绕这篇论文整理的课题。点击图片可看原尺寸，官网也可切换[八组中英文实装画面](https://coolcoldplay.github.io/Brevess/#installed)。

### 1. 大纲：先看清结构，再决定精读哪段

自动提取论文的分层标题树和全文缩写表（纯本地解析，不消耗 Token），点击标题或缩写直接跳转原文。需要快速过内容时，可按整篇或单段调用 AI 生成概述，点一下概述即可回到对应段落。

[![在 Chrome 侧栏展开 Nature 上 AlphaFold 原论文的大纲](docs/assets/site/rc88-alphafold/outline-zh-CN.webp)](docs/assets/site/rc88-alphafold/outline-zh-CN.webp)

[亲手体验大纲](https://coolcoldplay.github.io/Brevess/#features)

### 2. 高亮：自动筛主线，手动记重点

自动高亮支持**离线正则**和 **LLM 精确模式**，内置快速主线、机制证据链、批判性审读、综述脉络等分析视角；分析完成后可直接在本地调整置信度筛选，不会重复请求接口。手动划句可自定义类别并写备注。自动识别用粗下划线，手动标注用荧光笔背景，重叠时也能区分清楚。

[![在 Edge 中保存手工高亮，侧栏显示摘句](docs/assets/site/rc88-alphafold/highlights-zh-CN.webp)](docs/assets/site/rc88-alphafold/highlights-zh-CN.webp)

[亲手体验高亮](https://coolcoldplay.github.io/Brevess/#features)

### 3. 解图：原图与解读并排，逐 Panel 拆实验

先在本地从网页结构和图注中生成 Figure / Panel 目录，支持高清原图缩放查看。接入视觉模型后，可以逐个 Panel 拆看实验目的、设计、观察与结论，也支持整图深度审读或把多张主图串成论证链。对解读有疑问可以继续追问，或者直接手动修订；若模型不支持视觉或图片受权限限制，会明确回退到图注和正文，不把纯文本分析伪装成看图。

[![在 Chrome 侧栏逐项对照图 1a 的结果与评价指标](docs/assets/site/rc88-alphafold/figures-zh-CN.webp)](docs/assets/site/rc88-alphafold/figures-zh-CN.webp)

本地 PDF 也有图表目录。点击图 1，阅读器就会定位到预测结构与实验结构的对比图。

[![Edge 中的 PDF 阅读器和图表目录](docs/assets/site/rc88-alphafold/pdf-zh-CN.webp)](docs/assets/site/rc88-alphafold/pdf-zh-CN.webp)

[亲手体验解图](https://coolcoldplay.github.io/Brevess/#features)

### 4. 问答：基于全文追问，按引用回原文核对

在侧栏结合论文内容向大模型追问方法细节与结论边界：输入 `@` 可限定章节，输入 `/` 可调用自定义快捷提示词，回答里的引用点一下就能跳回正文核实。也支持用自然语言直接让模型在正文中“查找并高亮”。每轮对话都可以随时切换不同的模型或本机 Agent。

点击回答中的引用编号，查看比对深度与模型精度之间的关系。下图高亮了原文提到的约 30 条序列这一条件。

[![点击问答引用后，浏览器在原文高亮相关句子](docs/assets/site/rc88-alphafold/chat-zh-CN.webp)](docs/assets/site/rc88-alphafold/chat-zh-CN.webp)

[亲手体验问答](https://coolcoldplay.github.io/Brevess/#features)

### 5. 笔记：把阅读所得整理成结构化记录

围绕研究背景、科学问题、关键证据和主要发现沉淀单篇笔记。编辑区支持表格、插图、原文划句编号，输入 `@F1A` 或 `@FS1A` 可直接引用已识别的主图或补图 Panel。可以完全自己写，也可以让 AI 先按正文起草，再手动调整。

[![在 Chrome 中一边读原文，一边写下研究背景与问题](docs/assets/site/rc88-alphafold/notes-zh-CN.webp)](docs/assets/site/rc88-alphafold/notes-zh-CN.webp)

[亲手体验笔记](https://coolcoldplay.github.io/Brevess/#features)

<sub>原文与图表来自 Jumper, J., Evans, R., Pritzel, A. et al. <i>Highly accurate protein structure prediction with AlphaFold</i>. Nature 596, 583–589 (2021)。[DOI 10.1038/s41586-021-03819-2](https://doi.org/10.1038/s41586-021-03819-2) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。实装插件打开缓存网页与本地 PDF，正文与侧栏同步截取后并排展示。中文解图和问答复用已保存的结果，笔记与课题为示例。[截图说明](docs/assets/site/README.md)</sub>

---

## 二、课题工作台：把单篇阅读接回自己的研究

**文献雷达 → 文献总库 → 假说梳理 → 组图规划**

单篇论文保存后，你的高亮、图解和笔记会沉淀到课题工作台，不再散落在浏览器标签页里。四个模块对应研究推进的不同环节：

文献雷达用来保存检索式并追踪新文献，文献总库用于回看已读材料。将鼠标放到雷达中的英文标题或摘要，按 Alt / Option 查看译文。标题译文显示在下方，摘要可逐句对照。点击「已读删除」会直接从雷达中移除该条目。

**引用数与期刊指标**　在检索侧栏、文献雷达和文献总库中，可查看可用的引用数、影响因子和分区。悬停可查看年份和来源。不同来源的引用数分别显示。期刊数据由 [ShowJCR](https://github.com/hitfyd/ShowJCR)、[NLM](https://www.ncbi.nlm.nih.gov/nlmcatalog/) 等来源提供，可在「设置 → 阅读与高亮 → 期刊指标」管理下载。

**假说梳理**　节点可自选颜色。同一份材料挂在不同节点或联系线上时，可以分别写附加说明，保留原文和证据判断。进入全屏演示，悬停在联系线上即可查看材料和分类标签。

**框选与格式刷**　在假说梳理或组图规划中，按住 Ctrl 或 ⌘ 在画布空白处拖动即可多选。选中样式来源后点格式刷，再逐个点选或框选目标，就能复制颜色、宽度和高度。按 Esc 退出。

**组图规划**　在材料库中展开论文、Figure 和证据块，拖动单个 Panel 进入画布。已保存的本地 Panel 图片可直接显示，缺少图片时用实验目的提示内容。

下面两张图来自 1.0.3 RC88 中打开的 AlphaFold 阅读课题，记录的是读者提出的假说与后续检验计划。

| 假说梳理 | 组图规划 |
| --- | --- |
| [![Chrome 中的 AlphaFold 置信度校准阅读假说](docs/assets/site/rc88-alphafold/hypothesis-zh-CN.webp)](docs/assets/site/rc88-alphafold/hypothesis-zh-CN.webp) | [![Edge 中的 AlphaFold 对照分析组图计划](docs/assets/site/rc88-alphafold/plan-zh-CN.webp)](docs/assets/site/rc88-alphafold/plan-zh-CN.webp) |
| 用节点和连线记录假说与分支。 | 按 Figure 与 Panel 安排实验依据。 |

工作台同样可以从手动整理开始，按需让 AI 辅助补充思路；支持多套方案、本机保存、撤销重做与导入导出。

<sub>[官网交互工作台](https://coolcoldplay.github.io/Brevess/#workbench) 使用 r18 界面和预置材料，可试材料引用、画布编辑和撤销。</sub>

---

## 三、不止 HTML 论文：普通网页、PDF 与本地数据

- **通用网页与 AI 对话**：划句翻译、双语对照阅读、选区朗读、高亮备注、大纲跳转、语义检索和侧栏问答不只限于论文页，也适合读技术文档、GitHub 仓库和长篇 AI 对话。可以在[官网“不止论文”场景](https://coolcoldplay.github.io/Brevess/#beyond-papers)里试一下 GitHub 仓库与经授权 ChatGPT 对话的整屏交互示例（AI 辅助为预置示例）。
- **浏览器内读 PDF**：直接打开论文 PDF 也能激活 PDF 工作台并建立本地文字索引；配置可选的 MinerU Token 后，可提取章节、正文与图表并继续使用导航、解图和问答。（PDF 工作台暂不把高亮映射回原 PDF 坐标；需要精确原文高亮时建议优先打开 HTML 全文页。）
- **数据存本机，方便迁移和导出**：设置、标注、文献记录和工作台默认保存在本机，也可同步到指定的本地文件夹；支持单篇 JSON 导入导出、整机迁移备份、导出到 Zotero、导出含原图的 PPT 材料包，也可将笔记和图版导出为可编辑的组会 PPT 草稿（`.pptx`）。

---

## 四、模型与本机 Agent 接入

BREVESS 免费开源，不包含模型额度，也不绑定特定服务商，你可以按习惯选择使用方式：

- **暂不配置**：直接使用大纲、缩写表、离线正则、手动高亮、笔记编辑和课题工作台。
- **自备模型 API**：支持 DeepSeek、OpenAI、Anthropic Claude、Google Gemini，以及 Kimi、智谱 GLM、通义千问、豆包、混元、千帆、MiniMax 和自定义 OpenAI 兼容接口。可为高亮、段落概述、逐图解读、跨图串解分别路由不同模型，并在设置页查看 Token 统计。开启 AI 发送后，任务所需的正文、图注或图片会直接发往你选择的服务商。
- **连接本机 Agent**：支持对接电脑上已有的 WorkBuddy、DeepSeek Harness、Codex、Google Antigravity、Claude Code、Cursor、Qwen Code、Kimi Code 等客户端。既可作为侧栏问答通道，也可通过 MCP 供 Agent 查询文献总库与课题材料（涉及课题写入需在插件内单独授权）。详细步骤见 [Agent 接入指南](docs/AGENT_QUICK_CONNECT.md)。

---

## 五、安装预览版 · 1.0.4 RC145

1. [下载 Chrome / Edge 扩展（ZIP）](https://github.com/coolcoldplay/Brevess/releases/download/v1.0.4-rc145/Brevess-v1.0.4.145-rc145-Chrome-Edge.zip)，解压到长期保留的文件夹。
2. 打开 `chrome://extensions/` 或 `edge://extensions/`，开启「开发者模式」，点击「加载已解压的扩展程序」，选择直接包含 `manifest.json` 的文件夹。
3. 在论文页点 BREVESS 图标。手动阅读可跳过配置，使用自己的模型 API 也只需要扩展。

**可选 · 连接本机 Agent**　[下载同版配套组件（ZIP）](https://github.com/coolcoldplay/Brevess/releases/download/v1.0.4-rc145/Brevess-Agent-1.0.4-RC145.zip)。安装 [Node.js 22 或更高版本](https://nodejs.org/en/download)，准备好 Agent 应用。将配套包完整解压到另一个文件夹，Mac 双击 `Install-Mac.command`，Windows 双击 `Install-Windows.cmd`。回到插件「本机 Agent → 重新检测」，选好应用后点「一键连接」。普通问答无需 MCP。让 Agent 调用文献库工具时再单独配置 MCP。详见 [Agent 登录与排障](docs/AGENT_QUICK_CONNECT.md)。

更新解压版前请保存编辑，备份数据和原程序。替换原安装目录里的文件，重新加载 BREVESS，确认版本为 `1.0.4.145` 后刷新论文页。商店版请通过商店更新。查看[安装常见问题](docs/INSTALL.md)和[版本说明](https://github.com/coolcoldplay/Brevess/releases/tag/v1.0.4-rc145)。

---

## 六、源码与构建

仓库结构：插件源码在 [`extension/`](extension/)，构建脚本在 `scripts/`，回归测试在 `tests/`，官网与文档在 `docs/`。

如果从 GitHub 克隆或下载源码加载，请在浏览器「加载已解压的扩展程序」中选择 **`extension/` 文件夹**（Release ZIP 仍选择解压后直接包含 `manifest.json` 的文件夹）。

构建环境需要 Node.js 20+，以下命令均在仓库根目录运行：

```sh
npm ci
npm run test:chrome-store
npm run build:public -- --name Brevess-Public-v1.0.4-rc145
```

公开预览包保留现有扩展标识，产物输出至 `dist/<名称>/`。需要构建商店上传包时：

```sh
npm run build:chrome-store -- --name Brevess-Chrome-v1.0.4
npm run verify:chrome-store -- dist/Brevess-Chrome-v1.0.4
```

运行完整现有回归可使用 `npm test`，已知范围见[发布检查说明](docs/chrome-store/RELEASE_READINESS.md)，构建与许可说明见 [OPEN_SOURCE.md](extension/OPEN_SOURCE.md)。

---

## 联系与赞赏

[brevess0729@163.com](mailto:brevess0729@163.com) · [反馈问题](https://github.com/coolcoldplay/Brevess/issues)

| 微信赞赏 | 支付宝赞赏 |
| :---: | :---: |
| <img src="docs/assets/support/wechat-plugin-display.png" alt="微信赞赏二维码" width="150"> | <img src="docs/assets/support/alipay-plugin-display.png" alt="支付宝赞赏二维码" width="150"> |

[完整教程](docs/使用教程.md) · [版本记录](https://github.com/coolcoldplay/Brevess/releases) · [隐私政策](docs/privacy-policy.md) · [AGPL-3.0-or-later](LICENSE)
