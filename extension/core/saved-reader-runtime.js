(function(root,factory){
  const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;
  Object.assign(root.SciLLM||(root.SciLLM={}),api);
})(globalThis,function(){
  'use strict';
  const fail=()=>{throw Object.assign(new Error('本机文献版本已变化，请重新打开。'),{code:'SAVED_READER_CONTEXT_CHANGED'});};
  const bindingKeys=['workspaceId','workspaceGeneration','documentHash'];
  function assertSavedReaderMessage(message,identity){
    for(const value of [message?.workspaceId,message?.workspace?.workspaceId,message?.workspaceTarget?.workspaceId])
      if(value&&value!==identity.workspaceId)fail();
    for(const value of [message?.documentId,message?.document?.documentId])
      if(value&&value!==identity.documentId)fail();
    for(const value of [message?.workspaceGeneration,message?.workspaceTarget?.workspaceGeneration])
      if(value&&Number(value)!==identity.workspaceGeneration)fail();
    return true;
  }
  function createSavedReaderOwnerGuard({chromeApi,sender,store}){
    let pinned=null;
    return async function current(){
      const api=globalThis.SciLLM,base=chromeApi.runtime.getURL('');
      const parsed=api.parseOfflineArticleReaderUrl(sender?.url,base);
      if(!parsed||sender.id!==chromeApi.runtime.id||sender.frameId!==0||!Number.isInteger(sender.tab?.id)||!sender.documentId)fail();
      const receipt=async()=>{
        const tab=await chromeApi.tabs.get(sender.tab.id);
        if(tab?.url!==parsed.readerUrl)fail();
        const value=await chromeApi.tabs.sendMessage(sender.tab.id,{action:'validateSavedArticleReader'},
          {frameId:0,documentId:sender.documentId});
        if(!value?.success||value.navigationIdentity!==parsed.readerUrl||value.binding?.workspaceId!==parsed.workspaceId||
          (parsed.workspaceGeneration!==null&&value.binding.workspaceGeneration!==parsed.workspaceGeneration))fail();
        return value.binding;
      };
      const before=await receipt();
      if(pinned&&bindingKeys.some(key=>before[key]!==pinned[key]))fail();
      const workspace=await store.getWorkspace(parsed.workspaceId);
      const structure=await store.getAsset(parsed.workspaceId,'article/structure.json');
      if(!workspace||workspace.deletionPending||Number(workspace.workspaceGeneration||1)!==before.workspaceGeneration||
        !structure||Number(structure.workspaceGeneration||1)!==before.workspaceGeneration||
        !structure.content?.documentId||structure.content.documentHash!==before.documentHash)fail();
      const after=await receipt();if(bindingKeys.some(key=>before[key]!==after[key]))fail();
      pinned={...before};
      return {...before,documentId:structure.content.documentId,title:workspace.title,canonicalUrl:workspace.canonicalUrl,
        doi:(workspace.aliases||[]).find(row=>row.type==='doi')?.value||'',
        publisherProof:structure.content.publisherProof, workspace};
    };
  }
  const htmlTags=new Set('div span main article section header footer nav aside p h1 h2 h3 h4 h5 h6 figure figcaption img picture table caption thead tbody tfoot tr td th col colgroup ul ol li dl dt dd blockquote pre code em strong b i u s sub sup small mark abbr cite q time a br hr details summary'.split(' '));
  const svgTags=new Set('svg g defs path rect circle ellipse line polyline polygon text tspan use image symbol clipPath mask linearGradient radialGradient stop title desc'.split(' '));
  const localRaster=/^data:image\/(?:png|jpe?g|webp|gif|avif|bmp);base64,[a-z0-9+/]+=*$/i;
  const localFont=/^url\(["']?data:(?:font\/[\w-]+|application\/(?:font-woff|x-font-[\w-]+));base64,[\da-z+/]+=*["']?\)(?:\s*format\([^()]*\))?$/iu;
  const mathTags=new Set('math mrow mi mn mo mtext mspace ms mfrac msqrt mroot msup msub msubsup munder mover munderover mtable mtr mtd menclose mpadded mphantom mfenced mstyle semantics annotation'.split(' '));
  const filterViews = new WeakMap();
  function registerSavedArticleFilter(document, article) {
    const schema=globalThis.WFGSchema;
    const styles=[],orders=new Map();
    const selector='[data-brevess-filter-style],[data-brevess-filter-order],[data-brevess-filter-added]';
    for(const node of [article,...article.querySelectorAll(selector)]) {
      const raw=node.getAttribute('data-brevess-filter-style');
      if(raw && raw.length<=24000) {
        let rows;try{rows=JSON.parse(raw);}catch{rows=[];}
        for(const row of Array.isArray(rows)?rows.slice(0,50):[]) {
          if(!Array.isArray(row)||row.length!==4)continue;
          const [key,before,important,applied]=row;
          if(!(schema?.PROPS.has(key)||schema?.COLOR_PROPS.has(key))||typeof important!=='boolean'||
              [before,applied].some(v=>typeof v!=='string'||v.length>200||/[\\{};@<>]|url\s*\(|image\s*\(|expression|attr\s*\(/i.test(v)))continue;
          styles.push({node,key,before,important,applied});
        }
      }
      if(node.hasAttribute('data-brevess-filter-added'))styles.push({node,key:'display',before:'none',important:true,applied:node.style.display});
      const order=node.getAttribute('data-brevess-filter-order');
      if(node!==article && /^\d{1,6} \d{1,6}$/u.test(order||'')) {
        const siblings=orders.get(node.parentNode)||new Map();
        siblings.set(node,order.split(' ').map(Number));orders.set(node.parentNode,siblings);
      }
    }
    filterViews.set(document,{styles,orders,enabled:null});
  }
  function applySavedArticleFilter(document,enabled) {
    const view=filterViews.get(document);if(!view||view.enabled===enabled)return;
    view.enabled=enabled;
    for(const {node,key,before,important,applied} of view.styles) {
      const value=enabled?applied:before;
      if(value)node.style.setProperty(key,value,enabled||important?'important':'');
      else node.style.removeProperty(key);
    }
    for(const [parent,siblings] of view.orders) {
      const slots=[...parent.childNodes],index=enabled?1:0;
      const sorted=slots.filter(node=>siblings.has(node)).sort((a,b)=>siblings.get(a)[index]-siblings.get(b)[index]);
      let next=0;
      slots.forEach((node,i)=>{const target=siblings.has(node)?sorted[next++]:node;
        if(parent.childNodes[i]!==target)parent.insertBefore(target,parent.childNodes[i]||null);
      });
    }
  }
  // The reader and the publisher share a document. Resolve rem against the
  // archive's own responsive root, without changing the extension toolbar.
  function archiveLengths(scopeId, canvas) {
    const unit='--'+scopeId+'-rem';
    const tokens=/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|url\((?:\\.|[^)\\])*\)|(?<![\w.#-])([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)rem(?![\w-])/gi;
    function rebase(style,selector) {
      const css=style.cssText;
      if(!/\drem\b/i.test(css))return;
      // Shorthands mixing var() and rem have empty CSSOM longhands until
      // computed-value time. Work on the parsed declaration block as a whole.
      const next=css.replace(tokens,(token,n)=>n==null?token:'calc('+n+' * var('+unit+'))');
      if(next===css)return;
      let root=style===canvas.style;
      if(selector&&/font(?:-size)?:/i.test(css)) {
        try { root=canvas.matches(selector); } catch { /* non-queryable pseudo-element */ }
      }
      // rem in the root font size itself resolves against the browser default.
      const name=root&&style.getPropertyValue('font')?'font':'font-size';
      const size=root&&style.getPropertyValue(name),priority=size&&style.getPropertyPriority(name);
      style.cssText=next;
      if(size)style.setProperty(name,size,priority);
    }
    return {rebase,css:'@property '+unit+'{syntax:"<length>";inherits:true;initial-value:16px}'+
      '#'+scopeId+'>[data-brevess-archive-html]{'+unit+':1em}'};
  }
  function mountSavedArticleHtml(document,html){
    // Treat even an imported snapshot as untrusted. Only inert reading nodes
    // enter the extension document; no source script, event or network resource.
    const parsed=new DOMParser().parseFromString(String(html),'text/html');
    const scopeId = 'brevess-archive-' + crypto.randomUUID();
    const article = document.createElement('div'), canvas = document.createElement('div'), body = document.createElement('div');
    const lengths=archiveLengths(scopeId,canvas);
    let count=0;
    const clone=node=>{
      if(++count>100000)throw Error('SAVED_READER_SOURCE_TOO_LARGE');
      if(node.nodeType===3)return document.createTextNode(node.textContent);
      if(node.nodeType!==1 || node.hasAttribute('data-brevess-open-saved-reader'))return null;
      const tag=node.localName;
      const svg=node.namespaceURI==='http://www.w3.org/2000/svg',math=node.namespaceURI==='http://www.w3.org/1998/Math/MathML';
      // PLOS includes attachment titles in the light DOM of a custom element.
      // Preserve the inert children without ever instantiating the widget.
      const attachment=!svg&&!math&&tag==='figshare-widget';
      if(!attachment&&!(svg?svgTags:math?mathTags:htmlTags).has(tag))return null;
      const copy=svg||math?document.createElementNS(node.namespaceURI,tag):document.createElement(attachment?'div':tag);
      if(attachment)copy.dataset.brevessArchiveFigshare='';
      for(const attr of node.attributes){
        const name=attr.name.toLowerCase(),value=attr.value;
        if(/^on/.test(name)||['srcdoc','is','name','slot','contenteditable'].includes(name))continue;
        if(name==='src'){
          if(tag==='img'&&localRaster.test(value))copy.setAttribute('src',value);
        }else if(name==='href'||name==='xlink:href'){
          if(/^#[^\s]*$/.test(value))copy.setAttribute(attr.name,value);
          else if(svg&&tag==='image'&&localRaster.test(value))copy.setAttribute('href',value);
          else if(tag==='a'&&/^https?:\/\//i.test(value)){copy.setAttribute('href',value);copy.setAttribute('target','_blank');copy.setAttribute('rel','noopener noreferrer');}
        }else if(/^data-(?:counter|theme|color-mode|layout|component|section|figure|db-target-of|brevess-layout-slot|brevess-original-image|brevess-figure-id|brevess-image-index|brevess-paragraph|brevess-section|brevess-filter-style|brevess-filter-order|brevess-filter-added)$/.test(name)||
          /^(?:id|class|style|lang|dir|role|title|alt|width|height|colspan|rowspan|scope|open|hidden|align|valign|cellspacing|cellpadding|border|span|start|reversed)$/.test(name)||
          /^aria-[a-z-]+$/.test(name)||svg&&/^(?:viewbox|d|fill|stroke|stroke-width|transform|x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|points|offset|stop-color|clip-path|preserveaspectratio|xmlns)$/.test(name)||math&&/^(?:display|mathvariant|columnalign|rowspan|columnspan)$/.test(name))copy.setAttribute(attr.name,value);
      }
      if(tag==='img'&&copy.hasAttribute('src')&&node.hasAttribute('srcset')) {
        // Only the same verified data URI with a single density descriptor.
        // Never restore publisher candidates or a second URL from an import.
        const src=copy.getAttribute('src'),set=node.getAttribute('srcset');
        const density=set.slice(src.length);
        if(set.startsWith(src)&&/^ \d+(?:\.\d+)?x$/.test(density)&&parseFloat(density)>0)copy.setAttribute('srcset',set);
      }
      if(copy.hasAttribute('style'))lengths.rebase(copy.style);
      for(const child of node.childNodes){const next=clone(child);if(next)copy.append(next);}
      return copy;
    };
    canvas.dataset.brevessArchiveHtml='';body.dataset.brevessArchiveBody='';
    for(const [target,source] of [[canvas,parsed.documentElement],[body,parsed.body]]) {
      for(const name of ['class','lang','dir','style','data-theme','data-color-mode','data-layout','data-brevess-filter-style']) {
        if(source.hasAttribute(name))target.setAttribute(name,source.getAttribute(name));
      }
      lengths.rebase(target.style);
    }
    article.id = scopeId;
    // Contain fixed-position descendants, clipping and the archive's stacking order.
    article.style.cssText = 'position:relative!important;isolation:isolate!important;contain:layout paint!important;z-index:0!important;font:initial;color-scheme:normal;color:CanvasText;background-color:Canvas';
    const scheme=parsed.documentElement.dataset.brevessColorScheme;
    if(/^(?:light(?: dark)?|dark(?: light)?|only (?:light|dark))$/.test(scheme))article.style.colorScheme=scheme;
    for (const source of parsed.body.childNodes) { const copy=clone(source); if (copy) body.append(copy); }
    article.append(canvas);canvas.append(body);document.body.replaceChildren(article);
    registerSavedArticleFilter(document,article);
    for (const source of parsed.querySelectorAll('style')) {
      const sheet = new CSSStyleSheet();
      try {sheet.replaceSync(source.textContent);} catch { continue; }
      const fonts=[];
      function mapRoots(rule) {
        if(rule.type===1) {
          // In @scope the original html/body ancestors are represented by the
          // two archive wrappers. Leave attribute values and class names intact.
          rule.selectorText=rule.selectorText.replace(/\[(?:\\.|[^\]\\])*\]|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(^|[\s>+~(,])(:root|html|body|figshare-widget)(?![\w-])/giu,
            (match,start,name)=>name?(start||'')+(name.toLowerCase()===':root'?'[data-brevess-archive-html]':'div:where([data-brevess-archive-'+name.toLowerCase().replace('-widget','')+'])'):match);
          lengths.rebase(rule.style,rule.selectorText);
        } else if(rule.cssRules)for(const child of rule.cssRules)mapRoots(child);
      }
      const rules = Array.from(sheet.cssRules).filter(rule=>{
        if(rule.type===5) {
          const src=rule.style.getPropertyValue('src');
          // A publisher may embed several formats. Validate every candidate,
          // including fallbacks the current browser would not normally fetch.
          if(src.split(/,\s*(?=url\()/i).every(candidate=>localFont.test(candidate)))fonts.push(rule.cssText);
        }
        return [1,4,12].includes(rule.type)||/^(?:CSSLayerBlockRule|CSSLayerStatementRule|CSSContainerRule)$/.test(rule.constructor.name);
      });
      for(const rule of rules)mapRoots(rule);
      if(fonts.length){const style=document.createElement('style');style.dataset.savedArticleStyle='';style.media=source.media;style.textContent=fonts.join('\n');document.head.append(style);}
      if (!rules.length) continue;
      const style = document.createElement('style'); style.dataset.savedArticleStyle='';
      style.media=source.media;
      // Serialize parsed rules before wrapping. Source text cannot close the scope.
      style.textContent = '@scope (#'+scopeId+') to ([data-sci-plugin-ui],[id^="sci-"],[id^="brevess-"]) {' + rules.map(rule=>rule.cssText).join('\n') + '}';
      document.head.append(style);
    }
    const responsive=document.createElement('style');
    responsive.dataset.savedArticleLayout='';
    responsive.textContent=lengths.css+'body{margin:0}:where([data-brevess-archive-body]){margin:8px}'+
      ':where(html[data-sci-reader-single-column="true"] [data-brevess-archive-body] :is(main,article,[role="main"],img)){min-width:0;max-width:100%}';
    document.head.append(responsive);
    return parsed.title;
  }
  function restoreSavedCaptionRecords(document, snapshot, api) {
    const captions = (Array.isArray(snapshot.captionRecords) ? snapshot.captionRecords : [])
      .filter(record => ['figure-caption','table-caption'].includes(record?.recordType) && record.paragraphId && record.text);
    const known = new Set((snapshot.figures?.figures || []).map(figure => figure.figureId));
    const numberOf = text => {
      const label = /^(?:(?:Extended Data|Supplementary)\s+)?Fig(?:ure)?\.?\s*(?:S\s*)?\d+\b/i.exec(text);
      return label && api.parseFigureLabel(label[0])?.figureId;
    };
    const covered = new Set(captions.filter(record => record.recordType === 'figure-caption').map(record => numberOf(record.text)));
    const sources = new Map();
    for (const source of api.collectArticleCaptionSources(document)) {
      const id = numberOf(source.text);
      if (id && known.has(id) && !covered.has(id)) sources.set(id, sources.has(id) ? null : source);
    }
    for (const [id, source] of sources) {
      if (!source) continue;
      const key = 'saved-caption-' + id;
      captions.push({recordType:'figure-caption',kind:'figure-caption',paragraphId:key,sourceKey:key,
        sectionTitle:source.titleElement?.textContent || id, text:source.text,
        displayText:source.displayText || source.text, sourceIdentity:source.sourceIdentity || key,
        textHash:api.hashNormalizedText(source.text),anchor:{domId:source.element.id || '',paragraphId:key}});
    }
    return captions;
  }
  function bindSavedArticleDom(document,snapshot){
    const normalize=value=>String(value||'').normalize('NFKC').replace(/\s+/gu,' ').trim();
    const byMarker = name => {
      const rows = new Map();
      for (const el of document.querySelectorAll('[' + name + ']')) {
        const id = el.getAttribute(name);
        rows.set(id, rows.has(id) ? null : el);
      }
      return rows;
    };
    const markedParagraphs = byMarker('data-brevess-paragraph'), markedSections = byMarker('data-brevess-section');
    const candidates=new Map();
    for(const element of document.querySelectorAll('p,li,figcaption,h1,h2,h3,h4,h5,h6,td,blockquote')){
      const key=normalize(element.textContent);if(!key)continue;
      if(!candidates.has(key))candidates.set(key,[]);candidates.get(key).push(element);
    }
    const reserved=new Set([...markedParagraphs.values()].filter(Boolean)),claimed=new Set();
    const paragraphs=(snapshot.paragraphs||[]).map(record=>{
      let element=markedParagraphs.get(record.paragraphId) ||
        (record.elementId ? document.getElementById(record.elementId) : null);
      if(!element||claimed.has(element)){
        const matches=candidates.get(normalize(record.text))||[];
        while(matches.length&&(reserved.has(matches[0])||claimed.has(matches[0])))matches.shift();
        element=matches.shift()||null;
      }
      if(element){claimed.add(element);element.dataset.sciLlmParagraphId=record.paragraphId;element.dataset.sciManualBlockId=record.paragraphId;}
      return {...record,anchor:{...(record.anchor||{}),paragraphId:record.paragraphId}};
    });
    const nodes=(items)=>(items||[]).map(node=>{
      const element=markedSections.get(node.sectionId)||document.getElementById(node.sourceKey||node.sectionId)||candidates.get(normalize(node.title))?.[0]||null;
      if(element)element.dataset.sciSectionId=node.sectionId;
      return {...node,anchor:{...(node.anchor||{}),...(element ? {dataSelector:'[data-sci-section-id="' + CSS.escape(node.sectionId) + '"]'} : {}),...(element?.id?{domId:element.id}:{}),headingText:node.title},children:nodes(node.children)};
    });
    return {title:snapshot.title,url:snapshot.url,documentId:snapshot.documentId,documentHash:snapshot.documentHash,
      publisherFamily:snapshot.publisherFamily,diagnostics:snapshot.diagnostics,paragraphs,nodes:nodes(snapshot.nodes),revision:Math.max(1,Number(snapshot.revision)||1),
      adapterId:'saved-article',typedRecords:paragraphs};
  }
  return{createSavedReaderOwnerGuard,assertSavedReaderMessage,mountSavedArticleHtml,applySavedArticleFilter,bindSavedArticleDom,restoreSavedCaptionRecords};
});
