(() => {
  'use strict';
  const api = globalThis.SciLLM ||= {};
  api.bindSelectionLookup = ({ trigger, content, current, selectedText, announce, relayout, language }) => {
    const doc = trigger.ownerDocument;
    const t = (zh, en) => language === 'en' ? en : zh;
    const label = t('检索所选文字', 'Search selected text');
    const hint = t('单击检索，双击切换或添加网站', 'Click to search, double-click to choose or add a site');
    trigger.setAttribute('aria-label', label);
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.title = hint;
    let timer, panel, generation = 0;
    const cancel = () => { clearTimeout(timer); timer = undefined; };
    function close() {
      cancel();
      generation++;
      if (!panel) return;
      panel.remove();
      panel = null;
      content.classList.remove('sci-choosing-site');
      trigger.setAttribute('aria-expanded', 'false');
      relayout();
    }
    async function request(action, fields = {}) {
      const result = await chrome.runtime.sendMessage({type:'BREVESS_SELECTION_LOOKUP', action, ...fields});
      if (!result?.success) throw Error(result?.error || t('检索失败，请重试。', 'Search failed. Please try again.'));
      return result.data;
    }
    const setTitle = data => {
      const selected = data.sites.find(s => s.id === data.defaultSiteId);
      if (selected) trigger.title = selected.name + ' · ' + hint;
    };
    function valid() {
      if (current()) return true;
      announce(t('原文已变化，请重新选择文字。', 'Select the text again after the page changed.'), true);
      return false;
    }
    async function open() {
      if (!valid()) return;
      try { await request('open', {query:selectedText}); }
      catch (error) { if (current()) announce(error.message, true); }
    }
    async function choose() {
      cancel();
      if (panel || !valid()) return;
      const ticket = ++generation;
      let data;
      try { data = await request('list'); }
      catch (error) { if (ticket === generation && current()) announce(error.message, true); return; }
      if (ticket !== generation || !valid()) return;

      // Keep editable templates and custom site names out of the publisher DOM.
      panel = doc.createElement('div');
      panel.className = 'sci-selection-sites';
      const root = panel.attachShadow({mode:'closed'});
      const node = (tag, text = '') => {
        const element = doc.createElement(tag);
        if (tag === 'button') element.type = 'button';
        element.textContent = text;
        return element;
      };
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`
        * {box-sizing:border-box}
        section {padding:4px;color:var(--bv-text,#262724);font:inherit}
        header, button {display:flex;align-items:center;gap:8px}
        header {justify-content:space-between;font-weight:600}
        button, input {font:inherit;color:inherit;background:none;border:1px solid transparent;padding:5px 8px;border-radius:7px}
        button {cursor:pointer;text-align:left}
        button:hover, button[aria-pressed=true] {background:var(--bv-raised,#edf2ef)}
        button:focus-visible,input:focus-visible {outline:2px solid var(--bv-focus,#47725d);outline-offset:-2px}
        button span {overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
        button small {margin-left:auto;font-size:.87em;color:var(--bv-muted,#606961);max-width:48%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
        button b {width:1em;color:var(--bv-teal,#226749);text-align:center}
        p {color:var(--bv-muted,#606961);margin:0 0 6px;font-size:.91em}
        div {display:grid;gap:3px;max-height:min(210px,40vh);overflow:auto;overscroll-behavior:contain}
        div button {min-width:0;width:100%}
        input {display:block;margin:7px 0;width:100%;border-color:var(--bv-line,#d8dedb)}
        footer {display:flex;justify-content:flex-end;gap:6px}
        footer button:last-child {background:#244e40;color:white}
        [role=status] {color:var(--bv-danger,#b54233);overflow-wrap:anywhere}
        [hidden] {display:none}
      `);
      root.adoptedStyleSheets = [sheet];
      const box = node('section'), heading = node('header'), title = t('检索网站', 'Search sites');
      box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', title);
      const back = node('button', '×');
      back.setAttribute('aria-label', t('关闭检索网站','Close search sites'));
      const finish = () => { close(); trigger.focus({preventScroll:true}); };
      back.onclick = finish;
      heading.append(node('span', title), back);
      const list = node('div'), add = node('button', t('＋ 添加网站','＋ Add site'));
      const editor = node('section'), name = node('input'), url = node('input');
      const status = node('p'); status.setAttribute('role','status');
      const save = node('button', t('保存并设为默认', 'Save as default'));
      const editing = active => {
        editor.hidden = !active;
        list.hidden = add.hidden = active;
        status.textContent = '';
        relayout();
        (active ? name : add).focus({preventScroll:true});
      };
      let busy = false;
      async function apply(event, action, fields) {
        if (!event.isTrusted || busy || generation !== ticket || !valid()) return;
        busy = true;
        try {
          const result = await request(action, fields);
          if (generation !== ticket || !current()) return;
          setTitle(result);
          finish();
        } catch (error) {
          status.textContent = error.message;
          relayout();
        } finally { busy = false; }
      }
      for (const site of data.sites) {
        const row = node('button'), active = site.id === data.defaultSiteId;
        row.setAttribute('aria-pressed', String(active));
        row.append(node('span', site.name), node('small', site.host), node('b', active ? '✓' : ''));
        row.onclick = event => apply(event, 'choose', {id:site.id});
        list.append(row);
      }
      name.maxLength = 60; url.maxLength = 2048;
      name.placeholder = t('网站名称','Site name');
      name.setAttribute('aria-label', name.placeholder);
      url.placeholder = 'https://example.com/search?q={query}';
      url.setAttribute('aria-label', t('检索网址','Search URL'));
      for (const field of [name,url]) {
        field.autocomplete = 'off';
        field.spellcheck = false;
        field.addEventListener('input', () => { status.textContent = ''; });
      }
      const cancelEdit = node('button', t('取消','Cancel')), actions = node('footer');
      cancelEdit.onclick = () => editing(false);
      add.onclick = () => editing(true);
      save.onclick = event => apply(event, 'add', {name:name.value, url:url.value});
      actions.append(cancelEdit, save);
      editor.append(name, url, node('p', t('用 {query} 代替网址中的检索词。', 'Replace the search term with {query}.')), actions);
      editor.hidden = true;
      box.append(heading, node('p', t('点选设为默认，与缩略词表共用。','Select a default shared with the glossary.')), list, add, editor, status);
      root.append(box);
      root.addEventListener('keydown', event => {
        event.stopPropagation();
        if (event.key === 'Escape') { event.preventDefault(); finish(); }
        if (event.key === 'Enter' && event.target === url && !event.isComposing) {
          event.preventDefault();
          void apply(event, 'add', {name:name.value, url:url.value});
        }
      });
      trigger.setAttribute('aria-expanded', 'true');
      content.classList.add('sci-choosing-site');
      content.append(panel);
      content.scrollTop = 0;
      relayout();
      list.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
    }
    trigger.addEventListener('pointerenter', () => {
      if (current()) void request('list').then(setTitle).catch(() => {});
    });
    trigger.addEventListener('mousedown', event => { event.preventDefault(); if (event.detail > 1) cancel(); });
    trigger.addEventListener('click', event => {
      if (!event.isTrusted) return;
      if (panel) { close(); return; }
      cancel();
      if (event.detail > 1) return;
      if (!event.detail) void open();
      else timer = setTimeout(open, 500);
    });
    trigger.addEventListener('dblclick', event => {
      if (!event.isTrusted) return;
      event.preventDefault();
      void choose();
    });
    trigger.addEventListener('keydown', event => {
      if (event.isTrusted && event.key === 'ArrowDown') {
        event.preventDefault(); void choose();
      }
    });
    return { close, dispose() { cancel(); generation++; } };
  };
})();
