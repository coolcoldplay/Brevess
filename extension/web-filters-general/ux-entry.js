(function(){'use strict';if(globalThis.__wfgUXEntry)return;globalThis.__wfgUXEntry=true;const b=chrome;
// A filter owns DOM patches, observers and navigation timers. Tear down that
// entire instance when the URL is disabled; a restored page gets a fresh one.
let unmount;
function applyMode(mode) {
 if(mode==='all'){unmount?.();unmount=null;}
 else if(!unmount)unmount=mount();
}
if(globalThis.BrevessPageAccess?.observePage)globalThis.BrevessPageAccess.observePage(applyMode);
else applyMode('normal');
function mount(){
let page,reading,readingSession=null,readingSourcesSignature=null,pausedPresentation=null;
const engine=WFGEngine.create({document,abstractReceipt:()=>{if(!reading)throw Error('PUBMED_RESULTS_REQUIRED');return reading.abstractReceipt();},shadow:el=>b.dom?.openOrClosedShadowRoot?.(el)||el.shadowRoot,closedCapable:typeof b.dom?.openOrClosedShadowRoot==='function',onChange:e=>{if(e.type==='dynamic'||e.type==='failed')void b.runtime.sendMessage({type:'WFG_UX',command:'OUTLINE_CHANGED'}).catch(()=>{});if(e.type==='navigation'){pausedPresentation=null;page?.clear();void b.runtime.sendMessage({type:'WFG_UX',command:'PAGE_CHANGED'}).catch(()=>{});}}});
if(window===window.top)globalThis.BrevessSnapshotFilterPresentation=()=>{
 const current=engine.archivePresentation(), paused=pausedPresentation?.url===location.href && pausedPresentation.display;
 const tx=current || paused, automatic=reading?.archiveStyles();
 if(!automatic?.size&&!tx?.styles?.size&&!tx?.orders?.size&&!tx?.created?.length)return null;
 const positions=new WeakMap(),added=new Set(tx?.created || []);
 for(const [parent,order] of tx?.orders || []){
  const after=new Map((order.written||[]).map((node,index)=>[node,index]));
  order.before.forEach((node,index)=>{if(node.parentNode===parent&&after.has(node))positions.set(node,[index,after.get(node)]);});
 }
 return node=>{
  if(!automatic?.has(node)&&!tx?.styles?.has(node)&&!positions.has(node)&&!added.has(node))return null;
  const rows=new Map();
  const record=(key,r,beforePriority)=>{
   if(!WFGSchema.PROPS.has(key)&&!WFGSchema.COLOR_PROPS.has(key))return;
   // Only simple, local CSS values belong in an archive's filter controls.
   if([r.before,r.written].some(v=>typeof v!=='string'||v.length>200||/[\\{};@<>]|url\s*\(|image\s*\(|expression|attr\s*\(/i.test(v)))return;
   const value=node.style?.getPropertyValue(key);
   if(value!==r.before&&value!==r.written)return;
   rows.set(key,[key,r.before,beforePriority==='important',r.written]);
  };
  for(const [key,r] of automatic?.get(node)||[])record(key,r,r.priority);
  for(const [key,r] of tx?.styles?.get(node)||[])record(key,r,r.beforePriority);
  return {styles:[...rows.values()],order:positions.get(node),added:added.has(node)};
 };
};
async function send(command,data={}){const r=await b.runtime.sendMessage({type:'WFG_UX',command,...data});if(!r?.ok)throw Error(r?.error||'REQUEST_FAILED');return r.data;}
async function readingCall(command,data={}){const r=await b.runtime.sendMessage({type:'WFG_READING',command,...data});if(!r?.ok)throw Error(r?.error||'READING_FAILED');return r.data;}
// Abstract results update individually; publish one current view per short tick.
let readingNotificationTimer=null,readingNotificationsSuspended=false;
const readingSourceNodes=new WeakMap();let readingSourceNodeSerial=0;
function readingSourceNodeKey(node){if(!node||typeof node!=='object')return 0;if(!readingSourceNodes.has(node))readingSourceNodes.set(node,++readingSourceNodeSerial);return readingSourceNodes.get(node);}
function publishReadingChange(){
 readingNotificationTimer=null;
 if(readingNotificationsSuspended||!reading||!b.runtime?.id)return;
 // A same-document navigation is reconciled by the reading-page observer.
 // Do not announce its previous URL while that reconciliation is pending.
 const readingSnapshot=reading.snapshot();if(readingSnapshot.url!==document.location.href)return;
 // Source hashes identify text; a replacement body still needs new local
 // annotation bindings. These node numbers never leave this closure.
 const signature=JSON.stringify([readingSnapshot.session,(reading.blocks()||[]).map(x=>[x.sourceId,x.sourceHash,readingSourceNodeKey(x.element)])]);if(signature!==readingSourcesSignature){readingSourcesSignature=signature;document.dispatchEvent(new Event('brevess:reading-sources-changed'));}void b.runtime.sendMessage({type:'WFG_UX',command:'OUTLINE_CHANGED'}).catch(()=>{});if(reading&&reading.snapshot().session!==readingSession)void reloadReading().catch(()=>{});
}
function scheduleReadingChange(){if(!readingNotificationsSuspended&&readingNotificationTimer===null)readingNotificationTimer=setTimeout(publishReadingChange,40);}
function suspend(){readingNotificationsSuspended=true;clearTimeout(readingNotificationTimer);readingNotificationTimer=null;}
function resume(){readingNotificationsSuspended=false;scheduleReadingChange();}
window.addEventListener('pagehide',suspend);
window.addEventListener('pageshow',resume);
async function reloadReading(){if(!reading)return;const session=reading.snapshot().session;readingSession=session;try{const config=await readingCall('CONFIG',{session});if(reading?.snapshot().session===session)reading.setConfig(config);}catch(error){if(reading?.snapshot().session===session)reading.configurationError();throw error;}}
if(window===window.top&&globalThis.WFGReadingPage){reading=WFGReadingPage.create({document,loadAbstract:async(pmid,session)=>(await readingCall('ABSTRACT',{pmid,session})).xml,cancelAbstract:session=>void readingCall('CANCEL_ABSTRACTS',{session}).catch(()=>{}),onChange:scheduleReadingChange});globalThis.BrevessPublisherReadingLayout=()=>reading.readingLayout();globalThis.BrevessReadingSources={listBlocks:()=>reading.blocks(),get:ref=>reading.block({...ref,session:reading.snapshot().session})};void reloadReading().catch(()=>{});}
page=WFGUXPage.create({document,engine,onDirect:data=>send('DIRECT',data)});
let disposed=false;
function receive(m,s,reply){if(m?.type!=='WFG_FRAME'||s.id!==b.runtime.id||s.tab)return false;Promise.resolve().then(async()=>{
if(disposed)throw Error('DOCUMENT_CHANGED');
if(m.command==='READING_FIGURE_HD'){
 if(m.session!==engine.session()||window!==window.top)throw Error('DOCUMENT_CHANGED');
 if(typeof globalThis.BrevessReadingFigure!=='function')throw Error('请先在当前论文激活 BREVESS，再加载高清图。');
 return globalThis.BrevessReadingFigure(m.number);
}
if(m.command==='READING_LAYOUT')return reading?.readingLayout(m.capabilitiesOnly===true)||null;
if(m.command==='READING_REFRESH_CONFIG')return reloadReading();
if(m.command==='READING_OUTLINE_DEFAULT'){if(!reading)throw Error('READING_UNAVAILABLE');return reading.setOutlineDefault(m.active,m.session);}
if(m.command==='READING_VIEW'){if(!reading)throw Error('READING_UNAVAILABLE');return reading.setOriginalView(m.original,m.session);}
if(m.command==='READING_LOCATE_SOURCE')return reading.locateSource(m.ref,m.quote);if(m.command==='READING_SELECTION')return reading?.selection()||null;if(m.command==='READING_VALIDATE_PLAN')return reading.validatePlan(m.plan,{reusable:m.reusable!==false});if(m.command==='READING_VALIDATE_MODULE')return reading.validateModule(m.module);if(m.command==='GENERALIZATION_STATUS')return {session:engine.session(),plan:engine.previewPlan(),verified:engine.status()?.verified===true};if(m.command==='READING_SNAPSHOT')return reading?.snapshot()||{groups:[]};if(m.command==='READING_SOURCE')return reading.source(m.ref);if(m.command==='READING_LOCATE')return reading.locate(m.ref);if(m.command==='READING_RELOAD'){engine.undo();reading?.setPreview(false);page.clear();return send('PAGE_CHANGED').then(()=>reloadReading()).then(()=>send('AUTO'));}
if(m.command==='NORMALIZE_PLAN'){if(m.session!==engine.session())throw Error('DOCUMENT_CHANGED');return engine.normalizePlan(m.plan);}
if(m.command==='UX_HEADING_GROUPS')return engine.headingGroups();if(m.command==='UX_OUTLINE')return engine.outlineProjection();if(m.command==='UX_OUTLINE_LOCATE')return engine.locateOutline(m.ref);
if(m.command==='TOOL')return engine.query(m.tool,m.args);
if(m.command==='UX_PICK')return page.pick();if(m.command==='UX_FINISH_PICK')return page.finishPick();
if(m.command==='UX_TARGETS')return page.setTargets(m.targets||[]);
if(m.command==='UX_CLEAR'){page.clear();return true;}
if(m.command==='OPEN')return true;
if(m.command==='LOCATE')return engine.locate(m.target,m.quote,m.evidenceKind);
if(m.command==='UX_LOCATE'){const nodes=engine.resolve(m.target);if(nodes.length!==1)throw Error('TARGET_CHANGED');nodes[0].scrollIntoView({block:'center'});page.setTargets([{target:m.target}]);return true;}
if(m.command==='UNDO'){pausedPresentation=m.rememberDisplay?{url:location.href,display:engine.archivePresentation()}:null;const result=engine.undo();reading?.setPreview(false);return result;}
if(m.command==='COMMIT')return engine.commit();
if(m.command==='ANALYSE'){if(m.session!==engine.session())throw Error('DOCUMENT_CHANGED');return engine.analyse(m.plan);}
if(m.command==='APPLY'){pausedPresentation=null;if(m.plan?.operations.some(op=>op.type==='outline'&&op.extraction)&&reading?.snapshot().reading.outlineDefault)reading.setOutlineDefault(false,reading.snapshot().session);reading?.setPreview(true);try{
 const paragraphs=reading?.sampleParagraphs()||[],before=reading?.measureParagraphs(paragraphs)||0;
 let result=engine.apply(m.plan,m.session,m.mode,m.guard);
 if(m.plan.operations.some(op=>op.type==='pubmedAbstracts')){
  await reading.previewFullAbstracts();
  engine.refresh();
  result=engine.status();
  if(!result||result.session!==m.session)throw Error('DOCUMENT_CHANGED');
 }else reading?.endAbstractPreview();
 const after=reading?.measureParagraphs(paragraphs)||0;
 if(before&&!after){engine.undo();throw Error('READING_BODY_HIDDEN');}
 return before?{...result,textWidth:{before,after}}:result;
}catch(e){reading?.setPreview(false);throw e;}}
throw Error('FRAME_COMMAND_INVALID');
}).then(data=>reply({ok:true,data}),e=>reply({ok:false,error:e.message}));return true;}
b.runtime.onMessage.addListener(receive);
const timer=window===window.top ? setTimeout(()=>send('AUTO').catch(()=>{}),500) : null;
return ()=>{
 disposed=true;
 suspend();
 clearTimeout(timer);
 b.runtime.onMessage.removeListener(receive);
 window.removeEventListener('pagehide',suspend);
 window.removeEventListener('pageshow',resume);
 page.destroy();
 engine.destroy();
 reading?.destroy();
 reading=null;
 if(window===window.top){
  delete globalThis.BrevessSnapshotFilterPresentation;
  delete globalThis.BrevessPublisherReadingLayout;
  delete globalThis.BrevessReadingSources;
 }
};
}
})();
