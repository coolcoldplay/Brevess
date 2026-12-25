// Runs in the owning workbench, not in a potentially stale drawing frame.
(() => {
  'use strict';
  const runtime = globalThis.chrome?.runtime;
  const jobs = new Map(), cache = new Map();
  const taskId = 'full_text_translation', sourceKey = 'evidence-abstract';
  async function digest(text) {
    const data = new TextEncoder().encode(JSON.stringify(text));
    const hash = await crypto.subtle.digest('SHA-256', data);
    return 'sha256:' + Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
  }
  runtime?.onMessage?.addListener((message, sender, reply) => {
    if (sender.id !== runtime.id || sender.tab || message?.action !== 'validateEvidenceAbstract') return;
    const {pageId, start, end} = message;
    const job = jobs.get(pageId);
    if (!job) return;
    (async () => {
      const data = {documentBinding:job.binding};
      if (start !== undefined || end !== undefined) {
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
            start < 0 || start >= end || end > job.source.length) throw Error();
        data.sourceDigest = await digest(job.source.slice(start,end));
      }
      job.active();
      if (jobs.get(pageId) !== job) throw Error();
      return data;
    })().then(data => reply({success:true,data}), () => reply({success:false}));
    return true;
  });
  async function translate({key, revision, sourceId, source, signal, active}) {
    const T = globalThis.BrevessLocalTranslator;
    if (!runtime?.sendMessage || !T) throw Error('翻译组件未就绪，请重新打开工作台。');
    const pageId = crypto.randomUUID();
    const binding = {kind:'evidence-abstract', pageId, documentIdentity:pageId,
      documentId:await digest([key,sourceId]), documentHash:await digest(source),
      navigationIdentity:pageId, pageUrl:runtime.getURL('workbench/index.html'), workspaceLifecycle:revision};
    active();
    const bridge = T.createRuntimeBridge({runtime,taskId});
    const provider = T.createTaskProvider({taskId,localProvider:T.createProvider(),bridge,
      captureIdentity:()=>binding, isCurrent:()=>{
        try { active(); return jobs.has(pageId); } catch { return false; }
      }});
    jobs.set(pageId,{binding,source,active});
    try {
      const availability = await provider.availability({signal});
      active();
      const id = JSON.stringify([key,sourceId,source,provider.getState().engineSignature]);
      if (cache.has(id)) return cache.get(id);
      if (availability === 'unavailable') throw Error('当前浏览器不支持本地英中翻译，请在模型设置中选择可用的原文翻译服务。');
      await provider.initialize({signal});
      active();
      const result = await provider.translate(source,{sourceKey,signal,foreground:true});
      active();
      if (typeof result!=='string' || !result.trim()) throw Error('没有返回中文译文。');
      cache.set(id,result);
      if (cache.size>40) cache.delete(cache.keys().next().value);
      return result;
    } catch (error) {
      if (!error.code && /[\u4e00-\u9fff]/.test(error.message)) throw error;
      throw Error('翻译未完成，请检查原文翻译设置后重试。' + (error.code || ''));
    } finally {
      provider.destroy();
      jobs.delete(pageId);
    }
  }
  globalThis.BrevessEvidenceTranslation = {translate};
})();
