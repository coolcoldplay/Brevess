const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const viewer = require('../extension/core/figure-viewer.js');
const {functionSource} = require('./helpers/r28-full07-source');
const script = fs.readFileSync(require.resolve('../extension/core/web-panel-reader.js'),'utf8');
const page = 'https://www.nature.com/articles/example';

test('preview pen and notes share the original Figure and reject stale pages or replaced images', async () => {
  const content = fs.readFileSync(require.resolve('../extension/content.js'), 'utf8');
  const calls = [], image = {}, figure = {figureId:'figure-4',imageElements:[image]};
  let current = true, recheck;
  const ctx = vm.createContext({
    chrome:{runtime:{id:'test'}}, findFigureAnalysisTarget:()=>figure,
    figureOriginalResourceScope:()=>({current:()=>current,originalImages:[{image,imageIndex:0}]}),
    openFigureNoteForTarget:(f,check)=>{recheck=check;calls.push(['note',f.figureId]);},
    showFigureImageViewer:(id,options)=>{calls.push(['pen',id,options.startDrawing]);return {success:true};},
    showManualStatus:(_message,kind)=>calls.push(kind)
  });
  vm.runInContext(functionSource(content,'previewFigureTools'),ctx);
  const action=ctx.previewFigureTools('figure-4');
  await action('notes');
  await action('pen');
  current=false;
  assert.throws(recheck,/图片来源已变化/);
  await action('notes');
  current=true;
  figure.imageElements=[{}];
  await action('pen');
  assert.deepEqual(calls,[['note','figure-4'],['pen','figure-4',true],'error','error']);
});

test('retry only the missing web image, never re-dispatch the provider or silently switch a vision batch', async () => {
  const content = fs.readFileSync(require.resolve('../extension/content.js'), 'utf8');
  const image = {}, figure = {figureId:'f',figureLabel:'Figure 1', imageElements:[image]};
  const admission = {route:{capabilityMode:'vision'}};
  const op = {}, events = [];
  let current = true, failure = 'NETWORK_ERROR', onDelay = () => {};
  const ctx = vm.createContext({
    figureTextGrantFor:()=>null, activeNativePdfStructure:()=>null, figureOperationState:{active:op},
    figureOriginalResourceScope:()=>({key:'page/f', originalImages:[{image}], current:()=>current}),
    FIGURE_IMAGE_PREPARATION_TIMEOUT_MS:24000, prepareFigureImagesForTextChoice:fn=>fn(),
    prepareFigureImages:async (f,a,task,bindings,ms)=>{
      events.push(ms);
      return ms===12000 ? ['pixel'] : Object.assign([],{readFailure:failure});
    },
    requireFigureVisualInput:async images=>images, waitForLocalOperation:async()=>{},
    isCurrentFigureOperation:operation=>operation===op&&!op.cancelled,
    updateFigureProgress:(_,patch)=>events.push(patch.phase),
    cancelledOperationError:()=>Object.assign(Error('cancelled'),{code:'CANCELLED'}),
    setTimeout:fn=>{onDelay();fn();}
  });
  for (const name of ['retryWebFigureRead','preparePdfFigureProductionInput']) {
    vm.runInContext(functionSource(content,name), ctx);
  }
  const run = () => ctx.preparePdfFigureProductionInput(figure,admission,'standard',{skipMissingImage:true});
  assert.equal((await run()).images[0],'pixel');
  assert.deepEqual(events.splice(0),[24000,'figure_image_retrying',12000]);
  failure = 'FIGURE_IMAGE_TOO_LARGE';
  await assert.rejects(run(),{code:'FIGURE_IMAGE_UNAVAILABLE'});
  assert.deepEqual(events.splice(0),[24000]);
  failure = 'FIGURE_IMAGE_TIMEOUT';
  onDelay = () => {current=false;};
  await assert.rejects(run(), {code:'FIGURE_IMAGE_SOURCE_CHANGED'});
  assert.deepEqual(events.splice(0),[24000,'figure_image_retrying']);
  current=true;
  onDelay = () => {op.cancelled=true;};
  await assert.rejects(run(),{code:'CANCELLED'});
  assert.deepEqual(events,[24000,'figure_image_retrying']);
});

test('reusable image bytes require the same live paper, DOM element, URL and Figure', () => {
  const content = fs.readFileSync(require.resolve('../extension/content.js'), 'utf8');
  const element = { isConnected:true }, url = 'https://media.example.org/figure.png';
  const figure = { figureId:'Fig1',imageElements:[element] };
  const record = { key:'page1/Fig1',url,blob:new Blob(['test']) };
  let pageId = 'page1';
  const recentFigureRasters = new Map([[element,record]]);
  const slot = vm.runInNewContext('('+functionSource(content,'webFigureRasterSlot')+')', {
    recentFigureRasters,sharedFigureOriginalResources:new Map(),activeNativePdfStructure:()=>false,
    figureOriginalResourceScope:f=>({key:pageId+'/'+f.figureId,current:()=>true})
  });
  assert.equal(slot(figure,element,[url]),record);
  assert.ok(!slot(figure,element,[url+'?changed']).blob);
  assert.ok(!slot({...figure,figureId:'Fig2'},element,[url]).blob);
  assert.equal(slot(figure,{...element},[url]),null);
  assert.equal(slot({...figure,sourceExternal:true},element,[url]),null);
  pageId='page2';
  assert.ok(!slot(figure,element,[url]).blob);
  element.isConnected=false;
  assert.equal(slot(figure,element,[url]),null);
});

function build(figure) {
  const calls=[];
  const bitmap={naturalWidth:1200,naturalHeight:800};
  const source = {location:{href:page},addEventListener(){},setTimeout(){},clearTimeout(){},
    document:{baseURI:page,createElement:()=>({getContext:()=>({fillRect(){},drawImage(){}}),toDataURL:()=> 'data:image/png;base64,aQ=='})},
    SciLLM:{...viewer,splitFigureCaptionByPanelGroups:()=>[]},
    getFigureViewerInventory:()=>[figure],findFigureAnalysisTarget:id=>id===figure.figureId?figure:null,
    getSavedFigureOriginalAnalysisSource:()=>null,getCanonicalArticleSnapshot:()=>({documentHash:'doc'}),
    loadPreparedFigureSource:async el=>{calls.push(el);return bitmap},releaseFigureImage(){},
    loadFigureImage:async data=>{calls.push(data);return bitmap},
    preparePersistedFigureImages:async f=>f.analysisImages,importedPdfFigureImageRef:()=>null,
    encodeFigureImageVariant:(_source,_edge,rect)=>({rect,dataUrl:'data:image/jpeg;base64,aQ=='}),
    chrome:{runtime:{sendMessage:async request=>request.job ? {result:{fingerprint:'test',panels:[
      {label:'A',rect:{x:0,y:0,width:.5,height:1}}]}} : {rects:{}}}}};
  vm.runInNewContext(script,source);
  return {reader:source.SciLLM.webPanelReader,calls,source};
}

test('Extended Data link and lazy image use one catalog entry, one preview index and the correct crop', async()=>{
  let url='//media.springernature.com/lw685/springer-static/esm/article/Fig6_ESM.jpg';
  const link={isConnected:true,closest:()=>null,ownerDocument:{baseURI:page},
    getAttribute:key=>key==='data-supp-info-image'?url:null};
  const img={isConnected:true,closest:()=>null,getAttribute:()=>null,currentSrc:'https:'+url};
  const id='figure-ed1', figure={figureId:id,figureLabel:'Extended Data Figure 1',imageElements:[link,img],panelHints:['A']};
  const {reader,calls}=build(figure);
  assert.equal(reader.list().length,1);
  const preview=await reader.preview(id);
  assert.equal(preview.images.length,1);
  assert.equal(preview.images[0].dataUrl,'https:'+url);
  assert.equal(preview.images[0].panelIndex,0);
  await reader.warm(id);
  assert.equal((await reader.panelRegions(id,0))[0].label,'A');
  assert.equal((await reader.picture(id,'A',500)).rect.width,.5);
  assert.deepEqual(calls,[link]);
  url=url.replace('Fig6','Fig7');figure.imageElements=[link];
  await reader.warm(id);
  assert.equal(calls.length,2);
});

test('an imported supplementary image is addressable in preview, gallery, and crop and rejects a stale read',async()=>{
  const id='supp-source-s1', figure={figureId:id,figureLabel:'Fig. S1',sourceExternal:true,sourceMaterialId:'source',
    sourceFingerprint:'hash',panelHints:['A'],analysisImages:[{dataUrl:'data:image/png;base64,aQ=='}]};
  const {reader,calls,source}=build(figure);
  assert.equal(reader.list()[0].figureId,id);
  assert.equal((await reader.preview(id)).images[0].panelIndex,0);
  assert.equal((await reader.inspect(id,0)).panels[0].label,'A');
  assert.equal((await reader.panelRegions(id,0))[0].rect.width,.5);
  assert.equal((await reader.picture(id,'A',500)).label,'A');
  assert.deepEqual(calls,[figure.analysisImages[0].dataUrl]);
  source.preparePersistedFigureImages=async f=>{f.sourceFingerprint='replaced';return f.analysisImages};
  await assert.rejects(reader.preview(id),/补充图已变化/);
});

test('long paragraphs keep their end, order, and separate section anchors in navigation',()=>{
  const code=fs.readFileSync(require.resolve('../extension/content.js'),'utf8');
  const read = vm.runInNewContext('('+functionSource(code,'serializeArticleReadingNavigation')+')',{
    normalizeArticleNavigatorText:s=>String(s||''),articleNavigatorState:{},deriveArticleAnalysisSelectionCustomized:()=>false
  });
  const paragraphs=['Opening sentence. '.repeat(312)+'End of paragraph.','Second paragraph.'].map((text,i)=>({
    paragraphId:'p'+i,sectionId:'methods',sourceKey:'anchor'+i,text,displayText:text.replace('End','E<sub>n</sub>d')
  }));
  const rows=read({structure:{nodes:[],revision:2},paragraphs}).paragraphs;
  assert.equal(rows.length,2);
  for(const [i,row] of rows.entries())for(const field of ['paragraphId','text','displayText','sourceKey'])assert.equal(row[field],paragraphs[i][field]);
});

test('workspace-backed supplement uses the verified asset and rejects a replacement during the read', async () => {
  const id = 'supp-s2';
  const figure = {figureId:id, sourceExternal:true, sourceMaterialId:'pdf2',
    imageAssetPath:'pdf/figures/supplemental/s2.png', imageSha256:'a'.repeat(64)};
  const {reader, source} = build(figure);
  source.importedPdfFigureImageRef = f => ({workspacePath:f.imageAssetPath,sha256:f.imageSha256});
  source.readImportedPdfFigureImage = async () => ({dataUrl:'data:image/png;base64,YQ=='});
  assert.equal((await reader.preview(id)).images[0].panelIndex,0);
  assert.equal((await reader.picture(id,'A',500)).label,'A');
  source.readImportedPdfFigureImage = async f => {
    f.imageSha256='b'.repeat(64);
    return {dataUrl:'data:image/png;base64,Yg=='};
  };
  await assert.rejects(reader.preview(id),/补充图已变化/);
});

test('paragraph notes present the whole live quote, reset scrolling after opening, and keep the saved comment', () => {
  const popup = fs.readFileSync(require.resolve('../extension/popup.js'),'utf8');
  const body = {}, nodes = [];
  const quote = {replaceChildren(){nodes.length=0;},appendChild(node){nodes.push(node);}};
  const dialog = {
    querySelector:()=>body,
    showModal(){this.open=true;quote.scrollTop=100;body.scrollTop=40;}
  };
  const input = {focus(){}};
  const elements = {paragraphNoteQuote:quote,paragraphNoteText:input,paragraphNoteDialog:dialog};
  const context = vm.createContext({
    document:{getElementById:id=>elements[id],createTextNode:textContent=>({textContent}),createElement:tag=>({tag})},
    capturePanelContext:()=>({}), currentPdfSemanticNavigation:null, outlineSourceDocumentIdentity:()=> 'paper',
    paragraphNoteFor:()=>({quote:'excerpt',note:'my note'}), requestAnimationFrame:fn=>fn()
  });
  vm.runInContext(functionSource(popup,'appendScientificInlineText')+'\n'+functionSource(popup,'openParagraphNoteEditor'),context);
  for (const id of ['first','second']) {
    const start = id + ' sentence.'.repeat(540);
    context.openParagraphNoteEditor({paragraphId:id,displayText:start+' cm<sup>3</sup>.'},{});
    assert.equal(nodes.map(n=>n.textContent).join(''),start+' cm3.');
    assert.equal(nodes[1].tag,'sup');
    assert.equal(input.value,'my note');
    assert.equal(quote.scrollTop,0);
    assert.equal(body.scrollTop,0);
    dialog.open=false;
  }
});
