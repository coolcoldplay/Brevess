// DOM-independent popup UI helpers: start
const PopupUiHelpers = (() => {
    function monitorVisibleTab(win, doc, check, reconcile) {
        let handle = null;
        function stop() {
            if (handle === null) return;
            win.clearInterval(handle);
            handle = null;
        }
        function resume() {
            if (doc.hidden) return stop();
            if (handle === null) handle = win.setInterval(check, 1500);
        }
        function sync() {
            resume();
            if (!doc.hidden) reconcile();
        }
        resume();
        doc.addEventListener('pointerenter', check);
        doc.addEventListener('visibilitychange', sync);
        win.addEventListener('pagehide', stop);
        win.addEventListener('pageshow', sync);
        win.addEventListener('focus', sync);
        return () => {
            stop();
            doc.removeEventListener('pointerenter', check);
            doc.removeEventListener('visibilitychange', sync);
            win.removeEventListener('pagehide', stop);
            win.removeEventListener('pageshow', sync);
            win.removeEventListener('focus', sync);
        };
    }

    function describePdfSemanticFocusResult(response = {}) {
        const result = response?.citationResult && typeof response.citationResult === 'object'
            ? response.citationResult : response;
        const reasonCode = String(result?.reasonCode || result?.reason || result?.degradedReasonCode || response?.code || '');
        if (response?.success === false || result?.focused !== true) {
            if (/(?:UNAVAILABLE|WAITING|INDEX_NOT_READY|PAGE_UNAVAILABLE)/u.test(reasonCode)) {
                return Object.freeze({ state: 'waiting', message: 'PDF 索引或页面尚未就绪，请稍后重新点击。' });
            }
            if (/(?:DOCUMENT_CHANGED|IDENTITY_MISMATCH)/u.test(reasonCode)) {
                return Object.freeze({ state: 'changed', message: '来源文档已变化，需要重新核验原文。' });
            }
            if (/AMBIGUOUS/u.test(reasonCode)) {
                return Object.freeze({ state: 'ambiguous', message: '来源原文存在多个匹配，无法精确定位。' });
            }
            if (/(?:NOT_FOUND|ANCHOR_MISSING|TARGET_MISSING)/u.test(reasonCode)) {
                return Object.freeze({ state: 'missing', message: '未找到已保存的来源原文，请重新核对。' });
            }
            return /(?:STALE|SUPERSEDED|CONTEXT_CHANGED)/u.test(reasonCode)
                ? Object.freeze({ state: 'stale', message: '定位请求已失效，请重新点击。' })
                : Object.freeze({ state: 'failed', message: '定位失败，请刷新 PDF 导航后重试。' });
        }
        const granularity = String(result.focusedGranularity || '');
        const precision = String(result.precision || '');
        const pageNumber = Number(result.pageNumber ?? result.page);
        if (granularity === 'page' || precision === 'page-only') {
            return Object.freeze({
                state: 'page',
                message: Number.isSafeInteger(pageNumber) && pageNumber > 0
                    ? `仅定位到第 ${pageNumber} 页。` : '仅定位到对应页。'
            });
        }
        if (!['sentence', 'paragraph'].includes(granularity) ||
            !['exact-raw', 'normalized-equivalent'].includes(precision)) {
            return Object.freeze({
                state: 'failed', message: '定位结果精度无法确认，请刷新 PDF 导航后重试。'
            });
        }
        const unit = granularity === 'sentence' ? '句子' : '段落';
        if (precision === 'normalized-equivalent') {
            return Object.freeze({
                state: 'normalized', message: `已按规范化等价文本定位到${unit}。`
            });
        }
        return Object.freeze({ state: 'exact', message: `${unit}精确定位完成。` });
    }

    function describeLiteratureNoteSourceFocusResult(response = {}) {
        const result = response?.citationResult || response;
        const code = String(result.reasonCode || result.reason || response.code || '');
        if (!result.precision && !result.pageNumber && !result.focusedGranularity && !code.startsWith('PDF_')) {
            if (/(CHANGED|MISMATCH|AMBIGUOUS|NOT_FOUND|MISSING|STALE|SUPERSEDED)/u.test(code)) {
                return describePdfSemanticFocusResult(response);
            }
            return response.success && response.focused
                ? Object.freeze({ state: 'located', message: '已定位来源，请核对它是否支持当前笔记。' })
                : Object.freeze({ state: 'failed', message: '当前页面未找到这条引文对应的原文。' });
        }
        return describePdfSemanticFocusResult(response);
    }

    function createLiteratureNoteSourceFocusCoordinator({ focus, isCurrent, publish } = {}) {
        let sequence = 0;
        return Object.freeze({
            async focus(target, context) {
                const request = ++sequence;
                const current = () => request === sequence && isCurrent(context);
                try {
                    const response = await focus(target, context);
                    if (!current()) return false;
                    publish(describeLiteratureNoteSourceFocusResult(response), response);
                    return Boolean(response?.success && response?.focused);
                } catch (_) {
                    if (current()) publish({ state: 'failed', message: '来源定位失败，笔记内容已保留。' });
                    return false;
                }
            }
        });
    }

    function createPdfSemanticFocusCoordinator(options = {}) {
        const focus = typeof options.focus === 'function'
            ? options.focus : async () => ({ success: false });
        const isCurrent = typeof options.isCurrent === 'function'
            ? options.isCurrent : () => true;
        const setPending = typeof options.setPending === 'function'
            ? options.setPending : () => {};
        const announce = typeof options.announce === 'function'
            ? options.announce : () => {};
        let sequence = 0;
        async function run(target, context) {
            const requestSequence = ++sequence;
            setPending(true, target, context);
            let response;
            try {
                response = await focus(target, context);
            } catch (error) {
                response = { success: false, error: error?.message || String(error) };
            }
            if (requestSequence !== sequence) {
                return Object.freeze({ applied: false, reasonCode: 'PDF_FOCUS_SUPERSEDED' });
            }
            if (!isCurrent(context)) {
                setPending(false, target, context);
                const description = Object.freeze({
                    state: 'stale', message: 'PDF 导航已刷新，本次定位请求已失效。'
                });
                announce(description, response, target, context);
                return Object.freeze({
                    applied: false,
                    reasonCode: 'PDF_FOCUS_CONTEXT_CHANGED',
                    description,
                    response
                });
            }
            setPending(false, target, context);
            const description = describePdfSemanticFocusResult(response);
            announce(description, response, target, context);
            return Object.freeze({ applied: true, description, response });
        }
        function invalidate() {
            sequence += 1;
            setPending(false, null, null);
        }
        return Object.freeze({ run, invalidate });
    }

    function semanticArticleStructureEventSignature(message, senderTabId) {
        const coverage = message?.coverage;
        const counts = [coverage?.sectionCount, coverage?.paragraphCount, coverage?.pageCount];
        const tabId = Number(senderTabId);
        if (message?.type !== 'ARTICLE_STRUCTURE_CHANGED' ||
            !Number.isSafeInteger(tabId) || tabId < 0 ||
            typeof message.documentId !== 'string' || !message.documentId ||
            typeof message.documentHash !== 'string' || !message.documentHash ||
            !Number.isSafeInteger(message.documentGeneration) ||
            message.documentGeneration < 1 ||
            !Number.isSafeInteger(message.revision) || message.revision < 1 ||
            typeof message.semanticCacheKey !== 'string' || !message.semanticCacheKey ||
            typeof message.semanticProvenanceKey !== 'string' ||
            !message.semanticProvenanceKey ||
            counts.some(value => !Number.isSafeInteger(value) || value < 0)) return '';
        return JSON.stringify([
            tabId,
            message.documentId,
            message.documentHash,
            message.documentGeneration,
            message.revision,
            message.semanticCacheKey,
            message.semanticProvenanceKey,
            ...counts
        ]);
    }

    function createArticleStructureRefreshCoordinator(options = {}) {
        const schedule = typeof options.schedule === 'function'
            ? options.schedule : (callback, delay) => setTimeout(callback, delay);
        const cancelSchedule = typeof options.cancelSchedule === 'function'
            ? options.cancelSchedule : token => clearTimeout(token);
        const refresh = typeof options.refresh === 'function'
            ? options.refresh : async () => null;
        const delay = Number.isFinite(options.delay)
            ? Math.max(0, Number(options.delay)) : 90;
        let timer = null;
        let pending = null;
        let running = null;
        let activeSignature = '';
        let activeDuplicateSignal = false;
        let lastCompletedSignature = '';
        let generation = 0;

        function scheduleTrailing() {
            if (timer !== null) cancelSchedule(timer);
            timer = schedule(() => {
                timer = null;
                return flush();
            }, delay);
        }

        async function flush() {
            if (running || !pending) return running;
            const entry = pending;
            pending = null;
            if (entry.signature === lastCompletedSignature) return null;
            activeSignature = entry.signature;
            activeDuplicateSignal = false;
            const runGeneration = generation;
            let succeeded = false;
            running = Promise.resolve()
                .then(() => refresh(entry.message, entry.context))
                .then(result => {
                    succeeded = result !== null && result !== false;
                    if (runGeneration === generation && succeeded) {
                        lastCompletedSignature = entry.signature;
                    }
                    return result;
                })
                .catch(() => null)
                .finally(() => {
                    if (runGeneration !== generation) return;
                    const boundedRetry = !succeeded && activeDuplicateSignal &&
                        Number(entry.retryCount || 0) < 1 && !pending
                        ? { ...entry, retryCount: 1 } : null;
                    activeSignature = '';
                    activeDuplicateSignal = false;
                    running = null;
                    if (boundedRetry) pending = boundedRetry;
                    if (pending) scheduleTrailing();
                });
            return running;
        }

        function enqueue(message, senderTabId, context) {
            const signature = semanticArticleStructureEventSignature(message, senderTabId);
            if (!signature) {
                let result;
                try {
                    result = refresh(message, context);
                } catch (_) {
                    result = null;
                }
                void Promise.resolve(result).catch(() => null);
                return Object.freeze({ kind: 'legacy', queued: false });
            }
            if (signature === activeSignature) {
                activeDuplicateSignal = true;
                return Object.freeze({ kind: 'semantic', queued: false, duplicate: true });
            }
            if (signature === lastCompletedSignature || signature === pending?.signature) {
                return Object.freeze({ kind: 'semantic', queued: false, duplicate: true });
            }
            pending = { signature, message, context, retryCount: 0 };
            if (!running) scheduleTrailing();
            return Object.freeze({ kind: 'semantic', queued: true, duplicate: false });
        }

        function invalidate() {
            generation += 1;
            if (timer !== null) cancelSchedule(timer);
            timer = null;
            pending = null;
            running = null;
            activeSignature = '';
            activeDuplicateSignal = false;
            lastCompletedSignature = '';
        }

        return Object.freeze({ enqueue, flush, invalidate });
    }

    function getCategoryEntry(entries, categoryId) {
        const found = (Array.isArray(entries) ? entries : [])
            .find(([entryId]) => entryId === categoryId);
        return found || null;
    }

    function getCurrentViewCategoryEntries({
        entries,
        preparedState,
        configuredCategoryIds = []
    }) {
        void preparedState;
        const categoryIds = configuredCategoryIds;
        return [...new Set(categoryIds)]
            .map(categoryId => getCategoryEntry(entries, categoryId))
            .filter(Boolean);
    }

    function getMoreCategoryGroups({
        readingViews = {},
        activeCategoryIds = [],
        entries,
        searchTerm = ''
    }) {
        const active = new Set(activeCategoryIds);
        const query = String(searchTerm || '').trim().toLocaleLowerCase();
        return Object.entries(readingViews).map(([viewId, view]) => {
            const groupedEntries = [...new Set(view?.categoryIds || [])]
                .filter(categoryId => !active.has(categoryId))
                .map(categoryId => getCategoryEntry(entries, categoryId))
                .filter(Boolean)
                .filter(([categoryId, category]) => {
                    if (!query) return true;
                    return `${categoryId} ${category?.name || ''}`
                        .toLocaleLowerCase()
                        .includes(query);
                });
            return {
                viewId,
                name: view?.name || viewId,
                entries: groupedEntries
            };
        }).filter(group => group.entries.length > 0);
    }

    function createAsyncIntentQueue({ onPendingChange } = {}) {
        let tail = Promise.resolve();
        let latestIntent = 0;
        let latestCompletion = Promise.resolve();
        let pending = false;
        let pendingListener = onPendingChange;

        function publishPending(nextPending, intent) {
            if (pending === nextPending) return;
            pending = nextPending;
            if (pendingListener) pendingListener(nextPending, intent);
        }

        async function drainLatest() {
            const expectedIntent = latestIntent;
            const expectedCompletion = latestCompletion;
            try {
                await expectedCompletion;
            } catch {
                // A failed mutation is settled too; its rollback owns the UI state.
            }
            if (latestIntent !== expectedIntent || pending) {
                return drainLatest();
            }
        }

        return Object.freeze({
            beginIntent() {
                latestIntent += 1;
                return latestIntent;
            },
            currentIntent() {
                return latestIntent;
            },
            isCurrent(intent) {
                return intent === latestIntent;
            },
            isPending() {
                return pending;
            },
            setOnPendingChange(listener) {
                pendingListener = listener;
            },
            drainLatest,
            enqueue(intent, operation) {
                if (intent === latestIntent) publishPending(true, intent);
                const run = tail.then(() => operation({
                    intent,
                    isCurrent: () => intent === latestIntent
                }));
                const completion = run.finally(() => {
                    if (intent === latestIntent) publishPending(false, intent);
                });
                tail = completion.catch(() => undefined);
                if (intent === latestIntent) latestCompletion = completion;
                return completion;
            }
        });
    }

    function runSavedMutation({
        coordinator,
        intent,
        save,
        onSaved,
        refresh,
        onSaveFailed,
        onRefreshFailed
    }) {
        return coordinator.enqueue(intent, async ({ isCurrent }) => {
            let saved;
            try {
                saved = await save();
            } catch (error) {
                if (isCurrent() && onSaveFailed) await onSaveFailed(error);
                return { status: 'save_failed', error };
            }
            if (onSaved) await onSaved(saved, { isCurrent });
            if (!isCurrent()) return { status: 'superseded', saved };
            if (!refresh) return { status: 'saved', saved };
            try {
                const refreshed = await refresh(saved, { isCurrent });
                return isCurrent()
                    ? { status: 'refreshed', saved, refreshed }
                    : { status: 'superseded', saved };
            } catch (error) {
                if (isCurrent() && onRefreshFailed) await onRefreshFailed(error);
                return isCurrent()
                    ? { status: 'refresh_failed', saved, error }
                    : { status: 'superseded', saved };
            }
        });
    }

    function runFigurePanelHeaderFieldsMutation(options) {
        const {
            isPending,
            previous,
            next,
            persist,
            normalizeSaved,
            setState,
            setPending,
            render,
            onSaveFailed,
            onRenderFailed
        } = options;
        if (isPending()) return Promise.resolve({ status: 'pending' });
        const reportRenderFailure = (error, phase) => {
            try { onRenderFailed?.(error, phase); } catch (_) { /* Best-effort UI report. */ }
        };
        const renderSafely = (value, phase) => {
            try {
                render(value, { phase });
                return null;
            } catch (error) {
                reportRenderFailure(error, phase);
                return error;
            }
        };
        const sameState = (left, right) =>
            JSON.stringify(left || {}) === JSON.stringify(right || {});

        setState(next);
        setPending(true);
        const optimisticRenderError = renderSafely(next, 'optimistic');
        return Promise.resolve().then(() => persist(next)).then(
            saved => {
                let reconciled = next;
                try {
                    reconciled = normalizeSaved(saved, next);
                    setState(reconciled);
                } catch (error) {
                    try { setState(next); } catch (_) { /* Retain persisted optimistic state. */ }
                    setPending(false);
                    reportRenderFailure(error, 'reconcile');
                    return {
                        status: 'saved_reconcile_failed', saved, state: next, error
                    };
                }
                setPending(false);
                if (sameState(reconciled, next)) {
                    return {
                        status: optimisticRenderError ? 'saved_render_failed' : 'saved',
                        saved,
                        state: reconciled,
                        error: optimisticRenderError || undefined
                    };
                }
                const renderError = renderSafely(reconciled, 'reconciled');
                return {
                    status: renderError ? 'saved_render_failed' : 'reconciled',
                    saved,
                    state: reconciled,
                    error: renderError || undefined
                };
            },
            error => {
                setState(previous);
                setPending(false);
                const renderError = renderSafely(previous, 'rollback');
                try { onSaveFailed?.(error); } catch (_) { /* Best-effort UI report. */ }
                return {
                    status: 'save_failed', error, state: previous,
                    renderError: renderError || undefined
                };
            }
        );
    }

    function shouldApplyPreparedResult({
        isCurrent,
        expectedDocumentHash,
        expectedViewId,
        prepared
    }) {
        return Boolean(isCurrent) && Boolean(prepared) &&
            (!expectedDocumentHash || prepared.documentHash === expectedDocumentHash) &&
            prepared.readingViewId === expectedViewId;
    }

    function getAvailableCategoryEntries(
        availableCategories, engine, { includeUnsupported = false } = {}
    ) {
        return (Array.isArray(availableCategories) ? availableCategories : [])
            .filter(category => category?.categoryId && category.retired !== true)
            .filter(category => {
                const engines = Array.isArray(category.enabledEngines)
                    ? category.enabledEngines : ['llm', 'regex'];
                return engines.length > 0 &&
                    (includeUnsupported || engines.includes(engine));
            })
            .map(category => [category.categoryId, { ...category }]);
    }

    function escapeRegexPhrase(value) {
        return String(value || '')
            .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
            .replace(/\\\.\\\*/g, '.*?');
    }

    function translateUnifiedRegexCategories(details) {
        const translated = {};
        (Array.isArray(details) ? details : []).forEach(detail => {
            const category = detail?.category || detail;
            const categoryId = String(category?.categoryId || '');
            if (!categoryId || category.retired === true) return;
            const regex = category.regex || {};
            const literal = value => {
                const escaped = escapeRegexPhrase(value);
                if (!regex.wholeWord || !escaped) return escaped;
                const left = /^[\u3400-\u9fff]/u.test(value) ? '' : '\\b';
                const right = /[\u3400-\u9fff]$/u.test(value) ? '' : '\\b';
                return left + '(?:' + escaped + ')' + right;
            };
            const phrases = (regex.phrases || []).map(literal).filter(Boolean);
            const expressions = (Array.isArray(regex.expressions) ? regex.expressions : [])
                .map(value => String(value || '').trim())
                .filter(Boolean)
                .map(expression => `(?:${expression})`);
            const excludePatterns = [...(regex.excludePhrases || []).map(literal), ...(regex.excludeExpressions || [])].filter(Boolean);
            const parts = [...phrases, ...expressions];
            if (!parts.length) return;
            translated[categoryId] = {
                name: String(category.name || categoryId),
                color: String(category.color || '#0B4778'),
                patterns: [`(?:${parts.join('|')})`],
                excludePatterns,
                ...(regex.caseSensitive ? {caseSensitive:true} : {}),
                isRegex: true,
                isBuiltIn: category.builtIn !== false
            };
        });
        return translated;
    }

    function shouldApplyRegexSnapshot({
        requestId,
        currentRequestId,
        tabId,
        currentTabId,
        documentId,
        currentDocumentId,
        revision,
        currentRevision,
        selectedIds,
        currentSelectedIds
    }) {
        return requestId === currentRequestId && tabId === currentTabId &&
            String(documentId || '') === String(currentDocumentId || '') &&
            Number(revision || 0) === Number(currentRevision || 0) &&
            JSON.stringify([...(selectedIds || [])].sort()) ===
                JSON.stringify([...(currentSelectedIds || [])].sort());
    }

    async function resolveRegexDetailsAtomically({
        categoryIds,
        fetchDetail,
        refreshState,
        validate
    }) {
        const details = await Promise.all(
            [...(categoryIds || [])].map(categoryId => fetchDetail(categoryId))
        );
        const state = await refreshState();
        if (!await validate(state)) {
            const error = new Error('分类规则或当前论文已变化，请重新应用');
            error.code = 'STALE_POPUP_STATE';
            throw error;
        }
        return { details, state };
    }

    async function runManualClear({ documentId, clearDocument, unwrap }) {
        const cleared = await clearDocument({ documentId });
        if (cleared?.record?.documentId !== documentId ||
            (cleared?.record?.annotations || []).length !== 0) {
            throw new Error('手动标注数据未完成清除');
        }
        const completionType = 'ANNOTATION_CLEAR_DOCUMENT';
        const unwrapped = await unwrap({
            documentId,
            completed: true,
            completionType
        });
        if (!unwrapped?.success) {
            const error = new Error(unwrapped?.error || '页面标记清除失败');
            error.backgroundCleared = true;
            error.record = cleared.record;
            throw error;
        }
        return { record: cleared.record, completionType };
    }

    function createInFlightActionGuard() {
        let pending = null;
        const release = () => { pending = null; };
        return Object.freeze({
            isPending: () => Boolean(pending),
            run(operation) {
                if (pending) return pending;
                pending = Promise.resolve().then(operation);
                pending.then(release, release);
                return pending;
            }
        });
    }

    function createLatestStateRefresher({ load, apply }) {
        let latestRequest = 0;
        return Object.freeze({
            async refresh() {
                const requestId = ++latestRequest;
                const state = await load();
                if (requestId !== latestRequest) return { status: 'stale', state };
                apply(state);
                return { status: 'applied', state };
            }
        });
    }

    function getPublicRouteSummaryRows(settings) {
        const profiles = settings?.profiles || {};
        const global = profiles[settings?.globalProfileId];
        const profileLabel = profile => {
            if (!profile || typeof profile !== 'object') return '未配置';
            const name = String(profile.name || '').trim() || '未命名配置';
            const model = String(profile.config?.model || '').trim() || '未填写模型';
            return `${name} · ${model}`;
        };
        const routeLabel = taskType => {
            const route = settings?.taskRoutes?.[taskType];
            const profile = route?.mode === 'profile' ? profiles[route.profileId] : global;
            return profileLabel(profile);
        };
        return [
            ['全局', profileLabel(global)],
            ['高亮', routeLabel('highlight')],
            ['摘要', routeLabel('summary')],
            ['解图', routeLabel('figure')],
            ['多图', routeLabel('crossFigure')]
        ];
    }

    function createLiteratureNotePaperMetaProjection(value = {}) {
        const meta = value?.meta && typeof value.meta === 'object'
            ? value.meta : (value && typeof value === 'object' ? value : {});
        const logic = meta.researchLogic && typeof meta.researchLogic === 'object'
            ? meta.researchLogic : {};
        const safeText = (raw, maximum = 2400) => String(raw || '')
            .normalize('NFC')
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
            .trim().slice(0, maximum);
        const asItems = raw => Array.isArray(raw) ? raw.slice(0, 64) : [];
        const itemText = item => safeText(
            item && typeof item === 'object'
                ? item.text || item.value || item.statement : item,
            1200
        );
        const sourceLabel = raw => {
            const source = raw && typeof raw === 'object' ? raw : {};
            const parts = [];
            const sectionPath = asItems(source.sectionPath)
                .map(item => safeText(item, 180)).filter(Boolean);
            if (sectionPath.length) parts.push(sectionPath.join(' > '));
            const identity = safeText(
                source.paragraphId || source.sourceIdentity || source.sourceKey, 240
            );
            if (identity && !parts.includes(identity)) parts.push(identity);
            const citations = asItems(source.citationRefs)
                .map(item => safeText(item, 80)).filter(Boolean);
            if (citations.length) parts.push(citations.join('、'));
            return parts.join(' · ');
        };
        const evidenceAtoms = asItems(logic.atomicEvidence);
        const evidenceIndex = new Map(evidenceAtoms.map(atom => [
            safeText(atom?.evidenceId, 80), atom
        ]).filter(([id]) => id));
        const unique = values => [...new Set(values.filter(Boolean))];
        const sourceLabels = (evidenceIds, directRefs = []) => {
            const labels = asItems(directRefs).map(sourceLabel);
            const ids = asItems(evidenceIds).map(id => safeText(id, 80)).filter(Boolean);
            ids.forEach(id => {
                const atom = evidenceIndex.get(id);
                labels.push(...asItems(atom?.sourceRefs).map(sourceLabel));
            });
            const grounded = unique(labels);
            return grounded.length ? grounded : unique(ids);
        };
        const tag = (label, values) => {
            const normalized = unique(asItems(values).map(item => safeText(item, 360)));
            return normalized.length ? ` [${label}：${normalized.join('；')}]` : '';
        };
        const bullet = (text, tags = '') => text ? `- ${text}${tags}` : '';
        const backgroundTypes = new Set([
            'background', 'known_mechanism', 'prior_evidence', 'knowledge_gap',
            'rationale', 'author_aim'
        ]);
        let backgroundRows = evidenceAtoms.filter(atom =>
            backgroundTypes.has(safeText(atom?.type, 80).toLowerCase()) &&
            itemText(atom)
        ).map(atom => bullet(
            itemText(atom),
            tag('正文证据来源', sourceLabels([atom.evidenceId], atom.sourceRefs))
        ));
        if (!backgroundRows.length) {
            backgroundRows = asItems(meta.backgroundItems)
                .map(item => bullet(itemText(item))).filter(Boolean);
        }

        const formatQuestion = (raw, fallbackId) => {
            const question = raw && typeof raw === 'object' ? raw : {};
            const text = itemText(question);
            if (!text) return '';
            const questionId = safeText(question.questionId, 40) || fallbackId;
            const rows = [bullet(
                `${questionId}：${text}`,
                tag('正文证据来源', sourceLabels(question.evidenceIds))
            )];
            const details = [
                ['来自', asItems(question.generatedFrom)
                    .map(item => safeText(item, 80)).filter(Boolean).join('、')],
                ['假设', safeText(question.hypothesis, 1200)],
                ['如何检验', safeText(question.test, 1200)],
                ['得到什么', safeText(question.result, 1200)],
                ['允许得出的结论', safeText(question.warrantedConclusion, 1200)],
                ['局限', safeText(question.remainingGap, 1200)]
            ];
            details.filter(([, detail]) => detail).forEach(([label, detail]) => {
                rows.push(`  - ${label}：${detail}`);
            });
            return rows.join('\n');
        };
        const questions = [];
        const coreQuestion = logic.questionTrace?.coreQuestion;
        if (coreQuestion) questions.push(formatQuestion(coreQuestion, 'Q0'));
        asItems(logic.progression).slice(0, 4).forEach((question, index) => {
            questions.push(formatQuestion(question, `Q${index + 1}`));
        });
        if (!questions.filter(Boolean).length) {
            asItems(meta.scientificQuestions).forEach((question, index) => {
                questions.push(formatQuestion(question, index === 0 ? 'Q0' : `Q${index}`));
            });
        }

        const formatPoints = (detailItems, legacyItems) => {
            const detailed = asItems(detailItems).map(point => {
                const text = itemText(point);
                if (!text) return '';
                const sources = sourceLabels(point?.evidenceIds);
                const scope = safeText(point?.scope, 1200);
                const confidence = safeText(point?.confidence, 80);
                return bullet(text,
                    tag('正文证据来源', sources) +
                    tag('局限', scope ? [scope] : []) +
                    tag('置信度', confidence ? [confidence] : [])
                );
            }).filter(Boolean);
            return detailed.length ? detailed : asItems(legacyItems)
                .map(item => bullet(itemText(item))).filter(Boolean);
        };
        const details = meta.paperMetaDetails && typeof meta.paperMetaDetails === 'object'
            ? meta.paperMetaDetails : {};
        const researchBackground = backgroundRows.filter(Boolean).join('\n').slice(0, 12000);
        const scientificQuestions = questions.filter(Boolean).join('\n').slice(0, 12000);
        const innovations = formatPoints(
            details.innovationPoints, meta.innovationPoints
        ).join('\n').slice(0, 12000);
        const limitations = formatPoints(
            details.limitationPoints, meta.limitationPoints
        ).join('\n').slice(0, 12000);
        return Object.freeze({
            research_background: researchBackground,
            scientific_questions: scientificQuestions,
            innovations,
            limitations,
            research_logic: [
                researchBackground ? `研究背景\n${researchBackground}` : '',
                scientificQuestions
                    ? `科学问题与逻辑子问题\n${scientificQuestions}` : ''
            ].filter(Boolean).join('\n\n').slice(0, 12000)
        });
    }

    function applyLiteratureNotePaperMetaProjection({
        templates = [],
        state,
        projection = {},
        initialFieldRevisions = new Map(),
        currentFieldRevisions = new Map()
    }) {
        if (!state || typeof state !== 'object') return { changedFields: [] };
        state.valuesByTemplate ||= {};
        state.fieldStatusByTemplate ||= {};
        const valueForField = field => {
            const id = String(field?.id || '').toLowerCase();
            const label = String(field?.label || '').normalize('NFKC').toLowerCase();
            const identity = `${id} ${label}`;
            if (id === 'research_logic' || /研究逻辑/u.test(label)) {
                return projection.research_logic;
            }
            if (['research_background', 'background'].includes(id) ||
                /研究背景/u.test(label)) return projection.research_background;
            if (['scientific_questions', 'research_questions', 'key_questions'].includes(id) ||
                /(?:科学|研究|关键).*问题/u.test(label)) {
                return projection.scientific_questions;
            }
            if (['innovations', 'innovation', 'novelty'].includes(id) ||
                /创新|新颖|特殊性/u.test(identity)) return projection.innovations;
            if (['limitations', 'limitation'].includes(id) ||
                /局限|适用边界/u.test(identity)) return projection.limitations;
            return '';
        };
        const changedFields = [];
        (Array.isArray(templates) ? templates : []).forEach(template => {
            const templateId = String(template?.id || '');
            if (!templateId) return;
            const fields = Array.isArray(template?.fields) ? template.fields : [];
            fields.forEach(field => {
                const fieldId = String(field?.id || '');
                if (!fieldId) return;
                const generated = String(valueForField(field) || '').slice(0, 12000);
                if (!generated) return;
                const dirtyKey = `${templateId}\u0000${fieldId}`;
                const wasEditedInFlight = Number(
                    currentFieldRevisions.get(dirtyKey) || 0
                ) !== Number(initialFieldRevisions.get(dirtyKey) || 0);
                const current = String(
                    state.valuesByTemplate?.[templateId]?.[fieldId] || ''
                );
                if (current || wasEditedInFlight) return;
                state.valuesByTemplate[templateId] ||= {};
                state.valuesByTemplate[templateId][fieldId] = generated;
                state.fieldStatusByTemplate[templateId] ||= {};
                state.fieldStatusByTemplate[templateId][fieldId] = 'supported';
                changedFields.push({ templateId, fieldId });
            });
        });
        return { changedFields };
    }

    function markLiteratureNoteFieldUpdated(state, templateId, fieldId, mutationAt = 0) {
        state.fieldUpdatedAtByTemplate ||= {};
        const hasAnyExplicitFieldRevision = Object.values(
            state.fieldUpdatedAtByTemplate
        ).some(fields => Object.keys(fields || {}).length > 0);
        const previousDocumentUpdatedAt = Number(state.updatedAt) || 0;
        if (!hasAnyExplicitFieldRevision && previousDocumentUpdatedAt > 0) {
            const templateIds = new Set([
                ...Object.keys(state.valuesByTemplate || {}),
                ...Object.keys(state.fieldStatusByTemplate || {}),
                ...Object.keys(state.fieldEvidenceByTemplate || {})
            ]);
            templateIds.forEach(existingTemplateId => {
                const fieldIds = new Set([
                    ...Object.keys(state.valuesByTemplate?.[existingTemplateId] || {}),
                    ...Object.keys(state.fieldStatusByTemplate?.[existingTemplateId] || {}),
                    ...Object.keys(state.fieldEvidenceByTemplate?.[existingTemplateId] || {})
                ]);
                if (!fieldIds.size) return;
                state.fieldUpdatedAtByTemplate[existingTemplateId] ||= {};
                fieldIds.forEach(existingFieldId => {
                    state.fieldUpdatedAtByTemplate[existingTemplateId][existingFieldId] =
                        previousDocumentUpdatedAt;
                });
            });
        }
        const fields = state.fieldUpdatedAtByTemplate[templateId] ||= {};
        const requested = Number(mutationAt);
        const clock = Number.isSafeInteger(requested) && requested > 0
            ? requested : Date.now();
        const previous = Number(fields[fieldId]) || 0;
        const next = Math.max(clock, previous + 1, previousDocumentUpdatedAt + 1);
        fields[fieldId] = next;
        state.updatedAt = next;
        return next;
    }

    function applyLiteratureNoteAutofillResult({
        template, evidenceTemplate = template,
        state,
        initialValues = {},
        initialFieldRevisions = new Map(),
        currentFieldRevisions = new Map(),
        replaceFieldIds = [],
        mutationAt = 0,
        result = {}
    }) {
        const templateId = String(template?.id || '');
        const replaceFields = new Set(
            (Array.isArray(replaceFieldIds) ? replaceFieldIds : [])
                .map(fieldId => String(fieldId || '')).filter(Boolean)
        );
        state.valuesByTemplate ||= {};
        state.fieldStatusByTemplate ||= {};
        state.fieldEvidenceByTemplate ||= {};
        const currentValues = state.valuesByTemplate[templateId] ||= {};
        const currentStatuses = state.fieldStatusByTemplate[templateId] ||= {};
        const currentEvidence = state.fieldEvidenceByTemplate[templateId] ||= {};
        const hasEvidenceTable = result.fieldEvidence &&
            typeof result.fieldEvidence === 'object' &&
            !Array.isArray(result.fieldEvidence);
        const normalizeEvidence = value => {
            if (typeof SciLLM === 'undefined' ||
                typeof SciLLM.normalizeLiteratureNoteEvidenceRecord !== 'function') {
                return null;
            }
            return SciLLM.normalizeLiteratureNoteEvidenceRecord(value);
        };
        const counts = { filled: 0, missing: 0, preserved: 0, invalid: 0 };
        const changedFields = [];
        const preservedFields = [];
        const sourceWarnings = [];
        const pendingFields = new Set(Array.isArray(result.pendingFieldIds) ? result.pendingFieldIds : []);

        (Array.isArray(template?.fields) ? template.fields : []).forEach(field => {
            const fieldId = String(field?.id || '');
            if (!fieldId) return;
            if (pendingFields.has(fieldId)) return;
            const dirtyKey = `${templateId}\u0000${fieldId}`;
            const before = String(initialValues[fieldId] || '');
            const current = String(currentValues[fieldId] || '');
            const wasEditedInFlight = Number(currentFieldRevisions.get(dirtyKey) || 0) !==
                Number(initialFieldRevisions.get(dirtyKey) || 0);
            const replaceExisting = replaceFields.has(fieldId);
            const fieldStatus = result.fieldStatus?.[fieldId];
            if ((!replaceExisting && before) || current !== before || wasEditedInFlight ||
                (replaceExisting && before && fieldStatus === 'missing')) {
                counts.preserved += 1;
                preservedFields.push(fieldId);
                return;
            }
            const evidence = hasEvidenceTable
                ? normalizeEvidence(result.fieldEvidence[fieldId]) : null;
            if (hasEvidenceTable && !evidence) {
                counts.invalid += 1;
                return;
            }
            const generated = String(result.values?.[fieldId] || '').trim().slice(0, 12000);
            const sources = result.sources?.[fieldId];
            if (fieldStatus === 'missing' && !generated &&
                Array.isArray(sources) && sources.length === 0) {
                delete currentValues[fieldId];
                currentStatuses[fieldId] = 'missing';
                if (evidence) currentEvidence[fieldId] = evidence;
                else delete currentEvidence[fieldId];
                markLiteratureNoteFieldUpdated(
                    state, templateId, fieldId, mutationAt
                );
                counts.missing += 1;
                changedFields.push(fieldId);
                return;
            }
            if (fieldStatus === 'supported' && generated &&
                Array.isArray(sources) && sources.length > 0) {
                const htmlSources = !hasEvidenceTable && typeof SciLLM !== 'undefined' &&
                    typeof SciLLM.prepareLiteratureNoteHtmlSources === 'function'
                    ? SciLLM.prepareLiteratureNoteHtmlSources({
                        value: generated, sourceIds: sources,
                        template: evidenceTemplate, noteEvidencePolicy: result.noteEvidencePolicy,
                        receipt: result.evidenceReceipt, documentHash: result.documentHash
                    }) : null;
                currentValues[fieldId] = htmlSources?.value ?? generated;
                if (htmlSources?.warning) sourceWarnings.push({ fieldId, warning: htmlSources.warning });
                currentStatuses[fieldId] = 'supported';
                if (evidence) currentEvidence[fieldId] = evidence;
                else delete currentEvidence[fieldId];
                markLiteratureNoteFieldUpdated(
                    state, templateId, fieldId, mutationAt
                );
                counts.filled += 1;
                changedFields.push(fieldId);
                return;
            }
            counts.invalid += 1;
        });
        if (!Object.keys(currentStatuses).length) {
            delete state.fieldStatusByTemplate[templateId];
        }
        if (!Object.keys(currentEvidence).length) {
            delete state.fieldEvidenceByTemplate[templateId];
        }
        const review = typeof SciLLM !== 'undefined'
            ? SciLLM.normalizeLiteratureNoteReviewRecord?.({
                version: result.findingsReview?.version,
                status: result.findingsReview?.status,
                failedStage: result.findingsReview?.stages?.failedStage
            }) : null;
        const reviewFieldIds = new Set(changedFields);
        if (review && Array.isArray(result.findingsReview?.fieldIds)) {
            for (const fieldId of preservedFields) {
                if (result.findingsReview.fieldIds.includes(fieldId) &&
                    currentStatuses[fieldId] === result.fieldStatus?.[fieldId] &&
                    String(currentValues[fieldId] || '') === String(result.values?.[fieldId] || '').trim()) {
                    reviewFieldIds.add(fieldId);
                }
            }
        }
        for (const fieldId of reviewFieldIds) {
            const beforeReview = JSON.stringify(state.fieldReviewByTemplate?.[templateId]?.[fieldId] || null);
            if (state.fieldReviewByTemplate?.[templateId]) {
                delete state.fieldReviewByTemplate[templateId][fieldId];
            }
            if (review && Array.isArray(result.findingsReview?.fieldIds) &&
                result.findingsReview.fieldIds.includes(fieldId)) {
                state.fieldReviewByTemplate ||= {};
                state.fieldReviewByTemplate[templateId] ||= {};
                state.fieldReviewByTemplate[templateId][fieldId] = { ...review };
            }
            if (!changedFields.includes(fieldId) && beforeReview !==
                JSON.stringify(state.fieldReviewByTemplate?.[templateId]?.[fieldId] || null)) {
                markLiteratureNoteFieldUpdated(state, templateId, fieldId, mutationAt);
                changedFields.push(fieldId);
            }
        }
        state.schemaVersion = Math.max(3, Number(state.schemaVersion) || 0);
        return { counts, changedFields, preservedFields, sourceWarnings };
    }

    function literatureNoteTemplateSignaturePayload(template = {}) {
        return {
            id: String(template?.id || ''),
            name: String(template?.name || ''),
            studyFamily: String(template?.studyFamily || ''),
            fields: (Array.isArray(template?.fields) ? template.fields : []).map(field => ({
                id: String(field?.id || ''),
                label: String(field?.label || ''),
                prompt: String(field?.prompt || ''),
                placeholder: String(field?.placeholder || ''),
                multiline: field?.multiline !== false,
                required: field?.required === true
            }))
        };
    }

    function validateLiteratureNoteGenerationReceipt({
        result, template, stableHash, requestedFieldIds
    } = {}) {
        if (typeof stableHash !== 'function') return false;
        let expected = '';
        try {
            expected = String(stableHash(
                literatureNoteTemplateSignaturePayload(template)
            ) || '');
        } catch (_) {
            return false;
        }
        if (requestedFieldIds !== undefined) {
            if (!Array.isArray(requestedFieldIds) || !requestedFieldIds.length ||
                requestedFieldIds.some(id => !template?.fields?.some(field => field.id === id))) return false;
            const requested = new Set(requestedFieldIds);
            if (requested.size !== requestedFieldIds.length ||
                JSON.stringify(result?.requestedFieldIds) !== JSON.stringify(requestedFieldIds) ||
                JSON.stringify(result?.operationReceipt?.requestedFieldIds) !== JSON.stringify(requestedFieldIds) ||
                ['values', 'fieldStatus', 'sources'].some(key =>
                    Object.keys(result?.[key] || {}).some(id => !requested.has(id))) ||
                ['pendingFieldIds', 'completedFieldIds'].some(key => result?.[key] !== undefined &&
                    (!Array.isArray(result[key]) || result[key].some(id => !requested.has(id))))) return false;
        }
        return Boolean(expected) &&
            String(result?.operationReceipt?.cacheIdentity?.templateSignature || '') === expected &&
            String(result?.evidenceReceipt?.templateSignature || '') === expected;
    }

    function applyLiteratureNoteManualInput({
        state, templateId, fieldId, value, mutationAt = 0
    }) {
        const safeTemplateId = String(templateId || '');
        const safeFieldId = String(fieldId || '');
        state.valuesByTemplate ||= {};
        const values = state.valuesByTemplate[safeTemplateId] ||= {};
        const previousValue = String(values[safeFieldId] || '');
        const nextValue = String(value || '').slice(0, 12000);
        const format = typeof SciLLM !== 'undefined' ? SciLLM : {};
        const previousSemantic = format.literatureNoteSemanticSignature?.(previousValue);
        const nextSemantic = format.literatureNoteSemanticSignature?.(nextValue);
        const preservedEvidence = previousValue === nextValue ||
            (previousSemantic?.ok === true && nextSemantic?.ok === true &&
            previousSemantic.signature === nextSemantic.signature);
        values[safeFieldId] = nextValue;
        const statuses = state.fieldStatusByTemplate?.[safeTemplateId];
        if (statuses && !preservedEvidence) {
            delete statuses[safeFieldId];
            if (!Object.keys(statuses).length) {
                delete state.fieldStatusByTemplate[safeTemplateId];
            }
        }
        const evidence = state.fieldEvidenceByTemplate?.[safeTemplateId];
        if (!preservedEvidence && state.fieldReviewByTemplate?.[safeTemplateId]) {
            delete state.fieldReviewByTemplate[safeTemplateId][safeFieldId];
        }
        if (evidence && !preservedEvidence) {
            delete evidence[safeFieldId];
            if (!Object.keys(evidence).length) {
                delete state.fieldEvidenceByTemplate[safeTemplateId];
            }
        }
        state.schemaVersion = Math.max(3, Number(state.schemaVersion) || 0);
        markLiteratureNoteFieldUpdated(
            state, safeTemplateId, safeFieldId, mutationAt
        );
        return { dirtyField: `${safeTemplateId}\u0000${safeFieldId}`, preservedEvidence };
    }

    function describeLiteratureNoteFieldEvidence(value) {
        const evidence = typeof SciLLM !== 'undefined' &&
            typeof SciLLM.normalizeLiteratureNoteEvidenceRecord === 'function'
            ? SciLLM.normalizeLiteratureNoteEvidenceRecord(value) : null;
        if (!evidence) return Object.freeze({
            kind: 'none', label: '', trusted: false, focusable: false
        });
        if (evidence.status === 'verified' && evidence.locators.length) {
            return Object.freeze({
                kind: 'verified',
                label: `正文来源 ${evidence.locators.length}`,
                trusted: true,
                focusable: true
            });
        }
        if (evidence.status === 'degraded' && evidence.precision === 'page-only' &&
            evidence.pageAnchor) {
            return Object.freeze({
                kind: 'page-only', label: '页级·待核验',
                trusted: false, focusable: true
            });
        }
        if (evidence.status === 'historical-unsaved') {
            return Object.freeze({
                kind: 'historical', label: '历史内容，来源未保存',
                trusted: false, focusable: false
            });
        }
        return Object.freeze({
            kind: String(evidence.status || 'none'),
            label: { stale: '来源已过期，待重新核验', ambiguous: '来源存在歧义，待核验',
                missing: '未找到正文来源', invalid: '来源记录无效，无法定位',
                degraded: '来源精度不足，待核验' }[evidence.status] || '来源待核验',
            trusted: false, focusable: false
        });
    }

    function createLiteratureNoteEvidenceFocusTarget(value, locatorIndex = 0) {
        const evidence = typeof SciLLM !== 'undefined' &&
            typeof SciLLM.normalizeLiteratureNoteEvidenceRecord === 'function'
            ? SciLLM.normalizeLiteratureNoteEvidenceRecord(value) : null;
        const description = describeLiteratureNoteFieldEvidence(evidence);
        if (!evidence || !description.focusable) return null;
        const documentRevision = Number(evidence.documentBinding?.revision) || 0;
        if (description.kind === 'verified') {
            const index = Number(locatorIndex);
            if (!Number.isInteger(index) || index < 0 || index >= evidence.locators.length) return null;
            const locator = { ...evidence.locators[index] };
            return {
                kind: 'article-chat-citation',
                evidence: {
                    ...locator,
                    locator,
                    quote: locator.expectedNormalizedQuote,
                    pageAnchor: evidence.pageAnchor ? { ...evidence.pageAnchor } : null,
                    status: evidence.status,
                    precision: evidence.precision,
                    degradedReasonCode: evidence.degradedReasonCode,
                    rebound: evidence.rebound === true
                },
                documentRevision
            };
        }
        const pageAnchor = { ...evidence.pageAnchor };
        return {
            kind: 'article-chat-citation',
            evidence: {
                paragraphId: pageAnchor.paragraphId,
                pageNumber: pageAnchor.pageNumber,
                pageAnchor,
                status: evidence.status,
                precision: evidence.precision,
                degradedReasonCode: evidence.degradedReasonCode,
                rebound: evidence.rebound === true
            },
            documentRevision
        };
    }

    function applyLiteratureNoteEvidenceElementState(element, value) {
        if (!element) return;
        const description = describeLiteratureNoteFieldEvidence(value);
        element.hidden = !description.label;
        element.textContent = description.label;
        element.disabled = !description.focusable;
        element.dataset.evidenceKind = description.kind;
        element.dataset.evidenceTrusted = String(description.trusted);
        element.dataset.evidenceFocusable = String(description.focusable);
        element.setAttribute('aria-label', description.label || '');
        element.className = `literature-note-field-source is-${description.kind}`;
        if (description.kind === 'verified' && element.dataset.literatureNoteEvidenceIndex !== undefined) {
            const index = Number(element.dataset.literatureNoteEvidenceIndex);
            const count = value.locators.length;
            if (!Number.isInteger(index) || index < 0 || index >= count) {
                element.disabled = true;
                element.textContent = '来源序号已变化，请重新打开笔记';
            } else if (count > 1) element.textContent = `正文来源 ${index + 1}/${count}`;
            element.setAttribute('aria-label', element.textContent);
        }
    }

    function createLiteratureNoteAutofillSummary(counts = {}, cacheHit = false, {
        fieldLabel = '', unchanged = false, preservedReason = ''
    } = {}) {
        const filled = Number(counts.filled) || 0;
        const missing = Number(counts.missing) || 0;
        const preserved = Number(counts.preserved) || 0;
        const invalid = Number(counts.invalid) || 0;
        if (fieldLabel) {
            const label = String(fieldLabel).slice(0, 120);
            let message = '未产生可替换的新内容，当前笔记已保留';
            let buttonLabel = '未更新内容';
            let success = false;
            if (preserved && preservedReason === 'edited') {
                message = `请求期间“${label}”已有手工修改，已保留当前内容`;
                buttonLabel = '保留手工修改';
            } else if (preserved && preservedReason === 'missing') {
                message = `本次返回的证据不足，已保留“${label}”的已有内容`;
                buttonLabel = '保留已有内容';
            } else if (invalid) {
                message = `本次返回无效，未替换“${label}”的当前内容`;
                buttonLabel = '返回无效';
            } else if (filled && unchanged) {
                message = `“${label}”重新生成后内容无变化，来源状态已保存`;
                buttonLabel = '内容无变化';
            } else if (filled) {
                message = `已更新“${label}”并保存`;
                buttonLabel = 'AI 已保存';
                success = true;
            } else if (missing) {
                message = `正文未提供“${label}”所需的可用证据`;
                buttonLabel = '证据不足';
            }
            return { success, tone: success ? 'success' : 'warning', buttonLabel,
                message: message + (cacheHit ? '（已复用本地结果）' : '') };
        }
        const parts = [
            `AI 已填写 ${filled} 个空白字段`,
            `${missing} 个字段正文未提供`,
            `保留 ${preserved} 个已有字段`
        ];
        if (invalid) parts.push(`${invalid} 个返回无效`);
        const cacheLabel = cacheHit ? '（已复用本地结果）' : '';
        return {
            success: filled > 0,
            tone: filled > 0 ? 'success' : 'warning',
            message: `${parts.join('；')}${cacheLabel}`
        };
    }

    function updateLiteratureNoteRenderedFields({
        fields,
        templateId,
        state,
        changedFields = [],
        translate = value => value,
        resize = () => {},
        syncValue = (input, value) => { input.value = value; resize(input); }
    }) {
        if (!fields || !changedFields.length) return;
        const inputs = [...fields.querySelectorAll('[data-literature-note-field]')];
        const values = state.valuesByTemplate?.[templateId] || {};
        const statuses = state.fieldStatusByTemplate?.[templateId] || {};
        const evidenceByField = state.fieldEvidenceByTemplate?.[templateId] || {};
        changedFields.forEach(fieldId => {
            const input = inputs.find(item =>
                item.dataset?.literatureNoteField === fieldId);
            if (!input) return;
            syncValue(input, String(values[fieldId] || ''));
            const status = statuses[fieldId];
            const statusText = input.closest('.literature-note-field')
                ?.querySelector('.literature-note-field-status');
            if (!statusText) return;
            statusText.className = `literature-note-field-status is-${status || 'idle'}`;
            statusText.textContent = status === 'missing'
                ? translate('正文未提供')
                : status === 'supported' ? translate('AI 生成已填写') : '';
            const source = input.closest('.literature-note-field')
                ?.querySelector('.literature-note-field-source');
            if (source?.dataset?.literatureNoteEvidenceField) {
                applyLiteratureNoteEvidenceElementState(source, evidenceByField[fieldId]);
            }
        });
    }

    function createContextRevisionGuard({ isCurrent = () => true } = {}) {
        let revision = 0;
        let activeMutations = 0;
        return Object.freeze({
            begin(context) {
                revision += 1;
                return Object.freeze({ revision, context });
            },
            invalidate() { revision += 1; },
            beginMutation(context) {
                revision += 1;
                activeMutations += 1;
                return Object.freeze({ revision, context, mutation: true });
            },
            endMutation(token) {
                if (!token?.mutation) return false;
                activeMutations = Math.max(0, activeMutations - 1);
                revision += 1;
                return true;
            },
            isCurrent(token) {
                return Boolean(token && token.revision === revision &&
                    activeMutations === 0 && isCurrent(token.context));
            }
        });
    }

    function literatureNoteUtf8Bytes(value) {
        const text = String(value || '');
        let bytes = 0;
        for (let index = 0; index < text.length; index += 1) {
            const code = text.charCodeAt(index);
            if (code < 0x80) bytes += 1;
            else if (code < 0x800) bytes += 2;
            else if (code >= 0xD800 && code <= 0xDBFF && index + 1 < text.length &&
                text.charCodeAt(index + 1) >= 0xDC00 &&
                text.charCodeAt(index + 1) <= 0xDFFF) {
                bytes += 4;
                index += 1;
            } else bytes += 3;
        }
        return bytes;
    }

    function createLiteratureNoteDeltaChunks(delta, {
        documentKey = 'x'.repeat(800), legacyKey = 'f'.repeat(128)
    } = {}) {
        const fields = Array.isArray(delta?.fields) ? delta.fields : [];
        const groups = new Map();
        fields.forEach(field => {
            const templateId = String(field?.templateId || '');
            if (!groups.has(templateId)) groups.set(templateId, []);
            groups.get(templateId).push(field);
        });
        const chunks = [];
        groups.forEach(templateFields => {
            for (let index = 0; index < templateFields.length; index += 40) {
                const chunk = Object.freeze({
                    templateId: String(delta?.templateId || '').slice(0, 80),
                    fields: templateFields.slice(index, index + 40)
                });
                const bytes = literatureNoteUtf8Bytes(JSON.stringify({
                    documentKey, legacyKey, delta: chunk
                }));
                if (bytes > 2 * 1024 * 1024) {
                    const error = new Error('文献笔记内容无效或过大');
                    error.code = 'LITERATURE_NOTE_DELTA_INVALID';
                    throw error;
                }
                chunks.push(chunk);
            }
        });
        return chunks;
    }

    function applyLiteratureNoteRetryOverlay({ resolvedState, retry, merge }) {
        const asMap = value => {
            try { return new Map(value || []); } catch (_) { return new Map(); }
        };
        const localPendingRevisions = asMap(retry?.localPendingRevisions);
        const workspacePendingRevisions = asMap(
            retry?.workspacePendingRevisions
        );
        const state = merge(
                resolvedState,
                retry?.state || {},
                new Set(localPendingRevisions.keys())
            );
        if (retry?.localPendingDelta?.templateSelection ||
            retry?.workspacePendingTemplateSelection) {
            // A workspace-only retry must not overlay its already-saved choice
            // onto a newer local selection made by another client.
            state.templateId = retry.localPendingTemplateSelection?.templateId ||
                resolvedState.templateId;
        }
        return Object.freeze({
            state,
            dirtyRevisions: new Map(workspacePendingRevisions),
            templateSelection: retry?.localPendingTemplateSelection ||
                retry?.workspacePendingTemplateSelection || null
        });
    }

    async function persistLiteratureNoteWorkspacePending({
        target,
        committedState,
        workspacePendingFieldKeys,
        readWorkspace,
        saveWorkspace,
        merge
    }) {
        const pending = new Set(workspacePendingFieldKeys || []);
        if (!target) {
            return {
                state: committedState,
                clearDirty: true,
                workspaceSaved: false,
                workspaceTargetFound: false,
                workspacePendingFieldKeys: pending
            };
        }
        let latestState = committedState;
        for (let attempt = 0; attempt < 2; attempt += 1) {
            let workspace;
            try {
                workspace = await readWorkspace(target);
            } catch (_) {
                return {
                    state: latestState, clearDirty: false,
                    workspaceSaved: false, workspaceTargetFound: true,
                    workspacePendingFieldKeys: pending
                };
            }
            if (!workspace?.target) {
                return {
                    state: latestState, clearDirty: false,
                    workspaceSaved: false, workspaceTargetFound: true,
                    workspacePendingFieldKeys: pending
                };
            }
            const workspaceState = merge(
                workspace.state, latestState, pending
            );
            let response;
            try {
                response = await saveWorkspace({ workspace, state: workspaceState });
            } catch (_) {
                response = null;
            }
            if (response?.success) {
                return {
                    state: workspaceState, clearDirty: true,
                    workspaceSaved: true, workspaceTargetFound: true,
                    workspacePendingFieldKeys: pending
                };
            }
            if (response?.error?.code !== 'ASSET_REVISION_CONFLICT') break;
        }
        return {
            state: latestState, clearDirty: false,
            workspaceSaved: false, workspaceTargetFound: true,
            workspacePendingFieldKeys: pending
        };
    }

    function scheduleContextSyncAfterDrain({
        drain,
        generation,
        currentGeneration,
        schedule
    }) {
        return Promise.resolve(drain).then(() => {
            if (currentGeneration() !== generation) return false;
            schedule();
            return true;
        });
    }

    function createLiteratureNotePersistenceCoordinator({
        clone = value => JSON.parse(JSON.stringify(value)),
        merge,
        contextKey = context => JSON.stringify(context || null),
        getState,
        setState,
        getDirtyRevisions,
        clearDirtyRevision,
        getTemplateSelection = null,
        clearTemplateSelection = () => {},
        acceptTemplateSelectionAck = () => {},
        isCurrent = () => true,
        maxPendingContexts = 64,
        maxPendingBytes = 16 * 1024 * 1024
    }) {
        let active = null;
        let pendingBytes = 0;
        let retryBytes = 0;
        let drainPromise = null;
        let resolveDrain = null;
        const pendingByContext = new Map();
        const retryByContext = new Map();
        const committedRevisionsByContext = new Map();
        const localTemplateRevisions = new Map();
        const workspaceTemplateRevisions = new Map();
        const templateControlsEnabled = typeof getTemplateSelection === 'function';
        const selectionControl = selection => selection ? {
            mode: 'set', expectedTemplateId: selection.expectedTemplateId,
            expectedUpdatedAt: selection.expectedUpdatedAt
        } : { mode: 'preserve' };
        const withSelection = (delta, selection) => Object.freeze({
            ...delta,
            templateId: selection?.templateId || delta.templateId,
            ...(templateControlsEnabled ? {
                templateSelection: Object.freeze(selectionControl(selection))
            } : {})
        });
        const advanceSelection = (selection, before, after) =>
            selection && selection.expectedTemplateId === before.templateId &&
            selection.expectedUpdatedAt === before.updatedAt ? {
                ...selection, expectedTemplateId: after.templateId,
                expectedUpdatedAt: after.updatedAt
            } : selection;
        const rememberTemplateRevision = (map, key, revision) => {
            const previous = map.get(key) || 0;
            map.delete(key);
            map.set(key, Math.max(previous, revision));
            while (map.size > 64) map.delete(map.keys().next().value);
        };
        const utf8Bytes = value => {
            const text = String(value || '');
            let bytes = 0;
            for (let index = 0; index < text.length; index += 1) {
                const code = text.charCodeAt(index);
                if (code < 0x80) bytes += 1;
                else if (code < 0x800) bytes += 2;
                else if (code >= 0xD800 && code <= 0xDBFF &&
                    index + 1 < text.length &&
                    text.charCodeAt(index + 1) >= 0xDC00 &&
                    text.charCodeAt(index + 1) <= 0xDFFF) {
                    bytes += 4;
                    index += 1;
                } else bytes += 3;
            }
            return bytes;
        };
        const capacityError = () => {
            const error = new Error('笔记保存队列已满，请稍后重试');
            error.code = 'LITERATURE_NOTE_SAVE_QUEUE_CAPACITY';
            return error;
        };
        const deltaSnapshot = (state, revisions) => {
            const fields = [];
            revisions.forEach((revision, fieldKey) => {
                const [templateId = '', fieldId = ''] = String(fieldKey).split('\u0000');
                if (!templateId || !fieldId) return;
                const value = String(
                    state?.valuesByTemplate?.[templateId]?.[fieldId] || ''
                ).slice(0, 12000);
                const rawStatus = state?.fieldStatusByTemplate?.[templateId]?.[fieldId];
                const status = rawStatus === 'supported' || rawStatus === 'missing'
                    ? rawStatus : null;
                const rawEvidence = state?.fieldEvidenceByTemplate?.[templateId]?.[fieldId];
                const evidence = rawEvidence && typeof rawEvidence === 'object'
                    ? clone(rawEvidence) : null;
                const rawFieldUpdatedAt =
                    state?.fieldUpdatedAtByTemplate?.[templateId]?.[fieldId];
                const fieldUpdatedAt = Number.isSafeInteger(rawFieldUpdatedAt) &&
                    rawFieldUpdatedAt > 0 ? rawFieldUpdatedAt : null;
                const field = {
                    key: fieldKey, templateId, fieldId, value, status,
                    revision: Number(revision) || 0
                };
                if (Number(state?.schemaVersion) >= 3 ||
                    Object.hasOwn(state || {}, 'fieldEvidenceByTemplate')) {
                    field.evidence = evidence;
                    field.fieldUpdatedAt = fieldUpdatedAt;
                }
                if (Object.hasOwn(state || {}, 'fieldReviewByTemplate')) {
                    field.review = state.fieldReviewByTemplate?.[templateId]?.[fieldId]
                        ? clone(state.fieldReviewByTemplate[templateId][fieldId]) : null;
                }
                fields.push(field);
            });
            return Object.freeze({
                templateId: String(state?.templateId || '').slice(0, 80),
                fields: fields.map(field => Object.freeze(field))
            });
        };
        const partialStateFromDelta = delta => {
            const state = {
                schemaVersion: 3,
                templateId: delta.templateId,
                valuesByTemplate: {},
                fieldStatusByTemplate: {},
                fieldEvidenceByTemplate: {},
                fieldUpdatedAtByTemplate: {}
            };
            delta.fields.forEach(field => {
                state.valuesByTemplate[field.templateId] ||= {};
                state.valuesByTemplate[field.templateId][field.fieldId] = field.value;
                if (field.status) {
                    state.fieldStatusByTemplate[field.templateId] ||= {};
                    state.fieldStatusByTemplate[field.templateId][field.fieldId] = field.status;
                }
                if (field.evidence) {
                    state.fieldEvidenceByTemplate[field.templateId] ||= {};
                    state.fieldEvidenceByTemplate[field.templateId][field.fieldId] =
                        clone(field.evidence);
                }
                if (field.review) {
                    state.fieldReviewByTemplate ||= {};
                    state.fieldReviewByTemplate[field.templateId] ||= {};
                    state.fieldReviewByTemplate[field.templateId][field.fieldId] = clone(field.review);
                }
                if (field.fieldUpdatedAt) {
                    state.fieldUpdatedAtByTemplate[field.templateId] ||= {};
                    state.fieldUpdatedAtByTemplate[field.templateId][field.fieldId] =
                        field.fieldUpdatedAt;
                }
            });
            return state;
        };
        const makeRecord = (commit, context) => {
            const revisions = new Map(getDirtyRevisions());
            const selection = templateControlsEnabled && getTemplateSelection()
                ? clone(getTemplateSelection()) : null;
            const delta = withSelection(deltaSnapshot(getState(), revisions), selection);
            const frozenContext = clone(context);
            const key = String(contextKey(frozenContext) || '').slice(0, 1000);
            return refreshRecordBytes({
                key,
                commit,
                context: frozenContext,
                localPendingDelta: delta,
                localPendingRevisions: revisions,
                workspacePendingRevisions: new Map(revisions),
                localPendingTemplateSelection: selection,
                workspacePendingTemplateSelection: selection
            });
        };
        const refreshRecordBytes = record => {
            // Reserve the maximum base-tuple size so an exact own-ACK rebase
            // cannot increase a previously accepted queue reservation.
            const measuredDelta = record.localPendingDelta.templateSelection?.mode === 'set'
                ? { ...record.localPendingDelta, templateSelection: {
                    mode: 'set', expectedTemplateId: 'x'.repeat(80),
                    expectedUpdatedAt: Number.MAX_SAFE_INTEGER
                } } : record.localPendingDelta;
            record.bytes = utf8Bytes(JSON.stringify({
                localPendingDelta: measuredDelta,
                workspacePendingRevisions: [...record.workspacePendingRevisions],
                context: record.context
            })) + (record.workspacePendingTemplateSelection ? 1024 : 0);
            return record;
        };
        const storeRetry = record => {
            const previous = retryByContext.get(record.key);
            if (previous) retryBytes -= previous.bytes;
            retryByContext.delete(record.key);
            retryByContext.set(record.key, {
                localPendingDelta: record.localPendingDelta,
                context: record.context,
                localPendingRevisions: record.localPendingRevisions,
                workspacePendingRevisions: record.workspacePendingRevisions,
                localPendingTemplateSelection: record.localPendingTemplateSelection,
                workspacePendingTemplateSelection: record.workspacePendingTemplateSelection,
                templateSelectionConflict: record.templateSelectionConflict === true,
                bytes: record.bytes
            });
            retryBytes += record.bytes;
        };
        const clearRetry = key => {
            const cached = retryByContext.get(key);
            if (!cached) return;
            retryBytes -= cached.bytes;
            retryByContext.delete(key);
        };
        const execute = async record => {
                const committedRevisions =
                    committedRevisionsByContext.get(record.key) || new Map();
                const workspaceSnapshotRevisions = new Map(
                    [...record.workspacePendingRevisions].filter(([key, revision]) =>
                        Number(revision) > Number(committedRevisions.get(key) || 0))
                );
                const localSnapshotRevisions = new Map(
                    [...record.localPendingRevisions].filter(([key, revision]) =>
                        workspaceSnapshotRevisions.get(key) === revision)
                );
                const localPendingFieldKeys = new Set(localSnapshotRevisions.keys());
                const workspacePendingFieldKeys = new Set(
                    workspaceSnapshotRevisions.keys()
                );
                const workspaceSelection = record.workspacePendingTemplateSelection &&
                    record.workspacePendingTemplateSelection.revision >
                        (workspaceTemplateRevisions.get(record.key) || 0)
                    ? record.workspacePendingTemplateSelection : null;
                const localSelection = workspaceSelection &&
                    record.localPendingTemplateSelection?.revision >
                        (localTemplateRevisions.get(record.key) || 0)
                    ? record.localPendingTemplateSelection : null;
                const localPendingDelta = withSelection({
                    templateId: record.localPendingDelta.templateId,
                    fields: record.localPendingDelta.fields.filter(field =>
                        localPendingFieldKeys.has(field.key))
                }, localSelection);
                const snapshot = partialStateFromDelta(localPendingDelta);
                const retryRecord = refreshRecordBytes({
                    ...record,
                    localPendingDelta,
                    localPendingRevisions: localSnapshotRevisions,
                    workspacePendingRevisions: workspaceSnapshotRevisions,
                    localPendingTemplateSelection: localSelection,
                    workspacePendingTemplateSelection: workspaceSelection
                });
                let committed;
                try {
                    if (record.templateSelectionConflict) {
                        const error = new Error(
                            '笔记模板保存冲突；草稿已保留，请重新选择模板后重试');
                        error.code = 'LITERATURE_NOTE_TEMPLATE_CONFLICT';
                        throw error;
                    }
                    committed = await record.commit({
                        snapshot,
                        delta: localPendingDelta,
                        localPendingDelta,
                        localPendingRevisions: localSnapshotRevisions,
                        dirtyFields: workspacePendingFieldKeys,
                        workspacePendingFieldKeys,
                        workspacePendingRevisions: workspaceSnapshotRevisions,
                        workspacePendingTemplateSelection: workspaceSelection,
                        context: record.context
                    });
                } catch (error) {
                    const remainingDelta = error?.literatureNoteRemainingDelta;
                    retryRecord.templateSelectionConflict =
                        error?.code === 'LITERATURE_NOTE_TEMPLATE_CONFLICT';
                    if (retryRecord.templateSelectionConflict) {
                        const pending = pendingByContext.get(record.key);
                        if (pending?.localPendingTemplateSelection?.revision ===
                            localSelection?.revision) {
                            pending.templateSelectionConflict = true;
                        }
                    }
                    if (remainingDelta && Array.isArray(remainingDelta.fields)) {
                        const remainingKeys = new Set(
                            remainingDelta.fields.map(field => field.key)
                        );
                        retryRecord.localPendingDelta = remainingDelta;
                        retryRecord.localPendingRevisions = new Map(
                            [...localSnapshotRevisions]
                                .filter(([key]) => remainingKeys.has(key))
                        );
                        refreshRecordBytes(retryRecord);
                    }
                    storeRetry(retryRecord);
                    throw error;
                }
                const before = committed.templateSelectionBase;
                const localState = committed.localState;
                if (templateControlsEnabled && before && localState &&
                    Number.isSafeInteger(before.updatedAt) &&
                    Number.isSafeInteger(localState.updatedAt)) {
                    const after = { templateId: localState.templateId,
                        updatedAt: localState.updatedAt };
                    if (localSelection) {
                        rememberTemplateRevision(localTemplateRevisions,
                            record.key, localSelection.revision);
                        retryRecord.localPendingTemplateSelection = null;
                    }
                    // Advance only queued intents which were actually based on
                    // this transaction's before tuple, never a workspace merge.
                    const pending = pendingByContext.get(record.key);
                    if (pending) {
                        const oldBytes = pending.bytes;
                        pending.localPendingTemplateSelection = advanceSelection(
                            pending.localPendingTemplateSelection, before, after);
                        pending.localPendingDelta = withSelection(
                            pending.localPendingDelta, pending.localPendingTemplateSelection);
                        refreshRecordBytes(pending);
                        pendingBytes += pending.bytes - oldBytes;
                    }
                    if (isCurrent(record.context)) {
                        acceptTemplateSelectionAck(before, after);
                    }
                }
                if (committed.clearDirty) {
                    if (workspaceSelection) rememberTemplateRevision(
                        workspaceTemplateRevisions, record.key, workspaceSelection.revision);
                    workspaceSnapshotRevisions.forEach((version, key) => {
                        committedRevisions.set(key, version);
                    });
                    committedRevisionsByContext.delete(record.key);
                    committedRevisionsByContext.set(record.key, committedRevisions);
                    while (committedRevisionsByContext.size > 64) {
                        committedRevisionsByContext.delete(
                            committedRevisionsByContext.keys().next().value
                        );
                    }
                    clearRetry(record.key);
                } else {
                    if (committed.localPendingDelta &&
                        Array.isArray(committed.localPendingDelta.fields)) {
                        retryRecord.localPendingDelta = committed.localPendingDelta;
                        const pendingKeys = new Set(
                            committed.localPendingDelta.fields.map(field => field.key)
                        );
                        retryRecord.localPendingRevisions = new Map(
                            [...localSnapshotRevisions]
                                .filter(([key]) => pendingKeys.has(key))
                        );
                        refreshRecordBytes(retryRecord);
                    }
                    storeRetry(retryRecord);
                }
                const stale = !isCurrent(record.context);
                if (!stale) {
                    const currentRevisions = new Map(getDirtyRevisions());
                    const newerDirty = new Set();
                    currentRevisions.forEach((version, key) => {
                        if (workspaceSnapshotRevisions.get(key) !== version) {
                            newerDirty.add(key);
                        }
                    });
                    const live = getState();
                    const merged = merge(committed.state, live, newerDirty);
                    if (templateControlsEnabled) {
                        const liveSelection = getTemplateSelection();
                        merged.templateId = liveSelection &&
                            liveSelection.revision !== workspaceSelection?.revision
                            ? liveSelection.templateId
                            : localSelection && !committed.clearDirty
                                ? localSelection.templateId : committed.state.templateId;
                    }
                    setState(merged);
                    if (committed.clearDirty) {
                        if (workspaceSelection) clearTemplateSelection(workspaceSelection.revision);
                        workspaceSnapshotRevisions.forEach((version, key) => {
                            if (getDirtyRevisions().get(key) === version) {
                                clearDirtyRevision(key, version);
                            }
                        });
                    }
                }
                return { ...committed, stale };
        };
        const pump = () => {
            if (active || !pendingByContext.size) return;
            const key = pendingByContext.keys().next().value;
            const record = pendingByContext.get(key);
            pendingByContext.delete(key);
            pendingBytes -= record.bytes;
            active = record;
            Promise.resolve().then(() => execute(record)).then(
                result => record.resolve(result),
                error => record.reject(error)
            ).finally(() => {
                active = null;
                pump();
                if (!active && !pendingByContext.size && resolveDrain) {
                    resolveDrain();
                    drainPromise = null;
                    resolveDrain = null;
                }
            });
        };
        const retainedContextCount = candidateKey => {
            const keys = new Set([
                ...(active ? [active.key] : []),
                ...pendingByContext.keys(),
                ...retryByContext.keys()
            ]);
            keys.add(candidateKey);
            return keys.size;
        };
        const retainedBytes = () =>
            (active?.bytes || 0) + pendingBytes + retryBytes;
        const rejectedReservation = error => {
            const promise = Promise.reject(error);
            promise.catch(() => undefined);
            return { accepted: false, error, promise };
        };
        const trySave = (commit, context = null) => {
            const record = makeRecord(commit, context);
            const existing = pendingByContext.get(record.key);
            const retry = retryByContext.get(record.key);
            if (retry) {
                const liveFields = new Map(
                    record.localPendingDelta.fields.map(field => [field.key, field])
                );
                const retryFields = new Map(
                    retry.localPendingDelta.fields.map(field => [field.key, field])
                );
                const workspaceRevisions = new Map(retry.workspacePendingRevisions);
                record.workspacePendingRevisions.forEach((revision, key) =>
                    workspaceRevisions.set(key, revision));
                const localRevisions = new Map();
                const localFields = [];
                workspaceRevisions.forEach((revision, key) => {
                    const liveRevision = record.workspacePendingRevisions.get(key);
                    const retryWorkspaceRevision = retry.workspacePendingRevisions.get(key);
                    const localStillPending = retry.localPendingRevisions.get(key) === revision;
                    const changedSinceRetry = liveRevision !== undefined &&
                        liveRevision !== retryWorkspaceRevision;
                    if (!localStillPending && !changedSinceRetry) return;
                    const field = liveFields.get(key) || retryFields.get(key);
                    if (!field) return;
                    localFields.push(field);
                    localRevisions.set(key, revision);
                });
                record.localPendingDelta = Object.freeze({
                    templateId: record.localPendingDelta.templateId ||
                        retry.localPendingDelta.templateId,
                    fields: localFields
                });
                record.localPendingRevisions = localRevisions;
                record.workspacePendingRevisions = workspaceRevisions;
                const liveSelection = record.workspacePendingTemplateSelection;
                const retrySelection = retry.workspacePendingTemplateSelection;
                const changedSelection = liveSelection &&
                    liveSelection.revision !== retrySelection?.revision;
                record.templateSelectionConflict = retry.templateSelectionConflict === true &&
                    !changedSelection;
                record.workspacePendingTemplateSelection = liveSelection || retrySelection;
                record.localPendingTemplateSelection = changedSelection
                    ? liveSelection : retry.localPendingTemplateSelection;
                record.localPendingDelta = withSelection(
                    record.localPendingDelta, record.localPendingTemplateSelection);
                refreshRecordBytes(record);
            }
            const replaceBytes = (existing?.bytes || 0) + (retry?.bytes || 0);
            const projectedBytes = retainedBytes() - replaceBytes + record.bytes;
            if (record.bytes > maxPendingBytes ||
                projectedBytes > maxPendingBytes ||
                retainedContextCount(record.key) > maxPendingContexts) {
                return rejectedReservation(capacityError());
            }
            if (existing) {
                existing.commit = record.commit;
                existing.context = record.context;
                existing.localPendingDelta = record.localPendingDelta;
                existing.localPendingRevisions = record.localPendingRevisions;
                existing.workspacePendingRevisions = record.workspacePendingRevisions;
                existing.localPendingTemplateSelection = record.localPendingTemplateSelection;
                existing.workspacePendingTemplateSelection = record.workspacePendingTemplateSelection;
                existing.templateSelectionConflict = record.templateSelectionConflict === true;
                const nextBytes = pendingBytes - existing.bytes + record.bytes;
                existing.bytes = record.bytes;
                pendingBytes = nextBytes;
                if (retry) clearRetry(record.key);
                return {
                    accepted: true,
                    promise: existing.promise,
                    context: clone(existing.context)
                };
            }
            record.promise = new Promise((resolve, reject) => {
                record.resolve = resolve;
                record.reject = reject;
            });
            if (retry) clearRetry(record.key);
            pendingByContext.set(record.key, record);
            pendingBytes += record.bytes;
            pump();
            return {
                accepted: true,
                promise: record.promise,
                context: clone(record.context)
            };
        };
        const save = (commit, context = null) => {
            const reservation = trySave(commit, context);
            reservation.promise.accepted = reservation.accepted;
            return reservation.promise;
        };
        const getRetrySnapshot = context => {
            const key = String(contextKey(context) || '').slice(0, 1000);
            const cached = retryByContext.get(key);
            return cached ? {
                delta: clone(cached.localPendingDelta),
                revisions: new Map(cached.localPendingRevisions),
                localPendingDelta: clone(cached.localPendingDelta),
                localPendingRevisions: new Map(cached.localPendingRevisions),
                workspacePendingRevisions: new Map(cached.workspacePendingRevisions),
                localPendingTemplateSelection: clone(cached.localPendingTemplateSelection),
                workspacePendingTemplateSelection: clone(cached.workspacePendingTemplateSelection),
                templateSelectionConflict: cached.templateSelectionConflict === true,
                workspacePendingFieldKeys: new Set(
                    cached.workspacePendingRevisions.keys()
                ),
                state: partialStateFromDelta(cached.localPendingDelta),
                context: clone(cached.context),
            } : null;
        };
        return Object.freeze({
            save, trySave,
            whenDrained() {
                if (!active && !pendingByContext.size) return Promise.resolve();
                if (!drainPromise) {
                    drainPromise = new Promise(resolve => { resolveDrain = resolve; });
                }
                return drainPromise;
            },
            getRetrySnapshot,
            restoreRetrySnapshot(context, { apply }) {
                const snapshot = getRetrySnapshot(context);
                if (!snapshot) return false;
                apply(snapshot);
                return true;
            },
            getQueueStats() {
                return Object.freeze({
                    active: active ? 1 : 0,
                    pendingContexts: pendingByContext.size,
                    pendingBytes,
                    retryContexts: retryByContext.size,
                    retryBytes,
                    maxPendingContexts,
                    maxPendingBytes
                });
            }
        });
    }

    function flushLiteratureNoteBeforeContextLeave({
        cancelScheduledSave,
        enqueueSave,
        resetContext,
        showWarning = () => {}
    }) {
        cancelScheduledSave();
        let reservation;
        try {
            const result = enqueueSave();
            reservation = result && typeof result === 'object' &&
                typeof result.accepted === 'boolean'
                ? (result.promise ? result : {
                    accepted: result.accepted,
                    error: result.error,
                    promise: result
                })
                : { accepted: result?.accepted !== false, promise: Promise.resolve(result) };
        } catch (error) {
            reservation = { accepted: false, error, promise: Promise.reject(error) };
        }
        if (!reservation.accepted) {
            showWarning(reservation.error?.message || '笔记保存队列已满，请稍后重试');
            reservation.promise.catch(() => undefined);
        } else {
            reservation.promise.catch(() => undefined);
            resetContext();
        }
        reservation.then = (...args) => reservation.promise.then(...args);
        reservation.catch = (...args) => reservation.promise.catch(...args);
        reservation.finally = (...args) => reservation.promise.finally(...args);
        return reservation;
    }

    const MECHANISM_GENERATION_STAGES = Object.freeze([
        'collecting_panel_evidence',
        'canonicalizing_nodes',
        'mapping_claim_relations',
        'assembling_graph',
        'repairing_unresolved',
        'validating_final_result'
    ]);
    const MECHANISM_GENERATION_STAGE_SET = new Set(MECHANISM_GENERATION_STAGES);
    const MECHANISM_GENERATION_STAGE_TRANSITIONS = Object.freeze({
        collecting_panel_evidence: Object.freeze([
            'repairing_unresolved', 'canonicalizing_nodes'
        ]),
        canonicalizing_nodes: Object.freeze([
            'mapping_claim_relations', 'assembling_graph'
        ]),
        mapping_claim_relations: Object.freeze([
            'repairing_unresolved', 'assembling_graph'
        ]),
        repairing_unresolved: Object.freeze([
            'canonicalizing_nodes', 'assembling_graph'
        ]),
        assembling_graph: Object.freeze(['validating_final_result']),
        validating_final_result: Object.freeze([])
    });
    let mechanismOperationSequence = 0;

    function mechanismGenerationOwnData(value, key) {
        if (!value || (typeof value !== 'object' && typeof value !== 'function')) {
            return undefined;
        }
        try {
            const descriptor = Object.getOwnPropertyDescriptor(value, key);
            return descriptor && Object.hasOwn(descriptor, 'value')
                ? descriptor.value : undefined;
        } catch (_) {
            return undefined;
        }
    }

    function isReachableMechanismGenerationStage(fromStage, toStage) {
        if (fromStage === toStage) return true;
        if (!MECHANISM_GENERATION_STAGE_SET.has(fromStage) ||
            !MECHANISM_GENERATION_STAGE_SET.has(toStage)) return false;
        const pending = [...(MECHANISM_GENERATION_STAGE_TRANSITIONS[fromStage] || [])];
        const visited = new Set([fromStage]);
        while (pending.length) {
            const candidate = pending.shift();
            if (candidate === toStage) return true;
            if (visited.has(candidate)) continue;
            visited.add(candidate);
            pending.push(...(MECHANISM_GENERATION_STAGE_TRANSITIONS[candidate] || []));
        }
        return false;
    }

    function canonicalMechanismFingerprintValue(value, depth = 0, budget = { entries: 0 }) {
        if (value === null || typeof value === 'boolean') return value;
        if (typeof value === 'number') return Number.isFinite(value) ? value : null;
        if (typeof value === 'string') return value.normalize('NFKC').slice(0, 2000);
        if (depth >= 6 || budget.entries >= 4096) return null;
        if (Array.isArray(value)) {
            const result = [];
            for (let index = 0; index < Math.min(256, value.length); index += 1) {
                budget.entries += 1;
                result.push(canonicalMechanismFingerprintValue(
                    mechanismGenerationOwnData(value, String(index)), depth + 1, budget
                ));
            }
            return result;
        }
        if (!value || typeof value !== 'object') return null;
        let descriptors;
        try { descriptors = Object.getOwnPropertyDescriptors(value); } catch (_) { return null; }
        const result = {};
        Object.keys(descriptors).sort().slice(0, 128).forEach(key => {
            const descriptor = descriptors[key];
            if (!descriptor || !Object.hasOwn(descriptor, 'value') || budget.entries >= 4096) {
                return;
            }
            budget.entries += 1;
            result[key.slice(0, 160)] = canonicalMechanismFingerprintValue(
                descriptor.value, depth + 1, budget
            );
        });
        return result;
    }

    function mechanismChainFingerprint(chain, api = globalThis.SciLLM || {}) {
        const canonical = canonicalMechanismFingerprintValue({
            nodes: mechanismGenerationOwnData(chain, 'nodes') || [],
            edges: mechanismGenerationOwnData(chain, 'edges') || []
        });
        const text = JSON.stringify(canonical);
        let digest;
        if (typeof api.stableHash === 'function') {
            digest = String(api.stableHash(canonical) || '').toLowerCase();
        } else {
            let hash = 2166136261;
            for (let index = 0; index < text.length; index += 1) {
                hash ^= text.charCodeAt(index);
                hash = Math.imul(hash, 16777619);
            }
            digest = (hash >>> 0).toString(16).padStart(8, '0');
        }
        return `mechanism-chain-v1-${digest.replace(/[^a-f0-9]/gu, '').slice(0, 64) || '00000000'}`;
    }

    function createMechanismOperationId(now = Date.now(), cryptoApi = globalThis.crypto) {
        mechanismOperationSequence = (mechanismOperationSequence + 1) % 0x1000000;
        let random = '';
        try {
            if (typeof cryptoApi?.randomUUID === 'function') {
                random = cryptoApi.randomUUID().replace(/-/gu, '');
            } else if (typeof cryptoApi?.getRandomValues === 'function') {
                const bytes = new Uint8Array(12);
                cryptoApi.getRandomValues(bytes);
                random = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
            }
        } catch (_) {}
        if (!random) {
            random = `${Math.random().toString(36).slice(2)}0000000000000000`;
        }
        const timestamp = Math.max(0, Math.floor(Number(now) || 0)).toString(36);
        const sequence = mechanismOperationSequence.toString(36).padStart(4, '0');
        return `mechanism:${timestamp}:${sequence}:${random.slice(0, 32)}`.slice(0, 100);
    }

    function exactMechanismGenerationBinding(value) {
        const binding = {
            documentId: mechanismGenerationOwnData(value, 'documentId'),
            workspaceId: mechanismGenerationOwnData(value, 'workspaceId'),
            workspaceGeneration: mechanismGenerationOwnData(value, 'workspaceGeneration'),
            workspaceLifecycle: mechanismGenerationOwnData(value, 'workspaceLifecycle'),
            baseWorkspaceRevision: mechanismGenerationOwnData(value, 'baseWorkspaceRevision'),
            mechanismChainFingerprint: mechanismGenerationOwnData(
                value, 'mechanismChainFingerprint'
            )
        };
        if (typeof binding.documentId !== 'string' || !binding.documentId ||
            binding.documentId.length > 1000 ||
            typeof binding.workspaceId !== 'string' || !binding.workspaceId ||
            binding.workspaceId.length > 1000 ||
            !Number.isSafeInteger(binding.workspaceGeneration) ||
            binding.workspaceGeneration < 1 ||
            !Number.isSafeInteger(binding.workspaceLifecycle) ||
            binding.workspaceLifecycle < 0 ||
            !Number.isSafeInteger(binding.baseWorkspaceRevision) ||
            binding.baseWorkspaceRevision < 0 ||
            typeof binding.mechanismChainFingerprint !== 'string' ||
            !/^mechanism-chain-v1-[a-f0-9]{8,64}$/u.test(
                binding.mechanismChainFingerprint
            )) return null;
        return Object.freeze(binding);
    }

    function sameMechanismGenerationBinding(left, right) {
        const a = exactMechanismGenerationBinding(left);
        const b = exactMechanismGenerationBinding(right);
        return Boolean(a && b && Object.keys(a).every(key => a[key] === b[key]));
    }

    function isSeedableMechanismGenerationResult(value) {
        const arrayKind = candidate => {
            try { return Array.isArray(candidate); } catch (_) { return null; }
        };
        if (!value || typeof value !== 'object' || arrayKind(value) !== false) return false;
        const edges = mechanismGenerationOwnData(value, 'mechanismEdges');
        if (arrayKind(edges) !== true) return false;
        const edgeCount = mechanismGenerationOwnData(edges, 'length');
        if (!Number.isSafeInteger(edgeCount) || edgeCount < 1 || edgeCount > 256) return false;
        for (let index = 0; index < edgeCount; index += 1) {
            const edge = mechanismGenerationOwnData(edges, String(index));
            if (!edge || typeof edge !== 'object' || arrayKind(edge) !== false) return false;
            const from = mechanismGenerationOwnData(edge, 'from');
            const to = mechanismGenerationOwnData(edge, 'to');
            if (typeof from !== 'string' || !from.trim() || from.length > 240 ||
                typeof to !== 'string' || !to.trim() || to.length > 240) return false;
            const supportPanels = mechanismGenerationOwnData(edge, 'supportPanels');
            if (supportPanels !== undefined) {
                if (arrayKind(supportPanels) !== true) return false;
                const panelCount = mechanismGenerationOwnData(supportPanels, 'length');
                if (!Number.isSafeInteger(panelCount) ||
                    panelCount < 0 || panelCount > 64) {
                    return false;
                }
                for (let panelIndex = 0; panelIndex < panelCount; panelIndex += 1) {
                    const panel = mechanismGenerationOwnData(
                        supportPanels, String(panelIndex)
                    );
                    if (typeof panel !== 'string' || !panel.trim() || panel.length > 200) {
                        return false;
                    }
                }
            }
        }
        return true;
    }

    function mechanismGenerationBindingFromWorkspaceSnapshot(
        snapshot, documentId, fingerprintApi = globalThis.SciLLM || {}
    ) {
        const workspace = mechanismGenerationOwnData(snapshot, 'localWorkspace');
        const figures = mechanismGenerationOwnData(snapshot, 'figures');
        const draft = mechanismGenerationOwnData(figures, 'draft') ||
            mechanismGenerationOwnData(snapshot, 'figureWorkspaceDraft');
        const mechanismChain = mechanismGenerationOwnData(draft, 'mechanismChain');
        return exactMechanismGenerationBinding({
            documentId: String(documentId ||
                mechanismGenerationOwnData(snapshot, 'documentId') || ''),
            workspaceId: mechanismGenerationOwnData(workspace, 'workspaceId'),
            workspaceGeneration: mechanismGenerationOwnData(
                workspace, 'workspaceGeneration'
            ),
            workspaceLifecycle: mechanismGenerationOwnData(figures, 'workspaceLifecycle'),
            baseWorkspaceRevision: mechanismGenerationOwnData(draft, 'revision'),
            mechanismChainFingerprint: mechanismChainFingerprint(
                mechanismChain, fingerprintApi
            )
        });
    }

    function restoreMechanismGenerationControllerFromWorkspaceSnapshot(
        controller, snapshot, documentId, fingerprintApi = globalThis.SciLLM || {}
    ) {
        if (!controller || typeof controller.restore !== 'function') return false;
        const figures = mechanismGenerationOwnData(snapshot, 'figures');
        const state = mechanismGenerationOwnData(figures, 'crossFigureLogic');
        const binding = mechanismGenerationBindingFromWorkspaceSnapshot(
            snapshot, documentId, fingerprintApi
        );
        return Boolean(binding && controller.restore(state, binding));
    }

    function createEvidenceFirstMechanismPopupRequest(
        value, api = globalThis.SciLLM || {}
    ) {
        const invalid = () => {
            const error = new Error('MECHANISM_REQUEST_INVALID');
            error.code = 'MECHANISM_REQUEST_INVALID';
            throw error;
        };
        const binding = exactMechanismGenerationBinding(value);
        const operationId = mechanismGenerationOwnData(value, 'operationId');
        const suppliedVersions = mechanismGenerationOwnData(
            value, 'evidenceFirstVersions'
        );
        const evidenceFirstVersions =
            typeof api.normalizeEvidenceFirstVersions === 'function'
                ? api.normalizeEvidenceFirstVersions(suppliedVersions) : null;
        if (mechanismGenerationOwnData(value, 'evidenceFirstVersion') !== '2' ||
            mechanismGenerationOwnData(value, 'evidenceFirstRouterVersion') !== '2' ||
            typeof operationId !== 'string' ||
            !/^mechanism:[A-Za-z0-9:._-]{8,90}$/u.test(operationId) ||
            !binding || !evidenceFirstVersions) {
            return invalid();
        }
        return Object.freeze({
            action: 'analyzeCrossFigureLogicWithLLM',
            evidenceFirstVersion: '2',
            evidenceFirstRouterVersion: '2',
            evidenceFirstVersions,
            operationId,
            ...binding
        });
    }

    function createMechanismGenerationUiController(options = {}) {
        const now = typeof options.now === 'function' ? options.now : Date.now;
        const durableCancel = typeof options.cancel === 'function'
            ? options.cancel : async () => ({ success: false });
        const normalizeEvidenceFirstVersions =
            typeof options.normalizeEvidenceFirstVersions === 'function'
                ? options.normalizeEvidenceFirstVersions
                : globalThis.SciLLM?.normalizeEvidenceFirstVersions;
        let active = null;
        let status = 'idle';
        let stage = '';
        let code = '';
        let heartbeatAt = 0;
        let producerHeartbeatAt = 0;
        let completed = 0;
        let total = 0;
        let progressSequence = 0;
        let cancelPromise = null;

        const publicOperation = operation => operation ? Object.freeze({
            operationId: operation.operationId,
            epoch: operation.epoch,
            binding: operation.binding,
            ...(operation.evidenceFirstVersions
                ? { evidenceFirstVersions: operation.evidenceFirstVersions } : {})
        }) : null;
        const matches = event => {
            if (!active || ['cancelling', 'cancelled', 'failed', 'complete', 'needs_review',
                'revision_conflict'].includes(status)) return false;
            const operationId = mechanismGenerationOwnData(event, 'operationId');
            const operationEpoch = mechanismGenerationOwnData(event, 'operationEpoch');
            if (operationId !== active.operationId || !Number.isSafeInteger(operationEpoch) ||
                operationEpoch < 1 || (active.epoch > 0 && active.epoch !== operationEpoch)) {
                return false;
            }
            if (active.evidenceFirstVersions &&
                normalizeEvidenceFirstVersions?.(
                    mechanismGenerationOwnData(event, 'evidenceFirstVersions')
                ) !== active.evidenceFirstVersions) return false;
            return sameMechanismGenerationBinding(event, active.binding);
        };
        const start = value => {
            const operationId = mechanismGenerationOwnData(value, 'operationId');
            const epoch = mechanismGenerationOwnData(value, 'epoch');
            const binding = exactMechanismGenerationBinding(
                mechanismGenerationOwnData(value, 'binding')
            );
            const evidenceFirstVersions = normalizeEvidenceFirstVersions?.(
                mechanismGenerationOwnData(value, 'evidenceFirstVersions')
            ) || null;
            if (typeof operationId !== 'string' ||
                !/^mechanism:[A-Za-z0-9:._-]{8,90}$/u.test(operationId) ||
                !Number.isSafeInteger(epoch) || epoch < 0 || !binding ||
                (normalizeEvidenceFirstVersions && !evidenceFirstVersions)) {
                throw Object.assign(new Error('MECHANISM_REQUEST_INVALID'), {
                    code: 'MECHANISM_REQUEST_INVALID'
                });
            }
            active = {
                operationId, epoch, binding,
                ...(evidenceFirstVersions ? { evidenceFirstVersions } : {}),
                startedAt: Math.max(0, Number(now()) || 0)
            };
            status = 'queued';
            stage = 'collecting_panel_evidence';
            code = '';
            completed = 0;
            total = 0;
            progressSequence = 0;
            heartbeatAt = active.startedAt;
            producerHeartbeatAt = active.startedAt;
            cancelPromise = null;
            return publicOperation(active);
        };
        const progress = event => {
            const nextStage = mechanismGenerationOwnData(event, 'phase');
            if (!MECHANISM_GENERATION_STAGE_SET.has(nextStage) || !matches(event)) return false;
            const nextSequence = mechanismGenerationOwnData(event, 'progressSequence');
            if (!Number.isSafeInteger(nextSequence) || nextSequence < 1 ||
                nextSequence > 1_000_000 || nextSequence <= progressSequence) return false;
            if (active.epoch === 0) {
                active = { ...active, epoch: mechanismGenerationOwnData(event, 'operationEpoch') };
            }
            const sameStage = stage === nextStage;
            stage = nextStage;
            const progressStatus = mechanismGenerationOwnData(event, 'status');
            status = progressStatus === 'retrying' ? 'retrying' : 'working';
            code = '';
            const nextCompleted = Math.max(0, Math.min(100_000, Math.floor(Number(
                mechanismGenerationOwnData(event, 'completed')
            ) || 0)));
            const nextTotal = Math.max(0, Math.min(100_000, Math.floor(Number(
                mechanismGenerationOwnData(event, 'total')
            ) || 0)));
            if (!sameStage) {
                completed = 0;
                total = 0;
            }
            completed = Math.max(completed, Math.min(nextCompleted, nextTotal || nextCompleted));
            total = Math.max(total, nextTotal, completed);
            heartbeatAt = Math.max(0, Number(now()) || 0);
            const suppliedProducerHeartbeat = mechanismGenerationOwnData(event, 'heartbeatAt');
            producerHeartbeatAt = Number.isSafeInteger(suppliedProducerHeartbeat) &&
                suppliedProducerHeartbeat >= 0 &&
                suppliedProducerHeartbeat <= heartbeatAt + 5000
                ? suppliedProducerHeartbeat : heartbeatAt;
            progressSequence = nextSequence;
            return true;
        };
        const restore = (snapshot, expectedBinding) => {
            if ((active && ['cancelling', 'cancelled', 'failed', 'complete', 'needs_review',
                'revision_conflict'].includes(status)) || cancelPromise) return false;
            const operation = mechanismGenerationOwnData(snapshot, 'operation');
            const restoredStatus = mechanismGenerationOwnData(snapshot, 'status');
            const restoredProgress = mechanismGenerationOwnData(snapshot, 'progress');
            const operationId = mechanismGenerationOwnData(operation, 'operationId');
            const epoch = mechanismGenerationOwnData(operation, 'epoch');
            const evidenceFirstVersions = normalizeEvidenceFirstVersions?.(
                mechanismGenerationOwnData(operation, 'evidenceFirstVersions')
            ) || null;
            const binding = exactMechanismGenerationBinding(
                mechanismGenerationOwnData(operation, 'binding')
            );
            const expected = exactMechanismGenerationBinding(expectedBinding);
            const restoredStage = mechanismGenerationOwnData(restoredProgress, 'stage');
            const startedAt = mechanismGenerationOwnData(operation, 'startedAt');
            const restoredHeartbeatAt = mechanismGenerationOwnData(
                restoredProgress, 'heartbeatAt'
            );
            const restoredSequence = mechanismGenerationOwnData(
                restoredProgress, 'progressSequence'
            );
            const current = Math.max(0, Number(now()) || 0);
            if (!['queued', 'working', 'retrying'].includes(restoredStatus) ||
                mechanismGenerationOwnData(operation, 'cancelled') === true ||
                typeof operationId !== 'string' ||
                !/^mechanism:[A-Za-z0-9:._-]{8,90}$/u.test(operationId) ||
                !Number.isSafeInteger(epoch) || epoch < 0 ||
                (normalizeEvidenceFirstVersions && !evidenceFirstVersions) ||
                !binding || !expected || !sameMechanismGenerationBinding(binding, expected) ||
                !MECHANISM_GENERATION_STAGE_SET.has(restoredStage) ||
                !Number.isSafeInteger(startedAt) || startedAt < 0 || startedAt > current + 5000 ||
                !Number.isSafeInteger(restoredHeartbeatAt) || restoredHeartbeatAt < 0 ||
                restoredHeartbeatAt > current + 5000 ||
                !Number.isSafeInteger(restoredSequence) || restoredSequence < 0 ||
                restoredSequence > 1_000_000 ||
                (active && active.operationId !== operationId)) return false;
            const restoredCompleted = Math.max(0, Math.min(100_000, Math.floor(Number(
                mechanismGenerationOwnData(restoredProgress, 'completed')
            ) || 0)));
            const restoredTotal = Math.max(0, Math.min(100_000, Math.floor(Number(
                mechanismGenerationOwnData(restoredProgress, 'total')
            ) || 0)));
            if (active) {
                if (startedAt !== active.startedAt || epoch < active.epoch ||
                    !isReachableMechanismGenerationStage(stage, restoredStage) ||
                    (status !== 'queued' && restoredStatus === 'queued') ||
                    restoredSequence <= progressSequence ||
                    (restoredStage === stage &&
                        (restoredCompleted < completed || restoredTotal < total))) {
                    return false;
                }
            }
            active = {
                operationId, epoch, binding,
                ...(evidenceFirstVersions ? { evidenceFirstVersions } : {}),
                startedAt
            };
            status = restoredStatus;
            stage = restoredStage;
            code = '';
            completed = Math.min(restoredCompleted, restoredTotal || restoredCompleted);
            total = Math.max(restoredTotal, completed);
            producerHeartbeatAt = restoredHeartbeatAt;
            heartbeatAt = current;
            progressSequence = restoredSequence;
            cancelPromise = null;
            return true;
        };
        const complete = event => {
            if (!matches(event)) return false;
            const terminal = mechanismGenerationOwnData(event, 'status');
            if (!['complete', 'needs_review', 'failed', 'cancelled',
                'revision_conflict'].includes(terminal)) {
                return false;
            }
            status = terminal;
            const suppliedCode = mechanismGenerationOwnData(event, 'errorCode');
            code = /^[A-Z][A-Z0-9_-]{2,80}$/u.test(String(suppliedCode || ''))
                ? String(suppliedCode) : '';
            heartbeatAt = Math.max(0, Number(now()) || 0);
            return true;
        };
        const fail = (operationId, suppliedCode = 'MECHANISM_GENERATION_FAILED') => {
            if (!active || operationId !== active.operationId ||
                ['cancelling', 'cancelled', 'complete', 'needs_review',
                    'revision_conflict'].includes(status)) {
                return false;
            }
            status = 'failed';
            code = /^[A-Z][A-Z0-9_-]{2,80}$/u.test(String(suppliedCode || ''))
                ? String(suppliedCode) : 'MECHANISM_GENERATION_FAILED';
            heartbeatAt = Math.max(0, Number(now()) || 0);
            return true;
        };
        const cancel = () => {
            if (!active || ['cancelled', 'failed', 'complete', 'needs_review',
                'revision_conflict'].includes(status)) {
                return Promise.resolve({ success: true, cancelled: status === 'cancelled' });
            }
            if (cancelPromise) return cancelPromise;
            status = 'cancelling';
            const target = publicOperation(active);
            cancelPromise = Promise.resolve().then(() => durableCancel(target)).then(response => {
                if (active?.operationId !== target.operationId || active?.epoch !== target.epoch) {
                    return { success: true, stale: true };
                }
                const responseEpoch = mechanismGenerationOwnData(response, 'epoch');
                const exactReceipt =
                    mechanismGenerationOwnData(response, 'success') === true &&
                    mechanismGenerationOwnData(response, 'operationId') === target.operationId &&
                    Number.isSafeInteger(responseEpoch) && responseEpoch >= 0 &&
                    (target.epoch === 0 || responseEpoch === target.epoch);
                if (exactReceipt &&
                    mechanismGenerationOwnData(response, 'cancelled') === false &&
                    mechanismGenerationOwnData(response, 'active') === false) {
                    if (active.epoch === 0) active = { ...active, epoch: responseEpoch };
                    status = 'working';
                    code = '';
                    return { success: true, active: false, cancelled: false };
                }
                if (!exactReceipt ||
                    mechanismGenerationOwnData(response, 'cancelled') !== true) {
                    status = 'failed';
                    code = 'MECHANISM_CANCEL_FAILED';
                    return { success: false, code: 'MECHANISM_CANCEL_FAILED' };
                }
                if (active.epoch === 0) {
                    active = { ...active, epoch: responseEpoch };
                }
                status = 'cancelled';
                code = 'MECHANISM_OPERATION_CANCELLED';
                return { success: true, cancelled: true };
            }).catch(() => {
                if (active?.operationId === target.operationId && active?.epoch === target.epoch) {
                    status = 'failed';
                    code = 'MECHANISM_CANCEL_FAILED';
                }
                return { success: false, code: 'MECHANISM_CANCEL_FAILED' };
            });
            return cancelPromise;
        };
        const presentation = () => {
            const current = Math.max(0, Number(now()) || 0);
            const elapsedSeconds = active
                ? Math.max(0, Math.min(3600, Math.floor((current - active.startedAt) / 1000)))
                : 0;
            return Object.freeze({
                active: Boolean(active) && ['queued', 'working', 'retrying', 'cancelling']
                    .includes(status),
                operation: publicOperation(active),
                status,
                stage,
                code,
                completed,
                total,
                progressSequence,
                producerHeartbeatAt,
                elapsedSeconds,
                stillProcessing: Boolean(active) && elapsedSeconds >= 60 &&
                    ['queued', 'working', 'retrying'].includes(status) &&
                    current - heartbeatAt <= 20_000,
                cancellable: Boolean(active) && !cancelPromise &&
                    ['queued', 'working', 'retrying'].includes(status)
            });
        };
        return Object.freeze({ start, restore, progress, complete, fail, cancel, presentation });
    }

    function describeCommittedArticleRestore(result = {}) {
        if (result.success === true || result.committed !== true ||
            result.retryable !== false) return null;
        const status = String(result.postCommitStatus || '');
        let message;
        if (result.persistenceCommitted === true && result.workspaceApplied === false) {
            message = '恢复数据已提交到浏览器，但页面已有变化，未覆盖当前页面或草稿；请先保留当前编辑，再核对本机数据。';
        } else if (status === 'panel-draft-retained') {
            message = '恢复已提交，但侧栏出现新的编辑，已保留当前草稿并暂停刷新；请先保存草稿再核对恢复结果。';
        } else if (status === 'in-page-commit-failed') {
            message = '恢复已进入提交阶段，但页面应用结果无法确认；请勿再次执行恢复。';
        } else if (status === 'manual-proof-failed') {
            message = '恢复内容已应用，但人工标注状态校验失败，后续持久化未执行；请勿再次执行恢复。';
        } else if (status === 'target-changed-after-commit') {
            message = '恢复内容已应用，但页面随后发生变化，后续持久化未执行；请勿再次执行恢复。';
        } else if (status === 'workspace-commit-failed') {
            message = '恢复已进入工作区应用提交阶段，但提交失败且可能已部分写入；请勿再次执行恢复。';
        } else if (status === 'target-changed-after-persistence') {
            message = '恢复内容已应用并已持久化，但页面随后发生变化，恢复回执尚未登记；请勿再次执行恢复。';
        } else if (status === 'receipt-registration-failed') {
            message = '恢复内容已应用并已持久化，但恢复回执登记失败；请勿再次执行恢复。';
        } else if (status === 'target-changed-after-receipt') {
            message = '恢复内容已应用并已持久化，回执也已登记，但页面在提交后发生变化；请勿再次执行恢复。';
        } else if (status === 'archive-background-commit-failed') {
            message = '恢复内容已应用且页面回执已登记，但本地档案提交失败；请勿再次执行恢复。';
        } else if (status === 'workspace-background-commit-failed') {
            message = '恢复内容已应用且页面回执已登记，但本地工作区的后台提交失败；请勿再次执行恢复。';
        } else if (status === 'content-reinitialize-proof-failed') {
            message = '恢复内容与本地档案已提交，但页面重建后的身份校验失败；请勿再次执行恢复。';
        } else if (result.durableFigureWorkspace !== true) {
            message = '恢复内容已应用，但图解工作区持久化失败；请勿再次执行恢复。';
        } else if (result.receiptRegistered !== true) {
            message = '恢复内容已应用并已持久化，但恢复回执登记失败；请勿再次执行恢复。';
        } else {
            message = '恢复内容已应用，但提交后状态异常；请勿再次执行恢复。';
        }
        return Object.freeze({ committed: true, message, type: 'error' });
    }

    return Object.freeze({
        monitorVisibleTab,
        getCategoryEntry,
        getCurrentViewCategoryEntries,
        getMoreCategoryGroups,
        getAvailableCategoryEntries,
        translateUnifiedRegexCategories,
        shouldApplyRegexSnapshot,
        resolveRegexDetailsAtomically,
        runManualClear,
        createInFlightActionGuard,
        createLatestStateRefresher,
        getPublicRouteSummaryRows,
        createLiteratureNotePaperMetaProjection,
        applyLiteratureNotePaperMetaProjection,
        createAsyncIntentQueue,
        runSavedMutation,
        runFigurePanelHeaderFieldsMutation,
        shouldApplyPreparedResult,
        markLiteratureNoteFieldUpdated,
        applyLiteratureNoteAutofillResult,
        literatureNoteTemplateSignaturePayload,
        validateLiteratureNoteGenerationReceipt,
        applyLiteratureNoteManualInput,
        describeLiteratureNoteFieldEvidence,
        createLiteratureNoteEvidenceFocusTarget,
        applyLiteratureNoteEvidenceElementState,
        createLiteratureNoteAutofillSummary,
        updateLiteratureNoteRenderedFields,
        createContextRevisionGuard,
        createLiteratureNoteDeltaChunks,
        applyLiteratureNoteRetryOverlay,
        persistLiteratureNoteWorkspacePending,
        scheduleContextSyncAfterDrain,
        createLiteratureNotePersistenceCoordinator,
        flushLiteratureNoteBeforeContextLeave,
        describeCommittedArticleRestore,
        describePdfSemanticFocusResult,
        describeLiteratureNoteSourceFocusResult,
        createLiteratureNoteSourceFocusCoordinator,
        createPdfSemanticFocusCoordinator,
        semanticArticleStructureEventSignature,
        createArticleStructureRefreshCoordinator,
        mechanismGenerationOwnData,
        mechanismChainFingerprint,
        createMechanismOperationId,
        createEvidenceFirstMechanismPopupRequest,
        isSeedableMechanismGenerationResult,
        mechanismGenerationBindingFromWorkspaceSnapshot,
        restoreMechanismGenerationControllerFromWorkspaceSnapshot,
        createMechanismGenerationUiController
    });
})();
// DOM-independent popup UI helpers: end

if (typeof module === "object" && module.exports) module.exports = PopupUiHelpers;
else globalThis.SciLLM.sidebarState = PopupUiHelpers;
