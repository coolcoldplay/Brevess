'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const {functionSource} = require('./helpers/r28-full07-source.js');
const content = fs.readFileSync(require.resolve('../extension/content.js'), 'utf8');
const popup = fs.readFileSync(require.resolve('../extension/popup.js'), 'utf8');
const panel = require('../extension/core/panel-context-guard.js');
const translator = require('../extension/core/local-translator.js');
const {createTranslationTaskService} = require('../extension/core/translation-task-service.js');

test('the injected reader and the translation bridge use the same content revision', () => {
  const {executeContentRevisionAssignment} = require('./helpers/content-revision-runtime.js');
  assert.equal(executeContentRevisionAssignment(content),
    require('../extension/core/tab-messenger.js').CONTENT_SCRIPT_REVISION);
});

function harness(source, functions, context) {
  vm.createContext(context);
  vm.runInContext(functions.map(name => functionSource(source, name)).join('\n'), context);
  return context;
}

function completion(mutate) {
  const state = {figure: {figureId:'f5', caption:'original', panelHints:['A'], sourceUrl:'image'},
    standard: {operationId:'batch'}, figureInputHash:'input',
    pendingResults:{standard:{operationId:'f5-child'}},
    pendingResumeCheckpoints:{standard:{version:'figure-checkpoint-envelope-v1'}}};
  const sourceReadLease = {}, operation = {operationId:'batch', generation:1, sourceReadLease};
  const context = harness(content, ['persistCompletedFigureCheckpointState'], {
    currentArticleWorkspace:{workspaceId:'paper', workspaceGeneration:1}, articleWorkspaceLifecycleGeneration:2,
    figurePartialCheckpointCommitTail:Promise.resolve(), figureOperationState:{active:operation},
    figureWalkthroughState:new Map([['f5',state]]), figureWorkspaceInventory:[state.figure],
    activeFigureSourceLease:()=>sourceReadLease, buildFigureLiveRetryRevision:figure=>JSON.stringify(figure),
    buildFigureWorkspaceSnapshot:()=>({figures:[state.figure]}),
    getWorkspaceAssetCheckpoint:async()=>({revision:4}),
    persistWorkspaceAssetCheckpoint:async(path, value, options) => {
      options.commitGuard();
      const replacement = structuredClone(state.figure);
      context.figureWorkspaceInventory = [replacement];
      state.figure = replacement;
      mutate?.(state,context);
      options.commitGuard();
      return {saved:true};
    },
    persistFigureInventoryWithCas:async(value, options)=>{
      await options.getAssetCheckpoint('figures/inventory.json');
      return options.persistAssetCheckpoint('figures/inventory.json', value, {force:true});
    }
  });
  return {context, state, run:()=>context.persistCompletedFigureCheckpointState(
    state,'standard','batch',state.pendingResumeCheckpoints.standard)};
}

test('a sibling re-extracting unchanged HTML during final save cannot cancel another Figure', async()=>{
  const {state,run} = completion();
  assert.equal((await run()).checkpointCleared,true);
  assert.equal(state.pendingResults.standard,undefined);
  assert.equal(state.pendingResumeCheckpoints.standard,undefined);
});

test('a cached guard matches an admission wrapper by exact evidence only once', async()=>{
  for (const variant of ['same','moved','duplicate','changed','absent']) {
    const {state,context,run}=completion();
    context.figureOperationState.active.inventoryGuard={};
    const fresh=structuredClone(state.figure);
    if (variant==='changed') fresh.caption='different';
    if (variant==='moved') fresh.sourceUrl='different';
    context.figureWorkspaceInventory=variant==='absent'?[]:variant==='duplicate'?[fresh,{...fresh}]:[fresh];
    context.getFigureWorkspaceInventory=()=>context.figureWorkspaceInventory;
    if (variant==='same') assert.equal((await run()).checkpointCleared,true);
    else {
      await assert.rejects(run(),{code:'FIGURE_CHECKPOINT_PERSIST_FAILED',causeCode:'FIGURE_PANEL_RETRY_SCOPE_STALE'});
      assert.ok(state.pendingResults.standard);
    }
  }
});

test('changed evidence, a new operation, a cancelled task and an unknown write retain the checkpoint', async()=>{
  for (const [mutate,code] of [
    [state=>state.figure.caption='changed','FIGURE_CHECKPOINT_PERSIST_FAILED'],
    [state=>state.figure.sourceUrl='different','FIGURE_CHECKPOINT_PERSIST_FAILED'],
    [state=>state.figure.panelHints.push('B'),'FIGURE_CHECKPOINT_PERSIST_FAILED'],
    [state=>state.figureInputHash='different','FIGURE_CHECKPOINT_PERSIST_FAILED'],
    [state=>state.pendingResults.standard={operationId:'different'},'FIGURE_CHECKPOINT_PERSIST_FAILED'],
    [(_,c)=>c.figureOperationState.active.cancelled=true,'CANCELLED'],
    [(_,c)=>c.figureOperationState.active.generation++,'CANCELLED'],
    [(_,c)=>c.currentArticleWorkspace.workspaceGeneration++,'CANCELLED'],
    [()=>{throw Object.assign(Error(),{code:'WRITE_OUTCOME_UNKNOWN'});},'WRITE_OUTCOME_UNKNOWN']
  ]) {
    const {state,run}=completion(mutate);
    await assert.rejects(run(), {code});
    assert.ok(state.pendingResults.standard && state.pendingResumeCheckpoints.standard);
  }
  const {state,run,context}=completion();
  const waiting=run();
  context.articleWorkspaceLifecycleGeneration++;
  await assert.rejects(waiting,{code:'CANCELLED'});
  assert.ok(state.pendingResumeCheckpoints.standard);
});

function preflight({change,world='same',failures=1,dispatched=false,aborted=false}={}) {
  const url = 'https://example.org/paper';
  const initial={documentId:'paper',documentHash:'hash',title:'Article',url,abbreviations:{documentGeneration:0},
    localWorkspace:{workspaceId:'w',workspaceGeneration:1,canonicalUrl:url,documentHash:'hash'},
    figures:{workspaceLifecycle:1,figures:[{figureId:'f',caption:'original',panelHints:['A']}]}};
  const intent = {sourceController:new AbortController(),analysisDispatched:dispatched};
  const stats={reads:0,probes:0,continued:0};
  const c=harness(popup,['prepareFigureAnalysisDeclaredSources'],{
    AbortController,window:new EventTarget(),setInterval,clearInterval,clearTimeout,
    setTimeout:(fn,ms)=>ms>1000?setTimeout(fn,ms):setTimeout(fn,0),
    sidebarBatchKey:()=>1,sidebarBatchIntents:new Map([[1,intent]]),currentWorkspaceSnapshot:initial,
    isSidebarOperationStopping:()=>false,isCurrentPanelContext:()=>true,isCurrentFigureTask:()=>true,showStatus(){},
    SciLLM:{...panel,normalizeTabDocumentUrl:url=>url},figureBulkAwaitRead:promise=>promise,
    supplementalFigureImportTools:{buildTarget:s=>({...s.localWorkspace,targetArticleTabId:1})},
    sendTabMessage:async()=>({documentIdentity:++stats.probes===1?'same':world,navigationIdentity:url}),
    refreshArticleWorkspace:async options=>{
      if (++stats.reads<=failures) {
        if (aborted) intent.sourceController.abort();
        throw Object.assign(Error('local lifecycle changed'),{code:'ARTICLE_PAGE_LOADING',
          reasonCode:'ARTICLE_SOURCE_CONTEXT_CHANGED',retryable:true});
      }
      const next=structuredClone(initial);
      next.figures.workspaceLifecycle++;
      change?.(next);
      if (!options.isCurrentOwner(next)) return null;
      c.currentWorkspaceSnapshot=next;
      return next;
    },
    prepareFigureBulkSourcePreflight:async({initialSnapshot})=>{stats.continued++;return initialSnapshot;}
  });
  return {stats,run:()=>c.prepareFigureAnalysisDeclaredSources({operationId:'batch',submittedContext:{url},taskToken:1,tab:{id:1}})};
}

test('first click recovers only a local workspace lifecycle advance and enters preflight exactly once',async()=>{
  const {stats,run}=preflight();
  assert.equal((await run()).figures.workspaceLifecycle,2);
  assert.equal(stats.continued,1);
  assert.equal(stats.reads,2);
});

test('source recovery is bounded, read-only, and cannot cross article, tab, scope, workspace, stop or dispatch',async()=>{
  for (const options of [{world:'replacement'},{failures:6},{aborted:true},{dispatched:true},
    {change:s=>s.documentHash='new'},{change:s=>s.documentId='other'},{change:s=>s.url+='/other'},
    {change:s=>s.figures.figures[0].caption='changed'},{change:s=>s.figures.figures[0].panelHints=['B']},
    {change:s=>s.localWorkspace.workspaceGeneration++},{change:s=>s.localWorkspace.workspaceId='other'},
    {change:s=>s.figures.supplemental={materials:[{materialId:'extra',url:'new'}]}}]) {
    const {stats,run}=preflight(options);
    await assert.rejects(run());
    assert.equal(stats.continued,0);
    assert.ok(stats.reads<=3);
    if (options.dispatched || options.aborted || options.world) assert.equal(stats.reads,1);
  }
});

test('long outline has bounded wire identity, unchanged rebuild is stable and a changed heading invalidates it',()=>{
  const nodes=Array.from({length:400},(_,i)=>({sectionId:String(i),title:'An original heading with a long scientific name '+i}));
  const c=harness(content,['captureNavigationTranslationContext','validateNavigationTranslationContext'],{
    navigationTranslationSource:{text:'',revision:0},getCanonicalArticleSnapshot:()=>({documentHash:'hash',structure:{nodes}}),
    readPdfSemanticNavigationContext:()=>null,currentManualDocument:{documentId:'paper'},
    normalizeArticleNavigatorText:s=>s,contentDocumentIdentity:'world',contentNavigationIdentity:()=>'url',
    effectiveArticlePageUrl:()=>'url',articleWorkspaceLifecycleGeneration:1,chrome:{runtime:{id:'extension'}},
    navigationTranslationContextError:()=>Error('stale')
  });
  const {binding,targets}=c.captureNavigationTranslationContext();
  assert.ok(JSON.stringify(targets).length>32768 && JSON.stringify(binding).length<1024);
  const verify=()=>c.validateNavigationTranslationContext({taskId:'navigation_title_translation',
    type:'TRANSLATION_TASK_ROUTE_GET',documentBinding:binding},{id:'extension'});
  nodes[1]={...nodes[1]};
  assert.equal(verify().success,true);
  nodes[399].title='Changed';
  assert.throws(verify,/stale/);
});

const taskId='navigation_title_translation';
const identity={pageUrl:'https://example.org/article',documentHash:'abc',documentId:'paper'};
const headings=Array.from({length:4},(_,i)=>({sectionId:'a'.repeat(100)+i,sourceKind:'html',
  sourceTitle:'Heading '+i,parentTitle:'Results',depth:2}));
async function titleService({loseReply=false,badKey=false}={}) {
  const data={},stats={active:0,peak:0,calls:0,queries:0,wire:[]};
  const service=createTranslationTaskService({
    storageArea:{get:async()=>structuredClone(data),set:async value=>Object.assign(data,structuredClone(value))},
    loadSettings:async()=>({}),resolveTranslationTaskRoute:()=>({mode:'global',model:'test',providerId:'test'}),
    publicRoute:route=>route,requireLlmReady:()=>{},validateTranslation:translator.validateTranslation,
    createTaskAdapter:async()=>({adapter:{generateJson:async request=>{
      stats.calls++;
      const {titles}=JSON.parse(request.userPrompt);
      stats.wire.push(titles);
      stats.peak=Math.max(stats.peak,++stats.active);
      await new Promise(resolve=>setTimeout(resolve,25));
      stats.active--;
      return {translations:titles.reverse().map(item=>({sourceKey:badKey?'h1':item.sourceKey,translatedText:'标题'+item.sourceTitle.at(-1)}))};
    }}})
  });
  const ctx={verifyTranslationContext:async()=>({ownerDigest:'sha256:'+'a'.repeat(64),
    documentDigest:'sha256:'+'b'.repeat(64),documentBinding:identity})};
  const bridge=translator.createRuntimeBridge({taskId,runtime:{sendMessage:async message=>{
    if(message.type==='TRANSLATION_RECEIPT_GET') stats.queries++;
    const result=await service.handle(message,ctx);
    if (loseReply && message.type==='LLM_TRANSLATE_TEXT') throw Error('Message channel closed');
    return {success:true,data:result};
  }}});
  const provider=translator.createTaskProvider({taskId,bridge,captureIdentity:()=>identity});
  await provider.availability();
  await provider.initialize();
  return {stats,provider};
}

test('remote outline uses both slots, matches shuffled short IDs and recovers lost replies without another call',async()=>{
  const {provider,stats}=await titleService({loseReply:true});
  const batches=[headings.slice(0,2),headings.slice(2)];
  const rows=(await Promise.all(batches.map(batch=>provider.translateTitles(batch)))).flat();
  assert.equal(stats.peak,2);
  assert.equal(stats.queries,4);
  assert.deepEqual(stats.wire[0].map(row=>row.sourceKey),['h2','h1']);
  assert.deepEqual(rows.map(row=>row.sourceKey),headings.map(row=>'html\0'+row.sectionId));
  assert.deepEqual(rows.map(row=>row.translatedText),['标题0','标题1','标题2','标题3']);
  await provider.translateTitles(batches[0]);
  assert.equal(stats.calls,2);
});

test('a duplicate model key cannot be assigned to a different heading',async()=>{
  const {provider}=await titleService({badKey:true});
  await assert.rejects(provider.translateTitles(headings),{code:'INVALID_TRANSLATION'});
});

test('identical concurrent batches consume one durable translation',async()=>{
  const {provider,stats}=await titleService();
  const rows=await Promise.all([provider.translateTitles(headings),provider.translateTitles(headings)]);
  assert.deepEqual(rows[0],rows[1]);
  assert.equal(stats.calls,1);
});

function navigationRun(provider, count) {
  const targets=Array.from({length:count},(_,index)=>({...headings[0],sectionId:String(index),sourceTitle:'Heading '+index}));
  const output=new Map(), saves=[],messages=[];
  let concurrent=0,peak=0;
  const c=harness(popup,['runNavigationTitleTranslation','navigationTitleTranslationErrorMessage'],{
    AbortController,setTimeout,clearTimeout,outlineTitleTranslationRun:null,outlineTitleTranslationSequence:0,
    outlineTitleTranslator:provider,outlineTitleTranslatorAvailability:'available',outlineTitleTranslations:output,
    outlineTitleGlossary:null,BrevessLocalTranslator:translator,outlineExpansionKey:(kind,id)=>kind+'\0'+id,
    primeNavigationTitleTranslator(){},updateNavigationTitleTranslationButton(){},ensureNavigationTitleTranslator:()=>provider,
    collectNavigationTitleTranslationTargets:()=>targets,captureNavigationTitleTranslationIdentity:()=>identity,
    isCurrentNavigationTitleTranslationIdentity:()=>true,renderArticleNavigationTree(){},
    currentActiveWorkspaceUiState:()=>[...output.keys()],showStatus:s=>messages.push(s),
    showNavigationTranslationRecovery:()=>{c.recovery=true;},
    persistNavigationTitleWorkspaceRequest:async(type,owner,snapshot)=>{
      if(type!=='NAVIGATION_TRANSLATION_SAVE')return;
      peak=Math.max(peak,++concurrent);
      await new Promise(resolve=>setTimeout(resolve,5));
      saves.push(snapshot);
      concurrent--;
    }
  });
  return {c,saves,output,messages,run:()=>c.runNavigationTitleTranslation(),peak:()=>peak};
}

test('painting the visible outline preserves the admitted run but a changed source cancels it',()=>{
  const snapshot={...identity,nodes:[{sectionId:'1',title:'Results'}]};
  const c=harness(popup,['renderArticleNavigationTree','cancelNavigationTitleTranslation',
    'captureNavigationTitleTranslationIdentity','navigationTitleSourceSignature','collectNavigationTitleTranslationTargets'],{
    currentWorkspaceSnapshot:snapshot,readingNavigationPreview:null,currentPdfSemanticNavigation:null,
    capturePanelContext:()=>({}),normalizePopupPdfSemanticNavigation:()=>null,
    activeWorkspaceView:'navigation',navigationRenderPending:false,primeNavigationTitleTranslator(){},
    document:{getElementById:()=>null},outlineTitleTranslationSequence:0,updateNavigationTitleTranslationButton(){}
  });
  const controller=new AbortController();
  const run=c.outlineTitleTranslationRun={context:c.captureNavigationTitleTranslationIdentity(),controller};
  snapshot.nodes[0].displayTitle='Results\n结果';
  c.renderArticleNavigationTree();
  assert.equal(c.outlineTitleTranslationRun,run);
  assert.equal(controller.signal.aborted,false);
  snapshot.nodes[0].title='Discussion';
  c.renderArticleNavigationTree();
  assert.equal(controller.signal.aborted,true);
  assert.equal(c.outlineTitleTranslationRun,null);
});

test('HTML and PDF prioritize entire Results and Methods trees, including numbered headings and nested subsections',()=>{
  for (const [kind,results,methods] of [
    ['html','Results','Materials & Methods'], ['pdf','III. Results and Discussion','4. STAR★Methods'],
    ['pdf','Findings','Experimental procedures'], ['html','研究结果','材料与方法']
  ]) {
    const node=(sectionId,title,children=[])=>({sectionId,title,children,source:'embedded-outline'});
    const tree=[node('x','Background'),node('m',methods,[node('m1','Cohorts',[node('m2','Statistics')])]),
      node('y','Other methods described elsewhere'),node('r',results,[node('r1','Outcomes',[node('r2','Sensitivity')])])];
    const c=harness(popup,['collectNavigationTitleTranslationTargets'],{
      currentWorkspaceSnapshot:{nodes:tree},currentPdfSemanticNavigation:null,
      normalizePopupPdfSemanticNavigation:()=>kind==='pdf'?{outlineSections:tree}:null
    });
    const items=Array.from(c.collectNavigationTitleTranslationTargets());
    assert.ok(items.every(item=>item.sourceKind===kind));
    assert.deepEqual(items.map(item=>item.prioritySection),['','methods','methods','methods','','results','results','results']);
    assert.equal(items[3].parentTitle,'Cohorts');
    assert.deepEqual(translator.createNavigationTitleBatches(items).flat().map(item=>item.sectionId),
      ['r','m','r1','m1','r2','m2','x','y']);
  }
});

test('both priority sections start together after resume and keep stable request identities',()=>{
  const rows=(prioritySection,n)=>Array.from({length:n},(_,i)=>({...headings[0],prioritySection,
    sectionId:prioritySection+i,sourceTitle:'Title '+i}));
  const r=rows('results',28),m=rows('methods',17),other=rows('',5);
  const all=[...other,...m,...r];
  const batch=translator.createNavigationTitleBatches;
  const keys=groups=>groups.map(group=>group[0].sectionId);
  const full=batch(all);
  assert.deepEqual(keys(full),['results0','methods0','results12','methods12','results24','0']);
  const missing=new Set([...r.slice(12),...m,...other]);
  const resume=batch(all,{missing});
  assert.deepEqual(keys(resume),['results12','methods0','results24','methods12','0']);
  assert.deepEqual(resume[0],full[2]);
  const native=batch(all,{local:true,missing});
  assert.deepEqual(keys(native).slice(0,4),['results12','methods0','results13','methods1']);
  assert.deepEqual(native.slice(-5).flat(),other);
  assert.ok(native.every(group=>group.length===1));
});

test('two title workers allow a slow Results reply, preserve every save and retry only the malformed batch', async()=>{
  const requests=[];
  let firstPass=true,active=0,max=0;
  const fixture=navigationRun({getState:()=>({mode:'global',engineSignature:'test'}),initialize:async()=>{},
    translateTitles:async batch=>{
      const index=requests.length;
      requests.push(batch.map(row=>row.sectionId));
      max=Math.max(max,++active);
      await new Promise(resolve=>setTimeout(resolve,index===0?25:2));
      active--;
      if(firstPass && index===1) return [];
      return translator.navigationTitleBatchItems(batch).reverse().map(item=>({sourceKey:item.sourceKey,translatedText:'已翻译'}));
    }},38);
  await fixture.run();
  assert.equal(max,2);
  assert.equal(fixture.peak(),1);
  assert.equal(fixture.output.size,26);
  assert.equal(fixture.saves.at(-1).length,26);
  firstPass=false;
  await fixture.run();
  assert.equal(requests.length,5);
  assert.deepEqual(requests[4],requests[1]);
  assert.equal(fixture.saves.at(-1).length,38);
  await fixture.run();
  assert.equal(requests.length,5);
});

test('native titles coalesce local writes, flush the tail and stop after consecutive timeouts',async()=>{
  let calls=0;
  const fixture=navigationRun({getState:()=>({mode:'local',engineSignature:'test'}),initialize:async()=>{},
    translate:async()=>{
      if(++calls>16) throw Object.assign(Error(),{code:'TRANSLATION_TIMEOUT'});
      return '本地译文';
    }},70);
  await fixture.run();
  assert.ok(calls>=18 && calls<=19);
  assert.equal(fixture.c.recovery,true);
  assert.equal(fixture.saves.at(-1).length,16);
  assert.ok(fixture.saves.length<8);
  assert.match(fixture.messages.at(-1),/本地翻译超时/);
});

test('a late remote title reply cannot enter the next paper or start further calls',async()=>{
  let calls=0;
  let release;
  const delayed=new Promise(resolve=>{release=resolve;});
  const fixture=navigationRun({getState:()=>({mode:'global',engineSignature:'test'}),initialize:async()=>{},
    translateTitles:async batch=>{
      calls++; await delayed;
      return translator.navigationTitleBatchItems(batch).map(row=>({sourceKey:row.sourceKey,translatedText:'论文甲'}));
    }},48);
  const done=fixture.run();
  await new Promise(resolve=>setImmediate(resolve));
  fixture.c.isCurrentNavigationTitleTranslationIdentity=()=>false;
  release();
  await done;
  assert.equal(calls,2);
  assert.equal(fixture.output.size,0);
  assert.equal(fixture.saves.length,0);
});

test('local outline paints during slow admission and saves one complete snapshot before reporting success',async()=>{
  let release, writes=0, calls=0, paints=0;
  const admitted=new Promise(resolve=>{release=resolve;});
  const fixture=navigationRun({getState:()=>({mode:'local',engineSignature:'test'}),initialize:async()=>{},
    translate:async()=>{calls++;return '本地译文';}},76);
  fixture.c.outlineTitleGlossary={index:{find:()=>[]},signature:'test'};
  fixture.c.renderArticleNavigationTree=()=>{paints++};
  fixture.c.persistNavigationTitleWorkspaceRequest=async(type,owner,rows)=>{
    if (type.endsWith('_ADMIT')) return admitted;
    writes++; assert.equal(rows.length,76);
  };
  const run=fixture.run();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(fixture.output.size,76);
  assert.ok(paints>0 && paints<8);
  assert.equal(writes,0);
  assert.ok(!fixture.messages.some(m=>m.includes('已完成')));
  release();
  await run;
  assert.match(fixture.messages.at(-1),/本机翻译用时 \d+ 毫秒，等待保存确认 \d+ 毫秒/);
  await fixture.run();
  assert.equal(writes,1);
  assert.equal(calls,76);
});

test('missing local save receipt retries persistence without repeating translation',async()=>{
  let writes=0,calls=0;
  const fixture=navigationRun({getState:()=>({mode:'local',engineSignature:'test'}),initialize:async()=>{},
    translate:async()=>{calls++;return '本地译文';}},16);
  fixture.c.outlineTitleGlossary={index:{find:()=>[]},signature:'test'};
  fixture.c.persistNavigationTitleWorkspaceRequest=async type=>{
    if(type.endsWith('_SAVE') && ++writes===1) throw Error('missing receipt');
  };
  await fixture.run();
  assert.match(fixture.messages.at(-1),/未确认/);
  await fixture.run();
  assert.equal(writes,2);
  assert.equal(calls,16);
  assert.match(fixture.messages.at(-1),/就绪/);
});
