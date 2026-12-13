const test = require('node:test');
const assert = require('node:assert/strict');
const projectModel = require('../extension/core/research-workbench-model.js');
const workbench = require('../extension/workbench/model.js');
require('../extension/workbench/routing.js');
const projectAdapter = require('../extension/workbench/mechanism/project-adapter.js');
const canvas = require('../extension/core/mechanism-canvas-model.js');
const figures = require('../extension/core/figure-workspace.js');
const studio = require('../extension/workbench/mechanism/model.js');
studio.figureWorkspace = require('../extension/workbench/mechanism/figure-workspace.js');
const figureAdapter = require('../extension/workbench/mechanism/figure-adapter.js');

function paperDraft() {
  const inventory = [
    { figureId: 'figure-1', figureLabel: 'Figure 1', panelHints: ['A', 'B', 'C'] },
    { figureId: 'figure-S1', figureLabel: 'Figure S1', isSupplemental: true, panelHints: ['A'] }
  ];
  let draft = figures.createFigureWorkspaceDraft(inventory);
  const apply = (mutation) =>
    (draft = figures.applyFigureWorkspaceMutation(draft, {
      ...mutation,
      expectedRevision: draft.revision
    }));
  apply({
    type: 'add_manual_evidence_block',
    figureId: 'figure-1',
    block: { id: 'paired', title: '联合观察', panelIds: ['A', 'B'], conclusion: '两个读出一致' }
  });
  apply({
    type: 'replace_mechanism_chain',
    chain: {
      nodes: [
        { id: 'A', label: '信号输入' },
        { id: 'B', label: '输出' }
      ],
      edges: [
        {
          id: 'ab',
          from: 'A',
          to: 'B',
          label: '',
          polarity: 'positive',
          panelEvidence: [{ figureId: 'figure-1', panelId: 'A', evidenceClass: 'necessity' }]
        }
      ]
    }
  });
  return draft;
}
function view(draft) {
  return {
    ...canvas.createMechanismCanvasView(draft),
    materialFigures: draft.figures,
    articleTitle: '测试论文'
  };
}
test('project keeps legacy records, positions, native metadata and evidence levels across a round trip', () => {
  const p = workbench.project('假说项目'),
    h = workbench.hypothesis('甲'),
    other = workbench.hypothesis('乙');
  const n = (id, x) => ({ id, label: id, kind: 'bio', condition: '', x, y: 30, w: 90, h: 50 });
  const ref = { resourceId: 'old', note: '旧的判断', stance: 'oppose', extra: '保留' };
  h.nodes = [n('A', 0), n('B', 280)];
  h.edges = [
    {
      id: 'ab',
      source: 'A',
      target: 'B',
      kind: 'branch',
      status: 'pending',
      claim: '',
      bindings: [ref],
      waypoints: [
        { x: 130, y: 55 },
        { x: 200, y: 55 }
      ],
      labelPosition: { x: 160, y: 55 }
    }
  ];
  p.hypotheses.push(h, other);
  p.resources = [{ id: 'old', type: 'panel', title: '历史图', figureId: 'figure-3', panelId: 'A' }];
  const baseline = structuredClone(other),
    g = projectAdapter.projection(p, h.id);
  assert.equal(g.edges[0].hideName, true);
  assert.equal(g.edges[0].routing.points.length, 4);
  const doc = { id: 'doi:test', title: '研究文献' };
  g.documents.push(doc);
  for (const [i, type] of ['paper', 'figure', 'block', 'panel'].entries()) {
    const s = projectAdapter.sourceFromRow(
      {
        id: 'new-' + type,
        type,
        figureId: 'figure-S1',
        panelId: type === 'panel' ? 'B' : undefined,
        data: type === 'block' ? { panelIds: ['A', 'B'], groupConclusion: '模块小结' } : {}
      },
      doc,
      'Figure S1'
    );
    g.sources.push(s);
    if (type === 'block') assert.equal(s.locator, 'S1A-S1B');
    if (i % 2)
      g.nodeMaterials.push({ id: 'n-' + i, nodeId: 'A', sourceId: s.id, role: 'origin', note: '' });
    else
      g.bindings.push({
        id: 'b-' + i,
        edgeId: 'ab',
        sourceId: s.id,
        obsId: 'finding',
        stance: 'support',
        note: ''
      });
  }
  projectAdapter.apply(p, h.id, g);
  projectModel.wbValidateProject(p);
  assert.equal(h.edges[0].claim, '');
  assert.equal(h.edges[0].kind, 'branch');
  assert.deepEqual(h.edges[0].bindings, [ref]);
  assert.deepEqual(other, baseline);
  assert.deepEqual(
    new Set(p.materialLinks.map((l) => l.materialType)),
    new Set(['paper', 'figure', 'evidence-block', 'panel'])
  );
  const reopened = projectAdapter.projection(structuredClone(p), h.id);
  assert.equal(reopened.bindings.length, 3);
  assert.equal(reopened.nodeMaterials.length, 2);
  assert.equal(reopened.sources.find((s) => s.kind === 'block').summary, '模块小结');
});
test('figure, block and Panel bindings, grades, node materials and layout survive the native article save and reopen', () => {
  const old = paperDraft(),
    v = view(old),
    g = figureAdapter.project(v),
    find = (kind) => g.sources.find((s) => s.kind === kind);
  const block = find('block');
  assert.equal(block.locator, '1A-1B');
  assert.equal(g.edges[0].hideName, true);
  for (const [id, src, types] of [
    ['new-figure', find('figure'), ['related']],
    ['new-block', block, ['necessary', 'sufficient']],
    ['new-panel', g.sources.find((x) => x.id === 'panel:figure-1:C'), ['necessary']]
  ]) {
    g.bindings.push({ id, edgeId: 'ab', sourceId: src.id, types, note: id });
  }
  g.nodes[0].layoutPinned = true;
  g.nodes[0].caption = '说明';
  g.nodes[0].width = 179;
  g.edges[0].evidenceLayout = 'column';
  g.edges[0].lineStyle = 'dashed';
  g.edges[0].endMarker = 'diamond';
  g.edges[0].labelFraction = 0.3;
  g.nodeMaterials.push({
    id: 'nm',
    nodeId: 'A',
    docId: 'article',
    sourceId: 'fig:figure-S1',
    role: 'origin',
    note: '来源'
  });
  g.materialTiles.push({ id: 't', sourceId: 'fig:figure-S1', x: 145, y: 290 });
  const command = figureAdapter.command(v, g);
  const saved = figures.applyFigureWorkspaceMutation(old, {
    type: 'apply_mechanism_canvas_command',
    command,
    expectedRevision: old.revision
  });
  const reopened = figures.normalizeFigureWorkspaceDraft(figures.publicFigureWorkspaceDraft(saved)),
    newGraph = figureAdapter.project(view(reopened));
  assert.equal(reopened.mechanismChain.edges[0].label.value, '');
  assert.equal(newGraph.edges[0].evidenceLayout, 'column');
  assert.equal(newGraph.edges[0].labelFraction, 0.3);
  assert.equal(newGraph.nodes[0].width, 179);
  assert.equal(newGraph.nodes[0].layoutPinned, true);
  assert.equal(newGraph.materialTiles.length, 1);
  assert.equal(newGraph.nodeMaterials[0].note, '来源');
  assert.equal(newGraph.bindings.length, 4);
  assert.equal(reopened.mechanismChain.drawing.bindings[0].blockId, 'paired');
  assert.deepEqual(
    new Set(newGraph.bindings.find((b) => b.sourceId === block.id).types),
    new Set(['necessary', 'sufficient'])
  );
  assert.deepEqual(
    reopened.mechanismChain.edges[0].panelEvidence[0],
    old.mechanismChain.edges[0].panelEvidence[0]
  );
  assert.equal(newGraph.bindings.find((b) => b.sourceId === 'panel:figure-1:C').note, 'new-panel');
});

test('HTML author metadata is searchable after normalization and old bibliographies remain readable', () => {
  const api = require('../extension/core/article-bibliography.js');
  const workspaceId = 'workspace:' + 'a'.repeat(64),
    canonicalUrl = 'https://example.org/sample';
  const head = {
    querySelectorAll: () =>
      ['Ada Chen', 'Lin Wu', 'Ada Chen'].map((name) => ({
        getAttribute: (key) => ({ name: 'citation_author', content: name })[key]
      }))
  };
  const asset = { ...api.extractArticleBibliography({ head }, { canonicalUrl }), workspaceId };
  assert.deepEqual(api.normalizeArticleBibliographyAsset(asset, { workspaceId, canonicalUrl }).authors, [
    'Ada Chen',
    'Lin Wu'
  ]);
  delete asset.authors;
  assert.ok(api.normalizeArticleBibliographyAsset(asset, { workspaceId, canonicalUrl }));
});
test('the workbench accepts an edit from its embedded frame and rejects stale edits after an owner switch', async (t) => {
  const vm = require('node:vm');
  const frame = { contentWindow: {}, removeAttribute() {} };
  const previous = globalThis.document;
  globalThis.document = { getElementById: () => frame, body: { classList: { toggle() {} } } };
  t.after(() => {
    if (previous) globalThis.document = previous;
    else delete globalThis.document;
  });
  globalThis.BrevessProjectMechanism = projectAdapter;
  require('../extension/workbench/mechanism/workbench-host.js');
  const p = workbench.project('课题'),
    h = workbench.hypothesis('假说');
  p.hypotheses.push(h);
  let owner = h.id,
    rev = 1;
  const host = BrevessHypothesisHost.create({
    row: () => ({ id: p.id, project: p, revision: rev }),
    hyp: () => owner,
    enabled: () => true,
    history: () => ({}),
    edit: async (label, mutate) => {
      mutate(p);
      projectModel.wbValidateProject(p);
      rev++;
    }
  });
  host.mount();
  const key = JSON.stringify([p.id, h.id]),
    client = host.connect(key, frame.contentWindow);
  const graph = vm.runInNewContext('(' + JSON.stringify(client.read().graph) + ')');
  vm.runInNewContext(
    "g.nodes.push({id:'n',label:'名称',x:0,y:0,width:100,height:40});g.documents.push({id:'d',title:'论文'});g.sources.push({id:'s',kind:'paper',docId:'d',title:'论文',observations:[]});g.nodeMaterials.push({id:'link',nodeId:'n',sourceId:'s',role:'origin'});",
    { g: graph }
  );
  const saved = await client.write(graph, 1, '添加文献');
  assert.equal(saved.revision, 2);
  assert.equal(p.materialLinks[0].materialType, 'paper');
  await assert.rejects(client.write(graph, 1, '过期修订'));
  owner = 'other';
  await assert.rejects(client.write(graph, 2, '已切换假说'));
  assert.equal(rev, 2);
});
