(function (root) {
  'use strict';
  const S = root.MechanismStudio,
    E = S.esc;
  const symbols = { support: '+', oppose: '−', pending: '?' };
  const getDoc = (state, source) => state.documents.find((d) => d.id === source.docId);
  const getObs = (source, id) => source.observations.find((o) => o.id === id) || source.observations[0];
  const button = (cmd, label, data = '', cls = '') =>
    `<button type="button" data-cmd="${cmd}" class="${cls}" ${data}>${E(label)}</button>`;
  function chart(source, obs, mini = false) {
    if (obs.image)
      return `<img class="${mini ? 'thumb' : ''}" src="${E(obs.image)}" alt="${E(source.locator + ' · ' + source.title)}">`;
    if (!obs.values?.length) {
      if (mini)
        return `<span class="thumb text-thumb" aria-hidden="true">${source.kind === 'text' ? '“ ”' : 'Aa'}</span>`;
      return `<blockquote class="original-quote">${E(obs.text)}</blockquote>`;
    }
    const w = mini ? 68 : 260,
      h = mini ? 47 : 148,
      x = mini ? 10 : 38,
      top = mini ? 6 : 25,
      base = mini ? 39 : 116;
    const vmax = Math.max(1, Math.ceil(Math.max(...obs.values) * 2) / 2);
    const slot = (w - x - (mini ? 4 : 13)) / obs.values.length,
      bw = slot * 0.47;
    let ink = '';
    for (let tick = 0; tick <= 2; tick++) {
      const y = base - ((base - top) * tick) / 2;
      ink += `<path d="M${x} ${y}H${w - 6}" stroke="#e5e7e8" fill="none"/>`;
      if (!mini)
        ink += `<text x="${x - 6}" y="${y + 4}" text-anchor="end">${Number(((vmax * tick) / 2).toFixed(2))}</text>`;
    }
    obs.values.forEach((v, i) => {
      const y = base - (v / vmax) * (base - top),
        cx = x + slot * (i + 0.5);
      ink += `<rect x="${cx - bw / 2}" y="${y}" width="${bw}" height="${base - y}" rx="1" fill="${i ? '#637887' : '#bdc4c9'}"/>`;
      if (!mini)
        ink += `<text x="${cx}" y="${base + 17}" text-anchor="middle">${E(obs.groups[i])}</text><text x="${cx}" y="${Math.max(top - 4, y - 4)}" text-anchor="middle">${v}</text>`;
    });
    if (!mini) ink += `<text x="6" y="13" font-weight="600">${E(obs.measure)}</text>`;
    const alt = obs.measure + '，' + obs.values.map((v, i) => obs.groups[i] + ' ' + v).join('，');
    return `<svg class="${mini ? 'thumb' : ''}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${E(alt)}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="white"/><g font-family="sans-serif" font-size="11" fill="#50565b">${ink}</g><path d="M${x} ${top}V${base}H${w - 5}" fill="none" stroke="#82878a"/></svg>`;
  }
  function anchor(source, obs) {
    return `data-source="${E(source.id)}" data-obs="${E(obs.id)}"`;
  }
  function sourceIdentity(state, src) {
    const d = getDoc(state, src);
    if (state.workspace === 'figure')
      return `<p>${S.figureWorkspace.chipFace(src)} <strong>${E(src.title)}</strong><br><small class="meta">${E(S.figureWorkspace.levels[src.kind])} · ${E(d.title)}</small></p>`;
    return `<p class="meta">${E(d.title)} · ${E(src.locator)}</p>`;
  }
  function preview(state, src, obs) {
    const d = getDoc(state, src);
    return `<figure class="figure-preview">${chart(src, obs)}<figcaption>${E(src.locator)} · ${E(src.method)}</figcaption></figure>`;
  }
  function obsSelect(source, obs, action) {
    if (source.observations.length === 1 && !obs.condition) return '';
    if (source.observations.length === 1)
      return `<p class="ref-condition">实验条件 · ${E(obs.condition)}</p>`;
    return `<label class="field"><span>观察项与实验条件</span><select data-change="${action}">${source.observations.map((o) => `<option value="${E(o.id)}" ${o.id === obs.id ? 'selected' : ''}>${E(o.condition)}</option>`).join('')}</select></label>`;
  }
  function studyId(doc) {
    return doc.pmid ? 'pmid:'+doc.pmid : doc.doi ? 'doi:'+doc.doi.toLowerCase() : doc.id;
  }
  function citationTarget(doc,src) {
    const href = S.documentLink(doc);
    let target = href;
    if (href && src.page && /\.pdf(?:[?#]|$)/i.test(href) && Number.isInteger(src.page))
      target = href.split('#')[0] + '#page=' + src.page;
    else if (href && src.anchorId && !/^(?:panel|figure)-anchor-/.test(src.anchorId) && !/\/\/(?:pubmed\.ncbi\.nlm\.nih\.gov|doi\.org)\//i.test(href))
      target = href.split('#')[0] + '#' + encodeURIComponent(src.anchorId);
    return target;
  }
  function citationDetails(doc,src) {
    const target = citationTarget(doc,src), href = S.documentLink(doc);
    const fields = [doc.pmid && 'PMID '+doc.pmid, doc.doi && 'DOI '+doc.doi,
      doc.articleVersion, doc.accessLabel, src.page && '第 '+src.page+' 页'].filter(Boolean);
    return `<div class="ref-metadata">${E(fields.join(' · '))} ${target ?
      `<a href="${E(target)}" target="_blank" rel="noopener noreferrer">${target!==href?'定位原文':'打开来源'} ↗</a>` : '未记录原文链接'}</div>`;
  }
  function annotation(ref, type) {
    return `${ref.note ? `<p class="material-note">${E(ref.note)}</p>` : ''}${(ref.evidenceTags||[]).map(tag=>`<span class="ref-tag">${E(tag)}</span>`).join('')}${button('annotate',ref.note?'修改附加说明':'添加附加说明',`data-ref-id="${E(ref.id)}" data-list="${type}"`,'quiet-edit')}`;
  }
  function refRow(state, b) {
    const source = state.sources.find((s) => s.id === b.sourceId);
    const doc = source && getDoc(state, source);
    const obs = source?.observations?.find(o=>o.id===b.obsId) ||
      ((!b.obsId || (b.obsId==='finding' && source?.observations?.length===1 && !source.observations[0].id)) && source?.observations?.[0]);
    const id = `data-ref-id="${E(b.id)}"`;
    if (!doc || !obs) return '<article class="ref-row evidence-record">原始观察不可用 · 待核查'+button('unlink','解除关联',id,'quiet-edit')+'</article>';
    return `<article class="ref-row evidence-record" data-ref="${E(b.id)}"><div class="record-top"><button class="citation-title" data-cmd="origin" ${anchor(source, obs)} ${id} aria-label="${E('查看出处 ' + source.locator)}">${E(source.locator)} <span aria-hidden="true">↗</span></button>${button('edit-ref', symbols[b.stance] + ' ' + (S.boardEvidence?.voteLabels[b.stance] || S.stances[b.stance]), id + ' title="修改证据判断"', 'stance ' + b.stance)}</div><div class="record-source">${E(doc.title)}</div>
 ${citationDetails(doc,source)}${annotation(b,'bindings')}
 ${obs.condition || (obs.text && obs.text!==doc.title) ? `<details class="observation-detail"><summary>${E(obs.condition||'查看观察')}</summary><div class="ref-main">${chart(source,obs,true)}<p>${E(obs.text)}</p></div></details>` : ''}${button('unlink','解除关联',id,'quiet-edit')}</article>`;
  }
  function edgeInspector(state, edge, filter, route = {}) {
    const names = [edge.from, edge.to].map((id) => state.nodes.find((n) => n.id === id)?.label || ''),
      style = S.lineStyle(edge);
    const switcher = Object.entries(S.lineStyles)
      .map(([k, v]) =>
        button('line-style', v, `data-style="${k}" aria-pressed="${style === k}"`, 'style-choice')
      )
      .join('');
    const tools =
      (route.editing
        ? button('finish-routing', '收起走线选项')
        : button('edit-routing', '走线选项', route.blocked ? 'disabled' : '')) +
      (route.canAlign ? button('align-bends', '对齐折角') : '') +
      (edge.routing || edge.sourcePort || edge.targetPort ? button('reset-routing', '恢复自动走线') : '') +
      (Number.isFinite(edge.labelFraction) ? button('reset-label', '标签归位') : '') +
      button(
        'remove-edge',
        '移除关系',
        'aria-keyshortcuts="Delete Backspace" title="删除选中的联系线（Delete 或退格键）"'
      );
    const message = route.blocked
      ? '没有可用走线，请移开相邻节点。'
      : route.temporary
        ? '原路径受阻，暂时自动绕行。'
        : '';
    return `<div class="object-heading"><h2 title="${E(S.edgeLabel(edge) || names.join(' → '))}">${E(S.edgeLabel(edge) || '所选关系')}</h2>${button('edit-edge', '编辑关系', '', 'quiet-edit')}</div>
 <details class="path-identity"><summary aria-label="${E(names.join(' → ') + '，展开查看完整端点')}"><span title="${E(names[0])}">${E(names[0])}</span><b aria-hidden="true">→</b><span title="${E(names[1])}">${E(names[1])}</span></summary><div><p>起点　${E(names[0])}</p><p>终点　${E(names[1])}</p></div></details>
 ${edge.claim ? `<p class="object-description" title="${E(edge.claim)}">${E(edge.claim)}</p>` : ''}
 <div class="appearance-row"><span class="meta">线型</span><div class="style-switch" role="group" aria-label="连线线型">${switcher}</div><details class="object-menu"><summary aria-label="走线与更多关系操作">走线与更多</summary><div>${tools}</div></details></div>${message ? `<p class="meta">${message}</p>` : ''}
${state.workspace === 'figure' ? S.figureWorkspace.edgeEvidence(state, edge, filter) : hypothesisEvidence(state, edge, filter)}`;
  }
  function hypothesisEvidence(state, edge, filter) {
    const board = S.boardEvidence;
    const items = board?.records(state,edge);
    const refs = items ? items.map(x=>x.ref) : state.bindings.filter((b) => b.edgeId === edge.id);
    const papers=items && board.byPaper(items);
    const counts = papers ? papers.counts : S.counts(state, edge.id);
    const selected = Object.hasOwn(S.stances, filter)
      ? filter
      : Object.keys(S.stances).find((k) => counts[k]) || 'support';
    const shown = refs.filter((b,i) => (papers ? papers.membership.get(items[i])?.vote : b.stance) === selected);
    const docCount = papers ? counts[selected] : new Set(shown.map(b=>studyId(getDoc(state,state.sources.find(s=>s.id===b.sourceId))))).size;
    const chips = Object.entries(S.stances)
      .map(([k, v]) =>
        button(
          'stance-filter',
          symbols[k] + counts[k] + ' ' + (board?.voteLabels[k] || v),
          `data-stance="${k}" role="tab" id="refs-tab-${k}" aria-controls="refs-by-stance" aria-selected="${k === selected}" tabindex="${k === selected ? 0 : -1}"`,
          'count-chip ' + k
        )
      )
      .join('');
    const summary = shown.length
      ? `<p class="evidence-summary">本类 ${docCount} 篇文献 · 同篇多图只计一次，下列为各项判断${counts.support && counts.oppose ? ' · 此关系有正反证据' : ''}</p>`
      : '';
    return ` <section class="property-section"><div class="section-header"><h3>关联证据 <small>${papers ? papers.total+' 篇' : refs.length}</small></h3>${button('pick', '＋ 添加证据', '', 'primary')}</div>
 ${papers?.unassigned ? '<details><summary>未识别论文 · '+papers.unassigned+' 项（不计篇数）</summary>'+refs.filter((_,i)=>!papers.membership.has(items[i])).map(b=>refRow(state,b)).join('')+'</details>' : ''}
 <div class="counts-line" role="tablist" aria-label="按证据判断筛选">${chips}</div>
 <div id="refs-by-stance" role="tabpanel" aria-labelledby="refs-tab-${selected}">${summary}${shown.length ? shown.map((b) => refRow(state, b)).join('') : `<p class="panel-empty" role="status">暂无${S.stances[selected]}证据。</p>`}</div></section>`;
  }
  function matches(state, src, q, kind) {
    if (kind && src.kind !== kind) return false;
    const tokens = String(q || '')
      .toLocaleLowerCase()
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const corpus = [
      src.title,
      src.locator,
      src.method,
      src.summary,
      getDoc(state, src).title,
      ...src.observations.flatMap((o) => [o.condition, o.text])
    ]
      .join(' ')
      .toLocaleLowerCase();
    return tokens.every((token) => corpus.includes(token));
  }
  function relevant(state, edge) {
    return state.sources.slice().sort((a, b) => {
      function score(s) {
        return (
          (s.hints.includes(edge?.id) ? 2 : 0) -
          (s.observations.every((o) => S.bound(state, edge?.id, s.id, o.id)) ? 3 : 0)
        );
      }
      return score(b) - score(a);
    });
  }
  const kindOptions = () =>
    '<option value="">全部类型</option>' +
    Object.entries(S.kinds)
      .map(([id, name]) => `<option value="${id}">${name}</option>`)
      .join('');
  function pickRows(state, ui) {
    const edge = state.edges.find((e) => e.id === ui.edgeId);
    const list = relevant(state, edge).filter((s) => matches(state, s, ui.pickQuery, ui.pickKind));
    return (
      list
        .map((src) => {
          const used = state.bindings.filter((b) => b.edgeId === edge.id && b.sourceId === src.id).length;
          const flag = used
            ? '已引 ' + used + '/' + src.observations.length
            : src.hints.includes(edge.id)
              ? '相关材料'
              : '';
          if (state.workspace === 'figure')
            return S.figureWorkspace.sourceRow(src, 'pick-source', used ? '已关联' : '', 'pick-block');
          return `<button class="pick-row" data-cmd="pick-source" data-source="${E(src.id)}" draggable="true"><span class="locator">${E(src.locator)}</span><span>${E(src.title)}<small class="meta">${E(getDoc(state, src).title)}</small></span><small>${flag}</small></button>`;
        })
        .join('') || '<p class="empty-message">没有匹配的证据，可调整检索词或录入新证据。</p>'
    );
  }
  function picker(state, ui, edge) {
    if (state.workspace === 'figure')
      return `<h2>为关系添加材料</h2><p>${E(S.edgeName(state, edge))}</p><div class="pick-tools"><input type="search" id="pick-query" aria-label="搜索候选材料" placeholder="搜索名称、图号或观察" value="${E(ui.pickQuery)}"><select data-change="pick-kind" aria-label="材料层级">${S.figureWorkspace.kindOptions()}</select></div><div id="pick-rows">${pickRows(state, ui)}</div><div class="commit-row">${button('inspector', '返回关系')}${button('new-source', '新建证据块')}</div>`;
    return `<h2>为关系添加证据</h2><p>${E(S.edgeName(state, edge))}</p><div class="pick-tools"><input type="search" id="pick-query" aria-label="搜索候选证据" placeholder="搜索来源、图号或观察" value="${E(ui.pickQuery)}"><select data-change="pick-kind" aria-label="筛选候选类型">${kindOptions()}</select></div><div id="pick-rows">${pickRows(state, ui)}</div><div class="commit-row">${button('inspector', '返回关系')}${button('new-source', '录入新证据')}</div>`;
  }
  function draftPanel(state, d) {
    if (state.workspace === 'figure') return S.figureWorkspace.evidenceForm(state, d);
    const src = state.sources.find((s) => s.id === d.sourceId),
      obs = getObs(src, d.obsId),
      edge = state.edges.find((e) => e.id === d.edgeId);
    const existing = S.bound(state, d.edgeId, d.sourceId, d.obsId),
      duplicate = existing && !d.editId;
    const recorded = existing ? S.stances[existing.stance] : '';
    return `<h2>${d.editId ? '修改证据判断' : '确认关联'}</h2><p><strong>${E(S.edgeName(state, edge))}</strong></p>${sourceIdentity(state, src)}<div class="observation-box">${obsSelect(src, obs, 'draft-obs')}<p>${E(obs.text)}</p>${obs.values || obs.image ? `<details class="inline-figure" open><summary>原始图表 · ${E(src.locator)}</summary>${preview(state, src, obs)}</details>` : ''}${button('origin', '查看出处', anchor(src, obs), 'source-link')}</div>${
      duplicate
        ? `<p class="note-line">这一观察已关联，当前判断为「${recorded}」。</p><div class="commit-row">${button('cancel-draft', '返回')}${button('edit-ref', '编辑已有判断', `data-ref-id="${E(existing.id)}"`, 'primary')}</div>`
        : `<fieldset class="status-choices"><legend>这项观察对当前关系的作用</legend>${Object.entries(
            S.stances
          )
            .map(
              ([key, name]) =>
                `<label><input type="radio" name="stance" value="${key}" ${d.stance === key ? 'checked' : ''}><span class="stance ${key}">${symbols[key]} ${name}</span></label>`
            )
            .join(
              ''
            )}</fieldset><label class="field"><span>判断依据或限定条件（选填）</span><textarea id="draft-note" maxlength="4000" rows="2" placeholder="这项观察支持关系的哪一部分？">${E(d.note)}</textarea></label><div class="commit-row">${button('cancel-draft', '取消')}${button('save-ref', d.editId ? '保存判断' : '确认添加', '', 'primary')}</div>`
    }`;
  }
  function targetList(state, src) {
    const edges = state.edges
      .slice()
      .sort((a, b) => Number(src.hints.includes(b.id)) - Number(src.hints.includes(a.id)));
    return (
      edges
        .map((e) => {
          const used = state.bindings.some((b) => b.edgeId === e.id && b.sourceId === src.id);
          return `<button class="target-row" data-cmd="target" data-edge-id="${E(e.id)}"><span>${E(S.edgeName(state, e))}</span><small>${used ? '已有引用' : src.hints.includes(e.id) ? '相关关系' : ''}</small></button>`;
        })
        .join('') || '<p class="empty-message">请先创建一条关系。</p>'
    );
  }
  function catalogRows(state, ui) {
    if (state.workspace === 'figure') return S.figureWorkspace.catalogRows(state, ui);
    const available = state.sources.filter(
      (s) => (!ui.docFilter || s.docId === ui.docFilter) && matches(state, s, ui.catalogQuery, ui.catalogKind)
    );
    if (!available.length) return '<p class="empty-message">没有匹配的来源。可清除筛选或录入证据。</p>';
    return state.documents
      .map((d) => {
        const sources = available.filter((s) => s.docId === d.id);
        if (!sources.length) return '';
        return `<h3 class="doc-title">${E(d.title)} <span class="meta">${E([d.year,d.journal].filter(Boolean).join(' · '))}</span></h3>${sources.map((s) => `<button class="catalog-row ${s.id === ui.sourceId ? 'is-current' : ''}" aria-pressed="${s.id === ui.sourceId}" draggable="true" data-cmd="show-source" data-source="${E(s.id)}">${chart(s, s.observations[0], true)}<span><strong>${E(s.locator + ' · ' + s.title)}</strong><small>${S.kinds[s.kind]} · ${E(s.observations[0].condition)}</small></span><span class="usage">${state.bindings.filter((b) => b.sourceId === s.id).length} 个引用</span></button>`).join('')}`;
      })
      .join('');
  }
  function catalogInspector(state, src, observationId) {
    if (state.workspace === 'figure') return S.figureWorkspace.catalogInspector(state, src);
    const obs = getObs(src, observationId),
      refs = state.bindings.filter((b) => b.sourceId === src.id && b.obsId === obs.id);
    return `<h2>${E(src.locator + ' · ' + src.title)}</h2>${sourceIdentity(state, src)}${obsSelect(src, obs, 'source-obs')}${preview(state, src, obs)}<h3>原始观察</h3><p>${E(obs.text)}</p>${obs.inference ? `<h3>解读与边界</h3><p>${E(obs.inference)}</p>` : ''}<div class="row-actions">${button('origin', '查看出处', anchor(src, obs), 'source-link')}</div><div class="evidence-heading"><h3>此观察的引用（${refs.length}）</h3>${button('from-source', '关联到机制图', anchor(src, obs), 'primary')}</div>${
      refs
        .map((b) =>
          button(
            'backlink',
            S.edgeName(
              state,
              state.edges.find((e) => e.id === b.edgeId)
            ) +
              ' · ' +
              S.stances[b.stance],
            `data-ref-id="${E(b.id)}"`,
            'target-row'
          )
        )
        .join('') || '<p class="empty-message">尚未关联到关系。</p>'
    }`;
  }
  const presentationKinds = {
    paper:['paper','整篇文献'], figure:['figure','整图'], panel:['panel','Panel'],
    block:['block','证据块'], 'evidence-block':['block','证据块'], fragment:['text','片段'], text:['text','原文'], result:['result','自有结果']
  };
  function presentationMaterials(state, edgeId, nodeId, caption) {
    const refs=edgeId ? state.bindings.filter(row=>row.edgeId===edgeId)
      : (state.nodeMaterials||[]).filter(row=>row.nodeId===nodeId);
    if(!refs.length)return '';
    const edge=edgeId && state.edges.find(row=>row.id===edgeId);
    const title=edge ? S.edgeName(state,edge) : state.nodes.find(row=>row.id===nodeId)?.label;
    const header='<header><strong>'+E(title||'附加材料')+'</strong><span>'+refs.length+' 份材料</span></header>';
    const sources=new Map(state.sources.map(s=>[s.id,s]));
    const papers=new Map(state.documents.map(d=>[d.id,d]));
    const line=(text,cls='')=>text ? '<p class="'+cls+'" data-i18n-ignore>'+E(text)+'</p>' : '';
    return header+line(caption)+refs.map(ref=>{
      const src=sources.get(ref.sourceId),doc=papers.get(src?.docId||ref.docId);
      const obs=src?.observations?.find(o=>o.id===ref.obsId)||src?.observations?.[0];
      const [type,label]=Object.hasOwn(presentationKinds,src?.kind) ? presentationKinds[src.kind] : ['text','材料'];
      const stance=Object.hasOwn(symbols,ref.stance) ? ref.stance : 'pending';
      const heading=[...new Set([src?.locator,src?.title].filter(Boolean))].join(' · ');
      const meta=[doc?.title!==src?.title && doc?.title,doc?.year,doc?.pmid && 'PMID '+doc.pmid].filter(Boolean).join(' · ');
      return '<article><div class="material-labels"><span data-kind="'+type+'">'+label+'</span>'+
        (edge ? '<span data-stance="'+stance+'">'+symbols[stance]+' '+E(S.stances[stance])+'</span>' : '')+
        (ref.evidenceTags||[]).map(tag=>'<span>'+E(tag)+'</span>').join('')+'</div>'+
        line(heading||'来源未找到','show-title')+line(meta,'show-meta')+
        line(obs?.text!==src?.title && obs?.text!==doc?.title && obs?.text)+
        line(ref.note,'show-note')+'</article>';
    }).join('');
  }
  Object.assign(S, {
    presentationMaterials,
    studyId, citationTarget, citationDetails, annotation, getDoc,
    getObs,
    button,
    preview,
    sourceIdentity,
    obsSelect,
    refRow,
    edgeInspector,
    pickRows,
    picker,
    draftPanel,
    targetList,
    catalogRows,
    catalogInspector,
    relevant,
    kindOptions,
    matches
  });
})(globalThis);
