(function(root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.BrevessWorkspaceStorage = api;
})(globalThis, function() {
    'use strict';
    const fail = code => { throw Object.assign(new Error(code), { code }); };
    const modules = ['highlights', 'figures', 'chat', 'notes', 'reading'];
    // Internal browser pages and tabs without host access may have no URL.
    // Ask only an already-running reader for its ID. Never inject a script,
    // activate a discarded tab or call ensureArticleWorkspace for discovery.
    async function queryWorkspaceTabs(browser) {
        const tabs = await browser.tabs.query({});
        return Promise.all(tabs.map(async tab => {
            if (tab.url || tab.pendingUrl || tab.discarded || tab.frozen ||
                !Number.isInteger(tab.id) || !browser.tabs.sendMessage) return tab;
            let timer;
            try {
                const reader = await Promise.race([
                    browser.tabs.sendMessage(tab.id, {action:'queryOpenArticleWorkspace'}, {frameId:0}),
                    new Promise(resolve => { timer = setTimeout(resolve, 300); })
                ]);
                if (reader?.success && /^workspace:[0-9a-f]{64}$/.test(reader.workspaceId)) {
                    return {...tab, readerWorkspaceId:reader.workspaceId};
                }
            } catch (_) { /* A restricted page has no receiver. */ }
            finally { clearTimeout(timer); }
            return tab;
        }));
    }

    // URL matching only narrows the candidate set. The content world must
    // still confirm its workspace ID and generation before any deletion.
    function isOpenWorkspaceTab(tab, workspace, api, runtimeBaseUrl) {
        if (!workspace?.workspaceId || !tab) return false;
        if (tab.readerWorkspaceId === workspace.workspaceId) return true;
        const urls = [tab.url, tab.pendingUrl].filter(Boolean);
        return urls.some(value => {
            try {
                const url = new URL(value);
                if (/^(chrome|moz)-extension:$/.test(url.protocol)) {
                    const base = new URL(runtimeBaseUrl);
                    if (base.protocol !== url.protocol || base.host !== url.host) return false;
                    const saved = api.parseOfflineArticleReaderUrl?.(value, runtimeBaseUrl);
                    if (saved) return saved.workspaceId === workspace.workspaceId;
                    const local = api.parseLibraryHtmlReaderUrl?.(value, runtimeBaseUrl);
                    if (local) {
                        const identity = api.workspaceRestoreSourceIdentity?.(workspace);
                        return identity === 'library-html:sha256:' + local.documentHash;
                    }
                    if (url.pathname !== '/pdf-reader.html') return false;
                    if (api.readSupplementalPdfBinding?.(value)?.parentWorkspaceId === workspace.workspaceId) return true;
                    value = url.searchParams.get('source');
                    if (!value) {
                        const hash = url.searchParams.get('documentHash') || url.searchParams.get('hash');
                        return /^[0-9a-f]{64}$/.test(hash) &&
                            String(workspace.canonicalUrl).startsWith('file:///brevess-local-pdf/' + hash + '/');
                    }
                } else if (!/^(https?|file):$/.test(url.protocol)) return false;
                return Boolean(workspace.canonicalUrl) && api.normalizeWorkspaceCanonicalUrl(value) ===
                    api.normalizeWorkspaceCanonicalUrl(workspace.canonicalUrl);
            } catch (_) { return false; }
        });
    }

    function assertPreparedTabs(prepared, {requireMatch = true} = {}) {
        if (!prepared || prepared.failed || prepared.error) fail(prepared?.error || 'WORKSPACE_OPEN_TAB_BUSY');
        if (requireMatch && !(prepared.matched > 0)) fail('WORKSPACE_OPEN_TAB_MISSING');
    }

    // The existing workbench flow commits a tombstone at BEGIN, then sends a
    // separate FINALIZE request. A refusal must happen before that first write.
    async function coordinateWorkspaceRequest(message, dispatch, {store, coordinate, api}) {
        const owner = await store.getWorkspace(message.workspaceId);
        if (!owner) return dispatch();
        const begin = message.type === 'ARTICLE_WORKSPACE_BEGIN_DELETE';
        const generation = owner.workspaceGeneration || 1;
        const context = {workspace: owner, coordinationId: 'legacy:' + generation};
        const notify = action => coordinate(action, owner.workspaceId, generation, undefined, context);
        const resume = () => notify('resumeExternalArticleWorkspaceDeletion').catch(() => null);
        if (begin) {
            if (owner.deletionPending) return dispatch();
            let prepared;
            try {
                prepared = await notify('prepareExternalArticleWorkspaceDeletion');
                assertPreparedTabs(prepared, {requireMatch:false});
            } catch (error) {
                await resume();
                const code = error?.code || 'WORKSPACE_OPEN_TAB_BUSY';
                return {success:false, error:{code, message:api.workspaceDeletionMessage(code)}};
            }
            let response;
            try {
                response = await dispatch();
                if (response?.success) response.data.openTabs = prepared;
                return response;
            } finally {
                if (!response?.success) await resume();
            }
        }
        // A stale or forged receipt must never unfreeze somebody else's reader.
        if (!owner.deletionPending || owner.deletionTombstoneId !== message.tombstoneId) return dispatch();
        let response;
        try {
            response = await dispatch();
            if (response?.success && response.data.deleted && !response.data.alreadyMissing) {
                response.data.openTabs = await coordinate('finalizeExternalArticleWorkspaceDeletion',
                    owner.workspaceId, response.data.workspaceGeneration, undefined, context)
                    .catch(() => ({failed:1, error:'WORKSPACE_OPEN_TAB_TIMEOUT'}));
            }
            return response;
        } finally {
            if (!response?.data?.openTabs || response.data.openTabs.failed) await resume();
        }
    }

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

    async function removeHeadingEdits(browser, owner, documentId, hash, pageUrl) {
        if (!browser.storage?.local?.remove || !documentId || !owner.canonicalUrl) return;
        const keys = [];
        for (const url of new Set([owner.canonicalUrl, pageUrl].filter(u=>/^https?:/.test(u)))) {
            for (const version of new Set(['', hash || ''])) {
                keys.push('brevess.articleHeadingEdits.' + JSON.stringify([url,documentId,version]));
            }
        }
        if (keys.length) await browser.storage.local.remove(keys);
    }

    async function verifySavedDeletion(browser, store, api, tab, m, owner, live) {
        const reader = api.parseOfflineArticleReaderUrl?.(tab.url, browser.runtime.getURL(''));
        if (!reader || reader.readerUrl !== m.readerUrl || reader.workspaceId !== m.workspaceId ||
            reader.workspaceGeneration !== null && reader.workspaceGeneration !== m.workspaceGeneration ||
            !owner || !/^https?:/.test(owner.canonicalUrl) || !m.documentHash ||
            api.normalizeWorkspaceCanonicalUrl(owner.canonicalUrl) !== api.normalizeWorkspaceCanonicalUrl(live.workspace.canonicalUrl)) {
            fail('WEB_CONTEXT_CHANGED');
        }
        const structure = await store.getAsset(m.workspaceId, 'article/structure.json');
        const proof = await browser.tabs.sendMessage(tab.id, {action:'validateSavedArticleReader'}, {frameId:0})
            .catch(() => null);
        const latest = await browser.tabs.get(tab.id);
        if (!latest?.active || latest.windowId !== tab.windowId || latest.pendingUrl || latest.url !== tab.url ||
            !proof?.success || proof.navigationIdentity !== m.readerUrl || proof.binding?.readerUrl !== m.readerUrl ||
            proof.binding.workspaceId !== m.workspaceId || proof.binding.workspaceGeneration !== m.workspaceGeneration ||
            proof.binding.documentHash !== m.documentHash || live.archiveIdentity?.documentHash !== m.documentHash ||
            Number(structure?.workspaceGeneration || 1) !== m.workspaceGeneration ||
            structure?.content?.documentHash !== m.documentHash || !structure.content.documentId ||
            structure.content.documentId !== live.archiveIdentity.documentId) fail('WORKSPACE_DOCUMENT_IDENTITY_CONFLICT');
    }

    async function deletePaper({ browser, store, directory, documentStore, api, coordinate, withNoteDeletion, clearCurrent, legacy }, m, tab) {
        const choice = selection(m);
        const has = key => choice.modules.includes(key);
        if (tab.id !== m.tabId) fail('WEB_CONTEXT_CHANGED');
        let live, timer;
        try {
            live = await Promise.race([
                browser.tabs.sendMessage(tab.id, { action: 'ensureArticleWorkspace' }, {frameId:0}),
                new Promise(resolve => { timer = setTimeout(() => resolve(null), 5000); })
            ]);
        } catch { fail('WORKSPACE_OPEN_TAB_MISSING'); }
        finally { clearTimeout(timer); }
        if (!live) fail('WORKSPACE_OPEN_TAB_TIMEOUT');
        const id = m.workspaceId;
        if (!live?.success || live.workspace?.workspaceId !== id ||
            live.workspace.workspaceGeneration !== m.workspaceGeneration) fail('WORKSPACE_DELETION_CONFLICT');
        const owner = await store.getWorkspace(id);
        const canonical = api.normalizeWorkspaceCanonicalUrl;
        if (m.readerUrl) await verifySavedDeletion(browser, store, api, tab, m, owner, live);
        else if (canonical((owner || live.workspace).canonicalUrl) !== canonical(tab.url)) fail('WEB_CONTEXT_CHANGED');
        if (owner && (owner.deletionPending || owner.workspaceGeneration !== m.workspaceGeneration)) fail('WORKSPACE_DELETION_CONFLICT');
        if (m.deleteWholePage === true) {
            if (!choice.page || choice.user || !modules.every(has) || !clearCurrent) fail('WORKSPACE_DELETE_SELECTION_INVALID');
            return clearCurrent({tab,live,owner,legacy});
        }
        if (!owner) fail('WORKSPACE_DELETION_CONFLICT');
        const permission = (await directory.status()).permission;
        const localOnly = permission === 'unconfigured' && /^https?:/.test(owner.canonicalUrl);
        if (!localOnly && permission !== 'granted') fail('DIRECTORY_PERMISSION_REQUIRED');
        const context = {workspace: owner, tabId: tab.id, coordinationId: crypto.randomUUID(), removeOfflineCopy: choice.page};
        const notify = action => coordinate(action, id, owner.workspaceGeneration,
            choice.user ? undefined : choice.modules, context);
        const prepared = await notify('prepareExternalArticleWorkspaceDeletion');
        let refreshed = false;
        try {
            assertPreparedTabs(prepared);
            const baseline = await store.getWorkspace(id);
            if (!baseline || baseline.deletionPending || baseline.workspaceGeneration !== owner.workspaceGeneration) fail('WORKSPACE_DELETION_CONFLICT');
            const assets = await store.listAssets(id);
            const byPath = new Map(assets.map(asset => [asset.relativePath, asset]));
            const manifest = !localOnly && (await directory.listWorkspaceManifests({workspaceId:id})).manifests.find(w => w.workspaceId === id);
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
                const disk = localOnly ? {found:false} : await directory.readWorkspaceAsset(baseline, path);
                if (!localOnly && disk.permission !== 'granted') fail('DIRECTORY_PERMISSION_REQUIRED');
                const asset = source || (disk.found && {content: disk.value.data, revision: disk.value.revision});
                if (!asset) fail('WORKSPACE_DELETION_CONFLICT');
                // Do not overwrite edits that exist only in another copy.
                if (source && disk.found && source.contentHash !== disk.value.contentHash &&
                    stableValue(source.content) !== stableValue(disk.value.data)) fail('WORKSPACE_DELETION_CONFLICT');
                const content = await transform(asset.content);
                if (JSON.stringify(content) === JSON.stringify(asset.content)) return;
                const contentHash = await rootDigest(JSON.stringify(content));
                if (source) options.replacements.push({ path, content, contentHash, expectedRevision: source.revision });
                if (!localOnly) await directory.enqueueWorkspaceAsset(baseline, path, content, { revision: asset.revision + 1,
                    contentHash, workspaceGeneration: baseline.workspaceGeneration, advanceFromDirectory: true,
                    expectedDirectoryAsset: disk.found ? disk.value : null });
                redactedPaths.push(path);
            }
            async function apply() {
                if (choice.page) await replace('article/structure.json', value => BrevessPageStoragePolicy.sourceMetadata(value));
                if ((has('highlights') || has('reading')) && !choice.page) {
                    await replace('article/offline-snapshot.html', async html => {
                        if (typeof html !== 'string') fail('WORKSPACE_SNAPSHOT_INVALID');
                        if (m.readerUrl) await verifySavedDeletion(browser, store, api, tab, m, owner, live);
                        else await browser.scripting.executeScript({target:{tabId:tab.id}, files:['core/document-uuid.js', 'core/web-reading-page.js']});
                        const cleaned = await browser.tabs.sendMessage(tab.id, {type:'BREVESS_WEB_READING_PAGE', command:'REDACT_SNAPSHOT', html, highlights:has('highlights'), reading:has('reading')}, {frameId:0});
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
                if (m.readerUrl) await verifySavedDeletion(browser, store, api, tab, m, owner, live);
                if (localOnly && (await directory.status()).permission !== permission) fail('WORKSPACE_DELETION_CONFLICT');
                const fileOptions = {
                    paths, externalPaths, documentId, redactedPaths, archivePath: choice.user ? '' : archivePath,
                    redactArchive: archive => redactShared(archive, choice.modules)
                };
                if (localOnly) options.reconcileQueue = (tx,nextOwner) =>
                    directory.reconcileLocalDeletion(tx,nextOwner,{...options,...fileOptions});
                const files = localOnly ? null : await directory.removeSelectedWorkspaceFiles(baseline, fileOptions);
                const result = paths.length || options.deleteAnnotations || options.deleteTurns || options.replacements.length
                    ? await store.deleteSelectedData(id, options) : {deletedAssets:0, deletedTurns:0};
                return { ...result, files };
            }
            const noteKeys = [id, owner.canonicalUrl, tab.url, structure?.documentHash, archive?.documentHash];
            const result = has('notes') ? await withNoteDeletion(noteKeys, apply) : await apply();
            context.committed = true;
            const tabs = await notify('finalizeExternalArticleWorkspaceDeletion');
            refreshed = !tabs.failed;
            let warning;
            if (has('reading')) {
                try { await removeHeadingEdits(browser, owner, documentId, structure?.documentHash, tab.url); }
                catch { warning = '已删除所选内容，但大纲显示设置未能清除。'; }
            }
            return { ...result, deleted:true, choice, needsReload:!refreshed, ...(warning ? {warning} : {}) };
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
    return { selectedPaths, deletePaper, selection, redactShared, removeHeadingEdits, queryWorkspaceTabs, isOpenWorkspaceTab, assertPreparedTabs,
        coordinateWorkspaceRequest };
});
