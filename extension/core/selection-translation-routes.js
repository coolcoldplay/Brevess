// Runs in the extension worker. Only a display name, selectable model IDs and
// packaged logos cross into the reader. A selection never rewrites a profile
// or changes the translation used by the page, outline or literature radar.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  Object.assign(root.SciLLM ||= {}, api);
})(globalThis, root => {
  'use strict';
  const KEY = 'brevessSelectionTranslationV1', TASK = 'full_text_translation';
  const invalid = (code = 'NO_USABLE_PROFILE') => { throw Object.assign(Error(code), {code}); };
  const modelId = value => typeof value === 'string' && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() : '';
  const iconCache = new Map();
  async function logo(file) {
    // Extension resources remain private. Don't use the publisher's network
    // or register the whole icon directory as a web-accessible resource.
    if (!/^icons\/(?:providers|models|agents)\/[\w-]+\.(?:png|ico|svg)$/.test(file)) return '';
    if (!iconCache.has(file)) iconCache.set(file, (async () => {
      const response = await fetch(root.chrome.runtime.getURL(file));
      if (!response.ok) return '';
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > 400000) return '';
      let data = '';
      for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode(...bytes.subarray(i,i+8192));
      const type = file.endsWith('.svg') ? 'svg+xml' : file.endsWith('.ico') ? 'x-icon' : 'png';
      return 'data:image/' + type + ';base64,' + btoa(data);
    })().catch(() => ''));
    return iconCache.get(file);
  }
  function createSelectionTranslationRoutes({storage, api = root.SciLLM, agents = root.BrevessAgentConnections,
      privacy = api.outboundPrivacy, browser = root.chrome, icon = logo} = {}) {
    const stored = async () => (await storage.get(KEY))[KEY] || {};
    const revision = choice => choice.id && choice.id !== 'local' ? choice.revision : '';
    const profileAgent = p => api.getAgentSetupClients().find(c => c.modelAdapter === p.providerId);
    const ready = (p,id) => api.isConfiguredProfile(p) && api.profileUsable({...p,id}) && api.providerSupportsTask(p.providerId, TASK) &&
      api.getProviderCapabilities(p.providerId, p.config).textGeneration !== false;
    const clients = async () => {
      const saved = await agents.savedConnections();
      return api.getAgentSetupClients().flatMap(client => {
        const entry = client.transport && saved.find(item => item.id === client.id);
        return entry ? [{id:client.id, name:client.label.split(' · ')[0], mode:entry.mode}] : [];
      });
    };
    function models(profile) {
      const values = agents.apiModelList(profile,api.getProviderDefinitions());
      const ids = [profile.config.model,...values].map(v => modelId(typeof v === 'string' ? v : v?.id)).filter(Boolean);
      return [...new Set(ids.map(id => api.canonicalTaskModel(profile.providerId,profile.config,id)))].slice(0,500);
    }
    async function menu(settings, choice) {
      const rows = [];
      for (const [id, profile] of Object.entries(settings.profiles)) {
        if (!ready(profile,id)) continue;
        const agent = profileAgent(profile), key = 'profile:'+id;
        const available = models(profile);
        const selected = choice.id === key && choice.providerId === profile.providerId &&
          choice.preset === String(profile.config.presetId || '') && available.includes(choice.model);
        const model = selected ? choice.model : available[0];
        const label = agent ? profile.name?.replace(/\s*·\s*Agent\s*$/i,'').trim() || agent.label : profile.name || profile.providerId;
        rows.push({id:key, group:agent ? 'agent' : 'api', label,
          available, model, selected, file:agent ? 'icons/agents/'+agent.id+'.svg' : api.getChatModelBrand(profile,model)?.src});
      }
      for (const client of await clients()) {
        const id = 'client:'+client.id;
        rows.push({id, group:'agent', label:client.name, selected:choice.id === id && choice.mode === client.mode,
          desktop:client.mode === 'desktop', file:'icons/agents/'+client.id+'.svg'});
      }
      return {rows:await Promise.all(rows.map(async ({file,...row}) => ({...row, icon:await icon(file)}))),
        local:!revision(choice), revision:choice.revision || ''};
    }
    async function handle(message,sender) {
      const page = String(sender?.url || '').split(/[?#]/)[0];
      const reader = ['pdf-reader.html','library-html-reader.html','offline-reader.html'].some(path => page === browser.runtime.getURL(path));
      if (sender?.id !== browser.runtime.id || !Number.isInteger(sender.tab?.id) || sender.frameId !== 0 ||
          (!reader && !/^(https?|file):[/][/]/i.test(page))) invalid('TRANSLATION_CONTEXT_STALE');
      await root.BrevessPageAccess?.assertAI([sender.url,sender.tab.url]);
      const choice = await stored();
      if (message.action === 'current') return {revision:revision(choice)};
      if (message.action === 'list') return menu(await api.loadSettings(storage),choice);
      if (message.action !== 'choose' || message.revision !== (choice.revision || '')) invalid('TRANSLATION_CONFIGURATION_CHANGED');
      const next = {id:message.id, revision:crypto.randomUUID()};
      if (message.id !== 'local') {
        const settings = await api.loadSettings(storage);
        if (settings.consentGranted !== true) invalid('LLM_NOT_READY');
        await privacy.assertSources([sender.url,sender.tab.url]);
        if (typeof message.id !== 'string') invalid();
        if (message.id.startsWith('profile:')) {
          const id = message.id.slice(8);
          const p = Object.hasOwn(settings.profiles,id) && settings.profiles[id];
          if (!p || !ready(p,id) || !models(p).includes(message.model)) invalid();
          next.model = message.model; next.providerId = p.providerId;
          next.preset = String(p.config.presetId || '');
        } else {
          const entry = (await clients()).find(item => message.id === 'client:'+item.id);
          if (!entry) invalid();
          next.mode = entry.mode;
        }
      }
      if (((await stored()).revision || '') !== message.revision) invalid('TRANSLATION_CONFIGURATION_CHANGED');
      await storage.set({[KEY]:next});
      return {revision:revision(next)};
    }
    async function resolve(settings,binding) {
      const choice = await stored();
      if (!binding.selectionRevision || revision(choice) !== binding.selectionRevision) invalid('TRANSLATION_CONFIGURATION_CHANGED');
      if (settings.consentGranted !== true) invalid('LLM_NOT_READY');
      if (choice.id.startsWith('profile:')) {
        const id = choice.id.slice(8);
        const p = Object.hasOwn(settings.profiles,id) && settings.profiles[id];
        if (!p || p.providerId !== choice.providerId || String(p.config.presetId || '') !== choice.preset ||
            !ready(p,id) || !models(p).includes(choice.model)) invalid();
        const policy = api.normalizeTaskPolicy(TASK,{mode:'profile',profileId:id,modelProfileId:id,model:choice.model},settings.profiles);
        const scoped = {...settings,taskPolicies:{...settings.taskPolicies,[TASK]:policy}};
        return {settings:scoped,route:api.resolveTranslationTaskRoute(scoped,TASK)};
      }
      const client = (await clients()).find(item => choice.id === 'client:'+item.id && choice.mode === item.mode);
      if (!client) invalid();
      const desktop = client.mode === 'desktop', model = desktop ? 'client-default' : 'auto';
      const route = {mode:'profile',taskType:TASK,providerId:'external-client',model,publicProfile:{name:client.name},
        capabilityMode:'text',config:{source:client.id,model},effectiveProfileId:choice.id,requestedProfileId:choice.id};
      async function createAgent(context) {
        const sources = [context.senderUrl,binding.pageUrl,...(context.outboundSources || [])];
        await privacy.assertSources(sources);
        const args = {source:client.id, directOnly:!desktop};
        // Resolve the model before marking the request dispatched. A failed
        // cold start hasn't sent any text and must remain retryable.
        const selected = desktop ? model : (await agents.nativeRequest('agent.sdk.models',args,context.signal))?.model;
        if (!modelId(selected) || (!desktop && selected === 'client-default')) invalid('CAPABILITY_MISMATCH');
        await context.verifyTranslationContext(context.request);
        if (revision(await stored()) !== binding.selectionRevision ||
            (await api.loadSettings(storage)).consentGranted !== true) invalid('TRANSLATION_CONFIGURATION_CHANGED');
        return {adapter:{
          async generateJson({systemPrompt,userPrompt,signal}) {
            await privacy.reserve(sources, () => new TextEncoder().encode(systemPrompt+userPrompt).length+4096,signal);
            const reply = await agents.nativeRequest('agent.sdk.turn',{...args,model:selected,reasoningEffort:'auto',
              systemPrompt:systemPrompt+' Do not call tools.',userPrompt,images:[]},signal);
            try { return JSON.parse(String(reply).trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); }
            catch { invalid('INVALID_TRANSLATION'); }
          }
        }};
      }
      return {settings,route,createAgent};
    }
    return {handle, resolve, models};
  }
  return {createSelectionTranslationRoutes};
});
