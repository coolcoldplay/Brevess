(function(root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.BrevessWorkspaceStorage = api;
})(globalThis, function() {
    'use strict';
    const fail = code => { throw Object.assign(new Error(code), { code }); };
    const modules = ['highlights', 'figures', 'chat', 'notes', 'reading'];
    function selection(message) {
        // Only the older, explicit all-user-data command may omit the list.
        const legacy = message.deleteModules === undefined && message.deleteUserData === true;
        const requested = legacy ? modules : (message.deleteModules === undefined ? [] : message.deleteModules);
        if (!Array.isArray(requested) || requested.some(key => !modules.includes(key))) {
            fail('WORKSPACE_DELETE_SELECTION_INVALID');
        }
        const page = message.deletePage === true;
        if (!page && !requested.length) fail('WORKSPACE_DELETE_SELECTION_REQUIRED');
        return { page, user: legacy, modules: [...new Set(requested)] };
    }

    function selectedPaths(assets, choice) {
        const has = key => choice.modules?.includes(key);
        return assets.map(asset => asset.relativePath).filter(path => {
            if (['article/offline-snapshot.html', 'article/paragraphs.json'].includes(path) ||
                /^figures\/(images|originals)\//.test(path)) return choice.page;
            if (path === 'annotations/library-save-events.json') return false;
            if (choice.user) return /^(annotations|analysis|chat|notes|literature-notes|mechanism|logic-maps|translations|legacy|figures)\//.test(path) || /^internal\/figure-/.test(path);
            if (path === 'analysis/full-analysis.json') return has('highlights') && has('reading');
            if (/^annotations\/(highlights|paragraph-notes)\.json$|^analysis\/manual-annotations\./.test(path)) return has('highlights');
            if (/^(figures|mechanism|logic-maps)\/|^internal\/figure-|^annotations\/figure-images\.json$|^analysis\/cross-figure-logic\./.test(path)) return has('figures');
            if (/^chat\/|^analysis\/fulltext-question-answer\./.test(path)) return has('chat');
            if (/^(notes|literature-notes)\/|^annotations\/literature-note\.json$/.test(path)) return has('notes');
            if (/^translations\/|^annotations\/abbreviations\.json$|^analysis\/article-context\./.test(path)) return has('reading');
            return false;
        });
    }

    // Archives and the full analysis hold more than one module. Keep the
    // identity, unknown fields and every field owned by an unselected module.
    function redactShared(content, selected, analysis = false) {
        const value = structuredClone(content);
        const data = analysis ? value : value?.workspace;
        if (!analysis && selected.includes('highlights') && value?.documentRecord) {
            value.documentRecord.annotations = [];
            value.documentRecord.revision = Number(value.documentRecord.revision || 0) + 1;
        }
        if (!data || typeof data !== 'object') return value;
        const fields = {
            highlights: ['llm', 'diagnostics', 'preparedStudy', 'ledger', 'activeEngine', 'lastRegexRequest',
                'highlightDistribution', 'paragraphNotes', 'annotations', 'highlights', 'task'],
            reading: ['abbreviations', 'reviewOutline', 'sectionOutlines', 'paragraphSummaries', 'bodyTranslations'],
            figures: ['figures', 'figureWorkspace', 'figureWorkspaceDraft', 'figureAnnotations', 'crossFigureLogic',
                'figureAnalysis', 'mechanismChain', 'logicMaps', 'supplementalFigures'],
            notes: ['literatureNote', 'notes'],
            chat: ['chat', 'turns']
        };
        for (const key of selected) for (const name of fields[key]) delete data[name];
        if (selected.includes('reading') && data.sidePanelUiState) {
            data.sidePanelUiState.outlineTitleTranslations = [];
        }
        return value;
    }

    async function deletePaper({ browser, store, directory, documentStore, api, coordinate, withNoteDeletion }, m, tab) {
        const choice = selection(m);
        const has = key => choice.modules.includes(key);
        if (tab.id !== m.tabId) fail('WEB_CONTEXT_CHANGED');
        const live = await browser.tabs.sendMessage(tab.id, { action: 'ensureArticleWorkspace' });
        const id = m.workspaceId;
        if (!live?.success || live.workspace?.workspaceId !== id ||
            live.workspace.workspaceGeneration !== m.workspaceGeneration) fail('WORKSPACE_DELETION_CONFLICT');
        const owner = await store.getWorkspace(id);
        if (!owner || owner.deletionPending || owner.workspaceGeneration !== m.workspaceGeneration) fail('WORKSPACE_DELETION_CONFLICT');
        const canonical = api.normalizeWorkspaceCanonicalUrl;
        if (canonical(owner.canonicalUrl) !== canonical(tab.url)) fail('WEB_CONTEXT_CHANGED');
        if ((await directory.status()).permission !== 'granted') fail('DIRECTORY_PERMISSION_REQUIRED');
        const notify = action => coordinate(action, id, owner.workspaceGeneration, choice.user ? undefined : choice.modules);
        const prepared = await notify('prepareExternalArticleWorkspaceDeletion');
        let refreshed = false;
        try {
            if (prepared.failed || !prepared.matched) fail('WORKSPACE_OPEN_TAB_BUSY');
            const baseline = await store.getWorkspace(id);
            if (!baseline || baseline.deletionPending || baseline.workspaceGeneration !== owner.workspaceGeneration) fail('WORKSPACE_DELETION_CONFLICT');
            const assets = await store.listAssets(id);
            const byPath = new Map(assets.map(asset => [asset.relativePath, asset]));
            const manifest = (await directory.listWorkspaceManifests({workspaceId:id})).manifests.find(w => w.workspaceId === id);
            if (manifest && manifest.workspaceGeneration !== baseline.workspaceGeneration) fail('WORKSPACE_GENERATION_CONFLICT');
            const diskAssets = (manifest?.assets || []).map(a => ({relativePath:a.path}));
            const paths = [...new Set(selectedPaths([...assets, ...diskAssets], choice))];
            const structure = byPath.get('article/structure.json')?.content;
            const archive = byPath.get('legacy/archive.json')?.content;
            const documentId = structure?.documentId || archive?.documentId || '';
            const document = has('highlights') && documentId ? await documentStore.getDocument(documentId) : null;
            if (document && canonical(document.canonicalUrl) !== canonical(owner.canonicalUrl)) fail('WORKSPACE_DOCUMENT_IDENTITY_CONFLICT');
            const turns = [];
            if (has('chat')) {
                let cursor = 0, batch;
                do {
                    batch = await store.pageTurns(id, { afterSequence: cursor, limit: 1000 });
                    turns.push(...batch.items);
                    cursor = batch.nextSequence;
                } while (batch.hasMore && batch.items.length);
            }
            const options = { paths, deleteAnnotations: has('highlights'), deleteTurns: has('chat'),
                workspaceGeneration: baseline.workspaceGeneration, expectedStorageRevision: Number(baseline.storageRevision || 0),
                documentId, documentRevision: Number(document?.revision || 0),
                turnRevisions: turns.map(t => [t.turnId, t.revision]).sort(), replacements: [] };
            const redactedPaths = [];
            async function replace(path, transform) {
                const source = byPath.get(path);
                if (!source && !diskAssets.some(a => a.relativePath === path)) return;
                const disk = await directory.readWorkspaceAsset(baseline, path);
                if (disk.permission !== 'granted') fail('DIRECTORY_PERMISSION_REQUIRED');
                const asset = source || (disk.found && {content: disk.value.data, revision: disk.value.revision});
                if (!asset) fail('WORKSPACE_DELETION_CONFLICT');
                // Do not overwrite edits that exist only in another copy.
                if (source && disk.found && source.contentHash !== disk.value.contentHash &&
                    stableValue(source.content) !== stableValue(disk.value.data)) fail('WORKSPACE_DELETION_CONFLICT');
                const content = await transform(asset.content);
                if (JSON.stringify(content) === JSON.stringify(asset.content)) return;
                const contentHash = await rootDigest(JSON.stringify(content));
                if (source) options.replacements.push({ path, content, contentHash, expectedRevision: source.revision });
                await directory.enqueueWorkspaceAsset(baseline, path, content, { revision: asset.revision + 1,
                    contentHash, workspaceGeneration: baseline.workspaceGeneration, advanceFromDirectory: true,
                    expectedDirectoryAsset: disk.found ? disk.value : null });
                redactedPaths.push(path);
            }
            async function apply() {
                if (choice.page) await replace('article/structure.json', value => BrevessPageStoragePolicy.sourceMetadata(value));
                if (has('highlights') && !choice.page) {
                    await replace('article/offline-snapshot.html', async html => {
                        if (typeof html !== 'string') fail('WORKSPACE_SNAPSHOT_INVALID');
                        await browser.scripting.executeScript({target:{tabId:tab.id}, files:['core/document-uuid.js', 'core/web-reading-page.js']});
                        const cleaned = await browser.tabs.sendMessage(tab.id, {type:'BREVESS_WEB_READING_PAGE', command:'REDACT_SNAPSHOT', html});
                        if (!cleaned?.success || typeof cleaned.data !== 'string') fail('WORKSPACE_SNAPSHOT_REDACTION_FAILED');
                        return cleaned.data;
                    });
                }
                if (has('reading')) {
                    await replace('ui/state.json', ui => ui?.sidePanel?.outlineTitleTranslations?.length
                        ? { ...ui, sidePanel: { ...ui.sidePanel, outlineTitleTranslations: [] } } : ui);
                }
                if (choice.modules.length && !choice.user) {
                    await replace('legacy/archive.json', value => redactShared(value, choice.modules));
                    if (has('highlights') !== has('reading')) {
                        await replace('analysis/full-analysis.json', value => redactShared(value, choice.modules, true));
                    }
                }
                const externalPaths = has('highlights') && documentId ? ['annotations/' + encodeURIComponent(documentId) + '.json'] : [];
                const archivePath = choice.modules.length && documentId ? api.articleArchiveRelativePath({documentId, canonicalUrl:owner.canonicalUrl}) : '';
                if (choice.user && archivePath) externalPaths.push(archivePath);
                const files = await directory.removeSelectedWorkspaceFiles(baseline, {
                    paths, externalPaths, documentId, redactedPaths, archivePath: choice.user ? '' : archivePath,
                    redactArchive: archive => redactShared(archive, choice.modules)
                });
                const result = paths.length || options.deleteAnnotations || options.deleteTurns || options.replacements.length
                    ? await store.deleteSelectedData(id, options) : {deletedAssets:0, deletedTurns:0};
                return { ...result, files };
            }
            const noteKeys = [id, owner.canonicalUrl, tab.url, structure?.documentHash, archive?.documentHash];
            const result = has('notes') ? await withNoteDeletion(noteKeys, apply) : await apply();
            const tabs = await notify(choice.modules.length ? 'finalizeExternalArticleWorkspaceDeletion' : 'resumeExternalArticleWorkspaceDeletion');
            refreshed = !tabs.failed;
            return { ...result, deleted:true, choice, needsReload:!refreshed };
        } finally {
            if (!refreshed) await notify('resumeExternalArticleWorkspaceDeletion');
        }
    }
    function stableValue(data) {
        return JSON.stringify(data, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
            ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
    }
    async function rootDigest(text) {
        const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
        return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }
    return { selectedPaths, deletePaper, selection, redactShared };
});
