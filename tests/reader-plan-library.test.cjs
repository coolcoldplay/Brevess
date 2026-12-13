const test=require('node:test');
const assert=require('node:assert/strict');
const model=require('../extension/workbench/model.js');
const figures=require('../extension/core/figure-workspace.js');
const {createResearchWorkbenchResourceAdapter}=require('../extension/core/research-workbench-resources.js');
const projection=require('../extension/workbench/mechanism/project-adapter.js');
const vm=require('node:vm'),fs=require('node:fs');
const shell={document:{getElementById:()=>null},Workbench:model,BrevessProjectMechanism:projection,SciLLM:{}};
for(const script of ['mechanism/workbench-host.js','pdf-panel-reference.js'])
  vm.runInNewContext(fs.readFileSync(require.resolve('../extension/workbench/'+script),'utf8'),shell);

test('both canvases share the catalog, version selectors and individual editable Panel purposes',async()=>{
  const workspaces=[1,2].map(i=>({workspaceId:'doc'+i,workspaceGeneration:i}));
  const publication={id:'paper',title:'Article',sourceDocuments:workspaces};
  const snapshot={records:[publication]};
  const adapter=createResearchWorkbenchResourceAdapter({call:async()=>{}});
  let active=true;
  const picker=shell.BrevessHypothesisHost.create({
    snapshot:async()=>snapshot,
    query:async(o,s)=>{assert.equal(o.field,'doi');assert.equal(s,snapshot);return {items:[publication],matchedCount:1};},
    async readWorkspace(doc){
      const inventory=[{figureId:'figure-1',figureLabel:'Fig 1',panelHints:['A','B']}];
      const draft=figures.createFigureWorkspaceDraft(inventory);
      draft.figures['figure-1'].panels.B.purpose={value:'实验目的 '+doc.workspaceId,editedAt:1,humanReviewed:true};
      return {...doc,assets:[{relativePath:'figures/inventory.json',content:{figures:inventory},revision:1,contentHash:'one'},
        {relativePath:'figures/workspace-draft.json',content:draft,revision:2,contentHash:'two'}]};
    },
    projectResources:s=>adapter.projectResources(s,figures),versioned:model.versionedResources
  }).panelLibrary(()=>{if(!active)throw Error('owner changed');});
  const page=await picker.search({field:'doi',query:'10.1234/'});
  const entry=page.items[0];
  assert.equal(entry.versions.length,2);
  const {items,rows}=await picker.materials(entry.key,'1');
  const panel=items.find(i=>i.locator==='1B');
  const r=rows.find(x=>x.id===panel.id);
  assert.equal(r.data.purpose,'实验目的 doc2');
  assert.equal(r.source.workspaceId,'doc2');
  assert.equal(r.parentResourceId,rows.find(x=>x.type==='figure').id);
  active=false;
  await assert.rejects(picker.materials(entry.key),/owner changed/);
});

test('a planning reference cannot silently take an image from a different workspace, version or panel',async()=>{
  const source={workspaceId:'doc1',workspaceGeneration:1,resourceId:'Fig1'};
  const parent={id:'f',figureId:'Fig1',source,sourceSnapshot:{inventory:{figureId:'Fig1'}}};
  const panel={id:'p',type:'panel',panelId:'B',figureId:'Fig1',parentResourceId:'f',source:{...source,resourceId:'Fig1::panel:B'}};
  let reads=0;
  const adapter={readSavedFigureOriginal:async()=>{reads++;return null;}};
  for(const patch of [{sourceMismatch:true},{panelId:'A'},{parentResourceId:'g'},{source:{...panel.source,workspaceId:'doc2'}},{source:{...panel.source,workspaceGeneration:2}}])
    assert.equal(await shell.SciLLM.localPanelReference({...panel,...patch},parent,adapter),null);
  assert.equal(reads,0);
  assert.equal(await shell.SciLLM.localPanelReference(panel,parent,adapter),null);
  assert.equal(reads,1);
});
