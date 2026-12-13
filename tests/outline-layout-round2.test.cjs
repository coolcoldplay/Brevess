'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { projectFile } = require('../scripts/project-paths.cjs');
const { orderPdfTextSegmentsByGeometry: order, classifyPdfPageFurnitureSegments: classify } =
  require('../extension/core/pdf-text-projection.js');
const { buildPdfSemanticIndex } = require('../extension/core/pdf-semantic-index.js');

const page = { left: 0, top: 0, right: 600, bottom: 800 };
const box = (text,left,top,width,height = 9) =>
  ({ text, rect: { left, top, right: left + width, bottom: top + height } });
function columns(top = 80) {
  return Array.from({length: 6}, (_, i) => [0,1,2].map(j =>
    box(j + '-' + i + ' Substantive lines of a full paragraph', 40 + j * 178, top + 12 * i, 162))).flat();
}
const labels = rows => rows.map(row => row.text.split(' ')[0]);

test('three prose columns are read from top to bottom, including when a title spans only two of them', () => {
  const rows = columns();
  rows.splice(9,0,box('New Article',225,107,296,6));
  const result = order(rows,page);
  assert.deepEqual(labels(result), ['0-0','0-1','0-2','0-3','0-4','0-5',
    '1-0','1-1','1-2','2-0','2-1','2-2','New','1-3','1-4','1-5','2-3','2-4','2-5']);
  assert.equal(new Set(result.map(o => o.text)).size,rows.length);
});

test('a change from two wide columns to three narrow ones cannot reorder the earlier prose', () => {
  const above = Array.from({length: 5}, (_,i) => [box('Left'+i,40,60+i*12,245),
    box('Right'+i,310,60+i*12,245)]).flat();
  const below = columns(205);
  below[1] = box('Short reference',218,205,80);
  const result = order([...above,...below],page);
  assert.deepEqual(labels(result).slice(0,11),
    ['Left0','Left1','Left2','Left3','Left4','Right0','Right1','Right2','Right3','Right4','0-0']);
});

test('wide numeric table cells do not create a third reading column', () => {
  const rows = columns().map((row,i) => ({...row, text:String(i+100)}));
  assert.deepEqual(labels(order(rows,page)),labels(rows));
});

test('an isolated figure label follows both columns only when the caption crosses the gutter', () => {
  const body = [box('Left1',40,80,245),box('Right1',310,80,245),
    box('Left2',40,95,245),box('Right2',310,95,245)];
  const label = box('FIGURE 9',50,140,45,7);
  assert.deepEqual(labels(order([...body,label,box('Wide legend',50,149,495,7)],page)),
    ['Left1','Left2','Right1','Right2','FIGURE','Wide']);
  assert.deepEqual(labels(order([...body,label,box('Narrow legend',50,149,145,7)],page)),
    ['Left1','Left2','FIGURE','Narrow','Right1','Right2']);
});

test('only a separated running DOI at the top is taken out of column order', () => {
  const pair = top => [box('Brown et al.',40,top,40,7),box('10.2345/example.6789',438,top,119,7)];
  const rows = classify([...pair(25),...columns(),...pair(340)],page);
  assert.deepEqual(rows.filter(r => r.furniture).map(r => r.kind), ['running-header','running-header']);
  assert.ok(rows.slice(-2).every(r => !r.furniture));
});

test('an unlabelled sequence needs sustained author and journal records before becoming references', () => {
  function entries(citations) {
    let text = '';
    const spans = Array.from({length: 9}, (_, i) => [
      box((i+1)+'.',45,110+12*i,10,7),
      box(citations ? 'Smith JJ, et al. Record title. J Example. 2020;22(1):12–13.' :
        'In 2020 the participants completed a second task.',57,110+12*i,150,7)
    ]).flat().map(span => {
      const start = text.length;
      text += span.text;
      const end = text.length;
      text += span.rect.left === 45 ? ' ' : '\n';
      return {...span, start, end, fontSize:7, fontName:'regular'};
    });
    return buildPdfSemanticIndex({documentHash:'fa'.repeat(32),revision:1,
      pages:[{pageNumber:1,pageWidth:600,pageHeight:800,text,spans}]}).paragraphs.filter(p => p.referenceEntry);
  }
  assert.deepEqual(entries(true).map(p => p.referenceEntryNumber),[1,2,3,4,5,6,7,8,9]);
  assert.equal(entries(false).length,0);
});

test('a close running rubric needs repeated evidence and cannot remove an inline word', () => {
  const pages = [1,2,3,4].map(pageNumber => {
    const items = [box('Article',40,24,44,14)];
    if (pageNumber === 4) items.push(box('processing',88,24,55,14));
    items.push(box('Methods',40,44,60,12),box('A complete paragraph in this section.',40,63,240,10));
    let text = '';
    const spans = items.map(s => {
      const start = text.length;
      text += s.text + '\n';
      return {...s, start, end:text.length-1,fontName:'body',fontSize:s.rect.bottom-s.rect.top};
    });
    return {pageNumber,pageWidth:600,pageHeight:800,text,spans};
  });
  const read = pages => buildPdfSemanticIndex({documentHash:'de'.repeat(32),revision:1,pages})
    .paragraphs.map(p => p.normalizedText).join(' ');
  assert.match(read(pages.slice(0,1)),/Article/u);
  assert.equal(read(pages).match(/Article/gu)?.length,1);
  assert.match(read(pages),/processing/u);
});

test('mixed outline analysis accepts only the compiled source range of an inferred child', () => {
  const code = fs.readFileSync(projectFile('content.js'),'utf8');
  const body = code.slice(code.indexOf('function nativePdfAnalysisSectionProjection()'),
    code.indexOf('function nativePdfAnalysisParagraphs('));
  const identity = {documentId:'doc',documentHash:'hash',documentGeneration:1,revision:2,
    semanticCacheKey:'key',semanticProvenanceKey:'origin'};
  const child = {sectionId:'b',title:'Methods',source:'inferred',analysisSectionId:'pdf-fallback-section:hash:3:41:48',
    target:{...identity,kind:'heading',headingId:'pdf-heading:hash:2:3:41:48',pageNumber:3,start:41,end:48},
    paragraphTargets:[{...identity,kind:'paragraph',paragraphId:'p'}],children:[]};
  const parent = {sectionId:'a',title:'Paper',source:'embedded-outline',paragraphTargets:[],children:[child]};
  const navigation = {...identity,preferEmbeddedOutline:true,outlineSections:[parent]};
  const project = Function('readPdfSemanticNavigationContext','resolvePdfSemanticOutlineHeader',
    'nativePdfAnalysisSectionKind',body + '\nreturn nativePdfAnalysisSectionProjection;')(
    () => ({navigation}), section => section === parent ? {node:{sectionId:'native'}} : null,() => 'main');
  const projection = project();
  assert.equal(projection.counts.get(child.analysisSectionId),1);
  assert.equal(projection.nodes[0].sectionId,'native');
  child.target.revision++;
  assert.equal(project(),null);
  child.target.revision--;
  child.analysisSectionId += '0';
  assert.equal(project(),null);
  child.source = 'embedded-outline';
  assert.equal(project(),null);
});
