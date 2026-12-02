const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {build} = require('../extension/workbench/library-reference-export.js');
const {createCatalogLibraryReader} = require('../extension/workbench/library-catalog-reader.js');
const {validate, sample, samplePdfAnchors, generate} = require('../extension/core/navigation-outline.js');
const {md5, resolveScope} = require('../extension/core/zotero-local-api.js');

test('batch export includes filtered rows past the last screen page in the same sort order', async () => {
  const papers=Array.from({length:107},(_,i)=>({id:'paper'+i,title:(i<105?'Keep ':'Excluded ')+String(i).padStart(3,'0'),doi:'10.1234/'+i}));
  const reader=createCatalogLibraryReader({adapter:{queryLibrary:async({page,pageSize})=>({pageCount:Math.ceil(papers.length/pageSize),items:papers.slice((page-1)*pageSize,page*pageSize)})}});
  const filters={query:'Keep',field:'title',sort:{field:'title',direction:'desc'}};
  const page=await reader.query(filters),all=await reader.query(filters,{allMatches:true});
  assert.equal(page.items.length,40);assert.equal(all.items.length,105);
  assert.deepEqual(all.items.slice(0,40).map(r=>r.id),page.items.map(r=>r.id));
  assert.equal(all.items.at(-1).title,'Keep 000');
});
test('metadata preserves author boundaries, XML characters and journal identifiers without reading files', async () => {
  let reads=0;
  const row={title:'甲 & <β>',authors:'Lee, Casey, 王伟',sourceRecords:[{authorNames:['Lee, Casey','王伟']}],doi:'10.1234/item',pmid:'12345',publicationDate:'2026-01-21',attachments:[{id:'a'}]};
  const result=await build([row],{loadAttachment:()=>{reads++}});
  const xml=await result.blob.text();
  assert.equal(reads,0);assert.match(xml,/甲 &amp; &lt;β&gt;/);assert.match(xml,/<author>Lee, Casey<\/author><author>王伟<\/author>/);assert.match(xml,/<accession-num>12345/);assert.match(xml,/Journal Article/);
});
test('attachments are grouped per paper, with byte-backed links and an omission receipt',async()=>{
  const rows=[1,2].map(i=>({title:'Paper '+i,contentType:'literature',attachments:[{id:'a',name:'x.html',kind:'html'},{id:'b',name:'x.html',kind:'html'},{id:'c',name:'missing.pdf',kind:'pdf'}]}));
  const result=await build(rows,{includeFiles:true,loadAttachment:a=>{if(a.id==='c')throw Error('missing');return {blob:new Blob([a.id]),name:a.name};}});
  assert.equal(result.fileCount,4);assert.equal(result.missing.length,2);
  const zip=await result.blob.text();
  for(const id of [1,2])for(const file of [1,2])assert(zip.includes('internal-pdf://'+id+'/'+file+'/x.html'));
  assert(zip.includes('附件清单.txt'));assert(!zip.includes('internal-pdf://missing.pdf'));
});
test('PDF outline rejects invented anchors, duplicate rows and skipped levels',()=>{
  const anchors=[0,1,2,3,4].map(id=>({id}));assert.deepEqual(sample(anchors,3).map(x=>x.id),[0,2,4]);
  const first={id:0,level:1,title:'Intro'};assert.deepEqual(validate([first],anchors),[first]);
  for(const row of [{id:5,level:2},{id:0,level:2},{id:1,level:3}])assert.throws(()=>validate([first,{...row,title:'Section'}],anchors));
});
test('Zotero file receipts use byte-accurate MD5 for Unicode and multi-block snapshots',()=>{
  for(const n of [0,1,54,55,56,63,64,1000]){
    const bytes=new TextEncoder().encode('文a'.repeat(n));assert.equal(md5(bytes),createHash('md5').update(bytes).digest('hex'));
  }
});
test('Zotero resolves nested collections across API pages and rejects ambiguous siblings',async()=>{
  const target={libraryID:1,collectionID:41,collectionName:'Read',target:'C41',targets:[{id:'L1',level:0,name:'Library'},{id:'C2',level:1,name:'Papers'},{id:'C41',level:2,name:'Read'}]};
  const first=Array.from({length:100},(_,i)=>({key:String(i),data:{name:i?'irrelevant':'Papers'}}));
  const read={key:'tail',data:{name:'Read',parentCollection:'0'}};
  assert.deepEqual(await resolveScope(target,async path=>path.endsWith('start=0')?first:[read]),{library:'users/0',collection:'tail'});
  await assert.rejects(()=>resolveScope(target,async path=>path.endsWith('start=0')?first:[read,read]),/唯一/);
});
test('classification retains old entries and atomically merges multiple projects and new tags',()=>{
  const model=require('../extension/core/library-catalog-model.js');
  const aliases=['doi:10.1234/sample'];
  let state=model.createEmptyLibraryCatalog();
  function apply(type,fields){
    return model.applyLibraryCatalogCommand(state,{expectedRevision:state.revision,idempotencyKey:'op-'+state.revision,command:{type,...fields}}).catalog;
  }
  state=apply('entry.create',{aliases,fields:{title:'Previously saved'}});
  assert.deepEqual(model.buildLibraryCatalogRows([],state).rows[0].projectIds,[]);
  const selection={aliases,addProjects:['projectA','projectB'],removeProjects:[],addTags:['tag:type-article'],removeTags:[],newTags:['Calibrated']};
  state=apply('entry.classify',selection);
  const row=model.buildLibraryCatalogRows([],state).rows[0];
  assert.deepEqual(row.projectIds,['projectA','projectB']);assert.equal(row.title,'Previously saved');assert.equal(row.tagIds.length,2);
  const previous=JSON.stringify(state);
  assert.throws(()=>apply('entry.classify',{...selection,addTags:['tag:type-review']}),/SINGLE_SELECTION/);
  assert.equal(JSON.stringify(state),previous);
  state=apply('entry.classify',{...selection,addProjects:[],removeProjects:['projectA'],addTags:[],removeTags:row.tagIds,newTags:[]});
  assert.deepEqual(state.entries[0].projectIds,['projectB']);assert.deepEqual(state.entries[0].tagIds,[]);
});

test('PDF outline sampling preserves stable IDs, primary headings and coverage across pages', () => {
  const rows = Array.from({length:10}, (_, page) =>
    Array.from({length:14}, (_, line) => ({id:14*page+line, page:page+1, level:line===0 ? 1 : 0}))).flat();
  const chosen = samplePdfAnchors(rows, 24);
  assert.equal(chosen.length, 24);
  assert.deepEqual(chosen.filter(row=>row.level).map(row=>row.id), rows.filter(row=>row.level).map(row=>row.id));
  assert.equal(new Set(chosen.filter(row=>!row.level).map(row=>row.page)).size, 10);
  assert.deepEqual(chosen.map(row=>row.id), chosen.map(row=>row.id).sort((a,b)=>a-b));
});

test('PDF outline generation corrects a truncated reply once and keeps supplied locations', async t => {
  const model = require('../extension/web-filters-general/model.js');
  const inputs = [];
  t.mock.method(model, 'collect', async ({input}) => {
    inputs.push(input);
    return inputs.length === 1 ? '{"rows":[{' : '{"rows":[{"id":19,"level":1,"title":"Results"}]}';
  });
  const rows = await generate({question:'Build an outline', anchors:[
    {id:19, page:3, level:1, text:'Results'}
  ]}, {adapter:{}, maxOutputTokens:2000});
  assert.deepEqual(rows, [{id:19, level:1, title:'Results'}]);
  assert.equal(inputs.length, 2);
  assert.equal(inputs[0].jsonObject, true);
  assert.deepEqual(JSON.parse(inputs[0].userPrompt).anchors, [[19, 3, 1, 'Results']]);
  assert.match(inputs[1].systemPrompt, /at most 12 rows/);
});

test('PDF outline validation stops after one correction and propagates provider errors immediately', async t => {
  const model = require('../extension/web-filters-general/model.js');
  const message = {question:'Outline', anchors:[{id:1, page:1, text:'Abstract'}]};
  const collect = t.mock.method(model, 'collect', async () => '{"rows":[{"id":99,"level":1,"title":"Unknown"}]}');
  await assert.rejects(generate(message, {adapter:{}}), /连续两次/);
  assert.equal(collect.mock.callCount(), 2);
  collect.mock.mockImplementation(async () => {throw Error('MODEL_AUTH_INVALID');});
  await assert.rejects(generate(message, {adapter:{}}), /MODEL_AUTH_INVALID/);
  assert.equal(collect.mock.callCount(), 3);
});
