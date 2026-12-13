'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {selection,selectedPaths,redactShared} = require('../extension/core/workspace-storage.js');
const {mergeSaved} = require('../extension/core/web-reading-core.js');
const paths = {
  highlights: ['annotations/highlights.json','annotations/paragraph-notes.json','analysis/manual-annotations.json'],
  figures: ['annotations/figure-images.json','figures/inventory.json','figures/supplemental/index.json',
    'figures/workspace-draft.json','mechanism/cleanup-intents.json','logic-maps/index.json','internal/figure-checkpoint.json'],
  chat: ['chat/index.json','chat/turns/1.json','analysis/fulltext-question-answer.json'],
  notes: ['annotations/literature-note.json','notes/summary.json'],
  reading: ['annotations/abbreviations.json','translations/body.json'],
  page: ['article/paragraphs.json','article/offline-snapshot.html','figures/images/a.png','figures/originals/index.json']
};
const protectedPaths = ['ui/state.json','annotations/library-save-events.json','legacy/archive.json','article/structure.json','notes-unrelated/file'];
const assets = [...Object.values(paths).flat(), ...protectedPaths, 'analysis/full-analysis.json'].map(relativePath => ({relativePath}));

test('all 63 nonempty picker combinations preserve unselected modules, originals and shared files', () => {
  const keys = Object.keys(paths);
  for (let mask=1; mask<(1<<keys.length); mask++) {
    const selected = keys.filter((key,i)=>mask&(1<<i));
    const message = {deleteModules:selected.filter(k=>k!=='page'),deletePage:selected.includes('page')};
    const expected = selected.flatMap(k=>paths[k]);
    if (selected.includes('highlights') && selected.includes('reading')) expected.push('analysis/full-analysis.json');
    assert.deepEqual(selectedPaths(assets, selection(message)), expected);
  }
});
test('missing and malformed choices never expand to a full deletion', () => {
  for (const deleteModules of [[],null,'chat',['unknown'],['notes','unknown']]) {
    assert.throws(()=>selection({deleteUserData:true, deleteModules}), /WORKSPACE_DELETE_SELECTION/);
  }
  assert.deepEqual(selectedPaths(assets,selection({deleteUserData:true,deleteModules:['notes']})), paths.notes);
  assert.equal(selection({deleteUserData:true}).user,true);
});
test('legacy and analysis snapshots are redacted by field without losing other modules', () => {
  const data = {documentRecord:{annotations:[{}],revision:4},workspace:{
    chat:{turns:[{}]}, figureWorkspace:{figures:[{}]}, literatureNote:{title:'A'},
    llm:{text:'B'}, reviewOutline:{title:'C'}, bodyTranslations:[{}], custom:'untouched'}};
  for (const [scope,field] of Object.entries({chat:'chat',figures:'figureWorkspace',notes:'literatureNote',highlights:'llm',reading:'reviewOutline'})) {
    const next = redactShared(data,[scope]);
    assert.equal(Object.hasOwn(next.workspace,field),false);
    assert.equal(next.documentRecord.annotations.length, Number(scope!=='highlights'));
    for (const [key,value] of Object.entries(data.workspace)) {
      if (field!==key && !(scope==='reading' && key==='bodyTranslations')) assert.deepEqual(next.workspace[key],value);
    }
  }
  assert.equal(data.documentRecord.annotations.length,1);
  assert.deepEqual(redactShared({llm:1,reviewOutline:2},['highlights'],true),{reviewOutline:2});
  assert.deepEqual(redactShared({llm:1,reviewOutline:2},['reading'],true),{llm:1});
});
test('old reading records retain the webpage and other modules when one is erased', () => {
  const page = {kind:'article',sourceUrl:'https://example.org/one',blocks:[]};
  const old = {schemaVersion:1,notes:'one',annotations:[{id:'a'}],turns:[{id:'t'}],pageSnapshot:page};
  for (const scope of ['notes','highlights','chat']) {
    const next = mergeSaved(old,page,{deleteModules:[scope]});
    assert.equal(next.notes,scope==='notes'?'':old.notes);
    assert.deepEqual(next.annotations,scope==='highlights'?[]:old.annotations);
    assert.deepEqual(next.turns,scope==='chat'?[]:old.turns);
    assert.deepEqual(next.pageSnapshot,page);
    assert.equal(!!next.legacyTurnsDeleted,scope==='chat');
  }
});
