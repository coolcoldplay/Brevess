# Brevess Privacy Policy / 隐私政策

Updated / 更新日期：2026-12-13

Applies to / 适用产品：Brevess 1.0.3 for Google Chrome and Microsoft Edge.

Brevess is a free research reading extension for navigating and annotating papers, understanding figures, source-based questions, and a local research workspace. Optional AI and other online services may require your own credentials and charge you separately.

Brevess 是免费的科研阅读扩展，用于论文导航、标注、图表阅读、基于来源的问答和本地研究资料整理。可选 AI 及其他在线服务可能需要用户自备凭据，并由第三方另行收费。

## 1. Data and access / 数据与访问时机

- Page/document content: URLs, titles, DOI/PMID, headings, text, selections, captions, images, PDFs and extracted structure as needed for reading, saving, translation, search and annotation. The full reading workspace is activated for a selected document. Lightweight content scripts also initialize on matching pages for shortcuts, selection tools, translation controls and configured local page filters. Not every local page interaction requires clicking the toolbar icon first. Brevess does not collect a complete browser-history database or send browsing telemetry to its developer.
- 网页/文档内容：为阅读、保存、翻译、查找和标注处理必要的网址、标题、DOI/PMID、章节、正文、选区、图注、图片、PDF 和提取结构。完整阅读工作区针对选定文档激活；轻量内容脚本也会在匹配网页初始化快捷键、划词、翻译入口及已配置的本地页面过滤。因此，并非所有本地处理都要先点击工具栏图标。Brevess 不收集完整浏览历史数据库，也不向开发者发送浏览遥测。
- User content: highlights, notes, questions/conversations, rules/prompts, literature queries, saved metadata, hypotheses, evidence links and figure plans. Local diagnostics include feature/task state, errors, cache metadata and token totals.
- 用户内容：高亮、备注、问题/对话、规则/提示词、文献检索式、已保存元数据、假说、证据关联和组图方案。本机诊断包括功能/任务状态、错误、缓存元数据和 Token 用量。
- Credentials: provider API keys/custom headers, optional MinerU tokens, literature-source API/institution tokens and local integration credentials, used to authenticate to your selected service. This release does not offer a developer-operated Brevess account/cloud collaboration service.
- 凭据：模型 API Key/自定义鉴权头、可选 MinerU Token、文献来源 API/机构 Token 和本地集成凭据，用于向用户选择的服务鉴权。本版本不提供开发者运营的 Brevess 账号/云协作服务。

## 2. Storage and retention / 存储与保留

Settings, credentials, annotations, caches, library and workbench data use local browser extension storage and IndexedDB. Content may also be saved to a folder you authorize. Brevess does not automatically back up this data to a developer cloud. Extension storage is not a system password vault; protect your device and browser profile.

设置、凭据、标注、缓存、文献与工作台数据使用浏览器扩展本地存储和 IndexedDB，也可保存至用户授权的目录。Brevess 不自动备份至开发者云端。扩展存储不是系统密码保险库，请保护设备和浏览器配置。

Data remains until you delete records, clear extension data or uninstall. Saved/exported files, optional companion data and third-party copies may remain after uninstalling; delete these separately or use the service's controls.

数据保留到用户删除记录、清除扩展数据或卸载扩展。已保存/导出文件、可选伴侣数据及第三方副本可能在卸载后继续存在，需要另行删除或使用对应服务的数据管理功能。

Optional portable configuration backup includes model/API credentials and configured backup fields, encrypted with AES-GCM using a PBKDF2-derived password key. The primary file is `Brevess/settings/portable-config.enc.json`; at most one previous encrypted copy is kept at `Brevess/backups/settings/portable-config.enc.previous.json`. The password is not saved in these files. A derived unlock key may be cached on your device and removed using “Forget backup unlock”. Ordinary paper/workbench exports and token reports are not credential backups. Treat settings/migration backups as sensitive.

可选便携配置备份包含模型/API 凭据和配置的备份字段，以 PBKDF2 从口令派生密钥并用 AES-GCM 认证加密。主文件为 `Brevess/settings/portable-config.enc.json`，最多保留一个旧版密文 `Brevess/backups/settings/portable-config.enc.previous.json`。文件不保存口令；派生解锁密钥可在本机缓存，并通过“忘记备份解锁”清除。普通论文/工作台导出和 Token 报表不作为凭据备份。设置/迁移备份应作为敏感文件保管。

## 3. Network services / 联网服务

- AI analysis, Q&A, figure understanding, semantic search and model translation: after configuring a provider and authorizing content transmission, your requested features (or enabled automatic modes) send necessary text, questions, context and sometimes images to the selected endpoint. Routes include OpenAI, Anthropic, Google Gemini, DeepSeek, Typesafe/Jina-compatible services and custom compatible endpoints. Search/fetch tools may send queries/source URLs. Model-list refresh and connection tests contact the selected service and use its credential where required.
- AI 分析、问答、解图、语义查找和模型翻译：用户配置服务、授权内容发送后，所使用的功能（或已启用的自动模式）会把必要文本、问题、上下文及图片发送到选定地址。路由包括 OpenAI、Anthropic、Google Gemini、DeepSeek、Typesafe/Jina 兼容服务及自定义接口。联网搜索/抓取还可能发送检索式/来源网址。刷新模型列表和连接测试访问所选服务，并在需要时使用凭据。
- PDF enhancement: original-page reading and native text indexing use packaged PDF.js locally. Choosing enhanced recognition sends the PDF file or URL to MinerU (`mineru.net`) and its upload/result storage endpoints. This separate service does not depend on the AI article-content checkbox. Precision parsing uses your configured MinerU token.
- PDF 增强识别：原页阅读和原生文本索引使用随包提供的 PDF.js 在本机完成。选择增强识别会把 PDF 文件或网址发送至 MinerU（`mineru.net`）及其上传/结果存储地址。它独立于模型服务，不受 AI 正文发送勾选框控制；精准解析使用用户配置的 MinerU Token。
- Journal metrics are on by default. On first use and for updates, the extension requests public journal tables from ShowJCR on GitHub or jsDelivr and the NLM catalogue on NCBI. These servers see network information such as the IP address. Matching uses a local cache. These requests include no search terms, paper identifiers, titles, journal queries or account credentials. Selecting DOAJ fields also downloads the public DOAJ journal list via its file host on Amazon S3, checked weekly while in use. Disable display and automatic updates in Reading & highlights → Journal metrics.
- 期刊指标默认开启。首次使用和更新时，扩展从 GitHub 或 jsDelivr 下载 ShowJCR 期刊表，从 NCBI 下载 NLM 期刊目录。数据源会收到 IP 地址等网络信息。匹配在本机缓存中完成，请求不含检索词、文章标识、标题、期刊查询或账户凭据。选中 DOAJ 信息列时还会通过其 Amazon S3 文件服务下载 DOAJ 公开目录，使用时每周检查更新。可在「阅读与高亮 → 期刊指标」关闭显示和自动更新。
- Article citation counts use available source data and a local cache. Additional queries to Europe PMC are enabled by default for search outlines and off by default for the library and radar. When enabled, the extension sends article identifiers (PMID, PMCID or DOI) without titles, search terms, notes, cookies or credentials. The service sees these identifiers and the IP address. Sorting or filtering by citation count checks all candidates. Lookups are cached locally for 24 hours. The last result may remain available offline. Manage both switches in Metric filters or Reading & highlights → Journal metrics.
- 单篇被引次数使用来源数据和本机缓存。检索大纲默认联网补查，总库和雷达默认关闭联网补查。启用后仅向 Europe PMC 提交论文标识（PMID、PMCID 或 DOI），不含标题、检索词、笔记、Cookie 或账户凭据。服务方可见这些标识和 IP 地址。按引用数排序或筛选时会查询全部候选文章。结果在本机缓存 24 小时，离线时可能继续显示上次记录。可在「指标筛选」或「阅读与高亮 → 期刊指标」管理联网开关。
- Literature discovery: manual checks and enabled scheduled radars send queries, filters and necessary source credentials to the selected source: NCBI PubMed, Europe PMC (also used for bioRxiv/medRxiv indexing), arXiv, Crossref, Asta/Allen AI, Web of Science or Scopus. Enabled schedules may run in the background while the browser runs. Results remain in the local library; optional AI scoring/translation separately uses your model settings.
- 文献发现：手动检查和已启用的定时雷达把检索式、筛选条件和必要凭据发送至所选来源，包括 NCBI PubMed、Europe PMC（也用于 bioRxiv/medRxiv 索引）、arXiv、Crossref、Asta/Allen AI、Web of Science、Scopus。启用的定时任务可在浏览器运行时后台检查。结果保存在本机文献库；可选 AI 评分/翻译另外使用模型设置。
- Translation/speech: the browser Translator API works according to browser support and may download language models. Browser/system speech can use local or network voices. Local Kokoro, DeepSeek speech or a configured online speech endpoint receives the selected text when used. Automatic speech after selection is off by default and uses separate speech settings.
- 翻译/朗读：浏览器 Translator API 按浏览器支持情况工作，可能下载语言模型。浏览器/系统音色可能在本地或联网处理。使用本地 Kokoro、DeepSeek 语音或配置的在线语音接口时，选区文本会发送至对应服务。“选中后自动朗读”默认关闭，遵循独立朗读设置。
- Local integrations/source retrieval: optional Zotero, local model/speech services, Native Messaging companion and workbench MCP bridge exchange data needed for the selected feature. An enabled external-agent MCP connection gives that agent access to permitted workspace operations/data; also review the agent service's terms. Loading papers, figures and PDFs contacts publisher/storage hosts, using the site's browser session where needed to retrieve material you can access.
- 本地集成/来源读取：可选 Zotero、本机模型/语音服务、Native Messaging 伴侣和工作台 MCP 桥交换所选功能需要的数据。启用外部 Agent 的 MCP 连接后，Agent 可使用获准的工作台操作/数据，也需查看 Agent 服务的条款。读取论文、图片和 PDF 会访问出版商/存储主机，必要时使用站点浏览器会话读取用户有权访问的材料。
- When a local Agent is selected for Q&A, its CLI receives the question and relevant paper or conversation context and may send them to its model service. The connection check sends a short sample request. A paired Agent can query the permitted library while the browser is running, including when the workbench is closed. You can disconnect or remove pairing in Settings.
- 使用本机 Agent 问答时，所选客户端会接收问题及相关论文或对话上下文，并可能将其发送给模型服务。连接检查会发送一条简短的示例请求。浏览器运行期间，已配对的 Agent 可以查询获准的文献总库，关闭工作台后也可查询。可在设置中断开连接或移除配对。

Remote requests use HTTPS; configured loopback services may use HTTP. Recipients see normal request metadata such as IP address and timing. Third parties control their processing, retention, training and billing under their own terms. “Stored locally by Brevess” does not mean data you send to a service stays only on your device. Revoking a setting stops future requests governed by it, not copies already received; contact the recipient about deletion. Email/GitHub support also shares information you choose to submit with those platforms and the maintainer.

远程请求使用 HTTPS，本机回环服务可使用 HTTP。接收方会看到 IP、请求时间等常规网络信息。第三方按其条款决定处理、保留、训练和收费。“Brevess 本地保存”不代表用户发给服务的数据只留在本机。撤销设置阻止其控制的后续请求，不能撤回已发送副本；删除问题需联系接收方。邮件/GitHub 反馈也会把主动提交的信息提供给对应平台和维护者。

## 4. Controls / 用户控制

Local navigation, regex highlighting, manual notes and workbench functions do not require an AI key. You can revoke AI content transmission, remove credentials, disable radar schedules/notifications, avoid PDF enhancement, choose browser/local speech, turn off automatic speech and page tools/filters, disconnect integrations, delete records and clear extension data. File URL access and notifications use separate browser permissions; a local folder requires your selection. Each online feature has its own setting/action. Disabling AI article transmission does not disable literature search, PDF enhancement or speech.

本地导航、正则高亮、手动笔记和工作台不需要 AI Key。用户可撤销 AI 内容发送、删除凭据、停用雷达定时检查/通知、不使用 PDF 增强、选择浏览器/本机朗读、关闭自动朗读和页面工具/过滤、断开集成、删除记录及清除扩展数据。文件网址访问与通知由浏览器单独授权；本地目录由用户选择。每项联网功能各有独立设置/动作，关闭 AI 正文发送并不关闭文献检索、PDF 增强或朗读。

## 5. Limited Use and no advertising / 有限使用与无广告

Brevess uses data only for the disclosed research reading features and their operation. It does not sell data, use it for advertising, send product analytics or browsing telemetry to the developer, or assess creditworthiness. Transfers are limited to what the requested features need. The developer does not receive or routinely read your papers or credentials; information voluntarily sent for support is used to address that request. Brevess's use of user data follows the Chrome Web Store User Data Policy, including its Limited Use requirements.

Brevess 仅为已披露的科研阅读功能及其运行使用数据，不出售数据、不用于广告、不向开发者发送产品分析或浏览遥测，也不评估信用。传输限于所请求功能所需范围。开发者不会接收或日常阅读用户论文和凭据；主动提交的支持信息用于处理对应问题。Brevess 对用户数据的使用遵守 Chrome Web Store 用户数据政策及其有限使用要求。

## 6. Intended use, changes and contact / 用途、变更与联系

Brevess is a research reading aid, not a medical device or a substitute for professional judgment. AI can be wrong; check original sources. Obtain necessary authorization before sending confidential or identifiable patient information to a service. The extension is not directed to children under 13.

Brevess 是科研阅读辅助工具，不是医疗器械，也不能替代专业判断。AI 可能出错，请核对原始来源。向服务发送机密或可识别患者信息前，应具备必要授权。本扩展不面向 13 岁以下儿童。

Material changes will update this policy and, as appropriate, release notes or in-product notices. 重大变更将更新本政策，并按需写入版本说明或在产品内提示。

- Email / 邮箱：[brevess0729@163.com](mailto:brevess0729@163.com)
- Support / 反馈：[GitHub Issues](https://github.com/coolcoldplay/Brevess/issues)
- Project / 项目：[Brevess](https://github.com/coolcoldplay/Brevess)
