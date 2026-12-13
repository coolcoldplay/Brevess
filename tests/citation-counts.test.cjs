'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../extension/core/journal-metrics.js');
const C = require('../extension/core/citation-counts.js');
const {refine} = require('../extension/core/journal-metrics-filter.js');
const radar = require('../extension/core/literature-radar-model.js');
const library = require('../extension/workbench/global-library.js');

test('only strong single-paper identifiers qualify, never generic row numbers or titles', () => {
  assert.equal(C.keyFor({source:'pubmed',id:'34265844'}),'pmid:34265844');
  assert.equal(C.keyFor({id:'epmc:MED:34265844'}),'pmid:34265844');
  assert.equal(C.keyFor({url:'https://pubmed.ncbi.nlm.nih.gov/34265844/?from=test#x'}),'pmid:34265844');
  assert.equal(C.keyFor({url:'https://pmc.ncbi.nlm.nih.gov/articles/PMC8371605/'}),'pmc:PMC8371605');
  assert.equal(C.keyFor({sourceRecords:[{fields:{doi:'https://doi.org/10.1016/S1234(00)12345-X'}}]}),'doi:10.1016/s1234(00)12345-x');
  assert.equal(C.keyFor({url:'https://europepmc.org/article/MED/123'}),'pmid:123');
  for (const item of [{id:123,title:'PMID 123'}, {pmid:123,contentType:'web'}, {url:'https://example.org/123/'},
    {url:'https://pubmed.ncbi.nlm.nih.gov.example.com/123/'},{pmid:'42 OR ALL'}, {doi:'10.1000/x?q=private'},
    {pmid:'123',sourceRecords:[{pmid:'456'}]}, {pmid:'123',conflicts:[{}]}]) assert.equal(C.keyFor(item),'');
});

test('Europe PMC request is a fixed credential-free POST of identifiers, with exact joins and zero preserved', async () => {
  const keys=['pmid:34265844','pmc:PMC1234','doi:10.1056/abc','doi:10.1000/xyz','pmid:123'];
  const values=await C.download(keys,async(url,opts)=>{
    assert.equal(url,'https://www.ebi.ac.uk/europepmc/webservices/rest/searchPOST');
    assert.equal(opts.method,'POST');
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.referrerPolicy,'no-referrer');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.body.get('query'),'(SRC:MED AND EXT_ID:34265844) OR PMCID:PMC1234 OR DOI:"10.1056/abc" OR DOI:"10.1000/xyz" OR (SRC:MED AND EXT_ID:123)');
    const result=[{doi:'10.1056/ABC',citedByCount:99},{source:'MED',id:'34265844',citedByCount:0},
      {source:'PPR',id:'123',citedByCount:40},{pmcid:'PMC1234',citedByCount:12},
      {doi:'10.1000/xyz',citedByCount:31},{doi:'10.1000/xyz',citedByCount:11}];
    return Response.json({hitCount:result.length,resultList:{result}});
  });
  assert.deepEqual(keys.map(k=>values.get(k)),[0,12,99,null,undefined]);
  for (const id of ['pmid:ABC','pmid:0','pmid:1 OR 2','doi:10.1000/test" OR ALL','doi:','doi:10.1234/x\nquery','pmc:12']) {
    await assert.rejects(C.download([id],assert.fail),/CITATION_IDENTIFIER/);
  }
  await assert.rejects(C.download(keys,async()=>Response.json({hitCount:1,resultList:{result:[]}})),/CITATION_RESPONSE/);
});

test('cache coalesces simultaneous lookups, blocks private sources individually and keeps known counts on failure',async()=>{
  let at=1000, calls=0, fail=false;
  const records=new Map();
  const service=C.createService({now:()=>at,
    store:async(keys,values)=>keys.map((key,i)=>values?records.set(key,values[i]):records.get(key)),
    load:async keys=>{
      calls++;
      assert.deepEqual(keys,['pmid:123','pmid:456']);
      if(fail)throw Error('offline');
      return new Map([['pmid:123',0]]);
    }});
  const keys=['pmid:123','pmid:456','pmid:789','pmid:123'], allowed=[true,true,false,true];
  const read=()=>service(keys,true,allowed);
  assert.equal((await service(keys,false,allowed)).due,true);
  assert.equal((await service(keys,true,keys.map(()=>false))).due,false);
  assert.equal(calls,0);
  const [a,b]=await Promise.all([read(),read()]);
  assert.deepEqual(a,b);
  assert.deepEqual(a.rows.map(v=>v.count),[0,null,null,0]);
  assert.equal(a.rows[2].offline,true);
  assert.equal(calls,1);
  at+=C.day-1;
  await read();assert.equal(calls,1);
  at+=1;fail=true;
  const offline=await read();
  assert.equal(offline.rows[0].stale,true);
  assert.equal(offline.rows[0].failed,true);
  assert.equal(offline.rows[0].count,0);
  await read();assert.equal(calls,2);
  at+=900001;fail=false;
  assert.equal((await read()).rows[0].stale,false);
  assert.equal(calls,3);
  assert.equal((await service(['invalid'],true,[true])).denied,true);
});

test('stable numeric order, inclusive bounds, no data and exact zero intersect JCR and IF filters',()=>{
  const items=['a','b','c','d','e','f'],rows=[10,2,null,0,10,-1].map((citationCount,i)=>({
    citationCount,impact:i===1?'3.2':'7.7',best:i===4?'Q3':'Q1'}));
  const apply=filters=>refine(items,rows,filters).join('');
  assert.equal(apply({sort:'cites-desc'}),'aebdcf');
  assert.equal(apply({sort:'cites-asc'}),'dbaecf');
  assert.equal(apply({maxCites:0}),'d');
  assert.equal(apply({noCites:true}),'cf');
  assert.equal(apply({minCites:2,maxCites:10,quartiles:['Q1'],min:7.7}),'a');
  assert.equal(apply({minCites:2,maxCites:10,sort:'if-asc'}),'bae');
});

test('source counts survive the read-only radar projection without summing providers',()=>{
  const old=radar.radarCitation('10','Scopus',1),recent=radar.radarCitation(0,'Crossref',10);
  const record=library.radarBibliography({id:'1',...old,sourceRecords:[recent]},'pubmed');
  assert.deepEqual(record.citation,{provider:'Crossref',count:0,at:10});
  for(const n of [null,undefined,'',-1,2.1,'1.5',false])assert.deepEqual(radar.radarCitation(n,'Crossref',1),{});
  assert.deepEqual(radar.radarCitation(2,'unknown',1),{});
});

test('retry transient Europe PMC failures once, but never a quota denial or a cancelled permission',async()=>{
  for(const status of [503,429,'timeout','permission']){
    let calls=0, listener;
    const query=C.createService({
      changes:{addListener(fn){listener=fn;}},store:async()=>[],
      pause:async()=>{if(status==='permission')listener({brevessCitationsLibrary:{newValue:false}},'local');},
      load:async keys=>{
        if (++calls>1) return new Map([[keys[0],7]]);
        if (status==='timeout') throw new DOMException('timeout','TimeoutError');
        return C.download(keys,async()=>new Response('',{status:status==='permission'?503:status}));
      }
    });
    const {rows}=await query(['pmid:123'],true,[true]);
    const retry=status===503||status==='timeout';
    assert.equal(calls,retry?2:1);
    assert.equal(rows[0].count,retry?7:null);
  }
});
