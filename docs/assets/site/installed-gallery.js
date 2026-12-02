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
  let current = choices[0];

  function render() {
    const english = document.documentElement.lang === 'en';
    language.lang = english ? 'zh-CN' : 'en';
    language.textContent = english ? '简体中文' : 'English';
    for (const choice of choices) {
      choice.href = 'assets/site/r23-19-9-alphafold/' + choice.dataset.shot + (english ? '-en.webp' : '-zh-CN.webp');
      if (choice === current) choice.setAttribute('aria-current', 'true');
      else choice.removeAttribute('aria-current');
    }
    preview.href = current.href;
    image.src = current.href;
    image.alt = english ? current.dataset.captionEn : current.dataset.captionZh;
    caption.textContent = image.alt;
    browser.textContent = current.dataset.browser;
  }
  for (const choice of choices) {
    choice.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      current = choice;
      render();
    });
  }
  language.addEventListener('click', () => document.getElementById('language').click());
  language.hidden = false;
  document.addEventListener('brevess-languagechange', render);
  render();
})();
