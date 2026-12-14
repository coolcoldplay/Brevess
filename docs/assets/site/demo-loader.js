'use strict';
(() => {
  const CSS_URLS = [
    'assets/demo/interactive-demo.css?v=20261214-rc91',
    'assets/demo/native/content.css?v=20261214-rc91',
    'assets/demo/native/semantic-find.css?v=20261214-rc91',
    'assets/demo/native/bilingual-translation.css?v=20261214-rc91',
    'assets/demo/nature-demo.css?v=20261214-rc91',
    'assets/demo/mobile-demo.css?v=20261214-rc91',
    'assets/demo/demo-deck.css?v=20261214-rc91'
  ];

  const JS_URLS = [
    'assets/demo/paper-data.js?v=20261214-rc91',
    'assets/demo/native/core/category-store.js?v=20261214-rc91',
    'assets/demo/native/core/adaptive-catalog.js?v=20261214-rc91',
    'assets/demo/native/core/sentence-boundary.js?v=20261214-rc91',
    'assets/demo/native/core/abbreviation-extractor.js?v=20261214-rc91',
    'assets/demo/native/selection-component.js?v=20261214-rc91',
    'assets/demo/highlight-examples.js?v=20261214-rc91',
    'assets/demo/native-reading.js?v=20261214-rc91',
    'assets/demo/native/core/semantic-find.js?v=20261214-rc91',
    'assets/demo/native/semantic-find-controller.js?v=20261214-rc91',
    'assets/demo/native/translation-component.js?v=20261214-rc91',
    'assets/demo/reading-tools-data.js?v=20261214-rc91',
    'assets/demo/native-reader-tools.js?v=20261214-rc91',
    'assets/demo/native/core/figure-magnifier.js?v=20261214-rc91',
    'assets/demo/native/core/figure-viewer.js?v=20261214-rc91',
    'assets/demo/native/core/figure-annotations.js?v=20261214-rc91',
    'assets/demo/native/core/figure-annotation-ui.js?v=20261214-rc91',
    'assets/demo/native/core/web-media.js?v=20261214-rc91',
    'assets/demo/native/figure-viewer-component.js?v=20261214-rc91',
    'assets/demo/native-image-tools.js?v=20261214-rc91',
    'assets/demo/native/core/i18n.js?v=20261214-rc91',
    'assets/demo/native/core/i18n-extension.js?v=20261214-rc91',
    'assets/demo/native/core/i18n-reader.js?v=20261214-rc91',
    'assets/demo/native/core/i18n-reader-extra.js?v=20261214-rc91',
    'assets/demo/native/core/i18n-system.js?v=20261214-rc91',
    'assets/demo/native/core/i18n-tools.js?v=20261214-rc91',
    'assets/demo/native/core/i18n-reader-patterns.js?v=20261214-rc91',
    'assets/demo/native/core/i18n-builtins.js?v=20261214-rc91',
    'assets/demo/demo-translations.js?v=20261214-rc91',
    'assets/demo/demo-i18n.js?v=20261214-rc91',
    'assets/demo/interactive-demo.js?v=20261214-rc91',
    'assets/demo/filter-demo.js?v=20261214-rc91',
    'assets/demo/mobile-demo.js?v=20261214-rc91',
    'assets/demo/demo-deck.js?v=20261214-rc91',
    'assets/demo/demo-feature-links.js?v=20261214-rc91',
    'assets/demo/web-section.js?v=20261214-rc91'
  ];

  const DEMO_IDS = new Set(['features', 'workbench', 'beyond-papers']);
  let promise = null;
  let loaded = false;

  function loadStyles() {
    const waits = CSS_URLS.map(href => new Promise(resolve => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.onload = resolve;
      link.onerror = resolve;
      document.head.append(link);
    }));
    const timeout = new Promise(resolve => setTimeout(resolve, 2500));
    return Promise.race([Promise.all(waits), timeout]);
  }

  function loadScripts() {
    return new Promise((resolve, reject) => {
      JS_URLS.forEach((src, index) => {
        const script = document.createElement('script');
        script.src = src;
        script.async = false;
        if (index === JS_URLS.length - 1) {
          script.onload = () => { loaded = true; resolve(); };
          script.onerror = () => reject(new Error('Failed to load demo scripts'));
        }
        document.head.append(script);
      });
    });
  }

  window.BV_LOAD_DEMO = () => {
    if (loaded) return Promise.resolve();
    if (!promise) {
      promise = loadStyles().then(loadScripts).catch(err => {
        promise = null;
        throw err;
      });
    }
    return promise;
  };

  // A workbench step should open that same module, even on the first lazy load.
  const preview = document.querySelector('.story-workbench');
  preview?.querySelector('a[href="#workbench"]').addEventListener('click', async event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    const link = event.currentTarget;
    if (link.getAttribute('aria-busy') === 'true') return;
    const mode = preview.querySelector('[aria-pressed="true"]').dataset.boardStep;
    link.setAttribute('aria-busy', 'true');
    try {
      await window.BV_LOAD_DEMO();
      window.BV_DEMO_API.openWorkbench(mode);
    } catch {
      location.hash = 'workbench';
    } finally {
      link.removeAttribute('aria-busy');
    }
  });

  const initialHash = location.hash.slice(1);
  if (DEMO_IDS.has(initialHash)) {
    void window.BV_LOAD_DEMO();
  }

  const targets = ['installed', 'features'].map(id => document.getElementById(id)).filter(Boolean);
  if (targets.length && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        void window.BV_LOAD_DEMO();
      }
    }, { rootMargin: '1100px 0px' });
    targets.forEach(el => observer.observe(el));
  } else {
    addEventListener('load', () => setTimeout(() => void window.BV_LOAD_DEMO(), 1200), { once: true });
  }

  document.addEventListener('click', event => {
    if (loaded && window.BV_DECK && window.BV_OPEN_FEATURE) return;

    const tile = event.target.closest('.story-capability[data-feature]');
    if (tile) {
      event.preventDefault();
      tile.setAttribute('aria-busy', 'true');
      void window.BV_LOAD_DEMO().then(() => window.BV_OPEN_FEATURE?.(tile));
      return;
    }

    const link = event.target.closest('a[href^="#"]');
    const id = link?.getAttribute('href')?.slice(1);
    if (id && DEMO_IDS.has(id)) {
      event.preventDefault();
      document.getElementById('features')?.scrollIntoView({ behavior: 'smooth' });
      void window.BV_LOAD_DEMO().then(() => window.BV_DECK?.show(id, { align: true }));
    }
  });
})();
