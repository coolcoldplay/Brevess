'use strict';
(() => {
  const toggle = document.querySelector('#language');
  const translated = [...document.querySelectorAll('[data-en]')];
  translated.forEach(el => { el.dataset.zh = el.textContent; });

  function setLanguage(next, persist = true) {
    const lang = next === 'en' ? 'en' : 'zh-CN';
    document.documentElement.lang = lang;
    const en = lang === 'en';
    translated.forEach(el => { el.textContent = el.dataset[en ? 'en' : 'zh']; });
    if (toggle) {
      toggle.textContent = en ? '中' : 'EN';
      toggle.setAttribute('aria-label', en ? '切换到中文' : 'Switch to English');
    }
    document.title = en
      ? 'BREVESS — The Open-Source Research Harness for Your Browser'
      : 'BREVESS 布理维思 — 科研论文精读与课题工作台 · 开源 Research Harness';
    document.querySelector('.nav .brand')?.setAttribute('aria-label', en ? 'BREVESS home' : 'BREVESS 首页');
    document.querySelector('.nav nav')?.setAttribute('aria-label', en ? 'Main navigation' : '主导航');
    document.querySelector('.footer nav')?.setAttribute('aria-label', en ? 'More information' : '更多信息');
    document.querySelectorAll('.close-dialog').forEach(button => button.setAttribute('aria-label', en ? 'Close' : '关闭'));
    document.dispatchEvent(new Event('brevess-languagechange'));
    if (persist) {
      try { localStorage.setItem('brevess-site-language', lang); } catch { /* Optional preference. */ }
    }
  }

  toggle?.addEventListener('click', () => setLanguage(document.documentElement.lang === 'en' ? 'zh-CN' : 'en'));

  let initial = null;
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q === 'en') initial = 'en';
    else if (q === 'zh' || q === 'zh-CN') initial = 'zh-CN';
    if (!initial) initial = localStorage.getItem('brevess-site-language');
  } catch { /* Optional preference. */ }
  if (!initial) {
    const navLang = (navigator.language || 'zh-CN').toLowerCase();
    initial = navLang.startsWith('zh') ? 'zh-CN' : 'en';
  }
  if (initial === 'en') setLanguage('en', false);

  document.querySelectorAll('[data-dialog]').forEach(button => {
    button.addEventListener('click', () => document.getElementById(button.dataset.dialog)?.showModal());
  });
  document.querySelectorAll('dialog').forEach(dialog => {
    dialog.querySelector('.close-dialog')?.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
  });

  // Load the film on demand. Direct links show the poster until a user presses play.
  const film = document.getElementById('film-player');
  const entry = document.querySelector('.film-link');
  if (entry && film?.showModal) {
    const video = film.querySelector('video');
    const start = film.querySelector('.film-start');
    const chapters = [...film.querySelectorAll('[data-seconds]')];

    function playFilm(seconds) {
      if (!video.hasAttribute('src')) video.src = entry.href;
      if (seconds !== undefined) video.currentTime = seconds;
      video.controls = true;
      start.hidden = true;
      video.play().catch(() => {
        if (film.open && video.paused) start.hidden = false;
      });
    }

    function openFilm(play) {
      if (film.open) return;
      video.poster = video.dataset.poster;
      video.controls = false;
      start.hidden = false;
      film.showModal();
      if (play) playFilm();
    }

    entry.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openFilm(true);
    });
    start.addEventListener('click', () => playFilm());
    chapters.forEach(button => button.addEventListener('click', () => playFilm(Number(button.dataset.seconds))));
    video.addEventListener('timeupdate', () => {
      const active = chapters.filter(button => video.currentTime >= Number(button.dataset.seconds)).pop();
      for (const button of chapters) {
        if (button === active && video.currentTime < 152) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
      }
    });
    film.querySelectorAll('a').forEach(link => link.addEventListener('click', () => video.pause()));
    film.addEventListener('close', () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
      chapters.forEach(button => button.removeAttribute('aria-current'));
      if (location.hash === '#film') history.replaceState(history.state, '', location.pathname + location.search);
    });
    window.addEventListener('hashchange', () => {
      if (location.hash === '#film') openFilm(false);
      else if (film.open) film.close();
    });
    if (location.hash === '#film') openFilm(false);
  }


  async function copyText(value) {
    if (navigator.clipboard?.writeText) {
      try { await navigator.clipboard.writeText(value); return true; } catch { /* Fall back below. */ }
    }
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }

  document.addEventListener('click', async event => {
    const btn = event.target.closest('[data-copy]');
    if (!btn) return;
    const text = btn.dataset.copy;
    if (!text) return;
    await copyText(text);
    const labelEl = btn.querySelector('small') || btn;
    const en = document.documentElement.lang === 'en';
    const restore = () => {
      if (labelEl.dataset.zh || labelEl.dataset.en) {
        labelEl.textContent = labelEl.dataset[document.documentElement.lang === 'en' ? 'en' : 'zh'];
      }
      btn.classList.remove('is-copied');
    };
    clearTimeout(btn._copyTimer);
    btn.classList.add('is-copied');
    labelEl.textContent = en ? 'Copied ✓' : '已复制 ✓';
    btn._copyTimer = setTimeout(restore, 1800);
  });
})();
