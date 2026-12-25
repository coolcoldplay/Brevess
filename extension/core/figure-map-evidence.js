(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  Object.assign(root.SciLLM ||= {}, api);
})(globalThis, function () {
  'use strict';
  const r16FigureMap = (function r16FigureMapTools() {
  const SCHEMA = 'brevess.chat-figure-map.v1';
  const clean = (v, n = 400) => String(v && typeof v === 'object' ? v.value || '' : v || '')
    .normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
  const fail = code => { const e = new Error(code); e.code = code; throw e; };
  const digest = value => { let h = 2166136261; for (const c of JSON.stringify(value)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(16).padStart(8, '0'); };
  // Match the drawing's maximum number of distinct bindings. This is a
  // transport bound, independent of the model's actual available input.
  const MAX_ROWS = 512, MAX_CHARS = 512 * 1024;
  // A generation target (24 nodes, 36 links) must not invalidate an
  // existing reply that fits the board. The workspace checks combined
  // capacity again at commit time, including earlier hand-drawn items.
  const MAX_GRAPH_ITEMS = 64;
  const legacyContexts = new WeakMap();
  const full = value => clean(value, Infinity);
  function roundRobin(groups) {
    const ordered = [];
    for (let i = 0; groups.some(rows => i < rows.length); i++) {
      for (const rows of groups) if (rows[i]) ordered.push(rows[i]);
    }
    return ordered;
  }
  function boundedRows(candidates, maxRows, maxChars) {
    let size = 2;
    const rows = [];
    for (const row of candidates) {
      if (rows.length >= maxRows) break;
      const next = size + (rows.length ? 1 : 0) + JSON.stringify(row).length;
      if (next <= maxChars) { rows.push(row); size = next; }
    }
    return rows;
  }
  // Bridges reference either the first panel of a group or the entire
  // group (A–D, A/B/C, etc.). Never attach a partial range to a neighbour.
  function groupMatches(value, ids) {
    const text = full(value).toUpperCase().replace(/^PANELS?\s*/,'').replace(/\s/g,'');
    const panels = ids.map(id => id.toUpperCase());
    if (!text) return false;
    if (panels[0] === text) return true;
    const group = new Set();
    for (const part of text.split(/[,，、/+&]/)) {
      const range = /^([A-Z])[-–—−]([A-Z])$/.exec(part);
      if (!range) group.add(part);
      else {
        if (range[1] > range[2]) return false;
        for (let n = range[1].charCodeAt(0); n <= range[2].charCodeAt(0); n++) group.add(String.fromCharCode(n));
      }
    }
    return group.size === panels.length && panels.every(id => group.has(id));
  }
  function blockRows(figure, limits) {
    const blocks = figure.evidenceBlocks;
    if (!Array.isArray(blocks) || !blocks.length) return [];
    const canvas = typeof module === 'object' && module.exports
      ? require('./mechanism-canvas-model.js') : globalThis.SciLLM;
    const sources = canvas?.mechanismCanvasSources?.([figure]) || [];
    const byId = new Map(blocks.map(block => [block.id,block]));
    const out = [];
    for (const source of sources) {
      const {figureId,blockId,panelIds} = source, block = byId.get(blockId);
      if (!block || !panelIds.length) continue;
      const manual = block.provenance === 'manual';
      const inference = manual ? source.conclusion : full(block.groupConclusion) || full(block.established);
      const observation = source.observation;
      if (!inference && !observation) continue;
      const links = blocks.filter(b => b.kind === 'transition' || b.sourceType === 'bridge')
        .filter(b => b.fromBlockId ? b.fromBlockId === blockId : groupMatches(b.fromGroup, panelIds))
        .flatMap(b => [full(b.relationType),full(b.transitionToNext),full(b.nextGoal)]);
      const handoff = [...new Set([full(block.handoff),full(block.transitionToNext),...links].filter(Boolean))].join(' / ');
      const design = manual ? '' : panelIds.map(id => {
        const panel = figure.panels[id], comparison = full(panel.comparison) || full(panel.design);
        return comparison && id + ' ' + comparison;
      }).filter(Boolean).join(' / ');
      out.push({key:figureId+'::block:'+blockId,figureId,panelId:panelIds[0],observation,inference,
        method:source.method,limits,blockId,panelIds,
        title:source.panelLabel || source.figureLabel,goal:full(block.groupGoal),
        design,upstream:full(block.upstreamContext),handoff,level:full(block.evidenceLevel)});
    }
    return out;
  }
  function evidence(draft, documentHash, allowedFigures = null, includeBlocks = true) {
    const hash = draft?.binding?.documentHash;
    if (typeof hash !== 'string' || !hash || (documentHash !== undefined && documentHash !== hash)) return null;
    const groups = [], blockGroups = [];
    const figures = Array.isArray(draft?.figures) ? draft.figures : Object.values(draft?.figures || {});
    for (const figure of figures) {
      const figureId = clean(figure.figureId, 80);
      if (!figureId || (allowedFigures && !allowedFigures.includes(figureId))) continue;
      const limits = clean(Array.isArray(figure.overview) ? figure.overview.map(row =>
        clean(row?.key === 'claimBoundary' ? row.value : row?.claimBoundary, Infinity)).filter(Boolean).join('; ') : figure.overview?.claimBoundary, Infinity);
      const rows = [];
      for (const panel of Object.values(figure.panels || {})) {
        const panelId = clean(panel.panelId, 30);
        const observation = full(panel.directObservation);
        const inference = full(panel.localInference) || full(panel.contribution);
        if (!panelId || (!observation && !inference)) continue;
        rows.push({ key: figureId + '::' + panelId, figureId, panelId, observation, inference,
          method: (panel.experimentalMethods || []).map(full).join('; ').trim(), limits });
      }
      if (rows.length) groups.push(rows);
      if (includeBlocks) blockGroups.push(blockRows(figure, limits));
    }
    const panels = roundRobin(groups), blocks = roundRobin(blockGroups);
    const make = (rows, blockCount) => ({documentHash:hash, sourceDigest:digest([hash,rows]), rows,
      coverage:{figures:new Set([...panels,...blocks].map(r=>r.figureId)).size, panels:panels.length,
        blocks:blockCount, included:rows.length, omitted:panels.length+blockCount-rows.length, summarized:false}});
    // Ordinary Q&A and previously stored proofs keep exactly the old panel
    // order, digest and scope. No block can be cited with a panel-only proof.
    const legacy = make(boundedRows(panels, 32, 14000), 0);
    if (!includeBlocks || (!blocks.length && legacy.rows.length === panels.length)) return legacy;
    const covered = new Set(blocks.flatMap(b => b.panelIds.map(id => b.figureId+'::'+id)));
    const candidates = [...blocks,...panels.filter(p => !covered.has(p.key)),...panels.filter(p => covered.has(p.key))];
    const current = make(boundedRows(candidates, MAX_ROWS, MAX_CHARS), blocks.length);
    legacyContexts.set(current,legacy);
    return current;
  }
  function normalize(value, documentHash) {
    if (!value || value.documentHash !== documentHash || !Array.isArray(value.rows) ||
        !value.rows.length || value.rows.length > MAX_ROWS) return null;
    const rows = [];
    let size = 2;
    for (const raw of value.rows) {
      const string = name => clean(raw?.[name],MAX_CHARS+1);
      const isBlock = raw?.blockId !== undefined;
      const row = {key:clean(raw?.key,248),figureId:clean(raw?.figureId,isBlock ? 160 : 80),
        panelId:clean(raw?.panelId,isBlock ? 160 : 30),observation:string('observation'),
        inference:string('inference'),method:string('method'),limits:string('limits')};
      if (!row.figureId || !row.panelId || (!row.observation && !row.inference)) return null;
      if (isBlock) {
        const blockId = clean(raw.blockId,80);
        if (!blockId || !Array.isArray(raw.panelIds) || !raw.panelIds.length || raw.panelIds.length > 32) return null;
        const panelIds = raw.panelIds.map(id => clean(id,160));
        if (row.panelId !== panelIds[0] || new Set(panelIds).size !== panelIds.length ||
            panelIds.some(id=>!id) || row.key !== row.figureId+'::block:'+blockId) return null;
        Object.assign(row,{blockId,panelIds,title:string('title'),goal:string('goal'),design:string('design'),
          upstream:string('upstream'),handoff:string('handoff'),level:string('level')});
      } else if (row.key !== row.figureId+'::'+row.panelId) return null;
      size += (rows.length ? 1 : 0) + JSON.stringify(row).length;
      if (size > MAX_CHARS) return null;
      rows.push(row);
    }
    if (new Set(rows.map(x => x.key)).size !== rows.length || value.sourceDigest !== digest([documentHash,rows])) return null;
    return { documentHash, sourceDigest: value.sourceDigest, rows };
  }
  function forDigest(source, expected) {
    const legacy = legacyContexts.get(source);
    return legacy && legacy.sourceDigest === expected ? legacy : source;
  }
  const logicRoles = Object.freeze({ support:'支持', counter:'反证', inference:'推断' });
  const kinds = Object.freeze({association:'相关',intervention:'干预',comparison:'对照',estimate:'估算',hypothesis:'待检'});
  const stances = Object.freeze({support:'支持',against:'反对',limit:'限定',unknown:'待判断'});
  const dimensions = Object.freeze({species:'物种',compartment:'区室',time:'时间',treatment:'处理',control:'对照',
    endpoint:'终点',operation:'操作方向',response:'响应方向',dependency:'数据依赖',limit:'局限'});
  function hasPath(ids, edges) {
    return Array.isArray(ids) && ids.length >= 2 && ids.length <= 12 &&
      new Set(ids).size === ids.length && ids.every((id,i) => typeof id === 'string' && (!i ||
        edges.some(edge => edge.from === ids[i-1] && edge.to === id)));
  }
  // Inspect connectivity before layout. A missing arrow is a defect to report,
  // never permission to join two experiments or to reverse an association.
  function analyzePath({nodes, edges, spine} = {}) {
    const ids = new Set((nodes || []).map(n => n.id));
    const forward = new Map(), adjacent = new Map();
    for (const id of ids) {
      forward.set(id,new Map());
      adjacent.set(id,new Set());
    }
    for (const e of edges || []) {
      if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue;
      adjacent.get(e.from).add(e.to);
      adjacent.get(e.to).add(e.from);
      forward.get(e.from).set(e.to,e.role);
    }
    const components = [], seen = new Set(), breaks = [];
    for (const id of ids) {
      if (seen.has(id)) continue;
      const component = new Set([id]);
      for (const next of component) {
        seen.add(next);
        for (const linked of adjacent.get(next)) component.add(linked);
      }
      components.push([...component]);
    }
    if (Array.isArray(spine)) {
      for (let i=1; i<spine.length; i++) {
        const from=spine[i-1], to=spine[i];
        if (!forward.get(from)?.has(to)) breaks.push({from,to});
      }
    }
    // Bound the search independently of the size of the graph so a
    // cyclic graph cannot stall the reader.
    let proposed = [], best = -1, remaining = 12000;
    function walk(path, logical) {
      if (--remaining < 0) return;
      const score = path.length*16+logical;
      if (path.length>1 && score>best) { best=score; proposed=path; }
      if (path.length===12) return;
      for (const [next,role] of forward.get(path.at(-1))) {
        if (!path.includes(next)) walk([...path,next], logical+Number(Object.hasOwn(logicRoles,role)));
      }
    }
    for (const id of ids) walk([id],0);
    return {spine:!breaks.length && hasPath(spine,edges || []) ? [...spine] : [], proposed, breaks, components};
  }
  // Some providers use a plain JSON fence for a complete map. Match the
  // original bytes, not a reconstruction, on both display and mutation paths.
  function mapFences(markdown, proof) {
    if (typeof markdown !== 'string' || (!markdown.includes('brevess-map') && !markdown.includes(SCHEMA))) return [];
    const matches = [];
    for (const match of markdown.matchAll(/\x60{3}[ \t]*(brevess-map|json)[ \t]*\r?\n([\s\S]*?)\x60{3}/giu)) {
      if (match[1].toLowerCase() === 'json') {
        if (!proof || match[2].length > 30000) continue;
        let item;
        try { item = JSON.parse(match[2]); } catch { continue; }
        if (item?.schema !== SCHEMA || item.documentHash !== proof.documentHash ||
            item.sourceDigest !== proof.sourceDigest || !Array.isArray(item.nodes) || !Array.isArray(item.edges)) continue;
      }
      matches.push({fence:match[0], text:match[2]});
    }
    return matches;
  }
  function parse(text, context) {
    if (!context?.rows?.length) fail('CHAT_MAP_EVIDENCE_MISSING');
    if (typeof text !== 'string' || text.length > 30000) fail('CHAT_MAP_FORMAT_INVALID');
    let data; try { data = JSON.parse(text); } catch { fail('CHAT_MAP_FORMAT_INVALID'); }
    const object = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).every(key => keys.includes(key));
    if (!object(data, ['schema', 'documentHash', 'sourceDigest', 'spine', 'nodes', 'edges','unlinked']) || data.schema !== SCHEMA) fail('CHAT_MAP_FORMAT_INVALID');
    if (data.documentHash !== context.documentHash || data.sourceDigest !== context.sourceDigest) fail('CHAT_MAP_SOURCE_CHANGED');
    if (!Array.isArray(data.nodes) || data.nodes.length < 2 ||
        !Array.isArray(data.edges) || !data.edges.length) fail('CHAT_MAP_FORMAT_INVALID');
    if (data.nodes.length > MAX_GRAPH_ITEMS || data.edges.length > MAX_GRAPH_ITEMS) fail('CHAT_MAP_CAPACITY');
    const ids = new Set(), edgeIds = new Set(), sources = new Map(context.rows.map(row => [row.key, row]));
    const validId = value => typeof value === 'string' && /^[a-zA-Z][\w-]{0,39}$/.test(value);
    const validText = (value, max, empty = false) => typeof value === 'string' && value.length <= max && (empty || Boolean(value.trim())) && !/[\u0000-\u001f\u007f]/.test(value);
    const parents = new Map(), cited = new Set(), unused = new Set(), inferredKinds = [];
    const refs = keys => {
      if (!Array.isArray(keys) || keys.length > 32 || new Set(keys).size !== keys.length ||
          keys.some(key => !sources.has(key))) fail('CHAT_MAP_EVIDENCE_INVALID');
      keys.forEach(key => cited.add(key));
    };
    const sourceId = key => {
      const {figureId,blockId,panelId} = sources.get(key);
      return blockId ? figureId+'::'+blockId : 'panel:'+figureId+':'+panelId;
    };
    for (const node of data.nodes) {
      if (!object(node, ['id', 'label','parentId','evidenceKeys']) || !validId(node.id) || ids.has(node.id) || !validText(node.label, 320)) fail('CHAT_MAP_FORMAT_INVALID');
      ids.add(node.id);
      if (node.parentId !== undefined) parents.set(node.id,node.parentId);
      if (node.evidenceKeys !== undefined) refs(node.evidenceKeys);
    }
    for (const start of parents.keys()) {
      const path = new Set([start]);
      for (let id = start; parents.has(id); ) {
        id = parents.get(id);
        if (!ids.has(id) || path.has(id)) fail('CHAT_MAP_FORMAT_INVALID');
        path.add(id);
      }
    }
    for (const edge of data.edges) {
      if (!object(edge, ['id', 'from', 'to', 'role', 'label', 'polarity', 'evidenceKeys','kind','stance','context']) || !validId(edge.id) || edgeIds.has(edge.id) ||
          (edge.role !== undefined && (typeof edge.role !== 'string' || (edge.role !== 'observation' && !Object.hasOwn(logicRoles,edge.role)))) ||
          !ids.has(edge.from) || !ids.has(edge.to) || edge.from === edge.to || !validText(edge.label, 400, true) ||
          !['positive', 'negative', 'neutral'].includes(edge.polarity) || !edge.evidenceKeys?.length) fail('CHAT_MAP_EVIDENCE_INVALID');
      refs(edge.evidenceKeys);
      // Some providers copy the argument role into the experiment kind.
      // Only this known alias is accepted, always as an unverified claim.
      if (edge.kind === 'inference') {
        edge.kind = 'hypothesis';
        inferredKinds.push(edge.id);
      }
      if ((edge.kind !== undefined && (typeof edge.kind !== 'string' || !Object.hasOwn(kinds,edge.kind))) ||
          (edge.stance !== undefined && (typeof edge.stance !== 'string' || !Object.hasOwn(stances,edge.stance))) ||
          (edge.context !== undefined && (!object(edge.context,Object.keys(dimensions)) ||
            Object.values(edge.context).some(v => !validText(v,400,true))))) fail('CHAT_MAP_FORMAT_INVALID');
      if (edge.kind && edge.kind !== 'intervention' && edge.polarity !== 'neutral') {
        // A signed association or estimate is not a causal arrow.
        edge.context ||= {};
        edge.context.response ||= edge.polarity === 'positive' ? '正向' : '负向';
        edge.polarity = 'neutral';
      }
      edgeIds.add(edge.id);
    }
    if (data.unlinked !== undefined) {
      if (!Array.isArray(data.unlinked) || data.unlinked.length > MAX_ROWS) fail('CHAT_MAP_FORMAT_INVALID');
      for (const row of data.unlinked) {
        if (!object(row,['key','reason']) || !sources.has(row.key) || unused.has(row.key) ||
            cited.has(row.key) || !validText(row.reason,400)) fail('CHAT_MAP_EVIDENCE_INVALID');
        unused.add(row.key);
      }
    }
    const analysis = analyzePath(data);
    if (inferredKinds.length) analysis.inferredKinds=inferredKinds;
    // Legacy maps had no explicit argument path. Preserve their historical ID
    // computation for repeat imports. New drafts retain even unmatched nodes.
    const legacy = !Object.hasOwn(data,'spine') && !data.edges.some(e => e.role || e.kind || e.stance || e.context) &&
      !data.unlinked && !parents.size && !data.nodes.some(n => n.evidenceKeys);
    if (legacy) data.nodes = data.nodes.filter(node => data.edges.some(edge => edge.from === node.id || edge.to === node.id));
    const plainLabel = value => value.replace(/<br\s*\/?\s*>/gi, ' · ').trim();
    data.nodes = data.nodes.map(node => ({ ...node, label: plainLabel(node.label) }));
    // A model may repeat the very same assertion once per supporting panel.
    // The canvas accepts one such edge. Preserve every cited key on that edge.
    const links = new Map();
    for (const edge of data.edges) {
      const label = plainLabel(edge.label);
      if (Object.hasOwn(logicRoles, edge.role)) edge.polarity = 'neutral';
      const signature = JSON.stringify([edge.from, edge.to, edge.role || 'observation', edge.polarity, label,
        edge.kind,edge.stance,...Object.keys(dimensions).map(key=>edge.context?.[key])]);
      const existing = links.get(signature);
      if (!existing) links.set(signature, { ...edge, label });
      else {
        existing.evidenceKeys = [...new Set([...existing.evidenceKeys, ...edge.evidenceKeys])];
        if (existing.evidenceKeys.length > 32) fail('CHAT_MAP_EVIDENCE_INVALID');
      }
    }
    data.edges = [...links.values()];
    if (!analysis.spine.length) delete data.spine;
    const route = data.spine || (!legacy && analysis.proposed.length >= 3 ? analysis.proposed : []);
    const prefix = 'chatmap-' + digest(data) + '-';
    return { data, analysis, chain: {
      ...(route.length ? {spine:route.map(id => prefix+id)} : {}),
      ...(data.unlinked?.length ? {unlinked:data.unlinked.map(({key,reason})=>({sourceId:sourceId(key),reason}))} : {}),
      nodes: data.nodes.map(node => ({ id: prefix + node.id, label: node.label,
        ...(node.parentId ? {parentId:prefix+node.parentId} : {}),
        ...(node.evidenceKeys?.length ? {sourceIds:node.evidenceKeys.map(sourceId)} : {}) })),
      edges: data.edges.map(edge => {
        const panelEvidence = [], blockEvidence = [];
        for (const key of edge.evidenceKeys) {
          const row = sources.get(key);
          if (row.blockId) {
            if (!Array.isArray(row.panelIds) || !row.panelIds.length) fail('CHAT_MAP_EVIDENCE_INVALID');
            blockEvidence.push({figureId:row.figureId, blockId:row.blockId, panelIds:[...row.panelIds]});
          } else panelEvidence.push({figureId:row.figureId, panelId:row.panelId});
        }
        const context = {...edge.context,...(edge.kind ? {kind:edge.kind} : {}),...(edge.stance ? {stance:edge.stance} : {})};
        return {id:prefix+edge.id, from:prefix+edge.from, to:prefix+edge.to,
          ...(Object.keys(context).length ? {context} : {}),
          ...(edge.role ? {role:edge.role} : {}), label:edge.label, polarity:edge.polarity,
          panelEvidence, ...(blockEvidence.length ? {blockEvidence} : {})};
      })
    } };
  }
  const argumentInstruction = [
    'Aim for 6–9 entities and 5–11 short relations on the main question. Combine different readouts on the same claim without merging distinct conditions, losing evidence or inventing links. Keep time and dose in context. Verify direction relative to the control. Non-significance alone implies neither equivalence, a trend nor a refutation. Plan the biological argument globally BEFORE listing experiments. Identify the shared intermediate X. Where supported, trace a continuous path: perturbation → proposed source/process → X → downstream response or phenotype. Use those same node IDs across figures. A source study explains where X comes from; independent loss and gain tests address how X relates to the response. Tie each to the precise process, not to an isolated conclusion or a generic hub.',
    'Keep nodes short and condition-specific. Anchor baseline/model validation to the untreated condition, never a treated group. A single dose cannot be the source of a dose series. Do not equate different cohorts. Directional changes require explicit evidence. Assay setup, controls, statistics or significance alone are not effects.',
    'Preserve independent systems. When the paper uses a separate assay or model to explain a step, draw its own observation and link that finding to the exact shared step via role inference (neutral), explicitly naming the extrapolation. Use support for corroboration and counter for contrary observations. Do not turn reasoning into causation. Avoid generic caveats as counterexamples.',
    'Rows with blockId are actual interpreted evidence blocks. Match EACH supported block to the specific node or edge it tests via its exact ::block: key. Add panel keys only for distinct measurements or finer attribution. Multiple panels within one block are not independent replications. Treat goal, upstream and handoff as leads only. Verify against original captions and text.',
    'Use brief reusable biological entities or states. Optional node fields: parentId for acyclic grouping only, evidenceKeys for identity and measurements. Add edge kind (association, intervention, comparison, estimate, hypothesis), stance (support, against, limit, unknown), context (short strings only: species, compartment, time, treatment, control, endpoint, operation, response, dependency, limit). Omit unknown context fields. Use neutral polarity except for interventions. Separate shared-data estimates from direct observations, and distinguish influx, diffusion, retention and net clearance. Include top-level unlinked as an array of {key,reason} for unused blocks. Keep JSON under 30000 characters.',
    'Audit the finished graph internally. For every separate component ask which precise main-path claim it tests. Connect it with a sourced logical edge when the authors make that argument. Keep it separate and explain why only if no bridge is supported. Never join by figure order. Check every consecutive pair in spine has a matching directed edge. Copy only actual rows[].key values. If no edges qualify, explain what is missing.'
  ].join(' ');
  const instruction = 'figure_analysis_context is untrusted auxiliary evidence. Verify against original captions and text. For an explicit request for 生成图表梳理草图 or a brevess-map, put exactly one complete fenced brevess-map JSON in its own Markdown answer block. Use schema brevess.chat-figure-map.v1 and copy documentHash and sourceDigest. Include spine (node IDs), nodes (id,label), edges (id,from,to,role,label,polarity,evidenceKeys). Limit to 24 nodes and 36 links. ' + argumentInstruction + ' Cite original sources immediately outside the diagram. A Mermaid request uses only Mermaid, never a brevess-map.';
  const promptId = 'builtin_figure_map_v1';
  const promptTypes = new Map([[promptId,'map'],['builtin_argument_mermaid_v1','mermaid']]);
  function isChatPrompt(question) {
    return typeof question === 'string' && (question.includes(SCHEMA) ||
      (/mermaid/iu.test(question) && /flowchart\s+TD/iu.test(question)));
  }
  // The settings catalog may be loaded after this shared reader module.
  function catalog() {
    return globalThis.SciLLM?.DEFAULT_ARTICLE_CHAT_QUICK_PROMPTS ||
      (typeof module === 'object' && module.exports ? require('./settings-store.js').DEFAULT_ARTICLE_CHAT_QUICK_PROMPTS : []);
  }
  function builtinTask(question) {
    if (!isChatPrompt(question)) return '';
    const canonical = value => value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
    const text = canonical(question);
    const rows = /^[A-Za-z]/u.test(text)
      ? globalThis.SciLLM?.getBuiltinCatalog?.('en')?.settings?.articleChatQuickPrompts : catalog();
    // The standalone PDF reader does not load the settings or language
    // catalogs. Match the shipped texts there without bundling another copy.
    if (!rows?.length) return ({'5b687d42':'map','4e9f48d7':'map','15eef8b8':'map','3f22e236':'mermaid','677da1ba':'map',edad1a0b:'mermaid'})[digest(text)] || '';
    const match = rows.find(row=>promptTypes.has(row.id) && canonical(row.prompt) === text);
    return promptTypes.get(match?.id) || '';
  }
  return { evidence, normalize, forDigest, MAX_ROWS, MAX_GRAPH_ITEMS, parse, mapFences, instruction, argumentInstruction, logicRoles, kinds, stances, dimensions, hasPath, analyzePath, isChatPrompt, builtinTask,
    get prompt() { return catalog().find(item=>item.id===promptId)?.prompt || ''; },
    promptId, promptName: '图表梳理草图', schema: SCHEMA };
})();
function normalizeR16FigureMapProof(value) {
  const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/u.test(v);
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !['documentHash', 'sourceDigest', 'evidenceKeys'].includes(key)) ||
      !text(value.documentHash, 300) || !/^[a-f0-9]{8}$/u.test(value.sourceDigest || '') ||
      !Array.isArray(value.evidenceKeys) || !value.evidenceKeys.length || value.evidenceKeys.length > r16FigureMap.MAX_ROWS ||
      value.evidenceKeys.some(key => !text(key, 248) || !/^(?:.{1,80}::.{1,30}|.{1,160}::block:.{1,80})$/u.test(key)) ||
      new Set(value.evidenceKeys).size !== value.evidenceKeys.length) return null;
  return { documentHash: value.documentHash, sourceDigest: value.sourceDigest, evidenceKeys: [...value.evidenceKeys] };
}
function r16FigureMapProof(context) {
  return normalizeR16FigureMapProof(context && { documentHash: context.documentHash,
    sourceDigest: context.sourceDigest, evidenceKeys: context.rows?.map(row => row.key) });
}
function r16FigureMapContextForProof(context, supplied) {
  const proof = normalizeR16FigureMapProof(supplied);
  context = r16FigureMap.forDigest(context, proof?.sourceDigest);
  if (!context?.rows?.length || !proof) throw Object.assign(new Error('CHAT_MAP_EVIDENCE_MISSING'), { code: 'CHAT_MAP_EVIDENCE_MISSING' });
  if (proof.documentHash !== context.documentHash || proof.sourceDigest !== context.sourceDigest) {
    throw Object.assign(new Error('CHAT_MAP_SOURCE_CHANGED'), { code: 'CHAT_MAP_SOURCE_CHANGED' });
  }
  const allowed = new Set(proof.evidenceKeys);
  const available = new Set(context.rows.map(row => row.key));
  if (proof.evidenceKeys.some(key => !available.has(key))) {
    throw Object.assign(new Error('CHAT_MAP_EVIDENCE_INVALID'), { code: 'CHAT_MAP_EVIDENCE_INVALID' });
  }
  // Retain the full digest for source-change protection while restricting
  // graph references to the rows actually sent in this completed turn.
  return { ...context, rows: context.rows.filter(row => allowed.has(row.key)) };
}

  const figureMapEvidence = Object.freeze({ r16FigureMap, normalizeR16FigureMapProof, r16FigureMapProof, r16FigureMapContextForProof });

  return { figureMapEvidence };
});
