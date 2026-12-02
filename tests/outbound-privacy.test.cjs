const test = require('node:test');
const assert = require('node:assert/strict');
const {createOutboundPolicy,outboundSourceHost} = require('../extension/core/outbound-policy.js');
const {isMineruUploadUrl,readBoundedBytes} = require('../extension/core/pdf-workspace.js');

function fixture(initial = {}) {
  const key = 'brevessOutboundPolicyV1';
  const values = {[key]:initial};
  let listener;
  const storage = {
    async get(name) { return {[name]:structuredClone(values[name])}; },
    async set(row) { Object.assign(values,structuredClone(row)); }
  };
  const api = createOutboundPolicy(storage,{addListener(fn){listener=fn;}},()=>new Date('2026-12-02T12:00:00Z'));
  const calls=[];
  const raw=async (url,options)=>{calls.push([url,options?.method]);return 'ok';};
  raw.stream=async function* (url,opts) { await raw(url,opts); yield 'line'; };
  return {api,calls,values,fetch:api.guardFetch(raw),change(next){values[key]=next; listener({[key]:{}},'local');}};
}
const model='https://model.example/v1/inference',site='https://lab.example/paper';
const post={method:'POST',body:JSON.stringify({max_tokens:5,query:'ordinary research question'})};

test('mixed sources respect the protected origin and its subdomains', async()=>{
  const f=fixture({domains:['lab.example']});
  await assert.rejects(f.fetch.forSources(['https://public.example/', 'https://notes.lab.example/'])(model,post),{code:'OUTBOUND_DENIED'});
  assert.deepEqual(f.calls,[]);
  assert.equal(await f.fetch.forSources(['https://otherlab.example/'])(model,post),'ok');
});
test('local PDF and remote PDF keep their source policy through the reader', async()=>{
  const f=fixture({domains:['file:','lab.example']});
  for(const origin of ['file:///documents/paper.pdf',site]){
    const source='chrome-extension://test/pdf-reader.html?source='+encodeURIComponent(origin);
    assert.equal(outboundSourceHost(source),origin.startsWith('file')?'file:':'lab.example');
    await assert.rejects(f.api.assertSources([source]),{code:'OUTBOUND_DENIED'});
  }
});
test('concurrent requests reserve at most the available daily allowance', async()=>{
  const f=fixture({dailyRequests:1});const call=f.fetch.forSources([site]);
  const attempts=await Promise.allSettled([call(model,post),call(model,post)]);
  assert.deepEqual(attempts.map(x=>x.status),['fulfilled','rejected']);
  assert.equal(attempts[1].reason.code,'OUTBOUND_BUDGET');
  assert.equal(f.values.brevessOutboundDailyV1.requests,1);
  assert.equal(f.calls.length,1);
});
test('source policy changes stop the next streamed request before any provider call',async()=>{
  const f=fixture();const call=f.fetch.forSources([site]);
  await call(model,post);f.change({blockAll:true});
  await assert.rejects(async()=>{for await(const line of call.stream(model,post)) assert.fail(line);},{code:'OUTBOUND_DENIED'});
  assert.equal(f.calls.length,1);
});
test('site caps apply independently and preserve one total per real request',async()=>{
  const f=fixture({siteRequests:1});
  await f.fetch.forSources([site,site+'/other'])(model,post);
  await assert.rejects(f.fetch.forSources([site])(model,post),{code:'OUTBOUND_BUDGET'});
  await f.fetch.forSources(['https://second.example/'])(model,post);
  assert.equal(f.values.brevessOutboundDailyV1.requests,2);
  assert.deepEqual(f.values.brevessOutboundDailyV1.sites,{'lab.example':1,'second.example':1});
});
test('request size and declared output both contribute to the volume allowance',async()=>{
  const f=fixture({dailyBudget:Buffer.byteLength(post.body)+4});
  await assert.rejects(f.fetch(model,post),{code:'OUTBOUND_BUDGET'});
  await f.api.reserve([site],{units:10});
  assert.equal(f.values.brevessOutboundDailyV1.units,10);assert.equal(f.calls.length,0);
});
test('native model turns share the site budget with HTTP and recheck before use',async()=>{
  const f=fixture({siteRequests:1}); let turns=0;
  const client={async *streamTurn() {turns++;yield 'result';},health:async()=>true};
  const native=f.api.guardNative(client,[site]);
  assert.equal(await native.health(),true);
  assert.deepEqual(await Array.fromAsync(native.streamTurn({userPrompt:'public note',maxOutputTokens:20})),['result']);
  await assert.rejects(f.fetch.forSources([site])(model,post),{code:'OUTBOUND_BUDGET'});
  f.change({blockAll:true});
  await assert.rejects(Array.fromAsync(native.streamTurn({userPrompt:'public note'})),{code:'OUTBOUND_DENIED'});
  assert.equal(turns,1);
});
test('automatic online speech needs a site opt-in and honors later revocation',async()=>{
  const f=fixture();
  assert.equal(await f.api.onlineSpeechAllowed(site),false);
  f.change({onlineSpeechSites:['lab.example']});
  assert.equal(await f.api.onlineSpeechAllowed('https://paper.lab.example/'),true);
  assert.equal(await f.api.onlineSpeechAllowed('https://outside.example/'),false);
  f.change({domains:['lab.example'],onlineSpeechSites:['lab.example']});
  await assert.rejects(f.api.onlineSpeechAllowed(site),{code:'OUTBOUND_DENIED'});
});
test('public PLOS sharing retains the paper identity without private URL parameters',()=>{
  const {publicArticleShareUrl}=require('../extension/core/faithful-page-snapshot.js');
  assert.equal(publicArticleShareUrl('https://journals.plos.org/ploscompbiol/article?id=10.1371/journal.pcbi.1000808&session=example'), 'https://doi.org/10.1371/journal.pcbi.1000808');
  assert.equal(publicArticleShareUrl('https://lab.example/view?case=100#private'), 'https://lab.example/view');
});
test('cancelled requests reserve no new usage before dispatch',async()=>{
  const f=fixture();const abort=new AbortController();abort.abort();
  await assert.rejects(f.fetch(model,{...post,signal:abort.signal}),{name:'AbortError'});
  assert.equal(f.values.brevessOutboundDailyV1,undefined);
});
test('a high-impact Agent batch stops before changing a research project if the user declines',async()=>{
  const {createAgentRunner}=require('../extension/workbench/agent-runner.js');
  let writes=0, approvals=0;
  const tools={definitions:[],context:async()=>({projectId:'test-study'}),execute:async()=>{writes++;}};
  const transport={async *streamTurn(){
    yield {type:'text_delta',text:JSON.stringify({message:'',calls:[{id:'action',name:'edit_project',args:{expectedProjectId:'test-study',operations:[]}}]})};
    yield {type:'completed',success:true};
  }};
  const runner=createAgentRunner({tools,transport,approveChanges:async changes=>{approvals++;assert.equal(changes[0].name,'edit_project');return false;}});
  await assert.rejects(runner.run('Review our study materials.'),{code:'CANCELLED'});
  assert.equal(writes,0);assert.equal(approvals,1);
});
test('MinerU uses the published HTTPS storage endpoints and bounded binary streams',async()=>{
  assert.equal(isMineruUploadUrl('https://mineru.oss-cn-shanghai.aliyuncs.com/sample.pdf'),true);
  assert.equal(isMineruUploadUrl('https://unrelated.example/sample.pdf'),false);
  assert.equal(isMineruUploadUrl('http://mineru.net/sample.pdf'),false);
  const bytes=Uint8Array.of(1,2,3,4);
  assert.deepEqual(await readBoundedBytes(new Response(bytes),4,'LIMIT'),bytes);
  await assert.rejects(readBoundedBytes(new Response(bytes),3,'LIMIT'),{code:'LIMIT'});
});
