/* BREVESS sidebar. Original 24-unit drawings. The sloped spine and cut
 * ribbon echo the two shapes in the B mark. No external glyphs or sprites.
 * popup.js remains the sole owner of actions and task receipts.
 */
(function(root) {
  'use strict';
  // Drawings are inline in popup.html so the rail paints before initialization.
  function svg(key) {
    if (!Object.hasOwn(names, key)) throw new Error('Unknown module ' + key);
    return document.querySelector(`.workspace-bottom-nav [data-workspace-target="${key}"] .bvi-icon`).outerHTML;
  }

  // Keep status separate from selection. A completed task may be off-tab.
  const badge = `<svg class="bvi-badge" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
    <circle cx="7" cy="7" r="6.5" fill="currentColor"/>
    <path class="bvi-clock" d="M7 3v4l3 2" fill="none" stroke="var(--bvi-paper)" stroke-width="1.65"/>
    <path class="bvi-done" d="m3.4 7 2.4 2.5 4.8-5" fill="none" stroke="var(--bvi-paper)" stroke-width="1.9" stroke-linejoin="round"/>
    <path class="bvi-alert" d="M6 3h2l-.2 5H6.2zM6 9.2h2v2H6z" fill="var(--bvi-paper)"/>
    <rect class="bvi-stop" x="4" y="4" width="6" height="6" rx=".9" fill="var(--bvi-paper)"/>
  </svg>`;
  const names = Object.freeze({ navigation: '导航', highlights: '摘句', figures: '图解', chat: '问答', notes: '笔记' });
  const states = { idle: '就绪', running: 'AI 运行中', complete: '已完成', error: '失败', cancelled: '已停止' };
  const records = new WeakMap();

  function decorate(button, key) {
    if (!Object.hasOwn(names, key)) throw new Error('Unknown module ' + key);
    if (records.has(button)) return button;
    const selected = button.getAttribute('aria-selected') === 'true';
    button.classList.add('bvi-button');
    button.dataset.bviModule = key;
    button.dataset.module = key;
    let slot = button.querySelector('.bvi-slot');
    if (!slot) {
      slot = document.createElement('span');
      slot.className = 'bvi-slot';
      slot.setAttribute('aria-hidden', 'true');
      slot.innerHTML = svg(key);
      button.replaceChildren(slot);
    }
    slot.insertAdjacentHTML('beforeend', badge);
    button.insertAdjacentHTML('beforeend',
      '<span class="bvi-progress" aria-hidden="true"><span></span></span><span class="bvi-state-text"></span>');
    records.set(button, { key, state: 'idle' });
    setSelected(button, selected, true);
    setState(button, 'idle');
    return button;
  }

  function setSelected(button, selected, instant = false) {
    if (!records.has(button)) throw new Error('Decorate before setting selection');
    const active = Boolean(selected);
    if (button.dataset.selected !== String(active)) {
      button.classList.toggle('bvi-enter', active && !instant);
    }
    button.dataset.selected = String(active);
    button.setAttribute('aria-selected', String(Boolean(selected)));
    // These are tabs, not toggle buttons; preserve the existing tab semantics.
    button.removeAttribute('aria-pressed');
  }

  function setState(button, state, progress = null) {
    if (!Object.hasOwn(states, state)) throw new Error('Unknown status ' + state);
    const record = records.get(button);
    if (!record) throw new Error('Decorate before setting state');
    const previous = record.state;
    if (previous !== state) button.classList.remove('bvi-enter');
    button.dataset.state = state;
    record.state = state;
    button.dataset.status = state;
    button.dataset.indeterminate = String(state === 'running' && !Number.isFinite(progress));
    button.style.setProperty('--bvi-progress', String(Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0));
    const description = names[record.key] + '：' + states[state];
    button.setAttribute('aria-label', description);
    button.setAttribute('aria-busy', String(state === 'running'));
    button.title = description;
    button.querySelector('.bvi-state-text').textContent = states[state];
    if (previous !== state) button.dispatchEvent(new CustomEvent('bvi:statechange', {
      bubbles: true, detail: { module: record.key, status: state, previous }
    }));
  }

  root.BrevessIcons = Object.freeze({
    decorate, setSelected, setState,
    svg,
    modules: Object.freeze(Object.keys(names)), names,
    resourceVersion: 'BREVESS / Sidebar 1'
  });
})(window);
