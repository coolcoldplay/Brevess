(() => {
  'use strict';
  const sync = (side, collapsed) => {
    const control = document.querySelector('[data-pane-side="' + side + '"]');
    if (!control) return;
    const label = (collapsed ? '展开' : '收起') + (side === 'left' ? '左侧栏' : '右侧栏');
    control.title = window.SciLLM?.translateInterfaceText?.(label) || label;
    control.setAttribute('aria-label', control.title);
    control.setAttribute('aria-expanded', String(!collapsed));
  };
  window.BrevessPanes = {sync};
  for (const control of document.querySelectorAll('button[data-pane-side]')) {
    const {paneSide: side, paneMemory: memory} = control.dataset;
    control.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2.5" y="3.5" width="19" height="17" rx="2"/><path d="M9 4v16"/><path class="pane-strip" fill="currentColor" stroke="none" d="M4 5h4v14H4z"/></svg>';
    // The workbench shell owns its project preferences. Iframes keep local view state.
    if (!memory) continue;
    const key = 'brevess.panes.' + memory + '.' + side;
    const update = collapsed => {
      document.body.classList.toggle(side + '-collapsed', collapsed);
      sync(side, collapsed);
    };
    let saved = null;
    try { saved = sessionStorage.getItem(key); } catch {}
    update(saved === null ? (memory === 'hypothesis' || memory === 'radar' && innerWidth < 980) : saved === '1');
    control.addEventListener('click', () => {
      const collapsed = control.getAttribute('aria-expanded') === 'true';
      update(collapsed);
      try { sessionStorage.setItem(key, collapsed ? '1' : '0'); } catch {}
    });
  }
})();
