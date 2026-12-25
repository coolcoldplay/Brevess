(function attach(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(root) {
  'use strict';
  function createMechanismDrawingPanel(options) {
    const shared = options.shared || root.SciLLM;
    let owner = null, history = null, generation = 0, lastFingerprint = '';
    const chatGuards = new WeakMap();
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
            const guard = chatGuards.get(command);
            if (guard) await guard.authorize();
            guard?.assertCurrent();
            return options.persist({ type: 'apply_mechanism_canvas_command', command,
              ...(guard ? { expectedRevision } : {}) }, options.getContext(), guard);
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
    // The Q&A service works against the article's own canvas. The model never
    // receives a session ID, a persistence target, or a generic canvas command.
    function readFigureMap() {
      const context = options.getContext(), draft = options.getDraft();
      if (!draft?.mechanismChain?.nodes?.length) return null;
      const binding = draft.binding;
      if (!binding?.workspaceId || binding.workspaceId !== context.workspaceId ||
          binding.workspaceGeneration !== context.workspaceGeneration ||
          !Number.isSafeInteger(draft.revision) || !draft.mechanismChain.initialized) {
        throw Error('图表梳理尚未与当前文献同步。');
      }
      const { nodes, edges, drawing } = getView();
      if (nodes.length !== draft.mechanismChain.nodes.length || edges.length !== draft.mechanismChain.edges?.length) {
        throw Error('图表梳理未能完整读取，请刷新核对。');
      }
      return { nodes, edges, studio: drawing.studio || {}, binding: { ...binding },
        sessionId: current() ? owner.sessionId : '',
        revision: draft.revision, workspaceLifecycle: context.workspaceLifecycle,
        contextKey: shared.mechanismDrawingContextKey(context) };
    }
    async function applyFigureMapEdge(command, before, permission) {
      if (!['add_edge','update_edge','remove_edge'].includes(command?.type)) throw Error('仅可调整图表梳理的连线。');
      const assertCurrent = () => {
        permission.assertCurrent();
        if ((before.sessionId && before.sessionId !== owner?.sessionId) ||
            before.contextKey !== shared.mechanismDrawingContextKey(options.getContext()) ||
            before.revision !== options.getDraft()?.revision) throw Error('图表梳理已变化，请重新读取。');
      };
      assertCurrent();
      await permission.authorize();
      assertCurrent();
      // Share the live history so the ordinary Undo button reverses this edit.
      if (!current()) await open();
      assertCurrent();
      const active = history;
      if (!current() || !active || active.isBusy()) throw Error('图表梳理正在编辑，请稍后重试。');
      chatGuards.set(command, { authorize: permission.authorize, assertCurrent() {
        assertCurrent();
        if (history !== active || !current()) throw Error('图表梳理已关闭或切换。');
      } });
      try {
        const after = await active.run(command, before.revision);
        permission.assertCurrent();
        if (history !== active || !current() || !after.canUndo || after.revision !== before.revision + 1) {
          throw Error('未能确认图表梳理保存结果，请刷新核对。');
        }
        sync();
        return after;
      } finally { chatGuards.delete(command); }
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
      if (message.kind === 'studioMergePaper' && studio) {
        await options.flushEdits();
        const draft = options.getDraft(), binding = draft?.binding;
        if (!stillCurrent() || requestedHistory.isBusy() || !binding?.workspaceId ||
            binding.workspaceId !== owner.context.workspaceId ||
            binding.workspaceGeneration !== owner.context.workspaceGeneration ||
            draft.revision !== message.expectedRevision) {
          return { success:false, code:'MECHANISM_DRAWING_REVISION_CHANGED' };
        }
        return { success:true, paper:{
          workspaceId:binding.workspaceId, workspaceGeneration:binding.workspaceGeneration,
          revision:draft.revision, title:options.getTitle?.() || ''
        }};
      }
      if (message.kind === 'studioAskFigureMap' && studio && typeof options.askFigureMap === 'function') {
        await options.flushEdits();
        if (!stillCurrent() || options.getDraft()?.revision !== message.expectedRevision) {
          return { success: false, code: 'MECHANISM_DRAWING_REVISION_CHANGED' };
        }
        return options.askFigureMap(requestedOwner.context);
      }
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
    return Object.freeze({ open, close, sync, handle, accepts, bindMaterialDrag, readFigureMap, applyFigureMapEdge });
  }
  return { createMechanismDrawingPanel };
});
