(function attach(root, factory) {
  const api = factory(root.SciLLM || {});
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(shared) {
  const COLORS = Object.freeze({ black: '黑色', red: '红色', orange: '橙色', green: '绿色', blue: '蓝色', purple: '紫色' });
  const literatureNoteColors = Object.freeze({ black:'#242424', red:'#b42318', orange:'#995700', green:'#216e39', blue:'#175cd3', purple:'#6938a8' });
  const ERRORS = Object.freeze({
    NOTE_TEXT_TOO_LONG: '格式标记会超过 12000 字符，已保留原文。',
    NOTE_SELECTION_INVALID: '选区边界无效，请重新选择完整文字；原文已保留。',
    NOTE_SELECTION_EMPTY: '请先选中需要设置格式的文字。',
    NOTE_SELECTION_IN_CODE: '代码片段内暂不添加文字格式，原文已保留。',
    NOTE_SELECTION_CROSSES_FORMAT: '选区跨过格式或链接标记，请只选择完整文字；原文已保留。',
    NOTE_FORMAT_AMBIGUOUS: '该选区无法安全设置格式，原文已保留。',
    NOTE_FORMAT_LIMIT: '格式内容过于复杂，已保留原文。',
    NOTE_COLOR_INVALID: '请选择列表中的文字颜色；原文已保留。'
  });

  function createLiteratureNoteFormatIcon(doc, name) {
      if (name === 'bold' || name === 'color') {
        const glyph = doc.createElement('span');
        glyph.className = `literature-note-format-glyph is-${name}`;
        glyph.textContent = name === 'bold' ? 'B' : 'A';
        glyph.setAttribute('aria-hidden', 'true');
        return glyph;
      }
      const paths = {
        bullet: 'M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1',
        ordered: 'M10 6h11M10 12h11M10 18h11M3 3h1v5M2 8h4M2 12c0-2 4-2 4 0 0 1-4 3-4 5h4',
        indent: 'M3 4h18M11 9h10M11 15h10M3 20h18M2 12h6M5 9l3 3-3 3',
        outdent: 'M3 4h18M11 9h10M11 15h10M3 20h18M2 12h6M5 9l-3 3 3 3',
        table: 'M3 4h18v16H3zM3 10h18M11 4v16',
        image: 'M3 4h18v16H3zM4 16l5-6 4 4 3-3 5 5M16 8h.01',
        citation: 'M9 6H3v6h5c0 3-2 5-5 6M20 6h-6v6h5c0 3-2 5-5 6',
        rowAbove: 'M3 13h18v7H3zM9 6h6M12 3v6',
        rowBelow: 'M3 4h18v7H3zM9 18h6M12 15v6',
        rowDelete: 'M3 4h18v6H3zM6 17h12',
        columnLeft: 'M13 3h7v18h-7zM3 12h6M6 9v6',
        columnRight: 'M4 3h7v18H4zM15 12h6M18 9v6',
        columnDelete: 'M4 3h6v18H4zM14 12h7',
        save: 'M4 3h12l5 5v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM8 3v6h8V3M7 21v-8h10v8',
        clear: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
        preview: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
        edit: 'M14 5l5 5M3 21l5-1L21 7a2 2 0 0 0-5-5L3 15v6Z'
      };
      const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '18'); svg.setAttribute('height', '18');
      svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
      const shape = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
      shape.setAttribute('d', paths[name]); shape.setAttribute('fill', 'none');
      shape.setAttribute('stroke', 'currentColor'); shape.setAttribute('stroke-width', name === 'bullet' ? '2.4' : '1.8');
      shape.setAttribute('stroke-linecap', 'round'); shape.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(shape); return svg;
  }

  function createLiteratureNoteColorPicker(doc, {on, capture, apply, translate}) {
    const box = doc.createElement('span'), trigger = doc.createElement('button'), menu = doc.createElement('div');
    box.className = 'literature-note-color-picker';
    trigger.type = 'button';
    trigger.className = 'literature-note-editor-color-label';
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.title = translate('设置选中文字颜色');
    const glyph = createLiteratureNoteFormatIcon(doc, 'color');
    trigger.appendChild(glyph);
    menu.className = 'literature-note-color-menu';
    menu.setAttribute('popover','auto');
    menu.setAttribute('role','menu');
    menu.setAttribute('aria-label', translate('文字颜色'));
    box.appendChild(trigger); box.appendChild(menu);
    const options = new Map();
    function select(key) {
      if (glyph.dataset.noteInk===key) return;
      glyph.dataset.noteInk = key;
      trigger.setAttribute('aria-label', trigger.title + ' · ' + translate(COLORS[key]));
      for (const [name, item] of options) item.setAttribute('aria-checked', String(name === key));
    }
    for (const [key, label] of Object.entries(COLORS)) {
      const option = doc.createElement('button'), swatch = doc.createElement('span');
      option.type = 'button'; option.tabIndex = -1;
      option.setAttribute('role','menuitemradio');
      option.dataset.noteColor = key;
      swatch.className = 'note-color-swatch'; swatch.dataset.noteInk = key;
      swatch.setAttribute('aria-hidden', 'true');
      option.appendChild(swatch); option.appendChild(doc.createTextNode(translate(label)));
      on(option, 'mousedown', event => event.preventDefault());
      on(option, 'click', () => { menu.hidePopover(); select(key); apply(key); });
      options.set(key, option); menu.appendChild(option);
    }
    function open() {
      if (menu.matches(':popover-open')) { menu.hidePopover(); return; }
      capture();
      menu.showPopover();
      const rect = trigger.getBoundingClientRect(), win = doc.defaultView;
      menu.style.left = Math.max(4, Math.min(rect.left, win.innerWidth - menu.offsetWidth - 4)) + 'px';
      menu.style.top = (rect.bottom + menu.offsetHeight + 4 <= win.innerHeight ? rect.bottom + 3 : Math.max(4, rect.top - menu.offsetHeight - 3)) + 'px';
      options.get(glyph.dataset.noteInk).focus({preventScroll:true});
    }
    on(trigger, 'mousedown', event => { capture(); event.preventDefault(); });
    on(trigger, 'click', open);
    on(trigger, 'keydown', event => { if (event.key === 'ArrowDown') {event.preventDefault(); open();} });
    on(menu, 'toggle', () => trigger.setAttribute('aria-expanded',String(menu.matches(':popover-open'))));
    on(menu, 'keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); menu.hidePopover(); trigger.focus(); return; }
      if (!['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const items = [...options.values()], index = items.indexOf(doc.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
        (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
      items[next].focus({preventScroll:true});
    });
    select('black');
    return {box, trigger, select};
  }

  function attachLiteratureNoteEditor({ textarea, translate = value => value, initialPreview = false, showToggle = true, fieldAction, renderMedia } = {}) {
    if (!textarea?.ownerDocument || String(textarea.tagName).toLowerCase() !== 'textarea') {
      throw new TypeError('attachLiteratureNoteEditor requires a textarea with ownerDocument');
    }
    const doc = textarea.ownerDocument;
    const view = doc.defaultView || globalThis;
    const initialHidden = textarea.hidden;
    const listeners = [];
    let destroyed = false;
    let composing = false;
    let previewing = Boolean(initialPreview);
    let applying = false;
    let selection;
    const api = () => (typeof globalThis !== 'undefined' ? globalThis.SciLLM : null) || shared;
    const t = value => {
      try { return String(translate(value) ?? value); } catch (_) { return value; }
    };
    const make = (tag, className, text = '') => {
      const node = doc.createElement(tag); node.className = className;
      if (text) node.textContent = t(text);
      return node;
    };
    const icon = name => createLiteratureNoteFormatIcon(doc, name);
    const on = (target, type, handler, options) => {
      target.addEventListener(type, handler, options);
      listeners.push(() => target.removeEventListener(type, handler, options));
    };
    const element = make('div', 'literature-note-editor');
    element.setAttribute('data-brevess-interface', '');
    element.dataset.active = 'false';
    Object.assign(element.style, { display: 'grid', gap: '4px', gridColumn: '1 / -1', minWidth: '0', width: '100%', boxSizing: 'border-box' });
    const toolbar = make('div', 'literature-note-editor-toolbar');
    toolbar.setAttribute('role', 'group'); toolbar.setAttribute('aria-label', t('笔记格式工具'));
    Object.assign(toolbar.style, { display: 'flex', flexWrap: 'wrap', gap: '4px', minWidth: '0' });
    const status = make('div', 'literature-note-editor-status');
    status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); status.setAttribute('aria-atomic', 'true');
    const preview = make('div', 'literature-note-editor-preview');
    preview.setAttribute('data-i18n-user-content', '');
    preview.setAttribute('role', 'region'); preview.setAttribute('aria-label', t('笔记预览'));
    preview.tabIndex = 0; preview.hidden = true;
    Object.assign(preview.style, { minWidth: '0', overflowWrap: 'anywhere' });
    element.appendChild(toolbar); element.appendChild(status); element.appendChild(preview);
    // Keep controls mounted through the brief focus gap between a textarea and
    // its button/select. Hiding on blur would cancel the user's pointer click.
    if (typeof doc.addEventListener === 'function') {
      const activateForTarget = event => {
        element.dataset.active = String(event.target === textarea || element.contains(event.target));
      };
      on(doc, 'focusin', activateForTarget);
      on(doc, 'pointerdown', activateForTarget, true);
    }
    const announce = message => { status.textContent = message ? t(message) : ''; };
    const capture = () => {
      if (applying || destroyed) return;
      selection = { start: textarea.selectionStart ?? 0, end: textarea.selectionEnd ?? 0,
        direction: textarea.selectionDirection || 'none', value: textarea.value };
    };
    const restore = target => {
      try { textarea.focus({ preventScroll: true }); } catch (_) { textarea.focus(); }
      textarea.setSelectionRange(target.start, target.end, target.direction || 'none');
    };
    const formatButtons = [];
    for (const [action, name] of [
      ['bold', '加粗选中文字'], ['bullet', '设置无序列表'],
      ['ordered', '设置有序列表'], ['indent', '增加列表缩进'],
      ['outdent', '减少列表缩进']
    ]) {
      const button = make('button', 'literature-note-editor-action');
      button.appendChild(icon(action));
      button.type = 'button'; button.dataset.noteFormatAction = action;
      button.setAttribute('aria-label', t(name)); button.setAttribute('title', t(name));
      on(button, 'mousedown', event => { capture(); event.preventDefault(); });
      on(button, 'click', () => apply(action));
      toolbar.appendChild(button); formatButtons.push(button);
    }
    const color = createLiteratureNoteColorPicker(doc,{on, capture, translate:t, apply:key=>apply('color',key)});
    toolbar.appendChild(color.box);
    const toggle = make('button', 'literature-note-editor-toggle');
    toggle.type = 'button'; toggle.setAttribute('aria-label', t('切换笔记编辑或预览')); toggle.setAttribute('aria-pressed', 'false');
    on(toggle, 'mousedown', capture);
    on(toggle, 'click', () => setPreview(!previewing, { focus: true }));
    if (showToggle) toolbar.appendChild(toggle);
    if (fieldAction) for (const [action, label] of [
      ['citation','插入原文引文'], ['image','插入图片'], ['table','插入 Markdown 表格'],
      ['save','保存此字段'], ['clear','清空此字段']
    ]) {
      const button = make('button','literature-note-editor-action');
      button.type = 'button'; button.dataset.noteFormatAction = action;
      button.title = t(label); button.setAttribute('aria-label', t(label));
      button.appendChild(icon(action));
      on(button,'mousedown',event => event.preventDefault());
      on(button,'click',() => fieldAction(action));
      toolbar.appendChild(button); formatButtons.push(button);
    }

    function setPreview(next, { focus = false } = {}) {
      if (destroyed) return false;
      if (composing) { announce('正在组合输入，请完成输入后再切换预览。'); return false; }
      capture();
      previewing = Boolean(next);
      refresh();
      if (focus && previewing) preview.focus();
      else if (focus && !textarea.disabled && !initialHidden) restore(selection);
      return true;
    }

    function refresh() {
      if (destroyed) return;
      if (selection && selection.value !== textarea.value && !applying && !composing) announce('');
      if (!selection || selection.value !== textarea.value) capture();
      // Empty AI fields must remain ordinary editable inputs even when other
      // fields enter preview. This changes presentation only, never note data.
      const emptyPresentation = !String(textarea.value || '').replace(/(?:<\/?(?:p|div|span)\s*>|<br\s*\/?>|&nbsp;|\u00a0)/gi, '').trim();
      if (previewing && emptyPresentation) previewing = false;
      textarea.hidden = previewing || initialHidden;
      element.dataset.previewing = String(previewing);
      const disabled = textarea.disabled || textarea.readOnly || composing || previewing || typeof api().formatLiteratureNoteSelection !== 'function';
      for (const button of formatButtons) button.disabled = Boolean(disabled);
      color.trigger.disabled = Boolean(disabled);
      toggle.disabled = composing;
      toggle.replaceChildren(icon(previewing ? 'edit' : 'preview'));
      toggle.setAttribute('title', t(previewing ? '编辑笔记' : '预览笔记'));
      toggle.setAttribute('aria-pressed', String(previewing));
      preview.hidden = !previewing;
      if (previewing) {
        const source = textarea.value;
        try {
          const formatter = api();
          if (typeof formatter.renderLiteratureNoteMarkdown !== 'function') throw new Error('renderer unavailable');
          const tree = typeof formatter.parseLiteratureNoteMarkdown === 'function'
            ? formatter.parseLiteratureNoteMarkdown(source) : null;
          const fragment = formatter.renderLiteratureNoteMarkdown(doc, source, tree ? { parse: () => tree } : {});
          preview.replaceChildren(fragment);
          renderMedia?.(preview);
          announce(tree?.error ? (ERRORS[tree.error] || '预览无法解析格式，已保留原文。') : '');
        } catch (_) {
          preview.replaceChildren(doc.createTextNode(source));
          announce('预览暂不可用，已显示原文。');
        }
      }
    }

    function inputEvent(type, data, cancelable = false) {
      try { return new view.InputEvent(type, { bubbles: true, cancelable,
        inputType: 'insertText', data, isComposing: false }); }
      catch (_) { return new view.Event(type, { bubbles: true, cancelable }); }
    }

    function apply(action, selectedColor) {
      if (destroyed) return;
      if (composing) { announce('正在组合输入，请完成输入后再设置格式。'); return; }
      if (textarea.disabled || textarea.readOnly || previewing) { announce('当前笔记不可编辑，原文已保留。'); refresh(); return; }
      if (typeof api().formatLiteratureNoteSelection !== 'function') { announce('格式工具暂不可用，请重新打开笔记。'); return; }
      if (!selection || selection.value !== textarea.value) capture();
      const selected = { ...selection };
      const before = textarea.value;
      let result;
      try { result = api().formatLiteratureNoteSelection({ text: before, start: selected.start,
        end: selected.end, action, color: selectedColor }); }
      catch (_) { announce('无法设置选区格式，原文已保留。'); return; }
      if (result?.error || !result || typeof result.text !== 'string') {
        announce(ERRORS[result?.error] || '无法设置选区格式，原文已保留。'); restore(selected); return;
      }
      if (!result.changed) { announce('选区格式未改变。'); restore(selected); return; }
      let first = 0;
      while (first < before.length && first < result.text.length && before[first] === result.text[first]) first += 1;
      let last = before.length;
      let replacementEnd = result.text.length;
      while (last > first && replacementEnd > first && before[last - 1] === result.text[replacementEnd - 1]) { last -= 1; replacementEnd -= 1; }
      const replacement = result.text.slice(first, replacementEnd);
      const scrollTop = textarea.scrollTop;
      const scrollLeft = textarea.scrollLeft;
      let observedInput = false;
      let beforeInput = null;
      const observeInput = () => { observedInput = true; };
      const observeBeforeInput = event => { beforeInput = event; };
      textarea.addEventListener('input', observeInput, true);
      textarea.addEventListener('beforeinput', observeBeforeInput, true);
      applying = true;
      try {
        restore({ start: first, end: last });
        if (destroyed || composing || textarea.disabled || textarea.readOnly || textarea.value !== before) {
          announce('编辑期间内容或状态已更新，已保留当前内容。'); return;
        }
        // Native insertText is one undoable textarea edit in supported browsers.
        // Keep setRangeText as a functional fallback, without claiming native undo.
        try { if (typeof doc.execCommand === 'function') doc.execCommand('insertText', false, replacement); } catch (_) {}
        if (textarea.value !== result.text) {
          if (beforeInput?.defaultPrevented) { announce('编辑已取消，原文已保留。'); restore(selected); return; }
          if (observedInput || textarea.value !== before || destroyed || textarea.disabled || textarea.readOnly) {
            announce('编辑期间内容或状态已更新，已保留当前内容。'); return;
          }
          if (!beforeInput && !textarea.dispatchEvent(inputEvent('beforeinput', replacement, true))) {
            announce('编辑已取消，原文已保留。'); restore(selected); return;
          }
          if (destroyed || composing || textarea.disabled || textarea.readOnly || textarea.value !== before) {
            announce('编辑期间内容或状态已更新，已保留当前内容。'); return;
          }
          textarea.setRangeText(replacement, first, last, 'preserve');
        }
        if (textarea.value !== result.text) { announce('格式写入未完成，已保留当前内容。'); return; }
        textarea.setSelectionRange(result.selectionStart, result.selectionEnd);
        textarea.scrollTop = scrollTop; textarea.scrollLeft = scrollLeft;
        if (!observedInput) textarea.dispatchEvent(inputEvent('input', replacement));
        if (!destroyed) announce('已应用选区格式。');
      } catch (_) {
        if (!destroyed) announce('格式写入未完成，已保留当前内容。');
      } finally {
        applying = false;
        textarea.removeEventListener('input', observeInput, true);
        textarea.removeEventListener('beforeinput', observeBeforeInput, true);
        if (!destroyed) { capture(); refresh(); }
      }
    }

    for (const event of ['select', 'keyup', 'mouseup', 'blur']) on(textarea, event, capture);
    on(textarea, 'input', event => {
      if (event.isComposing) composing = true;
      if (!applying) { if (!composing) announce(''); capture(); refresh(); }
    });
    on(textarea, 'compositionstart', () => {
      composing = true; announce('正在组合输入，请完成输入后再设置格式。'); refresh();
    });
    on(textarea, 'compositionend', () => { composing = false; announce(''); capture(); refresh(); });
    let observer;
    if (typeof view.MutationObserver === 'function') {
      observer = new view.MutationObserver(refresh);
      observer.observe(textarea, { attributes: true, attributeFilter: ['disabled', 'readonly'] });
    }
    capture(); refresh();
    return { element, refresh, setPreview, canSetPreview: () => !destroyed && !composing, destroy() {
      if (destroyed) return;
      destroyed = true; observer?.disconnect();
      for (const remove of listeners) remove();
      if (previewing) textarea.hidden = initialHidden;
      element.remove();
    } };
  }
  return { attachLiteratureNoteEditor, createLiteratureNoteFormatIcon, createLiteratureNoteColorPicker, literatureNoteColors };
});
