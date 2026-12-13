'use strict';
(() => {
  const gallery = document.getElementById('installed');
  if (!gallery) return;
  const choices = [...gallery.querySelectorAll('[data-shot]')];
  const preview = gallery.querySelector('.installed-image');
  const image = preview.querySelector('img');
  const caption = document.getElementById('installed-caption');
  const browser = document.getElementById('installed-browser');
  const language = document.getElementById('installed-language');

  const lightbox = document.getElementById('gallery-lightbox');
  const lbImg = document.getElementById('lightbox-img');
  const lbCaption = document.getElementById('lightbox-caption');
  const lbCounter = document.getElementById('lightbox-counter');
  const lbRaw = document.getElementById('lightbox-raw');
  const lbPrev = document.getElementById('lightbox-prev');
  const lbNext = document.getElementById('lightbox-next');

  let current = choices[0];

  function shotHref(choice, english) {
    return english ? (choice.dataset.srcEn || choice.dataset.srcZh) : (choice.dataset.srcZh || choice.dataset.srcEn);
  }

  function renderLightbox() {
    if (!lightbox?.open) return;
    const english = document.documentElement.lang === 'en';
    const idx = choices.indexOf(current);
    const href = shotHref(current, english);
    const cap = english ? current.dataset.captionEn : current.dataset.captionZh;
    lbImg.src = href;
    lbImg.alt = cap;
    lbCaption.textContent = cap;
    lbCounter.textContent = `${idx + 1} / ${choices.length}`;
    lbRaw.href = href;
    lbPrev?.setAttribute('aria-label', english ? 'Previous screenshot' : '上一张');
    lbNext?.setAttribute('aria-label', english ? 'Next screenshot' : '下一张');
  }

  function render() {
    const english = document.documentElement.lang === 'en';
    language.lang = english ? 'zh-CN' : 'en';
    language.textContent = english ? '简体中文' : 'English';
    for (const choice of choices) {
      choice.href = shotHref(choice, english);
      if (choice === current) choice.setAttribute('aria-current', 'true');
      else choice.removeAttribute('aria-current');
    }
    const href = shotHref(current, english);
    preview.href = href;
    image.src = href;
    image.alt = english ? current.dataset.captionEn : current.dataset.captionZh;
    caption.textContent = image.alt;
    browser.textContent = current.dataset.browser;
    renderLightbox();
  }

  function step(delta) {
    const idx = choices.indexOf(current);
    current = choices[(idx + delta + choices.length) % choices.length];
    render();
  }

  for (const choice of choices) {
    choice.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      current = choice;
      render();
    });
  }

  preview.addEventListener('click', event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!lightbox) return;
    event.preventDefault();
    lightbox.showModal();
    renderLightbox();
  });

  for (const button of document.querySelectorAll('[data-open-shot]')) {
    button.addEventListener('click', () => {
      const choice = choices.find(item => item.dataset.shot === button.dataset.openShot);
      if (!choice) return;
      current = choice;
      render();
      preview.click();
    });
  }

  lbPrev?.addEventListener('click', () => step(-1));
  lbNext?.addEventListener('click', () => step(1));
  lightbox?.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); step(1); }
  });

  language.addEventListener('click', () => document.getElementById('language').click());
  language.hidden = false;
  document.addEventListener('brevess-languagechange', render);
  render();
})();
