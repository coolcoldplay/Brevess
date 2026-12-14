// Safari has a toolbar popup but no Chromium sidePanel or runtime.getContexts.
// Bind each click to the top document shown when the user opened the toolbar.
globalThis.BrevessSafariLocalReader = (() => {
  const runtime = globalThis.chrome?.runtime;
  const commandType = 'BREVESS_SAFARI_LOCAL_READING';
  async function inDocument(action, owner, selection) {
    const reader = globalThis.__brevessBilingualTranslation;
    if (!reader) throw new Error('请允许 BREVESS 访问此网站，然后刷新网页。');
    const state = reader.getState();
    if (owner && (state.pageId !== owner.pageId || state.url !== owner.url)) throw new Error('文献已切换，请重新打开扩展。');
    if (action === 'state') return {pageId:state.pageId, url:state.url, enabled:state.enabled, title:document.title, nativeTranslation:typeof globalThis.Translator?.create === 'function'};
    if (action === 'toggle') return reader.setEnabled(!state.enabled);
    const root = document.querySelector('article') || document.querySelector('main,[role="main"]') || document.body;
    const headings = [...root.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')]
      .filter(node => node.getClientRects().length && !node.closest('nav,aside,footer,[data-sci-plugin-ui],[data-sci-translation]'));
    const sourceOf = node => globalThis.BrevessTranslationSource.extractSource(node);
    if (action === 'locate') {
      const node = headings[selection.index];
      if (!node || sourceOf(node).text !== selection.title) throw new Error('原文章节已变化，请重新翻译大纲。');
      node.scrollIntoView({block:'center'});
      return true;
    }
    const rows = [];
    for (const [index, node] of headings.entries()) {
      const {text: title, scientificContext} = sourceOf(node);
      if (!title) continue;
      const known = globalThis.BrevessTranslationGlossary.academicHeading(title);
      const translation = known || (!/[A-Za-z]{2}/.test(title) ? title : await reader.translateSelection(title, {scientificContext}));
      rows.push({index, title, translation});
    }
    return rows;
  }
  async function mount() {
    const body = document.getElementById('translatePage');
    const outline = document.getElementById('startReading'), status = document.getElementById('pageToolsStatus');
    const list = document.getElementById('safariLocalOutline');
    const say = text => { status.textContent = text; status.hidden = !text; };
    let tabId, owner = null;
    const call = async (action, selection = null) => {
      const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
      if (!tab || tab.id !== tabId) throw new Error('文献已切换，请重新打开扩展。');
      const response = await chrome.tabs.sendMessage(tabId, {type:commandType, action, owner, selection}, {frameId:0});
      if (!response?.success) throw new Error(response?.error || '请允许 BREVESS 访问此网站，然后刷新网页。');
      return response.data;
    };
    const setBodyLabel = enabled => {
      const label = enabled ? '停止正文翻译' : '本机翻译正文';
      body.setAttribute('aria-label', label); body.title = label;
      body.setAttribute('aria-pressed', String(enabled));
    };
    outline.querySelector('strong').textContent = '本机翻译大纲';
    outline.querySelector('small').textContent = '点击译文可定位到原文章节';
    document.getElementById('toolTranslation').hidden = true;
    body.disabled = outline.disabled = true;
    try {
      const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
      tabId = tab?.id;
      // A toolbar can open before document_idle has installed the page reader.
      for (let attempt = 0; !owner; attempt++) {
        try { owner = await call('state'); }
        catch (error) {
          if (attempt >= 7 || !/receiv|connect|recipient/i.test(error.message)) throw error;
          await new Promise(resolve => setTimeout(resolve, 160));
        }
      }
      document.getElementById('pageTitle').textContent = owner.title;
      setBodyLabel(owner.enabled);
      if (!owner.nativeTranslation && !owner.enabled) {
        say('此版本 Safari 支持通过地址栏的页面菜单翻译整页。扩展逐段对照可在 Chrome 或 Edge 中使用。');
      }
      body.disabled = outline.disabled = false;
    } catch (error) { say(error.message); return; }
    body.addEventListener('click', async () => {
      if (!owner.nativeTranslation && body.getAttribute('aria-pressed') !== 'true') {
        say('请在 Safari 地址栏打开页面菜单，选择“翻译为简体中文”。');
        return;
      }
      body.disabled = true;
      try {
        const next = await call('toggle');
        setBodyLabel(next.enabled);
        say(next.error || (next.enabled ? '正在翻译正文，可关闭菜单继续阅读。' : '正文翻译已停止。'));
      } catch (error) { say(error.message); }
      finally { body.disabled = false; }
    });
    outline.addEventListener('click', async () => {
      outline.disabled = true; list.replaceChildren(); list.hidden = true; say('正在本机翻译大纲…');
      try {
        const rows = await call('outline');
        for (const row of rows) {
          const item = document.createElement('li'), button = document.createElement('button');
          button.type = 'button'; button.textContent = row.translation; button.title = row.title;
          button.addEventListener('click', () => { void call('locate', row).then(() => window.close(), error => say(error.message)); });
          item.append(button); list.append(item);
        }
        list.hidden = !rows.length; say(rows.length ? '' : '当前正文没有章节标题。');
      } catch (error) { say(error.message); }
      finally { outline.disabled = false; }
    });
  }
  if (runtime?.getURL?.('')?.startsWith('safari-web-extension:') && /^https?:$/.test(location.protocol) &&
      window.top === window && !globalThis.BrevessSafariLocalReader) {
    runtime.onMessage.addListener((message, sender, reply) => {
      if (message?.type !== commandType || sender?.id !== runtime.id ||
          sender.url !== runtime.getURL('action-popup.html') ||
          !['state','toggle','outline','locate'].includes(message.action)) return false;
      if (message.action !== 'state' && !message.owner?.pageId) return false;
      inDocument(message.action, message.owner, message.selection).then(
        data => reply({success:true, data}), error => reply({success:false, error:error.message})
      );
      return true;
    });
  }
  return {mount};
})();
