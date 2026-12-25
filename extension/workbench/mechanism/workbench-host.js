(function (root) {
  'use strict';
  const A = () => root.BrevessProjectMechanism;
  const string = (v) => typeof v === 'string' ? v.trim() : '';
  function abstractText(record) {
    const sections = record?.abstractSections;
    return string(record?.abstract) || (Array.isArray(sections) ? sections.map(section => {
      const body = string(section?.text || section);
      return body && [string(section?.label), body].filter(Boolean).join('  ');
    }).filter(Boolean).join('\n\n') : '');
  }
  function samePublication(doc, record) {
    const doi = v => string(v).toLowerCase().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/, '');
    const identifiers = [
      [doi(doc.doi), doi(record.doi)],
      [String(doc.pmid || '').trim(), String(record.pmid || '').trim()]
    ].filter(([a, b]) => a && b);
    if (identifiers.some(([a, b]) => a !== b)) return false;
    return identifiers.length > 0 || !!(doc.workspaceId && doc.workspaceGeneration &&
      record.sourceDocuments?.some(s => s.workspaceId === doc.workspaceId &&
        s.workspaceGeneration === doc.workspaceGeneration));
  }
  function localAbstract(records, doc) {
    const texts = new Set(records.filter(r => r && samePublication(doc, r)).map(abstractText).filter(Boolean));
    // Multiple versions carrying different abstracts need the original workspace.
    return texts.size === 1 ? [...texts][0] : '';
  }
  function paperIdentifier(value) {
    const input = string(value);
    const pmid = input.match(/^(?:pmid\s*:?\s*|https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/)?([1-9]\d{0,8})\/?$/i);
    if (pmid) return {pmid:pmid[1]};
    const doi = input.replace(/^(?:doi\s*:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i,'').toLowerCase();
    if (doi.length<=200 && /^10\.\d{4,9}\/[a-z0-9._;()+:/-]+$/i.test(doi)) return {doi};
    throw Error('请输入有效的 PMID、DOI 或对应的 PubMed、doi.org 链接。');
  }
  async function fetchCitation(id,signal) {
    const r = root.BrevessRadar;
    const adapter = r.createAdditionalRadarAdapter('europepmc',{fetch:r.permittedRadarFetch,requestTimeoutMs:10000});
    const query = id.pmid ? 'SRC:MED AND EXT_ID:'+id.pmid : 'DOI:"'+id.doi+'"';
    const {articles} = await adapter.discover({query,startDay:'1800-01-01',
      endDay:new Date().toISOString().slice(0,10),signal});
    const matches = articles.map(row => ({...row,pmid:r.radarPmid(row),doi:r.radarDoi(row.doi)}))
      .filter(row => samePublication(id,row));
    if (matches.length !== 1) throw Error('未找到唯一匹配的题录，请核对编号或手填。');
    return matches[0];
  }
  function articleAbstract(asset) {
    const saved = abstractText(asset);
    if (saved || !Array.isArray(asset?.paragraphs)) return saved;
    // Only use paragraphs tagged as the article's abstract. Do not substitute
    // the introduction, a graphical abstract or an AI-generated reading note.
    return asset.paragraphs.filter(p => [
      p?.sectionKind, p?.sectionTitle, p?.displaySectionTitle,
      ...(Array.isArray(p?.headingPath) ? p.headingPath.map(h => h?.title) : [])
    ].some(h => /^(abstract|summary|摘要|概要)[：:]?$/i.test(string(h))))
      .map(p => string(p.text) || string(p.displayText)).filter(Boolean).join('\n\n');
  }
  function create(o) {
    let frame = document.getElementById('hypothesis-studio');
    let detachControls;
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
      if (!next || owner !== key) detachControls?.();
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
      return { search, materials, catalogSnapshot, versions };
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
          research:research(o.row().project),
          revision: o.row().revision,
          ...o.history()
        };
      };
      function research(p){
        const h=p.hypotheses.find(x=>x.id===o.hyp());
        return structuredClone({project:p.id,id:h.id,legacyNotes:Array.isArray(h.readingGuide?.claims)?h.readingGuide.claims:[],question:p.question||h.question||h.name,
          main:p.mainHypothesisId,mainName:p.hypotheses.find(x=>x.id===p.mainHypothesisId)?.name,
          rows:h.edges.filter(e=>e.watch).map(e=>({id:e.id,watch:e.watch}))});
      }
      const {search, materials, catalogSnapshot, versions} = catalogHost(guard, entries);
      async function lookupPaper(revision, targetId, value, online, signal) {
        guard(revision);
        const id = paperIdentifier(value);
        const project = o.row().project;
        const graph = A().projection(project,o.hyp());
        if (![...graph.nodes,...graph.edges].some(item=>item.id===targetId)) throw Error('请先选择节点或关系。');
        const linked = new Set([...graph.bindings,...graph.nodeMaterials]
          .filter(b=>(b.nodeId||b.edgeId)===targetId).map(b=>b.sourceId));
        const limit = async (work, ms) => {
          let timer;
          try { return await Promise.race([work,new Promise((_,reject)=>{
            timer=setTimeout(()=>reject(Error('查询超时，请手填或稍后重试。')),ms);
          })]); } finally { clearTimeout(timer); }
        };
        const snapshot = await limit(Promise.resolve().then(()=>catalogSnapshot()),1500).catch(()=>null);
        guard(revision);
        signal?.throwIfAborted();
        const rows = [...(project.readingQueue || []), ...(snapshot?.records || [])];
        const saved = (project.resources||[]).map(row=>row.bibliography).filter(Boolean);
        const candidates = [...graph.documents,...saved,...rows];
        const direct = candidates.filter(row=>samePublication(id,row));
        let remote;
        if (online && !direct.some(row=>row.title && row.journal && abstractText(row))) {
          const controller = new AbortController();
          const cancel = () => controller.abort();
          signal?.addEventListener('abort',cancel,{once:true});
          try {
            remote = await limit(fetchCitation(id,controller.signal),12000);
            direct.push(remote);
          } catch (error) {
            if (error.code==='RADAR_OUTBOUND_DENIED') throw Error('未获联网授权，可手填或只用编号继续。');
            if (/未找到唯一|查询超时/.test(error.message)) throw error;
            throw Error('暂时无法查询 Europe PMC，可手填或只用编号继续。');
          } finally {
            cancel();
            signal?.removeEventListener('abort',cancel);
          }
          guard(revision);
          signal?.throwIfAborted();
        }
        // A verified pair may join a DOI-only entry with a PMID-only one.
        // Never use the title as an alias or bridge contradictory records.
        const pair = {...id};
        for (const row of direct) {
          if (!samePublication(pair,row)) throw Error('同一编号对应不同论文，请先核对 PMID 和 DOI。');
          if (row.doi) pair.doi = string(row.doi).replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i,'').toLowerCase();
          if (row.pmid) pair.pmid = String(row.pmid);
        }
        const matches = row => samePublication(pair,row);
        const docs = [...graph.documents,...saved].filter(matches);
        const attached = graph.sources.find(s=>s.kind==='paper' && linked.has(s.id) && docs.some(d=>d.id===s.docId));
        const existing = docs.find(d=>d.id===attached?.docId) || docs[0];
        const records = rows.filter(matches);
        const data = [remote,existing,...records].filter(Boolean);
        const doc = { ...pair, id:existing?.id || 'citation:'+crypto.randomUUID() };
        if (!existing || existing.manualCitation) doc.manualCitation=true;
        for (const item of data) {
          const meta = A().bibliography(item);
          for (const field of ['title','authors','year','journal','articleVersion']) {
            if (!doc[field] && meta[field] && meta[field]!=='未命名文献' &&
                !(field==='title' && item.manualCitation && /^(PMID \d+|DOI 10\.)/.test(meta[field]))) doc[field]=meta[field];
          }
          doc.abstract ||= abstractText(item);
          if (item.issns?.length && !doc.issns) doc.issns=item.issns;
          if (item.citation && !doc.citation) doc.citation=item.citation;
          if (item.preprint) doc.preprint=true;
        }
        const origin = remote ? 'Europe PMC' : existing ? '课题已有引用' : records.length ? '本地题录' : '手动录入';
        doc.accessLabel = remote ? origin : existing?.accessLabel || origin;
        doc.url = pair.pmid ? 'https://pubmed.ncbi.nlm.nih.gov/'+pair.pmid+'/' : 'https://doi.org/'+pair.doi;
        let items=[],failed=false;
        const sources=versions({sourceRecords:records});
        if (sources.length===1) {
          const entryKey='lookup:'+doc.id;
          entries.set(entryKey,{doc,versions:sources});
          try { items=(await limit(materials(entryKey,'0'),3000)).items; }
          catch { failed=true; }
          finally { entries.delete(entryKey); }
          guard(revision);
          signal?.throwIfAborted();
        }
        return {doc,origin,items,failed,existing:!!existing};
      }
      function publication(revision, sourceId, targetId) {
        guard(revision);
        const project = o.row().project;
        const graph = A().projection(project, o.hyp());
        const sources = graph.sources.filter(s => s.id === sourceId);
        const docs = graph.documents.filter(d => d.id === sources[0]?.docId);
        if (sources.length !== 1 || docs.length !== 1 ||
            ![...graph.bindings, ...graph.nodeMaterials].some(b => b.sourceId === sourceId &&
              (targetId===undefined || (b.nodeId||b.edgeId)===targetId)))
          throw Error('当前假说未关联这篇论文。');
        const resource = project.resources?.find(r => r.id === sourceId);
        const source = sources[0];
        const ref = resource?.source?.workspaceId ? resource.source : docs[0];
        const doc = { ...docs[0], workspaceId: ref.workspaceId, workspaceGeneration: ref.workspaceGeneration };
        return {project, doc, resource, source, ref};
      }
      async function localRecords(revision, project, doc) {
        const queued = (project.readingQueue || []).filter(row => row && samePublication(doc,row));
        if (queued.some(row => row.journal || doc.journal)) return queued;
        const snapshot = await catalogSnapshot().catch(() => null);
        guard(revision);
        return [...queued, ...(snapshot?.records || []).filter(row => row && samePublication(doc,row))];
      }
      return {
        read, guard, lookupPaper,
        mountControls(bar, agent) {
          guard();
          detachControls?.();
          const status = document.getElementById('agent-status');
          status.before(bar);
          // Keep the original Agent action in the top-level workbench. Its
          // browser-side entry point validates that the sender is the main frame.
          const sync = () => root.Workbench.syncCanvasAgent(agent, status);
          const observer = new MutationObserver(sync);
          observer.observe(status, {childList:true, characterData:true, subtree:true});
          sync();
          agent.hidden = false;
          agent.onclick = () => {
            guard();
            status.click();
          };
          detachControls = () => {
            observer.disconnect();
            bar.remove();
            agent.onclick = null;
            detachControls = null;
          };
        },
        async previewSupplement(revision,targetId,sourceId,signal) {
          const {doc} = publication(revision,sourceId,targetId);
          const id = doc.pmid || doc.doi;
          if (!id) throw Error('请先补充 PMID 或 DOI。');
          const result = await lookupPaper(revision,targetId,String(id),true,signal);
          const fresh = result.doc;
          if (!samePublication(doc,fresh) || !fresh.abstract)
            throw Error('没有找到编号一致且带摘要的题录，已保留原记录。');
          const matches = b => b?.id === doc.id && samePublication(b,fresh);
          const apply = async () => {
            guard(revision);
            await o.edit('补全证据题录',project=>{
              guard(revision);
              let changed=false;
              for (const resource of project.resources || []) {
                const b=resource.bibliography;
                if (!matches(b)) continue;
                // Only fill absent bibliographic fields. The user's reading,
                // anchors and the relative weight of each paper are unchanged.
                if (b.manualCitation && b.title=== (b.pmid?'PMID '+b.pmid:'DOI '+b.doi) && fresh.title)
                  b.title=resource.title=resource.subtitle=fresh.title;
                for (const key of ['pmid','doi','title','authors','year','journal','issns','citation','abstract']) {
                  if (!(Array.isArray(b[key])?b[key].length:b[key]) && fresh[key]) {
                    b[key]=structuredClone(fresh[key]);
                    changed=true;
                  }
                }
                b.supplementSource=result.origin;
              }
              if (!changed) throw Error('题录已变化，请重开证据卡。');
            },()=>guard(revision));
            return read();
          };
          return {doc:structuredClone(fresh),origin:result.origin,apply};
        },
        async evidencePaper(revision, sourceId) {
          const {project,doc} = publication(revision,sourceId);
          const records = await localRecords(revision,project,doc);
          const fields = {};
          for (const name of ['journal','authors','year','publicationDate','issn','issns','eissn']) {
            const value = [doc,...records].map(row=>row[name]).find(v=>Array.isArray(v) ? v.length : v);
            if (value) fields[name] = value;
          }
          // Use the same journal and citation lookup inputs as the catalogue,
          // without passing notes, search terms or abstract text to a lookup.
          fields.sourceRecords = records.map(({journal,issn,issns,eissn,citation,source,url,preprint}) =>
            ({journal,issn,issns,eissn,citation,source,url,preprint}));
          return fields;
        },
        async translateAbstract(revision, sourceId, original, signal) {
          const {project, doc} = publication(revision, sourceId);
          const active = () => {
            if (signal.aborted) throw Error('已取消翻译。');
            guard(revision);
          };
          const source = await this.evidenceAbstract(revision,sourceId);
          active();
          if (!source || source !== original) throw Error('摘要已更新，请重新打开。');
          const records = (project.readingQueue || []).filter(row => row && samePublication(doc,row));
          const saved = [doc,...records].map(row=>row.translations?.abstract)
            .find(r=>r?.sourceText===source && string(r.translatedText));
          if (saved) return saved.translatedText;
          return root.BrevessEvidenceTranslation.translate({key, revision, sourceId, source, signal, active});
        },
        async evidenceAbstract(revision, sourceId) {
          const {project,doc,resource,source,ref} = publication(revision,sourceId);
          const saved = abstractText(doc) || localAbstract(project.readingQueue || [], doc);
          if (saved) return saved;
          const snapshot = await catalogSnapshot().catch(() => null);
          guard(revision);
          const indexed = localAbstract(snapshot?.records || [], doc);
          if (indexed) return indexed;
          if (resource?.sourceMismatch || source.availability === 'unavailable') return '';
          const candidates = (snapshot?.records || []).filter(r => samePublication(doc, r) && !r.inventoryOnly)
            .flatMap(r => r.sourceDocuments || []).filter(d => !d.inventoryOnly && d.workspaceId &&
              d.workspaceGeneration && (!ref.workspaceId || d.workspaceId === ref.workspaceId) &&
              (!ref.workspaceGeneration || d.workspaceGeneration === ref.workspaceGeneration));
          const unique = new Map(candidates.map(d => [JSON.stringify([d.workspaceId,d.workspaceGeneration]),d]));
          if (unique.size !== 1) return '';
          const workspace = candidates[0];
          const view = await o.readAbstractSources(workspace);
          guard(revision);
          if (view.workspaceId !== workspace.workspaceId ||
              view.workspaceGeneration !== workspace.workspaceGeneration) return '';
          for (const asset of view.assets || []) {
            if (!['article/paragraphs.json','article/structure.json','pdf/document.json'].includes(asset.relativePath)) continue;
            const value = articleAbstract(asset.content);
            if (value) return value;
          }
          return '';
        },
        async localNotes(revision,query){
          guard(revision);
          const result=await o.searchNotes(query);
          guard(revision);
          return result.slice(0,15).map(({label,text,scope})=>({label,text,scope}));
        },
        async decide(revision,cmd,id,value){
          guard(revision);
          const target=o.hyp(), data=structuredClone(value);
          await o.edit(cmd,p=>{
            guard(revision);
            const h=p.hypotheses.find(x=>x.id===target);
            if(cmd==='主图')p.mainHypothesisId=p.mainHypothesisId===target?null:target;
            else if(cmd==='合入主图')root.BrevessWatch.merge(p,target,root.Workbench);
            else {
              const e=h.edges.find(x=>x.id===id);
              if(!e)throw Error('原关系已移除');
              e.watch=data;
            }
          },()=>guard(revision));
          return read();
        },
        mergePaper(revision,{key,version,target,discovery}={}) {
          guard(revision);
          let source=entries.get(key)?.versions[Number(version)];
          if(target){
            const h=o.row().project.hypotheses.find(h=>h.id===o.hyp());
            source=[...h.nodes,...h.edges].find(x=>x.id===target)?.paperOrigin;
          }
          return o.mergePaper({source,target,discovery});
        },
        // Reuse the editor projection (including older paper and node links).
        // Only collect other hypotheses while the evidence reader is open.
        evidenceContext(revision, currentOnly = false) {
          guard(revision);
          const p = o.row().project;
          const graphs = p.hypotheses.filter(h => !currentOnly || h.id === o.hyp()).map(h => {
            const graph = A().projection(p, h.id);
            for (const list of ['nodes', 'edges']) {
              const info = new Map(h[list].map(row => [row.id, row]));
              for (const row of graph[list]) {
                const source=info.get(row.id);
                row.evidenceNav=source.evidenceNav;
                if(source.paperOrigin)row.paperOrigin=source.paperOrigin;
                if(source.paperMatches)row.paperMatches=source.paperMatches;
              }
            }
            const review = new Set((p.materialLinks || []).filter(l=>l.hypothesisId===h.id && l.needsReview).map(l=>l.id));
            for (const link of [...graph.bindings,...graph.nodeMaterials]) if (review.has(link.id)) link.needsReview=true;
            return {...graph, id:h.id, question:h.question, evidenceNav:h.evidenceNav};
          });
          return structuredClone({
            name:p.name, current:o.hyp(), graphs, comparisons:p.evidenceNav?.comparisons,
            assets:(p.assets || []).map(({id, mimeType, evidenceNav})=>({id, mimeType, evidenceNav}))
          });
        },
        async evidencePlate(revision, id) {
          guard(revision);
          const p = o.row().project;
          const matches = (p.resources || []).filter(r => r.id === id);
          const linked = p.materialLinks?.some(l => l.resourceId === id &&
            p.hypotheses.some(h => h.id === o.hyp() && h.id === l.hypothesisId &&
              (l.targetType === 'node' ? h.nodes : h.edges).some(t => t.id === l.targetId)));
          if (matches.length !== 1 || !linked || !matches[0].source?.workspaceId || matches[0].sourceMismatch)
            throw Error('当前课题未关联这份本地材料');
          const plate = await o.readLocalPlate(matches[0]);
          guard(revision);
          if (!plate) throw Error('未找到可核对的单张原图，请回到文献查看。');
          return plate;
        },
        async evidenceImage(revision, id) {
          guard(revision);
          const p = o.row().project;
          const meta = p.assets?.find(a => a.id === id);
          if (!meta?.sha256 || !/^image\/(?:png|jpeg|webp)$/.test(meta.mimeType) ||
              !A().projection(p, o.hyp()).sources.some(s => s.evidenceNav?.ownAssetId === id))
            throw Error('当前课题未关联这张原图');
          const asset = await o.readEvidenceAsset(p.id, id);
          if (!asset?.bytes || asset.mimeType !== meta.mimeType ||
              await root.SciLLM.wbSha256(asset.bytes) !== meta.sha256)
            throw Error('无法校验课题中的原图');
          guard(revision);
          return new Blob([asset.bytes], {type:meta.mimeType});
        },
        revealEvidence(revision, hypothesisId, targetId) {
          guard(revision);
          const h = o.row().project.hypotheses.find(h => h.id === hypothesisId);
          if (!h || ![...h.edges,...h.nodes].some(row => row.id === targetId))
            throw Error('关联对象已变更，请在图中重新选择。');
          return o.revealEvidence(hypothesisId, targetId);
        },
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
