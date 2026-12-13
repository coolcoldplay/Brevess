'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const workspace = require('../extension/core/figure-workspace.js');

const main = { figureId: 'figure-1', figureLabel: 'Figure 1', panelHints: ['A', 'B', 'C'] };
const other = { figureId: 'figure-s1', figureLabel: 'Figure S1', isSupplemental: true, panelHints: ['A'] };
const result = {
  ...main, coreConclusion: 'model title', figureQuestion: 'model question',
  panels: [
    { panel: 'A', purpose: 'compare', directObservation: 'model finding', observationSource: 'caption_statement',
      experimentalMethods: ['method 1', 'method 2'], statisticalMethods: ['test'] },
    { panel: 'B', comparison: 'control', contribution: 'model implication' }
  ],
  panelGroups: [
    { panels: ['A'], groupGoal: 'first goal', groupConclusion: 'first readout' },
    { panels: ['B'], groupGoal: 'second goal', groupConclusion: 'second readout' }
  ]
};
function populated() {
  const a = workspace.mergeModelIntoFigureWorkspaceDraft(
    workspace.createFigureWorkspaceDraft([main, other]), main, result);
  return workspace.mergeModelIntoFigureWorkspaceDraft(a, other, { ...other, coreConclusion: 'supplement' });
}

test('delete generated values, retain hand edits, manual groups, names, notes and mechanism references', () => {
  let draft = populated();
  const edit = action => {
    draft = workspace.applyFigureWorkspaceMutation(draft,
      { figureId: main.figureId, expectedRevision: draft.revision, ...action }, 120);
  };
  edit({ type: 'set_figure_field', field: 'coreConclusion', value: 'my title' });
  edit({ type: 'set_figure_field', field: 'note', value: 'keep note' });
  edit({ type: 'set_panel_field', panelId: 'B', field: 'contribution', value: '' });
  edit({ type: 'set_panel_field', panelId: 'B', field: 'displayName', value: 'my B' });
  edit({ type: 'set_panel_field', panelId: 'A', field: 'note', value: 'my comment' });
  edit({ type: 'update_evidence_block', blockId: 'evidence-group-1', field: 'groupGoal', value: 'my goal' });
  edit({ type: 'add_manual_evidence_block', block: { id: 'mine', panelIds: ['C'], title: 'manual' } });
  const figure = draft.figures[main.figureId];
  figure.panels.A.experimentalMethods[1] = workspace.editableValue('curated', true, 100);
  draft.mechanismChain.nodes.push({ id: 'n1', label: 'a' }, { id: 'n2', label: 'b' });
  draft.mechanismChain.edges.push({ id: 'e1', from: 'n1', to: 'n2', label: 'relates',
    panelEvidence: [{ figureId: main.figureId, panelId: 'B', humanReviewed: true }] });
  const before = workspace.publicFigureWorkspaceDraft(draft);
  assert.equal(workspace.figureDraftHasModelResults(figure), true);
  const after = workspace.clearFigureWorkspaceModelResults(draft, [main.figureId]);
  const clean = after.figures[main.figureId];
  assert.equal(workspace.figureDraftHasModelResults(clean), false);
  assert.equal(after.revision, draft.revision + 1);
  assert.deepEqual(after.figures[other.figureId], before.figures[other.figureId]);
  assert.deepEqual(after.mechanismChain, before.mechanismChain);
  assert.equal(after.mechanismChain.edges[0].panelEvidence[0].panelId, 'B');
  assert.deepEqual(clean.overview.coreConclusion, figure.overview.coreConclusion);
  assert.deepEqual(clean.overview.note, figure.overview.note);
  assert.equal(clean.overview.figureQuestion.value, '');
  assert.equal(clean.panels.A.purpose.value, '');
  assert.equal(clean.panels.A.observationSource, undefined);
  assert.equal(clean.panels.A.directObservation.value, '');
  assert.deepEqual(clean.panels.A.note, figure.panels.A.note);
  assert.deepEqual(clean.panels.A.experimentalMethods, [figure.panels.A.experimentalMethods[1]]);
  assert.deepEqual(clean.panels.A.statisticalMethods, []);
  assert.deepEqual(clean.panels.B.contribution, figure.panels.B.contribution);
  assert.deepEqual(clean.panels.B.displayName, figure.panels.B.displayName);
  assert.deepEqual(clean.evidenceBlocks.map(b => b.id), ['evidence-group-1', 'mine']);
  assert.equal(clean.evidenceBlocks[0].groupGoal.value, 'my goal');
  assert.equal(clean.evidenceBlocks[0].groupConclusion.value, '');
  assert.deepEqual(clean.evidenceBlocks[1], figure.evidenceBlocks[2]);
  assert.deepEqual(workspace.publicFigureWorkspaceDraft(draft), before);
  const reloaded = workspace.normalizeFigureWorkspaceDraft(JSON.parse(JSON.stringify(after)));
  assert.deepEqual(reloaded, after);
  const refreshed = workspace.mergeModelIntoFigureWorkspaceDraft(reloaded, main, result);
  assert.equal(refreshed.figures[main.figureId].overview.coreConclusion.value, 'my title');
  assert.equal(refreshed.figures[main.figureId].panels.B.contribution.value, '');
  assert.equal(refreshed.figures[main.figureId].panels.A.purpose.value, 'compare');
});

test('a removed group leaves its drawing link unresolved even if its ordinal is later reused', () => {
  const draft = populated();
  draft.mechanismChain.nodes = [{ id: 's', label: 'source' }, { id: 't', label: 'target' }];
  draft.mechanismChain.edges = [{ id: 'edge', from: 's', to: 't', label: 'relates' }];
  draft.mechanismChain.drawing = {
    positions: { s: { x: 30, y: 80, pinned: true } },
    bindings: [{ id: 'link', edgeId: 'edge', figureId: main.figureId, blockId: 'evidence-group-1',
      panelIds: ['A'], types: ['necessary'] }]
  };
  const before = workspace.publicFigureWorkspaceDraft(draft);
  assert.equal(before.mechanismChain.drawing.bindings[0].needsReview, false);
  const clean = workspace.clearFigureWorkspaceModelResults(before, [main.figureId]);
  const drawing = clean.mechanismChain.drawing;
  assert.deepEqual(drawing.positions, before.mechanismChain.drawing.positions);
  assert.equal(drawing.bindings[0].unresolvedReason, 'block_missing');
  assert.equal(drawing.bindings[0].needsReview, true);
  const refreshed = workspace.mergeModelIntoFigureWorkspaceDraft(clean, main, result);
  assert.equal(workspace.publicFigureWorkspaceDraft(refreshed).mechanismChain.drawing.bindings[0].unresolved, true);
});

test('a draft-only result, an empty draft and a human-only draft have distinct deletion affordances', () => {
  const draft = workspace.createFigureWorkspaceDraft([main]);
  assert.equal(workspace.figureDraftHasModelResults(undefined), false);
  assert.equal(workspace.figureDraftHasModelResults(draft.figures[main.figureId]), false);
  const a = draft.figures[main.figureId].panels.A;
  a.purpose = workspace.editableValue('manual', true, 10);
  a.note = workspace.editableValue('note');
  assert.equal(workspace.figureDraftHasModelResults(draft.figures[main.figureId]), false);
  a.directObservation = workspace.editableValue('generated');
  assert.equal(workspace.figureDraftHasModelResults(draft.figures[main.figureId]), true);
  const clean = workspace.clearFigureWorkspaceModelResults(draft, [main.figureId]);
  assert.equal(clean.figures[main.figureId].panels.A.note.value, 'note');
  assert.equal(clean.figures[main.figureId].panels.A.purpose.value, 'manual');
});

test('batch clear serializes against merges, commits one revision and does not re-save an unchanged draft', async () => {
  const writes = [], notices = [];
  const controller = workspace.createFigureWorkspaceDraftController({
    initialDraft: populated(),
    persist: async request => {
      writes.push(request);
      return { revision: writes.length, contentHash: 'hash-' + writes.length };
    },
    notify: message => notices.push(message)
  });
  const revision = controller.getDraft().revision;
  const merge = controller.mergeModel(main, { ...result, coreConclusion: 'latest' });
  const staleAttempt = controller.clearModelResults([main.figureId], { expectedRevision: revision });
  const ids = [main.figureId, other.figureId, main.figureId];
  const clear = controller.clearModelResults(ids, { expectedRevision: revision + 1 });
  ids.pop();
  ids.pop();
  await merge;
  await assert.rejects(staleAttempt, { code: 'FIGURE_WORKSPACE_REVISION_CONFLICT' });
  const { success, stale, draft } = await clear;
  assert.equal(success, true);
  assert.equal(stale, false);
  assert.equal(draft.revision, revision + 2);
  assert.equal(writes[1].expectedRevision, 1);
  assert.equal(writes[1].expectedContentHash, 'hash-1');
  assert.equal(notices[1].mutationType, 'clear_model_results');
  for (const id of [main.figureId, other.figureId]) assert.equal(workspace.figureDraftHasModelResults(draft.figures[id]), false);
  assert.equal((await controller.clearModelResults([main.figureId])).unchanged, true);
  assert.equal(writes.length, 2);
});

test('invalid targets, stale owners and conflicts leave the authoritative draft unchanged', async () => {
  const draft = populated();
  let writes = 0;
  const controller = workspace.createFigureWorkspaceDraftController({
    initialDraft: draft,
    persist: async () => { writes++; throw Object.assign(new Error('conflict'), { code: 'ASSET_REVISION_CONFLICT' }); }
  });
  for (const ids of [null, [], [''], ['__proto__'], [' figure-1'], [main.figureId, 'a'.repeat(161)]]) {
    await assert.rejects(controller.clearModelResults(ids), { code: 'FIGURE_WORKSPACE_ID_INVALID' });
  }
  await assert.rejects(controller.clearModelResults([main.figureId], {
    preCommit() { throw Error('wrong owner'); }
  }), /wrong owner/);
  assert.equal(writes, 0);
  await assert.rejects(controller.clearModelResults([main.figureId]), { code: 'ASSET_REVISION_CONFLICT' });
  assert.equal(writes, 1);
  assert.deepEqual(controller.getDraft(), draft);
});
