(function attach(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(root) {
  'use strict';
  function createMechanismDrawingPanel(options) {
    const shared = options.shared || root.SciLLM;
    let owner = null, history = null, generation = 0, lastFingerprint = '';
    function current() {
      return owner && owner.contextKey === shared.mechanismDrawingContextKey(options.getContext());
    }
    function getView() {
      return { ...shared.createMechanismCanvasView(options.getDraft(), { figures: options.getFigures() }),
        contextKey: owner?.contextKey || '', sessionId: owner?.sessionId || '' };
    }
    function studioView(snapshot) {
      const draft=options.getDraft() || {}, materialFigures={};
      for(const [key,figure] of Object.entries(draft.figures || {})){
        const panels={};
        for(const [id,p] of Object.entries(figure.panels || {})){
          panels[id]=Object.fromEntries(['panelId','displayName','purpose','localInference','directObservation','experimentalMethods'].filter(k=>p[k]!==undefined).map(k=>[k,p[k]]));
        }
        materialFigures[key]={figureId:figure.figureId || key,figureLabel:figure.figureLabel,isSupplemental:figure.isSupplemental,overview:figure.overview,panels};
      }
      const sources=snapshot.sources.map(source=>{
        const block=draft.figures?.[source.figureId]?.evidenceBlocks?.find(row=>row.id===source.blockId);
        const field=block?.upstreamContext;
        return {...source,condition:typeof field==='string'?field:field?.value||''};
      });
      return {...snapshot,sources,materialFigures,paperUrl:owner?.context?.workspaceCanonicalUrl || '',articleTitle:options.getTitle?.() || '当前文献'};
    }
    function send(action, snapshot) {
      if (!owner) return Promise.resolve(null);
      return options.send(owner.context.tabId, { action, sessionId: owner.sessionId,
        contextKey: owner.contextKey, workspaceTarget: owner.target, ...(snapshot ? { snapshot } : {}) });
    }
    function close() {
      generation += 1;
      if (owner) void send('closeMechanismDrawing').catch(() => null);
      history?.close(); history = null; owner = null; lastFingerprint = '';
    }
    async function open() {
      const intentContextKey = shared.mechanismDrawingContextKey(options.getContext());
      const intentGeneration = generation;
      await options.flushEdits();
      if (intentGeneration !== generation || intentContextKey !== shared.mechanismDrawingContextKey(options.getContext())) {
        throw new Error('MECHANISM_DRAWING_CONTEXT_CHANGED');
      }
      const context = options.getContext();
      const target = options.getTarget(context);
      const contextKey = shared.mechanismDrawingContextKey(context);
      if (owner?.contextKey !== contextKey) {
        close();
        owner = { context, contextKey, target, sessionId: options.makeId() };
        history = shared.createMechanismDrawingSession({ getView, isCurrent: current,
          async applyCommand(command, { expectedRevision }) {
            const requestedOwner = owner;
            await options.flushEdits();
            if (owner !== requestedOwner || !current()) throw new Error('MECHANISM_DRAWING_CONTEXT_CHANGED');
            if (options.getDraft()?.revision !== expectedRevision) throw new Error('MECHANISM_DRAWING_REVISION_CHANGED');
            return options.persist({ type: 'apply_mechanism_canvas_command', command }, options.getContext());
          } });
      }
      const token = generation;
      const snapshot = history.view();
      const response = await send('openMechanismDrawing', snapshot);
      if (token !== generation) return;
      if (!response?.success) {
        close(); throw new Error(response?.code || 'MECHANISM_DRAWING_OPEN_FAILED');
      }
      lastFingerprint = JSON.stringify(snapshot);
    }
    function sync() {
      if (!owner) return;
      if (!current()) { close(); return; }
      if (history.isBusy()) return;
      const snapshot = history.view();
      const fingerprint = JSON.stringify(snapshot);
      if (fingerprint === lastFingerprint) return;
      lastFingerprint = fingerprint;
      void send('updateMechanismDrawing', snapshot).catch(() => { lastFingerprint = ''; });
    }
    async function handle(message, sender) {
      const requestedOwner = owner, requestedHistory = history, token = generation;
      const stillCurrent = () => requestedOwner === owner && requestedHistory === history && token === generation && current();
      const studio = typeof chrome !== 'undefined' && typeof sender?.url === 'string' &&
        sender.url.split('#')[0] === chrome.runtime.getURL('workbench/mechanism/figure.html');
      if (!owner || message?.sessionId !== owner.sessionId ||
          (message.contextKey !== owner.contextKey && !(studio && message.kind === 'studioRead')) ||
          Number(sender?.tab?.id) !== Number(owner.context.tabId) || !current()) {
        return { success: false, code: 'MECHANISM_DRAWING_CONTEXT_CHANGED' };
      }
      if (message.kind === 'studioRead' && studio) return {success:true,snapshot:studioView(requestedHistory.view())};
      if (message.kind === 'studioMaterial' && studio) {
        try {
          await options.flushEdits();
          if(!stillCurrent() || options.getDraft()?.revision!==message.expectedRevision) throw Error('MECHANISM_DRAWING_REVISION_CHANGED');
          const m=message.mutation;
          if(!m || !['add_manual_evidence_block','update_evidence_block'].includes(m.type) || (m.type==='update_evidence_block' && m.field!=='displayName')) throw Error('MECHANISM_DRAWING_COMMAND_INVALID');
          const result=await options.persist(m,options.getContext());
          if(result?.success===false || result?.stale || !stillCurrent())throw Error('MECHANISM_DRAWING_CONTEXT_CHANGED');
          return {success:true,snapshot:studioView(requestedHistory.view())};
        }catch(e){return {success:false,code:e.code||e.message};}
      }
      if (message.kind === 'close') { close(); return { success: true }; }
      if (message.kind === 'selectEdge') return { success: true };
      if (message.kind === 'locateEvidence') {
        const source = message.source;
        const exists = getView().sources?.some(item => item.figureId === source?.figureId &&
          item.blockId === source?.blockId);
        // Legacy Panel references remain locatable without inventing a block.
        const legacy = !source?.blockId && typeof source?.figureId === 'string' &&
          Array.isArray(source?.panelIds) && source.panelIds.length > 0;
        if (!exists && !legacy) return { success: false, code: 'MECHANISM_EVIDENCE_SOURCE_MISSING' };
        return { success: await options.locateEvidence(source, requestedOwner.context) };
      }
      if (message.kind === 'locateFigure') {
        const figureId = typeof message.figureId === 'string' ? message.figureId : message.figureId?.figureId;
        return { success: await options.locateEvidence({ figureId }, requestedOwner.context) };
      }
      if (message.kind !== 'command' || !message.command || typeof message.command.type !== 'string') {
        return { success: false, code: 'MECHANISM_DRAWING_COMMAND_INVALID' };
      }
      try {
        await options.flushEdits();
        if (!stillCurrent()) throw new Error('MECHANISM_DRAWING_CONTEXT_CHANGED');
        const snapshot = await requestedHistory.run(message.command, message.expectedRevision);
        if (!stillCurrent()) throw new Error('MECHANISM_DRAWING_CONTEXT_CHANGED');
        lastFingerprint = JSON.stringify(snapshot);
        return { success: true, snapshot:studio?studioView(snapshot):snapshot };
      } catch (error) {
        return { success: false, code: error.code || error.message || 'MECHANISM_DRAWING_SAVE_FAILED' };
      }
    }
    function accepts(message, sender) {
      return Boolean(owner && message?.type === 'BREVESS_MECHANISM_DRAWING' &&
        message.sessionId === owner.sessionId &&
        Number(sender?.tab?.id) === Number(owner.context.tabId));
    }
    function bindMaterialDrag(element, figureId, kind, id) {
      element.draggable = true;
      element.addEventListener('dragstart', event => {
        if (!owner || !current() || !event.dataTransfer) {
          event.preventDefault();
          return;
        }
        const figure = options.getDraft()?.figures?.[figureId];
        const exists = kind === 'block'
          ? getView().sources.some(source => source.figureId === figureId && source.blockId === id)
          : kind === 'figure' ? !!figure : !!figure?.panels?.[id];
        if (!exists) {
          event.preventDefault();
          options.status('这项材料尚未同步到当前文献，请等待保存完成后重试。');
          return;
        }
        const payload = kind === 'block' ? { version: 1, figureId, blockId: id }
          : { version: 2, kind, figureId, ...(kind === 'panel' ? { panelId: id } : {}) };
        event.dataTransfer.effectAllowed = 'copy';
        event.dataTransfer.setData(shared.MECHANISM_EVIDENCE_DRAG_MIME,
          JSON.stringify({ ...payload, contextKey: owner.contextKey }));
        event.dataTransfer.setData('text/plain',
          element.querySelector('.workspace-evidence-block-panels')?.textContent || element.textContent);
      });
    }
    return Object.freeze({ open, close, sync, handle, accepts, bindMaterialDrag });
  }
  return { createMechanismDrawingPanel };
});
