(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory() {
  function capturePanelContext(activeContext = {}, taskToken = 0) {
    return Object.freeze({
      tabId: Number(activeContext?.tabId),
      key: String(activeContext?.key || ''),
      tabContextSequence: Number(activeContext?.tabContextSequence) || 0,
      taskToken: Number(taskToken) || 0
    });
  }

  function isCurrentPanelContext(activeContext = {}, capturedContext = {}, taskToken) {
    if (!capturedContext?.key || !Number.isInteger(capturedContext?.tabId)) return false;
    if (activeContext?.activated !== true) return false;
    if (Number(activeContext?.tabId) !== Number(capturedContext.tabId)) return false;
    if (String(activeContext?.key || '') !== String(capturedContext.key || '')) return false;
    if (Number(activeContext?.tabContextSequence) !==
        Number(capturedContext.tabContextSequence)) return false;
    return taskToken === undefined || Number(taskToken) === Number(capturedContext.taskToken);
  }

  function guardPanelMutation(isCurrent, mutation) {
    return value => {
      if (!isCurrent?.()) return false;
      mutation?.(value);
      return true;
    };
  }

  function selectedWebFigureIdentity(snapshot, ids) {
    if (!snapshot?.documentId || !snapshot.title || !/^https?:\/\//i.test(snapshot.url) ||
        snapshot.documentGeneration != null || !Array.isArray(ids) || !ids.length) return '';
    const byId = new Map();
    for (const figure of snapshot.figures?.figures || []) {
      byId.set(figure.figureId, byId.has(figure.figureId) ? null : figure);
    }
    const selection = [];
    for (const id of ids) {
      const figure = byId.get(id);
      if (!figure?.caption) return '';
      selection.push([id, figure.figureLabel, figure.sourceKind, figure.caption, figure.panelHints || [], figure.sourceUrl || '']);
    }
    return JSON.stringify([snapshot.documentId, snapshot.url, snapshot.title, selection]);
  }

  // A first workspace admission can advance the local lifecycle inside a
  // read. A new paper, a different workspace generation or a changed Figure
  // must still require a new click. A PDF generation is never interchangeable.
  function sameWebFigureSource(before, after) {
    const figures = before?.figures?.figures;
    if (!before?.documentHash || after?.documentHash !== before.documentHash ||
        !Array.isArray(figures) || !figures.length || figures.length !== after?.figures?.figures?.length) return false;
    const ids = figures.map(figure => figure.figureId);
    const identity = selectedWebFigureIdentity(before, ids);
    if (!identity || identity !== selectedWebFigureIdentity(after, ids)) return false;
    const source = snapshot => JSON.stringify([
      snapshot.figures.figures.map(f => [f.figureId, f.sourceMaterialId, f.imageAssetPath, f.imageSha256,
        f.sourceFingerprint, f.nativeTiffSource?.sourceUrl, f.panelInventoryBinding]),
      (snapshot.figures.supplemental?.materials || []).map(m => [m.materialId, m.url])
    ]);
    return source(before) === source(after);
  }

  return {
    capturePanelContext,
    isCurrentPanelContext,
    selectedWebFigureIdentity,
    sameWebFigureSource,
    guardPanelMutation
  };
});
