(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(globalThis, function() {
  const policyKey = 'brevessOutboundPolicyV1', usageKey = 'brevessOutboundDailyV1';
  function sourceHost(value) {
    try {
      const u = new URL(value);
      if (u.protocol === 'file:') return 'file:';
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.hostname.toLowerCase().replace(/\.$/, '');
      if (/^(chrome|moz)-extension:$/.test(u.protocol) && u.pathname === '/pdf-reader.html') {
        const source = u.searchParams.get('source');
        return source && /^(https?|file):/.test(source) ? sourceHost(source) : 'file:';
      }
    } catch {}
    return '';
  }
  function normalizeOutboundPolicy(raw = {}) {
    function domainsOf(list) {
      const domains = [...new Set((Array.isArray(list) ? list : []).map(value => String(value).trim().toLowerCase()).filter(Boolean))];
      if (domains.length > 500 || domains.some(domain => domain !== 'file:' && !/^\[[:a-f0-9]+\]$/.test(domain) && !/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/.test(domain))) throw Error('请每行填写一个域名或 file:');
      return domains;
    }
    const domains = domainsOf(raw.domains), onlineSpeechSites = domainsOf(raw.onlineSpeechSites);
    const limit = (value, fallback, max) => value === undefined ? fallback : Number.isSafeInteger(value) && value >= 0 && value <= max ? value : fallback;
    return { blockAll: raw.blockAll === true, strictLocal: raw.strictLocal === true,
      pdfMetadataOnline: raw.pdfMetadataOnline === true, domains, onlineSpeechSites, dailyRequests: limit(raw.dailyRequests, 3000, 1000000),
      siteRequests: limit(raw.siteRequests, 600, 1000000), dailyBudget: limit(raw.dailyBudget, 0, 1000000000),
      minimize: raw.minimize === true };
  }
  // A device may import *restrictions*, never an outside device's grants.
  function migrationPrivacyChanges(previous, incoming) {
    const local = normalizeOutboundPolicy(previous);
    const old = incoming ? normalizeOutboundPolicy(incoming) : local;
    const stricter = (a,b) => a && b ? Math.min(a,b) : a || b;
    const rules = normalizeOutboundPolicy({
      ...local, blockAll:true, strictLocal:local.strictLocal || old.strictLocal,
      domains:[...local.domains,...old.domains], minimize:local.minimize || old.minimize,
      dailyRequests:stricter(local.dailyRequests,old.dailyRequests),
      siteRequests:stricter(local.siteRequests,old.siteRequests),
      dailyBudget:stricter(local.dailyBudget,old.dailyBudget),
      pdfMetadataOnline:false, onlineSpeechSites:[]
    });
    return {[policyKey]:rules, brevessAiPrivacyAcknowledgementV1:{version:1,acknowledged:false,updatedAt:Date.now()}};
  }
  function createOutboundPolicy(storage, changes, clock = () => new Date()) {
    let policy, serial = Promise.resolve();
    changes?.addListener((diff, area) => { if (area === 'local' && diff[policyKey]) policy = undefined; });
    const current = () => {
      if (!policy) {
        const pending = storage.get(policyKey).then(rows => normalizeOutboundPolicy(rows[policyKey]));
        policy = pending;
        pending.catch(() => { if (policy === pending) policy = undefined; });
      }
      return policy;
    };
    const denied = code => Object.assign(new Error(code === 'OUTBOUND_DENIED' ? '隐私设置已禁止此来源向外部服务发送资料' : '已达到设置的模型用量上限'), {code});
    async function assertSources(sources) {
      const rules = await current();
      const hosts = [...new Set([].concat(sources || []).map(sourceHost).filter(Boolean))];
      if (rules.strictLocal || rules.blockAll || hosts.some(host => rules.domains.some(domain => host === domain || host.endsWith('.' + domain)))) throw denied('OUTBOUND_DENIED');
      return {rules,hosts};
    }
    async function assertPdfLookup(sources, destination) {
      const origins = [].concat(sources || []);
      if (!origins.some(sourceHost)) throw denied('OUTBOUND_DENIED');
      const {rules} = await assertSources([...origins, destination]);
      if (!rules.pdfMetadataOnline) throw denied('OUTBOUND_DENIED');
    }
    async function assertResource() {
      if ((await current()).strictLocal) throw denied('OUTBOUND_DENIED');
    }
    function reserve(sources, body, signal) {
      const submit = async () => {
        // Only AI transports and Agent turns reserve usage. Image loading and
        // public metadata lookups also use assertSources and must remain usable.
        await globalThis.BrevessPageAccess?.assertAI(sources);
        const {rules,hosts} = await assertSources(sources);
        if (signal?.aborted) throw signal.reason || new DOMException('Aborted','AbortError');
        const day = clock().toISOString().slice(0,10);
        const record = (await storage.get(usageKey))[usageKey];
        const usage = record?.day === day ? record : {day, requests:0, units:0, sites:{}};
        const sites = new Map(Object.entries(usage.sites || {}));
        const keys = hosts.length ? hosts : ['(extension)'];
        // A conservative volume budget in UTF-8 bytes plus requested output tokens.
        // Provider tariff, reasoning, tool fees and actual tokens are independent.
        let units = 0;
        if (rules.dailyBudget && typeof body === 'string') {
          let parsed; try { parsed = JSON.parse(body); } catch {}
          const output = Number(parsed?.max_tokens ?? parsed?.max_completion_tokens ?? parsed?.max_output_tokens ?? parsed?.generationConfig?.maxOutputTokens ?? 0);
          if (!Number.isSafeInteger(output) || output < 0) throw denied('OUTBOUND_BUDGET');
          units = new TextEncoder().encode(body).length + output;
        }
        if (rules.dailyBudget && typeof body === 'function') {
          units = body();
          if (!Number.isSafeInteger(units) || units < 0) throw denied('OUTBOUND_BUDGET');
        }
        if (rules.dailyBudget && body && typeof body === 'object') {
          if (!Number.isSafeInteger(body.units) || body.units < 0) throw denied('OUTBOUND_BUDGET');
          units = body.units;
        }
        if ((rules.dailyRequests && usage.requests >= rules.dailyRequests) ||
            (rules.siteRequests && keys.some(key => (sites.get(key) || 0) >= rules.siteRequests)) ||
            (rules.dailyBudget && usage.units + units > rules.dailyBudget)) throw denied('OUTBOUND_BUDGET');
        if (signal?.aborted) throw signal.reason || new DOMException('Aborted','AbortError');
        for (const key of keys) sites.set(key, (sites.get(key) || 0) + 1);
        await storage.set({[usageKey]:{day,requests:usage.requests+1,units:usage.units+units,sites:Object.fromEntries(sites)}});
        // A settings change can arrive while the usage ledger is being written.
        await assertSources(sources);
        await globalThis.BrevessPageAccess?.assertAI(sources);
        if (signal?.aborted) throw signal.reason || new DOMException('Aborted','AbortError');
      };
      const next = serial.then(submit); serial = next.catch(() => {}); return next;
    }
    async function onlineSpeechAllowed(source) {
      const {rules,hosts} = await assertSources(source);
      return hosts.some(host=>rules.onlineSpeechSites.some(site=>host===site || host.endsWith('.'+site)));
    }
    function guardNative(client,sources) {
      if (!client?.streamTurn) return client;
      return {...client,async *streamTurn(input) {
        await reserve(sources,()=>{
          const output=Number(input.maxOutputTokens ?? 0);
          if (!Number.isSafeInteger(output) || output < 0) throw denied('OUTBOUND_BUDGET');
          return new TextEncoder().encode(JSON.stringify(input,(key,value)=>key === 'signal' || typeof value === 'function' ? undefined : value)).length + output;
        },input.signal);
        yield* client.streamTurn(input);
      }};
    }
    function guardFetch(raw, sources = []) {
      const check = (options = {}) => String(options.method || 'GET').toUpperCase() === 'POST' ?
        reserve(sources, options.body, options.signal) : assertSources(sources);
      const approve = async (url, options) => {
        await assertSources([url]);
        await check(options);
        await assertSources([url, ...sources]);
        // Cover non-POST requests and streams as well, without treating the
        // provider endpoint as the page that supplied the user's text.
        await globalThis.BrevessPageAccess?.assertAI(sources);
      };
      const fetcher = async (url, options) => { await approve(url,options); return raw(url, options); };
      if (raw.stream) fetcher.stream = async function* (url, options) { await approve(url,options); yield* raw.stream(url,options); };
      fetcher.forSources = more => guardFetch(raw, [].concat(sources, more || []));
      return fetcher;
    }
    return { current, assertSources, assertPdfLookup, assertResource, reserve, guardFetch, guardNative, onlineSpeechAllowed };
  }
  return {createOutboundPolicy,normalizeOutboundPolicy,migrationPrivacyChanges,outboundSourceHost:sourceHost};
});
