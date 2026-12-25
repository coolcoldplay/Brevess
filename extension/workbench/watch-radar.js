'use strict';
// The radar stays global to this browser. Only the caller owns the links
// from a project to specific radar revisions and its review decisions.
(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.BrevessWatchRadar = factory(root.BrevessRadar);
})(globalThis, function(R, store = R.createRadarStore(), adapters = R.createRadarAdapters({fetch:R.permittedRadarFetch})) {
  const service = R.createRadarService({store, adapters});
  const encoder = new TextEncoder();
  async function digest(value) {
    const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(value)));
    return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
  }
  async function hit(paper, source) {
    // In a merged record the display title can be from an earlier revision.
    // Keep its stable ID while using the newest version on that source.
    const records = paper.sourceRecords?.length ? paper.sourceRecords : [paper];
    const current = records.findLast(r => r.id === paper.id) || paper;
    const text = current.abstractStatus === 'ready' ? current :
      records.findLast(r => r.abstractStatus === 'ready' && r.id !== current.id) || current;
    const abstract = (Array.isArray(text.abstractSections) ? text.abstractSections : [])
      .map(s => [s?.label, s?.text].filter(Boolean).join(' ')).join('\n');
    const data = {
      id: paper.id, title: current.title, abstract,
      source: current.source || source, url: R.radarPaperUrl(current.source || source, current),
      date: String(current.publicationDate || ''), preprint: R.isRadarPreprint(current, current.source || source),
      doi: R.radarDoi(current.doi) || records.map(r => R.radarDoi(r.doi)).find(Boolean) || '',
      pmid: R.radarPmid({...current, source:current.source || source}) || records.map(R.radarPmid).find(Boolean) || '',
      related: records.flatMap(r => r.relatedPublications || [])
    };
    // Reading a paper, running a scan or refreshing citation counts must
    // never create a second suggestion for unchanged research content.
    const version = await digest([data, records.map(r => [r.id, r.version || '', r.title])]);
    return {...data, version, isBaseline:paper.isBaseline, firstSeenAt:paper.firstSeenAt};
  }
  async function task(radar) {
    const rev = R.radarRevision(radar);
    const queries = R.radarSourceQueries(radar);
    const scope = [
      ...queries.map(q => R.RADAR_SOURCES[q.source].name + ' · ' + q.query),
      rev.baselineDays ? '基线回溯 ' + rev.baselineDays + ' 天' : '按发表日期 · ' + (rev.baselineStartDay || '全部年份'),
      !radar.enabled ? '已暂停自动扫描' : radar.intervalHours ? '每 ' + radar.intervalHours + ' 小时' : '仅手动',
      ...(queries.some(q => ['wos','scopus','asta'].includes(q.source)) ? ['可能使用已配置的数据库凭据或额度'] : [])
    ].join(' / ');
    const articles = rev.articles.slice().sort((a,b) => b.firstSeenAt - a.firstSeenAt ||
      String(b.publicationDate).localeCompare(String(a.publicationDate)));
    const hits = [];
    for (let i = 0; i < articles.length; i += 100) {
      hits.push(...await Promise.all(articles.slice(i, i + 100).map(p => hit(p, radar.source))));
    }
    return {
      id: radar.id, name: radar.name, query: radar.query, enabled: radar.enabled, scope,
      version: rev.number, intervalHours: radar.intervalHours, lastSuccessAt: rev.lastSuccessAt,
      error: rev.error?.message || '', hits
    };
  }
  return Object.freeze({
    async list() {
      const {radars} = await store.read();
      return Promise.all(radars.map(task));
    },
    async create(query, name, days = 365) {
      if (!Number.isSafeInteger(days) || days < 1 || days > 36500) {
        throw R.radarError('RADAR_CONFIG', '请填写 1 至 36500 天的回溯范围。');
      }
      return task(await store.save({
        source:'europepmc', query, name:String(name || query).slice(0,120),
        enabled:true, intervalHours:0, baselineDays:days
      }));
    },
    async scan(id, expectedVersion, signal) {
      const result = await service.check(id, {expectedVersion, signal});
      if (result.partial) {
        const messages = result.sources.filter(r => r.error).map(r => r.error.message);
        throw R.radarError('RADAR_PARTIAL_FAILURE', messages.join('；') + '。已保留成功来源的结果。');
      }
      return result;
    },
    subscribe: R.subscribeRadarChanges
  });
});
