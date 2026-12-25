(function () {
  'use strict';
  const api = globalThis.SciLLM = globalThis.SciLLM || {};
  const t = value => api.translateInterfaceText?.(value) || value;
  const element = (tag, className = '', text = '') => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };

  // Only figure IDs, display labels and page choices cross the port. Images, crop boxes and the page editor
  // stay with the native PDF document which owns them.
  api.bindPdfFigureOverview = function ({ capture, current, parsePages, renderPage, readEvidence, savePages }) {
    let active;
    function connect(port) {
      if (port.name !== 'brevess-pdf-figure-overview') return;
      if (port.sender?.id !== chrome.runtime.id ||
          port.sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('popup.html')) {
        port.disconnect();
        return;
      }
      const controller = new AbortController();
      let started = false;
      port.onDisconnect.addListener(() => controller.abort());
      port.onMessage.addListener(async request => {
        if (started || controller.signal.aborted) return;
        started = true;
        active?.abort();
        active = controller;
        let reply = { mode: null };
        try {
          if (!Array.isArray(request?.targetIds)) throw Error(t('图像目录已变化，请重新打开预览。'));
          const context = await capture();
          if ((request.documentHash && context.native.structure.documentHash !== request.documentHash) ||
              (request.documentGeneration != null && context.native.documentGeneration !== request.documentGeneration) ||
              !current(context)) throw Error(t('文献已变化，请重新打开预览。'));
          if (!controller.signal.aborted) {
            const choice = await showOverview(context, request, controller.signal);
            reply = { ...(choice || { mode: null }), documentHash: context.native.structure.documentHash,
              documentGeneration: context.native.documentGeneration };
          }
        } catch (error) { reply.error = error.message; }
        finally {
          if (active === controller) active = null;
          try { port.postMessage(reply); } catch (_) { /* The sidebar has closed. */ }
        }
      });
    }

    function showOverview(context, { targetIds, singleFigureId, additionalFigures, confirmOnly }, signal) {
      const dialog = element('dialog', 'pdf-figure-overview');
      dialog.id = 'pdfFigureInputOverview';
      dialog.dataset.sciPluginUi = '';
      dialog.setAttribute('aria-labelledby', 'pdfFigureOverviewHeading');
      const heading = element('h2', '', t('PDF 解图概览'));
      heading.id = 'pdfFigureOverviewHeading';
      const header = element('header');
      header.append(heading);
      const selection = element('div', 'pdf-overview-selection');
      const allLabel = element('label'), selectAll = element('input'), count = element('output');
      selectAll.type = 'checkbox'; selectAll.dataset.selectAllFigures = '';
      count.setAttribute('aria-live', 'polite');
      allLabel.append(selectAll, t('全选')); selection.append(allLabel, count); header.append(selection);
      const grid = element('div', 'pdf-figure-overview-grid');
      const footer = element('footer'), options = element('fieldset');
      options.setAttribute('aria-label', t('解图依据'));
      const status = element('output'); status.setAttribute('aria-live', 'polite');
      const start = element('button', 'pdf-reader-button btn-primary', t('开始解图'));
      const cancel = element('button', 'pdf-reader-button btn-secondary', t('取消'));
      const actions = element('div', 'pdf-overview-actions'); actions.append(cancel, start);
      if (!confirmOnly) footer.append(options);
      else selection.remove();
      footer.append(status, actions); dialog.append(header, grid, footer);

      const rows = [], pageImages = new Map();
      const evidence = Promise.resolve().then(() => readEvidence(context.native.structure.documentHash)).catch(() => ({ figures: [] }));
      let mode = 'vision', saving = false, expanded = null, settled = false;
      const ownsPaper = () => !settled && !signal.aborted && current(context);
      const setEnabled = () => {
        const selected = rows.filter(row => row.checkbox.checked);
        count.textContent = t('已选') + ' ' + selected.length + ' / ' + rows.length;
        selectAll.checked = rows.length > 0 && selected.length === rows.length;
        selectAll.indeterminate = selected.length > 0 && selected.length < rows.length;
        selectAll.disabled = saving || !rows.length;
        for (const row of rows) {
          row.checkbox.disabled = saving;
          if (row.input) row.input.disabled = saving || !row.checkbox.checked;
        }
        start.disabled = saving || !selected.length || (mode === 'vision' && selected.some(row => !row.ready));
      };
      selectAll.onchange = () => {
        for (const row of rows) row.checkbox.checked = selectAll.checked;
        setEnabled();
      };
      function expand(card, button) {
        if (expanded) {
          expanded.card.removeAttribute('data-expanded');
          expanded.button.setAttribute('aria-expanded', 'false');
        }
        if (expanded?.button === button || !card) { expanded = null; return; }
        expanded = { card, button };
        card.dataset.expanded = '';
        button.setAttribute('aria-expanded', 'true');
        card.scrollIntoView({ block: 'nearest' });
      }
      for (const [value, name] of [['vision', '使用 Figure 图像'], ['text', '仅用图注与正文']]) {
        const label = element('label'), radio = element('input');
        radio.type = 'radio'; radio.name = 'pdf-figure-input'; radio.value = value;
        radio.dataset.figureInputMode = value; radio.checked = value === mode;
        radio.onchange = () => { mode = value; setEnabled(); };
        label.append(radio, t(name)); options.append(label);
      }
      async function preview(row) {
        const serial = ++row.serial;
        const valid = () => ownsPaper() && serial === row.serial;
        row.ready = false;
        row.images.replaceChildren();
        setEnabled();
        try {
          const pages = parsePages(row.input.value, context.native.pageCount);
          if (!pages.length) throw Error(t('请填写图像所在页。'));
          for (const page of pages) {
            if (!valid()) return;
            if (!pageImages.has(page)) {
              pageImages.set(page, renderPage(context.native.structure.documentHash, page)
                .catch(error => { pageImages.delete(page); throw error; }));
            }
            const [image, table] = await Promise.all([pageImages.get(page), evidence]);
            if (!valid()) return;
            if (!image?.dataUrl || image.documentGeneration !== context.native.documentGeneration) throw Error(t('原页预览不可用'));
            const thumb = element('button', 'pdf-overview-thumb');
            thumb.type = 'button'; thumb.setAttribute('aria-label', t('放大或缩小原页') + ' ' + page);
            thumb.setAttribute('aria-expanded', 'false');
            thumb.onclick = () => expand(row.card, thumb);
            const img = element('img');
            img.alt = row.figure.figureLabel + ' · p. ' + page;
            img.src = image.dataUrl;
            await img.decode();
            if (!valid()) return;
            thumb.append(img);
            for (const item of table?.figures || []) {
              if (item.figureId !== row.figure.figureId || item.page !== page) continue;
              const rect = api.PdfPanelEvidence.pageRect([0, 0, 1, 1], item.figureBox, [1, 1], item.pageSize);
              if (!rect) continue;
              const frame = element('i');
              Object.assign(frame.style, { left: rect.x * 100 + '%', top: rect.y * 100 + '%',
                width: rect.width * 100 + '%', height: rect.height * 100 + '%' });
              thumb.append(frame);
            }
            row.images.append(thumb);
          }
          row.pages = pages;
          row.ready = true;
        } catch (error) { if (valid()) row.images.textContent = error.message; }
        finally { if (!settled) setEnabled(); }
      }
      const figures = context.figures.map(figure => ({figure, native: true}));
      const known = new Set(context.figures.map(figure => figure.figureId));
      for (const figure of additionalFigures || []) {
        if (figure.figureId && !known.has(figure.figureId)) {
          figures.push({figure, native: false});
          known.add(figure.figureId);
        }
      }
      for (const {figure, native} of figures) {
        if (singleFigureId && singleFigureId !== figure.figureId) continue;
        if (confirmOnly && (!native || !targetIds.includes(figure.figureId))) continue;
        const card = element('section', 'pdf-overview-card');
        const head = element('div', 'pdf-overview-card-head');
        const choose = element('label', 'pdf-overview-select'), checkbox = element('input');
        checkbox.type = 'checkbox'; checkbox.dataset.figureId = figure.figureId;
        checkbox.checked = !targetIds.length || targetIds.includes(figure.figureId);
        checkbox.onchange = setEnabled;
        if (!confirmOnly) choose.append(checkbox);
        choose.append(element('strong', '', figure.figureLabel || figure.figureId));
        head.append(choose);
        const parsed = native && api.parseFigureLabel(figure.figureLabel);
        const title = figure.figureTitle || (parsed && api.extractFigureCaptionTitle(figure.caption, parsed)?.figureTitle) || '';
        card.append(head, element('p', 'pdf-overview-title', title)); grid.append(card);
        if (!native) {
          card.append(element('small', '', t('附件来源')));
          rows.push({ figure, checkbox, ready: true }); continue;
        }
        const images = element('div', 'pdf-overview-images');
        const label = element('label', '', t('PDF 页') + ' ');
        const input = element('input');
        input.type = 'text'; input.setAttribute('aria-label', (figure.figureLabel || figure.figureId) + ' · ' + t('图像页'));
        const pages = figure.artworkCoverage === 'complete' ? figure.artworkPageNumbers :
          (figure.artworkPageRecommendation?.length ? figure.artworkPageRecommendation : figure.artworkPageNumbers);
        input.value = (pages?.length ? pages : [figure.sourcePage]).join(', ');
        const row = { figure, card, images, input, checkbox, serial: 0, ready: false };
        label.append(input); head.append(label);
        input.oninput = () => { if (expanded?.card === card) expand(null); void preview(row); };
        card.append(images); rows.push(row);
      }
      if (confirmOnly && rows.length !== targetIds.length) throw Error(t('图像目录已变化，请重新打开预览。'));
      if (!rows.length) status.textContent = t('图像目录尚未就绪。请在目录更新后重新打开。');
      return new Promise(resolve => {
        const finish = choice => {
          if (settled) return;
          settled = true; signal.removeEventListener('abort', cancelOverview);
          if (dialog.open) dialog.close();
          dialog.remove(); resolve(choice);
        };
        const cancelOverview = () => finish(null);
        cancel.onclick = cancelOverview;
        dialog.onclose = cancelOverview;
        dialog.oncancel = event => {
          event.preventDefault();
          if (expanded) expand(null);
          else cancelOverview();
        };
        start.onclick = async () => {
          if (!ownsPaper()) { cancelOverview(); return; }
          if (start.disabled) return;
          const selected = rows.filter(row => row.checkbox.checked);
          const choice = { mode, figureIds: selected.map(row => row.figure.figureId) };
          if (mode === 'text') { finish(choice); return; }
          saving = true; options.disabled = true; setEnabled();
          try {
            const changed = selected.filter(row => row.input && !(row.figure.artworkCoverage === 'complete' &&
              JSON.stringify(row.figure.artworkPageNumbers) === JSON.stringify(row.pages)));
            if (changed.length) {
              status.textContent = t('正在确认所选图像页…');
              const result = await savePages(changed.map(({figure, pages}) => ({
                figureId: figure.figureId, documentHash: figure.documentHash, sourceRevision: figure.sourceRevision,
                documentGeneration: figure.pdfDocumentGeneration, sourceFingerprint: figure.sourceFingerprint,
                artworkOwnerSignature: figure.artworkOwnerSignature, workspaceLifecycle: context.lifecycle,
                pageNumbers: pages, coverageConfirmed: true
              })));
              if (!result?.success || result.savedCount !== changed.length)
                throw Error(result?.results?.find(row => !row.saved)?.code || t('图像页未全部确认'));
            }
            finish(ownsPaper() ? choice : null);
          } catch (error) {
            if (!ownsPaper()) { cancelOverview(); return; }
            status.textContent = t('未开始解图。') + error.message;
            saving = false; options.disabled = false;
            setEnabled();
          }
        };
        document.body.append(dialog);
        signal.addEventListener('abort', cancelOverview, { once: true });
        try { dialog.showModal(); } catch (_) { cancelOverview(); return; }
        if (!ownsPaper()) { cancelOverview(); return; }
        setEnabled();
        void (async () => {
          for (const row of rows.filter(row => row.input).sort((a, b) => Number(b.checkbox.checked) - Number(a.checkbox.checked))) {
            if (!ownsPaper()) break;
            if (!row.serial) await preview(row);
          }
        })();
      });
    }

    const close = () => active?.abort();
    chrome.runtime.onConnect.addListener(connect);
    document.addEventListener('brevess:pdf-source-changing', close);
    document.addEventListener('brevess:figure-gallery-open', close);
    window.addEventListener('pagehide', () => {
      close();
      chrome.runtime.onConnect.removeListener(connect);
      document.removeEventListener('brevess:pdf-source-changing', close);
      document.removeEventListener('brevess:figure-gallery-open', close);
    }, { once: true });
  };
})();
