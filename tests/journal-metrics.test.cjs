'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const metrics = require('../extension/core/journal-metrics.js');
const radar = require('../extension/core/literature-radar-model.js');
const { parseRadarPubMedAbstracts } = require('../extension/core/literature-radar-pubmed.js');
const library = require('../extension/workbench/global-library.js');
const catalog = require('../extension/core/library-catalog-model.js');

const header = 'Journal,ISSN,EISSN,Web of Science,IF(2025),Category_1,IF Quartile(2025)_1,IF Rank(2025)_1,Category_2,IF Quartile(2025)_2,IF Rank(2025)_2';
const journal = '"Cells, Brains & ""Behavior""",0960-9822,1879-0445,SCIE,7.7,"BIOLOGY, GENERAL",Q3,32/54,NEUROSCIENCES,Q1,3/80';
const sample = [header, journal,
  'First Journal,0896-6273,1097-4199,SCIE,12,NEUROSCIENCES,Q2,8/20,,,',
  'Second Journal,N/A,2050-084X,ESCI,N/A,BIOLOGY,N/A,N/A,,,',
  'Third Journal,0301-0082,N/A,AHCI,<0.1,HISTORY,N/A,N/A,,,'].join('\r\n');
const aliases = metrics.parseNlm('JournalTitle: Cells, Brains and Behavior\nMedAbbr: Cells Brain Behav\n' +
  'ISSN (Print): 0960-9822\nISSN (Online): 1879-0445\nIsoAbbr: Cells Brain Behav\n' +
  '--------------------------------------------------------\nJournalTitle: Cells Brain Behav\nISSN (Print): 1234-5679\n');
const index = { ...metrics.parseJcr(sample, 2025), aliases };

test('uses both ISSNs, true quoted CSV, scientific abbreviations and non-ASCII spelling', () => {
  const row = metrics.lookup(index, {journal:'Cells Brain Behav.'});
  assert.equal(row.name, 'Cells, Brains & "Behavior"');
  assert.equal(row.impact, '7.7');
  assert.equal(row.best, 'Q1');
  assert.deepEqual(row.categories[0], {label:'BIOLOGY, GENERAL', quartile:'Q3', rank:'32/54'});
  for (const input of [{journal:'The Célls, Brains and Behavior'}, {issns:['18790445']}, {issns:['0960-9822']}]) {
    assert.equal(metrics.lookup(index, input), row);
  }
  const clone = structuredClone(index);
  assert.equal(metrics.lookup(clone, {journal:'Cells, Brains and Behavior'}).best, 'Q1');
});

test('does not combine conflicting identities or guess missing title fragments', () => {
  assert.equal(metrics.lookup(index, {journal:'First Journal',issns:['0960-9822']}), null);
  assert.equal(metrics.lookup(index, {journal:'First Journal',issns:['1234-5679']}), null);
  assert.equal(metrics.lookup(index, {issns:['0960-9822','0896-6273']}), null);
  assert.equal(metrics.lookup(index, {journal:'First'}), null);
  assert.equal(metrics.issn('1234-5678'), '');
  const dup = metrics.parseJcr(sample + '\nThe First Journal,1234-5679,N/A,SCIE,3,ART,Q4,45/50,,,', 2025);
  assert.equal(metrics.lookup(dup,{journal:'first journal'}), null);
  assert.equal(metrics.lookup(dup,{journal:'first journal',issns:['1234-5679']}).best, 'Q4');
});

test('unranked, threshold and whole-number JIF are not conflated with zero', () => {
  const missing = metrics.lookup(index, {issns:['2050-084x']});
  assert.equal(missing.impact, '');
  assert.equal(missing.best, '');
  assert.equal(metrics.lookup(index,{journal:'Third Journal'}).impact, '<0.1');
  assert.equal(metrics.lookup(index,{journal:'First Journal'}).impact, '12.0');
});

test('rejects incorrect years, damaged headers, invalid ranks, HTML and partial rows', () => {
  for (const invalid of [sample.replace('2025','2026'),sample.replace('Category_1','Quartile'),
    sample.replace('Q3','Q5'), sample.replace('7.7','<script>'), sample.slice(0, -1), '<html></html>']) {
    assert.throws(() => metrics.parseJcr(invalid,2025), /JOURNAL_/);
  }
});

test('a fresh cache answers immediately and never makes paper-specific requests', async () => {
  const now = Date.UTC(2026,11,1);
  const query = metrics.createService({now:()=>now, store:async()=>({...index,updatedAt:now,nlmAt:now}), load:assert.fail});
  for (const mode of ['read','update']) {
    const result = await query([{journal:'Cells Brain Behav',publicationDate:'1995'}],mode);
    assert.equal(result.year,2025);
    assert.equal(result.rows[0].impact,'7.7');
    assert.equal(result.due,false);
  }
  assert.equal((await query([], 'force', true)).offline,true);
});

test('concurrent refreshes share one request per mirror, throttle failures and retain the verified snapshot', async () => {
  const now = Date.UTC(2026,11,1), requests = [];
  const query = metrics.createService({ now:()=>now, store:async value=>{
    assert.equal(value,undefined);
    return {...index,updatedAt:now-86400001,nlmAt:now};
  }, load:async url=>{requests.push(url);return sample;} });
  const items = [{journal:'First Journal'}];
  assert.equal((await query(items)).due,true);
  assert.equal(requests.length,0);
  const responses = await Promise.all([query(items,'update'),query(items,'update'),query(items,'update')]);
  for (const response of responses) {
    assert.equal(response.failed,true);
    assert.equal(response.rows[0].best,'Q2');
  }
  await query(items,'update');
  assert.deepEqual(requests.map(url=>new URL(url).hostname),['raw.githubusercontent.com','cdn.jsdelivr.net']);
  assert.ok(requests.every(url=>url.endsWith('/JCR2025-UTF8.csv')&&!url.includes('?')&&!url.includes('First')));
});

test('the edition check advances in June, retains a newer cache and never requests an article', async () => {
  const requested = [];
  const bad = async url=>{requested.push(url.split('/').at(-1));throw Error('offline');};
  await metrics.fetchJcr(bad,Date.UTC(2027,5,15),index);
  assert.deepEqual([...new Set(requested)],['JCR2026-UTF8.csv','JCR2025-UTF8.csv']);
  requested.length=0;
  await metrics.fetchJcr(bad,Date.UTC(2026,2,1),{...index,year:2026});
  assert.deepEqual([...new Set(requested)],['JCR2026-UTF8.csv']);
});

test('only well-formed serial numbers propagate from radar to the read-only library projection', () => {
  const [paper] = parseRadarPubMedAbstracts('<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>11111111</PMID><Article>'+
    '<Journal><ISSN IssnType="Print">0960-9822</ISSN><Title>Example venue</Title></Journal>'+
    '</Article></MedlineCitation></PubmedArticle></PubmedArticleSet>', ['11111111'], {includeMetadata:true});
  assert.deepEqual(paper.issns,['0960-9822']);
  assert.deepEqual(radar.radarIssns('0960-9822','invalid',['0960-9822','2050-084X']),{issns:['0960-9822','2050-084X']});
  assert.deepEqual(library.radarBibliography(paper,'pubmed').issns, ['0960-9822']);
  assert.equal(library.radarBibliography(paper,'arxiv').preprint,true);
  assert.equal(library.radarBibliography({...paper,preprint:true},'pubmed').preprint,true);
  assert.ok(!('impact' in paper));
});

test('catalog merges keep venue identifiers and preprint status scoped to the original source', () => {
  const { rows } = catalog.buildLibraryCatalogRows([
    { sourceId:'radar:1', pmid:'11111111', journal:'Draft venue', preprint:true, issns:['bad','0960-9822'] },
    { sourceId:'local:1', pmid:'11111111', journal:'First Journal', eissn:'1097-4199', issns:['1097-4199'] }
  ]);
  assert.equal(rows.length,1);
  const [draft,published] = rows[0].sourceRecords;
  assert.equal(draft.preprint,true);
  assert.deepEqual(draft.issns,['0960-9822']);
  assert.equal(published.fields.journal,'First Journal');
  assert.deepEqual(published.issns,['1097-4199']);
  assert.equal(published.preprint,undefined);
  assert.equal(rows[0].issns,undefined);
});

const {refine} = require('../extension/core/journal-metrics-filter.js');
const {createCatalogLibraryReader} = require('../extension/workbench/library-catalog-reader.js');

test('journal ordering is numeric, stable on ties and places missing values last in both directions', () => {
  const items = ['a','b','c','d','e','f'];
  const rows = [null,{impact:'12.0',best:'Q2'},{impact:'2.3',best:'Q3'},
    {impact:'12.0',best:'Q1'},{impact:'<0.1',best:''},{impact:'0.0',best:'Q4'}];
  const ordered = sort => refine(items,rows,{sort}).join('');
  assert.equal(ordered('if-asc'),'fecbda');
  assert.equal(ordered('if-desc'),'bdcefa');
  assert.equal(ordered('q-asc'),'dbcfae');
  assert.equal(ordered('q-desc'),'fcbdae');
  assert.equal(ordered('time'),'abcdef');
  assert.deepEqual(refine(items,rows,{quartiles:['Q2','Q3'],min:2.3,max:12}),['b','c']);
  assert.deepEqual(refine(items,rows,{min:0,max:0.1}),['e','f']);
  assert.deepEqual(refine(items,rows,{min:0.05,max:0.1}),[]);
  assert.deepEqual(refine(items,rows,{min:0,max:0}),['f']);
  assert.deepEqual(refine(items,rows,{quartiles:['none']}),['a','e']);
  assert.deepEqual(refine(items,rows,{missing:true}),['a']);
  assert.deepEqual(refine(items,rows,{min:20}),[]);
});

test('catalog journal sort and filter follow keyword search and precede pagination and batch export', async () => {
  const records = Array.from({length:90},(_,i)=>({
    title:(i<85?'Glia':'Other')+' '+String(i).padStart(3,'0'),sourceId:'manual:'+i,
    journal:i%2?'Unranked':'Journal '+i
  }));
  const reader = createCatalogLibraryReader({adapter:{queryLibrary:async()=>({items:[]})}});
  const options = {field:'title',query:'glia',page:2,pageSize:40,sort:{field:'title',direction:'asc'}};
  const refineRows = async (items,decorate) => {
    assert.equal(items.length,85);
    return refine(items,items.map(row => {
      const name = decorate(row).journal;
      return name === 'Unranked' ? null : {impact:name.split(' ')[1],best:'Q1'};
    }),{quartiles:['Q1'],sort:'if-desc'});
  };
  const config = {sourceSnapshot:{records,catalog:catalog.createEmptyLibraryCatalog(),warnings:[]},refineRows};
  const result = await reader.query(options,config);
  assert.equal(result.matchedCount,43);
  assert.equal(result.pageCount,2);
  assert.deepEqual(result.items.map(r=>r.journal),['Journal 4','Journal 2','Journal 0']);
  const all = await reader.query(options,{...config,allMatches:true});
  assert.equal(all.items.length,43);
  assert.equal(all.items[0].journal,'Journal 84');
  assert.deepEqual(all.items.slice(40),result.items);
});
