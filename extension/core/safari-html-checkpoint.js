const BrevessSafariHtmlCheckpoint = (() => {
  let checkpoints;
  async function htmlCheckpoint(message, sender) {
    if (!chrome.runtime.getURL('').startsWith('safari-web-extension:') || sender?.id !== chrome.runtime.id ||
        !Number.isInteger(sender.tab?.id) || sender.frameId !== 0 || !['read','write'].includes(message.operation)) {
      throw new Error('TRANSLATION_CONTEXT_STALE');
    }
    const api = globalThis.BrevessTranslationCheckpoint;
    const binding = api.stableBinding(message.documentBinding);
    const url = new URL(sender.url);
    url.hash = '';
    if (!/^https?:$/.test(url.protocol) || binding?.url !== url.href ||
        !message.documentBinding?.pageId || !(message.engineSignature === api.LOCAL_SIGNATURE ||
          /^sha256:[a-f0-9]{64}$/.test(message.engineSignature))) throw new Error('TRANSLATION_CONTEXT_STALE');
    const live = await chrome.tabs.sendMessage(sender.tab.id, {action:'BREVESS_TRANSLATION_GET_STATE'}, {frameId:0});
    if (live?.state?.pageId !== message.documentBinding.pageId || live.state.url !== url.href) throw new Error('TRANSLATION_CONTEXT_STALE');
    checkpoints ||= api.createStore({storage:chrome.storage.local});
    return message.operation === 'read' ? checkpoints.read(binding, message.engineSignature) :
      checkpoints.write(binding, message.engineSignature, message.translations, {expectedRevision:message.expectedRevision});
  }
  return { htmlCheckpoint };
})();
