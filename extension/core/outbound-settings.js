(() => {
  const form = document.getElementById('outboundPolicy'); if (!form) return;
  const get = id => document.getElementById(id);
  const key = 'brevessOutboundPolicyV1', status = get('outboundStatus');
  let saved;
  function syncAvailability() {
    const held = get('outboundLocal').checked || get('outboundBlock').checked;
    get('outboundPdfMetadata').disabled = held;
    get('outboundHold').hidden = !held;
  }
  for (const id of ['outboundLocal','outboundBlock']) get(id).addEventListener('change',syncAvailability);
  async function load() {
    saved = SciLLM.normalizeOutboundPolicy((await chrome.storage.local.get(key))[key]);
    get('outboundLocal').checked = saved.strictLocal;
    get('outboundPdfMetadata').checked = saved.pdfMetadataOnline;
    get('outboundBlock').checked = saved.blockAll; syncAvailability(); get('outboundMinimize').checked = saved.minimize;
    get('outboundSpeechSites').value = saved.onlineSpeechSites.join('\n');
    get('outboundSites').value = saved.domains.join('\n'); get('outboundDaily').value = saved.dailyRequests;
    get('outboundSite').value = saved.siteRequests; get('outboundVolume').value = saved.dailyBudget;
  }
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area==='local' && changes[key]) void load().catch(()=>{status.textContent='无法加载出站策略';});
  });
  get('saveOutboundPolicy').addEventListener('click', async event => {
    if (!event.isTrusted) return;
    try {
      const rules = SciLLM.normalizeOutboundPolicy({strictLocal:get('outboundLocal').checked,pdfMetadataOnline:get('outboundPdfMetadata').checked,blockAll:get('outboundBlock').checked,minimize:get('outboundMinimize').checked,
        onlineSpeechSites:get('outboundSpeechSites').value.split(/\s+/).filter(Boolean),
        domains:get('outboundSites').value.split(/\s+/).filter(Boolean),dailyRequests:Number(get('outboundDaily').value),
        siteRequests:Number(get('outboundSite').value),dailyBudget:Number(get('outboundVolume').value)});
      await chrome.storage.local.set({[key]:rules}); await load(); status.textContent='已保存';
    } catch (e) { status.textContent=e.message; }
  });
  load().catch(()=>{status.textContent='无法加载出站策略';});
})();
