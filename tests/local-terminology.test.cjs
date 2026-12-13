'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const glossary = require('../extension/core/translation-glossary');
const {createProvider} = require('../extension/core/local-translator');
const checkpoint = require('../extension/core/translation-checkpoint');

const entry = (abbreviation, fullName, meaningZh, sourceType) => ({abbreviation, fullName, meaningZh, sourceType});
const enzymes = [entry('CAT','catalase','过氧化氢酶'), entry('MAP','mean arterial pressure','平均动脉压'),
  entry('STING','stimulator of interferon genes','干扰素基因刺激因子'),
  entry('NO','nitric oxide','一氧化氮'), entry('OPC','oligodendrocyte precursor cell','少突胶质前体细胞')];
const meanings = [entry('ER','endoplasmic reticulum','内质网'), entry('ER','estrogen receptor','雌激素受体')];
const globalIndex = glossary.compile([...enzymes, ...meanings]);
const local = glossary.localIndex(globalIndex);
const targets = (input, index=local) => index.find(input).map(v=>v.target);

test('symbols that look like words keep their case, plurals and scientific boundaries', () => {
  assert.deepEqual(targets('CAT, cat, Cat, SCAT and CAT2. MAP, map. STING but not sting.'),
    ['过氧化氢酶','平均动脉压','干扰素基因刺激因子']);
  assert.deepEqual(targets('CAT-positive OPCs and STING–dependent signaling.'),['过氧化氢酶','少突胶质前体细胞','干扰素基因刺激因子']);
  assert.deepEqual(targets('NO significant change in NO concentration. CAT scan.'),['一氧化氮','CAT']);
  assert.deepEqual(targets('THE EFFECT OF NO ON CELLS. CAT-1 and CAT.2'),[]);
  assert.deepEqual(targets('CAT2 https://test.org/CAT/ 10.1234/CAT user@MAP.com'),[]);
  assert.deepEqual(local.find('CAT and MAP', [{sourceStart:0,sourceEnd:3}]).map(v=>v.text),['MAP']);
  const units=glossary.localIndex(glossary.compile([entry('Pa','test term','测试术语'),entry('mM','test marker','测试标记')]));
  assert.deepEqual(targets('20 Pa and 10 mM',units),[]);
});

test('article-only meanings win, unknown or conflicting senses stay literal and edits do not contaminate the global route', () => {
  const edited={entries:[entry('ER','estrogen receptor','本文译名','manual')]};
  const index=glossary.localIndex(globalIndex,edited);
  assert.equal(glossary.localIndex(globalIndex,edited),index);
  assert.deepEqual(targets('ER levels increased.',index),['本文译名']);
  assert.deepEqual(targets('Endoplasmic reticulum (ER)',index),['内质网','ER']);
  assert.deepEqual(targets('ER (estrogen receptor)',index),['ER','本文译名']);
  assert.deepEqual(targets('ER levels increased.'),['ER']);
  assert.deepEqual(targets('An estrogen receptor showed ER staining.'),['雌激素受体','雌激素受体']);
  assert.deepEqual(targets('An estrogen receptor in the endoplasmic reticulum: ER'),['雌激素受体','内质网','ER']);
  assert.deepEqual(targets('ER',globalIndex),[]);
  const defined=glossary.localIndex(globalIndex,{entries:[entry('ER','endoplasmic reticulum','','automatic')]});
  assert.deepEqual(targets('ER stress',defined),['内质网']);
  const conflict=glossary.localIndex(globalIndex,{entries:[entry('CAT','computed axial tomography','','automatic')]});
  assert.deepEqual(targets('CAT measurement',conflict),['CAT']);
  const plural=glossary.localIndex(globalIndex,{entries:[entry('OPCs','oligodendrocyte precursor cells','','automatic')]});
  assert.deepEqual(targets('OPCs increased.',plural),['少突胶质前体细胞']);
});

test('paper exclusions, hidden terms, independent long forms, redundant words and longest match', () => {
  const index=glossary.localIndex(glossary.compile([...enzymes, {...entry('BAD','blocked term','已隐藏'),hiddenFromReading:true},
    entry('PCR','polymerase chain reaction','聚合酶链式反应'), entry('','cell death','细胞死亡'),entry('','programmed cell death','程序性细胞死亡')]),
    {excludedKeys:['cat'],entries:[entry('CAT','catalase','本文译名','manual'),entry('PCD','programmed cell death','','automatic')]});
  assert.deepEqual(targets('CAT catalase BAD blocked term',index),[]);
  assert.deepEqual(targets('Programmed cell death (PCD) and PCD',index),['程序性细胞死亡','PCD','程序性细胞死亡']);
  assert.deepEqual(index.find('mean MAP and PCR reaction').map(v=>v.text),['mean MAP','PCR reaction']);
  assert.equal(glossary.academicHeading('3.1 Mice and housing conditions'),'3.1 小鼠与饲养条件');
  assert.equal(glossary.academicHeading('Study design limitations'),'');
});

test('one pass restores reordered markers, keeps source literals and skips the engine for term lists',async()=>{
  const s='CAT and MAP', spans=local.find(s);
  let calls=0;
  assert.equal(await glossary.apply(s,spans,async input=>{
    calls++;
    assert.equal(input,'Z0Q and Z1Q');
    return 'Z 1 Q 与 z0q';
  }),'平均动脉压与过氧化氢酶');
  assert.equal(calls,1);
  assert.equal(await glossary.apply('CAT / MAP',local.find('CAT / MAP'),()=>assert.fail()),'过氧化氢酶 / 平均动脉压');
  const literal='Z0Q and CAT';
  assert.equal(await glossary.apply(literal,local.find(literal),async text=>text.replace('and','和')),'Z0Q 和过氧化氢酶');
  assert.equal(await glossary.apply(s,spans,async text=>text==='and'?'和':'Z0Q Z0Q'), '过氧化氢酶和平均动脉压');
});

test('changing the article invalidates local cache and resumable progress, with no extra inference for a hit',async()=>{
  let calls=0, article, progress;
  const provider=createProvider({glossaryIndex:globalIndex,articleTerms:()=>article,
    Translator:{availability:async()=>'available',create:async()=>({translate:async text=>{
      calls++;return text.replace(' staining','染色');
    }})}});
  const source='ER staining';
  try {
    await provider.initialize();
    article={entries:[{...meanings[0],sourceType:'manual'}]};
    const first=await provider.translate(source,{onProgress:p=>{progress=p;}});
    assert.equal(first,'内质网染色');
    assert.equal(await provider.translate(source),first);
    const saved=checkpoint.normalizeEntry({...progress,sourceKey:'x',sourceText:source,confirmed:true,
      sourceLanguage:'en',targetLanguage:'zh',engineSignature:await glossary.signature(globalIndex),localEngine:'browser'});
    assert.equal(saved.termRevision,glossary.articleRevision(article));
    article={entries:[{...meanings[1],sourceType:'manual'}]};
    assert.equal(await provider.translate(source,{resumeFrom:saved}),'雌激素受体染色');
    assert.equal(calls,2);
  } finally {provider.destroy();}
});

test('indexed literal positions retain case, whole compound tokens and NFKC source locations',()=>{
  const {composeArticleAbbreviations}=require('../extension/core/abbreviation-extractor');
  const paragraphs=['SCAT cat ADC2 IL-1 and preclinical analysis','CAT and IL-2 were examined.', 'ＡＤＣ and IL-2', 'Clinical Analysis']
    .map((text,i)=>({text,paragraphId:String(i)}));
  const entries=[...enzymes,entry('IL-2','interleukin 2','白细胞介素2'),
    entry('ADC','apparent diffusion coefficient','表观扩散系数'),entry('','clinical analysis','临床分析')];
  const snapshot=composeArticleAbbreviations({paragraphs,automaticEntries:[],globalMemory:{entries}});
  assert.deepEqual(Object.fromEntries(snapshot.entries.map(e=>[e.abbreviation||e.fullName,e.paragraphId])),
    {CAT:'1','IL-2':'1',ADC:'2','clinical analysis':'3'});
});

test('strong neighboring clues can select distinct senses in one sentence, without adding an unknown translation',()=>{
  const index=glossary.localIndex(glossary.compile([...meanings,entry('MS','multiple sclerosis','多发性硬化'),
    entry('MS','mass spectrometry','质谱法')]));
  assert.deepEqual(targets('ER stress was reduced in ER-positive cells.',index),['内质网','雌激素受体']);
  assert.deepEqual(targets('MS spectra were measured in MS patients.',index),['质谱法','多发性硬化']);
  assert.deepEqual(targets('MS markers and ER activity.',index),['MS','ER']);
  assert.deepEqual(targets('MAP kinase and MAP levels'),['MAP','平均动脉压']);
});
