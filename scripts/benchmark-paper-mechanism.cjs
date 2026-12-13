// Offline verification of BREVESS graph benchmark artifacts. No provider,
// browser profile, live project, or scripts from the report directory are used.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const W = require('../extension/core/figure-workspace.js');
const G = require('../extension/workbench/mechanism/graph.js');
const L = require('../extension/workbench/mechanism/layout.js');
const {mechanismPlan: P} = require('../extension/core/mechanism-plan.js');

const root = path.resolve(process.argv[2] || 'outputs/2026-12-12_CNS_mechanism');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const json = file => JSON.parse(read(file+'.json'));
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const {rows} = json('scores');
const versions = ['original','shipped'];
const samples = rows.filter(r => versions.includes(r.version));
const templates = new Map();
function makeDraft(paper) {
  if (templates.has(paper)) return structuredClone(templates.get(paper));
  const blocks = read('inputs/'+paper+'.txt').trim().split(/\r?\n/).slice(3).filter(Boolean).map((line, i) => {
    const [key,title,conclusion] = line.split('|');
    const [,figure,panels] = key.match(/^(S?\d+)([A-Z]+)$/);
    return {figureId:'figure-'+figure,block:{id:'b'+(i+1),title,conclusion,panelIds:[...panels]}};
  });
  const figures = Array.from(new Set(blocks.map(b => b.figureId)), figureId => ({
    figureId,figureLabel:figureId.replace('figure-', 'Figure '),isSupplemental:figureId.startsWith('figure-S'),
    panelHints:[...new Set(blocks.filter(b => b.figureId===figureId).flatMap(b => b.block.panelIds))]
  }));
  let draft=W.createFigureWorkspaceDraft(figures);
  for (const b of blocks) draft=W.applyFigureWorkspaceMutation(draft,{type:'add_manual_evidence_block',expectedRevision:draft.revision,...b});
  templates.set(paper,draft);
  return structuredClone(draft);
}
const mean = nums => nums.reduce((a,b)=>a+b,0)/nums.length;
const macro = (list, accessor) => mean([...new Set(list.map(r=>r.paper))].map(k => mean(list.filter(r=>r.paper===k).map(accessor))));
for (const r of samples) {
  const key=r.key;
  assert.match(key,/^(original|shipped)\/[a-z0-9_]+$/);
  assert.equal(key,r.version+'/'+r.sample);
  assert.equal(r.paper,r.sample.split('_')[0]);
  const receipt=json(key+'/receipt');
  const peer=samples.find(x=>x.version!==r.version&&x.sample===r.sample);
  assert.equal(receipt.inputSha,peer.inputSha,'Input changed between versions');
  assert.equal(receipt.model,'deepseek-flash');
  for(const [i,t] of receipt.turns.entries()) {
    if(t.sha)assert.equal(hash(read(key+'/turn'+(i+1)+'.txt')),t.sha);
  }
  if(receipt.status==='failed'){assert.equal(r.total,0); continue;}
  const draft=makeDraft(r.paper),graph=json(key+'/graph'),summary=json(key+'/summary');
  const cat=P.catalog(draft),sources=new Set(cat.rows.map(b=>b.ref));
  assert.deepEqual(r.evidence,cat.rows);
  const analysis=P.inspect(json(key+'/plan'),cat);
  assert.equal(analysis.coverage.unique,r.coverage);
  const used=new Set(),grades=[];
  assert.equal(graph.edges.length,r.links.length);
  for(const [i,e] of r.links.entries()){
    const link=summary.links[i];
    assert.deepEqual([e.from,e.to,e.kind,e.label],[link.from,link.to,link.kind,link.label]);
    assert.deepEqual(e.evidence.map(b=>[b.ref,b.grade]),link.evidence);
    const edge=graph.edges[i];
    assert.equal(graph.nodes.find(n=>n.id===edge.from).label,e.from);
    assert.equal(graph.nodes.find(n=>n.id===edge.to).label,e.to);
    const bound=graph.bindings.filter(b=>b.edgeId===edge.id);
    assert.equal(bound.length,e.evidence.length);
    e.evidence.forEach((b,k)=>{
      assert(sources.has(b.ref));
      assert.equal(bound[k].sourceId,cat.refs.get(b.ref).id);
      assert([0,.5,1].includes(b.score)); grades.push(b.score); used.add(b.ref);
    });
  }
  assert.equal(used.size,r.coverage);
  const m=L.measureLayout(graph,G.routeEdges(graph)),n=r.links.length;
  for(const k of ['blocked','overlaps','crossings','obscuredLabels','detached','straight','bends','shortLabels','spineBreaks','sharedTracks','portCollisions'])
    assert.equal(m[k],r.geometry[k],key+' layout drift in '+k);
  const layout=Math.max(0,10-5*(m.blocked+m.overlaps+m.obscuredLabels)-3*m.crossings-2*(m.portCollisions+m.sharedTracks))+
    Math.max(0,5-m.detached-2*m.spineBreaks-m.shortLabels)+6*m.straight/n+4*Math.max(0,1-m.bends/(2*n));
  const scores=[25*mean(r.checks.map(k=>k[1])),25*used.size/sources.size*mean(grades),25*mean(r.links.map(e=>e.score)),layout];
  assert(scores.every((x,i)=>Math.abs(x-r.scores[i])<1e-6),key);
  assert(Math.abs(r.total-scores.reduce((a,b)=>a+b,0))<1e-6,key);
}
for(const version of versions) {
  const runs=samples.filter(r=>r.version===version&&!r.sample.endsWith('_text'));
  const matched=runs.filter(r=>versions.every(v=>samples.some(x=>x.sample===r.sample&&x.version===v&&x.status==='verified')));
  console.log(version, {success:runs.filter(r=>r.status==='verified').length,attempts:runs.length,
    delivered:macro(runs,r=>r.total).toFixed(1),matched:macro(matched,r=>r.total).toFixed(1),
    dimensions:[0,1,2,3].map(i=>macro(matched,r=>r.scores[i]).toFixed(1))});
}
