const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../extension/core/figure-workspace.js');
const canvas = require('../extension/core/mechanism-canvas-model.js');
const {mechanismPlan: P} = require('../extension/core/mechanism-plan.js');
const {createDocumentAgentHost} = require('../extension/core/document-agent-host.js');
const {createRegistry} = require('../extension/mcp/lib/registry.js');
require('../extension/core/mechanism-plan-chat.js');

function fixture() {
  let draft = W.createFigureWorkspaceDraft([
    {figureId:'figure-1',figureLabel:'Figure 1',panelHints:['A','B']},
    {figureId:'figure-S1',figureLabel:'Figure S1',panelHints:['A'],isSupplemental:true}
  ]);
  for (const [figureId,id,panelIds] of [['figure-1','main',['A','B']],['figure-S1','control',['A']]]) {
    draft=W.applyFigureWorkspaceMutation(draft,{type:'add_manual_evidence_block',
      expectedRevision:draft.revision,figureId,block:{id,title:id,panelIds,conclusion:'result '+id}});
  }
  const cat=P.catalog(draft);
  const [a,b]=cat.rows;
  const plan={thesis:'In this model A is required for B',limits:'C is not directly measured',
    nodes:[{id:'a',label:'A\nsignal'},{id:'b',label:'B'},{id:'c',label:'C'}],spine:['a','b'],
    edges:[{from:'a',to:'b',kind:'promotes',label:'enables',claim:'local\nresponse only',evidence:[
      {ref:b.ref,role:'control',grade:'related',note:'control stable'},
      {ref:a.ref,role:'loss',grade:'necessary',note:'loss prevents\nresponse'}]},
      {from:'b',to:'c',kind:'gap',label:'possible',claim:'proposed',evidence:[]}],unused:[]};
  return {draft,cat,plan};
}

test('the native editor keeps main and supplemental evidence, priority and uncertainty across reload',()=>{
  const {draft,plan}=fixture();
  const {graph,command,summary}=P.compile(draft,plan);
  assert.deepEqual(summary.coverage.main,[1,1]);
  assert.deepEqual(summary.coverage.supplement,[1,1]);
  assert.equal(graph.edges[1].lineStyle,'dashed');
  assert.equal(graph.spine.length,2);
  assert.deepEqual(graph.bindings[0].types,['necessary']);
  const saved=W.applyFigureWorkspaceMutation(draft,{type:'apply_mechanism_canvas_command',expectedRevision:draft.revision,command});
  assert(P.verify(graph,JSON.parse(JSON.stringify(saved))));
  assert.equal(P.compile(saved,plan).summary.prior.bindings,2);
  assert.equal(summary.geometry.crossings,0);
});

test('unknown, duplicate, unaccounted and misgraded evidence never silently commits',()=>{
  for(const edit of [e=>e.evidence.pop(),e=>e.evidence.push(e.evidence[0]),e=>e.evidence[0].ref='imaginary',
    e=>e.evidence[0].grade='necessary',e=>e.evidence[0].role=['control'],e=>e.kind=['promotes'],
    e=>e.evidence[1].role='prediction',e=>e.to='wrong',e=>e.arbitrary='data']){
    const {plan,cat}=fixture();
    edit(plan.edges[0]);
    assert.throws(()=>P.inspect(plan,cat),{code:'DOCUMENT_PLAN_INVALID'});
  }
  const {plan,cat}=fixture();
  const unused=plan.edges[0].evidence.shift();
  plan.unused.push({ref:unused.ref,reason:'not paired'});
  assert.deepEqual(P.inspect(plan,cat).coverage.supplement,[0,1]);
});

test('calibration removes an untested cause, never invents intervention roles or known evidence',()=>{
  const {plan,cat}=fixture(),e=plan.edges[0];
  e.evidence[1].role='observation';
  assert.equal(P.calibrate(plan).length,2);
  assert.equal(e.kind,'association');
  assert.equal(e.evidence[1].grade,'related');
  assert.equal(e.evidence[1].role,'observation');
  assert.equal(P.inspect(plan,cat).coverage.unique,2);
  e.evidence[1].ref='invented';
  assert.throws(()=>P.inspect(plan,cat),{code:'DOCUMENT_PLAN_INVALID'});
});

test('API accepts alternate spellings, rechecks with the selected model, and fails closed on incomplete streams',async()=>{
  const {draft,plan,cat}=fixture(),turns=[];
  const edge=plan.edges[0];
  edge.id='e1';edge.source=edge.from;delete edge.from;
  const opts={draft,input:{question:'@@@解图 绘制机制图',evidence:cat.rows},assertCurrent(){},onStatus(){},
    authorize:async n=>assert(n>0),selection:{model:'deepseek-flash'},signal:new AbortController().signal,
    choice:{info:{transport:{async *streamTurn(req){
      turns.push(req);
      yield {type:'text_delta',text:JSON.stringify(plan)};
      yield {type:'completed',success:true};
    }}}}};
  const result=await SciLLM.generateMechanismPlan(opts);
  assert.equal(result.built.summary.coverage.unique,2);
  assert.equal(turns.length,2);
  assert(turns.every(r=>r.model==='deepseek-flash'&&r.systemPrompt.includes(P.rules)));
  assert(JSON.parse(turns[1].userPrompt).feedback);
  opts.choice.info.transport.streamTurn=async function*(){yield {type:'text_delta',text:JSON.stringify(plan)}};
  await assert.rejects(SciLLM.generateMechanismPlan(opts),/未完整/);
});

test('MCP preview does not mutate, commit is scoped, single-use, revision checked and idempotent',async()=>{
  let {draft,plan}=fixture();
  const approvals=[];
  const context={contextKey:'paper',documentKey:'sample',tabId:1,documentId:'paper-1',workspaceGeneration:1,workspaceId:'local',workspaceLifecycle:1};
  const host=createDocumentAgentHost({shared:{...canvas,mechanismPlan:P},getContext:()=>context,getDraft:()=>draft,
    flush:async()=>{},persist:async(m,c,guard)=>{guard.assertCurrent();draft=W.applyFigureWorkspaceMutation(draft,m);return {success:true,draft}},
    approval(req,decide){approvals.push({req,decide})}});
  const reg=createRegistry({allowWrite:true,hub:{call:(name,args,meta)=>host.execute(name,args,meta.hostOptions)}});
  const call=async(name,args)=>(await reg.execute(name,args)).data;
  const start=await call('mechanism.read_context',{}),{target,revision}=start;
  assert.equal(start.workflow.instructions,P.rules);
  const {catalogId,planFormat}=await call('mechanism.list_evidence',{target,compact:true});
  assert.equal(planFormat,P.format);
  const args={target,expectedRevision:revision,catalogId,plan};
  const preview=await call('mechanism.preview_plan',args);
  assert.equal(preview.status,'PREVIEW_ONLY');
  assert.equal(draft.revision,revision);
  const commit={target,expectedRevision:revision,idempotencyKey:'test-first-request',commands:[{type:'commit_plan',previewId:preview.previewId}]};
  await assert.rejects(call('mechanism.apply_commands',commit),{code:'DOCUMENT_SCOPE_REQUIRED'});
  const grant=async operations=>{
    const op='brevess.request_document_write_scope';
    await call(op,{target,operations});
    assert.equal(approvals[0].req.kind,'scope');
    approvals.shift().decide(true);
    await call(op,{target,operations});
  };
  await grant(preview.operations);
  const saved=await call('mechanism.apply_commands',commit);
  assert.equal(saved.readBackVerified,true);
  assert.deepEqual(await call('mechanism.apply_commands',commit),saved);
  assert.equal(draft.revision,revision+1);
  const after=await call('mechanism.read_context',{});
  assert.equal(after.spine.length,2);
  assert.equal(after.edges[0].evidence.length,2);
  assert.match(after.edges[0].evidence[0].note,/loss prevents/);
  await assert.rejects(call('mechanism.preview_plan',args),{code:'DOCUMENT_EVIDENCE_STALE'});
  const nextCat=await call('mechanism.list_evidence',{target,compact:true});
  const next=await call('mechanism.preview_plan',{...args,catalogId:nextCat.catalogId,expectedRevision:draft.revision});
  assert(next.operations.includes('delete'));
  await grant(next.operations);
  const replace={...commit,idempotencyKey:'test-second-request',expectedRevision:draft.revision,commands:[{type:'commit_plan',previewId:next.previewId}]};
  await assert.rejects(call('mechanism.apply_commands',replace),{code:'PENDING_HUMAN_ACTION'});
  assert.equal(approvals[0].req.kind,'delete');
  approvals.shift().decide(true);
  draft={...draft,revision:draft.revision+1};
  await assert.rejects(call('mechanism.apply_commands',replace),{code:'DOCUMENT_PLAN_STALE'});
});

test('redraw withholds the previous map, repairs disconnected reading order and requests only missing blocks',async()=>{
  const {draft,plan,cat}=fixture(),requests=[];
  plan.spine=['a','c'];
  const control=plan.edges[0].evidence.shift();
  plan.edges[0].evidence.push({...control,ref:'invented'},plan.edges[0].evidence[0]);
  plan.unused={};
  const result=await SciLLM.generateMechanismPlan({draft,input:{question:'请重新绘制机制图',evidence:cat.rows,
    current:{nodes:[{label:'保留原名',pinned:true},{label:'旧图泄漏'}],links:[{claim:'不应照抄'}]}},
    assertCurrent(){},onStatus(){},authorize:async n=>assert(n>0),signal:new AbortController().signal,
    choice:{info:{transport:{async *streamTurn(req){
      requests.push(JSON.parse(req.userPrompt));
      const data=requests.length===3?{decisions:[{...control,index:0}]}:plan;
      yield {type:'text_delta',text:JSON.stringify(data)};
      yield {type:'completed',success:true};
    }}}}});
  assert.equal(requests.length,3);
  assert.deepEqual(requests[0].retainLabels,['保留原名']);
  assert.doesNotMatch(JSON.stringify(requests),/旧图泄漏|不应照抄/);
  assert.deepEqual(requests[2].missing.map(r=>r.ref),[control.ref]);
  assert.deepEqual(result.plan.spine,['a','b','c']);
  assert.equal(result.built.graph.edges.length,2);
  assert.equal(result.built.summary.coverage.unique,2);
  assert.equal(result.built.summary.coverage.bindings,2);
});

test('Flash dictionaries keep explicit unused reasons and unknown kinds cannot create causal support',async()=>{
  const {draft,plan,cat}=fixture();
  const control=plan.edges[0].evidence.shift();
  plan.unused={[control.ref]:'终点不对应'};
  plan.edges[0].kind='perturbation';
  plan.edges[0].evidence[0].role='other';
  const {built}=await SciLLM.generateMechanismPlan({draft,input:{question:'绘制机制图',evidence:cat.rows},
    assertCurrent(){},onStatus(){},authorize:async()=>{},signal:new AbortController().signal,
    choice:{info:{transport:{async *streamTurn(){
      yield {type:'text_delta',text:JSON.stringify(plan)};
      yield {type:'completed',success:true};
    }}}}});
  assert.deepEqual(built.summary.coverage.unused,{[control.ref]:'终点不对应'});
  assert.equal(built.summary.links[0].kind,'gap');
  assert.equal(built.graph.bindings[0].types[0],'related');
  assert.match(built.summary.warnings.join(' '),/待证/);
});

test('dense-paper inventory precedes rendering, is advisory, and cannot add a source or endpoint',async()=>{
  const {plan}=fixture(), requests=[];
  const figures=Array.from({length:12},(_,i)=>({figureId:'figure-'+(i+1),figureLabel:'Figure '+(i+1),panelHints:['A']}));
  let draft=W.createFigureWorkspaceDraft(figures);
  for(const {figureId} of figures) draft=W.applyFigureWorkspaceMutation(draft,{type:'add_manual_evidence_block',
    expectedRevision:draft.revision,figureId,block:{id:'source-'+figureId,title:'result',panelIds:['A'],conclusion:'measured'}});
  const evidence=P.catalog(draft).rows;
  plan.edges[0].evidence=evidence.map(({ref},i)=>({ref,role:i?'control':'loss',grade:i?'related':'necessary',note:'verified outcome'}));
  const result=await SciLLM.generateMechanismPlan({draft,input:{question:'重新绘制机制图',evidence,excerpts:[{id:'p-should-not-bind',text:'paper context'}]},
    assertCurrent(){},onStatus(){},authorize:async()=>{},signal:new AbortController().signal,
    choice:{info:{transport:{async *streamTurn(req){
      requests.push(JSON.parse(req.userPrompt));
      const table={pairs:[['X','induces','Y',['invented',evidence[0].ref],'provisional entry']]};
      yield {type:'text_delta',text:JSON.stringify(requests.length===1?table:plan)};
      yield {type:'completed',success:true};
    }}}}});
  assert.equal(requests.length,3);
  assert.equal(requests[0].required.length,12);
  assert.doesNotMatch(JSON.stringify(requests),/p-should-not-bind/);
  assert.deepEqual(requests[0].excerpts,['paper context']);
  assert.equal(requests[1].readouts.unassigned.length,11);
  assert.deepEqual(requests[1].readouts.pairs[0][3],[evidence[0].ref]);
  assert(requests[2].feedback);
  assert.equal(result.built.graph.nodes.length,3);
  assert.equal(result.built.summary.coverage.unique,12);
});

test('the shared review distinguishes the manipulated group from its activity, and a destination from a disease',()=>{
  const {plan,cat}=fixture();
  Object.assign(plan.nodes[0],{label:'X 的摄取活性'});
  Object.assign(plan.nodes[1],{label:'细胞损失'});
  Object.assign(plan.edges[0],{label:'耗减后保护',kind:'inhibits'});
  const warning=P.inspect(plan,cat);
  assert.equal(warning.issues.length,1);
  assert.match(warning.issues[0].reason,/操作对象/);
  plan.nodes[0].label='局部耗减 X';
  assert.equal(P.inspect(plan,cat).issues.length,0);
  const evidence=plan.edges[0].evidence;
  Object.assign(evidence[1],{role:'tracing',grade:'related'});
  Object.assign(plan.edges[0],{label:'伴随',kind:'association'});
  assert.match(P.inspect(plan,cat).issues[0].reason,/实际到达部位/);
  plan.nodes[1].label='局部检出的标记细胞';
  assert.equal(P.inspect(plan,cat).issues.length,0);
});

test('compact preview keeps the entire reference set, spine, control and separate intervention outcomes',()=>{
  const {plan,draft}=fixture();
  const initial=plan.edges[0].evidence;
  for(let i=0;i<8;i++){
    const id='extra'+i;
    plan.nodes.push({id,label:'outcome '+i});
    plan.edges.push({from:'a',to:id,kind:i<2?'inhibits':'association',label:'effect',claim:'test',
      evidence:[{...initial[1],role:i<2?'intervention':i===2?'control':'observation',grade:'related'}]});
  }
  const pristine=structuredClone(plan);
  const variant=P.compactVariant(plan), result=P.compile(draft,variant.plan);
  assert.deepEqual(plan,pristine);
  assert.equal(result.summary.coverage.unique,2);
  assert.equal(variant.removed.length,5);
  assert(variant.removed.every(r=>r.index>=5));
  assert.deepEqual(variant.plan.spine,plan.spine);
  assert(variant.plan.edges.some(e=>e.to==='extra0'));
  assert(variant.plan.edges.some(e=>e.to==='extra1'));
  assert(variant.plan.edges.some(e=>e.to==='extra2'));
});

test('an improvement of function cannot silently render as a suppression bar in assisted drafts',()=>{
  const {plan}=fixture();
  Object.assign(plan.edges[0],{kind:'inhibits',label:'改善'});
  plan.nodes[1].label='运动表现';
  assert.match(P.reviewIssues(plan)[0].reason,/端杠/);
  P.calibrate(plan);
  assert.equal(plan.edges[0].kind,'direction');
  assert.equal(plan.edges[0].evidence[1].grade,'related');
});

test('a publication abstract keeps its conclusion without exceeding the old excerpt budget or scope',()=>{
  const {mechanismBriefParagraphs:extract}=require('../extension/core/mechanism-network.js');
  const rows=Array.from({length:60},(_,i)=>({text:'s'.repeat(1000)+' result'+i,paragraphId:'p'+i}));
  rows[5].sectionKind='abstract';
  const list=extract(rows);
  assert(list[0].text.endsWith('result0'));
  assert(list[5].text.endsWith('result5'));
  assert(list.length<=36&&list.reduce((n,p)=>n+p.text.length,0)<=36*560);
  assert.deepEqual(extract([rows[4]]),[{paragraphId:'p4',text:rows[4].text}]);
});

test('endpoint checks distinguish a null effect, double negation, and a partial loss',()=>{
  const {plan,cat}=fixture(),e=plan.edges[0];
  e.evidence[1].note='去除后响应显著减弱，仍有残余';
  P.calibrate(plan);assert.equal(e.evidence[1].grade,'related');
  e.kind='inhibits';e.label='促进';
  P.calibrate(plan);assert.equal(e.kind,'association');assert.equal(e.label,'方向待核');
  e.kind='inhibits';e.label='降低';plan.nodes[1].label='测量值下降';
  assert(P.inspect(plan,cat).issues.some(v=>v.reason.includes('双重否定')));
  e.label='未见显著改变';P.calibrate(plan);assert.equal(e.kind,'association');
  assert.equal(e.label,'未见显著改变');
});

test('ordered steps preserve branches, bindings, experiment text and loops without inventing shortcuts',async()=>{
  const {draft,cat}=fixture(),[a,b]=cat.rows,requests=[];
  const hop=(to,ref)=>({to,kind:'association',label:'伴随',claim:'条件限制',evidence:[{ref,role:'observation',note:'有效记录'}]});
  const row={thesis:'测试',start:'触发',limits:'未测中介',steps:[hop('甲',a.ref),hop('乙',b.ref),hop('甲',a.ref),hop('丙',b.ref)],
    branches:[{from:'甲',...hop('丁',a.ref)},{from:'甲',...hop('丁',b.ref)}],unused:[]};
  const result=await SciLLM.generateMechanismPlan({draft,input:{question:'重新绘制机制图',evidence:cat.rows},
    assertCurrent(){},onStatus(){},authorize:async()=>{},signal:new AbortController().signal,
    choice:{info:{transport:{async *streamTurn(req){
      requests.push(JSON.parse(req.userPrompt));
      yield {type:'text_delta',text:JSON.stringify(row)};yield {type:'completed',success:true};
    }}}}});
  const s=result.built.summary;
  assert.deepEqual(s.spine,['触发','甲','丙']);
  assert.equal(s.links.length,5);assert.equal(s.coverage.bindings,6);
  assert(s.links.some(e=>e.from==='乙'&&e.to==='甲'));
  assert(!s.links.some(e=>e.from==='乙'&&e.to==='丙'));
  assert(s.warnings.some(t=>t.includes('回路')));
  assert.equal(requests[1].previous.links[0].measurements[0][0],a.ref);
  assert(!requests[1].previous.links[0].claim);
});

test('the dense inventory may be truncated but a failed permission never falls back',async()=>{
  const {draft,cat,plan}=fixture();
  const run=async failure=>{let n=0;
    const result=await SciLLM.generateMechanismPlan({draft,input:{question:'重新绘制机制图',evidence:Array(6).fill(cat.rows).flat()},
      assertCurrent(){},onStatus(){},authorize:async()=>{},signal:new AbortController().signal,
      choice:{info:{transport:{async *streamTurn(){
        if(++n===1)throw Object.assign(Error(failure),{code:failure});
        if(n===3)throw Error('OUTPUT_TRUNCATED');
        yield {type:'text_delta',text:JSON.stringify(plan)};yield {type:'completed',success:true};
      }}}}});
    return result.built.summary;
  };
  assert((await run('OUTPUT_TRUNCATED')).warnings.some(t=>t.includes('超长')));
  await assert.rejects(run('PERMISSION_DENIED'),/PERMISSION_DENIED/);
});
