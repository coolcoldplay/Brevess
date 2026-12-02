(() => {
  const form = document.getElementById('outboundPolicy'); if (!form) return;
  const get = id => document.getElementById(id);
  const key = 'brevessOutboundPolicyV1', status = get('outboundStatus');
  let saved;
  async function load() {
    saved = SciLLM.normalizeOutboundPolicy((await chrome.storage.local.get(key))[key]);
    get('outboundBlock').checked = saved.blockAll; get('outboundMinimize').checked = saved.minimize;
    get('outboundSpeechSites').value = saved.onlineSpeechSites.join('\n');
    get('outboundSites').value = saved.domains.join('\n'); get('outboundDaily').value = saved.dailyRequests;
    get('outboundSite').value = saved.siteRequests; get('outboundVolume').value = saved.dailyBudget;
  }
  get('saveOutboundPolicy').addEventListener('click', async event => {
    if (!event.isTrusted) return;
    try {
      const rules = SciLLM.normalizeOutboundPolicy({blockAll:get('outboundBlock').checked,minimize:get('outboundMinimize').checked,
        onlineSpeechSites:get('outboundSpeechSites').value.split(/\s+/).filter(Boolean),
        domains:get('outboundSites').value.split(/\s+/).filter(Boolean),dailyRequests:Number(get('outboundDaily').value),
        siteRequests:Number(get('outboundSite').value),dailyBudget:Number(get('outboundVolume').value)});
      await chrome.storage.local.set({[key]:rules}); await load(); status.textContent='已保存';
    } catch (e) { status.textContent=e.message; }
  });
  load().catch(()=>{status.textContent='无法加载出站策略';});
})();
