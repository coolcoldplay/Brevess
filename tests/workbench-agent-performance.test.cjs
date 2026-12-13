'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  libraryTypeTask, typeTaskTools, compactCatalogReceipts, createLibraryTypeTools, libraryTypeInstructions
} = require('../extension/workbench/agent-library-types.js');
const {createAgentRunner} = require('../extension/workbench/agent-runner.js');
const {classify} = require('../extension/workbench/r20-agent-permissions.js');
const task='你帮我自动填入每个文献条目的文献类型';
const response=(calls=[],message='')=>({type:'text_delta',text:JSON.stringify({message,calls})});
const completed={type:'completed',success:true};
const list={name:'list_document_types',args:{page:1},id:'list'};
const execute=()=>{throw Error('unexpected tool');};
test('classification is available outside the library without hijacking cross-module tasks',()=>{
  for(const active of [true,false]) {
    assert.equal(libraryTypeTask(task,active),true);
    assert.equal(libraryTypeTask('把文献总库里每篇论文的文献类型列出来',active),true);
    assert.equal(libraryTypeTask('根据文献类型整理我的课题假说',active),false);
    assert.equal(libraryTypeTask('删除文献总库重复文献类型',active),false);
    assert.equal(libraryTypeTask('图解',active),false);
  }
  assert.equal(libraryTypeTask('论文类型',false),false);
  assert.equal(libraryTypeTask('论文类型',true),true);
  assert.deepEqual(classify('list_document_types'),['read']);
  assert.deepEqual(classify('fill_document_types'),['read','modify']);
});
test('classification prompts skip unrelated context and refuse unrelated calls',async()=>{
  const tools=typeTaskTools({context:mode=>mode==='document-types'?{scope:'literature'}:{project:'unrelated content'},execute:()=>({items:[]})});
  assert.throws(()=>tools.execute('command_library_catalog',{}),{code:'WORKBENCH_AGENT_INVALID_ARGUMENT'});
  let n=0;
  const runner=createAgentRunner({tools,systemInstructions:libraryTypeInstructions,transport:{async *streamTurn(p){
    assert.doesNotMatch(p.systemPrompt+p.userPrompt,/query_global_library|unrelated content|read_library_catalog/);
    assert.match(p.systemPrompt,/fill_document_types/);
    yield n++ ? response([],'没有待填条目') : response([list]);
    yield completed;
  }}});
  assert.equal((await runner.run(task)).message,'没有待填条目');
  assert.equal(n,2);
});
test('only unchanged read receipts are compacted, never crossing a write or replacing the UI data',()=>{
  const read=(id,rev=3)=>({id,name:'query_global_library',success:true,result:{revision:rev,items:['A']}});
  const history=[read('a'),read('b'),read('c',4),{name:'fill_document_types',success:true},read('d',4)];
  const view=compactCatalogReceipts(history);
  assert.deepEqual(view[1].result,{unchanged:true,sameAs:'a'});
  assert.equal(view[2],history[2]);assert.equal(view[4],history[4]);
  assert.deepEqual(history[1],read('b'));
});
test('only unambiguous, previously blank entries are eligible for a reviewed batch',async()=>{
  const row={title:'sample',aliases:['valid']};
  const types=createLibraryTypeTools({query:async()=>({page:1,pageCount:1,catalogRevision:3,groups:[{id:'group:document-type',tags:[{id:'t',name:'文献'}]}],
    items:[row,{...row,conflicts:['conflict']},{...row,tagGroups:[{id:'group:document-type',tags:[{name:'已填'}]}]}]})});
  const rows=await types.list({});
  assert.deepEqual(rows.items.map(i=>i.assignable),[true,false,false]);
  const proposal=ref=>types.prepare({revision:3,assignments:[{ref,tagId:'t'}]});
  assert.equal(proposal('p1r1').preview.length,1);
  for (const ref of ['p1r2','p1r3']) assert.throws(()=>proposal(ref),{code:'WORKBENCH_AGENT_INVALID_ARGUMENT'});
});
test('cancelling a stalled transport returns before its acknowledgement and its late writes cannot execute',async()=>{
  let release,ready,requests=0,writes=0;
  const wait=new Promise(resolve=>{release=resolve;});
  const started=new Promise(resolve=>{ready=resolve;});
  const runner=createAgentRunner({tools:{context:()=>({}),definitions:[],execute:()=>++writes},transport:{async *streamTurn(){
    if(requests++===0){ready();await wait;yield response([{name:'save_view',args:{},id:'stale'}]);}
    else yield response([],'新回答');
    yield completed;
  }}});
  const first=runner.run('first');
  await started;runner.cancel();
  let timedOut=false;
  const timer=setTimeout(()=>{timedOut=true;release();},1600);
  try{
    await assert.rejects(first,{code:'CANCELLED'});
    assert.equal(timedOut,false);assert.ok(!runner.running);
    assert.equal((await runner.run('second')).message,'新回答');
  }finally{clearTimeout(timer);release();}
  await new Promise(r=>setImmediate(r));
  assert.equal(writes,0);assert.equal(requests,2);
});
test('a started local write still resolves to a receipt if cancelled while awaiting it',async()=>{
  let ready,finish;
  const paused=new Promise(r=>{finish=r;});
  const started=new Promise(r=>{ready=r;});
  const events=[];
  const runner=createAgentRunner({tools:{context:()=>({}),definitions:[],execute:async()=>{ready();await paused;return 'committed';}},
    transport:{async *streamTurn(){yield response([{id:'save',name:'save_view',args:{}}]);yield completed;}},onEvent:e=>events.push(e)});
  const p=runner.run('save');await started;runner.cancel();assert.ok(runner.running);finish();
  await assert.rejects(p,{code:'CANCELLED'});
  assert.equal(events.find(e=>e.type==='tool_result').result,'committed');
  assert.equal(events.at(-1).type,'cancelled');
});
