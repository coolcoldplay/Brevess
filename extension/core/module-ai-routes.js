// The four sidebar AI commands own these task policies. Keep chat, navigation
// translation, the global default and per-profile credentials independent.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  Object.assign(root.SciLLM ||= {}, api);
})(globalThis, root => {
  'use strict';
  const tasks = Object.freeze({
    navigation: ['paragraph_summary', 'article_outline_summary'],
    highlights: ['document_highlight'],
    figures: ['figure_walkthrough', 'figure_panel_interpretation', 'figure_panel_followup', 'cross_figure_mechanism'],
    note: ['literature_note_autofill']
  });
  const allowed = new Set(Object.values(tasks).flat());
  const fail = code => { throw Object.assign(new Error(code), {code}); };
  // Profile IDs in settings always start with profile_. Bind an external task
  // to the verified connection, including its mode and reconnect generation.
  function moduleClientProfile(id, task) {
    if (!allowed.has(task)) return null;
    const match = /^agent\.([a-z0-9-]+)\.(cli|desktop)\.(\d{1,16})$/.exec(id || '');
    if (!match) return null;
    const [,source,mode,generation] = match;
    const def = root.SciLLM.getAgentSetupClients().find(c => c.transport && c.id === source);
    if (!def || (mode === 'desktop' && source !== 'workbuddy')) return null;
    return {id, providerId:'external-client', name:def.label.split(' · ')[0],
      config:{source,mode,checkedAt:Number(generation),model:mode === 'desktop' ? 'client-default' : 'auto'}};
  }

  async function moduleModelMenu(settings, input, {api=root.SciLLM,agents=root.BrevessAgentConnections} = {}) {
    if (!Object.hasOwn(tasks, input?.module)) fail('INVALID_SETTINGS');
    const ids = tasks[input.module], policies = ids.map(id => settings.taskPolicies[id]);
    const catalog = api.createSelectionTranslationRoutes({api, agents});
    const rows = [], targets = new Map(), profiles = settings.profiles;
    for (const [id,p] of Object.entries(profiles)) {
      if (!api.isConfiguredProfile(p) || !api.profileUsable({...p,id})) continue;
      const agent = api.getAgentSetupClients().find(c => c.modelAdapter === p.providerId);
      const available = catalog.models(p);
      const selectedModel = api.taskModelForProfile(policies[0],p,id) || p.config.model;
      const selected = policies.every(rule => (rule.mode === 'profile' ? rule.profileId : settings.globalProfileId) === id &&
        (api.taskModelForProfile(rule,p,id) || p.config.model) === selectedModel);
      const model = selected && available.includes(selectedModel) ? selectedModel : available[0];
      const key = 'profile:'+id;
      rows.push({id:key,group:agent ? 'agent' : 'api',label:p.name || agent?.label || p.providerId,
        icon:agent ? 'icons/agents/'+agent.id+'.svg' : api.getChatModelBrand(p,model)?.src,
        available,model,selected,disabled:!available.length || !ids.every(task => api.providerSupportsTask(p.providerId,task))});
      targets.set(key,id);
    }
    for (const entry of await agents.savedConnections()) {
      const id = 'agent.'+entry.id+'.'+entry.mode+'.'+entry.checkedAt;
      const client = moduleClientProfile(id,ids[0]);
      if (!client) continue;
      const key = 'client:'+entry.id;
      rows.push({id:key,group:'agent',label:client.name,desktop:entry.mode === 'desktop',
        icon:'icons/agents/'+entry.id+'.svg',selected:policies.every(rule => rule.mode === 'profile' && rule.profileId === id),
        textOnly:input.module === 'figures'});
      targets.set(key,id);
    }
    // Only public catalog fields cross the extension boundary. Recompute the
    // snapshot inside the serialized mutation so stale dialogs cannot win.
    const revision = api.stableHash([ids,policies,settings.globalProfileId,rows,[...targets],
      Object.values(profiles).map(p=>[p.providerId,p.config?.presetId,p.config?.baseUrl])]);
    if (input.action === 'list') return {rows,revision};
    if (input.action !== 'choose' || input.revision !== revision) fail('MODEL_CONFIGURATION_CHANGED');
    if (!settings.consentGranted) fail('LLM_NOT_READY');
    const row = rows.find(item => item.id === input.id);
    if (!row || row.disabled || (row.available ? !row.available.includes(input.model) : input.model != null)) fail('NO_USABLE_PROFILE');
    const profileId = targets.get(row.id);
    const taskPolicies = {...settings.taskPolicies};
    for (const task of ids) {
      const {model,modelProfileId,modelProviderId,modelPresetId,...rest} = taskPolicies[task];
      taskPolicies[task] = api.normalizeTaskPolicy(task,{...rest,mode:'profile',profileId,
        ...(row.available ? {model:input.model,modelProfileId:profileId} : {})},profiles);
      const route = api.resolveTaskProfile({...settings,taskPolicies},task);
      if (route.effectiveProfileId !== profileId || row.available && route.model !== input.model) fail('NO_USABLE_PROFILE');
    }
    return {...settings,taskPolicies};
  }

  // The installed SDK/ACP bridge accepts text only. Figure calls remain
  // subject to the same evidence, confirmation and dispatch checks as APIs.
  function createModuleAgentAdapter(route, sources, readSettings, {
    api=root.SciLLM, agents=root.BrevessAgentConnections, privacy=api.outboundPrivacy,
    settingsMutationBarrier, assertOwner
  } = {}) {
    const {source,mode,checkedAt} = route.config;
    const directOnly = mode === 'cli';
    let selected = directOnly ? '' : 'client-default';
    async function check(signal) {
      signal?.throwIfAborted();
      const saved = await agents.savedConnections();
      if (!saved.some(c => c.id === source && c.mode === mode && c.checkedAt === checkedAt)) fail('NO_USABLE_PROFILE');
      const settings = await readSettings();
      const current = settings.taskPolicies?.[route.taskId];
      if (!settings.consentGranted || current?.mode !== 'profile' || current.profileId !== route.effectiveProfileId) fail('LLM_NOT_READY');
      await privacy.assertSources(sources);
      await root.BrevessPageAccess?.assertAI(sources);
      signal?.throwIfAborted();
    }
    async function generateJson(request) {
      if (request.images?.length) fail('CAPABILITY_MISMATCH');
      const {signal} = request;
      const admission = settingsMutationBarrier?.snapshot();
      if (admission?.pending) fail('MODEL_CONFIGURATION_CHANGED');
      await check(signal);
      if (!selected) {
        const info = await agents.nativeRequest('agent.sdk.models',{source,directOnly},signal);
        if (!info?.model || typeof info.model !== 'string' || info.model === 'client-default') fail('CAPABILITY_MISMATCH');
        selected = info.model;
        await check(signal);
      }
      const payload = {source,directOnly,model:selected,reasoningEffort:'auto',images:[],
        systemPrompt:String(request.systemPrompt || '')+'\nDo not call tools. Return only JSON.'+
          (request.responseSchema ? '\nJSON Schema: '+JSON.stringify(request.responseSchema) : ''),
        userPrompt:String(request.userPrompt || '')};
      await privacy.reserve(sources,() => new TextEncoder().encode(JSON.stringify(payload)).length+
        (Number(request.maxOutputTokens) || 65536),signal);
      // Quota admission can block on storage. Recheck the live connection,
      // permission and owner after the wait, then fence the actual send.
      await check(signal);
      await assertOwner?.();
      signal?.throwIfAborted();
      const final = settingsMutationBarrier?.snapshot();
      if (final?.pending || final?.revision !== admission?.revision) fail('MODEL_CONFIGURATION_CHANGED');
      const text = await agents.nativeRequest('agent.sdk.turn',payload,signal);
      return api.parseCompletedJsonText(String(text));
    }
    return {providerId:route.providerId,generateJson,
      contextWindowTokens:api.getProviderContextWindowTokens(route.providerId,route.config),
      maxOutputTokens:api.getProviderMaxOutputTokens(route.providerId,route.config),
      analyzeChunk:request=>generateJson({...request,responseSchema:request.responseSchema ||
        api.createAnnotationSchema(request.requestedCategoryIds || [])})};
  }
  return {moduleClientProfile,moduleModelMenu,createModuleAgentAdapter};
});
