'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const index = require('../extension/core/journal-metrics.js');
const directory = require('../extension/core/journal-directory.js');
const nlm=new Map(), aliases=index.parseNlm('JournalTitle: A Journal\nMedAbbr: A J\nISSN (Print): \nISSN (Online): 2050-084X\n',nlm);
const jcr=index.parseJcr('Journal,ISSN,EISSN,Web of Science,IF(2025),Category_1,IF Quartile(2025)_1,IF Rank(2025)_1\n'+
  'A Journal,2050-084X,2050-084X,ESCI,N/A,BIOLOGY,N/A,N/A',2025);
const item={journal:'A J',issns:[]};
const header='Journal title,Journal ISSN (print version),Journal EISSN (online version),Publisher,Country of publisher,Journal license,APC,APC amount,Average number of weeks between article submission and publication,Last updated Date';
const first='A Journal,,2050-084X,"Company, Inc.",UK,CC BY,Yes,1000 USD; 900 EUR,14,2025-01-01';
const free='Other,,,,,CC BY,No,,10,2025-01-01';
const data=directory.parse([header,first,free].join('\r\n'));
test('NLM supplies a typed serial even where the JCR edition duplicates it or is unavailable',()=>{
  for(const source of [{...jcr,nlm,aliases},{nlm,aliases}]) {
    const profile=index.profile(source,item);
    assert.equal(profile.name,'A Journal');
    assert.equal(profile.abbreviation,'A J');
    assert.equal(profile.print,'');
    assert.equal(profile.electronic,'2050084X');
    assert.equal(profile.collection,source.year?'ESCI':undefined);
    assert.equal(directory.lookup(data,profile,item.journal).publisher,'Company, Inc.');
  }
});
test('DOAJ keeps currencies and distinguishes no APC from no match. Duplicate IDs fail closed.',()=>{
  const profile=index.profile({nlm,aliases},item);
  assert.equal(directory.lookup(data,profile,item.journal).apc,'1000 USD; 900 EUR');
  assert.equal(directory.lookup(data,{ids:[]},'Other').apc,false);
  assert.equal(directory.lookup(data,{ids:[]},'Missing'),null);
  assert.equal(directory.lookup(data,{ids:['09609822']},'A Journal'),null);
  const conflict=directory.parse([header,first,first.replace('A Journal','Different')].join('\n'));
  assert.equal(directory.lookup(conflict,profile,item.journal),null);
  assert.throws(()=>directory.parse(header.replace('APC,','Charges,')+'\n'+first),/DOAJ_HEADER/);
  assert.throws(()=>directory.parse(header+'\n'+first+',extra'),/DOAJ_ROW/);
});
test('the optional DOAJ directory refreshes on demand and retains a usable cache when offline or incomplete',async()=>{
  const at=7*86400000, previous={...data,at};
  let clock=at,calls=0;
  const read=directory.createService({now:()=>clock,store:async (value,key)=>{
    assert.equal(key,'doaj');assert.equal(value,undefined);return previous;
  },load:async()=>{calls++;return [header,first].join('\n');}});
  assert.equal((await read('update',false)).due,false);
  clock+=at;
  assert.equal((await read('update',true)).data,previous);
  assert.equal((await read('read',false)).due,true);
  assert.equal(calls,0);
  const [a,b]=await Promise.all([read('update',false),read('update',false)]);
  assert.equal(a.data,previous);assert.equal(b.failed,true);
  assert.equal((await read('update',false)).due,false);
  assert.equal(calls,1);
});
