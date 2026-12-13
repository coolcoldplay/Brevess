'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');

test('authored highlights show literal, current notes and support scrolling on a narrow page', async t => {
  const browser = await chromium.launch({channel:'msedge',args:['--disable-background-networking']});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:330,height:360}});
  page.setDefaultTimeout(5000);
  await page.setContent('<mark tabindex="0" id="mark" style="position:fixed;bottom:14px;right:9px">My highlight</mark>');
  const content = fs.readFileSync(require.resolve('../extension/content.js'),'utf8');
  const from = content.indexOf('    bindAnnotationTooltip(');
  const to = content.indexOf('    // 获取匹配计数',from);
  assert.ok(from > 0 && to > from);
  await page.addScriptTag({content:
    'const SciLLM={}, readerInterfaceText=s=>s; const highlighter=new class {' + content.slice(from,to) + '};'});
  // Observe the closed shadow tree from the test only, never publish it in the document.
  await page.evaluate(() => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function(opts) {
      window.cardRoot = attach.call(this,opts);
      return window.cardRoot;
    };
    window.record = {categoryId:'cat',categorySnapshot:{name:'已知背景'},note:'第一行\n<b>原文</b>'};
    highlighter.bindAnnotationTooltip(document.querySelector('#mark'), () => window.record);
  });
  const mark = page.locator('#mark'), tip = page.locator('[role=tooltip]');
  await mark.hover();
  await tip.waitFor();
  assert.equal(await page.evaluate(() => cardRoot.querySelector('div').lastChild.textContent),'第一行\n<b>原文</b>');
  assert.equal(await page.evaluate(() => cardRoot.querySelector('b')===null),true);
  assert.equal(await tip.evaluate(node => !node.shadowRoot && !document.body.innerHTML.includes('第一行')),true);
  await page.mouse.move(1,1);
  await tip.waitFor({state:'detached'});
  await page.evaluate(() => { record = {categoryId:null, note:'修改后的长备注'.repeat(180)}; });
  await mark.hover();
  await tip.waitFor();
  const box = await tip.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 330 && box.y >= 0 && box.y + box.height < (await mark.boundingBox()).y);
  assert.equal(await page.evaluate(() => cardRoot.textContent === '备注'+record.note),true);
  await page.mouse.move(box.x+box.width/2,box.y+20);
  await page.mouse.wheel(0,125);
  await page.waitForFunction(() => cardRoot.firstChild.scrollTop > 0);
  await page.mouse.move(1,1);
  await tip.waitFor({state:'detached'});
  await page.evaluate(() => { record.note=''; });
  await mark.hover();
  assert.equal(await tip.count(),0);
});

test('selection reader keeps translation and inline notes usable when resized and on narrow screens', async t => {
  const browser = await chromium.launch({channel:'msedge',args:['--disable-background-networking']});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1120,height:860}});
  await page.setContent(`<div id="sci-manual-toolbar" class="sci-selection-surface" style="left:8px;top:8px">
    <div class="sci-selection-top"><div class="sci-selection-context"></div></div>
    <div class="sci-selection-body"><div class="sci-selection-content">
      <section class="sci-selection-pane" id="sci-selection-pane-note">
        <div class="sci-selection-note-editor"><iframe title="note" style="display:block;width:100%;height:var(--sci-editor-height,115px);border:0"></iframe></div>
      </section>
      <section class="sci-selection-pane" id="sci-selection-pane-translation" hidden>
        <div class="sci-selection-translation-result">${'长译文布局测试'.repeat(150)}</div>
      </section>
    </div><div class="sci-selection-rail"><button></button><button></button><button></button></div></div>
  </div>`);
  await page.addStyleTag({path:require.resolve('../extension/content.css')});
  const bar=page.locator('#sci-manual-toolbar'), field=page.locator('iframe');
  const pane=page.locator('#sci-selection-pane-note'), translated=page.locator('.sci-selection-translation-result');
  const size=await bar.boundingBox(), editor=await field.boundingBox();
  assert.ok(editor.width*editor.height > size.width*size.height*.64);
  await bar.evaluate(el=>{el.dataset.resized='true';el.style.height='420px';});
  assert.ok((await field.boundingBox()).height>editor.height+120);
  await bar.evaluate(el=>{delete el.dataset.resized;el.style.height='';});
  await pane.evaluate(el=>{el.hidden=true;el.nextElementSibling.hidden=false;});
  assert.ok((await translated.boundingBox()).height>=320);
  await page.setViewportSize({width:320,height:440});
  assert.ok(await bar.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.getBoundingClientRect().right<=window.innerWidth));
  await pane.evaluate(el=>{el.hidden=false;el.nextElementSibling.hidden=true;});
  assert.ok((await field.boundingBox()).width>230);
  const client=fs.readFileSync(require.resolve('../extension/core/private-editor-client.js'),'utf8');
  const broker=fs.readFileSync(require.resolve('../extension/core/private-editor-broker.js'),'utf8');
  assert.doesNotMatch(client+broker,/在扩展窗口编辑|windows\.create|popupRequested/);
});
