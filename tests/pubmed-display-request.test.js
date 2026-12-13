const test = require('node:test');
const assert = require('node:assert/strict');
const research = require('../extension/web-filters-general/research.js');
const model = require('../extension/web-filters-general/model.js');
const schema = require('../extension/web-filters-general/schema.js');

const url = 'https://pubmed.ncbi.nlm.nih.gov/?term=GBM';
const target = {frame:'top', roots:[], selector:'article.full-docsum'};
const op = {type:'pubmedAbstracts', target};
const source = {id:'s1', title:'PubMed', url, frames:[{frameId:0, ok:true, data:{sample:[],total:10}}]};
async function request(question, options = {}, createTask = () => {throw Error('MODEL_REQUIRED');}) {
  const unified = {mode:'display', targetSource:'s1', scope:await schema.scope(url),
    targets:[], references:[], previousTargets:[], layout:{regions:[], capabilities:[op]}, ...options};
  return research.answer({question, sources:[source], unified, createTask});
}

test('full-abstract request works with previously selected elements and preserves prior edits', async () => {
  const prior = {type:'style', target:{...target,selector:'.docsum-title'}, styles:{color:'pink'}};
  const previous = model.planReply({kind:'plan',name:'Title color',operations:[prior]}, {scope:await schema.scope(url)});
  const {plan,steps} = await request('所有检索到的文献显示完整摘要，并把摘要字号改成18px', {previous, targets:[{id:'n1'}]});
  assert.equal(steps,0);
  assert.deepEqual(plan.operations,[prior,op,{type:'style',target:{...target,selector:'article.full-docsum .docsum-snippet'},styles:{'font-size':'18px'}}]);
});
test('ambiguous, negative, selective and unsupported requests are left to the configured model', async () => {
  for (const q of ['不要显示完整摘要','只展开第一篇的摘要','这个摘要说了什么','显示完整摘要，同时隐藏广告']) {
    await assert.rejects(request(q),/MODEL_REQUIRED/);
  }
  await assert.rejects(request('显示完整摘要', {targets:[{id:'n1'}]}),/MODEL_REQUIRED/);
  await assert.rejects(request('显示所有检索结果的完整摘要',{layout:null}),/MODEL_REQUIRED/);
});
test('only the verified result-card target is accepted for full abstracts', async () => {
  for (const bad of [{...target,selector:'body'},{...target,frame:'frame1'},{...target,roots:['main']}]) {
    assert.throws(()=>schema.validate({schemaVersion:2,id:'case',revision:0,name:'preview',scope:{mode:'route',origin:'https://pubmed.ncbi.nlm.nih.gov',path:'/',exactHash:''},operations:[{...op,target:bad}]}));
  }
});
test('a single fenced JSON object with surrounding prose can be read, ambiguous or executable output cannot', () => {
  const fenced=['```json','{"kind":"plan"}','```'].join('\n');
  assert.deepEqual(model.parseReply('方案如下。\n'+fenced+'\n请查看预览。'),{kind:'plan'});
  for (const raw of [fenced+'\n'+fenced, fenced+'\n{"kind":"unsupported"}',fenced.replace('json','js'),'[]']) assert.throws(()=>model.parseReply(raw));
});
test('a malformed tool request can be corrected into a combined display plan without executing the malformed call', async () => {
  const replies=[{kind:'tool',source:'s1',tool:'inspect',args:{frameId:0,selector:'unknown'}},
    {kind:'plan',name:'摘要和标题',operations:[op,{type:'style',target:{...target,selector:'.docsum-title'},styles:{'font-weight':'bold'}}]}];
  const createTask=()=>({adapter:{async *generateTextStream(input){
    const payload=JSON.parse(input.userPrompt);
    assert.equal(payload.unified.layout.capabilities[0].type,'pubmedAbstracts');
    if(replies.length===1)assert.equal(payload.correction.code,'TOOL_ARGUMENT_INVALID');
    yield {type:'text_delta',text:JSON.stringify(replies.shift())};yield {type:'completed'};
  }}});
  const result=await request('展开本页摘要，并将标题加粗',{},createTask);
  assert.equal(result.repairs,1);
  assert.deepEqual(result.plan.operations.map(x=>x.type),['pubmedAbstracts','style']);
});

const modules = require('../extension/web-filters-general/reading-modules.js');
const savedName = '补充遗漏的 PubMed 链接蓝色';
const oldButton = {type:'replaceColor', target:{frame:'top',roots:[],selector:'body'},
  from:[32,85,138,1], to:[255,192,203,1], properties:['color','background-color']};
const oldLink = {...oldButton, from:[0,113,188,1]};
const largerText = {type:'style',target,styles:{'font-size':'19px'}};

function readingEntry(name, id, operations, host = 'pubmed.ncbi.nlm.nih.gov') {
  return {builtinId:null, enabled:true, module:{schemaVersion:1, id, revision:1, name, description:'', priority:100,
    match:{hosts:[host],excludeHosts:[],pathPrefixes:[],excludePrefixes:[],pathMode:'any'},
    rules:modules.baseRules({kind:'display',pageType:'results',outline:[],operations})}};
}

test('upgrade removes only the retired PubMed preset and its copies, preserving mixed rules and normal site preferences', async () => {
  const changedColor = {...oldButton, to:[100,100,190,1]};
  const mixed = readingEntry(savedName + ' · 副本', 'mixed', [oldButton,largerText,oldLink,changedColor]);
  const sharedScope = readingEntry(savedName, 'two-sites', [oldButton]);
  sharedScope.module.match.hosts.push('elsewhere.test');
  let value = {version:1,generation:4,deletedBuiltins:['wikipedia'],entries:[
    ...modules.builtins().filter(e=>e.builtinId==='pubmed-results'),
    readingEntry(savedName,'retired',[oldButton,oldLink]), mixed,
    readingEntry('独立配色','independent',[oldButton]),
    readingEntry(savedName,'other-site',[oldButton],'elsewhere.test'), sharedScope]};
  let writes = 0;
  const repo = modules.repository({readRaw:async()=>value,writeRaw:async s=>{value=structuredClone(s);writes++;}});
  const [s,again] = await Promise.all([repo.read(),repo.read()]);
  assert.deepEqual(s,again);
  assert.equal(writes,1);
  assert.equal(s.generation,5);
  assert.deepEqual(s.deletedBuiltins,['wikipedia']);
  assert.deepEqual(s.entries.map(e=>e.module.id),['reading-builtin-pubmed-results','mixed','independent','other-site','two-sites']);
  assert.equal(s.entries[0].module.rules.abstracts,true);
  assert.deepEqual(s.entries[0].module.rules.operations,[]);
  assert.equal(s.entries[1].module.revision,2);
  assert.deepEqual(s.entries[1].module.rules.operations,[largerText,changedColor]);
  assert.deepEqual(s.entries[2].module.rules.operations,[oldButton]);
  assert.ok(s.entries.every(e=>e.enabled));
  assert.equal((await repo.read()).generation,5);
  assert.equal(writes,1);
});

test('legacy automatic plans migrate through the shared repository, retry a failed write and preserve later edits', async () => {
  const scope = await schema.scope(url,'pubmed-results');
  const legacy = (id,name,operations) => ({enabled:true,autoApply:true,plan:{schemaVersion:2,id,revision:1,name,scope,operations}});
  let value = {version:2,generation:2,entries:[legacy('old',savedName,[oldButton]),
    legacy('keep',savedName+' · 副本 · 副本',[oldButton,op]),legacy('user','其他配色',[oldButton])]};
  let failOnce = true, writes = 0;
  const browser = {storage:{local:{get:async()=>({[schema.KEY]:value}),set:async patch=>{
    if(failOnce){failOnce=false;throw Error('storage busy');}
    value=structuredClone(patch[schema.KEY]);writes++;
  }}}};
  const repo = schema.browserRepository(browser);
  assert.equal(repo,schema.browserRepository(browser));
  await assert.rejects(repo.read(),/storage busy/);
  assert.equal(value.entries.length,3);
  const [migrated,alsoRead] = await Promise.all([repo.read(),repo.read()]);
  assert.deepEqual(migrated,alsoRead);
  assert.deepEqual(migrated.entries.map(e=>e.plan.id),['keep','user']);
  assert.deepEqual(migrated.entries[0].plan.operations,[op]);
  assert.equal(migrated.entries[0].autoApply,true);
  assert.equal(migrated.entries[0].plan.revision,2);
  assert.equal(migrated.generation,3);
  assert.equal(writes,1);
  await assert.rejects(repo.disable('user',2),/GENERATION_CONFLICT/);
  assert.equal((await repo.disable('user',3)).entries[1].enabled,false);
});
