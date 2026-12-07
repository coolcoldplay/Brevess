(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function createResearcherCatalog() {
  'use strict';

  const fields = {
    question: ['研究问题与范围', '写明论文回答的问题、对象与作者界定的范围。'],
    evidence: ['主要结果与证据', '按原文的比较或推理组织结论，注明证据、条件和不确定性。'],
    limitations: ['局限与适用边界', '区分作者承认的局限和基于原文的推断，并说明它们影响哪个结论。'],
    innovations: ['贡献与既有工作', '给出相对于已有工作的具体贡献和原文支持的比较。']
  };
  const templates = [];
  function template(id, name, items) {
    templates.push({id, name, studyFamily: id, fields: items.map(item => {
      const [key, label, prompt] = typeof item === 'string' ? [item, ...fields[item]] : item;
      return {id: key, label, prompt, placeholder: '', multiline: true, required: false};
    })});
    return id;
  }
  const identities = [];
  function preset(id, label, group, prompt, templateId) {
    identities.push({id, label, group, prompt, templateId});
  }
  function discipline(id, label, group, prompt, name, items) {
    preset(id, label, group, prompt, template('field_' + id, name, ['question', ...items, 'evidence', 'limitations']));
  }

  preset('general', '通用／跨学科研究者', '', '请按论文所属学科解读，说明研究问题、论证方法、原文证据和适用边界。跨学科术语首次出现时解释其含义。', template('general_paper', '通用研究论文', [
    'question', ['approach', '材料、方法与论证', '按本文实际做法说明实验、观察、计算、证明或文本论证。'], 'evidence', 'innovations', 'limitations'
  ]));
  preset('biomedical', '基础生物医学', '生命与健康', '我研究生物医学机制。请区分模型、扰动、对照与读出，核对因果证据及从模型到人体的外推边界。', 'basic_research');
  preset('clinical', '临床医学', '生命与健康', '我研究临床证据。请关注入组人群、对照、终点、效应大小、安全性和随访，区分统计显著性与临床意义。', 'clinical_study');
  discipline('public_health', '公共卫生与流行病学', '生命与健康', '我关注人群健康。请检查抽样、暴露测量、混杂控制、效应估计及结论可推广的人群。', '人群与流行病学研究', [
    ['population', '人群、抽样与随访', '交代目标人群、纳排、抽样框和失访。'], ['exposure', '暴露、结局与测量', '区分测量方法、时点和误分。'], ['confounding', '混杂与效应估计', '写明调整变量、效应尺度、区间及敏感性。']
  ]);
  discipline('biology', '生命科学与遗传学', '生命与健康', '我研究生物系统与遗传变异。请关注研究尺度、遗传背景、对照、重复和功能验证。', '生命科学与遗传研究', [
    ['organism', '物种、材料与遗传背景', '列出实际研究对象、样本来源及遗传背景。'], ['contrast', '处理、对照与测量', '将干预或比较与测量的表型对应。'], ['validation', '机制假设与验证', '区分关联结果、机制猜想和直接验证。']
  ]);
  discipline('neuroscience', '神经科学', '生命与健康', '我关注神经活动、回路和行为之间的联系。请注明测量尺度、任务、操控、对照及因果解释的范围。', '神经科学研究', [
    ['neural_system', '研究系统与任务', '记录脑区、物种、人群和任务条件。'], ['recording', '记录、干预与对照', '区分神经记录和因果干预，说明空间和时间分辨率。'], ['behavior', '神经读出与行为', '明确神经信号与行为指标的对应证据。']
  ]);
  discipline('computer_science', '计算机科学与人工智能', '数理与计算', '我研究计算机科学与 AI。请关注问题定义、算法、数据划分、基线、评测指标、消融、复杂度和复现条件。', '计算机算法与评测', [
    ['algorithm', '算法、架构与假设', '说明输入输出、关键设计、计算假设与模型的区别。'], ['datasets', '数据集与划分', '说明语料或基准、训练验证测试划分及泄漏风险。'], ['benchmarks', '基线、指标与消融', '在同一数据与指标下比较基线，区分消融证据和整模提升。'], ['compute', '复杂度、算力与复现', '区分理论复杂度与实测资源、速度和复现条件。']
  ]);
  discipline('software', '软件工程、系统与网络', '数理与计算', '我研究软件与计算系统。请关注工作负载、系统设计、正确性、吞吐、时延、资源及有效性威胁。', '软件与系统评估', [
    ['system_design', '系统设计与实现', '描述目标、组件、接口与关键设计取舍。'], ['workloads', '工作负载与实验环境', '记录硬件、配置、数据与对照系统。'], ['performance', '正确性与性能', '报告吞吐、时延、资源和失效条件，区分模拟与实测。']
  ]);
  discipline('mathematics', '数学与理论研究', '数理与计算', '我研究数学理论。请保留定义、量词和假设，分清定理、引理、证明、猜想、反例及其适用范围。', '数学定理与证明', [
    ['definitions', '定义与假设', '列出关键符号、量词、对象与前提。'], ['theorems', '定理与命题', '逐项明确结论、适用条件以及是否已证明。'], ['proof', '证明思路与依赖', '概括关键引理、推理步骤及依赖。'], ['counterexamples', '例子、反例与推广', '标注例子能证明或否定的命题范围。']
  ]);
  discipline('statistics', '统计学与数据科学', '数理与计算', '我研究统计推断与数据分析。请说明目标量、模型假设、可识别性、估计误差及稳健性。', '统计推断与验证', [
    ['estimand', '目标量与数据生成机制', '说明参数、观察过程、缺失和抽样假设。'], ['estimator', '估计方法与识别条件', '说明估计量、识别假设或理论性质。'], ['uncertainty', '模拟、实证与不确定性', '区分模拟和真实样本的偏差、方差、覆盖率或预测表现。']
  ]);
  discipline('physics', '物理与光学', '自然科学', '我研究物理规律。请关注尺度、模型近似、边界条件、观测量及理论预言和测量的符合程度。', '物理模型与观测', [
    ['model', '物理模型与近似', '写明方程、假设、尺度及边界条件。'], ['apparatus', '实验装置或模拟', '描述装置或数值方法、控制参数与校准。'], ['observables', '可观测量与误差', '对照预言、实测数值、单位和误差。']
  ]);
  discipline('astronomy', '天文学与天体物理', '自然科学', '我研究天体与观测。请关注目标选择、仪器、波段、校准、系统误差以及模型简并。', '天文观测与建模', [
    ['targets', '天体目标与观测方案', '记录对象、时间范围、波段或模拟样本。'], ['calibration', '仪器、标定与数据处理', '说明仪器模式、校准、降噪与系统误差。'], ['inference', '模型拟合与参数约束', '列出模型、先验、观测约束及参数简并。']
  ]);
  discipline('chemistry', '化学与化工', '自然科学', '我研究化学与化工。请关注体系、条件、表征、对照、物料衡算与机理证据的强度。', '化学体系与表征', [
    ['system', '体系、变量与条件', '列出论文比较的体系与影响结果的条件。'], ['characterization', '表征与对照', '将分析方法和对照与能够支持的判断相连。'], ['mechanism', '性能及机理证据', '区分实测效能、机理解释与尚待验证的推断。']
  ]);
  discipline('materials', '材料科学', '自然科学', '我研究材料。请围绕组成、工艺、结构与性能的关系解释证据，关注测试条件、对照和稳定性。', '材料结构与性能', [
    ['composition', '材料组成与工艺', '描述组成、加工变量和比较对象。'], ['structure', '结构与表征', '对照宏观、微观和界面结构的测量证据。'], ['properties', '性能、稳定性与工况', '保持单位、负载、环境与基准一致。']
  ]);
  discipline('earth', '地球、海洋与气候科学', '自然科学', '我研究地球系统。请关注地点、时空尺度、代用指标、模型验证以及观测或情景的不确定性。', '地球系统与时空证据', [
    ['spacetime', '区域、尺度与年代', '明确地点、采样时段、空间与时间分辨率。'], ['proxies', '观测、代用指标与重建', '说明数据来源、校准与年代约束。'], ['scenarios', '模型、情景与归因', '区分观测、重建、模拟和情景推演。']
  ]);
  discipline('ecology', '生态、环境与农业', '自然科学', '我研究生态、环境与农业系统。请关注样地、尺度、采样、处理和环境背景，区分时空相关与因果证据。', '生态与田野研究', [
    ['sites', '样地、对象与环境', '记录生态系统、样地、物种和环境梯度。'], ['sampling', '采样、处理与重复', '描述实验或观测设计、空间重复及干扰因素。'], ['response', '响应变量与尺度', '说明生态或农艺指标和跨地点、跨年份的可比性。']
  ]);
  discipline('engineering', '机械、土木与工程设计', '工程技术', '我研究工程设计。请比较需求、约束、工况、原型与验证，区分仿真推演和实体测试。', '工程设计与验证', [
    ['requirements', '需求与设计约束', '记录设计目标、工况、标准或约束。'], ['engineering_prototype', '方案、原型与仿真', '说明关键设计取舍、边界条件和原型。'], ['verification', '试验与性能验证', '注明验证方法、基准、误差和失效模式。']
  ]);
  discipline('electrical', '电子、通信与控制', '工程技术', '我研究电子与控制系统。请关注信号链、建模假设、噪声、稳定性、能耗及实现条件。', '电路、信号与控制系统', [
    ['signals', '电路、信号与系统模型', '写明架构、输入、输出和系统假设。'], ['control', '算法与实现条件', '注明采样、反馈、噪声模型和实现平台。'], ['metrics', '性能、稳定性与能耗', '记录指标、工况、对照与误差。']
  ]);
  discipline('energy', '能源与可持续发展', '工程技术', '我研究能源和可持续性。请关注系统边界、基准情景、生命周期、效率、成本和敏感性。', '能源与系统评价', [
    ['boundary', '系统边界与功能单位', '写明评价对象、时间范围及功能单位。'], ['scenario', '技术路径与比较情景', '说明对比方案、能源结构和关键假设。'], ['tradeoffs', '效率、成本与环境影响', '逐项记录指标及参数敏感性。']
  ]);
  discipline('psychology', '心理与认知科学', '社会与行为科学', '我研究心理与认知。请关注构念、量表、任务、操控检验、效应量和重复性。', '行为实验与心理测量', [
    ['constructs', '构念、假设与测量', '明确构念、操作化、量表信效度或行为任务。'], ['participants', '被试、设计与操控', '写明抽样、条件、随机化及操控检验。'], ['effects', '效应量与重复性', '记录主要效应、区间及重复或预注册证据。']
  ]);
  discipline('economics', '经济与金融', '社会与行为科学', '我研究经济与金融。请区分理论机制和实证识别，核对反事实、内生性、稳健性及政策外推。', '经济机制与实证识别', [
    ['mechanism', '机制、模型与预测', '说明行为假设、均衡或可检验预测。'], ['identification', '数据、制度与识别策略', '阐明估计对象、反事实、制度背景和识别假设。'], ['robustness', '估计、稳健性与异质性', '记录量级、区间、安慰剂和分组结果。']
  ]);
  discipline('sociology', '社会学与人类学', '社会与行为科学', '我关注社会过程和田野证据。请说明概念、场域、抽样、材料分析、研究者位置及解释的可迁移性。', '社会研究与田野材料', [
    ['setting', '理论、场域与研究对象', '定位概念、研究场域与分析单位。'], ['materials', '访谈、观察或调查材料', '交代材料获取、抽样和研究者位置。'], ['analysis', '编码、比较与解释', '将主题、案例或模式与材料联系，并保留反例。']
  ]);
  discipline('politics', '政治学与公共政策', '社会与行为科学', '我研究制度与政策。请关注制度背景、行动者、实施机制、比较案例、政策效果与外部效度。', '制度比较与政策评估', [
    ['institutions', '制度、政策与行动者', '说明制度背景、干预和决策层级。'], ['cases', '案例、对照与识别', '交代案例选择、比较逻辑和识别条件。'], ['implementation', '政策效果与实施条件', '区分设计目标、实施过程和实际效果。']
  ]);
  discipline('education', '教育与学习科学', '社会与行为科学', '我研究教学与学习。请关注学习者、教学情境、干预忠实度、测评工具和迁移。', '教育干预与学习评价', [
    ['learners', '学习者与教学情境', '记录学段、样本、先备知识和教学环境。'], ['instruction', '教学方案与比较条件', '区分课程设计、实际实施及对照。'], ['assessment', '测评、保持与迁移', '说明评价工具、时间点和学习迁移证据。']
  ]);
  discipline('management', '管理、组织与信息系统', '社会与行为科学', '我研究组织和管理。请关注理论机制、分析层级、变量操作化、制度背景和决策适用条件。', '组织理论与管理证据', [
    ['framework', '组织理论与机制', '列出理论关系、假设与分析层级。'], ['sample', '组织样本与测量', '记录组织情境、样本设计和变量操作化。'], ['implications', '识别与管理启示', '区分实证关系和在特定组织中的应用。']
  ]);
  discipline('law', '法学', '人文与法学', '我研究法律论证。请区分法域、效力层级、条文、判例、解释方法、反对意见与规范性主张。', '法律问题与规范论证', [
    ['jurisdiction', '法域、争点与事实背景', '界定法域、时点、争点和适用情景。'], ['authorities', '法源、判例与效力', '区分规范、判例及学理，并标明效力。'], ['argument', '解释路径与反对意见', '重构作者的规范推理并记录竞争解释。']
  ]);
  discipline('history', '历史与考古', '人文与法学', '我研究历史与物质文化。请关注时空背景、史料来源、年代判定、材料偏差与竞争解释。', '史料与历史解释', [
    ['chronology', '时空背景与分期', '交代地点、年代、分期和分析尺度。'], ['sources', '史料、遗存与来源批判', '区分一手与二手材料，说明保存与选择偏差。'], ['interpretation', '史学争论与解释链', '将核心解释与材料联系并注明替代解释。']
  ]);
  discipline('humanities', '文学、哲学与艺术', '人文与法学', '我研究文本与思想。请关注作品、文本版本、概念、论题、细读证据、推理和反驳。', '文本、概念与论证', [
    ['corpus', '文本、作品与语境', '明确版本、语境、对象和文本范围。'], ['concepts', '概念、论题与方法', '界定术语、论点、批评或诠释路径。'], ['argument', '论证、反驳与例证', '重构理由与反对意见，保留文本或作品依据。']
  ]);
  discipline('literature', '文学研究', '人文与法学', '我研究文学。请保留作品和引文出处，分析叙述形式、修辞、版本与历史语境，并区分文本证据和批评者的阐释。', '文学细读与阐释', [
    ['texts', '作品、版本与语境', '记录作品、版本、时期和批评语境。'], ['close_reading', '细读与引文', '引用支撑阐释的段落并说明形式或修辞。'], ['interpretations', '解释与异读', '比较不同解释及其文本依据。']
  ]);
  discipline('philosophy', '哲学', '人文与法学', '我研究哲学。请界定关键概念，重构前提与结论，区分规范性与描述性主张，并核对反例、反驳与回应。', '哲学论证与反驳', [
    ['thesis', '论题与概念', '记录主张、定义和概念区分。'], ['argument', '前提与推理', '从前提到结论重构核心论证。'], ['objections', '反例、异议与回应', '区分作者回应和仍未解决的反驳。']
  ]);
  discipline('linguistics', '语言学与传播', '人文与法学', '我研究语言与传播。请关注语料、话语情境、标注、分析单位、理论预测及跨语言适用性。', '语料、话语与语言分析', [
    ['corpus', '语种、语料与场景', '说明语种、时期、媒介与语料来源。'], ['coding', '标注、分析单位与方法', '记录标注规范、变量、任务与一致性。'], ['patterns', '语言模式与竞争分析', '将实例、统计模式与理论预测联系。']
  ]);
  discipline('design', '设计、人机交互与建筑', '工程技术', '我研究设计与交互。请关注使用者、场景、设计取舍、原型、可用性评价与情境边界。', '设计与用户研究', [
    ['context', '使用者、需求与场景', '说明参与者、情境、需求及约束。'], ['iterations', '设计过程与原型', '记录方案形成、迭代与关键设计取舍。'], ['evaluation', '评价方法与使用证据', '区分设计意图、实际反馈、任务指标与适用范围。']
  ]);
  preset('custom', '自定义研究者身份', '', '', 'general_paper');

  template('cs_theory', '计算理论与算法证明', [
    'question', ['assumptions', '计算模型与假设', '交代计算模型、输入和假设。'], ['theorems', '定理与复杂度界', '写明量词、上界、下界及紧致性。'], ['proof', '证明策略与关键引理', '梳理证明依赖、构造或归约。'], ['examples', '实例与反例', '说明实例、反例和推广范围。'], 'limitations'
  ]);
  template('cs_dataset', '数据集与基准论文', [
    'question', ['datasets', '数据来源与许可', '说明采集来源、范围、许可及伦理边界。'], ['annotations', '标注、质量与划分', '核对标注、人际一致性、去重与划分。'], ['benchmarks', '评测任务、基线与指标', '给出使用基准的方法、测试集和比较条件。'], 'evidence', 'limitations'
  ]);
  template('research_review', '跨学科综述与证据综合', [
    'question', ['coverage', '材料范围与选择方法', '区分系统检索、范围综述和叙述性选择。'], ['synthesis', '主题、方法与证据综合', '组织证据类型、共同结论和分歧。'], ['gaps', '争议与研究空白', '说明分歧来源和未解决的问题。'], 'limitations'
  ]);

  const byId = new Map(identities.map(preset => [preset.id, preset]));
  function readerIdentity(id) { return byId.get(id) || byId.get('general'); }
  function cleaned(value, limit) { return typeof value === 'string' ? value.trim().slice(0, limit) : ''; }
  // Keep the order in which fields were chosen. The first field is the fallback for automatic choices.
  function researcherModes(value) {
    const input = Array.isArray(value?.modes) ? value.modes : [value?.mode];
    const ids = [...new Set(input.filter(id => byId.has(id)))];
    return ids.length ? ids : ['general'];
  }
  function researcherSelectionKey(value) { return researcherModes(value).slice().sort().join('+'); }
  function researcherAssignment(value) {
    const ids = researcherModes(value);
    return (ids.length === 1 ? value?.edits?.[ids[0]] : value?.combinations?.[researcherSelectionKey(value)]) || {};
  }
  function templateAssignment(raw) {
    const edit = {};
    const note = cleaned(raw?.templateId, 80), highlight = cleaned(raw?.highlightTemplateId, 80);
    if (/^[a-z][a-z0-9_]{0,79}$/.test(note)) edit.templateId = note;
    if (/^[a-z][a-z0-9_-]{0,79}$/.test(highlight)) edit.highlightTemplateId = highlight;
    return edit;
  }
  function validCombination(key) {
    const ids = key.split('+');
    return ids.length > 1 && ids.length <= identities.length && ids.every(id => byId.has(id)) &&
      researcherSelectionKey({modes:ids}) === key;
  }
  function researcherNoteIds(value) {
    const noteIds = new Set();
    for (const id of researcherModes(value)) {
      noteIds.add(readerIdentity(id).templateId);
      if (value?.edits?.[id]?.templateId) noteIds.add(value.edits[id].templateId);
      if (['clinical','biomedical','public_health'].includes(id)) {
        for (const note of ['clinical_study','case_report','systematic_review','narrative_review','methods_resource','guideline_consensus']) noteIds.add(note);
      } else {
        noteIds.add('research_review');
        if (id === 'computer_science') {noteIds.add('cs_dataset'); noteIds.add('cs_theory');}
      }
    }
    return noteIds;
  }
  function normalizeReaderPrompt(value = {}) {
    const context = cleaned(value?.context, 4000);
    const modes = researcherModes(value).filter(id => id !== 'custom' || context);
    const mode = modes[0] || 'general';
    const edits = {};
    for (const preset of identities) {
      const raw = value?.edits?.[preset.id];
      if (!raw || typeof raw !== 'object') continue;
      const prompt = cleaned(raw.prompt, 4000);
      const edit = templateAssignment(raw);
      if (preset.id !== 'custom' && prompt && prompt !== preset.prompt) edit.prompt = prompt;
      if (Object.keys(edit).length) edits[preset.id] = edit;
    }
    const combinations = {};
    for (const [key, raw] of Object.entries(value?.combinations || {}).slice(-64)) {
      if (!validCombination(key)) continue;
      const assignment = templateAssignment(raw);
      if (Object.keys(assignment).length) combinations[key] = assignment;
    }
    return {mode, context, ...(modes.length > 1 ? {modes} : {}),
      ...(Object.keys(combinations).length ? {combinations} : {}), ...(Object.keys(edits).length ? {edits} : {}),
      ...(value?.followIdentity === true ? {followIdentity: true} : {})};
  }
  function updateResearcherIdentity(previous, changes) {
    const base = normalizeReaderPrompt(previous);
    if (!changes || typeof changes !== 'object') return base;
    const edits = {...base.edits};
    for (const [id, edit] of Object.entries(changes.edits || {})) {
      if (byId.has(id)) edits[id] = edit ? {...edits[id], ...edit} : {};
    }
    const combinations = {...base.combinations};
    for (const [key, edit] of Object.entries(changes.combinations || {})) {
      if (validCombination(key)) {
        const next = {...combinations[key], ...edit};
        delete combinations[key];
        if (edit) combinations[key] = next;
      }
    }
    const selection = !Array.isArray(changes.modes) && changes.mode !== undefined ? {modes:[changes.mode]} : {};
    return normalizeReaderPrompt({...base, ...changes, ...selection, edits, combinations});
  }
  function readerPromptInstruction(value) {
    const profile = normalizeReaderPrompt(value);
    const prompt = researcherModes(profile).map(id => id === 'custom' ? profile.context :
      profile.edits?.[id]?.prompt || readerIdentity(id).prompt).join('\n');
    return 'Use the paper’s own discipline, terminology, methods and standards of evidence. ' +
      'Use the researcher identity only for emphasis relevant to the task. Preserve source facts, citation requirements, output language and schema. ' +
      'Apply the requested search scope and never add identity details to external search strings. Reader description: ' + JSON.stringify(prompt);
  }

  function suggestedResearcherTemplate(value, title = '', headings = [], templates = null) {
    const profile = normalizeReaderPrompt(value);
    const ids = researcherModes(profile);
    const assigned = researcherAssignment(profile).templateId;
    if (assigned && (!templates || templates.some(template => template.id === assigned))) return assigned;
    const available = id => !templates || templates.some(t => t.id === id);
    const medical = ids.some(id => ['clinical', 'biomedical', 'public_health'].includes(id));
    if (/\b(systematic review|meta[- ]analysis|scoping review)\b|系统综述|荟萃分析|范围综述/i.test(title)) {
      const review = medical ? 'systematic_review' : 'research_review';
      if (available(review)) return review;
    }
    if (/\b(a (narrative |critical |comprehensive )?review|a survey of|review of (?:the|current))\b|研究综述|进展综述/iu.test(title)) {
      const review = medical ? 'narrative_review' : 'research_review';
      if (available(review)) return review;
    }
    if (medical && /\bcase (report|series)\b|病例报告|病例系列/i.test(title)) { if (available('case_report')) return 'case_report'; }
    if (medical && /\b(randomi[sz]ed (?:controlled )?(?:clinical )?trial|clinical trial|cohort study)\b|随机对照试验|队列研究/i.test(title)) { if (available('clinical_study')) return 'clinical_study'; }
    if (ids.includes('computer_science')) {
      if (/\b(a (?:new |large[- ]scale )?(?:benchmark|dataset|corpus) (?:for|of)|benchmarking suite)\b|评测基准集|数据集构建/i.test(title)) { if (available('cs_dataset')) return 'cs_dataset'; }
      if (/\b(tight (?:lower |upper )?bounds?|hardness of|approximation guarantees?|a proof of)\b|复杂度下界|近似界证明/i.test(title) ||
          (headings.some(h => /^(proof (?:of|sketch)|证明|主要定理)/i.test(h)) && !headings.some(h => /benchmark|experiment|evaluation|实验|评测/i.test(h)))) { if (available('cs_theory')) return 'cs_theory'; }
    }
    return ids.map(id => readerIdentity(id).templateId).find(available) || templates?.[0]?.id || 'general_paper';
  }

  return { RESEARCHER_IDENTITIES: identities, RESEARCHER_NOTE_TEMPLATES: templates,
    readerIdentity, researcherModes, researcherSelectionKey, researcherAssignment, researcherNoteIds, normalizeReaderPrompt, updateResearcherIdentity, readerPromptInstruction, suggestedResearcherTemplate };
});
