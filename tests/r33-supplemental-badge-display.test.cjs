'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { functionSource } = require('./helpers/r28-full07-source');
const popup = fs.readFileSync(require.resolve('../extension/popup.js'), 'utf8');
function load(...names) {
  const scope = vm.createContext({});
  vm.runInContext(names.map(name => functionSource(popup, name)).join('\n'), scope);
  return scope;
}

test('standardizes badges while keeping publisher identities distinct for citations and jumps', () => {
  const { figureBadgeNumber } = load('compactFigureDisplayNumber', 'figureBadgeNumber');
  for (const [figure, expected] of [
    [{figureLabel: 'Figure 5'}, '5'], [{figureLabel: '图 3'}, '3'],
    [{figureId: 'figure-S6'}, 'S6'], [{figureNumber: 7, isSupplemental: true}, 'S7'],
    [{figureLabel: 'Extended Data Figure 12', figureId: 'figure-ed12'}, 'S12'],
    [{figureLabel: 'Supplementary Figure 3'}, 'S3'], [{figureLabel: 'Figure A2'}, 'S2'],
    [{figureId: 'figure-4-s2', figureLabel: 'Figure 4—figure supplement 2'}, 'S2']
  ]) {
    assert.equal(figureBadgeNumber(Object.freeze(figure)), expected);
  }
});

test('one running Figure fills to its own panel progress and clears on terminal events', () => {
  const { applyFigureCardProgress } = load('isFigureWorkspaceTaskRunning', 'applyFigureCardProgress');
  const properties = new Map();
  const card = { classList: {toggle: (key, value) => properties.set(key, value)},
    style: {setProperty: (k, v) => properties.set(k, v), removeProperty: k => properties.delete(k)} };
  const figure = {figureId: 'figure-1'};
  const progress = {running: true, expectedPanelCount: 4, phase: 'figure_panel_batch_complete'};
  for (const count of [1, 2, 3]) {
    applyFigureCardProgress(card, figure, {...progress, savedPanelCount: count}, {running: true, completedFigures: 4, totalFigures: 20});
    assert.equal(properties.get('--figure-progress-width'), count * 25 + '%');
  }
  for (const patch of [{completed: true}, {failed: true}, {phase: 'paused'}, {phase: 'queued'}]) {
    applyFigureCardProgress(card, figure, {...progress, ...patch}, {running: true});
    assert.equal(properties.get('is-llm-pending'), false);
    assert.equal(properties.has('--figure-progress-width'), false);
  }
});
