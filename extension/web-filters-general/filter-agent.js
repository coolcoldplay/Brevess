(function (g, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object') module.exports = api;
  g.WFGFilterAgent = api;
})(globalThis, function () {
  'use strict';

  // Agent connections belong to the side panel. A one-use port keeps prompts,
  // responses and images private to the panel that submitted this exact RUN.
  const prefix = 'brevess-filter:';
  const changed = () => Error('PAGE_CHANGED');
  const sameDocument = (a, b) => !!a && !!b && a.tabId === b.tabId &&
    a.navigationUrl === b.navigationUrl && a.documentKey === b.documentKey &&
    !!a.browserDocumentId && a.browserDocumentId === b.browserDocumentId;

  function installWorker(browser) {
    const ports = new Map(), runtime = browser.runtime;
    runtime.onConnect?.addListener(port => {
      if (!port.name?.startsWith(prefix)) return;
      const sender = port.sender, key = port.name.slice(prefix.length);
      if (sender?.id !== runtime.id || sender.tab || (sender.frameId ?? 0) !== 0 ||
          sender.url?.split(/[?#]/)[0] !== runtime.getURL('popup.html') ||
          !/^[a-f0-9-]{36}$/i.test(key) || ports.has(key)) {
        port.disconnect();
        return;
      }
      const entry = {port, closed: false};
      ports.set(key, entry);
      port.onDisconnect.addListener(() => {
        void runtime.lastError;
        entry.closed = true;
        if (ports.get(key) === entry) ports.delete(key);
      });
      // Chromium side panels sometimes omit sender.documentId. Require one
      // matching live SIDE_PANEL and bind both the port and RUN to that context.
      void runtime.getContexts({contextTypes:['SIDE_PANEL']}).then(contexts => {
        if (entry.closed) return;
        const matching = contexts.filter(c => c.documentUrl === sender.url &&
          (!sender.documentId || sender.documentId === c.documentId));
        if (matching.length !== 1 || !matching[0].documentId) {port.disconnect(); return;}
        entry.documentId = matching[0].documentId;
        port.postMessage({kind: 'ready'});
      }).catch(() => {if (!entry.closed) port.disconnect();});
    });

    // This factory is passed in memory, never accepted as a message property.
    return function bind(request, sender, ctx, st, ensureCurrent) {
      const entry = ports.get(request?.ticket);
      if (!entry?.documentId || !st.documentId || entry.documentId !== ctx.documentId ||
          (sender.documentId && sender.documentId !== entry.documentId) ||
          entry.port.sender.url !== sender.url || !request.model || typeof request.model !== 'string' ||
          !/^(?:codex-local|deepseek-harness|client:[a-z0-9_.-]+)$/i.test(request.source)) {
        throw Error('FILTER_AGENT_UNAVAILABLE');
      }
      ports.delete(request.ticket);
      const reasoningEffort = typeof request.reasoningEffort === 'string' ? request.reasoningEffort.slice(0,40) : 'auto';
      const document = {tabId: st.tabId, navigationUrl: st.url, documentKey: st.documentKey, browserDocumentId: st.documentId};
      return async ({sources, assertCurrent}) => {
        const {port} = entry;
        async function* generateTextStream({systemPrompt, userPrompt, images, maxOutputTokens, signal}) {
          const id = crypto.randomUUID(), queue = [];
          let wake, done = false;
          const receive = message => {
            if (message.id !== id || !message.event) return;
            queue.push(message.event);
            wake?.();
          };
          const cancel = () => wake?.();
          await assertCurrent();
          await ensureCurrent();
          if (entry.closed || signal.aborted) throw Error('MODEL_CANCELLED');
          port.onMessage.addListener(receive);
          port.onDisconnect.addListener(cancel);
          signal.addEventListener('abort', cancel, {once: true});
          try {
            port.postMessage({kind: 'generate', id, document, sources, systemPrompt, userPrompt, images, maxOutputTokens});
            while (!done) {
              if (!queue.length && !entry.closed && !signal.aborted) await new Promise(resolve => {wake = resolve;});
              if (signal.aborted || entry.closed) throw Error('MODEL_CANCELLED');
              const event = queue.shift();
              if (event.type === 'blocked') throw Error('MODEL_FILTER_AGENT_BLOCKED');
              done = ['completed', 'error', 'cancelled'].includes(event.type);
              if (event.type === 'completed') await ensureCurrent();
              yield event;
            }
          } finally {
            signal.removeEventListener('abort', cancel);
            port.onMessage.removeListener(receive);
            port.onDisconnect.removeListener(cancel);
            if (!done && !entry.closed) port.postMessage({kind: 'cancel', id});
          }
        }
        return {adapter: {generateTextStream}, actualRoute: {providerId: request.source, model: request.model,
          reasoningEffort, reasoningEnabled: !['auto','none','off','disabled'].includes(reasoningEffort)},
          supportsVision: request.supportsVision === true, maxCharacters: 80000, maxOutputTokens: 8192};
      };
    };
  }

  async function runInPanel({browser, controls, page, current, submit}) {
    const selected = controls.route(), choice = await controls.choice();
    if (!selected || !choice?.info?.transport?.streamTurn || !choice.model ||
        choice.source !== selected.source || choice.profileId !== selected.profileId) throw Error('FILTER_AGENT_UNAVAILABLE');
    const {source, model, reasoningEffort} = choice;
    if (!sameDocument(page, current())) throw changed();
    const ticket = crypto.randomUUID(), runtime = browser.runtime;
    const port = runtime.connect({name: prefix + ticket});
    let active, closed = false, timer, ready, failed;
    const connected = new Promise((resolve, reject) => {
      ready = resolve;
      failed = () => reject(Error('FILTER_AGENT_UNAVAILABLE'));
      timer = setTimeout(failed, 5000);
    });
    function close() {
      closed = true;
      active?.controller.abort();
      failed();
    }
    const post = (id, event) => {
      if (!closed && active?.id === id && !active.controller.signal.aborted) port.postMessage({id, event});
    };
    async function generate(message) {
      const {id, document, sources, systemPrompt, userPrompt, images = [], maxOutputTokens} = message;
      if (active) return;
      const controller = new AbortController(), {signal} = controller;
      active = {id, controller};
      let dispatched = false;
      const valid = () => !closed && !signal.aborted && sameDocument(page, document) && sameDocument(page, current());
      try {
        if (!valid() || !Array.isArray(sources) || !sources.includes(page.navigationUrl)) throw changed();
        const policy = await runtime.sendMessage({type: 'BREVESS_OUTBOUND_PERMISSION', sources});
        if (!valid() || !policy?.allowed || policy.minimize) throw changed();
        const units = new TextEncoder().encode(userPrompt + systemPrompt).length +
          images.reduce((n, image) => n + (image.dataUrl?.length || 0), 8192);
        const permitted = await runtime.sendMessage({type: 'BREVESS_ARTICLE_AGENT_DISPATCH', tabId: page.tabId,
          documentId: page.browserDocumentId, sources, units});
        if (!valid() || !permitted?.allowed || permitted.minimize) throw changed();
        const now = await controls.choice();
        if (!valid() || now?.source !== source || now.model !== model || now.profileId !== choice.profileId ||
            now.reasoningEffort !== reasoningEffort || now.info?.transport !== choice.info.transport) throw changed();
        dispatched = true;
        for await (const event of choice.info.transport.streamTurn({model, reasoningEffort, systemPrompt, userPrompt,
          images, signal, ephemeral: true, maxOutputTokens, timeoutMs: 120000})) {
          if (!valid()) throw changed();
          // Never forward model tool calls, raw provider errors or hidden reasoning.
          if (['usage','metadata'].includes(event.type) && event.usage) post(id, {type:event.type, usage:event.usage});
          if (event.type === 'text_delta') post(id, {type: event.type, text: event.text});
          if (event.type === 'completed') {
            post(id, {type: event.type, finishReason: event.finishReason, usage: event.usage});
            return;
          }
          if (event.type === 'error' || event.type === 'cancelled') {
            post(id, {type: event.type, error: {code: event.error?.code}});
            return;
          }
        }
        post(id, {type: 'error', error: {code: 'INVALID_RESPONSE'}});
      } catch (error) {
        post(id, dispatched && valid() ? {type:'error',error:{code:error?.code}} : {type:'blocked'});
      } finally {
        if (active?.id === id) active = null;
      }
    }
    port.onDisconnect.addListener(() => {void runtime.lastError; close();});
    port.onMessage.addListener(message => {
      if (message.kind === 'ready') ready();
      if (message.kind === 'generate') void generate(message);
      if (message.kind === 'cancel' && active?.id === message.id) active.controller.abort();
    });
    try {
      await connected;
      clearTimeout(timer);
      if (closed || !sameDocument(page, current())) throw changed();
      const supportsVision = choice.info.models?.find(item => item.id === model)?.supportsVision !== false;
      return await submit({ticket, source, model, reasoningEffort, supportsVision});
    } finally {
      clearTimeout(timer);
      close();
      port.disconnect();
    }
  }

  return {installWorker, runInPanel};
});
