'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { projectFile } = require('../scripts/project-paths.cjs');

test('the Cell action bar leaves the article reachable after responsive reflow', async t => {
  const browser = await chromium.launch({ channel: 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`
    <style>
      [data-core-wrapper] { display: grid; height: 3000px; }
      [data-core-nav] { height: 60px; position: sticky; bottom: 0; background: #eee; }
      @media (max-width: 1100px) {
        [data-core-wrapper] { display: flex; flex-direction: column; }
        [data-core-nav] { order: 1; }
      }
    </style>
    <article><div data-core-wrapper="content">
      <div data-core-nav="header"><div class="core-nav-wrapper" role="navigation" aria-label="Article navigation">
        <button>Download PDF</button>
      </div></div>
      <div><div class="core-content-inner"><p>Summary</p></div></div>
    </div></article>`);
  await page.addStyleTag({ path: projectFile('content.css') });
  const nav = page.locator('[data-core-nav]');
  const pdf = page.getByRole('button', { name: 'Download PDF' });
  for (const width of [1074, 760, 1440, 1074]) {
    await page.setViewportSize({ width, height: 800 });
    for (const active of [false, true]) {
      await page.evaluate(enabled => {
        document.documentElement.dataset.sciReaderSingleColumn = String(enabled);
        document.documentElement.dataset.sciPublisherFamily = 'elsevier';
      }, active);
      assert.equal((await nav.boundingBox()).height, 60);
      if (active) {
        assert.equal(await page.getByRole('navigation', { name: 'Article navigation' }).count(), 0);
      } else {
        await pdf.click({ trial: true });
      }
      await page.locator('p').click({ trial: true });
    }
  }
});

test('only the active image with a pressed lens button admits magnification', async t => {
  const browser = await chromium.launch({ channel: 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<figure><img width="300" height="180" alt="Figure 1" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22300%22 height=%22180%22/%3E"></figure>');
  await page.addScriptTag({path:projectFile('core/figure-magnifier.js')});
  await page.evaluate(() => {
    let enabled=false;
    window.tools=SciLLM.createFigureQuickControls({isActive:()=>true,
      isMagnifierEnabled:()=>enabled,onToggleMagnifier:()=>{enabled=!enabled;}});
  });
  await page.locator('img').hover();
  const lens=page.getByRole('button',{name:'切换此图放大镜'});
  await lens.waitFor({timeout:3000});
  const admitted=()=>page.evaluate(()=>tools.magnifies(document.querySelector('img')));
  assert.equal(await admitted(),false);
  await lens.click();
  assert.equal(await admitted(),true);
  await lens.evaluate(button=>button.setAttribute('aria-pressed','false'));
  assert.equal(await admitted(),false);
  await lens.click();
  assert.equal(await admitted(),false);
});

test('the HR button shows a contained spinner and restores its label after every outcome', async t => {
  const browser = await chromium.launch({ channel: 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<figure><img width="300" height="180" alt="Figure 1" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22300%22 height=%22180%22/%3E"></figure>');
  await page.addScriptTag({ path: projectFile('core/figure-magnifier.js') });
  await page.evaluate(async () => {
    await document.querySelector('img').decode();
    SciLLM.createFigureQuickControls({
      isActive: () => true,
      onHighResolution: () => new Promise((resolve, reject) => {
        window.finishRequest = result => result === 'error' ? reject(Error('test')) : resolve(result);
      })
    });
  });
  const hr = page.getByRole('button', { name: '启用正文高清图' });
  for (const outcome of [false, 'error', true]) {
    await page.locator('img').hover();
    const idle = await hr.boundingBox();
    await hr.click();
    assert.equal(await hr.isDisabled(), true);
    assert.equal(await hr.getAttribute('aria-busy'), 'true');
    assert.equal(await hr.getByText('HR').isVisible(), false);
    assert.deepEqual(await hr.boundingBox(), idle);
    await page.evaluate(() => {
      document.dispatchEvent(new Event('scroll'));
      window.dispatchEvent(new Event('blur'));
    });
    assert.deepEqual(await hr.boundingBox(), idle);
    await page.locator('img').hover();
    const ring = await hr.evaluate(button => {
      const s = getComputedStyle(button, '::before');
      return [s.width, s.height, s.borderRadius, s.animationIterationCount, getComputedStyle(button).overflow];
    });
    assert.deepEqual(ring, ['18px', '18px', '50%', 'infinite', 'hidden']);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await hr.evaluate(button => getComputedStyle(button, '::before').animationName), 'none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(result => window.finishRequest(result), outcome);
    await hr.getByText('HR').waitFor();
    assert.equal(await hr.isEnabled(), true);
    assert.equal(await hr.getAttribute('aria-busy'), 'false');
    const status = await page.locator('[data-brevess-figure-tools] output').textContent();
    if (outcome === true) assert.equal(status, '');
    else assert.match(status, outcome === 'error' ? /重试/ : /保留原图/);
  }
});

test('a fixed-width page and a wide table fit after resize and restore when the reader closes', async t => {
  const browser = await chromium.launch({ channel: 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1024, height: 700 } });
  await page.setContent(`<style>body {margin:0} header {width:960px} .scroll {overflow:auto} table {min-width:860px}</style>
    <header>Site toolbar</header><main><article><p>Reading text</p><div class="scroll">
    <table><tr><td>First column</td><td>Last column</td></tr></table></div></article></main>`);
  await page.addStyleTag({ path: projectFile('content.css') });
  await page.addScriptTag({ path: projectFile('core/reader-width-fit.js') });
  await page.evaluate(() => {
    window.fitter = SciLLM.createReaderWidthFit(document);
    window.fitter.setActive(true);
  });
  for (const width of [520, 760, 1024, 460]) {
    await page.setViewportSize({ width, height: 700 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1 &&
      document.querySelector('td:last-child').getBoundingClientRect().right <= innerWidth + 1 &&
      document.querySelector('header').getBoundingClientRect().width >= Math.min(960, innerWidth) - 2);
    assert.equal(await page.locator('p').evaluate(p => getComputedStyle(p).fontSize), '16px');
  }
  await page.evaluate(() => window.fitter.setActive(false));
  assert.equal(Math.round((await page.locator('header').boundingBox()).width), 960);
  assert.equal(Math.round((await page.locator('table').boundingBox()).width), 860);
  assert.equal(await page.locator('[data-brevess-width-fit],[data-brevess-fit-viewport]').count(), 0);
  await page.evaluate(() => {
    document.body.style.display = 'flex';
    document.querySelector('main').style.cssText = 'min-width:580px;flex:none';
    document.querySelector('header').style.flex = 'none';
    window.fitter.setActive(true);
  });
  await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1 &&
    document.querySelector('main').getBoundingClientRect().right <= innerWidth + 1);

});

test('article sidebar wrappers, supplemental figures and article action menus stay reachable', async t => {
  const browser = await chromium.launch({ channel: 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<html data-sci-reader-single-column="true" data-sci-publisher-family="springer-nature">
    <main><div class="with-sidebar" id="sidebar"><article><h1>Paper</h1><p>Results</p>
    <aside aria-label="Article contents"><figure><figcaption>Data</figcaption></figure></aside>
    </article></div><nav aria-label="Article actions"><button>Download</button></nav></main></html>`);
  await page.addStyleTag({ path: projectFile('content.css') });
  await page.getByText('Results').click({ trial: true });
  await page.getByText('Data').click({ trial: true });
  await page.getByRole('button', { name: 'Download' }).click({ trial: true });
});
