// Runs in the extension sidebar. The local PowerPoint writer is loaded only
// for an explicit export, and every cropped panel remains an editable picture.
(() => {
  const blue = '164F82',
    ink = '182F44',
    W = 13.3333,
    H = 7.5;
  let writer;
  function loadWriter() {
    if (!writer)
      writer = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = chrome.runtime.getURL('vendor/pptxgenjs/pptxgen.bundle.js');
        script.onload = () =>
          typeof PptxGenJS === 'function' ? resolve(PptxGenJS) : reject(Error('PowerPoint 导出组件未就绪'));
        script.onerror = () => reject(Error('无法读取 PowerPoint 导出组件'));
        document.head.append(script);
      }).catch((error) => {
        writer = null;
        throw error;
      });
    return writer;
  }
  const text = (slide, value, options) =>
    slide.addText(String(value || ''), {
      margin: 0,
      fontFace: 'Arial',
      color: ink,
      breakLine: false,
      valign: 'mid',
      fit: 'shrink',
      ...options
    });
  function heading(deck, title) {
    const slide = deck.addSlide();
    slide.background = { color: 'FFFFFF' };
    text(slide, title, { x: 0.52, y: 0.25, w: 12.25, h: 0.72, fontSize: 26, bold: true, color: blue });
    slide.addShape(deck.ShapeType.line, {
      x: 0.52,
      y: 1.04,
      w: 12.25,
      h: 0,
      line: { color: 'A8C8E0', width: 1 }
    });
    return slide;
  }
  function start(Writer, title) {
    const deck = new Writer();
    deck.layout = 'LAYOUT_WIDE';
    deck.author = 'BREVESS';
    deck.title = title;
    deck.subject = 'Journal Club';
    deck.lang = 'zh-CN';
    deck.theme = { headFontFace: 'Arial', bodyFontFace: 'Arial', lang: 'zh-CN' };
    const cover = deck.addSlide();
    cover.background = { color: 'F1F6FA' };
    cover.addShape(deck.ShapeType.rect, {
      x: 0.65,
      y: 1.93,
      w: 0.08,
      h: 3.25,
      line: { transparency: 100 },
      fill: { color: blue }
    });
    text(cover, title, { x: 0.99, y: 1.89, w: 11.5, h: 3.31, fontSize: 38, bold: true, color: blue });
    return deck;
  }
  function layout(pictures) {
    const groups = [...new Set(pictures.map((p) => p.group))];
    // Fit all original source frames and keep each panel at its source position.
    const ratios = groups.map((g) => pictures.find((p) => p.group === g).aspect || 1);
    const gap = 0.18,
      maxWidth = W - 1.12,
      maxHeight = H - 1.68;
    let best;
    for (let cols = 1; cols <= Math.max(1, groups.length); cols++) {
      const rows = Math.ceil(groups.length / cols),
        cw = (maxWidth - gap * (cols - 1)) / cols,
        ch = (maxHeight - gap * (rows - 1)) / rows;
      const areas = ratios.map((r) => Math.min(cw / r, ch) ** 2 * r);
      const score = areas.reduce((a, b) => a + b, 0);
      if (!best || score > best.score) best = { cols, cw, ch, score };
    }
    return pictures.map((p) => {
      const i = groups.indexOf(p.group),
        { cols, cw, ch } = best;
      const h = Math.min(ch, cw / ratios[i]),
        w = h * ratios[i],
        r = p.rect;
      return {
        x: 0.56 + (i % cols) * (cw + gap) + (cw - w) / 2 + r.x * w,
        y: 1.16 + Math.floor(i / cols) * (ch + gap) + (ch - h) / 2 + r.y * h,
        w: r.width * w,
        h: r.height * h
      };
    });
  }
  function fieldText(field) {
    const values = Array.isArray(field.value) ? field.value : [field.value];
    return values.filter((v) => typeof v === 'string' && v.trim()).join('\n');
  }
  function figureInfo(figure, snapshot) {
    const std = figure.activeDepth === 'standard';
    const result =
      (std ? figure.standard || figure.deep : figure.deep || figure.standard) ||
      (std ? figure.pendingStandard || figure.pendingDeep : figure.pendingDeep || figure.pendingStandard);
    const view = figureWorkspaceViewState.resolve({
      figure,
      modelResult: result,
      draft: snapshot.figures?.draft || snapshot.figureWorkspaceDraft
    });
    const title = figureSummaryPresentation(result, figure, view);
    const name =
      'Fig ' +
      (figureBadgeNumber(figure) ||
        figure.figureLabel?.replace(/^fig(?:ure)?\.?\s*/i, '') ||
        figure.figureId);
    const overview = (view.overview || [])
      .map(projectFigureOverviewField)
      .map((f) => {
        const value = fieldText(f);
        return value ? (f.label ? f.label + '\n' : '') + value : '';
      })
      .filter(Boolean)
      .join('\n\n');
    return {
      id: figure.figureId,
      caption: String(figure.caption || ''),
      name,
      title: [name, title.fullText || ''].filter(Boolean).join(' '),
      overview
    };
  }
  async function exportDeck() {
    const button = document.getElementById('exportJournalClubPpt');
    if (button.disabled) return;
    const context = capturePanelContext();
    let noteContext, progressUi;
    let total = 0, completed = 0, activeFigure = '';
    const update = (detail, finalizing = false) => {
      progressUi.progress = {detail, total, completed, finalizing, figureId:activeFigure};
      renderArticleContentExportProgress(progressUi);
    };
    const current = () => {
      if (progressUi?.cancelling) throw Object.assign(Error('导出已取消'), {code:'CANCELLED'});
      if (!isCurrentPanelContext(context) || (noteContext && !isCurrentLiteratureNoteContext(noteContext)))
        throw Error('论文已切换，请重新导出');
    };
    const op = 'journal-' + crypto.randomUUID();

    const send = async (action, extra = {}) => {
      current();
      const reply = await sendTabMessage(context.tabId, {
        action,
        operationId: op,
        figureId: activeFigure,
        ...extra
      });
      current();
      if (!reply?.success) throw Object.assign(Error(reply?.error || '读取原图失败'), { code: reply?.code });
      return reply;
    };
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    showStatus('正在准备 Journal Club PPT 草稿…', 'info');
    try {
      progressUi = await startArticleContentExportUi('journal', op, context, '正在读取论文与 Figure 目录');
      const releaseFigure = () => activeFigure && sendTabMessage(context.tabId,
        {action:'journalClubFigureClose', operationId:op, figureId:activeFigure}).catch(() => {});
      progressUi.onCancel = releaseFigure;
      if (!currentWorkspaceSnapshot?.figures?.figures?.length)
        await refreshArticleWorkspace({ forceRefresh: true, panelContext: context, throwOnError: true });
      current();
      const snapshot = currentWorkspaceSnapshot;
      if (!snapshot?.documentHash) throw Error('请先激活当前论文');
      update('读取当前笔记模板和字段');
      noteContext = captureLiteratureNoteContext();
      if (!literatureNoteDocumentState || literatureNoteLoadedContextId !== noteContext.id)
        await loadLiteratureNoteDocumentState();
      if (literatureNoteLoadedContextId !== noteContext.id) throw Error('笔记正在切换论文，请稍后导出。');
      current();
      await loadResearcherNoteView();
      current();
      const template = researcherNoteChoice(literatureNoteTemplates());
      if (!template) throw Error('未能读取当前笔记模板，请重新打开笔记后导出');
      const values = literatureNoteDocumentState?.valuesByTemplate?.[template?.id] || {};
      const fields = (template?.fields || []).map((f) => ({ label: f.label, value: values[f.id] }));
      const draft = snapshot.figures?.draft || snapshot.figureWorkspaceDraft;
      const figures = SciLLM.orderFigureWorkspaceItems(
        snapshot.figures?.figures || [],
        draft?.supplementalPlacements,
        draft?.figureDisplayOrder
      ).map((f) => figureInfo(f, snapshot));
      // The PDF reader's tab title uses the extracted paper metadata. Its
      // display heading can still be the bibliography manager's file name.
      const paperTitle = (context.pdfMode || snapshot.documentGeneration != null)
        ? snapshot.title || snapshot.displayTitle : snapshot.displayTitle || snapshot.title;
      total = 1 + fields.length + figures.length;
      update('准备 PowerPoint 封面与笔记版式');
      const deck = start(await loadWriter(), paperTitle);
      const warnings = [];
      current();
      completed++;
      const measure = document.createElement('canvas').getContext('2d');
      const plan = SciLLM.planJournalClubNotes(fields, measure);
      for (const [i, page] of plan.pages.entries()) {
        current();
        update('排版笔记 ' + (i+1) + '/' + fields.length + ' · ' + page.label);
        await globalThis.scheduler?.yield?.();
        await SciLLM.writeJournalClubNote(heading(deck,page.label), page, plan.size,
          id => BrevessNoteInserts.readImage(noteContext,id));
        completed++;
      }
      for (const [index, f] of figures.entries()) {
        current();
        activeFigure = f.id;
        const label = f.name + '（图 ' + (index+1) + '/' + figures.length + '）';
        update(label + ' · 定位高清原图');
        const slide = heading(deck, f.title),
          issues = [];
        try {
          const source = await send('journalClubFigureOpen', {
            documentHash: snapshot.documentHash,
            sourceUrl: snapshot.url,
            sourceTitle: paperTitle,
            caption: f.caption
          });
          issues.push(...source.warnings);
          const positions = layout(source.pictures);
          for (const [n, p] of source.pictures.entries()) {
            try {
              const target = label + ' · ' + (p.label ? 'Panel ' + p.label : '整图') +
                '（' + (n+1) + '/' + source.pictures.length + '）';
              update(target + ' · 裁取并读取高清图像');
              let data = '',
                reply;
              do {
                reply = await send('journalClubFigurePicture', { index: n, offset: data.length });
                if (!reply.chunk || !Number.isSafeInteger(reply.total)) throw Error('分图数据不完整');
                data += reply.chunk;
                if (data.length < reply.total) update(target + ' · 已传输 ' +
                  Math.floor(data.length / reply.total * 100) + '%');
              } while (data.length < reply.total);
              if (data.length !== reply.total || !/^data:image\/png;base64,/.test(data))
                throw Error('无法读取高清 PNG');
              update(target + ' · 写入幻灯片');
              slide.addImage({
                data,
                ...positions[n],
                objectName: [f.name, p.label].filter(Boolean).join(' '),
                altText: [f.name, p.label].filter(Boolean).join(' ')
              });
            } catch (error) {
              current();
              issues.push((p.label ? 'Panel ' + p.label + '：' : '') + error.message);
            }
          }
        } catch (error) {
          current();
          if (['JOURNAL_CLUB_READER_UNAVAILABLE', 'JOURNAL_CLUB_DOCUMENT_CHANGED'].includes(error.code))
            throw error;
          issues.push(error.message);
        } finally {
          await releaseFigure();
        }
        if (issues.length) {
          const unique = [...new Set(issues)].join('、');
          warnings.push(f.name + '：' + unique);
          text(slide, '待核对：' + unique, {
            x: 0.56,
            y: 7.04,
            w: 12.1,
            h: 0.32,
            fontSize: 10,
            color: blue
          });
        }
        current();
        if (f.overview) { update(label + ' · 写入整图概览备注'); slide.addNotes(f.overview); }
        completed++;
        activeFigure = '';
      }
      current();
      update('压缩并生成 .pptx 文件', true);
      const blob = await deck.write({ outputType: 'blob', compression: true });
      current();
      const url = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = url;
      a.download = SciLLM.sanitizeExportFilename(paperTitle, 'Article') + '-Journal-Club.pptx';
      document.body.append(a);
      update('提交到浏览器下载', true);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      showStatus(
        '组会 PPT 草稿已交给浏览器下载，共 ' +
          (1 + fields.length + figures.length) +
          ' 页。' +
          (warnings.length ? '以下图像需要核对：' + warnings.join(' / ') : ''),
        warnings.length ? 'warning' : 'success'
      );
    } catch (error) {
      if (isCurrentPanelContext(context)) showStatus(error.code === 'CANCELLED' ? '组会 PPT 导出已取消' :
        '组会 PPT 导出失败：' + error.message, error.code === 'CANCELLED' ? 'info' : 'error');
    } finally {
      finishArticleContentExportUi(progressUi);
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.removeAttribute('title');
    }
  }
  document.getElementById('exportJournalClubPpt').addEventListener('click', exportDeck);
})();
