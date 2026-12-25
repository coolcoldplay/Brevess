(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BrevessAgentConnections = api;
})(globalThis, () => {
  'use strict';
  const nativeNames = {'codex-local':'Codex','deepseek-harness':'DeepSeek Harness'};
  const fault = (code, message) => Object.assign(new Error(message || code), {code});
  function modelsFor(id, config, rows) {
    const seen=new Set(), result=[];
    for (const row of Array.isArray(rows)?rows:[]) {
      const key=typeof row==='string'?row:row?.id;
      if (!key || typeof key!=='string' || key.length>256 || seen.has(key)) continue;
      seen.add(key);
      const raw=row.reasoningEfforts ?? row.supportedReasoningEfforts;
      const declared=Array.isArray(raw)?raw.map(v=>typeof v==='string'?v:v?.reasoningEffort||v?.id||v?.effort):
        globalThis.SciLLM?.getProviderReasoningCapabilities?.(id,{...config,model:key})?.levels || [];
      const levels=[...new Set(declared.filter(v=>typeof v==='string' && /^[a-z][a-z0-9_-]{0,63}$/i.test(v) && v!=='auto'))];
      result.push({id:key,name:row.displayName||row.name||key,reasoningEfforts:levels,defaultReasoningEffort:row.defaultReasoningEffort||'auto',isDefault:row.isDefault===true});
    }
    return result;
  }
  function apiModelList(profile, providers) {
    const config=profile.config||{}, def=providers[profile.providerId]||{};
    const catalog=config.modelCapabilityCatalog;
    const scope=globalThis.SciLLM?.modelCapabilityScope?.(profile.providerId,config);
    const discovered=scope && catalog?.scope===scope ? catalog.models : [];
    return [discovered,config.availableModels,def.models].filter(Array.isArray).flat().concat(config.model).filter(Boolean);
  }
  function apiRows(profile, providers) {
    return modelsFor(profile.providerId,profile.config||{},apiModelList(profile,providers));
  }
  function checkEffort(entry, requested) {
    const value=requested||'auto';
    if (value!=='auto' && !entry?.reasoningEfforts?.includes(value)) throw fault('WORKBENCH_AGENT_EFFORT_CHANGED','当前模型的推理等级已变动，请重新选择。');
    return value;
  }
  // A port belongs to one invocation. Closing it cancels only that invocation.
  function exchange(port, message, signal, timeoutMs) {
    return new Promise((resolve,reject)=>{
      let done=false;
      const finish=(fn,x)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);port.disconnect();fn(x);};
      const cancel=()=>finish(reject,fault('CANCELLED','已停止'));
      const timer=setTimeout(()=>finish(reject,fault('REQUEST_TIMEOUT','连接器响应超时。')),timeoutMs);
      port.onDisconnect.addListener(()=>{void chrome.runtime.lastError;if(!done)finish(reject,fault('AGENT_CONNECTOR_UNAVAILABLE','本机连接器未响应或版本较旧。'));});
      port.onMessage.addListener(r=>{if(r.requestId!==message.requestId)return;r.success?finish(resolve,r.data):finish(reject,fault(r.error?.code||'AGENT_CONNECTOR_FAILED',r.error?.message));});
      if(signal?.aborted)return cancel();signal?.addEventListener('abort',cancel,{once:true});port.postMessage(message);
    });
  }
  // Called by the worker after its own consent, page and quota checks.
  function nativeRequest(type,args,signal) {
    if (!['agent.sdk.models','agent.sdk.turn','agent.sdk.probe'].includes(type)) throw fault('INVALID_SETTINGS');
    const port=chrome.runtime.connectNative('com.sci_reader.codex_bridge');
    return exchange(port,{type,requestId:crypto.randomUUID(),args},signal,type.endsWith('.turn')?300000:30000);
  }
  async function bridgeRequest(type,args,signal) {
    if (type.startsWith('agent.sdk.') && chrome.runtime.id) {
      const policy = await chrome.runtime.sendMessage({type:'BREVESS_OUTBOUND_PERMISSION'});
      if (!policy?.allowed) throw Object.assign(Error('隐私设置已暂停外部 Agent'),{code:'OUTBOUND_DENIED'});
      signal?.throwIfAborted();
    }
    const result=type.startsWith('agent.sdk.') ? await nativeRequest(type,args,signal) :
      await exchange(chrome.runtime.connect({name:'brevess-workbench-api'}),{type,requestId:crypto.randomUUID(),args},signal,type.endsWith('.turn')?300000:30000);
    // Older companions can return a provider error as a successful text chunk.
    if(type==='agent.sdk.turn' && args.source==='antigravity' && globalThis.BrevessAgentLogin?.regionBlocked(result))
      throw fault('AGENT_ACCOUNT_REGION_UNAVAILABLE','Google 暂不支持从当前地区调用此模型，请切换其他连接。');
    return result;
  }
  function transportFor(type, source, directOnly=false) {
    return {async *streamTurn(input) {
      const text=await bridgeRequest(type+'.turn',{source,directOnly,model:input.model,reasoningEffort:input.reasoningEffort,systemPrompt:input.systemPrompt,userPrompt:input.userPrompt,images:input.images||[]},input.signal);
      yield {type:'text_delta',text};yield {type:'completed',success:true};
    }};
  }
  const getState=async()=>{const r=await chrome.runtime.sendMessage({type:'LLM_GET_SETTINGS'});if(!r?.success)throw fault('WORKBENCH_AGENT_SETTINGS_UNAVAILABLE');return r.data;};
  const savedKey = id => 'brevessAgentActive.' + id;
  async function savedConnections() {
    const clients = globalThis.SciLLM?.getAgentSetupClients?.() || [];
    const keys = clients.map(c => savedKey(c.id));
    const data = await globalThis.chrome?.storage?.local?.get(keys) || {};
    return clients.flatMap(({id,modelAdapter,transport})=>{
      const value=data[savedKey(id)];
      if (!(modelAdapter||transport) || !Number.isSafeInteger(value?.checkedAt) ||
          !(value.mode==='cli' || id==='workbuddy' && value.mode==='desktop')) return [];
      return [{id,mode:value.mode,checkedAt:value.checkedAt,source:modelAdapter||'client:'+id}];
    }).sort((a,b)=>b.checkedAt-a.checkedAt);
  }
  async function externalClients(){
    const [r,saved]=await Promise.all([
      chrome.runtime.sendMessage({type:'BREVESS_ARTICLE_PRESENTATION',op:'clients'}).catch(()=>null),
      savedConnections().catch(()=>[])
    ]);
    const known=r?.success&&Array.isArray(r.data);
    // Keep verified direct adapters visible even when their helper is asleep.
    // Codex/Harness use the normal profile list and may have been deleted.
    const direct=saved.filter(c=>c.source.startsWith('client:')).map(c=>c.id);
    return {ids:[...new Set([...direct,...(known?r.data:[])])],known:!!known};
  }
  async function sources() {
    const [state,external]=await Promise.all([getState(),externalClients()]);
    const rows=[],known=new Set(),add=(id,label,kind)=>{if(!known.has(id)){known.add(id);rows.push({id,label,kind});}};
    const profiles=state.settings.profiles||{}, ordered=Object.entries(profiles).sort(([a],[b])=>Number(b===state.settings.globalProfileId)-Number(a===state.settings.globalProfileId));
    for(const [key,p] of ordered) {
      if(nativeNames[p.providerId])add(p.providerId,nativeNames[p.providerId],'agent');
      else if(p.config?.hasApiKey && state.providers?.[p.providerId]?.textGeneration!==false)add('api:'+key,p.name||state.providers?.[p.providerId]?.label||p.providerId,'api');
    }
    const clients=globalThis.SciLLM?.getAgentSetupClients?.()||[];
    for(const id of external.ids) {
      const def=clients.find(c=>c.id===id);if(!def)continue;
      if(def.modelAdapter)add(def.modelAdapter,nativeNames[def.modelAdapter]||def.label,'agent');
      else add('client:'+id,def.label.split(' · ')[0],'external');
    }
    if(!rows.length)add('codex-local','Codex','agent');
    // A configured text API remains the first choice on an API-only installation.
    if(!ordered.some(([,p])=>p.config?.hasApiKey||nativeNames[p.providerId]))rows.sort((a,b)=>Number(a.kind==='external')-Number(b.kind==='external'));
    return {rows,externalKnown:external.known};
  }
  const native=new Map();
  async function connect(source, requestedModel, {profileId,force=false}={}) {
    // Direct clients don't need any API configuration. For native profiles
    // start the independent registration/settings reads together.
    const [state,savedAgents]=await Promise.all([
      source.startsWith('client:') ? null : getState(),
      source.startsWith('api:') ? [] : savedConnections()
    ]);
    const settings=state?.settings||{};
    const profiles=Object.entries(settings.profiles||{}), profile=profiles.find(([k,p])=>source==='api:'+k || k===(profileId||settings.globalProfileId)&&p.providerId===source)||profiles.find(([,p])=>p.providerId===source);
    if(profileId && profile?.[0]!==profileId)throw fault('WORKBENCH_AGENT_MODEL_UNAVAILABLE');
    const config=profile?.[1]?.config||{};let rows,model,label,transport,perModel=false,delegated=false;
    if(source.startsWith('api:')){
      if(!profile||!config.hasApiKey||state.providers?.[profile[1].providerId]?.textGeneration===false)throw fault('WORKBENCH_AGENT_MODEL_UNAVAILABLE');
      rows=apiRows(profile[1],state.providers||{});label=profile[1].name;model=config.model;transport=transportFor('agent.api',source);
    }else if(source.startsWith('client:')){
      const client=source.slice(7);
      const saved=savedAgents.find(c=>c.id===client);
      const directOnly=saved?.mode==='cli';
      const desired=saved?.mode==='desktop'?'client-default':directOnly && requestedModel==='client-default'?undefined:requestedModel;
      const info=await bridgeRequest('agent.sdk.models',{source:client,model:desired,directOnly});
      rows=modelsFor('external-client',{},info.models);model=info.model;label=info.label;perModel=!!info.perModel;delegated=!!info.delegated;transport=transportFor('agent.sdk',client,directOnly);
    }else{
      if(!nativeNames[source])throw fault('WORKBENCH_AGENT_MODEL_UNAVAILABLE');
      if(!native.has(source))native.set(source,source==='codex-local'?SciLLM.createCodexNativeClient(chrome.runtime):SciLLM.createHarnessNativeClient(chrome.runtime));
      transport=native.get(source);
      const saved=profile && savedAgents.find(c=>c.source===source);
      const cacheKey='brevessAgentCatalog.'+source;
      const cached=saved && (await chrome.storage.local.get(cacheKey))[cacheKey];
      // Only display model choices from the last verified connection. A turn still
      // uses the live native client and its own authentication and policy checks.
      if (!force && cached && cached.checkedAt===saved.checkedAt && cached.profile===profile[0] &&
          cached.until>Date.now() && cached.until<Date.now()+7*3600000) {
        rows=modelsFor(source,config,cached.rows);
      }
      if (!rows?.length) {
        const load=async()=>{
          const health=await transport.health({timeoutMs:12000});
          if(source==='codex-local' && health.connected!==true)throw fault('CODEX_BRIDGE_UNAVAILABLE','Codex 本机连接未就绪');
          if(source==='deepseek-harness' && (health.accountStatus==='signed-out'||health.credentialStored===false))throw fault('HARNESS_NOT_AUTHENTICATED','请在 DeepSeek Harness 中登录');
          const catalog=await transport.listModels({timeoutMs:15000});
          const available=modelsFor(source,config,catalog.models);
          if(saved && available.length)await chrome.storage.local.set({[cacheKey]:{profile:profile[0],checkedAt:saved.checkedAt,
            until:Date.now()+6*3600000,rows:available.slice(0,500)}}).catch(()=>{});
          return available;
        };
        if(saved && config.model && !requestedModel && !profileId && source==='codex-local'){
          // Cold CLI startup can take seconds. Keep the tested model usable while
          // the full model list is loading. Never retry or change a submitted turn.
          let timer;
          try {
            rows=await Promise.race([load(),new Promise(resolve=>{
              timer=setTimeout(()=>resolve(modelsFor(source,config,[{id:config.model,
                name:config.model==='auto'?'跟随 Codex 默认模型':config.model}])),3500);
            })]);
          } finally {clearTimeout(timer);}
        }else rows=await load();
      }
      if(source==='codex-local'&&rows.length&&!rows.some(v=>v.id==='auto')){
        const def=rows.find(x=>x.isDefault);rows.unshift({id:'auto',name:'跟随 Codex 默认模型',reasoningEfforts:def?.reasoningEfforts||[],defaultReasoningEffort:def?.defaultReasoningEffort||'auto'});
      }
      label=nativeNames[source];model=config.model;
    }
    if(!rows.length)throw fault('WORKBENCH_AGENT_MODEL_UNAVAILABLE','连接器未返回可用模型。');
    return {transport,perModel,delegated,models:rows,model:rows.some(e=>e.id===model)?model:(rows.find(e=>e.isDefault)||rows[0]).id,config,profileId:profile?.[0]||source,label};
  }
  return {sources,connect,modelsFor,apiRows,apiModelList,checkEffort,bridgeRequest,nativeRequest,savedConnections,externalClients,savedKey};
});
