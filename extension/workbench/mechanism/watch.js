(function (S) {
  'use strict';
  const E = S.esc,
    $ = (id) => document.getElementById(id);
  const btn = (cmd, label, value = '', cls = '') =>
    `<button type="button" class="${cls}" data-watch="${cmd}" data-value="${E(value)}">${E(label)}</button>`;
  const line = (k, v) => (v ? `<p><b>${E(k)}</b> ${E(v)}</p>` : '');
  const actions = ['研究中', '关注', '遇阻', '暂停', '归档'];
  const levels = ['待验证', '初步支持', '有较强支持', '存在争议', '受到反驳'];
  const options = (values, v) =>
    values.map((x) => `<option ${x === v ? 'selected' : ''}>${E(x)}</option>`).join('');
  const field = (id, label, v, rows = 2) =>
    `<label>${label}<textarea id="w-${id}" rows="${rows}" maxlength="4000">${E(v)}</textarea></label>`;
  // Match by question, but also check the original locator if an observation
  // changed endpoints. Keep the library's order when both indexes match.
  function localLookup(rows){
    const questions=new Map(),locators=new Map(),order=new Map();
    const question=c=>JSON.stringify([c.from.entityId,c.to.entityId,c.from.attribute,c.to.attribute]);
    const locator=r=>JSON.stringify([r.workspaceId,r.generation,r.resourceId]);
    function add(map,key,r){
      if(!map.has(key))map.set(key,[]);
      map.get(key).push(r);
    }
    for(const r of rows){
      order.set(r,order.size);
      if(r.claim?.from?.entityId&&r.claim?.to?.entityId)add(questions,question(r.claim),r);
      add(locators,locator(r),r);
    }
    return edge=>{
      const q=edge?.knowledgeClaim;
      if(!q?.from?.entityId||!q.to?.entityId)return [];
      const exact=questions.get(question(q))||[];
      if(!edge.knowledgeSources?.length)return exact;
      const matches=new Set(exact);
      for(const src of edge.knowledgeSources)for(const r of locators.get(locator(src))||[])matches.add(r);
      return [...matches].sort((a,b)=>order.get(a)-order.get(b));
    };
  }
  S.installWatch = function (o) {
    const W = parent.BrevessWatch,
      radar = parent.BrevessWatchRadar,
      agent = parent.BrevessWatchAgent;
    const pane = $('watch-panel'),
      open = $('watch-open'),
      replay = $('watch-replay');
    const info = () => o.record().research,
      edges = () => o.state().edges;
    const edge = (id) => edges().find((e) => e.id === id);
    const name = (id) => (edge(id) ? S.edgeName(o.state(), edge(id), false) : '关系已移除');
    const read = (id) => W.read(info().rows.find((x) => x.id === id)?.watch);
    const refs = (id) => S.boardEvidence.records(o.state(), edge(id));
    const val = (id) => $('w-' + id)?.value.trim() || '';
    let localRows=null,localError='';
    let previewTaskList = [],
      tasks = [],
      historical = false,
      active = '',
      marked = [],
      tab = '',
      current,
      analysis,
      origin,
      generation = 0,
      error = '',
      busy = false,
      dirty = false;
    function basis(id) {
      const e = edge(id),
        nodes = o.state().nodes;
      const ends = [e.from, e.to].map((n) => nodes.find((v) => v.id === n)?.label || '');
      return JSON.stringify([info().question, ...ends, S.edgeLabel(e), e.claim || '', ...(e.knowledgeClaim?[e.knowledgeClaim]:[])]);
    }
    const stale = (id) => !!read(id).basis && read(id).basis !== basis(id);
    const ranked = new Map(),
      modelDrafts = new Map();
    const hits = (id) => {
      const previous = ranked.get(id);
      if (previous?.tasks === tasks && previous.research === info() && previous.historical === historical)
        return previous.items;
      const items = stale(id) ? [] : W.candidates(read(id), tasks, info().project, historical);
      if (!historical && !stale(id) && localRows)
        items.push(...W.localCandidates(read(id),edge(id),localRows(edge(id)),parent.BrevessKnowledge));
      const sorted = items.length > 1 && !historical ? agent.rank(describe(id), items) : items;
      ranked.set(id, { tasks, research: info(), historical, items: sorted });
      return sorted;
    };
    const unread = (id) => hits(id).filter((x) => x.status === '待审查');
    const describe = (id) => {
      const e = edge(id),
        d = read(id).decision,
        node = (k) => o.state().nodes.find((n) => n.id === k)?.label;
      return {
        question: info().question,
        source: node(e.from),
        target: node(e.to),
        relation: [S.edgeLabel(e), e.claim].filter(Boolean).join(' · '),
        ...d,
        evidence: refs(id).map(({ doc, src, obs, ref }) => ({
          title: [doc?.title, src?.locator, src?.title].filter(Boolean).join(' · '),
          observation: obs?.text || src?.summary || '',
          url: (doc && S.documentLink(doc)) || '',
          limit: [ref.needsReview ? '待复核' : '', ref.stance, obs?.condition, ref.note, src?.method]
            .filter(Boolean)
            .join(' · ')
        }))
      };
    };
    function mark(view) {
      if (view) open.hidden = view !== 'board';
      replay.hidden = open.hidden || !info().rows.some((r) => W.read(r.watch).replay.length);
      replay.textContent = historical ? '退出回放' : '历史回放';
      const ids = new Set(
        info()
          .rows.filter((r) => unread(r.id).length)
          .map((r) => r.id)
      );
      open.textContent = (historical ? '回放' : '研究动态') + (ids.size ? ' · ' + ids.size : '');
      open.classList.toggle('pending', !!ids.size);
      const focus = new Set(marked.flatMap((id) => [edge(id)?.from, edge(id)?.to]));
      for (const el of document.querySelectorAll('#board-svg [data-edge],#board-svg .node')) {
        const id = el.dataset.edge;
        el.classList.toggle('watch-new', ids.has(id));
        el.classList.toggle('watch-preview', marked.includes(id));
        el.classList.toggle(
          'watch-dim',
          !!marked.length && !marked.includes(id) && !focus.has(el.dataset.node)
        );
      }
    }
    function close() {
      pane.hidden = true;
      pane.replaceChildren();
      active = '';
      marked = [];
      tab = '';
      current = null;
      mark();
    }
    async function refresh() {
      if(document.hidden){dirty=true;return;}
      const epoch = ++generation;
      try {
        const result=await radar.list();
        if (epoch !== generation) return;
        ranked.clear();
        tasks = result;
        error = '';
      } catch (e) {
        if (epoch !== generation) return;
        error = e.message;
        tasks = [];
      }
      mark();
      if (tab === 'feed') feed();
    }
    function frame(title, html) {
      pane.hidden = false;
      pane.innerHTML = `<header><strong>${E(title)}</strong>${btn('fit', '整图')}${btn('close', '关闭')}</header>
        <div class="watch-scroll"><div role="status"></div>${html}</div>`;
      mark();
    }
    const modes = { edit: '判断', track: '追踪', review: '动态', impact: '影响', history: '历史' };
    function detail(mode, html) {
      tab = mode;
      frame(
        modes[mode] + ' · ' + S.edgeLabel(edge(active)),
        (stale(active) ? '<p role="alert">命题或端点已改变。暂不匹配旧追踪，请核对判断并保存。</p>' : '') +
          '<small>' +
          E(name(active)) +
          '</small><nav>' +
          Object.entries(modes)
            .map(([k, v]) => btn(k, v, '', k === mode ? 'on' : ''))
            .join('') +
          '</nav>' +
          html
      );
    }
    function feed(filter = '全部') {
      tab = 'feed';
      active = '';
      marked = [];
      current = null;
      const rows = edges()
        .filter((e) => info().rows.some((r) => r.id === e.id))
        .map((e) => {
          const w = read(e.id),
            pending = unread(e.id),
            h = hits(e.id);
          const issue =
            stale(e.id) ||
            w.tracks.some(
              (t) => t.project !== info().project || (W.lookup(t, tasks, info().project) && !t.paused)
            );
          return { e, w, pending, h, issue };
        })
        .filter(({ w, h, pending }) =>
          historical
            ? h.length
            : filter === '全部' ||
              (filter === '待审查'
                ? pending.length
                : filter === '遇阻'
                  ? w.decision.blocker || ['遇阻', '暂停'].includes(w.decision.action)
                  : w.decision.action === filter)
        )
        .sort((a, b) => Number(!!b.pending.length) - Number(!!a.pending.length));
      const display = ({ e, w, pending, h, issue }) => {
        const item = pending[0] || h[0],
          d = w.decision;
        const a = item && (item.analysis || item.example?.analysis || agent.analyze(describe(e.id), item.hit));
        return `<button class="watch-row" data-watch="focus" data-value="${E(e.id)}">
          <small>${E(d.action)} · ${E(d.confidence)}${issue ? ' · 检查追踪' : ''}${pending.length ? ' · ' + pending.length + ' 条待审查' : ''}</small>
          <strong>${E(a?.headline || S.edgeLabel(e) || name(e.id))}</strong>
          ${E(name(e.id))}${line('此前', d.blocker || d.note)}
          ${item ? line(item.local?'本机解图':item.example ? '回放' : item.hit.isBaseline ? '基线' : '雷达', item.hit.title) : ''}</button>`;
      };
      const p = info(),
        isMain = p.main === p.id;
      o.fit(410);
      frame(
        historical ? '历史回放 · 离线' : '研究动态',
        `<h3>${E(p.question)}</h3>` +
          (historical
            ? '<p>按发表时间回看旧质疑。图中保留现有全部材料。回放解读随课题提供，非实时发现或本次模型输出。</p>' +
              btn('replay', '退出回放')
            : '<nav>' +
              ['全部', '关注', '遇阻', '待审查']
                .map((s) => btn('feed', s, s, s === filter ? 'on' : ''))
                .join('') +
              '</nav>' +
              line('雷达', error)+line('本地解图',localError)) +
          (rows.length
            ? rows.slice(0, 4).map(display).join('') +
              (rows.length > 4
                ? `<details><summary>其余 ${rows.length - 4} 条关系</summary>${rows.slice(4).map(display).join('')}</details>`
                : '')
            : '<p>点图中连线，选择「判断与追踪」记下质疑。</p>') +
          (historical
            ? ''
            : `<hr>${btn('main', isMain ? '取消课题主图' : '设为课题主图')}${p.mainName && !isMain ? btn('merge', '复制到主图') : ''}
        <small>${p.mainName ? '主图 · ' + E(p.mainName) : '设置后切回课题时直达这张图。'}</small>`) +
          travel()
      );
    }
    function travel() {
      return (
        '<div class="watch-actions">' +
        (o.record().canUndo ? btn('undo', '撤销上次编辑') : '') +
        (o.record().canRedo ? btn('redo', '重做') : '') +
        '</div>'
      );
    }
    function edit() {
      const d = read(active).decision;
      detail(
        'edit',
        field('note', '我的判断或质疑', d.note, 3) +
          btn('extract', '从这句话整理 · 本地') +
          `<div class="watch-pair"><label>课题行动<select id="w-action">${options(actions, d.action)}</select></label>
        <label>证据状态<select id="w-confidence">${options(levels, d.confidence)}</select></label></div>` +
          field('blocker', '障碍或暂停原因', d.blocker) +
          field('resume', '什么发现值得重新关注', d.resume) +
          `<details ${d.alternative || d.prediction ? 'open' : ''}><summary>竞争解释与预测</summary>${field('alternative', '另一种解释', d.alternative)}${field('prediction', '能区分它们的结果', d.prediction)}</details>
        <details><summary>明确依赖的前提 · ${d.dependencies.length}</summary>` +
          edges()
            .filter((e) => e.id !== active)
            .map(
              (e) =>
                `<label><input type="checkbox" name="premise" value="${E(e.id)}" ${d.dependencies.includes(e.id) ? 'checked' : ''}>${E(name(e.id))}</label>`
            )
            .join('') +
          '</details>' +
          btn('save', '确认保存', '', 'on') +
          btn('card', '核对原始材料') +
          '<hr><label>查本机已读文献、素材与笔记<input id="w-query" type="search" placeholder="题名、DOI 或摘录关键词"></label>' +
          btn('find', '本机搜索') +
          btn('pick', '选取证据') +
          '<div id="w-results"></div>'
      );
      const draft = drafts.get(active);
      if (draft?.revision === o.record().revision) for (const [key, v] of draft.values) $(key).value = v;
    }
    function track() {
      previewTaskList = tasks;
      const w = read(active);
      detail(
        'track',
        line('雷达读取失败', error) +
          w.tracks
            .map((t, i) => {
              const task = tasks.find((x) => x.id === t.id),
                why = W.lookup(t, tasks, info().project);
              return (
                '<article>' +
                line(t.name, why || '已关联') +
                line('范围', why ? t.scope : task.scope) +
                (!why
                  ? line(
                      '上次成功',
                      task.lastSuccessAt ? new Date(task.lastSuccessAt).toLocaleString() : '还未扫描'
                    ) +
                    line('错误', task.error) +
                    btn('scan', '联网扫描一次', i, 'on') +
                    btn('pause', '暂停回流', i)
                  : why === '已暂停'
                    ? btn('pause', '恢复回流', i)
                    : '') +
                btn('stop', '停止关联', i) +
                '</article>'
              );
            })
            .join('') +
          `<small>暂停或停止只作用于本关系。定时扫描由独立雷达管理，其他关联继续有效。</small>
        <hr><label>复用本机追踪<select id="w-task"><option value="">请选择</option>${tasks.map((t, i) => `<option value="${i}">${E(t.name)}</option>`).join('')}</select></label>
        <p id="w-scope"></p>${btn('link', '确认关联')}
        <hr><label>新追踪 · Europe PMC<textarea rows="3" id="w-new" maxlength="1200" placeholder="输入英文检索式，避免个人信息">${E([describe(active).source, describe(active).target].join(' AND '))}</textarea></label>
        <label>首次收录回溯天数<input type="number" id="w-days" min="1" max="36500" value="365"></label>
        <p>仅手动。扫描时向所选数据库发送检索式与范围，遵循本机联网设置。不会自动调用模型。</p>${btn('create', '本机创建并关联')}`
      );
      $('w-task').onchange = () => {
        $('w-scope').textContent = previewTaskList[val('task')]?.scope || '';
      };
    }
    function review(index, model) {
      const all = hits(active);
      if (!all.length)
        return detail(
          'review',
          '<p>暂无可用命中。关联雷达后，可在这里审查实际命中。</p>' +
            btn('track', '查看追踪') +
            btn('history', '旧判断')
        );
      current = all[index ?? all.findIndex((x) => x.status === '待审查')] || all[0];
      const { hit, task, example, status } = current,
        d = read(active).decision;
      const modelKey = JSON.stringify([active, current.key]);
      if (model) modelDrafts.set(modelKey, model);
      else model = modelDrafts.get(modelKey);
      analysis = current.analysis || model || example?.analysis || agent.analyze(describe(active), hit);
      origin = current.local ? '本机解图 · 逐项比较' : model
        ? 'Agent 模型 · 待核对'
        : example
          ? '历史回放 · ' + (example.origin || '课题内预置解读')
          : '本地规则 · 题名摘要线索';
      const a = analysis,
        link = /^https:\/\//i.test(hit.url)
          ? `<a target="_blank" rel="noopener noreferrer" href="${E(hit.url)}">原文入口 ↗</a>`
          : '';
      const plates = refs(active)
        .map(({ src, doc }, i) =>
          hit.doi && doc?.doi?.toLowerCase() === hit.doi.toLowerCase()
            ? btn('plate', src?.locator || src?.title || '材料', i)
            : ''
        )
        .join('');
      detail(
        'review',
        `<select aria-label="切换线索" id="w-hit">${all.map((r, i) => `<option value="${i}" ${current === r ? 'selected' : ''}>${E(r.status)} · ${E(r.hit.date || '')} ${E(r.hit.title)}</option>`).join('')}</select>
        ${plates ? '<div class="watch-plates">原线材料 ' + plates + '</div>' : ''}
        <article class="suggest"><small>${E(origin)} · ${E(a.kind)} · ${E(status)}</small>
        <h3>${E(a.headline)}</h3>` +
          (example
            ? line('回看', example.cutoff + ' 之后 · ' + example.question)
            : line(current.local?'本地命中':hit.isBaseline ? '基线收录' : '雷达命中', task.name)) +
          line('原判断', d.note) +
          line('此前', d.blocker || '未留障碍') +
          line('重看条件', d.resume) +
          line('新线索', a.finding) +
          line('正文复核', example?.correction) +
          line('进展', a.progress) +
          line('尚缺', a.gap) +
          line('竞争解释', a.alternative) +
          line('区分预测', a.prediction) +
          '</article>' +
          line(hit.date, hit.title) +
          `<small>${hit.preprint ? '预印本 · ' : ''}${E(hit.doi)} ${link}</small>${plates ? '' : '<small>本线未关联该 DOI 的原图，请核对原文。</small>'}
        <details><summary>核对输入与既有材料</summary>${line('题名摘要', hit.abstract || '无摘要')}${line('判断', d.note)}${describe(
          active
        )
          .evidence.map((x) => line(x.title, [x.observation, x.limit].filter(Boolean).join(' · ')))
          .join('')}${btn('card', '打开原线证据')}</details>` +
          (historical || current.local
            ? ''
            : '<details><summary>交给 Agent 复核</summary><p>仅此次发送问题、关系、判断、障碍、重启条件、前 6 条证据摘要与本条题名摘要到工作台所选 Agent（未选择时为 Codex 默认模型）。可能产生费用。</p>' +
              btn('model', '确认调用一次') +
              '</details>') +
          btn('impact', '预览排除影响') +
          (['已采纳', '已驳回'].includes(status)
            ? btn('history', '查看历史或恢复审查')
            : btn('adopt', '修改与采纳', '', 'on') + btn('later', '稍后看') + btn('reject', '驳回')) +
          travel()
      );
      $('w-hit').onchange = () => {
        const choice = all[Number(val('hit'))];
        const i = hits(active).findIndex((x) => x.key === choice.key && x.task?.id === choice.task?.id);
        if (i < 0) {
          o.toast('原记录已更新，请重新选择。');
          return feed();
        }
        review(i);
      };
    }
    const fields = {
      note: '追加到我的判断',
      alternative: '竞争解释',
      prediction: '区分预测',
      resume: '重看条件'
    };
    function adopt() {
      const a = analysis;
      detail(
        'adopt',
        '<h3>只写入勾选项</h3><p>不改变证据等级，不增删图中关系。请核对后编辑。</p>' +
          Object.entries(fields)
            .map(
              ([k, label]) =>
                `<label><input type="checkbox" name="part" value="${k}" ${k === 'note' ? 'checked' : ''}>${label}${k === 'note' ? '' : '（替换）'}</label>` +
                field(
                  k,
                  '',
                  { note: a.progress, alternative: a.alternative, prediction: a.prediction, resume: a.gap }[
                    k
                  ],
                  3
                )
            )
            .join('') +
          btn('accept', '确认采纳', '', 'on') +
          btn('review', '返回')
      );
    }
    function history() {
      const w = read(active);
      detail(
        'history',
        travel() +
          w.history
            .map((entry, i) => {
              const d = entry.decision || {};
              return (
                '<article><small>' +
                E(entry.at) +
                '</small><strong>' +
                E(entry.type) +
                '</strong>' +
                line('原关系', entry.relation) +
                line('来源', entry.origin) +
                line('版本', String(entry.version || '').slice(0, 12)) +
                line('线索', entry.title) +
                line('出处', entry.doi) +
                line('发表', entry.date) +
                line('雷达', entry.task) +
                line('收录', entry.retrieved ? new Date(entry.retrieved).toLocaleString() : '') +
                line(
                  '采纳项',
                  Array.isArray(entry.parts) ? entry.parts.map((k) => fields[k]).join('、') : ''
                ) +
                line('当时的判断', d.note) +
                line('行动', d.action) +
                line('证据', d.confidence) +
                line('障碍', d.blocker) +
                line('重看条件', d.resume) +
                line('解释', d.alternative) +
                line('预测', d.prediction) +
                line('建议', entry.analysis?.progress) +
                line('未解决', entry.analysis?.gap) +
                (entry.decision ? btn('restore', '恢复此判断', i) : '') +
                (entry.key ? btn('again', '重新审查', i) : '') +
                '</article>'
              );
            })
            .reverse()
            .join('') +
          (!w.history.length ? '<p>还没有决策记录。</p>' : '')
      );
    }
    function group(doc) {
      return doc && (doc.doi?.toLowerCase() || doc.pmid || doc.title?.trim().toLowerCase() || doc.id);
    }
    function impact(index) {
      const records = refs(active),
        excluded = records[index];
      const rows = edges().map((e) => ({
        id: e.id,
        dependencies: read(e.id).decision.dependencies,
        refs: refs(e.id).map(({ ref, src, obs, doc }) => ({
          group: group(doc),
          support:
            !!src &&
            obs !== null &&
            ref.stance === 'support' &&
            !ref.needsReview &&
            !ref.evidenceTags?.some((t) => /限定|待核|待复核|需复核/.test(t))
        }))
      }));
      const results = W.impact(rows, active, group(excluded?.doc));
      o.fit(410);
      marked = results.map((r) => r.id);
      detail(
        'impact',
        `<label>暂时排除<select id="w-exclude"><option value="">本关系作为前提</option>${records.map(({ src, doc }, i) => `<option value="${i}" ${excluded === records[i] ? 'selected' : ''}>${E(S.boardEvidence.shortName(doc))} · ${E(src?.locator || src?.title)} 所属文献</option>`).join('')}</select></label>
      <p>虚线只标出共享被排除文献或明确依赖前提的关系。其余连线不作推断。按整篇保守排除，同组 Panel 不重复算。其他来源仍需核对实验独立性。</p>` +
          results
            .map(
              (r) =>
                '<article><strong>' +
                E(name(r.id)) +
                '</strong>' +
                line('其他支持材料', r.remaining.join('、') || '未找到已标支持的其他来源') +
                btn('related', '看证据', r.id) +
                '</article>'
            )
            .join('') +
          btn('edit', '编辑前提') +
          btn('review', '回到动态')
      );
      $('w-exclude').onchange = () => impact(val('exclude'));
    }
    async function persist(id, type, change, extra) {
      if (stale(id) && type !== '保存研究判断') throw Error('请核对变化后的命题，在判断中重新确认。');
      const next = W.record(
        read(id),
        type,
        { ...change, basis: basis(id) },
        { ...extra, relation: name(id) }
      );
      await o.save(type, id, next);
      if (edge(id)) {
        active = id;
        marked = [id];
      }
    }
    async function confirmHit(id) {
      if (!current) throw Error('请重选该命中。');
      const key = current.key,
        rev = o.record().revision;
      if (!historical) {
        await refresh();
        if(current.local)await window.BrevessKnowledgeMerge.verifyLocal();
      }
      o.host.guard(rev);
      if (
        !hits(id).some(
          (x) => x.key === key && x.task?.id === current.task?.id && x.task?.version === current.task?.version
        )
      )
        throw Error('来源、任务或版本已变化，请重新打开动态。');
    }
    async function act(cmd, v) {
      if (cmd === 'close' || cmd === 'fit') {
        close();
        o.fit();
        return;
      }
      if (!o.ready()) throw Error('请先保存当前画布编辑。');
      const id = active,
        w = read(id),
        rev = o.record().revision;
      if (cmd === 'replay') {
        historical = !historical;
        return feed();
      }
      if (cmd === 'feed') return feed(v || '全部');
      if (cmd === 'main' || cmd === 'merge') {
        if (
          cmd === 'merge' &&
          !confirm(
            '复制 ' +
              edges().length +
              ' 条关系及节点、材料和当前判断到「' +
              info().mainName +
              '」右侧？保留原图与历史，不合并同名节点，不复制追踪。'
          )
        )
          return;
        await o.save(cmd === 'merge' ? '合入主图' : '主图');
        return feed();
      }
      if (cmd === 'focus' || cmd === 'note') {
        if (!edge(v)) throw Error('关系已移除。');
        o.focus(v);
        current = null;
        active = v;
        marked = [v];
        return cmd === 'note' || !hits(v).length ? edit() : review();
      }
      if (cmd === 'undo' || cmd === 'redo') {
        await o.travel(cmd === 'redo');
        return feed();
      }
      if (!edge(id)) return close();
      marked = [id];
      if (tab === 'impact' && cmd !== 'impact' && cmd !== 'related') o.focus(id);
      if (cmd === 'edit') return edit();
      if (cmd === 'history') return history();
      if (cmd === 'impact') return impact();
      if (cmd === 'track') {
        historical = false;
        current = null;
        await refresh();
        o.host.guard(rev);
        return track();
      }
      if (cmd === 'review') {
        const i = hits(id).findIndex((x) => x.key === current?.key);
        return review(i >= 0 ? i : undefined);
      }
      if (cmd === 'adopt') return adopt();
      if (cmd === 'model') {
        if (current?.local) throw Error('本地解图仅在本机核对');
        await confirmHit(id);
        const choice = current;
        const result = await agent.model(describe(id), choice.hit);
        if (current !== choice || active !== id) throw Error('目标已变，请重新选择。');
        o.host.guard(rev);
        await confirmHit(id);
        return review(
          hits(id).findIndex((x) => x.key === current.key),
          result
        );
      }
      if (cmd === 'card' || cmd === 'related' || cmd === 'plate') {
        const ref = cmd === 'plate' ? refs(id)[v]?.ref : null;
        close();
        return o.card(cmd === 'related' ? v : id, ref);
      }
      if (cmd === 'find' || cmd === 'pick') {
        const q = val('query');
        if (cmd === 'pick') {
          close();
          return o.pick(id, q);
        }
        if (!q) throw Error('请输入关键词。');
        const [papers, notes] = await Promise.allSettled([
          o.host.search({ query: q, refresh: true }),
          o.host.localNotes(rev, q)
        ]);
        o.host.guard(rev);
        const local = o
          .state()
          .sources.filter((s) =>
            JSON.stringify([s.title, s.summary, s.observations]).toLowerCase().includes(q.toLowerCase())
          )
          .slice(0, 10);
        $('w-results').innerHTML =
          (papers.value?.items.map((p) => line('文献', p.doc.title)).join('') ||
            line('文献', papers.reason?.message || '无匹配')) +
          local.map((s) => line('图内材料', s.title || s.summary)).join('') +
          (notes.value?.map((n) => line(n.label || n.scope, n.text)).join('') ||
            line('阅读记录', notes.reason?.message || '无匹配'));
        return;
      }
      if (cmd === 'extract') {
        const d = agent.extract(val('note'));
        for (const k of ['action', 'blocker', 'resume']) if (d[k]) $('w-' + k).value = d[k];
        return o.toast('已在下方整理，请核对后保存。');
      }
      if (cmd === 'save') {
        const decision = Object.fromEntries(
          Object.keys(w.decision)
            .filter((x) => x !== 'dependencies')
            .map((k) => [k, val(k)])
        );
        decision.dependencies = [...pane.querySelectorAll('[name=premise]:checked')].map((x) => x.value);
        await persist(id, '保存研究判断', { decision });
        o.toast('已保存到这条关系。');
        return edit();
      }
      if (stale(id) && ['scan', 'link', 'create'].includes(cmd)) throw Error('请先重新确认判断。');
      if (cmd === 'link' || cmd === 'create') {
        let t = previewTaskList[val('task')];
        if (cmd === 'create') {
          if (!val('new')) throw Error('请输入检索式。');
          t = await radar.create(val('new'), val('new'), Number(val('days')));
        }
        if (!t) throw Error('请先选择要复用的追踪。');
        const { id: tid, name, version, query, scope } = t;
        await refresh();
        o.host.guard(rev);
        const entry = { id: tid, name, version, query, scope, project: info().project };
        if (W.lookup(entry, tasks, info().project)) throw Error('任务已改变，请重选。');
        if (t.scope !== tasks.find((x) => x.id === tid)?.scope) throw Error('授权范围已变，请重新选择追踪。');
        const tracks = w.tracks.filter((r) => r.id !== tid).concat(entry);
        await persist(id, '关联雷达', { tracks }, { title: scope });
        return track();
      }
      if (['pause', 'stop', 'scan'].includes(cmd)) {
        const t = w.tracks[v];
        if (cmd === 'scan') {
          await refresh();
          o.host.guard(rev);
          if (W.lookup(t, tasks, info().project)) throw Error('任务已变，请重新检查。');
          if (!confirm('只扫描一次，发送下列范围到数据库。\n' + tasks.find((r) => r.id === t.id)?.scope))
            return;
          try {
            await radar.scan(t.id, t.version);
          } finally {
            await refresh();
            o.host.guard(rev);
            track();
          }
          return hits(id).length ? review() : o.toast('扫描完成，暂无命中。');
        }
        const tracks = w.tracks.slice();
        if (cmd === 'stop') tracks.splice(v, 1);
        else tracks[v] = { ...t, paused: !t.paused };
        await persist(
          id,
          cmd === 'stop' ? '停止关联' : t.paused ? '恢复回流' : '暂停回流',
          { tracks },
          { title: t.scope }
        );
        return track();
      }
      if (cmd === 'restore' || cmd === 'again') {
        const h = w.history[v];
        if (cmd === 'restore') {
          if (!confirm('用这次记录恢复当前判断、状态、解释和预测？保留现有追踪与历史。')) return;
          await persist(id, '恢复旧判断', { decision: W.read(h).decision });
          return edit();
        }
        if (!hits(id).some((x) => x.key === h.key))
          throw Error('当前模式中未找到原版本，请检查回放模式及雷达任务。');
        await persist(id, '恢复审查', {}, { key: h.key, status: '待审查', title: h.title });
        return review(hits(id).findIndex((x) => x.key === h.key));
      }
      if (['later', 'reject', 'accept'].includes(cmd)) {
        const decision = { ...w.decision },
          parts = [...pane.querySelectorAll('[name=part]:checked')].map((el) => el.value);
        if (cmd === 'accept') {
          if (!parts.length) throw Error('请选择要写入的部分。');
          for (const k of parts)
            decision[k] = k === 'note' ? [decision.note, val(k)].filter(Boolean).join('\n') : val(k);
          if (decision.note.length > 4000) throw Error('合并后的判断超过 4000 字，请精简。');
        }
        const status = { later: '稍后看', reject: '已驳回', accept: '已采纳' }[cmd];
        await confirmHit(id);
        await persist(
          id,
          status,
          { decision },
          {
            status,
            origin,
            parts,
            key: current.key,
            title: current.hit.title,
            doi: current.hit.doi || '',
            date: current.hit.date || '',
            task: current.task?.name || '',
            retrieved: current.hit.firstSeenAt || null,
            version: String(current.hit.version || current.hit.date || ''),
            analysis
          }
        );
        current = null;
        return history();
      }
    }
    async function run(cmd, v) {
      if (busy) return;
      busy = true;
      pane.inert = true;
      pane.setAttribute('aria-busy', 'true');
      try {
        await act(cmd, v);
      } catch (e) {
        const msg = (cmd === 'model' ? '模型不可用，保留原分析，可重试。' : '') + e.message;
        o.toast(msg);
        const status = pane.querySelector('[role=status]');
        if (status) {
          status.textContent = msg;
          status.scrollIntoView({ block: 'nearest' });
        }
      } finally {
        busy = false;
        pane.inert = false;
        pane.removeAttribute('aria-busy');
        if (dirty) {
          dirty = false;
          refresh();
        }
      }
    }
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-watch]');
      if (b) run(b.dataset.watch, b.dataset.value);
    });
    // Keep an unsubmitted sentence when the user checks the canvas or a source.
    const drafts = new Map();
    pane.addEventListener('input', (e) => {
      if (tab !== 'edit' || !active || e.target.id === 'w-query') return;
      drafts.set(active, {
        revision: o.record().revision,
        values: [...pane.querySelectorAll('[id^=w-]:is(textarea,select)')].map((el) => [el.id, el.value])
      });
    });
    pane.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape' && !busy) {
        close();
        o.fit();
      }
    });
    $('stage').addEventListener(
      'pointerdown',
      () => {
        if (!busy && !pane.hidden) close();
      },
      true
    );
    open.onclick = () => run('feed');
    replay.onclick = () => run('replay');
    S.watchButton = (id) => {
      const d = read(id).decision;
      return btn(
        'note',
        info().rows.some((x) => x.id === id)
          ? d.action + ' · ' + d.confidence + '   判断与追踪'
          : '判断与追踪',
        id,
        'watch-link'
      );
    };
    const stop=window.BrevessKnowledgeMerge?.subscribeLocal(snapshot=>{
      localRows=snapshot?localLookup(snapshot.index.available.values()):null;
      localError=snapshot?.errors.join(' · ')||'';
      ranked.clear();
      if(!snapshot||document.hidden)return;
      if(busy){dirty=true;return;}
      mark();
      if(tab==='feed')feed();
    });
    document.addEventListener('visibilitychange',()=>{
      if(!document.hidden&&dirty&&!busy){dirty=false;refresh();}
    });
    const unsubscribe = radar?.subscribe(() => {
      if (busy) dirty = true;
      else refresh();
    });
    window.addEventListener('pagehide', event => {
      if(!event.persisted){stop?.();unsubscribe?.();}
    });
    refresh();
    return {
      mark,
      reset() {
        ranked.clear();
        modelDrafts.clear();
        drafts.clear();
        close();
      }
    };
  };
})(window.MechanismStudio);
