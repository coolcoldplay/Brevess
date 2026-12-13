const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto').webcrypto;
const reading = require('../extension/core/reading-tools.js');
const figures = require('../extension/core/figure-extractor.js');
const question = '@@@解图 检查一下解图结果有没有跟原文表述不相符或者不准确的';

function fixture(count=18, n=12) {
  const rows=[], paragraphs=[];
  for(let i=0;i<count;i++) {
    const label=(i<8?'Figure ':'Extended Data Figure ')+(i<8?i+1:i-7);
    const ref=figures.parseFigureLabel(label);
    paragraphs.push({paragraphId:'p-'+i,text:'See '+label+' for the comparison. Source #'+i});
    const panels=Array.from({length:n},(_,j)=>({panel:String.fromCharCode(65+j),purpose:'Purpose '+j,
      directObservation:'Test observation. '.repeat(25), note:'DO_NOT_SEND',
      extraction:{custom:[{label:'验证字段',value:'保存值',instruction:'DO_NOT_SEND'}]}}));
    rows.push({...ref,caption:'Caption '+i,activeDepth:'standard',note:'DO_NOT_SEND',
      panelFollowupHistories:{A:'DO_NOT_SEND'},previewImageUrl:'DO_NOT_SEND',
      standard:{coreConclusion:'Conclusion '+i,panels,extraction:{custom:[{label:'自定义',value:'整图'}]}},
      deep:{coreConclusion:'DO_NOT_SEND'}});
  }
  return {rows,paragraphs};
}

function setup({paper=fixture(),respond,authorize,access,source,delegated}={}) {
  const state={active:true,previews:[],tools:[],sent:[],events:[],auth:[],controller:new AbortController()};
  const env={TextEncoder,AbortController,crypto,structuredClone,document:{},llmSettingsState:{settings:{}},
    chrome:{storage:{onChanged:{addListener(){}}},runtime:{id:'extension',sendMessage:async()=>({allowed:true})}},
    SciLLM:{...reading,...figures,readerPromptInstruction:()=>''},currentWorkspaceSnapshot:{documentHash:'current'},
    isCurrentPanelContext:()=>state.active,
    async sendTabMessage(tab,request) {
      state.tools.push(request);
      assert.equal(tab,42);assert.equal(request.id,'bound');
      if(request.action==='getConnectedFigureReview') {
        assert.equal(request.module,'figures');assert.equal(request.edit,undefined);
        if(access && !(await access(request)))return {success:false,error:'当前隐私设置限制了本篇阅读资料。'};
        state.review ||= env.SciLLM.figureReview.prepare(state.question,paper.rows,paper.paragraphs);
        return {success:true,coverage:state.review.coverage,total:state.review.batches.length,
          batch:state.review.batches[request.index] || []};
      }
      if(request.action==='getConnectedReadingItem')return {success:true,editable:[],data:{text:request.item}};
      if(request.action==='listConnectedReadingItems')return {success:true,total:0,items:[]};
      throw Error('unexpected action '+request.action);
    }};
  vm.createContext(env);
  for(const name of ['core/publisher-skill-request','core/figure-review','workbench/agent-runner','core/article-chat-reading-tools']) {
    vm.runInContext(fs.readFileSync(require.resolve('../extension/'+name+'.js'),'utf8'),env);
  }
  state.api=env.SciLLM.figureReview;
  state.mode=q=>env.BrevessArticleReadingTools.modeFor(q,reading.articleChatMentionedModules(q),false);
  state.env=env;
  state.submit=async(q=question)=>{
    state.question=q;
    return env.BrevessArticleReadingTools.run({ctx:{tabId:42},question:q,selection:{model:'offline'},
      prepared:{id:'bound',strictHash:true,documentHash:'current',moduleMode:state.mode(q),materials:{title:'Test paper',history:[{question:'DO_NOT_SEND'}]}},
      signal:state.controller.signal,onPartial:value=>state.previews.push(value),onStatus:value=>state.events.push(value),
      authorize:async units=>{state.auth.push(units);return authorize?authorize(state):{allowed:true};},
      choice:{source,info:{delegated,transport:{async *streamTurn(payload){
        assert.equal(payload.model,'offline');
        const data=JSON.parse(payload.userPrompt);
        state.sent.push(data);
        const text=respond ? await respond(state,data,payload) : '已收到 '+data.figures.map(f=>f.label).join('、');
        yield {type:'text_delta',text:typeof text==='string'?text:JSON.stringify(text)};
        yield {type:'completed',success:true,finishReason:state.finishReason};
      }}}}});
  };
  return state;
}

test('figure comparison is read-only, including explicit module mentions, while edit and scoped routes still work',()=>{
  const s=setup();
  for (const q of [question,'@@@解图 看一下解图得到的结果有没有跟原文不符或者表达不准确的',
    '＠＠＠图解 逐图核对原文','对照图注看看图解有没有错误'])assert.equal(s.mode(q),'read',q);
  for (const q of ['请修改@@@解图中不准确的表述','@@@解图 检查并重新解图','@@@解图 核对@@@笔记与原文','@@@解图 保存结论']) {
    assert.equal(s.api.intent(q),false,q);assert.equal(s.mode(q),'edit');
  }
  assert.equal(s.env.BrevessArticleReadingTools.modeFor(question,['figures'],true),'');
});

test('18 figures / 216 Panels use their own sources and active saved fields, without listing, unrelated data or writes',async()=>{
  const s=setup(),reply=await s.submit();
  assert.match(reply,/18\/18 张图、216 个 Panel/);
  const selected=s.sent.flatMap(d=>d.figures);
  assert.equal(selected.length,18);
  selected.forEach((row,i)=>{
    assert.equal(row.panels.length,12);
    assert.equal(row.panels[11].custom[0].value,'保存值');
    assert.equal(row.overview[0].value,'Conclusion '+i);
    assert.equal(row.source.caption,'Caption '+i);
    assert.equal(row.source.passages.length,1);
    assert.match(row.source.passages[0].text,new RegExp('Source #'+i+'$'));
  });
  assert.doesNotMatch(JSON.stringify(s.sent),/DO_NOT_SEND/);
  assert(s.sent.length>1&&s.sent.length<18);
  assert.equal(s.auth.length,s.sent.length); assert(s.auth.every(n=>n>8192));
  assert.equal(s.tools.length,s.sent.length);
  assert(s.tools.every((r,i)=>r.action==='getConnectedFigureReview'&&r.index===i));
  assert.equal(s.events.filter(v=>v.includes('正在核对图解')).length,s.sent.length);
});

test('targeted comparison never sends other series or figures and reports missing originals and partial analyses',async()=>{
  const paper=fixture(10,1);
  const s=setup({paper});await s.submit('@@@解图 核对 Extended Data Fig. 1 的表述是否准确');
  assert.deepEqual(s.sent.flatMap(d=>d.figures.map(r=>r.label)),['Extended Data Figure 1']);
  const t=setup({paper});
  const [first,second,third,fourth]=paper.rows;
  delete first.standard;delete first.deep;
  second.caption=''; paper.paragraphs[1].text='';
  third.pendingStandard=third.standard;delete third.standard;delete third.deep;
  paper.paragraphs[3].text='';
  const answer=await t.submit();
  assert.match(answer,/Figure 1 缺少已保存/);assert.match(answer,/Figure 2 缺少图注/);
  assert.match(answer,/Figure 3 图解尚不完整/);assert.match(answer,/Figure 4 仅有图注/);
  const empty=setup({paper});assert.match(await empty.submit('核对@@@图解 Figure 1 是否准确'),/没有可与原文核对/);
  assert.equal(empty.sent.length,0);
});

test('a large comparison continues beyond twelve model calls and preserves split Panels',async()=>{
  const paper=fixture(18,20);
  for (const f of paper.rows)for(const p of f.standard.panels)p.directObservation='value'.repeat(450);
  const s=setup({paper});const reply=await s.submit();
  assert(s.sent.length>12);assert.match(reply,/360 个 Panel/);
  const entries=s.sent.flatMap(d=>d.figures.flatMap(row=>row.panels.map(p=>row.label+' '+p.panel)));
  assert.equal(entries.length,360);assert.equal(new Set(entries).size,360);
});

test('a denied batch cannot dispatch and cannot claim full coverage; cancellation or changed paper never yields a reply',async()=>{
  const denied=setup({authorize:s=>({allowed:s.auth.length<2})});
  const reply=await denied.submit();
  assert.equal(denied.sent.length,1);assert.match(reply,/第 2 批起尚未核对/);assert.match(reply,/已收到 Figure 1/);
  const minimized=setup({access:()=>false});
  await assert.rejects(minimized.submit(),/隐私设置/);assert.equal(minimized.sent.length,0);
  const abort=setup({authorize:s=>{s.controller.abort();return {allowed:true};}});
  await assert.rejects(abort.submit(),/已停止/);assert.equal(abort.sent.length,0);
  const switched=setup({respond:s=>{s.active=false;return 'old answer';}});
  await assert.rejects(switched.submit(),/论文已切换/);
  const incomplete=setup({respond:s=>{s.finishReason='max_tokens';return 'truncated';}});
  await assert.rejects(incomplete.submit(),/未返回完整/);
});

test('a tool-shaped result cannot trigger edits in the comparison route',async()=>{
  const s=setup({respond:()=>({message:'',calls:[{name:'edit_field'}]})});
  await assert.rejects(s.submit(),/未返回完整/);
  assert.equal(s.tools.length,1);assert.equal(s.sent.length,1);
});

const read=(n)=>({id:String(n),name:'read_item',args:{module:'figures',item:'figure'+n}});
test('ordinary article Q&A can read more than 40 distinct items across more than 12 rounds, with no fixed read batch count',async()=>{
  const s=setup({respond:({sent})=>{
    const i=sent.length-1;
    return i<16 ? {message:'',calls:Array.from({length:10},(_,j)=>read(i*10+j))} : {message:'处理完毕',calls:[]};
  }});
  assert.equal(await s.submit('@@@解图 请列出所有结果'),'处理完毕');
  assert.equal(s.sent.length,17);assert.equal(s.tools.length,160);assert.equal(s.auth.length,17);
  assert.equal(s.sent.at(-1).receipts.length,160);
});

test('directory loops end in an answer-only turn; requesting another tool at that point does not run it',async()=>{
  for (const ignore of [true,false]) {
    const s=setup({respond:({sent},data,payload)=>{
      if (sent.length===4) {
        assert.match(payload.systemPrompt,/No more tools/);
        if(!ignore)return {message:'已根据现有资料回答',calls:[]};
      }
      return {message:'',calls:[{id:'list'+sent.length,name:'list_items',args:{module:'figures',offset:100*sent.length}},read(1)]};
    }});
    if(ignore)await assert.rejects(s.submit('@@@解图 列出图录'),/连续读取相同资料/);
    else assert.equal(await s.submit('@@@解图 列出图录'),'已根据现有资料回答');
    assert.equal(s.tools.length,6);assert.equal(s.sent.length,4);
  }
});

test('old read receipts rotate out of a very long model context without losing recent data or stopping the run',async()=>{
  const s=setup({respond:({sent})=>{
    const i=sent.length-1;
    return i<20 ? {message:'',calls:Array.from({length:8},(_,j)=>read(i*8+j))} : {message:'完成',calls:[]};
  }});
  const send=s.env.sendTabMessage;
  s.env.sendTabMessage=async(...args)=>{
    const r=await send(...args);
    r.data.extra='x'.repeat(7700);
    return r;
  };
  assert.equal(await s.submit('@@@解图 请列出所有结果'),'完成');
  const context=s.sent.at(-1);
  assert(JSON.stringify(context).length<1048576);
  assert(context.receipts[0].result.omittedEarlierReads>0);
  assert.equal(context.receipts.at(-1).result.item,'figure159');
});

test('general article reading still stops immediately when cancelled during a large batch',async()=>{
  const s=setup({respond:()=>({message:'',calls:Array.from({length:100},(_,j)=>read(j))})});
  const send=s.env.sendTabMessage;
  s.env.sendTabMessage=async(...args)=>{
    const r=await send(...args);
    if(s.tools.length===41)s.controller.abort();
    return r;
  };
  await assert.rejects(s.submit('@@@解图 请列出所有结果'),/已停止/);
  assert.equal(s.tools.length,41);assert.equal(s.sent.length,1);
});

test('explicitly scoped counts and small batch validation are preserved for other Agent hosts',async()=>{
  const {createAgentRunner,parseAgentResponse}=require('../extension/workbench/agent-runner.js');
  const large=JSON.stringify({message:'',calls:Array.from({length:10},(_,i)=>read(i))});
  assert.throws(()=>parseAgentResponse(large),e=>e.code==='WORKBENCH_AGENT_INVALID_RESPONSE');
  let calls=0;
  const runner=createAgentRunner({maxCalls:1,tools:{definitions:[],context:()=>({}),execute:()=>++calls},
    transport:{async *streamTurn(){
      yield {type:'text_delta',text:JSON.stringify({message:'',calls:[read(1),read(2)]})};
      yield {type:'completed',success:true};
    }}});
  await assert.rejects(runner.run('bounded'),e=>e.code==='WORKBENCH_AGENT_LIMIT');
  assert.equal(calls,1);
});

test('independent review requests overlap in pairs, publish only completed batches and restore paper order',async()=>{
  for(const source of ['codex-local','client:antigravity']){
    let release;
    const gate=new Promise(resolve=>{release=resolve;});
    const s=setup({source,respond:async({sent},data)=>{
      const order=sent.length;
      if(order===1)await gate;
      if(order===2)return 'batch-2';
      if(order===3)await gate;
      return 'batch-'+order;
    }});
    const running=s.submit();
    await new Promise(setImmediate);
    try {
      assert.equal(s.sent.length,3);
      assert.equal(s.previews.length,1);
      assert.match(s.previews[0],/已完成 1\//);
      assert.match(s.previews[0],/batch-2/);
      assert.doesNotMatch(s.previews[0],/batch-1|batch-3/);
    } finally {release();}
    const reply=await running;
    assert.deepEqual(reply.match(/batch-\d+/g),s.sent.map((_,i)=>'batch-'+(i+1)));
    assert.equal(s.sent.length,s.auth.length);
    assert.equal(s.sent.length,s.review.batches.length);
  }
});

test('aborting both in-flight reviews blocks later batches and late responses',async()=>{
  let release,stops=0;
  const gate=new Promise(resolve=>{release=resolve;});
  const s=setup({source:'codex-local',respond:async(_,data,payload)=>{
    payload.signal.addEventListener('abort',()=>stops++);
    await gate;
    return 'late';
  }});
  const running=s.submit();
  await new Promise(setImmediate);
  s.controller.abort();
  release();
  await assert.rejects(running,/已停止/);
  assert.equal(stops,2);
  assert.equal(s.auth.length,2);
  assert.equal(s.sent.length,2);
  assert.equal(s.previews.length,0);
});

test('delegated clients remain serial and cancellation suppresses queued dispatch',async()=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const s=setup({source:'client:antigravity',delegated:true,respond:async()=>{
    await gate;return 'late';
  }});
  const running=s.submit();
  await new Promise(setImmediate);
  s.controller.abort();
  release();
  await assert.rejects(running,/已停止/);
  assert.equal(s.sent.length,1);
});

test('a parallel batch failure stops scheduling, labels the gap and keeps the other answer',async()=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const s=setup({source:'codex-local',respond:async({sent})=>{
    if(sent.length===2)throw Error('connection failed');
    await gate;
    return 'first complete';
  }});
  const running=s.submit();
  await new Promise(setImmediate);
  release();
  const answer=await running;
  assert.match(answer,/第 2 批未完成/);
  assert.match(answer,/connection failed/);
  assert.match(answer,/first complete/);
  assert.equal(s.sent.length,2);
});
