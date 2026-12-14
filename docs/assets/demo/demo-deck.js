/* One viewport, three persistent demos. Inner readers retain their own scroll. */
(() => {
  const ids = ['features', 'workbench', 'beyond-papers'];
  const panels = ids.map(id => document.getElementById(id));
  if (panels.some(p => !p)) return;

  const deck = document.createElement('div');
  deck.id = 'demo-deck';
  deck.className = 'demo-deck shell';
  panels[0].before(deck);
  document.body.classList.add('bv-deck-ready');

  const en = () => document.documentElement.lang === 'en';
  const names = () => en()
    ? ['Paper reading', 'Research workbench', 'Beyond papers']
    : ['论文精读', '课题工作台', '不止论文'];
  const hints = () => en()
    ? [
        'Try: select text on the left to translate & highlight · click Fig. 1 for panel analysis · save to workbench',
        'Try: switch Radar / Library / Hypotheses / Figure Planning · expand the saved paper on the right and drag a Panel onto the canvas',
        'Try: switch GitHub / ChatGPT snapshots at the top · select text or open the sidebar to translate, outline, and ask questions'
      ]
    : [
        '试试：在左侧论文拖选英文看翻译与高亮 · 点击底部解图看 Fig.1 逐 Panel 拆解 · 点击保存带入课题工作台',
        '试试：切换文献雷达 / 文献总库 / 假说梳理 / 组图规划 · 在右侧材料库展开论文并拖入 Panel 到画布',
        '试试：切换上方 GitHub 仓库与 ChatGPT 对话快照 · 用右侧栏体验划词翻译、大纲跳转与语义检索'
      ];

  const nav = document.createElement('nav');
  nav.className = 'deck-nav';
  nav.setAttribute('aria-label', '切换交互演示');
  const navTabs = document.createElement('div');
  navTabs.className = 'deck-tabs';
  const installCta = document.createElement('a');
  installCta.className = 'deck-install-cta';
  installCta.href = '#install';
  nav.append(navTabs, installCta);

  const shortcuts = panels.map(panel => panel.querySelector('[data-open-shot]'));
  const hintBar = document.createElement('p');
  hintBar.className = 'deck-hint';

  const stage = document.createElement('div');
  stage.className = 'deck-stage';

  const footer = document.createElement('div');
  footer.className = 'deck-footer';
  footer.innerHTML = '<span class="deck-count" aria-live="polite"></span><button class="deck-next" type="button"><span></span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M12 4v16m-6-6 6 6 6-6"/></svg></button>';
  const next = footer.querySelector('button'), count = footer.querySelector('.deck-count');

  let current = -1;
  const offset = () => Math.round(document.querySelector('.staged-nav')?.getBoundingClientRect().height || (innerWidth <= 760 ? 64 : 72));
  const deckTop = () => scrollY + deck.getBoundingClientRect().top - offset();
  const motion = () => matchMedia('(prefers-reduced-motion:reduce)').matches ? 'instant' : 'smooth';
  const suspended = () => document.body.classList.contains('bv-mobile-open') || !!document.querySelector('.bv-expanded,dialog[open]');

  function alignDeck() {
    scrollTo({ top: deckTop(), behavior: motion() });
  }
  function leaveDeck() {
    const target = document.getElementById('install');
    if (target) scrollTo({ top: scrollY + target.getBoundingClientRect().top - offset(), behavior: motion() });
  }
  function resizeDeck() {
    deck.style.setProperty('--deck-offset', offset() + 'px');
  }

  const tabs = panels.map((p, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-controls', p.id);
    b.addEventListener('click', () => show(i, { align: true }));
    b.addEventListener('pointerenter', () => prepare(i));
    b.addEventListener('focus', () => prepare(i));
    navTabs.append(b);
    p.classList.add('deck-panel');
    stage.append(p);
    return b;
  });

  deck.append(nav, hintBar, stage, footer);

  function prepare(i) {
    if (i === 2) {
      const frame = panels[2].querySelector('.web-demo-frame');
      frame.loading = 'eager';
      if (!frame.getAttribute('src')) frame.src = frame.dataset.src;
    } else {
      const api = window.BV_DEMO_API;
      api?.loadFrame(i === 0 ? api.sidebar : api.workbench);
    }
  }

  const queued = new Set();
  function warm(i) {
    const connection = navigator.connection;
    if (queued.has(i) || connection?.saveData || /^(?:slow-)?2g$/.test(connection?.effectiveType || '')) return;
    queued.add(i);
    const run = () => { if (document.hidden) { queued.delete(i); return; } prepare(i); };
    if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 2500 });
    else setTimeout(run, 250);
  }
  function warmNext() {
    const api = window.BV_DEMO_API;
    if (api?.sidebar.contentWindow?.__websiteDemo?.ready) warm(1);
    if (api?.workbench.contentWindow?.__websiteDemo?.ready) warm(2);
  }
  addEventListener('message', event => {
    const api = window.BV_DEMO_API;
    if (event.origin !== location.origin || event.data?.source !== 'brevess-native-demo' || event.data.type !== 'ready') return;
    if (event.source === api?.sidebar.contentWindow) warm(1);
    if (event.source === api?.workbench.contentWindow) warm(2);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) warmNext(); });

  function copy() {
    const n = names();
    const h = hints();
    tabs.forEach((b, i) => {
      b.textContent = n[i];
      b.setAttribute('aria-pressed', String(current === i));
    });
    nav.setAttribute('aria-label', en() ? 'Switch interactive demo' : '切换交互演示');
    installCta.textContent = en() ? 'Install extension →' : '免费装到浏览器 →';
    hintBar.textContent = h[current] || h[0];
    if (shortcuts[current]) {
      const note = en() ? 'RC91 · Sample data' : 'RC91 · 预置示例';
      hintBar.prepend(note + ' · ');
      hintBar.append(' ', shortcuts[current]);
    }
    count.textContent = String(current + 1).padStart(2, '0') + ' / 03';
    next.querySelector('span').textContent = current < 2 ? n[current + 1] : (en() ? 'Download & install' : '下载安装插件');
  }

  function show(value, { align = false, historyUpdate = true } = {}) {
    const i = typeof value === 'string' ? ids.indexOf(value) : value;
    if (i < 0 || i > 2) return;
    const changed = i !== current;
    current = i;
    panels.forEach((p, j) => { p.hidden = j !== i; p.inert = j !== i; });
    copy();
    if (changed) {
      stage.classList.remove('deck-enter');
      void stage.offsetWidth;
      stage.classList.add('deck-enter');
    }
    if (historyUpdate) history.replaceState(history.state, '', '#' + ids[i]);
    if (align && !window.BV_MOBILE?.active) alignDeck();
    prepare(i);
    requestAnimationFrame(() => panels[i].querySelector('iframe')?.contentWindow?.dispatchEvent(new Event('resize')));
  }

  next.addEventListener('click', () => current < 2 ? show(current + 1, { align: true }) : leaveDeck());
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href^="#"]');
    const id = a?.getAttribute('href').slice(1);
    if (!ids.includes(id)) return;
    e.preventDefault();
    show(id, { align: true });
  });
  addEventListener('hashchange', () => {
    if (ids.includes(location.hash.slice(1))) show(location.hash.slice(1), { align: true, historyUpdate: false });
  });
  document.addEventListener('brevess-languagechange', copy);

  addEventListener('resize', () => {
    const aligned = Math.abs(deck.getBoundingClientRect().top - offset()) < 8;
    resizeDeck();
    if (aligned && !suspended()) scrollTo({ top: deckTop(), behavior: 'instant' });
  });

  resizeDeck();
  window.BV_DECK = { show, get current() { return ids[current]; } };
  const initial = ids.indexOf(location.hash.slice(1));
  show(initial < 0 ? 0 : initial, { historyUpdate: false });
  warmNext();
  if (initial >= 0) requestAnimationFrame(() => scrollTo({ top: deckTop(), behavior: 'instant' }));
})();
