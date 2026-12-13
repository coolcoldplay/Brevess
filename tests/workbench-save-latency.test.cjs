'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createResearchWorkbenchStore } = require('../extension/core/research-workbench-store.js');
const { syncResearchWorkbenchOutbox, readResearchWorkbenchDirectoryProject } = require('../extension/core/research-workbench-sync.js');
const { createRuntimeWorkbenchBridge } = require('../extension/core/runtime-workbench-bridge.js');
const { project } = require('../extension/workbench/model.js');
const { fixture } = require('./r28-workbench-idb-fixture.js');

function setup() {
  const db = fixture(), locks = new Map(), files = new Map();
  const store = createResearchWorkbenchStore({
    indexedDB:db.indexedDB,
    locks:{request(key,options,work) {
      const task = (locks.get(key) || Promise.resolve()).then(work);
      locks.set(key,task.catch(()=>{}));
      return task;
    }}
  });
  const adapter = {
    async read(path) { return files.get(path) || null; },
    async write(path,bytes) { files.set(path,bytes); }
  };
  return {store, adapter, db, files};
}

test('a stalled directory read cannot block a local edit or publish an obsolete revision',async () => {
  const {store,adapter,files} = setup();
  const p=project('before');
  await store.saveProject(p,{expectedRevision:0});
  const started=Promise.withResolvers(), release=Promise.withResolvers();
  const read=adapter.read;
  adapter.read=async path=>{started.resolve();await release.promise;return read(path);};
  const first=syncResearchWorkbenchOutbox({store,adapter});
  await started.promise;
  const edit=store.saveProject({...p,name:'after'},{expectedRevision:1});
  let timer;
  try {
    const saved=await Promise.race([edit,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1000);})]);
    assert.equal(saved?.revision,2,'local save must finish before the directory responds');
  } finally { clearTimeout(timer); release.resolve(); }
  assert.equal((await first)[0].state,'obsolete');
  assert.ok(![...files.keys()].some(k=>k.endsWith('/manifest.json')));
  assert.equal((await store.getSyncStatus(p.id)).state,'pendingDir');
  assert.equal((await syncResearchWorkbenchOutbox({store,adapter}))[0].state,'synced');
  const copy=await readResearchWorkbenchDirectoryProject(adapter,p.id);
  assert.equal(copy.envelope.project.name,'after');
  assert.equal(copy.envelope.revision,2);
});

test('keyed project commits retain other projects, conflicts and outbox history, including after rollback',async()=>{
  const {store,db}=setup(), a=project('A'), b=project('B');
  await store.saveProject(a,{expectedRevision:0});
  await store.saveProject(b,{expectedRevision:0});
  await assert.rejects(store.saveProject(a,{expectedRevision:0}),{code:'WORKBENCH_REVISION_CONFLICT'});
  await store.saveProject(a,{expectedRevision:1});
  db.failNextPutFor('outbox');
  await assert.rejects(store.saveProject(a,{expectedRevision:2}));
  assert.equal((await store.getProject(a.id)).revision,2);
  assert.equal((await store.getProject(b.id)).revision,1);
  assert.equal(db.stores.get('conflicts').size,1);
  assert.equal((await store.listOutbox()).length,3);
});

test('old local mirrors can advance, externally modified mirrors are preserved as conflicts',async()=>{
  const {store,adapter,files}=setup(), p=project('one');
  const save=async revision=>{
    await store.saveProject({...p,name:'revision '+revision},{expectedRevision:revision});
    return (await syncResearchWorkbenchOutbox({store,adapter})).at(-1).state;
  };
  assert.equal(await save(0),'synced');
  assert.equal(await save(1),'synced');
  const mirror='research-workbench/projects/'+p.id+'/project.json';
  const tampered=new TextEncoder().encode('{"revision":2,"changed":true}');
  files.set(mirror,tampered);
  assert.equal(await save(2),'failed');
  assert.deepEqual(files.get(mirror),tampered);
  assert.ok([...files].some(([key,bytes])=>key.includes('/conflicts/external-mirror-') && bytes.length===tampered.length));
});

test('a burst of saves during one sync schedules exactly one trailing pass',async()=>{
  const started=Promise.withResolvers(), release=Promise.withResolvers();
  let passes=0;
  const bridge=createRuntimeWorkbenchBridge({sync:async()=>{
    passes++;started.resolve();await release.promise;return [{revision:passes}];
  }});
  const first=bridge.scheduleSync();
  await started.promise;
  for(let i=0;i<12;i++)assert.equal(bridge.scheduleSync(),first);
  release.resolve();
  assert.deepEqual(await first,[{revision:1},{revision:2}]);
  assert.equal(passes,2);
});
