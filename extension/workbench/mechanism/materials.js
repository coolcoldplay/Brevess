(function (root) {
  'use strict';
  const S = root.MechanismStudio,
    E = S.esc,
    B = S.button;
  const opts = (items, value) =>
    Object.entries(items)
      .map(([k, v]) => `<option value="${E(k)}" ${value === k ? 'selected' : ''}>${E(v)}</option>`)
      .join('');
  function materialOrigin(state, m) {
    const d = m.doc;
    const href = S.documentLink(d);
    const original = href
      ? `<a class="source-link" href="${E(href)}" target="_blank" rel="noopener noreferrer">打开原始文献 ↗</a>`
      : '';
    const figure = m.figure,
      known = state.sources.filter((s) => s.docId === d.id && s.kind === 'panel');
    const listed = figure
      ? ''
      : known
          .map((s) =>
            B('material-origin', s.locator + ' · ' + s.title, `data-key="${E('src/' + s.id)}"`, 'target-row')
          )
          .join('') +
        (d.figures || [])
          .map((f) =>
            B(
              'material-origin',
              f.locator + (f.title ? ' · ' + f.title : ''),
              `data-key="${E('fig/' + f.id)}"`,
              'target-row'
            )
          )
          .join('');
    return `<div class="citation-sheet"><span class="meta">${E([d.authors,d.year,d.journal].filter(Boolean).join(' · '))}</span><h3>${E(d.title)}</h3>${figure ? `<p>${E(figure.locator)}${figure.title ? ' · ' + E(figure.title) : ''}</p>${figure.image ? `<figure class="figure-preview"><img src="${E(figure.image)}" alt="${E(figure.locator)}"></figure>` : ''}` : ''}${original}${listed ? `<h3>图与 Panel</h3>${listed}` : ''}</div>`;
  }
  function nodeInspector(state, n) {
    const blocks = state.workspace === 'figure';
    const links = state.edges.filter((e) => e.from === n.id || e.to === n.id),
      catalog = new Map(S.materialCatalog(state).map((m) => [m.key, m]));
    const refs = (state.nodeMaterials || []).filter(
      (r) => r.nodeId === n.id && catalog.has(S.materialKey(r))
    );
    const cap = String(n.caption || '').trim();
    const pinned = !!(n.layoutPinned || n.locked);
    const rows = refs
      .map((r) => {
        const key = S.materialKey(r),
          m = catalog.get(key),
          role = S.materialRoles[r.role],
          id = `data-material-id="${E(r.id)}"`;
        return `<article class="material-record"><div class="record-top">${blocks ? S.figureWorkspace.chip(m.source, 'material-origin', `data-key="${E(key)}"`) : `<button data-cmd="material-origin" data-key="${E(key)}" class="citation-title" title="${E(m.doc.title)}">${E(blocks ? m.title : m.locator || m.doc.title)} <span aria-hidden="true">↗</span></button>`}${B('edit-material', role, id + ' title="编辑材料用途与备注"', 'role-tag')}</div><div class="record-source">${blocks && r.needsReview ? '待复核 · ' : ''}${blocks ? E(m.title) : m.locator ? E(m.doc.title) : '整篇文献'}${m.doc.year ? ' · ' + E(m.doc.year) : ''}</div>${blocks ? (r.note ? `<p class="material-note">${E(r.note)}</p>` : '') : S.citationDetails(m.doc,m.source||{})+S.annotation(r,'nodeMaterials')}</article>`;
      })
      .join('');
    return `<div class="object-heading"><h2>${E(n.label)}</h2>${B('edit-node', '编辑节点', '', 'quiet-edit')}</div>${cap ? `<p class="object-description">${E(cap)}</p>` : ''}
  <div class="appearance-row"><span class="meta">${n.sizeMode === 'auto' ? '随名称调整' : '当前尺寸'} · ${Math.round(n.width)} × ${Math.round(n.height)}</span>${n.sizeMode !== 'auto' && !n.locked ? B('fit-node', '适应名称', '', 'source-link') : ''}
  ${B('pin-node', pinned ? '取消固定' : '固定位置', `aria-pressed="${pinned}" title="${n.locked ? '解除此节点的位置和尺寸锁定' : pinned ? '让此节点重新参与排布' : '排布时保留位置，仍可手动拖动'}"`, 'pin-node')}
  ${B('connect-node', '从这里连线', '', 'connect-action')}<details class="object-menu"><summary aria-label="更多节点操作">更多</summary><div>${B('lock', n.locked ? '解除拖动和缩放锁定' : '锁定拖动和缩放')}${B('remove-node', '移除节点', 'aria-keyshortcuts="Delete Backspace" title="删除所选节点（Delete 或退格键）"')}</div></details></div>
  ${blocks ? S.figureWorkspace.hierarchy(state,n) : ''}
  <section class="property-section"><div class="section-header"><h3>节点材料 <small>${refs.length}</small></h3>${B('add-material', '＋ 添加材料', '', 'primary')}</div>${rows || (blocks ? '<p class="panel-empty">可关联本文的整图、证据块或单个 Panel。</p>' : '<p class="panel-empty">可关联提出、定义或综述这个概念的文献，也可以定位到其中一幅图。</p>')}</section>
  ${links.length ? `<details class="node-relations"><summary>相连关系 <span>${links.length}</span></summary>${links.map((e) => B('select-edge', S.edgeName(state, e), `data-edge-id="${E(e.id)}"`, 'target-row')).join('')}</details>` : ''}`;
  }
  function materialForm(state, n, startKey = '', editing) {
    if (state.workspace === 'figure') return S.figureWorkspace.nodeMaterialForm(state, n, startKey, editing);
    const all = S.materialCatalog(state),
      refs = (state.nodeMaterials || []).filter((r) => r.nodeId === n.id),
      used = new Set(refs.map(S.materialKey));
    const rows = all
      .map((m) => {
        const taken = used.has(m.key),
          kind = !m.locator ? 'doc' : m.figure || m.source?.kind === 'panel' ? 'figure' : 'other';
        return `<label class="material-option" data-kind="${kind}" data-search="${E([m.doc.title, m.doc.url, m.locator, m.title].filter(Boolean).join(' ').toLowerCase())}"><input type="checkbox" name="materials" value="${E(m.key)}" ${taken ? 'disabled' : ''} ${m.key === startKey && !taken ? 'checked' : ''}><span><strong>${E(m.locator ? m.locator + ' · ' + m.title : m.title)}</strong><small>${m.locator ? E(m.doc.title) : '整篇文献'}${m.doc.year ? ' · ' + E(m.doc.year) : ''}</small></span>${taken ? '<small>已添加</small>' : ''}</label>`;
      })
      .join('');
    const selected = editing ? all.find((m) => m.key === S.materialKey(editing)) : null;
    const choose = `<div class="material-switch" role="group" aria-label="选择材料来源">${B('material-mode', '从材料库选', 'data-mode="library" aria-pressed="true"')}${B('material-mode', '录入来源', 'data-mode="new" aria-pressed="false"')}</div>
  <fieldset data-material-mode="library"><div class="pick-tools"><input type="search" id="material-search" aria-label="搜索节点材料" placeholder="搜索文献、图号或标题"><select id="material-kind" aria-label="材料范围"><option value="">全部材料</option><option value="doc">整篇文献</option><option value="figure">Figure / Panel</option><option value="other">其他材料</option></select></div><div class="material-options">${rows}</div><p class="panel-empty" id="material-empty" hidden>没有匹配的材料。</p></fieldset>
  <fieldset data-material-mode="new" disabled hidden><label class="field"><span>所属文献</span><select name="knownDoc"><option value="">录入新文献</option>${all
    .filter((m) => !m.locator)
    .map((m) => `<option value="${E(m.doc.id)}">${E(m.doc.title)}</option>`)
    .join('')}</select></label>
    <div data-bibliography><label class="field"><span>文献名称</span><input name="docTitle" maxlength="240"></label><div class="biblio-fields"><label class="field"><span>DOI 或来源网址</span><input name="url" maxlength="1500" placeholder="10.… 或 https://…"></label><label class="field"><span>年份（选填）</span><input name="year" inputmode="numeric" maxlength="4"></label></div></div>
    <label class="field"><span>图号（整篇文献可留空）</span><input name="locator" maxlength="100" placeholder="例如 Fig. 1 或 Fig. 2B"></label><div data-figure-extra hidden><label class="field"><span>图标题（选填）</span><input name="figureTitle" maxlength="160"></label><label class="field"><span>附图（选填）</span><input name="image" type="file" accept="image/png,image/jpeg,image/webp"></label></div></fieldset>`;
    return `<form id="material-form" data-node-id="${E(n.id)}" data-edit-id="${E(editing?.id || '')}" data-key="${E(selected?.key || '')}" data-mode="library"><p class="form-target">节点 · ${E(n.label)}</p>${selected ? `<p class="selected-material"><strong>${E(selected.doc.title)}</strong><br>${E(selected.locator || '整篇文献')}</p>` : choose}
   <label class="field"><span>存在性判断 · ${E(n.existenceClaim || n.label)}</span>
   <select name="existenceVote">${opts({pending:'? 待核查或仅作导读',support:'+ 支持存在',oppose:'− 反对存在'},editing && !editing.needsReview && (!editing.nodeBasis || editing.nodeBasis===S.boardEvidence?.nodeBasis(n)) ? editing.stance || 'pending' : 'pending')}</select></label>
   <p class="meta">判断这个节点本身，不推断相邻关系。选「框架综述」或「概念定义」并保留待核查时，仅作导读。</p>
   <label class="field"><span>材料用途</span><select name="role">${opts(S.materialRoles, editing?.role || 'background')}</select></label><label class="field"><span>备注（选填）</span><textarea name="note" rows="2" maxlength="600" placeholder="这份材料说明了什么？">${E(editing?.note || '')}</textarea></label>
   <p class="field-error" role="alert"></p><div class="commit-row">${editing ? B('unlink-material', '解除关联', `data-material-id="${E(editing.id)}"`, 'unlink-material') : ''}${B('close-dialog', '取消')}<button class="primary">${editing ? '保存修改' : '关联到节点'}</button></div></form>`;
  }
  Object.assign(S, { nodeInspector, materialForm, materialOrigin });
})(globalThis);
