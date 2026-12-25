/* Sidebar is a separate extension document. Bind every action to the same
 * active tab before and after the asynchronous reader response. */
(() => {
  const open = document.getElementById('pdfPanelWorkspaceOpen');
  let target, timer, closeTimer, selection, gallery;
  const sizeKey = 'brevessFigurePreviewSize';
  let previewSize, sidebarScreenLeft;
  const pinned = new Map();
  chrome.storage.local.get(sizeKey).then(values=>{if(previewSize===undefined)previewSize=values[sizeKey];}).catch(()=>{});
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local' && sizeKey in changes)previewSize=changes[sizeKey].newValue;});
  function validSize(value) {
    return value && [value.width, value.height].every(n => Number.isInteger(n) && n > 0 && n <= 16384);
  }
  function dismiss(item, soft = false) {
    if (!item) return;
    void sendTabMessage(item.scope.tabId, {
      action: 'hideArticleFigurePreview',
      token: item.token,
      soft,
      expectedDocumentIdentity: item.scope.panelDocumentIdentity || '',
      pageUrl: item.scope.url
    }).catch(() => {});
  }
  function hide() {
    clearTimeout(timer);
    clearTimeout(closeTimer);
    if (!selection?.pinned) dismiss(selection);
    selection = null;
    target = null;
  }
  const view = document.getElementById('workspace-figures');
  const isWeb = (scope) => !scope.pdfMode && !scope.offlineMode && /^(?:https?|file):/.test(scope.url || '');
  function scopeValid(scope) {
    if (!isWeb(scope)) return isCurrentPanelContext(scope);
    const now = capturePanelContext();
    return now.tabId === scope.tabId && now.key === scope.key && now.browserDocumentId === scope.browserDocumentId && isCurrentPanelContext(now);
  }
  let scan, scanTimer;
  function stopScan() {
    clearTimeout(scanTimer);
    scan = null;
  }
  async function scanNext(state) {
    if (scan !== state || view.hidden || !scopeValid(state.scope)) return;
    // Ordinary web cards already reuse the page images. Only the paper
    // gallery needs to prepare full-resolution images for panel detection.
    if (view.querySelector('.brevess-web-media-card')) return stopScan();
    try {
      if (!state.items) state.items = await request(state.scope, 'listWebPanelFigures');
      if (scan !== state || view.hidden) return;
      if (!state.items.length || view.querySelector('.brevess-web-media-card')) {
        stopScan();
        return;
      }
      const item = state.items.shift();
      await request(state.scope, 'warmWebPanelFigure', { figureId: item.figureId, index: item.index });
    } catch (_) {
      /* Individual Figures can be retried in the gallery. */
    }
    if (scan === state && state.items?.length) scanTimer = setTimeout(() => scanNext(state), 400);
  }
  function sync() {
    const scope = capturePanelContext();
    const web = isWeb(scope) && isCurrentPanelContext(scope);
    for (const [token,item] of pinned) if (!scopeValid(item.scope)) {
      dismiss(item);
      pinned.delete(token);
    }
    open.hidden = !scope.pdfMode && !web;
    if (!web || view.hidden || (scan && !scopeValid(scan.scope))) stopScan();
    if (web && !view.hidden && !scan) {
      const state = (scan = { scope, items: null });
      scanTimer = setTimeout(() => scanNext(state), 350);
    }
    if (gallery && !scopeValid(gallery.scope)) gallery = null;
    if ((view.hidden && !selection?.pinned && !target?.closest('#figureQuickNav')) || (selection && !scopeValid(selection.scope))) hide();
  }
  const editionPreviews = new WeakMap();
  function locate(el) {
    const editionTag = el.closest?.('[data-edition-preview]');
    if (editionTag && editionPreviews.has(editionTag)) {
      return { badge: editionTag, figureId: editionTag.dataset.editionPreview, label: '' };
    }
    const badge = el.closest?.(
      '[data-figure-badge],.figure-quick-nav-marker,.workspace-panel-id,.workspace-panel-description,.figure-quick-nav-panel-button'
    );
    const row = badge?.closest('[data-figure-id]');
    if (!row) return null;
    return { badge, figureId: row.dataset.figureId, label: row.dataset.panelId || '' };
  }
  function replacement(info) {
    if (info.badge.isConnected) return info.badge;
    const id = CSS.escape(info.figureId);
    if (info.badge.hasAttribute('data-edition-preview'))
      return view.querySelector('[data-edition-preview="' + id + '"]');
    if (info.badge.hasAttribute('data-figure-badge'))
      return view.querySelector('[data-figure-badge="' + id + '"]');
    const kind = [
      'figure-quick-nav-marker',
      'figure-quick-nav-panel-button',
      'workspace-panel-id',
      'workspace-panel-description'
    ].find((cls) => info.badge.classList.contains(cls));
    const row =
      '[data-figure-id="' +
      id +
      '"]' +
      (info.label ? '[data-panel-id="' + CSS.escape(info.label) + '"]' : '');
    return (
      kind && document.querySelector(row + (kind === 'figure-quick-nav-panel-button' ? '' : ' ') + '.' + kind)
    );
  }
  async function request(scope, action, extra = {}) {
    if (!scopeValid(scope)) throw Error('当前文献已切换');
    const response = await sendTabMessage(scope.tabId, {
      action,
      ...extra,
      ...(isWeb(scope)
        ? { pageUrl: scope.url, expectedDocumentIdentity: scope.panelDocumentIdentity || '' }
        : {})
    });
    if (!scopeValid(scope)) throw Error('当前文献已切换');
    if (!response?.success) throw Error(response?.error?.message || (typeof response?.error === 'string' && response.error) || '无法读取 Panel');
    if (isWeb(scope)) {
      if (
        !response.documentIdentity ||
        (scope.panelDocumentIdentity && response.documentIdentity !== scope.panelDocumentIdentity)
      )
        throw Error('当前网页已重新加载');
      scope.panelDocumentIdentity = response.documentIdentity;
    }
    return response.data;
  }
  globalThis.BrevessNotePanels = {
    registerEditionPreview(tag, identity, load) {
      tag.dataset.editionPreview = 'edition-' + identity;
      editionPreviews.set(tag,load);
    },
    editFigure: (scope,id) => editor(scope,id),
    list: scope => request(scope,'listNoteFigures'),
    labels: (scope,item) => request(scope,'listNotePanels',{figureId:item.figureId,index:item.index}),
    crop: (scope,item,label) => request(scope,scope.pdfMode ? 'readPdfPanelCrop' : 'readWebPanelCrop',
      {figureId:item.figureId,index:item.index,label,edge:1600})
  };
  async function show(info, existing) {
    const badge = replacement(info),
      scope = capturePanelContext();
    if (!badge || (view.hidden && !badge.closest('#figureQuickNav')) || !scopeValid(scope)) return;
    const rect = badge.getBoundingClientRect(),
      selected = existing || { scope, figureId: info.figureId, label: info.label, token: crypto.randomUUID() };
    const catalog = badge.dataset.catalogDocument;
    if (catalog) selected.scope.panelDocumentIdentity = catalog;
    target = badge;
    selection = selected;
    try {
      const size = previewSize;
      const loadEdition = editionPreviews.get(badge);
      const editionImage = loadEdition ? await loadEdition() : null;
      if (loadEdition && !editionImage) return;
      if (selection !== selected || !scopeValid(scope)) return;
      await request(selected.scope, 'showArticleFigurePreview', {
        size: validSize(size) ? size : null,
        ...(editionImage ? {editionImage} : {}),
        figureId: info.figureId,
        label: info.label,
        token: selected.token,
        ...(catalog ? { catalogSequence: Number(badge.dataset.catalogSequence) } : {}),
        sidebarPixelRatio: devicePixelRatio,
        sidebarWidth: innerWidth,
        sidebarScreenLeft,
        anchor: Math.max(0, Math.min(1, (rect.top + rect.height / 2) / innerHeight))
      });
      if (selection !== selected && !selected.pinned) dismiss(selected);
    } catch (e) {
      if (selection === selected) {
        hide();
        if (scopeValid(scope)) showStatus(e.message, 'error');
      }
    }
  }
  function enter(e) {
    const info = locate(e.target);
    if (!info || e.pointerType === 'touch') return;
    if (e.type === 'pointerover' && e.isTrusted) sidebarScreenLeft = e.screenX - e.clientX;
    clearTimeout(closeTimer);
    if (selection && scopeValid(selection.scope) && selection.figureId === info.figureId && selection.label === info.label) {
      target = info.badge;
      // A snapshot refresh may replace the hovered DOM node. Keep the same preview
      // and reader request, even if the new element receives another pointerover.
      if (selection.softDismissed) {
        selection.softDismissed = false;
        void show(info, selection);
      }
      return;
    }
    if (target === info.badge) return;
    const alreadyPinned = [...pinned.values()].find(item => item.pinned && item.figureId === info.figureId &&
      item.label === info.label && scopeValid(item.scope));
    if (alreadyPinned) { hide(); selection = alreadyPinned; target = info.badge; return; }
    if (scan?.items) {
      const index = scan.items.findIndex(item => item.figureId === info.figureId);
      if (index > 0) scan.items.unshift(scan.items.splice(index,1)[0]);
    }
    hide();
    target = info.badge;
    timer = setTimeout(() => show(info), 75);
  }
  function leave(e) {
    if (!target?.contains(e.target) || (e.relatedTarget instanceof Node && target.contains(e.relatedTarget)))
      return;
    clearTimeout(timer);
    target = null;
    const item = selection;
    if (item) closeTimer = setTimeout(() => {
      item.softDismissed = true;
      dismiss(item, true);
    }, 240);
  }
  for (const key of ['pointerover', 'focusin']) document.addEventListener(key, enter);
  for (const key of ['pointerout', 'focusout']) document.addEventListener(key, leave);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hide();
  });
  view.addEventListener('scroll', () => { if (!selection?.pinned) hide(); }, { passive: true });
  addEventListener('pagehide', () => {
    hide();
    for (const item of pinned.values()) dismiss(item);
    pinned.clear();
  });
  function attach(p, preserveDraft = false) {
    const name = [p.name, p.label].filter(Boolean).join(' ');
    const extension = {'image/jpeg':'.jpg','image/webp':'.webp','image/png':'.png'}[p.mediaType] || '.png';
    const file = {
      attachmentId: p.attachmentId || crypto.randomUUID(),
      kind: 'image',
      name: name + extension,
      mediaType: p.mediaType,
      dataUrl: p.dataUrl
    };
    const wasAttached = articleChatAttachments.some(f => f.attachmentId === file.attachmentId);
    articleChatAttachments = SciLLM.normalizeArticleChatAttachments([
      ...articleChatAttachments.filter((f) => f.attachmentId !== file.attachmentId),
      file
    ]);
    renderArticleChatAttachmentChips();
    const input = document.getElementById('articleChatQuestion');
    const pages = p.pages?.length ? p.pages : p.page ? [p.page] : [];
    const lines = [
      name + (pages.length ? '（PDF 第 ' + pages.join('、') + ' 页）' : p.label ? '（网页原图裁片）' : '（网页整图）'),
      p.caption,
      p.ambiguous ? '此裁图的自动定位待核对。' : '',
      '我的问题：'
    ].filter(Boolean);
    if (!preserveDraft && !wasAttached && !input.value) {
      input.value = lines.join('\n');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (activeWorkspaceView === 'chat') input.focus();
  }
  function imageChatEnabled() {
    return !globalThis.BrevessPageAccess || document.body.dataset.pageAccess === 'normal';
  }
  async function askWithImage(scope, figureId, label, index, quick = null) {
    const failure = (message, type = 'error') => { showStatus(message, type); return message; };
    if (!imageChatEnabled()) return failure('当前网页已禁用 AI 功能');
    const button = document.getElementById('addArticleChatAttachment');
    if (button.getAttribute('aria-busy') === 'true') {
      return failure('正在读取附件，请稍候。', 'info');
    }
    closeLiteratureNoteDrawer();
    switchWorkspaceView('chat');
    hide();
    document.getElementById('articleChatQuestion').focus();
    const existing = quick && articleChatAttachments.some(file => file.attachmentId === quick.attachmentId);
    if (quick && !existing && articleChatAttachments.length >= SciLLM.ARTICLE_CHAT_ATTACHMENT_LIMITS.maxAttachments) {
      return failure('每轮最多添加 4 个附件。');
    }
    const sequence = ++articleChatAttachmentReadSequence;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    showStatus(quick ? '正在添加图片…' : label ? '正在添加 Panel 图片…' : '正在添加 Figure 整图…', 'info');
    try {
      const action = label ? (scope.pdfMode ? 'readPdfPanelCrop' : 'readWebPanelCrop') : 'readWholeFigureAttachment';
      const image = quick ? await request(scope, 'readQuickFigureAttachment', {token:quick.token})
        : await request(scope, action, {figureId, label, index, edge:1400});
      if (!scopeValid(scope) || sequence !== articleChatAttachmentReadSequence || !imageChatEnabled()) return;
      if (quick && (image.attachmentId !== quick.attachmentId || !isCurrentPanelContext(scope))) return;
      attach(image, Boolean(quick));
      showStatus('已添加图片，可继续输入问题。', 'success');
    } catch (error) {
      if (scopeValid(scope) && sequence === articleChatAttachmentReadSequence) return failure(error.message);
    } finally {
      if (sequence === articleChatAttachmentReadSequence) {
        button.disabled = false;
        button.removeAttribute('aria-busy');
      }
    }
  }
  async function editor(scope, figureId, label, index, redrawFigure = false) {
    const token = crypto.randomUUID();
    gallery = { scope, token };
    await request(scope, 'openArticleFigureGallery', { figureId, label, index, token, redrawFigure });
  }
  open.onclick = () => editor(capturePanelContext()).catch((e) => showStatus(e.message, 'error'));
  chrome.runtime.onMessage.addListener((m, sender, sendResponse) => {
    if (m?.type !== 'BREVESS_QUICK_FIGURE_ASK' || sender.id !== chrome.runtime.id ||
        sender.frameId !== 0 || document.hidden || !imageChatEnabled() ||
        typeof m.token !== 'string' || !m.token || !m.documentIdentity ||
        !/^figure-quick:[a-f0-9]{16}$/.test(m.attachmentId)) return;
    const scope = capturePanelContext();
    if (!isWeb(scope) || !isCurrentPanelContext(scope) || scope.tabId !== sender.tab?.id ||
        (scope.browserDocumentId && sender.documentId !== scope.browserDocumentId)) return;
    scope.panelDocumentIdentity = m.documentIdentity;
    askWithImage(scope, null, null, null, m).then(
      error => sendResponse({accepted:true, error}), () => sendResponse({accepted:true, error:'无法添加图片，请重试。'}));
    return true;
  });
  chrome.runtime.onMessage.addListener((m, sender) => {
    if (m?.type !== 'BREVESS_FIGURE_SURFACE_ACTION' || sender.id !== chrome.runtime.id) return;
    const item = [selection, gallery, pinned.get(m.token)].find(
      (x) => x && x.token === m.token && x.scope.tabId === sender.tab?.id
    );
    if (
      !item ||
      !scopeValid(item.scope) ||
      (item.scope.panelDocumentIdentity && m.documentIdentity !== item.scope.panelDocumentIdentity)
    )
      return;
    if (m.kind === 'pin-child' && m.figureId === item.figureId && typeof m.childToken === 'string' && m.label) {
      pinned.set(m.childToken,{scope:item.scope,figureId:item.figureId,label:m.label,token:m.childToken,pinned:true});
      return;
    }
    if (m.kind === 'closed') { pinned.delete(m.token); if (selection === item) selection = null; return; }
    if (item !== gallery && (m.kind === 'pin' || m.kind === 'unpin')) {
      item.pinned = m.kind === 'pin';
      if (item.pinned) pinned.set(m.token,item);
      else if (item === selection) pinned.delete(m.token);
      clearTimeout(closeTimer);
      return;
    }
    if (m.kind === 'resize' && item !== gallery && validSize(m.size)) {
      void chrome.storage.local.set({ [sizeKey]: { width: m.size.width, height: m.size.height } })
        .catch(() => showStatus('预览尺寸未保存', 'error'));
      return;
    }
    if (m.kind === 'pages' && item !== gallery && item.scope.pdfMode && !item.label && item.figureId === m.figureId) {
      const figure = currentWorkspaceSnapshot?.figures?.figures?.find(f => f.figureId === item.figureId);
      if (figure?.sourceKind !== 'pdf-page-caption') return;
      const trigger = target;
      hide();
      void openPdfFigureArtworkDialog(figure, trigger);
    }
    const reframe = m.kind === 'reframe' && item !== gallery && item.scope.pdfMode &&
      !item.label && item.figureId === m.figureId;
    if (m.kind === 'review' || reframe) {
      hide();
      void editor(item.scope, m.figureId, m.label, m.index, reframe).catch((e) => showStatus(e.message, 'error'));
    }
    if (m.kind === 'ask') void askWithImage(item.scope, m.figureId, m.label, m.index);
  });
  new MutationObserver(sync).observe(document.getElementById('workspace-figures'), {
    attributes: true,
    attributeFilter: ['hidden']
  });
  new MutationObserver(sync).observe(document.getElementById('sidePanelPaperTitle'), {
    childList: true,
    subtree: true,
    characterData: true
  });
  sync();
})();

// Keep the edge itself available to the scrollbar and the article view.
(() => {
  const nav = document.getElementById('figureQuickNav');
  const workspace = document.querySelector('.workspace-main');
  if (!nav || !workspace) return;
  const edgeWidth = 3;
  const margin = 8;
  let anchor = null;
  let renderedSnapshot = null;

  function close() {
    delete nav.dataset.edgeOpen;
    anchor = null;
  }

  function workspaceBounds() {
    const rect = workspace.getBoundingClientRect();
    return {top: Math.max(0, rect.top) + margin, bottom: Math.min(innerHeight, rect.bottom) - margin};
  }

  function place(y, bounds = workspaceBounds()) {
    const count = nav.querySelectorAll('.figure-quick-nav-marker').length;
    const available = Math.floor(bounds.bottom - bounds.top - 8);
    if (!count || available < 16 || nav.hidden || document.querySelector('dialog:modal')) return close();
    const columnWidth = parseFloat(nav.style.getPropertyValue('--figure-nav-width')) || 34;
    const maxColumns = Math.max(1, Math.floor((innerWidth - margin - 2) / columnWidth));
    const rowHeight = Math.max(16, Math.min(25, Math.floor(available / Math.ceil(count / maxColumns))));
    const maxRows = Math.max(1, Math.floor(available / rowHeight));
    const columns = Math.ceil(count / maxRows);
    const rows = Math.ceil(count / columns);
    const height = Math.min(available, rows * rowHeight) + 8;
    nav.style.setProperty('--edge-rows', rows);
    nav.style.setProperty('--edge-row-height', rowHeight + 'px');
    nav.style.maxHeight = (available + 8) + 'px';
    nav.style.top = Math.max(bounds.top, Math.min(bounds.bottom - height, y - height / 2)) + 'px';
    nav.dataset.edgeOpen = 'true';
    anchor = y;
  }

  function openAt(y, bounds = workspaceBounds()) {
    if (anchor === null) {
      const data = currentWorkspaceSnapshot?.figures;
      if (!data?.figures?.length) return close();
      if (renderedSnapshot !== currentWorkspaceSnapshot || nav.hidden || !nav.firstElementChild) {
        const draft = data.draft || currentWorkspaceSnapshot.figureWorkspaceDraft;
        renderFigureQuickNav(SciLLM.orderFigureWorkspaceItems(data.figures,
          draft?.supplementalPlacements, draft?.figureDisplayOrder));
        renderedSnapshot = currentWorkspaceSnapshot;
      }
    }
    place(y, bounds);
  }

  document.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || event.buttons) return;
    if (anchor !== null && nav.contains(event.target)) return;
    if (event.clientX < innerWidth - edgeWidth ||
        event.target.closest?.('#sidePanelHeader, #sidePanelDocumentStatus, .workspace-bottom-nav, [role="menu"], dialog')) {
      if (anchor !== null) close();
      return;
    }
    const bounds = workspaceBounds();
    if (event.clientY >= bounds.top && event.clientY < bounds.bottom) openAt(event.clientY, bounds);
    else if (anchor !== null) close();
  }, { passive: true });
  document.addEventListener('pointerout', event => { if (!event.relatedTarget) close(); });
  nav.addEventListener('focusin', () => { if (anchor === null) openAt(innerHeight / 2); });
  nav.addEventListener('focusout', event => {
    if (!nav.contains(event.relatedTarget) && !nav.matches(':hover')) close();
  });
  nav.addEventListener('keydown', event => {
    if (event.key === 'Escape') { close(); event.target.blur(); }
    if (event.key === 'Enter' && event.target === nav) {
      openAt(innerHeight / 2);
      nav.querySelector('button')?.focus();
    }
  });
  new ResizeObserver(() => { if (anchor !== null) place(anchor); }).observe(workspace);
  new MutationObserver(() => {
    if (nav.hidden) close();
    else if (anchor !== null) place(anchor);
  }).observe(nav, { attributes: true, attributeFilter: ['hidden'], childList: true });
})();
