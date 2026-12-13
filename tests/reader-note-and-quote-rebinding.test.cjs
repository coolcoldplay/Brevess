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

test('legacy model citation prefixes are rendered as source buttons and preserve raw Markdown on a round trip', () => {
  const a='p-88248d27fa26b810', b='p-6b8e07a09b25bf2f';
  const value='结论（paragraphId='+a+','+b+'）。另一项 (paragraphIds: '+b+')。';
  const p=notes.projectLiteratureNoteSources(value);
  assert.equal(p.ok,true);
  assert.deepEqual(p.references.map(r=>r.sourceIds),[[a,b],[b]]);
  assert.ok(!p.displayText.includes('paragraphId'));
  assert.equal(p.canonicalText,value);
  assert.equal(notes.projectLiteratureNoteSources('原样 `(paragraphId='+a+')` 和 [资料](https://example.com/?paragraphId='+b+')').references.length,0);
  assert.equal(notes.projectLiteratureNoteSources('未确认 (paragraphId='+a+',not-a-source)').references.length,0);
});

test('a note source rebinds only to unique original wording in the same article', () => {
  const fs=require('node:fs'),vm=require('node:vm');
  const source=fs.readFileSync(require.resolve('../extension/popup.js'),'utf8');
  const snippet=source.slice(source.indexOf('function resolveLiteratureNoteSourceFocus('),source.indexOf('function refreshLiteratureNoteSourceBindings('));
  const original='p-1234567890abcdef', replacement='p-1234567890abcdee', word='A complete sentence with the original experimental finding.';
  const row=(id)=>({paragraphId:id,sourceKey:'key-'+id,text:word});
  const context={id:'one',paperSources:[]},field={dataset:{literatureNoteField:'results'}};
  const app={SciLLM:notes,literatureNoteLocatedQuotes:{scope:'',quotes:new Map()},isCurrentLiteratureNoteContext:()=>true,
    currentWorkspaceSnapshot:{url:'https://example.org/one',documentId:'one',paragraphs:[row(original)]}};
  const paragraphTarget=source.slice(source.indexOf('function paragraphJumpTarget('),source.indexOf('function bindParagraphMarkerGestures('));
  vm.runInNewContext(paragraphTarget+'\n'+snippet,app);
  const locate=()=>app.resolveLiteratureNoteSourceFocus(field,original,context);
  assert.equal(locate().located,true);
  assert.equal(locate().target.quote,word);
  app.currentWorkspaceSnapshot.paragraphs=[row(replacement)];
  assert.equal(locate().target.paragraphId,replacement);
  assert.equal(locate().verified,true);
  const redrawnField={dataset:{literatureNoteField:'results'}};
  assert.equal(app.resolveLiteratureNoteSourceFocus(redrawnField,original,context).target.paragraphId,replacement);
  app.currentWorkspaceSnapshot.paragraphs.push(row('p-1234567890abcded'));
  assert.equal(locate(),null);
  app.currentWorkspaceSnapshot={url:'https://example.org/two',documentId:'two',paragraphs:[row(replacement)]};
  assert.equal(locate(),null);
});
