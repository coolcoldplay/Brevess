const test = require('node:test');
const assert = require('node:assert/strict');
const deadline = require('../extension/workbench/mechanism/save-deadline.js');

test('save acknowledgement is returned and errors are propagated', async () => {
  const saved = { revision: 7 };
  assert.equal(await deadline(() => Promise.resolve(saved), 100), saved);
  await assert.rejects(deadline(() => { throw Error('offline'); }, 100), /offline/);
});

test('a stuck write reports an unknown outcome instead of claiming failure or retrying', async () => {
  let calls = 0;
  let finish;
  const write = new Promise(resolve => { finish = resolve; });
  await assert.rejects(deadline(() => { calls++; return write; }, 10), error =>
    error.code === 'MECHANISM_SAVE_OUTCOME_UNKNOWN' && /尚未确认/.test(error.message));
  finish({ revision: 8 });
  await write;
  assert.equal(calls, 1);
});

const fs = require('node:fs');
const vm = require('node:vm');
const { functionSource } = require('./helpers/r28-full07-source.js');
const content = fs.readFileSync(require.resolve('../extension/content.js'), 'utf8');

function paperEditor(transient = false) {
  const target = { workspaceId: 'workspace:' + '1'.repeat(64), workspaceGeneration: 1,
    canonicalUrl: 'https://example.org/paper', contentHash: 'a'.repeat(64) };
  let workspace = { ...target, transient };
  const admissions = [];
  const edits = [];
  const controller = { mutate(m) { edits.push(m); return { success: true }; },
    getDraft() {}, getCheckpoint() {}, isDirty() { return false; } };
  const env = vm.createContext({
    SciLLM: { normalizeWorkspaceCanonicalUrl: url => url }, articleWorkspaceLifecycleGeneration: 3,
    articleWorkspaceAdmission: null, figureWorkspaceDraftController: controller,
    figureWorkspaceDraft: null, figureWorkspaceDraftCheckpoint: null, figureWorkspaceDraftDirty: false,
    assertCurrentArticleWorkspaceLifecycle: n => assert.equal(n, 3), bindR16ChatMapMutation: x => x,
    getWorkspaceAssetCheckpoint: async () => ({}), ensureFigureWorkspaceDraftController: async () => controller,
    ensureCurrentArticleWorkspace: async ({persist = false} = {}) => {
      if (persist) {
        admissions.push(true);
        workspace = {...workspace, contentHash: 'b'.repeat(64), transient: false};
      }
      return workspace;
    }
  });
  vm.runInContext(['assertCurrentFigureWorkspaceEditTarget', 'admitArticleWorkspacePersistence',
    'mutateFigureWorkspaceDraft', 'mutateFigureWorkspaceDraftForTarget'].map(k=>functionSource(content,k)).join('\n'), env);
  return { edits, admissions, send: () => env.mutateFigureWorkspaceDraftForTarget({
    workspaceTarget: target, mutation: {type: 'apply_mechanism_canvas_command'}
  }), replace: () => {workspace = {...workspace, workspaceGeneration: 2};} };
}

test('consecutive canvas edits do not replace the selected paper hash with the live DOM hash', async () => {
  const editor = paperEditor();
  await editor.send();
  await editor.send();
  assert.equal(editor.edits.length, 2);
  assert.equal(editor.admissions.length, 0);
  editor.replace();
  await assert.rejects(editor.send(), {code: 'FIGURE_WORKSPACE_CONTEXT_MISMATCH'});
  assert.equal(editor.edits.length, 2);
});

test('creating a transient workspace must still match the original edit target before a draft mutation', async () => {
  const editor = paperEditor(true);
  await assert.rejects(editor.send(), {code: 'FIGURE_WORKSPACE_CONTEXT_MISMATCH'});
  assert.equal(editor.admissions.length, 1);
  assert.equal(editor.edits.length, 0);
});

test('figure backup recovery binds to the open paper and current evidence catalog', () => {
  const {recover} = require('../extension/workbench/mechanism/figure-adapter.js');
  const n = {id:'node-12345678-1234-1234-1234-123456789abc',label:'A',x:0,y:0,width:90,height:48};
  const s = {kind:'block',id:'f::b',sourceFingerprint:'ab',contentFingerprint:'cd'};
  const g = {version:1,workspace:'figure',paperUrl:'https://example.test/paper',title:'paper',
    nodes:[n],edges:[],bindings:[],materialTiles:[],nodeMaterials:[{id:'m',nodeId:n.id,sourceId:s.id}],sources:[s]};
  const backup = structuredClone(g);
  backup.sources[0].title='archive';
  assert.equal(recover(g,backup).sources,g.sources);
  assert.throws(()=>recover(g,{...backup,paperUrl:'https://example.test/other'}));
  assert.throws(()=>recover(g,{...backup,nodes:[]}));
  backup.sources[0].contentFingerprint='changed';
  assert.throws(()=>recover(g,backup));
});

test('the runtime message entry preserves the figure edit owner and read-only redraws', async () => {
  const first = content.indexOf('function handleArticleMessage(');
  const last = content.indexOf('\n});', first);
  let admissions = 0;
  const env = vm.createContext({
    chrome: {runtime:{id:'brevess'}}, receiveArticleContentExportBackgroundProgress: () => false,
    handleMechanismDrawingRequest: async () => ({success:true}),
    mutateFigureWorkspaceDraftForTarget: async r => ({success:true, owner:r.workspaceTarget}),
    publicFigureWorkspaceDraftFailure: e => ({success:false,code:e.message}),
    articleWorkspaceLifecycleGeneration: 1,
    admitArticleWorkspacePersistence: async () => { admissions++; },
    assertCurrentArticleWorkspaceLifecycle() {}
  });
  vm.runInContext(content.slice(first,last+2),env);
  for (const action of ['updateFigureWorkspaceDraft','updateMechanismDrawing']) {
    const response = await new Promise(resolve => env.handleArticleMessage(
      {action,workspaceTarget:'selected'},{id:'brevess'},resolve));
    assert.equal(response.success,true);
    if (action === 'updateFigureWorkspaceDraft') assert.equal(response.owner,'selected');
  }
  assert.equal(admissions,0);
});
