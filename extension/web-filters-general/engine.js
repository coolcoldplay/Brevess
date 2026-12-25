(function(g,factory){const api=factory(g.WFGSchema || (typeof require==='function'?require('./schema.js'):null));if(typeof module==='object')module.exports=api;g.WFGEngine=api;})(globalThis,function(S){
  'use strict';
  const BLOCKED='script,style,noscript,meta,link,template';
  const FIELDS='input,textarea,select,option,[contenteditable]:not([contenteditable="false"])';


  // Only read metadata belonging to a recognized search-result title; never infer a publication date.
  function searchOutlineSpec(doc){
    const u=new URL(doc.URL),host=u.hostname.replace(/^www\./,'');
    if(host==='pubmed.ncbi.nlm.nih.gov'&&u.pathname==='/'&&(u.searchParams.has('term')||u.searchParams.has('page')))return {
      title:'.docsum-title,.results-article .heading-title a',card:'.full-docsum,.docsum-content,.article-overview,article',
      journal:'.full-journal-citation,.docsum-journal-citation',citation:true,pubmed:true
    };
    if(host==='pmc.ncbi.nlm.nih.gov'&&/^\/search\/?$/.test(u.pathname))return {
      title:'.docsum-wrap .docsum-title',card:'.docsum-wrap',journal:'.citation-part:not(.pmcid)',citation:true
    };
    if(/^scholar\.google\.(?:com|[a-z]{2}|(?:com|co)\.[a-z]{2})$/.test(host)&&u.pathname==='/scholar')return {
      title:'.gs_r .gs_rt a',card:'.gs_r',journal:'.gs_a',scholar:true
    };
    if(host==='semanticscholar.org'&&u.pathname.startsWith('/search'))return {
      title:'.cl-paper-title,[data-test-id="paper-link"]',card:'.cl-paper-row,[data-test-id="paper-row"]',
      journal:'.cl-paper-venue,[data-test-id="venue"]',date:'.cl-paper-pub-year,[data-test-id="year"]'
    };
    if(host==='scopus.com'&&u.pathname.includes('/results'))return {
      title:'[data-testid="result-title"],[data-testid="document-title"],a.ddmDocTitle',
      card:'[data-testid="result-item"],[data-testid="record"],tr',
      journal:'[data-testid="source-title"],[data-testid="source-name"],.ddmSourceTitle',date:'[data-testid="publication-year"]'
    };
    if(host==='europepmc.org'&&u.pathname.startsWith('/search'))return {
      title:'[data-testid="article-title"],.search-result-title a,.abs_link',
      card:'.search-result,.search-result-item,.citation,.result,[data-testid="search-result"]',
      journal:'.journal-title,.journal-name,[data-testid="journal-title"],a[href*="JOURNAL:"]',date:'.pub-date,.publication-date'
    };
    if(host==='webofscience.com'&&!/\/full-record(?:\/|$)/i.test(u.pathname)&&
       (/\/(?:summary|summary-results)(?:\/|$)/i.test(u.pathname)||doc.querySelector('app-record')))return {
      wos:true,card:'app-record',
      title:'app-record [data-ta="summary-record-title-link"],app-record [data-ta="summary-record-title"],app-record app-summary-title a,app-record .title,app-record .summary-title,app-record a[href*="/full-record/"]',
      journal:'.source-title,.summary-source-title,[data-ta="summary-record-source-title"],[data-ta="summary-record-journal-name"],a[href*="/publication/"],a[href*="/journal/"]',
      date:'.publication-date,.summary-pubdate,[data-ta="summary-record-pubdate"]'
    };
    if(['biorxiv.org','medrxiv.org'].includes(host)&&u.pathname.startsWith('/search'))return {title:'.highwire-cite-title',card:'.highwire-citation,.search-result',journal:'.highwire-cite-metadata-journal',date:'.highwire-cite-metadata-date,.highwire-cite-metadata-pages',source:host==='biorxiv.org'?'bioRxiv':'medRxiv'};
    if(host==='arxiv.org'&&u.pathname.startsWith('/search'))return {title:'.arxiv-result .title',card:'.arxiv-result',journal:'.journal-ref',date:'.is-size-7',source:'arXiv'};
    return null;
  }
  // Only use a result's own title, identifiers and explicitly labelled cited-by
  // fields. Reference lists, related papers and generic numbers are out of scope.
  function searchCitations(node,card,spec,read){
    const page=new URL(node.ownerDocument.URL),origin=page.origin;
    const link=node.closest('a[href]')||node.querySelector('a[href]');
    const result={origin};
    if(link?.href)try {
      const target=new URL(link.href,origin);
      if(/^(?:(?:pubmed|pmc)\.ncbi\.nlm\.nih\.gov|europepmc\.org|(?:dx\.)?doi\.org)$/.test(target.hostname))
        result.url=target.origin+target.pathname.slice(0,260);
    }catch{}
    if(spec.pubmed){
      const pmid=node.getAttribute('data-article-id')||read('.docsum-pmid,.current-id');
      if(/^[1-9]\d{0,8}$/.test(pmid))result.pmid=pmid;
    }
    const id=node.getAttribute('data-ga-label');
    if(/^PMC[1-9]\d{0,9}$/.test(id))result.pmcid=id;
    const rawDoi=(node.getAttribute('data-doi')||card.getAttribute('data-doi')||
      read('.citation-doi,.highwire-cite-metadata-doi,[data-testid="doi"],.doi')||
      (spec.citation?read(spec.journal).match(/\bdoi:\s*(10\.\S+)/i)?.[1]:'')||'')
      .replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i,'').replace(/\.$/,'');
    if(rawDoi.length<=200&&/^10\.\d{4,9}\/[a-z0-9._;()+:/-]+$/i.test(rawDoi))result.doi=rawDoi;
    const host=page.hostname.replace(/^www\./,'');
    const selector=spec.scholar?'.gs_fl a[href*="cites="]':({
      'semanticscholar.org':'[data-test-id="citation-count"],.cl-paper-stats__citation-count',
      'webofscience.com':'[data-ta="stat-number-citation-related-count"],[data-ta="summary-record-times-cited"],[data-ta="summary-record-citation-count"],.times-cited',
      'scopus.com':'[data-testid="cited-by-count"],.ddmCitationCount',
      'europepmc.org':'[data-testid="citation-count"],.cited-by-count,.citation-count'
    })[host];
    if(selector){
      const match=read(selector).match(/^(?:(?:cited by|times cited|citations?|被引用次数|被引量|被引|引用次数)\s*[:：]?\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\s*(?:citations?|times cited|次))?$/i);
      if(match&&Number.isSafeInteger(Number(match[1].replaceAll(',','')))){
        result.citationCount=Number(match[1].replaceAll(',',''));
        result.citationSource=spec.scholar?'Google Scholar':host;
      }
    }
    return result;
  }
  function searchOutlineMetadata(node,win){
    const spec=searchOutlineSpec(node.ownerDocument);if(!spec||!node.matches(spec.title))return {};
    const card=node.closest(spec.card);if(!card)return {};
    // Responsive layouts often repeat the citation. Read a single visible copy.
    const read=selector=>[...card.querySelectorAll(selector)].map(n=>outlineSourceText(n,win,500)).find(Boolean)||'';
    let journal=read(spec.journal),date=spec.citation?journal:spec.date?read(spec.date):'',month='';
    if(spec.wos){
      // The journal is a label inside a menu trigger, followed by a Material
      // icon. Its drawer also contains JCI (not JIF) and unrelated headings.
      for(const trigger of card.querySelectorAll('[data-ta="jcr-link-menu"],.summary-source-title-link,.source-title-link')){
        if(trigger.closest('[aria-hidden="true"],[hidden],mat-sidenav,[data-wfg-owned],[data-wfe-owned]')||
            !trigger.getClientRects().length)continue;
        const label=outlineSourceText(trigger.querySelector(':scope > span')||trigger,win,500);
        if(label){journal=label;break;}
      }
      journal=journal.replace(/\s*arrow_drop_down\s*$/i,'').trim();
    }else if(spec.pubmed&&card.matches('.article-overview')){
      const heading=node.closest('.full-view,.short-view')||card;
      journal=heading.querySelector('.journal-actions-trigger[title]')?.title?.trim().slice(0,500)||'';
      date=read('.article-source .cit').split(';')[0];
    }else if(spec.citation){
      // Ignore PMC's copy label and dates embedded in the DOI or Epub note.
      const citation=journal.replace(/\.\s+Author manuscript\./i,'.').split(/\bdoi\s*:|\bEpub\b/i)[0];
      const yearAt=citation.search(/\b(?:19|20)\d{2}\b(?!\))/);
      date=yearAt===-1?'':citation.slice(yearAt).split(';')[0];
      journal=(yearAt===-1?citation:citation.slice(0,yearAt)).replace(/[.\s;]+$/,'');
    }else if(spec.scholar){
      // Discard truncated venues, author lists and repository names.
      const match=journal.match(/\s[-–]\s+(.+?),\s*((?:19|20)\d{2})(?:\s+[-–]|$)/u);
      journal=match&&!/…|\.{3}/.test(match[1])?match[1].trim():'';
      month=match?.[2]||'';
    }
    const iso=date.match(/\b((?:19|20)\d{2})[-/.](0?[1-9]|1[0-2])(?:[-/.]\d{1,2})?\b/);
    const names='jan feb mar apr may jun jul aug sep oct nov dec'.split(' '),named=date.match(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b/i),year=date.match(/\b(?:19|20)\d{2}\b/);
    if(iso)month=iso[1]+'-'+iso[2].padStart(2,'0');else if(named&&year)month=year[0]+'-'+String(names.indexOf(named[0].slice(0,3).toLowerCase())+1).padStart(2,'0');
    if(!month&&year&&!spec.source)month=year[0];
    journal=journal.replace(/^Journal(?:\s+reference)?\s*:\s*/i,'').trim()||spec.source||'';
    const serials=[card,...card.querySelectorAll('[data-issn],[data-eissn],[itemprop="issn"]')].slice(0,8);
    const searchIssns=serials.flatMap(el=>[el.getAttribute('data-issn'),el.getAttribute('data-eissn'),
      el.matches('[itemprop="issn"]')?el.getAttribute('content')||outlineSourceText(el,win,12):''])
      .filter(v=>/^\d{4}-?\d{3}[\dx]$/i.test(v)).slice(0,8);
    return {searchPublication:[journal,month].filter(Boolean).join(' · '),
      searchCitation:searchCitations(node,card,spec,read),...(!spec.source?{searchJournal:journal,searchIssns}:{})};
  }

  function colorProtected(el,ancestors=true){for(let n=el;n;n=ancestors&&(n.parentElement||n.getRootNode?.().host)){if(n.nodeType!==1)continue;if(n.matches('[data-wfg-owned],[data-wfg-reading-owned],[data-wfe-owned],input,textarea,select,option,[contenteditable]:not([contenteditable="false"]),canvas,[role="application"]')||/^brevess-(?:panel|sidebar|semantic-find)/.test(n.id)||/password|csrf|token|secret|credential/i.test([n.id,n.getAttribute('name'),n.getAttribute('autocomplete')].filter(Boolean).join(' ')))return true;}return false;}
  const protectedText='[data-sci-plugin-ui],[data-sci-translation],button,[role="button"],img,picture,svg,video,audio,iframe,object,embed';
  // Read every candidate before writing, so inherited colors do not change the matching set.
  function collectColorChanges(roots,op,{window:win,exclude=()=>false,maxNodes=5000}={}){
    S.colorOperation(op);
    const seen=new Set(),blockedAncestors=new Set(),candidates=[],stack=[...roots].reverse(),rootSet=new Set(roots);
    const textFamily=op.fromFamily&&op.properties.length===1&&op.properties[0]==='color';
    let scanned=0;
    while(stack.length){
      const el=stack.pop();
      if(!el||seen.has(el))continue;
      seen.add(el);
      if(++scanned>maxNodes)throw Error('COLOR_SCOPE_LIMIT');
      // Ancestors were already checked when entering this branch. Boundary
      // roots (including hover targets) must still check the entire parent path.
      const boundary=!op.fromFamily||rootSet.has(el);
      const blocked=colorProtected(el,boundary)||textFamily&&(boundary?el.closest(protectedText):el.matches(protectedText))||exclude(el,boundary);
      const st=!blocked&&win.getComputedStyle(el);
      if(blocked||op.fromFamily&&(el.hidden||el.getAttribute('aria-hidden')==='true'||st.display==='none'||st.visibility==='hidden'||st.opacity==='0')){
        for(let p=el.parentElement;p&&!blockedAncestors.has(p);p=p.parentElement)blockedAncestors.add(p);
        continue;
      }
      for(const property of op.properties){
        const source=S.computedRGBA(st.getPropertyValue(property));
        if(op.fromFamily?S.colorFamily(source)===op.fromFamily:S.sameColor(source,op.from))candidates.push({el,property,source});
      }
      for(let i=el.children.length-1;i>=0;i--)stack.push(el.children[i]);
    }
    const writes=[],sourceColors=new Map(),value=S.rgbaCSS(op.to);
    for(const {el,property,source}of candidates){
      if(['color','fill','stroke'].includes(property)&&blockedAncestors.has(el))continue;
      writes.push([el,property,value]);
      if(op.fromFamily){
        const key=source.join(',');
        sourceColors.set(key,(sourceColors.get(key)||0)+1);
      }
    }
    const result={writes,scanned};
    if(op.fromFamily)result.sourceColors=[...sourceColors].sort((a,b)=>b[1]-a[1]).slice(0,12);
    return result;
  }

  // The preview and the saved reader share a style ledger. Mark only properties
  // this condition owns so later page edits and unrelated layout rules survive.
  function writeColorChanges(result,op,styles,write) {
    let changed=0;
    for(const [el,key,value] of result.writes) {
      const old=el.style.getPropertyValue(key),existing=styles.get(el)?.has(key);
      write(el,key,value);
      if(!existing&&op.fromFamily){
        const record=styles.get(el).get(key);
        record.familyValue=record.written;
      }
      if(el.style.getPropertyValue(key)!==old)changed++;
    }
    return changed;
  }
  function releaseFamilyColors(styles,branches) {
    for(const [el,props] of styles) {
      if(branches&&!branches.some(root=>root.contains(el)))continue;
      for(const [key,r] of props) {
        if(!r.familyValue||r.familyValue!==r.written)continue;
        if(el.style.getPropertyValue(key)===r.written&&el.style.getPropertyPriority(key)===(r.writtenPriority??r.priority)){
          if(r.before)el.style.setProperty(key,r.before,r.beforePriority??r.priority);
          else el.style.removeProperty(key);
        }
        props.delete(key);
      }
      if(!props.size)styles.delete(el);
    }
  }

  // CSS pseudo-classes do not cause DOM mutations. Only re-evaluate branches
  // under the pointer or focus, once per frame, and detach on undo/navigation.
  function watchFamilyColors(doc,entries,{styles,write,read,enabled,before,after,failed}) {
    if(!entries.length)return null;
    const pending=new Set(),win=doc.defaultView;
    let frame=0;
    const flush=()=>{
      frame=0;
      const branches=[...pending].filter(el=>el.isConnected);
      pending.clear();
      if(!enabled()||!branches.length)return;
      before();
      try{
        releaseFamilyColors(styles,branches);
        for(const {op,roots} of entries){
          const local=branches.filter(el=>roots.some(root=>root.contains(el)));
          if(local.length)writeColorChanges(read(local,op),op,styles,write);
        }
      }catch(error){failed(error);}
      finally{after();}
    };
    const inspect=event=>{
      if(!enabled()||event.target?.nodeType!==1)return;
      if(event.type==='transitionend'&&(event.propertyName!=='color'||styles.get(event.target)?.get('color')?.familyValue))return;
      if(colorProtected(event.target)||event.target.closest('[data-sci-plugin-ui],[data-sci-translation]'))return;
      const link=event.target.closest('a,li,[role="link"]');
      const el=link&&entries.some(({roots})=>roots.some(root=>root.contains(link)))?link:event.target;
      if(el===doc.body||el===doc.documentElement||!entries.some(({roots})=>roots.some(root=>root.contains(el))))return;
      pending.add(el);
      if(!frame)frame=win.requestAnimationFrame(flush);
    };
    const events=['pointerover','pointerout','focusin','focusout','transitionend'];
    for(const action of events)doc.addEventListener(action,inspect,true);
    return ()=>{
      for(const action of events)doc.removeEventListener(action,inspect,true);
      if(frame)win.cancelAnimationFrame(frame);
      pending.clear();
    };
  }

  function outlineSourceText(node,win,max=150){let value='',stack=[node],visited=0;while(stack.length&&value.length<max){const n=stack.pop();if(++visited>5000)throw Error('OUTLINE_OUTPUT_LIMIT');if(n.nodeType===3){value+=' '+n.textContent;continue;}if(n.nodeType!==1||n.matches(BLOCKED+','+FIELDS+',button,[role="button"],[data-wfg-owned],[data-wfg-reading-owned],[data-wfe-owned]')||/password|csrf|token|secret|credential/i.test([n.id,n.getAttribute('name'),n.getAttribute('autocomplete')].filter(Boolean).join(' ')))continue;const st=win.getComputedStyle(n);if(n.hidden||n.getAttribute('aria-hidden')==='true'||st.display==='none'||st.visibility==='hidden')continue;for(let i=n.childNodes.length-1;i>=0;i--)stack.push(n.childNodes[i]);}return value.replace(/\s+/g,' ').trim().replace(/(?:Bearer\s+)[\w.+\/-]+/gi,'[credential redacted]').replace(/\b(?:api[_-]?key|csrf|token|password|secret)\s*[:=]\s*\S+/gi,'[credential redacted]').slice(0,max);}
  function collectOutlineEntries(roots,op,{window:win,exclude=()=>false,read}={}){
    const x=S.outlineExtraction(op.extraction),entries=[];let chars=0;
    if(roots.length>200)throw Error('OUTLINE_ITEM_LIMIT');if(roots.some(n=>roots.some(p=>p!==n&&p.contains(n))))throw Error('OUTLINE_NESTED_ITEMS');
    const blocked=n=>{for(let p=n;p;p=p.parentElement){if(exclude(p)||p.matches(BLOCKED+','+FIELDS+',button,[role="button"],[data-wfg-owned],[data-wfg-reading-owned],[data-wfe-owned]')||/^brevess-(?:panel|sidebar)/.test(p.id)||/password|csrf|token|secret|credential/i.test([p.id,p.getAttribute('name'),p.getAttribute('autocomplete')].filter(Boolean).join(' '))||p.hidden||p.getAttribute('aria-hidden')==='true')return true;const st=win.getComputedStyle(p);if(st.display==='none'||st.visibility==='hidden')return true;}return false;};
    for(const root of roots){if(blocked(root)||x.exclude.some(s=>root.matches(s)))continue;const excluded=n=>x.exclude.some(s=>{for(let p=n;p&&p!==root;p=p.parentElement)if(p.matches(s))return true;return false;});
      const clipped=new WeakSet();const text=n=>{let value='',stack=[n],visited=0;while(stack.length&&value.length<=2400){const el=stack.pop();if(++visited>5000)throw Error('OUTLINE_OUTPUT_LIMIT');if(el.nodeType===3){const remaining=2401-value.length;if(el.textContent.length>=remaining)clipped.add(n);value+=' '+el.textContent.slice(0,remaining);continue;}if(el.nodeType!==1||blocked(el)||excluded(el))continue;for(let i=el.childNodes.length-1;i>=0;i--)stack.push(el.childNodes[i]);}if(stack.length||value.length>=2400)clipped.add(n);return value.replace(/\s+/g,' ').trim().replace(/(?:Bearer\s+)[\w.+\/-]+/gi,'[credential redacted]').replace(/\b(?:api[_-]?key|csrf|token|password|secret)\s*[:=]\s*\S+/gi,'[credential redacted]').slice(0,2400);};
      const select=selector=>selector===':scope'?[root]:[...root.querySelectorAll(selector)].filter(n=>root.contains(n));
      const values=new Map();for(const field of x.fields){const nodes=select(field.selector).filter(n=>!blocked(n)&&!excluded(n));if(nodes.length>80)throw Error('OUTLINE_FIELD_LIMIT');const parts=nodes.map(node=>({node,text:text(node)})).filter(v=>v.text);if(field.required&&!parts.length)throw Error('OUTLINE_FIELD_REQUIRED:'+field.key);values.set(field.key,parts);}
      const titleParts=[];for(const key of x.title){const parts=values.get(key);if(parts.length>1)throw Error('OUTLINE_FIELD_AMBIGUOUS:'+key);if(parts[0])titleParts.push(parts[0].text);}
      const body=x.body.flatMap(key=>values.get(key).map(value=>({...value,fieldKey:key}))).sort((a,b)=>a.node===b.node?0:a.node.compareDocumentPosition(b.node)&4?-1:1);const title=(titleParts.join(' · ')||body[0]?.text||text(root)).slice(0,180);if(!title)continue;
      const parent=entries.length;entries.push({node:root,title,fullText:titleParts.join(' · ')||body[0]?.text||title,textTruncated:titleParts.length?x.title.some(key=>values.get(key).some(v=>clipped.has(v.node))):clipped.has(body[0]?.node||root),level:1,parent:null});
      if (x.summary?.length) {
        const metadata = x.summary.map(key => {
          const field = x.fields.find(spec => spec.key === key);
          const parts = values.get(key);
          const value = parts.map(v => v.text).join(' · ');
          const label = field.label || key;
          const text = value.length > 150 ? value.slice(0,149)+'…' : value;
          chars += label.length + text.length;
          return {key,label,text};
        });
        entries[parent].summary = metadata;
      }
      const seen=new Set(),children=[];for(const part of body){if(seen.has(part.node)||part.node===root)continue;seen.add(part.node);children.push({...part,title:part.text.slice(0,180),fullText:part.text,textTruncated:clipped.has(part.node),level:2,parent});}
      if(x.headings){const headings=select(x.headings).filter(n=>!blocked(n)&&!excluded(n));if(headings.length>500)throw Error('OUTLINE_OUTPUT_LIMIT');for(const node of headings){if(seen.has(node)||node===root)continue;seen.add(node);const value=text(node);if(value)children.push({node,title:value.slice(0,180),fullText:value,textTruncated:clipped.has(node),level:Math.min(6,3+Math.max(0,Number(node.localName.slice(1))||1)-1),parent,fieldKey:'heading'});}}
      children.sort((a,b)=>a.node===b.node?0:a.node.compareDocumentPosition(b.node)&4?-1:1);entries.push(...children);
    }
    for(const item of entries){item.textTruncated=!!item.textTruncated||item.fullText.length>=2400;item.fullText=item.fullText.slice(0,2400);chars+=item.fullText.length;if(entries.length>500||chars>100000)throw Error('OUTLINE_OUTPUT_LIMIT');item.quote=read(item.node,150);if(!item.quote)throw Error('OUTLINE_SOURCE_UNREAD');}
    if(!entries.length)throw Error('OUTLINE_NO_MATCHES');return entries;
  }
  function create({document:doc,getURL=()=>doc.location.href,shadow=el=>el.shadowRoot,closedCapable=false,abstractReceipt=null,onChange=()=>{},limit=30000}){
    const win=doc.defaultView; let session=(crypto.randomUUID?.() ?? globalThis.BrevessDocumentUuid()),href=getURL(),serial=0,records=[],lookup=new Map(),ids=new WeakMap(),pinned=new Map(),active=null,version=0,timer=null,destroyed=false;
    let contentVersions=new WeakMap(),contentSerial=0;const observed=new WeakSet(),observers=[],outlineSnapshots=new Map(); let boundary={},indexTruncated=false,report=null,indexVersion=-1,selectorCache=new WeakMap(),siblingCache=new WeakMap();
    function own(el){for(let n=el;n; n=n.parentElement||n.getRootNode?.().host){if(n.nodeType===1&&(n.hasAttribute('data-wfg-owned')||n.hasAttribute('data-wfe-owned')||/^brevess-(?:panel|sidebar|semantic-find)/.test(n.id)))return true;}return false;}
    function redact(s,max=1200){return String(s||'').replace(/(?:Bearer\s+)[\w.+\/-]+/gi,'[credential redacted]').replace(/\b(?:api[_-]?key|csrf|token|password|secret)\s*[:=]\s*\S+/gi,'[credential redacted]').replace(/\b[A-Za-z0-9_\-]{48,}\b/g,'[opaque value redacted]').slice(0,max);}
    function sensitive(el){return el.matches(FIELDS)||/password|csrf|token|secret|credential/i.test([el.id,el.getAttribute('name'),el.getAttribute('autocomplete')].filter(Boolean).join(' '));}
    function localSelector(el,root){if(selectorCache.has(el))return selectorCache.get(el);if(el.id&&el.id.length<80&&!/token|secret|csrf|password/i.test(el.id)){const s='#'+win.CSS.escape(el.id);if(root.querySelectorAll(s).length===1){selectorCache.set(el,s);return s;}}let part=el.localName;if(!/^[a-z][\w-]*$/i.test(part))throw Error('UNSUPPORTED_NODE');const parent=el.parentElement||root;if(!siblingCache.has(parent)){const counts=new Map(),indices=new WeakMap();for(const n of parent.children){counts.set(n.localName,(counts.get(n.localName)||0)+1);indices.set(n,counts.get(n.localName));}siblingCache.set(parent,{counts,indices});}const info=siblingCache.get(parent);if(info.counts.get(part)>1)part+=':nth-of-type('+info.indices.get(el)+')';const result=el.parentElement?localSelector(el.parentElement,root)+' > '+part:part;selectorCache.set(el,result);return result;}
    function frameKey(){return win===win.top?'top':S.safeURL(getURL());}
    function dirty(ms=[]){ms=ms.filter(m=>m.type!=='attributes'||m.oldValue!==m.target.getAttributeNS(m.attributeNamespace,m.attributeName));if(!ms.length)return;version++;const stamp=++contentSerial;for(const m of ms){for(let n=m.target.nodeType===1?m.target:m.target.parentElement;n;n=n.parentElement||n.getRootNode?.().host)contentVersions.set(n,stamp);}if(active&&!timer)timer=setTimeout(()=>{timer=null;refresh();},180);}
    function cursorOnlyMutation(m){if(m.type!=='attributes'||m.attributeName!=='style')return false;const shape=value=>{const style=doc.createElement('span').style;style.cssText=value||'';return [...style].filter(k=>k!=='cursor').sort().map(k=>[k,style.getPropertyValue(k),style.getPropertyPriority(k)]);};return JSON.stringify(shape(m.oldValue))===JSON.stringify(shape(m.target.getAttribute('style')));}
    // The existing figure magnifier hides/restores the cursor on hover. That does
    // not change source content, dimensions or the styles exposed to the model.
    function relevantMutation(m){if(cursorOnlyMutation(m)||own(m.target.nodeType===1?m.target:m.target.parentElement))return false;if(m.type==='childList'){const nodes=[...m.addedNodes,...m.removedNodes];if(nodes.length&&nodes.every(n=>n.nodeType===1&&own(n)))return false;}return true;}
    function observe(root){if(observed.has(root))return;observed.add(root);const ob=new win.MutationObserver(ms=>{const relevant=ms.filter(relevantMutation);if(relevant.length)dirty(relevant);});ob.observe(root,{subtree:true,childList:true,characterData:true,attributes:true,attributeOldValue:true});observers.push(ob);}
    function getShadow(el){try{return shadow(el);}catch{return null;}}
    function checkPage(){if(href!==getURL()){const undone=undo();href=getURL();session=(crypto.randomUUID?.() ?? globalThis.BrevessDocumentUuid());ids=new WeakMap();contentVersions=new WeakMap();pinned.clear();version++;onChange({type:'navigation',undo:undone});}return href;}
    function flushMutations(){for(const ob of observers){const ms=ob.takeRecords().filter(relevantMutation);if(ms.length)dirty(ms);}}
    function scan(force=false){checkPage();flushMutations();if(!force&&indexVersion===version)return records;records=[];lookup=new Map();selectorCache=new WeakMap();siblingCache=new WeakMap();boundary={shadowRoots:0,closedRoots:0,frames:[],canvas:0,redacted:0};indexTruncated=false;observe(doc);
      const stack=[{el:doc.documentElement,parent:null,roots:[],root:doc,hidden:false,private:false}];
      while(stack.length){const ctx=stack.pop(),el=ctx.el;if(!el||own(el)||el.matches(BLOCKED))continue;if(records.length>=limit){indexTruncated=true;break;}
        const style=win.getComputedStyle(el),hidden=ctx.hidden||el.hidden||style.display==='none'||style.visibility==='hidden'||el.getAttribute('aria-hidden')==='true',priv=ctx.private||sensitive(el);let id=ids.get(el);if(!id){id='n'+(++serial);ids.set(el,id);}const selector=localSelector(el,ctx.root);
        const r={id,parent:ctx.parent,tag:el.localName,role:redact(el.getAttribute('role')||''),hidden,redacted:hidden||priv,target:{frame:frameKey(),roots:ctx.roots,selector},el};records.push(r);lookup.set(id,r);if(r.redacted)boundary.redacted++;
        if(el.localName==='canvas')boundary.canvas++;if(['iframe','frame'].includes(el.localName))boundary.frames.push({id,url:S.safeURL(el.src||'about:blank'),note:'separate frame; coverage reported by broker'});
        const sr=getShadow(el);if(sr){boundary.shadowRoots++;if(sr.mode==='closed')boundary.closedRoots++;observe(sr);const roots=[...ctx.roots,selector];for(let i=sr.children.length-1;i>=0;i--)stack.push({el:sr.children[i],parent:id,roots,root:sr,hidden,private:priv});}
        for(let i=el.children.length-1;i>=0;i--)stack.push({el:el.children[i],parent:id,roots:ctx.roots,root:ctx.root,hidden,private:priv});
      }
      indexVersion=version;return records;
    }
    function direct(r){if(r.redacted)return '';return redact([...r.el.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join(' ').replace(/\s+/g,' ').trim()).slice(0,180);}
    function safeText(el,max=1200){let text='';const stack=[el];while(stack.length&&text.length<max){const n=stack.pop();if(n.nodeType===3){text+=' '+n.textContent;continue;}if(n.nodeType!==1||own(n)||n.matches(BLOCKED)||sensitive(n))continue;const st=win.getComputedStyle(n);if(n.hidden||st.display==='none'||st.visibility==='hidden'||n.getAttribute('aria-hidden')==='true')continue;for(let i=n.childNodes.length-1;i>=0;i--)stack.push(n.childNodes[i]);}return redact(text.replace(/\s+/g,' ').trim(),max).slice(0,max);}
    // Share this index across pagination and searches. Inline markup stays with its
    // paragraph, and later parts of a long paragraph keep the original DOM target.
    let textIndex;
    function bodyTextIndex() {
      if(textIndex?.version===version) return textIndex;
      const items=[],byId=new Map(),serials=new Map();let size=0,truncated=indexTruncated,owner=null,parts=[];
      const flush=()=>{
        if(!owner||!parts.length)return;
        const text=redact(parts.join('').replace(/\s+/g,' ').trim(),Infinity);parts=[];
        for(let i=0;i<text.length;i+=1100) {
          if(size>=3000000){truncated=true;break;}
          const n=serials.get(owner.id)||0, part=text.slice(i,i+1100);serials.set(owner.id,n+1);
          const item={id:n?owner.id+'.'+n:owner.id,text:part,tag:owner.tag,target:owner.target,textTruncated:false};
          items.push(item);byId.set(item.id,item);size+=part.length;
        }
      };
      const candidates=records.filter(r=>!r.redacted&&r.el.matches('main,article,[role="main"]')).map(r=>r.el);
      const primary=candidates.filter(el=>!el.parentElement?.closest('main,article,[role="main"]'));
      const stack=(primary.length?primary:[doc.body||doc.documentElement]).slice().reverse().map(node=>({node,block:null}));
      while(stack.length&&size<3000000){const {node,block}=stack.pop();
        if(node.nodeType===3){if(!block)continue;if(block!==owner){flush();owner=block;}parts.push(node.nodeValue);continue;}
        if(node.nodeType!==1)continue;
        const r=lookup.get(ids.get(node)); if(!r||r.redacted||node.matches('button,nav,[role="navigation"],svg,canvas'))continue;
        if(node.localName==='br'){if(parts.length)parts.push(' ');continue;}
        const next=!block||/^(article|main|section|div|p|h[1-6]|li|td|th|figcaption|blockquote|pre|dt|dd|caption|summary)$/.test(r.tag)?r:block;
        const sr=getShadow(node);if(sr)for(let i=sr.childNodes.length-1;i>=0;i--)stack.push({node:sr.childNodes[i],block:next});
        for(let i=node.childNodes.length-1;i>=0;i--)stack.push({node:node.childNodes[i],block:next});
      }
      flush();truncated ||= !!stack.length;
      // Unrelated page mutations can change the DOM version during a long answer.
      // Advance the body revision only if the actual readable passages or their targets changed.
      const unchanged=textIndex?.truncated===truncated && items.length===textIndex.items.length && items.every((p,i)=>{
        const old=textIndex.items[i];
        return p.id===old.id && p.text===old.text && p.target.selector===old.target.selector && canonical(p.target.roots)===canonical(old.target.roots);
      });
      const bodyVersion=(textIndex?.bodyVersion||0)+(unchanged?0:1);
      textIndex={items,byId,version,bodyVersion,truncated};return textIndex;
    }
    function summary(r){const {id,parent,tag,role,hidden,redacted,target}=r;return {id,parent,tag,role,hidden,redacted,target,text:direct(r)};}
    function focusRecord(el){if(!el?.isConnected||own(el)||el.matches(BLOCKED))throw Error('ELEMENT_GONE_OR_PROTECTED');let hidden=false,priv=false;for(let n=el;n;n=n.parentElement||n.getRootNode?.().host){const st=win.getComputedStyle(n);hidden=hidden||n.hidden||st.display==='none'||st.visibility==='hidden'||n.getAttribute('aria-hidden')==='true';priv=priv||sensitive(n);}let id=ids.get(el);if(!id){id='n'+(++serial);ids.set(el,id);}const roots=[];for(let root=el.getRootNode();root.host;root=root.host.getRootNode())roots.unshift(localSelector(root.host,root.host.getRootNode()));return {id,parent:ids.get(el.parentElement)||null,tag:el.localName,role:redact(el.getAttribute('role')||''),hidden,redacted:hidden||priv,target:{frame:frameKey(),roots,selector:localSelector(el,el.getRootNode())},el};}
    function describeElement(el){scan();const r=focusRecord(el);pinned.set(r.id,el);const result=query('inspect',{session,id:r.id});const classes=[...el.classList].filter(c=>/^[a-zA-Z][a-zA-Z0-9_-]{1,50}$/.test(c)&&!/(active|selected|hover|focus|token|secret)/i.test(c)).slice(0,3);const selector=classes.length?el.localName+classes.map(c=>'.'+win.CSS.escape(c)).join(''):(el.parentElement?localSelector(el.parentElement,el.getRootNode())+' > '+el.localName:result.target.selector);return {...result,session,similarTarget:{...result.target,selector}};}
    function overview(){scan(true);
      // A child frame with a complete, empty text index is not a source of
      // passages. Do not classify an unavailable or truncated index as empty.
      const body = win !== win.top ? bodyTextIndex() : null;
      return {session,url:S.safeURL(href),frame:frameKey(),version,
        ...(body && !body.truncated && !body.items.length ? {emptyBody:true} : {}),total:records.length,truncated:indexTruncated,limit,coverage:{...boundary,closedShadowCapability:closedCapable,unavailable:['unloaded content','canvas drawing objects','browser UI',...(!closedCapable?['closed roots not exposed in this context']:[])]},sample:records.filter(r=>/^(h[1-6]|main|article|nav|table|form)$/.test(r.tag)).slice(0,12).map(summary)};}
    function briefRecord(r){const attributes={};if(!r.redacted)for(const key of ['id','class','role','aria-label']){const v=r.el.getAttribute(key);if(v!==null)attributes[key]=redact(v,200);}return {...summary(r),text:r.redacted?'':safeText(r.el,160),attributes};}
    function matchingGroup(r,scope){if(r.redacted||r.el.getRootNode()!==scope.el.getRootNode())return null;const classes=[...r.el.classList].filter(c=>/^[a-zA-Z][a-zA-Z0-9_-]{1,46}$/.test(c)&&!/(active|selected|hover|focus|token|secret|password)/i.test(c)).slice(0,3);if(!classes.length)return null;const candidate={...r.target,selector:scope.target.selector+' '+r.tag+classes.map(c=>'.'+win.CSS.escape(c)).join('')};let nodes;try{nodes=resolve(candidate);}catch{return null;}if(!nodes.includes(r.el)||nodes.length<2||nodes.some(n=>focusRecord(n).redacted))return null;return {target:candidate,matches:nodes.length,scopeTarget:scope.target,ids:nodes.slice(0,80).map(n=>focusRecord(n).id),complete:!indexTruncated&&nodes.length<=80};}
    function structure(r){
      const brief=x=>{const result=briefRecord(x),group=matchingGroup(x,r);return group?{...result,matchingGroup:group}:result;};
      const children=records.filter(x=>x.parent===r.id),siblings=r.parent?records.filter(x=>x.parent===r.parent&&x.id!==r.id):[],ancestors=[];let current=lookup.get(r.parent),more=0;
      while(current&&ancestors.length<3){ancestors.push(brief(current));current=lookup.get(current.parent);}if(current)more=1;
      const byParent=new Map(),documentOrder=new Map();for(const [i,x]of records.entries()){documentOrder.set(x.id,i);if(x.redacted)continue;const list=byParent.get(x.parent)||[];list.push(x);byParent.set(x.parent,list);}
      const descendants=[],queue=r.redacted?[]:(byParent.get(r.id)||[]).map(x=>({x,depth:1}));let eligible=0,depthTruncated=false;
      for(let i=0;i<queue.length;i++){const {x,depth}=queue[i];eligible++;if(descendants.length<24)descendants.push({...brief(x),depth});const next=byParent.get(x.id)||[];if(depth<4)for(const child of next)queue.push({x:child,depth:depth+1});else if(next.length)depthTruncated=true;}
      descendants.sort((a,b)=>documentOrder.get(a.id)-documentOrder.get(b.id));
      return {ancestors,children:children.slice(0,8).map(brief),siblings:siblings.slice(0,6).map(brief),descendants,descendantDepthLimit:4,descendantCountLimit:24,descendantsTruncated:indexTruncated||depthTruncated||eligible>24,omitted:{ancestors:more,children:Math.max(0,children.length-8),siblings:Math.max(0,siblings.length-6),descendants:Math.max(0,eligible-24)}};
    }
    function evidenceShape(r,kind){const x={id:r.id,parent:r.parent??null,tag:r.tag,role:r.role||'',hidden:!!r.hidden,redacted:!!r.redacted,target:r.target,text:String(r.text||'')};if(kind==='brief')x.attributes=r.attributes||{};if(kind==='inspect')Object.assign(x,{contentVersion:r.contentVersion??null,attributes:r.attributes||{},styles:r.styles||{},children:r.children||[],childrenTruncated:!!r.childrenTruncated});return x;}
    function canonical(value){if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';return JSON.stringify(value);}
    function verifyRecords(entries){if(!Array.isArray(entries)||entries.length>1024)throw Error('SOURCE_REVALIDATION_LIMIT');for(const entry of entries){const expected=entry?.record,kind=entry?.kind,error=entry?.selection?'SOURCE_TARGET_CHANGED':'SOURCE_EVIDENCE_CHANGED';if(!expected?.id||!['summary','brief','inspect'].includes(kind))throw Error('SOURCE_EVIDENCE_CHANGED');let r=lookup.get(expected.id);try{if(!r&&pinned.has(expected.id))r=focusRecord(pinned.get(expected.id));if(!r?.el?.isConnected)throw Error(error);const actual=kind==='inspect'?query('inspect',{session,id:r.id}):kind==='brief'?briefRecord(r):summary(r);if(expected.matchingGroup){const group=expected.matchingGroup,nodes=resolve(group.target);if(nodes.length!==group.matches||canonical(nodes.slice(0,80).map(n=>focusRecord(n).id))!==canonical(group.ids))throw Error(error);}const resolved=resolve(expected.target);if(resolved.length!==1||resolved[0]!==r.el||canonical(evidenceShape(expected,kind))!==canonical(evidenceShape(actual,kind)))throw Error(error);}catch{throw Error(error);}}return {session,version,verified:true};}
    function query(name,args={}){if(name==='overview')return overview();scan();if(args.session!==session)throw Error('DOCUMENT_CHANGED');if(name==='verifyRecords')return verifyRecords(args.records);
      if(name==='planTargets'){
        if(!Array.isArray(args.targets)||args.targets.length>40)throw Error('SOURCE_REVALIDATION_LIMIT');
        const selected=(args.selectedIds||[]).map(id=>{const node=lookup.get(id)?.el||pinned.get(id);if(!node?.isConnected)throw Error('SOURCE_TARGET_CHANGED');return node;});
        const near=(a,b)=>{if(a===b)return true;for(let n=a.parentElement,depth=1;n&&depth<=4;n=n.parentElement,depth++){if(/^(body|html)$/.test(n.localName))break;if(n===b)return true;}return false;};
        let count=0;const groups=args.targets.map(target=>{S.target(target);const nodes=resolve(target);if(!nodes.length)throw Error('SOURCE_TARGET_CHANGED');if(nodes.length>80||(count+=nodes.length)>256)throw Error('SOURCE_REVALIDATION_LIMIT');
          const ids=nodes.map(n=>focusRecord(n).id),old=args.previous?.find(x=>canonical(x.target)===canonical(target));
          if(args.previous&&(!old||canonical(old.ids)!==canonical(ids)))throw Error('SOURCE_TARGET_CHANGED');
          const items=nodes.map(n=>{const r=focusRecord(n);pinned.set(r.id,n);const record=query('inspect',{session,id:r.id});return {...record,matchingGroup:{target:S.clone(target),scopeTarget:S.clone(target),matches:ids.length,ids:ids.slice(),complete:true}};});
          return {target:S.clone(target),ids,items,...(args.selectedIds?{selectionRelated:nodes.some(n=>selected.some(el=>near(n,el)||near(el,n)))}:{})};});return {session,version,groups};
      }

      if(['readText','findText','inspectText'].includes(name)) {
        const index=bodyTextIndex();
        if(name==='inspectText') {
          const passage=index.byId.get(args.id); if(passage)return passage;
          const node=lookup.get(args.id);if(!node||node.redacted)throw Error('ELEMENT_GONE');
          return {id:node.id,text:safeText(node.el),target:node.target};
        }
        const offset=args.offset??0,size=args.limit??40;
        if(!Number.isInteger(offset)||offset<0||!Number.isInteger(size)||size<1||size>80)throw Error('INVALID_PAGE');
        let items=index.items;
        if(name==='findText') {if(typeof args.query!=='string'||!args.query||args.query.length>200)throw Error('INVALID_QUERY');const q=args.query.toLowerCase();items=items.filter(r=>r.text.toLowerCase().includes(q));}
        return {session,version,bodyVersion:index.bodyVersion,total:items.length,offset,next:offset+size<items.length?offset+size:null,truncated:index.truncated,items:items.slice(offset,offset+size)};
      }
      if(name==='inspect'){const r=lookup.get(args.id)||(pinned.has(args.id)?focusRecord(pinned.get(args.id)):null);if(!r)throw Error('ELEMENT_GONE');const rect=r.el.getBoundingClientRect(),attrs={};for(const k of ['id','class','role','aria-label','alt','title','type','colspan','rowspan']){const v=r.el.getAttribute(k);if(!r.redacted&&v!==null&&!/token|secret|csrf|password/i.test(v))attrs[k]=redact(v).slice(0,200);}for(const k of ['href','src']){const v=r.el.getAttribute(k);if(!r.redacted&&v)try{const u=new URL(v,href);if(['https:','http:','file:'].includes(u.protocol))attrs[k]=S.safeURL(u.href);}catch{}}
        const st=win.getComputedStyle(r.el),styles={};for(const p of ['display','position','width','height','font-family','font-size','font-weight','line-height','color','background-color','grid-template-columns','flex-direction','gap'])styles[p]=redact(st.getPropertyValue(p));return {...summary(r),contentVersion:contentVersions.get(r.el)||0,text:r.redacted?'':safeText(r.el),attributes:attrs,layout:{x:Math.round(rect.x),y:Math.round(rect.y),width:Math.round(rect.width),height:Math.round(rect.height)},styles,similarTarget:(()=>{const classes=[...r.el.classList].filter(c=>/^[a-zA-Z][a-zA-Z0-9_-]{1,50}$/.test(c)&&!/(active|selected|hover|focus|token|secret)/i.test(c)).slice(0,3);return {...r.target,selector:classes.length?r.tag+classes.map(c=>'.'+win.CSS.escape(c)).join(''):(r.el.parentElement?localSelector(r.el.parentElement,r.el.getRootNode())+' > '+r.tag:r.target.selector)};})(),structure:structure(r),children:records.filter(x=>x.parent===r.id).slice(0,80).map(x=>x.id),childrenTruncated:records.filter(x=>x.parent===r.id).length>80};}
      const offset=args.offset??0,size=args.limit??40;if(!Number.isInteger(offset)||offset<0||!Number.isInteger(size)||size<1||size>80)throw Error('INVALID_PAGE');let items=records;
      if(name==='find'){if(typeof args.query!=='string'||!args.query||args.query.length>200)throw Error('INVALID_QUERY');const q=args.query.toLowerCase();items=items.filter(r=>r.tag===q||direct(r).toLowerCase().includes(q)||r.role.toLowerCase()===q);}
      else if(name!=='read')throw Error('UNKNOWN_TOOL');return {session,total:items.length,offset,next:offset+size<items.length?offset+size:null,truncated:indexTruncated,items:items.slice(offset,offset+size).map(summary)};
    }
    function resolve(t){S.target(t);if(t.frame!==frameKey())throw Error('WRONG_FRAME');let root=doc;for(const s of t.roots){const hosts=root.querySelectorAll(s);if(hosts.length!==1)throw Error('SHADOW_HOST_AMBIGUOUS');root=getShadow(hosts[0]);if(!root)throw Error('SHADOW_ROOT_UNAVAILABLE');}return [...root.querySelectorAll(t.selector)].filter(el=>!own(el)&&!el.matches(BLOCKED));}
    function safeTarget(el,op){if(el===doc.documentElement||el===doc.body){if(op.type!=='replaceColor'&&(op.type!=='style'||Object.keys(op.styles).some(k=>!['color','background-color','font-family','font-size','font-weight','line-height','letter-spacing','word-spacing'].includes(k))))throw Error('ROOT_LAYOUT_PROTECTED');}if(el.matches('input[type=password],input[type=hidden],script,style,meta,link'))throw Error('PROTECTED_NODE');if(op.type!=='replaceColor'&&op.type!=='style'&&op.type!=='hide'&&op.type!=='show'&&el.matches(FIELDS))throw Error('FORM_STRUCTURE_PROTECTED');}
    function normalizePlan(input){
      const plan=S.validate(input);checkPage();scan();if(plan.operations.some(op=>!['style','outline','hide','show'].includes(op.type)))return plan;
      const operations=[],resolved=[];for(const op of plan.operations){let nodes=null;if(['style','outline'].includes(op.type)&&op.target.frame===frameKey()&&!/\[style\b|:(hover|focus|active|checked)\b/.test(op.target.selector)){nodes=resolve(op.target);if(!nodes.length)nodes=null;}
        let index=nodes?operations.findIndex((old,i)=>old.type===op.type&&resolved[i]?.length===nodes.length&&nodes.every(n=>resolved[i].includes(n))&&(op.type!=='outline'||old.label===op.label&&old.placement===op.placement)):-1;
        if(index>=0&&op.type==='style'&&operations.slice(index+1).some(x=>x.type!=='outline'))index=-1;
        if(index>=0){operations[index]=op.type==='style'?{...op,styles:{...operations[index].styles,...op.styles}}:op;resolved[index]=nodes;}else{operations.push(op);resolved.push(nodes);}
      }return S.validate({...plan,operations});
    }
    function analyse(plan,initial) {
      S.validate(plan);scan();
      return plan.operations.map((op,i)=>{
        try {
          const nodes=resolve(op.target);
          for(const el of nodes)safeTarget(el,op);
          const base={operation:i,type:op.type,selector:op.target.selector};
          if(op.type==='replaceColor'&&op.fromFamily){
            const result=colorChanges(nodes,op),matches=new Set(result.writes.map(row=>row[0])).size;
            if(initial&&i===0)initial.colors=result;
            return {...base,matches,unmatched:!matches,scanned:result.scanned,sourceColors:result.sourceColors};
          }
          return {...base,matches:nodes.length,unmatched:!nodes.length};
        }catch(e){return {operation:i,type:op.type,matches:0,error:e.message};}
      });
    }
    function newTransaction(plan){return {plan:S.clone(plan),styles:new Map(),orders:new Map(),created:[],done:new Map(),outlines:new Map(),signatures:new Map(),groupLabels:new Map(),counts:[],conflicts:[],url:href,session};}
    function writeStyle(tx,el,key,value){let props=tx.styles.get(el);if(!props){props=new Map();tx.styles.set(el,props);}let r=props.get(key);const current=el.style.getPropertyValue(key),priority=el.style.getPropertyPriority(key);if(r&&(current!==r.written||priority!==r.priority)){tx.conflicts.push('PAGE_STYLE_CHANGED:'+key);return;}if(!r){r={before:current,beforePriority:priority,written:null,priority:'important'};props.set(key,r);}if(!win.CSS.supports(key,value))throw Error('CSS_UNSUPPORTED:'+key);el.style.setProperty(key,value,'important');r.written=el.style.getPropertyValue(key);r.priority=el.style.getPropertyPriority(key);}
    function created(tx,tag='div'){const el=doc.createElement(tag);el.setAttribute('data-wfg-owned','projection');tx.created.push(el);return el;}
    function same(a,b){return a.length===b.length&&a.every((v,i)=>v===b[i]);}
    function order(tx,parent,desired){const current=[...parent.childNodes];let r=tx.orders.get(parent);if(r&&!same(current,r.written)){const known=current.filter(n=>r.written.includes(n));if(!same(known,r.written)){tx.conflicts.push('PAGE_ORDER_CHANGED');return false;}const added=current.filter(n=>!r.written.includes(n));r.before.push(...added);}if(!r){r={before:current,written:null};tx.orders.set(parent,r);}if(!same(current,desired)){for(const n of desired)parent.append(n);}r.written=[...parent.childNodes];return true;}
    function childrenSort(tx,el,op){const all=[...el.childNodes],children=[...el.children].filter(e=>!own(e));const key=n=>safeText(op.by===':scope'?n:n.querySelector(op.by)||doc.createElement('span'),240);let sorted;
      if(op.type==='reorder'){const rank=n=>{const i=op.order.findIndex(s=>n.matches(s));return i<0?op.order.length:i;};sorted=children.slice().sort((a,b)=>rank(a)-rank(b));}
      else{sorted=children.slice().sort((a,b)=>{const x=key(a),y=key(b);let c=op.numeric?((Number.parseFloat(x.replace(/[^\d.\-]/g,''))||0)-(Number.parseFloat(y.replace(/[^\d.\-]/g,''))||0)):x.localeCompare(y,undefined,{numeric:true});return op.descending?-c:c;});}
      let j=0;const desired=all.map(n=>children.includes(n)?sorted[j++]:n);const moved=order(tx,el,desired);if(op.type==='group'&&moved){const groups=[];for(const n of sorted){const k=key(n);if(!groups.length||groups.at(-1).label!==k)groups.push({label:k,count:0,node:n});groups.at(-1).count++;}tx.groupLabels.get(el)?.remove();const label=created(tx);tx.groupLabels.set(el,label);label.textContent='分组：'+groups.map(g=>g.label+' ('+g.count+')').join(' · ');el.before(label);for(const group of groups)writeStyle(tx,group.node,'border-top','2px solid #6b879f');}
    }
    function colorChanges(roots,op){
      if(indexTruncated)throw Error('COLOR_SCOPE_LIMIT');
      for(const n of roots)safeTarget(n,op);
      return collectColorChanges(roots,op,{window:win,exclude:(el,boundary)=>el.matches(BLOCKED)||boundary&&(own(el)||focusRecord(el).redacted)});
    }
    function execute(tx,initial){
      scan();
      const counts=[],families=[];
      const write=(el,key,value)=>writeStyle(tx,el,key,value);
      if(tx.stopColors){
        tx.stopColors();tx.stopColors=null;
        releaseFamilyColors(tx.styles);
      }
      tx.plan.operations.forEach((op,i)=>{let done=tx.done.get(i);if(!done){done=new WeakSet();tx.done.set(i,done);}let nodes=resolve(op.target);let changed=0,colorAudit;
        if(op.type==='pubmedAbstracts'){
          if(!abstractReceipt)throw Error('PUBMED_RESULTS_REQUIRED');
          const receipt=abstractReceipt();
          counts.push({operation:i,type:op.type,matches:receipt.total,changed:0,abstracts:receipt,unmatched:!receipt.total});return;
        }
        if(op.type==='replaceColor'){
          tx.colorMatches??=new Map();
          const result=i===0&&initial?.colors||colorChanges(nodes,op);
          let matched=tx.colorMatches.get(i);
          if(!matched||op.fromFamily){matched=new Set();tx.colorMatches.set(i,matched);}
          if(op.fromFamily){
            families.push({op,roots:nodes});
            colorAudit={scanned:result.scanned,sourceColors:result.sourceColors};
          }
          changed=writeColorChanges(result,op,tx.styles,write);
          for(const [el]of result.writes)matched.add(el);
          nodes=[...matched].filter(el=>el.isConnected);
        }
        else if(op.type==='outline'&&op.placement==='sidebar'){for(const node of nodes)safeTarget(node,op);const projected=op.extraction?collectOutlineEntries(nodes,op,{window:win,exclude:n=>own(n)||sensitive(n),read:safeText}):null;const signature=JSON.stringify(projected?projected.map(x=>[focusRecord(x.node).id,x.title,x.level]):nodes.map(node=>[focusRecord(node).id,safeText(node,150)]));if(tx.outlines.get(i)!==signature){tx.outlines.set(i,signature);changed++;}}
        else if(op.type==='outline') { let outline=tx.outlines.get(i);if(!outline&&nodes.length){const box=created(tx,'nav');box.setAttribute('aria-label',op.label);box.style.cssText='border:1px solid #9ab;padding:12px;background:#f6faff;color:#16324a;';const title=created(tx,'strong');title.textContent=op.label;box.append(title);(doc.body||doc.documentElement).prepend(box);outline={box,links:new Map()};tx.outlines.set(i,outline);}if(outline){for(const [node,b]of outline.links)if(!nodes.includes(node)){b.remove();outline.links.delete(node);changed++;}for(const n of nodes){safeTarget(n,op);let b=outline.links.get(n);if(!b){b=created(tx,'button');b.type='button';b.style.cssText='display:block;margin:6px 0;color:#17496a;background:#fff;border:1px solid #9ab;cursor:pointer';b.onclick=()=>n.scrollIntoView({block:'center',behavior:'smooth'});outline.links.set(n,b);changed++;}const label=safeText(n,150)||n.localName;if(b.textContent!==label){b.textContent=label;changed++;}}const desired=nodes.map(n=>outline.links.get(n));if(!same([...outline.box.querySelectorAll('button')],desired)){for(const b of desired)outline.box.append(b);changed++;}} }
        else for(const el of nodes){safeTarget(el,op);const structural=['sort','group','reorder'].includes(op.type);let signatures=tx.signatures.get(i);if(!signatures){signatures=new WeakMap();tx.signatures.set(i,signatures);}const currentChildren=[...el.children].filter(n=>!own(n));if(done.has(el)&&(!structural||same(signatures.get(el)||[],currentChildren)))continue;
          if(op.type==='style')for(const [k,v]of Object.entries(op.styles))writeStyle(tx,el,k,v);
          if(op.type==='hide')writeStyle(tx,el,'display','none');
          if(op.type==='show'){writeStyle(tx,el,'display',el.localName==='tr'?'table-row':el.localName==='td'?'table-cell':'block');writeStyle(tx,el,'visibility','visible');}
          if(op.type==='collapse'){const b=created(tx,'button');b.type='button';b.textContent='展开：'+op.label;let collapsed=true;const initial=win.getComputedStyle(el).display;writeStyle(tx,el,'display','none');el.before(b);b.onclick=()=>{collapsed=!collapsed;writeStyle(tx,el,'display',collapsed?'none':initial==='none'?'block':initial);b.textContent=(collapsed?'展开：':'折叠：')+op.label;};}
          if(['sort','group','reorder'].includes(op.type))childrenSort(tx,el,op);
          if(op.type==='generatedText'){const box=created(tx,'aside');box.textContent='AI 生成的显示文本（原文保留）：'+op.text;box.style.cssText='border-left:3px solid #477a96;padding:12px;background:#edf5fb;color:#123;white-space:pre-wrap;';el.after(box);}
          done.add(el);if(structural)signatures.set(el,[...el.children].filter(n=>!own(n)));changed++;
        }
        const observed=nodes.slice(0,12).map(el=>{const st=win.getComputedStyle(el),computed={};for(const k of op.type==='replaceColor'?op.properties:Object.keys(op.styles||{display:'',visibility:''}))computed[k]=st.getPropertyValue(k);return {selector:op.target.selector,connected:el.isConnected,computed};});counts.push({operation:i,type:op.type,...colorAudit,matches:nodes.length,changed,unmatched:!nodes.length,observed,observationsTruncated:nodes.length>12});
      });
      tx.stopColors=watchFamilyColors(doc,families,{
        styles:tx.styles,write,read:colorChanges,enabled:()=>!destroyed&&active===tx&&href===getURL(),
        before:flushMutations,after:()=>{for(const observer of observers)observer.takeRecords();},
        failed:error=>onChange({type:'failed',error:error.message,undo:undo()})
      });
      for(const [el,props]of tx.styles)for(const [key,r]of props)if(el.isConnected&&(el.style.getPropertyValue(key)!==r.written||el.style.getPropertyPriority(key)!==r.priority))tx.conflicts.push('PAGE_STYLE_CHANGED:'+key);tx.counts=counts;for(const ob of observers)ob.takeRecords();if(counts.some(c=>c.changed))version++;report={session,operations:counts,conflicts:[...new Set(tx.conflicts)],verified:counts.every(c=>c.matches>0&&(!c.abstracts||!c.abstracts.failed))&&tx.conflicts.length===0,mode:report?.mode||'preview'};return report;
    }
    function undo(){flushMutations();outlineSnapshots.clear();if(!active)return {restored:0,conflicts:[]};const tx=active;active=null;tx.stopColors?.();let restored=0;const conflicts=[];for(const el of tx.created)el.remove();for(const [parent,r] of [...tx.orders].reverse()){if(same([...parent.childNodes],r.written.filter(n=>!tx.created.includes(n)))){for(const n of r.before.filter(n=>!tx.created.includes(n)))parent.append(n);restored++;}else conflicts.push('PAGE_ORDER_CHANGED');}
      for(const [el,props]of tx.styles)for(const [key,r]of props){if(el.style.getPropertyValue(key)===r.written&&el.style.getPropertyPriority(key)===r.priority){if(r.before)el.style.setProperty(key,r.before,r.beforePriority);else el.style.removeProperty(key);restored++;}else conflicts.push('PAGE_STYLE_CHANGED:'+key);}for(const ob of observers)ob.takeRecords();if(restored||tx.created.length)version++;report=null;return {restored,conflicts:[...new Set(conflicts)]};}
    function apply(plan,expectedSession,mode='preview',guard=null){checkPage();if(expectedSession!==session)throw Error('DOCUMENT_CHANGED');scan();if(guard){if(guard.session!==session)throw Error('DOCUMENT_CHANGED');if(!guard.allowRefresh||!guard.records?.length){if(guard.version!==version)throw Error('SOURCE_DOCUMENT_CHANGED');}if(guard.allowRefresh)verifyRecords(guard.records);}const initial=active?null:{};const summary=analyse(plan,initial);if(summary.some(x=>x.error))throw Error(summary.find(x=>x.error).error);undo();active=newTransaction(plan);report={mode};try{return execute(active,initial);}catch(e){const rolled=undo();throw Error(e.message+'; rolled back '+rolled.restored);}}
    function refresh(){if(destroyed)return;checkPage();if(active)try{const tx=active;const r=execute(tx);onChange({type:'dynamic',report:r});}catch(e){const rolled=undo();onChange({type:'failed',error:e.message,undo:rolled});}}
    function pick(callback,onError=()=>{}){const handler=e=>{const el=e.composedPath().find(n=>n.nodeType===1&&!own(n));if(!el||own(e.target))return;e.preventDefault();e.stopImmediatePropagation();doc.removeEventListener('click',handler,true);try{scan();const r=focusRecord(el);pinned.set(r.id,el);if(pinned.size>100)pinned.delete(pinned.keys().next().value);callback({...query('inspect',{session,id:r.id}),session,focusedOutsideIndex:!lookup.has(r.id)});}catch(error){onError(error);}};doc.addEventListener('click',handler,true);return ()=>doc.removeEventListener('click',handler,true);}
function headingGroups(){
 const groupRoot=['article','main','[role="main"]'].find(selector=>doc.querySelectorAll(selector).length===1)||'';
 const scope=groupRoot?doc.querySelector(groupRoot):doc, groups=[];
 for(let level=1;level<=6;level++){
   const tag='h'+level,nodes=Array.from(scope.querySelectorAll(tag)).filter(el=>!el.closest('aside,nav,footer,form,[hidden],[aria-hidden="true"]')&&!own(el)&&!focusRecord(el).redacted);
   const samples=nodes.map(el=>safeText(el,140)).filter(Boolean);
   if(samples.length)groups.push({level,selector:(groupRoot?groupRoot+' ':'')+tag,count:samples.length,titles:samples.slice(0,24)});
 }
 return groups;
}
function outlineProjection(){
      const spec=searchOutlineSpec(doc);
      if(spec?.wos&&!active){
        // The results arrive in batches. Indexing the entire Angular shell,
        // JCR drawers and frames for every append delays the native sidebar.
        checkPage();observe(doc);flushMutations();
        if(indexVersion!==version){selectorCache=new WeakMap();siblingCache=new WeakMap();}
      }else scan();
      const groups=[];let remaining=500,omitted=0;if(active)active.plan.operations.forEach((op,i)=>{if(op.type!=='outline'||op.placement!=='sidebar')return;const items=[];if(op.extraction){const rows=collectOutlineEntries(resolve(op.target),op,{window:win,exclude:n=>own(n)||sensitive(n),read:safeText});for(const [index,row]of rows.entries()){if(remaining--<=0){omitted++;continue;}const r=focusRecord(row.node),id='wfg:'+active.plan.id+':'+i+':'+r.id+':'+(row.fieldKey||'item');items.push({id,title:row.title,fullText:row.fullText,textTruncated:row.textTruncated,...(row.summary?{summary:row.summary}:{}),quote:row.quote,level:row.level,target:r.target,...searchOutlineMetadata(row.node,win),...(row.parent===null?{}:{parentId:items[row.parent]?.id}),fieldKey:row.fieldKey||'item'});}groups.push({operation:i,label:op.label,items,extraction:true});return;}for(const el of resolve(op.target)){const r=focusRecord(el);if(r.redacted||el.closest('aside,nav,footer,form,[hidden],[aria-hidden="true"]'))continue;if(remaining--<=0){omitted++;continue;}const title=safeText(el,150)||r.tag;items.push({id:'wfg:'+active.plan.id+':'+i+':'+r.id,title,quote:title,level:/^h[1-6]$/.test(r.tag)?Number(r.tag.slice(1)):1,target:r.target,...searchOutlineMetadata(el,win)});}groups.push({operation:i,label:op.label,items});});
      if(!groups.length&&spec){
        const items=[],seenCards=new Set();
        for(const el of doc.querySelectorAll(spec.title)){
          const card=el.closest(spec.card);
          if(!card||seenCards.has(card)||own(el)||sensitive(el))continue;
          if(spec.wos){
            const primary='[data-ta="summary-record-title-link"],app-summary-title a';
            if(el.closest('mat-sidenav,nav,aside,footer')||(!el.matches(primary)&&card.querySelector(primary)))continue;
          }
          const r=focusRecord(el);
          if(r.redacted)continue;
          const title=safeText(el,spec.wos?500:150);
          if(!title)continue;
          seenCards.add(card);
          if(remaining--<=0){omitted++;continue;}
          items.push({id:'search:'+r.id,title,quote:title,level:1,target:r.target,...searchOutlineMetadata(el,win)});
        }
        // An empty Angular shell must not show filters or the site's header as papers.
        if(items.length||spec.wos)groups.push({operation:0,label:'检索结果',items});
      }
      const snapshot=new Map(groups.flatMap(group=>group.items).map(item=>[item.id,JSON.stringify({target:item.target,quote:item.quote})]));outlineSnapshots.set(version,snapshot);while(outlineSnapshots.size>8)outlineSnapshots.delete(outlineSnapshots.keys().next().value);return {session,version,groups,omitted,searchResults:!!groups.length&&!!spec,temporary:true};}
function locateOutline(ref){const expected=outlineSnapshots.get(ref.version)?.get(ref.id);const projection=outlineProjection();if(ref.session!==session||!expected)throw Error('OUTLINE_DOCUMENT_CHANGED');const item=projection.groups.flatMap(g=>g.items).find(i=>i.id===ref.id);if(!item||expected!==JSON.stringify({target:item.target,quote:item.quote}))throw Error('OUTLINE_ITEM_CHANGED');const nodes=resolve(item.target).filter(n=>safeText(n,item.id.startsWith('search:')&&searchOutlineSpec(doc)?.wos?500:150)===item.quote);if(nodes.length!==1)throw Error('OUTLINE_ITEM_AMBIGUOUS');nodes[0].scrollIntoView({block:'center',behavior:'instant'});return {located:true,target:item.target,revalidated:ref.version!==version};}
    const navigation=setInterval(checkPage,350);
    return {archivePresentation:()=>active && active.url===getURL() ? {styles:active.styles,orders:active.orders,created:active.created} : null,normalizePlan,headingGroups,outlineProjection,locateOutline,describeElement,resolve,query,analyse,apply,undo,refresh,pick,locate(target,quote,kind='text'){if(typeof quote!=="string"||!quote.trim())throw Error("QUOTE_REQUIRED");const nodes=resolve(target).filter(el=>{if(kind!=='description')return bodyTextIndex().items.some(r=>lookup.get(r.id.split('.')[0])?.el===el&&r.text.includes(quote))||safeText(el).includes(quote);const r=focusRecord(el);pinned.set(r.id,el);const detail=query('inspect',{session,id:r.id});return !detail.redacted&&JSON.stringify({tag:detail.tag,role:detail.role||'',attributes:detail.attributes||{},layout:detail.layout||null,styles:detail.styles||null,pixelsProvided:false}).includes(quote);});if(nodes.length!==1)throw Error("CITATION_GONE_OR_AMBIGUOUS");nodes[0].scrollIntoView({block:"center",behavior:"instant"});return {located:true,target};},commit(){if(active){report.mode='applied';return report;}throw Error('NO_PREVIEW');},previewPlan:()=>active?S.clone(active.plan):null,status:()=>report,session:()=>{checkPage();return session;},destroy(){destroyed=true;clearInterval(navigation);clearTimeout(timer);observers.forEach(o=>o.disconnect());return undo();}};
  }
  return {create,collectColorChanges,writeColorChanges,releaseFamilyColors,watchFamilyColors,collectOutlineEntries,outlineSourceText,searchOutlineMetadata};
});
