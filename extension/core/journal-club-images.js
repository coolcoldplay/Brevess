// The reader retains the source pixels. Only one Figure and one encoded picture
// remain live while the sidebar streams the deck into PowerPoint.
(() => {
  const whole = { x: 0, y: 0, width: 1, height: 1 };
  let session = null;
  function close(record) {
    if (!record) return;
    clearTimeout(record.timer);
    record.release?.();
    record.encoded = null;
    if (session === record) session = null;
  }
  function touch(record) {
    clearTimeout(record.timer);
    record.timer = setTimeout(() => close(record), 120000);
  }
  function current(record) {
    if (
      session !== record ||
      record.lifecycle !== articleWorkspaceLifecycleGeneration ||
      record.url !== contentNavigationIdentity()
    )
      throw Error('论文已切换，请重新导出。');
    touch(record);
  }
  function intersect(a, b) {
    const x = Math.max(a.x, b.x),
      y = Math.max(a.y, b.y);
    const right = Math.min(a.x + a.width, b.x + b.width),
      bottom = Math.min(a.y + a.height, b.y + b.height);
    return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
  }
  function exclusions(p) {
    const r = p.rect,
      m = p.mask;
    const relative = [...(m?.cuts || [])];
    if (m?.width && m.height && m.hidden?.length)
      for (const [x, y, right, bottom] of [...(m.hidden || []), ...(m.white || [])]) {
        relative.push({
          x: x / m.width,
          y: y / m.height,
          width: (right - x) / m.width,
          height: (bottom - y) / m.height
        });
      }
    return relative.map((c) => ({
      x: r.x + c.x * r.width,
      y: r.y + c.y * r.height,
      width: c.width * r.width,
      height: c.height * r.height
    }));
  }
  // Permit intersecting bounds only when the extractor masks all shared pixels.
  function sharesPixels(a, b) {
    const area = intersect(a.rect, b.rect);
    if (!area || area.width < 1e-8 || area.height < 1e-8) return false;
    const masks = [...exclusions(a), ...exclusions(b)].map((r) => intersect(r, area)).filter(Boolean);
    const xs = [
      ...new Set([area.x, area.x + area.width, ...masks.flatMap((r) => [r.x, r.x + r.width])])
    ].sort((l, r) => l - r);
    for (let i = 1; i < xs.length; i++) {
      if (xs[i] - xs[i - 1] < 1e-8) continue;
      const x = (xs[i] + xs[i - 1]) / 2;
      let top = area.y;
      for (const r of masks.filter((r) => r.x <= x && x <= r.x + r.width).sort((l, r) => l.y - r.y)) {
        if (r.y > top + 1e-8) return true;
        top = Math.max(top, r.y + r.height);
      }
      if (top < area.y + area.height - 1e-8) return true;
    }
    return false;
  }
  async function open(request) {
    close(session);
    const snapshot = buildArticleWorkspaceSnapshot({ chatLimit: 0 });
    const figure = findFigureAnalysisTarget(request.figureId);
    // Lazy resources can revise the text hash while a long deck is exporting.
    // Bind a web Figure to its own exact legend and paper as well. PDFs keep
    // their byte-derived identity even when two files share a reader URL.
    const matchesWebFigure =
      /^https?:\/\//.test(location.href) &&
      figure &&
      figure.sourceKind !== 'pdf-page-caption' &&
      request.sourceUrl === snapshot.url &&
      request.sourceTitle === (snapshot.displayTitle || snapshot.title) &&
      request.caption &&
      request.caption === figure.caption;
    if (!request.documentHash || (request.documentHash !== snapshot.documentHash && !matchesWebFigure))
      throw Object.assign(Error('论文已切换，请重新导出。'), { code: 'JOURNAL_CLUB_DOCUMENT_CHANGED' });
    if (!figure) throw Error('当前论文找不到该图的原图。');
    const record = {
      id: request.operationId,
      figureId: figure.figureId,
      lifecycle: articleWorkspaceLifecycleGeneration,
      url: contentNavigationIdentity()
    };
    session = record;
    touch(record);
    const report = substep => {
      current(record);
      void chrome.runtime.sendMessage({type:'ARTICLE_CONTENT_EXPORT_PROGRESS',operationId:record.id,
        contentDocumentIdentity, navigationIdentity:record.url, documentUrl:location.href,
        sourceLifecycle:record.lifecycle,progress:{figureId:record.figureId,substep}}).catch(() => {});
    };
    try {
      const data =
        figure.sourceKind === 'pdf-page-caption' && globalThis.__brevessPdfPanels
          ? await globalThis.__brevessPdfPanels.journalSources(figure,report)
          : await SciLLM.webPanelReader.journalSources(figure,report);
      record.release = data.release;
      current(record);
      const warnings = [...(data.warnings || [])],
        pictures = [];
      const expected = new Set((figure.panelHints || []).map((id) => String(id).toUpperCase()));
      const labels = data.sources.flatMap((s) => s.panels.map((p) => String(p.label).toUpperCase()));
      for (const [group, source] of data.sources.entries()) {
        const panes = source.panels;
        if (!panes.length && !expected.size && !labels.length && source.wholeVerified) {
          pictures.push({ group, label: '', rect: whole, source });
        }
        for (const p of panes) {
          const label = String(p.label).toUpperCase();
          if (
            !p.rect ||
            p.needsReview ||
            p.ambiguous ||
            labels.filter((l) => l === label).length !== 1 ||
            panes.some((other) => other !== p && other.rect && sharesPixels(p, other))
          ) {
            warnings.push('Panel ' + label + ' 的边界或归属需核对');
            continue;
          }
          pictures.push({ ...p, label, group, source });
        }
      }
      for (const label of expected)
        if (!pictures.some((p) => p.label === label) && !labels.includes(label))
          warnings.push('缺少 Panel ' + label + ' 的可靠边界');
      // A partial set of crops can silently omit the control. Prefer the
      // already bound artwork, never an unlocated PDF page or a guessed crop.
      const source = data.sources.length === 1 && data.sources[0];
      if (source?.wholeVerified && warnings.length && !source.panels.some((p) => p.method === 'manual')) {
        pictures.splice(0, pictures.length, { group: 0, label: '', rect: whole, source });
        warnings.unshift('已保留整图，请核对分图');
      }
      if (!pictures.length && !warnings.length) warnings.push('未取得可核验的高清原图');
      record.pictures = pictures;
      return {
        pictures: pictures.map(({ label, group, rect, source }) => ({
          label,
          group,
          rect,
          aspect: source.aspect
        })),
        warnings
      };
    } catch (error) {
      close(record);
      throw error;
    }
  }
  async function handle(request) {
    if (request.action === 'journalClubFigureOpen') return open(request);
    const r = session;
    if (!r || r.id !== request.operationId || r.figureId !== request.figureId)
      throw Error('当前导出会话已结束。');
    if (request.action === 'journalClubFigureClose') {
      close(r);
      return {};
    }
    current(r);
    const p = r.pictures?.[request.index];
    if (!p) throw Error('找不到对应的分图。');
    const offset = request.offset || 0;
    if (!Number.isInteger(offset) || offset < 0) throw Error('图像分段无效。');
    if (!offset) {
      r.encoded = await p.source.render(p);
      r.index = request.index;
      current(r);
    }
    if (r.index !== request.index || !r.encoded?.dataUrl || offset >= r.encoded.dataUrl.length)
      throw Error('图像读取中断。');
    const { dataUrl, width, height } = r.encoded;
    const chunk = dataUrl.slice(offset, offset + 2 * 1024 * 1024);
    if (offset + chunk.length === dataUrl.length) r.encoded = null;
    return { chunk, total: dataUrl.length, width, height };
  }
  globalThis.SciLLM = Object.assign(globalThis.SciLLM || {}, { journalClubImageRequest: handle });
})();
