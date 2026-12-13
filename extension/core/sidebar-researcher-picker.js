/* Keep the original select as the single value and change-event owner. */
(() => {
  'use strict';
  const controls = new WeakMap();
  let active;
  function domainFor(id, identities) {
    if (['general_web','general_paper','research_review'].includes(id)) return '通用';
    if (['cs_dataset','cs_theory'].includes(id)) return '数理与计算';
    if (['systematic_review','narrative_review','guideline_consensus','methods_resource','case_report'].includes(id)) return '生命与健康';
    return identities.find(row => row.templateId === id)?.group || '自定义';
  }
  function frequentTemplates(options, {recent, recommended, last, pinned = []}) {
    const fixed = new Set(pinned);
    const available = new Map(options.filter(o => !o.disabled && !o.value.startsWith('__') &&
      (o.value !== recommended || fixed.has(o.value))).map(o => [o.value,o]));
    const counts = new Map();
    for (const id of recent) if (available.has(id)) counts.set(id,(counts.get(id) || 0) + 1);
    // Ties retain recency. Keep the latest hand-picked template in reach
    // and fill empty positions from the reader's subject area on first use.
    const ranked = [...counts.keys()].sort((a,b) => counts.get(b) - counts.get(a));
    const ids = new Set([...fixed,recent[0],...ranked,last,...available.keys()]);
    return [...ids].map(id => available.get(id)).filter(Boolean).slice(0,Math.max(6,fixed.size));
  }
  function mount(select, kind, translate, getTemplates) {
    if (!select.parentElement) return;
    const existing = controls.get(select);
    if (existing) { existing.sync(); return; }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'researcher-choice';
    button.dataset.picker = kind;
    button.setAttribute('aria-haspopup','menu');
    button.setAttribute('aria-expanded','false');
    const sync = () => {
      if (active?.button === button) active.close();
      button.textContent = select.selectedOptions[0]?.textContent || select.getAttribute('aria-label');
      button.title = select.getAttribute('aria-label') + ' · ' + button.textContent;
      button.setAttribute('aria-label',button.title);
      button.disabled = select.disabled;
    };
    controls.set(select,{sync});
    select.hidden = true;
    select.after(button);
    sync();
    select.addEventListener('change',sync);
    function open() {
      if (active?.button === button) return active.close(true);
      active?.close();
      const notes = kind === 'notes', title = select.getAttribute('aria-label');
      const popup = document.createElement('div');
      popup.className = 'researcher-menu';
      popup.dataset.sidebarFocusEscapePriority = '';
      popup.id = 'researcher-menu-' + kind;
      const list = document.createElement('div'), sub = document.createElement('div');
      for (const pane of [list,sub]) {
        pane.setAttribute('role','menu');
        pane.setAttribute('aria-label',title);
        popup.append(pane);
      }
      sub.hidden = true;
      const controller = new AbortController();
      const close = restore => {
        if (active?.button !== button) return;
        active = null;
        controller.abort();
        popup.remove();
        button.setAttribute('aria-expanded','false');
        button.removeAttribute('aria-controls');
        if (restore) button.focus({preventScroll:true});
      };
      const position = () => {
        if (!button.isConnected || !button.getClientRects().length) return close();
        const r = button.getBoundingClientRect();
        popup.style.left = Math.max(6, Math.min(innerWidth-popup.offsetWidth-6, r.left-8))+'px';
        popup.style.top = (r.bottom+5)+'px';
      };
      function item(parent, text, role='menuitem') {
        const b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('role',role);
        b.textContent = text;
        parent.append(b);
        return b;
      }
      const prefs = notes && getTemplates?.();
      const frequent = document.createElement('div');
      let savingPin = false;
      function paintPin(pin) {
        const pinned = prefs.pinned.includes(pin.dataset.pinId);
        const label = translate(pinned ? '取消固定' : '固定到常用') + ' · ' + pin.dataset.templateName;
        pin.title = label;
        pin.setAttribute('aria-label',label);
        pin.setAttribute('aria-checked',String(pinned));
      }
      async function togglePin(pin) {
        if (savingPin || !button.isConnected || select.disabled) return;
        const id = pin.dataset.pinId, inFrequent = frequent.contains(pin);
        const offset = list.scrollTop;
        savingPin = true;
        pin.setAttribute('aria-busy','true');
        try {
          const ids = await prefs.setPinned(id,!prefs.pinned.includes(id));
          if (!ids || controller.signal.aborted) return;
          prefs.pinned = ids;
          const wasFocused = document.activeElement === pin;
          renderFrequent();
          for (const node of popup.querySelectorAll('[data-pin-id]')) paintPin(node);
          position();
          list.scrollTop = offset;
          if (wasFocused && inFrequent) {
            const target = [...frequent.querySelectorAll('[data-pin-id]')].find(b => b.dataset.pinId === id);
            (target || frequent.querySelector('button') || list.querySelector('button'))?.focus({preventScroll:true});
          }
        } finally {
          savingPin = false;
          pin.removeAttribute('aria-busy');
        }
      }
      function option(parent, opt, pinTarget = opt) {
        const canPin = prefs?.setPinned && pinTarget && !pinTarget.value.startsWith('__');
        const row = canPin ? document.createElement('div') : parent;
        if (canPin) {
          row.className = 'researcher-template-row';
          row.setAttribute('role','none');
          parent.append(row);
        }
        const b = item(row,opt.textContent,'menuitemradio');
        b.dataset.value = opt.value;
        b.setAttribute('aria-checked',String(opt.selected));
        b.disabled = opt.disabled;
        if (opt.title) b.title = opt.title;
        if (opt.getAttribute('translate') === 'no') b.setAttribute('translate','no');
        b.onclick = () => {
          if (!button.isConnected || !select.contains(opt) || select.disabled) return close();
          close(true);
          select.value=opt.value;
          select.dispatchEvent(new Event('change',{bubbles:true}));
        };
        if (canPin) {
          const pin = item(row,'','menuitemcheckbox');
          pin.className = 'researcher-pin';
          pin.dataset.pinId = pinTarget.value;
          pin.dataset.templateName = pinTarget.textContent;
          pin.disabled = pinTarget.disabled;
          pin.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3l7 7-2.6.6-4.3 4.3-.3 4-8.7-8.7 4-.3 4.3-4.3Z"/><path d="M9.5 14.5 3 21"/></svg>';
          paintPin(pin);
          pin.onclick = () => togglePin(pin);
        }
        return b;
      }
      const all = [...select.options], rest = all.filter(o => o.parentElement !== select);
      function renderFrequent() {
        frequent.replaceChildren();
        for (const opt of frequentTemplates(all,prefs)) option(frequent,opt);
      }
      if (prefs) {
        const suggested = all.find(o => o.value === prefs.recommended);
        const automatic = all.find(o => o.value === '__researcher_auto__');
        const heading = text => {
          const label = document.createElement('div');
          label.className = 'researcher-menu-heading';
          label.textContent = translate(text);
          list.append(label);
        };
        if (automatic) {
          heading('按文本类型推荐');
          const entry = option(list,automatic,suggested || null);
          if (suggested) {
            entry.textContent = suggested.textContent;
            entry.setAttribute('translate','no');
            entry.title = automatic.textContent;
            entry.setAttribute('aria-checked',String(suggested.selected));
          }
        }
        renderFrequent();
        if (frequent.childElementCount) {
          heading('最近常用');
          frequent.className = 'researcher-frequent';
          list.append(frequent);
        }
      } else {
        for (const opt of all) if (opt.parentElement === select) option(list,opt);
      }
      let selectedDomain;
      if (notes ? all.some(o => !o.value.startsWith('__')) : rest.length) {
        const more = item(list,translate(notes ? '其他模板' : '其他情境'));
        more.className = 'researcher-more';
        more.setAttribute('aria-expanded','false');
        const expand = () => {
          if (more.getAttribute('aria-expanded') === 'true') return;
          more.setAttribute('aria-expanded','true');
          if (!notes) {
            for (const opt of rest) option(list,opt);
            more.nextElementSibling?.scrollIntoView({block:'nearest'});
            return;
          }
          const ids = Object.values(globalThis.SciLLM?.RESEARCHER_IDENTITIES || {});
          const groups = new Map();
          for (const opt of all) {
            if (opt.value.startsWith('__')) continue;
            const field = domainFor(opt.value,ids);
            if (!groups.has(field)) groups.set(field,[]);
            groups.get(field).push(opt);
          }
          popup.classList.add('with-domains');
          sub.hidden = false;
          for (const [field,opts] of groups) {
            const entry = item(list,translate(field));
            entry.className = 'researcher-domain';
            entry.setAttribute('aria-haspopup','menu');
            entry.setAttribute('aria-expanded','false');
            const show = () => {
              if (selectedDomain === entry) return;
              selectedDomain?.setAttribute('aria-expanded','false');
              selectedDomain = entry;
              entry.setAttribute('aria-expanded','true');
              sub.setAttribute('aria-label',entry.textContent);
              sub.replaceChildren();
              for (const opt of opts) option(sub,opt);
              sub.scrollTop=0;
            };
            entry.onmouseenter=entry.onfocus=show;
            entry.onclick=() => {show(); sub.querySelector('button:enabled')?.focus();};
          }
          for (const opt of all) if (opt.value === '__add_general_web__') option(list,opt);
          list.querySelector('.researcher-domain').onmouseenter();
          position();
          list.scrollTop = Math.max(0, more.offsetTop - 5);
        };
        more.onclick = () => {
          if (more.getAttribute('aria-expanded') !== 'true') return expand();
          while (more.nextSibling) more.nextSibling.remove();
          selectedDomain = null;
          sub.hidden=true;
          sub.replaceChildren();
          popup.classList.remove('with-domains');
          more.setAttribute('aria-expanded','false');
          position();
        };
        more.onkeydown = e => {
          if (e.key === 'ArrowRight') { e.preventDefault(); expand(); more.nextElementSibling?.focus(); }
        };
      }
      active = {button,close};
      button.setAttribute('aria-controls',popup.id);
      button.setAttribute('aria-expanded','true');
      document.body.append(popup);
      position();
      const capture={capture:true,signal:controller.signal};
      const outside=e=>{if (!button.contains(e.target) && !popup.contains(e.target)) close();};
      document.addEventListener('pointerdown',outside,capture);
      document.addEventListener('focusin',outside,capture);
      window.addEventListener('resize',position,{signal:controller.signal});
      window.addEventListener('blur',()=>close(),{signal:controller.signal});
      const owner = new MutationObserver(()=>{if(!button.isConnected || !button.getClientRects().length) close();});
      owner.observe(document.getElementById('sidePanelToolbar'),{attributes:true,childList:true,subtree:true,attributeFilter:['hidden']});
      controller.signal.addEventListener('abort',()=>owner.disconnect(),{once:true});
      popup.onkeydown = e => {
        if (e.defaultPrevented) return;
        const pane=e.target.closest('[role=menu]');
        const children=[...pane.querySelectorAll('button:enabled:not(.researcher-pin)')];
        const row=e.target.closest('.researcher-template-row');
        const i=children.indexOf(row?.querySelector('[data-value]') || e.target);
        if (e.key==='Escape') close(true);
        else if (e.key==='Tab') {close(true); return;}
        else if (e.key==='ArrowLeft' && e.target.matches('.researcher-pin')) children[i]?.focus();
        else if (e.key==='ArrowRight' && row) row.querySelector('.researcher-pin')?.focus();
        else if (e.key==='ArrowLeft' && sub.contains(e.target)) selectedDomain?.focus();
        else if (e.key==='ArrowRight' && e.target===selectedDomain) sub.querySelector('button:enabled')?.focus();
        else if (e.key==='Home') children[0]?.focus();
        else if (e.key==='End') children.at(-1)?.focus();
        else if (['ArrowDown','ArrowUp'].includes(e.key)) children[(i+(e.key==='ArrowDown'?1:-1)+children.length)%children.length]?.focus();
        else return;
        e.preventDefault(); e.stopPropagation();
      };
      (list.querySelector('[aria-checked=true]') || list.querySelector('button:enabled'))?.focus({preventScroll:true});
    }
    button.onclick=open;
    button.onkeydown=e=>{if(e.key==='ArrowDown'){e.preventDefault();open();}};
  }
  globalThis.BrevessResearcherPicker = {mount};
})();
