const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../extension/core/library-catalog-model.js');
const { createCatalogLibraryReader } = require('../extension/workbench/library-catalog-reader.js');

function library({ local = [], projects = [], radars = [] } = {}) {
  let catalog = model.createEmptyLibraryCatalog();
  const reader = createCatalogLibraryReader({
    adapter: { queryLibrary: async () => ({ items: local, pageCount: 1 }) },
    projectStore: { listReadingQueues: async () => projects.map(row => ({
      id: row.id, deleted: row.deleted, readingQueue: row.project.readingQueue
    })) },
    radarStore: { read: async () => ({ radars }) },
    catalogStore: { read: async () => catalog }
  });
  function classify(aliases, changes) {
    const command = { type: 'entry.classify', aliases, addProjects: [], removeProjects: [],
      addTags: [], removeTags: [], newTags: [], ...changes };
    ({ catalog } = model.applyLibraryCatalogCommand(catalog, {
      expectedRevision: catalog.revision, idempotencyKey: crypto.randomUUID(), command
    }));
  }
  return { reader, classify };
}

test('old unread radar queues recover metadata and merge with new queues and the local paper', async () => {
  const doi = '10.1234/reading', paper = { id: 'epmc:MED:41000001', title: 'A reading example',
    source: 'europepmc', doi, journal: 'Example Journal', abstractSections: [{ text: 'Stored abstract.' }], read: false };
  const radar = { id: 'radar-one', source: paper.source, revisions: [{ number: 1, articles: [paper] }] };
  const old = { id: paper.source + ':' + paper.id, radarId: radar.id, paperId: paper.id, source: paper.source, title: paper.title };
  const current = { ...old, doi, pmid: '41000001', journal: paper.journal, abstract: 'Stored abstract.', addedAt: '2026-11-30T10:00:00Z' };
  const project = (id, item) => ({ id, project: { readingQueue: [item] } });
  const local = [], projects = [project('old-project', old), project('new-project', current)];
  const { reader, classify } = library({ local, projects, radars: [radar] });
  let page = await reader.query({});
  assert.equal(page.matchedCount, 1);
  let [entry] = page.items;
  assert.equal(entry.pmid, '41000001');
  assert.equal(entry.journal, paper.journal);
  assert.equal(entry.abstract, current.abstract);
  assert.deepEqual(entry.projectIds.sort(), ['new-project', 'old-project']);
  assert.equal(entry.radarRead, false);
  assert.equal((await reader.query({ scope: 'radar' })).matchedCount, 0);
  classify(entry.aliases, { removeProjects: ['old-project'] });
  assert.equal((await reader.query({ scope: 'project:old-project' })).matchedCount, 0);
  classify(entry.aliases, { addProjects: ['old-project'] });
  local.push({ id: 'saved-paper', doi, title: paper.title });
  paper.read = true;
  page = await reader.query({});
  assert.equal(page.items.length, 1);
  assert.equal(page.scopeCounts.radar, 1);
  assert.equal(page.scopeCounts['project:old-project'], 1);
  assert.equal(page.items[0].sources.local, true);
  radar.revisions = [];
  projects[0].deleted = true;
  [entry] = (await reader.query({ scope: 'project:new-project' })).items;
  assert.equal(entry.abstract, current.abstract);
  assert.equal(entry.radarRead, false);
});

test('a radar paper without a DOI or PMID retains one library identity when it is marked read', async () => {
  const paper = { id: 'arxiv:reading-example', source: 'arxiv', title: 'Archived preprint', read: false };
  const radar = { id: 'radar-one', source: paper.source, revisions: [{ articles: [paper] }] };
  const projects = [{ id: 'p1', project: { readingQueue: [
    { paperId: paper.id, source: paper.source, title: paper.title, addedAt: '2026-11-30T10:00:00Z' }
  ] } }];
  const { reader } = library({ projects, radars: [radar] });
  assert.equal((await reader.query({})).items.length, 1);
  paper.read = true;
  const page = await reader.query({});
  assert.equal(page.items.length, 1);
  assert.deepEqual(page.items[0].projectIds, ['p1']);
  assert.equal(page.items[0].radarRead, true);
  projects[0].deleted = true;
  assert.deepEqual((await reader.query({})).items[0].projectIds, []);
});

test('tag intersections combine legacy and catalog labels before pagination and filtered export', async () => {
  const local = Array.from({ length: 51 }, (_, index) => ({
    id: 'doc-' + index, doi: '10.1234/paper-' + index, title: 'Paper ' + index,
    tags: index === 49 ? ['SCIENCE', 'science'] : ['science']
  }));
  const { reader, classify } = library({ local });
  for (const index of [47, 49]) classify(['doi:' + local[index].doi], { newTags: ['方法'], addProjects: ['project-a'] });
  const options = { tagFilters: ['ｓｃｉｅｎｃｅ', '方法'], page: 1, pageSize: 1 };
  const first = await reader.query(options);
  assert.equal(first.matchedCount, 2);
  assert.equal(first.pageCount, 2);
  assert.equal(first.items.length, 1);
  assert.deepEqual(first.tagOptions.map(t => t.count), [2, 2]);
  const second = await reader.query({ ...options, page: 2 });
  assert.notEqual(first.items[0].id, second.items[0].id);
  const all = await reader.query(options, { allMatches: true });
  assert.deepEqual(all.items.map(e => e.title).sort(), ['Paper 47', 'Paper 49']);
  assert.equal((await reader.query({ scope: 'project:project-a' })).matchedCount, 2);
  assert.equal((await reader.query({ tagFilters: [] })).matchedCount, 51);
});
