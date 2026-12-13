const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { chromium } = require('playwright');
const { extensionRoot } = require('../scripts/project-paths.cjs');
const modules = require('../extension/web-filters-general/reading-modules.js');
const { classifyLiteratureUrl } = require('../extension/core/literature-url.js');
const { selectPublisherAdapter } = require('../extension/core/publisher-adapters.js');
const { cleanReadingRequest } = require('../extension/web-filters-general/ux-context.js');
const { DEFAULT_DISPLAY_QUICK_PROMPTS } = require('../extension/core/settings-store.js');

test('the stock request and slash shortcuts are distinguished from a custom question', () => {
  const prompt = DEFAULT_DISPLAY_QUICK_PROMPTS.find(item => item.id === 'publisher_clean').prompt;
  for (const command of [prompt,'/阅读滤镜','/优化阅读滤镜']) assert.equal(cleanReadingRequest(command), true);
  for (const question of ['这篇论文提到了阅读滤镜吗？',prompt+'请保留右边的导航。']) assert.equal(cleanReadingRequest(question), false);
});

test('published routes and saved Bio-protocol records are scoped to a single article', () => {
  const url = new URL('https://bio-protocol.org/en/bpdetail?id=5450&type=0');
  const query = modules.pageQuery(url);
  assert.deepEqual(query,{id:'5450',type:'0'});
  assert.equal(modules.pageKey(url),modules.pageKey(new URL('?utm_medium=example&id=5450',url)));
  const entry = {match:{hosts:[url.hostname],excludeHosts:[],pathPrefixes:[url.pathname],excludePrefixes:[],pathMode:'exact',queryEquals:query},rules:{operations:[]}};
  assert.equal(modules.matches(entry,new URL('?id=5450',url)),true);
  for (const params of ['?id=5451','?id=5450&type=1','?id=5450&id=5451','?id=5450&type=0&type=1','?id=x','']) {
    assert.equal(modules.matches(entry,new URL(params||url.pathname,url)),false);
  }
  assert.equal(modules.requiresPageIdentity(url),true);
  assert.equal(modules.pageQuery(new URL('?id=5450&id=1',url)),null);
  assert.throws(()=>modules.matchKey({...entry.match,pathPrefixes:[]}),/MODULE_QUERY/);
  assert.equal(classifyLiteratureUrl(url.href).recognized,true);
  assert.equal(classifyLiteratureUrl(new URL('?id=wrong',url).href).recognized,false);
  assert.equal(selectPublisherAdapter(url).family,'bio-protocol');
  assert.equal(selectPublisherAdapter(new URL('/en/',url)).family,'generic');
  assert.equal(selectPublisherAdapter(new URL('https://www.protocols.io/view/sample/v2')).family,'protocols-io');
  assert.equal(selectPublisherAdapter(new URL('https://www.protocols.io/dashboard')).family,'generic');
});

test('a publication with separate header and body columns previews locally, saves, replays and undoes', async t => {
  const browser=await chromium.launch({channel:'msedge'});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1180,height:800}});
  // No publisher-specific class names or semantic main. The section after the paper has scientific material.
  const html='<meta name="citation_title" content="Example"><style>body{margin:0}.wrap{max-width:1080px;margin:auto}.row{display:flex}.half{flex:0 0 60%}.right_rail{flex:1}</style>'+
    '<div><header><nav><a href="/">Home</a></nav></header></div><div class="wrap"><div class="row"><div class="half"><h1>Example</h1><span data-author>Author</span></div>'+
    '<div class="right_rail"><a class="recommend" href="/related">Other reading</a></div></div><div class="row"><div class="half"><div id="text">'+
    ['One','Two','Three','Four'].map(x=>'<p>'+('Scholarly evidence '+x+' ').repeat(8)+'</p>').join('')+
    '<figure id="image"><img alt="Figure" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="><figcaption>Figure one</figcaption></figure>'+
    '<table><tr><td>Data</td></tr></table><a href="#image">See figure</a></div></div></div></div>'+
    '<aside class="right_rail"><a class="recommend" href="#data">Other</a><table id="data"><tr><td>Supplemental data</td></tr></table></aside>'+
    '<footer><a href="/">Site footer</a></footer>';
  await page.route('https://journal.test/**',r=>r.fulfill({contentType:'text/html',body:html}));
  await page.goto('https://journal.test/paper');
  for(const file of ['core/settings-store','web-filters-general/schema','web-filters-general/ux-context','web-filters-general/model','web-filters-general/research','web-filters-general/engine','web-filters-general/reading-modules','web-filters-general/reading-page']){
    await page.addScriptTag({path:path.join(extensionRoot,file+'.js')});
  }
  const result=await page.evaluate(async()=>{
    const reading=WFGReadingPage.create({document}),engine=WFGEngine.create({document});
    try {
      const observe=()=>{const r=document.querySelector('#text').getBoundingClientRect();return {
        offset:Math.round(r.x+r.width/2-innerWidth/2),header:document.querySelector('header').offsetHeight,
        sidebar:document.querySelector('.right_rail').offsetHeight,footer:document.querySelector('footer').offsetHeight,
        content:['h1','[data-author]','#text figcaption','#text table','#text a[href="#image"]','#data'].map(s=>document.querySelector(s).getClientRects().length>0)}};
      const before=observe();
      const response=await WFGResearch.answer({question:SciLLM.DEFAULT_DISPLAY_QUICK_PROMPTS.find(v=>v.id==='publisher_clean').prompt,
        sources:[{id:'s1',frames:[{frameId:0,ok:true,data:{sample:[]}}]}],
        unified:{mode:'display',targetSource:'s1',scope:await WFGSchema.scope(location.href),targets:[],layout:reading.readingLayout()},
        createTask(){throw Error('unexpected provider call')}});
      reading.setPreview(true);
      const applied=engine.apply(response.plan,engine.session(),'preview');
      const preview=observe(),saved=reading.validatePlan(response.plan,{reusable:false});
      engine.undo();reading.setPreview(false);
      const undone=observe();
      const config=entries=>({version:1,generation:1,entries,deletedBuiltins:[]});
      reading.setConfig(config([{module:saved,enabled:true,builtinId:null}]));
      const replay=observe();
      reading.setConfig(config([]));
      return {before,preview,undone,replay,restored:observe(),verified:applied.verified,steps:response.steps};
    }finally{engine.destroy();reading.destroy();}
  });
  assert.equal(result.verified,true);
  assert.equal(result.steps,0);
  assert.ok(Math.abs(result.before.offset)>50);
  assert.equal(result.preview.offset,0);
  assert.deepEqual([result.preview.header,result.preview.sidebar,result.preview.footer],[0,0,0]);
  assert.ok(result.preview.content.every(Boolean));
  assert.deepEqual(result.replay,result.preview);
  assert.deepEqual(result.undone,result.before);
  assert.deepEqual(result.restored,result.before);
});

test('the protocols.io shell hides site controls while its step headings and tabs still operate',async t=>{
  const browser=await chromium.launch({channel:'msedge'});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:620,height:820}});
  await page.setContent('<section id="content-section"><div><header id="site-nav">Menu</header><div><h1>Published record</h1>'+
    '<aside><button>Steps</button></aside><section><header id="step" role="button" tabindex="0">Section 1</header><div id="detail" hidden>Content</div></section>'+
    '</div></div><footer id="footer">Footer</footer></section>');
  await page.addStyleTag({path:path.join(extensionRoot,'content.css')});
  await page.evaluate(()=>{
    Object.assign(document.documentElement.dataset,{sciReaderSingleColumn:'true',sciPublisherFamily:'protocols-io'});
    document.getElementById('step').addEventListener('click',()=>document.getElementById('detail').hidden=false);
  });
  assert.equal(await page.locator('#site-nav').isVisible(),false);
  assert.equal(await page.locator('#footer').isVisible(),false);
  assert.equal(await page.getByRole('button',{name:'Steps'}).isVisible(),true);
  await page.getByRole('button',{name:'Section 1'}).click();
  assert.equal(await page.locator('#detail').isVisible(),true);
  await page.evaluate(()=>delete document.documentElement.dataset.sciReaderSingleColumn);
  assert.equal(await page.locator('#site-nav').isVisible(),true);
  assert.equal(await page.locator('#footer').isVisible(),true);
});

test('custom model layouts fill verified article columns without changing other flex items',async()=>{
  const research=require('../extension/web-filters-general/research.js');
  const schema=require('../extension/web-filters-general/schema.js');
  const target=selector=>({frame:'top',roots:[],selector});
  const reply={kind:'plan',name:'Custom width',operations:['.paper-col','.other'].map(selector=>({
    type:'style',target:target(selector),styles:{width:'100%'}}))};
  const adapter={async *generateTextStream(){yield {type:'text_delta',text:JSON.stringify(reply)};yield {type:'completed'};}};
  const url='https://journal.test/paper';
  const answer=await research.answer({question:'Use a customized journal layout',sources:[{id:'s1',url,title:'Sample',frames:[{ok:true,frameId:0,data:{sample:[]}}]}],
    unified:{mode:'display',targetSource:'s1',targets:[],scope:await schema.scope(url),layout:{regions:[{role:'body-column',selector:'.paper-col'}]}},
    createTask:async()=>({adapter,maxCharacters:70000})});
  assert.equal(answer.plan.operations[0].styles['flex-basis'],'100%');
  assert.equal(answer.plan.operations[1].styles['flex-basis'],undefined);
});

test('Springer citations retain native fragment navigation when the publisher companion is hidden', async t => {
  const browser = await chromium.launch({channel:'msedge'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('https://link.springer.com/**', route => route.fulfill({contentType:'text/html',
    body:'<main style="padding-top:150vh"><a data-test="citation-ref" href="#ref-CR1">1</a><p style="margin-top:160vh" id="ref-CR1">Reference one</p></main>' +
      '<aside class="c-reading-companion"><div id="rc-ref-CR1">Reference one</div></aside>'}));
  await page.goto('https://link.springer.com/protocol/10.1007/example');
  await page.addScriptTag({path:path.join(extensionRoot,'core/publisher-adapters.js')});
  await page.evaluate(() => {
    SciLLM.installPublisherReferenceNavigation(document);
    document.querySelector('a').addEventListener('click', e => {
      e.preventDefault();
      document.body.dataset.publisherClick = 'true';
    });
  });
  await page.getByRole('link').click();
  assert.equal(await page.locator('body').getAttribute('data-publisher-click'),'true');
  await page.evaluate(() => {
    document.documentElement.dataset.sciReaderSingleColumn = 'true';
    document.querySelector('aside').hidden = true;
    delete document.body.dataset.publisherClick;
    history.scrollRestoration = 'manual';
    addEventListener('hashchange', () => { if (!location.hash) scrollTo(0,0); });
  });
  await page.getByRole('link').press('Enter');
  await page.waitForURL(url => url.hash === '#ref-CR1');
  assert.equal(await page.locator('body').getAttribute('data-publisher-click'), null);
  assert.ok(await page.locator('#ref-CR1').evaluate(e => e.getBoundingClientRect().top < innerHeight));
  await page.goBack();
  assert.equal(new URL(page.url()).hash, '');
  await page.waitForFunction(() => {
    const box = document.querySelector('main a').getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight;
  });
});

test('Bio-protocol binds old and new inline legends to their own images and excludes instruction text', async t => {
  const browser = await chromium.launch({channel:'msedge'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('https://bio-protocol.org/**', route => route.fulfill({contentType:'text/html',body:
    '<article><div class="protocol_body"><p><img src="/g1.png" loading="lazy"><br><b>Figure 1. First measurement.</b> (A) First view. (B) Second view.</p>' +
    '<ol><li>See Figure 1.<br><img src="/g2.jpg" loading="lazy"><br><strong>Figure 2. Archived image.</strong> More <em>caption</em> text.' +
    '<br><br><ol><li>Unrelated step <img src="/button.png"></li></ol></li></ol><p><strong>Figure 3. Only a reference.</strong></p></div>' +
    '<aside><img src="/other.jpg"><b>Figure 4. Advertisement.</b></aside></article>'}));
  await page.goto('https://bio-protocol.org/en/bpdetail?id=111&type=0');
  for (const name of ['article-structure','article-extractor','figure-extractor'])
    await page.addScriptTag({path:path.join(extensionRoot,'core',name+'.js')});
  const result = await page.evaluate(() => {
    const figures = SciLLM.extractArticleFigures(document,[]);
    return {figures:figures.map(f => [f.figureLabel, f.panelHints, f.imageElements.map(x => x.getAttribute('src')), f.caption]),
      stale:SciLLM.figureInventoryNeedsRefresh(figures)};
  });
  assert.deepEqual(result.figures, [
    ['Figure 1',['A','B'],['/g1.png'],'Figure 1. First measurement. (A) First view. (B) Second view.'],
    ['Figure 2',[],['/g2.jpg'],'Figure 2. Archived image. More caption text.']
  ]);
  assert.equal(result.stale,false);
});

test('protocols.io retains the high resolution step image while keeping distinct neighboring artwork', async t => {
  const browser = await chromium.launch({channel: 'msedge'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  const html = '<article><figure><span><button><picture><img loading="lazy" src="/original.jpg" alt="Figure 1. Map"></picture></button>' +
    '<picture><img loading="lazy" src="/blur.jpg" alt="Figure 1. Map"></picture></span>' +
    '<picture><img loading="lazy" src="/detail.jpg" alt="Detail"></picture><figcaption id="step-legend-1">Figure 1. Map and detail.</figcaption></figure></article>';
  await page.route('https://www.protocols.io/**', route => route.fulfill({contentType: 'text/html', body: html}));
  await page.goto('https://www.protocols.io/view/example/v3');
  for (const name of ['article-structure','article-extractor','figure-extractor'])
    await page.addScriptTag({path: path.join(extensionRoot, 'core', name+'.js')});
  const images = await page.evaluate(() => SciLLM.extractArticleFigures(document,[])[0].imageElements.map(i => i.getAttribute('src')));
  assert.deepEqual(images, ['/original.jpg','/detail.jpg']);
});

test('a photo grid requires full gutters and consecutive labels before proposing reviewable Panel crops', () => {
  const worker = vm.createContext({importScripts() {}, self:{}});
  vm.runInContext(fs.readFileSync(path.join(extensionRoot,'core/web-panel-worker.js'),'utf8'),worker);
  const w = 130, h = 40;
  const model = {w,h,tileTone: new Uint8Array(w*h).fill(110), tileInk: new Uint8Array(w*h).fill(1)};
  function paintColumn(x, height = h) {
    for (let y = 0; y < height; y++) {
      model.tileTone[y*w+x] = 255;
      model.tileInk[y*w+x] = 0;
    }
  }
  const detect = (labels = ['A','B','C']) => Array.from(worker.captionPhotoGrid(model,labels));
  assert.deepEqual(detect(), []);
  for (let x = 40; x < 45; x++) paintColumn(x);
  for (let x = 85; x < 90; x++) paintColumn(x,h-4);
  assert.deepEqual(detect(), []);
  for (let x = 85; x < 90; x++) paintColumn(x);
  const panels = detect();
  assert.deepEqual(panels.map(p => [p.label, Math.round(p.rect.x*w), Math.round(p.rect.width*w), p.needsReview]),
    [['A',0,40,true],['B',45,40,true],['C',90,40,true]]);
  assert.deepEqual(detect(['A','B']), []);
  assert.deepEqual(detect(['A','C','D']), []);
  for (let x = 0; x < 38; x++) paintColumn(x);
  assert.deepEqual(detect(), []);
});

test('SpringerProtocols requires a matching chapter DOI, figure number, image and description', async t => {
  const browser = await chromium.launch({channel: 'msedge'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  const chapter = '/protocol/10.1007/demo_24';
  const image = 'https://media.springernature.com/lw685/image/chp%3A10.1007%2Fdemo_24/MediaObjects/1_Fig1_HTML.png';
  await page.route('https://link.springer.com/**', route => route.fulfill({contentType:'text/html', body:
    '<main><figure><figcaption><b id="Fig1">Fig. 1</b></figcaption><a href="'+chapter+'/figures/1">'+
    '<img src="'+image+'" alt="Figure 1" aria-describedby="Fig1" loading="lazy"></a>'+
    '<div id="figure-1-desc" class="c-article-section__figure-description"><p>Comparison of two views.</p></div></figure></main>'}));
  await page.goto('https://link.springer.com'+chapter);
  await page.addScriptTag({path: path.join(extensionRoot,'core/article-extractor.js')});
  const source = () => page.evaluate(() => SciLLM.articleCaptionSource(document.querySelector('figcaption'))?.text || null);
  assert.equal(await source(), 'Fig. 1 Comparison of two views.');
  for (const candidate of [image.replace('demo_24','other_24'), image.replace('Fig1_','Fig2_'), image.replace('chp%3A','art%3A')]) {
    await page.locator('img').evaluate((img,url) => img.src = url,candidate);
    assert.equal(await source(), null);
  }
});

test('a protocol CDN binary response delivers only a recognized, bounded raster', async () => {
  const page = 'https://www.protocols.io/view/sample/v1';
  const image = 'https://content.protocols.io/files/sample.jpg';
  const {functionSource} = require('./helpers/r28-full07-source.js');
  const context = vm.createContext({URL, Response, Uint8Array,
    resourceAuthority: () => ({sameOrigin: false}),
    exportResourceDeadline: () => ({close() {}, abort() {}}),
    bytesToBase64: bytes => Buffer.from(bytes).toString('base64')
  });
  vm.runInContext(fs.readFileSync(path.join(extensionRoot,'core/figure-raster-type.js'),'utf8'),context);
  context.SciLLM.readBoundedBytes = require('../extension/core/pdf-workspace.js').readBoundedBytes;
  vm.runInContext(functionSource(fs.readFileSync(path.join(extensionRoot,'background.js'),'utf8'),'fetchExportImageResourceUncached'),context);
  const read = async bytes => {
    context.fetch = async () => new Response(bytes, {headers:{'Content-Type':'binary/octet-stream'}});
    return context.fetchExportImageResourceUncached({url:image, resourceOwnerUrl: page, documentUrl:page});
  };
  const resource = await read(fs.readFileSync(path.join(extensionRoot, 'icons/icon16.png')));
  assert.equal(resource.contentType, 'image/png');
  await assert.rejects(read(Buffer.from('not a raster')), {code:'EXPORT_IMAGE_NOT_IMAGE'});
});
