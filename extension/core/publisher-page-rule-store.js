// Content scripts can access only the adaptation for their own top-level page.
// Credentials and the rest of extension storage stay in trusted contexts.
(() => {
  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if(message?.type!=='BREVESS_PUBLISHER_PAGE_RULE')return false;
    const run=async()=>{
      if(sender.id!==chrome.runtime.id || !Number.isInteger(sender.tab?.id) || sender.frameId!==0)throw Error('当前页面不可用。');
      const url=new URL(sender.url);url.hash='';
      const key='brevess.publisherPageRule.v1.'+url.href;
      if(!/^https?:$/.test(url.protocol) || message.key!==key)throw Error('论文已切换。');
      if(message.method==='get')return (await chrome.storage.local.get(key))[key] || null;
      const record=message.record;
      if(message.method!=='set' || !sender.documentId || typeof message.turn!=='string' || record?.version!==1 ||
        !Number.isSafeInteger(record.revision) || record.revision<1 || !Array.isArray(record.rules) || record.rules.length>64 ||
        record.rules.some(r=>!['root','chrome','figure'].includes(r?.kind) || typeof r.selector!=='string' || r.selector.length>512 ||
          (r.name!==undefined && (typeof r.name!=='string' || r.name.length>60))))throw Error('无效的网页适配。');
      const rules=record.rules.map(({kind,selector,name})=>({kind,selector,...(kind==='figure'?{name}:{})}));
      return navigator.locks.request(key,async()=>{
        const current=(await chrome.storage.local.get(key))[key];
        if((current?.revision||0)!==record.revision-1)throw Error('本页适配已变化，请重新检查。');
        const owner=await chrome.tabs.sendMessage(sender.tab.id,{action:'verifyConnectedArticleOwner',id:message.turn},
          {documentId:sender.documentId,frameId:0});
        const prior=current?.rules||[], allowed=new Set(owner?.publisherModules||[]);
        const equal=(a,b)=>a.kind===b.kind && a.selector===b.selector && a.name===b.name;
        const different=[...rules.filter(r=>!prior.some(p=>equal(r,p))),...prior.filter(r=>!rules.some(p=>equal(r,p)))];
        if(!owner?.success || different.some(r=>!allowed.has(r.kind==='figure'?'figures':'outline')))throw Error('本次提问未授权修改目标区域。');
        await chrome.storage.local.set({[key]:{version:1,revision:record.revision,rules}});return true;
      });
    };
    run().then(data=>reply({success:true,data}),e=>reply({success:false,error:e.message}));return true;
  });
})();
