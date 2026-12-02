const test = require('node:test');
const assert = require('node:assert/strict');
const source = require('../extension/core/translation-source.js');
const checkpoints = require('../extension/core/translation-checkpoint.js');
const local = require('../extension/core/local-translator.js');
const pdf = require('../extension/core/pdf-text-projection.js');

function script(text, part, kind = 'sup') {
  const sourceStart = text.indexOf(part);
  return {sourceStart, sourceEnd:sourceStart + part.length, text:part, script:kind,
    displayText:source.scriptNotation(part,kind)};
}

function paintedLetters(value, context, appearance) {
  const doc = {createElement:element, createDocumentFragment:() => element('fragment')};
  function element(tag) {
    return {tag,ownerDocument:doc,style:{},children:[],
      append(...children){this.children.push(...children);},
      set textContent(value){this.children=[value];},
      replaceChildren(...children){this.children=children;}};
  }
  const target=element('div'), result=[];
  source.paintScientific(target,value,context,appearance);
  function visit(node,color,tag) {
    if (typeof node==='string') for (const char of node) result.push({char,color,tag});
    else for (const child of node.children) visit(child,node.style.color || color,
      ['sub','sup'].includes(node.tag) ? node.tag : tag);
  }
  visit(target);
  return result;
}

test('translated reference labels keep per-glyph source colors, occurrence order and raised punctuation', () => {
  const en='Compare Figure 5A and Figures S6B–S6D with Table S2.7,8 Repeat Figure 5A.';
  const base='#222222', blue='#0088cc', red='#aa4411';
  const entries=[[en.indexOf('Figure 5'),'Figure 5',blue],[en.indexOf('Figures S6'),'Figures S6',blue],
    [en.indexOf('Table'),'Table S2',red],[en.indexOf('7,8'),'7',blue],[en.indexOf('7,8')+2,'8',red],
    [en.lastIndexOf('Figure 5A'),'Figure 5A',red]];
  const appearance={text:en,base,runs:entries.map(([start,txt,color])=>({start,end:start+txt.length,color}))};
  const zh='比较图5A、图S6B–S6D与表S2。⁷,⁸ 再看图5A。';
  const result=paintedLetters(zh,[script(en,'7,8')],appearance);
  const inks=(label,expected,offset=0)=>assert.deepEqual(result.slice(zh.indexOf(label,offset),zh.indexOf(label,offset)+label.length).map(x=>x.color),expected);
  inks('图5A',[blue,blue,base]); inks('图S6B',[blue,blue,blue,base]);
  inks('S6D',[base,base,base]); inks('表S2',[red,red,red]);
  inks('图5A',[red,red,red],zh.indexOf('再看'));
  assert.deepEqual(result.filter(x=>x.tag==='sup').map(x=>[x.char,x.color]),[['7',blue],[',',base],['8',red]]);
});

test('PDF ink follows painted glyphs across PDF.js items, graphics state restoration and reading order', () => {
  const item=(str,y)=>({str,width:200,fontName:'test',transform:[10,0,0,10,50,y]});
  const lower=item('See Figure 2A and its fit.',100), upper=item('An office.',200);
  const content=pdf.retainPdfOriginalTextContent({items:[upper,lower]},{items:[lower,upper]});
  const ops={save:1,restore:2,setFillRGBColor:3,showText:4};
  const glyphs=s=>[[...s].map(unicode=>({unicode}))];
  pdf.bindPdfTextPaint(content,{fnArray:[4,1,3,4,2,4,4],argsArray:[
    glyphs('See'),[],['#0077cc'],glyphs('Figure 2'),[],glyphs('A and its ﬁt.'),glyphs('An oﬃce.')]},ops);
  const rows=pdf.pdfTranslationPageParagraphs(content);
  const result=rows.find(p=>p.text===lower.str);
  assert.equal(result.appearance.base,'#000000');
  assert.equal(result.appearance.runs.map(r=>result.text.slice(r.start,r.end)).join(''),'Figure 2');
  assert.deepEqual(rows.find(p=>p.text===upper.str).appearance.runs,[]);
});

test('citations after terminal punctuation stay with that sentence in both DOM projections', () => {
  const en = 'The Ca2+ pump. 7, 8–10 Next result.14';
  const zh = '钙泵。7, 8–10另一个结果。14';
  const citations = (text, refs) => source.citationPeriods({text, scientificContext:refs.map(ref => script(text,ref))});
  const a = citations(en,['7, 8–10','14']), b = citations(zh,['7, 8–10','14']);
  assert.deepEqual(source.sentenceRanges(en,a).map(v=>en.slice(v.start,v.end)),['The Ca2+ pump. 7, 8–10','Next result.14']);
  assert.deepEqual(source.sentenceRanges(zh,b).map(v=>zh.slice(v.start,v.end)),['钙泵。7, 8–10','另一个结果。14']);
  const [first,second]=source.alignSentences(en,zh,a,0,b);
  assert.equal(en.slice(first.sourceStart,first.sourceEnd),'The Ca2+ pump. 7, 8–10');
  assert.equal(zh.slice(second.start,second.end),'另一个结果。14');
});

test('unicode and markup sources preserve exponent, subscript and raw selection offsets', () => {
  const text = 'Ca²⁺ and H2O increase.⁴⁴';
  const ctx = source.includeUnicodeScripts(text,[script(text,'2','sub')]);
  assert.deepEqual(ctx.map(v=>[v.script,v.text,v.displayText]),[['sup','²⁺','²⁺'],['sub','2','₂'],['sup','⁴⁴','⁴⁴']]);
  assert.deepEqual(checkpoints.normalizeScientificContext(text,ctx),ctx.map(v=>({...v})));
  assert.equal(source.sourceNotation(text,ctx),'Ca²⁺ and H₂O increase.⁴⁴');
  assert(checkpoints.terminalCitation(text,ctx.at(-1)));
  assert.deepEqual(checkpoints.sliceScientificContext(text,ctx,0,4),[ctx[0]]);
});

test('native translation protects inline exponents and appends a trailing citation before the next sentence', async () => {
  const text = 'The Ca2+ pump acted.7,8,9,10 A new response followed.14';
  const ctx=['2+','7,8,9,10','14'].map(v=>script(text,v));
  const calls=[];
  const provider=local.createProvider({Translator:{
    availability:async()=>'available', create:async()=>({translate:async value=>{
      calls.push(value);
      return value.replace('The Ca','钙').replace(' pump acted.','泵起效。').replace('A new response followed.','随后出现新反应。');
    },destroy(){}})
  },glossaryIndex:{identity:'',find:()=>[]}});
  await provider.initialize();
  const result=await provider.translate(text,{scientificContext:ctx});
  assert.match(result,/²⁺.*泵起效。⁷,⁸,⁹,¹⁰\s*随后出现新反应。¹⁴/u);
  assert(calls.every(value=>!value.includes('sup(')&&!value.includes('7,8,9,10')));
  assert(!calls.some(value=>value.includes('pump')&&value.includes('response')));
  provider.destroy();
});

test('PDF body lines stay in their column next to larger marginal text and aligned numbered citations', () => {
  const item=(str,x,y,em,width)=>({str,transform:[em,0,0,em,x,y],width,fontName:em===13?'margin':'body'});
  const paragraphs=pdf.pdfTranslationPageParagraphs({items:[
    item('A marginal',47,333,13,74),item('aside',47,316,13,74),
    item('Primary hyperparathyroidism and malig-',145,341,11,188),
    item('nancy account for most cases.',131,329,11,145),item('1',276,333,6.4,3),
    item('In some solid tumors,',351,341,11,105),item('calcium rises.',351,329,11,62),item('3',413,333,6.4,3)
  ]});
  const a=paragraphs.find(p=>p.text.startsWith('Primary')), b=paragraphs.find(p=>p.text.startsWith('In some'));
  assert.equal(a.text,'Primary hyperparathyroidism and malignancy account for most cases.1');
  assert.equal(b.text,'In some solid tumors, calcium rises.3');
  assert.deepEqual(a.scientificContext.map(v=>v.text),['1']);
  assert.deepEqual(b.scientificContext.map(v=>v.text),['3']);
});

test('PDF checkpoint follows the file hash and survives reordered storage keys', async () => {
  const hash='ab'.repeat(32), binding={pageUrl:'brevess-pdf:sha256:'+hash, documentHash:hash};
  const memory={};
  const storage={get:async key=>({[key]:memory[key]}),set:async patch=>{
    for (const [key,value] of Object.entries(patch)) memory[key]={...value,
      documentBinding:{documentHash:value.documentBinding.documentHash,url:value.documentBinding.url}};
  }};
  const store=checkpoints.createStore({storage});
  const entry={sourceKey:'page-one',sourceText:'Ca2+',translatedText:'钙²⁺',sourceStart:0,sourceEnd:4,
    engineSignature:'local',sourceLanguage:'en',targetLanguage:'zh',confirmed:true,scientificContext:[script('Ca2+','2+')]};
  await store.write(binding,'local',[entry]);
  const saved=await store.read(binding,'local');
  assert.equal(saved.translations[0].translatedText,entry.translatedText);
  assert.equal(checkpoints.stableBinding({...binding,documentHash:'cd'.repeat(32)}),null);
});

test('reader activation warms only the saved local route and does not translate any text', async () => {
  const {createPageTranslator} = require('../extension/bilingual-translation-content.js');
  for (const mode of ['local', 'global']) {
    const location = new URL('https://example.org/article');
    const document = Object.assign(new EventTarget(), {location});
    const view = Object.assign(new EventTarget(), {location, setInterval, clearInterval, clearTimeout, AbortController});
    let calls = 0;
    const adapter = createPageTranslator({document, window:view, provider:{
      destroy() {},
      getState:() => ({mode}), availability:async () => 'available',
      initialize:async () => { calls++; }, translate:() => assert.fail('Preload sent text')
    }});
    try {
      assert.equal(calls, 0);
      view.__brevessPageToolsReaderActivated = true;
      adapter.preloadForReader();
      adapter.preloadForReader();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(calls, mode === 'local' ? 1 : 0);
      assert.equal(adapter.getState().localPreparation, mode === 'local' ? 'ready' : 'disabled');
    } finally { adapter.destroy(); }
  }
});

test('transient negative capability probes recover inside one shared native preparation', async () => {
  let probes = 0, creates = 0;
  const stages = [];
  const provider = local.createProvider({
    initializationRetryDelays:[0, 0],
    onState:state => stages.push(state),
    Translator:{
      availability:async () => ++probes < 3 ? 'unavailable' : 'available',
      create:async () => { creates++; return {translate:async () => '已就绪'}; }
    }
  });
  try {
    const [first, second] = await Promise.all([provider.initialize(), provider.initialize()]);
    assert.equal(first, second);
    assert.equal(probes, 3);
    assert.equal(creates, 1);
    assert.deepEqual([...new Set(stages.map(state => state.retryAttempt).filter(Boolean))], [1, 2]);
  } finally { provider.destroy(); }
});

test('persistent native unavailability stops after two rechecks and a later demand can recover', async () => {
  let available = false, probes = 0, creates = 0;
  const provider = local.createProvider({ initializationRetryDelays:[0, 0], Translator:{
    availability:async () => { probes++; return available ? 'available' : 'unavailable'; },
    create:async () => { creates++; return {translate:async () => '已就绪'}; }
  }});
  try {
    await assert.rejects(provider.initialize(), {code:'NATIVE_UNAVAILABLE'});
    assert.equal(provider.getState().diagnostic.stage, 'capability');
    assert.equal(probes, 3); assert.equal(creates, 0);
    available = true;
    await provider.initialize();
    assert.equal(probes, 4); assert.equal(creates, 1);
  } finally { provider.destroy(); }
});

test('an advisory probe started before native initialization recognizes the new ready session', async () => {
  let completeFirst;
  let probes = 0;
  const provider = local.createProvider({Translator:{
    availability:() => ++probes === 1 ? new Promise(resolve => { completeFirst = resolve; }) : 'available',
    create:async () => ({translate:async () => '已就绪'})
  }});
  try {
    const earlier = provider.availability();
    await provider.initialize();
    completeFirst('unavailable');
    assert.equal(await earlier, 'available');
    assert.equal(provider.getState().phase, 'ready');
  } finally { provider.destroy(); }
});

test('foreground translation replaces a disconnected native session once and respects cancellation', async () => {
  for (const outcome of ['recovered', 'unavailable', 'cancelled']) {
    let sessions = 0, destroyed = 0;
    const controller = new AbortController();
    const provider = local.createProvider({glossaryIndex:{identity:'',find:() => []}, Translator:{
      availability:async () => 'available',
      create:async () => {
        const n = ++sessions;
        return {translate:async () => {
          if (outcome === 'cancelled') controller.abort();
          if (n === 1 || outcome !== 'recovered') throw new DOMException('Session disconnected', 'InvalidStateError');
          return '实验完成。';
        }, destroy:() => { destroyed++; }};
      }
    }});
    try {
      await provider.initialize();
      const result = provider.translate('The experiment finished.', {foreground:true, signal:controller.signal});
      if (outcome === 'recovered') assert.equal(await result, '实验完成。');
      else await assert.rejects(result, {code:outcome === 'cancelled' ? 'ABORTED' : 'TRANSLATION_FAILED'});
      assert.equal(sessions, outcome === 'cancelled' ? 1 : 2);
      assert.equal(destroyed, sessions - 1);
    } finally { provider.destroy(); }
  }
});

test('a pending selection resumes on its real reading gesture and is cancellable before activation', async () => {
  const {createPageTranslator} = require('../extension/bilingual-translation-content.js');
  const location = new URL('https://example.org/article');
  const document = Object.assign(new EventTarget(), {location});
  const view = Object.assign(new EventTarget(), {location, setInterval, clearInterval, clearTimeout, AbortController,
    navigator:{userActivation:{isActive:false}}});
  let calls = 0;
  const adapter = createPageTranslator({document, window:view, provider:{
      destroy() {},
    availability:async () => 'downloadable', getState:() => ({mode:'local'}),
    initialize:async () => { if (!view.navigator.userActivation.isActive) throw Object.assign(Error('gesture'), {code:'USER_ACTIVATION_REQUIRED'}); },
    translate: async () => { calls++; return '这是译文。'; }
  }});
  try {
    for (const cancel of [true, false]) {
      const controller = new AbortController();
      let waiting;
      const parked = new Promise(resolve => { waiting = resolve; });
      const result = adapter.translateSelection('Source sentence.', {signal:controller.signal,
        onState:state => { if (state.phase === 'awaiting-gesture') waiting(); }});
      await parked;
      document.dispatchEvent(new Event('keydown'));
      assert.equal(calls, 0);
      if (cancel) {
        controller.abort();
        await assert.rejects(result, {code:'ABORTED'});
      } else {
        view.navigator.userActivation.isActive = true;
        const key = Object.assign(new Event('keydown'), {key:'ArrowRight'});
        Object.defineProperty(key, 'isTrusted', {value:true});
        document.dispatchEvent(key);
        assert.equal(await result, '这是译文。');
        assert.equal(calls, 1);
      }
    }
  } finally { adapter.destroy(); }
});

test('a stalled first pack resumes the same selection when Edge finishes its background installation', async () => {
  const {createPageTranslator} = require('../extension/bilingual-translation-content.js');
  const location = new URL('https://example.org/paper.pdf');
  const document = Object.assign(new EventTarget(), {location});
  const view = Object.assign(new EventTarget(), {location, setInterval, clearInterval, clearTimeout, AbortController});
  for (const needsProbe of [false, true]) {
    let attempts = 0, translations = 0, poll, cleared = false;
    const phases = [], original = 'The original sentence.';
    const adapter = createPageTranslator({document, window:view, provider:{
      destroy() {}, getState:() => ({mode:'local',availability:'downloadable'}),
      availability:async () => 'available',
      initialize:async () => {
        attempts++;
        if (attempts === 1) throw Object.assign(Error('pack stalled'), {code:'INITIALIZATION_TIMEOUT'});
        if (attempts === 2 && needsProbe) throw Object.assign(Error('still installing'), {code:'USER_ACTIVATION_REQUIRED'});
      },
      translate:async text => { assert.equal(text, original); translations++; return '原来的句子。'; }
    }});
    try {
      let waiting;
      const parked = new Promise(resolve => { waiting = resolve; });
      const timer = Symbol('resource poll');
      view.setInterval = callback => { poll = callback; return timer; };
      view.clearInterval = handle => { if (handle === timer) cleared = true; else clearInterval(handle); };
      const result = adapter.translateSelection(original, {onState:state => {
        phases.push(state.phase); if (state.phase === 'awaiting-gesture') waiting();
      }});
      if (needsProbe) { await parked; await poll(); assert(cleared); }
      assert.equal(await result, '原来的句子。');
      assert(phases.includes('rechecking'));
      assert.equal(translations, 1);
      assert.equal(attempts, needsProbe ? 3 : 2);
    } finally { adapter.destroy(); view.setInterval = setInterval; view.clearInterval = clearInterval; }
  }
});

test('preparation exposes native stages and estimates time only after measured progress', () => {
  const {localProgressStep:step,localProgressClock} = require('../extension/bilingual-translation-content.js');
  let time = 1000;
  const estimate = localProgressClock(() => time);
  assert.equal(step({phase:'initializing',progress:0}).ratio, undefined);
  assert.equal(step({phase:'initializing',progress:1}).stage, 'loading');
  const download = ratio => step({phase:'downloading',progress:ratio});
  assert.equal(estimate(download(.2)), null);
  time += 3000;
  assert.equal(estimate(download(.5)), 5);
  time += 9000;
  assert.equal(estimate(download(.5)), null);
  time += 12000;
  assert.equal(estimate(download(.6)), null);
  time += 2000;
  assert.equal(estimate(download(.8)), 2);
  const work = step({phase:'translating', sourceEnd:120, totalLength:240});
  assert.equal(work.ratio, .5);
  assert.equal(estimate(work), null);
  assert.equal(step({phase:'awaiting-gesture'}).stage, 'gesture');
});
