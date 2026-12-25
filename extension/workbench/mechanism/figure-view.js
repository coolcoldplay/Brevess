(function (root) {
  'use strict';
  const S = root.MechanismStudio,
    F = S.figureWorkspace,
    E = S.esc,
    B = S.button;
  const {kinds,stances,dimensions} = root.SciLLM.figureMapEvidence.r16FigureMap;
  const options = (values,value,empty='未标注') => '<option value="">'+empty+'</option>'+
    Object.entries(values).map(([k,label])=>`<option value="${k}" ${k===value?'selected':''}>${E(label)}</option>`).join('');
  function contextFields(context={}) {
    return `<div class="field-pair"><label class="field"><span>证据类型</span><select name="kind">${options(kinds,context.kind)}</select></label>
      <label class="field"><span>默认立场</span><select name="defaultStance">${options(stances,context.stance)}</select></label></div>
      <details class="observation-detail"><summary>实验条件、方向和局限</summary>
      <div class="field-pair">${Object.entries(dimensions).map(([k,label])=>
        `<label class="field"><span>${E(label)}</span><input name="ctx-${k}" value="${E(context[k]||'')}" maxlength="400"></label>`).join('')}</div></details>`;
  }
  function applyContext(str,saved,appearance,polarity) {
    const context = {...saved};
    for (const [k,value] of [['kind',str('kind')],['stance',str('defaultStance')],
      ...Object.keys(dimensions).map(k=>[k,str('ctx-'+k)])]) {
      if (value) context[k]=value;
      else delete context[k];
    }
    if (context.kind && context.kind!=='intervention') {
      if (polarity!=='neutral') throw Error('只有干预关系可使用促进或抑制。请选关联，在实验条件中记录响应方向。');
      const tentative=context.kind==='hypothesis'||context.kind==='estimate';
      appearance.lineStyle=tentative?'dashed':'solid';
      appearance.endMarker=tentative?'open':'none';
    }
    if (saved || Object.keys(context).length) appearance.context=context;
  }
  function contextSummary(c={}) {
    const title = [kinds[c.kind],stances[c.stance]].filter(Boolean).join(' · ');
    const rows = Object.entries(dimensions).filter(([k])=>c[k]);
    if (!title && !rows.length) return '';
    return `<details class="property-section" open><summary>${E(title||'实验条件')}</summary><dl class="comparison-fields">${rows.map(([k,label])=>
      `<dt>${E(label)}</dt><dd>${E(c[k])}</dd>`).join('')}</dl></details>`;
  }
  function hierarchy(state,node) {
    const children=state.nodes.filter(n=>n.parentId===node.id), parent=state.nodes.find(n=>n.id===node.parentId);
    if(!parent&&!children.length)return '';
    const button=(n,label)=>B('matrix-node',label+' · '+n.label,`data-node-id="${E(n.id)}"`,'target-row');
    return `<section class="property-section"><h3>节点层级</h3>${parent?button(parent,'上级'):''}${children.map(n=>button(n,'下级')).join('')}</section>`;
  }
  function audit(state) {
    const used=new Set([...state.bindings,...state.nodeMaterials].map(r=>r.sourceId));
    const reasons=new Map((state.unlinked || []).map(r=>[r.sourceId,r.reason]));
    const items=state.sources.filter(s=>!used.has(s.id)&&(s.kind==='block'||reasons.has(s.id)));
    if (!items.length) return '';
    return `<details class="property-section"><summary>未挂接 · ${items.length}</summary>${items.map(src=>
      `<p>${chip(src)} ${E(src.title)}<br><span class="meta">${E(reasons.get(src.id)||'原因待核对')}</span></p>`).join('')}</details>`;
  }
  function gradeAttrs(grade) {
    return F.grades[grade] ? ` data-grade="${grade}"` : '';
  }
  function chipFace(src, grade) {
    return `<span class="material-chip" data-chip-source="${E(src.id)}" data-source="${E(src.id)}" draggable="true"${gradeAttrs(grade)} aria-label="${E(F.levels[src.kind] + ' ' + src.locator)}">${E(src.locator)}</span>`;
  }
  function chip(src, cmd = 'material', attrs = '', extra = '', grade) {
    const meta = [F.levels[src.kind] + ' ' + src.locator, F.grades[grade]?.label, src.title]
      .filter(Boolean)
      .join(' · ');
    return `<button type="button" class="material-chip ${extra}" data-cmd="${cmd}" data-source="${E(src.id)}" data-chip-source="${E(src.id)}" draggable="true"${gradeAttrs(grade)} aria-label="${E(meta)}" ${attrs}>${E(src.locator)}</button>`;
  }
  function gradeKey(grade) {
    return `<span class="grade-key" data-grade="${grade}">${F.grades[grade].label}</span>`;
  }
  function edgeEvidence(state, edge, filter) {
    const all = F.edgeMaterials(state, edge.id),
      active = Object.hasOwn(F.grades, filter) ? filter : '';
    const items = all.filter((it) => !active || it.grade === active);
    const select = `<select id="grade-filter" aria-label="筛选证据等级"><option value="">全部等级</option>${Object.entries(
      F.grades
    )
      .map(([k, g]) => `<option value="${k}" ${active === k ? 'selected' : ''}>${g.label}</option>`)
      .join('')}</select>`;
    return contextSummary(edge.context)+`<section class="property-section"><div class="section-header"><h3>关联材料 <small>${all.length}</small></h3>${B('pick', '＋ 添加材料', '', 'primary')}</div>${all.length ? `<div class="evidence-display-tools">${select}${B('arrange-evidence', '证据陈列', `data-edge-id="${E(edge.id)}"`, 'arrange-link')}</div>` : ''}${items.map(({ src, ref, grade }) => `<article class="ref-row evidence-record" data-ref="${E(ref.id)}"><div class="record-top">${chip(src, 'matrix-ref', `data-ref-id="${E(ref.id)}"`, '', grade)}${B('edit-ref', F.grades[grade].label, `data-ref-id="${E(ref.id)}" data-grade="${grade}" title="修改证据等级" aria-label="修改 ${E(src.locator)} 的证据等级"`, 'grade-key grade-edit')}</div><div class="record-source">${E(stances[ref.evidenceStance||edge.context?.stance]||'未判断')} · ${E(src.title)}${ref.needsReview||src.missing?' · 来源待复核':''}</div><details class="observation-detail"><summary>${E(ref.note || src.observations[0].condition || '查看材料记录')}</summary><p>${E(src.summary || '尚未记录' + F.summaryFields[src.kind] + '。')}</p>${B('unlink', '解除关联', `data-ref-id="${E(ref.id)}"`, 'quiet-edit')}</details></article>`).join('') || `<p class="panel-empty">${active ? '没有这个等级的材料。' : '还没有关联材料。'}</p>`}</section>`;
  }
  function evidenceForm(state, d) {
    const src = state.sources.find((s) => s.id === d.sourceId),
      edge = state.edges.find((e) => e.id === d.edgeId);
    const duplicate = !d.editId && S.bound(state, d.edgeId, src.id, d.obsId),
      grade = F.gradeOf(duplicate ? duplicate.types : d.types);
    const header = `<h2>${d.editId ? '修改证据等级' : '关联材料'}</h2><p class="form-target">${E(S.edgeName(state, edge))}</p><div class="binding-preview">${chipFace(src, grade)} <strong>${E(src.title)}</strong></div><p>${E(src.summary || '尚未记录' + F.summaryFields[src.kind] + '。')}</p>`;
    if (duplicate)
      return (
        header +
        `<p class="note-line">这项材料已关联，证据等级为${F.grades[F.gradeOf(duplicate.types)].label}。</p><div class="commit-row">${B('cancel-draft', '返回')}${B('edit-ref', '修改证据等级', `data-ref-id="${E(duplicate.id)}"`, 'primary')}</div>`
      );
    return (
      header +
      `<fieldset class="grade-choices"><legend>这项材料对该关系的证据等级</legend>${Object.keys(F.grades)
        .map(
          (k) =>
            `<label><input type="radio" name="proof-grade" value="${k}" ${grade === k ? 'checked' : ''}>${gradeKey(k)}</label>`
        )
        .join(
          ''
        )}</fieldset><label class="field"><span>对本关系的立场</span><select name="evidenceStance">${options(stances,d.evidenceStance,'沿用关系判断')}</select></label><label class="field"><span>备注（选填）</span><textarea id="draft-note" maxlength="1600" rows="2">${E(d.note)}</textarea></label><div class="commit-row">${B('cancel-draft', '取消')}${B('save-ref', d.editId ? '保存等级' : '确认添加', '', 'primary')}</div>`
    );
  }
  function install() {
    const colorStyles = document.createElement('style');
    colorStyles.textContent = Object.entries(F.grades)
      .map(
        ([k, g]) =>
          `[data-grade="${k}"] {--chip-ink:var(--grade-${k}-ink,${g.ink});--chip-bg:var(--grade-${k}-fill,${g.fill});--chip-line:var(--grade-${k}-stroke,${g.stroke});}`
      )
      .join('\n');
    document.head.append(colorStyles);
    document.body.insertAdjacentHTML('beforeend', '<div id="figure-chip-tip" role="tooltip" hidden></div>');
    const table = document.getElementById('figure-table');
    const center = document.getElementById('center');
    const grip = document.getElementById('matrix-split');
    const scroll = table.querySelector('.figure-matrix-scroll');
    const limits = () => {
      const room = center.clientHeight - document.getElementById('figure-toolbar').offsetHeight;
      return { min: 36, max: Math.max(36, Math.floor(room * 0.66) - table.querySelector('summary').offsetHeight) };
    };
    const sync = () => {
      const { min, max } = limits();
      grip.hidden = !table.open;
      grip.setAttribute('aria-valuemin', min);
      grip.setAttribute('aria-valuemax', max);
      grip.setAttribute('aria-valuenow', scroll.offsetHeight);
      center.style.setProperty('--matrix-limit', max + 'px');
    };
    function resize(height) {
      const { min, max } = limits();
      scroll.style.setProperty('--matrix-height', Math.max(min, Math.min(max, height)) + 'px');
      sync();
    }
    grip.addEventListener('keydown', event => {
      if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      resize(scroll.offsetHeight + (event.key === 'ArrowUp' ? 24 : -24));
    });
    grip.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      const start = event.clientY, height = scroll.offsetHeight;
      grip.setPointerCapture(event.pointerId);
      const move = e => resize(height + start - e.clientY);
      grip.addEventListener('pointermove', move);
      grip.addEventListener('lostpointercapture', () => grip.removeEventListener('pointermove', move), { once: true });
    });
    table.addEventListener('toggle', sync);
    const observer = new ResizeObserver(sync);
    observer.observe(center);
    observer.observe(scroll);
  }
  function nodeHeader(node, materials, index, selected, row) {
    const label=[...new Set([node.label,...Object.values(node.qualifiers||{}).filter(v=>!node.label.endsWith(' · '+v))])].filter(Boolean).join(' · ');
    const attrs = `data-node-id="${E(node.id)}" aria-label="查看节点 ${E(label)}"`;
    return `<th scope="${row ? 'row' : 'col'}" ${selected ? 'class="matrix-axis"' : ''}>${B('matrix-node', label, attrs, 'matrix-node')}${
      row
        ? materials
            .map((m) => {
              const s = index.sources.get(m.sourceId);
              return s
                ? chip(s, 'matrix-node-material', `data-node-id="${E(node.id)}"`, 'matrix-node-material')
                : '';
            })
            .join('')
        : ''
    }</th>`;
  }
  function matrix(state, ui) {
    if (!state.nodes.length) return '<p class="panel-empty">添加节点后可在这里查看关系和材料。</p>';
    const index = F.matrixIndex(state),
      selected = state.edges.find((e) => e.id === ui.edgeId);
    const header = state.nodes
      .map((n) => nodeHeader(n, [], index, n.id === selected?.from || ui.nodeIds.includes(n.id), false))
      .join('');
    const body = state.nodes
      .map((to) => {
        const cells = state.nodes
          .map((from) => {
            const edges = index.columns.get(from.id).get(to.id) || [];
            const cell = edges
              .map((edge, i) => {
                const refs = index.refs.get(edge.id) || [],
                  edgeLabel = S.edgeLabel(edge);
                const label =
                  edges.length > 1
                    ? `关系 ${i + 1}${edgeLabel ? ' · ' + edgeLabel : ''}`
                    : edgeLabel || '查看关系';
                const anchor = `data-edge-id="${E(edge.id)}" aria-label="${E(from.label + ' → ' + to.label + ' · ' + label)}"`;
                const shown = refs.length > 6 ? refs.slice(0, 4) : refs;
                return `<div class="matrix-relation${edge.id === ui.edgeId ? ' matrix-selected' : ''}">${B('matrix-edge', label, anchor, 'matrix-relation-name')}${shown
                  .map((b) => {
                    const s = index.sources.get(b.sourceId);
                    if (!s) return '';
                    return chip(s, 'matrix-ref', `data-ref-id="${E(b.id)}"`, '', F.gradeOf(b.types));
                  })
                  .join(
                    ''
                  )}${shown.length < refs.length ? B('arrange-evidence', '另 ' + (refs.length - shown.length) + ' 项', anchor, 'matrix-more') : ''}${refs.length ? '' : B('matrix-pick', '＋ 添加材料', anchor, 'matrix-add-evidence')}</div>`;
              })
              .join('');
            const empty = `<button data-cmd="matrix-connect" class="matrix-new" data-from="${E(from.id)}" data-to="${E(to.id)}" aria-label="${E('新建关系 ' + from.label + ' → ' + to.label)}" title="在此创建关系">＋</button>`;
            return `<td data-from="${E(from.id)}" data-to="${E(to.id)}" ${from.id === to.id ? 'class="matrix-diagonal"' : ''}>${cell || empty}</td>`;
          })
          .join('');
        return (
          '<tr>' +
          nodeHeader(
            to,
            index.materials.get(to.id) || [],
            index,
            to.id === selected?.to || ui.nodeIds.includes(to.id),
            true
          ) +
          cells +
          '</tr>'
        );
      })
      .join('');
    return `<table style="min-width:${104 + state.nodes.length * 84}px" aria-label="节点与图解材料证据表"><thead><tr><th class="matrix-corner" scope="col">终点 ↓ / 起点 →</th>${header}</tr></thead><tbody>${body}</tbody></table>`;
  }
  let lastState, lastSelection;
  function updateMatrix(state, ui) {
    const box = document.getElementById('figure-table');
    box.hidden = ui.view !== 'board';
    if (box.hidden) return;
    const selection = JSON.stringify([ui.edgeId, ui.nodeIds]);
    if (state === lastState && selection === lastSelection) return;
    const changed =
      lastState &&
      (lastSelection !== selection ||
        (ui.edgeId &&
          state.bindings.filter((b) => b.edgeId === ui.edgeId).length !==
            lastState.bindings.filter((b) => b.edgeId === ui.edgeId).length));
    lastState = state;
    lastSelection = selection;
    const scroll = box.querySelector('.figure-matrix-scroll');
    scroll.innerHTML = matrix(state, ui);
    if (!changed || !box.open) return;
    const cell = scroll.querySelector('.matrix-selected');
    if (!cell) return;
    const bounds = scroll.getBoundingClientRect(),
      rect = cell.getBoundingClientRect();
    const top = scroll.querySelector('thead').offsetHeight,
      left = scroll.querySelector('th').offsetWidth;
    if (rect.bottom > bounds.top + scroll.clientHeight)
      scroll.scrollTop += rect.bottom - bounds.top - scroll.clientHeight + 4;
    else if (rect.top < bounds.top + top) scroll.scrollTop += rect.top - bounds.top - top - 4;
    if (rect.right > bounds.left + scroll.clientWidth)
      scroll.scrollLeft += rect.right - bounds.left - scroll.clientWidth + 4;
    else if (rect.left < bounds.left + left) scroll.scrollLeft += rect.left - bounds.left - left - 4;
  }
  function sourceRow(s, cmd, meta, cls = '', extra = '') {
    return `<button class="block-row ${cls}" data-cmd="${cmd}" data-source="${E(s.id)}" draggable="true" ${extra}>${chipFace(s)}<span><strong>${E(s.title)}</strong><small>${E(F.levels[s.kind])}${s.method ? ' · ' + E(s.method) : ''}</small></span>${meta ? `<small class="block-usage">${E(meta)}</small>` : ''}</button>`;
  }
  function catalogRows(state, ui) {
    const visible = state.sources.filter(
      (s) =>
        (!ui.docFilter || s.figureId === ui.docFilter) && S.matches(state, s, ui.catalogQuery, ui.catalogKind)
    );
    return (
      state.figureDirectory
        .map((f) => {
          const rows = visible.filter((s) => s.figureId === f.id);
          if (!rows.length) return '';
          return (
            `<h3 class="doc-title">${E(f.label)} <span>${E(f.title)}</span></h3>` +
            rows
              .map((s) => {
                const count =
                  state.bindings.filter((b) => b.sourceId === s.id).length +
                  (state.nodeMaterials || []).filter((m) => m.sourceId === s.id).length;
                return sourceRow(
                  s,
                  'show-source',
                  count ? count + ' 个关联' : '待关联',
                  s.id === ui.sourceId ? 'is-current' : '',
                  `aria-pressed="${s.id === ui.sourceId}"`
                );
              })
              .join('')
          );
        })
        .join('') || '<p class="empty-message">没有匹配的材料。</p>'
    );
  }
  function detail(state, s, grade) {
    const obs = s.observations[0],
      summary = s.summary || '尚未记录' + F.summaryFields[s.kind] + '。';
    return `<p class="meta">${E(state.documents[0].title)}</p><h2 class="block-detail-title">${chipFace(s, grade)} ${E(s.title)}</h2>${F.grades[grade] ? gradeKey(grade) : ''}<dl class="block-detail">${[
      ['层级', F.levels[s.kind]],
      [F.summaryFields[s.kind], summary],
      ['方法', s.method],
      ['条件', obs.condition],
      ['原始观察', obs.text]
    ]
      .filter(([, v]) => v)
      .map(([k, v]) => `<dt>${k}</dt><dd>${E(v)}</dd>`)
      .join('')}</dl>`;
  }
  function catalogInspector(state, src) {
    const nodeRefs = (state.nodeMaterials || []).filter((m) => m.sourceId === src.id),
      edgeRefs = state.bindings.filter((b) => b.sourceId === src.id);
    return (
      detail(state, src) +
      `<div class="row-actions">${B('place-material', '放到画布', `data-source="${E(src.id)}"`, 'quiet-edit')}${src.kind === 'block' ? B('rename-block', '修改证据块名称', `data-source="${E(src.id)}"`, 'quiet-edit') : ''}</div>
      <section class="property-section"><div class="section-header"><h3>关联节点 <small>${nodeRefs.length}</small></h3>${B('block-attach-node', '关联到节点', `data-source="${E(src.id)}"`)}</div>${
        nodeRefs
          .map((m) => {
            const n = state.nodes.find((n) => n.id === m.nodeId);
            return n ? B('matrix-node', n.label, `data-node-id="${E(n.id)}"`, 'target-row') : '';
          })
          .join('') || '<p class="panel-empty">还没有节点引用这项材料。</p>'
      }</section>
      <section class="property-section"><div class="section-header"><h3>关联关系 <small>${edgeRefs.length}</small></h3>${B('from-source', '关联到关系', `data-source="${E(src.id)}" data-obs="finding"`)}</div>${
        edgeRefs
          .map((b) => {
            const e = state.edges.find((e) => e.id === b.edgeId);
            return e
              ? B(
                  'backlink',
                  S.edgeName(state, e) + ' · ' + F.grades[F.gradeOf(b.types)].label,
                  `data-ref-id="${E(b.id)}"`,
                  'target-row'
                )
              : '';
          })
          .join('') || '<p class="panel-empty">还没有关系引用这项材料。</p>'
      }</section>`
    );
  }
  function nodeMaterialForm(state, n, startKey, editing) {
    const selected = editing && state.sources.find((s) => s.id === editing.sourceId);
    const taken = new Set(
      (state.nodeMaterials || []).filter((m) => m.nodeId === n.id).map((m) => m.sourceId)
    );
    const rows = state.sources
      .map(
        (s) =>
          `<label class="material-option" data-kind="${E(s.kind)}" data-search="${E((s.title + ' ' + s.locator).toLowerCase())}"><input name="materials" type="checkbox" value="src/${E(s.id)}" ${taken.has(s.id) ? 'disabled' : startKey === 'src/' + s.id ? 'checked' : ''}>${chipFace(s)}<span><strong>${E(s.title)}</strong><small>${E(F.levels[s.kind])}</small></span>${taken.has(s.id) ? '<small>已添加</small>' : ''}</label>`
      )
      .join('');
    return `<form id="material-form" data-node-id="${E(n.id)}" data-edit-id="${E(editing?.id || '')}" data-key="${selected ? 'src/' + E(selected.id) : ''}" data-mode="library"><p class="form-target">节点 · ${E(n.label)}</p>${selected ? `<p>${chipFace(selected)} <strong>${E(selected.title)}</strong></p>` : `<div class="pick-tools"><input type="search" id="material-search" aria-label="搜索图解材料" placeholder="搜索图号或材料名称"><select id="material-kind" aria-label="材料层级">${kindOptions()}</select></div><div class="material-options">${rows}</div><p id="material-empty" class="panel-empty" hidden>没有匹配的材料。</p>`}
      <label class="field"><span>用途</span><select name="role">${Object.entries(S.materialRoles)
        .map(
          ([k, v]) =>
            `<option value="${k}" ${k === (editing?.role || 'example') ? 'selected' : ''}>${E(v)}</option>`
        )
        .join('')}</select></label>
      <label class="field"><span>备注（选填）</span><textarea name="note" maxlength="600" rows="2">${E(editing?.note || '')}</textarea></label><p class="field-error" role="alert"></p><div class="commit-row">${editing ? B('unlink-material', '解除关联', `data-material-id="${E(editing.id)}"`, 'unlink-material') : ''}${B('close-dialog', '取消')}<button class="primary">${editing ? '保存修改' : '关联到节点'}</button></div></form>`;
  }
  function kindOptions() {
    return (
      '<option value="">全部材料</option>' +
      Object.entries(F.levels)
        .map(([k, v]) => `<option value="${k}">${v}</option>`)
        .join('')
    );
  }
  function panelOptions(fig, state) {
    const used=new Set(state.sources.filter(s=>s.kind==='block'&&!s.missing&&s.figureId===fig.id).flatMap(s=>s.panelIds));
    return fig.panels
      .map((p) => `<label><input type="checkbox" name="panels" value="${E(p)}" ${used.has(p)?'disabled':''}> ${E(p)}${used.has(p)?'（已归组）':''}</label>`)
      .join('');
  }
  function blockForm(state, selected) {
    const fig = state.figureDirectory.find((f) => f.id === selected) || state.figureDirectory[0];
    return `<form id="block-form"><label class="field"><span>证据块名称</span><input name="title" maxlength="160" required autofocus></label>
      <label class="field"><span>所属 Figure</span><select name="figureId">${state.figureDirectory.map((f) => `<option value="${E(f.id)}" ${f === fig ? 'selected' : ''}>${E(f.label + ' · ' + f.title)}</option>`).join('')}</select></label>
      <fieldset class="block-panels"><legend>来源 Panel</legend><div id="block-panels">${panelOptions(fig,state)}</div></fieldset>
      <label class="field"><span>原始观察</span><textarea name="observation" maxlength="1800" rows="2" required></textarea></label>
      <details class="observation-detail"><summary>方法、条件与解读（选填）</summary>${[
        ['method', '实验方法'],
        ['condition', '实验条件'],
        ['conclusion', '模块小结']
      ]
        .map(([k, v]) => `<label class="field"><span>${v}</span><input name="${k}" maxlength="600"></label>`)
        .join('')}</details>
      <p class="field-error" role="alert"></p><div class="commit-row">${B('close-dialog', '取消')}<button class="primary">保存证据块</button></div></form>`;
  }
  function commands({
    state,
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
  }) {
    function locate(id, isNode, stance = '') {
      resetPanel();
      if (isNode) chooseNodes([id]);
      else chooseEdge(id, false, stance);
      const selector = isNode
        ? '[data-node="' + CSS.escape(id) + '"]'
        : '[data-edge="' + CSS.escape(id) + '"]';
      const el = document.querySelector('#board-svg ' + selector),
        shell = document.getElementById('board-svg');
      const box = el?.getBoundingClientRect(),
        visible = shell.getBoundingClientRect();
      if (
        box &&
        (box.right < visible.left + 20 ||
          box.left > visible.right - 20 ||
          box.bottom < visible.top + 15 ||
          box.top > visible.bottom - 15)
      )
        board.fit();
    }
    return {
      'matrix-edge': (b) => leave(() => locate(b.dataset.edgeId, false)),
      'matrix-node': (b) => leave(() => locate(b.dataset.nodeId, true)),
      'matrix-node-material': (b) =>
        leave(() => {
          locate(b.dataset.nodeId, true);
          showOrigin(b.dataset.source);
        }),
      'matrix-ref': (b) =>
        leave(() => {
          const ref = state().bindings.find((r) => r.id === b.dataset.refId);
          if (!ref) return;
          locate(ref.edgeId, false, ref.stance);
          showOrigin(ref.sourceId, ref.obsId, F.gradeOf(ref.types));
        }),
      'matrix-connect': (b) =>
        leave(() => {
          resetPanel();
          edgeEditor(null, b.dataset.from, b.dataset.to);
        }),
      'matrix-pick': (b) =>
        leave(() => {
          locate(b.dataset.edgeId, false);
          pick();
        }),
      'block-attach-node': (b) => {
        const src = state().sources.find((s) => s.id === b.dataset.source);
        if (!src) return;
        dialog(
          '选择要关联的节点',
          `<p class="form-target">${E(src.title)}</p>` +
            state()
              .nodes.map((n) =>
                B(
                  'block-node-choice',
                  n.label,
                  `data-node-id="${E(n.id)}" data-source="${E(src.id)}"`,
                  'target-row'
                )
              )
              .join('') +
            (state().nodes.length ? '' : '<p class="panel-empty">请先在图表梳理中添加节点。</p>')
        );
      },
      'block-node-choice': (b) => {
        closeDialog();
        locate(b.dataset.nodeId, true);
        materialDialog(
          state().nodes.find((n) => n.id === b.dataset.nodeId),
          'src/' + b.dataset.source
        );
      },
      'rename-block': (b) => {
        const src = state().sources.find((s) => s.id === b.dataset.source);
        if (!src) return;
        dialog(
          '修改证据块名称',
          `<form id="rename-block-form" data-source="${E(src.id)}"><p class="meta">${E(src.locator)}</p><label class="field"><span>证据块名称</span><input name="title" maxlength="160" value="${E(src.title)}" required autofocus></label><p class="field-error" role="alert"></p><div class="commit-row">${B('close-dialog', '取消')}<button class="primary">保存名称</button></div></form>`
        );
      }
    };
  }
  Object.assign(F, {
    contextFields,applyContext,hierarchy,audit,
    edgeEvidence,
    evidenceForm,
    chip,
    chipFace,
    kindOptions,
    commands,
    install,
    updateMatrix,
    sourceRow,
    catalogRows,
    detail,
    catalogInspector,
    nodeMaterialForm,
    panelOptions,
    blockForm
  });
})(globalThis);
