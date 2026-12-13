'use strict';

// Synthetic chat pages only. Intercept all requests before navigating to a
// provider-shaped URL to exercise the same routing as the content script.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const source = path.join(process.env.EXT || path.join(__dirname, '../extension'), 'core/web-reading-page.js');

let browser;
test.before(async () => { browser = await chromium.launch({channel: 'chromium'}); });
test.after(async () => { await browser?.close(); });

async function fixture(t, host, html) {
  const page = await browser.newPage({serviceWorkers: 'block'});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  const url = 'https://' + host;
  await page.route('**/*', route => route.request().url() === url
    ? route.fulfill({contentType:'text/html; charset=utf-8', body:'<!doctype html><title>Fixture</title><main>'+html+'</main>'})
    : route.abort());
  await page.goto(url);
  assert.equal(page.url(), url);
  assert.equal(await page.title(), 'Fixture');
  assert(await page.locator('main').isVisible());
  await page.evaluate(() => {
    const id = 'fixture';
    window.chrome.runtime = {
      id, getURL: path => 'chrome-extension://fixture/' + path,
      onMessage: {addListener() {}},
      onConnect: {addListener(handler) { window.connect = handler; }},
      async sendMessage() {}
    };
    window.received = [];
    window.openOutline = () => window.connect({
      name:'brevess-live-outline', sender:{id, url:chrome.runtime.getURL('popup.html')},
      onDisconnect:{addListener() {}},
      onMessage:{addListener(cb) { window.request = cb; }},
      postMessage(m) { received.push(m); }
    });
  });
  await page.addScriptTag({path: source});
  await page.evaluate(() => openOutline());
  return page;
}

const read = page => page.evaluate(() => BrevessWebReadingPage.read());
const live = page => page.evaluate(() => received.filter(m => m.outline).at(-1).outline);
const locate = async (page, row) => (await page.evaluate(r => BrevessWebReadingPage.locate(r), row)).found;

test('ChatGPT • mixed markup, repeated questions and stable targets', async t => {
  const page = await fixture(t, 'chatgpt.com/c/fixture', `
    <nav data-role="user">History</nav>
    <section data-turn="user" data-turn-key="t1">
      <div data-chatgpt-search-unit-key="q1:user" data-chatgpt-search-message-ids="q1">
        <div data-message-author-role="user" data-message-id="q1"><div class="whitespace-pre-wrap">相同的提问</div></div>
        <button>编辑</button>
      </div>
    </section>
    <div data-chatgpt-search-unit-key="a1:assistant" data-chatgpt-search-message-ids="a1">
      <div data-message-author-role="assistant" data-message-id="a1">
        <div data-testid="reasoning"><h2>思维</h2></div>
        <div class="markdown"><h2>甲</h2><p>第一段</p></div>
        <div class="markdown"><h2>乙</h2><p>第二段</p><h3>子标题</h3></div>
      </div>
    </div>
    <section data-turn="user" id="q2">相同的提问</section>
    <div data-message-role="assistant" id="a2"><p>一句话</p><p>第二行</p><div role="toolbar">收藏</div></div>
    <div data-message-author-role="user" data-message-id="q3" hidden>不可见</div>
    <form><div data-role="user">输入框</div></form>`);
  const s = await read(page), r = s.outline;
  assert.deepEqual(r.map(m => m.title), ['相同的提问','回答（AI生成）','甲','乙','子标题','相同的提问','回答（AI生成）']);
  assert.deepEqual((await live(page)).map(m => m.id), r.map(m => m.id));
  assert.equal(r[0].id, 'message:q1');
  assert.notEqual(r[0].id, r[5].id);
  assert.equal(r[1].parentId, r[0].id);
  assert.equal(r[2].parentId, r[1].id);
  assert.equal(r[4].parentId, r[3].id);
  assert.equal(r[6].parentId, r[5].id);
  assert.equal(r[6].text, '一句话\n第二行');
  assert(!r[1].text.includes('思维'));
  assert.equal(await page.evaluate(() => BrevessWebReadingPage.manualSourceRoots().length), 4);
  for (const row of r) assert.equal(await locate(page,row), true, row.title);
  await page.locator('#q2').evaluate(n => { n.textContent = '已修改'; });
  assert.equal(await locate(page,r[5]), false);
  assert.equal(await locate(page,r[0]), true);
});

test('Claude • standalone bold headings, split answers, controls and quoted content', async t => {
  const page = await fixture(t, 'claude.ai/chat/fixture', `
    <div data-testid="user-message">研究设计</div>
    <article data-testid="assistant-message" data-is-streaming="false">
      <div data-testid="thinking-block"><h2>内部过程</h2></div>
      <div class="font-claude-response"><div class="standard-markdown">
        <p><strong>研究背景</strong></p><p><strong>限制</strong> 正文</p>
        <blockquote><h2>引文</h2></blockquote><pre><strong>代码</strong></pre>
        <ul><li><p><b>列表</b></p></li></ul><p><strong>一句完整的话。</strong></p>
      </div></div>
      <div class="standard-markdown"><p><b>统计分析</b></p><p>方法</p></div>
      <div data-testid="message-actions"><h2>反馈</h2></div>
    </article>`);
  const rows = await live(page);
  assert.deepEqual(rows.map(m => m.title), ['研究设计','回答（AI生成）','研究背景','统计分析']);
  assert(!/内部过程|反馈/.test(rows[1].text));
  assert.equal(rows[2].parentId, rows[1].id);
  assert.equal(rows[3].parentId, rows[1].id);
  const s = await read(page);
  assert.deepEqual(s.outline.map(m => m.id), rows.map(m => m.id));
  assert(s.blocks.some(b => b.text === '限制 正文'));
  assert(await locate(page,s.outline[2]));
});

test('Gemini • visible prompt lines match the locate guard and remain editable', async t => {
  const page = await fixture(t, 'gemini.google.com/app/fixture', `
    <user-query><div class="query-text">
      <h2>你说：重复文本</h2>
      <div class="query-text-line" aria-hidden="true"><span>你说：</span>怎么做</div>
      <div class="query-text-line" aria-hidden="true">进一步验证？</div>
    </div></user-query>
    <model-response>
      <model-thoughts><message-content><h2>过程</h2></message-content></model-thoughts>
      <message-content><div class="markdown-main-panel"><h2>做法</h2></div></message-content>
    </model-response>
    <user-query><div class="query-text"><div class="query-text-line">You said this before</div></div></user-query>`);
  const s = await read(page);
  assert.deepEqual(s.outline.filter(r=>r.level<=2).map(m=>m.title), ['怎么做 进一步验证？','回答（AI生成）','You said this before']);
  assert.equal((await live(page)).filter(m => m.role==='assistant' && m.level>2).map(m=>m.title).join(), '做法');
  assert(await locate(page,s.outline[0]));
  await page.locator('.query-text-line').nth(1).evaluate(n => { n.textContent='内容已变'; });
  assert.equal(await locate(page,s.outline[0]), false);
  assert.equal((await read(page)).outline[0].title, '怎么做 内容已变');
  await page.waitForFunction(()=>received.some(m=>m.outline?.[0]?.title==='怎么做 内容已变'),null,{timeout:2500});
});

test('DeepSeek • separate thought anchors from live headings and retain the final answer', async t => {
  const page = await fixture(t, 'chat.deepseek.com/a/chat/s/fixture', `
    <div class="ds-virtual-list-visible-items">
      <div data-virtual-list-item-key="q"><div class="ds-message new-hash"><div class="ds-collapsible-text">举例</div></div></div>
      <div data-virtual-list-item-key="a"><div class="ds-message">
        <div class="ds-think-content"><div class="ds-markdown"><h2>思考区</h2></div></div>
        <div class="ds-markdown"><h2>例子</h2><p>正文</p></div>
      </div></div>
    </div>`);
  const rows = await live(page);
  assert.deepEqual(rows.map(m => m.title), ['举例','回答（AI生成）','例子']);
  assert.equal(rows[1].parentId, rows[0].id);
  const s = await read(page);
  assert(s.blocks.some(b=>b.role==='assistant-thought'));
  assert(s.blocks.some(b=>b.role==='assistant' && b.text==='正文'));
  assert(await locate(page,s.outline.find(r=>r.id===rows[2].id)));
});

test('streamed answer update, late role attributes and live target integrity', async t => {
  const page = await fixture(t, 'chatgpt.com/c/stream', `
    <div data-message-author-role="user" data-message-id="q">问题</div>
    <article id="dynamic"><p>答复</p></article>`);
  assert.equal((await live(page)).length,1);
  await page.locator('article').evaluate(n=>n.setAttribute('data-role','assistant'));
  await page.waitForFunction(()=>received.some(m=>m.outline?.[1]?.text==='答复'),null,{timeout:2500});
  const old = (await live(page))[1];
  await page.locator('article').evaluate(n=>n.insertAdjacentHTML('beforeend','<p>补全</p><h2>后续</h2>'));
  await page.waitForFunction(()=>received.some(m=>m.outline?.[2]?.title==='后续'),null,{timeout:2500});
  assert.equal((await live(page))[1].id, old.id);
  const located = await page.evaluate(() => {
    const {sourceUrl,documentToken,outline} = received.filter(m=>m.outline).at(-1);
    const id=outline[2].id;
    request({type:'locate',sourceUrl,documentToken,id});
    request({type:'locate',sourceUrl,documentToken:'stale',id});
    return received.filter(m=>m.type==='located').map(m=>m.found);
  });
  assert.deepEqual(located,[true,false]);
});

test('ordinary articles and unmapped chat pages do not invent chat headings', async t => {
  const html = '<h1>文档</h1><p><b>标记</b></p><p>普通正文</p>';
  const article = await fixture(t,'static.test/index',html);
  const a = await read(article);
  assert.equal(a.kind,'article');
  assert.deepEqual(a.outline.map(r=>r.title),['文档']);
  assert.equal(await article.evaluate(()=>BrevessWebReadingPage.manualSourceRoots()),null);
  const chat = await fixture(t,'chatgpt.com/c/empty',html);
  assert.equal((await read(chat)).adapterStatus,'unrecognized');
  assert.deepEqual(await live(chat),[]);
});

test('manual annotation • selection boundaries, restore and locate survive inline markup', async t => {
  const page = await fixture(t,'chatgpt.com/c/highlight',`
    <div data-message-author-role="user" data-message-id="q">提问</div>
    <div data-message-author-role="assistant" data-message-id="a">
      <p>甲<mark class="sci-manual-highlight" role="button">中间</mark>乙</p><p>结尾</p>
    </div>`);
  const s = await read(page);
  assert.equal(s.blocks[1].text,'甲中间乙');
  const saved = await page.evaluate(async () => {
    const mark=document.querySelector('mark'), range=document.createRange();
    range.selectNodeContents(mark);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return BrevessWebReadingPage.capture();
  });
  assert.equal(saved.length,1);
  assert.deepEqual([saved[0].prefix,saved[0].quote,saved[0].suffix,saved[0].messageId],['甲','中间','乙','a']);
  assert(await page.evaluate(async items => {
    const [result]=await BrevessWebReadingPage.restore(items);
    return result.found && BrevessWebReadingPage.locateAnnotation(items[0].id);
  },saved));
});

test('other existing providers retain explicit question and answer pairing', async t => {
  const providers = [
    ['yuanbao.tencent.com/chat/app/123456', '<div class="agent-chat__list__item--human"><div class="hyc-content-text">Q</div></div><div class="agent-chat__list__item--ai"><div class="hyc-content-md">A</div></div>'],
    ['grok.com/c/sample','<div data-testid="user-message">Q</div><div data-testid="assistant-message">A</div>'],
    ['kimi.com/chat/sample','<div class="chat-content-list"><div class="chat-content-item chat-content-item-user">Q</div><div class="chat-content-item chat-content-item-assistant">A</div></div>'],
    ['www.doubao.com/chat/sample','<div data-testid="message-list"><div data-testid="union_message"><div data-testid="send_message"><div data-testid="message_text_content">Q</div></div></div><div data-testid="union_message"><div data-testid="receive_message"><div class="flow-markdown-body">A</div></div></div></div>'],
    ['chat.mistral.ai/chat/sample','<div data-testid="user-message">Q</div><div data-testid="assistant-message">A</div>'],
    ['poe.com/chat/sample','<div data-testid="human-message">Q</div><div data-testid="bot-message">A</div>'],
    ['qwen.ai/chat/sample','<div class="chat-user-message">Q</div><div class="qwen-chat-message-assistant">A</div>'],
    ['perplexity.ai/search/sample','<div data-testid="query">Q</div><div data-testid="answer"><div data-testid="answer-content">A</div></div>'],
    ['copilot.microsoft.com/chats/sample','<div data-content="user-message">Q</div><div data-content="ai-message">A</div>'],
    ['yiyan.baidu.com/chat/sample','<div class="question-content">Q</div><div class="answer-content">A</div>'],
    ['chat.z.ai/chat/sample','<div class="user-msg">Q</div><div class="assistant-msg">A</div>']
  ];
  for (const [host,html] of providers) await t.test(host, async t => {
    const page=await fixture(t,host,html), rows=await live(page);
    assert.deepEqual(rows.map(r=>[r.role,r.text]),[['user','Q'],['assistant','A']]);
    assert.equal(rows[1].parentId,rows[0].id);
    assert.deepEqual((await read(page)).outline.map(r=>r.id),rows.map(r=>r.id));
  });
});
