'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {projectFile} = require('../scripts/project-paths.cjs');
const {sendAiWithReceipt, receiveAiWithReceipt} = require('../extension/core/task-telemetry.js');
const {createOffscreenFetch} = require('../extension/core/offscreen-fetch.js');
const {createProviderTextStream} = require('../extension/providers/provider-utils.js');
const {extractPanelHints} = require('../extension/core/figure-extractor.js');
const {validateAbbreviationTranslationResult} = require('../extension/core/abbreviation-extractor.js');
const {isIndependentFigureFailure,runFigureBatchQueue} = require('../extension/core/figure-concurrency.js');
const sender = {id:'extension',tab:{id:8},frameId:0,documentId:'paper-A'};
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));

function sourceFunction(file, name, context) {
  const source = fs.readFileSync(projectFile(file),'utf8');
  const start = source.search(new RegExp('^(?:async )?function '+name+'\\(', 'm'));
  assert.ok(start>=0);
  return vm.runInNewContext('('+source.slice(start,source.indexOf('\n}',start)+2)+')',context);
}

test('Nature sample-size n must not be added even with structured panel headings',()=>{
  for(const [known,suffix] of [['ABCDEF','; n (independent experiments) = 4.'],
    ['ABCDE','. n (number of cells) = 52.'],['ABCDEFGHI','; n (biological replicates) = 8.']]){
    const legend='a, Control. b, Test'+suffix;
    assert.deepEqual(extractPanelHints(legend,null,[...known]),[...known]);
  }
  const all='ABCDEFGHIJKLMNO';
  assert.deepEqual(extractPanelHints('a–m, Data. n, Data. o, Plot; n (independent experiments) = 3.'),[...all]);
  assert.ok(extractPanelHints('a, Test. b, Test. n) Test.',null,['A','B']).includes('N'));
});
test('a rejected figure never promotes its siblings to failed',async()=>{
  const ok=[];
  await runFigureBatchQueue(13,3,async i=>{
    const failure=[null,{code:'FIGURE_CHECKPOINT_CONFLICT'},
      {code:'FIGURE_CHECKPOINT_PERSIST_FAILED',causeCode:'FIGURE_CHECKPOINT_CONFLICT'},
      {code:'REQUEST_TIMEOUT'}][i];
    if(failure){
      if(!isIndependentFigureFailure(failure,{figureCount:13}))throw Error('batch aborted');
      return;
    }
    ok.push(i);
  });
  assert.deepEqual(ok.sort((a,b)=>a-b),[0,4,5,6,7,8,9,10,11,12]);
  for(const error of [{code:'WRITE_OUTCOME_UNKNOWN'},{code:'CANCELLED'},
    {code:'FIGURE_CHECKPOINT_PERSIST_FAILED',causeCode:'REQUEST_TIMEOUT'},
    {code:'FIGURE_CHECKPOINT_CONFLICT',cleanupPending:true},{code:'AUTH_INVALID'}])
    assert.equal(isIndependentFigureFailure(error,{figureCount:13}),false);
  assert.equal(isIndependentFigureFailure({code:'REQUEST_TIMEOUT'},{figureCount:2,uncertainWrites:1}),false);
});
test('failed image in a vision batch stays local and never silently switches to text',async()=>{
  let prompt=0;
  const prepare=sourceFunction('content.js','preparePdfFigureProductionInput',{
    FIGURE_IMAGE_PREPARATION_TIMEOUT_MS:30000,
    figureTextGrantFor:()=>null,activeNativePdfStructure:()=>null,prepareFigureImagesForTextChoice:f=>f(),
    prepareFigureImages:async f=>f.image?[f.image]:[],requireFigureVisualInput:async images=>{prompt++;return images;}
  });
  const admission={route:{capabilityMode:'vision'}};
  await assert.rejects(prepare({figureLabel:'Fig 2'},admission,'standard',{skipMissingImage:true}),
    {code:'FIGURE_IMAGE_UNAVAILABLE'});
  assert.equal(prompt,0);
  assert.equal((await prepare({image:'image3'},admission,'standard',{skipMissingImage:true})).images[0],'image3');
  await prepare({},admission);
  assert.equal(prompt,2);
});
test('bound inventory, not the raw label list, gates completion',()=>{
  const complete=sourceFunction('content.js','isCompleteFigureAnalysisResult',{
    SciLLM:{resolveFigurePanelInventory:()=>({inventoryMatched:true,panelHints:['A','B']})},
    normalizeRequestedPanelId:value=>value,isUsableFigureAnalysisResult:()=>true
  });
  const r={panels:[{panel:'A'}]};
  assert.equal(complete(r,{panelHints:['A']}),false);
  r.panels.push({panel:'B'});
  assert.equal(complete(r,{panelHints:['A']}),true);
});
test('lost response and short waits only look up the original job, never replay the provider',async()=>{
  let calls=0, reads=0;
  const result=await sendAiWithReceipt(async message=>{
    const response=await receiveAiWithReceipt(message,sender,async payload=>{
      assert.deepEqual(payload,{type:'LLM_ASK_ARTICLE',question:'q'});
      calls++;await pause(18);return {success:true};
    },4);
    if(!reads++)throw Error('A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received');
    assert.deepEqual(Object.keys(message).sort(),['aiLookup','aiReceipt','type']);
    return response;
  },{type:'LLM_ASK_ARTICLE',question:'q'});
  assert.ok(reads>=2);assert.equal(calls,1);assert.equal(result.success,true);
});
test('a navigation, a worker restart and an unknown receipt cannot replay a mutation',async()=>{
  let calls=0;
  const request={action:'regenerateArticleChatTurn',turnId:'t1'};
  await assert.rejects(sendAiWithReceipt(async message=>{
    const response=await receiveAiWithReceipt(message,message.aiLookup?{...sender,documentId:'paper-B'}:sender,
      ()=>{calls++;return {success:true}});
    if(!message.aiLookup)throw Error('The message port closed before a response was received.');
    return response;
  },request),{code:'AI_REPLY_UNCONFIRMED'});
  assert.equal(calls,1);
  const id=crypto.randomUUID();
  assert.equal((await receiveAiWithReceipt({...request,aiReceipt:id,aiLookup:true},sender,()=>{calls++})).aiMissing,id);
  assert.equal(calls,1);
});
test('malformed translations only invalidate their own field, duplicate labels are never guessed',()=>{
  const entries=[['TNF','tumor necrosis factor'],['SA','surface area'],['CSF','cerebrospinal fluid']].map(
    ([abbreviation,fullName])=>({abbreviation,fullName}));
  const data={translations:[
    {abbreviation:'TNF',meaning_zh:'肿瘤坏死因子',definition_zh:'bad'},
    {abbreviation:'CSF',meaning_zh:'脑脊液',definition_zh:'一种液体。'},
    {abbreviation:'SA',meaning_zh:'表面积'},{abbreviation:'SA',meaning_zh:'信号振幅'},
    {abbreviation:'FAKE',meaning_zh:'未知'}
  ]};
  const options={allowPartial:true,fields:['meaningZh','definitionZh']};
  assert.throws(()=>validateAbbreviationTranslationResult(data,entries,options));
  const saved=validateAbbreviationTranslationResult(data,entries,{...options,salvage:true});
  assert.deepEqual(saved.map(item=>item.abbreviation),['TNF','CSF']);
  assert.equal(saved[0].definitionZh,undefined);
  assert.equal(saved[1].definitionZh,'一种液体。');
});
test('batch loss leaves saved rows alone, finishes later rows and respects in-flight manual edits',async()=>{
  const entries=Array.from({length:20},(_,i)=>({abbreviation:'T'+i,fullName:'term '+i}));
  const events=[],writes=[];let calls=0;
  const ctx={abbreviationBinding:()=>({}),isCurrentAbbreviationBinding:()=>true,
    abbreviationTranslationPending:null,hasUsableLlm:()=>true,currentArticleAbbreviationSnapshot:{entries},
    abbreviationPairKey:t=>t.abbreviation,abbreviationDraft:t=>({value:t.manual||'',revision:t.manual?1:0}),
    document:{getElementById:()=>({setAttribute(){},removeAttribute(){}})},
    abbreviationFeedback:t=>events.push(t),sendLlmMessage:async({entries:batch})=>{
      if(++calls===2)throw Object.assign(Error('no receipt'),{code:'AI_REPLY_UNCONFIRMED'});
      entries[17].manual='手填';
      return {translations:batch.map(e=>({...e,meaningZh:'词义'}))};
    },
    persistArticleAbbreviationTranslations:async (patches,options)=>{
      assert.equal(options.onlyEmpty,true);
      for(const p of patches){writes.push(p.abbreviation);Object.assign(entries.find(e=>e.abbreviation===p.abbreviation),p)}
      return {entries};
    }};
  await sourceFunction('popup.js','enrichArticleAbbreviations',ctx)();
  assert.equal(calls,3);assert.equal(writes.length,11);
  assert.equal(writes.includes('T17'),false);
  assert.ok(writes.includes('T19'));assert.match(events.at(-1),/9–16/);
  assert.equal(ctx.abbreviationTranslationPending,null);
});
test('two first requests share offscreen startup, aborting a caller does not cancel the other',async()=>{
  const c=new AbortController();let created=0,located=0,sent=0;
  const fetch=createOffscreenFetch({runtime:{getURL:x=>x,getContexts:async()=>{located++;await pause(5);return[]},
    sendMessage:async()=>{sent++;return{success:true,status:200,body:'ok'}}},
    offscreen:{createDocument:async()=>{created++}}});
  const a=fetch('x',{signal:c.signal}),b=fetch('y');c.abort();
  await assert.rejects(a,{name:'AbortError'});
  assert.equal(await (await b).text(),'ok');
  await assert.rejects(fetch('z',{signal:c.signal}),{name:'AbortError'});
  assert.deepEqual([located,created,sent],[1,1,1]);
});
test('stalled offscreen startup expires and permits the next attempt',async()=>{
  let index=0;
  const fetch=createOffscreenFetch({runtime:{getURL:x=>x,getContexts:()=>++index===1?new Promise(()=>{}):[{}]}},{startupTimeoutMs:8});
  await assert.rejects(fetch.ensureDocument(),/timed out/);
  await fetch.ensureDocument();
});
test('completed SSE is returned even when the gateway does not close the response',async()=>{
  let advanced=false;
  const fetchImpl={stream:async function*(){
    yield {type:'started',status:200};
    yield {type:'chunk',text:'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'};
    advanced=true;
  }};
  const events=await Array.fromAsync(createProviderTextStream({fetchImpl,request:{streamIdleMs:50}}));
  assert.equal(events.at(-1).type,'completed',JSON.stringify(events));assert.equal(advanced,false);
});
test('idle streams with only SSE comments are cancelled, active ones still use the total timeout',async()=>{
  const fetchImpl={stream:async function*(_url,{signal}){
    yield {type:'started',status:200};
    while(!signal.aborted){yield {type:'chunk',text:': keep-alive\n\n'};await pause(4)}
    yield {type:'cancelled'};
  }};
  const events=await Array.fromAsync(createProviderTextStream({fetchImpl,options:{timeoutMs:800},request:{streamIdleMs:18}}));
  assert.equal(events.at(-1).error.code,'REQUEST_TIMEOUT');
});

require('../extension/core/figure-panel-planner.js');
const {auditFigureEvidence,compileFigureAnalysisPrompt,compileFigurePanelBatchPrompt} =
  require('../extension/core/figure-analysis.js');
const example = {figureId:'example',panelHints:['A','B'],
  caption:'a, Average latency decreased (n = 7, P = 0.02). b, Activity increased (n = 8; P > 0.05).'};
const review = (panel, directObservation, extra={},basis='caption_context')=>auditFigureEvidence(
  {basis,panels:[{panel,directObservation,observationSource:'caption_statement',...extra}]},example).map(i=>i.kind);

test('standard source-first compilers keep the response contract with less repetition and no missing evidence',()=>{
  for(const visualInput of [true,false]) for(const compile of [compileFigureAnalysisPrompt,compileFigurePanelBatchPrompt]) {
    const base = compile(example,{visualInput});
    const active = compile(example,{visualInput,evidenceFirst:true});
    assert.deepEqual(active.responseSchema,base.responseSchema);
    assert.ok(active.systemPrompt.length < base.systemPrompt.length * .65);
    assert.match(active.systemPrompt,/PER_PANEL_SOURCE_AUDIT/);
    assert.match(active.systemPrompt,/未显著不等于等效/);
    assert.match(active.systemPrompt,/充分/);
    assert.match(active.systemPrompt,visualInput ? /看清的像素/ : /没有图片像素/);
    assert.deepEqual(JSON.parse(active.userPrompt).expected_panel_labels,['A','B']);
    assert.deepEqual(compile(example,{visualInput,evidenceFirst:true,analysisDepth:'deep'}),
      compile(example,{visualInput,analysisDepth:'deep'}));
  }
});
test('local review catches cross-panel statistics, sign, strength, and missing image claims without model calls',()=>{
  assert.deepEqual(review('A','平均潜伏期降低，n=8，P>0.05。'),['value']);
  assert.deepEqual(review('A','平均潜伏期升高。'),['direction']);
  assert.deepEqual(review('B','活动显著提高。'),['significance']);
  assert.deepEqual(review('B','从图中可见高峰。'),['pixels']);
  assert.deepEqual(review('B','呈正相关。',{localInference:'因此 X 直接导致 Y。'}),['causality']);
  assert.deepEqual(review('A','用药 70 mg/kg。'),['value']);
});
test('local review does not negate body-only or visual evidence, tentative findings or supported nulls',()=>{
  assert.deepEqual(review('A','平均潜伏期下降，n=7，P = 0.02。'),[]);
  assert.deepEqual(review('B','未见显著提高，P>0.05。'),[]);
  assert.deepEqual(review('A','未能确定是否增加。'),[]);
  assert.deepEqual(review('A','具相关性。',{localInference:'现有结果无法证明因果关系。'}),[]);
  assert.deepEqual(review('A','正文给出 n = 10。',{observationSource:'body_statement'}),[]);
  assert.deepEqual(review('A','从图中可见升高，n=23。',{observationSource:'image_observation'},'vision_text'),[]);
});
test('one click uses per-figure text only when necessary and never on a completely empty source',async()=>{
  const grants=[];
  const prepare=sourceFunction('content.js','preparePdfFigureProductionInput',{
    figureTextGrantFor:()=>null,activeNativePdfStructure:()=>null,prepareFigureImagesForTextChoice:f=>f(),
    FIGURE_IMAGE_PREPARATION_TIMEOUT_MS:30000,recordExplicitFigureTextGrant:(f,a,d,explicit)=>grants.push([f.figureId,explicit]),
    prepareFigureImages:async f=>f.image?[f.image]:[],requireFigureVisualInput:async i=>i
  });
  const run=f=>prepare(f,{route:{capabilityMode:'vision'}},'standard',{autoFigures:true});
  await assert.rejects(run({figureId:'empty'}),{code:'FIGURE_IMAGE_UNAVAILABLE'});
  assert.equal((await run({figureId:'A',caption:'caption only'})).images.length,0);
  assert.deepEqual((await run({figureId:'B',image:'image'})).images,['image']);
  assert.deepEqual(grants,[['A',true]]);
});
test('image preparation can run ahead while the shared service still limits concurrent model calls',async()=>{
  const {createFigureDispatchScheduler}=require('../extension/core/figure-concurrency.js');
  const pool=createFigureDispatchScheduler(),route={providerId:'deepseek'};
  let active=0,prepared=0,peak=0,peakPrepared=0;
  const order=[];
  await runFigureBatchQueue(48,6,async index=>{
    order.push(index);
    peakPrepared=Math.max(peakPrepared,++prepared);
    await pause(1);
    const release=await pool.acquire(route);
    prepared--;
    peak=Math.max(peak,++active);
    assert.ok(active<=pool.limit(route));
    await pause(3);
    active--;
    release(true)?.();
    return {limit:pool.limit(route)};
  },0,{pipeline:true,costs:Array.from({length:48},(_,i)=>i)});
  assert.equal(peak,6);
  assert.ok(peakPrepared>=4);
  assert.deepEqual(order.slice(0,4),[0,1,47,46]);
  assert.equal(new Set(order).size,48);
});
test('backpressure from writes drains image preparation before ramping up again',async()=>{
  const startCounts=[];
  let active=0;
  await runFigureBatchQueue(12,6,async i=>{
    startCounts.push(++active);
    await pause(2);
    active--;
    return {limit:5,queueWaitMs:i===0?2500:20};
  },0,{pipeline:true});
  assert.deepEqual(startCounts.slice(0,7),[1,2,3,4,1,1,1]);
  assert.ok(startCounts.at(-1)>1);
});


test('only a real crop may be supplied to the panel image shortcut, no silent text or whole-image fallback',async()=>{
  let variants=[],accepted=0;
  const prepare=sourceFunction('content.js','prepareFigurePanelProductionInput',{
    figureTextGrantFor:()=>null,activeNativePdfStructure:()=>null,prepareFigureImagesForTextChoice:f=>f(),
    prepareFigurePanelImageVariants:async()=>variants,
    requireFigureVisualInput:async v=>{accepted++;return v;}
  });
  const run=(mode='vision')=>prepare({figureId:'figure-1'},'B',{route:{capabilityMode:mode}},'figure_panel_interpretation',true);
  await assert.rejects(run('caption_text_only'),{code:'PANEL_VISION_REQUIRED'});
  await assert.rejects(run(),{code:'PANEL_CROP_REQUIRED'});
  variants=[{inputMode:'figure_image',pixelsSupplied:true},{inputMode:'panel_crop',pixelsSupplied:false}];
  await assert.rejects(run(),{code:'PANEL_CROP_REQUIRED'});
  assert.equal(accepted,0);
  variants.push({inputMode:'panel_crop',pixelsSupplied:true});
  assert.deepEqual((await run()).imageVariants,[variants.at(-1)]);
  assert.equal(accepted,1);
});

test('single-panel validation binds the Figure ID and only the selected Panel even with a broader inventory',()=>{
  const {createRuntimeTaskContract}=require('../extension/core/operation-control.js');
  const figure={figureId:'figure-2',panelHints:['B']};
  const operation={operationId:'test-target',generation:1,workspaceLifecycle:2};
  const init=sourceFunction('content.js','initializeRuntimeFigureTask',{
    SciLLM:{createRuntimeTaskContract,resolveFigurePanelInventory:()=>({inventoryMatched:true,panelHints:['A','B']})},
    contentDocumentIdentity:'test-doc',hashArticleChatParagraphText:()=> 'sig',buildFigureInputHash:()=> 'hash',
    recordRuntimeFigureStage:()=>{}
  });
  const task=init(operation,[figure],'standard','B');
  assert.deepEqual([...operation.frozenPanelScopes.get(figure.figureId)],['B']);
  assert.throws(()=>task.apply(task.capture(),{status:'saving',eventSequence:2,committedIds:['figure-3']}),{code:'TASK_SCOPE_CHANGED'});
  task.apply(task.capture(),{status:'saving',eventSequence:2,committedIds:['figure-2']});
  assert.equal(task.snapshot().completedUnits,1);
});

test('single crop updates preserve evidence group, overview, sibling, notes and reviewed fields',()=>{
  const w=require('../extension/core/figure-workspace.js');
  const figure={figureId:'figure-1',figureLabel:'Figure 1',panelHints:['A','B']};
  const draft=w.mergeModelIntoFigureWorkspaceDraft(w.createFigureWorkspaceDraft([figure]),figure,{
    ...figure,coreConclusion:'whole',panels:[{panel:'A',purpose:'old',directObservation:'old'},{panel:'B',purpose:'sibling'}],
    panelGroups:[{panels:['A','B'],groupGoal:'goal',groupConclusion:'group'}]});
  const before=draft.figures['figure-1'];
  const reviewed={value:'manual',humanReviewed:true,editedAt:100};
  before.panels.A.purpose={...reviewed};
  before.panels.A.note={...reviewed};
  const after=w.mergeModelIntoFigureWorkspaceDraft(draft,figure,{
    ...figure,coreConclusion:'unrelated',panels:[{panel:'A',purpose:'model',directObservation:'new'}]
  },true).figures['figure-1'];
  assert.equal(before.evidenceBlocks.length,1);
  assert.deepEqual(after.evidenceBlocks,before.evidenceBlocks);
  assert.deepEqual(after.overview,before.overview);
  assert.deepEqual(after.panels.B,before.panels.B);
  assert.deepEqual(after.panels.A.note,reviewed);
  assert.deepEqual(after.panels.A.purpose,reviewed);
  assert.equal(after.panels.A.directObservation.value,'new');
});

test('a saved crop overrides text-only figure metadata for exactly one Panel',()=>{
  const read=sourceFunction('popup.js','panelReadingSource',{});
  const f={panelAnalyses:{B:{inputBasis:{inputMode:'panel_crop',pixelsSupplied:true}}}};
  assert.equal(read(f,{basis:'caption_context'},{panel:'A'}),'text');
  assert.equal(read(f,{basis:'caption_context'},{panel:'B'}),'crop');
  assert.equal(read(f,{basis:'vision_text'},{panel:'A'}),'');
});

test('each glossary edit writes only its own asset, failed or deferred writes roll back',async()=>{
  const writes=[], events=[];
  let response={saved:true};
  const context={articleWorkspaceLifecycleGeneration:9, currentArticleWorkspace:null, articleAbbreviationState:{items:[]},
    articleAbbreviationMutationQueue:Promise.resolve(), assertCurrentArticleWorkspaceLifecycle:id=>assert.equal(id,9),
    admitArticleWorkspacePersistence:async()=>({workspaceId:'w'}),
    readArticleAbbreviationCheckpoint:async()=>({revision:5}),
    getPublicArticleAbbreviationSnapshot:()=>context.articleAbbreviationState,
    SciLLM:{normalizeArticleAbbreviationState:x=>x},notifyArticleAbbreviationsChanged:kind=>events.push(kind),
    persistWorkspaceAssetCheckpoint:async(path,content,options)=>{
      assert.equal(options.expectedRevision,5);
      assert.equal(options.createOnly,false);
      writes.push([path,content,options.expectedLifecycle,options.force]);
      return response;
    }};
  const save=sourceFunction('content.js','persistArticleAbbreviationMutation',context);
  const first={items:['A']};
  assert.equal(await save(()=>first,'first'),first);
  assert.deepEqual(writes,[['annotations/abbreviations.json',first,9,true]]);
  for(const flag of ['deferred','frozen','notRequested']){
    response={saved:false,[flag]:true};
    await assert.rejects(save(()=>({items:['B']}),'failed'),/尚未保存/u);
    assert.equal(context.articleAbbreviationState,first);
  }
  assert.deepEqual(events,['first']);
  context.currentArticleWorkspace={transient:true};
  await assert.rejects(save(()=>({items:['C']}),'session'),/尚未保存/u);
  assert.equal(context.articleAbbreviationState,first);
});

test('a lost glossary or chat index receipt needs an exact durable match to the same paper',async()=>{
  for(const relativePath of ['annotations/abbreviations.json','chat/index.json']){
    const workspace={workspaceId:'w',workspaceGeneration:3};
    const message={...workspace,relativePath,content:{rows:[1]}};
    const asset={relativePath,revision:5,content:{rows:[1]}};
    const read=sourceFunction('content.js','readCommittedPdfIndexAsset',{
      currentArticleWorkspace:workspace,articleWorkspaceLifecycleGeneration:8,
      chrome:{runtime:{sendMessage:async m=>{
        assert.equal(m.type,'ARTICLE_WORKSPACE_GET_ASSET');
        return {success:true,data:{workspaceGeneration:3,asset}};
      }}}
    });
    assert.equal((await read(message,8)).readBack,true);
    assert.equal(await read(message,7),null);
    assert.equal(await read({...message,workspaceId:'other'},8),null);
    assert.equal(await read({...message,requireDirectoryPersistence:true},8),null);
    assert.equal(await read({...message,content:{rows:[2]}},8),null);
  }
});

test('saved glossary reopens on its own paper, wrong-generation and stale reads never replace it',async()=>{
  const workspace={workspaceId:'a',workspaceGeneration:3};
  const asset={workspaceGeneration:3,revision:7,content:{translations:['A']}};
  const ctx={articleWorkspaceSaveFrozen:false,currentArticleWorkspace:workspace,articleAbbreviationState:null,
    articleWorkspaceAssetFingerprints:new Map(),articleWorkspaceAssetFingerprint:JSON.stringify,
    SciLLM:{normalizeArticleAbbreviationState:x=>x},assertCurrentArticleWorkspaceLifecycle:n=>assert.equal(n,5),
    getWorkspaceAssetCheckpoint:async (path,options)=>{
      assert.equal(path,'annotations/abbreviations.json');
      assert.equal(options.includeWorkspaceGeneration,true);
      return asset;
    }};
  const read=sourceFunction('content.js','readArticleAbbreviationCheckpoint',ctx);
  await read(workspace,5);
  assert.equal(ctx.articleAbbreviationState.translations[0],'A');
  asset.workspaceGeneration=2;asset.content={translations:['B']};
  await assert.rejects(read(workspace,5),/版本已变更/u);
  asset.workspaceGeneration=3;ctx.currentArticleWorkspace={...workspace,workspaceId:'b'};
  await assert.rejects(read(workspace,5),/版本已变更/u);
  assert.equal(ctx.articleAbbreviationState.translations[0],'A');
});
test('a chat save bypasses a pending image write while restore still waits for both',async()=>{
  let finish;
  const image=new Promise(resolve=>{finish=resolve;});
  const ctx={articleWorkspaceMutationTail:image,articleChatWriteTail:Promise.resolve(),articleGlossaryWriteTail:Promise.resolve()};
  const track=sourceFunction('content.js','trackReaderWrite',ctx);
  const saved=track(ctx.articleChatWriteTail.then(()=>true),'chat');
  assert.equal(await saved,true);
  await track(ctx.articleGlossaryWriteTail.then(()=>true),'glossary');
  assert.equal(ctx.articleWorkspaceMutationTail.restorePending,true);
  finish();
  await ctx.articleWorkspaceMutationTail;
  assert.equal(ctx.articleWorkspaceMutationTail.restorePending,false);
});


test('history across body revisions requires the same web owner and a verified quotation in every block',()=>{
  const matches=sourceFunction('content.js','matchesSavedWebAnswer',{
    SciLLM:require('../extension/core/article-chat-citations.js')
  });
  const quote='A unique exact quote.';
  const snapshot={url:'https://example.org/paper',documentId:'a',documentHash:'second',revision:2,
    paragraphs:[{paragraphId:'one',sourceKey:'one',text:quote}]};
  const evidence={sourcePageUrl:snapshot.url,documentId:'a',documentHash:'first',paragraphId:'one',quote};
  const turn={status:'completed',intent:'answer',answerBlocks:[{evidence:[evidence]}]};
  assert.equal(matches(turn,snapshot,'a'),true);
  for(const change of [{documentId:'b'},{sourcePageUrl:'https://example.org/other'},{quote:'missing'}])
    assert.ok(!matches({...turn,answerBlocks:[{evidence:[{...evidence,...change}]}]},snapshot,'a'));
  assert.ok(!matches({...turn,answerBlocks:[...turn.answerBlocks,{evidence:[]}]},snapshot,'a'));
  assert.ok(!matches({...turn,readerJob:{id:'1'}},snapshot,'a'));
  assert.ok(!matches(turn,{...snapshot,structure:{adapterId:'pdf-native'}},'a'));
  assert.ok(!matches({...turn,status:'generating'},snapshot,'a'));
});
