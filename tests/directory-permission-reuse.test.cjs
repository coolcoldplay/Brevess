'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const {projectFile} = require('../scripts/project-paths.cjs');
const {directoryHandlePermission} = require('../extension/core/directory-sync.js');

function sidebar(loadDirectoryHandle, options = {}) {
  const popup = fs.readFileSync(projectFile('popup.js'),'utf8');
  const context = vm.createContext({
    SciLLM: {directoryHandlePermission, loadDirectoryHandle}, indexedDB: {},
    navigator: {userActivation: {isActive: options.active !== false}},
    setTimeout: options.setTimeout || setTimeout, clearTimeout
  });
  vm.runInContext(popup.slice(popup.indexOf('let pendingDirectoryPermission ='),
    popup.indexOf('async function saveCurrentArticleWorkspace(')),context);
  return context;
}

test('already granted access, unavailable handles, denial and background checks never prompt', async () => {
  const request = () => { throw Error('unexpected permission request'); };
  assert.equal(await directoryHandlePermission(null, request),'unconfigured');
  for (const state of ['granted','denied','prompt']) {
    let requests = 0;
    const handle = {queryPermission: async()=>state, requestPermission: ()=>++requests};
    assert.equal(await directoryHandlePermission(handle, state === 'prompt' ? undefined : handle.requestPermission),state);
    assert.equal(requests,0);
  }
});

test('concurrent sidebar operations share one permission sheet and follow a changed directory on the next click', async () => {
  let requested = 0, loads = 0, permission = 'prompt';
  let current = {queryPermission: async()=>permission, requestPermission: async opts => {
    assert.equal(opts.mode,'readwrite');
    requested++;
    return permission = 'granted';
  }};
  const ui = sidebar(async()=>{ loads++; return current; });
  const action = () => ui.resolveArticleWorkspaceDirectoryPermission(ui.beginArticleWorkspaceDirectoryPermissionRequest());
  assert.deepEqual(await Promise.all([action(),action(),action()]),['granted','granted','granted']);
  assert.equal(requested,1);
  assert.equal(loads,1);
  assert.equal(await action(),'granted');
  current = {queryPermission: async()=>'denied'};
  assert.equal(await action(),'denied');
  assert.equal(requested,1);
});

test('expired gestures and delayed lookups never raise a permission sheet after timeout', async () => {
  let requests = 0;
  const handle = {queryPermission: async()=>'prompt',requestPermission: ()=>++requests};
  const inactive = sidebar(async()=>handle,{active:false});
  assert.equal(await inactive.beginArticleWorkspaceDirectoryPermissionRequest().promise,'prompt');
  let release;
  const ui = sidebar(()=>new Promise(resolve=>{release=resolve;}),{setTimeout:fn=>setTimeout(fn,1)});
  assert.equal(await ui.beginArticleWorkspaceDirectoryPermissionRequest().promise,'timeout');
  release(handle);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests,0);
  assert.match(ui.folderAccessMessage('timeout'),/超时/);
  assert.doesNotMatch(ui.folderAccessMessage('unknown'),/授权/);
  assert.doesNotMatch(ui.directorySyncFailureMessage({permission:'granted',requiresReauthorization:true,errorCode:'IO_ERROR'}),/授权|权限已失效/);
});

test('failed request rechecks browser permission, and an unreadable directory is not unconfigured', async () => {
  let permission = 'prompt';
  const handle = {queryPermission:async()=>permission,requestPermission:async()=>{permission='granted';throw Error('channel closed');}};
  assert.equal(await directoryHandlePermission(handle,handle.requestPermission),'granted');
  const ui = sidebar(async()=>{throw Error('storage failed');});
  assert.equal(await ui.beginArticleWorkspaceDirectoryPermissionRequest().promise,'unknown');
});

test('quick setup reuses the current acknowledgement without rewriting it, and prompts following revocation', async () => {
  const source = fs.readFileSync(projectFile('quick-setup.js'),'utf8');
  let connect, consent = true, prompts = 0, opens = 0;
  const context = vm.createContext({
    ready:true, busy:false, confirming:false, panelAuthorized:false,
    host:{isConnected:true}, privacy:{open:false,showModal(){prompts++;}},
    root:{BrevessRiskGate:{requireAcknowledgement:async()=>{
      if (!consent) throw Error('AI_PRIVACY_ACK_REQUIRED');
      return true;
    }}},
    $: id => ({addEventListener(type,handler) {
      if (id === 'qsConnect' && type === 'click') connect = handler;
    },focus(){}}),
    openModelPanel:()=>opens++
  });
  vm.runInContext(source.slice(source.indexOf("    $('qsConnect').addEventListener"),
    source.indexOf('    function dismissPrivacy()')),context);
  await connect();
  assert.equal(prompts,0);
  assert.equal(opens,1);
  consent = false;
  await connect();
  assert.equal(prompts,1);
  assert.equal(opens,1);
});
