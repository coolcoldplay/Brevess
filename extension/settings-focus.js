/* Settings B: presentation only. Existing controls, stores and save handlers remain authoritative. */
(function (root) {
  'use strict';
  root.SciLLM?.registerInterfaceTranslations?.(Object.fromEntries(`
BREVESS 设置	BREVESS settings
搜索设置	Search settings
设置分类	Settings categories
阅读与高亮	Reading & highlights
语音朗读	Read aloud
问答与笔记	Q&A & notes
网页滤镜	Page filters
隐私与权限	Privacy & permissions
通用	General
关于 BREVESS	About BREVESS
设置检查	Setup check
接好一次，让不同的阅读任务各得其所。	Connect once, then choose the right model for each task.
选择阅读场景，调整识别规则与 PDF 解析。	Choose reading modes, highlighting rules and PDF parsing.
用适合自己的声音，听懂论文。	Listen to papers in a voice that suits you.
让常用问题和笔记结构更合你意。	Personalize common questions and note templates.
管理已经验证的显示规则，专注论文内容。	Manage validated display rules for focused reading.
管理本地资料、保存目录与备份。	Manage local content, storage folders and backups.
你决定哪些内容可以交给模型。	You decide which content can be sent to a model.
界面语言与快捷操作。	Interface language and keyboard shortcuts.
开源许可与问题反馈。	Open-source licenses and feedback.
选择本次阅读需要关注的证据。	Choose the evidence to focus on while reading.
管理 AI 提示词与离线正则规则。	Manage AI prompts and offline matching rules.
查看阅读、保存与模型的当前状态。	Check reading, storage and model setup.
已连接的服务	Connected services
API 连接	API connections
本机连接器已登记	Local connector registered
添加连接	Add connection
编辑连接	Edit connection
保存正文发送许可	Save article data permission
正文发送许可已保存	Content-sharing permission saved
设置尚未保存	Settings have not been saved
模型使用	Model preferences
默认连接与模型	Default connection and model
新任务使用已保存的模型配置。	New tasks use your saved model configuration.
按功能分配模型	Models by task
问答、解图、笔记等任务可分别指定。	Choose separate models for Q&A, figures, notes and more.
模型与 Token	Models & tokens
连接与权限	Connections & permissions
连接你的 Agent	Connect your Agent
本机 Agent	Local agents
一键连接	Connect
检测到本机应用 · 点击发送一条测试消息	Detected on this device · Click to send one test message
查看所有 Agent	All agents
已验证 · 随时可用	Verified · Saved
本机已检测到	Detected on this device
海外 Agent	International agents
连接一次，之后可在问答和工作台直接使用。	Connect once to use an agent in Q&A and the workbench.
已在本机找到 · 支持问答直连	Detected · Direct chat available
只发送一条测试消息	One test message
测试不包含论文。文献库访问可在高级选项中单独开启。	No paper is sent. Enable library access separately under Advanced.
上次问答已通过	Last chat test passed
已保存连接。下次提问时自动调用，无需再次测试。	Your connection is saved. Ask your next question without testing again.
连接帮助 ↗	Connection help ↗
重新测试问答	Retest chat
从 Agent 读取文献	Access papers from your agent
配置并连接文献工具	Connect library tools
暂停 MCP	Pause MCP
移除 MCP 配对	Remove MCP pairing
已连接，问答测试通过	Connected · Chat test passed
首次使用，安装一次本机组件	Install the local helper once
查看安装步骤 ↗	Installation guide ↗
重新检测	Check again
复制给 Agent 的安装指令	Copy setup instructions for your agent
选择你在用的客户端，让它帮你完成接入。	Choose your client and let it set up the connection.
选择 Agent 客户端	Choose an Agent client
插件内调用与 MCP	Model access and MCP
国内 Agent · MCP	Chinese agents · MCP
其他 Agent · MCP	Other agents · MCP
复制接入提示词	Copy setup prompt
连接状态与权限	Connection status and permissions
配置完成后自动配对，检查读取与写入权限。	Pair after setup and check read/write permissions.
支持插件内调用与 Agent 操作文献、课题；接通后分别测试。	Supports model access and Agent operations on literature and projects. Test each direction after connecting.
通过 MCP 读取与操作 BREVESS。插件内调用此 Agent 尚未适配。	Read and operate BREVESS through MCP. Model calls from BREVESS are not yet supported for this client.
已复制，粘贴到所选客户端即可开始。	Copied. Paste into the selected client to begin.
请复制已选中的提示词。	Copy the selected prompt.
复制未完成，请重试。	Copy failed. Please try again.
外部 Agent	External agents
管理已配对客户端与连接。	Manage paired clients and connections.
决定模型能否读取论文正文、图注与图片。	Control whether models can read article text, captions and images.
查看隐私与权限	View privacy & permissions
Panel 追问提示词	Panel follow-up prompts
保存问答与笔记设置	Save Q&A and note settings
选择需要关注的证据类别。	Choose the evidence categories to focus on.
编辑 AI 提示词、正则与类别颜色。	Edit AI prompts, matching rules and category colors.
保存阅读偏好	Save reading preferences
保存失败，请重试	Could not save. Try again.
论文网址白名单	Article website allowlist
PDF 解析与增强识别	PDF parsing & enhanced recognition
保存目录与加密备份	Storage folder & encrypted backup
论文工作区与占用	Article workspaces & storage usage
旧版数据迁移	Legacy data migration
反馈语料与离线规则	Feedback corpus & offline rules
已在本机登记 · 点击验证能否问答	Registered locally · Test Q&A
已配置	Configured
未配置	Not configured
已允许	Allowed
未允许	Not allowed
还没有连接，点击右上角添加。	No connections yet. Add one using the button above.
配置模型前，请先在隐私与权限中确认数据隐私风险。	Review the data privacy notice in Privacy & permissions before configuring a model.
功能模型与 Token	Task models & tokens
PDF 解析	PDF parsing
Panel 追问	Panel follow-ups
保存目录与备份	Storage folder & backup
常用	Essentials
阅读工具	Reading tools
应用设置	App settings
更多设置	More settings
设置概览	Settings overview
翻译与朗读	Translation & speech
图表与 PDF	Figures & PDF
图解提取	Figure extraction
保存提取设置	Save extraction settings
选择下一次解图要提取的内容。每组可新增 6 个字段。已保存的结果和手写笔记保持原样。	Choose what to extract next time. Add up to six fields per group. Saved interpretations and notes stay unchanged.
本图问题、核心结论和图像观察用于证据核验，取消勾选后仍在后台生成。自定义字段及要求会随解图请求发给所选模型。没有依据或模型漏填的自定义项会标为“未提取到”。	The figure question, core conclusion and image observations are still generated for evidence checks when hidden. Custom fields and instructions are sent to the selected model with the figure request. Unsupported or omitted values will be marked “Not extracted”.
每个 Panel	Each panel
恢复默认字段	Restore default fields
新增字段	Add field
字段名称	Field name
提取要求（选填）	Extraction instructions (optional)
删除字段	Remove field
选择整图和 Panel 字段，或添加自定义字段。	Select figure and panel fields or add your own.
请输入不重复的字段名称。	Enter a unique field name.
更换目录	Change folder
默认模型与功能分配	Default model & task assignments
选择默认连接，按需为问答、笔记、解图等功能单独设置。	Choose the default connection and assign models to individual tasks.
管理正文发送许可与资料外发范围。	Manage permission to send article content and outbound data limits.
待确认风险知情	Review required
翻译来源	Translation source
正文翻译	Article translation
大纲标题翻译	Outline translation
浏览器本机翻译	On-device browser translation
保存问答提示词	Save Q&A prompts
保存显示指令	Save display commands
保存选区动作	Save selection actions
保存 Panel 追问	Save panel follow-ups
保存高亮设置	Save highlighting
高亮规则	Highlighting rules
连接已保存。	Connection saved.
外发范围与用量上限	Outbound data & usage limits
网站阅读模块	Website reading modules
单篇论文适配	Per-article adjustments
在论文问答中通过 @@@大纲 或 @@@解图 保存的网页规则。	Page rules saved from article Q&A using @@@大纲 or @@@解图.
暂无单篇论文适配。	No per-article adjustments yet.
规则数量	Rules
移除适配	Remove adjustments
移除这篇论文的网页适配？重新打开原文后生效。	Remove adjustments for this article? Changes take effect when it is reopened.
本页适配已变化，请重新检查。	These adjustments changed. Review them again.
浏览器数据备份与恢复	Browser backup & restore
设置	Settings
调整显示快捷指令	Page display commands
设置导航	Settings navigation
离线内容与高清原图	Offline content & original images
此前保存的滤镜	Previously saved filters
正文高亮引擎	Article highlighting engine
功能设置已保存。	Task preferences saved.
语言与快捷操作。	Interface language and keyboard shortcuts.
设置全局默认模型，按需单独指定文本、解图、翻译与语义查找。	Choose a default model and optionally assign models by capability.
连接默认模型	Default model for this connection
文献雷达使用全局默认连接。	Literature radar uses the global default connection.
文本阅读与写作	Text reading & writing
问答、笔记、大纲、释义、高亮与跨图总结。	Q&A, notes, outlines, definitions, highlighting and cross-figure synthesis.
看图与解图	Visual figure analysis
整图解读、Panel 解读与看图追问。	Whole figures, panels and visual follow-ups.
正文与大纲翻译	Article & outline translation
支持浏览器本机翻译，也可选用模型。	Use on-device browser translation or a model connection.
选择本机翻译或模型连接。	Choose on-device translation or a model connection.
匹配候选原文，需要支持此类判定的连接。	Find matching source passages using a compatible decision model.
跟随默认	Use default
逐项调整	Customize individual tasks
已按功能分别设置	Individual assignments
已保留逐项配置。选择组连接会统一本组的连接和模型。	Individual assignments are preserved. Choosing a group connection replaces the connections and models in this group.
自动匹配	Automatic match
原连接已不可用	Original connection unavailable
连接默认	Connection default
未填写密钥	No API key
连接	Connection
待配置	Not configured
已允许发送	Sending allowed
未允许发送	Sending not allowed
管理	Manage
模型 ID	Model ID
全局默认连接	Global default connection
快速配置	Quick setup
没有找到相关设置	No matching settings
待配置项目	Pending setup
配置连接	Configure connection
查看许可	Review permissions
暂无兼容连接	No compatible connection
默认连接已在其他页面更改，请重新载入设置。	The default connection was changed in another tab. Reload settings to see it.
此项模型分配已在其他页面更改，请重新载入设置。	This assignment was changed in another tab. Reload settings to see it.
保存分配	Save assignments
取消	Cancel
`.trim().split('\n').map(line => line.split('\t'))));
  const $ = id => document.getElementById(id);
  const icons = {
    extract: '<path d="M4 5h16M4 12h16M4 19h16"/><circle cx="9" cy="5" r="2" fill="var(--bv-surface,white)"/><circle cx="15" cy="12" r="2" fill="var(--bv-surface,white)"/><circle cx="8" cy="19" r="2" fill="var(--bv-surface,white)"/>',
    model: '<rect x="6" y="6" width="12" height="12" rx="3"/><path d="M9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4"/><rect x="9" y="9" width="6" height="6" rx="1"/>',
    book: '<path d="M12 5v16M3 4h5a4 4 0 0 1 4 2 4 4 0 0 1 4-2h5v15h-5a4 4 0 0 0-4 2 4 4 0 0 0-4-2H3z"/>',
    figure: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="m4 18 5-5 3 3 4-5 5 6"/>',
    voice: '<path d="M4 10v4m4-8v12m4-16v20m4-16v12m4-8v4"/>',
    note: '<path d="M14 3H5v18h14V8zM14 3v5h5M8 12h8m-8 4h6"/>',
    filter: '<path d="M1.6 12Q6 4.9 12 4.9T22.4 12Q18 19.1 12 19.1T1.6 12Z"/><path fill="currentColor" fill-rule="evenodd" stroke="none" transform="translate(2.4 1.4) scale(.8)" d="M11 6.9h2l.45 1.3 1.12.46 1.25-.57 1.4 1.42-.6 1.2.47 1.1 1.25.49v1.9l-1.25.46-.47 1.1.6 1.24-1.4 1.4-1.25-.58-1.12.47L13 19.6h-2l-.45-1.31-1.12-.47-1.25.58-1.4-1.4.6-1.24-.47-1.1-1.25-.46v-1.9l1.25-.49.47-1.1-.6-1.2 1.4-1.42 1.25.57 1.12-.46ZM9.6 13.25a2.4 2.4 0 1 0 4.8 0 2.4 2.4 0 1 0-4.8 0Z"/>',
    folder: '<path d="M3 7V4h6l3 3h9v13H3z"/>',
    shield: '<path d="m12 3 8 4v5c0 5-8 9-8 9s-8-4-8-9V7zM8 12l3 3 5-6"/>',
    gear: '<path d="M10.3 2.5h3.4l.6 2.3 1.3.6 2.1-1.2 2.4 2.4-1.2 2.1.6 1.3 2.3.6V14l-2.3.6-.6 1.3 1.2 2.1-2.4 2.4-2.1-1.2-1.3.6-.6 2.3h-3.4l-.6-2.3-1.3-.6-2.1 1.2-2.4-2.4 1.2-2.1-.6-1.3-2.3-.6v-3.4l2.3-.6.6-1.3-1.2-2.1 2.4-2.4 2.1 1.2 1.3-.6z"/><circle cx="12" cy="12.3" r="3.2"/>',
    quick: '<path d="M13.5 2.5 4.8 13h6.4l-.7 8.5L19.2 11h-6.4z"/>',
    search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
    globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
    star: '<path d="m12 2.5 2.96 6.16 6.78.87-5 4.73 1.28 6.73L12 17.7 5.98 21l1.28-6.74-5-4.73 6.78-.87Z"/>',
    heart: '<path d="M20.3 5.7a5.4 5.4 0 0 0-7.6 0l-.7.8-.7-.8a5.4 5.4 0 0 0-7.6 7.7L12 21l8.3-7.6a5.4 5.4 0 0 0 0-7.7Z"/>',
    caret: '<path d="m6 9 6 6 6-6"/>',
    feedback: '<path d="M4.5 17a9 9 0 1 1 3 2.8L3 21Z"/><path d="M8 10h8m-8 4h5"/>',
    arrow: '<path d="m9 5 7 7-7 7"/>',
    plus: '<path d="M12 4v16M4 12h16"/>',
    edit: '<path d="m15 4 5 5M4 20l1-5L16 4a2 2 0 0 1 4 4L9 19z"/>',
    external: '<path d="M14 3h7v7m0-7L10 14M10 4H3v17h17v-7"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>'
  };
  function icon(name) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + (icons[name] || icons.arrow) + '</svg>'; }
  function providerGlyph(profile) {
    const glyph = element('span', 'focus-service-icon');
    const agentId = profile.agentId || (['codex-local','deepseek-harness'].includes(profile.providerId) && profile.providerId);
    const agentBrand = agentId && root.BrevessAgentLogin?.brand(agentId);
    const brand = agentBrand || root.SciLLM?.getProviderBrand?.(profile);
    if (!brand) { glyph.innerHTML = icon('model'); return glyph; }
    const image = element('img', 'focus-provider-logo');
    if (agentBrand) image.classList.add('agent-brand');
    image.src = brand.src; image.alt = ''; image.title = brand.label || profile.name || '';
    image.width = 28; image.height = 28;
    image.addEventListener('error', () => { glyph.replaceChildren(); glyph.innerHTML = icon('model'); }, { once: true });
    glyph.append(image); return glyph;
  }
  function element(tag, cls, text) {
    const node = document.createElement(tag); if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text; return node;
  }
  function button(text, handler, cls) {
    const b = element('button', cls || 'focus-row', text); b.type = 'button'; b.addEventListener('click', handler); return b;
  }
  function move(id, parent) { const node = $(id); if (node) parent.append(node); return node; }
  let api, mounted = false, connectionDialog, routingDialog, observer, activePage;
  const dialogs = new Map();
  // The rail, mobile selector, search and page headings share these destinations.
  const sections = [
    { id: 'overview', label: '设置概览', icon: 'grid', group: '常用' },
    { id: 'models', label: '模型与连接', icon: 'model', group: '常用', keywords: 'API Key 密钥 服务商 DeepSeek Codex MCP' },
    { id: 'reading', label: '阅读与高亮', icon: 'book', group: '阅读工具' },
    { id: 'voice', label: '翻译与朗读', icon: 'voice', group: '阅读工具', keywords: 'translation TTS 语音' },
    { id: 'notes', label: '问答与笔记', icon: 'note', group: '阅读工具' },
    { id: 'figures', label: '图表与 PDF', icon: 'figure', group: '阅读工具', keywords: '图解提取 自定义 整图概览 字段 figure extraction panel 解图 OCR MinerU' },
    { id: 'reading-preferences', label: '网页滤镜', icon: 'filter', group: '阅读工具' },
    { id: 'data', label: '数据与备份', icon: 'folder', group: '应用设置' },
    { id: 'privacy', label: '隐私与权限', icon: 'shield', group: '应用设置' },
    { id: 'about', label: '关于 BREVESS', icon: 'info', group: '应用设置', keywords: '官网 版本 反馈 邮箱 许可 开源 赞赏码 支持 微信 支付宝 GitHub star email feedback license version support' },
    { id: 'quick-setup', label: '快速配置', parent: 'overview', keywords: '入门 引导 onboarding' },
    { id: 'modes', label: '阅读场景', parent: 'reading', keywords: '阅读模式 证据类别' },
    { id: 'categories', label: '高亮类别', parent: 'reading', keywords: '正则 rules 颜色 高亮规则' },
    { id: 'workbench', label: '课题工作台', keywords: 'workbench' }
  ];
  const sectionById = new Map(sections.map(section => [section.id, section]));
  function page(id) {
    const node = element('section', 'focus-page settings-panel'); node.id = 'focus-' + id;
    node.dataset.settingsPage = id; node.hidden = true; document.querySelector('.settings-shell').append(node); return node;
  }
  function row(title, description, action, value = '') {
    const b = button('', action); const copy = element('span', 'focus-row-copy');
    copy.append(element('strong', '', title)); if (description) copy.append(element('small', '', description));
    b.append(copy, element('span', 'focus-row-value', value));
    const arrow = element('span', 'focus-row-arrow'); arrow.innerHTML = icon('arrow'); b.append(arrow); return b;
  }
  function group(title, parent) { const g = element('section', 'focus-group'); g.append(element('h2', 'focus-group-title', title)); parent.append(g); return g; }
  function disclosure(node, title, open = false) {
    if (!node) return null;
    const details = element('details', 'focus-disclosure'); const summary = element('summary', '', title);
    details.append(summary); node.before(details); details.append(node); details.open = open; return details;
  }
  function modal(title, node, id) {
    const d = element('dialog', 'focus-dialog'); d.id = id; d.setAttribute('aria-label', title);
    const head = element('header', 'focus-dialog-head'); head.append(element('h2', '', title));
    const close = button('', () => d.close(), 'focus-icon-button'); close.innerHTML = icon('close'); close.setAttribute('aria-label', '关闭');
    head.append(close); const body = element('div', 'focus-dialog-body'); if (node) body.append(node);
    d.append(head, body); document.body.append(d);
    d.addEventListener('close', () => { updateChrome(); });
    dialogs.set(id, d); return d;
  }
  function open(d) { if (d === connectionDialog) updateProviderIdentity(); if (!d.open) d.showModal(); }
  function updateProviderIdentity() {
    if (!connectionDialog) return;
    const select = $('providerId'); const selection = select?.value || '';
    const profile = selection.startsWith('compatible:')
      ? { providerId: 'openai-compatible', config: { presetId: selection.slice(11) } }
      : { providerId: selection, config: { presetId: $('compatiblePreset')?.value, baseUrl: $('baseUrl')?.value } };
    const heading = connectionDialog.querySelector('h2');
    heading.replaceChildren(providerGlyph(profile), element('span', '', select?.selectedOptions?.[0]?.textContent || '编辑连接'));
  }
  function reveal(node) {
    if (!node) return;
    if (node.tagName === 'DETAILS') node.open = true;
    const d = node.closest('dialog'); if (d) open(d);
    for (let p = node.parentElement; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true;
  }
  function openSection(node) { reveal(node); node?.scrollIntoView({ block: 'nearest', behavior: 'instant' }); }
  function mount(callbacks) {
    if (mounted) return; mounted = true; api = callbacks;
    document.body.classList.add('settings-focus');
    const app = element('div', 'focus-app'); const header = document.querySelector('.topbar'); header.before(app);
    app.append(header, document.querySelector('.settings-frame'));
    const brand = header.querySelector('.brand'); brand.href = '#page=overview'; brand.setAttribute('aria-label', 'BREVESS 设置'); brand.querySelector('strong').textContent = 'BREVESS';
    const headerTitle = header.querySelector('.settings-center-title'); headerTitle.textContent = '设置';
    const oldRail = document.querySelector('.settings-sidebar');
    const searchBox = element('div', 'focus-search'); searchBox.innerHTML = icon('search');
    const input = element('input'); input.id = 'focus-search'; input.type = 'search'; input.placeholder = '搜索设置'; input.setAttribute('aria-label', '搜索设置');
    input.setAttribute('aria-controls', 'focus-search-results'); searchBox.append(input); oldRail.append(searchBox);
    const results = element('div', 'focus-search-results'); results.id = 'focus-search-results'; results.hidden = true; oldRail.append(results);
    const nav = element('nav', 'focus-nav'); nav.setAttribute('aria-label', '设置分类');
    const select = $('settingsMobilePage');
    let lastGroup, options;
    for (const section of sections.filter(section => section.group)) {
      if (section.group !== lastGroup) {
        nav.append(element('p', 'focus-nav-group-title', section.group));
        options = element('optgroup'); options.label = section.group; select.append(options);
        lastGroup = section.group;
      }
      const b = button('', () => {}); b.dataset.settingsNav = section.id;
      b.innerHTML = icon(section.icon); b.append(element('span', '', section.label)); nav.append(b);
      options.append(new Option(section.label, section.id));
    }
    const other = element('optgroup'); other.label = '更多设置'; select.append(other);
    for (const section of sections.filter(section => !section.group)) other.append(new Option(section.label, section.id));
    oldRail.append(select.closest('label'), nav);
    const foot = element('div', 'focus-nav-footer'); const wb = element('a', 'focus-nav-link'); wb.href = 'workbench/index.html#library'; wb.target = '_blank'; wb.rel = 'noopener';
    wb.innerHTML = icon('grid'); wb.append(element('span', '', '课题工作台')); const arrow = element('span'); arrow.innerHTML = icon('external'); wb.append(arrow); foot.append(wb); oldRail.append(foot);
    page('quick-setup');
    $('reopenOnboarding').textContent = '快速配置';
    const title = document.querySelector('.page-header'); title.classList.add('focus-page-heading');
    for (const mark of $('aboutSettings').querySelectorAll('[data-about-icon]')) {
      mark.innerHTML = icon(mark.dataset.aboutIcon);
    }
    const manifest = root.chrome?.runtime?.getManifest?.();
    $('aboutVersion').textContent = manifest?.version_name || manifest?.version || '';
    const content = document.querySelector('.settings-content'); content.prepend(title);
    title.append($('reopenOnboarding')); $('settingsOverview').setAttribute('aria-label', '设置概览');
    const language = element('section', 'focus-language-row'); language.append(element('strong', '', '界面语言'), header.querySelector('.language-switcher'));
    $('settingsOverview').querySelector('.overview-quick-actions').before(language);
    // Models: keep the full original editor in a modal. It still owns save, validation and risk gating.
    const provider = $('providerSettings'); const summary = element('div', 'focus-model-summary'); provider.prepend(summary);
    const services = group('API 连接', summary); const list = element('div', 'focus-connections'); list.id = 'focus-connections'; services.append(list);
    const add = button('', () => { open(connectionDialog); $('addApiProfile').click(); }, 'focus-add-connection'); add.innerHTML = icon('plus'); add.append(element('span', '', '添加连接')); title.append(add);
    connectionDialog = modal('编辑连接', $('apiProfilesSettings'), 'focus-connection-dialog');
    connectionDialog.querySelector('h2').classList.add('focus-provider-heading');
    for (const id of ['providerId', 'compatiblePreset']) $(id)?.addEventListener('change', () => queueMicrotask(updateProviderIdentity));
    $('baseUrl')?.addEventListener('input', updateProviderIdentity);
    const addOriginal = $('addApiProfile'); addOriginal.hidden = true;
    $('apiProfileList').closest('.api-profile-rail').hidden = true;
    const consent = document.querySelector('.connection-consent');
    const privacy = page('privacy'); move('aiPrivacyModelWarning', privacy); if (consent) privacy.append(consent);
    addSave(consent, 'consentGranted', '保存正文发送许可');
    const outbound = move('outboundPolicy', privacy);
    disclosure(outbound, '外发范围与用量上限');
    routingDialog = modal('按功能分配模型', $('taskRoutingSettings'), 'focus-routing-dialog');
    routingDialog.classList.add('focus-dialog-wide');
    routingDialog.append($('taskRoutingActions'));
    $('discardTaskRouting').addEventListener('click', () => routingDialog.close());
    routingDialog.addEventListener('close', () => {
      if (!routingDialog.open) api.discardRouting();
    });
    const usage = group('模型使用', summary);
    const defaults = row('默认模型与功能分配', '设置全局默认模型，按需单独指定文本、解图、翻译与语义查找。', () => open(routingDialog));
    defaults.id = 'focus-default-model'; usage.append(defaults);
    const agent = document.querySelector('.external-agent-settings');
    agent.hidden = true; summary.append(agent);
    const agentGroup = group('本机 Agent', summary);
    const agents = element('div','focus-connections'); agents.id='focus-agent-connections'; agentGroup.append(agents);
    const agentEntry = row('查看所有 Agent', '管理问答连接与文献工具', () => root.BrevessAgentSetup.open());
    agentEntry.querySelector('.focus-row-value').textContent = '管理'; agentEntry.id = 'focus-agent-entry'; agentGroup.append(agentEntry);
    services.before(agentGroup);
    const riskLink = row('隐私与权限', '管理正文发送许可与资料外发范围。', () => api.navigate('privacy'));
    riskLink.id = 'focus-risk-link'; usage.append(riskLink);
    const reviewPermission = button('查看隐私与权限', () => {
      connectionDialog.close(); api.navigate('privacy'); openSection($('aiPrivacyAcknowledged'));
    }, 'button quiet');
    reviewPermission.id = 'focus-review-permission';
    connectionDialog.querySelector('.focus-dialog-body').prepend(reviewPermission);
    const voice = page('voice');
    const translation = group('翻译来源', voice);
    const translationRoute = row('正文与大纲翻译', '选择本机翻译或模型连接。', () => api.openGroup('translation'));
    translationRoute.id = 'translation-source'; translation.append(translationRoute);
    const tts = move('ttsSettings', voice); disclosure(tts, '语音朗读');
    const notes = page('notes');
    const chat = move('articleChatPromptSettings', notes); disclosure(chat, '问答快捷提示词');
    addSave(chat, 'articleChatQuickPromptList', '保存问答提示词');
    const templates = move('literatureNoteTemplateSettings', notes); disclosure(templates, '文献笔记模板', true);
    const filters = $('readingPreferences');
    const display = move('displayPromptSettings', filters); disclosure(display, '调整显示快捷指令');
    addSave(display, 'displayQuickPromptList', '保存显示指令');
    const websites = move('literatureUrlSettings', filters); disclosure(websites, '论文网址白名单');
    const figures = page('figures');
    const extraction = move('figureExtractionSettings', figures);
    disclosure(extraction, '图解提取', true);
    addSave(extraction, 'figureExtraction', '保存提取设置');
    const pdf = move('pdfMineruSettings', figures); disclosure(pdf, 'PDF 解析与增强识别', true);
    const followup = move('panelFollowupSettings', figures); disclosure(followup, 'Panel 追问提示词');
    addSave(followup, 'panelFollowupPresetList', '保存 Panel 追问');
    const reading = $('readingSettingsBody'); const readingLinks = group('高亮规则', reading); reading.prepend(readingLinks);
    readingLinks.append(row('阅读场景', '选择需要关注的证据类别。', () => api.navigate('modes')), row('高亮类别', '编辑 AI 提示词、正则与类别颜色。', () => api.navigate('categories')));
    disclosure($('readerPromptSettings'), '研究者身份');
    disclosure($('journalMetricsSettings'), '期刊指标');
    const selection = move('selectionLlmActionSettings', reading);
    disclosure(selection, '选区动作'); addSave(selection, 'selectionLlmActionList', '保存选区动作');
    move('modelBehaviorAdvanced', reading);
    addSave($('analysisBehaviorSettings'), 'analysis', '保存高亮设置');
    move('directorySyncSettings', $('storageSettingsBody'));
    move('figureOriginalSettings', $('storageSettingsBody'));
    // Consolidate directory controls and data maintenance without changing their persistence.
    const storage = $('localStorageSettings'); if (storage) storage.dataset.settingsPage = 'data';
    disclosure($('directorySyncSettings'), '保存目录与加密备份', true);
    disclosure($('articleWorkspaceOverview'), '论文工作区与占用');
    disclosure(document.querySelector('.migration-section'), '旧版数据迁移');
    disclosure($('corpusHeading')?.closest('section'), '反馈语料与离线规则');
    root.BrevessPageRuleSettings.mount($('publisherPageSettings'));
    setupSearch(input, results);
    window.addEventListener('brevess-settings-pagechange', updateChrome);
    document.addEventListener('keydown', event => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) { event.preventDefault(); input.focus(); input.select(); }
      if (event.key === 'Escape' && document.activeElement === input) { input.value = ''; results.hidden = true; }
    });
    document.addEventListener('input', event => {
      const d = event.target.closest('.focus-editor-details'); if (!d) return;
      const label = d.querySelector('input[type="text"]'); if (label && d.firstElementChild.textContent !== (label.value || '未命名')) d.firstElementChild.textContent = label.value || '未命名';
    });
    $('aiPrivacyAcknowledged')?.addEventListener('change', updatePrivacyHint);
    new MutationObserver(updatePrivacyHint).observe($('aiPrivacyAcknowledgementStatus'), {childList: true});
    observer = new MutationObserver(compactEditors);
    for (const id of ['articleChatQuickPromptList', 'displayQuickPromptList', 'literatureNoteTemplateList', 'selectionLlmActionList', 'panelFollowupPresetList']) if ($(id)) observer.observe($(id), { childList: true, subtree: true });
    compactEditors(); updateChrome();
  }
  function compactEditors() {
    const selectors = '.literature-note-field-row, #articleChatQuickPromptList .named-prompt-row, #displayQuickPromptList .named-prompt-row, #selectionLlmActionList .named-prompt-row, #panelFollowupPresetList .named-prompt-row';
    document.querySelectorAll(selectors).forEach(row => {
      if (row.querySelector(':scope > .focus-editor-details')) return;
      const name = row.querySelector('input[type="text"]');
      const details = element('details', 'focus-editor-details'); const summary = element('summary', '', name?.value || '未命名');
      details.open = row.contains(document.activeElement) || !name?.value;
      const body = element('div', 'focus-editor-body'); body.append(...row.childNodes); details.append(summary, body); row.append(details);
    });
  }
  function updateChrome() {
    const current = document.body.dataset.activeSettingsPage || 'overview';
    const section = sectionById.get(current);
    if (section) $('settingsPageTitle').textContent = section.label;
    document.querySelector('.focus-add-connection')?.toggleAttribute('hidden', current !== 'models');
    $('reopenOnboarding')?.toggleAttribute('hidden', current !== 'overview');
    const active = section?.parent || current;
    document.querySelectorAll('.focus-nav [data-settings-nav]').forEach(b => {
      if (b.dataset.settingsNav === active) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    if (activePage !== current) {
      if (activePage === 'about') {
        $('supportCodes').open = false;
        $('supportCopyStatus').textContent = '';
      }
      activePage = current;
      const main = document.querySelector('.settings-content'); if (main) main.scrollTop = 0;
      for (const d of dialogs.values()) if (d.open) d.close();
    }
  }
  function updatePrivacyHint() {
    const acknowledged = $('aiPrivacyAcknowledged')?.checked;
    $('focus-review-permission')?.toggleAttribute('hidden', Boolean(acknowledged));
    const link = $('focus-risk-link');
    if (link) link.querySelector('.focus-row-value').textContent = acknowledged ? '' : '待确认风险知情';
  }
  function addSave(section, key, label) {
    const actions = element('div', 'settings-actions');
    const status = element('span', 'focus-save-status'); status.setAttribute('role', 'status');
    const save = button(label, () => api.savePreference(key, save, status), 'button primary');
    save.dataset.savePreference = key;
    actions.append(save, status); section.append(actions);
  }
  const lastTestPrefix = 'brevessAgentLastTest.';
  async function showLastAgentTests() {
    const rows = [...($('focus-agent-connections')?.querySelectorAll('[data-tested-client]') || [])];
    if (!rows.length) return;
    const keys = rows.flatMap(row => ['desktop','cli'].map(mode => lastTestPrefix + row.dataset.testedClient + '.' + mode));
    const saved = await chrome.storage.local.get(keys);
    const labels = {passed:'通过', login:'需登录', region:'地区受限', incomplete:'未通过'};
    for (const row of rows) {
      if (!row.isConnected) continue;
      const client = row.dataset.testedClient;
      const tests = Object.fromEntries(['cli','desktop'].map(mode=>[mode,saved[lastTestPrefix + client + '.' + mode]]));
      const history = (client === 'workbuddy' ? ['desktop','cli'] : ['cli']).flatMap(mode => {
        const test = tests[mode];
        if (!test?.checkedAt || !labels[test.result]) return [];
        const name = client === 'workbuddy' ? (mode === 'desktop' ? '桌面' : '命令行') : '问答';
        return [name + labels[test.result]];
      });
      if (history.length && row.querySelector('small')) row.querySelector('small').textContent = '上次测试 · ' + history.join('，');
      const action=row.querySelector('.focus-row-value');
      if (action && !['codex','dsh'].includes(client) && history.length) {
        const passed=!!root.SciLLM.lastVerifiedAgentMode(client,tests);
        const detected=row.dataset.detected==='true';
        const desktop = row.dataset.embedded === 'true' && !passed;
        if (desktop && !tests.desktop?.checkedAt) row.querySelector('small').textContent='使用桌面账号，无需在命令行登录';
        action.textContent=passed?'已保存':desktop?'桌面接单':!detected?'管理':tests.cli?.result==='login'?'需登录':'重新测试';
        row.dataset.saved=String(passed);
        row.dataset.login=String(!passed && tests.cli?.result==='login');
      }
    }
  }
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area === 'local' && Object.keys(changes).some(key => key.startsWith(lastTestPrefix))) void showLastAgentTests().catch(() => {});
  });
  function agentRow(client, detected=false, active=false, embedded=false) {
    const item = row(client.label, active?'已保存连接':embedded?'使用桌面账号，无需在命令行登录':detected?'检测到本机应用 · 点击发送一条测试消息':'已登记文献工具，点击管理',
      () => root.BrevessAgentSetup.open(client.id,detected && !embedded && item.dataset.saved!=='true' && item.dataset.login!=='true'),
      active?'已保存':embedded?'桌面接单':detected?'一键连接':'管理');
    item.dataset.embedded=String(embedded);
    item.dataset.saved=String(active);
    item.dataset.testedClient = client.id;
    item.prepend(providerGlyph({agentId:client.id, name:client.label}));
    item.dataset.detected=String(detected);
    return item;
  }
  async function loadAgents(agents,stamp) {
    const setup=root.BrevessAgentSetup;
    if(!setup)return;
    let inventory, errorCode='';
    try {inventory=await setup.inventory();}
    catch(error) {errorCode=error?.code || 'AGENT_CONNECTION_NATIVE_UNAVAILABLE';}
    if (agents.dataset.discovery===stamp) syncAgentInventory(inventory,errorCode);
  }
  // Reuse the dialog's result so the settings list updates without another native request.
  function syncAgentInventory(inventory,errorCode) {
    const agents=$('focus-agent-connections'), entry=$('focus-agent-entry');
    if (!mounted || !agents || !entry) return;
    agents.dataset.discovery=String(++agentDiscovery);
    for(const item of agents.querySelectorAll('[data-detected]'))item.remove();
    const clients=root.SciLLM?.getAgentSetupClients?.()||[];
    if (errorCode) {
      entry.querySelector('small').textContent=root.SciLLM?.componentNotice?.(errorCode)?.[0] || '暂时无法检测应用';
      entry.querySelector('.focus-row-value').textContent='查看步骤';
      void showLastAgentTests().catch(()=>{});return;
    }
    entry.querySelector('small').textContent='管理问答连接与文献工具';
    entry.querySelector('.focus-row-value').textContent='管理';
    for (const info of [...inventory].sort((a,b)=>Number(!!b.cliAvailable)-Number(!!a.cliAvailable))){
      const client=clients.find(c=>c.id===info.id);
      if(!client || !(info.cliAvailable||info.registered||info.active&&!client.modelAdapter) ||
        agents.querySelector('[data-tested-client="'+info.id+'"]'))continue;
      agents.append(agentRow(client,info.cliAvailable===true,!!info.active,!!info.embedded));
    }
    void showLastAgentTests().catch(()=>{});
  }
  let agentDiscovery=0;
  function sync(data) {
    if (!mounted || !data?.settings) return;
    const settings = data.settings; const list = $('focus-connections'), agents=$('focus-agent-connections'); list.replaceChildren();agents.replaceChildren();
    const order = settings.profileOrder || Object.keys(settings.profiles || {});
    for (const id of order) {
      const profile = settings.profiles?.[id]; if (!profile) continue;
      const b = button('', () => {
        $('apiProfileList').querySelector('[data-profile-id="' + CSS.escape(id) + '"]')?.click(); open(connectionDialog);
      }, 'focus-connection');
      const glyph = providerGlyph(profile); const text = element('span', 'focus-row-copy');
      const provider = root.SciLLM?.getProviderBrand?.(profile)?.label || data.providers?.[profile.providerId]?.label || profile.providerId;
      const name = element('strong', '', profile.name || provider); name.dataset.i18nIgnore = '';
      text.append(name);
      if (profile.name && profile.name !== provider) text.append(element('small', '', provider));
      else if (!['codex-local','deepseek-harness'].includes(profile.providerId)) text.append(element('small', '', profile.config?.hasApiKey ? '密钥已设置' : '未填写密钥'));
      const state = element('span', 'focus-connection-state', profile.config?.hasApiKey || ['codex-local','deepseek-harness'].includes(profile.providerId) ? '已配置' : '待配置');
      const linked = root.SciLLM?.getAgentSetupClients?.().find(client => client.modelAdapter === profile.providerId);
      if (linked) {
        b.dataset.testedClient = linked.id;
        if(!text.querySelector('small'))text.append(element('small','','已保存，可直接在问答中选择'));
      }
      const pencil = element('span', 'focus-row-arrow'); pencil.innerHTML = icon('arrow'); b.append(glyph, text, state, pencil); (['codex-local','deepseek-harness'].includes(profile.providerId)?agents:list).append(b);
    }
    const stamp=String(++agentDiscovery);agents.dataset.discovery=stamp;
    void loadAgents(agents,stamp).catch(()=>{});
    if (!list.childNodes.length) list.append(element('p', 'focus-empty', '尚未配置 API。'));
    const profile = settings.profiles?.[settings.globalProfileId];
    $('focus-default-model').querySelector('.focus-row-value').textContent = profile ? (profile.config?.model || profile.name) : '未配置';
    const sourceLabel = task => {
      const policy = settings.taskPolicies?.[task];
      if (!['global','profile'].includes(policy?.mode)) return '浏览器本机翻译';
      const id = policy.mode === 'profile' ? policy.profileId : settings.globalProfileId;
      const connection = settings.profiles?.[id];
      return root.SciLLM.taskModelForProfile(policy, connection, id) || connection?.config?.model || connection?.name || '未配置';
    };
    const values = ['full_text_translation','navigation_title_translation'].map(sourceLabel);
    $('translation-source').querySelector('.focus-row-value').textContent = values[0] === values[1] ? values[0] : '已按功能分别设置';
    updatePrivacyHint();
    updateProviderIdentity();
    compactEditors();
  }
  window.addEventListener('brevess:agent-configured',event=>{
    const id=event.detail?.client, client=root.SciLLM?.getAgentSetupClients?.().find(item=>item.id===id);
    const agents=$('focus-agent-connections');
    if(!agents || !client || client.modelAdapter || [...agents.querySelectorAll('strong')].some(n=>n.textContent===client.label))return;
    agents.append(agentRow(client,false,false));
    void showLastAgentTests().catch(()=>{});
  });
  // A target belongs to exactly one page. Old #focus links follow that owner too.
  const targets = [
    ['默认模型与功能分配', 'models', 'taskRoutingSettings', '任务 模型 token context reasoning route 功能设置'],
    ['外部 Agent', 'models', 'focus-agent-entry', '配对 clients agent MCP'],
    ['研究者身份', 'reading', 'readerPromptSettings', '研究领域 身份提示词 researcher'],
    ['期刊指标', 'reading', 'journalMetricsSettings', '影响因子 分区 引用数 被引 期刊 DOAJ APC Europe PMC JCR IF JIF journal impact factor quartile citations'],
    ['选区动作', 'reading', 'selectionLlmActionSettings', '选中 selection menu'],
    ['正文高亮引擎', 'reading', 'analysisBehaviorSettings', '离线 正则 自动分析 LLM'],
    ['正文与大纲翻译', 'voice', 'translation-source', '全文 整页 本机 浏览器 标题 导航 翻译 translation bilingual browser local navigation'],
    ['语音朗读', 'voice', 'ttsSettings', '语速 音色 kokoro tts speech'],
    ['问答快捷提示词', 'notes', 'articleChatPromptSettings', 'prompt 问题'],
    ['文献笔记模板', 'notes', 'literatureNoteTemplateSettings', 'template 字段'],
    ['PDF 解析与增强识别', 'figures', 'pdfMineruSettings', 'OCR MinerU token 扫描'],
    ['Panel 追问提示词', 'figures', 'panelFollowupSettings', '子图 figure follow-up'],
    ['网站阅读模块', 'reading-preferences', 'websiteReadingModules', '阅读排版 正文宽度 导入 网站 规则'],
    ['单篇论文适配', 'reading-preferences', 'publisherPageSettings', 'agent 网页修复 大纲 解图 出版社 publisher per-paper'],
    ['调整显示快捷指令', 'reading-preferences', 'displayPromptSettings', '滤镜 显示 页面布局 display prompt'],
    ['论文网址白名单', 'reading-preferences', 'literatureUrlSettings', '网站 域名 URL allowlist'],
    ['此前保存的滤镜', 'reading-preferences', 'legacyPageFilters', '旧版 legacy'],
    ['临时网页保留期限', 'data', 'webRetention', '管理与清理网页 自动清理 网页保留时间 天数 temporary page retention cleanup'],
    ['保存目录与加密备份', 'data', 'directorySyncSettings', '文件夹 授权 同步 folder backup'],
    ['浏览器数据备份与恢复', 'data', 'openDataTransfer', '导入 导出 浏览器 迁移 跨设备 restore transfer'],
    ['离线内容与高清原图', 'data', 'figureOriginalSettings', 'offline cache 快照 快照图片 图像缓存'],
    ['论文工作区与占用', 'data', 'articleWorkspaceOverview', '清理 缩略词 存储 管理'],
    ['正文发送许可', 'privacy', 'consentGranted', '同意 隐私 policy consent'],
    ['外发范围与用量上限', 'privacy', 'outboundPolicy', '每日 请求 token 限额 站点 语音 budget limit'],
    ['界面语言', 'overview', 'globalLanguage', 'English 中文 language'],
  ];
  function visit(page, target) {
    api.navigate(page);
    if (target) openSection($(target));
  }
  function openRequestedSection() {
    const requested = location.hash === '#pdf-mineru' ? 'pdfMineruSettings' :
      new URLSearchParams(location.hash.slice(1)).get('focus');
    if (!requested) return;
    const item = targets.find(([, , id]) => id === requested);
    if (item) {
      api.navigate(item[1], {updateHash: false, animate: false});
      openSection($(requested));
    }
  }
  function setupSearch(input, results) {
    const entries = [...sections.filter(x => x.id !== 'workbench').map(s => [s.label, s.id, null, s.keywords || '']), ...targets];
    const close = () => { results.hidden = true; input.setAttribute('aria-expanded', 'false'); };
    input.setAttribute('aria-expanded', 'false');
    input.addEventListener('input', () => {
      const query = input.value.trim().toLocaleLowerCase(); results.replaceChildren();
      if (!query) { close(); return; }
      const matches = entries.map(entry => {
        const [label, , , words] = entry, en = root.SciLLM?.translateInterfaceText?.(label, 'en') || '';
        const names = [label, en.toLocaleLowerCase()];
        const text = [...names, words.toLocaleLowerCase()].join(' ');
        const score = names.includes(query) ? 3 : names.some(name => name.includes(query)) ? 2 :
          query.split(/\s+/).every(term => text.includes(term)) ? 1 : 0;
        return {entry, score};
      }).filter(x => x.score).sort((a,b) => b.score - a.score);
      for (const {entry: [label, pageId, target]} of matches) {
        const result = button('', () => {
          input.value = ''; close(); visit(pageId, target);
          const node = target ? $(target) : $('settingsPageTitle');
          const focus = node?.matches('details') ? node.querySelector('summary') : node;
          if (focus && !focus.closest('dialog')) {
            if (focus.tabIndex < 0) focus.tabIndex = -1;
            focus.focus({preventScroll: true});
          }
        }, 'focus-search-result');
        result.append(element('strong', '', label));
        if (target) result.append(element('small', '', sectionById.get(pageId).label));
        results.append(result);
      }
      if (!matches.length) results.append(element('p', '', '没有找到相关设置'));
      results.hidden = false; input.setAttribute('aria-expanded', 'true');
    });
    function keys(event) {
      if (results.hidden || event.isComposing) return;
      const buttons = [...results.querySelectorAll('button')];
      const index = buttons.indexOf(document.activeElement);
      if (event.key === 'Escape') { event.preventDefault(); close(); input.focus(); }
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const position = index < 0 && event.key === 'ArrowUp' ? buttons.length - 1 :
          (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[position]?.focus();
      } else if (event.key === 'Enter' && event.target === input) { event.preventDefault(); buttons[0]?.click(); }
    }
    input.addEventListener('keydown', keys); results.addEventListener('keydown', keys);
    const inside = target => target === input || results.contains(target);
    document.addEventListener('focusin', e => { if (!inside(e.target)) close(); });
    document.addEventListener('pointerdown', e => { if (!inside(e.target)) close(); });
  }
  root.BrevessSettingsUI = { sections, mount, sync, syncAgentInventory, reveal, updateChrome, openRequestedSection };
})(globalThis);
