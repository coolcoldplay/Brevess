(() => {
  const button = document.querySelector('#prepare'), components = document.querySelector('#components');
  const progress = document.querySelector('progress'), status = document.querySelector('#status');
  const zh = !/^en\b/i.test(chrome.i18n.getUILanguage()), msg = (chinese, english) => zh ? chinese : english;
  const microsoft = /\bEdg\//.test(navigator.userAgent);
  if (!zh) {
    document.documentElement.lang = 'en';
    document.title = 'BREVESS · Browser translation';
    document.querySelector('#title').textContent = 'On-device browser translation';
    document.querySelector('#intro').textContent = 'Prepare English to Simplified Chinese on this device and verify the browser can translate a sample sentence.';
    button.textContent = 'Prepare and test translation';
    components.textContent = 'Open browser components';
    progress.setAttribute('aria-label', 'Language pack progress');
  }
  let job;
  window.addEventListener('pagehide', () => job?.abort(), {once:true});
  components.addEventListener('click', () => chrome.tabs.create({url:microsoft ? 'edge://components' : 'chrome://components'}));
  button.addEventListener('click', async () => {
    if (!globalThis.Translator?.create) {
      status.textContent = msg('此浏览器未提供逐段翻译接口。可以通过地址栏的网页翻译菜单阅读本文。', 'This browser does not expose paragraph translation. Use its page translation menu.');
      return;
    }
    job = new AbortController();
    const timer = setTimeout(() => job.abort(), 600000);
    button.disabled = true;
    progress.hidden = false; progress.removeAttribute('value');
    components.hidden = true;
    status.textContent = msg('正在准备浏览器翻译组件…', 'Preparing the browser’s translation components…');
    let session;
    try {
      session = await Translator.create({sourceLanguage:'en', targetLanguage:'zh', signal:job.signal, monitor(m) {
        m.addEventListener('downloadprogress', event => {
          const pct = event.total > 0 ? event.loaded / event.total : event.loaded;
          if (Number.isFinite(pct) && pct >= 0 && pct <= 1) progress.value = pct;
        });
      }});
      const result = await session.translate('Light passes through the sample.', {signal:job.signal});
      if (!/\p{Script=Han}/u.test(result)) throw new Error('Translation verification failed.');
      status.textContent = msg('浏览器翻译已就绪。', 'Browser translation is ready.') + ' ' + result;
      const self = await chrome.tabs.getCurrent();
      if (!Number.isInteger(self?.openerTabId) || !location.hash) return;
      const opener = await chrome.tabs.get(self.openerTabId).catch(() => null);
      if (!opener?.url) return;
      const current = await chrome.tabs.sendMessage(opener.id, {action:'BREVESS_TRANSLATION_GET_STATE'}, {frameId:0}).catch(() => null);
      if (current?.state?.pageId !== decodeURIComponent(location.hash.slice(1)) || !current.state.active) return;
      await chrome.tabs.update(opener.id, {active:true});
      const resumed = await chrome.tabs.sendMessage(opener.id, {action:'BREVESS_TRANSLATION_RESUME', retryFailed:true,
        expectedNavigationIdentity:opener.url, expectedPageId:current.state.pageId}, {frameId:0}).catch(() => null);
      if (resumed?.success) window.close();
    } catch (error) {
      if (job.signal.aborted) status.textContent = msg('准备超时。请检查网络后重试。','Preparation timed out. Check the connection and try again.');
      else {
        components.hidden = false;
        status.textContent = microsoft
          ? msg('请打开浏览器组件，检查翻译引擎和英中语言包的更新，再回来测试。','Check for updates to the translation engine and English–Chinese pack in browser components, then test again.')
          : msg('请在浏览器组件中检查 Chrome TranslateKit 和 Chrome TranslateKit en-zh 的更新，再回来测试。','Check for updates to Chrome TranslateKit and Chrome TranslateKit en-zh in browser components, then test again.');
      }
    } finally { clearTimeout(timer); session?.destroy(); progress.hidden = true; button.disabled = false; }
  });
})();
