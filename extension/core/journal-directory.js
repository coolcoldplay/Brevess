/* Optional OA columns. The public DOAJ export is a single fixed URL for all
   users. Never send a journal, an article ID or a library query to DOAJ. */
(function(root,factory){
  const api = factory(root.BrevessJournalIndex || (typeof require === 'function' && require('./journal-metrics.js')));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BrevessJournalDirectory = api;
})(globalThis,function(index) {
  'use strict';
  const url = 'https://doaj.org/csv';
  const files = 'https://doaj-live-journal-csv.s3.amazonaws.com';
  const week = 7 * 86400000;
  function parse(text) {
    const lines = text.trim().split(/\r?\n/), headers = index.csvRow(lines.shift());
    const fields = ['Journal title','Journal ISSN (print version)','Journal EISSN (online version)',
      'Publisher','Country of publisher','Journal license','APC','APC amount',
      'Average number of weeks between article submission and publication','Last updated Date'];
    const slots = fields.map(field=>headers.indexOf(field));
    if (slots.includes(-1)) throw Error('DOAJ_HEADER');
    const ids = new Map(), names = new Map();
    for (const line of lines) {
      if (!line.trim()) continue;
      if (line.length > 32000) throw Error('DOAJ_ROW');
      const row = index.csvRow(line);
      if (row.length !== headers.length) throw Error('DOAJ_ROW');
      const [name,p,e,publisher,country,license,apc,amount,weeks,updated] = slots.map(i=>row[i].slice(0,400));
      if (!name) throw Error('DOAJ_TITLE');
      const record = {name,print:index.issn(p),electronic:index.issn(e),publisher,country,license,
        apc:apc === 'Yes' ? amount || true : apc === 'No' ? false : null,
        weeks:/^[1-9]\d{0,2}$/.test(weeks) ? weeks : '',updated};
      index.unique(ids,record.print,record);
      index.unique(ids,record.electronic,record);
      index.unique(names,index.nameKey(name),record);
    }
    return {ids,names};
  }
  function lookup(data,profile,journal) {
    if (!data) return null;
    const named = data.names.get(index.nameKey(journal));
    if (!profile.ids.length) return named || null;
    const hits = new Set(profile.ids.filter(id=>data.ids.has(id)).map(id=>data.ids.get(id)));
    const [record] = hits;
    return hits.size === 1 && record && (!named || named === record) ? record : null;
  }
  async function download() {
    // The official export redirects to a temporary signed object. Never save the URL.
    const response = await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',
      signal:AbortSignal.timeout(30000)});
    if (!response.ok || !response.body || ![files,'https://doaj.org'].includes(new URL(response.url).origin))
      throw Error('DOAJ_HTTP');
    return index.readText(response.body,48000000);
  }
  function createService({load = download,store = index.cache,now = Date.now} = {}) {
    let opened, updating, retryAt = 0;
    async function update(previous) {
      try {
        const data = parse(await load());
        if (data.names.size < 18000 || data.ids.size < 20000 ||
            data.names.size < (previous?.names.size || 0) * .95) throw Error('DOAJ_INCOMPLETE');
        data.at = now();
        try { await store(data,'doaj'); } catch { data.volatile = true; }
        opened = Promise.resolve(data);
        retryAt = 0;
        return data;
      } catch {
        retryAt = now() + 3600000;
        return previous;
      }
    }
    return async function read(mode,offline) {
      let data = await (opened ||= store(undefined,'doaj').catch(()=>null));
      const due = () => !offline && now() >= retryAt && (!data || now() - data.at >= week);
      if (mode === 'update' && due()) data = await (updating ||= update(data).finally(()=>{updating = null;}));
      return {data,due:due(),failed:now() < retryAt};
    };
  }
  return {url,files,lookup,parse,download,createService};
});
