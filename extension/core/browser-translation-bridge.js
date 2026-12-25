// A reader port owns one browser Translator session. Closing the tab or stopping
// the reader cancels its native work without affecting another document.
(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BrevessBrowserTranslation = api;
})(globalThis, function factory() {
  'use strict';
  const channel = 'brevess-browser-translation-v1';
  const localError = (code, message) => Object.assign(new Error(message), {code});
  const disconnected = () => new DOMException('Browser translation session disconnected.', 'InvalidStateError');
  function client(runtime) {
    function connect() {
      const port = runtime.connect({name: channel});
      let closed = false, sequence = 0;
      const pending = new Map();
      function close() {
        if (closed) return;
        closed = true;
        for (const task of pending.values()) task.finish(disconnected());
        try { port.disconnect(); } catch { /* Extension or tab already closed. */ }
      }
      port.onDisconnect.addListener(() => { void runtime.lastError; close(); });
      port.onMessage.addListener(event => {
        const task = pending.get(event?.id);
        if (!task) return;
        if (event.progress) { task.progress?.(event.progress); return; }
        if (event.error) {
          const error = new Error(event.error.message);
          error.name = event.error.name;
          if (event.error.code) error.code = event.error.code;
          task.finish(error);
        } else task.finish(null, event.value);
      });
      function request(action, input, signal, progress) {
        if (closed) return Promise.reject(disconnected());
        return new Promise((resolve, reject) => {
          const id = ++sequence;
          const finish = (error, value) => {
            pending.delete(id);
            clearInterval(heartbeat);
            signal?.removeEventListener('abort', cancel);
            if (error) reject(error); else resolve(value);
          };
          const cancel = () => {
            try { port.postMessage({action:'cancel', id}); } catch { /* Already closed. */ }
            finish(new DOMException('Browser translation cancelled.', 'AbortError'));
          };
          // Edge can spend over 30 seconds preparing a language pack before
          // reporting progress. Keep only outstanding requests alive in MV3.
          const heartbeat = setInterval(() => {
            try { port.postMessage({action:'pending', id}); } catch { close(); }
          }, 20000);
          pending.set(id, {finish, progress});
          if (signal?.aborted) { cancel(); return; }
          signal?.addEventListener('abort', cancel, {once:true});
          try { port.postMessage({id, action, ...input}); } catch (error) { finish(error); }
        });
      }
      return {request, close};
    }
    return {
      async availability(pair, signal) {
        const connection = connect();
        try { return await connection.request('availability', pair, signal); }
        finally { connection.close(); }
      },
      async create({sourceLanguage, targetLanguage, signal, monitor}) {
        const connection = connect();
        let onProgress;
        monitor?.({addEventListener(type, callback) { if (type === 'downloadprogress') onProgress = callback; }});
        try { await connection.request('create', {sourceLanguage, targetLanguage}, signal, event => onProgress?.(event)); }
        catch (error) {
          connection.close();
          if (error.name === 'NotAllowedError') {
            throw localError('BROWSER_SETUP_REQUIRED', 'Prepare the language pack in a visible extension tab.');
          }
          throw error;
        }
        return {
          implementation: 'browser-extension',
          translate(text, options = {}) { return connection.request('translate', {text}, options.signal); },
          destroy: connection.close
        };
      }
    };
  }
  function install(runtime, native) {
    runtime.onConnect.addListener(port => {
      if (port.name !== channel) return;
      const sender = port.sender;
      if (sender?.id !== runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
          (!/^https?:\/\//i.test(sender.url || '') && sender.url?.split(/[?#]/u)[0] !== runtime.getURL?.('pdf-reader.html'))) { port.disconnect(); return; }
      let session, running, closed = false;
      const post = message => { if (!closed) { try { port.postMessage(message); } catch { /* Tab closed. */ } } };
      port.onDisconnect.addListener(() => {
        closed = true;
        running?.controller.abort();
        session?.destroy();
      });
      port.onMessage.addListener(async message => {
        const {action, id, sourceLanguage, targetLanguage, text} = message || {};
        if (!Number.isSafeInteger(id) || id < 1) return;
        if (action === 'pending') return;
        if (action === 'cancel') { if (running?.id === id) running.controller.abort(); return; }
        const controller = new AbortController();
        try {
          if (running) throw disconnected();
          running = {id, controller};
          // A long-lived port can outlast a change to the current page's rule.
          if (globalThis.BrevessPageAccess) {
            const tab = await globalThis.chrome?.tabs?.get?.(sender.tab.id);
            await globalThis.BrevessPageAccess.assertAI(tab?.url || sender.url);
          }
          if (closed || controller.signal.aborted) return;
          if (!native?.create || !native?.availability) {
            throw localError('API_UNAVAILABLE', 'The browser does not expose Translator in this extension.');
          }
          let value;
          if (action === 'translate') {
            if (!session) throw disconnected();
            if (typeof text !== 'string' || !text.trim() || text.length > 4096) throw new TypeError('Invalid translation input.');
            value = await session.translate(text, {signal:controller.signal});
          } else {
            if (!((sourceLanguage === 'en' && targetLanguage === 'zh') || (sourceLanguage === 'zh' && targetLanguage === 'en'))) {
              throw new TypeError('Invalid translation language pair.');
            }
            const pair = {sourceLanguage, targetLanguage};
            if (action === 'availability') value = await native.availability(pair);
            else if (action === 'create' && !session) {
              const created = await native.create({...pair, signal:controller.signal, monitor(monitor) {
                monitor.addEventListener('downloadprogress', ({loaded, total}) => post({id, progress:{loaded, total}}));
              }});
              if (closed || controller.signal.aborted) { created.destroy(); return; }
              session = created;
              value = true;
            } else throw new TypeError('Invalid browser translation operation.');
          }
          post({id, value});
        } catch (error) {
          post({id, error:{name:String(error.name || 'Error'), code:typeof error.code === 'string' ? error.code : '',
            message:action === 'translate' ? 'Browser translation failed.' : String(error.message || '').slice(0, 300)}});
        } finally { if (running?.controller === controller) running = null; }
      });
    });
  }
  return {client, install};
});
