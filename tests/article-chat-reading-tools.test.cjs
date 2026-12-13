const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto').webcrypto;
const shared = require('../extension/core/reading-tools.js');
const source = fs.readFileSync(require.resolve('../extension/core/article-chat-reading-tools.js'),'utf8');

function sidebar() {
  let definition;
  const item = {title:'旧标题'}, calls=[];
  const current = {active:true};
  const env = {crypto,document:{},chrome:{storage:{onChanged:{addListener(){}}}},currentWorkspaceSnapshot:{documentHash:'current'},
    isCurrentPanelContext:()=>current.active, SciLLM:{...shared,readerPromptInstruction:()=>''},llmSettingsState:{settings:{}},
    Workbench:{createAgentRunner(options){definition=options.tools;return {run:async()=>({status:'completed',message:'完成'})};}},
    async sendTabMessage(tab,request){
      calls.push(request);
      if (request.id!=='owned' || tab!==42) return {success:false,error:'旧任务'};
      if(request.action==='listConnectedReadingItems')return {success:true,total:1,items:[{id:'F',label:'图 1',editable:['title']}]};
      if(request.action==='checkConnectedReadingAccess')return {success:true};
      if(request.edit){if(request.previous!==item.title)return {success:false,error:'原值已更新'};item.title=request.value;return {success:true,item:'F'};}
      return {success:true,data:{...item},editable:['title']};
    }};
  vm.runInNewContext(fs.readFileSync(require.resolve('../extension/core/publisher-skill-request.js'),'utf8'),env);
  vm.runInNewContext(source,env);
  async function tools(mode='edit',question='请修改@@@解图的图名'){
    await env.BrevessArticleReadingTools.run({ctx:{tabId:42},prepared:{id:'owned',documentHash:'current',strictHash:true,moduleMode:mode,materials:{}},
      question,choice:{info:{transport:{}}},signal:new AbortController().signal,onStatus(){}});
    return definition;
  }
  return {env,current,item,calls,tools};
}

test('the reading Agent saves only a field it read in the current paper and turn',async()=>{
  const a=sidebar(), t=await a.tools();
  const target={module:'figures',item:'F',field:'title'};
  const report=await t.execute('read_item',{...target});
  assert.equal(report.value,'旧标题');
  await assert.rejects(t.execute('edit_field',{...target,revision:'not-a-read',value:'错误'}));
  const record=await t.execute('read_item',{module:'figures',item:'F'});
  assert.equal(record.data.title,'旧标题');
  assert.equal(record.revisions.title,report.revision);
  const ack=await t.execute('edit_field',{...target,revision:report.revision,value:'新标题'});
  assert.equal(ack.saved,true);assert.equal(a.item.title,'新标题');
  await assert.rejects(t.execute('edit_field',{...target,revision:report.revision,value:'重放'}));
  const next=await t.execute('read_item',{...target});
  a.item.title='读者手动修正';
  await assert.rejects(t.execute('edit_field',{...target,revision:next.revision,value:'覆盖'}),/原值已变更/);
  a.current.active=false;
  await assert.rejects(t.execute('list_items',{module:'figures'}),/论文已切换/);
  assert.equal(a.calls.filter(c=>c.edit).length,1);
});
test('only a reader-selected editing turn exposes writes; scoped requests use the ordinary Q&A route',async()=>{
  const a=sidebar(), t=await a.tools('read');
  assert.deepEqual(Array.from(t.definitions,d=>d.name),['list_items','read_item']);
  await assert.rejects(t.execute('edit_field',{module:'figures'}),/未知/);
  const mode=a.env.BrevessArticleReadingTools.modeFor;
  assert.equal(mode('请检查五个模块',[],false),'read');
  assert.equal(mode('请检查@@@高亮', ['highlights'],false),'edit');
  assert.equal(mode('请修改笔记',[],true),'');
  assert.equal(mode('请定义这个词',[],false),'');
  a.env.currentWorkspaceSnapshot.documentHash='another-pdf';
  await assert.rejects(t.execute('list_items',{module:'figures'}),/论文已切换/);
});

test('module mentions are recognized in Chinese prose before and after the caret',()=>{
  const {articleChatMentionedModules:mentions,articleChatModuleTrigger:trigger}=shared;
  assert.deepEqual(mentions('请处理@@@解图里面的 Fig 1，检查＠＠＠高亮和@@@解图'),['figures','highlights']);
  assert.deepEqual(mentions('@提问、@@来源、@@@@大纲、@@@ 大纲'),[]);
  assert.deepEqual(mentions('请比较@@@大纲与@@@笔记。'),['outline','notes']);
  assert.deepEqual(trigger('前@@@后',4),{symbol:'@@@',query:'',start:1,end:4});
  assert.deepEqual(trigger('请@@@高亮的',5),{symbol:'@@@',query:'高',start:1,end:6});
  for(const value of ['@@@大纲','@@@ 笔','@@@@','@@','普通消息']) assert.equal(trigger(value,value.length),null);
  assert.equal(trigger('@@@',2,3),null);
});
test('writes require the module named in this question',async()=>{
  const a=sidebar(), t=await a.tools('edit','请检查@@@高亮');
  assert.deepEqual(Array.from((await t.context()).writableModules),['highlights']);
  assert.ok(!t.definitions.some(d=>d.name==='regenerate_figure'));
  await assert.rejects(t.execute('edit_field',{module:'figures',item:'F',field:'title',value:'替换'}),/没有引用/);
});

test('regenerating a referenced Figure uses its saved evidence basis and reports one confirmed run',async()=>{
  const a=sidebar(),figureId='figure-1',key=JSON.stringify([figureId]);
  a.env.currentWorkspaceSnapshot.figures={figures:[{figureId,figureLabel:'Fig 1',pendingStandard:{basis:'caption_context'}}]};
  a.item.labels=['A','B'];let count=0;
  a.env.runSingleFigureAnalysis=async(id,options)=>{
    assert.equal(id,figureId);assert.equal(options.figureInputMode,'text');
    count++;a.item.savedAnalysis={standard:{complete:true,panels:['A','B'],coreConclusion:'整图概览',overviewItem:'overview'}};
    return {completed:true,figureId,panelCount:2,conclusion:'整图概览'};
  };
  const t=await a.tools('edit','请修复@@@解图里面的 Fig 1');
  const item={module:'figures',item:key};
  await assert.rejects(t.execute('regenerate_figure',item),/先读取/);
  await t.execute('read_item',item);
  const [first,again]=await Promise.all([t.execute('regenerate_figure',item),t.execute('regenerate_figure',item)]);
  assert.equal(count,1);assert.equal(first.panelCount,2);assert.deepEqual(first,again);
});

test('regeneration never confirms a complete Figure when the reread has only a partial checkpoint',async()=>{
  const a=sidebar(),figureId='figure-1',key=JSON.stringify([figureId]);
  a.env.currentWorkspaceSnapshot.figures={figures:[{figureId,figureLabel:'Fig 1'}]};
  a.item.labels=['A','B'];a.item.savedAnalysis={standard:{complete:false,panels:['A']}};
  a.env.runSingleFigureAnalysis=async()=>({completed:true,figureId});
  const t=await a.tools(),item={module:'figures',item:key};
  await t.execute('read_item',item);
  await assert.rejects(t.execute('regenerate_figure',item),/未能核实/);
});

test('publisher Q&A verifies a write and never reports a model-only success',async()=>{
  const a=sidebar();
  a.env.SciLLM.publisherSkillIntent=()=> 'repair';
  a.env.fetch=async()=>({ok:true,text:async()=> 'Inspect the current article.'});
  a.env.chrome.runtime={getURL:resource=>resource};
  const view={success:true,revision:0,candidates:[{id:'paper',kind:'root',selector:'#paper'}],installed:[]};
  let commits=0,rounds=0,scenario='model-only';
  a.env.sendTabMessage=async(_tab,request)=>{
    if(request.action==='inspectPublisherReadingPage')return {...view};
    assert.equal(request.action,'updatePublisherReadingPage');
    view.revision++;view.installed=[...view.candidates];commits++;
    return {success:true,saved:true,revision:view.revision,removed:false,changed:[{kind:'root',selector:'#paper'}]};
  };
  a.env.Workbench.createAgentRunner=({tools})=>({async run(){
    rounds++;
    if(scenario==='recover' && rounds===2)await tools.execute('apply_publisher_changes',{ids:['paper']});
    return {status:'completed',message:'模型声称已保存'};
  }});
  const run=()=>a.env.BrevessArticleReadingTools.run({ctx:{tabId:42},prepared:{id:'owned',moduleMode:'edit',materials:{}},
    question:'请修复当前页面的@@@大纲',choice:{info:{transport:{}}},signal:new AbortController().signal,onStatus(){}});
  assert.match(await run(),/本次没有保存适配/);assert.equal(commits,0);assert.equal(rounds,2);
  rounds=0;scenario='recover';
  assert.match(await run(),/已保存本页适配（正文与大纲）/);assert.equal(commits,1);assert.equal(rounds,2);
});
