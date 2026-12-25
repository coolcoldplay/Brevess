(function (root) {
  'use strict';
  const alphabet='23456789ABCDEFGHIJKLMNPQRSTUVWXYZ';
  const itemKey=()=>Array.from(crypto.getRandomValues(new Uint8Array(8)), n=>alphabet[n % alphabet.length]).join('');
  const cleanDoi=value=>String(value||'').trim().replace(/^doi:\s*/i,'').replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'').toLowerCase();

  // Zotero requires the RFC 1321 checksum of the exact bytes it stages.
  function md5(bytes) {
    const shifts=[[7,12,17,22],[5,9,14,20],[4,11,16,23],[6,10,15,21]];
    const constants=Array.from({length:64},(_,i)=>Math.floor(Math.abs(Math.sin(i+1))*2**32));
    const words=new Int32Array(16), state=new Int32Array([0x67452301,0xefcdab89,0x98badcfe,0x10325476]);
    const length=Math.ceil((bytes.length+9)/64)*64, bits=bytes.length*8;
    for(let offset=0;offset<length;offset+=64) {
      words.fill(0);
      for(let j=0;j<64;j++){
        const index=offset+j;
        const byte=index<bytes.length?bytes[index]:index===bytes.length?128:
          index>=length-8?Math.floor(bits/2**(8*(index-length+8)))&255:0;
        words[j>>2]|=byte<<((j%4)*8);
      }
      let [a,b,c,d]=state;
      for(let i=0;i<64;i++){
        const round=i>>4;
        const f=round===0?(b&c)|(~b&d):round===1?(d&b)|(~d&c):round===2?b^c^d:c^(b|~d);
        const g=round===0?i:round===1?(5*i+1)%16:round===2?(3*i+5)%16:(7*i)%16;
        const n=(a+f+constants[i]+words[g])|0, shift=shifts[round][i%4];
        [a,b,c,d]=[d,(b+((n<<shift)|(n>>>(32-shift))))|0,b,c];
      }
      state[0]+=a;state[1]+=b;state[2]+=c;state[3]+=d;
    }
    return Array.from(state,n=>[0,8,16,24].map(s=>((n>>>s)&255).toString(16).padStart(2,'0')).join('')).join('');
  }
  async function resolveScope(target,get) {
    async function list(path) {
      const result=[];
      for(let start=0;;start+=100){
        const page=await get(path+'?limit=100&start='+start);
        result.push(...page);
        if(page.length<100)return result;
      }
    }
    let library='users/0';
    if(target.libraryID!==1){
      const groups=(await list('users/0/groups')).filter(g=>g.data?.name===target.libraryName);
      if(groups.length!==1) throw Error('无法唯一识别当前 Zotero 群组。');
      library='groups/'+Number(groups[0].id);
    }
    if(!target.collectionID) return {library,collection:null};
    const path=[];
    for(const row of target.targets||[]){
      if(row.level===0)path.length=0;
      else {path.length=row.level-1;path.push(row.name);}
      if(String(row.id)===target.target)break;
    }
    if(path.at(-1)!==target.collectionName)throw Error('Zotero 合集路径已变化，请重试。');
    const all=await list(library+'/collections');
    let parent=false;
    for(const name of path){
      const matches=all.filter(c=>c.data.name===name&&(c.data.parentCollection||false)===parent);
      if(matches.length!==1)throw Error('无法唯一识别当前 Zotero 合集，请检查同级同名合集。');
      parent=matches[0].key;
    }
    return {library,collection:parent};
  }

  let queue=Promise.resolve();
  async function save({target,article,snapshotContent,notes,options,checkTarget,started,metadataSaved}) {
    const base=new URL('/api/',options.baseUrl||'http://127.0.0.1:23119');
    const fetchImpl=options.fetchImpl||fetch;
    let serverID='',token='',remember=false,storageKey='';
    const store=options.keyStorage || globalThis.chrome?.storage?.local;
    const request=async(path,{method='GET',body,headers={},onSend}={})=>{
      const signal=options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(110000)]):AbortSignal.timeout(110000);
      if (globalThis.chrome?.storage?.local &&
          (await chrome.storage.local.get('brevessOutboundPolicyV1')).brevessOutboundPolicyV1?.strictLocal) {
        throw Object.assign(Error('严格本地模式已暂停向 Zotero 导出'),{code:'OUTBOUND_DENIED'});
      }
      signal.throwIfAborted();
      onSend?.();
      const r=await fetchImpl(new URL(path,base),{method,body,headers:{'Zotero-Allowed-Request':'1','Zotero-API-Version':'3',
        ...(serverID?{'Zotero-Server-ID':serverID}:{}),...headers},redirect:'error',cache:'no-store',signal});
      if(!r.ok){
        const message=path===''&&r.status===403?'请在 Zotero「设置 → 高级」开启本地 API，再重新导出。':
          path==='local/authorize'&&r.status===403?'Zotero 未授予 BREVESS 写入权限。':
          path==='local/authorize'&&r.status===404?'此 Zotero 版本缺少本地写入接口，请升级 Zotero。':
          'Zotero 本地接口返回 HTTP '+r.status;
        throw Object.assign(Error(message),{status:r.status});
      }
      return r;
    };
    const info=await request('');
    serverID=info.headers.get('Zotero-Server-ID');
    if(!serverID) throw Error('当前 Zotero 版本缺少本地写入接口，请升级 Zotero。');
    storageKey='brevessZoteroLocalKey:'+serverID;
    token=(await store?.get(storageKey))?.[storageKey]||'';
    remember=!!token;
    const authorize=async()=>{
      const receipt=await (await request('local/authorize',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({appName:'BREVESS'})})).json();
      if(!receipt.key)throw Error('Zotero 未授予写入权限。');
      token=receipt.key;remember=receipt.remember===true;
      if(remember)await store?.set({[storageKey]:token});
    };
    const write=async(path,body,headers,onSend)=>{
      for(let attempt=0;attempt<2;attempt++){
        if(!token)await authorize();
        if(onSend)await checkTarget();
        try {
          const response=await request(path,{method:'POST',body,headers:{...headers,'Zotero-API-Key':token},onSend});
          if(!remember)token='';
          return response;
        } catch(error) {
          if(error.status!==401||attempt)throw error;
          token='';await store?.remove(storageKey);
        }
      }
    };
    const get=async path=>(await request(path)).json();
    const {library,collection}=await resolveScope(target,get);
    const container=collection?library+'/collections/'+collection:library;
    const bytes=new TextEncoder().encode(snapshotContent), checksum=md5(bytes);
    let previousParent='';
    const saveMetadata=async()=>{
      for(let attempt=0;;attempt++){
        const matches=[];
        let libraryVersion=null;
        for(let start=0;;start+=100){
          const response=await request(container+'/items/top?limit=100&start='+start);
          const version=response.headers.get('Last-Modified-Version');
          if(start&&libraryVersion!==version)throw Error('读取期间 Zotero 文献库已更新，请重新导出。');
          libraryVersion=version;
          const page=await response.json();
          for(const item of page)if(!item.data.deleted && !['note','attachment','annotation'].includes(item.data.itemType) &&
              cleanDoi(item.data.DOI)===cleanDoi(article.DOI)) matches.push(item);
          if(page.length<100)break;
        }
        if(matches.length>1)throw Error('当前合集中有多个同 DOI 条目，请在 Zotero 合并后再导出。');
        // A different writer may have added this DOI. Never append a second
        // set of notes to it on an implicit retry.
        if (attempt && (matches[0]?.key || '') !== previousParent) {
          throw Error('导出期间同 DOI 条目发生变化，请先核对 Zotero。');
        }
        previousParent=matches[0]?.key || '';
        const parentKey=matches[0]?.key || itemKey(), attachmentKey=itemKey(), rows=[];
        if(!matches.length)rows.push({...article,key:parentKey,version:0,itemType:'journalArticle',
          accessDate:new Date().toISOString(),collections:collection?[collection]:[],tags:[{tag:'Brevess'}]});
        rows.push({key:attachmentKey,version:0,itemType:'attachment',linkMode:'imported_url',parentItem:parentKey,
          title:article.title+' — Brevess 增强快照',url:article.url,filename:'snapshot.html',contentType:'text/html',charset:'utf-8'});
        for(const note of notes)rows.push({itemType:'note',parentItem:parentKey,note});
        const metadataHeaders={'Content-Type':'application/json'};
        if(libraryVersion!==null)metadataHeaders['If-Unmodified-Since-Version']=libraryVersion;
        let response;
        try {
          response=await write(library+'/items',JSON.stringify(rows),metadataHeaders,started);
        } catch(error) {
          // Only a rejected conditional metadata write has a known no-write
          // outcome. Do not replay timeouts, partial successes or file uploads.
          if(error.status!==412 || libraryVersion===null || attempt)throw error;
          await checkTarget();
          continue;
        }
        const result=await response.json();
        const attachmentIndex=matches.length?0:1;
        if(matches.length||result.success?.[0])metadataSaved(Object.keys(result.success||{}).filter(i=>Number(i)>attachmentIndex).length);
        if(!result.success?.[attachmentIndex]||Object.keys(result.failed||{}).length)throw Error('Zotero 部分条目未保存：'+String(Object.values(result.failed||{})[0]?.message||'未确认附件'));
        return {parentKey,attachmentKey,reused:!!matches.length};
      }
    };
    const {parentKey,attachmentKey,reused}=await saveMetadata();
    const path=library+'/items/'+attachmentKey+'/file', headers={'Content-Type':'application/x-www-form-urlencoded','If-None-Match':'*'};
    const upload=await (await write(path,new URLSearchParams({filename:'snapshot.html',filesize:String(bytes.length),mtime:String(Date.now()),md5:checksum,contentType:'text/html',charset:'utf-8'}),headers)).json();
    if(!upload.exists){
      const url=new URL(upload.url);
      if(url.origin!==base.origin||!/^\/api\/local\/uploads\/[a-z0-9]+$/i.test(url.pathname)||url.pathname.split('/').pop()!==upload.uploadKey)throw Error('Zotero 返回了无效的本地上传地址。');
      await request(url.pathname,{method:'POST',body:bytes,headers:{'Content-Type':'application/octet-stream'}});
      await write(path,new URLSearchParams({upload:upload.uploadKey}),headers);
    }
    return {parentKey,attachmentKey,reused,snapshotAttached:true};
  }
  function saveSerial(input){
    const result=queue.then(()=>save(input));
    queue=result.catch(()=>{});
    return result;
  }
  const api={save:saveSerial,md5,resolveScope};
  root.BrevessZoteroLocal=api;
  if(typeof module==='object')module.exports=api;
})(globalThis);
