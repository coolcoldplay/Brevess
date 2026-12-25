(() => {
  'use strict';
  if(globalThis.BrevessWebReadingPage?.version===15)return;
  globalThis.BrevessWebReadingPage?.stop();
  // Never turn an app's action bar or expandable reasoning panel into a
  // question, answer, or heading. Do not apply chat selectors on articles.
  const chatChrome = '[role="toolbar"],[role="menu"],[data-testid="message-actions"],[data-testid="thinking-block"],[data-testid="thinking-content"],[data-testid="reasoning"],[data-message-author-role="tool"],model-thoughts,thinking-panel,.thoughts-container,.ds-message-actions';
  // Native annotation marks are interactive wrappers around original text.
  // Their button role must not erase that text from snapshots or anchor reads.
  const pageSite = r18SiteInfo(location.href);
  const excluded=(pageSite.conversation ? chatChrome + ',' : '') + '.bili-dyn-item__footer,.bili-dyn-item__avatar,.bili-dyn-item__ornament,.bili-dyn-item__more,.bili-dyn-card-video__stat,.bili-album__watch,.bili-rich-text__action,.dyn-orig-author__right,nav,aside,footer,form,textarea,input,[contenteditable]:not([contenteditable="false"]),button,[role="button"]:not(mark.sci-manual-highlight):not(mark.sci-llm-highlight):not(.sci-highlight),[role="navigation"],[role="dialog"],[hidden],[aria-hidden="true"],script,style,noscript,.sr-only,.comments,.related-articles,.recommended,.mw-editsection,.vector-page-toolbar,.navbox,.c-article-recommendations,.app-explore-related-subjects,.modal,.article-section__sharers,.asset-viewer-inline,.additional-assets,[data-sci-plugin-ui],[data-sci-translation],.bv-offline-translation,[data-wfg-reading-owned],[id^="brevess"],[id^="sci-"]';
  const headingSelector='h1,h2,h3,h4,h5,h6,[role="heading"]';
  let dirty=true,cached=null,refs=new Map(),observer=null,lease=null,debounce=null;
  const token=(crypto.randomUUID?.() ?? globalThis.BrevessDocumentUuid());
  const url=()=>{const u=new URL(location.href);u.hash='';return u.href;};
  const hash=text=>{let a=2166136261,b=2246822519;for(let i=0;i<text.length;i++){a=Math.imul(a^text.charCodeAt(i),16777619);b=Math.imul(b^text.charCodeAt(i),3266489917);}return(a>>>0).toString(16)+(b>>>0).toString(16);};
  const clean=value=>String(value||'').replace(/\r\n/g,'\n').trim();
  let visibility, outlineTextCache;
  function eligible(e) {
    if (!e) return false;
    if (visibility?.has(e)) return visibility.get(e);
    let ok = !e.matches(excluded) && (!e.parentElement || eligible(e.parentElement));
    if (ok) {
      const style = getComputedStyle(e);
      ok = style.display !== 'none' && !['hidden','collapse'].includes(style.visibility) && style.contentVisibility !== 'hidden';
    }
    visibility?.set(e,ok);
    return ok;
  }
  function text(e, message = false) {
    if (!e) return '';
    if (outlineTextCache?.has(e)) return outlineTextCache.get(e);
    const parts = [];
    const walker = document.createTreeWalker(e,NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,{
      acceptNode(n) {
        if (n.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
        if (!eligible(n)) return NodeFilter.FILTER_REJECT;
        // A preview must not run adjacent paragraphs together. Block and
        // annotation text still uses the exact source offsets.
        if (message && n.matches('p,br,li,pre,blockquote,div,h1,h2,h3,h4,h5,h6')) parts.push('\n');
        return NodeFilter.FILTER_SKIP;
      }
    });
    while (walker.nextNode()) parts.push(walker.currentNode.data);
    const value = clean(parts.join(''));
    outlineTextCache?.set(e,value);
    return value;
  }
  function mainRoot(){return Array.from(document.querySelectorAll('main,[role="main"],article')).find(eligible)||document.body;}
  function messageContent(root, selector) {
    // A response can contain several markdown fragments separated by tools.
    // Keep their common owner when picking just one would drop the rest.
    const matches = [...root.querySelectorAll(selector)].filter(eligible);
    // A single wrapper can also match several nested provider selectors.
    return matches.length && matches[0].contains(matches.at(-1)) ? matches[0] : root;
  }
  function chatRoots(){
    const messages = [];
    const modern = '[data-chatgpt-search-unit-key]';
    const author = '[data-message-author-role]';
    for (const e of document.querySelectorAll(modern + ',' + author)) {
      const role = e.getAttribute('data-chatgpt-search-unit-key')?.split(':').pop() || e.getAttribute('data-message-author-role');
      if (!['user','assistant'].includes(role) || !eligible(e)) continue;
      const ids = [...new Set((e.getAttribute('data-chatgpt-search-message-ids') || '').split(/\s+/).filter(Boolean))];
      const selected = e.querySelector('[data-chatgpt-selection-message-id]')?.getAttribute('data-chatgpt-selection-message-id');
      const id = selected || (ids.length === 1 && ids[0]) || e.getAttribute('data-message-id') ||
        e.querySelector(author)?.getAttribute('data-message-id') || '';
      const node = messageContent(e, role === 'assistant'
        ? '[data-markdown-text-style="assistant-message"],[data-message-content],.markdown'
        : '[data-message-content],.whitespace-pre-wrap');
      messages.push({node,owner:e,role,id,turnId:e.closest('[data-turn-key]')?.getAttribute('data-turn-key')||''});
    }
    return messages;
  }
  function r18SiteInfo(value) {
  let u; try { u = new URL(value); } catch { return { family: '', conversation: false, saved: false }; }
  const host = u.hostname.toLowerCase(), path = u.pathname;
  let family = '', saved = false;
  if (['chatgpt.com', 'chat.openai.com'].includes(host)) { family = 'chatgpt'; saved = /\/(?:c|share)\/[^/]+\/?$/.test(path); }
  else if (host === 'chat.deepseek.com') { family = 'deepseek'; saved = /^\/a\/chat\/s\/[^/]+\/?$/.test(path); }
  else if (host === 'yuanbao.tencent.com') { family = 'yuanbao'; saved = /^\/chat\/[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{6,80}\/?$/.test(path); }
  else if (['www.doubao.com', 'doubao.com'].includes(host)) { family = 'doubao'; saved = /^\/chat\/[^/]+\/?$/.test(path); }
  else if (['www.kimi.com', 'kimi.com', 'kimi.moonshot.cn'].includes(host)) { family = 'kimi'; saved = /^\/chat\/[^/]+\/?$/.test(path); }
  else if (host === 'gemini.google.com') { family = 'gemini'; saved = /^\/(?:app|share)\/[^/]+\/?$/.test(path); }
  else if (host === 'grok.com') { family = 'grok'; saved = /^\/c\/[^/]+\/?$/.test(path); }
  else if (['chat.mistral.ai','lechat.mistral.ai'].includes(host)) { family = 'mistral'; saved = /^\/(?:chat|c)\/[\w-]+\/?$/.test(path); }
  else if (host === 'poe.com') { family = 'poe'; saved = /^\/(?:chat|s)\/[\w-]+\/?$/.test(path); }
  else if (host === 'claude.ai') { family = 'claude'; saved = /^\/(?:chat|share)\/[\w-]+\/?$/.test(path); }
  else if (['chat.qwen.ai','qwen.ai','www.qianwen.com','qianwen.com','tongyi.aliyun.com'].includes(host)) { family = 'qwen'; saved = /^\/(?:c|chat|s|share)\/[\w-]+\/?$/.test(path); }
  else if (['www.perplexity.ai','perplexity.ai'].includes(host)) { family = 'perplexity'; saved = /^\/search\/[\w.-]+\/?$/.test(path); }
  else if (host === 'copilot.microsoft.com') { family = 'copilot'; saved = /^\/(?:chats|shares)\/[\w-]+\/?$/.test(path); }
  else if (['yiyan.baidu.com','yiyanapp.baidu.com','chat.baidu.com'].includes(host)) { family = 'ernie'; saved = /^\/(?:chat|conversation)\/[\w-]+\/?$/.test(path); }
  else if (['chatglm.cn','chat.z.ai'].includes(host)) { family = 'zhipu'; saved = /^\/(?:main\/detail|c|chat)\/[\w-]+\/?$/.test(path); }
  const localPath = path.replace(/^\/[a-z]{2}(?:-[a-z]{2,4})?(?=\/|$)/i,'') || '/';
  const youtube = /^(?:(?:www|m)\.)?youtube\.com$/.test(host) &&
    /^\/(?:feed(?:\/.*)?|results|(?:@[^/]+|(?:user|c|channel)\/[^/]+)(?:\/(?:videos|streams|shorts|featured|posts|community))?)?\/?$/.test(path);
  const bili = host === 't.bilibili.com' ||
    (host === 'space.bilibili.com' && /^\/\d+\/(?:dynamic|video|upload\/video)\/?$/.test(localPath)) ||
    (/^(?:(?:www|m)\.)?bilibili\.com$/.test(host) && /^\/(?:index\.html|v\/popular(?:\/.*)?|dynamic)?\/?$/.test(localPath)) ||
    (host === 'search.bilibili.com' && /^\/(?:all|video)\/?$/.test(localPath));
  return { family: family || (youtube ? 'youtube' : bili ? 'bilibili' : ''), conversation: Boolean(family), saved, feed: youtube || bili };
}

  // Selectors are evidence-based adapters, not text/order guesses. Their
  // source/version and live-site verification boundaries accompany the patch.
  let r18NodeIds = new WeakMap(), r18NodeSequence = 0, r18IdentityUrl = '';
  function r18NodeId(node) {
    if (!r18NodeIds.has(node)) r18NodeIds.set(node, 'local-' + (++r18NodeSequence));
    return r18NodeIds.get(node);
  }
  const youtubeCards = [
    'ytd-rich-item-renderer','ytd-video-renderer','ytd-grid-video-renderer','ytd-rich-grid-media',
    'yt-lockup-view-model','ytd-reel-item-renderer','ytm-shorts-lockup-view-model','yt-shorts-lockup-view-model',
    'ytm-rich-item-renderer','ytm-video-with-context-renderer','ytm-compact-video-renderer'
  ].join(',');
  const biliCards = '.bili-dyn-list__item,.bili-dyn-item,.bili-dyn-card-video,.bili-video-card,.bili-video-card__wrap,.video-card,.small-item[data-aid],.bili-dyn-content__orig';
  const advert = 'ytd-ad-slot-renderer,ytd-promoted-video-renderer,ad-slot-renderer,ytm-promoted-video-renderer,.bili-video-card__info--ad,.bili-video-card__ad,.bili-dyn-card-ad,.bili-dyn-item__ad,.ad-report,[data-ad-id]';
  // An index belongs to one observer and one route. Keep the original DOM
  // order, including cards still waiting for their title or visibility.
  function createFeedIndex(sourceUrl, family) {
    const selector = family === 'youtube' ? youtubeCards : biliCards;
    const header = 'yt-page-header-renderer,yt-page-header-view-model,ytd-c4-tabbed-header-renderer,#channel-header-container,title,.space-header,.h-name,.up-info__name,#h-name';
    const preview = 'ytd-thumbnail,ytd-thumbnail-overlay-time-status-renderer,yt-thumbnail-view-model,ytd-video-preview,video,yt-image,.bili-dyn-card-video__stat,.bili-video-card__stats';
    let roots = new Set(), entries = new WeakMap(), reorder = false, author, last;
    function register(root) {
      if (root.parentElement?.closest(selector)) return;
      if (!reorder && roots.size && (last.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_PRECEDING)) reorder = true;
      roots.add(root);
      entries.delete(root);
      last = root;
    }
    // querySelectorAll is already ordered on the initial pass.
    for (const root of document.querySelectorAll(selector)) {
      if (!root.parentElement?.closest(selector)) { roots.add(root); last=root; }
    }
    function scan(node, removed) {
      if (node.nodeType !== 1) return false;
      if (removed) {
        if (!roots.has(node) && !node.matches(selector) && !node.querySelector(selector)) return false;
        reorder = true;
      } else if (node.matches(selector)) register(node);
      else {
        const cards = node.querySelectorAll(selector);
        if (!cards.length) return false;
        for (const card of cards) register(card);
      }
      return true;
    }
    function update(record) {
      const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (!target || (record.attributeName !== 'href' && target.closest(preview))) return false;
      // Invalidate only the outer card, even with nested renderers. A new
      // data-id or class can also promote a placeholder to a card.
      for (let node = target; node; node = node.parentElement) {
        if (!roots.has(node)) continue;
        entries.delete(node);
        if (node === target && record.type === 'attributes' && !node.matches(selector)) {
          reorder = true;
          scan(node,false);
        }
        return true;
      }
      if (target.closest(header)) return true;
      if (record.type === 'attributes') {
        // Loading indicators and page-level player labels cannot create or hide cards.
        if (['aria-busy','aria-label','aria-level','title','datetime','href'].includes(record.attributeName)) return false;
        return scan(target,false);
      }
      if (record.type !== 'childList') return false;
      let changed = false;
      for (const node of record.removedNodes) if (scan(node,true) || node.nodeType===1 && node.matches(header)) changed=true;
      for (const node of record.addedNodes) if (scan(node,false) || node.nodeType===1 && node.matches(header)) changed=true;
      return changed;
    }
    function visible() {
      if (reorder) {
        const attached = [...roots].filter(node=>node.isConnected && node.matches(selector) && !node.parentElement?.closest(selector));
        attached.sort((a,b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
        roots = new Set(attached);
        last = attached.at(-1);
        reorder = false;
      }
      const defaultAuthor = feedAuthor(family);
      if (author !== defaultAuthor) { author = defaultAuthor; entries = new WeakMap(); }
      const result = [];
      for (const root of roots) {
        if (!entries.has(root)) {
          const visible = !root.closest(advert) && !root.querySelector(advert) && eligible(root);
          entries.set(root,visible ? { video:videoInfo(root,family,author) } : null);
        }
        if (entries.get(root)) result.push(root);
      }
      return result;
    }
    return {sourceUrl,visible,update,get:root=>entries.get(root)};
  }
  function firstIn(owner, selector) {
    if (owner) for (const node of owner.querySelectorAll(selector)) if (eligible(node)) return node;
  }
  const videoAttributes = /(^|\.)(?:youtube|bilibili)\.com$/.test(location.hostname)
    ? ['href','title','datetime','data-bvid','data-aid','data-did','data-ad-id'] : [];
  const compact = raw => clean(raw).replace(/\s+/g,' ');
  // Common feed labels are a single text node. Only decorated labels need
  // a filtered tree walk to drop badges and invisible descendants.
  const fieldContent = node => !node ? '' : node.firstChild?.nodeType===3 && !node.firstChild.nextSibling
    ? clean(node.firstChild.data) : text(node);
  const fieldText = node => node ? compact(fieldContent(node) || node.getAttribute('title')) : '';
  const dateStamp = /(?:\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?|\d{1,2}[-/月]\d{1,2}日?)(?:[T ]\d{1,2}:\d\d(?::\d\d)?(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?)?|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},\s+\d{4}\b/iu;
  const relativeStamp = /(?:今天|昨天|前天|今日|昨日)(?:\s*\d{1,2}:\d\d)?|刚刚|剛剛|\d+\s*(?:秒钟?|分鐘|分钟|分|小时|小時|天|日|周|週|星期|个月|個月|月|年)\s*前|\b(?:\d+|an?)\s+(?:second|minute|hour|day|week|month|year)s?\s+ago\b|\b(?:today|yesterday|just now)\b/iu;
  function publicationTime(owner, selector) {
    if (!owner) return '';
    let relative = '';
    for (const el of owner.querySelectorAll(selector)) {
      if (!eligible(el)) continue;
      for (const raw of [el.getAttribute('datetime'), el.title, fieldContent(el), el.getAttribute('aria-label')]) {
        if (!raw) continue;
        // Preserve the precision of the publisher's label. Video lengths and
        // decimal view counts are never evidence of publication time.
        const value = compact(raw);
        const stamp = value.match(dateStamp);
        if (stamp) return stamp[0];
        relative ||= value.match(relativeStamp)?.[0] || '';
      }
    }
    return relative;
  }
  function youtubeAuthor(card) {
    const owner = fieldText(firstIn(card, 'ytd-channel-name,#channel-name,#byline'));
    if (owner) return owner;
    // The avatar can precede the byline and share its URL but have no text.
    const rowSelector = '.ytContentMetadataViewModelMetadataRow,.yt-content-metadata-view-model-wiz__metadata-row';
    const rows = Array.from(card.querySelectorAll(rowSelector)).filter(eligible);
    const links = card.querySelectorAll('a[href^="/@"],a[href^="/channel/"],a[href^="/user/"],a[href^="/c/"]');
    for (const link of links) {
      const name = eligible(link) && fieldText(link);
      if (name) return name;
    }
    // Collaborator bylines are unlinked. An uploads tab has only the stats row.
    if (rows.length>1) {
      const name = fieldText(rows[0]);
      if (!/(?:观看|觀看|次播放|\bviews?\b)/i.test(name) && !relativeStamp.test(name)) return name;
    }
    return '';
  }
  function feedAuthor(family) {
    if (family === 'youtube' && /^\/(?:@[^/]+|(?:c|user|channel)\/[^/]+)\/(?:videos|streams|shorts)\/?$/.test(location.pathname)) {
      return fieldText(firstIn(document,'yt-page-header-renderer h1,yt-page-header-view-model h1,ytd-c4-tabbed-header-renderer #channel-name,#channel-header-container #channel-name')) ||
        compact(document.title).replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube$/i,'').replace(/^YouTube$/i,'');
    }
    if (location.hostname === 'space.bilibili.com') return fieldText(firstIn(document,'.space-header .nickname,.h-name,.up-info__name,#h-name'));
    return '';
  }
  function biliAuthor(root) {
    const heading = firstIn(root,'.bili-dyn-title');
    const byline = firstIn(heading || root,'.bili-dyn-title__text,a[href*="space.bilibili.com"],.user-name');
    return fieldText(byline || heading).replace(/\s*(?:投稿了视频|投稿了視頻|投稿了影片|发布了视频|發佈了影片|发布了动态|發佈了動態|转发了动态|轉發了動態|uploaded a video|posted a video)$/iu,'').trim();
  }
  function videoInfo(root, family, defaultAuthor) {
    const yt = family === 'youtube';
    const dynamic = !yt && root.matches('.bili-dyn-list__item,.bili-dyn-item,.bili-dyn-content__orig');
    const card = dynamic ? firstIn(root,'.bili-dyn-card-video,.bili-video-card') : root;
    if (!card) return null;
    const titleNode = firstIn(card, yt
      ? '#video-title,.ytLockupMetadataViewModelTitle,.yt-lockup-metadata-view-model-wiz__title,.shortsLockupViewModelHostOutsideMetadataTitle,h3 a,.media-item-headline'
      : '.bili-dyn-card-video__title,.bili-video-card__info--tit,.bili-video-card__title,.video-card__title,.title,h3 a');
    const raw = fieldContent(titleNode);
    const title = compact(raw || titleNode?.title);
    if (!title) return null;
    const href = (titleNode.closest('a[href]') || titleNode.querySelector('a[href]') ||
      card.querySelector(yt ? 'a[href*="/watch?"],a[href*="/shorts/"],a[href*="/live/"]' : 'a[href*="/video/"]'))?.href;
    let videoId = '';
    if (href) {
      let target;
      try { target = new URL(href, location.href); } catch { return null; }
      if (yt) {
        if (!/^(?:[\w-]+\.)?youtube\.com$/.test(target.hostname)) return null;
        videoId = target.pathname === '/watch' ? target.searchParams.get('v') : target.pathname.match(/^\/(?:shorts|live)\/([\w-]+)/)?.[1];
      } else {
        if (!/^(?:[\w-]+\.)?bilibili\.com$/.test(target.hostname)) return null;
        videoId = target.pathname.match(/\/video\/(BV[\w]+|av\d+)/i)?.[1];
      }
      if (!videoId) return null;
    }
    const original = dynamic && (card.closest('.bili-dyn-content__orig.reference') || (root.querySelector('.dyn-orig-author') && root));
    const author = yt ? youtubeAuthor(card) || defaultAuthor :
      fieldText(firstIn(card,'.bili-video-card__info--author,.bili-dyn-card-video__author,.bili-video-card__author,.up-name,.author,.upname')) ||
      (original ? fieldText(firstIn(original, '.dyn-orig-author__name')) : biliAuthor(root)) ||
      (original ? '' : defaultAuthor);
    const postedAt = publicationTime(card, yt
      ? 'time,#metadata-line span,.ytContentMetadataViewModelMetadataText:not(:has(a)),.yt-content-metadata-view-model-wiz__metadata-text:not(:has(a)),.inline-metadata-item'
      : 'time,.bili-video-card__info--date,.bili-dyn-card-video__date,.bili-video-card__date,.pubdate,.date,.time') ||
      (yt ? '' : publicationTime(original || root, original ? '.dyn-orig-author__time,.dyn-orig-author__date' : '.bili-dyn-time,.bili-dyn-item__header time'));
    return {title:title.slice(0,1000), raw:raw || title, node:titleNode, videoId:videoId || card.dataset.bvid || card.dataset.aid || '', author:author.slice(0,180), postedAt};
  }
  function r18FeedParts(root) {
    const parts = [], content = root.querySelector('.bili-dyn-item__body');
    const split = (node, forwarded = false) => {
      if (!eligible(node) || !text(node)) return;
      if (node.matches('.bili-dyn-content__orig.reference') || node.matches('.bili-dyn-content__orig') && node.querySelector('.dyn-orig-author')) forwarded = true;
      if (node.matches('.dyn-orig-author')) { parts.push({node:node.querySelector('.dyn-orig-author__name')||node,field:'forwardAuthor',forwarded:true}); return; }
      if(node.matches('.dyn-card-opus')){const summary=node.querySelector('.dyn-card-opus__summary');if(summary&&eligible(summary))parts.push({node:summary,field:'body',forwarded});return;}
      if (node.matches('.bili-dyn-card-video')) {
        const title=node.querySelector('.bili-dyn-card-video__title');
        if(title&&eligible(title))parts.push({node:title,field:'card',forwarded});return;
      }
      if(node.matches('.bili-dyn-card-courses')){const title=node.querySelector('.bili-dyn-card-courses__title');if(title&&eligible(title))parts.push({node:title,field:'card',forwarded});return;}
      if (node.querySelector('.dyn-orig-author,.bili-dyn-card-video,.bili-dyn-card-courses,.dyn-card-opus,.bili-dyn-content__orig.reference')) { for(const child of node.children)split(child,forwarded); return; }
      parts.push({node,field:'body',forwarded});
    };
    if(content)split(content);
    return parts;
  }
  function r18MessageRoots(family) {
    const found = family === 'chatgpt' ? chatRoots() : [];
    const push = (root, role, content, id = '') => {
      if (!root || !content || !eligible(root) || !eligible(content) || !['user','assistant','assistant-thought'].includes(role)) return;
      found.push({ node: content, owner: root, role, id: id ? family + ':' + role + ':' + id : '', turnId: '' });
    };
    const stable = e => e.getAttribute('data-message-id') || e.id || '';
    if (family === 'deepseek') {
      for(const e of document.querySelectorAll('.ds-message')){
        const item=e.closest('[data-virtual-list-item-key]'),key=item?.getAttribute('data-virtual-list-item-key')||stable(e);
        const thought=e.querySelector('.ds-think-content .ds-markdown');
        const answer=e.querySelector('.ds-assistant-message-main-content');
        const user=e.querySelector('.ds-collapsible-text');
        // Some virtualized rows put the visible reasoning inside the answer
        // wrapper. Keep the old manual anchor but never reuse it as an answer.
        const replies = answer && !answer.querySelector('.ds-think-content') ? [answer] :
          [...e.querySelectorAll('.ds-markdown')].filter(node => !node.closest('.ds-think-content') && eligible(node));
        if(user&&!replies.length&&!thought)push(e,'user',user,key);
        if(thought)push(e,'assistant-thought',thought,key);
        for (const [index, reply] of replies.entries()) push(e,'assistant',reply,index && key ? key+':part-'+index : key);
      }
    } else if (family === 'yuanbao') {
      for (const e of document.querySelectorAll('.agent-chat__list__item--human,.agent-chat__list__item--ai')) {
        const ai = e.classList.contains('agent-chat__list__item--ai');
        const content = e.querySelector(ai ? '.hyc-content-md-done,.hyc-content-md,.agent-chat__speech-text,.agent-chat__bubble__content' : '.hyc-component-text .hyc-content-text,.hyc-content-text,.agent-chat__bubble__content');
        push(e, ai ? 'assistant' : 'user', content, e.getAttribute('data-conv-id') || stable(e));
      }
    } else if (family === 'grok') {
      for (const e of document.querySelectorAll('[data-testid="user-message"],[data-testid="assistant-message"]'))
        push(e, e.getAttribute('data-testid') === 'user-message' ? 'user' : 'assistant', e, e.closest('[id^="response-"]')?.id || stable(e));
    } else if (family === 'kimi') {
      const list = document.querySelector('.chat-content-list,.message-list,.chat-detail-content');
      for (const e of list?.querySelectorAll('.chat-content-item,.segment') || []) {
        const role = e.matches('.chat-content-item-user,.segment-user') ? 'user' : e.matches('.chat-content-item-assistant,.segment-assistant') ? 'assistant' : '';
        push(e, role, e, stable(e));
      }
    } else if (family === 'doubao') {
      const list = document.querySelector('[data-testid="message-list"],[class*="message-list-"],.container-PvPoAn,.scroll-view-OEiNXD');
      const candidates = [...(list?.querySelectorAll('[data-testid="union_message"],[data-testid="message-block-container"],[class*="inner-item-"],[class*="top-item-"]') || [])].filter(eligible);
      for (const e of candidates.filter(node => !candidates.some(other => other !== node && other.contains(node)))) {
        const user = e.matches('[data-testid="send_message"],[class*="bg-g-send-msg-bubble"]') || e.querySelector('[data-testid="send_message"],[class*="bg-g-send-msg-bubble"],[data-foundation-type="send-message-action-bar"]');
        const assistant = e.matches('[data-testid="receive_message"],[class*="bg-g-receive-msg-bubble"]') || e.querySelector('[data-testid="receive_message"],[class*="bg-g-receive-msg-bubble"],[data-foundation-type="receive-message-action-bar"]') || (e.matches('[class*="inner-item-"],[class*="top-item-"]') && e.querySelector('.flow-markdown-body,.md-box-root'));
        if (user && assistant) continue;
        const content = e.querySelector('[data-testid="message_text_content"],[data-testid="message_content"],.flow-markdown-body,.md-box-root,[class*="bg-g-send-msg-bubble"],[class*="bg-g-receive-msg-bubble"]');
        push(e, user ? 'user' : assistant ? 'assistant' : '', content, stable(e));
      }
    } else if (family === 'gemini') {
      const list = document.querySelector('#chat-history,[data-test-id="chat-history-container"],share-viewer .chat-history') || mainRoot();
      for (const turn of list?.querySelectorAll('user-query,model-response,share-turn-viewer response-container') || []) {
        const user = turn.matches('user-query');
        const content = user ? turn.querySelector('.query-text') || turn.querySelector('user-query-content') :
          messageContent(turn, 'message-content .markdown-main-panel, message-content:not(:has(.markdown-main-panel))');
        push(turn, user ? 'user' : 'assistant', content, stable(turn));
      }
    }
    const additional = {
      chatgpt: ['[data-turn="user"]','[data-turn="assistant"]'],
      mistral: ['[data-testid="user-message"]','[data-testid="assistant-message"]'],
      poe: ['[class*="humanMessage"],[data-testid="human-message"]','[class*="botMessage"],[data-testid="bot-message"]'],
      claude: ['[data-testid="user-message"]','[data-testid="assistant-message"],.font-claude-response,[data-is-streaming] .standard-markdown'],
      qwen: ['.chat-user-message,.qwen-chat-message-user,.message-user',' .chat-assistant-message,.qwen-chat-message-assistant,.message-assistant'],
      perplexity: ['[data-testid="user-query"],[data-testid="query"],.group\\/query h1','[data-testid="answer"],[data-testid="answer-content"],.group\\/answer .prose'],
      copilot: ['[data-content="user-message"],[data-testid="user-message"]','[data-content="ai-message"],[data-testid="ai-message"]'],
      ernie: ['[data-role="user"],.user-message,.question-content','[data-role="assistant"],.assistant-message,.answer-content'],
      zhipu: ['.user-message,.user-msg,.conversation-question',' .assistant-message,.assistant-msg,.conversation-answer']
    }[family];
    // A page can contain different generations of message containers at once.
    // Fill the gaps using explicit role attributes, never alternating by order.
    const main = document.querySelector('main,[role="main"]') || document.body;
    const owners = new Set(found.map(m => m.owner));
    const covered = new Set();
    for (const owner of owners) {
      for (let p = owner; p && !covered.has(p); p = p.parentElement) covered.add(p);
    }
    for (const [i,role] of ['user','assistant'].entries()) {
      const selector = [additional?.[i], '[data-message-author-role="'+role+'"]',
        '[data-message-role="'+role+'"]','[data-role="'+role+'"]'].filter(Boolean).join(',');
      for (const node of main.querySelectorAll(selector)) {
        if (covered.has(node) || !eligible(node)) continue;
        let parent = node.parentElement;
        while (parent && !owners.has(parent)) parent = parent.parentElement;
        if (parent) continue;
        const content = messageContent(node, '[data-message-content],.markdown,.prose,.qwen-markdown' +
          (family === 'claude' ? ',.standard-markdown' : ''));
        push(node,role,content,stable(node));
      }
    }
    // Resolve nested markers in DOM order. Repeated text in separate turns
    // must remain independently navigable even if the questions are identical.
    const roots = new Set();
    return found.sort((a,b) => a.owner === b.owner ? 0 : a.owner.compareDocumentPosition(b.owner) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
      .filter(({node,owner}) => {
        if (roots.has(node)) return false;
        for (let p = owner.parentElement; p; p = p.parentElement) if (roots.has(p)) return false;
        roots.add(owner);
        roots.add(node);
        return true;
      });
  }

  // Shared with the native selection/highlight tools. Keep every supported
  // conversation adapter on the same message boundaries; omit app navigation.
  function manualSourceRoots(){
    const site=r18SiteInfo(url());
    return site.conversation ? r18MessageRoots(site.family).map(message=>message.node) : null;
  }

  function messageText(node, role, family) {
    let raw=text(node, true);
    if (family === 'gemini' && role === 'user') {
      // Gemini marks visually rendered prompt lines aria-hidden and supplies a duplicate accessible heading.
      const prompt = node.matches('.query-text') ? node : node.querySelector('.query-text') || node;
      const lines = [...prompt.querySelectorAll('.query-text-line')].filter(line =>
        !line.closest('[hidden]') && getComputedStyle(line).display !== 'none' &&
        getComputedStyle(line).visibility !== 'hidden');
      const roots = lines.length ? lines : [node];
      // Gemini can put its speaker cue inside the first visible line or inside a heading.
      // Drop the stand-alone cue once. A prompt beginning with the words “You said …” remains intact.
      const walker = document.createTreeWalker(roots[0], NodeFilter.SHOW_TEXT);
      let first;
      while ((first = walker.nextNode()) && (!first.data.trim() || (!lines.length && !eligible(first.parentElement)))) { /* Skip hidden or empty nodes. */ }
      // Offscreen turns have content-visibility:auto; their innerText can stay empty until scrolled.
      const lineText = lines.map(line => {
        const nodes = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        let part, value = '';
        while ((part = nodes.nextNode())) {
          if (!part.parentElement.closest('button,[role="button"],[hidden],[data-sci-translation]')) value += part.data;
        }
        return value.replace(/[\u200b\ufeff]/g,'').trim();
      }).filter(Boolean).join(' ');
      if (lineText) raw = lineText;
      const cue = first?.data.trim();
      if (cue && /^(?:you said|you asked|你说|您说|你问|您问)\s*[：:]?$/iu.test(cue) && raw.startsWith(cue) && raw.length > cue.length)
        raw = raw.slice(cue.length).trimStart();
      else if (!lineText && prompt.querySelector(headingSelector))
        raw = raw.replace(/^(?:you said|you asked|你说|您说|你问|您问)(?:\s*[：:]\s*|\s+)/iu,'');
    }
    return raw;
  }

  function markdownSection(e) {
    if (!e.matches('p') || e.childElementCount !== 1 || !e.firstElementChild.matches('strong,b') ||
        e.closest('li,pre,table,blockquote')) return false;
    const label = text(e);
    return label.length >= 2 && label.length <= 96 && label === text(e.firstElementChild) &&
      !/[。；;.!！]$/.test(label);
  }

  function collect(outlineOnly=false, textCache=null, feed=null) {
    outlineTextCache = textCache;
    visibility = new WeakMap();
    try { return collectPage(outlineOnly,feed); } finally { visibility = null; outlineTextCache = null; }
  }
  function collectPage(outlineOnly,feed){
    const sourceUrl=url(),site=r18SiteInfo(sourceUrl),isChat=site.conversation,isFeed=site.feed,main=mainRoot();
    if(r18IdentityUrl!==sourceUrl){r18NodeIds=new WeakMap();r18NodeSequence=0;r18IdentityUrl=sourceUrl;}
    const scholarly=!!document.querySelector('meta[name="citation_doi"],meta[name="citation_journal_title"]');
    const kind=isChat?'conversation':isFeed?'article':scholarly?'paper':'article';
    const outline=[],blocks=[],map=new Map(),ids=new Map();let total=0,truncated=false,lastUser=null;
    const base={sourceUrl,kind,documentToken:token,title:document.title,loadedOnly:true,...(isChat||isFeed?{site:site.family,outlineKind:isChat?'conversation':'feed'}:{})};
    const make=(node,prefix,extra={},raw=text(node))=>{
      if(!raw)return null;
      if(total+raw.length>2000000||blocks.length>=10000){truncated=true;return null;}
      const stable=node.id||(isChat||isFeed?r18NodeId(node):''),key=prefix+':'+(stable?'dom:'+stable:'text:'+hash(raw));const count=(ids.get(key)||0)+1;ids.set(key,count);
      const id=key+':'+count;const row={id,text:raw,sourceUrl,...(isChat||isFeed?{documentToken:token}:{}),role:extra.role||'author',...extra};
      total+=raw.length;map.set(id,{node,row,uniqueKey:key,stable:Boolean(stable||extra.messageId)});return row;
    };
    function body(node,prefix,role,turnId,messageId,parentId){
      const sectionStack=[];let sectionId=parentId||'';
      const assistant = isChat && role === 'assistant';
      const headings = assistant ? headingSelector + ',p:has(>strong:only-child,>b:only-child)' : headingSelector;
      let nodes=Array.from(node.querySelectorAll(outlineOnly ? headings : headingSelector+',p,li,pre,table,blockquote')).filter(eligible);
      const plosSections = outlineOnly && scholarly && node.querySelector('#artTitle') && node.querySelector('#figure-carousel-section');
      nodes=nodes.filter(e=>{
        if (assistant && outlineOnly && !e.matches(headingSelector) && !markdownSection(e)) return false;
        if (plosSections && (e.id === 'artTitle' || e.closest('#figure-carousel-section'))) return false;
        if(e.closest('pre,table,blockquote')!==e&&e.closest('pre,table,blockquote')&&node.contains(e.closest('pre,table,blockquote')))return false;
        if(e.matches('li')&&e.querySelector('p,li'))return false;
        return true;
      });
      if(!outlineOnly&&!nodes.length&&text(node))nodes=[node];
      for(const e of nodes){
        const bold = assistant && markdownSection(e);
        const isHeading = e.matches(headingSelector) || bold;
        const level = bold ? 4 : Number(e.getAttribute('aria-level') || e.tagName.slice(1)) || 2;
        if(isHeading){while(sectionStack.length&&sectionStack.at(-1).level>=level)sectionStack.pop();}
        const row=make(e,prefix,{role,turnId,messageId,sectionId,sectionPath:[...(parentId?[parentId]:[]),...sectionStack.map(h=>h.id)]});if(!row)continue;
        if(isHeading){
          const h={...row,title:row.text,level:kind==='conversation'?Math.min(6,level+2):level,parentId:sectionStack.at(-1)?.id||parentId||null};
          outline.push(h);sectionId=h.id;sectionStack.push({id:h.id,level});row.sectionId=h.id;row.sectionPath=[...(parentId?[parentId]:[]),...sectionStack.map(h=>h.id)];
        }
        blocks.push(row);
      }
    }
    const feedItems = feed ? feed.visible() : [];
    const messages = isChat ? r18MessageRoots(site.family) : [];
    if(isChat){
      for(const m of messages){
        if (outlineOnly && m.role === 'assistant-thought') continue;
        const raw=messageText(m.node,m.role,site.family);
        if(!raw)continue;
        let messageId=m.id||site.family+':'+m.role+':'+r18NodeId(m.owner||m.node);
        const previous = map.get('message:'+messageId);
        if (previous) {
          if (previous.row.role === m.role && previous.row.text === raw) continue;
          messageId += ':' + r18NodeId(m.owner || m.node);
        }
        if(m.role==='user')lastUser={id:'message:'+messageId,turnId:m.turnId||messageId};
        const turnId=m.turnId||lastUser?.turnId||messageId,id='message:'+messageId;
        const title=m.role==='user'?raw.replace(/\s+/g,' ').slice(0,1000):m.role==='assistant-thought'?'思考（AI生成）':'回答（AI生成）';
        const row={id,title,text:raw,role:m.role,sourceUrl,documentToken:token,messageId,turnId,level:m.role==='user'?1:2,parentId:m.role!=='user'?lastUser?.id||null:null};
        outline.push(row);map.set(id,{node:m.node,row,uniqueKey:id,stable:Boolean(m.id),message:true});
        body(m.node,id,m.role,turnId,messageId,id);
      }
    }else if(isFeed){
      const seen=new Set();
      for(const root of feedItems){
        const entry = feed.get(root), video = entry.video;
        const postId = entry.postId ||= root.getAttribute('data-did') || 'node:' + r18NodeId(root);
        const id = entry.id ||= video ? 'video:' + site.family + ':' + (video.videoId || postId) : 'dynamic:' + postId;
        if (seen.has(id)) continue;
        seen.add(id);
        if (outlineOnly && entry.rendered) {
          for (const item of entry.rendered) { outline.push(item.row); map.set(item.row.id,item); }
          continue;
        }
        if (video) {
          const {node,title,videoId,author,postedAt} = video;
          const row = {id,title,text:video.raw,author,postedAt,videoId,postId,video:true,
            role:'author',sourceUrl,documentToken:token,level:1,parentId:null};
          outline.push(row);
          map.set(id,{node,row,uniqueKey:id,stable:true});
          if (outlineOnly) entry.rendered=[map.get(id)];
          else {
            const block=make(node,id,{postId,sectionId:id,sectionPath:[id]},video.raw);
            if (block) blocks.push(block);
            for (const part of entry.parts ||= r18FeedParts(root)) {
              if (part.node===node || part.node.contains(node)) continue;
              const child=make(part.node,id+':'+part.field,{role:part.forwarded?'forwarded-author':'author',postId,sectionId:id,sectionPath:[id]});
              if (child) blocks.push(child);
            }
          }
          continue;
        }
        if (outlineOnly) entry.rendered=[];
        if (!root.matches('.bili-dyn-list__item,.bili-dyn-item')) continue;
        const firstRow = outline.length;
        const timeNode=root.querySelector('.bili-dyn-item__header .bili-dyn-time');
        const author=biliAuthor(root),postedAt=timeNode&&eligible(timeNode)?text(timeNode):'';
        const parts=r18FeedParts(root);if(!author&&!parts.length)continue;
        const raw=text(root),row={id,title:[author||'动态',postedAt].filter(Boolean).join(' · '),text:raw,author,postedAt,postId,role:'author',sourceUrl,documentToken:token,level:1,parentId:null};
        outline.push(row);map.set(id,{node:root,row,uniqueKey:id,stable:true});
        for(const [index,part] of parts.entries()){
          const child=make(part.node,id+':'+part.field,{role:part.forwarded?'forwarded-author':'author',postId,sectionId:id,sectionPath:[id]});if(!child)continue;
          const label=part.field==='forwardAuthor'?'转发来源：':part.field==='card'?'卡片：':part.forwarded?'转发正文：':'正文：';
          outline.push({...child,title:label+child.text.replace(/\s+/g,' ').slice(0,140),field:part.field,level:2,parentId:id});blocks.push(child);
        }
        if (outlineOnly) entry.rendered=outline.slice(firstRow).map(row=>({...map.get(row.id),row}));
      }
    } else if (main) {
      // The page title is already in the toolbar. Use the same section root
      // as the final reading view when MediaWiki exposes its article body.
      const wiki = outlineOnly && document.querySelector('#mw-content-text .mw-parser-output');
      const paper = outlineOnly && scholarly && (main.matches('article') ? main : main.querySelector('article'));
      body(wiki || paper || main,'article','author','','',null);
    }
    if (outlineOnly) return {...base, map, outline:outline.map(r => ({
      id:r.id, title:r.title.slice(0,1000), text:r.text.slice(0,24000), textTruncated:r.text.length>24000,
      level:r.level, parentId:r.parentId, role:r.role,
      ...(r.video ? {video:true,videoId:r.videoId,author:r.author,postedAt:r.postedAt} : {})
    }))};
    for(const entry of map.values())entry.ambiguous=!entry.stable&&ids.get(entry.uniqueKey)>1;
    const images=Array.from(new Set((isFeed?feedItems:isChat?messages.map(m=>m.node):[main||document.body]).flatMap(root=>Array.from(root.querySelectorAll('img'))))).filter(eligible).map((node,i)=>{const src=node.currentSrc||node.src;if(!/^https?:|^data:image\//.test(src))return null;const row={id:'image:'+hash(src)+':'+i,src,title:node.alt||'图片 '+(i+1),caption:text(node.closest('figure')?.querySelector('figcaption'))||node.alt||'',sourceUrl};map.set(row.id,{node,row,stable:true});return row;}).filter(Boolean);
    refs=map;
    return{...base,outline,blocks,images,truncated,revision:hash(JSON.stringify(isChat||isFeed?[blocks.map(b=>[b.id,b.text]),outline.map(r=>r.video?[r.id,r.title,r.text,r.parentId,r.author,r.postedAt]:[r.id,r.title,r.text,r.parentId])]:blocks.map(b=>[b.id,b.text]))),adapterStatus:isChat?(outline.length?'matched':'unrecognized'):'generic',reason:kind==='conversation'?(outline.length?'仅当前会话已加载的提问与回答；未加载历史不在范围内':'当前站点消息结构尚未识别；没有将页面标题冒充对话'):blocks.length?'本地原生内容；不自动调用模型':'当前未发现可读取的正文',selection:null};
  }
  function position(){
    const source=cached;if(!source)return null;
    if (source.outlineKind==='feed' && source.outline.length) {
      // Reading order in vertical feeds and grids is monotone by row.
      let lo=0, hi=source.outline.length;
      while (lo<hi) {
        const mid=(lo+hi)>>>1, node=refs.get(source.outline[mid].id)?.node;
        if (node?.isConnected && node.getBoundingClientRect().top<=130) lo=mid+1;
        else hi=mid;
      }
      return source.outline[Math.max(0,lo-1)].id;
    }
    let best=null;
    for(const row of source.outline){const e=refs.get(row.id)?.node;if(!e?.isConnected)continue;const y=e.getBoundingClientRect().top;if(y<=130)best=row.id;else if(!best){best=row.id;break;}else break;}
    return best;
  }
  function selection(){
    const s=getSelection();if(!s||s.isCollapsed||!s.rangeCount)return null;
    const parent=n=>n?.nodeType===1?n:n?.parentElement;
    if(!parent(s.anchorNode)||!eligible(parent(s.anchorNode))||!eligible(parent(s.focusNode)))return null;
    const chosen=s.toString();if(!chosen.trim()||chosen.length>120000)return null;
    const matches=cached.blocks.filter(b=>{const e=refs.get(b.id)?.node;return e?.contains(s.anchorNode)&&e.contains(s.focusNode)&&b.text.includes(chosen);});
    if(matches.length===1)return{blockId:matches[0].id,text:chosen};
    const selected=s.getRangeAt(0),parts=[];
    for(const b of cached.blocks){const e=refs.get(b.id)?.node;if(!e||!eligible(e)||!selected.intersectsNode(e))continue;
      const segment=document.createRange();segment.selectNodeContents(e);
      if(e.contains(selected.startContainer))segment.setStart(selected.startContainer,selected.startOffset);
      if(e.contains(selected.endContainer))segment.setEnd(selected.endContainer,selected.endOffset);
      const exact=segment.toString();if(exact.trim()&&b.text.includes(exact))parts.push({blockId:b.id,text:exact});
    }
    return parts.length?{parts,text:parts.map(p=>p.text).join('\n\n')}:null;
  }
  let annotations=[];
  function textNodes(node){const nodes=[],walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);while(walker.nextNode())if(eligible(walker.currentNode.parentElement))nodes.push(walker.currentNode);return nodes;}
  function rangeAt(node,start,end){const nodes=textNodes(node),range=document.createRange();let offset=0,started=false;for(const n of nodes){const next=offset+n.length;if(!started&&start<next){range.setStart(n,start-offset);started=true;}if(started&&end<=next){range.setEnd(n,end-offset);return range;}offset=next;}return null;}
  function anchorMatches(anchor){
    if(anchor.sourceUrl!==url()||typeof anchor.quote!=='string'||!anchor.quote)return[];
    const found=[];
    for(const b of cached.blocks){const entry=refs.get(b.id);if(!entry?.node?.isConnected)continue;const raw=textNodes(entry.node).map(n=>n.data).join('');let from=0,index;
      while((index=raw.indexOf(anchor.quote,from))>=0){const range=rangeAt(entry.node,index,index+anchor.quote.length);if(range)found.push({range,node:entry.node,context:(!anchor.prefix||raw.slice(Math.max(0,index-anchor.prefix.length),index)===anchor.prefix)&&(!anchor.suffix||raw.slice(index+anchor.quote.length,index+anchor.quote.length+anchor.suffix.length)===anchor.suffix),stable:!!anchor.domId&&entry.node.id===anchor.domId||!!anchor.messageId&&b.messageId===anchor.messageId});from=index+Math.max(1,anchor.quote.length);}
    }
    const contextual=found.filter(x=>x.context),stable=contextual.filter(x=>x.stable);return stable.length?stable:contextual.length?contextual:found;
  }
  function paint(){const ranges=[],results=[];for(const a of annotations){const matches=anchorMatches(a),found=matches.length===1;if(found)ranges.push(matches[0].range);results.push({id:a.id,found,reason:found?'':matches.length?'原句有多处相同位置，请重新定位':'当前已加载内容中未找到原句'});}if(globalThis.Highlight&&CSS.highlights){let style=document.getElementById('brevess-web-annotations-style');if(!style){style=document.createElement('style');style.id='brevess-web-annotations-style';style.textContent='::highlight(brevess-web-annotations){background:#ffe89b;color:inherit}';document.head.append(style);}CSS.highlights.set('brevess-web-annotations',new Highlight(...ranges));}return results;}
  async function capture(){await read();const selected=selection();if(!selected)throw Error('SELECTION_STALE');return(selected.parts||[selected]).map(part=>{const b=cached.blocks.find(b=>b.id===part.blockId),node=refs.get(part.blockId)?.node,raw=textNodes(node).map(n=>n.data).join(''),index=raw.indexOf(part.text);if(index<0||raw.indexOf(part.text,index+1)>=0)throw Error('WEB_ANCHOR_AMBIGUOUS');return{id:(crypto.randomUUID?.() ?? globalThis.BrevessDocumentUuid()),sourceUrl:url(),quote:part.text,prefix:raw.slice(Math.max(0,index-48),index),suffix:raw.slice(index+part.text.length,index+part.text.length+48),blockId:part.blockId,domId:node.id||'',messageId:b.messageId||'',note:'',createdAt:new Date().toISOString()};});}
  async function restore(items){
    await read();
    const next = Array.isArray(items) ? items : [];
    const changed = JSON.stringify(next) !== JSON.stringify(annotations);
    annotations = next;
    const result = paint();
    if (changed) document.dispatchEvent(new Event('brevess:web-annotations-updated'));
    return result;
  }
  function annotationOccurrences() {
    return annotations.filter(a=>a.sourceUrl===url()).map(a=>({highlightId:'web-anchor:'+a.id,
      quote:a.quote, note:a.note || '', source:'manual', categoryId:'web_note',categoryName:'网页标注'}));
  }
  async function locateAnnotation(id) {
    const anchor=annotations.find(a=>a.id===id && a.sourceUrl===url());
    return !!anchor && (await locateAnchor(anchor)).found;
  }
  async function locateAnchor(anchor){await read();const matches=anchorMatches(anchor);if(matches.length!==1)return{found:false,reason:matches.length?'原句有多处相同位置，请重新定位':'当前已加载内容中未找到原句'};matches[0].node.scrollIntoView({behavior:'smooth',block:'center'});return{found:true};}
  function redactSnapshot(html,{highlights=true,reading=true}={}) {
    if(typeof html!=='string'||html.length>100000000)throw Error('WEB_SNAPSHOT_INVALID');
    const doc=new DOMParser().parseFromString(html,'text/html');
    if (highlights) {
      for (const e of doc.querySelectorAll('.brevess-static-note-link,[data-brevess-export-snapshot-version] section[id^="brevess-note-"]')) e.remove();
      for (const e of doc.querySelectorAll('.sci-highlight,.sci-llm-highlight,.sci-manual-highlight,[data-annotation-id]')) e.replaceWith(...e.childNodes);
    }
    if (reading) {
      for (const e of doc.querySelectorAll('[data-sci-translation],.bv-offline-translation')) e.remove();
      for (const appendix of doc.querySelectorAll('[data-brevess-export-snapshot-version]')) {
        for (const item of appendix.querySelectorAll(':scope > h3,:scope > blockquote,:scope > p:not(:has(.brevess-static-note-link))')) item.remove();
      }
    }
    for (const appendix of doc.querySelectorAll('[data-brevess-export-snapshot-version]')) {
      if (!appendix.querySelector('section,.bv-offline-translation,[data-sci-translation]')) appendix.remove();
    }
    return '<!doctype html>\n'+doc.documentElement.outerHTML;
  }
  let readingFeed = null;
  async function read(){
    if (globalThis.BrevessPageAccess?.mode === 'all') throw Error('PAGE_DISABLED');
    const sourceUrl=url();
    if(dirty || cached?.sourceUrl!==sourceUrl) {
      const site=r18SiteInfo(sourceUrl);
      if (readingFeed?.sourceUrl!==sourceUrl) readingFeed=site.feed ? createFeedIndex(sourceUrl,site.family) : null;
      cached=collect(false,null,readingFeed);
      dirty=false;
      if(annotations.length)paint();
    }
    renew();
    return {...cached,selection:selection(),currentId:position()};
  }
  async function locate(ref){
    await read();if(!ref||ref.sourceUrl!==cached.sourceUrl||ref.documentToken&&ref.documentToken!==token)return{found:false,reason:'来源页面已改变；保留原引用'};
    const entry=refs.get(ref.id);if(!entry||!entry.node.isConnected||entry.ambiguous)return{found:false,reason:'原文不在当前加载内容中，或存在重复来源'};
    if(ref.src){if(entry.row.src!==ref.src)return{found:false,reason:'图片来源已变化'};entry.node.scrollIntoView({behavior:'smooth',block:'center'});return{found:true};}
    const expected=ref.sourceText??ref.text??ref.title;
    // Older saved message references omit paragraph separators. Accept either
    // exact representation, but never jump to a changed reply with the same id.
    const current = entry.message ? messageText(entry.node, entry.row.role, cached.site) : text(entry.node);
    if(expected && current !== expected && !(entry.message && cached.site !== 'gemini' && text(entry.node) === expected))
      return{found:false,reason:'原消息或段落已编辑；保留原引用，未跳转到其他内容'};
    entry.node.scrollIntoView({behavior:'smooth',block:'center'});
    try{const range=document.createRange();range.selectNodeContents(entry.node);if(globalThis.Highlight&&CSS.highlights){let style=document.getElementById('brevess-web-source-style');if(!style){style=document.createElement('style');style.id='brevess-web-source-style';style.textContent='::highlight(brevess-web-source){background:#ffe89b;color:inherit}';document.head.append(style);}CSS.highlights.set('brevess-web-source',new Highlight(range));setTimeout(()=>CSS.highlights.delete('brevess-web-source'),1400);}}catch(_){}
    return{found:true,id:ref.id};
  }
  let positionTimer=null, lastReportedPosition;
  function positionChanged(){
    if (positionTimer) return;
    positionTimer=setTimeout(()=>{
      positionTimer=null;
      if (!cached) return;
      const currentId=position(), key=url()+'|'+currentId;
      if (key===lastReportedPosition) return;
      lastReportedPosition=key;
      chrome.runtime.sendMessage({type:'BREVESS_WEB_READING_CHANGED',documentToken:token,sourceUrl:url(),position:true,currentId}).catch(()=>stop());
    },200);
  }
  function stop(){if(readingFeed){readingFeed=null;dirty=true;}observer?.disconnect();observer=null;clearTimeout(lease);clearTimeout(debounce);clearTimeout(positionTimer);positionTimer=null;lastReportedPosition=undefined;document.removeEventListener('scroll',positionChanged,true);}
  function displayOnlyChange(record) {
    const owner = '[data-sci-plugin-ui],[data-sci-translation],.bv-offline-translation,[data-wfg-reading-owned]';
    const owned = node => (node.nodeType === 1 ? node : node.parentElement)?.closest(owner);
    if (owned(record.target)) return true;
    if (record.type === 'attributes' && ['class','style'].includes(record.attributeName)) {
      const node = record.target;
      // Scroll-spy, sticky chrome and animation styles do not change reading structure.
      if (node.closest('nav,[role="navigation"]')) return true;
      if (record.attributeName === 'style' && !/(?:display|visibility|content-visibility)\s*:/i.test((record.oldValue || '')+';'+(node.getAttribute('style') || ''))) return true;
      if (record.attributeName === 'class') {
        const before = new Set((record.oldValue || '').split(/\s+/).filter(Boolean)), after = new Set(node.classList);
        const changed = [...before,...after].filter(name => before.has(name) !== after.has(name));
        if (changed.every(name => /(?:^|[-_])(?:active|current|stuck|sticky|fixed|scroll(?:ed|ing)?|in-view|visible-in-viewport)(?:$|[-_])/i.test(name))) return true;
      }
    }
    if (record.type !== 'childList') return false;
    const changed = [...record.addedNodes, ...record.removedNodes];
    return changed.length > 0 && changed.every(owned);
  }
  function geminiLineMutation(record) {
    if (pageSite.family !== 'gemini') return false;
    const element = record.target.nodeType === 1 ? record.target : record.target.parentElement;
    return !!element?.closest('user-query .query-text-line');
  }
  function renew(){
    if(!globalThis.chrome?.runtime?.id)return;
    clearTimeout(lease);lease=setTimeout(stop,90000);
    if(observer)return;
    document.addEventListener('scroll',positionChanged,{capture:true,passive:true});
    observer=new MutationObserver(records=>{
      if (readingFeed) {
        let changed=false;
        for (const r of records) if (!displayOnlyChange(r) && (readingFeed.update(r) || r.target?.nodeName==='IMG')) changed=true;
        if (!changed) return;
      } else if(!records.some(r=>!displayOnlyChange(r) && (geminiLineMutation(r) || !r.target?.parentElement?.closest(excluded))))return;
      dirty=true;clearTimeout(debounce);debounce=setTimeout(()=>chrome.runtime.sendMessage({type:'BREVESS_WEB_READING_CHANGED',documentToken:token,sourceUrl:url()}).catch(()=>stop()),450);
    });
    observer.observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true,attributeOldValue:true,attributeFilter:['id',...videoAttributes,'data-did','data-conv-id','data-virtual-list-item-key','data-testid','data-foundation-type','data-message-author-role','data-message-role','data-role','data-turn','data-message-content','data-turn-key','data-chatgpt-search-unit-key','data-message-id','data-chatgpt-selection-message-id','data-chatgpt-search-message-ids','hidden','aria-hidden','style','class']});
  }
  function connectOutline(port) {
    if (port.name !== 'brevess-live-outline' || port.sender?.id !== chrome.runtime.id ||
        port.sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('popup.html')) return;
    if (globalThis.BrevessPageAccess?.mode === 'all') { port.disconnect(); return; }
    const unsubscribe = globalThis.BrevessPageAccess?.observePage?.(mode => { if (mode === 'all') disconnect(); });
    let feed = null;
    let map = new Map(), scheduled, quietTimer, closed = false, lastRead = 0, lastChange = 0;
    let textCache = new WeakMap(), began = 0, hydrationTimer;
    let result, revision, needsOutline = true, hydrating = true;
    let lastUrl = '', lastRevision = '', lastBusy, lastPosition = '', positionFrame;
    const chatStop = 'button[aria-label="停止"],button[aria-label="停止生成"],button[aria-label="Stop" i],button[aria-label="Stop generating" i],button[aria-label="Stop streaming" i],[data-testid="stop-button"]';
    const busySelector = 'main[aria-busy="true"],article[aria-busy="true"],[role="main"][aria-busy="true"],[data-message-author-role][aria-busy="true"],[data-testid="stop-button"],[data-is-streaming="true"]';
    const send = message => { if (!closed) { try { port.postMessage(message); } catch (_) { close(); } } };
    function publish() {
      scheduled = null;
      const sourceUrl = url(), site = r18SiteInfo(sourceUrl);
      if (sourceUrl !== lastUrl) {
        feed = site.feed && document.body ? createFeedIndex(sourceUrl,site.family) : null;
        lastPosition = '';
        lastRevision = ''; lastBusy = undefined; lastUrl = sourceUrl; textCache = new WeakMap(); needsOutline = true; began = performance.now();
      }
      if (needsOutline) {
        if (site.feed && document.body && !feed) feed=createFeedIndex(sourceUrl,site.family);
        result = document.body ? collect(true,feed ? null : textCache,feed) : {outline:[],map:new Map(),kind:site.conversation?'conversation':'article'};
        map = result.map;
        if (feed || observed.size) trackVisible();
        revision = hash(JSON.stringify(result.outline.map(r => [r.id,r.title,r.text,r.textTruncated,r.parentId,r.level,...(r.video?[r.author,r.postedAt]:[])])));
        needsOutline = false;
      }
      lastRead = performance.now();
      const root = document.querySelector('main,[role="main"],article') || document.body;
      const emptyShell = !result.outline.length && (!root || !root.innerText?.trim() ||
        root.querySelector('[role="progressbar"],[data-loading="true"],[data-testid*="skeleton" i]') ||
        site.saved && !root.querySelector('[data-message-author-role],[data-chatgpt-search-unit-key]'));
      hydrating = Boolean(emptyShell && lastRead-began<8000);
      clearTimeout(hydrationTimer);
      if (hydrating) hydrationTimer=setTimeout(schedule,Math.max(1,8010-(lastRead-began)));
      const loading = site.conversation ? document.readyState !== 'complete' : document.readyState === 'loading' && !result.outline.length;
      const busy = loading || hydrating || (site.conversation && lastChange > 0 && lastRead - lastChange < 380) ||
        (site.conversation || !result.outline.length) && [...document.querySelectorAll(site.family==='chatgpt' ? busySelector+','+chatStop : busySelector)].some(e => e.getClientRects().length && !e.closest('[hidden],[aria-hidden="true"],[data-sci-plugin-ui]'));
      if (lastRevision !== revision || lastBusy !== busy) {
        send({type:'outline',sourceUrl,documentToken:token,title:document.title,kind:site.feed?'feed':result.kind,revision,busy,
          ...(lastRevision === revision ? {} : {outline:result.outline})});
      }
      lastRevision = revision; lastBusy = busy;
    }
    function schedule() {
      if (closed || scheduled != null) return;
      scheduled = setTimeout(publish, Math.max(0, 160 - (performance.now() - lastRead)));
    }
    function changed() {
      needsOutline = true;
      lastChange = performance.now();
      schedule(); clearTimeout(quietTimer);
      if (!feed) quietTimer = setTimeout(schedule, 405);
    }
    const watch = new MutationObserver(records => {
      let relevant = false;
      const site = r18SiteInfo(lastUrl);
      for (const r of records) {
        if (feed) {
          if (!displayOnlyChange(r) && feed.update(r)) relevant=true;
          continue;
        }
        if (!affectsOutline(r)) continue;
        relevant = true;
        let node = r.target.nodeType === 1 ? r.target : r.target.parentElement;
        while (node) { textCache.delete(node); node=node.parentElement; }
        // A previously hidden or detached subtree may have changed before it returned.
        if (r.type==='attributes' || [...r.addedNodes].some(n => n.nodeType===1 && n.childElementCount)) textCache=new WeakMap();
      }
      if (relevant || url() !== lastUrl) changed();
      function affectsOutline(r) {
        if (displayOnlyChange(r)) return false;
        if (geminiLineMutation(r)) return true;
        const target = r.target.nodeType === 1 ? r.target : r.target.parentElement;
        if (!target) return false;
        if (site.family==='chatgpt' &&
            (target.closest(chatStop) || r.attributeName==='aria-label' && target.tagName==='BUTTON' ||
             r.type==='childList' && [...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1 && (n.matches(chatStop)||n.querySelector(chatStop))))) return true;
        if (target.closest(excluded) && !(r.type==='attributes' && ['hidden','aria-hidden'].includes(r.attributeName) && !target.parentElement?.closest(excluded))) return target.matches('[data-testid="stop-button"]');
        if (r.type === 'childList' && ![...r.addedNodes,...r.removedNodes].some(n =>
          n.nodeType === 3 || n.nodeType === 1 && (!n.matches(excluded) || n.matches('[data-testid="stop-button"]')))) return false;
        // On a document with established headings, body edits have their own
        // workspace observer. Only changes to heading text, identity, structure
        // or visibility need an outline traversal.
        if (!site.conversation && !hydrating && map.size) {
          if (r.attributeName === 'aria-busy') { schedule(); return false; }
          if (r.type === 'characterData') return Boolean(target.closest(headingSelector));
          if (r.type === 'childList' && !target.closest(headingSelector) &&
              ![...r.addedNodes, ...r.removedNodes].some(node => node.nodeType === 1 &&
                (node.matches(headingSelector) || node.querySelector(headingSelector)))) return false;
        }
        if (!site.conversation && r.type === 'attributes' && !target.closest(headingSelector) && !target.matches(headingSelector+',main,article,[role="main"],[data-testid],[data-message-author-role],[data-chatgpt-search-unit-key],[data-is-streaming]') &&
            !target.querySelector(headingSelector+',[data-message-author-role]')) return false;
        const main = document.querySelector(site.conversation ? 'main,[role="main"]' : 'main,[role="main"],article');
        return !main || main.contains(target) || target.contains(main);
      }
    });
    // Measure the title nearest the viewport only among actual candidates.
    // Scrolling never walks the entire list, even after thousands of uploads.
    const visible = new Set();
    let observed = new Map(), intersections;
    function trackVisible() {
      if (!feed) { intersections?.disconnect(); observed.clear(); visible.clear(); return; }
      intersections ||= new IntersectionObserver(entries=>{
        for (const item of entries) {
          if (item.isIntersecting && observed.has(item.target)) visible.add(item.target);
          else visible.delete(item.target);
        }
      });
      const next = new Map();
      for (const [id,{node}] of map) {
        next.set(node,id);
        if (!observed.has(node)) intersections.observe(node);
      }
      for (const node of observed.keys()) if (!next.has(node)) {
        intersections.unobserve(node); visible.delete(node);
      }
      observed = next;
    }
    function scrollPosition() {
      const site = r18SiteInfo(lastUrl);
      if (positionFrame != null || !map.size || (!site.conversation && !site.feed)) return;
      positionFrame = setTimeout(() => {
        positionFrame = null;
        let id = '', nearest = Infinity;
        for (const entry of (feed ? visible : map.values())) {
          const node = feed ? entry : entry.node;
          const rect = node.getBoundingClientRect();
          if (rect.bottom <= 0 || rect.top > innerHeight || Math.abs(rect.top) >= nearest) continue;
          nearest = Math.abs(rect.top); id = feed ? observed.get(node) : entry.row.id;
        }
        if (id && id !== lastPosition) { lastPosition = id; send({type:'position',id,sourceUrl:url(),documentToken:token}); }
      },150);
    }
    const events = [[document,'readystatechange',schedule],[window,'load',schedule],[window,'pageshow',changed],
      [window,'popstate',changed],[window.navigation,'currententrychange',changed],[document,'scroll',scrollPosition]];
    function close() {
      unsubscribe?.();
      closed = true; intersections?.disconnect(); visible.clear(); observed.clear(); feed=null; watch.disconnect(); clearTimeout(scheduled); clearTimeout(quietTimer); clearTimeout(hydrationTimer); clearTimeout(positionFrame);
      for (const [target,event,handler] of events) target?.removeEventListener(event,handler,true);
      window.removeEventListener('pagehide',disconnect); map.clear();
    }
    function disconnect() { close(); try { port.disconnect(); } catch (_) {} }
    port.onDisconnect.addListener(close);
    port.onMessage.addListener(m => {
      if (m?.type !== 'locate') return;
      // Virtual lists can recycle an element before the coalesced refresh.
      if (needsOutline && r18SiteInfo(url()).feed) { clearTimeout(scheduled); publish(); }
      const node = m.documentToken === token && m.sourceUrl === url() && map.get(m.id)?.node;
      if (node?.isConnected) node.scrollIntoView({behavior:'smooth',block:'center'});
      send({type:'located',id:m.id,found:Boolean(node?.isConnected),sourceUrl:url(),documentToken:token});
    });
    for (const [target,event,handler] of events) target?.addEventListener(event,handler,{capture:true,passive:true});
    window.addEventListener('pagehide',disconnect,{once:true});
    watch.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeOldValue:true,
      attributeFilter:['id',...videoAttributes,'class','style','hidden','aria-hidden','aria-label','aria-level','role','aria-busy','data-is-streaming','data-message-author-role','data-message-id','data-testid','data-test-id','data-content','data-message-role','data-role','data-turn','data-turn-key','data-message-content','data-virtual-list-item-key','data-chatgpt-search-unit-key','data-chatgpt-selection-message-id','data-chatgpt-search-message-ids','data-markdown-text-style']});
    publish();
  }
  globalThis.BrevessPageAccess?.observePage?.(mode => {
    if (mode !== 'all') return;
    stop();
    dirty = true;
    globalThis.CSS?.highlights?.delete('brevess-web-annotations');
    globalThis.CSS?.highlights?.delete('brevess-web-source');
  });
  if (globalThis.chrome?.runtime?.id) chrome.runtime.onConnect?.addListener(connectOutline);
  // Local tests can call read/locate directly; the real content endpoint only
  // serves the extension's background, never website postMessage events.
  if(globalThis.chrome?.runtime?.id)chrome.runtime.onMessage.addListener((m,sender,respond)=>{
    if(m?.type!=='BREVESS_WEB_READING_PAGE'||sender.id!==chrome.runtime.id)return false;
    const job=m.command==='READ'?read():m.command==='LOCATE'?locate(m.ref):m.command==='CAPTURE'?capture():m.command==='RESTORE'?restore(m.annotations):m.command==='ANCHOR'?locateAnchor(m.anchor):m.command==='REDACT_SNAPSHOT'?Promise.resolve(redactSnapshot(m.html,m)):m.command==='STOP'?Promise.resolve(stop()):Promise.reject(Error('WEB_PAGE_COMMAND'));
    Promise.resolve(job).then(data=>respond({success:true,data}),e=>respond({success:false,error:String(e.message)}));return true;
  });
  // Pure DOM tests do not have chrome, but still need mutation invalidation.
  if(!globalThis.chrome?.runtime?.id){observer=new MutationObserver(records=>{if(readingFeed)for(const record of records)readingFeed.update(record);dirty=true;});observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true});}
  globalThis.BrevessWebReadingPage={version:15,siteInfo:r18SiteInfo,read,locate,stop,capture,restore,locateAnchor,redactSnapshot,manualSourceRoots,annotationOccurrences,locateAnnotation};
})();
