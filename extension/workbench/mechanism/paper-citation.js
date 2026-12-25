// One assessment per paper. Optional source links are pointers, not new votes.
(function (S) {
  'use strict';
  const E = S.esc,
    drafts = new WeakMap();
  const evidence = (s) => s.kind === 'block' || s.kind === 'panel';
  const pinned = (b) =>
    b.evidenceTags?.includes('关键证据') && b.stance === 'pending' && !b.note && !b.needsReview;
  const selector = (map, value) =>
    Object.entries(map)
      .map(
        ([id, name]) =>
          '<option value="' + E(id) + '"' + (id === value ? ' selected' : '') + '>' + E(name) + '</option>'
      )
      .join('');
  function selectedRefs(graph, target) {
    return target.from
      ? graph.bindings.filter((b) => b.edgeId === target.id)
      : (graph.nodeMaterials || []).filter((b) => b.nodeId === target.id);
  }
  function stage(graph, target, paper, items) {
    const refs = selectedRefs(graph, target);
    const linked = new Map(refs.map((b) => [b.sourceId, b]));
    const sources = graph.sources.filter((s) => s.docId === paper.docId && linked.has(s.id));
    const existing = sources.find((s) => s.kind === 'paper');
    const selected = new Map();
    for (const s of [...sources, ...items]) {
      if (s.docId === paper.docId && evidence(s) && !selected.has(s.id)) selected.set(s.id, s);
    }
    const choices = [...selected.values()].map((s) => {
      const ref = linked.get(s.id);
      const removable = ref && pinned(ref) && refs.filter((b) => b.sourceId === s.id).length === 1;
      return { s, ref, locked: !!ref && !removable };
    });
    const src = existing || paper;
    return { target, src, ref: linked.get(src.id), choices };
  }
  function save(graph, draft, vote, note, role, checked) {
    const { target, src, ref, choices } = draft;
    const onEdge = !!target.from;
    if (
      !(onEdge ? graph.edges : graph.nodes).some((t) => t.id === target.id) ||
      !Object.hasOwn(S.stances, vote) ||
      (!onEdge && !Object.hasOwn(S.materialRoles, role))
    )
      throw Error('对象或判断已变化，请重新打开论文。');
    const key = onEdge ? 'bindings' : 'nodeMaterials';
    function attach(s, existing, direction, reason, pointer) {
      const source = graph.sources.find((item) => item.id === s.id);
      if (!source || source.docId !== src.docId) throw Error('论文来源已变化，请重新打开。');
      let link;
      if (onEdge) {
        const obsId = existing?.obsId || source.observations?.[0]?.id;
        S.attach(graph, target.id, source.id, obsId, direction, reason, existing?.id);
        link = S.bound(graph, target.id, source.id, obsId);
      } else {
        const id = S.linkMaterial(
          graph,
          target.id,
          'src/' + source.id,
          pointer ? 'example' : role,
          reason,
          existing?.id
        );
        link = graph.nodeMaterials.find((b) => b.id === id);
        link.stance = direction;
        link.nodeBasis = S.boardEvidence.nodeBasis(target);
        if (direction !== 'pending' && link.needsReview) link.needsReview = false;
      }
      if (pointer) link.evidenceTags = ['关键证据'];
    }
    attach(src, ref, vote, note, false);
    for (const { s, ref: prior, locked } of choices) {
      if (locked) continue;
      if (checked.has(s.id)) {
        if (!prior) attach(s, null, 'pending', '', true);
      } else if (prior) {
        graph[key] = graph[key].filter((b) => b.id !== prior.id || !pinned(b));
      }
    }
  }
  function formBody(draft, doc, failed) {
    const { target, ref, choices } = draft;
    const onEdge = !!target.from;
    const question = onEdge ? S.edgeLabel(target) : target.existenceClaim || target.label;
    const current =
      ref &&
      !ref.needsReview &&
      (onEdge || !ref.nodeBasis || ref.nodeBasis === S.boardEvidence.nodeBasis(target));
    const kind = onEdge ? '关系' : '存在性';
    const count = choices.filter((c) => c.ref).length;
    const rows = choices
      .map(
        ({ s, ref, locked }) =>
          '<label><input name="pin" type="checkbox" value="' +
          E(s.id) +
          '"' +
          (ref ? ' checked' : '') +
          (locked ? ' disabled' : '') +
          '><span><strong>' +
          (s.kind === 'block' ? '证据块' : 'Panel') +
          ' · ' +
          E(s.locator || s.figureId) +
          '</strong> ' +
          E(s.title === s.locator ? '' : s.title) +
          (locked ? '（独立判断已保留）' : '') +
          '</span></label>'
      )
      .join('');
    return (
      '<form id="paper-citation-form">' +
      '<strong class="paper-citation-title">' +
      E(doc.title) +
      '</strong><p class="meta">' +
      E([doc.authors, doc.year, doc.journal, doc.pmid && 'PMID '+doc.pmid, doc.doi].filter(Boolean).join(' · ')) +
      '</p>' +
      '<label class="field"><span>' +
      kind +
      '判断 · ' +
      E(question) +
      '</span><select name="vote">' +
      selector(
        { pending: '? 待核查', support: '+ 支持', oppose: '− 反对' },
        current ? ref.stance : 'pending'
      ) +
      '</select></label>' +
      (onEdge
        ? ''
        : '<label class="field"><span>文献用途</span><select name="role">' +
          selector(S.materialRoles, ref?.role || 'background') +
          '</select></label><small>综述与定义保留为待核查时仅作导读。</small>') +
      '<label class="field"><span>判断依据</span><textarea name="note" rows="2" maxlength="4000" placeholder="这篇论文在什么条件下支持或反对？">' +
      E(ref?.note || '') +
      '</textarea></label>' +
      (rows
        ? '<details class="paper-pins"' +
          (count ? ' open' : '') +
          '><summary>关键证据（可选） · 已选 <span>' +
          count +
          '</span></summary><div>' +
          rows +
          '</div></details>'
        : '<p class="meta">' +
          (failed ? '本地材料未能读取，请返回重试。' : '这篇论文暂无可选证据块或 Panel。') +
          '可以只关联论文。</p>') +
      '<p class="field-error" role="alert"></p><div class="commit-row"><button data-cmd="close-dialog" type="button">取消</button><button class="primary">' +
      (ref ? '保存判断' : '关联论文') +
      '</button></div></form>'
    );
  }
  function fromIdentifier({dialog,graph,target,revision,lookup}) {
    dialog('按编号添加论文', `
      <form id="identifier-form">
        <div class="field"><label for="paper-identifier">PMID 或 DOI</label>
          <div class="lookup"><input id="paper-identifier" name="identifier" required autofocus maxlength="256"
            autocomplete="off" spellcheck="false" placeholder="也可以粘贴 PubMed 或 DOI 链接">
            <button type="button" data-lookup>查询题录</button></div>
        </div>
        <p class="meta">只填编号即可继续。查询时先查本地，资料不足时按联网设置向 Europe PMC 查询该编号。</p>
        <p class="meta" role="status"></p>
        <label class="field"><span>论文标题（可选）</span><input name="title" maxlength="2000"></label>
        <div class="field-pair">
          <label class="field"><span>作者</span><input name="authors" maxlength="4000"></label>
          <label class="field"><span>年份</span><input name="year" inputmode="numeric" maxlength="4" pattern="[0-9]{4}"></label>
        </div>
        <label class="field"><span>期刊</span><input name="journal" maxlength="500"></label>
        <label class="field"><span>摘要</span><textarea name="abstract" maxlength="30000" rows="3"></textarea></label>
        <p class="field-error" role="alert"></p>
        <div class="commit-row"><button type="button" data-cmd="close-dialog">取消</button>
          <button class="primary">下一步 · 证据判断</button></div>
      </form>`);
    const form=document.getElementById('identifier-form'), input=form.elements.identifier;
    const status=form.querySelector('[role=status]'), error=form.querySelector('[role=alert]');
    const fields=['title','authors','year','journal','abstract'];
    const query=form.querySelector('[data-lookup]'), next=form.querySelector('.primary');
    let controller, result;
    const modal=form.closest('dialog');
    modal.addEventListener('close',()=>controller?.abort(),{once:true});
    input.addEventListener('input',()=>{
      controller?.abort();
      query.disabled=next.disabled=false;
      if (result) for (const name of fields) {
        const field=form.elements[name];
        if (field.value===result.doc[name]) field.value='';
        field.readOnly=false;
      }
      result=null;
      status.textContent=error.textContent='';
    });
    async function run(online) {
      if (!input.reportValidity()) return;
      controller?.abort();
      controller=new AbortController();
      const {signal}=controller;
      const live=()=>!signal.aborted && form.isConnected && modal.open;
      next.disabled=query.disabled=true;
      error.textContent='';
      status.textContent=online?'正在查询题录…':'正在核对本地引用…';
      try {
        const data=(!online && result) || await lookup(input.value,online,signal);
        if (!live()) return;
        result=data;
        const {doc,items,failed,origin}=data;
        const frozen=data.existing && !doc.manualCitation;
        if (online) {
          for (const name of fields) {
            const field=form.elements[name];
            if (frozen || !field.value.trim()) field.value=doc[name] || '';
            field.readOnly=frozen;
          }
          status.textContent=[origin,doc.pmid && 'PMID '+doc.pmid,doc.doi,
            data.existing?'将复用已有引用':'请核对题录'].filter(Boolean).join(' · ');
          return;
        }
        if (!frozen) for (const name of fields) {
          const value=form.elements[name].value.trim();
          if (value) doc[name]=value;
        }
        doc.title ||= doc.pmid?'PMID '+doc.pmid:'DOI '+doc.doi;
        const paper={id:'paper:'+doc.id,docId:doc.id,kind:'paper',title:doc.title,
          locator:'整篇文献',summary:'',hints:[],sourceKind:'library',
          observations:[{id:'finding',condition:'',text:'',inference:''}]};
        present({dialog,graph,target,paper,items,doc,revision,failed,attachOnSave:true});
      } catch (err) {
        if (!live()) return;
        status.textContent='';
        error.textContent=err.message || '题录查询失败，请手动填写。';
      } finally {
        if (live()) next.disabled=query.disabled=false;
      }
    }
    query.onclick=()=>run(true);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      event.stopPropagation();
      void run(false);
    });
  }
  function present({ dialog, graph, target, paper, items, doc, revision, failed, attachOnSave }) {
    const draft = stage(graph, target, paper, items);
    dialog('论文证据', formBody(draft, doc, failed));
    const form = document.getElementById('paper-citation-form');
    drafts.set(form, { draft, revision, addition:attachOnSave && {doc,items:[paper,...items]} });
    form.addEventListener('change', () => {
      const count = form.querySelector('.paper-pins summary span');
      if (count) count.textContent = form.querySelectorAll('input[name=pin]:checked').length;
    });
  }
  function submit(form, revision, change, data) {
    const context = drafts.get(form);
    if (!context || revision !== context.revision) throw Error('课题已更新，请重新选择论文。');
    change('关联论文与关键证据', (graph) => {
      if (context.addition) {
        const {doc,items}=context.addition;
        const old=graph.documents.find(d=>d.id===doc.id);
        if (!old) graph.documents.push(doc);
        else if (old.manualCitation && doc.manualCitation) Object.assign(old,doc);
        for (const source of items) {
          if (!graph.sources.some(s=>s.id===source.id)) graph.sources.push(source);
        }
      }
      save(
        graph,
        context.draft,
        data.get('vote'),
        String(data.get('note') || '').trim(),
        data.get('role'),
        new Set(data.getAll('pin'))
      );
    }, !!context.addition);
  }
  S.paperCitation = { present, submit, stage, save, fromIdentifier };
})(window.MechanismStudio);
