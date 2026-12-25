// Keep researcher-authored text inside the embedded extension-origin editor.
(() => {
  const clientName = 'brevess-private-text-client', viewName = 'brevess-private-text-view';
  const editorUrl = chrome.runtime.getURL('core/private-editor.html');
  const sessions = new Map();
  chrome.runtime.onConnect.addListener(port => {
    if (![clientName, viewName].includes(port.name)) return;
    const sender = port.sender || {};
    const isClient = port.name === clientName;
    if (sender.id !== chrome.runtime.id || !Number.isInteger(sender.tab?.id) || !sender.documentId ||
        (isClient ? !/^(https?|file):/i.test(sender.url || '') : sender.url?.split(/[?#]/)[0] !== editorUrl)) {
      port.disconnect(); return;
    }
    let session, key;
    const post = (target, message) => { try { target?.postMessage(message); } catch {} };
    port.onMessage.addListener(async message => {
      if (!session && message?.type === 'bind') {
        if (!/^[a-f0-9-]{36}$/i.test(message.key || '')) return;
        key = message.key;
        if (isClient) {
          if (sessions.has(key)) return;
          session = { client: port, tabId: sender.tab.id, frameId: sender.frameId, documentId: sender.documentId, views: new Set() };
          sessions.set(key, session); post(port, { type:'ready' });
        } else {
          const pending = sessions.get(key);
          if (!pending) { port.disconnect(); return; }
          if (!sender.frameId || pending.tabId !== sender.tab.id) return;
          // A web-accessible extension iframe may be omitted from webNavigation.
          // Chrome authenticates the view URL and tab. The content script sends
          // its one-time capability directly to that iframe's extension origin.
          const owner = await chrome.webNavigation.getFrame({tabId:pending.tabId, frameId:pending.frameId}).catch(() => null);
          if (owner?.documentId !== pending.documentId) return;
          if (sessions.get(key) !== pending) return;
          session = pending; session.views.add(port); post(session.client, { type:'load' });
        }
        return;
      }
      if (!session || sessions.get(key) !== session) return;
      if (isClient) {
        if (message.type === 'read') {
          const view = session.lastWriter || session.views.values().next().value;
          if (view) post(view,message);
          else post(port,{type:'value',id:message.id});
        } else if (['present','focus'].includes(message.type)) {
          for (const view of session.views) post(view,message);
        }
      } else if (message.type === 'figureNoteCommand' && ['save','cancel'].includes(message.command)) {
        post(session.client, { type:'figureNoteCommand', command:message.command });
      } else if (message.type === 'value' && message.unready) {
        post(session.client,{type:'value',id:message.id});
      } else if (['input','value'].includes(message.type) && typeof message.value === 'string' && message.value.length <= 10000) {
        if (message.type === 'input') {
          session.lastWriter = port;
          for (const view of session.views) if (view !== port) post(view,{type:'mirror',value:message.value});
        }
        post(session.client,message);
      }
    });
    port.onDisconnect.addListener(() => {
      if (!session) return;
      if (isClient) {
        sessions.delete(key);
        for (const view of session.views) { try { view.disconnect(); } catch {} }
      } else {
        session.views.delete(port);
        if (session.lastWriter === port) session.lastWriter = null;
        if (!session.views.size) post(session.client,{type:'viewClosed'});
      }
    });
  });
})();
