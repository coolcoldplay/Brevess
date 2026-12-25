// Structured, local-only import. Never trust supplied HTML, paths, workspace
// identities or draft mutations. Rebuild everything through the normal models.
(function (root) {
  'use strict';
  const S = root.SciLLM;
  const text = (v, max = 4000) => {
    if (typeof v !== 'string' || !v.trim() || v.length > max || v.includes('\0')) throw Error('精读资料缺字段或超过长度限制');
    return v.trim();
  };
  function rows(a, max) {
    if (!Array.isArray(a) || !a.length || a.length > max) throw Error('资料数量不在允许范围');
    return a;
  }
  const check = (ok, label) => { if (!ok) throw Error('请核对' + label); };
  const esc = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"','&quot;');
  const short = s => s.replace(/\s+/gu, ' ').slice(0, 390);
  function offline(d, binding, figures, paragraphs) {
    const metadata = encodeURIComponent(JSON.stringify({...binding, schemaVersion:1, savedAt:new Date().toISOString(),
      complete:false, missingResources:['精读选段与选图。完整排版、附件、表格及公式请核对原文。']}));
    let section = '';
    const body = paragraphs.map(p => {
      const h = p.sectionTitle === section ? '' : '<h2>'+esc(p.sectionTitle)+'</h2>';
      section = p.sectionTitle;
      return h+'<p id="'+esc(p.paragraphId)+'" data-brevess-paragraph="'+esc(p.paragraphId)+'">'+esc(p.text)+'</p>';
    }).join('');
    const images = figures.map(f => '<figure id="'+esc(f.anchorId)+'"><h2>'+esc(f.figureLabel)+'</h2><img data-brevess-figure-id="'+esc(f.figureId)+'" alt="'+esc(f.figureLabel)+'" src="'+f.analysisImages[0].dataUrl+'"><figcaption>'+esc(f.caption)+'</figcaption></figure>').join('');
    return '<!doctype html><html><head><meta charset="utf-8"><meta name="brevess-offline-snapshot" content="'+metadata+'"><title>'+esc(d.title)+'</title>'+
      '<style>body{margin:0;color:#19323b;background:#fcfdfb}article{max-width:760px;padding:32px 6%;margin:auto;font:18px/1.7 Georgia,serif}header,aside,figcaption,h2{font:15px/1.6 system-ui;color:#45606c}header,h2{color:#067666;font-weight:650}aside{margin-top:18px;padding:12px;background:#eef6f3}h1{font-size:32px;line-height:1.25}h2{font-size:21px;margin:24px 0 6px}figure{margin:20px 0}img{max-width:100%;height:auto}</style></head><body><article><header>'+
      esc(d.journal)+' · '+esc(d.year)+' · DOI '+esc(d.doi)+'</header><h1>'+esc(d.title)+'</h1><figcaption>'+esc(d.authors)+'</figcaption><aside>本地导入的 PMC 精读材料 · 仅含所选正文和图版，图在文末。引文、表格、公式和附件请核对在线原文。</aside><h2>Abstract</h2><p>'+esc(d.abstract)+'</p>'+body+images+'</article></body></html>';
  }
  function argumentMap(draft, edges, blocks) {
    const F = S.r16FigureMap, proof = F.evidence(draft);
    const keys = new Map(proof.rows.map(r => [r.blockId,r.key])), nodes = [];
    function node(label) {
      text(label,100);
      let n = nodes.find(n => n.label === label);
      if (!n) { n = {id:'n'+(nodes.length+1),label}; nodes.push(n); }
      return n.id;
    }
    const used = new Set();
    const links = rows(edges,36).map(([a,b,label,ids,kind,stance,role,limit],i) => {
      const refs = text(ids,500).split(/\s+/).map(id => {
        check(keys.has(id) && blocks.has(id),'证据编号 '+id);
        used.add(id);
        return blocks.get(id);
      });
      const collect = key => short([...new Set(refs.map(r => r[key]))].join(' · '));
      return {id:'e'+(i+1),from:node(a),to:node(b),label:text(label,100),kind:text(kind),role:text(role),stance:text(stance),
        polarity:'neutral',evidenceKeys:refs.map(r => keys.get(r.id)),
        context:{treatment:collect('condition'),endpoint:collect('method'),response:collect('observation'),
          dependency:collect('cluster'),limit:limit ? short(text(limit)) : collect('limit')}};
    });
    check(used.size===blocks.size,'单篇图未挂接的证据块');
    const jsonText = JSON.stringify({schema:'brevess.chat-figure-map.v1',documentHash:proof.documentHash,sourceDigest:proof.sourceDigest,nodes,edges:links});
    F.parse(jsonText,proof);
    return S.applyFigureWorkspaceMutation(draft,{type:'append_chat_mechanism',expectedRevision:draft.revision,
      jsonText,figureMapEvidence:S.r16FigureMapProof(proof)});
  }
  async function prepare(d) {
    check(d?.schema==='brevess.study.v1','精读文件版本');
    check(/^https:\/\/pmc\.ncbi\.nlm\.nih\.gov\/articles\/PMC[0-9]{1,12}\/?$/.test(text(d.url,150)),'PMC 链接');
    check(/^\d{1,10}$/.test(text(d.pmid)) && /^10\.\d{4,9}\/[^\s<>"']+$/i.test(text(d.doi,255)),'PMID 和 DOI');
    text(d.title,1000); text(d.abstract,40000); text(d.journal,256); text(d.authors,20000); text(d.year,4);
    const ids = new Set();
    const paragraphs = rows(d.paragraphs,3000).map((p,index) => {
      let paragraphId = text(p.paragraphId,250);
      if (!/^[\w.-]+$/.test(paragraphId) || ids.has(paragraphId)) paragraphId = 'local-paragraph-'+index;
      check(!ids.has(paragraphId),'重复段落'); ids.add(paragraphId);
      const sectionTitle = text(p.section || '正文',1000);
      return {paragraphId,index,sectionTitle,displaySectionTitle:sectionTitle,text:text(p.text,50000)};
    });
    const documentHash = await S.wbSha256(new TextEncoder().encode(paragraphs.map(p=>p.text).join('\n')));
    const identity = await S.createArticleWorkspaceIdentity({canonicalUrl:d.url,doi:d.doi,title:d.title,contentHash:documentHash});
    const {workspaceId, canonicalUrl} = identity;
    const binding = {workspaceId,canonicalUrl,documentHash,documentId:'pmid:'+d.pmid,workspaceGeneration:1};
    const blocks = new Map(), figures = rows(d.figures,50).map(f => {
      const figureId = text(f.figureId,50), anchorId = text(f.anchorId,120);
      check(/^figure-\d+$/.test(figureId) && /^[\w.-]+$/.test(anchorId) && !ids.has(figureId),'图号');
      ids.add(figureId);
      const dataUrl = text(f.image,12000000);
      check(/^data:image\/(?:jpeg|webp|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(dataUrl),'内嵌原图');
      const panelHints = new Set();
      for (const row of rows(f.blocks,60)) {
        const id = text(row.id,48);
        check(/^[A-Za-z]\w{0,47}$/.test(id) && !blocks.has(id),'重复证据编号');
        const panelIds = rows(row.panelIds?.length ? row.panelIds : ['ALL'],36).map(p => {
          check(/^(?:[A-Za-z]\d{0,2}|ALL)$/.test(text(p,5)),'Panel 编号');
          panelHints.add(p); return p;
        });
        const fields = Object.fromEntries(['title','condition','method','observation','conclusion','limit','cluster'].map(k => [k,text(row[k])]));
        blocks.set(id,{id,figureId,panelIds,...fields});
      }
      return {figureId,figureLabel:text(f.label,64),anchorId,caption:text(f.caption,50000),panelHints:[...panelHints],isSupplemental:false,analysisImages:[{dataUrl}]};
    });
    let draft = S.createFigureWorkspaceDraft(figures.map(({analysisImages,...rest})=>rest));
    draft.binding = binding;
    for (const b of blocks.values()) {
      draft = S.applyFigureWorkspaceMutation(draft,{type:'add_manual_evidence_block',figureId:b.figureId,
        createMissingPanels:true,expectedRevision:draft.revision,block:{id:b.id,panelIds:b.panelIds,
          title:short(b.title),method:short(b.method+' · '+b.condition),observation:short(b.observation),
          conclusion:short(b.conclusion),upstreamContext:short(b.cluster+' · '+b.limit)}});
    }
    draft = argumentMap(draft,d.edges,blocks);
    const note = {templateId:'basic_research',valuesByTemplate:{basic_research:{
      research_background:text(d.background),scientific_questions:text(d.question),experimental_design:text(d.design),
      main_findings:text(d.note),limitations:text(d.limitations),open_questions:text(d.question),transferable_ideas:text(d.ideas)}}};
    const meta = [['citation_journal_title',d.journal],['citation_publication_date',d.year],...d.authors.split(', ').map(a=>['citation_author',a])];
    const bibliography = {...S.extractArticleBibliography({head:{querySelectorAll:()=>meta.map(([name,content])=>({getAttribute:k=>({name,content})[k]}))}},{canonicalUrl}),workspaceId};
    const common = {documentHash,documentId:binding.documentId,paragraphs};
    const values = {
      'article/structure.json':{...common,title:d.title,canonicalUrl,url:canonicalUrl,doi:d.doi,pmid:d.pmid,abstract:d.abstract,publisherFamily:'pmc'},
      'article/paragraphs.json':common,'article/bibliography.json':bibliography,
      'article/offline-snapshot.html':offline(d,binding,figures,paragraphs),
      'annotations/literature-note.json':note,'figures/inventory.json':{figures},'figures/workspace-draft.json':draft
    };
    return {identity,assets:Object.entries(values).map(([relativePath,content])=>({relativePath,content}))};
  }
  async function insert(store, prepared) {
    const expectedLocal = await store.captureRestoreBaseline(prepared.identity.workspaceId);
    check(!expectedLocal.workspace && !expectedLocal.tombstones.length && !expectedLocal.assets.length && !expectedLocal.turns.length,
      '本地已有或曾删除的工作区，本次未覆盖');
    return store.commitRestoreIfUnchanged({...prepared,expectedLocal});
  }
  root.BrevessStudyFile = {prepare,insert};
})(globalThis);
