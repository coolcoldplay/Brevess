(async () => {
  'use strict';
  const S = window.MechanismStudio,
    figure = S.figureWorkspace,
    E = S.esc,
    B = S.button,
    $ = (id) => document.getElementById(id);
  figure?.install();
  if (!figure) S.claimNeedsReview = (await import('./navigation/model.mjs')).claimNeedsReview;
  const host = await window.BrevessStudioHost.open();
  const termsReady = S.entities.fetchCatalog();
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
  let watch, colorLegend, evidenceCard, propertyInspector, plate, plateLoading = false;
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
    inlineName = null,
    layoutCycle = null,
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
    merge(key,version) { openPaperMerge({key,version}); },
    hasTarget:()=>ui.view==='board' && !!(edge()||node()),
    paper(paper,doc,load) {
      leave(async()=>{
        const target=edge()||node(), revision=saved.revision;
        if(!target || presentation) return;
        dialog('论文证据','<p class="meta">正在读取本地证据块和 Panel…</p>');
        const marker=$('modal').lastElementChild;
        let items=[],failed=false;
        try { items=await load(); } catch { failed=true; }
        if (!$('modal').open || !marker.isConnected) return;
        if (revision!==saved.revision || target!==(edge()||node())) {
          closeDialog(); toast('课题已更新，请重新选择论文。');return;
        }
        this.add([paper,...items],[doc]);
        S.paperCitation.present({dialog,graph:state,target,paper,items,doc,revision,failed});
      });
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
    if (figure) {
      document.querySelector('[data-cmd=undo]').disabled = pending || failed || !saved.canUndo;
      document.querySelector('[data-cmd=redo]').disabled = pending || failed || !saved.canRedo;
    }
    layoutControls();
  }
  function accept(record) {
    host.guard?.(record.revision);
    inlineName?.cancel();
    layoutCycle = null;
    saved = record;
    state = structuredClone(record.graph);
    watch?.reset();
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
      if (!figure) { if (!propertyInspector?.visible()) evidenceCard.show(edge()); }
      else if (showEvidence) focusRight();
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
    chooseNodes(window.SciLLM.canvasToggleSelection(ui.nodeIds, id, additive || ui.tool === 'multi'), !additive && ui.tool==='select');
  }
  function chooseNodes(ids, inspect = false) {
    const keepTool = ui.tool === 'multi';
    leave(() => {
      resetPanel();
      if (keepTool) ui.tool = 'multi';
      ui.view = 'board';
      ui.nodeIds = [...new Set(ids)];
      ui.edgeId = '';
      render();
      $('board-svg').focus({ preventScroll: true });
      if (inspect && !figure && node() && !propertyInspector?.visible()) evidenceCard.show(node());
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
      stance: edit?.stance || 'pending',
      note: edit?.note || '',
      ...(figure
        ? { evidenceStance:edit?.evidenceStance, types: edit ? figure.gradeTypes(figure.gradeOf(edit.types)) : figure.gradeTypes(grade) }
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
  function editGroup(label, nodes, preview) {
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
    });
  }
  // The host saves asynchronously. Coalesce repeats that arrive while our
  // previous nudge is being saved, never across selections or other edits.
  let moving = null;
  function nudgeGroup(dx, dy) {
    const ids = JSON.stringify(ui.nodeIds);
    if (pending && (!moving || moving.ids !== ids || moving.write !== lastWrite)) return;
    const members = moving?.next || state.nodes.filter(n => ui.nodeIds.includes(n.id));
    const boxes = S.nodeSelection.translateGroup(members, { x: dx, y: dy });
    if (members.every(n => n.locked)) return toast('所选节点已锁定。');
    if (!S.nodeSelection.selectionFits(boxes, state.nodes.filter(n => !ui.nodeIds.includes(n.id))))
      return toast('节点会重叠，已保留原位。');
    if (pending) {
      moving.next = boxes;
      return;
    }
    saveMovement(ids, boxes);
  }
  async function saveMovement(ids, boxes) {
    editGroup('移动所选节点', boxes);
    if (!pending) return;
    const batch = moving = { ids, write: lastWrite };
    await batch.write;
    if (moving !== batch) return;
    moving = null;
    if (batch.next && !failed && !pending && lastWrite === batch.write &&
        !activeLayout && !presentation && !ui.draft && !board.isInteracting() &&
        ui.view === 'board' && JSON.stringify(ui.nodeIds) === ids)
      return saveMovement(ids, batch.next);
  }
  function pinSelection(unlock = false) {
    if (!readyToMerge()) return;
    const ids = new Set(ui.nodeIds);
    const members = state.nodes.filter(n => ids.has(n.id) && (unlock || !n.locked));
    if (!members.length) return;
    const pin = members.some(n => !n.layoutPinned && !n.locked);
    change(pin ? '固定节点位置' : '取消固定节点', graph => {
      for (const n of graph.nodes) {
        if (!ids.has(n.id) || (n.locked && !unlock)) continue;
        if (pin) n.layoutPinned = true;
        else {
          delete n.layoutPinned;
          if (unlock) delete n.locked;
        }
      }
    });
    render();
  }
  function rememberNodeBasis(graph, n) {
    if (figure) return;
    for (const ref of graph.nodeMaterials || [])
      if (ref.nodeId === n.id && !ref.nodeBasis && ['support','oppose'].includes(ref.stance))
        ref.nodeBasis = S.boardEvidence.nodeBasis(n);
  }
  function renameNode(id) {
    if (!readyToMerge()) return;
    if (ui.nodeId !== id) chooseNodes([id]);
    const n = node();
    if (!n || n.id !== id) return;
    evidenceCard?.close();
    editName(n, '节点名称', n.label, label => {
      change('修改节点名称', graph => {
        const target = graph.nodes.find(item => item.id === id);
        const box = n.sizeMode === 'auto' && !n.locked ? S.fittedNodeBox(n, label) : null;
        if (box && (box.width !== n.width || box.height !== n.height) &&
            graph.nodes.some(other => other.id !== id && S.overlap(box, other, 12)))
          throw Error('名称会与相邻节点重叠，请缩短名称或先移开相邻节点。');
        rememberNodeBasis(graph, target);
        Object.assign(target, box, { label });
      });
    });
  }
  function attributeLoop(label) {
    const pair = label.split(/→|↔|->/u).map(part=>part.trim());
    return pair.length===2 && pair.every(s=>/[\p{L}\p{N}]/u.test(s)) && pair[0]!==pair[1];
  }
  function quickCreate(point, link) {
    if (!readyToMerge()) return;
    evidenceCard?.close();
    const box = { width: link ? 236 : 178, height: 58 };
    box.x = point.x - box.width / 2;
    box.y = point.y - box.height / 2;
    editName(box, link ? '关系名称' : '节点名称', '', (label,entry) => {
      const id = S.uid(link ? 'edge' : 'node');
      change(link ? '创建关系' : '添加节点', graph => {
        if (link) {
          if (![link.from,link.to].every(key => graph.nodes.some(n => n.id === key)))
            throw Error('节点已变化，请重新连线。');
          if (link.from === link.to && !attributeLoop(label)) throw Error('请填写「起始属性变化 → 目标属性变化」。');
          graph.edges.push({ id, ...link, name: label, claim: '', polarity: 'neutral' });
        } else {
          insertNode(graph, { id, label, ...(entry?S.entities.identity(entry):{}),caption:'', sizeMode:'auto', ...S.fittedNodeSize(label) }, point);
        }
      });
      resetPanel();
      ui.nodeIds = link ? [] : [id];
      ui.edgeId = link ? id : '';
    }, true);
  }
  function editName(n, title, initial, apply, creating = false) {
    const svg = $('board-svg'), previous = board.viewport(), revision = saved.revision;
    const editor = document.createElement('textarea');
    editor.id = title === '关系名称' ? 'edge-name-editor' : 'node-name-editor';
    editor.maxLength = 160;
    editor.setAttribute('aria-label', title);
    editor.title = '回车保存，Shift + 回车换行，Esc 取消';
    editor.value = initial;
    editor.placeholder = title === '关系名称' ? '起点变化 → 终点变化' : title;
    // Temporarily bring tiny overview nodes to a readable scale. The graph
    // itself stays put, including manually sized and pinned nodes.
    function place() {
      if (svg.clientWidth < 32 || svg.clientHeight < 32) return;
      const zoom = Math.min(Math.max(1, previous.zoom),
        (svg.clientWidth - 16) / n.width, (svg.clientHeight - 16) / n.height);
      const position = (start, size, offset, limit) =>
        Math.max(8, Math.min(limit - size * zoom - 8,
          offset + start * previous.zoom + size * (previous.zoom - zoom) / 2));
      const left = position(n.x, n.width, previous.x, svg.clientWidth);
      const top = position(n.y, n.height, previous.y, svg.clientHeight);
      if (!creating) board.restoreViewport({ x: left - n.x * zoom, y: top - n.y * zoom, zoom });
      Object.assign(editor.style, {
        left: left + 'px', top: top + 'px', width: n.width * zoom + 'px',
        height: n.height * zoom + 'px', fontSize: Math.max(14, 16 * zoom) + 'px'
      });
    }
    place();
    function close() {
      inlineName = null;
      suggestions?.remove();
      editor.remove();
      if (!creating) board.restoreViewport(previous);
      else if (!pending) board.render();
      else if (ui.nodeId) {
        const created = node();
        const reveal = (offset, origin, size, limit, margin) =>
          Math.max(margin - origin * previous.zoom, Math.min(offset, limit - 8 - (origin + size) * previous.zoom));
        board.restoreViewport({ zoom: previous.zoom,
          x: reveal(previous.x, created.x, created.width, svg.clientWidth, 66),
          y: reveal(previous.y, created.y, created.height, svg.clientHeight, 26) });
      }
    }
    function finish(save, focus) {
      if (inlineName?.editor !== editor) return;
      const label = editor.value.trim();
      if (save && !label) {
        if (focus || !creating) toast(title + '不能为空。');
        if (focus) return;
      }
      if (save && label && label !== initial) {
        try {
          if (revision !== saved.revision) throw Error('工作区已更新，请重新核对。');
          apply(label, suggestions?.get());
        } catch (err) {
          toast(err.message);
          if (focus) return;
        }
      }
      close();
      if (pending) render();
      if (focus) svg.focus({ preventScroll: true });
    }
    inlineName = { editor, place, cancel: close };
    editor.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' || (event.key === 'Enter' && !event.shiftKey)) {
        event.preventDefault();
        finish(event.key === 'Enter', true);
      }
    });
    editor.addEventListener('blur', () => finish(true, false));
    $('canvas-shell').append(editor);
    const suggestions = creating && title==='节点名称' ? S.entities.suggest(editor,()=>finish(true,true)) : null;
    editor.focus({ preventScroll: true });
    editor.select();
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
    pinNodes: () => safe(() => {
      pinSelection();
      $('board-svg').focus({ preventScroll: true });
    }),
    layoutSelection: action => safe(() => {
      if (!readyToMerge() || ui.nodeIds.length < 2) return;
      if (action !== 'size-selection') return optimizeBoard(action, ui.nodeIds.slice());
      const selected = new Set(ui.nodeIds);
      const nodes = state.nodes.filter(n => selected.has(n.id));
      const outside = state.nodes.filter(n => !selected.has(n.id));
      const external = state.edges.filter(e => !selected.has(e.from) && !selected.has(e.to));
      const paths = S.routing.reservedPaths(board.routes(), external, selected);
      const boxes = S.nodeSelection.uniformSize(nodes, [...outside, ...paths]);
      if (boxes.every((n,i) => ['x','y','width','height'].every(k => n[k] === nodes[i][k])))
        return toast('所选可编辑节点的尺寸已一致。');
      const positions = new Map([...outside, ...boxes].map(n => [n.id, n]));
      const manual = new Set(board.routes().filter(r=>r.manual).map(r=>r.edgeId));
      if (state.edges.some(e => e.routing && manual.has(e.id) && !(selected.has(e.from) && selected.has(e.to)) &&
          !S.routing.restore(e.routing, positions.get(e.from), positions.get(e.to), [...outside,...boxes])))
        return toast('统一尺寸会挡住手调连线，请留出空间后重试。');
      editGroup('统一所选节点尺寸', boxes);
    }),
    renameNode: id => safe(() => renameNode(id)),
    nameEditor: () => inlineName,
    selectNodes: chooseNodes,
    editGroup,
    quickLink: (point, link) => safe(() => quickCreate(point, link)),
    newNodeAt: (point) =>
      leave(() => {
        resetPanel();
        render();
        quickCreate(point);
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
  document.querySelectorAll('[data-icon]').forEach(b => {
    b.innerHTML = window.Workbench.canvasGlyph(b.dataset.icon);
  });
  const imageMenu = $('image-export');
  imageMenu?.addEventListener('beforetoggle', e => {
    if (e.newState !== 'open') return;
    const rect = document.querySelector('[popovertarget="image-export"]').getBoundingClientRect();
    imageMenu.style.right = Math.max(6, innerWidth - rect.right) + 'px';
    imageMenu.style.top = Math.max(4, Math.min(rect.bottom + 5, innerHeight - 97)) + 'px';
  });
  const mobile = matchMedia('(max-width:760px)');
  if (figure) {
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
  }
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
  function setTools(expanded) {
    if(figure)return;
    const pane=document.querySelector('[data-pane-side="right"]');
    if(document.body.classList.contains('right-collapsed')===expanded)pane.click();
    $('board-tools').setAttribute('aria-expanded',String(expanded));
  }
  function materialLibrary() {
    const focus = ui.view === 'catalog' || !['inspect', 'routing'].includes(ui.panel);
    if(focus)setTools(true);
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
    setTools(true); ui.materials=true; ui.panel="inspect"; render(); paperLibrary.focus();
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
  let paperTab='overview', paperTarget='';
  function inspector() {
    if (figure) figureInspectorVisibility();
    let body = '',
      title = '属性',
      subtitle = '', inspected = null, routing = null;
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
        '</div><p class="meta">方向键整体移动，按住 Shift 加大步幅。点选框旁的图标对齐或等距分布。拖左右边调宽，拖上下边调高。</p>' +
        (locked ? '<p class="meta">' + locked + ' 个节点已锁定拖动和缩放。</p>' : '');
    } else if (node()) {
      subtitle = '1 个节点';
      if (propertyInspector) inspected = node();
      else body = S.nodeInspector(state, node());
    } else if (edge()) {
      subtitle = '1 条关系';
      const current = board.routes().find((r) => r.edgeId === ui.edgeId);
      routing = {
        editing: ui.panel === 'routing',
        canAlign: !!board.alignableBends(),
        temporary: current?.temporarilyAuto,
        blocked: current?.blocked
      };
      if (propertyInspector) inspected = edge();
      else body = S.edgeInspector(state, edge(), evidenceFilters.get(ui.edgeId), routing);
    } else {
      body =
        (figure
          ? '<h2>图表梳理</h2><p>从插件侧栏把整图、证据块或 Panel 拖到节点、关系或画布空白处。</p>'
          : '<h2>机制图绘制</h2><p>选择节点或联系后，从材料库添加文献或图表证据。</p>') +
        B('new-node', '添加节点') + (figure ? figure.audit(state) : '');
    }
    $('inspector-heading').textContent = title;
    $('selection-count').textContent = subtitle;
    if ($('paper-origin')) $('paper-origin').hidden = !(edge() || node())?.paperOrigin || ui.panel!=='inspect';
    if ($('trace-evidence')) $('trace-evidence').hidden =
      ui.view !== 'board' || ui.panel !== 'inspect' || !(edge() || node());
    if (ui.nodeIds.length && ui.panel==='inspect' && ui.view==='board') {
      const colors = new Set(state.nodes.filter(n=>ui.nodeIds.includes(n.id)).map(n=>S.nodeColors.hex(n.color)));
      const color = colors.size===1 ? [...colors][0] : null;
      body = `<div class="node-palette"><label>节点颜色 <input type="color" id="node-color" value="${/^#[0-9a-f]{6}$/i.test(color)?color:'#ffffff'}"></label>${B('reset-color','恢复默认','','quiet-edit')}
        <select id="apply-color-label" aria-label="应用节点颜色标签">${S.nodeColors.options(state,color)}</select>
        ${B('color-labels','管理标签','','quiet-edit')}</div>` + body;
    }
    if (propertyInspector?.render(inspected,body,routing)) return;
    $('properties').innerHTML = body;
    if(figure && ui.view==='board' && ['inspect','routing'].includes(ui.panel) && ui.tool!=='connect' && (edge()||node())) {
      const current=edge()||node(), box=$('properties');
      if(paperTarget!==current.id) paperTab='overview';
      paperTarget=current.id;
      if(routing?.editing) paperTab='appearance';
      for(const row of box.children){
        const tab=row.matches('.appearance-row,.node-palette')?'appearance':
          row.matches('.property-section:has([data-cmd="pick"],[data-cmd="add-material"])')?'evidence':'overview';
        row.hidden=tab!==paperTab && !(paperTab==='overview'&&tab==='evidence');
        if(tab==='evidence'&&paperTab==='overview'){
          const records=[...row.querySelectorAll('.ref-row')];
          for(const record of records.slice(2))record.hidden=true;
          if(records.length>2)row.insertAdjacentHTML('beforeend','<p class="meta">切换到「证据」查看全部 '+records.length+' 项。</p>');
        }
      }
      const tabs=['overview','appearance','evidence'];
      box.insertAdjacentHTML('afterbegin','<div class="paper-tabs" role="tablist" aria-label="属性栏目">'+
        ['概览','外观','证据'].map((name,i)=>'<button role="tab" data-paper-tab="'+tabs[i]+'" aria-selected="'+
          (tabs[i]===paperTab)+'">'+name+'</button>').join('')+'</div>'+
        (paperTab==='overview'?S.entities.summary(state,current):''));
      const buttons=[...box.querySelectorAll('[data-paper-tab]')];
      const activate=i=>{paperTab=tabs[i];inspector();box.querySelector('[data-paper-tab="'+paperTab+'"]').focus();};
      buttons.forEach((b,i)=>{
        b.onclick=()=>activate(i);
        b.onkeydown=e=>{
          if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();e.stopPropagation();activate((i+(e.key==='ArrowRight'?1:2))%3);}
        };
      });
    }
    const actions = $('properties').querySelector('.commit-row'),
      footer = $('inspector-actions');
    footer.replaceChildren();
    footer.hidden = !actions;
    if (actions) footer.append(actions);
    const pickType = $('properties').querySelector('[data-change=pick-kind]');
    if (pickType) pickType.value = ui.pickKind;
  }
  function render(movedId, preview) {
    evidenceCard?.close();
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
    if (!figure) {
      $('board-search').hidden = $('board-actions').hidden = ui.view !== 'board';
      $('board-tools').hidden = ui.view !== 'board';
    }
    if (figure) $('alignment-control').hidden = ui.view !== 'board';
    $('layout-actions').hidden = ui.view !== 'board';
    if (!figure) $('all-sources').hidden = ui.view !== 'catalog' || !ui.docFilter;
    const back=document.querySelector('.return-to-graph');if(back)back.hidden=ui.view!=='catalog';
    for (const b of $('tool-rail').querySelectorAll(':scope > button')) {
      b.classList.toggle('active', b.dataset.cmd === ui.tool);
      b.setAttribute('aria-pressed', String(b.dataset.cmd === ui.tool));
    }
    if (!figure) {
      directory();
      materialLibrary();
    }
    figure?.updateMatrix(state, ui);
    if (ui.view === 'catalog') $('catalog-rows').innerHTML = S.catalogRows(state, ui);
    else {
      if(S.entities.hasFolds()){
        const {hidden}=S.entities.hierarchy(state);
        if(ui.nodeIds.some(k=>hidden.has(k))||[edge()?.from,edge()?.to].some(k=>hidden.has(k)))S.entities.toggle();
      }
      board.render(movedId, preview);
    }
    painter?.sync();
    inspector();
    if (!figure) window.BrevessKnowledgeMerge?.render({state,ui,revision:saved.revision,open:openPaperMerge,refresh:render,focus:ids=>board.fit(true,0,new Set(ids),true)});
    if ($('expand-all-entities')) $('expand-all-entities').hidden=!S.entities.hasFolds();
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
    const moveHint = ui.nodeIds.length && ['multi', 'select'].includes(ui.tool)
      ? '方向键移动 · Shift 加大步幅' : '';
    const deleteHint = ui.nodeIds.length
      ? 'Delete 删除所选节点'
      : ui.edgeId && !ui.draft && ui.panel !== 'target' ? 'Delete 删除联系' : '';
    $('canvas-hint').textContent =
      hints ||
      (blocked
        ? blocked + ' 条关系暂时无法避障，请移动节点。'
        : temporary
          ? temporary + ' 条手调连线在临时绕行，原路径已保留。'
          : [dragHint, moveHint, deleteHint].filter(Boolean).join(' · '));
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
      (figure ? (state.bindings.length+state.nodeMaterials.length)+' 处挂接 · '+
        new Set([...state.bindings,...state.nodeMaterials].map(r=>r.sourceId)).size+' 项材料' :
        state.bindings.length+' 条证据关联');
    if (figure) $('context-status').title = '节点 '+state.nodeMaterials.length+' 处，关系 '+state.bindings.length+
      ' 处。材料按标识去重，包含整图、证据块或单独的 Panel，不代表独立实验数。';
    if(!figure){
      const docs=linkedGraph(state).documents;
      const count=new Set(docs.map(S.studyId)).size;
      $('view-title').title=state.title+' · '+count+' 份独立来源（优先按 PMID 去重）';
      colorLegend?.update(ui.view,saved.research?.id);
      watch?.mark(ui.view);
    }
    saveBadge();
    if (!pending && !failed) {
      const target = host.rendered?.(saved.revision);
      if (target) board.revealTarget(target);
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
  function insertNode(s, n, middle) {
    const { width, height } = n;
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
  }
  function nodeEditor(n, point = null) {
    newNodeAt = point;
    const title = n ? '编辑节点' : '添加节点',
      auto = !n || n.sizeMode === 'auto',
      fit = S.fittedNodeSize(n?.label || '');
    dialog(
      title,
      `<form id="node-form" data-id="${E(n?.id || '')}"><label class="field"><span>节点名称</span><textarea name="label" rows="2" required maxlength="160" placeholder="按 Enter 换行" autofocus>${E(n?.label || '')}</textarea></label><label class="field"><span>说明（选填，悬停可见）</span><input name="caption" maxlength="160" value="${E(n?.caption || '')}"></label>
      ${figure ? '' : `<label class="field"><span>存在性命题（选填）</span><input name="existenceClaim" maxlength="240" placeholder="在哪种条件下能观察到这个实体或现象？" value="${E(n?.existenceClaim || '')}"></label>`}
      ${S.entities.instanceForm(n)}
      ${S.nodeColors.nodeFields(state,n)}
      ${figure ? `<label class="field"><span>上级节点（仅用于分层）</span><select name="parentId"><option value="">无上级</option>${state.nodes.filter(v=>v.id!==n?.id).map(v=>
        `<option value="${E(v.id)}" ${n?.parentId===v.id?'selected':''}>${E(v.label)}</option>`).join('')}</select></label>` : ''}
      <label class="size-mode"><input name="autoSize" type="checkbox" ${auto ? 'checked' : ''} ${n?.locked ? 'disabled' : ''}>尺寸随名称调整</label><div class="field-pair">${[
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
    const revision=saved.revision;
    S.entities.bindInstance($('node-form'),n,{graph:state,download,guard:()=>{
      if(failed||pending||revision!==saved.revision||presentation||!$('modal').open)throw Error('画布已变化，请重新打开。');
      host.guard?.(revision);
    }});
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
      ${figure ? '' : `<div class="change-heading"><strong>关系名称</strong><button type="button" data-name-mode></button></div>
      <div class="field-pair" data-change-pair hidden>
        <label class="field"><span>起点变化</span><input data-change-from maxlength="155" placeholder="如 抗原外排增加"></label>
        <label class="field"><span>终点变化</span><input data-change-to maxlength="155" placeholder="如 颈结抗原增多"></label>
      </div>
      <output class="meta" data-change-preview hidden></output>`}
      <label class="field" data-free-name><span>${figure ? '关系名称（选填）' : '自定义名称'}</span><textarea name="edgeName" placeholder="留空只显示证据" rows="2" maxlength="160" autofocus>${E(name)}</textarea></label>
      <div class="field-pair"><label class="field"><span>起点</span><select name="from">${opts(proposal?.from || existing?.from || from)}</select></label><label class="field"><span>终点</span><select name="to">${opts(proposal?.to || existing?.to || to)}</select></label></div>
      <div class="field-pair"><label class="field"><span>作用方向</span><select name="polarity">${directions}</select></label><label class="field"><span>线尾样式</span><select name="endMarker"><option value="">随作用方向</option>${markers}</select></label></div>
      <label class="field"><span>线型</span><select name="lineStyle"><option value="">随作用方向</option>${Object.entries(
        S.lineStyles
      )
        .map(([k, v]) => `<option value="${k}" ${existing?.lineStyle === k ? 'selected' : ''}>${v}</option>`)
        .join('')}</select></label>
      ${S.entities.edgeForm(existing)}
      ${figure ? figure.contextFields(existing?.context) : ''}
      <p class="field-error" role="alert"></p>
      <label class="field"><span>关系说明（选填，悬停可见）</span><textarea name="claim" rows="2" maxlength="300">${E(existing?.claim || '')}</textarea></label>
      ${existing ? `<p class="meta">${figure ? '更换端点或作用方向后，关联材料的等级会重置为相关，可重新指定。' : '更改两端节点、名称、说明或作用方向后，这条关系的证据将标为待核查。'}</p>` : ''}<div class="commit-row">${B('close-dialog', '取消')}<button class="primary">保存关系</button></div></form>`
    );
    const attrs=$('question-toggle');
    attrs.onclick=()=>{
      const content=$('question-fields');
      content.hidden=!content.hidden;
      attrs.setAttribute('aria-expanded',String(!content.hidden));
    };
    if (!figure) installChangePair($('edge-form'), !existing);
    updateConnectionForm($('edge-form'));
  }
  // Keep one stored label for search, provenance, undo and older readers.
  function installChangePair(form, fresh) {
    const name = form.elements.edgeName;
    const toggle = form.querySelector('[data-name-mode]');
    const pair = form.querySelector('[data-change-pair]');
    const preview = form.querySelector('[data-change-preview]');
    const from = form.querySelector('[data-change-from]');
    const to = form.querySelector('[data-change-to]');
    function compose() {
      const a = from.value.trim(), b = to.value.trim();
      const label = a && b ? a + ' → ' + b : '';
      const invalid = a.includes('→') || b.includes('→') ? '每端只填一项变化，箭头会自动添加。'
        : label.length > name.maxLength ? '两端变化合计过长，请缩短名称。' : '';
      from.setCustomValidity(a ? invalid : b ? '请补充起点的属性变化。' : '');
      to.setCustomValidity(a && !b ? '请补充终点的属性变化。' : '');
      name.value = label;
      preview.textContent = label || '起点属性变化 → 终点属性变化。因果待验证时可在末尾加问号。';
      updateConnectionForm(form);
    }
    function switchMode(structured) {
      if (structured) {
        const parts = name.value.split('→');
        from.value = parts.shift().trim();
        to.value = parts.join('→').trim();
        compose();
      } else if (!pair.hidden && !name.value) {
        name.value = from.value.trim() || to.value.trim();
      }
      from.disabled = to.disabled = pair.hidden = preview.hidden = !structured;
      form.querySelector('[data-free-name]').hidden = structured;
      toggle.textContent = structured ? '自由命名' : '按两端变化命名';
      (structured ? from : name).focus();
    }
    pair.addEventListener('input', compose);
    toggle.onclick = () => switchMode(pair.hidden);
    switchMode(fresh || !name.value || /^[^→]+ → [^→]+$/.test(name.value));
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
      if (figure) Object.assign(S.bound(s,d.edgeId,d.sourceId,d.obsId),
        {types:d.types,evidenceStance:d.evidenceStance,reviewed:true,needsReview:false});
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
    removeItems(kind, [id]);
  }
  function removeItems(kind, selection, clearSelection = false) {
    const selected = new Set(selection);
    change(kind === 'node' ? '移除节点' : '移除关系', (s) => {
      // Remove a group and all incident relationships in one undoable revision.
      const ids = kind === 'node'
        ? new Set(s.edges.filter((e) => selected.has(e.from) || selected.has(e.to)).map((e) => e.id))
        : selected;
      s.edges = s.edges.filter((e) => !ids.has(e.id));
      if (s.routeOrder) s.routeOrder = s.routeOrder.filter((edgeId) => !ids.has(edgeId));
      if (s.labelWidths) for (const edgeId of ids) delete s.labelWidths[edgeId];
      s.bindings = s.bindings.filter((b) => !ids.has(b.edgeId));
      if (kind === 'node') {
        s.nodes = s.nodes.filter((n) => !selected.has(n.id));
        s.nodeMaterials = (s.nodeMaterials || []).filter((m) => !selected.has(m.nodeId));
        if (Array.isArray(s.spine) && s.spine.some((id) => selected.has(id))) delete s.spine;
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
  const download = window.Workbench.downloadCanvasFile;
  async function exportImage(format) {
    imageMenu?.hidePopover();
    if (!exportReady()) return;
    if (board.isInteracting() || activeLayout || inlineName) return toast('请先完成编辑再导出。');
    const name = (state.title || '假说图').replace(/[\\/:*?"<>|]/g, '_').slice(0, 72);
    return window.Workbench.saveCanvasImage(board.image(),name,format);
  }
  async function optimizeBoard(command, nodeIds) {
    if (activeLayout || pending || failed) return;
    const snapshot = state,
      startRevision = saved.revision,
      routesOnly = command === 'route' || command === 'route-selection',
      scope = JSON.stringify(nodeIds),
      button = nodeIds ? $('group-tools').querySelector('[data-action="' + command + '"]') :
        $('layout-actions').querySelector('[data-cmd="' + command + '"]'),
      restoreFocus = document.activeElement === button;
    activeLayout = command;
    layoutControls();
    try {
      const label = button.getAttribute('aria-label');
      const visibleKey = () => S.layoutKey(state.nodes, board.routes(), routesOnly);
      const current = visibleKey();
      const reuse = layoutCycle?.command === command && layoutCycle.scope === scope && layoutCycle.snapshot === snapshot &&
        layoutCycle.revision === startRevision && layoutCycle.key === current;
      const choices = reuse ? layoutCycle.choices : [];
      if (!reuse) {
        layoutCycle = null;
        const trials = S.layoutTrials(snapshot, { nodeIds, routesOnly, adaptive: !routesOnly, diverse: !routesOnly, choices });
        for (const trial of trials) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          if (state !== snapshot || saved.revision !== startRevision || pending || failed || ui.view !== 'board' ||
            (nodeIds && JSON.stringify(ui.nodeIds) !== scope)) return;
        }
      }
      if (board.isInteracting() || ui.tool === 'connect' || $('modal').open || ui.draft?.dirty) return;
      const index = (choices.findIndex((option) => option.key === current) + 1) % choices.length;
      const best = choices[index];
      // A first layout pass can improve only the wires on an already placed graph.
      if (best.key === current && (routesOnly || reuse || best.pathKey === S.layoutKey(state.nodes, board.routes(), true))) {
        render();
        layoutCycle = { command, scope, snapshot, revision: startRevision, key: current, choices };
        toast(label + (routesOnly ? ' · 未找到其他同分方案，已保留当前图' : ' · 未找到同等清晰的其他结构，已保留当前图'));
        return;
      }
      change(label, (graph) => S.applyLayout(graph, best, routesOnly));
      board.reroute();
      render();
      if (!routesOnly && !nodeIds) board.frameArrangement();
      await lastWrite;
      if (failed || pending || ui.view !== 'board' || visibleKey() !== best.key) return;
      layoutCycle = { command, scope, snapshot: state, revision: saved.revision, key: best.key, choices };
      const selected = nodeIds && new Set(nodeIds);
      const detail = choices.length > 1 ? `${routesOnly ? '同分方案' : '布局'} ${index + 1}/${choices.length} · 再点切换`
        : selected ? `选区内 ${selected.size} 个节点 · ${snapshot.edges.filter(e=>selected.has(e.from)&&selected.has(e.to)).length} 条连线`
        : `${best.quality.crossings} 处交叉 · ${best.quality.bends} 个折点`;
      toast(`${label}完成 · ${detail}`);
    } finally {
      activeLayout = '';
      layoutControls();
      if (restoreFocus && document.activeElement === document.body && ui.view === 'board')
        button.focus({ preventScroll: true });
    }
  }
  function layoutControls() {
    $('group-tools').setAttribute('aria-busy', String(!!activeLayout));
    for (const button of $('group-tools').querySelectorAll('button'))
      button.setAttribute('aria-busy', String(activeLayout === button.dataset.action));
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
    if(['node-color','apply-color-label'].includes(event.target.id))safe(()=>setColor(event.target.value));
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
    plate?.close();
    presentation=null;
    document.body.classList.remove('studio-show');
    Object.assign(ui,before.selection);
    render();
    board.restoreViewport(before.view);
    if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
    requestAnimationFrame(()=>{ if(!presentation)board.restoreViewport(before.view); });
  }
  function present() {
    if (presentation || !exportReady() || failed || ui.draft || ui.tool==='connect' || board.isInteracting())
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
    if(!presentation || event.target.closest('#evidence-plate'))return;
    if(event.key==='Alt'||(event.key!=='Escape' && event.target.closest('#wire-card')))return;
    if(event.key==='Escape')exitShow();
    if(event.key==='+'||event.key==='=')commands['zoom-in']();
    if(event.key==='-')commands['zoom-out']();
    if(event.key==='0')board.fit();
    if(event.key!=='Tab'&&!event.target.closest('button'))event.preventDefault();
    event.stopImmediatePropagation();
  },true);
  for(const type of ['click','dblclick','drop','dragstart','contextmenu']) document.addEventListener(type,event=>{
    if(!presentation || event.target.closest('#viewport-controls,[data-cmd="exit-show"],#evidence-plate'))return;
    if(type==='click' && event.target.closest('#wire-card :is(summary,[data-vote],[data-fold],[data-plate])'))return;
    event.stopImmediatePropagation();event.preventDefault();
  },true);
  const commands = {
    'match-entity':()=>{nodeEditor(node());const field=$('node-form').querySelector('.instance-fields');field.open=true;field.querySelector('[data-lookup]').focus();},
    'entity-loop':()=>{const n=node();if(n)edgeEditor(null,n.id,n.id);},
    'entity-fold':()=>{if(node()&&readyToMerge()){S.entities.toggle(node().id);render();}},
    'entity-expand':()=>{S.entities.toggle();render();board.fit();},
    'reset-color':()=>setColor(''),
    'color-labels':()=>leave(()=>{
      if (presentation || pending || failed) return toast('请先完成当前编辑。');
      evidenceCard.close();
      S.nodeColors.editor(state,dialog);
    }),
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
    'cite-identifier': () => leave(() => {
      const target=edge()||node();
      if (!target || ui.view!=='board') return toast('请先选择一个节点或一条关系。');
      const revision=saved.revision;
      S.paperCitation.fromIdentifier({dialog,graph:state,target,revision,
        lookup:(value,online,signal)=>host.lookupPaper(revision,target.id,value,online,signal)});
    }),
    'complete-citation': b => leave(async()=>{
      const target=edge()||node(), revision=saved.revision;
      if (!target || pending || failed || presentation) return;
      dialog('补全证据题录','<p class="meta">正在核对文献编号和摘要…</p>');
      const modal=$('modal'), marker=modal.lastElementChild, ctrl=new AbortController();
      modal.addEventListener('close',()=>ctrl.abort(),{once:true});
      try {
        const result=await host.previewSupplement(revision,target.id,b.dataset.source,ctrl.signal);
        if (!modal.open || !marker.isConnected || revision!==saved.revision) return;
        const d=result.doc;
        const line=[d.authors,d.year,d.journal].filter(Boolean).join(' · ');
        dialog('补全证据题录',`<p class="meta">${E([result.origin,d.pmid && 'PMID '+d.pmid,d.doi].filter(Boolean).join(' · '))}</p>
          <strong>${E(d.title)}</strong><p class="meta">${E(line)}</p>
          <p class="supplement-abstract">${E(d.abstract)}</p>
          <p class="meta">仅补全本课题这篇论文缺失的题录信息，保留判断、笔记和关键证据。</p>
          <div class="commit-row"><button data-cmd="close-dialog">取消</button>
          <button class="primary" data-fill-citation>确认补全</button></div>`);
        modal.querySelector('[data-fill-citation]').onclick=async()=>{
          if (pending || failed || revision!==saved.revision) return toast('课题正在更新，请重新打开证据。');
          closeDialog();
          await (lastWrite=commit(result.apply));
          if (!failed && target.id===(edge()||node())?.id) evidenceCard.show(edge()||node());
        };
      } catch (error) {
        if (marker.isConnected && modal.open) marker.textContent=error.message;
      }
    }),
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
      if (!node()) return;
      pinSelection(true);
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
    fit: () => {colorLegend?.clear();board.fit()},
    'remove-node': () => removeObject('node'),
    'remove-edge': () => removeObject('edge'),
    'confirm-remove': confirmRemove,
    route: requestLayout,
    arrange: requestLayout,
    'png-export': () => exportImage('png'),
    'svg-export': () => {
      if (!figure) return exportImage('svg');
      if (!exportReady()) return;
      board.render();
      download(state.title + '.svg', board.export(linkedGraph(state)), 'image/svg+xml');
    },
    'json-export': () => exportReady() &&
      download(state.title + '-含证据.json', JSON.stringify(linkedGraph(state), null, 2), 'application/json'),
    help: () => figure ? dialog(
        '图表梳理',
        '<h3>建点和连线</h3><p>双击画布空白处，在该位置新建节点。名称可以换行，默认随名称调整大小。选中节点后可拖动边角，或在「编辑节点」中填写宽高。点选节点或连线可查看说明。</p>' +
          '<p>选择画布左侧的连线工具，点起点，移动鼠标看预览，再点终点。也可以从起点按住拖到终点。接好后填写联系名称、说明、实线或虚线和线尾。Esc 取消。</p>' +
          '<h3>拖动图解材料</h3><p>从插件侧栏拖出整图、证据块或单个 Panel。关系标签显示材料名，红色为充分、蓝色为必要、紫色为充分且必要、灰色为相关。放到节点或关系上可添加引用，放到画布空白处可自由摆放。悬停色块可看整体概览、模块小结或实验结论。</p>' +
          '<h3>证据表</h3><p>列为起点，行为终点。点表头查看节点材料，点单元格内的材料色块查看出处。空白单元格可创建对应方向的关系。</p>' +
          '<h3>布局与手调</h3><p>「自动布线」保留所有节点的位置，重新整理连线。「自动布局」会调整节点间距和位置。图中若有互不连通的部分，布局和布线会分别处理，再检查各部分是否重叠。这两项位于左侧工具条下方。再次点击同一图标可轮换同分方案，点「撤销」可恢复。单选后点右上角图钉，多选后点选框上的图钉，自动布局会保留这些节点的位置。再次点击可取消固定。固定后仍可手动移动。双击节点直接改名，回车保存，Shift + 回车换行，Esc 取消。</p>' +
          '<p>选中一个或多个节点，或选中联系线后，按 Delete 或退格键直接删除。删除节点时会一并移除相连的线和引用，撤销可全部恢复。</p>' +
          '<p>拖圆点调拐角，拖短柄平移线段。空心方块是起点，实心菱形是终点，两者都可以换边或改接节点。拖动文字标签可沿线定位，聚焦后可用左右键微调。「走线与更多」里可换条走法、恢复自动走线或让标签归位。</p>' +
          '<p>按住 Shift、⌘ 或 Ctrl 点节点可以加选或取消。左侧「多选节点」工具支持逐个点选和拖框，选择工具下也可以按住 Ctrl、⌘ 或 Shift 拖框。总选框旁有六种对齐图标，三个以上节点可以水平或垂直等距分布。点等大图标可按所选最大宽高统一可编辑节点的尺寸。相邻的布局图标只调整选中节点，布线图标只整理两端都被选中的连线。拖选框左右边批量调宽，上下边调高，四角同时调宽高；拖动选中节点或按方向键可整体移动。方向键每次移动 4 个画布单位，按住 Shift 每次移动 16 个。Esc 取消。</p>' +
          '<p>「辅助对齐」控制拖动时的参考线与吸附。按住 Option / Alt 可以临时自由拖动。双指滑动平移，捏合缩放。在空白处按住拖动框选，按 Shift 可追加。也可按住空格拖动画布，中键平移，滚轮缩放。⌘/Ctrl Z 撤销，⌘/Ctrl Shift Z 重做。</p><div class="commit-row">' +
          B('close-dialog', '关闭', '', 'primary') +
          '</div>'
      )
      : dialog('假说图怎么用', `<dl class="board-help">
        <dt>节点</dt><dd>双击空白处新建，双击节点改名。</dd>
        <dt>连线</dt><dd>从节点上方的箭头拖到另一节点，输入关系名。</dd>
        <dt>证据</dt><dd>点节点或连线看论文。＋ 支持，− 反对，? 待核查。</dd>
        <dt>标签</dt><dd>点颜色突出同类节点，再点一次恢复。</dd>
        <dt>画布</dt><dd>双指滑动平移，捏合缩放。在空白处按住拖动框选，按 Shift 可追加。也可按住空格拖动画布，中键平移，滚轮缩放。</dd>
        <dt>固定</dt><dd>点图钉保留位置。按住 Shift 多选后可一起固定。</dd>
        <dt>排布</dt><dd>自动布局会移动节点，自动布线只调整连线。</dd>
      </dl>`)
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
    if (t.name === 'nodeLabel' && t.form?.id === 'node-form') {
      t.form.querySelector('.new-color-label').hidden = t.value !== 'new';
      if (t.value === 'new') t.form.elements.newLabel.focus();
    }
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
    if (t.name === 'evidenceStance' && ui.draft && figure) {
      ui.draft.evidenceStance = t.value;
      ui.draft.dirty = true;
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
      if (!figure && form.id === 'paper-citation-form') {
        S.paperCitation.submit(form,saved.revision,change,data);
        closeDialog();
        render();
        evidenceCard.show(edge()||node());
      } else if (figure && form.id === 'evidence-arrangement-form') {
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
          for (const key of keys) {
            const before=s.nodeMaterials.length;
            const linkId=S.linkMaterial(s,id,key,str('role'),str('note'),editing);
            if (!figure && (editing || s.nodeMaterials.length > before)) {
              const ref=s.nodeMaterials.find(m=>m.id===linkId);
              const vote=str('existenceVote');
              ref.stance=Object.hasOwn(S.stances,vote)?vote:'pending';
              ref.nodeBasis=S.boardEvidence.nodeBasis(s.nodes.find(n=>n.id===id));
              if (ref.stance!=='pending' && ref.needsReview) ref.needsReview=false;
            }
          }
          if (figure && editing) {
            const ref=s.nodeMaterials.find(r=>r.id===editing);
            const src=s.sources.find(r=>r.id===ref.sourceId);
            if (src && !src.missing) {
              delete ref.needsReview;
              if (src.contentFingerprint) ref.contentFingerprint=src.contentFingerprint;
            }
          }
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
      } else if (form.id === 'color-labels-form') {
        change('修改节点颜色标签', graph => S.nodeColors.save(graph, form));
        closeDialog();
        render();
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
        const parentId = figure && str('parentId');
        const instance = form.readInstance();
        const basis=n=>JSON.stringify([n.entityId,n.entityType,n.qualifiers]);
        const visited = new Set([id]);
        for (let k=parentId;k;k=state.nodes.find(n=>n.id===k)?.parentId) {
          if (visited.has(k)) throw Error('节点层级不能形成循环。');
          visited.add(k);
        }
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
            if (!figure) {
              rememberNodeBasis(s, old);
              if(str('existenceClaim')) old.existenceClaim=str('existenceClaim');
              else delete old.existenceClaim;
            }
            S.nodeColors.saveNode(s,old,form);
            const affected=form.remapIds?.()||new Set([id]);
            for(const item of s.nodes.filter(row=>affected.has(row.id))){
              if(item!==old)rememberNodeBasis(s,item);
              const target={...instance};
              if(item!==old){
                delete target.qualifiers;
                if(item.qualifiers)target.qualifiers=item.qualifiers;
              }
              if (basis(target)!==basis(item)) {
                for(const m of s.nodeMaterials||[])if(m.nodeId===item.id)m.needsReview=true;
                for(const e of s.edges.filter(e=>[e.from,e.to].includes(item.id))){
                  for(const b of s.bindings.filter(b=>b.edgeId===e.id))b.needsReview=true;
                  if(e.knowledgeClaim) {
                    const draft=structuredClone(e.knowledgeClaim);
                    for(const k of ['from','to'])if(e[k]===item.id)Object.assign(draft[k],{
                      name:target.entityName||label,entityId:target.entityId||'',qualifiers:target.qualifiers||{}
                    });
                    const revised=window.BrevessKnowledgeProjection?.normalizeClaim(draft,true);
                    if(!revised)throw Error('无法更新属性命题，请重新加载画布。');
                    e.knowledgeClaim=revised;
                  }
                }
              }
              for(const k of ['entityId','entityType','entityName','qualifiers'])delete item[k];
              Object.assign(item,target);
            }
            Object.assign(old, { label, caption, ...box, sizeMode });
            if (parentId) old.parentId=parentId;
            else if (figure) delete old.parentId;
            return;
          }
          id = S.uid('node');
          const middle = newNodeAt || board.center(),
            n = { id, label, caption, width, height, sizeMode, ...instance };
          S.nodeColors.saveNode(s,n,form);
          if (!figure && str('existenceClaim')) n.existenceClaim=str('existenceClaim');
          if (parentId) n.parentId=parentId;
          insertNode(s, n, middle);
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
          const priorQuestion=s.edges.find(e=>e.id===id)?.knowledgeClaim;
          const question=S.entities.readQuestion(form,s,priorQuestion);
          const name = form.elements.edgeName.value.trim(),
            endMarker = str('endMarker'),
            appearance = {};
          if (str('from')===str('to') && !attributeLoop(name) && !(id&&s.edges.some(e=>e.id===id&&e.from===e.to&&polarity!=='neutral')))
            throw Error('同一实例请写「起始属性变化 → 目标属性变化」，或展开属性、比较与条件。');
          if (question) appearance.knowledgeClaim=question;
          if (Object.hasOwn(S.lineStyles, str('lineStyle'))) appearance.lineStyle = str('lineStyle');
          if (!name) appearance.hideName = true;
          else if (name !== S.actions[polarity]) appearance.name = name;
          if (Object.hasOwn(S.endMarkers, endMarker)) appearance.endMarker = endMarker;
          if (figure) figure.applyContext(str,s.edges.find(e=>e.id===id)?.context,appearance,polarity);
          if (id) {
            const old = s.edges.find((v) => v.id === id);
            const from = str('from'),
              to = str('to');
            const reconnected = old.from !== from || old.to !== to;
            if (old.polarity !== polarity || reconnected || priorQuestion?.claimId!==question?.claimId || (!figure && (S.edgeLabel(old) !== name || (old.claim || '') !== claim)))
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
    if ($('modal').open || plate?.open || e.target.closest('#board-search,#watch-panel')) return;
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
    const arrow = {ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1]}[e.key];
    if (arrow && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229 &&
        !e.altKey && !e.ctrlKey && !e.metaKey && !presentation && !failed && !activeLayout &&
        ui.view === 'board' && ['select','multi'].includes(ui.tool) && !ui.draft &&
        ['inspect','routing'].includes(ui.panel) && ui.nodeIds.length > 0 && !board.isInteracting() &&
        (e.target === $('board-svg') || e.target.matches('#board-svg .node[data-node]') &&
          ui.nodeIds.includes(e.target.dataset.node))) {
      e.preventDefault();
      const step = e.shiftKey ? 16 : 4;
      $('board-svg').focus({preventScroll:true});
      nudgeGroup(arrow[0] * step, arrow[1] * step);
      return;
    }
    if (
      (e.key === 'Delete' || e.key === 'Backspace') &&
      !e.defaultPrevented &&
      !e.isComposing &&
      e.keyCode !== 229 &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      ui.view === 'board' &&
      (ui.panel === 'inspect' || ui.panel === 'routing') &&
      (ui.nodeIds.length || ui.edgeId) &&
      ui.tool !== 'connect' &&
      !ui.draft &&
      !board.isInteracting() &&
      !activeLayout
    ) {
      e.preventDefault();
      if (!e.repeat) safe(() => {
        if (ui.nodeIds.length) removeItems('node', ui.nodeIds, true);
        else removeItems('edge', [ui.edgeId], true);
      });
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
    if (ui.draft?.dirty || inlineName || pending || failed) {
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
  if (figure) $('host-tools').onclick = () => { if (!pending && !failed) leave(() => host.tools()); };
  const readyToMerge=()=>!pending&&!failed&&!ui.draft&&!inlineName&&!activeLayout&&!board.isInteracting()&&!presentation&&
    ui.tool!=='connect'&&ui.panel!=='target'&&!$('modal').open&&!plate?.open&&!plateLoading;
  function openPaperMerge(options) {
    if(!readyToMerge())return toast('请先完成编辑，再加入单篇图。');
    try{host.mergePaper(saved.revision,options);}catch(error){toast(error.message);}
  }
  if(!figure){
    window.readyToMerge=readyToMerge;
    if($('paper-origin'))$('paper-origin').onclick=()=>openPaperMerge({target:ui.edgeId||ui.nodeId});
  }
  if (!figure) {
    const bar = $('color-legend');
    if (host.mountControls) {
      host.mountControls(bar, $('board-agent'));
      // The footer is now in the host document, outside our command delegation.
      bar.querySelector('[data-cmd="color-labels"]').onclick = () => safe(commands['color-labels']);
    }
    colorLegend = S.nodeColors.install({
      bar, svg:$('board-svg'), state:()=>state,
      ready:()=>readyToMerge() || (toast('请先完成编辑。'),false),
      focus(ids){evidenceCard.close();board.fit(true,0,ids);}
    });
    const evidenceOptions={
      notes:()=>saved.research?.legacyNotes,
      box:$('wire-card'), stage:$('stage'), state:()=>state, showPlate, presenting:()=>!!presentation,
      readAbstract:id=>host.evidenceAbstract(saved.revision,id),
      readPaper:id=>host.evidencePaper(saved.revision,id),
      translate:(id,text,signal)=>host.translateAbstract(saved.revision,id,text,signal),
      async preview(target,ref,active) {
        const revision=saved.revision;
        function guard() {
          if (!active() || revision!==saved.revision || !canReadEvidence(target))
            throw Error('已离开这条证据。');
          host.guard(revision);
        }
        const {previewPlate}=await import('./navigation/plate.mjs');
        guard();
        return previewPlate(host.evidenceContext(revision,true),{
          guard, readPlate:id=>host.evidencePlate(revision,id),
          readImage:id=>host.evidenceImage(revision,id)
        },{target,sourceId:ref.sourceId,refId:ref.id,obsId:ref.obsId});
      },
      origin: target=>openPaperMerge({target})
    };
    evidenceCard=S.boardEvidence.install(evidenceOptions);
    propertyInspector=S.installProperties({...evidenceOptions,box:$('properties')});
    if(saved.research&&S.installWatch)watch=S.installWatch({
      record:()=>saved,state:()=>state,host,ready:readyToMerge,toast,
      async save(cmd,id,value){
        if(!readyToMerge())throw Error('请先完成当前编辑。');
        const rev=saved.revision;
        await commit(()=>host.decide(rev,cmd,id,value));
        if(failed)throw Error('未能保存，请核对课题修订。');
      },
      focus(id){
        setTools(false);
        chooseEdge(id);
        evidenceCard.close();
        board.centerOn('edge',id,410);
      },
      fit(reserved=0){evidenceCard.close();board.fit(true,reserved);},
      card(id,ref){
        chooseEdge(id);
        board.centerOn('edge',id);
        evidenceCard.show(edge());
        if(ref)showPlate(id,ref);
      },
      pick(id,q){
        chooseEdge(id);
        evidenceCard.close();
        openPaperPicker();
        const input=document.querySelector('.paper-search input');
        if(input){input.value=q;input.dispatchEvent(new Event('input'));}
      },
      async travel(redo){
        if(!readyToMerge())throw Error('请先完成编辑。');
        await commit(()=>host.travel(redo,saved.revision));
      }
    });
    const toggle=document.querySelector('[data-pane-side="right"]');
    const syncTools=()=>$('board-tools').setAttribute('aria-expanded',toggle.getAttribute('aria-expanded'));
    toggle.addEventListener('click',syncTools);
    syncTools();
    $('board-tools').onclick=()=>setTools(document.body.classList.contains('right-collapsed'));
    $('trace-evidence').onclick=()=>evidenceCard.show(edge()||node());
  }
  S.installBoardSearch({container:$('board-search'),state:()=>state,choose(kind,id){
    if(!readyToMerge())return toast('请先完成当前编辑。');
    if(kind==='edge') chooseEdge(id);
    else chooseNodes([id]);
    if (board.centerOn(kind,id)) evidenceCard?.show(edge()||node());
    else {
      setTools(true);
      toast('该关系暂无可用走线，可在属性中核对。');
    }
  }});
  function canReadEvidence(target) {
    return presentation ? evidenceCard.active(target) && !plate?.open && !plateLoading
      : readyToMerge() && target === (ui.edgeId || ui.nodeId);
  }
  async function showPlate(target,ref,active=()=>!$('wire-card').hidden) {
    if(!canReadEvidence(target))return toast('请先完成当前编辑。');
    const revision=saved.revision, show=presentation;
    plateLoading=true;
    try {
      const {openPlate}=await import('./navigation/plate.mjs');
      if (pending || failed || ui.draft || $('modal').open || revision!==saved.revision ||
          show!==presentation || !active() ||
          (show ? !evidenceCard.active(target) : target!==(ui.edgeId||ui.nodeId))) return;
      const context=host.evidenceContext(revision,true);
      plate=openPlate(context,{
        guard:()=>host.guard(revision),
        async readPlate(id) {
          const data=await host.evidencePlate(revision,id);
          return show ? {...data,editable:[],save:undefined} : data;
        },
        readImage:id=>host.evidenceImage(revision,id),
        locate:id=>host.locate({id}),
        toast
      },{target,sourceId:ref.sourceId,refId:ref.id,obsId:ref.obsId});
      plate.addEventListener('close',e=>{if(plate===e.currentTarget)plate=null;},{once:true});
    } catch(error){toast(error.message);}
    finally{plateLoading=false;}
  }
  if (figure && $('merge-paper')) {
    const merge = $('merge-paper');
    merge.onclick = async event => {
      if (!event.isTrusted || merge.disabled) return;
      if (pending || failed || ui.draft?.dirty) return toast('请先保存当前编辑，再加入假说。');
      merge.disabled = true;
      try {
        const selection = ui.edgeId ? {nodes:[], edges:[ui.edgeId]}
          : ui.nodeIds.length ? {nodes:[...ui.nodeIds], edges:[]} : undefined;
        await host.mergePaper(saved.revision, selection);
      } catch {
        toast('无法打开合并预览。请核对文献是否已保存，也可从课题工作台选择单篇图。');
      } finally { merge.disabled = false; }
    };
  }
  if (figure && $('ask-figure-map')) {
    const ask = $('ask-figure-map');
    ask.onclick = async event => {
      if (!event.isTrusted || ask.disabled) return;
      if (pending || failed || ui.draft?.dirty) return toast('请先保存当前编辑，再发送图表梳理请求。');
      ask.disabled = true;
      ask.setAttribute('aria-busy', 'true');
      try {
        await host.askFigureMap(saved.revision);
      } catch (error) {
        if (error.message !== 'CHAT_MAP_NOTICE_SHOWN') toast('当前资料已变化，请检查侧栏后重试。');
      } finally {
        ask.disabled = false;
        ask.removeAttribute('aria-busy');
      }
    };
  }
  if ($('host-close')) $('host-close').onclick = () => { if (!pending) leave(() => host.close()); };
  host.subscribe(async () => {
    if (pending || failed) return;
    try {
      const next = await host.read();
      if (!pending && !failed && next.revision !== saved.revision) {
        if (plate?.open) {
          plate.close();
          toast('课题已更新，请重新选择材料。');
        }
        const hadDraft = !!ui.draft || !!inlineName || $('modal').open;
        // A paper merged by the parent can extend the graph beyond the old viewport.
        // Evidence edits alone leave the reader's zoom and pan untouched.
        const grew = !figure && (next.graph.nodes.length > state.nodes.length ||
          next.graph.edges.length > state.edges.length);
        closeDialog(); resetPanel(); accept(next);
        if (grew && ui.view === 'board') board.fit();
        if (hadDraft) toast('工作区已更新，请重新核对当前编辑。');
      }
    } catch(e) { toast(e.message); }
  });
  if (!figure) $('catalog-type').innerHTML = S.kindOptions();
  render();
  void termsReady.then(()=>{if(!pending&&!failed&&ui.panel==='inspect'&&node())inspector();});
})().catch(error => {
  const banner = document.getElementById('host-warning');
  banner.hidden=false; banner.textContent='无法读取机制图 · ' + error.message;
});
