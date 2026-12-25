(function (root, build) {
  'use strict';
  if (root.BrevessPageAccess) return;
  const api = build(root);
  if (typeof module === 'object' && module.exports) module.exports = { createPageAccess: build };
  else root.BrevessPageAccess = api;
})(globalThis, function createPageAccess(root) {
  'use strict';
  const browser = root.chrome;
  const prefix = 'brevessPageAccessV1:';
  const content = !!root.document && !/^(?:chrome|safari-web|moz)-extension:$/.test(root.location?.protocol);
  const valid = mode => ['normal', 'ai', 'all'].includes(mode);
  function identity(value) {
    try {
      const url = new URL(value);
      if (!['https:', 'http:', 'file:'].includes(url.protocol)) return '';
      url.username = url.password = '';
      url.hash = '';
      return url.href;
    } catch { return ''; }
  }
  // Store no plaintext address or query string. Each rule is independent,
  // so concurrent updates in different browser windows do not overwrite it.
  async function keyFor(url) {
    const bytes = new TextEncoder().encode(url);
    const digest = await root.crypto.subtle.digest('SHA-256', bytes);
    return prefix + Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
  }
  async function read(value) {
    if (content) {
      // Content worlds cannot read trusted storage. Even a child frame can
      // ask only for its own top-level tab's mode, never for another URL.
      const response = await browser.runtime.sendMessage({type:'BREVESS_PAGE_ACCESS_GET'});
      if (!valid(response?.mode)) throw new Error('当前网页权限暂不可用');
      return response.mode;
    }
    const url = identity(value);
    if (!url) return 'normal';
    const key = await keyFor(url);
    const mode = (await browser.storage.local.get(key))[key];
    return valid(mode) ? mode : 'normal';
  }
  async function write(value, mode) {
    const url = identity(value);
    if (content || !url || !valid(mode)) throw new Error('无法设置此网页的权限');
    const key = await keyFor(url);
    if (mode === 'normal') await browser.storage.local.remove(key);
    else await browser.storage.local.set({[key]: mode});
  }
  function onChange(callback) {
    const listener = (changes, area) => {
      if (area === 'local' && Object.keys(changes).some(key => key.startsWith(prefix))) callback();
    };
    browser.storage.onChanged.addListener(listener);
    return () => browser.storage.onChanged.removeListener(listener);
  }
  function denied(mode) {
    return Object.assign(new Error(mode === 'all' ? '当前网页已禁用 BREVESS' : '当前网页已禁用 AI 功能'),
      {code: mode === 'all' ? 'PAGE_DISABLED' : 'PAGE_AI_DISABLED'});
  }
  async function assertEnabled(value) {
    if (await read(value) === 'all') throw denied('all');
  }
  async function assertAI(sources) {
    const urls = [...new Set([].concat(sources || []).map(identity).filter(Boolean))];
    if (!urls.length) return;
    if (content) {
      const mode = await read();
      if (mode !== 'normal') throw denied(mode);
      return;
    }
    const keys = await Promise.all(urls.map(keyFor));
    const stored = await browser.storage.local.get(keys);
    for (const key of keys) {
      if (stored[key] === 'ai' || stored[key] === 'all') throw denied(stored[key]);
    }
  }

  let mode = content ? null : 'normal', sequence = 0;
  const listeners = new Set();
  function notify(fn, current, previous) {
    try { Promise.resolve(fn(current, previous)).catch(() => {}); } catch {}
  }
  async function refresh() {
    const ticket = ++sequence;
    const next = await read(root.location.href).catch(() => 'all');
    if (ticket !== sequence || mode === next) return;
    const previous = mode;
    mode = next;
    for (const fn of listeners) notify(fn, mode, previous);
  }
  function observePage(callback) {
    listeners.add(callback);
    if (mode !== null) notify(callback, mode, null);
    return () => listeners.delete(callback);
  }
  if (content && browser?.runtime?.id) {
    browser.runtime.onMessage.addListener((msg, sender) => {
      if (sender.id === browser.runtime.id && msg?.action === 'brevessPageAccessChanged') void refresh();
    });
    root.addEventListener('pageshow', event => { if (event.persisted) void refresh(); });
    void refresh();
  }
  return { identity, read, write, onChange, assertEnabled, assertAI, observePage, get mode() { return mode; } };
});
