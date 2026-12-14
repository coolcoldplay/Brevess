'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { projectFile } = require('../scripts/project-paths.cjs');
const { functionSource } = require('./helpers/r28-full07-source.js');
const { detectLiteratureNoteTemplate: detect } = require('../extension/core/note-template-detection.js');
const SciLLM = globalThis.SciLLM;
const templates = SciLLM.DEFAULT_LITERATURE_NOTE_TEMPLATES;
const popup = fs.readFileSync(projectFile('popup.js'), 'utf8');

// Exercise the actual collector, including repeated subject tags, instead of
// relying only on idealized objects constructed for the scoring function.
const collector = functionSource(fs.readFileSync(projectFile('content.js'), 'utf8'), 'literatureNotePageMetadata');
function pageMetadata(tags) {
  const elements = tags.map(([name,content]) => ({
    content, getAttribute: attr => attr === 'name' ? name : null
  }));
  const head = {
    querySelector: selector => elements.find(tag => selector.toLowerCase().includes('"' + tag.getAttribute('name').toLowerCase() + '"')),
    querySelectorAll: () => elements
  };
  return vm.runInNewContext('(' + collector + ')()', {
    document:{head}, activeSavedArticleDocument:()=>null, activeNativePdfStructure:()=>null,
    activeLibraryHtmlDocument:()=>null, pageMetadataPaperDoi:()=>''
  });
}
test('academic metadata retains distinct subjects and prefers the citation abstract', () => {
  const noteMetadata = pageMetadata([
    ['citation_title','Tracking change'], ['citation_journal_title','Interdisciplinary Studies'],
    ['dc.subject','Hydrology'], ['DC.Subject','Climate science'], ['citation_keywords','Hydrology, 降水；流域'],
    ['dc.description','This is a publisher summary. '.repeat(6)],
    ['citation_abstract','<p>We measured precipitation and runoff in ten catchments.</p>'],
    ['citation_reference','A clinical trial'], ['og:description','We report a case of disease.']
  ]);
  assert.deepEqual(Array.from(noteMetadata.keywords),['Hydrology','Climate science','降水','流域']);
  assert.equal(noteMetadata.abstract,'We measured precipitation and runoff in ten catchments.');
  assert.equal(detect({snapshot:{readingContentType:'web',noteMetadata}}),'field_earth');
});
test('conference and topic are available without a journal, but ordinary page SEO is ignored', () => {
  const noteMetadata = pageMetadata([['citation_title','Comparing representations'],['citation_conference_title','Computational Linguistics']]);
  assert.equal(noteMetadata.conference,'Computational Linguistics');
  const page = pageMetadata([['keywords','Differential equations'],['dc.subject','Psychology'],['dc.description','This review summarises medical evidence. '.repeat(9)]]);
  assert.equal(page.abstract,undefined);
  assert.equal(page.keywords,undefined);
  assert.equal(detect({snapshot:{noteMetadata:page,readingContentType:'web'}}),'general_web');
});
test('metadata input has independent bounds on count, term length, total text and abstract', () => {
  const page = pageMetadata([['citation_title','Sample'],['citation_abstract','A'.repeat(4000)],
    ['dc.subject','B'.repeat(350)], ...Array.from({length:90},(_,i)=>['dc.subject',i+'Z'.repeat(70)])]);
  assert.equal(page.abstract.length,3000);
  assert.ok(page.keywords.length>1 && page.keywords.length<=24);
  assert.ok(page.keywords.every(v=>v.length<=110));
  assert.ok(page.keywords.join('').length<=1200);
});

test('publisher navigation tabs do not terminate the abstract, real references still do', () => {
  const noteMetadata = {journal:'综合研究学刊',title:'考察与思考'};
  const overview = '本文综述了近年来该领域的理论工作和主要发现。'.repeat(5);
  const tabs = ['首页','摘要','图/表','访问统计','PDF预览','参考文献','相似文献','引证文献','附件'];
  const choose = paragraphs => detect({snapshot:{noteMetadata,paragraphs}});
  assert.equal(choose([...tabs,overview,'参考文献','We report a case of a patient with a disease.']),'research_review');
  assert.equal(choose(['摘要','该文考察几个问题。','参考文献',overview]),'general_paper');
  assert.equal(choose([...tabs,'[1] '+overview]),'general_paper');
});

test('PDF editorial columns before the main heading preserve publication type and do not change source text', () => {
  const title = 'Perspectives on the aging brain and neurological disease';
  const choose = text => {
    const row = Object.freeze({text});
    return detect({snapshot:{publisherFamily:'pdf-workspace',title,paragraphs:[row]}});
  };
  const credits = 'Edited by: A. Editor Reviewed by: B. Editor ' + 'University of Example, '.repeat(35);
  const citation = 'OPEN ACCESS Citation: C. Writer (2024). PLoS Biol 22. https://doi.org/10.1371/ journal.pbio.9876543 ' +
    'Publisher licensing and copyright information. '.repeat(21);
  const review = 'REVIEW published: 24 May 2024 doi: 10.3389/fnagi.2024.123456 ' + title;
  assert.equal(choose(credits + review), 'narrative_review');
  assert.equal(choose('OPEN ACCESS ' + credits + 'TYPE Review PUBLISHED 24 May 2024 DOI 10.3389/fnagi.2024.123456 ' + title), 'narrative_review');
  assert.equal(choose(citation + 'PRIMER ' + title), 'narrative_review');
  assert.equal(choose('PLOS ONE ' + citation + 'GUIDELINES AND GUIDANCE ' + title), 'guideline_consensus');
});

test('PDF article types in references, prior work or body text do not replace the current heading', () => {
  const snapshot = {publisherFamily:'pdf-workspace',title:'Changes in seasonal observations'};
  const cite = 'OPEN ACCESS Citation: A. Writer. https://doi.org/10.1371/journal.pone.1234567 ';
  for (const text of [
    'Edited by: A. Editor References REVIEW published: 24 May 2024 doi: 10.3389/fnagi.2024.123456',
    cite + 'Abstract A comparison of published results. PRIMER Annual data.',
    cite + 'RESEARCH ARTICLE Changes in seasonal observations. Introduction PRIMER Annual data.',
    'The introduction includes a previously published PRIMER on annual data.'
  ]) assert.equal(detect({snapshot:{...snapshot,paragraphs:[text]}}), 'general_paper');
});

test('a PDF field tie can use a title cue corroborated by a specific abstract term', () => {
  const abstract = 'Abstract We compared repeated measurements. '.repeat(7) +
    'Changes in neural activity in the brain were accompanied by changes in protein expression and cell signaling.';
  const suggest = title => detect({snapshot:{readingContentType:'pdf',title,paragraphs:[abstract]}});
  assert.equal(suggest('Seasonal changes in the brain'), 'field_neuroscience');
  assert.equal(suggest('Seasonal changes'), 'general_paper');
});

const papers = [
  ['field_electrical',{readingContentType:'pdf',title:'开环电机调速控制设计'}],
  ['field_software',{readingContentType:'pdf',title:'基于 Java 的实时监测平台设计',paragraphs:['摘要 使用关系数据库管理采集数据。']}],
  ['field_management',{readingContentType:'pdf',title:'Operational resilience and firm performance'}],
  ['field_economics',{readingContentType:'pdf',title:'Pricing in commercial markets',paragraphs:['Abstract We model a dynamic market with variable prices.']}],
  ['field_philosophy',{readingContentType:'pdf',title:'A thought experiment on identity',paragraphs:['ESSAY A thought experiment on identity Abstract We discuss the evidence.']}],
  ['field_neuroscience',{readingContentType:'pdf',title:'Tracing the human brain',paragraphs:['Abstract We recorded signals from the auditory cortex.']}],
  ['clinical_study',{readingContentType:'pdf',title:'Assessment of biomarkers in multiple sclerosis',paragraphs:['Abstract Patients and healthy controls were enrolled at two sites.']}],
  ['clinical_study',{readingContentType:'pdf',title:'术前血清检测在结节良恶性鉴别中的意义',paragraphs:['摘要 对就诊者进行组织病理诊断。']}],
  ['general_paper',{readingContentType:'pdf',title:'Exploring new markets',paragraphs:['Abstract We consider recent innovations. References 1. Pricing in commercial markets.']}],
  ['guideline_consensus',{url:'https://www.nature.com/articles/s41596-020-00123-4',noteMetadata:{articleType:'Consensus Statement',title:'Minimum information for reporting change'}}],
  ['methods_resource',{readingContentType:'pdf',title:'document',paragraphs:['METHODS AND RESOURCES Comparative assessment of dynamic systems']}],
  ['methods_resource',{noteMetadata:{articleType:'Methods and Resources',title:'Linking evolution and time'}}],
  ['field_neuroscience',{readingContentType:'pdf',title:'article.pdf',nodes:[{title:'Developmental changes in neocortex'}],paragraphs:['TYPE Original Research PUBLISHED 18 June 2023 DOI 10.3389/fcell.2023.12345 Developmental changes in OPEN ACCESS EDITED BY A. B.']}],
  ['general_paper',{readingContentType:'pdf',title:'article.pdf',nodes:[{title:'A systematic review of clinical trials'}],paragraphs:['Developmental changes in time allocation']}],
  ['basic_research',{readingContentType:'pdf',title:'pbio_3456798 1..8',paragraphs:['RESEARCH ARTICLE A kinase regulates cellular growth Abstract Our study used cell lines and measured phosphorylation.']}],
  ['basic_research',{title:'某化合物通过受体通路改善肾损伤的作用机制',abstract:'使用大鼠分组评价组织和蛋白表达。'}],
  ['field_neuroscience',{title:'Microglia regulate neuronal activity in the brain',abstract:'We investigated a receptor in mice.'}],
  ['field_biology',{title:'植物抗性基因家族的全基因组鉴定及功能研究'}],
  ['field_energy',{title:'不同电解池结构对制氢效率的影响'}],
  ['field_public_health',{title:'中老年居民腰围与心血管疾病的关联性研究'}],
  ['clinical_study',{title:'危重症患者住院期间的死亡风险分析',abstract:'本研究为回顾性病例对照研究。'}],
  ['systematic_review',{title:'糖尿病研究现状',abstract:'根据 PRISMA 指南，系统筛选了相关报告，最终纳入14项研究。'}],
  ['research_review',{title:'基于文献计量学的中药研究趋势分析'}],
  ['field_engineering',{title:'复杂地层中隧道施工与地基沉降分析'}],
  ['field_politics',{title:'城市垃圾分类政策文本分析'}],
  ['field_psychology',{url:'https://doi.org/10.3389/fpsyg.2024.12345',readingContentType:'web',title:'Better together'}],
  ['field_neuroscience',{url:'https://www.frontiersin.org/journals/neuroscience/articles/10.3389/fnins.2023.12345/full',title:'Timing and change'}],
  ['general_web',{url:'https://example.net/blog/?source=10.3389/fneur.2025.1234',title:'Better together',readingContentType:'web'}],
  ['general_paper',{title:'The unexpected',readingContentType:'pdf',paragraphs:['Abstract The previous study (doi:10.3389/feduc.2020.1234) is inconsistent.']}],
  ['field_neuroscience',{readingContentType:'pdf',title:'article.pdf',paragraphs:['TYPE Original Research PUBLISHED 11 May 2023 DOI 10.3389/fnins.2023.12345 Measuring response time in adults']}],
  ['methods_resource',{readingContentType:'pdf',title:'article.pdf',paragraphs:['TYPE Methods PUBLISHED 01 May 2021 DOI 10.3389/fpsyg.2021.2345 Measuring attention']}],
  ['guideline_consensus',{noteMetadata:{articleType:'Guidelines and Guidance',title:'Reporting secondary endpoints'}}],
  ['methods_resource',{noteMetadata:{articleType:'Methods',title:'Estimating heritability from genetic data'}}],
  ['field_public_health',{title:'Lifestyle and mortality in adults with heart disease',abstract:'We report cohort data for 240 participants.'}],
  ['clinical_study',{title:'Pilot study of magnetic resonance imaging after surgery',abstract:'Patients underwent repeated tests.'}],
  ['field_psychology',{title:'中学生焦虑情绪与健康行为调查',abstract:'我们对社区人群进行调查。'}],
  ['field_earth',{title:'喀斯特地区的地质调查与遥感估算'}],
  ['field_chemistry',{title:'一种天然产物的化学成分与结构鉴定'}],
  ['field_electrical',{title:'Distributed model predictive control for networked actuators'}],
  ['field_education',{title:'《实验心理学》教学改革与评价',noteMetadata:{doi:'10.12677/ap.2025.1284'}}],
  ['field_computer_science',{title:'神经网络关系抽取',abstract:'我们构建训练数据集，使用神经网络抽取关系。'}],
  ['cs_dataset',{title:'“汉语口语语料库 ” 的构建与评估'}],
  ['field_linguistics',{title:'Word order and prosody',noteMetadata:{conference:'Computational Linguistics'}}],
  ['field_software',{title:'编译器优化与代码大小优化的强化学习方法',noteMetadata:{journal:'软件学报'}}],
  ['research_review',{title:'城乡环境可持续性的文献计量学分析'}],
  ['cs_dataset',{noteMetadata:{articleType:'Data Descriptor',title:'Measurements of participant responses'}}],
  ['cs_dataset',{title:'An annotated image dataset for detection of dental disease'}],
  ['field_computer_science',{title:'智能语音识别模型',abstract:'我们构建了一个数据集，本文提出新模型，在测试集上性能显著提高。'}],
  ['field_computer_science',{title:'基于注意力机制的说话人特征提取',noteMetadata:{keywords:['言语特征','神经网络']}}],
  ['field_computer_science',{title:'基于语义特征的聊天机器人检测方法'}],
  ['field_computer_science',{title:'A method for stochastic optimization',abstract:'An adaptive gradient algorithm for learning.'}],
  ['field_computer_science',{url:'https://aclanthology.org/example/',title:'Latent representations',noteMetadata:{conference:'Association for Computational Linguistics'},paragraphs:[
    {sectionTitle:'Abstract',text:'We propose a neural model for text classification that outperforms the baseline on all five tasks.'},
    {sectionTitle:'Abstract',text:'Other references. Proceedings of the Conference on Linguistics. A systematic review of clinical outcomes.'}
  ]}],
  ['field_software',{title:'面向企业的地质大数据平台建设'}],
  ['field_software',{title:'Improving repository search using graph embeddings'}],
  ['field_education',{title:'认知心理学的教学改革与课堂实践'}],
  ['field_energy',{title:'Thermal management of grid-scale battery energy storage'}],
  ['field_biology',{title:'Lineages of parasites',abstract:'We studied their evolution through genome comparisons.'}],
  ['field_earth',{title:'Spatiotemporal distribution of settlements',noteMetadata:{keywords:['spatial analysis']}}],
  ['field_astronomy',{title:'Magnetism during a solar flare',noteMetadata:{journal:'Astronomy & Astrophysics',keywords:['Solar physics']}}],
  ['field_linguistics',{title:'句法结构与语法变异',noteMetadata:{conference:'Conference on Computational Linguistics'}}],
  ['research_review',{title:'环境治理理论变迁',noteMetadata:{abstract:'本文系统梳理相关文献并以理论演变为主线，探讨研究现状。'},paragraphs:[{sectionTitle:'Abstract',text:'EndNote BibTex {{article.title}}'}]}],
  ['general_web',{url:'https://example.org/news/story',readingContentType:'web',title:'New scientific results',noteMetadata:{keywords:['Neuroscience'],abstract:'This review presents advances in neurology.'}}],
  ['general_web',{readingContentType:'web',title:'公开讲座：临床试验设计',noteMetadata:{keywords:['临床研究']}}],
  ['field_computer_science',{publisherFamily:'pdf-workspace',title:'doc-aabbccdd',paragraphs:['Dynamic embeddings arXiv:2301.12345 v2 [cs.NE]']}],
  ['field_software',{publisherFamily:'pdf-workspace',title:'doc-aabbccdd',paragraphs:['Index maintenance arXiv:2203.01234 [cs.DB]']}],
  ['general_paper',{publisherFamily:'pdf-workspace',title:'A new perspective',paragraphs:['An argument. 5 References [1] arXiv:2203.01234v1 [cs.DB]']}],
  ['research_review',{publisherFamily:'pdf-workspace',title:'doc-bbccddee',paragraphs:['Pattern Recognition: An Overview Technical Report 123 (62 pages, 500 references) Abstract We survey machine learning and computer vision.']}],
  ['case_report',{publisherFamily:'pdf-workspace',title:'doc-aabbccdd',paragraphs:['Unusual findings (2 pages, 16 references) Abstract We present a case report of a patient admitted with fever.']}],
  ['field_astronomy',{publisherFamily:'pdf-workspace',title:'Untitled',paragraphs:['Observing transients Abstract Four nights of data. KEYWORDS solar physics, solar flares I. I NTRODUCTION']}],
  ['field_statistics',{publisherFamily:'pdf-workspace',title:'document',paragraphs:['数学方法 摘要 讨论不同样本。关键词：数理统计；非参数估计。引言 后文内容。']}]
];
papers.forEach(([expected,snapshot],i)=>test('publication evidence '+(i+1)+' → '+expected,()=>{
  assert.equal(detect({snapshot}),expected,JSON.stringify(snapshot));
}));

const cases = [
  ['brain_tumor_immunity', {title:'Lymphatic drainage and T cell immunity in murine glioblastoma',abstract:'We compared immune endpoints in mice.'}],
  ['field_physics', {publisherFamily:'pdf-workspace',title:'doc-12345abcdef',paragraphs:['高高功功率率太太赫赫茲茲波波源源 物理研究']}],
  ['field_psychology', {title:'青少年抑郁心理与健康行为的关系'}],
  ['field_management', {title:'企业员工组织承诺与工作绩效的关系',abstract:'考察自我效能的中介作用。'}],
  ['field_computer_science', {title:'多语言事件要素抽取',abstract:'我们使用语料库进行评估。'}],
  ['cs_dataset', {title:'汉语树库的自动构建与评估'}],
  ['field_linguistics', {title:'机器翻译中的语用识别和译文分析'}],
  ['field_physics', {title:'Quantum error correction for spin qubits',noteMetadata:{journal:'Nature Electronics'}}],
  ['case_report', {title:'A case series and recommendations for treatment of severe complications in patients'}],
  ['guideline_consensus', {title:'Practical guideline for pediatric diabetes management'}],
  ['field_computer_science', {publisherFamily:'pdf-workspace',title:'doc-c3b857ba736',paragraphs:['端端端到到到端端端语语语音音音翻翻翻译译译 1,2 某大学语言学系 摘要 本文研究跨模态语音翻译。']}],
  ['field_computer_science', {title:'Generative adversarial networks',abstract:'We study probability distributions using deep neural networks.'}],
  ['field_software', {title:'中文语料库检索引擎的设计与实现'}],
  ['field_psychology', {title:'眼动追踪与认知负荷的关系'}],
  ['field_earth', {readingContentType:'web',title:'城市土地利用的空间分异',paragraphs:['摘要：本文分析城市土地利用。','关键词：城市空间']}],
  ['field_law', {title:'著作权侵权责任与司法实践'}],
  ['cs_dataset', {title:'多模态问答数据集',abstract:'本文构建一个多模态评测数据集。'}],
  ['cs_dataset', {title:'SampleCorpus: A multilingual dataset for machine translation'}],
  ['field_computer_science', {title:'利用问答数据集进行文本分类'}],
  ['research_review', {title:'语言学研究的回顾与展望'}],
  ['research_review', {title:'Deep neural networks: an overview'}],
  ['case_report', {title:'报告1例罕见病并文献复习'}],
  ['clinical_study', {title:'术后恢复时间分析',abstract:'选取两家医院的120例患者，记录术后恢复时间。'}],
  ['general_web', {readingContentType:'web',title:'讲座通知：队列研究和荟萃分析',paragraphs:['研究生培训课程']}],
  ['methods_resource', {title:'Protocol for updating multiple systematic reviews'}],
  ['methods_resource', {title:'Effect of exercise: protocol for a pilot randomized trial'}],
  ['methods_resource', {publisherFamily:'pdf-workspace', title:'Efficacy of rehabilitation in patients', paragraphs:['PLOS ONE STUDY PROTOCOL Efficacy of rehabilitation in patients. Abstract Patients were randomly assigned.']}],
  ['case_report', {abstract:'A 52-year-old woman was admitted with unexplained fever.'}],
  ['case_report', {abstract:'We describe three cases of a rare disease.'}],
  ['clinical_study', {title:'A cohort study in adult patients', abstract:'A 32-year-old man was admitted and entered the trial.'}],
  ['clinical_study', {title:'Outpatient outcomes under standard of care', abstract:'Patients were randomized in an interventional trial.'}],
  ['guideline_consensus', {title:'Expert recommendations regarding treatment of patients with chronic pain'}],
  ['field_politics', {title:'Influence of public opinion on voter turnout',abstract:'In a randomized controlled trial, participants were randomly allocated to groups.'}],
  ['field_design', {title:'Interaction design for remote patient care', abstract:'We interviewed 18 patients about usability.'}],
  ['field_computer_science', {title:'双编码器在中文分词中的应用'}],
  ['field_linguistics', {title:'机器翻译中的英汉语序与句法结构'}],
  ['field_energy', {title:'Planning offshore wind farms'}],
  ['field_earth', {title:'A dry decade',noteMetadata:{journal:'Geophysical Research Letters'}}],
  ['field_astronomy', {publisherFamily:'pdf-workspace',title:'Astrophysical neutrinos from blazars',paragraphs:['arXiv:2312.01234v1 [astro-ph.HE]']}],
  ['research_review', {title:'Machine learning and reasoning: A framework and survey'}],
  ['general_web', {url:'https://news.example.org/story',title:'New plans for evidence synthesis',paragraphs:['This is a protocol for a systematic review.']}],
  ['field_software', {title: 'Large language models for unit test generation', abstract: 'We evaluate generated code against repositories.'}],
  ['field_public_health', {title: 'Excess mortality during climate change', abstract: 'We estimate the population burden across regions.'}],
  ['field_education', {title: 'Teaching reading comprehension in classrooms: a randomized controlled trial', abstract: 'The curriculum was provided to students in secondary education.'}],
  ['clinical_study', {title: 'Teaching patients to manage diabetes: a randomized controlled trial'}],
  ['methods_resource', {title: 'Prediction of protein structures using neural networks'}],
  ['field_neuroscience', {title: 'Neurovascular responses to neuromodulation in mice', abstract: 'We measured the effect of treatment on cortical neurons.'}],
  ['field_literature', {title: 'The poetry of sound and the aesthetics of drama', abstract: 'Poetry and narrative shape the performance.', noteMetadata: {journal: 'Open Library of Humanities'}}],
  ['methods_resource', {title: 'A faster way to visualize cells', abstract: 'Here, we develop an imaging tool named Example.'}],
  ['methods_resource', {title: 'High-resolution tissue maps', abstract: 'We introduce Example, a new technique for spatial imaging.'}],
  ['methods_resource', {title: 'Patient outcomes after discharge', abstract: 'This is a protocol for a Cochrane systematic review of clinical trials.'}],
  ['methods_resource', {url: 'https://www.protocols.io/view/article-name-ab123/v2'}],
  ['methods_resource', {url: 'https://bio-protocol.org/en/bpdetail?id=9876&type=0'}],
  ['methods_resource', {url: 'https://link.springer.com/protocol/10.1007/abc'}],
  ['methods_resource', {url: 'https://www.nature.com/articles/s41596-025-12345-1.pdf'}],
  ['methods_resource', {url: 'https://www.cell.com/star-protocols/fulltext/S1111-1111(25)00001-2'}],
  ['methods_resource', {url: 'https://www.jove.com/t/12345/title'}],
  ['methods_resource', {noteMetadata: {doi: 'https://doi.org/10.1016/j.xpro.2025.001'}}],
  ['methods_resource', {title: 'Protocol for a systematic review and meta-analysis of randomized trials'}],
  ['methods_resource', {title: '干预效果的系统综述研究方案'}],
  ['methods_resource', {title: 'Study protocol for a randomized clinical trial'}],
  ['methods_resource', {title: 'A new method for automatic image scoring'}],
  ['methods_resource', {nodes: [{title: 'Before you begin', children: [{title: 'Step-by-step method details'}]}]}],
  ['methods_resource', {sections: ['Study design','Trial registration'], abstract: 'We will recruit 200 patients.'}],
  ['clinical_study', {url: 'https://clinicaltrials.gov/study/NCT00000000?query=systematic+review'}],
  ['clinical_study', {title: 'Recovery after surgery: a randomised controlled trial'}],
  ['clinical_study', {title: '外科手术后的远期生存：一项回顾性队列研究'}],
  ['clinical_study', {title: 'Adherence to clinical practice guidelines in patients: a cohort study'}],
  ['clinical_study', {title: 'External validation of a mortality prediction model in hospital patients'}],
  ['clinical_study', {title:'Clinical utility of a risk prediction model for cancer survival'}],
  ['general_paper', {title:'External validation of a weather prediction model'}],
  ['clinical_study', {paragraphs: [{sectionKind:'abstract',text:'We randomly assigned 54 patients to two groups.'}]}],
  ['clinical_study', {abstract:'In this randomized controlled trial, we assessed safety.'}],
  ['clinical_study', {abstract:'本研究为一项回顾性队列研究，纳入了两家医院的患者。'}],
  ['case_report', {noteMetadata:{articleType:'Case Reports'}, title:'A rare cause of pain'}],
  ['case_report', {title:'A case report and literature review'}],
  ['case_report', {title:'罕见病一例报告及文献复习'}],
  ['case_report', {abstract:'We report a rare case of pain in an adult.'}],
  ['case_report', {nodes:[{title:'2. Case presentation'}],paragraphs:[{text:'A 51-year-old patient presented with pain.'}]}],
  ['case_report', {url:'file:///papers/case_report.PDF#page=3'}],
  ['case_report', {publisherFamily:'pdf-workspace',title:'case_report.pdf',url:'file:///tmp/001.pdf'}],
  ['guideline_consensus', {url:'https://www.nice.org.uk/guidance/ng123'}],
  ['guideline_consensus', {title:'Clinical practice guidelines for management of pain'}],
  ['guideline_consensus', {title:'儿童哮喘诊疗专家共识（2025 版）'}],
  ['guideline_consensus', {nodes:[{title:'推荐意见'}],abstract:'专家组建议关注不同人群的风险。'}],
  ['systematic_review', {title:'A systematic review of case reports and case series'}],
  ['systematic_review', {title:'A system-\natic review and meta‐analysis of clinical trials'}],
  ['systematic_review', {title:'临床研究证据的Ｍｅｔａ分析'}],
  ['systematic_review', {url:'file:///papers/%E7%B3%BB%E7%BB%9F%E8%AF%84%E4%BB%B7.pdf'}],
  ['systematic_review', {url:'chrome-extension://abc/pdf-reader.html?source=https%3A%2F%2Fexample.org%2Fmeta_analysis.pdf'}],
  ['systematic_review', {url:'https://journals.test/articles/lung-disease-a-systematic-review'}],
  ['systematic_review', {url:'https://www.cochranelibrary.com/cdsr/doi/10.1002/14651858.CD123456.pub2/full'}],
  ['systematic_review', {abstract:'We searched two databases. We included 12 studies in the analysis.'}],
  ['systematic_review', {articleType:'Research Article',paragraphs:['We conducted a systematic','review comparing different approaches.']}],
  ['systematic_review', {paragraphs:[{sectionTitle:'摘要',text:'检索了三个数据库，共纳入12项研究。'}]}],
  ['systematic_review', {paragraphs:['We conducted a scoping review of outcomes.']}],
  ['narrative_review', {title:'肿瘤免疫治疗研究进展'}],
  ['narrative_review', {title:'Review: new directions in cancer research'}],
  ['narrative_review', {noteMetadata:{journal:'Nature Reviews Neurology'},title:'Advances in dementia care'}],
  ['narrative_review', {abstract:'In this review, we discuss new therapies for diabetes.'}],
  ['research_review', {title:'A survey of machine learning models',url:'https://arxiv.org/abs/2401.01234'}],
  ['research_review', {title:'A comprehensive review of lithium-ion batteries'}],
  ['research_review', {title:'A systematic literature review of software testing'}, 'software'],
  ['cs_dataset', {title:'A large-scale benchmark for graph algorithms'}],
  ['cs_dataset', {abstract:'We introduce a new dataset for machine learning.'}],
  ['cs_theory', {title:'Tight lower bounds for graph algorithms'}],
  ['cs_theory', {title:'Graph algorithms',nodes:[{title:'Proof of Theorem 1'}]}],
  ['field_computer_science', {title:'Graph algorithms',nodes:[{title:'Proof of Theorem 1'},{title:'Experiments'}]}],
  ['basic_research', {title:'蛋白表达水平',paragraphs:[{text:'Western blot analysis of cells in vitro.'}]}],
  ['general_web', {url:'https://mp.weixin.qq.com/s/article',title:'解读一项随机对照试验'}],
  ['general_web', {url:'https://www.nature.com/articles/d41586-025-12345-1',title:'New clinical trial causes debate'}],
  ['general_web', {url:'https://example.org/news/update',title:'A systematic review changes the debate'}],
  ['general_web', {url:'https://docs.readthedocs.io/en/latest/',title:'Deep learning'}],
  ['general_web', {readingContentType:'web',title:'食物摄影小技巧'},'clinical'],
  ['general_web', {readingContentType:'web',noteMetadata:{section:'Technology'},title:'New quantum computers'}],
  ['clinical_study', {readingContentType:'web',noteMetadata:{articleType:'Clinical Trial'},title:'A masked comparison'}],
  ['field_physics', {readingContentType:'web',title:'Quantum effects',sections:['Methods','Results']}],
  ['general_paper', {readingContentType:'paper',url:'https://pmc.ncbi.nlm.nih.gov/articles/PMC1234567/'}],
  ['general_paper', {title:'An implementation of the Internet Protocol'}],
  ['general_paper', {title:'A survey of 152 students'}],
  ['general_paper', {title:'A review of medical records'}],
  ['general_paper', {title:'A study of power transformers'}],
  ['general_paper', {title:'Data, models and results',paragraphs:['Previous clinical trials and a systematic review have been reported.']}],
  ['general_paper', {title:'New findings',paragraphs:['References','In this review, we examine health outcomes.']}],
  ['general_paper', {paragraphs:[{sectionTitle:'References',text:'We conducted a systematic review.'}]}],
  ['general_paper', {paragraphs:[{sectionKind:'figure-caption',text:'We conducted a systematic review.'}]}],
  ['general_paper', {url:'https://protocols.io.example.org/view/test?q=systematic-review#meta-analysis'}],
  ['general_paper', {url:'file:///clinical_trial/case_report/paper.pdf?keyword=protocol'}],
  ['general_paper', {url:'https://example.org/article?next=https%3A%2F%2Fwww.protocols.io%2Fview%2Fname'}],
  ['general_paper', {url:'https://bio-protocol.org/en/bpdetail?id=not-a-number'}],
  ['general_paper', {url:'not a URL',nodes:null,paragraphs:[null,{},23]}],
  ['field_design', {title:'A new approach'}, 'design'],
  ['field_physics', {title:'Quantum phase transitions'}, 'clinical'],
  ['clinical_study', {title:'Systematic review',studyProfile:{manuallyOverridden:true,primaryType:'clinical_trial'}}],
  ['clinical_study', {title:'A randomized, double-blind, placebo-controlled trial'}],
  ['methods_resource', {url:'https://doi.org/10.1038/s41596-023-00999-0'}],
  ['methods_resource', {title:'Measuring change',abstract:'We developed a new pipeline for data analysis.'}],
  ['general_web', {readingContentType:'web',title:'一文读懂最新诊疗指南'}],
  ['general_web', {readingContentType:'web',noteMetadata:{articleType:'article'},title:'New technology'}],
  ['research_review', {title:'A systematic review of software testing approaches'},'biomedical'],
  ['systematic_review', {title:'A systematic review of clinical practice guidelines for asthma'}],
  ['systematic_review', {publisherFamily:'pdf-workspace',paragraphs:['Efficacy of exercise: a meta-analysis Abstract We compared groups.']}],
  ['general_paper', {publisherFamily:'pdf-workspace',paragraphs:['Observations in adults. References [1] In this systematic review we discuss health.']}],
  ['case_report', {publisherFamily:'pdf-workspace',title:'罕见疾病病 例 报 告'}],
  ['field_biology', {title:'RNA sequencing reveals changes in cellular responses'}],
  ['field_biology', {title:'Signals',studyProfile:{manuallyOverridden:true,primaryType:'omics_high_throughput'}}]
];
cases.forEach(([expected, snapshot, mode = 'general'], index) => {
  test('document ' + (index+1) + ' → ' + expected, () => {
    assert.equal(detect({snapshot,identity:{mode}}),expected,JSON.stringify(snapshot));
  });
});


const crossDomain = [
  ['methods_resource', {title:'Access to care: a rapid scoping review protocol.'}],
  ['methods_resource', {title:'Clinical outcomes: a systematic review protocol for older adults.'}],
  ['methods_resource', {title:'Protocol for three rapid scoping reviews of health outcomes'}],
  ['general_paper', {title:'Regulation of the response to temperature'}],
  ['clinical_study', {title:'A randomized, single-center, superiority trial of two approaches'}],
  ['clinical_study', {title:'Long-term outcomes in patients with reduced mobility',abstract:'We retrospectively reviewed medical records of 180 patients.'}],
  ['clinical_study', {title:'Postoperative changes', abstract:'Patients were randomly allocated to two groups.'}],
  ['clinical_study', {title:'住院患者的远期结局',abstract:'回顾性分析入组 168 例患者的随访记录。'}],
  ['basic_research', {title:'A randomized controlled trial in knockout mice'}],
  ['basic_research', {title:'细胞凋亡与线粒体损伤',abstract:'小鼠随机分为三组。'}],
  ['case_report', {title:'A rare case of recurrent inflammation',abstract:'A patient presented with unexplained symptoms.'}],
  ['case_report', {title:'一例罕见病患者的诊疗经过'}],
  ['general_paper', {title:'A case of failed scheduling',abstract:'The scheduler dropped jobs in a distributed environment.'}],
  ['guideline_consensus', {title:'Screening guidelines for adults with diabetes'}],
  ['guideline_consensus', {title:'Heart disease in older adults: a professional society position statement'}],
  ['systematic_review', {title:'Health services in rural areas',abstract:'A systematic literature review was conducted to compare services.'}],
  ['field_biology', {title:'Systematic mapping of gene-regulatory networks in development'}],
  ['general_paper', {title:'Study design',abstract:'A previous systematic review was cited. A randomized trial is needed.'}],
  ['narrative_review', {title:'New directions in diabetes care', abstract:'This review highlights recent progress.'}],
  ['research_review', {title:'Computer vision for tracking: A Survey'}],
  ['research_review', {title:'A Survey on Machine Learning in Software Testing'}],
  ['general_paper', {title:'A survey of physicians',abstract:'We collected questionnaire responses from 562 physicians.'}],
  ['general_web', {url:'https://news.university.example/launch',title:'New randomized controlled trial opens'}],
  ['general_web', {url:'https://example.com/zh/news/item/12',title:'临床试验启动会'}],
  ['general_web', {url:'https://example.org/research/submission-guidelines',title:'How to submit a case report'}],
  ['general_web', {url:'https://docs.example.org/primer',title:'An introduction to clinical trials',sections:['Introduction']}],
  ['general_web', {url:'https://example.test/news-room/facts',title:'Clinical trials'}],
  ['general_web', {readingContentType:'web',title:'Clinical trials'}],
  ['case_report', {readingContentType:'web',title:'An unusual presentation',noteMetadata:{articleType:'Case Reports'}}],
  ['field_mathematics', {title:'A proof of a conjecture about graphs',noteMetadata:{journal:'Annals of Mathematics'}}],
  ['field_statistics', {title:'New estimators',noteMetadata:{journal:'Journal of Applied Statistics'}}],
  ['field_earth', {title:'Cloud formation using machine learning',noteMetadata:{journal:'Atmospheric Chemistry and Physics'},abstract:'We estimate cloud fraction from weather observations.'}],
  ['field_economics', {title:'The rise of automation',noteMetadata:{journal:'American Economic Review'}}],
  ['field_software', {title:'Tool support for maintainers',noteMetadata:{journal:'Journal of Open Source Software'}}],
  ['field_education', {title:'Student success using machine learning',abstract:'We use machine learning to classify student outcomes in education.'}],
  ['field_linguistics', {title:'现代汉语词汇演变研究'}],
  ['field_astronomy', {title:'Resource limits',publisherFamily:'pdf-workspace',paragraphs:['An analysis of data. arXiv:2501.12345v2 [astro-ph.CO] 22 Jan 2025']}],
  ['general_paper', {publisherFamily:'pdf-workspace',paragraphs:['Data and conclusions. References [1] arXiv:2501.12345v2 [astro-ph.CO]']}],
  ['general_paper', {publisherFamily:'pdf-workspace',paragraphs:[{text:'Randomized controlled trial',sectionKind:'figure-caption'}]}],
  ['general_paper', {publisherFamily:'pdf-workspace',paragraphs:[{text:'A randomized controlled trial',sectionTitle:'References'}]}],
  ['field_neuroscience', {publisherFamily:'pdf-workspace',title:'doc-abcdef1234',paragraphs:['R E S E A R C H A R T I C L E Microglial activation and synaptic plasticity Department of Anatomy Abstract Neural circuits were characterized.']}],
  ['clinical_study', {publisherFamily:'pdf-workspace',title:'article',paragraphs:[{sectionTitle:'Introduction',text:'Recovery after surgery: A Randomised Controlled Trial Department of Medicine Abstract Results followed.'}]}],
  ['field_computer_science', {publisherFamily:'pdf-workspace',title:'document',paragraphs:['文 文 文 本 本 本 分 分 分 类 类 类 摘要：提出自监督训练方法。']}],
  ['narrative_review', {publisherFamily:'pdf-workspace',title:'document',paragraphs:['Front matter. '.repeat(135)+' Abstract This review highlights new therapies for cancer. Keywords: survey.']}],
  ['field_biology', {title:'RNA sequencing profiles in the brain',abstract:'We present a transcriptomics dataset of glial cells.'}],
  ['methods_resource', {title:'A new workflow for RNA sequencing'}]
];
crossDomain.forEach(([expected,snapshot], index) => {
  test('cross-domain evidence ' + (index + 1) + ' → ' + expected, () => {
    assert.equal(detect({snapshot}), expected, JSON.stringify(snapshot).slice(0,160));
  });
});

const domains = {
  biomedical: 'Regulation of protein expression in cells', neuroscience: 'Synaptic plasticity in the hippocampus',
  public_health: '人群暴露与疾病负担', biology: 'Comparative genomics', computer_science: '深度学习与图像分割',
  software: 'Testing distributed systems', mathematics: 'A theorem in algebraic geometry',
  statistics: '贝叶斯推断的渐近性质', astronomy: 'Exoplanets in nearby galaxies',
  physics: 'Quantum transport', chemistry: 'Electrocatalysis in confined spaces',
  materials: '金属合金的微观结构', earth: 'Ocean circulation in a warmer world', ecology: 'Biodiversity and ecosystem stability',
  engineering: '有限元仿真分析', electrical: 'CMOS integrated circuits', energy: 'Capacity of lithium-ion batteries',
  psychology: 'Working memory during sleep', economics: 'Monetary policy and employment',
  sociology: 'Ethnography of urban life', politics: '公共政策与政治参与', education: 'Classroom instruction and achievement',
  management: 'Corporate governance reform', law: 'Judicial review of public decisions', history: '历史文献与档案史料',
  literature: '文本细读与叙事学', philosophy: 'The epistemology of perception', humanities: 'Art history and visual culture',
  linguistics: 'Bilingual acquisition across languages', design: 'Participatory design for accessible interfaces'
};
for (const [mode, title] of Object.entries(domains)) {
  test('subject cue → ' + mode, () => {
    assert.equal(detect({snapshot:{title}}),SciLLM.readerIdentity(mode).templateId);
  });
}

test('coverage includes every installed built-in template', () => {
  const expected = new Set([...cases.map(row=>row[0]), ...Object.keys(domains).map(id=>SciLLM.readerIdentity(id).templateId)]);
  assert.deepEqual(expected,new Set(templates.map(t=>t.id)));
});

test('only the matching PDF generation may supply an abstract or outline', () => {
  const snapshot = {documentId:'a',documentHash:'hash',documentGeneration:4,publisherFamily:'pdf-workspace'};
  const navigation = {...snapshot, sections:[{title:'Abstract',paragraphTargets:[
    {expectedNormalizedQuote:'We conducted a systematic review of studies.'}
  ]}]};
  assert.equal(detect({snapshot,navigation}),'systematic_review');
  for (const change of [{documentId:'b'},{documentHash:'other'},{documentGeneration:5}]) {
    assert.equal(detect({snapshot,navigation:{...navigation,...change}}),'general_paper');
  }
  assert.equal(detect({snapshot,navigation:{...snapshot,outlineSections:[
    {title:'Equipment setup'},{title:'Troubleshooting'}
  ]}}),'methods_resource');
});

test('respect available custom assignments, combinations and removed templates', () => {
  const snapshot = {title:'Case report'};
  const all = templates.concat({id:'my_template',name:'My template'});
  const identity = {mode:'clinical',edits:{clinical:{templateId:'my_template'}}};
  assert.equal(detect({snapshot,identity,templates:all}),'my_template');
  assert.equal(detect({snapshot,identity}),'case_report');
  const pair = {modes:['clinical','biomedical'],combinations:{'biomedical+clinical':{templateId:'my_template'}}};
  assert.equal(detect({snapshot,identity:pair,templates:all}),'my_template');
  assert.equal(detect({snapshot,templates:all.slice(-1)}),'my_template');
  assert.equal(detect({snapshot,templates:templates.filter(t=>t.id!=='case_report')}),'general_paper');
});

test('bound analysis does not read long tails of papers or repeat cyclic nodes', () => {
  const nodes = [{title:'Introduction'}]; nodes[0].children = nodes;
  const paragraphs = Array(100).fill({text:'Background'}).concat({text:'We conducted a systematic review.'});
  assert.equal(detect({snapshot:{nodes,paragraphs}}),'general_paper');
});

function noteView() {
  const env = {
    SciLLM, llmSettingsState:{settings:{readerPrompt:{mode:'general'}}},
    activePanelTabContext:{url:'https://example.test'}, currentWorkspaceSnapshot:{title:'Case report'},
    currentPdfSemanticNavigation:null, literatureNoteDocumentKey:()=> 'document-1',
    researcherManualView:{key:'',templateId:''}, literatureNoteDocumentState:{templateId:'general_paper'},
    literatureNoteTemplateSelection:null,literatureNoteDirtyRevisions:new Map(),literatureNoteDirtyFields:new Set(),
    literatureNoteAutofillPromise:null,literatureNotePendingSaveConfirmation:null,document:{activeElement:null},
    literatureNoteFieldIsSelected:()=>true
  };
  vm.runInNewContext(['researcherViewKey','researcherNoteChoice'].map(name=>functionSource(popup,name)).join('\n'),env);
  return env;
}
test('manual view is specific to this paper and identity, reset bypasses saved choice', () => {
  const env=noteView();
  const choose=options=>env.researcherNoteChoice(templates,options).id;
  assert.equal(choose(),'case_report');
  env.researcherManualView={key:env.researcherViewKey(),templateId:'clinical_study'};
  assert.equal(choose(),'clinical_study');
  assert.equal(choose({reset:true}),'case_report');
  env.llmSettingsState.settings.readerPrompt={mode:'physics'};
  assert.equal(choose(),'case_report');
  env.llmSettingsState.settings.readerPrompt={mode:'general'};
  env.literatureNoteDocumentKey=()=> 'document-2';
  assert.equal(choose(),'case_report');
  env.researcherManualView={key:env.researcherViewKey(),templateId:'deleted'};
  assert.equal(choose(),'case_report');
});

test('a better PDF suggestion cannot overwrite text, active editing, generation or pending saves', () => {
  for (const change of [
    {literatureNoteDirtyRevisions:new Map([['field',1]])},
    {literatureNoteFieldIsSelected:()=>false},
    {literatureNoteTemplateSelection:{templateId:'general_paper'}},
    {literatureNotePendingSaveConfirmation:{operationId:'one'}},
    {literatureNoteAutofillPromise:Promise.resolve()},
    {document:{activeElement:{closest:()=>true}}},
    {literatureNoteDocumentState:{templateId:'general_paper',updatedAt:1}},
    {literatureNoteDocumentState:{templateId:'general_paper',valuesByTemplate:{general_paper:{first:'draft'}}}},
    {literatureNoteDocumentState:{templateId:'',valuesByTemplate:{general_paper:{first:'legacy'}}}}
  ]) {
    const env=Object.assign(noteView(),change);
    assert.equal(env.researcherNoteChoice(templates).id,'general_paper');
  }
});

test('opening and generation use local detection with no second classifier request', () => {
  const html = fs.readFileSync(projectFile('popup.html'),'utf8');
  assert.ok(html.indexOf('core/note-template-detection.js') > html.indexOf('core/reading-tools.js'));
  assert.ok(html.indexOf('core/note-template-detection.js') < html.indexOf('src="popup.js"'));
  assert.match(functionSource(popup,'loadLiteratureNoteDocumentState'),/researcherNoteChoice\(/);
  assert.doesNotMatch(popup,/LLM_SELECT_LITERATURE_NOTE_TEMPLATE|selectNoteTemplateForGeneration|matchTemplate: true/);
});
