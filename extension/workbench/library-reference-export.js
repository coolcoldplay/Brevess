(function attach(root, factory) {
  const common = typeof module === 'object' && module.exports;
  const api = factory(common ? require('../core/export-bundle.js') : root.SciLLM);
  if (common) module.exports = api;
  root.BrevessReferenceExport = api;
})(globalThis, function (bundle) {
  'use strict';

  // EndNote XML attachment paths are literal filenames, relative to the XML's PDF folder.
  const escape = value => String(value ?? '').replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;'}[c]));
  const tag = (name, value) => value ? '<' + name + '>' + escape(value) + '</' + name + '>' : '';
  const group = (name, content) => content ? '<' + name + '>' + content + '</' + name + '>' : '';

  function authors(row) {
    const value = (row.authors || '').trim();
    const names = row.sourceRecords?.find(s => s.authorNames?.length && s.authorNames.join(', ') === value)?.authorNames;
    if (names) return names;
    if (/[;；、\n]/.test(value)) return value.split(/[;；、\n]/).map(s => s.trim()).filter(Boolean);
    const parts = value.split(/,\s*/);
    return parts.length > 1 && parts.every(p => /\s/.test(p.trim())) ? parts : [value].filter(Boolean);
  }
  function recordXml(row, number, links) {
    const web = row.contentType !== 'literature' && !row.doi && !row.journal;
    const tags = new Set([...(row.legacyTags || []), ...(row.tagGroups || []).flatMap(g => g.tags.map(t => t.name))]);
    const urls = group('web-urls', tag('url', /^https?:\/\//i.test(row.url) ? row.url : '')) +
      ['pdf-urls','text-urls','image-urls'].map(type => group(type, links.filter(link => link.type === type)
        .map(link => tag('url', 'internal-pdf://' + link.path)).join(''))).join('');
    const date = row.publicationDate || '', year = date.match(/\b\d{4}\b/)?.[0] || row.year;
    return '<record>' + tag('rec-number', number) + (web ? '<ref-type name="Web Page">16</ref-type>' : '<ref-type name="Journal Article">17</ref-type>') +
      group('contributors', group('authors', authors(row).map(a => tag('author', a)).join(''))) +
      group('titles', tag('title', row.title) + tag('secondary-title', row.journal)) +
      group('periodical', tag('full-title', row.journal)) + group('dates', tag('year', year) +
      (date !== year ? group('pub-dates', tag('date', date)) : '')) + tag('electronic-resource-num', row.doi) +
      tag('accession-num', row.pmid) + (row.pmid ? tag('remote-database-name', 'PubMed') : '') +
      tag('abstract', row.abstract) + group('keywords', [...tags].map(t => tag('keyword', t)).join('')) +
      group('urls', urls) + '</record>';
  }

  async function build(rows, {includeFiles = false, loadAttachment, loadSnapshot, loadPdf, onProgress, signal} = {}) {
    const records = [], files = [], missing = [];
    for (const [index, row] of rows.entries()) {
      signal?.throwIfAborted();
      onProgress?.(index + 1, rows.length);
      const links = [], seen = new Set();
      async function add(key, name, kind, read) {
        if (seen.has(key)) return;
        signal?.throwIfAborted();
        try {
          const result = await read();
          const blob = result?.blob || result;
          if (!(blob instanceof Blob)) throw Error('本机没有可读取的附件');
          const safeName = bundle.sanitizeExportFilename(bundle.sanitizeExportFilename(result?.name || name, 'attachment'), 'attachment');
          const path = (index + 1) + '/' + (links.length + 1) + '/' + (/^(con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(safeName) ? '_' : '') + safeName;
          links.push({type: kind === 'pdf' ? 'pdf-urls' : kind === 'html' ? 'text-urls' : 'image-urls', path});
          files.push({path:'PDF/' + path, data:blob});
          seen.add(key);
        } catch (error) {
          missing.push({number:index + 1, title:row.title, name, reason:error.message});
        }
      }
      if (includeFiles) {
        for (const item of row.attachments || []) {
          await add(item.assetId || item.id, item.name, item.kind, () => loadAttachment(item));
          if (item.locator?.type === 'workspace-asset' && seen.has(item.assetId)) {
            seen.add(item.locator.workspaceId + '/' + item.locator.relativePath);
          }
        }
        for (const source of row.sourceDocuments || []) {
          if (source.inventoryOnly) continue;
          if (source.hasOfflineSnapshot || source.hasSavedWebContent) {
            const path = source.hasOfflineSnapshot ? 'article/offline-snapshot.html' : 'reading/web-page.json';
            await add(source.workspaceId + '/' + path, '网页快照.html', 'html', () => loadSnapshot(source, path));
          }
          if (source.sourceKind === 'pdf') {
            await add('sha256:' + (source.documentHash || source.workspaceId), source.fileName || '原文.pdf', 'pdf', () => loadPdf(source));
          }
        }
      }
      records.push(recordXml(row, index + 1, links));
    }
    signal?.throwIfAborted();
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<xml><records>\n' + records.join('\n') + '\n</records></xml>\n';
    const fileCount = files.length;
    if (!includeFiles) return {blob:new Blob([xml], {type:'application/xml;charset=utf-8'}), fileCount, missing};
    files.push({path:'references.xml', data:xml});
    if (missing.length) files.push({path:'附件清单.txt', data:'以下附件无法读取，条目信息已导出。\n' +
      missing.map(item => [item.number, item.title, item.name, item.reason].join('\t')).join('\n')});
    return {blob:await bundle.createZipBlob(files,{zip64:true, signal}), fileCount, missing};
  }
  return {build};
});
