'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { functionSource } = require('./helpers/r28-full07-source.js');
const source = fs.readFileSync(require.resolve('../extension/content.js'), 'utf8');
const popup = fs.readFileSync(require.resolve('../extension/popup.js'), 'utf8');
require('../extension/core/figure-extractor.js');
const api = {
  ...require('../extension/core/figure-workspace.js'),
  ...require('../extension/core/figure-result-binding.js'),
  ...require('../extension/core/paper-reading.js'),
  ...require('../extension/core/supplemental-materials.js'),
  normalizeWorkspaceCanonicalUrl: x => x
};
const inventoryPath = 'figures/inventory.json';
const materialId = 'sup-1';
const supplementPath = api.supplementalFigureAssetPath(materialId);
const workspace = { workspaceId: 'workspace:'+'a'.repeat(64), workspaceGeneration: 2,
  contentHash: 'b'.repeat(64), canonicalUrl: 'https://article.test/one' };
const trigger = row => ({ figureId: row.figureId, clearedAt: row.analysisClearedAt || 0,
  operations: [row.standard?.operationId || '', row.deep?.operationId || '', row.pendingStandard?.operationId || '', ''] });
const production = source.slice(source.indexOf('const clearableFigureAnalysisFields = '),
  source.indexOf('async function updateFigureAnalysisResultEdits(')) +
  ['createInitialFigureAnalysisStatus','assertCurrentFigureWorkspaceEditTarget','confirmImportedSupplementalFigureCheckpointOwners',
    'importedSupplementalFigureCheckpointBindings','confirmFigureCheckpointOperationCancelled','reconcileSupplementalFigureReplicaPair',
    'persistFigureInventoryWithCasMutation'].map(name => {
    const start = source.search(new RegExp('^(?:async )?function ' + name + '\\(', 'm'));
    return source.slice(start, source.indexOf('\n}', start) + 2);
  }).join('\n');
function row(id, label) {
  const standard = {figureId:id, operationId:'op-'+id, analysisDepth:'standard', figureQuestion:'why',
    coreConclusion:'finding', panels:[{panel:'A', purpose:'check'}]};
  return {figureId:id, figureLabel:label, standard, modelStandard:standard, panelHints:['A'],
    caption:'caption', hasImage:true, panelAnalyses:{A:{purpose:'check'}}, manualEdits:{standard:{fields:{coreConclusion:'my revision'}}},
    panelFollowupHistories:{A:[{question:'mine'}]}, figureInputHash:'abcd1234'};
}
function harness() {
  const rows = [row('figure-1','Figure 1'),row('figure-2','Figure 2'),
    {...row('supp-sup-1-s1','Figure S1'), sourceExternal:true, sourceMaterialId:materialId, isSupplemental:true,
      identityRevision:1, analysisImages:[{dataUrl:'original'}]}];
  const assets = new Map([
    [inventoryPath, {revision:4,contentHash:'4',content:{schemaVersion:1,figures:structuredClone(rows),analyzedFigureCount:3}}],
    [supplementPath, {revision:8,contentHash:'8',content:{schemaVersion:1,materialId,figures:structuredClone(rows.slice(2)),analyzedFigureCount:1}}]
  ]);
  let draft = api.createFigureWorkspaceDraft(rows);
  for (const item of rows) draft = api.mergeModelIntoFigureWorkspaceDraft(draft, item, item.standard);
  const log = [];
  const controller = {
    getDraft: () => draft, getCheckpoint: () => ({}), isDirty: () => false,
    async clearModelResults(ids, settings) {
      settings.preCommit();
      assert.equal(settings.expectedRevision, draft.revision);
      draft = api.clearFigureWorkspaceModelResults(draft, ids);
      log.push('draft');
      return {success:true};
    }
  };
  const h = vm.createContext({
    structuredClone, SciLLM:api, currentArticleWorkspace:workspace, figureOperationState:{active:null}, crossFigureLogicPromise:null,
    figureWalkthroughState:new Map(rows.map(row=>[row.figureId, row])),
    figureProgressById:new Map(rows.map(row=>[row.figureId, {completed:true}])),
    figureWorkspaceInventory:structuredClone(rows.slice(0,2)), figureWorkspaceDraftController:controller, figureWorkspaceDraft:draft,
    supplementalFigureAssets:[assets.get(supplementPath).content], figureAnalysisStatus:{},
    assertCurrentArticleWorkspaceLifecycle: n=>assert.equal(n,7), admitArticleWorkspacePersistence:async()=>workspace,
    ensureFigureWorkspaceDraftController:async()=>controller, buildFigureWorkspaceSnapshot:()=>({figures:rows}),
    getWorkspaceAssetCheckpoint:async path=>structuredClone(assets.get(path)),
    persistWorkspaceAssetCheckpoint:async (path, content, options)=>{
      options.commitGuard?.();
      const prev=assets.get(path);
      assert.equal(options.expectedRevision, prev.revision);
      assert.equal(options.expectedContentHash, prev.contentHash);
      assets.set(path, {revision:prev.revision+1,contentHash:String(prev.revision+1),content:structuredClone(content)});
      log.push(path);
      return {saved:true};
    },
    normalizeRestoredFigureWorkspace:structuredClone, invalidateCrossFigureLogic:()=>log.push('invalidated'),
    notifyFigureWorkspaceStateChanged:event=>log.push(event)
  });
  vm.runInContext(production,h);
  const request = {workspaceTarget:workspace,workspaceLifecycle:7,targets:rows.map(trigger),expectedRevision:draft.revision};
  return {h, rows, assets, request, log};
}

test('one figure removes AI results, preserves revisions, follow-ups, untouched rows and survives a stale save', async()=>{
  const {h, rows, assets, request, log}=harness();
  const original=structuredClone(assets.get(inventoryPath).content);
  const originalLivePdfRow=h.figureWorkspaceInventory[0];
  request.targets.length=1;
  const result=await h.clearFigureAnalysisResults(request);
  assert.equal(result.count,1);
  assert.deepEqual(log,['draft',inventoryPath,'invalidated','figure_results_cleared']);
  assert.equal(h.figureWalkthroughState.has('figure-1'),false);
  assert.equal(h.figureWorkspaceInventory[0],originalLivePdfRow);
  assert.equal(h.figureProgressById.has('figure-1'),false);
  assert.equal(h.figureProgressById.has('figure-2'),true);
  assert.equal(h.restoredFigureWorkspaceSnapshot.figures[0].standard,undefined);
  const inventory=assets.get(inventoryPath).content;
  assert.equal(inventory.analyzedFigureCount,2);
  assert.deepEqual(inventory.figures[0].manualEdits,rows[0].manualEdits);
  assert.deepEqual(inventory.figures[0].panelFollowupHistories,rows[0].panelFollowupHistories);
  assert.deepEqual(inventory.figures.slice(1),rows.slice(1));
  assert.ok(inventory.figures[0].analysisClearedAt>0);
  await h.persistFigureInventoryWithCasMutation(original);
  const persisted=assets.get(inventoryPath).content;
  assert.equal(persisted.figures[0].standard,undefined);
  assert.equal(persisted.figures[0].panelAnalyses,undefined);
  const fresh=structuredClone(rows[0]);
  fresh.analysisClearedAt=inventory.figures[0].analysisClearedAt;
  fresh.standard.operationId='op-new';
  await h.persistFigureInventoryWithCasMutation({schemaVersion:1,figures:[fresh]});
  assert.equal(assets.get(inventoryPath).content.figures[0].standard.operationId,'op-new');
});

test('all figures clear with one primary write, preserve the supplementary image and reject pre-reset replica results', async()=>{
  const {h, rows, assets, request, log}=harness();
  assert.equal((await h.clearFigureAnalysisResults(request)).count,3);
  assert.deepEqual(log,['draft',inventoryPath,supplementPath,'invalidated','figure_results_cleared']);
  assert.equal(assets.get(inventoryPath).content.analyzedFigureCount,0);
  const reset=assets.get(supplementPath).content.figures[0];
  assert.deepEqual(reset.analysisImages,rows[2].analysisImages);
  assert.equal(reset.modelStandard,undefined);
  assert.equal(h.supplementalFigureAssets[0].figures[0].standard,undefined);
  const synced=h.reconcileSupplementalFigureReplicaPair(rows[2],reset);
  assert.equal(synced.primary.standard,undefined);
  assert.equal(synced.primary.analysisClearedAt,reset.analysisClearedAt);
});

test('draft-only and partial results are cleared; orphaned generated status cannot force a replay',async()=>{
  const {h, rows, assets, request}=harness();
  const pending=rows[0];
  pending.pendingStandard=pending.modelStandard;
  delete pending.standard;
  delete pending.modelStandard;
  assets.get(inventoryPath).content.figures=[pending];
  request.targets=[trigger(pending),trigger(rows[1])];
  assert.equal((await h.clearFigureAnalysisResults(request)).count,2);
  const reset=assets.get(inventoryPath).content.figures;
  assert.equal(reset[0].pendingStandard,undefined);
  assert.equal(reset[1].modelStandard,undefined);
  assert.equal(h.figureWorkspaceDraft.figures[rows[1].figureId].overview.coreConclusion.value,'');
});

test('refuse switched source, changed result, stale draft or running analysis without writing',async()=>{
  for (const change of [
    ({request})=>request.workspaceTarget={...workspace,workspaceGeneration:3},
    ({request})=>request.targets[1].operations[0]='another',
    ({request})=>request.expectedRevision++,
    ({h})=>h.figureOperationState.active={operationId:'busy'},
    ({assets})=>assets.get(inventoryPath).content.figures[0].standard.operationId='newer'
  ]) {
    const t=harness();change(t);
    await assert.rejects(t.h.clearFigureAnalysisResults(t.request));
    assert.deepEqual(t.log,[]);
  }
});

test('failed or unconfirmed writes are never acknowledged as deleted',async()=>{
  const t=harness();
  t.h.persistWorkspaceAssetCheckpoint=async()=>({saved:true});
  await assert.rejects(t.h.clearFigureAnalysisResults(t.request),/部分结果/);
  assert.equal(t.h.figureWalkthroughState.has('figure-1'),true);
  assert.deepEqual(t.log,['draft']);
});

test('an older linked PDF cannot resurrect cleared HTML results, including the projected draft',()=>{
  const {h,rows}=harness();
  const reset=h.clearFigureModelRow(rows[0],2);
  const linked=api.projectPaperFigures({figures:[reset,rows[1]],draft:{figures:{}}},
    [{documentId:'pdf',figureUpdatedAt:1,figures:rows,draft:{figures:{'figure-1':{overview:{coreConclusion:'old'}}}}}],'html');
  assert.equal(linked.figures[0].standard,undefined);
  assert.equal(linked.figures[0].panelAnalyses,undefined);
  assert.equal(linked.draft.figures['figure-1'],undefined);
  assert.ok(linked.figures[1].standard);
  assert.equal(linked.paperUnmatched.length,1);
});

test('single figure overrides multi-selection and cancel never initiates a deletion',async()=>{
  const {rows}=harness();
  const dialog={showModal(){this.returnValue='cancel';this.cb();},addEventListener(type,cb){this.cb=cb;}};
  const h=vm.createContext({SciLLM:api, currentWorkspaceSnapshot:{figures:{figures:rows}},
    figureSelectedIds:new Set(['figure-2','supp-sup-1-s1']),deletingFigureResults:false,
    figureAnalysisState:{},hasRunningFigureProgress:()=>false,crossFigureLogicRunning:false,
    figureWorkspaceRenderCoordinator:{getState:()=>({})},captureFigureWorkspaceEditContext:()=>({}),
    capturePanelContext:()=>({}),figureBadgeNumber:row=>row.figureId.split('-').at(-1),document:{getElementById:()=>dialog}});
  vm.runInContext(['hasDeletableFigureResult','figureResultsToDelete','requestFigureResultDeletion']
    .map(name=>functionSource(popup,name)).join('\n'),h);
  assert.equal(h.figureResultsToDelete().length,2);
  assert.equal(h.figureResultsToDelete('figure-1').length,1);
  assert.equal(h.figureResultsToDelete('figure-1')[0].figureId,'figure-1');
  await h.requestFigureResultDeletion('figure-1');
  h.figureSelectedIds.clear();
  assert.equal(h.figureResultsToDelete().length,3);
});

test('deleting after a re-run advances the reset and preserves both manual edits and panel discussion',async()=>{
  const {h, rows, request, assets}=harness();
  request.targets.length=1;
  await h.clearFigureAnalysisResults(request);
  const first=assets.get(inventoryPath).content.figures[0];
  const rerun=structuredClone(rows[0]);
  rerun.analysisClearedAt=first.analysisClearedAt;
  rerun.standard.operationId='second-analysis';
  rerun.manualEdits.standard.fields.coreConclusion='my second correction';
  rerun.panelFollowupHistories.A.push({question:'my second question'});
  await h.persistFigureInventoryWithCasMutation({schemaVersion:1,figures:[rerun]});
  rows[0]=rerun;
  request.targets=[trigger(rerun)];
  request.expectedRevision=h.figureWorkspaceDraft.revision;
  await h.clearFigureAnalysisResults(request);
  const last=assets.get(inventoryPath).content.figures[0];
  assert.ok(last.analysisClearedAt>first.analysisClearedAt);
  assert.equal(last.standard,undefined);
  assert.equal(last.manualEdits.standard.fields.coreConclusion,'my second correction');
  assert.deepEqual(last.panelFollowupHistories.A,rerun.panelFollowupHistories.A);
  await h.persistFigureInventoryWithCasMutation({schemaVersion:1,figures:[rerun]});
  assert.equal(assets.get(inventoryPath).content.figures[0].modelStandard,undefined);
});

test('offline HTML extraction retains the archived source without showing its deleted model result',async()=>{
  const {h,rows,request}=harness();
  request.targets.length=1;
  await h.clearFigureAnalysisResults(request);
  h.activeSavedArticleDocument=()=>({snapshot:{figures:{figures:rows}}});
  h.document={};
  h.SciLLM={...api,extractArticleFigures:()=>[]};
  vm.runInContext(functionSource(source,'extractCurrentArticleFigures'),h);
  const offline=h.extractCurrentArticleFigures([]);
  assert.equal(offline[0].standard,undefined);
  assert.equal(offline[0].caption,rows[0].caption);
  assert.equal(offline[0].figureId,rows[0].figureId);
  assert.ok(offline[1].standard);
  assert.ok(rows[0].standard);
});

test('right-click stop requests the same scoped cancellation as the batch tab, including after sidebar reopen', async()=>{
  for (const reopened of [false,true]) {
    const context = {tabId:7,key:'paper',url:'https://example.org/article'};
    const task = {operationId:'figure-retry',documentId:'paper',backendDocumentId:'doc',epoch:3,
      backendModule:'figures',workspaceLifecycle:5,busy:true};
    const intents=new Map(), sent=[];
    if (!reopened) intents.set('paper|figures',{module:'figures',task,context,operationId:task.operationId,
      busy:true,analysisDispatched:true});
    let polls=0;
    const h = vm.createContext({
      sidebarBatchIntents:intents,sidebarRuntimeTasks:{get:()=>task},
      capturePanelContext:()=>context,queryPanelTargetTab:async()=>({id:7}),
      isCurrentPanelContext:c=>c===context,sidebarTaskDocumentId:()=>'paper',
      renderSidebarBatchActions(){},pollSidebarRuntimeTasks(){polls++;},
      async sendTabMessage(tab,message){sent.push([tab,message]);return {success:true};},
      acceptSidebarRuntimeTask(){}
    });
    vm.runInContext(['sidebarBatchKey','stopCurrentSidebarBatch','stopSidebarBatchIntent','controlActiveAnalysis']
      .map(name=>functionSource(popup,name)).join('\n'),h);
    await h.controlActiveAnalysis('figure','cancel');
    await h.controlActiveAnalysis('figure','cancel');
    assert.equal(sent.length,1);
    assert.equal(sent[0][0],7);
    assert.deepEqual({...sent[0][1]}, {action:'cancelRuntimeTask',module:'figures',documentId:'doc',
      operationId:'figure-retry',epoch:3,workspaceLifecycle:5});
    assert.equal(intents.get('paper|figures').stopRequested,true);
    assert.equal(intents.get('paper|figures').cancelSent,true);
    assert.ok(polls>0);
    h.queryPanelTargetTab=async()=>{
      intents.set('paper|figures',{module:'figures',context,operationId:'newer',busy:true,analysisDispatched:true});
      return {id:7};
    };
    await h.controlActiveAnalysis('figure','cancel');
    assert.equal(intents.get('paper|figures').stopRequested,undefined);
    assert.equal(sent.length,1);
  }
});
