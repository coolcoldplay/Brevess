(function (root) {
  'use strict';
  const A = () => root.BrevessProjectMechanism;
  function create(o) {
    let frame = document.getElementById('hypothesis-studio');
    let generation = 0, focus = null, owner = '',
      native = '',
      lastRev = -1,
      listener = null,
      entries = new Map();
    function current() {
      const row = o.row(),
        id = o.hyp();
      if (!row || !id || !o.enabled()) return '';
      return JSON.stringify([row.id, id]);
    }
    function mount() {
      const key = current();
      const next = !!key && native !== key;
      document.body.classList.toggle('studio-mode', next);
      frame.hidden = !next;
      if (!next) {
        if (owner) {
          o.saveState?.('');
          generation++;
          owner = '';
          lastRev = -1;
          listener = null;
          entries.clear();
          frame.removeAttribute('src');
        }
        return;
      }
      if (owner !== key) {
        o.saveState?.('');
        owner = key;
        lastRev = o.row().revision;
        listener = null;
        entries.clear();
        // A fragment navigation alone keeps the previous document and its handlers alive.
        generation++;
        const fresh = frame.cloneNode?.(false) || frame;
        fresh.inert = true;
        fresh.removeAttribute('data-rendered');
        fresh.removeAttribute('data-revision');
        fresh.src = 'mechanism/hypothesis.html#' + encodeURIComponent(key);
        if (fresh !== frame) frame.replaceWith(fresh);
        frame = fresh;
        return;
      }
      if (lastRev !== o.row().revision) {
        lastRev = o.row().revision;
        listener?.();
      }
    }
    function catalogHost(guard, entries, panelsOnly = false) {
      function versions(entry) {
        const ds =
          entry.sourceRecords?.flatMap((s) => (s.inventoryOnly ? [] : s.sourceDocuments || [])) ||
          entry.sourceDocuments ||
          [];
        return [
          ...new Map(
            ds
              .filter((d) => d.workspaceId && d.workspaceGeneration && !d.inventoryOnly)
              .map((d) => [[d.workspaceId, d.workspaceGeneration].join('@'), d])
          ).values()
        ];
      }
      let catalog = null,
        catalogTime = 0;
      function catalogSnapshot(refresh = false) {
        if (refresh || !catalog || Date.now() - catalogTime > 30000) {
          catalogTime = Date.now();
          const request = o.snapshot();
          catalog = request;
          request.catch(() => {
            if (catalog === request) catalog = null;
          });
        }
        return catalog;
      }
      function projectPapers(q, records) {
        const p = o.row().project,
          index = new Map();
        const cited = new Set((p.materialLinks || []).map((l) => l.resourceId));
        const collect = (refs) => {
          for (const r of refs || []) cited.add(typeof r === 'string' ? r : r.resourceId || r.id);
        };
        for (const h of p.hypotheses) {
          collect(h.papers);
          collect(h.recordedSources);
          for(const n of h.nodes)if(n.resourceId)cited.add(n.resourceId);
          for (const e of h.edges) {collect(e.bindings);collect(e.papers);}
        }
        for (const plan of p.plans || []) {
          collect(plan.references);
          for (const fig of plan.figures) {
            collect(fig.references);
            for (const panel of fig.panels || []) collect(panel.references);
          }
        }
        for (const row of p.resources || []) {
          if (!cited.has(row.id) || row.sourceKind === 'plan' || row.mechanismSource?.sourceKind === 'plan')
            continue;
          const doc = A().sourceDocument(row,{},p.resources.find(r=>r.id===row.paperId)||row);
          if (!doc?.id) continue;
          if (!index.has(doc.id)) index.set(doc.id, { doc, rows: [] });
          index.get(doc.id).rows.push(row);
        }
        return [...index.values()]
          .map((item) => {
            const ids = new Set(
              [item.doc.id, ...item.rows.map((r) => r.source?.workspaceId)].filter(Boolean)
            );
            const found = records.filter(
              (r) =>
                (item.doc.doi && r.doi?.toLowerCase() === item.doc.doi.toLowerCase()) ||
                r.sourceDocuments?.some((d) => ids.has(d.workspaceId))
            );
            const recent = found[0] ? A().bibliography(found[0]) : {};
            const doc = {
              ...recent,
              ...Object.fromEntries(Object.entries(item.doc).filter(([, v]) => v !== '' && v != null))
            };
            return { ...item, doc, key: 'saved:' + doc.id, versions: versions({ sourceRecords: found }) };
          })
          .filter((e) =>
            Object.values(e.doc).join(' ').toLocaleLowerCase().includes(q.toLocaleLowerCase())
          );
      }
      async function search({ query = '', field = 'all', scope = 'library', page = 1, refresh = false }) {
        guard();
        let papers, total;
        if (scope === 'project') {
          const snapshot = await catalogSnapshot(refresh).catch(() => null);
          guard();
          const all = projectPapers(query, snapshot?.records || []);
          total = all.length;
          papers = all.slice((page - 1) * 10, page * 10);
        } else if (scope === 'plan') {
          const plans = o.row().project.plans || [];
          const all = plans.filter(
            (p) =>
              !query ||
              [p.name, ...p.figures.map((f) => f.title)]
                .join(' ')
                .toLowerCase()
                .includes(query.toLowerCase())
          );
          total = all.length;
          papers = all.slice((page - 1) * 10, page * 10).map((p) => ({
            doc: { id: 'plan:' + p.id, title: p.name },
            plan: p,
            key: 'plan:' + p.id,
            versions: []
          }));
        } else {
          const res = await o.query(
            { query, field, page, pageSize: 10, scope: 'literature', includeRadarRead: true },
            await catalogSnapshot(refresh)
          );
          guard();
          papers = res.items.map((entry) => ({
            doc: A().bibliography(entry),
            key: 'library:' + entry.id,
            versions: versions(entry)
          }));
          total = res.matchedCount ?? res.totalCount ?? papers.length;
        }
        return {
          total,
          pages: Math.max(1, Math.ceil(total / 10)),
          items: papers.map((item) => {
            entries.set(item.key, item);
            return {
              key: item.key,
              doc: item.doc,
              local: !!(item.rows || item.plan || item.versions.length),
              canAttach: !item.plan,
              versionCount: item.versions.length,
              versions: item.versions
                .map((v, i) => {
                  let origin = '';
                  try {
                    const url = new URL(v.url || v.canonicalUrl);
                    origin = url.hostname + url.pathname;
                  } catch {}
                  const kind = String(v.sourceKind || v.format || '文档').toUpperCase(),
                    date = String(v.savedAt || v.updatedAt || '').slice(0, 10);
                  return {
                    id: String(i),
                    name: [kind, origin || v.documentId || v.workspaceId.slice(-8), date]
                      .filter(Boolean)
                      .join(' · ')
                  };
                })
                .concat(
                  item.rows && item.versions.length ? [{ id: 'cited', name: '已引用的材料快照' }] : []
                )
            };
          })
        };
      }
      async function materials(key, version = '0') {
        guard();
        const item = entries.get(key);
        if (!item) throw Error('请重新选择文献');
        const { doc } = item;
        let rows = item.rows || [];
        if (item.plan) {
          rows = item.plan.figures.flatMap((f, i) => {
            const label = root.Workbench.figureLabel(item.plan, f.id);
            return [
              {
                id: f.id,
                type: 'figure',
                figureId: f.id,
                title: f.title,
                data: { figureLabel: label },
                sourceKind: 'plan'
              },
              ...(f.panels || []).filter(p => !p.kind || p.kind === 'panel').map((p, j) => ({
                id: p.id,
                type: 'panel',
                figureId: f.id,
                panelId: root.Workbench.panelLetter(j),
                sourceKind: 'plan',
                title: p.title,
                data: { localInference: p.result, directObservation: p.readout, purpose: p.purpose },
                ...(panelsOnly ? {planPanelId:p.id, planId:item.plan.id} : {})
              })),
              ...(f.evidenceBlocks || []).map((b) => ({
                id: b.id,
                type: 'block',
                blockId: b.id,
                figureId: f.id,
                sourceKind: 'plan',
                title: b.title,
                data: {
                  title: b.title,
                  groupConclusion: b.summary,
                  panelIds: b.panelIds.map((id) => {
                    const n = f.panels.filter(p => !p.kind || p.kind === "panel").findIndex((p) => p.id === id);
                    return n < 0 ? id : root.Workbench.panelLetter(n);
                  })
                }
              }))
            ];
          });
        } else if (item.versions.length && version !== 'cited') {
          const source = item.versions[Number(version)];
          if (!source) throw Error('所选文献版本已移除');
          const snapshot = await o.readWorkspace(source);
          guard();
          const { resources } = o.projectResources(snapshot);
          rows = o.versioned(resources, doc.title);
        }
        const figures = new Map(rows.filter((r) => r.type === 'figure').map((r) => [r.figureId, r]));
        const matching = rows.filter((r) =>
          ['figure', 'block', 'panel', 'evidence-block'].includes(r.type)
        );
        return {
          doc,
          ...(panelsOnly ? {rows:matching} : {}),
          items: matching.map((row) => {
            const f = figures.get(row.figureId),
              label = f?.sourceSnapshot?.inventory?.figureLabel || f?.data?.figureLabel || row.figureId;
            return (
              row.mechanismSource ||
              A().sourceFromRow(
                {
                  ...row,
                  supplemental: f?.data?.isSupplemental || f?.sourceSnapshot?.inventory?.isSupplemental
                },
                doc,
                label
              )
            );
          })
        };
      }
      return { search, materials };
    }
    function connect(key, child) {
      if (child !== frame.contentWindow || key !== owner || !owner)
        throw Error('请从当前课题的假说梳理打开。');
      const epoch = generation, page = child.document;
      const guard = (revision) => {
        if (epoch !== generation || child !== frame.contentWindow || page !== child.document ||
            (child.location && child.location.hash !== '#' + encodeURIComponent(key)))
          throw Error('画布已切换，请等待当前假说加载');
        if (current() !== key || owner !== key) throw Error('当前课题或假说已切换');
        if (revision !== undefined && o.row().revision !== revision)
          throw Error('课题已在其他位置更新，请重新读取。');
      };
      const read = () => {
        guard();
        return {
          graph: A().projection(o.row().project, o.hyp()),
          revision: o.row().revision,
          ...o.history()
        };
      };
      const {search, materials} = catalogHost(guard, entries);
      return {
        read, guard,
        rendered(revision) {
          guard(revision);
          frame.dataset.rendered = key;
          frame.dataset.revision = String(revision);
          frame.inert = false;
          if (focus?.key === key) {
            const target = focus.id;
            focus = null;
            return target;
          }
        },
        remount() {
          if (epoch !== generation || child !== frame.contentWindow) return;
          owner = '';
          mount();
        },
        saveState(kind) {
          if (epoch === generation && current() === key && owner === key && child === frame.contentWindow) o.saveState?.(kind);
        },
        search,
        async locate(source) {
          guard();
          if(!o.row().project.resources?.some(r=>r.id===source.id&&r.source?.workspaceId))throw Error('未保存工作区定位，请使用原文链接。');
          return o.locate(source.id);
        },
        materials,
        async write(graph, revision, label) {
          guard(revision);
          await o.edit(
            label,
            (p) => {
              guard(revision);
              A().apply(p, JSON.parse(key)[1], structuredClone(graph));
            },
            () => guard(revision)
          );
          return read();
        },
        async travel(redo, revision) {
          guard(revision);
          await o.travel(redo, () => guard(revision));
          return read();
        },
        subscribe(fn) {
          guard();
          listener = fn;
        },
        tools() {
          guard();
          native = key;
          o.render();
        }
      };
    }
    return {
      mount,
      connect,
      focusTarget(project, hypothesis, id) {
        const key = JSON.stringify([project,hypothesis]);
        focus = {key, id};
        if (owner === key) owner = '';
      },
      panelLibrary: guard => catalogHost(guard, new Map(), true),
      open() {
        native = '';
        o.render();
      }
    };
  }
  root.BrevessHypothesisHost = { create };
})(globalThis);
