(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(globalThis, function () {
  'use strict';
  function createQuickSetupWindow(browser) {
    let opening = null;
    return function open(windowId) {
      if (opening) return opening;
      opening = (async () => {
        const settingsUrl = browser.runtime.getURL('options.html');
        const url = settingsUrl + '#page=quick-setup';
        const tabs = await browser.tabs.query(Number.isInteger(windowId) ? { windowId } : {});
        const existing = tabs.find(tab => (tab.url || '').split(/[?#]/)[0] === settingsUrl);
        if (existing) {
          const target = existing.url.split('#')[0] + '#page=quick-setup';
          await browser.tabs.update(existing.id, { active: true, ...(existing.url === target ? {} : { url: target }) });
          await browser.windows.update(existing.windowId, { focused: true });
          return { opened: true, reused: true };
        }
        await browser.tabs.create({ url, active: true, ...(Number.isInteger(windowId) ? { windowId } : {}) });
        return { opened: true, reused: false };
      })().finally(() => { opening = null; });
      return opening;
    };
  }
  return { createQuickSetupWindow };
});
