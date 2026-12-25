(function (root) {
  'use strict';
  async function open() {
    const token = decodeURIComponent(location.hash.slice(1));
    if (!token || parent === window) throw Error('请在 BREVESS 的假说梳理或图表梳理中打开。');
    if (!root.MechanismStudio.figureWorkspace) {
      const client = parent.connectHypothesisStudio(token, window);
      window.addEventListener('hashchange', () => client.remount());
      window.addEventListener('pageshow', event => { if (event.persisted) client.remount(); });
      return client;
    }
    const adapter = root.BrevessFigureStudio;
    let snapshot, watch;
    async function request(kind, args = {}) {
      const response = await chrome.runtime.sendMessage({
        type: 'BREVESS_MECHANISM_DRAWING',
        kind,
        sessionId: token,
        contextKey: snapshot?.contextKey,
        ...args
      });
      if (!response?.success) throw Error(response?.code || '当前文献已关闭，请从解图模块重新打开。');
      return response;
    }
    function record(v) {
      if (snapshot && v.revision < snapshot.revision) v = snapshot;
      snapshot = v;
      return { graph: adapter.project(v), revision: v.revision, canUndo: v.canUndo, canRedo: v.canRedo };
    }
    async function read() {
      return record((await request('studioRead')).snapshot);
    }
    const send = async (kind, args) => record((await request(kind, args)).snapshot);
    window.addEventListener('message', (e) => {
      if (e.source === parent && e.data === 'brevess:refresh-mechanism') watch?.();
    });
    return {
      read,
      sidebarDrag: {
        type: root.SciLLM.MECHANISM_EVIDENCE_DRAG_MIME,
        resolve: value => root.SciLLM.mechanismDraggedSourceId(value, snapshot.contextKey)
      },
      subscribe(fn) {
        watch = fn;
      },
      tools() {
        parent.postMessage('brevess:mechanism-tools', '*');
      },
      close() {
        void request('close');
      },
      askFigureMap(expectedRevision) {
        return request('studioAskFigureMap', {expectedRevision});
      },
      async mergePaper(expectedRevision, selection) {
        const {paper} = await request('studioMergePaper', {expectedRevision});
        // Share identity only. The destination must resolve the live workspace
        // again and obtain explicit confirmation before making any change.
        const key = 'paper-merge=' + crypto.randomUUID();
        await chrome.storage.session.set({[key]:{...paper, selection}});
        try {
          await chrome.tabs.create({url:chrome.runtime.getURL('workbench/index.html#' + key)});
        } catch (error) {
          await chrome.storage.session.remove(key);
          throw error;
        }
      },
      locate(src) {
        return src.kind === 'figure'
          ? request('locateFigure', { figureId: src.figureId })
          : request('locateEvidence', {
              source: { figureId: src.figureId, blockId: src.blockId || '', panelIds: src.panelIds || [] }
            });
      },
      travel: (redo, revision) =>
        send('command', { expectedRevision: revision, command: { type: redo ? 'redo' : 'undo' } }),
      async write(graph, revision) {
        if (revision !== snapshot.revision) throw Error('文献修订已变化，请重新读取。');
        const existing = new Map(snapshot.sources.map((s) => [s.id, s]));
        for (const s of graph.sources.filter((s) => s.kind === 'block' && !s.missing)) {
          const prev = existing.get(s.id);
          const mutation = !prev
            ? {
                type: 'add_manual_evidence_block',
                figureId: s.figureId,
                block: {
                  id: s.blockId,
                  panelIds: s.panelIds,
                  title: s.title,
                  method: s.method || '',
                  observation: s.observations[0].text,
                  upstreamContext: s.observations[0].condition || '',
                  conclusion: s.summary || ''
                }
              }
            : root.MechanismStudio.figureWorkspace.projectSource(prev).title !== s.title
              ? {
                  type: 'update_evidence_block',
                  figureId: s.figureId,
                  blockId: s.blockId,
                  field: 'displayName',
                  value: s.title === '名称已清空' ? '' : s.title
                }
              : null;
          if (mutation) return send('studioMaterial', { expectedRevision: revision, mutation });
        }
        return send('command', { expectedRevision: revision, command: adapter.command(snapshot, graph) });
      }
    };
  }
  root.BrevessStudioHost = { open };
})(globalThis);
