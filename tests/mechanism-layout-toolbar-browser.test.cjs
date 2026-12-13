'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { projectFile } = require('../scripts/project-paths.cjs');

function scatteredGraph(workspace) {
  const positions = [[570, 380], [125, 150], [350, 610], [785, 70]];
  const nodes = positions.map(([x, y], i) => ({
    id: String(i), label: `节点 ${i}`, x, y, width: 128, height: 54, layoutPinned: i === 1
  }));
  const edges = nodes.slice(1).map((to, i) => {
    const from = nodes[i];
    const sourcePort = { side: 'left', offset: 0.85 }, targetPort = { side: 'right', offset: 0.15 };
    const start = { x: from.x, y: from.y + from.height * sourcePort.offset };
    const end = { x: to.x + to.width, y: to.y + to.height * targetPort.offset };
    const outerY = 900 + i * 30;
    return {
      id: `link-${i}`, from: from.id, to: to.id, polarity: 'positive', name: '反馈',
      sourcePort, targetPort,
      routing: { sourcePort, targetPort, points: [
        start, { x: start.x - 30, y: start.y }, { x: start.x - 30, y: outerY },
        { x: end.x + 30, y: outerY }, { x: end.x + 30, y: end.y }, end
      ] }
    };
  });
  return { workspace, title: '信号反馈', nodes, edges, bindings: [], sources: [], documents: [{ id: 'article', title: '测试文献' }],
    figureDirectory: [], materialTiles: [], nodeMaterials: [] };
}

// Run the shipped HTML, toolbar and routing code. Only the surrounding document store is substituted.
async function openBoard(page, workspace) {
  await page.addInitScript(graph => {
    const read = () => JSON.parse(sessionStorage.getItem('document')) || { graph, revision: 11 };
    window.layoutHost = {
      read,
      write(next, revision) {
        if (revision !== read().revision) throw Error('Stale revision');
        const record = { graph: next, revision: revision + 1 };
        sessionStorage.setItem('document', JSON.stringify(record));
        return record;
      },
      search: () => ({ items: [], pages: 1, total: 0 }),
      subscribe(listener) { window.refreshBoard = listener; }
    };
  }, scatteredGraph(workspace));
  await page.route('https://layout.test/**', route => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (name === 'workbench/mechanism/host.js')
      return route.fulfill({ contentType: 'text/javascript', body: 'window.BrevessStudioHost = { open: () => window.layoutHost };' });
    return route.fulfill({ path: projectFile(name) });
  });
  await page.goto(`https://layout.test/workbench/mechanism/${workspace}.html`);
  await page.locator('#board-svg g.node, #host-warning:not([hidden])').first().waitFor();
  assert.equal(await page.locator('#host-warning').isVisible(), false, await page.locator('#host-warning').textContent());
}

const transforms = page => page.locator('g.node').evaluateAll(nodes => nodes.map(n => n.getAttribute('transform')));
const paths = page => page.locator('g.edge .edge-line').evaluateAll(lines => lines.map(e => e.getAttribute('d')));

test('hypothesis material groups follow figure numbers; properties collapse without losing open panels', async t => {
  const browser = await chromium.launch({channel:'msedge'});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:1160,height:795}});
  await openBoard(page,'hypothesis');
  await page.evaluate(()=>{
    const doc={id:'test-paper',title:'Test'};
    const host=window.layoutHost;
    host.search=()=>({total:1,pages:1,items:[{doc,key:'paper',local:true,versions:[]}]});
    host.materials=()=>({doc,items:['Fig 1','Extended Data Figure 9','Extended Data Figure 10',
      'Fig 2','Extended Data Figure 8','Fig S10','Fig 10','Fig S2','Supplementary Figure 3'].flatMap((locator,i)=>{
      const fig={id:'f'+i,figureId:'f'+i,kind:'figure',locator,docId:doc.id,title:locator,hints:[],observations:[],panelIds:[]};
      return [fig,{...fig,id:'p'+i,kind:'panel',locator:locator+'A',panelIds:['A']}];
    })});
  });
  await page.locator('[data-refresh]').click();
  await page.locator('.paper-open').click();
  const figures=page.locator('.paper-figure');
  assert.deepEqual(await figures.locator(':scope > summary .paper-label b').allInnerTexts(),
    ['Fig 1','Fig 2','Fig 10','Extended Data Figure 8','Extended Data Figure 9','Extended Data Figure 10',
      'Fig S2','Supplementary Figure 3','Fig S10']);
  assert.equal(await figures.locator('.paper-material').count(),0);
  await figures.nth(1).locator('summary').click();
  assert.equal(await figures.nth(1).locator('.paper-material').getAttribute('data-source'),'p3');
  const toggle=page.locator('[data-cmd=toggle-properties]');
  const before=await page.locator('#library').boundingBox();
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'),'false');
  assert.equal(await page.locator('#properties').isVisible(),false);
  assert.ok((await page.locator('#library').boundingBox()).height>before.height+50);
  await toggle.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'),'true');
  assert.equal(await figures.nth(1).locator('.paper-material').isVisible(),true);
});

test('a late save unlocks the original revision once while browsing and zoom stay available',async t=>{
  const browser=await chromium.launch({channel:'msedge'});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1160,height:795}});
  await openBoard(page,'hypothesis');
  await page.evaluate(()=>{
    const original=window.BrevessMechanismSaveDeadline, write=window.layoutHost.write;
    window.BrevessMechanismSaveDeadline=fn=>original(fn,120);
    window.calls=0;
    window.layoutHost.write=(...args)=>new Promise(resolve=>{
      window.calls++;
      window.finishSave=()=>resolve(write(...args));
    });
  });
  await page.locator('g.node').first().click();
  await page.locator('[data-cmd=pin-node]').click();
  assert.equal(await page.locator('#workbench').evaluate(node=>node.inert),false);
  await page.locator('[data-cmd=toggle-properties]').click();
  const zoom=await page.locator('#zoom-label').textContent();
  await page.locator('[data-cmd=zoom-in]').click();
  assert.notEqual(await page.locator('#zoom-label').textContent(),zoom);
  await page.locator('#host-warning').waitFor({timeout:2500});
  assert.equal(await page.locator('#save-status').textContent(),'修改未确认');
  await page.evaluate(()=>window.finishSave());
  await page.locator('#host-warning').waitFor({state:'hidden',timeout:2500});
  assert.equal(await page.locator('#save-status').textContent(),'已与工作区同步');
  assert.deepEqual(await page.evaluate(()=>[window.calls,window.layoutHost.read().revision]),[1,12]);
  assert.equal(await page.locator('#properties').isVisible(),false);
});

test('both mechanism toolbars apply one layout per click using the current workspace revision', async t => {
  const browser = await chromium.launch({ channel: 'msedge' });
  t.after(() => browser.close());
  for (const workspace of ['hypothesis', 'figure']) {
    await t.test(workspace, async t => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      t.after(() => page.close());
      await openBoard(page, workspace);
      const before = await transforms(page), oldRoutes = await paths(page);
      assert.equal(before.length, 4);
      const buttons = page.getByRole('group', { name: '排布操作' });
      await buttons.getByRole('button', { name: '自动布线' }).click();
      await page.waitForFunction(() => window.layoutHost.read().revision === 12);
      assert.deepEqual(await transforms(page), before);
      assert.notDeepEqual(await paths(page), oldRoutes);
      await buttons.getByRole('button', { name: '自动排布' }).click();
      await page.waitForFunction(() => window.layoutHost.read().revision === 13);
      const arranged = await transforms(page), routes = await paths(page);
      assert.equal(arranged[1], before[1], 'the pinned node must keep its coordinates');
      assert.notDeepEqual(arranged, before, 'the toolbar must move free nodes');
      assert.match(await page.locator('#toast').textContent(), /自动排布完成/);
      await page.reload();
      await page.locator('g.node').first().waitFor();
      assert.deepEqual(await transforms(page), arranged);
      assert.deepEqual(await paths(page), routes);

      // A newer document can arrive while the solver yields between candidate layouts.
      await page.evaluate(async () => {
        document.querySelector('[data-cmd=arrange]').click();
        const current = window.layoutHost.read();
        current.graph.nodes[0].x += 73;
        window.layoutHost.write(current.graph, current.revision);
        await window.refreshBoard();
      });
      await page.waitForFunction(() => document.querySelector('[data-cmd=arrange]').getAttribute('aria-busy') === 'false');
      assert.equal(await page.evaluate(() => window.layoutHost.read().revision), 14);
      assert.equal(await page.locator('#host-warning').isVisible(), false);
      assert.notDeepEqual(await transforms(page), arranged);
    });
  }
});

test('the article canvas and evidence matrix reclaim space when the inspector is closed', async t => {
  const browser = await chromium.launch({ channel: 'msedge' });
  t.after(() => browser.close());
  for (const width of [935, 650, 390]) {
    await t.test(`editor width ${width}px`, async t => {
      const page = await browser.newPage({ viewport: { width, height: 775 } });
      t.after(() => page.close());
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await openBoard(page, 'figure');
      const canvas = page.locator('#canvas-shell'), matrix = page.locator('#figure-table');
      assert.equal(await page.locator('#directory, #library, #source-catalog').count(), 0);
      assert.equal(await page.locator('#right').isVisible(), false);
      assert.ok((await canvas.boundingBox()).height > 250);
      assert.ok((await canvas.boundingBox()).width >= width - 2);
      assert.ok((await matrix.boundingBox()).width >= width - 2);
      const first = page.locator('g.node').first();
      await first.focus();
      await first.press('Enter');
      assert.ok(await page.locator('#right').isVisible());
      assert.ok(await page.locator('#right [data-cmd="add-material"]').isVisible());
      assert.ok((await matrix.boundingBox()).width >= width - 2);
      await page.getByRole('button', { name: '收起属性' }).click();
      assert.ok((await canvas.boundingBox()).height > 250);
      assert.ok((await canvas.boundingBox()).width >= width - 2);
      const grip = page.locator('#matrix-split');
      const initial = await matrix.boundingBox();
      await grip.focus();
      await grip.press('ArrowUp');
      assert.ok((await matrix.boundingBox()).height >= initial.height + 20);
      const before = await canvas.boundingBox();
      await matrix.locator('summary').click();
      assert.ok((await canvas.boundingBox()).height > before.height + 40);
      await grip.waitFor({ state: 'hidden' });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
    });
  }
});
