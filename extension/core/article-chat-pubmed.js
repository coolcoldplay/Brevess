(function attach(root, factory) {
  const common = typeof module === 'object' && module.exports;
  const api = factory(common ? require('./literature-radar-pubmed.js') : root.BrevessRadar);
  if (common) module.exports = api;
  Object.assign(root.SciLLM ||= {},api);
})(globalThis, function(radar) {
  'use strict';
  // This fallback receives only records already admitted by the scholarly
  // service. No article text, author name or question enters either URL.
  const key = text => String(text || '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const validDoi = /^10\.\d{4,9}\/[-._;()/:a-z0-9]{1,140}$/iu;
  let tail = Promise.resolve(), next = 0;
  function lookup(endpoint, fields, fetchImpl, signal) {
    const run = tail.then(async()=>{
      signal.throwIfAborted();
      if (Date.now() < next) await new Promise(resolve=>setTimeout(resolve,next-Date.now()));
      signal.throwIfAborted();
      next = Date.now()+400;
      const url = new URL('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/'+endpoint+'.fcgi');
      url.search = new URLSearchParams({db:'pubmed',tool:'brevess_article_research',...fields});
      const response = await fetchImpl(url.href,{method:'GET',credentials:'omit',
        redirect:'error',referrerPolicy:'no-referrer',signal,cache:'no-store'});
      const max = endpoint === 'esearch' ? 65536 : 3000000;
      if (!response.ok || Number(response.headers?.get?.('content-length'))>max) return '';
      const reader=response.body?.getReader?.();
      if (!reader) {
        const text=await response.text();
        return text.length<=max ? text : '';
      }
      const decoder=new TextDecoder();
      let total=0,text='';
      try {
        for (;;) {
          const {done,value}=await reader.read();
          if (done) return text+decoder.decode();
          if ((total+=value.byteLength)>max) { await reader.cancel(); return ''; }
          text+=decoder.decode(value,{stream:true});
        }
      } finally { reader.releaseLock(); }
    });
    tail=run.catch(()=>{});
    return run;
  }

  async function supplementArticlePubMed(sources,{fetchImpl,signal}={}) {
    if (!radar?.parseRadarPubMedAbstracts || !fetchImpl) return sources;
    const records=sources.map(s=>s.bibliographicRecord).filter(r=>r &&
      (!r.abstract || !r.pmid) && r.relation?.role!=='current' && validDoi.test(r.doi)).slice(0,7);
    if (!records.length) return sources;
    const controller=new AbortController();
    const cancel=()=>controller.abort();
    signal?.throwIfAborted();
    signal?.addEventListener('abort',cancel,{once:true});
    const timer=setTimeout(cancel,9000);
    try {
      const term=[...new Set(records.map(r=>'"'+r.doi+'"[doi]'))].join(' OR ');
      const raw=await lookup('esearch',{term,retmode:'json',retmax:'14'},fetchImpl,controller.signal);
      if (!raw) return sources;
      const hits=JSON.parse(raw)?.esearchresult?.idlist;
      if (!Array.isArray(hits) || hits.length>14) return sources;
      const ids=[...new Set(hits.filter(id=>typeof id==='string' && /^[1-9]\d{0,8}$/u.test(id)))];
      if (!ids.length) return sources;
      const xml=await lookup('efetch',{id:ids.join(','),retmode:'xml'},fetchImpl,controller.signal);
      if (!xml) return sources;
      const matches=radar.parseRadarPubMedAbstracts(xml,ids,{includeMetadata:true});
      return sources.map(source=>{
        const row=source.bibliographicRecord;
        if (!records.includes(row)) return source;
        const found=matches.filter(r=>r.doi.toLowerCase()===row.doi.toLowerCase() &&
          key(r.title)===key(row.title) && (!row.pmid || row.pmid===r.id));
        if (found.length!==1) return source;
        const [record]=found;
        if (record.publicationTypes.some(t=>/erratum|retract|expression of concern/iu.test(t)) ||
            record.corrections.some(c=>/erratumfor|retract|concern/iu.test(c.type))) return null;
        const abstract=record.abstractSections.map(x=>x.text).join(' ').slice(0,4000) || row.abstract;
        const info={pmid:record.id,publicationTypes:record.publicationTypes,...(!row.abstract && abstract ? {abstract} : {})};
        // Preserve the indexed DOI link and author/citation evidence.
        return {...source,bibliographicRecord:{...row,...info,id:record.id},
          content:source.content+'\nPUBMED_SAME_RECORD '+JSON.stringify(info)};
      }).filter(Boolean);
    } catch (error) {
      signal?.throwIfAborted();
      // A transport policy error is terminal; an unavailable index cannot
      // invalidate independently verified bibliographic records.
      if (typeof error?.code==='string' && !['NETWORK_ERROR','REQUEST_TIMEOUT',
        'RADAR_ABSTRACT_XML','RADAR_INCOMPLETE_ABSTRACT'].includes(error.code)) throw error;
      return sources;
    } finally { clearTimeout(timer); signal?.removeEventListener('abort',cancel); }
  }
  return {supplementArticlePubMed};
});
