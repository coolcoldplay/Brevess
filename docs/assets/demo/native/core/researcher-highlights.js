(function attach(root, factory) {
  const api = factory(root.SciLLM || (root.SciLLM = {}));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function researcherHighlights(shared) {
  'use strict';
  // Each rule has an evidence question for the model and narrower, local phrase cues.
  // Phrases identify candidate passages. They never establish that an assumption was met.
  function category(id, name, english, family, definition, phrases, positive, negative) {
    return {id, name, english, family, definition, phrases, positive, negative,
      expressions: offlineRules[id], excludeExpressions: [...futureUse, ...(specificExclusions[id] || [])]};
  }
  // Bounded expressions complement the vocabulary with statements commonly used to
  // report evidence. Exclusions are editable per category in the same rule editor.
  const rx = String.raw;
  const offlineRules = {
    algorithm_design: [rx`\b(?:encoder|decoder) (?:uses|combines|consists of|attends to|mixes tokens|aggregates features|fuses features)\b`, rx`(?:编码器|解码器)(?:由|采用|通过|包含)`],
    benchmark_baseline: [rx`\b(?:outperform(?:s|ed)?|compared (?:with|against)) (?:the |a |our )?(?:baseline|state[- ]of[- ]the[- ]art)\b`, rx`(?:优于|超过|对比|相较于)(?:现有|所有|所选)?基线`],
    ablation: [
      rx`\b(?:removing|disabling|replacing|omitting|without) (?:[a-z0-9-]{1,20} ){0,4}(?:layer|module|component|residual path|attention head|head|block|connection) (?:[a-z-]{1,18} ){0,2}(?:reduced|decreased|increased|lowered|improved|hurt|affected|changed|had no|did not)\b`,
      rx`\bablation (?:stud(?:y|ies)|experiments?|results?) (?:[a-z-]{1,20} ){0,2}(?:show|showed|reveal|revealed|confirm|confirmed|indicate|indicated|demonstrate|demonstrated)\b`,
      rx`\bablation of (?:[a-z0-9-]{1,20} ){1,5}(?:reduced|increased|decreased|improved|lowered|had no effect on) (?:the )?(?:accuracy|performance|score|loss|error|recall|precision)\b`,
      rx`\bablation (?:study|experiment|analysis), (?:[a-z-]{1,18} ){0,2}(?:accuracy|performance|score|loss|error|recall|precision) (?:rose|fell|dropped|increased|decreased|remained)\b`,
      rx`(?:移除|去掉|禁用|去除|替换)(?:该|此|一个)?(?:层|模块|组件|注意力头)后[，, ]?(?:准确率|精度|性能|误差|得分|损失)(?:明显下降|显著下降|下降|升高|降低|上升|不变|没有变化|无显著变化)?|消融(?:实验|研究)(?:结果)?(?:表明|显示|证实)`
    ],
    resource_cost: [rx`\b(?:\d{1,8}(?:\.\d{1,4})?|one|two|three|four|five|six|seven|eight|nine|ten|twelve) ?(?:gpu[- ]hours?|tpu[- ]hours?|[gtp]?flops)\b`, rx`(?:训练耗时|推理延迟|显存占用|峰值内存)(?:为|仅为|达到|约为)?`],
    proof_claim: [rx`\b(?:theorem|proposition|lemma) [0-9]{1,4}\b`, rx`\b(?:holds?|exists?|converges?|is unique) under (?:the )?assumptions? [a-z0-9]\b`, rx`(?:定理|命题|引理) ?[0-9一二三四五六七八九十]{1,4}`],
    proof_step: [rx`\b(?:by induction on|by contradiction|provides a counterexample|(?:it follows from|applying|by) (?:lemma|theorem|proposition) \d{1,4})\b`, rx`(?:对.{1,8}作归纳|反设|由(?:引理|定理|命题)[^，。；！？\n]{0,8}可得|构成反例)`],
    identification: [rx`\b(?:two[- ]stage least squares|synthetic control|staggered adoption)\b`, rx`\bcomparing changes in [^,.;!?\n]{1,42} (?:with|to) changes in (?:untreated|unexposed|control|non[- ]treated)\b`, rx`(?:断点回归|合成控制法|分期实施的双重差分)`],
    identification_check: [rx`\b(?:pre[- ]treatment coefficients|joint test of pre[- ]trends|event[- ]study (?:estimates|coefficients))\b`, rx`(?:检验政策前趋势|检验处理前趋势|事前系数联合检验|虚假政策年份)`],
    instrument_calibration: [rx`\b(?:correct(?:ed|ion)? (?:for )?wavelength drift|detector nonlinearity|flat[- ]field correction)\b`, rx`(?:校正波长漂移|探测器非线性|平场校正|剔除饱和像素)`],
    observation_signal: [rx`\b(?:transit depths?|radial velocities|measured flux density)\b`, rx`(?:凌星深度|径向速度曲线|测得的通量密度)`],
    structural_comparison: [rx`\b(?:backbone (?:rmsd|deviation)|distance to the experimental structure|compared with crystal structures)\b`, rx`(?:主链均方根偏差|与晶体结构比较|预测结构与实测结构)`],
    clinical_endpoint: [
      rx`\b(?:primary|secondary) (?:endpoints?|outcomes?)(?: (?:was|were) (?:not )?(?:met|achieved|reached))?\b`,
      rx`\b(?:no (?:serious )?adverse (?:events?|reactions?)|serious adverse (?:events?|reactions?)|all[- ]cause mortality|time to first hospitalization)\b`,
      rx`(?:未发生|未观察到|未见|无)?(?:严重)?不良事件|全因死亡率|至首次住院时间|(?:主要|次要)(?:终点|结局)(?:未达到|达标|未达标)?`
    ],
    material_characterization: [rx`\b(?:diffraction peaks?|raman spectra|lattice spacing)\b`, rx`(?:衍射峰|拉曼光谱|晶格间距)`],
    field_sampling: [rx`\b(?:(?:transects?|sites?|plots?) (?:were|was) sampled|sampling interval)\b`, rx`(?:沿样带采样|各站点每月采样|采样间隔)`],
    engineering_tradeoff: [rx`\b(?:at the expense of|power[- ]latency trade[- ]?off|reduced latency but increased)\b`, rx`(?:以.{1,10}为代价|降低延迟但增加|能耗与延迟的权衡)`],
    measurement_construct: [rx`\b(?:cronbach['’]?s alpha|validated scale|factor loadings?)\b`, rx`(?:量表信度|因子载荷|克朗巴赫系数)`],
    qualitative_material: [rx`\b(?:coded (?:the )?(?:interview |focus group )?transcripts|thematic coding|participant observation)\b`, rx`(?:对访谈逐字稿编码|主题编码|参与式观察)`],
    policy_context: [rx`\b(?:pilot cities|policy (?:rollout|roll-out)|eligibility threshold|pilot (?:began|started|was launched) in (?:selected |designated )?(?:cities|provinces|districts|regions))\b`, rx`(?:试点城市|政策实施时点|政策适用门槛)`],
    legal_authority: [rx`\b(?:pursuant to (?:article|section)|under section) [0-9]{1,4}\b`, rx`\b(?:court|tribunal) (?:treated|regarded|recognized) [^,.;!?\n]{1,30} as binding\b`, rx`(?:依据|根据).{0,16}第[一二三四五六七八九十百千0-9]{1,8}条`],
    normative_argument: [rx`\b(?:the dissent (?:argues|reasoned|rejected|challenged)|on a purposive reading|the majority reasoned)\b`, rx`(?:从目的解释出发|少数意见认为|多数意见指出)`],
    source_provenance: [rx`\b(?:contemporaneous account|dated manuscript|archive catalogue|dated the (?:manuscript|letter|document|fragment) (?:from|by|using|to))\b`, rx`(?:同时代记载|手稿成书年代|档案馆藏号)`],
    textual_evidence: [rx`\b(?:variant reading|the passage reads|the narrator describes)\b`, rx`(?:此处异文|原文写道|叙述者在此)`],
    language_corpus: [rx`\b(?:annotated tokens|inter[- ]annotator agreement|aligned parallel corpus|annotators (?:independently )?(?:marked|annotated|coded) (?:clause|sentence|phrase|word|token) boundaries)\b`, rx`(?:已标注词元|标注者间一致性|对齐的平行语料)`],
    design_evaluation: [rx`\b(?:task completion rate|participants (?:tested|used|compared|evaluated) (?:the|both|each|two) prototypes?|time on task)\b`, rx`(?:任务完成率|参与者试用原型|任务用时)`],
    assumption_sensitivity: [rx`\b(?:varying the prior|alternative priors|sensitive to the choice of)\b`, rx`(?:改变先验|更换先验|对参数设定敏感)`],
    implementation_artifact: [rx`\b(?:compiler version|build environment|reproducible build)\b`, rx`(?:编译器版本|构建环境|可复现构建)`],
    learning_transfer: [rx`\b(?:delayed post[- ]?test|near transfer|far transfer)\b`, rx`(?:延迟后测|近迁移测验|远迁移测验)`]
  };
  const futureUse = [
    rx`\b(?:future work|future studies|we plan to|we intend to|we will|we did not (?:conduct|perform|test|run|use|assess))\b[^,;.!?。！？\n]{0,90}`,
    rx`(?:未来(?:工作|研究|将)|今后计划|计划开展|未实施|未进行|未开展)[^，；。！？\n]{0,45}`
  ];
  const specificExclusions = {
    ablation: [
      rx`\b(?:no|without|future|proposed|planned|absence of|lack of) (?:an? )?ablation\b`,
      rx`\bablation (?:studies|study|experiments?|results?) (?:would be useful|(?:is|are|was|were|has|have) (?:not|unavailable|planned))\b`,
      rx`(?:计划|拟开展|尚无|没有|未做)消融|消融(?:实验|研究)(?:仍待|尚未|未|有待|还未|计划)`
    ],
    identification_check: [rx`\b(?:assum(?:e|es|ing)|relies on) (?:a |the )?parallel[- ]trends?(?: assumption)?\b`, rx`(?:假设|依赖)平行趋势(?:假设|成立)?`],
    proof_claim: [rx`\b(?:see|as (?:shown|cited|stated) in|follows from|applying|by|proof of) (?:theorem|lemma|proposition) [0-9]{1,4}\b`, rx`(?:见|根据|由)(?:定理|引理|命题) ?[0-9一二三四五六七八九十]{1,4}`],
    clinical_endpoint: [
      rx`\b(?:primary|secondary) (?:endpoint|outcome)s? (?:(?:was|were|is|are|has|have) not (?:been )?(?:reported|specified|prespecified|defined|assessed|measured|recorded|provided|described)|remains? unspecified|was unspecified)\b`,
      rx`\b(?:no|without|did not (?:report|specify|assess|define)) (?:a )?(?:primary|secondary) (?:endpoint|outcome)s?\b`,
      rx`(?:未(?:报告|指定|评估)(?:主要|次要)(?:终点|结局)|(?:主要|次要)(?:终点|结局)(?:尚未|未)(?:报告|指定|评估))`
    ],
    material_characterization: [rx`\b(?:equipped with|has access to) (?:an? )?(?:electron microscop|x-ray diffraction)[^.!?]{0,16}`, rx`(?:实验室配有|实验室拥有)(?:电子显微镜|拉曼光谱仪)`],
    legal_authority: [rx`\b(?:draft|proposed) section [0-9]{1,4}\b`, rx`(?:草案|建议稿)第[一二三四五六七八九十百千0-9]{1,8}条`]
  };
  const categories = [
    category('algorithm_design', '算法与架构', 'Algorithm and architecture', 'design', '描述作者实际采用的算法步骤、表示、模块或信息流。', ['model architecture','encoder-decoder architecture','encoder and decoder stacks','self-attention mechanism','multi-head attention','算法流程','模型架构','自注意力机制'],
      'Our encoder mixes tokens with two successive attention layers.', 'Attention models have recently become popular.'),
    category('benchmark_baseline', '基准、指标与基线', 'Benchmarks and baselines', 'evidence', '指出评测任务、参照方法、评价指标或在同一条件下的比较。', ['baseline model','baseline methods','benchmark dataset','BLEU score','BLEU points','held-out test set','评测基准','基线模型','测试集成绩'],
      'The baseline obtained 28 BLEU on the same held-out test set.', 'The corpus has been used in earlier benchmarks.'),
    category('ablation', '消融与组件贡献', 'Ablation and component contribution', 'validation', '标出作者改变、移除或替换模型组件并比较结果的证据。', ['ablation results','消融结果'],
      'Removing the residual path reduced accuracy by four points.', 'A future ablation could test the effect of the residual path.'),
    category('resource_cost', '计算与资源开销', 'Computational cost', 'boundary', '交代运行时间、空间复杂度、硬件需求或资源比较的条件。', ['computational complexity','training costs','training time','memory footprint','time complexity','计算复杂度','训练成本','内存开销'],
      'Training required eight GPU-hours at a batch size of 32.', 'We used an efficient approach.'),
    category('proof_claim', '定理与成立条件', 'Theorems and assumptions', 'question', '提出明确的数学命题并说明所需假设、量词或范围。', ['the following theorem','under the assumptions of','necessary and sufficient condition','theorem states','定理表明','充要条件','在下列假设下'],
      'For every finite connected graph the minimizer exists under assumption A.', 'The next section contains theoretical results.'),
    category('proof_step', '证明、界与反例', 'Proofs, bounds and counterexamples', 'evidence', '用引理、构造、归约、上下界或反例支持或限制一个具体命题。', ['proof of theorem','proof by contradiction','we construct a counterexample','upper bound','lower bound','反证法','构造反例','证明如下'],
      'Applying the lemma to the restricted set gives the stated upper bound.', 'Several proofs are available in the literature.'),
    category('identification', '反事实与识别策略', 'Counterfactual and identification', 'design', '交代处理与对照如何构造反事实、估计对象和识别所依赖的设计。', ['difference-in-differences','difference-in-difference','difference in differences','differences-in-differences','quasi-natural experiment','instrumental variable','regression discontinuity','双重差分','工具变量','准自然实验'],
      'We estimate the policy effect by comparing changes in pilot cities with changes in untreated cities.', 'The policy was enacted in 2014.'),
    category('identification_check', '识别假设与检验', 'Identification checks', 'validation', '记录作者实施的平行趋势、安慰剂、前趋势或其他识别检验及其结果。', ['parallel trend','placebo test','pre-trend test','event-study estimates','平行趋势','安慰剂检验','事前趋势'],
      'The pre-policy coefficients were compared jointly to assess parallel trends.', 'Our specification relies on a parallel-trends assumption.'),
    category('instrument_calibration', '仪器标定与系统误差', 'Calibration and systematics', 'validation', '说明观测仪器、校准步骤或具体的系统误差如何影响测量。', ['wavelength calibration','flat field','instrumental systematics','systematic noise','saturated pixels','saturation effects','仪器标定','波长校准','系统噪声'],
      'We corrected wavelength drift using the reference exposure.', 'Several instrument modes can be used for this target.'),
    category('observation_signal', '观测信号与反演', 'Observables and inference', 'evidence', '标出测得的信号及其向物理量或模型参数转换时采用的假设。', ['transmission spectrum','transmission spectra','light curve fitting','posterior distribution','观测光谱','光变曲线','参数反演'],
      'The transit depths were fitted jointly to estimate the radius ratio.', 'A telescope can observe this system.'),
    category('structural_comparison', '预测与实验结构参照', 'Prediction and experimental structures', 'validation', '辨认预测结构与实验测定结构的具体比较，关注参照、误差和置信度。', ['experimental structures','experimentally determined structure','experimentally resolved structure','structural alignment','结构比对','实验测定的结构','预测与实验结构'],
      'The predicted domain agreed with the experimentally determined structure within two angstroms.', 'Accurate structures would support many applications.'),
    category('clinical_endpoint', '临床终点与不良事件', 'Endpoints and adverse events', 'evidence', '区分主要、次要与安全性终点，关注随访时点、分母和组间差异。', ['adverse events','intention-to-treat','不良事件','意向性分析'],
      'The primary endpoint was hospitalization within 30 days of randomization.', 'The study was designed to benefit patients.'),
    category('material_characterization', '组成、结构与表征', 'Structure and characterization', 'evidence', '用材料或样品表征将组成、结构与测得特性联系起来。', ['x-ray diffraction','electron microscopy','structure-property relationship','spectroscopic characterization','衍射图谱','结构表征','构效关系'],
      'The diffraction peaks identify the crystalline phase in the sample.', 'The laboratory has an X-ray instrument.'),
    category('field_sampling', '采样尺度与代表性', 'Sampling scale and coverage', 'design', '标出野外或观测数据的时间、空间采样与覆盖范围。', ['sampling sites','sampling locations','spatial resolution','temporal coverage','sampling effort','采样站点','空间分辨率','采样强度'],
      'Each site was sampled monthly across the wet and dry seasons.', 'The region contains many potential study sites.'),
    category('engineering_tradeoff', '设计约束与性能权衡', 'Design constraints and trade-offs', 'boundary', '明确性能、成本、可靠性、能效或工作条件之间的制约。', ['trade-off between','tradeoff between','operating conditions','energy efficiency','failure mode','工作条件','性能权衡','失效模式'],
      'Doubling the sampling frequency reduced latency but increased power use.', 'The device performed well.'),
    category('measurement_construct', '构念与测量工具', 'Constructs and instruments', 'design', '说明如何操作化抽象概念，量表、任务或评分如何测量构念。', ['construct validity','internal consistency','inter-rater reliability','manipulation check','构念效度','内部一致性','操纵检验','评分者信度'],
      'A six-item scale measured perceived autonomy with internal consistency of 0.82.', 'Autonomy is a central concept in this field.'),
    category('qualitative_material', '访谈、田野与编码', 'Fieldwork and coding', 'evidence', '区分原始访谈或观察材料、取样过程和研究者的编码或主题归纳。', ['semi-structured interviews','semistructured interviews','participant observation','thematic analysis','intercoder reliability','半结构化访谈','参与式观察','主题分析'],
      'Two researchers coded the interview transcripts and reconciled disagreements.', 'Interviews are common in this area of research.'),
    category('policy_context', '制度背景与政策实施', 'Institutions and implementation', 'context', '指出制度安排、实施对象、时间或层级，以及政策实际如何落地。', ['policy implementation','policy pilot','pilot cities','institutional setting','政策实施','试点城市','制度背景'],
      'The pilot began in designated cities one year before nationwide implementation.', 'The paper discusses public policies.'),
    category('legal_authority', '法源、判例与效力', 'Legal authorities and precedent', 'evidence', '识别支撑论证的条文、判例、法域及其效力层级。', ['binding precedent','the court held','statutory provision','under article','判例拘束力','法院认为','依照该条规定'],
      'The appellate court treated the earlier decision as binding within its jurisdiction.', 'The topic has attracted legal attention.'),
    category('normative_argument', '规范解释与反驳', 'Interpretation and objections', 'interpretation', '识别作者提出的解释路径、规范理由、反对意见及其回应。', ['statutory interpretation','dissenting opinion','one objection','a possible objection','法律解释','反对意见','规范性论证'],
      'The dissent rejected the textual interpretation because it left the exception without effect.', 'The chapter lists other published opinions.'),
    category('source_provenance', '史料、年代与来源批判', 'Provenance and chronology', 'validation', '记录史料出处、成文时间、版本、断代及作者对可靠性的判断。', ['archival records','primary sources','radiocarbon dating','manuscript tradition','档案记载','一手史料','放射性碳测年','史料来源'],
      'We dated the manuscript from a watermark independently attested in the archive.', 'Archives can preserve valuable sources.'),
    category('textual_evidence', '文本细读与诠释', 'Textual evidence and interpretation', 'evidence', '对应作者的解释与具体段落、措辞、版本、作品或反例。', ['close reading','textual variants','in this passage','a competing interpretation','文本细读','异文校勘','文本异读'],
      'The substitution of the plural pronoun in the later edition changes who speaks in this passage.', 'The work has been read by many critics.'),
    category('language_corpus', '语料与标注', 'Corpus and annotation', 'design', '记录语料来源、语种、标注单位、抽样及一致性。', ['corpus of','annotation scheme','inter-annotator agreement','native speakers','语料库','标注规范','标注者一致性'],
      'Two annotators independently marked clause boundaries in the bilingual corpus.', 'Corpus research is an active field.'),
    category('design_evaluation', '原型与使用者评价', 'Prototypes and user evaluation', 'validation', '记录原型如何迭代、任务如何布置以及使用者的反馈或可用性表现。', ['usability testing','prototype evaluation','think-aloud','design iteration','可用性测试','原型评估','设计迭代'],
      'Participants used both prototypes to complete the same task and reported different errors.', 'We intend to evaluate usability in future work.'),
    category('assumption_sensitivity', '模型假设与敏感性', 'Model assumptions and sensitivity', 'boundary', '记录模型成立的前提、参数依赖及改变假设后的影响。', ['sensitivity analysis','sensitivity analyses','model assumptions','parameter sensitivity','敏感性分析','模型假设','参数敏感性'],
      'Varying the prior width doubled the interval around the estimate.', 'The model requires several parameters.'),
    category('implementation_artifact', '实现、依赖与复现条件', 'Implementation and artifacts', 'design', '记录软件实现、运行环境、依赖、可复现产物或评测负载。', ['reference implementation','execution environment','software dependencies','reproducibility artifact','参考实现','软件依赖','运行环境'],
      'The reference implementation requires a fixed compiler version for deterministic output.', 'A software implementation is desirable.'),
    category('learning_transfer', '学习干预与迁移', 'Instruction and learning transfer', 'evidence', '区分教学干预的设计、执行、保持测验与新任务上的迁移。', ['instructional intervention','retention test','transfer task','implementation fidelity','教学干预','保持测验','迁移任务'],
      'Students completed an unfamiliar transfer task one week after the intervention.', 'The course covered several new learning topics.')
  ];
  const presets = {};
  function preset(role, name, ids) {
    presets[role] = {id: 'highlight_' + role, name, description: name + '的原文证据类别', categoryIds: ids.split(' ')};
  }
  preset('biomedical','生物医学机制','scientific_question driver_intervention mechanism_mediator design_control necessity_evidence rescue_evidence structural_comparison key_result limitation');
  preset('clinical','临床研究与终点','sample_population design_control clinical_endpoint effect_uncertainty statistical_robustness generalizability');
  preset('public_health','人群暴露与因果推断','sample_population field_sampling association_evidence confounding_reverse_causality effect_uncertainty generalizability');
  preset('biology','生物学功能证据','scientific_question driver_intervention method design_control key_result cross_system_validation limitation');
  preset('neuroscience','神经活动与行为证据','scientific_question measurement_validity driver_intervention causal_effect design_control key_result limitation');
  preset('computer_science','算法与评测','algorithm_design benchmark_baseline ablation resource_cost transparency_reproducibility limitation');
  preset('software','软件实现与系统评测','implementation_artifact algorithm_design benchmark_baseline resource_cost engineering_tradeoff replication_external_validation');
  preset('mathematics','命题与证明','proof_claim proof_step integrative_framework alternative_explanation limitation');
  preset('statistics','统计估计与推断','proof_claim assumption_sensitivity effect_uncertainty statistical_robustness benchmark_baseline proof_step');
  preset('physics','物理模型与测量','hypothesis observation_signal instrument_calibration assumption_sensitivity effect_uncertainty key_result');
  preset('astronomy','天文观测与标定','instrument_calibration observation_signal measurement_validity assumption_sensitivity effect_uncertainty alternative_explanation');
  preset('chemistry','化学表征与机理','material_characterization design_control mechanism_mediator measurement_validity key_result limitation');
  preset('materials','材料结构与性能','material_characterization engineering_tradeoff measurement_validity design_control key_result replication_external_validation');
  preset('earth','地球过程与时空证据','field_sampling source_provenance observation_signal instrument_calibration assumption_sensitivity effect_uncertainty');
  preset('ecology','生态过程与尺度','field_sampling association_evidence heterogeneity_source design_control assumption_sensitivity generalizability');
  preset('engineering','工程设计与性能','engineering_tradeoff design_control benchmark_baseline implementation_artifact measurement_validity limitation');
  preset('electrical','电路性能与信号','engineering_tradeoff instrument_calibration observation_signal benchmark_baseline resource_cost measurement_validity');
  preset('energy','能源系统与情景比较','engineering_tradeoff assumption_sensitivity policy_context comparison effect_uncertainty generalizability');
  preset('psychology','心理构念与实验','measurement_construct sample_population design_control effect_uncertainty replication_external_validation generalizability');
  preset('economics','因果识别与稳健性','policy_context identification identification_check effect_uncertainty statistical_robustness generalizability');
  preset('sociology','田野材料与解释','qualitative_material sample_population integrative_framework alternative_explanation generalizability');
  preset('politics','制度比较与政策评估','policy_context identification qualitative_material comparison causal_overreach generalizability');
  preset('education','教学干预与学习评价','learning_transfer measurement_construct sample_population design_control effect_uncertainty generalizability');
  preset('management','组织机制与决策','policy_context measurement_construct qualitative_material identification association_evidence generalizability');
  preset('law','法律依据与规范论证','legal_authority normative_argument conflicting_evidence alternative_explanation conclusion');
  preset('history','史料考证与历史解释','source_provenance textual_evidence conflicting_evidence alternative_explanation author_synthesis');
  preset('humanities','文本、概念与论证','textual_evidence normative_argument source_provenance integrative_framework alternative_explanation');
  preset('literature','文学细读与阐释','textual_evidence source_provenance alternative_explanation integrative_framework');
  preset('philosophy','哲学论证与反驳','normative_argument textual_evidence alternative_explanation integrative_framework');
  preset('linguistics','语料与语言模式','language_corpus measurement_construct qualitative_material comparison alternative_explanation generalizability');
  preset('design','设计取舍与用户证据','design_evaluation qualitative_material engineering_tradeoff measurement_construct generalizability');

  const templates = Object.values(presets);
  const byId = new Map(templates.map(mode => [mode.id, mode]));
  // Resolve existing scenarios by id for backwards compatibility. Researcher
  // identity is deliberately not an input to reading scenarios or categories.
  return {RESEARCHER_HIGHLIGHT_CATEGORIES: categories,
    researcherHighlightPreset: id => byId.get(id)};
});
