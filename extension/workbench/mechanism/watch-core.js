// Decisions are part of a project. Suggestions are a projection, never a write queue.
(function (root) {
  'use strict';
  const list = (a) => (Array.isArray(a) ? a.filter((x) => x && typeof x === 'object') : []);
  const norm = (v) =>
    String(v ?? '')
      .trim()
      .toLowerCase();
  function read(raw) {
    const value = raw?.decision;
    const decision = {
      action: '关注',
      confidence: '待验证',
      note: '',
      blocker: '',
      resume: '',
      alternative: '',
      prediction: '',
      dependencies: []
    };
    for (const k in decision)
      if (k !== 'dependencies' && typeof value?.[k] === 'string') decision[k] = value[k];
    if (Array.isArray(value?.dependencies))
      decision.dependencies = value.dependencies.filter((id) => typeof id === 'string');
    return {
      decision,
      basis: typeof raw?.basis === 'string' ? raw.basis : '',
      history: list(raw?.history),
      tracks: list(raw?.tracks),
      replay: list(raw?.replay).filter((x) => x.hit?.title && x.analysis)
    };
  }
  function record(raw, type, change, details = {}) {
    const before = read(raw),
      next = { ...before, ...change };
    next.history = [
      ...before.history,
      { at: new Date().toISOString(), type, ...details, decision: next.decision }
    ];
    return next;
  }
  function lookup(track, tasks, project) {
    if (track.project !== project) return '副本需重新关联';
    const t = tasks.find((x) => x.id === track.id);
    if (!t) return '任务已移除或不可用';
    if (t.version !== track.version || t.query !== track.query) return '范围已变，请重新关联';
    return track.paused ? '已暂停' : '';
  }
  function candidates(raw, tasks, project, replay) {
    const w = read(raw),
      found = new Map(),
      history = new Map();
    for (const item of w.history) if (item.key) history.set(item.key, item);
    function add(hit, task, example) {
      const identity = norm(hit.doi) || norm(hit.pmid) || norm(hit.title) || hit.id;
      const key = JSON.stringify([example ? 'replay' : 'radar', identity, hit.version || hit.date]);
      const prev = history.get(key);
      const item = { key, hit, task, example, status: prev?.status || '待审查' };
      const existing = found.get(identity);
      if (!existing || Number(existing.hit.firstSeenAt || 0) < Number(hit.firstSeenAt || 0))
        found.set(identity, item);
    }
    if (replay) for (const row of w.replay) add(row.hit, null, row);
    else
      for (const tr of w.tracks) {
        if (lookup(tr, tasks, project)) continue;
        const task = tasks.find((t) => t.id === tr.id);
        for (const hit of task.hits) add(hit, task);
      }
    if (replay) return [...found.values()];
    return [...found.values()].sort(
      (a, b) =>
        Number(!!a.hit.isBaseline) - Number(!!b.hit.isBaseline) ||
        String(b.hit.date || '').localeCompare(String(a.hit.date || ''))
    );
  }
  // Exclude the entire paper, not individual sister panels. Never infer
  // experimental independence from two identifiers or paths in the drawing.
  function impact(rows, id, exclude) {
    const affected = new Set([id]);
    const excluded = exclude ? [exclude] : rows.find((r) => r.id === id)?.refs.map((x) => x.group) || [];
    for (const row of rows) if (exclude && row.refs.some((r) => r.group === exclude)) affected.add(row.id);
    let changed = true;
    while (changed) {
      changed = false;
      for (const row of rows)
        if (!affected.has(row.id) && row.dependencies.some((d) => affected.has(d))) {
          affected.add(row.id);
          changed = true;
        }
    }
    return rows
      .filter((r) => affected.has(r.id))
      .map((row) => ({
        id: row.id,
        remaining: [
          ...new Set(
            row.refs.filter((x) => x.support && x.group && !excluded.includes(x.group)).map((x) => x.group)
          )
        ]
      }));
  }
  function merge(p, sourceId, model) {
    const source = p.hypotheses.find((h) => h.id === sourceId),
      main = p.hypotheses.find((h) => h.id === p.mainHypothesisId);
    if (!source || !main || source === main || !source.nodes.length)
      throw Error('请先选择另一张有节点的图作为主图。');
    const left = Math.min(...source.nodes.map((n) => n.x || 0));
    const right = Math.max(0, ...main.nodes.map((n) => (n.x || 0) + (n.w || n.width || 146)));
    const copy = model.duplicateGraph(source.nodes, source.edges, { x: right + 240 - left, y: 0 });
    const ids = new Map();
    for (const field of ['nodes', 'edges']) source[field].forEach((v, i) => ids.set(v.id, copy[field][i].id));
    for (const [i, e] of copy.edges.entries()) {
      delete e.routing;
      for (const b of e.bindings || []) if (b.id) b.id = model.uid('binding');
      const w = source.edges[i].watch;
      if (!w) continue;
      const { decision } = read(w);
      decision.dependencies = decision.dependencies.map((id) => ids.get(id)).filter(Boolean);
      e.watch = record(null, '从独立假说复制', { decision }, { origin: source.name });
    }
    main.nodes.push(...copy.nodes);
    main.edges.push(...copy.edges);
    p.materialLinks ??= [];
    for (const l of p.materialLinks.slice())
      if (l.hypothesisId === sourceId && ids.has(l.targetId))
        p.materialLinks.push({
          ...structuredClone(l),
          id: model.uid('material-link'),
          hypothesisId: main.id,
          targetId: ids.get(l.targetId)
        });
    main.revision = (main.revision || 0) + 1;
  }
  // Match a local publication to an explicit question, never to the labels
  // on a route. A revision of a bound source still matters after remapping.
  function localCandidates(raw, edge, rows, matcher) {
    const w=read(raw), q=edge?.knowledgeClaim;
    if (!q?.from?.entityId || !q.to?.entityId || ['暂停','归档'].includes(w.decision.action)) return [];
    const previous=new Map(w.history.map(h=>[h.key,h.status])), grouped=new Map();
    for (const r of rows) {
      const c=r.claim, old=edge.knowledgeSources?.find(s=>s.workspaceId===r.workspaceId &&
        s.generation===r.generation && s.resourceId===r.resourceId);
      if (old?.fingerprint===r.fingerprint) continue;
      if (!old && (!c || c.from.entityId!==q.from.entityId || c.to.entityId!==q.to.entityId ||
        c.from.attribute!==q.from.attribute || c.to.attribute!==q.to.attribute)) continue;
      const stance=(!r.reviewed||r.identityConflict)?'review':matcher.compare(q,c);
      const group=JSON.stringify([r.paperId,stance]);
      if (!grouped.has(group)) grouped.set(group,{stance,items:[]});
      grouped.get(group).items.push(r);
    }
    const names={support:'方向一致',oppose:'相反结果',limited:'限定不同',incomparable:'不可比',review:'待核查'};
    return [...grouped.values()].map(({stance,items})=>{
      const r=items[0], d=w.decision;
      const version=JSON.stringify(items.map(x=>[x.workspaceId,x.generation,x.id,x.fingerprint]).sort());
      const key=JSON.stringify(['local',q.claimId,stance,version]);
      const locator=items.map(x=>[x.figure,(x.panels||[]).join('、')].join(' ')).join(' · ');
      const gap=matcher.differences(q.conditions,r.claim?.conditions);
      const finding=items.map(x=>[x.figure,x.observation].join(' · ')).join('\n').slice(0,1200);
      const analysis={kind:names[stance],headline:locator+' · '+names[stance],finding,
        progress:stance==='support'?'可重新核对原有障碍，方向一致不能直接证实机制。':
          stance==='oppose'?'出现相反方向的结果，请复核适用范围。':'先并列核对条件、比较组和来源版本，不改变原判断。',
        gap:[d.blocker,gap.length?'条件差异 '+gap.join(' / '):d.resume].filter(Boolean).join(' · ')||'需复核独立性及测量终点',
        alternative:d.alternative||'不同模型或替代指标可能导致表观差异',prediction:d.prediction||''};
      return {local:true,key,analysis,status:previous.get(key)||'待审查',task:{id:'local',name:'已保存的解图',version},
        hit:{version,title:r.title||r.paperId,doi:r.doi,pmid:r.pmid,abstract:finding,date:'',url:''}};
    });
  }
  const api = { localCandidates, read, record, lookup, candidates, impact, merge };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BrevessWatch = api;
})(globalThis);
