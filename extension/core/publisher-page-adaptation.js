// Page-specific reading repairs. Only candidates derived from the live document
// can be installed. The stored rule is revalidated on each new document.
(() => {
  'use strict';
  const api = globalThis.SciLLM ||= {};
  const heading = 'h1,h2,h3,h4,h5,h6,[role="heading"]';
  const blocks = 'p,[role="paragraph"],.ptext,.para';
  const chromeSelector = 'nav,aside,header,footer,[role="navigation"],[role="banner"],[role="complementary"],[role="contentinfo"],[id*="sidebar" i],[class~="sidebar" i],[id*="navigation" i],[id*="recommendations" i]';
  const scholarly = 'article,main,[role="main"],figure,figcaption,.figure,.fig,table,math,mjx-container,blockquote,[role="doc-endnotes"],[role="doc-bibliography"],[id="references" i],[id="footnotes" i],.bibl';
  const label = /^(?:fig(?:ure)?\.?|图)\s*(?:S|ED)?\s*\d+(?=\s|[.:：、–—-]|$)/iu;
  const skip = 'script,style,textarea,[contenteditable="true"],[data-brevess-owned],[id^="sci-reader-"],[id^="sci-article-"],[id^="brevess-"]';
  const readable = node => String(node?.textContent || '').replace(/\s+/gu, ' ').trim();
  const pageKey = doc => {
    const url = new URL(doc.URL);
    if (!/^https?:$/.test(url.protocol)) return '';
    url.hash = '';
    return 'brevess.publisherPageRule.v1.' + url.href;
  };
  const unique = (doc, selector) => {
    if (!selector) return null;
    try {
      const nodes = doc.querySelectorAll(selector);
      return nodes.length === 1 ? nodes[0] : null;
    } catch { return null; }
  };
  // Use publisher IDs/classes where possible. A structural path is only kept
  // if it resolves uniquely; no page content can supply a selector or script.
  function locator(el) {
    const doc = el.ownerDocument;
    let path = '';
    for (let node = el; node && node !== doc.body; node = node.parentElement) {
      const tag = node.localName;
      const suffix = path ? ' > ' + path : '';
      const choices = [node.id && '#' + CSS.escape(node.id), ...Array.from(node.classList).slice(0,3).map(c=>tag + '.' + CSS.escape(c))];
      for (const choice of choices) if (choice && unique(doc,choice + suffix) === el) return choice + suffix;
      const siblings = [...node.parentElement.children].filter(n=>n.localName === tag);
      path = tag + (siblings.length > 1 ? ':nth-of-type(' + (siblings.indexOf(node)+1) + ')' : '') + suffix;
      if (path.length > 350) break;
    }
    return path && unique(doc, 'body > ' + path) === el ? 'body > ' + path : '';
  }
  function layoutChrome(doc,layout) {
    const verified=new Map();
    for(const region of layout?.regions||[]) {
      if(!['site-header','sticky-navigation','advertisement','sidebar','recommendations','footer'].includes(region.role))continue;
      for(const n of doc.querySelectorAll(region.selector))verified.set(n,region.role);
    }
    return verified;
  }
  function validChrome(el) {
    if (!el?.matches(chromeSelector) || el.closest(skip) || el.matches(scholarly) || el.querySelector(scholarly)) return false;
    if (!el.querySelector('a[href]') || el.querySelectorAll(blocks).length > 6) return false;
    if ([...el.querySelectorAll('h1,[role="doc-subtitle"]')].some(n=>readable(n).length > 24)) return false;
    return ![...el.querySelectorAll(blocks)].some(n=>readable(n).length > 350);
  }
  function validRoot(el) {
    return !!el && !el.matches('body,html') && !el.closest(skip) && el.querySelectorAll(heading).length >= 2 &&
      [...el.querySelectorAll(blocks)].some(n=>readable(n).length >= 100);
  }
  function figureInfo(el) {
    if (!el || el.closest(skip) || el.matches('article,main,section,body,html') || el.querySelector('article,main,section,table')) return null;
    const images = [...el.querySelectorAll('img')].filter(img=>!img.closest('math,mjx-container,.equation,.formula,figcaption,.caption'));
    if (!images.length || images.length > 24) return null;
    const caps = [...el.querySelectorAll('figcaption,.caption,[class*="caption" i],.legend,[class$="-legend" i],p,strong,b')].filter(n=>label.test(readable(n)));
    const captions = caps.filter(n=>!caps.some(parent=>parent!==n && parent.contains(n)));
    if (captions.length !== 1) return null;
    const caption=captions[0], text=readable(caption), name=text.match(label)[0].trim();
    if (text.length <= name.length+2 || text.length>24000 || caption.contains(images[0])) return null;
    return {caption,text,name,images};
  }
  const empty = () => ({version:1,revision:0,rules:[]});
  const state = {key:'',pending:null,record:empty(),marked:[],root:null,figures:[]};
  function clearMarks() {
    for (const node of state.marked) node.removeAttribute('data-brevess-page-chrome');
    state.marked=[]; state.root=null; state.figures=[];
  }
  function project(doc, record) {
    clearMarks(); state.record = record;
    const extra=record.rules.some(r=>r.kind==='chrome')?layoutChrome(doc,globalThis.BrevessPublisherReadingLayout?.()):null;
    for (const rule of record.rules) {
      const node = unique(doc,rule.selector);
      if (rule.kind==='chrome' && (validChrome(node)||extra?.has(node))) {
        node.setAttribute('data-brevess-page-chrome',''); state.marked.push(node);
      } else if (rule.kind==='root' && validRoot(node)) state.root=node;
      else if (rule.kind==='figure') {
        const info=figureInfo(node);
        if (info && info.name===rule.name) state.figures.push({element:node, ...info});
      }
    }
  }
  function clean(value) {
    if (value?.version!==1 || !Number.isSafeInteger(value.revision) || !Array.isArray(value.rules)) return empty();
    return {...value,rules:value.rules.slice(0,64).filter(r=>['root','chrome','figure'].includes(r?.kind) && typeof r.selector==='string' && r.selector.length<=512)};
  }
  async function storage(method,key,extra={}) {
    const response=await chrome.runtime.sendMessage({type:'BREVESS_PUBLISHER_PAGE_RULE',method,key,...extra});
    if(!response?.success)throw Error(response?.error || '本页适配暂时无法读取。');
    return response.data;
  }
  function restore(doc,refresh=false) {
    const key=pageKey(doc);
    if (state.key === key && !refresh) {
      if (state.record.rules.length && (state.marked.some(n=>!n.isConnected) || state.root?.isConnected===false ||
          state.figures.some(f=>!f.element.isConnected) || state.record.rules.length>state.marked.length+Number(!!state.root)+state.figures.length))project(doc,state.record);
      return state.pending;
    }
    if(state.key!==key){clearMarks();state.record=empty();state.key=key;}
    state.pending = key ? storage('get',key).then(value=>{
      if (state.key!==key || pageKey(doc)!==key)return;
      const next=clean(value);
      if(next.revision>state.record.revision || (next.rules.length && !state.marked.length && !state.root && !state.figures.length))project(doc,next);
    }).catch(()=>{if(state.key===key && !state.record.revision)state.key='';}) : null;
    return state.pending;
  }
  function candidates(doc,layout) {
    const rows=[];
    const add=(kind,node,data)=>{
      const selector=locator(node);
      if (selector) rows.push({kind,selector,...data});
    };
    const roots=new Set(doc.querySelectorAll('article,main,[role="main"],[itemprop="articleBody"]'));
    for(const h of [...doc.querySelectorAll(heading)].filter(n=>!n.closest(skip)).slice(0,120)) {
      for(let n=h.parentElement,depth=0;n && n!==doc.body && depth++<6;n=n.parentElement) if(n.id||n.classList.length) roots.add(n);
    }
    for(const n of [...roots].filter(validRoot).slice(0,16)) {
      const headings=[...n.querySelectorAll(heading)];
      add('root',n,{headings:headings.slice(0,5).map(h=>readable(h).slice(0,70)),lastHeading:readable(headings.at(-1)).slice(0,70),headingCount:headings.length,paragraphs:n.querySelectorAll(blocks).length});
    }
    const extra=layoutChrome(doc,layout);
    const chromeNodes=new Set([...extra.keys(),...[...doc.querySelectorAll(chromeSelector)].filter(validChrome)]);
    for(const n of [...chromeNodes].slice(0,24))
      add('chrome',n,{role:extra.get(n)||'',text:readable(n).slice(0,100),links:n.querySelectorAll('a[href]').length});
    const owners=new Set();
    for(const img of [...doc.images].slice(0,500)) {
      for(let n=img.parentElement,depth=0;n && depth++<5;n=n.parentElement) {
        if(n.matches('body,html,article,main,section'))break;
        if(owners.has(n))break;
        const info=figureInfo(n);
        if(info){owners.add(n);add('figure',n,{name:info.name,caption:info.text.slice(0,130),images:info.images.length});break;}
      }
      if(owners.size>=40)break;
    }
    return rows;
  }
  async function inspect(doc) {
    await restore(doc,true);
    if(!state.key)throw Error('此工具适用于在线全文网页。');
    const layout=globalThis.BrevessPublisherReadingLayout?.();
    const rows=candidates(doc,layout), nonce=crypto.randomUUID().slice(0,8);
    return {layout,revision:state.record.revision,installed:state.record.rules.map(r=>({kind:r.kind,selector:r.selector})),
      candidates:rows.map((r,i)=>({id:nonce+'-'+(i+1),...r}))};
  }
  async function update(doc, inspection, ids, remove, guard, turn) {
    const key=pageKey(doc);
    if (!key || !inspection || inspection.key!==key) throw Error('请先检查当前页面。');
    {
      const current=clean(await storage('get',key));
      guard();
      if (pageKey(doc)!==key || state.key!==key || current.revision!==inspection.revision) throw Error('适配已变化，请重新检查。');
      let rules=current.rules.slice();
      if (!Array.isArray(ids) || !ids.length || ids.length>40) throw Error('请选择已检查的候选区域。');
      const changed=[];
      const extra=!remove&&inspection.candidates.some(c=>c.kind==='chrome'&&ids.includes(c.id))?layoutChrome(doc,globalThis.BrevessPublisherReadingLayout?.()):null;
      for(const id of new Set(ids)) {
        const candidate=inspection.candidates.find(c=>c.id===id);
        if (!candidate) throw Error('候选区域已改变，请重新检查。');
        const {kind,selector,name}=candidate;
        const node=unique(doc,selector);
        if (!remove && (node!==candidate.node || !(kind==='root'?validRoot(node):kind==='chrome'?(validChrome(node)||extra?.has(node)):figureInfo(node)?.name===name)))
          throw Error('网页区域已变化，请重新检查。');
        const exists=rules.some(r=>r.selector===selector && r.kind===kind);
        if(remove ? !exists : exists)continue;
        rules=rules.filter(r=>!(r.kind===kind && (r.selector===selector || (!remove && kind==='root'))));
        if(!remove)rules.push({kind,selector,...(name?{name}:{})});
        changed.push({kind,selector});
      }
      if (rules.length>64)throw Error('单页保存的区域过多。');
      const next={version:1,revision:current.revision+(changed.length?1:0),rules};
      guard();
      if(changed.length)await storage('set',key,{record:next,turn});
      guard();
      if(pageKey(doc)!==key)throw Error('论文已切换，请重新查看原页的适配记录。');
      project(doc,next);
      return {saved:true,revision:next.revision,changed,removed:remove};
    }
  }
  api.publisherPageAdaptation = {
    restore, pageKey, inspect, update,
    navigation(doc){if(state.key && state.key!==pageKey(doc))void restore(doc);},
    binding(doc,view,previous) {
      const key=pageKey(doc);
      const candidates=view.candidates.map(row=>{
        const node=unique(doc,row.selector);
        const prior=previous?.key===key && previous.candidates.find(c=>c.selector===row.selector && c.kind===row.kind && c.node===node);
        return {...row,id:prior?.id || row.id,node};
      });
      for(const rule of view.installed) if(!candidates.some(c=>c.kind===rule.kind && c.selector===rule.selector))
        candidates.push({id:'s'+(candidates.length+1),...rule,node:unique(doc,rule.selector)});
      return {key:pageKey(doc),revision:view.revision,candidates};
    },
    has(doc){return !!state.record.rules.length && state.key===pageKey(doc);},
    hasArticleRegion(doc){return this.root(doc)!==null || !!this.figures(doc).length;},
    root(doc){return state.root?.isConnected && state.root.ownerDocument===doc && state.key===pageKey(doc) ? state.root : null;},
    figures(doc){return state.figures.length && state.key===pageKey(doc) ? state.figures.filter(f=>f.element.isConnected) : [];},
    outline(doc, original) {
      const region=this.root(doc);
      if(!region)return null;
      const byTitle=new Map(), result=[], stack=[];
      const visit=nodes=>{for(const n of nodes){const t=readableTitle(n.title);byTitle.set(t,byTitle.has(t)?null:n);visit(n.children||[]);}};
      const readableTitle=t=>String(t||'').replace(/\s+/gu,' ').trim();
      visit(original);
      this.headings(doc).forEach((el,index)=>{
        const title=readable(el), previous=byTitle.get(title);
        const level=Number(el.getAttribute('aria-level') || el.tagName.slice(1)) || 2;
        const ref={index,title,key:state.key,revision:state.record.revision};
        const node={...(previous||{}),sectionId:previous?.sectionId||'publisher-heading-'+index,title,level,children:[],publisherHeading:ref};
        while(stack.length && stack.at(-1).level>=level)stack.pop();
        (stack.at(-1)?.children||result).push(node);stack.push(node);
      });
      return result.length ? result : null;
    },
    headings(doc){
      const region=this.root(doc);
      return region ? [...region.querySelectorAll(heading)].filter(n=>!n.closest(skip+',nav,figure,figcaption,table,[data-brevess-page-chrome]') && readable(n)).slice(0,350) : [];
    },
    locate(doc,ref){
      if(!ref || ref.key!==pageKey(doc) || ref.revision!==state.record.revision)return false;
      const el=this.headings(doc)[ref.index];
      if(!el || readable(el)!==ref.title)return false;
      el.scrollIntoView({block:'center',behavior:'instant'});return true;
    },
  };
})();
