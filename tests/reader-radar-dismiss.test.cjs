const test = require('node:test');
const assert = require('node:assert/strict');
const { createRadarStore, createMemoryRadarBackend } = require('../extension/core/literature-radar-store.js');
const { createRadarService } = require('../extension/core/literature-radar-service.js');
const { radarRevision, radarUnreadCount, validRadarPaperId } = require('../extension/core/literature-radar-model.js');

const config = {name:'检索', query:'review', source:'pubmed', intervalHours:0, enabled:false, baselineDays:60};
const now = () => Date.UTC(2026,11,13);
const paper = {id:'42',doi:'10.1234/Ex',title:'First',abstractSections:[{text:'abstract'}]};
const fresh = () => createRadarStore({backend:createMemoryRadarBackend(),now});

test('dismissal strips text, translations and scores, including during overlapping scans and historical backfill',async()=>{
  const store=fresh(),r=await store.save(config);
  const other=await store.save(config);
  let pending;
  let start;
  const started=new Promise(resolve=>{start=resolve;});
  const service=createRadarService({store,now,adapters:{pubmed:{discover:async()=>{
    if(pending)await new Promise(resolve=>{pending=resolve;start();});
    return {articles:[paper]};
  }}}});
  for(const {id} of [r,other]) await service.check(id);
  await store.transact(s=>{
    const v=radarRevision(s.radars[0]);
    v.articles[0].translations={title:{translatedText:'译文'}};
    v.aiRuns=[{results:{42:{sourceFingerprint:'abstract'},61:{status:'ready'}}}];
  });
  pending=true;
  const checking=service.check(r.id);
  await started;
  assert.equal(await store.dismissPaper(r.id,1,'42'),true);
  assert.equal(await store.dismissPaper(r.id,1,'42'),false);
  pending();pending=false;
  assert.equal((await checking).added,0);
  assert.equal((await service.backfillBaseline(r.id,1,{startDay:'2026-06-01',endDay:'2026-06-30'})).added,0);
  const revision=radarRevision(await store.get(r.id));
  assert.deepEqual(revision.articles,[]);
  assert.deepEqual(revision.dismissed,[{id:'42',source:'pubmed',pmid:'42',doi:'10.1234/ex'}]);
  assert.deepEqual(revision.aiRuns[0].results,{61:{status:'ready'}});
  assert.equal(radarRevision(await store.get(other.id)).articles.length,1);
  await store.save({...config,id:r.id,query:'revised'},1);
  assert.equal((await service.check(r.id)).added,1);
  assert.equal((await store.get(r.id)).revisions[0].articles.length,0);
});

test('merged records stay removed across sources while a conflicting PMID remains eligible',async()=>{
  const store=fresh();
  const radar=await store.save({...config,sourceQueries:[{source:'pubmed',query:'review'},{source:'crossref',query:'review'}]});
  let items=[paper];
  const service=createRadarService({store,now,adapters:{
    pubmed:{discover:async()=>({articles:items})},
    crossref:{discover:async()=>({articles:[{...paper,id:'crossref:10.1234/ex',doi:'10.1234/ex',url:'https://doi.org/10.1234/ex'}]})}
  }});
  await service.check(radar.id);
  const v=radarRevision(await store.get(radar.id));
  assert.equal(v.articles.length,1);
  assert.equal(v.articles[0].sourceRecords.length,2);
  await store.dismissPaper(radar.id,1,'42');
  items=[paper,{...paper,id:'43'}];
  await service.check(radar.id);
  const result=await store.get(radar.id);
  assert.deepEqual(radarRevision(result).articles.map(p=>p.id),['43']);
  assert.equal(radarUnreadCount(result),1);
  assert.equal(validRadarPaperId('constructor','42'),false);
});
