'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const { projectFile } = require('../scripts/project-paths.cjs');

test('the PDF toolbar follows the pinched viewport and can be revealed again after Escape', async t => {
  const browser = await chromium.launch({ channel: 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1000, height: 680 }, reducedMotion: 'reduce' });
  // Exercise the shipped controls independently of PDF indexing and external assets.
  const html = fs.readFileSync(projectFile('pdf-reader.html'), 'utf8')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>|<link\b[^>]*>/gi, '');
  await page.setContent(html);
  for (const sheet of ['pdf-reader.css', 'pdf-reader-chrome.css']) await page.addStyleTag({ path: projectFile(sheet) });
  await page.addScriptTag({ path: projectFile('pdf-reader-ui.js') });
  const session = await page.context().newCDPSession(page);
  await session.send('Input.synthesizePinchGesture', { x: 360, y: 360, scaleFactor: 2,
    relativeSpeed: 800, gestureSourceType: 'touch' });
  await page.waitForFunction(() => visualViewport.scale > 1.5 && visualViewport.offsetTop > 30);

  async function checkEdge() {
    const geometry = await page.evaluate(() => {
      const v = visualViewport, r = document.querySelector('#pdfReaderToolbarReveal').getBoundingClientRect();
      return { deltaX: r.left - v.offsetLeft, deltaY: r.top - v.offsetTop,
        deltaWidth: r.width - v.width, physicalHeight: r.height * v.scale };
    });
    assert.ok(Math.abs(geometry.deltaX) < 1 && Math.abs(geometry.deltaY) < 1);
    assert.ok(Math.abs(geometry.deltaWidth) < 1 && Math.abs(geometry.physicalHeight - 14) < 1);
  }
  await checkEdge();
  const visible = page.locator('body[data-pdf-toolbar-visible]');
  await page.mouse.move(70, 3);
  await visible.waitFor();
  await page.keyboard.press('Escape');
  await visible.waitFor({ state: 'detached' });
  await page.mouse.move(72, 3);
  await visible.waitFor();
  await page.mouse.move(80, 200);
  await visible.waitFor({ state: 'detached' });
  await session.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  await page.waitForFunction(() => visualViewport.scale === 1 &&
    document.querySelector('#pdfReaderToolbarReveal').getBoundingClientRect().top === 0);
  await checkEdge();
});
