// The settings page uses the same per-document revision and lock as the publisher adapter.
(function (root) {
  'use strict';
  const prefix = 'brevess.publisherPageRule.v1.';
  const words = text => root.SciLLM.translateInterfaceText(text);
  function mount(section) {
    const list = section.querySelector('[data-page-rules-list]');
    const status = section.querySelector('[data-page-rules-status]');
    let generation = 0;
    function visible() { return section.open && !section.closest('[data-settings-page]').hidden; }

    async function refresh() {
      const run = ++generation;
      if (!visible()) return;
      try {
        const storage = chrome.storage.local;
        const keys = (storage.getKeys ? await storage.getKeys() : Object.keys(await storage.get(null)))
          .filter(key => key.startsWith(prefix)).sort();
        const rows = document.createDocumentFragment();
        for (let offset = 0; offset < keys.length; offset += 100) {
          const values = await storage.get(keys.slice(offset, offset + 100));
          if (run !== generation || !visible()) return;
          for (const key of keys.slice(offset, offset + 100)) {
            const record = values[key], href = key.slice(prefix.length);
            if (record?.version !== 1 || !Number.isSafeInteger(record.revision) || !Array.isArray(record.rules) || !record.rules.length) continue;
            let url;
            try { url = new URL(href); } catch { continue; }
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
            const li = document.createElement('li'), details = document.createElement('div'), link = document.createElement('a');
            link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
            link.textContent = url.host + url.pathname + url.search; link.dataset.i18nIgnore = '';
            const count = document.createElement('small');
            count.textContent = words('规则数量') + ' · ' + record.rules.length;
            const reset = document.createElement('button'); reset.type = 'button'; reset.className = 'button quiet compact-button';
            reset.textContent = words('移除适配');
            reset.addEventListener('click', async () => {
              if (!confirm(words('移除这篇论文的网页适配？重新打开原文后生效。') + '\n' + link.textContent)) return;
              reset.disabled = true;
              try {
                await navigator.locks.request(key, async () => {
                  const current = (await storage.get(key))[key];
                  if (current?.version !== 1 || current.revision !== record.revision) throw Error(words('本页适配已变化，请重新检查。'));
                  await storage.set({[key]: {version: 1, revision: current.revision + 1, rules: []}});
                });
                await refresh();
              } catch (error) { reset.disabled = false; status.textContent = error.message; }
            });
            details.append(link, count); li.append(details, reset); rows.append(li);
          }
        }
        if (run !== generation || !visible()) return;
        const any = rows.childElementCount > 0; list.replaceChildren(rows);
        status.textContent = any ? '' : words('暂无单篇论文适配。');
      } catch (error) {
        if (run === generation) status.textContent = words('读取失败') + ' · ' + error.message;
      }
    }
    section.addEventListener('toggle', refresh);
    window.addEventListener('brevess-settings-pagechange', refresh);
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && visible() && Object.keys(changes).some(key => key.startsWith(prefix))) void refresh();
    });
  }
  root.BrevessPageRuleSettings = {mount};
})(globalThis);
