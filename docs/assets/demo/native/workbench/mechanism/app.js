(async () => {
  'use strict';
  const S = window.MechanismStudio,
    figure = S.figureWorkspace,
    E = S.esc,
    B = S.button,
    $ = (id) => document.getElementById(id);
  figure?.install();
  const host = await window.BrevessStudioHost.open();
  let saved = await host.read(), pending = false, failed = false;
  const alignmentKey = 'brevess.mechanism.align.' + (figure ? 'figure' : 'hypothesis');
  const ui = {
    view: 'board',
    edgeId: '',
    nodeIds: [],
    get nodeId() {
      return this.nodeIds.length === 1 ? this.nodeIds[0] : '';
    },
    sourceId: '',
    obsId: 'finding',
    panel: 'inspect',
    draft: null,
    tool: 'select',
    alignment: true,
    connectFrom: '',
    connectTo: '',
    connectId: '',
    connectAppearance: null,
    pickQuery: '',
    pickKind: '',
    catalogQuery: '',
    catalogKind: '',
    docFilter: '',
    materials: true,
    properties: true
  };
  const evidenceFilters = new Map();
  let state = structuredClone(saved.graph),
    toastTimer,
    guardAction = null,
    sourceFormReturn = null,
    newEdge = null,
    newNodeAt = null,
    endpointDraft = null,
    connectionTimer,
    activeLayout = '',
    dialogOrigin = null;
  try { ui.alignment = sessionStorage.getItem(alignmentKey) !== 'off'; } catch {}
  const paperLibrary = figure ? null : window.BrevessPaperLibrary.create(host, {
    add(items, documents) {
      const docIds = new Set(state.documents.map(d => d.id));
      const itemIds = new Set(state.sources.map(s => s.id));
      for (const doc of documents) if (!docIds.has(doc.id)) {
        docIds.add(doc.id);
        state.documents.push(doc);
      }
      for (const item of items) if (!itemIds.has(item.id)) {
        itemIds.add(item.id);
        state.sources.push(item);
      }
    },
    select(id) { commands.material({dataset:{source:id}}); }
  });
  const edges = () => state.edges;
  const edge = () => edges().find((e) => e.id === ui.edgeId);
  const node = () => state.nodes.find((n) => n.id === ui.nodeId);
  const source = (id) => state.sources.find((s) => s.id === id);
  function toast(message) {
    clearTimeout(toastTimer);
    $('toast').textContent = message;
    $('toast').classList.add('show');
    toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3600);
  }
  function saveBadge() {
    $('save-status').classList.toggle('saving',pending || failed);
    $('save-status').textContent = pending ? '正在保存…' : failed ? '修改未确认' : '工作区 r' + saved.revision;
    host.saveState?.(pending ? 'canvasPending' : failed ? 'canvasUnknown' : '');
    document.querySelector('[data-cmd=undo]').disabled = pending || failed || !saved.canUndo;
    document.querySelector('[data-cmd=redo]').disabled = pending || failed || !saved.canRedo;
    layoutControls();
  }
  function accept(record) {
    host.guard?.(record.revision);
    saved = record;
    state = structuredClone(record.graph);
    paperLibrary?.restore();
    render();
  }
  let saveAttempt = 0, lastWrite;
  function confirmSaved(record) {
    pending = false;
    failed = false;
    $('host-warning').hidden = true;
    accept(record);
  }
  function reloadSaved() {
    if (pending || !failed) return;
    if (window.confirm('重新读取会替换当前图中尚未确认的修改。建议先导出当前图。确定重新读取吗？'))
      void commit(() => host.read());
  }
  async function commit(write, proposal) {
    if (pending) return;
    const attempt = ++saveAttempt;
    pending = true;
    // Keep search, browsing, pan, zoom and export available. change() gates
    // mutations until the workspace has acknowledged the previous revision.
    const receipt = Promise.resolve().then(write);
    saveBadge();
    try {
      confirmSaved(await window.BrevessMechanismSaveDeadline(() => receipt));
    } catch(error) {
      failed = true;
      if (proposal) state = proposal;
      const warning = $('host-warning');
      warning.hidden = false;
      if (error.code === 'MECHANISM_SAVE_OUTCOME_UNKNOWN') {
        // A deadline doesn't cancel the original write. Reconcile its own
        // late receipt, never resend it or overwrite a subsequent reload.
        receipt.then(record => {
          if (attempt !== saveAttempt || pending || !failed || !document.defaultView) return;
          confirmSaved(record);
          toast('已收到工作区确认，图已同步。');
        }).catch(err => {
          if (attempt === saveAttempt && failed) toast(err.message);
        });
      }
      const prefix = error.code === 'MECHANISM_SAVE_OUTCOME_UNKNOWN' ? '' : '修改尚未保存 · ';
      const detail = error.message === 'FIGURE_WORKSPACE_CONTEXT_MISMATCH'
        ? '论文工作区版本已变化。可先导出当前图，再关闭画布，从论文侧栏重新打开。'
        : error.message || error;
      warning.replaceChildren(document.createTextNode(prefix + detail + ' '));
      for (const [label, action] of [['导出当前图', () => commands['json-export']()], ['重新读取', reloadSaved]]) {
        const b = document.createElement('button'); b.type='button'; b.textContent=label;
        b.onclick=action; warning.append(b);
      }
    } finally { pending = false; saveBadge(); }
  }
  function linkedGraph(graph) {
    if(figure)return graph;
    const ids=new Set([...graph.bindings,...graph.nodeMaterials].map(r=>r.sourceId));
    const sources=graph.sources.filter(s=>ids.has(s.id)||s.recorded);
    const docs=new Set([...sources,...graph.nodeMaterials].map(s=>s.docId));
    return {...graph,sources,documents:graph.documents.filter(d=>docs.has(d.id))};
  }
  function change(label, edit, editCatalog = false) {
    if(presentation)throw Error('请退出演示后再编辑。');
    host.guard?.(saved.revision);
    if (failed) throw Error('上次修改未确认，请关闭此弹窗，查看画布顶部的保存提示。');
    if (pending) throw Error('正在等待工作区确认保存。');
    // Moving a node should not copy and serialize every paper opened in
    // the picker. Only material editors and the article canvas edit sources.
    const catalog = (graph) => ({sources:graph.sources, documents:graph.documents});
    const editable = figure || editCatalog ? state : {...state, sources:[], documents:[]};
    const next = S.clone(editable);
    if (editable !== state) Object.assign(next, catalog(state));
    const result = edit(next);
    const changed = editable === state ? next : {...next, sources:[], documents:[]};
    if (JSON.stringify(changed) !== JSON.stringify(editable)) {
      state = next;
      lastWrite = commit(() => host.write(linkedGraph(next), saved.revision, label), next);
    }
    return result;
  }
  function travel(redo) {
    if (!pending && !failed) void commit(() => host.travel(redo, saved.revision));
  }
  function dialog(title, body) {
    const el = $('modal');
    el.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">${E(title)}</h2><button type="button" data-cmd="close-dialog" class="close" aria-label="关闭">×</button></div>${body}`;
    if (!el.open) el.showModal();
  }
  function closeDialog() {
    if ($('modal').open) $('modal').close();
    guardAction = null;
    if (ui.connectTo) {
      resetPanel();
      render();
    }
  }
  $('modal').addEventListener('cancel', (e) => {
    if (ui.connectTo) {
      e.preventDefault();
      closeDialog();
    }
  });
  function leave(action) {
    if (!ui.draft?.dirty) {
      ui.draft = null;
      action();
      return;
    }
    guardAction = action;
    dialog(
      '保留正在填写的判断？',
      '<p class="prompt">这条证据的判断尚未保存。继续填写可保留当前来源、条件和草稿。</p><div class="commit-row">' +
        B('discard', '放弃草稿') +
        B('stay', '继续填写', '', 'primary') +
        '</div>'
    );
    $('modal').querySelector('[data-cmd=stay]').focus();
  }
  function resetPanel() {
    clearTimeout(connectionTimer);
    ui.draft = null;
    ui.panel = 'inspect';
    ui.tool = 'select';
    ui.connectFrom = '';
    ui.connectTo = '';
    ui.connectId = '';
    ui.connectAppearance = null;
  }
  function focusRight() {
    if (!figure && matchMedia('(max-width:760px)').matches)
      $('inspector').scrollIntoView({ block: 'start', behavior: 'instant' });
    $('properties').scrollTop = 0;
  }
  function chooseEdge(id, showEvidence = true, stance = '') {
    if (!edges().some((e) => e.id === id)) return;
    if (ui.panel === 'target') {
      startDraft(ui.sourceId, id, ui.obsId);
      return;
    }
    if (ui.draft?.edgeId === id) return;
    leave(() => {
      resetPanel();
      ui.view = 'board';
      ui.edgeId = id;
      ui.nodeIds = [];
      if (Object.hasOwn(S.stances, stance)) evidenceFilters.set(id, stance);
      render();
      if (showEvidence) focusRight();
      else {
        $('properties').scrollTop = 0;
        if (mobile.matches) $('stage').scrollIntoView({ block: 'nearest', behavior: 'instant' });
      }
    });
  }
  function chooseNode(id, additive = false) {
    if (ui.panel === 'target') {
      if(paperLibrary){
        const src=ui.sourceId;resetPanel();ui.nodeIds=[id];ui.edgeId='';render();
        materialDialog(node(),'src/'+src);return;
      }
      toast('选择一条关系线，或使用右栏的关系列表。');
      return;
    }
    if (ui.tool === 'connect') {
      if (!ui.connectFrom) {
        ui.connectId = S.uid('edge');
        ui.connectFrom = id;
        ui.nodeIds = [];
        ui.edgeId = '';
        render();
        return;
      }
      if (ui.connectTo) return;
      ui.connectTo = id;
      render();
      // Paint the completed connection before its properties cover the canvas.
      connectionTimer = setTimeout(() => {
        if (ui.tool === 'connect' && ui.connectTo === id) edgeEditor(null, ui.connectFrom, id);
      }, 160);
      return;
    }
    chooseNodes(window.SciLLM.canvasToggleSelection(ui.nodeIds, id, additive || ui.tool === 'multi'));
  }
  function chooseNodes(ids) {
    const keepTool = ui.tool === 'multi';
    leave(() => {
      resetPanel();
      if (keepTool) ui.tool = 'multi';
      ui.view = 'board';
      ui.nodeIds = [...new Set(ids)];
      ui.edgeId = '';
      render();
      $('board-svg').focus({ preventScroll: true });
      $('properties').scrollTop = 0;
    });
  }
  function boardView() {
    leave(() => {
      resetPanel();
      ui.view = 'board';
      if (!ui.nodeIds.length && !ui.edgeId) ui.edgeId = edges()[0]?.id || '';
      render();
    });
  }
  const sourceGroup = (s) => (figure ? s.figureId : s.docId);
  function libraryView(docId = '', selected = '') {
    if (figure) return selected ? showOrigin(selected) : boardView();
    leave(() => {
      resetPanel();
      ui.view = 'catalog';
      ui.docFilter = docId;
      ui.catalogQuery = '';
      ui.catalogKind = '';
      const first = selected
        ? source(selected)
        : state.sources.find((s) => !docId || sourceGroup(s) === docId);
      ui.sourceId = first?.id || '';
      ui.obsId = first?.observations[0]?.id || '';
      $('catalog-query').value = '';
      $('catalog-type').value = '';
      render();
      if (matchMedia('(max-width:760px)').matches) $('center').scrollIntoView({ block: 'start' });
    });
  }
  function startTarget(srcId, obsId) {
    const src = source(srcId);
    if (!src) return;
    leave(() => {
      resetPanel();
      ui.view = 'board';
      ui.panel = 'target';
      ui.sourceId = src.id;
      ui.obsId = S.getObs(src, obsId).id;
      ui.nodeIds = [];
      ui.edgeId = '';
      render();
      if (matchMedia('(max-width:760px)').matches) $('center').scrollIntoView({ block: 'start' });
    });
  }
  function startDraft(srcId, edgeId, obsId, editId = '', grade = '') {
    const src = source(srcId),
      target = edges().find((e) => e.id === edgeId);
    if (!src || !target) return;
    let obs = obsId
      ? S.getObs(src, obsId)
      : src.observations.find((o) => !S.bound(state, edgeId, srcId, o.id)) || src.observations[0];
    const edit = editId && state.bindings.find((b) => b.id === editId);
    if (edit) obs = S.getObs(src, edit.obsId);
    resetPanel();
    Object.assign(ui, { view: 'board', panel: 'draft', edgeId, nodeIds: [], sourceId: srcId, obsId: obs.id });
    ui.draft = {
      edgeId,
      sourceId: srcId,
      obsId: obs.id,
      editId: edit?.id || '',
      stance: figure ? 'support' : edit?.stance || 'pending',
      note: edit?.note || '',
      ...(figure
        ? { types: edit ? figure.gradeTypes(figure.gradeOf(edit.types)) : figure.gradeTypes(grade) }
        : {}),
      dirty: false
    };
    render();
    focusRight();
  }
  function showOrigin(srcId, obsId, grade, refId) {
    const src = source(srcId),
      obs = S.getObs(src, obsId),
      doc = S.getDoc(state, src);
    dialogOrigin = { srcId, obsId: obs.id };
    if (figure)
      return dialog(
        figure.levels[src.kind] + '出处',
        figure.detail(state, src, grade) + B('locate-source','在解图中定位',`data-source="${E(src.id)}"`) +
          `<div class="commit-row">${B('close-dialog', '返回', '', 'primary')}</div>`
      );
    const ref = state.bindings.find(b=>b.id===refId) ||
      state.nodeMaterials.find(b=>b.nodeId===ui.nodeId&&b.sourceId===srcId);
    const finding = obs.text && obs.text!==doc.title ? S.preview(state,src,obs) : '';
    dialog('证据出处',
      `<p><strong>${E(doc.title)}</strong></p><p class="meta">${E(src.locator)}</p>${S.citationDetails(doc,src)}
      ${src.origin?.source?.workspaceId ? B('locate-source',src.kind==='paper'?'打开本地文献':'在文献中定位 '+src.locator,`data-source="${E(src.id)}"`) : ''}
      ${ref?.note?`<h3>附加说明</h3><p class="material-note">${E(ref.note)}</p>`:''}
      ${src.title!==doc.title?`<h3>${E(src.title)}</h3>`:''}${S.obsSelect(src,obs,'origin-obs')}${finding}
      ${obs.values || obs.image ? `<h3>原始观察</h3><p>${E(obs.text)}</p>` : ''}
      ${obs.inference && obs.inference!==doc.title && obs.inference!==obs.text ? `<h3>解读与边界</h3><p>${E(obs.inference)}</p>` : ''}
      <div class="commit-row">${B('close-dialog', '返回', '', 'primary')}</div>`);
  }
  function blank() {
    if (ui.panel === 'target' || (ui.draft && !ui.draft.dirty)) return;
    if (ui.tool === 'multi') return chooseNodes([]);
    leave(() => {
      resetPanel();
      ui.edgeId = '';
      ui.nodeIds = [];
      render();
    });
  }
  function commitRoute(label, route, points, preserveOffsets = false) {
    const e = edges().find((item) => item.id === route.edgeId);
    const from = state.nodes.find((n) => n.id === e.from),
      to = state.nodes.find((n) => n.id === e.to);
    change(label, (s) => {
      s.edges.find((item) => item.id === e.id).routing = S.routing.save(
        points,
        route,
        from,
        to,
        preserveOffsets
      );
    });
    render();
  }
  function applyPorts(edge, proposal) {
    edge.sourcePort = proposal.sourcePort;
    edge.targetPort = proposal.targetPort;
    if (proposal.routing) edge.routing = proposal.routing;
    else delete edge.routing;
  }
  function moveTile(srcId, point, tileId = '', grade) {
    change(tileId ? '移动材料色块' : '放置材料色块', (graph) =>
      figure.placeTile(graph, srcId, point, tileId, grade)
    );
    render();
  }
  function removeTile(id) {
    change('移除画布色块', (graph) => {
      graph.materialTiles = graph.materialTiles.filter((t) => t.id !== id);
    });
    closeDialog();
    render();
  }
  function showTile(id) {
    const tile = state.materialTiles.find((t) => t.id === id);
    if (!tile) return;
    const src = source(tile.sourceId);
    dialog(
      figure.levels[src.kind] + '材料',
      figure.detail(state, src, tile.grade) +
        `<div class="commit-row">${B('remove-tile', '从画布移除', `data-tile-id="${E(id)}"`)}${B('locate-source', '在解图中定位', `data-source="${E(src.id)}"`)}${B('close-dialog', '返回', '', 'primary')}</div>`
    );
  }
  function dropMaterial(srcId, edgeId, nodeId, point, tileId = '', grade) {
    leave(() => {
      if (nodeId) {
        resetPanel();
        ui.nodeIds = [nodeId];
        ui.edgeId = '';
        render();
        return materialDialog(node(), 'src/' + srcId);
      }
      if (edgeId) return startDraft(srcId, edgeId, undefined, '', grade);
      if (figure && point) {
        resetPanel();
        return moveTile(srcId, point, tileId, grade);
      }
      startTarget(srcId);
    });
  }
  const board = S.createBoard($('board-svg'), {
    state: () => state,
    ui: () => ({
      ...ui,
      presenting: !!presentation,
      locked: pending || failed || !!ui.draft || ui.panel === 'target',
      candidates: ui.panel === 'target' ? source(ui.sourceId)?.hints : []
    }),
    node: chooseNode,
    selectNodes: chooseNodes,
    editGroup: (label, nodes, preview) =>
      safe(() => {
        const updates = new Map(nodes.map((n) => [n.id, n]));
        let committed = false;
        try {
          change(label, (graph) => {
            for (const n of graph.nodes) {
              const box = updates.get(n.id);
              if (!box || n.locked) continue;
              if (box.width !== n.width || box.height !== n.height) n.sizeMode = 'manual';
              Object.assign(n, { x: box.x, y: box.y, width: box.width, height: box.height });
            }
          });
          committed = true;
        } finally {
          render(new Set(updates.keys()), committed ? preview : null);
        }
      }),
    newNodeAt: (point) =>
      leave(() => {
        resetPanel();
        render();
        nodeEditor(null, point);
      }),
    edge: chooseEdge,
    blank,
    cancelConnection: () => {
      resetPanel();
      render();
    },
    message: toast,
    route: (route, points, free) => safe(() => commitRoute('调整关系走线', route, points, free)),
    endpoint: (end, proposal) =>
      safe(() => {
        const edge = edges().find((e) => e.id === proposal.id);
        if (edge.from !== proposal.from || edge.to !== proposal.to) return edgeEditor(edge, '', '', proposal);
        change(end === 'source' ? '移动关系起点' : '移动关系终点', (s) => {
          applyPorts(
            s.edges.find((e) => e.id === edge.id),
            proposal
          );
        });
        render();
      }),
    label: (id, fraction) =>
      safe(() => {
        change('移动关系标签', (s) => {
          s.edges.find((e) => e.id === id).labelFraction = fraction;
        });
        if (ui.edgeId !== id) resetPanel();
        ui.edgeId = id;
        ui.nodeIds = [];
        render();
      }),
    sidebarDrag: host.sidebarDrag,
    drop: (srcId, edgeId, nodeId, point) => safe(() => dropMaterial(srcId, edgeId, nodeId, point)),
    move: (id, point, preview, resize) =>
      safe(() => {
        const n = state.nodes.find((n) => n.id === id);
        if (n.locked) {
          render();
          return toast('此节点已锁定，可在属性中解除。');
        }
        change(resize ? '调整节点大小' : '移动节点', (s) =>
          Object.assign(
            s.nodes.find((n) => n.id === id),
            point,
            resize ? { sizeMode: 'manual' } : {}
          )
        );
        render(id, preview);
      })
  });
  function safe(fn) {
    try {
      const p = fn();
      if (p?.catch) p.catch((err) => toast(err.message));
    } catch (err) {
      toast(err.message);
    }
  }
  const icons = {
    undo: 'M8 5 3 10l5 5M4 10h9a6 6 0 0 1 0 12',
    redo: 'm16 5 5 5-5 5m4-5h-9a6 6 0 0 0 0 12',
    pointer: 'M5 19V5h14M5 5l13 13',
    multi: 'M4 8V4h4m3 0h2m3 0h4v4m0 3v2m0 3v4h-4m-3 0h-2m-3 0H4v-4m0-3v-2',
    move: 'M12 2v20M2 12h20m-13-7 3-3 3 3m-6 14 3 3 3-3M5 9l-3 3 3 3m14-6 3 3-3 3',
    node: 'M4 4h16v16H4zM8 12h8m-4-4v8',
    connect: 'M4 15h4v4H4zM16 4h4v4h-4zM8 17h4V6h4',
    minus: 'M5 12h14',
    plus: 'M5 12h14m-7-7v14',
    fit: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6'
  };
  document.querySelectorAll('[data-icon]').forEach((b) => {
    b.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[b.dataset.icon]}"/></svg>`;
  });
  const mobile = matchMedia('(max-width:760px)');
  $('alignment-toggle').checked = ui.alignment;
  $('alignment-toggle').addEventListener('change', (e) => {
    board.cancelDrag();
    ui.alignment = e.target.checked;
    try {
      sessionStorage.setItem(alignmentKey, ui.alignment ? 'on' : 'off');
    } catch {
      toast('辅助对齐设置仅在本次打开时生效。');
    }
  });
  let directoryCollapsed = mobile.matches;
  ui.materials = !mobile.matches;
  function directory() {
    document.body.classList.toggle('left-collapsed', directoryCollapsed);
    const toggle = document.querySelector('[data-cmd=toggle-directory]');
    toggle.textContent = directoryCollapsed
      ? mobile.matches
        ? '展开目录 ›'
        : '»'
      : mobile.matches
        ? '收起目录'
        : '«';
    toggle.setAttribute('aria-expanded', String(!directoryCollapsed));
    toggle.setAttribute('aria-label', directoryCollapsed ? '展开课题目录' : '收起课题目录');
    toggle.title = toggle.getAttribute('aria-label');
    const row = (cmd, title, data = '', active = false, sub = '') =>
      `<div class="tree-row"><button data-cmd="${cmd}" ${data} class="tree-main ${active ? 'selected' : ''}"><span>${E(title)}</span>${sub ? `<small>${E(sub)}</small>` : ''}</button></div>`;
    $('tree').innerHTML =
      '<div class="project-label">当前课题</div><div class="tree-section">假说梳理</div>' +
      row(
        'board',
        state.title,
        '',
        ui.view === 'board',
        state.nodes.length + ' 节点 · ' + edges().length + ' 条关系'
      ) +
      '<div class="tree-section">关系</div>' +
      edges()
        .map((e) =>
          row(
            'select-edge',
            S.edgeName(state, e),
            `data-edge-id="${E(e.id)}"`,
            ui.view === 'board' && ui.edgeId === e.id
          )
        )
        .join('') +
      '<div class="tree-section">解图证据</div>' +
      state.documents
        .map((d) =>
          row('doc', d.title, `data-doc="${E(d.id)}"`, ui.view === 'catalog' && ui.docFilter === d.id)
        )
        .join('');
  }
  function materialLibrary() {
    const focus = ui.view === 'catalog' || !['inspect', 'routing'].includes(ui.panel);
    const expanded = focus || ui.properties;
    $('right').classList.toggle('focus-inspector', focus);
    $('right').classList.toggle('library-collapsed', !ui.materials);
    $('right').classList.toggle('inspector-collapsed', !expanded);
    const properties = document.querySelector('[data-cmd=toggle-properties]');
    properties.setAttribute('aria-expanded', String(expanded));
    properties.disabled = focus;
    $('library').hidden = focus;
    $('property-split').hidden = focus || !ui.materials || !expanded;
    const toggle = document.querySelector('[data-cmd=toggle-material]');
    toggle.setAttribute('aria-expanded', String(ui.materials && !focus));
    $('library-content').hidden = !ui.materials || focus;
    if (paperLibrary) return paperLibrary.mount($('library-content'));
    const listed = S.relevant(state, edge()).slice(0, 3);
    $('library-content').innerHTML =
      listed
        .map(
          (s) =>
            `<button class="material-row" data-cmd="material" title="${E(S.getDoc(state, s).title + ' · ' + s.locator + ' · ' + s.title)}" draggable="true" data-source="${E(s.id)}"><span class="locator">${E(s.locator)}</span><span>${E(s.title)}</span></button>`
        )
        .join('') + '<p class="meta">可将材料拖到节点或关系线上。</p>';
  }
  function openPaperPicker() {
    ui.materials=true; ui.panel="inspect"; render(); paperLibrary.focus();
  }
  function materialDialog(n, startKey = '', editingId = '') {
    if (!n) return;
    const existing = (state.nodeMaterials || []).find(
      (m) => m.nodeId === n.id && (editingId ? m.id === editingId : startKey && S.materialKey(m) === startKey)
    );
    dialog(existing ? '编辑节点材料' : '添加节点材料', S.materialForm(state, n, startKey, existing));
  }
  function showMaterial(key) {
    const m = S.materialCatalog(state).find((m) => m.key === key);
    if (!m) return;
    if (m.source) return showOrigin(m.source.id);
    dialog(
      m.figure ? '图的出处' : '文献出处',
      S.materialOrigin(state, m) +
        '<div class="commit-row">' +
        B('close-dialog', '返回', '', 'primary') +
        '</div>'
    );
  }
  function filterMaterials(form) {
    const query = $('material-search').value.trim().toLowerCase().split(/\s+/).filter(Boolean),
      kind = $('material-kind')?.value || '';
    let count = 0;
    for (const row of form.querySelectorAll('.material-option')) {
      row.hidden =
        (!!kind && row.dataset.kind !== kind) || query.some((t) => !row.dataset.search.includes(t));
      if (!row.hidden) count++;
    }
    $('material-empty').hidden = !!count;
  }
  let inspectorOverride = null;
  let lastInspectorContext = '';
  function figureInspectorVisibility() {
    const editing = ui.panel !== 'inspect' && ui.panel !== 'routing';
    const context = JSON.stringify([ui.edgeId, ui.nodeIds, ui.panel]);
    if (context !== lastInspectorContext) inspectorOverride = null;
    lastInspectorContext = context;
    const visible = inspectorOverride ?? Boolean(editing || ui.nodeIds.length || ui.edgeId);
    $('right').hidden = !visible;
    $('right-split').hidden = !visible;
    $('inspect-toggle').setAttribute('aria-expanded', String(visible));
  }
  if (figure) {
    function toggleInspector() {
      inspectorOverride = $('right').hidden;
      figureInspectorVisibility();
      if (!inspectorOverride) $('inspect-toggle').focus({ preventScroll: true });
    }
    $('inspect-toggle').onclick = toggleInspector;
    $('inspect-close').onclick = toggleInspector;
  }
  function inspector() {
    if (figure) figureInspectorVisibility();
    let body = '',
      title = '属性',
      subtitle = '';
    if (ui.view === 'catalog') {
      const src = source(ui.sourceId);
      title = figure ? '材料详情' : '解图证据';
      subtitle = src ? (figure ? figure.levels[src.kind] : S.kinds[src.kind]) : '';
      body = src
        ? S.catalogInspector(state, src, ui.obsId)
        : ui.docFilter && !figure
          ? S.materialOrigin(state, { doc: state.documents.find((d) => d.id === ui.docFilter) })
          : `<p class="empty-message">${figure ? '选择一项材料查看出处。' : '选择一个来源查看观察。'}</p>`;
    } else if (ui.panel === 'target') {
      const src = source(ui.sourceId),
        obs = S.getObs(src, ui.obsId);
      title = '选择目标关系';
      subtitle = '绑定中';
      body = `<h2>${E(src.locator + ' · ' + src.title)}</h2>${S.sourceIdentity(state, src)}<p>${E(obs.text)}</p><p class="note-line">${paperLibrary?'点选画布中的节点或联系，或从下方选择。':'点选画布中的关系线，或从下方列表选择。'}</p>${paperLibrary?state.nodes.map(n=>B('choose-material-node',n.label,'data-node-id="'+E(n.id)+'"','target-row')).join(''):''}${S.targetList(state, src)}<div class="commit-row">${B('cancel-target', '返回来源')}</div>`;
    } else if (ui.panel === 'draft' && ui.draft) {
      title = '关系证据';
      subtitle = '绑定中 · ' + S.edgeName(state, edge());
      body = S.draftPanel(state, ui.draft);
    } else if (ui.panel === 'pick' && edge()) {
      title = figure ? '本文材料' : '材料库';
      subtitle = '选择证据';
      body = S.picker(state, ui, edge());
    } else if (ui.tool === 'connect') {
      title = '创建关系';
      const name = (id) => state.nodes.find((n) => n.id === id)?.label || '';
      body =
        '<dl class="connection-steps"><dt>起点</dt><dd>' +
        E(name(ui.connectFrom) || '点选一个节点') +
        '</dd><dt>终点</dt><dd>' +
        E(name(ui.connectTo) || (ui.connectFrom ? '点选要连接的节点' : '待选择')) +
        '</dd></dl>' +
        B('select', '取消连线');
    } else if (ui.nodeIds.length > 1) {
      const selected = state.nodes.filter((n) => ui.nodeIds.includes(n.id));
      const locked = selected.filter((n) => n.locked).length;
      subtitle = selected.length + ' 个节点';
      body =
        '<h2>所选节点</h2><div class="group-members">' +
        selected.map((n) => '<span>' + E(n.label) + '</span>').join('') +
        '</div><p class="meta">点选框旁的图标对齐或等距分布。拖左右边调宽，拖上下边调高。</p>' +
        (locked ? '<p class="meta">' + locked + ' 个节点已锁定拖动和缩放。</p>' : '');
    } else if (node()) {
      subtitle = '1 个节点';
      body = S.nodeInspector(state, node());
    } else if (edge()) {
      subtitle = '1 条关系';
      const current = board.routes().find((r) => r.edgeId === ui.edgeId);
      body = S.edgeInspector(state, edge(), evidenceFilters.get(ui.edgeId), {
        editing: ui.panel === 'routing',
        canAlign: !!board.alignableBends(),
        temporary: current?.temporarilyAuto,
        blocked: current?.blocked
      });
    } else {
      body =
        (figure
          ? '<h2>图表梳理</h2><p>从插件侧栏把整图、证据块或 Panel 拖到节点、关系或画布空白处。</p>'
          : '<h2>机制图绘制</h2><p>选择节点或联系后，从材料库添加文献或图表证据。</p>') +
        B('new-node', '添加节点');
    }
    $('inspector-heading').textContent = title;
    $('selection-count').textContent = subtitle;
    if (!figure && ui.nodeIds.length && ui.panel==='inspect' && ui.view==='board') {
      const colors = new Set(state.nodes.filter(n=>ui.nodeIds.includes(n.id)).map(n=>n.color||''));
      const color = colors.size===1 && [...colors][0];
      body = `<div class="node-palette"><label>节点颜色 <input type="color" id="node-color" value="${/^#[0-9a-f]{6}$/i.test(color)?color:'#ffffff'}"></label>${colors.size>1?'多种颜色':''}${B('reset-color','恢复默认','','quiet-edit')}</div>` + body;
    }
    $('properties').innerHTML = body;
    const actions = $('properties').querySelector('.commit-row'),
      footer = $('inspector-actions');
    footer.replaceChildren();
    footer.hidden = !actions;
    if (actions) footer.append(actions);
    const pickType = $('properties').querySelector('[data-change=pick-kind]');
    if (pickType) pickType.value = ui.pickKind;
  }
  function render(movedId, preview) {
    const available = new Set(state.nodes.map((n) => n.id));
    ui.nodeIds = ui.nodeIds.filter((id) => available.has(id));
    if (!edges().some((e) => e.id === ui.edgeId)) ui.edgeId = '';
    if (!source(ui.sourceId))
      ui.sourceId =
        (ui.view === 'catalog' && ui.docFilter
          ? state.sources.find((s) => sourceGroup(s) === ui.docFilter)
          : state.sources[0]
        )?.id || '';
    if (
      ui.view === 'catalog' &&
      ui.docFilter &&
      !(figure ? state.figureDirectory : state.documents).some((d) => d.id === ui.docFilter)
    )
      ui.docFilter = '';
    document.querySelectorAll('.mode-switch button').forEach((b) => {
      const active = (b.dataset.cmd === 'board') === (ui.view === 'board');
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    $('canvas-shell').hidden = ui.view !== 'board';
    if (!figure) $('source-catalog').hidden = ui.view !== 'catalog';
    $('view-title').textContent =
      ui.view === 'board' ? state.title : figure ? '本文图解材料' : '解图 · 证据图表';
    if (!figure) $('stance-key').hidden = ui.view !== 'board';
    $('alignment-control').hidden = ui.view !== 'board';
    if ($('present')) $('present').hidden=ui.view!=='board';
    $('layout-actions').hidden = ui.view !== 'board';
    if (!figure) $('all-sources').hidden = ui.view !== 'catalog' || !ui.docFilter;
    const back=document.querySelector('.return-to-graph');if(back)back.hidden=ui.view!=='catalog';
    for (const b of $('tool-rail').querySelectorAll('button')) {
      b.classList.toggle('active', b.dataset.cmd === ui.tool);
      b.setAttribute('aria-pressed', String(b.dataset.cmd === ui.tool));
    }
    if (!figure) {
      directory();
      materialLibrary();
    }
    figure?.updateMatrix(state, ui);
    if (ui.view === 'catalog') $('catalog-rows').innerHTML = S.catalogRows(state, ui);
    else board.render(movedId, preview);
    painter?.sync();
    inspector();
    const hints =
      ui.tool === 'connect'
        ? ui.connectFrom
          ? ui.connectTo
            ? '已连接起点和终点，填写关系后保存'
            : '移动鼠标预览连线，点终点完成 · Esc 取消'
          : '选择起点节点，Esc 取消'
        : ui.tool === 'multi' && ui.nodeIds.length < 2
          ? '点选多个节点，或拖动空白处框选'
          : ui.panel === 'target'
            ? '点选要关联的关系线'
            : '';
    const visibleRoutes = ui.view === 'board' ? board.routes() : [];
    const blocked = visibleRoutes.filter((r) => r.blocked).length;
    const temporary = visibleRoutes.filter((r) => r.temporarilyAuto).length;
    const editable = board.editableRoute();
    const dragHint = !editable
      ? ''
      : editable.points.length === 2
        ? '拖 □ 起点或 ◆ 终点换边，拖短柄折线，拖文字沿线移动'
        : '拖 □ 起点或 ◆ 终点换边，拖圆点调拐角，拖文字沿线移动';
    $('canvas-hint').textContent =
      hints ||
      (blocked
        ? blocked + ' 条关系暂时无法避障，请移动节点。'
        : temporary
          ? temporary + ' 条手调连线在临时绕行，原路径已保留。'
          : [dragHint, ui.edgeId && !ui.draft && ui.panel !== 'target' ? 'Delete 删除联系' : '']
              .filter(Boolean)
              .join(' · '));
    if (ui.view === 'board' && ui.panel === 'routing') {
      $('canvas-hint').innerHTML =
        '<span>' +
        dragHint +
        '</span>' +
        B('alternate-routing', '换条走法', 'title="为这条关系尝试另一条避障路径"') +
        B('finish-routing', '收起');
    }
    $('canvas-hint').classList.toggle('route-hint', ui.panel === 'routing');
    $('canvas-hint').hidden = !$('canvas-hint').textContent;
    $('context-status').textContent =
      (figure ? '' : `当前假说 · ${ui.view === 'board' ? '假说梳理' : '解图证据图表'} · `) +
      state.nodes.length +
      ' 节点 · ' +
      edges().length +
      ' 条关系 · ' +
      state.bindings.length +
      ' 条证据关联';
    if(!figure){
      const docs=linkedGraph(state).documents;
      const count=new Set(docs.map(S.studyId)).size;
      $('view-title').title=state.title+' · '+count+' 份独立来源（优先按 PMID 去重）';
      $('study-count').textContent=count+' 份来源';
      $('study-count').title='按 PMID、DOI 或来源 ID 去重的文献记录，不代表独立实验数';
    }
    saveBadge();
    if (!pending && !failed) {
      const target = host.rendered?.(saved.revision);
      if (target && edges().some(e => e.id === target)) chooseEdge(target);
      else if (target && available.has(target)) chooseNodes([target]);
    }
  }
  function pick() {
    if (paperLibrary) return openPaperPicker();
    if (!edge()) return;
    resetPanel();
    ui.panel = 'pick';
    ui.pickQuery = '';
    ui.pickKind = '';
    render();
    focusRight();
    $('pick-query')?.focus({ preventScroll: true });
  }
  function fitNode(id) {
    const target = state.nodes.find((n) => n.id === id);
    if (!target || target.locked) return;
    const box = S.fittedNodeBox(target);
    if (state.nodes.some((n) => n.id !== id && S.overlap(n, box, 10)))
      throw Error('请先移开相邻节点，为这个名称留出空间。');
    change('节点适应名称', (s) =>
      Object.assign(
        s.nodes.find((n) => n.id === id),
        box,
        { sizeMode: 'auto' }
      )
    );
    render();
  }
  function fitDefaultNodes() {
    let fitted = 0;
    change('默认节点适应名称', (s) => {
      for (const n of s.nodes) {
        if (n.locked || n.sizeMode || n.width !== 146 || n.height !== 66) continue;
        const box = S.fittedNodeBox(n);
        if (s.nodes.some((other) => other !== n && S.overlap(other, box, 10))) continue;
        Object.assign(n, box, { sizeMode: 'auto' });
        fitted++;
      }
    });
    render();
    toast(fitted ? '已调整 ' + fitted + ' 个节点，可撤销。' : '当前没有使用旧版默认尺寸的节点。');
  }
  function nodeEditor(n, point = null) {
    newNodeAt = point;
    const title = n ? '编辑节点' : '添加节点',
      auto = !n || n.sizeMode === 'auto',
      fit = S.fittedNodeSize(n?.label || '');
    dialog(
      title,
      `<form id="node-form" data-id="${E(n?.id || '')}"><label class="field"><span>节点名称</span><textarea name="label" rows="2" required maxlength="160" placeholder="按 Enter 换行" autofocus>${E(n?.label || '')}</textarea></label><label class="field"><span>说明（选填，悬停可见）</span><input name="caption" maxlength="160" value="${E(n?.caption || '')}"></label><label class="size-mode"><input name="autoSize" type="checkbox" ${auto ? 'checked' : ''} ${n?.locked ? 'disabled' : ''}>尺寸随名称调整</label><div class="field-pair">${[
        ['width', '宽度', fit.width],
        ['height', '高度', fit.height]
      ]
        .map(
          ([key, title, def]) =>
            `<label class="field"><span>${title}</span><input name="${key}" type="number" step="any" min="${Math.min(S.routing.minSize[key], n?.[key] ?? def)}" value="${E(n?.[key] ?? def)}" required ${n?.locked ? 'readonly' : ''}></label>`
        )
        .join(
          ''
        )}</div><p class="field-error" role="alert"></p><div class="commit-row">${B('close-dialog', '取消')}<button class="primary">保存节点</button></div></form>`
    );
  }
  function edgeEditor(existing, from = '', to = '', proposal = null) {
    if (!state.nodes.length) return toast('请先添加节点。');
    const opts = (id) =>
      state.nodes
        .map((n) => `<option value="${E(n.id)}" ${n.id === id ? 'selected' : ''}>${E(n.label)}</option>`)
        .join('');
    newEdge = existing?.id || '';
    endpointDraft = proposal;
    const polarity = existing?.polarity || 'neutral',
      name = existing ? S.edgeLabel(existing) : '';
    const directions = Object.entries(S.actions)
      .map(([v, label]) => `<option value="${v}" ${v === polarity ? 'selected' : ''}>${label}</option>`)
      .join('');
    const symbols = { arrow: '▶', open: '❯', bar: '⊣', dot: '●', diamond: '◆', none: '—' };
    const markers = Object.entries(S.endMarkers)
      .map(
        ([v, label]) =>
          `<option value="${v}" ${existing?.endMarker === v ? 'selected' : ''}>${symbols[v]}　${label}</option>`
      )
      .join('');
    dialog(
      existing ? '编辑关系' : '创建关系',
      `<form id="edge-form" data-auto-name="${S.actions[polarity]}">
      <label class="field"><span>关系名称（选填）</span><textarea name="edgeName" placeholder="留空只显示证据" rows="2" maxlength="160" autofocus>${E(name)}</textarea></label>
      <div class="field-pair"><label class="field"><span>起点</span><select name="from">${opts(proposal?.from || existing?.from || from)}</select></label><label class="field"><span>终点</span><select name="to">${opts(proposal?.to || existing?.to || to)}</select></label></div>
      <div class="field-pair"><label class="field"><span>作用方向</span><select name="polarity">${directions}</select></label><label class="field"><span>线尾样式</span><select name="endMarker"><option value="">随作用方向</option>${markers}</select></label></div>
      <label class="field"><span>线型</span><select name="lineStyle"><option value="">随作用方向</option>${Object.entries(
        S.lineStyles
      )
        .map(([k, v]) => `<option value="${k}" ${existing?.lineStyle === k ? 'selected' : ''}>${v}</option>`)
        .join('')}</select></label>
      <label class="field"><span>关系说明（选填，悬停可见）</span><textarea name="claim" rows="2" maxlength="300">${E(existing?.claim || '')}</textarea></label>
      ${existing ? `<p class="meta">${figure ? '更换端点或作用方向后，关联材料的等级会重置为相关，可重新指定。' : '更换节点或作用方向后，这条关系的证据将标为待判断。'}</p>` : ''}<div class="commit-row">${B('close-dialog', '取消')}<button class="primary">保存关系</button></div></form>`
    );
    updateConnectionForm($('edge-form'));
  }
  function updateConnectionForm(form) {
    if (!ui.connectTo || form?.id !== 'edge-form') return;
    const f = form.elements;
    ui.connectFrom = f.from.value;
    ui.connectTo = f.to.value;
    const name = f.edgeName.value.trim();
    ui.connectAppearance = {
      polarity: f.polarity.value,
      name,
      hideName: !name,
      endMarker: f.endMarker.value,
      lineStyle: f.lineStyle.value
    };
    board.refreshConnection();
  }
  function sourceEditor() {
    sourceFormReturn = ui.panel === 'pick' ? ui.edgeId : '';
    if (figure) return state.figureDirectory.length ? dialog('新建证据块', figure.blockForm(state, ui.docFilter)) : toast('请先在解图中加入 Figure 和 Panel。');
    dialog(
      '录入证据',
      `<form id="source-form"><label class="field"><span>证据类型</span><select name="kind">${Object.entries(
        S.kinds
      )
        .map(([k, v]) => `<option value="${k}">${v}</option>`)
        .join(
          ''
        )}</select></label><label class="field"><span>论文或实验记录名</span><input name="docTitle" required maxlength="180" autofocus></label><label class="field"><span>出处定位</span><input name="locator" required maxlength="100" placeholder="如 Fig. 4B、结果段 3 或记录编号"></label><label class="field"><span>证据标题</span><input name="title" required maxlength="150"></label><label class="field"><span>原始观察或原句</span><textarea name="text" required maxlength="4000"></textarea></label><label class="field"><span>实验条件</span><input name="condition" required maxlength="300" placeholder="来源未交代时可填写“未报告”"></label><details><summary>附原图或来源链接（选填）</summary><label class="field"><span>本地图片</span><input name="image" type="file" accept="image/png,image/jpeg,image/webp"></label><label class="field"><span>来源网址</span><input name="url" type="url" maxlength="1500" placeholder="https://"></label></details><p class="field-error" role="alert"></p><div class="commit-row">${B('close-dialog', '取消')}<button class="primary">${sourceFormReturn ? '保存并核对关联' : '保存证据'}</button></div></form>`
    );
  }
  async function localImage(file) {
    if (!file?.size) return '';
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024)
      throw Error('请选择 12 MB 以内的 PNG、JPEG 或 WebP 图片。');
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const factor = Math.min(1, 1000 / Math.max(image.width, image.height)),
        canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * factor));
      canvas.height = Math.max(1, Math.round(image.height * factor));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/webp', 0.9);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  function saveRef() {
    const d = ui.draft;
    if (!d) return;
    change(d.editId ? (figure ? '修改证据等级' : '修改证据判断') : '添加证据', (s) => {
      S.attach(s, d.edgeId, d.sourceId, d.obsId, d.stance, d.note, d.editId);
      if (figure) S.bound(s, d.edgeId, d.sourceId, d.obsId).types = d.types;
    });
    resetPanel();
    evidenceFilters.set(d.edgeId, figure ? '' : d.stance);
    render();
    focusRight();
    toast(
      figure
        ? (d.editId ? '已更新证据等级 · ' : '已关联材料 · ') + figure.grades[figure.gradeOf(d.types)].label
        : d.editId
          ? '已保存判断。'
          : '已关联到此关系 · ' + S.stances[d.stance]
    );
  }
  let removeTarget = null;
  function removeObject(kind) {
    const item = kind === 'node' ? node() : edge();
    if (!item) return;
    const related = kind === 'node' ? edges().filter((e) => e.from === item.id || e.to === item.id) : [item];
    const ids = new Set(related.map((e) => e.id)),
      refs = state.bindings.filter((b) => ids.has(b.edgeId));
    removeTarget = { kind, id: item.id };
    const what = kind === 'node' ? item.label : S.edgeName(state, item);
    dialog(
      kind === 'node' ? '移除节点' : '移除关系',
      '<p class="prompt">移除「' +
        E(what) +
        '」涉及 ' +
        related.length +
        ' 条关系、' +
        refs.length +
        ' 条证据关联' +
        (kind === 'node'
          ? '、' + (state.nodeMaterials || []).filter((m) => m.nodeId === item.id).length + ' 项节点材料'
          : '') +
        '。来源记录保留在材料库，可撤销此操作。</p><div class="commit-row">' +
        B('close-dialog', '取消') +
        B('confirm-remove', '移除', '', 'primary') +
        '</div>'
    );
  }
  function confirmRemove() {
    if (!removeTarget) return;
    const { kind, id } = removeTarget;
    removeItem(kind, id);
  }
  function removeItem(kind, id, clearSelection = false) {
    change(kind === 'node' ? '移除节点' : '移除关系', (s) => {
      const ids = new Set(
        s.edges.filter((e) => (kind === 'node' ? e.from === id || e.to === id : e.id === id)).map((e) => e.id)
      );
      s.edges = s.edges.filter((e) => !ids.has(e.id));
      if (s.routeOrder) s.routeOrder = s.routeOrder.filter((edgeId) => !ids.has(edgeId));
      if (s.labelWidths) for (const edgeId of ids) delete s.labelWidths[edgeId];
      s.bindings = s.bindings.filter((b) => !ids.has(b.edgeId));
      if (kind === 'node') {
        s.nodes = s.nodes.filter((n) => n.id !== id);
        s.nodeMaterials = (s.nodeMaterials || []).filter((m) => m.nodeId !== id);
      }
    });
    removeTarget = null;
    closeDialog();
    resetPanel();
    ui.nodeIds = [];
    ui.edgeId = clearSelection ? '' : edges()[0]?.id || '';
    render();
    toast('已移除，可撤销。');
  }
  function exportReady() {
    try {
      host.guard?.(failed ? undefined : saved.revision);
      if (!figure && pending) throw Error('请等待本次修改保存后导出。');
      return true;
    } catch (error) { toast(error.message); return false; }
  }
  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type })),
      link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async function optimizeBoard(command) {
    if (activeLayout || pending || failed) return;
    const snapshot = state,
      startRevision = saved.revision,
      routesOnly = command === 'route',
      button = $('layout-actions').querySelector('[data-cmd="' + command + '"]'),
      restoreFocus = document.activeElement === button;
    activeLayout = command;
    layoutControls();
    let best;
    try {
      for (const trial of S.layoutTrials(snapshot, routesOnly ? { routesOnly: true } : { adaptive: true })) {
        best = trial;
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (state !== snapshot || saved.revision !== startRevision || pending || failed || ui.view !== 'board') return;
      }
      if (board.isInteracting() || ui.tool === 'connect' || $('modal').open || ui.draft?.dirty) return;
      change(button.textContent, (graph) => S.applyLayout(graph, best, routesOnly));
      board.reroute();
      render();
      if (best.strategy === 'global') board.frameArrangement();
      const detail = {
        routes: '自动布线完成',
        local: '自动排布完成 · 局部微调',
        global: '自动排布完成 · 整图重排'
      };
      toast(`${detail[best.strategy]} · ${best.quality.crossings} 处交叉 · ${best.quality.bends} 个折点`);
    } finally {
      activeLayout = '';
      layoutControls();
      if (restoreFocus && document.activeElement === document.body && ui.view === 'board')
        button.focus({ preventScroll: true });
    }
  }
  function layoutControls() {
    for (const button of $('layout-actions').querySelectorAll('button')) {
      button.disabled = pending || failed || !!activeLayout;
      button.setAttribute('aria-busy', String(activeLayout === button.dataset.cmd));
    }
  }
  function requestLayout(button) {
    leave(() => {
      resetPanel();
      safe(() => optimizeBoard(button.dataset.cmd));
    });
  }
  function setColor(color) {
    const ids = new Set(ui.nodeIds);
    change('修改节点颜色',graph=>{
      for(const n of graph.nodes)if(ids.has(n.id)){
        if(color)n.color=color;
        else delete n.color;
      }
    });
    render();
  }
  $('properties').addEventListener('change',event=>{
    if(event.target.id==='node-color')safe(()=>setColor(event.target.value));
  });
  let presentation = null;
  let painter;
  if (!figure) {
    $('tool-rail').querySelector('[data-cmd="multi"]').insertAdjacentHTML('afterend',window.BrevessPainter.button);
    painter=window.BrevessPainter.install({
      stage:$('stage'), rail:$('tool-rail'), panel:false, notify:toast,
      scope:()=> !presentation && !failed && !ui.draft && ui.view==='board' && ui.panel!=='target' &&
        ui.tool!=='connect' && !board.isInteracting() ? location.href : null,
      rows:()=>state.nodes, selected:()=>ui.nodeIds,
      write:async mutate=>{
        change('格式刷',graph=>mutate(graph.nodes));
        render();
        await lastWrite;
        if (failed) throw Error('未能确认样式保存，请查看画布上方的提示。');
      }
    });
  }
  function exitShow() {
    if(!presentation)return;
    const before=presentation;
    presentation=null;
    document.body.classList.remove('studio-show');
    Object.assign(ui,before.selection);
    render();
    board.restoreViewport(before.view);
    if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
    requestAnimationFrame(()=>{ if(!presentation)board.restoreViewport(before.view); });
  }
  function present() {
    if (figure || presentation || !exportReady() || failed || ui.draft || ui.tool==='connect' || board.isInteracting())
      return toast('请先完成当前操作。');
    presentation={view:board.viewport(),selection:{tool:ui.tool,nodeIds:ui.nodeIds,edgeId:ui.edgeId,panel:ui.panel}};
    Object.assign(ui,{tool:'pan',nodeIds:[],edgeId:'',panel:'inspect'});
    document.body.classList.add('studio-show');
    render();board.fit();
    $('board-svg').focus();
    $('canvas-shell').requestFullscreen?.().catch(()=>toast('浏览器未允许全屏，正在画布内演示。'));
  }
  document.addEventListener('fullscreenchange',()=>{
    if(!presentation)return;
    if(!document.fullscreenElement)exitShow();
    else board.fit();
  });
  document.addEventListener('keydown',event=>{
    if(!presentation)return;
    if(event.key==='Escape')exitShow();
    if(event.key==='+'||event.key==='=')commands['zoom-in']();
    if(event.key==='-')commands['zoom-out']();
    if(event.key==='0')board.fit();
    if(event.key!=='Tab'&&!event.target.closest('button'))event.preventDefault();
    event.stopImmediatePropagation();
  },true);
  for(const type of ['click','dblclick','drop','dragstart','contextmenu']) document.addEventListener(type,event=>{
    if(!presentation || event.target.closest('#viewport-controls,[data-cmd="exit-show"]'))return;
    event.stopImmediatePropagation();event.preventDefault();
  },true);
  const commands = {
    'reset-color':()=>setColor(''),
    present,'exit-show':exitShow,
    'locate-source': b => host.locate?.(source(b.dataset.source)).catch(e=>toast(e.message)),
    board: boardView,
    library: () => libraryView(),
    doc: (b) => libraryView(b.dataset.doc),
    'select-edge': (b) => chooseEdge(b.dataset.edgeId, !b.closest('#tree')),
    target: (b) => startDraft(ui.sourceId, b.dataset.edgeId, ui.obsId),
    'toggle-directory': () => {
      directoryCollapsed = !directoryCollapsed;
      directory();
    },
    'toggle-material': () => {
      if (!['inspect', 'routing'].includes(ui.panel))
        return leave(() => {
          resetPanel();
          ui.materials = true;
          render();
        });
      ui.materials = !ui.materials;
      if (!ui.materials) ui.properties = true;
      materialLibrary();
    },
    'toggle-properties': () => {
      ui.properties = !ui.properties;
      if (!ui.properties) ui.materials = true;
      materialLibrary();
    },
    material: (b) => {
      if (edge() && ui.view === 'board') leave(() => startDraft(b.dataset.source, ui.edgeId));
      else if (node() && ui.view === 'board') materialDialog(node(), 'src/' + b.dataset.source);
      else if(paperLibrary) startTarget(b.dataset.source);
      else libraryView('', b.dataset.source);
    },
    'choose-material-node': b=>chooseNode(b.dataset.nodeId),
    'show-source': (b) => {
      ui.sourceId = b.dataset.source;
      ui.obsId = source(ui.sourceId).observations[0].id;
      render();
      focusRight();
    },
    'from-source': (b) => startTarget(b.dataset.source, b.dataset.obs),
    'cancel-target': () => libraryView('', ui.sourceId),
    pick,
    'stance-filter': (b) => {
      const { stance } = b.dataset;
      if (!Object.hasOwn(S.stances, stance)) return;
      evidenceFilters.set(ui.edgeId, stance);
      if (b.getAttribute('aria-selected') === 'true') return;
      inspector();
      $('refs-tab-' + stance)?.focus({ preventScroll: true });
    },
    'add-material': () => figure ? materialDialog(node()) : openPaperPicker(),
    'edit-material': (b) => materialDialog(node(), '', b.dataset.materialId),
    'material-origin': (b) => showMaterial(b.dataset.key),
    'material-mode': (b) => {
      const f = b.form;
      f.dataset.mode = b.dataset.mode;
      for (const set of f.querySelectorAll('[data-material-mode]')) {
        set.hidden = set.dataset.materialMode !== b.dataset.mode;
        set.disabled = set.hidden;
      }
      for (const btn of f.querySelectorAll('[data-cmd=material-mode]'))
        btn.setAttribute('aria-pressed', String(btn === b));
    },
    'unlink-material': (b) => {
      change('解除节点材料关联', (s) => {
        s.nodeMaterials = (s.nodeMaterials || []).filter((m) => m.id !== b.dataset.materialId);
      });
      closeDialog();
      render();
      toast('已解除材料关联，可撤销。');
    },
    inspector: () =>
      leave(() => {
        resetPanel();
        render();
      }),
    'pick-source': (b) => startDraft(b.dataset.source, ui.edgeId),
    'new-source': sourceEditor,
    'edit-ref': (b) => {
      const r = state.bindings.find((r) => r.id === b.dataset.refId);
      if (r) startDraft(r.sourceId, r.edgeId, r.obsId, r.id);
    },
    'save-ref': saveRef,
    'cancel-draft': () =>
      leave(() => {
        resetPanel();
        render();
      }),
    origin: (b) => showOrigin(b.dataset.source, b.dataset.obs, null, b.dataset.refId),
    annotate(b) {
      const {list,refId} = b.dataset;
      const ref = state[list].find(item=>item.id===refId);
      const tags=['阴性','反向','条件依赖','跨病种','预印本','仅摘要','原始数据'];
      dialog('编辑附加说明',`<p>仅修改这处关联，保留原文和证据判断。</p>
        <textarea id="ref-note" rows="5" maxlength="4000" aria-label="附加说明">${E(ref.note || '')}</textarea>
        <fieldset class="ref-tags"><legend>证据标记（可多选）</legend>${tags.map(tag=>`<label><input type="checkbox" value="${tag}" ${ref.evidenceTags?.includes(tag)?'checked':''}>${tag}</label>`).join('')}</fieldset>
        <div class="commit-row">${B('clear-note','清空说明')}${B('close-dialog','取消')}${B('store-note','保存','','primary')}</div>`);
      $('ref-note').focus();
      const modal=$('modal');
      modal.querySelector('[data-cmd=clear-note]').onclick=()=>{ $('ref-note').value=''; $('ref-note').focus(); };
      modal.querySelector('[data-cmd=store-note]').onclick=()=>safe(()=>{
        const note=$('ref-note').value;
        const evidenceTags=[...modal.querySelectorAll('.ref-tags input:checked')].map(el=>el.value);
        change('修改附加说明',graph=>{
          const entry=graph[list].find(item=>item.id===refId);
          if(!entry)throw Error('关联已变更，请重新打开。');
          Object.assign(entry,{note,evidenceTags});
        });
        closeDialog();render();
      });
    },
    backlink: (b) => {
      const r = state.bindings.find((v) => v.id === b.dataset.refId);
      if (!r) return;
      chooseEdge(r.edgeId, true, r.stance);
      const row = document.querySelector('[data-ref="' + CSS.escape(r.id) + '"]');
      if (figure && row) row.querySelector('details').open = true;
      row?.scrollIntoView({ block: 'nearest' });
    },
    unlink: (b) => {
      const id = b.dataset.refId;
      change('解除证据关联', (s) => {
        s.bindings = s.bindings.filter((r) => r.id !== id);
      });
      render();
      toast(
        figure ? '已解除关联。材料仍保留在本文中，可撤销。' : '已解除关联。材料仍保留在证据图表中，可撤销。'
      );
    },
    'close-dialog': closeDialog,
    stay: closeDialog,
    discard: () => {
      const fn = guardAction;
      closeDialog();
      ui.draft = null;
      fn?.();
    },
    undo: () => leave(() => travel(false)),
    redo: () => leave(() => travel(true)),
    select: () =>
      leave(() => {
        resetPanel();
        render();
      }),
    multi: () =>
      leave(() => {
        resetPanel();
        ui.tool = 'multi';
        ui.edgeId = '';
        render();
      }),
    pan: () =>
      leave(() => {
        resetPanel();
        ui.tool = 'pan';
        render();
      }),
    'new-node': () =>
      leave(() => {
        resetPanel();
        render();
        nodeEditor(null);
      }),
    'edit-node': () => nodeEditor(node()),
    'fit-node': () => fitNode(ui.nodeId),
    'fit-default-nodes': fitDefaultNodes,
    'pin-node': () => {
      const n = node();
      if (!n) return;
      const pinned = !!(n.layoutPinned || n.locked);
      change(pinned ? '取消固定节点' : '固定节点位置', (graph) => {
        const target = graph.nodes.find((item) => item.id === n.id);
        if (pinned) {
          delete target.layoutPinned;
          if (target.locked) delete target.locked;
        } else target.layoutPinned = true;
      });
      render();
      $('properties').querySelector('[data-cmd=pin-node]')?.focus({ preventScroll: true });
    },
    lock: () => {
      const n = node();
      change('修改节点位置锁定', (s) => {
        s.nodes.find((x) => x.id === n.id).locked = !n.locked;
      });
      render();
    },
    connect: () =>
      leave(() => {
        resetPanel();
        ui.edgeId = '';
        ui.nodeIds = [];
        ui.tool = 'connect';
        render();
      }),
    'connect-node': () => {
      const n = node();
      resetPanel();
      ui.tool = 'connect';
      ui.connectId = S.uid('edge');
      ui.connectFrom = n.id;
      render();
    },
    'edit-edge': () => edgeEditor(edge()),
    'line-style': (b) => {
      const style = b.dataset.style;
      if (!edge() || !Object.hasOwn(S.lineStyles, style)) return;
      change('修改连线线型', (s) => {
        s.edges.find((e) => e.id === ui.edgeId).lineStyle = style;
      });
      render();
      $('properties')
        .querySelector('[data-style="' + style + '"]')
        ?.focus({ preventScroll: true });
    },
    'edit-routing': () => {
      ui.panel = 'routing';
      ui.tool = 'select';
      render();
      if (mobile.matches) $('stage').scrollIntoView({ block: 'center' });
      board.focusHandle();
    },
    'finish-routing': () => {
      ui.panel = 'inspect';
      render();
      $('properties').querySelector('[data-cmd="edit-routing"]')?.focus({ preventScroll: true });
    },
    'align-bends': () => {
      const route = board.editableRoute(),
        points = board.alignableBends();
      if (!points) return;
      commitRoute('对齐关系折角', route, points);
      toast('已合并这条线的小折角。');
    },
    'alternate-routing': () => {
      const e = edge();
      const automatic = {
        ...state,
        edges: edges().map((item) => (item === e ? { ...item, routing: null } : item))
      };
      const routes = S.routeEdges(automatic),
        route = routes.find((r) => r.edgeId === e.id);
      if (!route || route.blocked) return toast('请先移动节点，给这条关系留出空间。');
      const options = S.routing.alternatives(
        route,
        state.nodes,
        routes.filter((r) => r !== route && !r.blocked)
      );
      if (!options.length) return toast('当前空间没有其他可用路径，可以拖动线段微调。');
      const current = board.routes().find((r) => r.edgeId === e.id);
      const index = options.findIndex((r) => r.path === current.path);
      const next = options[(index + 1) % options.length];
      if (next.path === current.path) return toast('已显示可用的备选路径，可以拖动线段微调。');
      commitRoute('更换关系走线', next, next.points);
      $('canvas-hint').querySelector('[data-cmd="alternate-routing"]')?.focus({ preventScroll: true });
    },
    'reset-routing': () => {
      change('恢复此关系自动走线', (s) => {
        const edge = s.edges.find((e) => e.id === ui.edgeId);
        delete edge.routing;
        delete edge.sourcePort;
        delete edge.targetPort;
      });
      ui.panel = 'inspect';
      render();
      toast('这条关系已恢复自动布线。');
    },
    'reset-label': () => {
      change('恢复标签自动位置', (s) => {
        delete s.edges.find((e) => e.id === ui.edgeId).labelFraction;
      });
      render();
      toast('标签已恢复自动位置。');
    },
    'zoom-in': () => board.zoom(1.2),
    'zoom-out': () => board.zoom(1 / 1.2),
    fit: () => board.fit(),
    'remove-node': () => removeObject('node'),
    'remove-edge': () => removeObject('edge'),
    'confirm-remove': confirmRemove,
    route: requestLayout,
    arrange: requestLayout,
    'svg-export': () => {
      if (!exportReady()) return;
      board.render();
      download(state.title + '.svg', board.export(linkedGraph(state)), 'image/svg+xml');
    },
    'json-export': () => exportReady() &&
      download(state.title + '-含证据.json', JSON.stringify(linkedGraph(state), null, 2), 'application/json'),
    help: () =>
      dialog(
        figure ? '图表梳理' : '机制图绘制',
        '<h3>建点和连线</h3><p>双击画布空白处，在该位置新建节点。名称可以换行，默认随名称调整大小。选中节点后可拖动边角，或在「编辑节点」中填写宽高。悬停节点或连线可查看说明。</p>' +
          '<p>选择画布左侧的连线工具，点起点，移动鼠标看预览，再点终点。也可以从起点按住拖到终点。接好后填写联系名称、说明、实线或虚线和线尾。Esc 取消。</p>' +
          (figure
            ? '<h3>拖动图解材料</h3><p>从插件侧栏拖出整图、证据块或单个 Panel。关系标签显示材料名，红色为充分、蓝色为必要、紫色为充分且必要、灰色为相关。放到节点或关系上可添加引用，放到画布空白处可自由摆放。悬停色块可看整体概览、模块小结或实验结论。</p>'
            : '<h3>添加出处与证据</h3><p>点选节点，点「添加材料」，选择整篇文献、Figure 或 Panel，可以注明「首次提出」等用途。点选关系，在「添加证据」中核对观察与条件，再标记支持、相反或待判断。画布上的 +、−、? 是对应的引用数。</p>' +
              '<p>在「解图 · 证据图表」里选择具体观察，点「关联到机制图」并选择目标。也可以把材料拖到节点或连线上。</p>') +
          (figure
            ? '<h3>证据表</h3><p>列为起点，行为终点。点表头查看节点材料，点单元格内的材料色块查看出处。空白单元格可创建对应方向的关系。</p>'
            : '') +
          '<h3>布局与手调</h3><p>「自动布线」保留所有节点的位置，重新整理连线。「自动排布」会在已有行列上微调，遇到节点分散、重叠或连线拥挤时比较整图布局。两项都只执行一次，点「撤销」可恢复。要让某些节点留在原位，可逐个选中并点属性栏的「固定位置」。固定后仍可手动移到新位置，拖动时连线实时跟随。</p>' +
          '<p>选中联系线后可按 Delete 或退格键删除，撤销会恢复连线和引用。拖圆点调拐角，拖短柄平移线段。空心方块是起点，实心菱形是终点，两者都可以换边或改接节点。拖动文字标签可沿线定位，聚焦后可用左右键微调。「走线与更多」里可换条走法、恢复自动走线或让标签归位。</p>' +
          '<p>按住 Shift、⌘ 或 Ctrl 点节点可以加选或取消。左侧「多选节点」工具支持逐个点选和拖框，选择工具下也可以按住 Ctrl、⌘ 或 Shift 拖框。总选框旁有六种对齐图标，三个以上节点可以水平或垂直等距分布。拖选框左右边批量调宽，上下边调高，四角同时调宽高；拖选中节点可整体移动。Esc 取消。</p>' +
          '<p>「辅助对齐」控制拖动时的参考线与吸附。按住 Option / Alt 可以临时自由拖动。滚轮缩放，拖空白平移。⌘/Ctrl Z 撤销，⌘/Ctrl Shift Z 重做。</p><div class="commit-row">' +
          B('close-dialog', '关闭', '', 'primary') +
          '</div>'
      )
  };
  if (figure) {
    let restored = null, restoreBase = null;
    commands['json-restore'] = () => {
      restoreBase = saved;
      $('restore-file').value = '';
      $('restore-file').click();
    };
    $('restore-file')?.addEventListener('change', async () => {
      const file = $('restore-file').files[0];
      if (!file) return;
      try {
        if (file.size > 8_000_000) throw Error('备份文件超过 8 MB。');
        const raw = JSON.parse(await file.text());
        if (saved !== restoreBase || pending || failed) throw Error('图已变化，请重新选择备份。');
        restored = window.BrevessFigureStudio.recover(saved.graph, raw);
        dialog('恢复这篇论文的机制图？',
          '<p>用备份中的 ' + restored.nodes.length + ' 个节点和 ' + restored.edges.length +
          ' 条联系替换当前画布。恢复后可撤销。</p><div class="commit-row">' +
          B('close-dialog','取消') + B('apply-restore','恢复机制图','','primary') + '</div>');
      } catch (e) { restored = null; toast(e.message); }
    });
    commands['apply-restore'] = () => {
      closeDialog();
      if (!restored || restoreBase !== saved || pending || failed) return toast('图已变化，请重新选择备份。');
      const graph = restored, rev = saved.revision;
      restored = null;
      void commit(() => host.write(graph, rev, '从备份恢复机制图'));
    };
    Object.assign(
      commands,
      figure.commands({
        state: () => state,
        chooseEdge,
        chooseNodes,
        resetPanel,
        leave,
        dialog,
        closeDialog,
        showOrigin,
        materialDialog,
        edgeEditor,
        pick,
        libraryView,
        board
      })
    );
    commands['arrange-evidence'] = (b) =>
      leave(() => {
        const id = b.dataset.moreEdge || b.dataset.edgeId;
        const target = state.edges.find((e) => e.id === id);
        if (!target) return;
        chooseEdge(id, false);
        dialog('证据陈列', figure.arrangementForm(state, target));
        figure.bindArrangement($('evidence-arrangement-form'), state, target);
      });
    commands['tile-detail'] = (b) => showTile(b.dataset.tileId);
    commands['remove-tile'] = (b) => removeTile(b.dataset.tileId);
    commands['place-material'] = (b) =>
      leave(() => {
        boardView();
        const mid = board.center();
        let point = mid;
        for (let i = 0; i <= state.nodes.length + (state.materialTiles || []).length; i++) {
          point = { x: mid.x + ((i % 3) - 1) * 68, y: mid.y + Math.floor(i / 3) * 40 };
          if (
            !state.nodes.some((n) =>
              S.overlap(n, { x: point.x - 25, y: point.y - 12, width: 50, height: 24 }, 4)
            ) &&
            !state.materialTiles.some((t) => Math.abs(t.x - point.x) < 50 && Math.abs(t.y - point.y) < 24)
          )
            break;
        }
        moveTile(b.dataset.source, point);
      });
    figure.interactions({
      state: () => state,
      view: () => ui.view,
      boardView,
      board,
      drop: (...args) => safe(() => dropMaterial(...args)),
      moveTile: (...args) => safe(() => moveTile(...args)),
      removeTile: (id) => safe(() => removeTile(id)),
      showTile
    });
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cmd]');
    for (const menu of document.querySelectorAll('.object-menu[open]'))
      if (!menu.contains(e.target)) menu.open = false;
    if (!b || b.disabled) return;
    if (b.closest('.file-menu')) b.closest('.file-menu').open = false;
    const fn = commands[b.dataset.cmd];
    if (fn) safe(() => fn(b));
  });
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.name === 'edgeName') updateConnectionForm(t.form);
    if (t.id === 'material-search') filterMaterials(t.form);
    if (t.name === 'locator' && t.form?.id === 'material-form')
      t.form.querySelector('[data-figure-extra]').hidden = !t.value.trim();
    if (t.form?.id === 'node-form') {
      const fields = t.form.elements;
      if (['width', 'height'].includes(t.name)) fields.autoSize.checked = false;
      if (['label', 'autoSize'].includes(t.name) && fields.autoSize.checked && !fields.autoSize.disabled) {
        const fit = S.fittedNodeSize(fields.label.value);
        fields.width.value = fit.width;
        fields.height.value = fit.height;
      }
    }
    if (t.id === 'draft-note' && ui.draft) {
      ui.draft.note = t.value;
      ui.draft.dirty = true;
    }
    if (t.id === 'pick-query') {
      ui.pickQuery = t.value;
      $('pick-rows').innerHTML = S.pickRows(state, ui);
    }
    if (t.id === 'catalog-query') {
      ui.catalogQuery = t.value;
      filterCatalog();
    }
  });
  function filterCatalog() {
    const visible = state.sources.filter(
      (s) =>
        (!ui.docFilter || sourceGroup(s) === ui.docFilter) &&
        S.matches(state, s, ui.catalogQuery, ui.catalogKind)
    );
    if (!visible.some((s) => s.id === ui.sourceId)) {
      const first = visible[0];
      ui.sourceId = first?.id || '';
      ui.obsId = first?.observations[0].id || '';
    }
    $('catalog-rows').innerHTML = S.catalogRows(state, ui);
    inspector();
  }
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'material-kind') filterMaterials(t.form);
    if (t.name === 'knownDoc' && t.form?.id === 'material-form')
      t.form.querySelector('[data-bibliography]').hidden = !!t.value;
    if (t.name === 'polarity' && t.form?.id === 'edge-form') {
      const field = t.form.elements.namedItem('edgeName');
      if (field.value === t.form.dataset.autoName) field.value = S.actions[t.value];
      t.form.dataset.autoName = S.actions[t.value];
    }
    updateConnectionForm(t.form);
    if (t.name === 'figureId' && t.form?.id === 'block-form') {
      $('block-panels').innerHTML = figure.panelOptions(state.figureDirectory.find((f) => f.id === t.value),state);
    }
    if (figure && t.id === 'grade-filter') {
      evidenceFilters.set(ui.edgeId, t.value);
      render();
      $('grade-filter')?.focus({ preventScroll: true });
    }
    if (t.name === 'proof-grade' && ui.draft && figure) {
      ui.draft.types = figure.gradeTypes(t.value);
      const badge = $('properties').querySelector('.binding-preview .material-chip');
      if (badge) badge.dataset.grade = t.value;
      ui.draft.dirty = true;
    }
    if (t.name === 'stance' && ui.draft) {
      ui.draft.stance = t.value;
      ui.draft.dirty = true;
    }
    if (t.dataset.change === 'pick-kind') {
      ui.pickKind = t.value;
      $('pick-rows').innerHTML = S.pickRows(state, ui);
    }
    if (t.id === 'catalog-type') {
      ui.catalogKind = t.value;
      filterCatalog();
    }
    if (t.dataset.change === 'origin-obs') showOrigin(dialogOrigin.srcId, t.value);
    if (t.dataset.change === 'source-obs') {
      ui.obsId = t.value;
      inspector();
    }
    if (t.dataset.change === 'draft-obs') {
      const d = ui.draft,
        obsId = t.value;
      t.value = d.obsId;
      const switchObs = () => startDraft(d.sourceId, d.edgeId, obsId);
      if (d.dirty) leave(switchObs);
      else switchObs();
    }
  });
  document.addEventListener('dragstart', (e) => {
    const b = e.target.closest('[draggable=true][data-source]');
    if (b) {
      e.dataTransfer.setData('application/x-brevess-demo-source', b.dataset.source);
      e.dataTransfer.effectAllowed = 'copy';
    }
  });
  $('modal').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target,
      data = new FormData(form),
      str = (name) => String(data.get(name) || '').trim();
    const submit = form.querySelector('button:not([type=button])');
    if (!submit || submit.disabled) return;
    submit.disabled = true;
    try {
      if (figure && form.id === 'evidence-arrangement-form') {
        change('调整证据陈列', (s) =>
          figure.arrangeEvidence(
            s,
            form.dataset.edgeId,
            str('display'),
            data.getAll('ref'),
            data.has('showAll')
          )
        );
        closeDialog();
        render();
        $('properties').querySelector('[data-cmd="arrange-evidence"]')?.focus({ preventScroll: true });
      } else if (figure && form.id === 'block-form') {
        const sourceId = change('新建证据块', (graph) =>
          figure.addBlock(graph, { ...Object.fromEntries(data), panels: data.getAll('panels') })
        );
        const target = sourceFormReturn;
        closeDialog();
        if (target) startDraft(sourceId, target, 'finding');
        else libraryView('', sourceId);
        toast('证据块已保存。');
      } else if (figure && form.id === 'rename-block-form') {
        change('修改证据块名称', (graph) => figure.renameBlock(graph, form.dataset.source, str('title')));
        closeDialog();
        render();
      } else if (form.id === 'material-form') {
        const id = form.dataset.nodeId,
          editing = form.dataset.editId,
          manual = form.dataset.mode === 'new';
        const keys = editing ? [form.dataset.key] : data.getAll('materials');
        if (!manual && !keys.length) throw Error('请选择一份或多份材料。');
        const image = manual && str('locator') ? await localImage(data.get('image')) : '';
        if (!form.isConnected || !$('modal').open) return;
        const linked = change(editing ? '修改节点材料' : '添加节点材料', (s) => {
          if (manual)
            keys.push(
              S.recordMaterial(s, {
                docId: str('knownDoc'),
                title: str('docTitle'),
                url: str('url'),
                year: str('year'),
                locator: str('locator'),
                figureTitle: str('locator') ? str('figureTitle') : '',
                image
              })
            );
          const initial = (s.nodeMaterials || []).length;
          for (const key of keys) S.linkMaterial(s, id, key, str('role'), str('note'), editing);
          return s.nodeMaterials.length - initial;
        }, manual);
        closeDialog();
        render();
        toast(
          editing
            ? '已保存材料用途和备注。'
            : linked
              ? '已关联 ' + linked + ' 项节点材料。'
              : '这份材料已关联到当前节点。'
        );
      } else if (form.id === 'node-form') {
        const label = str('label'),
          caption = str('caption');
        if (!label) throw Error('请输入节点名称。');
        let id = form.dataset.id;
        const previous = state.nodes.find((n) => n.id === id),
          auto = form.elements.autoSize.checked;
        const size =
          auto && !previous?.locked
            ? S.fittedNodeSize(label)
            : { width: Number(str('width')), height: Number(str('height')) };
        const { width, height } = size;
        if (![width, height].every((v) => Number.isFinite(v) && v > 0))
          throw Error('请输入有效的宽度和高度。');
        const sizeMode = auto ? 'auto' : 'manual';
        change(id ? '编辑节点' : '添加节点', (s) => {
          if (id) {
            const old = s.nodes.find((n) => n.id === id);
            const box = auto && !old.locked ? S.fittedNodeBox(old, label) : { ...size, x: old.x, y: old.y };
            if (old.locked && (old.width !== width || old.height !== height))
              throw Error('请先解除锁定，再调整尺寸或增加名称行数。');
            if (
              (old.width !== width || old.height !== height) &&
              s.nodes.some((n) => n.id !== id && S.overlap(box, n, 12))
            )
              throw Error('这个尺寸会与其他节点重叠，请缩小尺寸或先移开相邻节点。');
            Object.assign(old, { label, caption, ...box, sizeMode });
            return;
          }
          id = S.uid('node');
          const middle = newNodeAt || board.center(),
            n = { id, label, caption, width, height, sizeMode };
          let free = false;
          for (let ring = 0; ring <= s.nodes.length + 1 && !free; ring++)
            for (let y = -ring; y <= ring && !free; y++)
              for (let x = -ring; x <= ring && !free; x++) {
                if (Math.max(Math.abs(x), Math.abs(y)) !== ring) continue;
                n.x = Math.round(middle.x - width / 2 + x * (width + 29));
                n.y = Math.round(middle.y - height / 2 + y * (height + 24));
                free = !s.nodes.some((other) => S.overlap(n, other, 16));
              }
          if (!free) n.x = Math.max(0, ...s.nodes.map((v) => v.x + v.width)) + 24;
          s.nodes.push(n);
        });
        closeDialog();
        resetPanel();
        ui.nodeIds = [id];
        ui.edgeId = '';
        render();
        if (!form.dataset.id && !newNodeAt) board.fit();
        newNodeAt = null;
      } else if (form.id === 'edge-form') {
        let id = newEdge;
        change(id ? '编辑关系' : '创建关系', (s) => {
          const polarity = str('polarity'),
            claim = str('claim');
          const name = str('edgeName'),
            endMarker = str('endMarker'),
            appearance = {};
          if (Object.hasOwn(S.lineStyles, str('lineStyle'))) appearance.lineStyle = str('lineStyle');
          if (!name) appearance.hideName = true;
          else if (name !== S.actions[polarity]) appearance.name = name;
          if (Object.hasOwn(S.endMarkers, endMarker)) appearance.endMarker = endMarker;
          if (id) {
            const old = s.edges.find((v) => v.id === id);
            const from = str('from'),
              to = str('to');
            const reconnected = old.from !== from || old.to !== to;
            if (old.polarity !== polarity || reconnected)
              s.bindings
                .filter((b) => b.edgeId === id)
                .forEach((b) => {
                  if (figure) b.types = ['related'];
                  else b.stance = 'pending';
                });
            if (endpointDraft && endpointDraft.from === from && endpointDraft.to === to)
              applyPorts(old, endpointDraft);
            else if (reconnected) {
              delete old.routing;
              if (old.from !== from) delete old.sourcePort;
              if (old.to !== to) delete old.targetPort;
            }
            delete old.name;
            delete old.hideName;
            delete old.endMarker;
            delete old.lineStyle;
            Object.assign(old, { from, to, polarity, claim, ...appearance });
          } else {
            id = ui.connectId || S.uid('edge');
            s.edges.push({ id, from: str('from'), to: str('to'), polarity, claim, ...appearance });
          }
        });
        closeDialog();
        resetPanel();
        ui.edgeId = id;
        ui.nodeIds = [];
        render();
      } else if (form.id === 'source-form') {
        const fields = Object.fromEntries(data);
        fields.image = await localImage(fields.image);
        if (!$('modal').open || !form.isConnected) return;
        const result = change('录入来源证据', (s) => {
          const added=S.addSource(s,fields);s.sources.find(row=>row.id===added.sourceId).recorded=true;
          return added;
        }, true);
        const target = sourceFormReturn;
        closeDialog();
        if (target) startDraft(result.sourceId, target, result.obsId);
        else {
          libraryView('', result.sourceId);
          ui.obsId = result.obsId;
          inspector();
        }
        toast(result.reused ? '已定位到相同的观察记录。' : '证据已保存到本机材料库。');
      }
    } catch (err) {
      const error = form.querySelector('.field-error');
      if (error) error.textContent = err.message;
      else toast(err.message);
    } finally {
      submit.disabled = false;
    }
  });
  document.addEventListener('keydown', (e) => {
    if ($('modal').open) return;
    if (
      e.target.matches('[data-cmd="stance-filter"]') &&
      ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)
    ) {
      const tabs = Array.from(e.target.parentElement.querySelectorAll('[role=tab]')),
        current = tabs.indexOf(e.target);
      const next =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? tabs.length - 1
            : (current + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      e.preventDefault();
      tabs[next].click();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (board.cancelDrag()) return;
      if (ui.panel === 'target') commands['cancel-target']();
      else if (ui.draft) commands['cancel-draft']();
      else {
        if (ui.nodeIds.length > 1 || ui.tool === 'multi') ui.nodeIds = [];
        resetPanel();
        render();
      }
      return;
    }
    if (e.target.closest('input,textarea,select,[contenteditable]')) return;
    if (
      (e.key === 'Delete' || e.key === 'Backspace') &&
      !e.isComposing &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      ui.view === 'board' &&
      (ui.panel === 'inspect' || ui.panel === 'routing') &&
      ui.edgeId &&
      !ui.nodeIds.length &&
      !board.isInteracting() &&
      !activeLayout
    ) {
      e.preventDefault();
      if (!e.repeat) safe(() => removeItem('edge', ui.edgeId, true));
      return;
    }
    if ((e.metaKey || e.ctrlKey) && ['z', 'y'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      safe(() => leave(() => travel(e.shiftKey || e.key.toLowerCase() === 'y')));
      return;
    }
    if (ui.view === 'board' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.key.toLowerCase() === 'v') commands.select();
      if (e.key.toLowerCase() === 'h') commands.pan();
      if (e.key.toLowerCase() === 'm') commands.multi();
    }
  });
  window.addEventListener('beforeunload', (e) => {
    if (ui.draft?.dirty || pending || failed) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  for (const [id, variable, sign, min, max] of [
    ['left-split', '--left', 1, 145, 360],
    ['right-split', '--right', -1, 265, 540]
  ]) {
    const splitter = $(id),
      pane = $(sign === 1 ? 'directory' : 'right');
    if (!splitter) continue;
    const set = (value) =>
      document.body.style.setProperty(variable, Math.round(Math.max(min, Math.min(max, value))) + 'px');
    splitter.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        set(pane.offsetWidth + (e.key === 'ArrowLeft' ? -12 : 12) * sign);
      }
    });
    splitter.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const x = e.clientX,
        w = pane.offsetWidth;
      splitter.setPointerCapture(e.pointerId);
      const move = (ev) => set(w + (ev.clientX - x) * sign),
        done = () => {
          splitter.removeEventListener('pointermove', move);
        };
      splitter.addEventListener('pointermove', move);
      splitter.addEventListener('lostpointercapture', done, { once: true });
    });
  }
  if(paperLibrary){
    const splitter=$('property-split'),right=$('right'),library=$('library');
    const resize=height=>{
      const percent=Math.max(22,Math.min(74,100*height/right.clientHeight));
      document.body.style.setProperty('--library',percent+'%');
      splitter.setAttribute('aria-valuenow',Math.round(percent));
    };
    splitter.addEventListener('keydown',event=>{
      if(!['ArrowUp','ArrowDown'].includes(event.key))return;
      event.preventDefault();resize(library.offsetHeight+(event.key==='ArrowDown'?22:-22));
    });
    splitter.addEventListener('pointerdown',event=>{
      if(event.button!==0)return;
      splitter.setPointerCapture(event.pointerId);
      const y=event.clientY,height=library.offsetHeight;
      const move=e=>resize(height+e.clientY-y);
      splitter.addEventListener('pointermove',move);
      splitter.addEventListener('lostpointercapture',()=>splitter.removeEventListener('pointermove',move),{once:true});
    });
  }
  mobile.addEventListener('change', () => {
    directoryCollapsed = mobile.matches;
    ui.materials = !mobile.matches;
    if (!ui.materials) ui.properties = true;
    if (!figure) {
      directory();
      materialLibrary();
    }
  });
  $('host-tools').onclick = () => { if (!pending && !failed) leave(() => host.tools()); };
  if ($('host-close')) $('host-close').onclick = () => { if (!pending) leave(() => host.close()); };
  host.subscribe(async () => {
    if (pending || failed) return;
    try {
      const next = await host.read();
      if (!pending && !failed && next.revision !== saved.revision) {
        const hadDraft = !!ui.draft || $('modal').open;
        closeDialog(); resetPanel(); accept(next);
        if (hadDraft) toast('工作区已更新，请重新核对当前编辑。');
      }
    } catch(e) { toast(e.message); }
  });
  if (!figure) $('catalog-type').innerHTML = S.kindOptions();
  render();
  document.querySelector('.graph-menu')?.addEventListener('toggle', () => {
    const hint = $('export-scope');
    if (hint) {
      const graph = linkedGraph(state);
      hint.textContent = graph.documents.length + ' 份文献记录 · ' + graph.sources.length +
        ' 条已关联或保留的来源。含判断、说明、来源标识和内嵌图片（如有），不打包原文文件。';
    }
  });
})().catch(error => {
  const banner = document.getElementById('host-warning');
  banner.hidden=false; banner.textContent='无法读取机制图 · ' + error.message;
});
