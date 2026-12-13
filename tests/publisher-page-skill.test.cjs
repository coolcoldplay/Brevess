const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { projectFile } = require('../scripts/project-paths.cjs');
require('../extension/core/publisher-skill-request.js');
require('../extension/core/figure-raster-type.js');

test('ordinary Q&A, diagnosis, edits and undo have different publisher skill routes', () => {
  const intent=global.SciLLM.publisherSkillIntent;
  assert.equal(intent('解释图 3 的结论'),'');
  assert.equal(intent('请优化@@@大纲标题的文字表述'),'');
  assert.equal(intent('请只检查@@@大纲是否混入期刊导航，不要修改'),'inspect');
  assert.equal(intent('请检查@@@大纲的网页适配是否正常'),'inspect');
  assert.equal(intent('检查期刊侧栏并隐藏多余的导航栏，修复@@@大纲'),'repair');
  assert.equal(intent('请优化网页的@@@大纲并隐藏期刊侧栏'),'repair');
  assert.equal(intent('撤销本页网页适配，恢复@@@大纲'),'remove');
  const access=global.SciLLM.publisherWritableModules;
  assert.deepEqual(access('请优化当前页面的@@@大纲。顺便用@@@解图检查图片尺寸。',['outline','figures']),['outline']);
  assert.deepEqual(access('撤销当前网页适配，恢复@@@大纲和@@@解图。',['outline','figures']),['outline','figures']);
  assert.deepEqual(access('请检查@@@大纲的网页适配是否正常',['outline']),[]);
});

test('binary image servers must deliver a recognizable raster signature', () => {
  const type=global.SciLLM.figureBinaryRasterType;
  assert.equal(type(Buffer.from('<html>502</html>')),'');
  assert.equal(type(Buffer.from('<svg></svg>')),'');
  assert.equal(type(Buffer.from([255,216,255,224])),'image/jpeg');
  assert.equal(type(Buffer.from('89504e470d0a1a0a0000000d49484452','hex')),'image/png');
});

test('publication repairs preserve evidence, validate candidates, survive reload and can be removed', async t => {
  const browser=await chromium.launch({channel:'msedge'});t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.route('https://journal.test/**',r=>r.fulfill({contentType:'text/html',body:
    '<nav id="site"><a href="/issues">All issues</a></nav><main id="paper"><h2>Abstract</h2><p>'+'Journal article text. '.repeat(12)+'</p>'+
    '<h2>Results</h2><div id="artwork"><img src="data:,x"><p>Figure 1. A complete map and its legend.</p></div></main>'+
    '<aside id="science"><table><tr><td>Data</td></tr></table><a>Notes</a></aside>'}));
  await page.goto('https://journal.test/current');
  const install=async()=>{
    await page.evaluate(()=>{window.chrome.runtime={sendMessage:async m=>{
      if(m.method==='set')sessionStorage.setItem(m.key,JSON.stringify(m.record));
      return {success:true,data:JSON.parse(sessionStorage.getItem(m.key)||'null')};
    }};});
    await page.addScriptTag({path:projectFile('core/publisher-page-adaptation.js')});
  };
  await install();
  const first=await page.evaluate(async()=>{
    const p=SciLLM.publisherPageAdaptation,view=await p.inspect(document),binding=p.binding(document,view);
    const ids=binding.candidates.filter(c=>['#paper','#site','#artwork'].includes(c.selector)).map(c=>c.id);
    const again=p.binding(document,await p.inspect(document),binding);
    if(!ids.every(id=>again.candidates.some(c=>c.id===id)))throw Error('Live candidate IDs changed on reread');
    const written=await p.update(document,binding,ids,false,()=>{},'turn');
    let stale=false;try{await p.update(document,binding,ids,false,()=>{},'turn');}catch{stale=true;}
    return {changed:written.changed.length,stale,headings:p.outline(document,[]).map(n=>n.title),figure:p.figures(document)[0].name,
      protected:view.candidates.filter(c=>c.kind==='chrome').every(c=>c.selector!=='#science')};
  });
  assert.deepEqual(first,{changed:3,stale:true,headings:['Abstract','Results'],figure:'Figure 1',protected:true});
  await page.reload();await install();
  const second=await page.evaluate(async()=>{
    const p=SciLLM.publisherPageAdaptation;await p.restore(document);
    const applied=document.querySelector('#site').hasAttribute('data-brevess-page-chrome');
    const view=await p.inspect(document),binding=p.binding(document,view);
    await p.update(document,binding,binding.candidates.filter(c=>view.installed.some(s=>s.kind===c.kind&&s.selector===c.selector)).map(c=>c.id),true,()=>{},'turn');
    return {applied,after:p.has(document),figure:!!document.querySelector('#artwork img'),navMarked:document.querySelector('#site').hasAttribute('data-brevess-page-chrome')};
  });
  assert.deepEqual(second,{applied:true,after:false,figure:true,navMarked:false});
});

test('the page rule store checks the sending page, current turn, module and revision', async () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const url = 'https://journal.test/current', key = 'brevess.publisherPageRule.v1.' + url;
  const sender = {id:'extension',tab:{id:17},frameId:0,documentId:'doc',url:url+'#methods'};
  const records = {};
  let receive, allowed = ['outline'];
  const chrome = {
    runtime:{id:'extension',onMessage:{addListener(listener){receive=listener;}}},
    storage:{local:{get:async id=>({[id]:records[id]}),set:async changes=>Object.assign(records,changes)}},
    tabs:{async sendMessage(tab,message,target) {
      assert.equal(tab,17);assert.equal(target.documentId,'doc');
      return {success:message.id==='current',publisherModules:allowed};
    }}
  };
  const source=fs.readFileSync(projectFile('core/publisher-page-rule-store.js'),'utf8');
  vm.runInNewContext(source,{URL,chrome,navigator:{locks:{request:(_key,work)=>work()}}});
  const send=(payload,origin=sender)=>new Promise(resolve=>receive({type:'BREVESS_PUBLISHER_PAGE_RULE',key,...payload},origin,resolve));
  const write=(turn,revision,rules)=>send({method:'set',turn,record:{version:1,revision,rules}});
  const root={kind:'root',selector:'#text'}, figure={kind:'figure',selector:'#fig2',name:'Figure 2'};
  assert.equal((await send({method:'get',key:key+'2'})).success,false);
  assert.equal((await send({method:'get'},{...sender,frameId:3})).success,false);
  assert.equal((await write('old',1,[root])).success,false);
  assert.equal((await write('current',1,[root])).success,true);
  assert.equal((await write('current',1,[])).success,false);
  assert.equal((await write('current',2,[root,figure])).success,false);
  allowed=['figures'];
  assert.equal((await write('current',2,[root,figure])).success,true);
  assert.equal((await write('current',3,[])).success,false);
  assert.equal((await send({method:'get'})).data.rules.length,2);
});
