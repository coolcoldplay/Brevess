const test = require('node:test');
const assert = require('node:assert/strict');
const notes = require('../extension/core/literature-note-sources');
const {verifyArticleChatEvidence} = require('../extension/core/article-chat-citations');

test('two selections of the same wording in one paragraph persist as distinct source buttons', () => {
  for (const prefix of ['p-', 'pdf-paragraph:']) {
    const paragraphId = prefix + '1234567890abcdef';
    const index = notes.noteSelectionTextIndex('  one\n two one  two  ');
    assert.equal(index.text, 'one two one two');
    const ids = [0,8].map(start => notes.makeNoteSelectionId(paragraphId,index.text,start,start+7));
    assert.notEqual(ids[0],ids[1]);
    for (const id of ids) assert.equal(notes.noteSelectionQuote(notes.parseNoteSelectionId(id),index.text),'one two');
    assert.equal(notes.noteSelectionQuote(notes.parseNoteSelectionId(ids[1]),'one two another'),'');
    const projection = notes.projectLiteratureNoteSources('A ('+ids[0]+') B ('+ids[1]+') C ('+paragraphId+')');
    assert.equal(projection.ok,true);
    assert.deepEqual(projection.references.flatMap(r=>r.sourceIds),[...ids,paragraphId]);
    assert.deepEqual(index.starts.slice(8,11),[11,12,13]);
  }
});

test('same-page quotations rebind after a structure or manual document revision; foreign and PDF evidence stays guarded', () => {
  const url = 'https://example.org/articles/one';
  const quote = 'An exact source quotation.';
  const snapshot = {url,documentHash:'second',revision:2,paragraphs:[{paragraphId:'one',sourceKey:'one',text:quote}]};
  const evidence = {sourcePageUrl:url+'#section',quote,documentHash:'first',paragraphId:'one'};
  const verified = verifyArticleChatEvidence(evidence,snapshot);
  assert.equal(verified.status,'verified');
  assert.equal(verified.rebound,true);
  assert.equal(verifyArticleChatEvidence({...evidence,sourcePageUrl:'https://example.org/two'},snapshot).status,'stale');
  assert.equal(verifyArticleChatEvidence({...evidence,sourcePageUrl:''},{...snapshot,citationDocumentHashes:['first']}).status,'verified');
  assert.notEqual(verifyArticleChatEvidence({...evidence,quote:'No longer here'},snapshot).status,'verified');
  assert.equal(verifyArticleChatEvidence(evidence,{...snapshot,pdfNativeMode:true}).status,'stale');
  assert.notEqual(verifyArticleChatEvidence({...evidence,paragraphId:''},{...snapshot,paragraphs:[...snapshot.paragraphs,{paragraphId:'two',text:quote}]}).status,'verified');
});
