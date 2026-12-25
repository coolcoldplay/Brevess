// TRANS-055: local bilingual display only. Never rewrite or persist source nodes.
(function attach(root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.BrevessBilingualTranslationContent = api;
    if (root.document && root.chrome?.runtime?.id && root.top === root &&
        root.BrevessLocalTranslator?.createProvider && root.BrevessBilingualTranslation?.createController &&
        !root.__brevessBilingualTranslation && !root.__brevessTranslationAccessBound) {
        const applyMode = mode => {
            if (mode === 'normal') {
                root.__brevessBilingualTranslation ||= api.createPageTranslator({
                    document: root.document, window: root
                });
            } else {
                const previous = root.__brevessBilingualTranslation;
                root.__brevessBilingualTranslation = null;
                previous?.destroy();
            }
        };
        if (root.BrevessPageAccess?.observePage) {
            root.__brevessTranslationAccessBound = true;
            root.BrevessPageAccess.observePage(applyMode);
        } else applyMode('normal');
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory() {
    const UI = '[data-sci-plugin-ui],[data-sci-translation],.bv-offline-translation';
    // Exclude only identified translated output, never generic .notranslate source text.
    const FOREIGN_TRANSLATION = '.immersive-translate-target-wrapper,[data-immersive-translate-translation-element-mark="1"]';
    const INTERACTIVE = 'a[href],button,input,textarea,select,summary,[role="button"],[role="link"],[role="menuitem"]';
    const OMIT_TEXT = UI + ',' + FOREIGN_TRANSLATION + ',script,style,template,noscript,input,textarea,select,button,math,.MathJax,.katex,[role="math"]';
    const OMIT_SOURCE = OMIT_TEXT + ',nav,footer,form,aside,[role="navigation"],' +
        '[role="dialog"],[role="menu"],[role="status"],[role="progressbar"],#loadingMetrics,' +
        '[role="doc-bibliography"],[contenteditable]:not([contenteditable="false"]),' +
        '#references,.references,.ref-list,[id^="ref-list"],.c-article-references,' +
        'math,.MathJax,.katex,[role="math"],svg,canvas,pre,code';
    const READING = 'article,main,[role="main"],#main-content,#content,#article-body,#body,.Body,' +
        '.article-body,.articleBody,.article__body,.article__sections,.article-content,' +
        '.article-section__content,.c-article-body,.abstract-content,.highwire-markup,' +
        '.widget-ArticleFulltext,.hlFld-Fulltext,#artText,.JournalFullText,.art-text,' +
        '#pnlArticleContent,.bodySection,.article-full-text,.o-article-body';
    const SEMANTIC_CANDIDATE = 'p,h1,h2,h3,h4,h5,h6,figcaption,.fig-caption,.figure-caption,' +
        '.c-article-section__figure-caption,.figcaption,.caption,.article-title,.c-article-title,.title-text,' +
        '[role="paragraph"],[role="heading"],.para,.paragraph,.section-paragraph,.html-p,' +
        '.section-title,.section__title,.article-section-title,.c-article-section__title';
    // Reading extraction has already identified these DIVs as paragraphs. Publisher
    // IDs cover the same source before extraction or focus-layout markers arrive.
    const CANDIDATE = SEMANTIC_CANDIDATE + ',div[data-sci-llm-paragraph-id],div[id^="p"],div[id^="fspara"]';
    // Translate each block's own inline prose and handle nested blocks separately.
    const PAGE_BLOCK = SEMANTIC_CANDIDATE + ',body,main,article,section,div,header,footer,nav,aside,' +
        'li,dt,dd,blockquote,address,td,th,caption,summary,legend,label,button,' +
        'nav a,header a,footer a,[role="navigation"] a,[role="button"],[role="listitem"]';
    // Author bylines are often nested buttons, names, affiliations and hidden popovers.
    // Keep the publisher's compact interactive header intact in full-page mode.
    const BYLINE = '[property~="author"],[itemprop~="author"],[rel~="author"],a[href^="mailto:"],' +
        '.contributors,.c-article-author-list,.author-group,.core-authors,.byline';
    const referenceTools = globalThis.BrevessTranslationSource?.referenceTools || '.c-article-references__links';
    const PAGE_OMIT_TEXT = UI + ',' + BYLINE + ',' + referenceTools + ',' + FOREIGN_TRANSLATION + ',script,style,template,noscript,input,textarea,select,' +
        'iframe,object,embed,svg,canvas,pre,code,[role="dialog"],' +
        '[role="status"],[role="progressbar"],#loadingMetrics,[contenteditable]:not([contenteditable="false"])';
    // Skip formulae as independent blocks while preserving them inside sentences.
    const PAGE_OMIT = PAGE_OMIT_TEXT + ',math,.MathJax,.katex,[role="math"]';
    const PAGE_BOUNDARY = PAGE_BLOCK + ',' + PAGE_OMIT_TEXT;
    // Standalone identifiers stay readable as-is. Prose containing an identifier
    // still goes through the translator.
    const PAGE_IDENTIFIER = /^(?:https?:\/\/\S+|(?:doi:\s*)?10\.\d{4,9}\/\S+|(?:\.(?:pdf|tiff?|png|jpe?g|svg|csv|xlsx?)|TIFF?|PNG|JPEG|PDF)(?:\s+\.(?:pdf|tiff?|png|jpe?g))?)$/iu;
    function readSourceText(element) {
        if (globalThis.BrevessTranslationSource?.readSourceText) {
            return globalThis.BrevessTranslationSource.readSourceText(element, {
                allowHiddenRoot: element?.matches?.('.full-view-snippet') === true
            });
        }
        const parts = [];
        const stack = [element];
        while (stack.length) {
            const node = stack.pop();
            if (node.nodeType === 3) { parts.push(node.nodeValue || ''); continue; }
            if (node.nodeType !== 1 || node.matches?.(OMIT_TEXT)) continue;
            if (node.tagName === 'BR') { parts.push(' '); continue; }
            const children = node.childNodes || [];
            for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
        }
        return parts.join('').replace(/\s+/gu, ' ').trim();
    }
    function readSourceProjection(element, pageBlock = false) {
        return globalThis.BrevessTranslationSource?.extractSource?.(element, {
            allowHiddenRoot: element?.matches?.('.full-view-snippet') === true,
            ...(pageBlock ? { excludeDescendants: PAGE_BOUNDARY, allowButtonRoot: true } : {})
        }) || {text:readSourceText(element)};
    }
    function sameScientificContext(a, b) {
        a ||= []; b ||= [];
        return a.length === b.length && a.every((span,index) => {
            const other = b[index];
            return other && span.sourceStart === other.sourceStart && span.sourceEnd === other.sourceEnd &&
                span.text === other.text && span.displayText === other.displayText && span.script === other.script;
        });
    }
    function sourceMatches(record) {
        const source = readSourceProjection(record.element, record.pageBlock);
        return source.text === record.text && sameScientificContext(source.scientificContext, record.scientificContext);
    }
    function localTranslationErrorMessage(error) {
        const code = typeof error === 'string' ? error : error?.code || error?.name || '';
        const messages = {
            API_UNAVAILABLE: '此浏览器未向扩展提供逐段翻译。可以在浏览器菜单翻译整页，或用 Chrome、Edge 打开本文进行双语阅读。',
            LANGUAGE_UNAVAILABLE: '浏览器暂未提供本地英译中资源，请检查模型与浏览器状态。',
            NATIVE_UNAVAILABLE: '浏览器暂时无法启动本机英译中翻译。',
            BROWSER_SETUP_REQUIRED: '首次使用需要在扩展页准备语言包。请点击“检查浏览器翻译组件”。',
            NATIVE_PAIR_REJECTED: '浏览器拒绝了英中翻译请求。请检查浏览器翻译组件，或使用浏览器菜单翻译整页。',
            MODEL_NOT_READY: '浏览器仍在检查设备或准备本地模型，自动重试后仍未就绪；可继续重试。',
            CAPABILITY_TIMEOUT: '浏览器能力检查超时，可继续重试；原文保持不变。',
            INITIALIZATION_TIMEOUT: '本地模型准备长时间无进展或超过时限，可继续重试。',
            TRANSLATION_POLICY_BLOCKED: '当前网页的权限策略阻止浏览器本地翻译。',
            TRANSLATION_CONTEXT_UNAVAILABLE: '当前页面不是安全上下文，浏览器未提供本地翻译权限。',
            USER_ACTIVATION_REQUIRED: '浏览器需要原网页上的操作；操作后会自动继续本地翻译。',
            NotAllowedError: '浏览器需要原网页上的操作或权限；操作后会自动继续本地翻译。',
            INITIALIZATION_FAILED: '本地英译中模型下载或初始化失败。请检查网络、可用磁盘空间及浏览器状态，关闭后重试；未调用云端服务。',
            TRANSLATION_FAILED: '当前段落的本地翻译失败，其他有效译文仍保留；可关闭后重试，未调用云端服务。',
            TRANSLATION_TIMEOUT: '本地翻译等待超时，已保留原文和已完成的部分译文；可关闭后重试。',
            EMPTY_TRANSLATION: '本地模型返回空译文，原文保持不变；可关闭后重试。',
            INVALID_TRANSLATION: '本地模型返回的译文异常，已保留原文；其他有效译文不受影响。',
            NOT_INITIALIZED: '本地翻译会话尚未初始化，请关闭后重新开启。',
            ABORTED: '本地翻译已取消。'
        };
        return messages[code] || '本地翻译失败；未调用云端服务。请关闭后重试。';
    }
    function documentIdentity(value) {
        // Match contentNavigationIdentity: fragments identify a position in the
        // same document, while the path and query still distinguish documents.
        try {
            const address = new URL(String(value || ''));
            address.hash = '';
            return address.href;
        } catch { return String(value || '').replace(/#.*/, ''); }
    }
    // The storage record is shared with chat, highlighting and display settings.
    // Compare only dependencies of the full-text route; do not retire a live
    // translator merely because another task saved its preferences. This is an
    // in-memory comparison only: credentials are never logged or persisted here.
    function translationSettingsIdentity(settings) {
        const plain = value => value && typeof value === 'object' && !Array.isArray(value);
        const stable = (value, depth = 0) => {
            if (depth > 32) throw new TypeError('Translation settings are too deeply nested.');
            if (!value || typeof value !== 'object') return value;
            if (Array.isArray(value)) return value.map(item => stable(item, depth + 1));
            return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key], depth + 1)]));
        };
        const encode = value => JSON.stringify(stable(value));
        // Older/unknown formats need the existing conservative invalidation.
        if (!plain(settings) || settings.version !== 6 || !plain(settings.taskPolicies)) return encode(settings);
        const policy = settings.taskPolicies.full_text_translation;
        if (!plain(policy)) return encode(settings);
        const mode = policy.mode;
        if (!['local', 'global', 'profile'].includes(mode)) return encode(settings);
        // Both current native and remote tasks are fixed en -> zh. UI language
        // is not their output language. Bind explicit task language fields too.
        if (mode === 'local') return encode({ mode, sourceLanguage: policy.sourceLanguage, targetLanguage: policy.targetLanguage });
        const profileId = String(mode === 'profile' ? policy.profileId || '' : settings.globalProfileId || '');
        const profile = Object.hasOwn(settings.profiles || {}, profileId) ? settings.profiles[profileId] : null;
        if (!plain(profile) || !plain(profile.config)) return encode({ mode, profileId, policy, profile, consentGranted: settings.consentGranted === true });
        const config = { ...profile.config };
        // The router validates the original profile before task overrides. Only
        // fields omitted below need these checks; all other config changes are
        // retained verbatim. Keep this independent of provider-registry loading
        // because the content world does not always include that helper.
        const defaultModel = String(config.model || '').trim();
        const defaultEffort = String(config.reasoningEffort || 'auto');
        const profileUsable = Boolean(defaultModel) &&
            (profile.providerId !== 'deepseek-harness' || defaultModel !== 'auto') &&
            (profile.providerId !== 'codex-local' || ['auto', 'low', 'medium', 'high', 'xhigh'].includes(defaultEffort)) &&
            (profile.providerId !== 'deepseek-harness' || ['auto', 'off', 'low', 'high', 'max'].includes(defaultEffort));
        if (!profileUsable) return encode(settings);
        // Mirror taskModelForProfile and resolveTaskProfile: these profile
        // defaults are replaced by the task's explicit model/reasoning policy.
        const taskModel = policy.modelProfileId === profileId &&
            (!policy.modelProviderId || policy.modelProviderId === profile.providerId) &&
            (policy.modelPresetId === undefined || policy.modelPresetId === String(config.presetId || ''))
            ? String(policy.model || '').trim() : '';
        if (taskModel) config.model = taskModel;
        delete config.thinking; delete config.reasoningEnabled; delete config.reasoningEffort;
        return encode({ mode, profileId, providerId: profile.providerId, config, policy,
            tokenPolicy: profile.tokenPolicy || {}, consentGranted: settings.consentGranted === true });
    }
    function localProgressStep(value = {}) {
        const phase = value.phase;
        if (phase === 'initializing' && value.retryAttempt > 0)
            return {stage:'checking', label:`正在复查本机英译中资源（${value.retryAttempt}/${value.retryLimit}）`};
        if (phase === 'rechecking') return {stage:'checking', label:'正在重新检查英译中语言包的安装状态'};
        if (phase === 'awaiting-gesture') return {stage:'gesture', label:'等待正文中的划选或按键'};
        if (phase === 'downloading' && Number.isFinite(value.progress) && value.progress > 0 && value.progress < 1)
            return {stage:'resources', label:'浏览器正在下载或解包英译中语言资源', ratio:value.progress};
        if (phase === 'initializing' || phase === 'downloading') {
            if (value.progress === 1 || value.availability === 'available')
                return {stage:'loading', label:'正在加载本机英译中模型'};
            return {stage:'resources', label:'正在请求英译中语言包，等待浏览器返回进度'};
        }
        if (phase === 'ready' || phase === 'glossary') return {stage:'glossary', label:'正在匹配本机词库与原文术语'};
        if (phase === 'queued' || phase === 'translating') {
            const total = value.totalLength, done = value.sourceEnd;
            return {stage:'text', label:phase === 'queued' ? '正在等待本机翻译队列' : '正在翻译所选文段',
                ...(total > 0 && Number.isFinite(done) ? {ratio:Math.min(1,Math.max(0,done/total)), done, total} : {})};
        }
        return {stage:'checking', label:'正在检查浏览器的英译中接口和语言包'};
    }

    // Only measured advances in the same stage contribute to a time estimate.
    function localProgressClock(now = Date.now) {
        let stage = '', samples = [];
        return function measure(step) {
            const time = now(), ratio = step.ratio, previous = samples.at(-1);
            if (step.stage !== stage || (Number.isFinite(ratio) && previous && ratio < previous.ratio)) samples = [];
            stage = step.stage;
            if (!Number.isFinite(ratio) || ratio <= 0 || ratio >= 1) return null;
            if (!samples.length || ratio > samples.at(-1).ratio) {
                if (samples.length && time-samples.at(-1).time > 12000) samples = [];
                samples.push({time,ratio});
                while (samples.length > 1 && time-samples[0].time > 12000) samples.shift();
            }
            const first = samples[0], last = samples.at(-1);
            if (last.ratio-first.ratio < .03 || last.time-first.time < 1500 || time-last.time > 8000) return null;
            return Math.ceil((1-ratio)*(last.time-first.time)/(last.ratio-first.ratio)/1000);
        };
    }
    function createPageTranslator({ document, window: view = document.defaultView,
        provider: suppliedProvider, createController = view.BrevessBilingualTranslation?.createController } = {}) {
        const pageId = view.crypto?.randomUUID?.() || String(Date.now()) + '-' + Math.random();
        let standaloneLifecycle = 0, activeDocumentBinding = null;
        let url = documentIdentity(document.location.href);
        let state = { enabled: false, active: false, mode: 'off', phase: 'idle', availability: '', progress: 0,
            completed: 0, total: 0, error: '', errorCode: '', errorDetails: null, url, pageId };
        let epoch = 0, serial = 0, initializing = null, destroyed = false;
        let selectionPreparation = null, readerPreparation = null, navigationTimer = null;
        let readerWarmState = 'idle', pendingPdfActivation = null;
        const isPdfReader = view.location?.protocol === 'chrome-extension:' && view.location.pathname === '/pdf-reader.html';
        const extensionId = view.chrome?.runtime?.id;
        function liveContext() {
            if (!extensionId) return true;
            try { return view.chrome?.runtime?.id === extensionId; }
            catch { return false; }
        }
        function supportsSetup() {
            try { return !!view.chrome?.runtime?.getURL?.('')?.startsWith('chrome-extension:'); }
            catch { return false; }
        }
        const isReaderActive = () => view.__brevessPageToolsReaderActivated === true || isPdfReader;
        let scanTimer = null, publishTimer = null, pruneTimer = null, notice = null;
        let mutationObserver = null, intersectionObserver = null;
        const records = new Map(), elements = new WeakMap(), anchors = new WeakMap(), scans = new Map();
        const selectedSources = new Set(), displaySources = new WeakMap();
        // Updating the extension replaces its isolated world, but not the DOM.
        // Old output has no source binding or input handlers in this instance.
        // Remove only our own decorations, never publisher or offline text.
        function clearOrphanDisplays(root) {
            for (const el of root.querySelectorAll?.('.sci-translation-notice[data-sci-plugin-ui][data-brevess-translation-ui]') || []) {
                if (el !== notice) el.remove();
            }
            const selector = 'span[data-sci-plugin-ui][data-sci-translation]:is(.sci-bilingual-translation,.sci-bilingual-pending,.sci-bilingual-error)';
            for (const output of root.querySelectorAll?.(selector) || []) {
                if (!displaySources.has(output) && !output.closest?.('.bv-offline-translation')) output.remove();
            }
        }
        if (!isPdfReader) clearOrphanDisplays(document);
        const sentenceApi = view.BrevessTranslationSource || globalThis.BrevessTranslationSource;
        const pairColor = 'brevess-bilingual-pair';
        let readingPair = null, hoverFrame = 0;
        let wholePageScope = false;
        const standaloneTranslationAllowed = () => liveContext() && (view.__brevessPageToolsReaderActivated === true ||
            view.__brevessPageToolsPreferences?.pageTranslation !== false);
        const selectionTasks = new Set();
        const paragraphTasks = new Map();
        let pageTask = null, taskSequence = 0;
        let scope = null, resuming = false;
        let hiddenSources = new WeakSet(), hoveredSource = null, altSource = null, hoverPoint = null;
        const checkpointApi = view.BrevessTranslationCheckpoint || globalThis.BrevessTranslationCheckpoint ||
            (typeof require === 'function' ? require('./core/translation-checkpoint.js') : null);
        const translationBridge = view.__brevessTranslationTasks || (!suppliedProvider && view.chrome?.runtime?.id
            ? view.BrevessLocalTranslator?.createRuntimeBridge?.({ runtime: view.chrome.runtime }) : null);
        let checkpoints = new Map(), acknowledgedResults = new Map(), persistenceTail = Promise.resolve(), checkpointRevision = 0, checkpointRevisionKey = null;
        const knownSources = new Map();
        let noticeDismissed = false, translationsHidden = false;
        let lastEngineSignature = checkpointApi?.LOCAL_SIGNATURE || 'browser-translator:en:zh:validated-prefix-v2';
        let settingsPreparation = null, settingsEpoch = 0;
        let settingsResumption = null;
        const engineSignature = () => provider?.getState?.().engineSignature || lastEngineSignature;
        function captureBinding() {
            let binding;
            try { binding = translationBridge?.capture?.() || view.__brevessLocalTranslationTaskNotifications?.capture?.(); } catch { /* Optional bridge. */ }
            // The always-injected translator owns this nonce before content.js
            // exists. Background still verifies the browser's tab/frame/document.
            const pdf = view.__brevessPdfBilingualReading && view.__brevessNativePdfDocument;
            const hash = pdf?.structure?.documentHash;
            let pageUrl = binding?.pageUrl || url;
            if (hash && !/^https?:/i.test(pageUrl)) pageUrl = 'brevess-pdf:sha256:' + hash.replace(/^sha256:/i,'');
            return { ...(binding || { documentIdentity: pageId, workspaceLifecycle: standaloneLifecycle }), navigationIdentity: documentIdentity(document.location.href),
                pageUrl, pageId, ...(hash ? {documentHash:hash,pdfGeneration:pdf.documentGeneration} : {}) };
        }
        function matchesIdentity(expected, binding = captureBinding()) {
            if (typeof expected === 'string') return documentIdentity(expected) === binding.navigationIdentity;
            if (!expected || typeof expected !== 'object') return false;
            const keys = Object.keys(expected);
            return keys.length > 0 && keys.every(key => Object.hasOwn(binding, key) && expected[key] === binding[key]);
        }
        function checkpointIdentity(key, text, signature = engineSignature(), context) { return JSON.stringify([key, text, signature, ...(context?.length ? [context] : [])]); }
        function exportIdentity(key, text, context) { return JSON.stringify([key, text, ...(context?.length ? [context] : [])]); }
        function revisionIdentity(binding, signature) { return JSON.stringify([checkpointApi?.stableBinding(binding) || binding, signature]); }
        function observeRevision(binding, signature, revision) {
            const key = revisionIdentity(binding, signature);
            checkpointRevision = key === checkpointRevisionKey ? Math.max(checkpointRevision, revision) : revision;
            checkpointRevisionKey = key;
        }
        function articleTerms() {
            return view.__brevessLocalTranslationTaskNotifications?.articleTerms?.() || null;
        }
        function reusableCheckpoint(entry) {
            // RC16 stored bundled and browser output under the same signature.
            // Keep history and edits while regenerating unlabelled automatic text
            // when the reader asks the current browser engine for a translation.
            return entry && (entry.manuallyEdited || provider?.getState?.().mode !== 'local' ||
                (entry.localEngine === 'browser' && (entry.termRevision || '') === (articleTerms()?.termRevision || '')));
        }
        function confirmedEntry(record, userEdit = false) {
            const saved = record.checkpoint;
            if (!userEdit || !saved || !record.translation?.isConnected) return saved;
            const displayed = record.translation.textContent;
            if (record.lastPaintedText !== undefined && displayed !== record.lastPaintedDisplay && displayed !== saved.translatedText && typeof displayed === 'string' && displayed.trim()) {
                record.checkpoint = { ...saved, translatedText: displayed, manuallyEdited: true };
                record.persisted = false;
                if (record.reused) { record.reused = false; reusedCount--; }
                checkpoints.set(checkpointIdentity(record.checkpoint.sourceKey, record.text, record.checkpoint.engineSignature, record.scientificContext), { ...record.checkpoint });
                cachedResults.set(record.element, { url, text: record.text, ...record.checkpoint, persisted: false });
            }
            return record.checkpoint;
        }
        function remember(record, translatedText, sourceEnd) {
            if (!checkpointApi || !record.sourceKey) return Promise.resolve();
            const existing = confirmedEntry(record);
            if (existing?.manuallyEdited) {
                if (record.persisted === true) return Promise.resolve();
                if (record.persistencePending && record.persistenceEpoch === epoch && record.persistenceEntry === existing) return record.persistence;
                return persistRecord(record, existing);
            }
            const entry = checkpointApi.normalizeEntry({ sourceKey: record.sourceKey, sourceText: record.text, scientificContext: record.scientificContext,
                translatedText, sourceStart: 0, sourceEnd, confirmed: true,
                ...(provider?.getState?.().mode === 'local' ? {localEngine:'browser', termRevision:record.termRevision} : {}),
                sourceLanguage: 'en', targetLanguage: 'zh', engineSignature: engineSignature() });
            if (!entry) return Promise.resolve();
            // Final output repeats the last validated progress snapshot. Reuse
            // its exact ACK instead of writing the same whole-page checkpoint
            // twice; failed or retired writes still need a fresh persistence.
            if (existing && JSON.stringify(existing) === JSON.stringify(entry)) {
                if (record.persisted === true) return Promise.resolve();
                if (record.persistencePending && record.persistenceEpoch === epoch && record.persistenceEntry === existing) return record.persistence;
            }
            record.checkpoint = entry;
            checkpoints.set(checkpointIdentity(entry.sourceKey, entry.sourceText, undefined, entry.scientificContext), entry);
            return persistRecord(record, entry);
        }
        function persistRecord(record, entry) {
            cachedResults.set(record.element, { url, text: record.text, ...entry, persisted: false });
            const token = epoch;
            record.persisted = false; record.persistencePending = true; record.persistenceError = false; record.persistenceEntry = entry; record.persistenceEpoch = token;
            if (current(token)) {
                if (state.enabled && !pageTask) pageTask = beginTask('全文翻译');
                update({ ...scopeProgress(), ...(state.enabled && !state.paused ? { phase: 'translating', progress: Math.min(.99, state.progress) } : {}) });
            }
            const operation = persistEntries([entry], record).then(committedEntries => {
                if (token !== epoch || destroyed) return;
                const committed = committedEntries?.[0] || entry;
                // Keep the last acknowledged revision even if the displayed draft changed while saving.
                acknowledgedResults.set(exportIdentity(committed.sourceKey, committed.sourceText, committed.scientificContext), { ...committed });
                if (record.checkpoint !== entry) return;
                if (committed.sourceKey !== entry.sourceKey) {
                    record.sourceKey = committed.sourceKey;
                    record.checkpoint = committed;
                    checkpoints.set(checkpointIdentity(committed.sourceKey, record.text, committed.engineSignature, record.scientificContext), committed);
                }
                record.persisted = true;
                if (entry.manuallyEdited && !record.reused) { record.reused = true; reusedCount++; }
                cachedResults.set(record.element, { url, text: record.text, ...record.checkpoint, persisted: true });
                notifySaved(record.pageBlock && state.enabled);
            }, error => {
                if (token === epoch && record.checkpoint === entry) record.persistenceError = true;
                throw error;
            }).finally(() => {
                if (record.persistence !== operation) return;
                record.persistencePending = false;
                if (current(token)) { update(scopeProgress()); maybeFinishPageTask(); }
            });
            record.persistence = operation;
            record.persistence.catch(() => {});
            return record.persistence;
        }
        function currentCheckpointEntry(record, entry) {
            const liveKey = checkpointApi.sourceKey(record.element);
            if (liveKey === entry.sourceKey) return entry;
            // A late publisher banner can shift every DOM path below it. Only the
            // same registered, connected source with its original text can move.
            const occupied = knownSources.get(liveKey);
            if (!liveKey || elements.get(record.element) !== record || !record.element.isConnected ||
                !sourceAnchor(record.element, undefined, record.pageBlock) || !sourceMatches(record) ||
                (occupied && occupied.element !== record.element && occupied.element.isConnected &&
                    checkpointApi.sourceKey(occupied.element) === liveKey)) {
                throw Object.assign(Error('Translation source changed before saving.'), { code: 'TRANSLATION_CONTEXT_STALE' });
            }
            knownSources.set(liveKey, record);
            return { ...entry, sourceKey: liveKey };
        }
        function persistEntries(entries, record) {
            if (!translationBridge?.writeCheckpoint || !entries.length) return Promise.resolve(entries);
            const binding = captureBinding(), signature = engineSignature();
            const token = epoch;
            persistenceTail = persistenceTail.catch(() => {}).then(async () => {
                if (token !== epoch || !matchesIdentity(binding) || signature !== engineSignature() || destroyed) throw Object.assign(Error('Translation save cancelled.'), { code: 'ABORTED' });
                try {
                    let batch = record ? [currentCheckpointEntry(record, entries[0])] : entries;
                    const write = () => translationBridge.writeCheckpoint(binding, signature, batch, {
                        expectedRevision: checkpointRevisionKey === revisionIdentity(binding, signature) ? checkpointRevision : 0 });
                    let saved;
                    try { saved = await write(); }
                    catch (error) {
                        if (error?.code !== 'TRANSLATION_CONTEXT_STALE' || !record || !current(token) || !matchesIdentity(binding)) throw error;
                        const rebound = currentCheckpointEntry(record, batch[0]);
                        if (rebound === batch[0]) throw error;
                        batch = [rebound];
                        saved = await write();
                    }
                    if (!matchesIdentity(binding) || signature !== engineSignature() || destroyed) return;
                    // A retired write can finish after same-document restart. Its ACK updates only the
                    // serial CAS cursor; the current epoch must save its own revision before completing.
                    observeRevision(binding, signature, saved.revision);
                    if (token !== epoch) return;
                    update({ checkpointPersistence: 'saved', checkpointError: '' });
                    return batch;
                } catch (error) {
                    if (token === epoch && matchesIdentity(binding) && !destroyed) update({ checkpointPersistence: 'failed', checkpointError: error?.code || 'TRANSLATION_CHECKPOINT_SAVE_FAILED' });
                    throw error;
                }
            });
            persistenceTail.catch(() => {});
            return persistenceTail;
        }
        async function restoreCheckpoints(token) {
            if (!translationBridge?.readCheckpoint || !checkpointApi) return;
            const binding = captureBinding(), signature = engineSignature();
            const saved = await translationBridge.readCheckpoint(binding, signature);
            if (!current(token) || !matchesIdentity(binding) || signature !== engineSignature()) return;
            if (saved?.version !== 1 || saved.engineSignature !== signature ||
                JSON.stringify(checkpointApi.stableBinding(saved.documentBinding)) !== JSON.stringify(checkpointApi.stableBinding(binding))) return;
            observeRevision(binding, signature, saved.revision);
            for (const value of saved.translations || []) {
                const entry = checkpointApi.normalizeEntry(value);
                if (entry?.engineSignature === signature && reusableCheckpoint(entry)) {
                    checkpoints.set(checkpointIdentity(entry.sourceKey, entry.sourceText, undefined, entry.scientificContext), entry);
                    acknowledgedResults.set(exportIdentity(entry.sourceKey, entry.sourceText, entry.scientificContext), { ...entry });
                }
            }
            update({ checkpointPersistence: 'saved', checkpointError: '' });
        }
        let displayRestoreGeneration = 0, pdfDisplayHistory = null;
        async function restoreSavedTranslations({ snapshot, expectedIdentity } = {}) {
            if (destroyed || state.active) return { restored: 0, skipped: true };
            checkNavigation();
            const generation = ++displayRestoreGeneration, token = epoch, binding = captureBinding();
            if (expectedIdentity && !matchesIdentity(expectedIdentity, binding)) throw Object.assign(Error('Translation history target changed.'), { code: 'TRANSLATION_CONTEXT_STALE' });
            const valid = () => !destroyed && !state.active && token === epoch && generation === displayRestoreGeneration && matchesIdentity(binding);
            let saved = snapshot;
            if (!saved) {
                if (!translationBridge?.readCheckpoint || !provider) return { restored: 0 };
                // Resolves the saved engine route only; never creates a model/session.
                await provider.availability();
                if (!valid()) return { restored: 0, stale: true };
                saved = await translationBridge.readCheckpoint(binding, engineSignature());
            }
            if (!valid()) return { restored: 0, stale: true };
            const stable = checkpointApi?.stableBinding(binding);
            if (!saved || saved.version !== 1 || !stable ||
                JSON.stringify(checkpointApi.stableBinding(saved.documentBinding)) !== JSON.stringify(stable)) {
                throw Object.assign(Error('Translation history belongs to another document.'), { code: 'TRANSLATION_CHECKPOINT_IDENTITY_MISMATCH' });
            }
            if (!Array.isArray(saved.translations) || saved.translations.length > 2000 || JSON.stringify(saved.translations).length > 2000000) {
                throw Object.assign(Error('Translation history exceeds its bound.'), { code: 'TRANSLATION_CHECKPOINT_LIMIT' });
            }
            bindControllerDocument();
            const entries = new Map(saved.translations.map(checkpointApi.normalizeEntry).filter(Boolean)
                .map(entry => [exportIdentity(entry.sourceKey, entry.sourceText, entry.scientificContext), entry]));
            if (!snapshot) observeRevision(binding, engineSignature(), saved.revision);
            if (!entries.size) return { restored: 0 };
            const samePdf = isPdfReader && binding.documentHash && pdfDisplayHistory?.hash === binding.documentHash &&
                pdfDisplayHistory.generation === binding.pdfGeneration && pdfDisplayHistory.identity === JSON.stringify(stable);
            // The reader can restore a local checkpoint before the article
            // snapshot. An older, partial article must not truncate that set.
            if (samePdf && snapshot && !pdfDisplayHistory.explicit) {
                for (const [key, entry] of pdfDisplayHistory.entries) {
                    if (reusableCheckpoint(entry) && (!entries.has(key) || (entry.manuallyEdited && !entries.get(key).manuallyEdited)))
                        entries.set(key, entry);
                }
            }
            const history = { entries, savedKeys: new Set([...entries.values()].map(entry => entry.sourceKey)), explicit: Boolean(snapshot) };
            let root = document;
            if (isPdfReader) {
                const firstDisplay = pdfDisplayHistory?.hash !== binding.documentHash || pdfDisplayHistory?.generation !== binding.pdfGeneration;
                pdfDisplayHistory = { ...history, hash: binding.documentHash, generation: binding.pdfGeneration, identity: JSON.stringify(stable) };
                root = document.querySelector('[data-brevess-pdf-bilingual]') ||
                    (firstDisplay && !translationsHidden && view.__brevessPdfBilingualReading?.open());
            }
            const restored = root ? paintSavedTranslations(root, history) : 0;
            update({ restoredTranslations: restored, checkpointPersistence: 'saved', checkpointError: '' });
            return { restored };
        }
        // Reflow is a view of confirmed page-local history. Preserve source
        // entries until the reader actually edits or retranslates a new row.
        const joinedPdfHistory = new WeakMap();
        function pdfReadingLayout(section, hash, generation, rows, legacy) {
            const history = pdfDisplayHistory;
            const key = checkpointApi.sourceKey(section);
            const currentHistory = history?.hash === hash && history.generation === generation &&
                view.__brevessNativePdfDocument?.structure?.documentHash === hash &&
                view.__brevessNativePdfDocument?.documentGeneration === generation;
            return checkpointApi.pdfReadingLayout(rows, legacy, (index, old) => {
                if (!currentHistory || !key || !old) return null;
                const context = checkpointApi.normalizeScientificContext(old.text, old.scientificContext);
                const entry = history.entries.get(exportIdentity(key + '/p:' + index, old.text, context));
                return entry && (history.explicit || reusableCheckpoint(entry)) ? entry : null;
            });
        }
        function bindJoinedPdfHistory(element, entry) {
            if (!pdfDisplayHistory || !entry) return;
            const sourceKey = checkpointApi.sourceKey(element);
            const normalized = checkpointApi.normalizeEntry({ ...entry, sourceKey });
            if (normalized) joinedPdfHistory.set(element, {components:entry.components, entry:normalized});
        }
        // An identical article snapshot can arrive after the local checkpoint.
        // Match every saved part by its contents, not by the snapshot object.
        function matchesPdfParts(joined, entries) {
            return joined?.components?.every(part => {
                const old = entries.get(exportIdentity(part.sourceKey,part.sourceText,part.scientificContext));
                return old && old.translatedText === part.translatedText && old.manuallyEdited === part.manuallyEdited &&
                    old.engineSignature === part.engineSignature && old.termRevision === part.termRevision &&
                    old.sourceEnd === part.sourceEnd && old.localEngine === part.localEngine;
            });
        }
        function restorePdfSection(section, hash, generation) {
            const history = pdfDisplayHistory;
            if (!isPdfReader || destroyed || state.active || !section.isConnected || !section.closest('[data-brevess-pdf-bilingual]') ||
                !history || history.hash !== hash || history.generation !== generation ||
                view.__brevessNativePdfDocument?.structure?.documentHash !== hash ||
                view.__brevessNativePdfDocument?.documentGeneration !== generation) return;
            const restored = paintSavedTranslations(section, history);
            if (restored) update({ restoredTranslations: (state.restoredTranslations || 0) + restored });
        }
        function paintSavedTranslations(root, { entries, savedKeys, explicit }) {
            let restored = 0;
            if (!isPdfReader) clearOrphanDisplays(root);
            for (const element of root.querySelectorAll(isPdfReader ? CANDIDATE : PAGE_BLOCK + ',' + CANDIDATE)) {
                const sourceKey = checkpointApi.sourceKey(element);
                const joined = isPdfReader && joinedPdfHistory.get(element);
                const fallback = joined && matchesPdfParts(joined, entries) && joined.entry;
                if (!savedKeys.has(sourceKey) && !fallback) continue;
                let pageBlock = false, anchor = sourceAnchor(element, false, false);
                let source = anchor && readSourceProjection(element);
                let entry = source && entries.get(exportIdentity(sourceKey, source.text, source.scientificContext));
                if (!entry && source && fallback && fallback.sourceKey === sourceKey &&
                    fallback.sourceText === source.text && sameScientificContext(fallback.scientificContext, source.scientificContext)) {
                    entry = fallback;
                }
                if (!entry && !isPdfReader) {
                    pageBlock = true;
                    anchor = sourceAnchor(element, false, true);
                    source = anchor && readSourceProjection(element, true);
                    entry = source && entries.get(exportIdentity(sourceKey, source.text, source.scientificContext));
                }
                if (!source) continue;
                const { text, scientificContext, appearance } = source;
                if (!entry || (!explicit && !reusableCheckpoint(entry))) continue;
                const existing = elements.get(element);
                // An explicit history display never overwrites an unsaved/manual edit.
                if (existing && (confirmedEntry(existing)?.manuallyEdited || existing.persisted === false ||
                    (existing.translation?.isConnected && existing.checkpoint?.translatedText === entry.translatedText &&
                        existing.checkpoint?.sourceEnd === entry.sourceEnd && existing.checkpoint?.engineSignature === entry.engineSignature &&
                        existing.checkpoint?.manuallyEdited === entry.manuallyEdited))) continue;
                if (existing) forget(existing);
                const record = { id: 'bilingual-' + (++serial), element, anchor, text, scientificContext, appearance, pageBlock, sourceKey, epoch,
                    priority: priority(anchor), foreground: false, translation: null,
                    checkpoint: { ...entry }, persisted: true, reused: !entry.partial || entry.manuallyEdited };
                if (record.reused) reusedCount++;
                records.set(record.id, record); elements.set(element, record); anchors.set(anchor, record);
                ensureNavigationMonitor();
                knownSources.set(sourceKey, { element, text, scientificContext, pageBlock });
                checkpoints.set(checkpointIdentity(sourceKey, text, entry.engineSignature, scientificContext), { ...entry });
                acknowledgedResults.set(exportIdentity(sourceKey, text, scientificContext), { ...entry });
                cachedResults.set(element, { url, text, ...entry, persisted: true });
                paintTranslation(record, entry.translatedText, { partial: entry.partial });
                restored++;
            }
            return restored;
        }
        // Weak keys tie cached results to the actual source node, not just matching text.
        // A closed reader can reuse completed results without retaining detached DOM.
        let cachedResults = new WeakMap(), reusedCount = 0;
        const now = () => view.performance.now();
        const schedule = callback => view.setTimeout(callback, 0);
        const isUi = node => Boolean((node?.nodeType === 1 ? node : node?.parentElement)?.closest?.(UI));
        const current = token => !destroyed && state.active && token === epoch && documentIdentity(document.location.href) === url &&
            (!activeDocumentBinding || matchesIdentity(activeDocumentBinding));
        const getState = () => ({ ...state, localPreparation:readerWarmState });
        const wallNow = () => view.Date?.now?.() ?? Date.now();
        function beginTask(label) {
            let binding = null;
            try { binding = view.__brevessLocalTranslationTaskNotifications?.capture?.() || null; } catch { /* Optional task observer. */ }
            return { taskId: `local-translation:${pageId}:${++taskSequence}`, label, startedAt: wallNow(), binding };
        }
        function finishTask(task, status, translationProgress) {
            if (!task || task.finished) return;
            task.finished = true;
            if (!task.binding) return;
            // The content bridge owns the nonce and rechecks source identity.
            // No source text, translated text or arbitrary provider errors enter metadata.
            try {
                const operation = view.__brevessLocalTranslationTaskNotifications?.emit?.({
                    taskId: task.taskId, label: task.label, status, translationProgress,
                    engine: '浏览器本地翻译', models: [], requests: 0,
                    elapsedMs: Math.max(0, wallNow() - task.startedAt),
                    inputTokens: null, outputTokens: null, totalTokens: null,
                    usageState: 'unavailable', missingUsageRequests: 0, estimated: false
                }, task.binding);
                operation?.catch?.(() => {});
            } catch { /* Notification delivery must not interrupt translation or cancellation. */ }
        }
        function finishParagraphTask(source, status) {
            const task = paragraphTasks.get(source);
            paragraphTasks.delete(source);
            finishTask(task, status);
        }
        let savedNoticeTimer = null;
        function notifySaved(batch) {
            if (batch) {
                if (savedNoticeTimer === null) savedNoticeTimer = view.setTimeout(() => notifySaved(false), 750);
                return;
            }
            if (savedNoticeTimer !== null) view.clearTimeout(savedNoticeTimer);
            savedNoticeTimer = null;
            view.dispatchEvent?.(new view.CustomEvent('brevess-translation-saved'));
        }
        function finishPageTask(status, progress) {
            if (savedNoticeTimer !== null) notifySaved(false);
            const task = pageTask;
            pageTask = null;
            finishTask(task, status, progress);
        }
        function finishPendingTasks(status) {
            finishPageTask(status);
            for (const source of paragraphTasks.keys()) finishParagraphTask(source, status);
        }
        function maybeFinishPageTask(value = controller?.getState?.()) {
            if (!pageTask || !state.active || !state.enabled || destroyed ||
                scans.size || scanTimer !== null || pruneTimer !== null || publishTimer !== null || initializing || resuming ||
                !value?.enabled || value.phase !== 'ready' || state.paused || !scope) return;
            const progress = scopeProgress();
            if (progress.pending !== 0) return;
            const failed = progress.failed > 0 || progress.unknown > 0 || progress.completed !== progress.total;
            update({ ...progress, phase: failed ? 'partial' : 'complete', progress: failed ? Math.min(.99, progress.total ? progress.completed / progress.total : 0) : 1 });
            const failedRecord = failed && [...scope.keys()].map(id => records.get(id))
                .find(record => record?.errorCode && ['failed', 'blocked', 'unknown', 'save-failed'].includes(record.entryStatus));
            finishPageTask(failed ? 'failed' : 'success', { total: progress.total, completed: progress.completed,
                cause: progress.saveFailed ? 'save' : progress.unknown ? 'receipt' :
                    failedRecord?.errorCode === 'TRANSLATION_TIMEOUT' ? 'timeout' :
                    failedRecord?.errorCode === 'TRANSLATION_FAILED' ? 'engine' : '' });
            if ([...records.keys()].some(id => !scope.has(id))) queuePublish();
        }
        function scopeProgress() {
            const result = { total: scope?.size || 0, completed: 0, pending: 0, failed: 0, retrying: 0, unknown: 0, blocked: 0, saving: 0, saveFailed: 0 };
            for (const [id, text] of scope || []) {
                const record = records.get(id);
                if (!record || record.text !== text) { result.failed++; result.blocked++; continue; }
                if (record.persisted === false && record.checkpoint?.manuallyEdited) {
                    if (record.persistencePending) { result.pending++; result.saving++; }
                    else if (record.persistenceError) { result.failed++; result.saveFailed++; }
                    else result.pending++;
                    continue;
                }
                if (record.reused || record.entryStatus === 'done') { result.completed++; continue; }
                const status = record.entryStatus || 'pending';
                if (['pending', 'translating', 'retrying', 'saving', 'cancelled'].includes(status)) result.pending++;
                if (['failed', 'blocked', 'unknown', 'save-failed'].includes(status)) result.failed++;
                if (record.retryBlocked) result.unknown++;
                if (status === 'retrying') result.retrying++;
                if (status === 'blocked') result.blocked++;
                if (status === 'saving') result.saving++;
                if (status === 'save-failed') result.saveFailed++;
            }
            return result;
        }
        function sendState() {
            try {
                const result = view.chrome?.runtime?.sendMessage({
                    type: 'BREVESS_TRANSLATION_STATE', state: getState()
                });
                result?.catch?.(() => {});
            } catch { /* Extension can be reloaded while the page remains open. */ }
        }
        let broadcastTimer = null;
        function update(patch) {
            const previousPhase = state.phase;
            state = { ...state, ...patch, url, pageId };
            if (state.active) ensureNavigationMonitor();
            if (state.phase === 'translating' && previousPhase === state.phase) {
                if (broadcastTimer === null) broadcastTimer = view.setTimeout(() => {
                    broadcastTimer = null;
                    if (!destroyed) sendState();
                }, 80);
                return;
            }
            if (broadcastTimer !== null) { view.clearTimeout(broadcastTimer); broadcastTimer = null; }
            renderNotice();
            sendState();
        }
        function errorText(error) {
            const code = typeof error === 'string' ? error : error?.code || error?.name || '';
            const messages = {
                NO_USABLE_PROFILE: '已保存的翻译专用模型不可用，请修正配置后继续。',
                LLM_NOT_READY: '请先保存可用模型配置并确认正文发送授权。',
                TRANSLATION_BRIDGE_UNAVAILABLE: '翻译后台暂不可用，已保留译文和原文。',
                TRANSLATION_ROUTE_INVALID: '翻译引擎配置身份无效，请检查已保存配置。',
                TRANSLATION_ROUTE_CHANGED: '本地术语词库已更新。请继续翻译以读取新词库。',
                TRANSLATION_ROUTE_STALE: '翻译模型配置已变化，请重新开启翻译。',
                TRANSLATION_CONTEXT_STALE: '当前文献或原文已变化，本次译文未提交。',
                TRANSLATION_OUTCOME_UNKNOWN: '本段请求完成状态未知，已阻止重复调用；等待原请求回执。',
                AUTH_INVALID: '翻译模型认证失败，请修正已保存的配置后继续。',
                QUOTA_EXHAUSTED: '翻译模型额度不足，已保留合格译文。',
                RATE_LIMITED: '翻译服务仍在限流，已保留译文和未完成段落。',
                TRANSLATION_RECOVERY_EXHAUSTED: '自动恢复已达到累计请求、重试或无进展上限，已保留合格译文。',
                TRANSLATION_CHECKPOINT_SAVE_FAILED: '译文已通过校验，但保存未成功；继续只重试保存。'
            };
            if (messages[code]) return messages[code];
            if (provider?.getState?.().mode && provider.getState().mode !== 'local') return '所选模型翻译失败，已保留有效译文和原文。';
            if (code === 'NATIVE_UNAVAILABLE') {
                const diagnostic = provider?.getState?.().diagnostic;
                const reason = diagnostic?.stage === 'capability' ? '浏览器报告本机英译中资源暂不可用。'
                    : '本机英译中会话启动失败' + (diagnostic?.name && diagnostic.name !== 'Error' ? `（${diagnostic.name}）` : '') + '。';
                return reason + (state.mode === 'paragraph' ? '可在原段落再按一次 Alt 重试。' : '可稍后继续翻译。');
            }
            return localTranslationErrorMessage(error);
        }
        let noticeTimer = null;
        function removeNotice() {
            if (noticeTimer !== null) view.clearTimeout(noticeTimer);
            noticeTimer = null;
            notice?.remove();
            notice = null;
        }
        function renderNotice(afterDelay = false) {
            if (!document.body || !liveContext()) { removeNotice(); return; }
            const phases = ['checking', 'awaiting-user', 'initializing', 'downloading', 'error', 'unavailable'];
            phases.push('paused', 'partial');
            if (noticeDismissed || !phases.includes(state.phase)) { removeNotice(); return; }
            // The chosen paragraph already has an inline spinner. Only show a
            // separate notice for a slow start, a download or an action.
            if (!afterDelay && !notice && state.mode === 'paragraph' &&
                ['checking','initializing'].includes(state.phase)) {
                if (noticeTimer === null) noticeTimer = view.setTimeout(() => {
                    noticeTimer = null;
                    renderNotice(true);
                }, 1000);
                return;
            }
            if (noticeTimer !== null) view.clearTimeout(noticeTimer);
            noticeTimer = null;
            try { paintNotice(); }
            catch (error) {
                // Page styles or a retired extension API must not stop the task.
                removeNotice();
                if (liveContext()) view.console?.warn?.('Brevess: translation notice unavailable', error?.name);
            }
        }
        function paintNotice() {
            if (!notice) {
                notice = document.createElement('section');
                notice.className = 'sci-translation-notice';
                notice.setAttribute('data-brevess-interface', '');
                notice.setAttribute('data-sci-plugin-ui', '');
                notice.dataset.brevessTranslationUi = '';
                notice.setAttribute('aria-label', 'Brevess 双语阅读');
                const text = document.createElement('span');
                text.className = 'sci-translation-notice-text';
                text.setAttribute('role', 'status'); text.setAttribute('aria-live', 'polite');
                const progress = document.createElement('progress');
                progress.className = 'sci-translation-progress';
                progress.max = 1; progress.setAttribute('aria-label', '本地翻译模型下载进度');
                const initialize = document.createElement('button');
                initialize.type = 'button'; initialize.className = 'sci-translation-initialize';
                initialize.addEventListener('click', () => {
                    // This call must stay synchronously inside the real page click.
                    void initializeFromPage();
                });
                const close = document.createElement('button');
                close.type = 'button'; close.className = 'sci-translation-dismiss';
                close.textContent = '×'; close.title = '仅收起提示，保留译文和翻译进度';
                close.setAttribute('aria-label', close.title);
                close.addEventListener('click', dismissNotice);
                const pauseButton = document.createElement('button');
                pauseButton.type = 'button'; pauseButton.className = 'sci-translation-pause';
                pauseButton.addEventListener('click', () => { if (state.paused) void resume(); else pause(); });
                const retry = document.createElement('button');
                retry.type = 'button'; retry.className = 'sci-translation-retry'; retry.textContent = '继续未完成翻译';
                retry.addEventListener('click', () => { void resume({ retryFailed: true }); });
                const hide = document.createElement('button');
                hide.type = 'button'; hide.className = 'sci-translation-hide';
                hide.addEventListener('click', () => hideTranslations(!translationsHidden));
                const setup = document.createElement('button');
                setup.type = 'button'; setup.className = 'sci-translation-setup';
                setup.textContent = '检查浏览器翻译组件';
                setup.addEventListener('click', () => {
                    void view.chrome.runtime.sendMessage({type:'BREVESS_OPEN_TRANSLATOR_SETUP', pageId})
                        .catch(() => update({error:'请刷新网页后重试。'}));
                });
                for (const button of [initialize, setup, pauseButton, retry, hide]) button.hidden = true;
                notice.append(text, progress, initialize, setup, pauseButton, retry, hide, close);
            }
            const singleParagraph = state.mode === 'paragraph' && !state.enabled;
            notice.dataset.scope = singleParagraph ? 'paragraph' : 'page';
            notice.dataset.phase = state.phase;
            const messages = {
                checking: '正在检查翻译引擎配置与可用性…',
                'awaiting-user': '首次使用请点击“开启本地翻译”，浏览器会准备英中语言包。',
                initializing: '正在初始化浏览器本地翻译模型…',
                downloading: '浏览器正在准备本地翻译资源：' + Math.round((Number(state.progress) || 0) * 100) + '%（需要时下载）',
                unavailable: state.error || '当前浏览器的本地英译中接口不可用，未启用云端翻译。',
                error: state.error || '本段翻译失败，已保留有效译文。',
                partial: state.error || '全文部分完成，已保留合格译文；请处理阻塞或保存失败后继续。',
                paused: state.configurationStale ? '翻译设置已更新，旧引擎已停止。已保留译文；点击继续后按已保存配置翻译未完成部分。'
                    : '翻译已暂停，已完成和部分译文均保留。'
            };
            notice.querySelector('.sci-translation-notice-text').textContent = messages[state.phase] || '';
            const diagnostic = provider?.getState?.().diagnostic;
            notice.querySelector('.sci-translation-notice-text').title = diagnostic ? [diagnostic.stage, diagnostic.name, diagnostic.message].filter(Boolean).join(' · ') : '';
            const progress = notice.querySelector('progress');
            const native = provider?.getState?.();
            const preparing = native?.mode === 'local' && ['checking','initializing','downloading'].includes(state.phase);
            progress.hidden = !preparing;
            if (preparing) {
                const step = localProgressStep({...native, phase:state.phase});
                notice.querySelector('.sci-translation-notice-text').textContent = step.label +
                    (Number.isFinite(step.ratio) ? ' · '+Math.floor(step.ratio*100)+'%' : '…');
                progress.setAttribute('aria-label', step.label);
                if (Number.isFinite(step.ratio)) progress.value = step.ratio; else progress.removeAttribute('value');
            }
            const button = notice.querySelector('.sci-translation-initialize');
            button.hidden = state.phase !== 'awaiting-user';
            button.textContent = '开启本地翻译';
            const setup = notice.querySelector('.sci-translation-setup');
            setup.hidden = !['error','unavailable','partial'].includes(state.phase) ||
                !['BROWSER_SETUP_REQUIRED','NATIVE_PAIR_REJECTED','CAPABILITY_TIMEOUT','INITIALIZATION_FAILED','INITIALIZATION_TIMEOUT','USER_ACTIVATION_REQUIRED'].includes(state.errorCode) ||
                !supportsSetup();
            const pauseButton = notice.querySelector('.sci-translation-pause');
            pauseButton.hidden = !state.active || (singleParagraph && !state.paused);
            pauseButton.textContent = state.paused ? '继续翻译' : '暂停翻译';
            const retry = notice.querySelector('.sci-translation-retry');
            retry.hidden = !state.active || !['error', 'partial'].includes(state.phase) || state.retrying > 0;
            retry.textContent = singleParagraph ? '重试翻译' : '继续未完成翻译';
            const hide = notice.querySelector('.sci-translation-hide');
            hide.hidden = singleParagraph || !records.size || !state.enabled;
            hide.textContent = translationsHidden ? '显示译文' : '隐藏译文';
            if (!notice.isConnected) document.body.appendChild(notice);
        }
        function providerState(value = {}) {
            if (value.phase === 'ready' && isReaderActive() && localProvider?.getState?.().phase === 'ready') readerWarmState = 'ready';
            if (!state.active && ['stopping', 'pending-receipt'].includes(state.phase)) {
                update({ stopPending: value.stopPending || 0, stopUnknown: value.stopUnknown || 0,
                    phase: value.stopPending > 0 ? 'stopping' : value.stopUnknown > 0 ? 'pending-receipt' : 'stopped' });
            }
            if (value.engineSignature && !state.configurationStale) lastEngineSignature = value.engineSignature;
            for (const task of selectionTasks) {
                if (!task.controller.signal.aborted) {
                    if (value.phase === 'ready' && localProvider?.getState?.().phase === 'ready') task.onNativeReady?.();
                    try { task.onState?.({ ...value }); } catch { /* Display listeners cannot break the provider. */ }
                }
            }
            if (!state.active || state.paused) return;
            const patch = {};
            if (Object.hasOwn(value, 'implementation')) patch.localImplementation = value.implementation;
            if (value.availability) patch.availability = value.availability;
            if (Object.hasOwn(value, 'error')) patch.errorCode = value.error || '';
            if (Object.hasOwn(value, 'diagnostic')) patch.nativeDiagnostic = value.diagnostic ? { ...value.diagnostic } : null;
            if (Number.isFinite(value.progress)) patch.progress = Math.max(0, Math.min(1, value.progress));
            if (['checking', 'initializing', 'downloading'].includes(value.phase) &&
                state.phase !== 'awaiting-user') patch.phase = value.phase;
            if (value.phase === 'ready' && state.phase !== 'awaiting-user') patch.phase = 'translating';
            update(patch);
        }
        const localProvider = suppliedProvider || view.BrevessLocalTranslator?.createProvider({
            Translator: view.Translator, onState: providerState, articleTerms
        });
        const provider = !suppliedProvider && translationBridge && view.BrevessLocalTranslator?.createTaskProvider
            ? view.BrevessLocalTranslator.createTaskProvider({ taskId: 'full_text_translation', localProvider,
                bridge: translationBridge, captureIdentity: captureBinding, isCurrent: matchesIdentity, onState: providerState })
            : localProvider;
        function probeSelectionAvailability() {
            // Capability inspection does not create a session or download a model.
            try { localProvider?.availability?.()?.catch?.(() => {}); } catch (_) { /* Explicit use reports errors. */ }
        }
        probeSelectionAvailability();
        function releaseSelectionPreparation() {
            const preparation = selectionPreparation;
            selectionPreparation = null;
            preparation?.abort();
        }
        function cancelReaderPreparation() {
            readerPreparation?.abort();
            readerPreparation = null;
            readerWarmState = 'idle';
        }
        function preloadForReader(event) {
            if (destroyed || !isReaderActive() || !localProvider || readerPreparation ||
                ['ready','on-demand','unavailable','disabled'].includes(readerWarmState)) return;
            if (readerWarmState === 'awaiting-gesture' && !isLocalGesture(event)) return;
            if (isPdfReader && !view.__brevessNativePdfDocument?.structure?.documentHash) return;
            const controller = new view.AbortController();
            readerPreparation = controller;
            readerWarmState = 'checking';
            const start = async () => {
                if (!provider?.getState?.().mode) await provider?.availability({signal:controller.signal});
                if (controller.signal.aborted) return;
                if (provider?.getState?.().mode !== 'local') { readerWarmState = 'disabled'; return; }
                readerWarmState = 'preparing';
                await localProvider.initialize({signal:controller.signal});
                if (!controller.signal.aborted) readerWarmState = 'ready';
            };
            void start().catch(error => {
                if (!controller.signal.aborted) readerWarmState = error.code === 'USER_ACTIVATION_REQUIRED'
                    ? 'awaiting-gesture' : ['API_UNAVAILABLE','LANGUAGE_UNAVAILABLE','TRANSLATION_POLICY_BLOCKED','TRANSLATION_CONTEXT_UNAVAILABLE'].includes(error.code)
                    ? 'unavailable' : 'on-demand';
            }).finally(() => { if (readerPreparation === controller) readerPreparation = null; });
        }
        function isLocalGesture(event) {
            if (!event?.isTrusted || view.navigator?.userActivation?.isActive !== true) return false;
            if (event.type === 'keydown') return !event.repeat && !event.isComposing && event.key !== 'Escape';
            return ['pointerdown','pointerup','click'].includes(event.type) && event.button === 0 && event.isPrimary !== false;
        }
        function continueReaderPreparation(event) {
            if (readerWarmState !== 'awaiting-gesture' || !isLocalGesture(event) ||
                event.type === 'pointerdown' || (event.type === 'keydown' && (event.shiftKey || event.isComposing)) ||
                document.activeElement?.closest?.('#sci-manual-toolbar[data-mode="note"]')) return;
            const selection = document.getSelection?.();
            if (selection && !selection.isCollapsed && /\p{Script=Han}/u.test(selection.toString())) return;
            preloadForReader(event);
        }
        // Native create() may require transient activation for the first download in this origin.
        // Use the existing reading gesture and keep the same translation request alive.
        function waitForSelectionGesture(task, resourcesPending) {
            const signal = task.controller.signal;
            return new Promise((resolve, reject) => {
                const listeners = new view.AbortController();
                let starting = false, probing = false, poll = null, finished = false;
                const finish = error => {
                    if (finished) return;
                    finished = true;
                    listeners.abort();
                    if (poll !== null) view.clearInterval(poll);
                    signal.removeEventListener('abort', cancel);
                    delete task.onNativeReady;
                    if (error) reject(error); else resolve();
                };
                const cancel = () => finish(Object.assign(Error('Selection cancelled'), {code:'ABORTED'}));
                if (signal.aborted) { cancel(); return; }
                signal.addEventListener('abort', cancel, {once:true});
                task.onNativeReady = () => finish();
                const start = async () => {
                    if (finished || starting) return;
                    starting = true;
                    try {
                        await localProvider.initialize({signal});
                        finish();
                    } catch (error) {
                        if (error.code !== 'USER_ACTIVATION_REQUIRED' || signal.aborted) finish(error);
                    } finally { starting = false; }
                };
                const resume = event => { if (isLocalGesture(event)) void start(); };
                for (const type of ['pointerdown','pointerup','click','keydown'])
                    document.addEventListener(type, resume, {capture:true, signal:listeners.signal});
                if (resourcesPending) {
                    // The browser's component updater may finish an earlier request independently.
                    poll = view.setInterval(async () => {
                        if (finished || starting || probing) return;
                        probing = true;
                        try {
                            if (await localProvider.availability({signal}) === 'available') await start();
                        } catch { /* A capability probe is advisory; the next reading gesture still works. */ }
                        finally { probing = false; }
                    }, 5000);
                }
                task.onState?.({phase:'awaiting-gesture'});
            });
        }
        function prepareSelection(event) {
            const modelState = localProvider?.getState?.();
            if (destroyed || selectionPreparation || provider?.getState?.().mode !== 'local' ||
                modelState?.phase === 'ready' || event?.isTrusted !== true ||
                !['mouseup', 'pointerup'].includes(event.type) || event.button !== 0 ||
                event.isPrimary === false ||
                event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
                view.navigator?.userActivation?.isActive !== true ||
                !['available', 'downloadable', 'downloading'].includes(modelState?.availability)) return;
            const target = event.target?.nodeType === 3 ? event.target.parentElement : event.target;
            if (!target?.closest || target.closest('a,button,input,textarea,select,[role="button"]') ||
                editable(target) || isUi(target)) return;
            if (!hoveredCandidate(target) && !target.closest('.pdf-native-text-layer')) return;
            const preparation = new view.AbortController(); selectionPreparation = preparation;
            ensureNavigationMonitor();
            // Retire this attempt, not a newer gesture's waiter. Cancellation or
            // failure must not exhaust cached-model preparation for the document.
            const settled = () => { if (selectionPreparation === preparation) selectionPreparation = null; };
            // The completed selection determines whether this gesture needs a translator.
            try { Promise.resolve(localProvider.initialize({ signal: preparation.signal })).then(settled, settled); }
            catch (_) { releaseSelectionPreparation(); }
        }
        async function translateSelection(text, { signal, onState, onProgress, scientificContext, selectionRevision, isCurrent } = {}) {
            const cancelled = () => Object.assign(new Error('Local selection translation cancelled.'), { code: 'ABORTED' });
            if (destroyed || signal?.aborted) throw cancelled();
            if (typeof text !== 'string' || !text.trim()) {
                throw Object.assign(new Error('Select text to translate.'), { code: 'EMPTY_SELECTION' });
            }
            checkNavigation();
            if (!selectionRevision && !localProvider) throw Object.assign(new Error('Official Translator unavailable.'), { code: 'API_UNAVAILABLE' });
            const identity = documentIdentity(document.location.href);
            const task = { controller: new AbortController(), onState:selectionRevision ? null : onState };
            const cancel = () => task.controller.abort();
            signal?.addEventListener('abort', cancel, { once: true });
            selectionTasks.add(task);
            ensureNavigationMonitor();
            const valid = () => !destroyed && !task.controller.signal.aborted &&
                identity === documentIdentity(document.location.href);
            let rejectAbort;
            const aborted = new Promise((resolve, reject) => { rejectAbort = () => reject(cancelled()); });
            task.controller.signal.addEventListener('abort', rejectAbort, { once: true });
            const run = async () => {
                if (selectionRevision) {
                    // Give just this live selection its own binding. Reuse the verified
                    // translation bridge, chunking, scientific spans and receipt ledger.
                    releaseSelectionPreparation();
                    if (!translationBridge || typeof isCurrent !== 'function' || !isCurrent()) throw cancelled();
                    const original = captureBinding();
                    const binding = {...original, kind:'selection', selectionRevision, selectionId:crypto.randomUUID()};
                    const current = () => valid() && isCurrent() && matchesIdentity(original);
                    const translator = view.BrevessLocalTranslator.createTaskProvider({taskId:'full_text_translation',
                        bridge:translationBridge, captureIdentity:()=>binding, isCurrent:current});
                    task.selection = {binding,current,text,scientificContext,translator};
                    const options = {signal:task.controller.signal};
                    await translator.initialize(options);
                    if (!current() || translator.getState().mode !== 'profile') throw cancelled();
                    return translator.translate(text,{...options, scientificContext, sourceKey:'selection',onProgress});
                }
                // Browser-only path for local selections and pinned hover previews.
                onState?.(localProvider.getState?.() || {phase:'checking'});
                const initialization = localProvider.initialize({ signal: task.controller.signal });
                // Register this consumer before retiring the pointerdown waiter.
                releaseSelectionPreparation();
                try { await initialization; }
                catch (error) {
                    if (!valid()) throw cancelled();
                    const pendingPack = ['downloadable','downloading'].includes(localProvider.getState?.().availability);
                    const transient = ['INITIALIZATION_TIMEOUT','MODEL_NOT_READY'].includes(error.code) ||
                        (error.code === 'NATIVE_UNAVAILABLE' && pendingPack);
                    if (transient) {
                        onState?.({phase:'rechecking'});
                        const availability = await localProvider.availability({signal:task.controller.signal});
                        if (!valid()) throw cancelled();
                        if (availability === 'unavailable') throw error;
                        try { await localProvider.initialize({signal:task.controller.signal}); }
                        catch (retryError) {
                            if (retryError.code !== 'USER_ACTIVATION_REQUIRED') throw retryError;
                            await waitForSelectionGesture(task, true);
                        }
                    } else if (error.code === 'USER_ACTIVATION_REQUIRED') {
                        await waitForSelectionGesture(task, localProvider.getState?.().availability === 'downloading');
                    } else { throw error; }
                }
                if (!valid()) throw cancelled();
                onState?.({phase:'glossary'});
                const result = await localProvider.translate(text, { signal: task.controller.signal, priority: 0, foreground: true, scientificContext,
                    onProgress(value) {
                        if (!valid()) return;
                        try { onProgress?.({ ...value }); } catch { /* Optional selection display observer. */ }
                    }
                });
                if (!valid()) throw cancelled();
                if (typeof result !== 'string' || !result.trim()) {
                    throw Object.assign(new Error('Empty local translation.'), { code: 'EMPTY_TRANSLATION' });
                }
                return result;
            };
            try { return await Promise.race([run(), aborted]); }
            finally {
                signal?.removeEventListener('abort', cancel);
                task.controller.signal.removeEventListener('abort', rejectAbort);
                selectionTasks.delete(task);
            }
        }
        const controller = typeof createController === 'function' && provider
            ? createController({
                provider, autoRecovery: true,
                onState(value = {}) {
                    if (!state.active || destroyed || state.configurationStale) return;
                    const patch = {};
                    for (const key of ['completed', 'total']) if (Number.isFinite(value[key])) patch[key] = value[key] + reusedCount;
                    for (const key of ['failed', 'pending', 'unknown', 'retrying', 'blocked', 'saving', 'saveFailed', 'attempts', 'retries']) if (Number.isFinite(value[key])) patch[key] = value[key];
                    if (['running', 'translating', 'ready', 'complete', 'completed', 'idle'].includes(value.phase) &&
                        !['awaiting-user', 'checking', 'initializing', 'downloading', 'error'].includes(state.phase)) patch.phase = 'translating';
                    if (scope) { Object.assign(patch, scopeProgress()); patch.progress = Math.min(.99, patch.total ? patch.completed / patch.total : 0); }
                    if (!pageTask && scope && patch.completed === patch.total && patch.pending === 0 && patch.failed === 0 && !resuming && !state.paused) {
                        patch.phase = 'complete'; patch.progress = 1;
                    }
                    update(patch);
                    maybeFinishPageTask(value);
                },
                onEntryState(entry, value = {}) {
                    const record = records.get(entry?.id);
                    if (!record || !current(record.epoch) || record.text !== entry.text ||
                        !record.element.isConnected || !record.anchor.isConnected) return;
                    if (record.entryVersion && entry.version < record.entryVersion) return;
                    record.entryVersion = entry.version;
                    record.entryStatus = value.status;
                    record.retryBlocked = entry.retryBlocked === true;
                    if (['pending', 'translating', 'retrying', 'saving'].includes(value.status)) paintPending(record);
                    else clearPending(record);
                },
                async onResult(entry, translatedText) {
                    const record = records.get(entry.id);
                    if (!record || !current(record.epoch) || record.text !== entry.text ||
                        !record.element.isConnected || !record.anchor.isConnected ||
                        !sourceMatches(record)) {
                        if (record && current(record.epoch) && record.text === entry.text) finishParagraphTask(record.element, 'cancelled');
                        throw Object.assign(Error('Translation source changed before saving.'), { code: 'TRANSLATION_CONTEXT_STALE' });
                    }
                    if (typeof translatedText !== 'string' || !translatedText.trim()) return;
                    const saved = remember(record, translatedText, entry.text.length);
                    paintTranslation(record, record.checkpoint?.translatedText || translatedText, { partial: record.checkpoint?.partial === true });
                    await saved;
                    if (!current(record.epoch) || !record.element.isConnected || !record.anchor.isConnected || !sourceMatches(record)) {
                        throw Object.assign(Error('Translation source changed after saving.'), { code: 'TRANSLATION_CONTEXT_STALE' });
                    }
                    finishParagraphTask(record.element, 'success');
                },
                onProgress(entry, value) {
                    const record = records.get(entry?.id);
                    if (!record || !current(record.epoch) || record.text !== entry.text || entry.version !== record.entryVersion ||
                        !record.element.isConnected || !record.anchor.isConnected || !sourceMatches(record) ||
                        typeof value?.translatedText !== 'string' || !value.translatedText.trim() ||
                        value.sourceStart !== 0 || !(value.sourceEnd > 0 && value.sourceEnd <= entry.text.length)) return;
                    record.termRevision = value.termRevision;
                    remember(record, value.translatedText, value.sourceEnd);
                    paintTranslation(record, record.checkpoint?.translatedText || value.translatedText, { partial: value.sourceEnd < entry.text.length });
                },
                onError(entry, error) {
                    const record = records.get(entry?.id);
                    if (!record || !current(record.epoch) || record.text !== entry.text ||
                        !record.element.isConnected || !record.anchor.isConnected ||
                        !sourceMatches(record)) {
                        if (record && current(record.epoch) && record.text === entry.text) finishParagraphTask(record.element, 'cancelled');
                        return;
                    }
                    if (entry.status === 'save-failed') {
                        // The translated paragraph is already visible. Report persistence once in the task UI.
                        clearPending(record); clearFailure(record);
                    } else paintFailure(record, error);
                    record.errorCode = error?.code || '';
                    if (!entry.recovering) finishParagraphTask(record.element, 'failed');
                    noticeDismissed = false;
                    update({ phase: 'error', error: entry.recovering ? error?.code === 'TRANSLATION_OUTCOME_UNKNOWN'
                        ? '正在查询已发请求的回执，已阻止重复推理。' : '正在自动继续未完成译文，合格译文和原文已保留。'
                        : entry.status === 'save-failed' ? '译文已通过校验，但保存未成功；继续只重试保存。' : errorText(error),
                        errorCode: error?.code || '', errorDetails: error?.translationDetails ? { ...error.translationDetails,
                            failures: (error.translationDetails.failures || []).map(value => ({ ...value })) } : null });
                }
            }) : null;
        let controllerDocumentKey = null;
        const bindControllerDocument = () => {
            const key = JSON.stringify(checkpointApi?.stableBinding(captureBinding()) || { url });
            if (controllerDocumentKey !== null && key !== controllerDocumentKey) {
                for (const record of [...records.values()]) forget(record);
                cachedResults = new WeakMap(); checkpoints = new Map(); acknowledgedResults = new Map(); knownSources.clear(); checkpointRevision = 0; checkpointRevisionKey = null; scope = null;
            }
            controllerDocumentKey = key; controller?.setDocument?.(key);
        };
        bindControllerDocument();
        async function confirmStopped() {
            await provider?.confirmStopped?.();
            return getState();
        }
        function removeSentenceTip(pair) {
            if (!pair) return;
            clearTimeout(pair.leaveTimer);
            clearTimeout(pair.revealTimer);
            pair.tip?.remove();
            pair.tip = null;
            for (const overlay of pair.sourceOverlays || []) overlay.remove();
            pair.sourceOverlays = [];
            if (pair.gutter) {
                pair.record.translation.style.removeProperty('--sci-original-gutter');
                pair.record.translation.classList.remove('sci-bilingual-with-gutter', 'sci-bilingual-gutter-left');
                pair.gutter = false;
            }
        }
        function leaveSentencePair(event) {
            const pair = readingPair;
            if (!pair || pair.tip?.contains(event.relatedTarget) || pair.record.translation.contains(event.relatedTarget)) return;
            if (isPdfReader && !pair.record.selectionSource) { clearSentencePair(); return; }
            clearTimeout(pair.leaveTimer);
            pair.leaveTimer = setTimeout(() => { if (readingPair === pair) clearSentencePair(); }, 180);
        }
        function showSentenceTip(pair, match, chineseRanges, pointer) {
            const tip = document.createElement('div');
            tip.className = 'sci-bilingual-source-tip';
            tip.dataset.sciPluginUi = '';
            tip.dataset.brevessTranslationUi = '';
            tip.lang = 'en'; tip.dir = 'auto'; tip.translate = false;
            tip.setAttribute('role', 'tooltip');
            // The inline reader's cue follows the pointer across sentences.
            // Its own box must not steal the next sentence's pointer event.
            if (!pair.record.selectionSource && !view.__brevessPdfBilingualReading) tip.style.pointerEvents = 'none';
            const {sourceStart, sourceEnd} = match;
            const {text, scientificContext} = pair.record;
            const notation = sentenceApi.sourceNotation(text, scientificContext, sourceStart, sourceEnd);
            const context = (scientificContext || []).filter(span =>
                span.sourceStart >= sourceStart && span.sourceEnd <= sourceEnd);
            sentenceApi.paintScientific(tip, notation, context);
            if (!tip.textContent.trim()) return;
            pair.tip = tip;
            tip.addEventListener('pointerenter', () => clearTimeout(pair.leaveTimer));
            tip.addEventListener('pointerleave', leaveSentencePair);
            const viewport = view.visualViewport;
            const left = (viewport?.offsetLeft || 0) + 8, top = (viewport?.offsetTop || 0) + 8;
            const right = left + (viewport?.width || view.innerWidth) - 16;
            const bottom = top + (viewport?.height || view.innerHeight) - 16;
            // Links, scientific notation and line wrapping can each split one sentence into many rectangles.
            const sentenceBounds = () => {
                const rects = chineseRanges.flatMap(range => [...range.getClientRects()]).filter(r =>
                    r.width > 0 && r.height > 0 && r.bottom > top && r.top < bottom && r.right > left && r.left < right);
                if (!rects.length) return null;
                return {
                    top: Math.max(top, Math.min(...rects.map(r => r.top))),
                    bottom: Math.min(bottom, Math.max(...rects.map(r => r.bottom))),
                    left: Math.max(left, Math.min(...rects.map(r => r.left))),
                    right: Math.min(right, Math.max(...rects.map(r => r.right)))
                };
            };
            let bounds = sentenceBounds();
            if (!bounds) { pair.tip = null; return; }
            const gap = 12;
            const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
            tip.style.width = Math.min(420, right-left) + 'px';
            tip.setAttribute('popover','manual');
            document.documentElement.append(tip);
            tip.showPopover?.();
            const need = Math.min(tip.scrollHeight + 2, (bottom-top)*0.5);
            const above = bounds.top-gap-top, below = bottom-bounds.bottom-gap;
            const position = (x,y,h) => {
                tip.style.maxHeight = h + 'px';
                tip.style.left = x + 'px'; tip.style.top = y + 'px';
                if (tip.scrollHeight > tip.clientHeight + 1) {
                    tip.style.pointerEvents = 'auto';
                    tip.tabIndex = 0;
                }
            };
            const width = tip.getBoundingClientRect().width;
            const x = clamp(pointer.clientX-width/3, left, right-width);
            const sideSpace = Math.max(right-bounds.right-gap, bounds.left-left-gap);
            if (below >= need || sideSpace < 160 && below >= 64 && below >= above) {
                position(x,bounds.bottom+gap,Math.min(need,below));
            } else if (above >= need || sideSpace < 160 && above >= 64) {
                tip.style.maxHeight = Math.min(need,above) + 'px';
                position(x,bounds.top-gap-tip.getBoundingClientRect().height,Math.min(need,above));
            } else {
                if (sideSpace < 160) {
                    // When the sentence fills the screen, reserve a margin opposite the pointer.
                    // Measure the actual text again because adding padding changes its line breaks.
                    const block = pair.record.translation, blockRect = block.getBoundingClientRect();
                    const visibleLeft = Math.max(left, blockRect.left), visibleRight = Math.min(right, blockRect.right);
                    const reserveLeft = pointer.clientX > (visibleLeft + visibleRight) / 2;
                    const clipped = reserveLeft ? visibleLeft - blockRect.left : blockRect.right - visibleRight;
                    const gutter = Math.min(240, (visibleRight - visibleLeft) * 0.42);
                    block.style.setProperty('--sci-original-gutter', clipped + gutter + 'px');
                    block.classList.toggle('sci-bilingual-gutter-left', reserveLeft);
                    block.classList.add('sci-bilingual-with-gutter');
                    pair.gutter = true;
                    bounds = sentenceBounds();
                    if (!bounds) { removeSentenceTip(pair); return; }
                }
                const spaceRight = right-bounds.right-gap, spaceLeft = bounds.left-left-gap;
                const onRight = spaceRight >= spaceLeft;
                const space = Math.max(spaceRight,spaceLeft);
                if (space < 28) { removeSentenceTip(pair); return; }
                tip.style.width = Math.min(420,space) + 'px';
                const sideWidth = tip.getBoundingClientRect().width;
                const height = Math.min(tip.scrollHeight+2,(bottom-top)*0.5);
                position(onRight ? bounds.right+gap : bounds.left-gap-sideWidth,
                    clamp(pointer.clientY-height/2,top,bottom-height),height);
            }
        }
        function dismissMovedPair(event) {
            if (readingPair?.tip?.contains(event.target?.nodeType ? event.target : null)) return;
            if (readingPair?.record.selectionSource) { clearSentencePair(); return; }
            if (!hoverPoint || hoverFrame || (!readingPair && !records.size)) return;
            hoverFrame = view.requestAnimationFrame(() => {
                hoverFrame = 0;
                const point = hoverPoint;
                if (!point || document.hidden || destroyed) return;
                const hit = document.elementFromPoint(point.x, point.y);
                if (hit && readingPair?.tip?.contains(hit)) return;
                if (isPdfReader && hit?.closest?.('.pdf-native-text-layer')) {
                    if (!hoverOriginalPdfSentence(hit,point,event.type !== 'pointermove')) clearSentencePair();
                    return;
                }
                const translation = hit?.closest('.sci-bilingual-translation');
                const record = elements.get(displaySources.get(translation));
                if (!record || record.translation !== translation) { clearSentencePair(); return; }
                hoverTranslationSentence(record, {clientX:point.x, clientY:point.y,
                    buttons:point.buttons || 0, pointerType:point.pointerType}, true);
            });
        }
        function clearSentencePair() {
            if (!readingPair) return;
            readingPair.observer?.disconnect();
            removeSentenceTip(readingPair);
            view.CSS?.highlights?.delete(pairColor);
            readingPair.record.translation.ownerDocument.defaultView?.CSS?.highlights?.delete(pairColor);
            readingPair = null;
        }
        function resetPdfReadingHover() {
            hoverPoint = null;
            if (hoverFrame) view.cancelAnimationFrame?.(hoverFrame);
            hoverFrame = 0;
            clearSentencePair();
        }
        function refreshPdfReadingHover(event) {
            const page = readingPair?.record.element.closest?.('[data-brevess-pdf-bilingual] > section');
            if (page && event.detail?.pageNumber && Number(page.dataset.page) !== event.detail.pageNumber) return;
            if (event.type === 'brevess:pdf-page-unmounted') {
                if (page) clearSentencePair();
            } else if (hoverPoint) dismissMovedPair(event);
        }
        function indexSentencePair(record, observe = true) {
            const element = record.translation;
            const source = record.selectionSource || readSourceProjection(record.element, record.pageBlock);
            if (source.text !== record.text || !source.segments) return null;
            const text = element.textContent, sourceEnd = record.partial ? record.checkpoint?.sourceEnd : source.text.length;
            if (!text || !sourceEnd) return null;
            // Manual edits may introduce inline elements. Index actual display nodes without replacing them.
            const walker = element.ownerDocument.createTreeWalker(element, 4);
            const nodes = new Map();
            let offset = 0, node;
            while ((node = walker.nextNode())) {
                nodes.set(node, offset); offset += node.length;
            }
            const citations = sentenceApi.citationPeriods(source);
            const targetCitations = sentenceApi.citationPeriods({text, segments: [...nodes].map(([node, textStart]) =>
                ({node, textStart, textEnd:textStart + node.length}))});
            let breaks = text === record.lastPaintedText ? record.sentenceBreaks || [] : [];
            if (breaks.length) {
                const ends = spans => new Set(spans.map(span => span.end));
                const enEnds = ends(sentenceApi.sentenceRanges(source.text.slice(0, sourceEnd), citations));
                const zhEnds = ends(sentenceApi.sentenceRanges(text, targetCitations));
                breaks = breaks.filter(cut => enEnds.has(cut.en) && zhEnds.has(cut.zh));
            }
            let en = 0, zh = 0;
            const matches = [];
            for (const cut of [...breaks, {en: sourceEnd, zh: text.length}]) {
                if (cut.en <= en || cut.zh <= zh || cut.en > sourceEnd || cut.zh > text.length) continue;
                for (const match of sentenceApi.alignSentences(source.text.slice(en, cut.en), text.slice(zh, cut.zh), citations, en, targetCitations, zh)) {
                    matches.push({start: zh + match.start, end: zh + match.end,
                        sourceStart: en + match.sourceStart, sourceEnd: en + match.sourceEnd,
                        sourceSpans: match.sourceSpans?.map(span => ({start: en + span.start, end: en + span.end}))});
                }
                en = cut.en; zh = cut.zh;
            }
            const observer = observe && view.MutationObserver ? new view.MutationObserver(() => {
                clearSentencePair();
                if (!record.selectionSource && record.translation.isConnected) dismissMovedPair({});
            }) : null;
            const options = {subtree: true, childList: true, characterData: true};
            observer?.observe(element, options);
            if (record.selectionSource) {
                for (const {node} of source.segments) observer?.observe(node, {characterData:true});
            } else observer?.observe(record.element, options);
            const hoverMatches = observe && !record.selectionSource
                ? sentenceApi.hoverSentenceMatches(source.text.slice(0, sourceEnd), text, matches, citations) : matches;
            return {record, nodes, matches, hoverMatches, segments: source.segments, observer,
                targetRanges: new Map(), active: null};
        }
        function sourceRangeForTranslation(range) {
            const translation = range.startContainer.parentElement?.closest('.sci-bilingual-translation');
            const record = elements.get(displaySources.get(translation));
            if (!record || record.translation !== translation || !record.element.isConnected ||
                !translation.contains(range.endContainer) || !sentenceApi?.alignSentences) return null;
            const pair = indexSentencePair(record, false);
            if (!pair?.nodes.has(range.startContainer) || !pair.nodes.has(range.endContainer)) return null;
            const start = pair.nodes.get(range.startContainer) + range.startOffset;
            const end = pair.nodes.get(range.endContainer) + range.endOffset;
            const spans = pair.matches.filter(match => match.start < end && start < match.end)
                .flatMap(match => match.sourceSpans || [{start:match.sourceStart, end:match.sourceEnd}])
                .sort((a, b) => a.start - b.start);
            if (!spans.length) return null;
            let last = spans[0].end;
            for (const span of spans.slice(1)) {
                if (span.start > last && record.text.slice(last, span.start).trim()) return null;
                last = Math.max(last, span.end);
            }
            const ranges = sentenceApi.sourceRanges(document, pair.segments, spans[0].start, last);
            if (!ranges.length) return null;
            const result = ranges[0];
            result.setEnd(ranges.at(-1).endContainer, ranges.at(-1).endOffset);
            return result;
        }
        function sourceSentenceVisible(ranges) {
            const viewport = view.visualViewport;
            const x = viewport?.offsetLeft || 0, y = viewport?.offsetTop || 0;
            const right = x + (viewport?.width || view.innerWidth), bottom = y + (viewport?.height || view.innerHeight);
            const root = document.documentElement;
            const rootStyle = view.getComputedStyle(root);
            const bodyOverflowOnViewport = rootStyle.overflowX === 'visible' && rootStyle.overflowY === 'visible'
                && rootStyle.contain === 'none';
            for (const range of ranges) {
                const source = range.startContainer.parentElement;
                if (!source || source.checkVisibility?.({opacityProperty:true,visibilityProperty:true}) === false) continue;
                let clipLeft=x, clipTop=y, clipRight=right, clipBottom=bottom;
                // Root overflow clips at the viewport, even after its own border box scrolls off screen.
                for (let parent=source.parentElement; parent && parent !== root; parent=parent.parentElement) {
                    if (parent === document.scrollingElement) continue;
                    const style=view.getComputedStyle(parent);
                    if (parent === document.body && bodyOverflowOnViewport && style.contain === 'none') continue;
                    if (style.overflowX==='visible' && style.overflowY==='visible') continue;
                    const bounds=parent.getBoundingClientRect();
                    if (style.overflowX!=='visible') {clipLeft=Math.max(clipLeft,bounds.left);clipRight=Math.min(clipRight,bounds.right);}
                    if (style.overflowY!=='visible') {clipTop=Math.max(clipTop,bounds.top);clipBottom=Math.min(clipBottom,bounds.bottom);}
                }
                for (const rect of range.getClientRects()) {
                    const l = Math.max(clipLeft, rect.left), r = Math.min(clipRight, rect.right);
                    const t = Math.max(clipTop, rect.top), b = Math.min(clipBottom, rect.bottom);
                    if (r<=l || b<=t || r-l < Math.min(5,rect.width) || b-t < rect.height * 0.5) continue;
                    // Hit testing also respects nested scrollports and sticky publisher headers.
                    for (const pos of [0.5, 0.15, 0.85]) {
                        const hit = document.elementFromPoint(l+(r-l)*pos,(t+b)/2);
                        if (hit && (source.contains(hit) || (hit.contains(source) && view.getComputedStyle(source).pointerEvents==='none'))) return true;
                    }
                }
            }
            return false;
        }
        function translationRanges(pair, match) {
            if (!pair.targetRanges.has(match)) {
                const ranges = [];
                for (const [node, base] of pair.nodes) {
                    const left = Math.max(0, match.start - base), right = Math.min(node.length, match.end - base);
                    if (right <= left) continue;
                    const range = node.ownerDocument.createRange();
                    range.setStart(node, left); range.setEnd(node, right);
                    ranges.push(range);
                }
                pair.targetRanges.set(match, ranges);
            }
            return pair.targetRanges.get(match);
        }
        function matchInLineSpacing(pair, x, y) {
            const block = pair.record.translation;
            if (!block.contains(block.ownerDocument.elementFromPoint(x,y))) return null;
            const lineHeight = parseFloat(block.ownerDocument.defaultView.getComputedStyle(block).lineHeight) || 0;
            let nearest = null, distance = Infinity;
            for (const match of pair.hoverMatches) {
                for (const range of translationRanges(pair, match)) {
                    for (const rect of range.getClientRects()) {
                        if (!rect.width || !rect.height || x < rect.left || x > rect.right) continue;
                        const dy = Math.abs(y - (rect.top + rect.bottom) / 2);
                        if (dy <= Math.max(lineHeight, rect.height) / 2 && dy < distance) {
                            nearest = match; distance = dy;
                        }
                    }
                }
            }
            return nearest;
        }
        function hoverOriginalPdfSentence(hit,point,viewportChanged) {
            if (point.buttons || point.modified || point.pointerType === 'touch' ||
                !view.CSS?.highlights || !view.Highlight || document.getSelection()?.isCollapsed === false ||
                hit.closest('[data-pdf-page-furniture],.brevess-pdf-dragging,[data-sci-plugin-ui],a,button')) return false;
            const span = hit.closest('.pdf-native-text-layer span');
            const passage = span && view.__brevessPdfBilingualReading?.mountedPassage?.(span);
            if (!passage) return false;
            const record = elements.get(passage.paragraph);
            if (!record?.translation?.isConnected || record.translation.hidden || record.translation.isContentEditable) return false;
            // Use the glyph under the pointer, not the nearest word returned by
            // Chromium for whitespace beside a transformed PDF.js text run.
            const sentence = passage.hit(document,point.x,point.y)?.key;
            if (!sentence) return false;
            let {start,end} = sentence;
            if (passage.source.text !== record.text) {
                const text = passage.source.text.slice(start,end);
                start = record.text.indexOf(text);
                if (!text || start < 0 || record.text.lastIndexOf(text) !== start) return false;
                end = start + text.length;
            }
            if (readingPair?.record !== record) {
                clearSentencePair();
                readingPair = indexSentencePair(record);
            }
            const pair = readingPair;
            if (!pair) return false;
            // A single English sentence may be split into several translated
            // clauses. Invert only the same unambiguous pairs used for Chinese hover.
            const matches = pair.hoverMatches.filter(m => m.sourceStart === start && m.sourceEnd === end);
            if (!matches.length) return false;
            paintSentencePair(pair,matches[0],point,viewportChanged,matches);
            return true;
        }
        function hoverTranslationSentence(record, event, viewportChanged = false) {
            if (event.pointerType === 'touch' || !view.CSS?.highlights || !view.Highlight || !sentenceApi?.alignSentences) return;
            if (event.buttons || record.translation.isContentEditable || !record.element.isConnected || record.translation.hidden || record.isCurrent?.() === false) { clearSentencePair(); return; }
            if (readingPair?.record !== record) {
                clearSentencePair();
                readingPair = indexSentencePair(record);
            }
            const pair = readingPair;
            if (!pair) return;
            clearTimeout(pair.leaveTimer);
            const x = event.clientX, y = event.clientY;
            const targetDoc = record.translation.ownerDocument;
            const caret = targetDoc.caretPositionFromPoint?.(x, y) || targetDoc.caretRangeFromPoint?.(x, y);
            const node = caret?.offsetNode || caret?.startContainer;
            const offset = caret?.offset ?? caret?.startOffset;
            let match = null;
            if (pair.nodes.has(node)) {
                const base = pair.nodes.get(node), glyph = targetDoc.createRange();
                // A caret is a boundary. Check both adjacent glyphs so the last character
                // and punctuation on a wrapped line still belong to the sentence under the pointer.
                for (const i of [offset, offset - 1]) {
                    if (i < 0 || i >= node.length) continue;
                    glyph.setStart(node, i); glyph.setEnd(node, i + 1);
                    if (![...glyph.getClientRects()].some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) continue;
                    match = pair.hoverMatches.find(s => base + i >= s.start && base + i < s.end) || null;
                    break;
                }
            }
            if (!match && !record.selectionSource) match = matchInLineSpacing(pair, x, y);
            paintSentencePair(pair,match,event,viewportChanged);
        }
        function paintSentencePair(pair,match,event,viewportChanged,fromPdf = null) {
            const record = pair.record;
            const targetDoc = record.translation.ownerDocument, targetView = targetDoc.defaultView;
            if (match === pair.active && pair.fromPdf === Boolean(fromPdf) && !viewportChanged) return;
            view.CSS.highlights.delete(pairColor);
            if (targetDoc !== document) targetView.CSS.highlights.delete(pairColor);
            removeSentenceTip(pair);
            pair.active = match;
            pair.fromPdf = Boolean(fromPdf);
            if (!match) return;
            const sourceSpans = match.sourceSpans || [{start: match.sourceStart, end: match.sourceEnd}];
            const ranges = sourceSpans.flatMap(span => sentenceApi.sourceRanges(document, pair.segments, span.start, span.end));
            if (!ranges.length) return;
            const pdfColumn = isPdfReader && !record.selectionSource && record.element.closest?.('[data-brevess-pdf-bilingual]');
            const visibleSource = record.selectionSource || (pdfColumn?.dataset?.mode !== 'zh' && sourceSentenceVisible(ranges));
            let nativeVisible = false;
            const nativeSpans = new Map();
            if (!record.selectionSource && view.__brevessPdfBilingualReading) {
                const nativeRanges = sourceSpans.flatMap(span => {
                    const pieces = view.__brevessPdfBilingualReading.originalSentenceRanges?.(
                        record.element, record.text, span.start, span.end) || [];
                    for (const piece of pieces) nativeSpans.set(piece, span);
                    return pieces;
                });
                // PDF.js paints the text beneath transparent selectable spans.
                // Link and annotation overlays can legitimately own the hit
                // test. Use the actual, verified text ranges in page space.
                const bounds = pdfColumn && document.getElementById('pdfNativeViewer')?.getBoundingClientRect();
                nativeVisible = bounds ? nativeRanges.some(range => [...range.getClientRects()].some(rect =>
                    rect.height > 0 && rect.width > 0 && rect.right > bounds.left && rect.left < bounds.right &&
                    rect.bottom > bounds.top && rect.top < bounds.bottom)) : !!nativeRanges?.length && sourceSentenceVisible(nativeRanges);
                if (nativeVisible || pdfColumn) ranges.push(...nativeRanges);
                if (pdfColumn && !fromPdf && !nativeVisible && !viewportChanged && ['pointermove','pointerover'].includes(event.type)) {
                    // A long translation can be on screen before the matched
                    // English line. Never chase the pointer during user scrolling.
                    pair.revealTimer = setTimeout(() => {
                        if (readingPair !== pair || pair.active !== match || !record.translation?.isConnected) return;
                        const first = sourceSpans[0];
                        view.__brevessPdfBilingualReading?.revealSentence?.(record.element,record.text,first.start,first.end,true);
                    },160);
                }
            }
            // PDF glyphs live on the canvas below the transparent text layer. Paint
            // the sentence once, in page coordinates, so scrolling preserves alignment.
            const nativeSelection = record.selectionSource && document.getSelection();
            const overlays = new Map(), textRanges = [];
            for (const range of ranges) {
                const element = range.startContainer.parentElement;
                const layer = element?.closest('.pdf-native-text-layer');
                const page = layer?.closest('.pdf-native-page');
                const selected = nativeSelection && !nativeSelection.isCollapsed && nativeSelection.containsNode(range.startContainer, true);
                if (!page && !selected) { if (visibleSource) textRanges.push(range); continue; }
                const parent = page || document.documentElement;
                if (!overlays.has(parent)) {
                    const overlay = document.createElement('div');
                    overlay.className = 'sci-selection-source-overlay';
                    overlay.dataset.sciPluginUi = '';
                    if (page) overlay.dataset.pdfPage = '';
                    if (page && pdfColumn) overlay.dataset.pdfSentenceHover = '';
                    overlay.setAttribute('aria-hidden', 'true');
                    parent.append(overlay);
                    overlays.set(parent, {overlay, layer, pieces:[]});
                }
                overlays.get(parent).pieces.push(range);
            }
            // Use the native selection's measured line boundaries for both
            // hover directions. Only join verified pieces of one source span.
            for (const {overlay, layer, pieces} of overlays.values()) {
                const origin = overlay.getBoundingClientRect();
                const scaleX = overlay.offsetWidth ? origin.width / overlay.offsetWidth : 1;
                const scaleY = overlay.offsetHeight ? origin.height / overlay.offsetHeight : 1;
                if (!scaleX || !scaleY) continue;
                const rects = [];
                for (const range of pieces) for (const rect of range.getClientRects()) {
                    if (!rect.width || !rect.height) continue;
                    rects.push({left:rect.left-origin.left, top:rect.top-origin.top,
                        right:rect.right-origin.left, bottom:rect.bottom-origin.top,
                        selection:nativeSpans.get(range) || range});
                }
                const api = globalThis.SciLLM;
                const rows = layer && api?.pdfLayerVisualRows?.(layer);
                const paint = rows?.length && api.pdfSelectionVisualRects(rects,rows);
                const fragment = document.createDocumentFragment();
                for (const rect of paint?.length ? paint : rects) {
                    const mark = document.createElement('i');
                    Object.assign(mark.style, {left:rect.left/scaleX+'px', top:rect.top/scaleY+'px',
                        width:(rect.right-rect.left)/scaleX+'px', height:(rect.bottom-rect.top)/scaleY+'px'});
                    fragment.append(mark);
                }
                overlay.append(fragment);
            }
            pair.sourceOverlays = [...overlays.values()].map(item => item.overlay);
            const chineseRanges = (fromPdf || [match]).flatMap(m => translationRanges(pair,m));
            const highlight = new view.Highlight();
            highlight.priority = 2;
            for (const range of textRanges) highlight.add(range);
            if (targetDoc === document) for (const range of chineseRanges) highlight.add(range);
            else targetView.CSS.highlights.set(pairColor,new targetView.Highlight(...chineseRanges));
            view.CSS.highlights.set(pairColor, highlight);
            if (fromPdf && !viewportChanged) {
                pair.revealTimer = setTimeout(() => {
                    if (readingPair !== pair || pair.active !== match || !pair.fromPdf || !record.translation?.isConnected ||
                        document.getSelection()?.isCollapsed === false) return;
                    view.__brevessPdfBilingualReading?.revealTranslation?.(record.element,chineseRanges);
                },160);
            }
            if (pdfColumn || visibleSource || nativeVisible) return;
            showSentenceTip(pair, match, chineseRanges, event);
        }
        function linkSelectionTranslation(translation, source, isCurrent, sourceEnd, sentenceBreaks) {
            const element = source.element || source.segments?.[0]?.node?.parentElement;
            if (!element || !source.segments?.length) return;
            const record = {element, translation, text:source.text, scientificContext:source.scientificContext,
                selectionSource:source, isCurrent, sentenceBreaks, lastPaintedText:translation.textContent,
                partial:sourceEnd < source.text.length, checkpoint:{sourceEnd}};
            const move = event => hoverTranslationSentence(record, event);
            const clear = () => { if (readingPair?.record === record) clearSentencePair(); };
            translation.addEventListener('pointermove', move, {passive:true});
            translation.addEventListener('pointerleave', clear);
            return () => {
                clear();
                translation.removeEventListener('pointermove', move);
                translation.removeEventListener('pointerleave', clear);
            };
        }
        function paintTranslation(record, translatedText, { partial = false } = {}) {
            const confirmed = confirmedEntry(record);
            if (confirmed?.manuallyEdited && translatedText !== confirmed.translatedText) return;
            if (!partial) clearPending(record);
            clearFailure(record);
            if (!record.translation?.isConnected) {
                record.translation = document.createElement('span');
                record.translation.className = 'sci-bilingual-translation';
                record.translation.setAttribute('data-sci-plugin-ui', '');
                record.translation.setAttribute('data-sci-translation', '');
                record.translation.setAttribute('lang', 'zh');
                record.translation.setAttribute('dir', 'auto');
                record.translation.setAttribute('translate', 'no');
                record.translation.addEventListener('input', event => {
                    if (!event.isTrusted || destroyed || record.epoch !== epoch || !checkNavigation() || !sourceMatches(record)) return;
                    const entry = confirmedEntry(record, true);
                    if (entry?.manuallyEdited) persistRecord(record, entry);
                });
                record.translation.addEventListener('pointermove', event => hoverTranslationSentence(record, event), {passive: true});
                record.translation.addEventListener('pointerover', event => hoverTranslationSentence(record, event), {passive: true});
                record.translation.addEventListener('pointerleave', leaveSentencePair, {passive: true});
                if (isPdfReader) record.translation.addEventListener('click', event => {
                    if (event.defaultPrevented || event.detail !== 1 || event.altKey || event.metaKey ||
                        event.ctrlKey || event.shiftKey || record.translation.isContentEditable ||
                        !document.getSelection()?.isCollapsed) return;
                    hoverTranslationSentence(record, event);
                    const match = readingPair?.record === record && readingPair.active;
                    const span = match?.sourceSpans?.[0] || (match && {start:match.sourceStart,end:match.sourceEnd});
                    if (span) view.__brevessPdfBilingualReading?.revealSentence?.(record.element, record.text, span.start, span.end);
                });
                displaySources.set(record.translation, record.element);
            }
            const sourceEnd = partial ? confirmed?.sourceEnd : record.text.length;
            if (record.lastPaintedText && record.lastPaintedText !== translatedText) {
                if (!confirmed?.manuallyEdited && translatedText.startsWith(record.lastPaintedText) && sourceEnd > record.paintedSourceEnd) {
                    // A validated incremental result gives an exact alignment boundary between complete sentences.
                    const endsSentence = /[.!?。！？][”’"')）\]]*\s*$/u;
                    if (endsSentence.test(record.lastPaintedText) && endsSentence.test(record.text.slice(0, record.paintedSourceEnd))) {
                        (record.sentenceBreaks ||= []).push({en: record.paintedSourceEnd, zh: record.lastPaintedText.length});
                    }
                } else record.sentenceBreaks = [];
            }
            record.paintedSourceEnd = sourceEnd;
            record.partial = partial;
            if (partial) record.translation.setAttribute('data-sci-translation-partial', '');
            else record.translation.removeAttribute('data-sci-translation-partial');
            if (record.lastPaintedText !== translatedText || record.translation.textContent !== record.lastPaintedDisplay) {
                if (readingPair?.record === record) clearSentencePair();
                if (sentenceApi?.paintScientific && !confirmed?.manuallyEdited) sentenceApi.paintScientific(record.translation, translatedText, record.scientificContext, record.appearance);
                else record.translation.textContent = translatedText;
                record.lastPaintedDisplay = record.translation.textContent;
            }
            record.lastPaintedText = translatedText;
            record.translation.hidden = translationsHidden;
            placeOutput(record, record.translation);
        }
        function placeOutput(record, output) {
            let slot = record.outputSlot;
            if (!slot?.parent.isConnected || record.sourceParent !== record.anchor.parentNode ||
                (slot.before && slot.before.parentNode !== slot.parent) || (slot.after && slot.after.parentNode !== slot.parent)) {
                slot = record.outputSlot = sentenceApi?.translationSlot?.(record.anchor) || { parent: record.anchor };
                record.sourceParent = record.anchor.parentNode;
            }
            if (output.parentNode === slot.parent) return;
            let before = slot.before || null;
            if (slot.after || slot.atStart) {
                before = slot.atStart ? slot.parent.firstChild : slot.after.nextSibling;
                // Two compact labels can share the same normal-flow insertion point.
                while (before && (displaySources.get(before)?.compareDocumentPosition(record.element) & 4)) before = before.nextSibling;
            }
            slot.parent.insertBefore(output, before);
        }
        function clearFailure(record) {
            if (!record.failure) return;
            record.failure.remove(); record.failure = null;
            if (state.active && state.phase === 'error' && ![...records.values()].some(item => item.failure)) {
                update({ phase: 'translating', error: '', errorCode: '', errorDetails: null });
            }
        }
        function paintFailure(record, error) {
            const partial = error?.partialTranslation;
            if (typeof partial?.translatedText === 'string' && partial.translatedText.trim() && partial.sourceStart === 0 &&
                partial.sourceEnd > 0 && partial.sourceEnd <= record.text.length) {
                remember(record, partial.translatedText, partial.sourceEnd);
                paintTranslation(record, record.checkpoint?.translatedText || partial.translatedText, { partial: true });
            }
            clearPending(record);
            if (!record.checkpoint) { record.translation?.remove(); record.translation = null; }
            if (!record.failure?.isConnected) {
                record.failure = document.createElement('span');
                record.failure.className = 'sci-bilingual-error';
                record.failure.setAttribute('data-brevess-interface', '');
                record.failure.setAttribute('data-sci-plugin-ui', '');
                record.failure.setAttribute('data-sci-translation', '');
                record.failure.setAttribute('lang', 'zh');
                record.failure.setAttribute('dir', 'auto');
                record.failure.setAttribute('translate', 'no');
                record.failure.setAttribute('role', 'note');
                displaySources.set(record.failure, record.element);
            }
            record.failure.textContent = record.partial ? '本段部分译文未完成，已保留合格译文和原文。'
                : error?.code === 'TRANSLATION_TIMEOUT' ? '本段翻译等待超时，已保留原文。'
                : error?.code === 'INVALID_TRANSLATION' ? '本段译文异常，已保留原文。'
                : error?.code === 'EMPTY_TRANSLATION' ? '本段未返回译文，已保留原文。'
                : error?.code === 'TRANSLATION_OUTCOME_UNKNOWN' ? '本段请求完成状态未知，已暂停再次调用；请先核对后台状态。' : '本段翻译失败，已保留原文。';
            if (record.translation?.isConnected) record.translation.after(record.failure);
            else placeOutput(record, record.failure);
        }
        const isPubmed = document.location.hostname === 'pubmed.ncbi.nlm.nih.gov';
        function pageBlocks() { return wholePageScope && !isPdfReader; }
        function excludedSource(full = pageBlocks()) { return full ? PAGE_OMIT : OMIT_SOURCE; }
        function isSourceCandidate(element, full = pageBlocks()) {
            if (full) return element.matches(PAGE_BLOCK);
            if (element.matches(SEMANTIC_CANDIDATE)) return true;
            if (element.tagName !== 'DIV') return false;
            if (element.getAttribute('data-sci-llm-paragraph-id')?.trim()) return true;
            return /(^|\.)sciencedirect\.com$/i.test(document.location.hostname) &&
                /^(?:p|fspara)\d+$/.test(element.id) && Boolean(element.closest(READING));
        }
        function closestSourceCandidate(target, extra = '') {
            const selector = (pageBlocks() ? PAGE_BLOCK : CANDIDATE) + (extra ? ',' + extra : '');
            let source = target?.closest(selector);
            // Prefix selectors are only discovery hints. An unrelated inner ID
            // must not hide a real source from hover, mutation or viewport scans.
            while (source && !isSourceCandidate(source) && !(extra && source.matches(extra))) {
                source = source.parentElement?.closest(selector);
            }
            return source || null;
        }
        function sourceAnchor(element, explicitlySelected = selectedSources.has(element), full = pageBlocks()) {
            if (!element?.isConnected || element.closest(excludedSource(full))) return null;
            if (isPubmed && /^\/\d+\/?$/.test(document.location.pathname) && !explicitlySelected &&
                !element.closest('h1,.heading-title,#abstract,.abstract-content,[id^="enc-abstract"]')) return null;
            if (isPubmed && element.closest('article.full-docsum .docsum-snippet')) {
                const container = element.closest('.docsum-snippet');
                const expanded = container.querySelector('[data-wfg-complete="true"] [data-wfg-abstract-body]:not([hidden])');
                if (expanded && readSourceText(expanded)) return element === expanded ? expanded : null;
                const full = container.querySelector('.full-view-snippet');
                const source = full && readSourceText(full) ? full : container.querySelector('.short-view-snippet');
                return source === element ? container : null;
            }
            if (view.__brevessPdfBilingualReading && !element.closest('[data-brevess-pdf-bilingual],#pdfReaderArticle')) return null;
            if (!isSourceCandidate(element, full) || (!full && !explicitlySelected && !element.closest(READING) &&
                !element.matches('h1,.article-title,.c-article-title,.title-text'))) return null;
            if (full) {
                if (element.closest('[hidden],[aria-hidden="true"]')) return null;
                for (let closed = element.closest('details:not([open])'); closed; closed = closed.parentElement?.closest('details:not([open])')) {
                    if (!closed.querySelector(':scope > summary')?.contains(element)) return null;
                }
                // Skip empty layout containers before reading computed styles.
                const ownsText = Array.from(element.childNodes).some(node => node.nodeType === 3
                    ? /[A-Za-z]/.test(node.nodeValue) : node.nodeType === 1 &&
                        !node.matches(PAGE_BOUNDARY) && /[A-Za-z]/.test(node.textContent));
                return ownsText && !sentenceApi?.isReferenceLookupRow?.(element) ? element : null;
            }
            if (element.closest('header') && !element.closest(READING)) return null;
            if (element.closest('[hidden],[aria-hidden="true"]')) return null;
            // A caption wrapper containing paragraph candidates must not duplicate them.
            for (const candidate of element.querySelectorAll(CANDIDATE)) {
                if (isSourceCandidate(candidate, full) && !candidate.closest(FOREIGN_TRANSLATION)) return null;
            }
            return element;
        }
        function priority(anchor) {
            const rect = anchor.getBoundingClientRect();
            if (!anchor.getClientRects().length) return 2;
            if (rect.bottom >= 0 && rect.top <= view.innerHeight) return 0;
            if (rect.bottom >= -view.innerHeight && rect.top <= view.innerHeight * 2) return 1;
            return 2;
        }
        function queuePublish() {
            if (publishTimer !== null || !state.active) return;
            publishTimer = view.setTimeout(() => {
                publishTimer = null;
                if (!current(epoch)) return;
                publishEntries();
            }, 30);
        }
        function publishEntries() {
            // The viewport is discovered first. Local work may start there while the
            // rest is being indexed. Final totals and remote requests need the full range.
            const collecting = !scope && (scans.size > 0 || scanTimer !== null);
            if (collecting && provider?.getState?.().mode !== 'local') return;
            // Restoring another paragraph's checkpoint does not select it for
            // translation or resumption when the user presses Alt.
            const entries = state.enabled ? [...records.values()]
                : [...selectedSources].map(source => elements.get(source)).filter(Boolean);
            if (!collecting && (!scope || (!pageTask && entries.some(record => !scope.has(record.id))))) {
                if (!pageTask && state.enabled) pageTask = beginTask('全文翻译');
                scope = new Map(entries.map(record => [record.id, record.text]));
                update({ rangeFrozen: true, logicalOperationId: pageTask?.taskId || '', total: scope.size });
            }
            controller?.setEntries(entries.filter(record => !record.reused && (collecting || scope.has(record.id) || record.foreground)).map(record => ({
                id: record.id, sourceKey: record.sourceKey, text: record.text, scientificContext: record.scientificContext, priority: record.priority, foreground: record.foreground,
                automaticRecovery: state.enabled === true,
                confirmedTranslation: record.checkpoint && (!record.checkpoint.partial || record.checkpoint.manuallyEdited) && record.persisted === false ? record.checkpoint.translatedText : undefined,
                resumeFrom: record.checkpoint && !record.checkpoint.manuallyEdited ? { ...record.checkpoint } : undefined
            })));
            if (scope) {
                update(scopeProgress());
                maybeFinishPageTask();
            }
        }
        function forget(record) {
            if (readingPair?.record === record) clearSentencePair();
            finishParagraphTask(record.element, 'cancelled');
            clearPending(record);
            if (record.reused) reusedCount--;
            clearFailure(record);
            record.translation?.remove();
            intersectionObserver?.unobserve(record.anchor);
            if (provider?.getState?.().mode === 'local') scope?.delete(record.id);
            records.delete(record.id); elements.delete(record.element); anchors.delete(record.anchor);
        }
        function admit(element) {
            if (hiddenSources.has(element) || (!state.enabled && !selectedSources.has(element))) return;
            const anchor = sourceAnchor(element);
            let existing = elements.get(element);
            if (!anchor) { if (existing) { forget(existing); queuePublish(); } return; }
            // PubMed's loaded full excerpt is hidden, but its container remains visible.
            if (!anchor.getClientRects().length) {
                if (existing) { forget(existing); queuePublish(); }
                return;
            }
            const pageBlock = pageBlocks();
            const {text, scientificContext, appearance} = readSourceProjection(element, pageBlock);
            if (text.length < (pageBlock ? 2 : 3) || !/[A-Za-z]{2}/u.test(text) || (pageBlock && PAGE_IDENTIFIER.test(text))) {
                if (existing) { forget(existing); queuePublish(); } return;
            }
            if (existing && existing.text === text && sameScientificContext(existing.scientificContext, scientificContext) && existing.anchor === anchor) return;
            if (existing) forget(existing);
            const record = { id: 'bilingual-' + (++serial), element, anchor, text, scientificContext, appearance, pageBlock, sourceKey: checkpointApi?.sourceKey(element),
                priority: priority(anchor), foreground: selectedSources.has(element), epoch, translation: null };
            if (record.sourceKey) knownSources.set(record.sourceKey, { element, text, scientificContext, pageBlock });
            const nodeCache = cachedResults.get(element);
            const cached = nodeCache?.url === url && nodeCache.text === text && sameScientificContext(nodeCache.scientificContext, scientificContext) && (nodeCache.manuallyEdited || nodeCache.engineSignature === engineSignature())
                ? nodeCache : checkpoints.get(checkpointIdentity(record.sourceKey, text, undefined, scientificContext));
            if (reusableCheckpoint(cached) && (cached.manuallyEdited || cached.engineSignature === engineSignature()) && cached.sourceText === text && sameScientificContext(cached.scientificContext, scientificContext)) {
                record.checkpoint = { ...cached };
                record.persisted = cached.persisted !== false;
                if ((!cached.partial || cached.manuallyEdited) && record.persisted) { record.reused = true; reusedCount++; }
                paintTranslation(record, cached.translatedText, { partial: cached.partial });
                if (!cached.partial) finishParagraphTask(record.element, 'success');
            }
            records.set(record.id, record); elements.set(element, record); anchors.set(anchor, record);
            ensureNavigationMonitor();
            if (scope && state.enabled && provider?.getState?.().mode === 'local') {
                if (!pageTask) pageTask = beginTask('全文翻译');
                scope.set(record.id, text);
            }
            if (!record.reused) paintPending(record);
            intersectionObserver?.observe(anchor);
            queuePublish();
        }
        function clearPending(record) {
            record.pending?.remove(); record.pending = null;
        }
        function paintPending(record) {
            if ((record.translation?.isConnected && !record.partial) || (record.priority > 0 && !record.foreground) || state.paused || record.pending?.isConnected || record.reused || !current(record.epoch) ||
                ['awaiting-user', 'unavailable'].includes(state.phase)) return;
            const spinner = document.createElement('span');
            spinner.className = 'sci-bilingual-pending';
            spinner.setAttribute('data-brevess-interface', '');
            spinner.setAttribute('data-sci-plugin-ui', '');
            spinner.setAttribute('data-sci-translation', '');
            spinner.setAttribute('role', 'status');
            spinner.setAttribute('aria-label', '正在本地翻译此段');
            spinner.setAttribute('title', '正在本地翻译此段');
            record.pending = spinner;
            displaySources.set(spinner, record.element);
            placeOutput(record, spinner);
        }
        function clearAllPending() { for (const record of records.values()) clearPending(record); }
        function pumpScan() {
            scanTimer = null;
            if (!state.active || !checkNavigation()) return;
            const started = now();
            let steps = 0;
            while (scans.size && steps < 160 && now() - started < 6) {
                const [scope, work] = scans.entries().next().value;
                if (!scope.isConnected) { scans.delete(scope); continue; }
                const element = work.first ? (work.first = false, scope) : work.walker.nextNode();
                if (!element) { scans.delete(scope); continue; }
                if (element.nodeType === 1) admit(element);
                steps++;
            }
            if (scans.size) scanTimer = schedule(pumpScan);
            else { queuePublish(); maybeFinishPageTask(); }
        }
        function queueScan(scope) {
            if (!state.active || !scope || scope.nodeType !== 1 || isUi(scope)) return;
            if (!state.enabled) {
                for (const source of selectedSources) {
                    if (scope === source || scope.contains(source) || source.contains(scope)) admit(source);
                }
                return;
            }
            if (!scans.has(scope)) {
                scans.set(scope, { first: true, walker: document.createTreeWalker(scope, 1, {
                    acceptNode: element => element.matches(excludedSource()) ? 2 : 1
                }) });
            }
            if (scanTimer === null) scanTimer = schedule(pumpScan);
        }
        function pruneDetached() {
            pruneTimer = null;
            for (const record of records.values()) {
                if (!record.element.isConnected || !record.anchor.isConnected) {
                    // A publisher can replace a loading placeholder or re-render an article section.
                    // Only the local operation follows the live document as sources are added or removed.
                    if (provider?.getState?.().mode === 'local') scope?.delete(record.id);
                    selectedSources.delete(record.element);
                    forget(record);
                }
            }
            if (!state.enabled && selectedSources.size === 0) {
                stop({ preserveTranslations: !isPdfReader && records.size > 0 });
                return;
            }
            queuePublish();
        }
        function sourceMutations(mutations) {
            if (!state.active || !checkNavigation()) return;
            for (const change of mutations) {
                if (isUi(change.target)) continue;
                const added = [...(change.addedNodes || [])], removed = [...(change.removedNodes || [])];
                if (change.type === 'childList' && [...added, ...removed].length &&
                    [...added, ...removed].every(isUi)) continue;
                if (provider?.getState?.().mode !== 'local') {
                    // A cloud translation covers the user-requested scan. Later
                    // page mutations can retire old work but cannot enroll new text.
                    if (removed.length && pruneTimer === null) pruneTimer = schedule(pruneDetached);
                    continue;
                }
                const parent = change.target.nodeType === 1 ? change.target : change.target.parentElement;
                // Only changed source candidates and newly added subtrees, not their whole article.
                const candidate = closestSourceCandidate(parent, '.full-view-snippet,.short-view-snippet');
                if (candidate) {
                    if (pageBlocks()) admit(candidate); else queueScan(candidate);
                }
                if (change.type === 'attributes') queueScan(parent);
                for (const node of added) if (node.nodeType === 1 && !isUi(node)) queueScan(node);
                if (removed.length && pruneTimer === null) pruneTimer = schedule(pruneDetached);
            }
        }
        function observe() {
            if (mutationObserver) return;
            // PDF.js rebuilds its canvas and text layers while scrolling. Only the
            // companion column contains the paragraphs enrolled for PDF translation.
            const readingRoot = (isPdfReader && document.querySelector('[data-brevess-pdf-bilingual]')) || document.body;
            mutationObserver = new view.MutationObserver(sourceMutations);
            mutationObserver.observe(readingRoot, { subtree: true, childList: true, characterData: true,
                attributes: true, attributeFilter: ['hidden', 'aria-hidden', 'open', 'class', 'style', 'id', 'data-sci-llm-paragraph-id',
                    'mathvariant', 'linethickness', 'notation', 'accent', 'accentunder', 'stretchy', 'fence',
                    'separator', 'columnspan', 'rowspan', 'open', 'close', 'separators'] });
            if (view.IntersectionObserver) {
                intersectionObserver = new view.IntersectionObserver(entries => {
                    if (!state.active) return;
                    let changed = false;
                    for (const item of entries) {
                        const record = anchors.get(item.target);
                        if (record) {
                            const next = priority(record.anchor);
                            if (next !== record.priority) { record.priority = next; changed = true; }
                        }
                    }
                    if (changed) queuePublish();
                }, { rootMargin: '0px' });
            }
            if (!state.enabled) {
                for (const source of selectedSources) queueScan(source);
                return;
            }
            // Seed the reading viewport before walking a long article from its top.
            // A bounded hit-test avoids a synchronous whole-document layout scan.
            const step = Math.max(48, Math.ceil(view.innerHeight / 12));
            for (let y = 12; y < view.innerHeight; y += step) {
                for (const x of [view.innerWidth * .25, view.innerWidth * .5, view.innerWidth * .75]) {
                    for (const element of document.elementsFromPoint(x, y)) {
                        if (isUi(element)) continue;
                        const candidate = closestSourceCandidate(element, '.docsum-snippet');
                        if (candidate) queueScan(candidate);
                    }
                }
            }
            queueScan(readingRoot);
        }
        async function startController(token) {
            if (!current(token)) return;
            observe();
            queuePublish();
            update({ phase: 'translating', error: '' });
            try { await controller.start(); }
            catch (error) {
                if (!current(token)) return;
                clearAllPending();
                if (error?.name === 'NotAllowedError' || /gesture|activation/i.test(error?.code || error?.message || '')) {
                    update({ phase: 'awaiting-user', error: '' });
                } else {
                    update({ phase: 'error', error: errorText(error), errorCode: error?.code || '' });
                    finishPendingTasks('failed');
                }
            }
        }
        async function initializeFromPage() {
            if (!state.active || initializing || !provider) return;
            const token = epoch;
            initializing = new view.AbortController();
            update({ phase: 'initializing', error: '' });
            try {
                const operation = provider.initialize({ signal: initializing.signal });
                await operation;
                if (current(token)) {
                    update({ availability: 'available', phase: 'translating' });
                    await startController(token);
                }
            } catch (error) {
                if (current(token)) {
                    clearAllPending();
                    const awaiting = error?.code === 'USER_ACTIVATION_REQUIRED';
                    update({phase:awaiting ? 'awaiting-user' : 'error', error:awaiting ? '' : errorText(error), errorCode:error?.code || ''});
                    if (!awaiting) finishPendingTasks('failed');
                }
            } finally { if (epoch === token) { initializing = null; maybeFinishPageTask(); } }
        }
        function dismissNotice() { noticeDismissed = true; removeNotice(); return getState(); }
        function hideTranslations(hidden = true) {
            translationsHidden = hidden === true;
            if (translationsHidden) clearSentencePair();
            for (const record of records.values()) if (record.translation) record.translation.hidden = translationsHidden;
            update({ translationsHidden }); return getState();
        }
        function pause() {
            if (!state.active || state.paused) return getState();
            noticeDismissed = false;
            update({ paused: true, phase: 'paused' });
            controller?.pause(); clearAllPending();
            for (const record of records.values()) {
                const entry = confirmedEntry(record);
                if (entry?.manuallyEdited && record.persisted !== true && (!record.persistencePending || record.persistenceEpoch !== epoch)) persistRecord(record, entry);
            }
            return getState();
        }
        async function resume({ retryFailed = false } = {}) {
            if (!state.active) return setEnabled(true);
            if (!checkNavigation()) return getState();
            if (state.configurationStale) return resumeWithSavedSettings();
            noticeDismissed = false;
            // A capability failure can precede installing the paragraph observer.
            // A successful retry must also admit later Alt selections.
            if (!mutationObserver) observe();
            const resumption = {}; resuming = resumption;
            if (state.enabled && !pageTask) pageTask = beginTask('全文翻译');
            update({ paused: false, phase: 'translating', error: '', errorCode: '', errorDetails: null });
            // Freeze manually edited paragraphs before retrying any unfinished work.
            for (const record of records.values()) if (confirmedEntry(record)?.manuallyEdited) {
                if (record.persisted !== false && !record.reused) { record.reused = true; reusedCount++; }
            }
            publishEntries();
            for (const record of records.values()) if (retryFailed) clearFailure(record);
            try { await controller?.resume({ retryFailed }); }
            catch (error) {
                if (state.active) {
                    const awaiting = error?.code === 'USER_ACTIVATION_REQUIRED';
                    update({ phase:awaiting ? 'awaiting-user' : 'error', error:awaiting ? '' : errorText(error), errorCode:error?.code || '' });
                }
            }
            finally { if (resuming === resumption) resuming = false; maybeFinishPageTask(); }
            return getState();
        }
        async function primeSavedSettings(revision = settingsEpoch) {
            settingsPreparation?.abort();
            const preparation = new view.AbortController(); settingsPreparation = preparation;
            const navigation = documentIdentity(document.location.href);
            try {
                const availability = await provider?.availability({ signal: preparation.signal });
                if (destroyed || preparation.signal.aborted || revision !== settingsEpoch || navigation !== documentIdentity(document.location.href)) return;
                update({ availability: availability || 'unavailable', configurationRouteReady: true });
                return availability;
            } catch (error) {
                if (!destroyed && !preparation.signal.aborted && revision === settingsEpoch && navigation === documentIdentity(document.location.href)) {
                    update({ configurationRouteReady: false, errorCode: error?.code || 'TRANSLATION_ROUTE_INVALID', error: errorText(error) });
                }
            } finally { if (settingsPreparation === preparation) settingsPreparation = null; }
        }
        function onSettingsChanged(changes, areaName) {
            if (!destroyed && areaName === 'local' && changes?.sciPageToolsV1) {
                view.__brevessPageToolsPreferences = changes.sciPageToolsV1.newValue || {};
                if (!standaloneTranslationAllowed()) stop({ preserveTranslations: true });
            }
            const change = changes?.sciLlmSettingsV2;
            const termsChanged = changes?.sciGlobalAbbreviationMemoryV1 && provider?.getState?.().mode === 'local';
            if (destroyed || areaName !== 'local' || (!change && !termsChanged)) return;
            try { if (!termsChanged && translationSettingsIdentity(change.oldValue) === translationSettingsIdentity(change.newValue)) return; } catch { /* Invalidate unreadable changes conservatively. */ }
            cancelReaderPreparation();
            lastEngineSignature = engineSignature();
            noticeDismissed = false;
            for (const record of records.values()) confirmedEntry(record);
            finishPendingTasks('cancelled');
            releaseSelectionPreparation();
            for (const task of selectionTasks) task.controller.abort();
            initializing?.abort(); initializing = null;
            settingsResumption = null;
            epoch++; settingsEpoch++;
            for (const record of records.values()) record.epoch = epoch;
            update({ paused: state.active, configurationStale: true, configurationRouteReady: false,
                ...(state.active ? { phase: 'paused' } : {}), errorCode: 'TRANSLATION_ROUTE_STALE',
                error: '翻译设置已更新，旧引擎已停止；已确认译文保留，点击继续后应用已保存配置。' });
            // Stop also resets the controller's readiness; it cannot pump a
            // destroyed native session before explicit user continuation.
            if (controller) controller.stop(); else provider?.destroy?.();
            clearAllPending();
            void primeSavedSettings().then(() => preloadForReader());
        }
        function resumeWithSavedSettings() {
            if (settingsResumption) return settingsResumption;
            const revision = settingsEpoch, token = epoch;
            const valid = () => current(token) && revision === settingsEpoch;
            const run = async () => {
                noticeDismissed = false;
                try {
                    const availability = state.configurationRouteReady ? state.availability : await primeSavedSettings(revision);
                    if (!valid()) return getState();
                    if (!availability || availability === 'unavailable') throw Object.assign(new Error('Translation engine unavailable.'), { code: state.errorCode || 'LANGUAGE_UNAVAILABLE' });
                    // When route prewarming completed, this native call happens
                    // before the first await and retains the real click activation.
                    const initialization = provider.initialize();
                    await initialization;
                    if (!valid()) return getState();
                    lastEngineSignature = engineSignature(); checkpointRevision = 0; checkpointRevisionKey = null;
                    update({ configurationStale: false, paused: false, phase: 'translating', error: '', errorCode: '', errorDetails: null });
                    try { await restoreCheckpoints(token); }
                    catch (error) { if (valid()) update({ checkpointPersistence: 'failed', checkpointError: error?.code || 'TRANSLATION_CHECKPOINT_READ_FAILED' }); }
                    if (!valid()) return getState();
                    reusedCount = 0;
                    for (const record of records.values()) {
                        const confirmed = confirmedEntry(record);
                        record.reused = Boolean(reusableCheckpoint(confirmed) && (!confirmed.partial || confirmed.manuallyEdited) && record.persisted !== false);
                        if (!record.reused && !confirmed?.manuallyEdited) {
                            const saved = checkpoints.get(checkpointIdentity(record.sourceKey, record.text, undefined, record.scientificContext));
                            if (reusableCheckpoint(saved)) { record.checkpoint = { ...saved }; record.persisted = true; record.reused = !saved.partial || saved.manuallyEdited; }
                            else if (!reusableCheckpoint(confirmed)) record.checkpoint = null;
                        }
                        if (record.reused) reusedCount++;
                    }
                    // Fresh entries remove old engine partials held inside the
                    // controller. Providers independently enforce prefix signatures.
                    controller?.setEntries([]); publishEntries();
                    if (state.enabled) pageTask = beginTask('全文翻译');
                    await startController(token);
                } catch (error) {
                    if (valid()) update({ paused: true, configurationStale: true, phase: 'paused', errorCode: error?.code || '', error: errorText(error) });
                }
                return getState();
            };
            const operation = run(); settingsResumption = operation;
            void operation.finally(() => { if (settingsResumption === operation) settingsResumption = null; });
            return operation;
        }
        function captureDisplayedTranslations() {
            const result = new Map();
            for (const record of records.values()) {
                const shown = record.translation;
                if (!shown?.isConnected || shown.hidden || !record.element.isConnected || !sourceMatches(record) ||
                    !record.lastPaintedText || record.lastPaintedDisplay !== shown.textContent) continue;
                const entry = confirmedEntry(record);
                if (!entry || entry.translatedText !== record.lastPaintedText) continue;
                const pair = indexSentencePair(record, false);
                const matches = pair && sentenceApi.hoverSentenceMatches(record.text.slice(0,entry.sourceEnd),
                    shown.textContent, pair.matches, sentenceApi.citationPeriods(readSourceProjection(record.element,record.pageBlock)));
                result.set(record.element, {entry, shown, pair, matches});
            }
            return result;
        }
        function captureExportSnapshot(expectedIdentity) {
            const binding = captureBinding();
            if (!matchesIdentity(expectedIdentity, binding) || documentIdentity(document.location.href) !== url ||
                controllerDocumentKey !== null && JSON.stringify(checkpointApi?.stableBinding(binding) || { url }) !== controllerDocumentKey) {
                throw Object.assign(new Error('Translation export source changed.'), { code: 'TRANSLATION_EXPORT_IDENTITY_STALE' });
            }
            const translations = [], draftTranslations = [], capturedKeys = new Set();
            const captureEntry = (sourceKey, text, context, candidate, persistence) => {
                const saved = checkpointApi?.normalizeEntry(acknowledgedResults.get(exportIdentity(sourceKey, text, context)));
                const draft = checkpointApi?.normalizeEntry(candidate);
                if (saved) {
                    const { confirmed: internalConfirmed, ...exported } = saved;
                    translations.push(exported);
                }
                if (draft && (persistence?.persisted === false || JSON.stringify(draft) !== JSON.stringify(saved))) {
                    const { confirmed: internalConfirmed, ...exported } = draft;
                    draftTranslations.push({ ...exported, persistenceStatus: persistence?.persistencePending ? 'pending' : persistence?.persistenceError ? 'failed' : 'unsaved' });
                }
                capturedKeys.add(sourceKey);
            };
            for (const record of records.values()) {
                if (!record.element.isConnected || !record.anchor.isConnected || !sourceMatches(record)) continue;
                captureEntry(record.sourceKey, record.text, record.scientificContext, confirmedEntry(record), record);
            }
            for (const [sourceKey, source] of knownSources) {
                if (capturedKeys.has(sourceKey) || !source.element.isConnected ||
                    checkpointApi?.sourceKey(source.element) !== sourceKey || !sourceMatches(source)) continue;
                const cached = cachedResults.get(source.element);
                const candidate = cached?.url === url && cached.text === source.text && sameScientificContext(cached.scientificContext, source.scientificContext) ? cached : checkpoints.get(checkpointIdentity(sourceKey, source.text, undefined, source.scientificContext));
                captureEntry(sourceKey, source.text, source.scientificContext, candidate, candidate);
            }
            if (!matchesIdentity(binding)) throw Object.assign(new Error('Translation export source changed.'), { code: 'TRANSLATION_EXPORT_IDENTITY_STALE' });
            return { version: 1, documentBinding: { ...binding }, translations, draftTranslations,
                status: state.pending || state.failed || state.unknown || state.unfinished || state.stopUnknown || draftTranslations.length || translations.some(value => value.partial) ? 'partial' : translations.length ? 'complete' : 'pending' };
        }
        async function editSavedTranslation(sourceKey, sourceText, previous, translatedText) {
            const binding=captureBinding(), source=knownSources.get(sourceKey);
            const fail=()=>Error('译文或原文已更新，请重新读取。');
            if (!source || !source.element.isConnected || !sourceMatches(source) || source.text!==sourceText ||
                !sourceAnchor(source.element, undefined, source.pageBlock) || typeof translatedText!=='string' || !translatedText.trim() ||
                translatedText.length>6000 || !translationBridge?.writeCheckpoint) throw fail();
            const liveKey=checkpointApi.sourceKey(source.element);
            const occupied=knownSources.get(liveKey);
            if (!liveKey || (occupied && occupied.element!==source.element && occupied.element.isConnected)) throw fail();
            const entryKey=exportIdentity(sourceKey,sourceText,source.scientificContext);
            const saved=acknowledgedResults.get(entryKey), record=elements.get(source.element);
            if (!saved || saved.translatedText!==previous || (record && (record.persisted!==true ||
                confirmedEntry(record,true)?.translatedText!==previous))) throw fail();
            const originalRecord=record?.checkpoint;
            // The same live source element can move in a publisher's DOM while the
            // sidebar is open. Rebind the verified node before the normal write check.
            const revised={...saved,sourceKey:liveKey,engineSignature:engineSignature(),translatedText,manuallyEdited:true};
            knownSources.set(liveKey,source);
            await persistEntries([revised]);
            if (!matchesIdentity(binding) || !source.element.isConnected || !sourceMatches(source) ||
                checkpointApi.sourceKey(source.element)!==liveKey || (record && record.checkpoint!==originalRecord)) throw fail();
            if (liveKey!==sourceKey) {knownSources.delete(sourceKey);acknowledgedResults.delete(entryKey);}
            acknowledgedResults.set(exportIdentity(liveKey,sourceText,source.scientificContext),revised);
            checkpoints.set(checkpointIdentity(liveKey,sourceText,revised.engineSignature,source.scientificContext),revised);
            cachedResults.set(source.element,{url,text:sourceText,...revised,persisted:true});
            if (record && elements.get(source.element)===record) {
                record.sourceKey=liveKey;record.checkpoint=revised;record.persisted=true;
                if (!record.reused) {record.reused=true;reusedCount++;}
                if (record.translation?.isConnected) paintTranslation(record,translatedText,{partial:revised.partial});
            }
            view.dispatchEvent?.(new view.CustomEvent('brevess-translation-saved'));
            return {sourceKey:liveKey};
        }
        function captureSavedTranslations() {
            const snapshot = captureExportSnapshot(captureBinding());
            const documentBinding = checkpointApi.stableBinding(snapshot.documentBinding);
            const translations = snapshot.translations.map(entry => ({ ...entry, confirmed: true }));
            // Only part of a virtual PDF has a mounted text layer. Preserve the
            // other pages in the workspace; displayed/exported text remains live.
            if (isPdfReader && documentBinding?.documentHash && pdfDisplayHistory?.hash === documentBinding.documentHash &&
                pdfDisplayHistory.generation === snapshot.documentBinding.pdfGeneration &&
                pdfDisplayHistory.identity === JSON.stringify(documentBinding)) {
                for (let i=translations.length-1;i>=0;i--) {
                    const item = translations[i], source = knownSources.get(item.sourceKey);
                    const joined = source && joinedPdfHistory.get(source.element);
                    if (matchesPdfParts(joined, pdfDisplayHistory.entries) && joined.entry.sourceText === item.sourceText &&
                        joined.entry.translatedText === item.translatedText && joined.entry.manuallyEdited === item.manuallyEdited)
                        translations.splice(i,1);
                }
                const mounted = new Set(translations.map(entry => entry.sourceKey));
                for (const entry of pdfDisplayHistory.entries.values()) {
                    if (!mounted.has(entry.sourceKey) && (pdfDisplayHistory.explicit || reusableCheckpoint(entry)))
                        translations.push({ ...entry });
                }
                if (translations.length > 2000 || JSON.stringify(translations).length > 2000000)
                    throw Object.assign(Error('Translation history exceeds its bound.'), {code:'TRANSLATION_CHECKPOINT_LIMIT'});
            }
            return { version: 1, documentBinding, translations };
        }
        function stop({ preserveTranslations = false, keepPdfPane = false } = {}) {
            clearPendingPdfActivation();
            cancelReaderPreparation();
            clearSentencePair();
            const retainedProgress = preserveTranslations && scope ? scopeProgress() : null;
            resuming = false;
            settingsPreparation?.abort(); settingsPreparation = null; settingsEpoch++;
            settingsResumption = null;
            finishPendingTasks('cancelled');
            releaseSelectionPreparation();
            for (const task of selectionTasks) task.controller.abort();
            epoch++;
            state.enabled = false; state.active = false;
            initializing?.abort(); initializing = null;
            controller?.stop();
            // Completed display results live in the source-node WeakMap. Retire old
            // task entries so re-enable cannot restart stale pending work before scanning.
            controller?.setEntries([]);
            mutationObserver?.disconnect(); mutationObserver = null;
            if (!keepPdfPane) view.__brevessPdfBilingualReading?.close();
            intersectionObserver?.disconnect(); intersectionObserver = null;
            for (const timer of [scanTimer, publishTimer, pruneTimer]) if (timer !== null) view.clearTimeout(timer);
            scanTimer = publishTimer = pruneTimer = null;
            scans.clear();
            for (const record of records.values()) {
                const confirmed = confirmedEntry(record);
                clearPending(record);
                record.failure?.remove(); record.failure = null;
                if (!preserveTranslations) { record.translation?.remove(); elements.delete(record.element); anchors.delete(record.anchor); }
            }
            if (!preserveTranslations) records.clear();
            selectedSources.clear(); hiddenSources = new WeakSet(); altSource = null;
            reusedCount = 0;
            const stopped = provider?.getState?.() || {};
            update({ enabled: false, active: false, paused: false, configurationStale: false, configurationRouteReady: false,
                mode: 'off', phase: stopped.stopPending > 0 ? 'stopping' : stopped.stopUnknown > 0 ? 'pending-receipt' : 'idle',
                stopPending: stopped.stopPending || 0, stopUnknown: stopped.stopUnknown || 0,
                completed: retainedProgress?.completed || 0, total: retainedProgress?.total || 0,
                unfinished: retainedProgress ? retainedProgress.total - retainedProgress.completed : 0,
                pending: 0, failed: retainedProgress?.failed || 0, unknown: retainedProgress?.unknown || 0,
                retrying: 0, saving: 0, blocked: retainedProgress?.blocked || 0, saveFailed: retainedProgress?.saveFailed || 0, error: '', errorCode: '', errorDetails: null });
            removeNotice();
        }
        function checkNavigation() {
            const nextUrl = documentIdentity(document.location.href);
            if (nextUrl === url) {
                if (activeDocumentBinding && !matchesIdentity(activeDocumentBinding)) {
                    // A newly activated reader owns a different lifecycle. Retire
                    // old work before a later gesture starts under that binding.
                    stop({ preserveTranslations: true }); activeDocumentBinding = null;
                    return false;
                }
                return true;
            }
            stop(); cachedResults = new WeakMap(); checkpoints = new Map(); acknowledgedResults = new Map(); knownSources.clear(); checkpointRevision = 0; checkpointRevisionKey = null; url = nextUrl; update({ url });
            standaloneLifecycle++; activeDocumentBinding = null;
            bindControllerDocument();
            probeSelectionAvailability();
            return false;
        }
        async function setEnabled(enabled, options = {}) {
            const toolbar = isPdfReader && options.pdfToolbar === true;
            if (!enabled) {
                stop({ preserveTranslations: true, keepPdfPane: toolbar });
                return getState();
            }
            if (destroyed) return getState();
            if (toolbar) {
                if (!liveContext() || state.stopPending || state.stopUnknown) return getState();
                requestTranslationPersistence();
            }
            const expandScope = options.wholePage === true && !wholePageScope;
            if (expandScope || (enabled && state.active && !state.enabled)) scope = null;
            if (!state.active || options.wholePage === true) wholePageScope = options.wholePage === true;
            checkNavigation();
            if (state.active) {
                if (state.configurationStale) return resumeWithSavedSettings();
                if (!state.enabled) {
                    pageTask = beginTask('全文翻译');
                    hiddenSources = new WeakSet();
                    update({ enabled: true, mode: 'page' });
                    if (mutationObserver) queueScan(document.body);
                    maybeFinishPageTask();
                }
                if (expandScope && mutationObserver) queueScan(document.body);
                return getState();
            }
            selectedSources.clear(); hiddenSources = new WeakSet();
            return activate('page');
        }
        function prepareLocalDemand() {
            // A saved local route is the user's choice. Create the native session
            // during this gesture, before route revalidation/checkpoint I/O awaits.
            // This never sends text and does not replace the route identity checks.
            const route = provider?.getState?.();
            if (route?.mode !== 'local' && !(route?.taskId === 'full_text_translation' && !route.mode)) return;
            try { return Promise.resolve(provider.initialize()).then(() => ({ ready: true }), error => ({ error })); }
            catch (error) { return Promise.resolve({ error }); }
        }
        function resumeLocalDemand(event) {
            if (destroyed || !state.active || state.paused || state.phase !== 'awaiting-user' ||
                event?.isTrusted !== true || event.defaultPrevented ||
                view.navigator?.userActivation?.isActive !== true || provider?.getState?.().mode !== 'local') return;
            if (event.type === 'pointerdown' && (event.button !== 0 || event.isPrimary === false)) return;
            if (event.type === 'keydown' && (event.repeat || event.isComposing || event.key === 'Escape')) return;
            if (event.key === 'Alt' && state.mode === 'paragraph') return;
            // Resume a previously requested translation with the browser's real
            // activation. No synthetic events or additional consent dialog.
            if (controller?.getState?.().initializationError) void resume({ retryFailed: true });
            else void initializeFromPage();
        }
        function clearPendingPdfActivation() {
            if (!pendingPdfActivation) return;
            view.clearTimeout(pendingPdfActivation.timer);
            pendingPdfActivation = null;
        }
        function pdfPreparationFailed(message) {
            clearPendingPdfActivation();
            update({ enabled: false, active: false, mode: 'off', phase: 'unavailable',
                errorCode: 'PDF_TEXT_NOT_READY', error: message });
        }
        function queuePdfActivation(mode, pdfReader) {
            if (!pdfReader?.hasSource) {
                pdfPreparationFailed('请先在 PDF 阅读器中打开论文。');
            } else if (pdfReader.preparationError) {
                pdfPreparationFailed('PDF 正文无法读取。' + pdfReader.preparationError);
            } else if (!pendingPdfActivation) {
                pendingPdfActivation = {mode, timer: view.setTimeout(() =>
                    pdfPreparationFailed('PDF 正文仍未就绪。请检查文件是否能选中文字，然后重试翻译。'), 120000)};
                update({ enabled: mode === 'page', active: false, mode, phase: 'preparing-document', error: '', errorCode: '' });
            }
            return getState();
        }
        async function activate(mode) {
            if (!isPdfReader) clearOrphanDisplays(document);
            noticeDismissed = false;
            scope = null; resuming = false;
            if (isPdfReader) {
                const pdfReader = view.__brevessPdfBilingualReading;
                if (!pdfReader?.open()) return queuePdfActivation(mode, pdfReader);
            } else if (document.contentType === 'application/pdf' || !/^https?:$/i.test(document.location.protocol)) {
                update({ enabled: false, active: false, mode: 'off', phase: 'unavailable',
                    error: '请在论文网页或 BREVESS PDF 阅读器中打开文档后翻译。' });
                finishPendingTasks('failed');
                return getState();
            }
            if (mode === 'page') pageTask = beginTask('全文翻译');
            const nextUrl = documentIdentity(document.location.href);
            if (url !== nextUrl) cachedResults = new WeakMap();
            url = nextUrl;
            epoch++;
            activeDocumentBinding = captureBinding();
            const token = epoch;
            update({ enabled: mode === 'page', active: true, paused: false, configurationStale: false, mode, phase: 'checking', error: '', errorCode: '', errorDetails: null, progress: 0, rangeFrozen: false, unfinished: 0 });
            if (!provider || !controller) {
                update({ enabled: false, active: false, mode: 'off', phase: 'unavailable', errorCode: 'API_UNAVAILABLE', error: errorText('API_UNAVAILABLE') }); finishPendingTasks('failed'); return getState();
            }
            // Show feedback at the chosen paragraph before any asynchronous
            // availability/model work. It is a plugin-only node, never source text.
            if (mode === 'paragraph') for (const source of selectedSources) admit(source);
            let localPreparation = prepareLocalDemand();
            try {
                const availability = await provider.availability();
                if (!current(token)) return getState();
                if (!localPreparation && availability !== 'unavailable') localPreparation = prepareLocalDemand();
                lastEngineSignature = engineSignature();
                bindControllerDocument();
                try { await restoreCheckpoints(token); }
                catch (error) { if (current(token)) update({ checkpointPersistence: 'failed', checkpointError: error?.code || 'TRANSLATION_CHECKPOINT_READ_FAILED' }); }
                if (!current(token)) return getState();
                reusedCount = 0;
                for (const record of [...records.values()]) {
                    if (!record.element.isConnected || !sourceMatches(record)) { forget(record); continue; }
                    record.epoch = epoch;
                    let saved = confirmedEntry(record);
                    if (saved && !reusableCheckpoint(saved)) {
                        saved = null; record.checkpoint = null;
                    }
                    record.reused = Boolean(saved && (!saved.partial || saved.manuallyEdited) && record.persisted !== false);
                    if (record.reused) reusedCount++;
                    if (saved && saved.engineSignature !== engineSignature() && !saved.manuallyEdited && saved.partial) record.checkpoint = null;
                }
                update({ availability });
                if (localPreparation) {
                    const prepared = await localPreparation;
                    if (!current(token)) return getState();
                    if (prepared.error) {
                        // This demand already exhausted its one preparation round.
                        // Slow checkpoint I/O must not silently start another.
                        clearAllPending();
                        const needsGesture = prepared.error.code === 'USER_ACTIVATION_REQUIRED';
                        update({ phase: needsGesture ? 'awaiting-user' : 'error', error: needsGesture ? '' : errorText(prepared.error), errorCode: prepared.error.code || '' });
                        if (!needsGesture) finishPendingTasks('failed');
                        return getState();
                    }
                }
                if (availability === 'unavailable' && !(provider?.getState?.().mode === 'local' &&
                    ['MODEL_NOT_READY', 'NATIVE_UNAVAILABLE', 'CAPABILITY_TIMEOUT', 'USER_ACTIVATION_REQUIRED'].includes(provider.getState().error))) {
                    clearAllPending();
                    const errorCode = provider.getState?.().error || state.errorCode || 'LANGUAGE_UNAVAILABLE';
                    update({ enabled: false, active: false, mode: 'off', phase: 'unavailable', errorCode, error: errorText(errorCode) });
                    finishPendingTasks('failed');
                }
                // The user's translation action also authorizes initialization.
                // Only a real browser activation error needs an on-page retry.
                else void startController(token);
            } catch (error) {
                if (current(token)) { clearAllPending(); update({ phase: 'error', error: errorText(error), errorCode: error?.code || '' }); finishPendingTasks('failed'); }
            }
            return getState();
        }
        function toggleParagraph(source) {
            if (destroyed) return;
            checkNavigation();
            if (!sourceAnchor(source, true) || readSourceText(source).length < 3 || !/[A-Za-z]{2}/u.test(readSourceText(source))) return;
            const record = elements.get(source);
            // A restored translation can be visible before a translation job starts.
            if (!state.active && !isPdfReader && record?.translation?.isConnected &&
                !record.translation.hidden && !record.partial && sourceMatches(record)) {
                forget(record);
                return;
            }
            if (state.active && !state.enabled && provider?.getState?.().mode === 'local' &&
                ['error','partial','awaiting-user'].includes(state.phase) && (!record?.translation || record.partial)) {
                hiddenSources.delete(source);
                selectedSources.add(source);
                if (!paragraphTasks.has(source)) paragraphTasks.set(source, beginTask('段落翻译'));
                if (!record) admit(source);
                void resume({retryFailed:true});
                return;
            }
            if (state.active && state.enabled && !hiddenSources.has(source) && !selectedSources.has(source) &&
                (!record || ['pending', 'translating'].includes(record.entryStatus))) {
                selectedSources.add(source);
                paragraphTasks.set(source, beginTask('段落翻译'));
                if (record) record.foreground = true; else admit(source);
                publishEntries();
                return;
            }
            if (state.active && !hiddenSources.has(source) && (state.enabled || record || selectedSources.has(source))) {
                selectedSources.delete(source); hiddenSources.add(source);
                if (record) forget(record);
                // Retire a pending entry synchronously; late results cannot redisplay it.
                publishEntries();
                if (!state.enabled && selectedSources.size === 0) {
                    // Closing the last shortcut paragraph must not remove
                    // unrelated translations restored from this article.
                    stop({ preserveTranslations: !isPdfReader && records.size > 0 });
                }
                return;
            }
            if (!state.active) { selectedSources.clear(); hiddenSources = new WeakSet(); }
            selectedSources.add(source); hiddenSources.delete(source);
            paragraphTasks.set(source, beginTask('段落翻译'));
            if (!state.active) void activate('paragraph');
            else if (mutationObserver) queueScan(source);
        }
        function editable(target) {
            return Boolean(target?.isContentEditable || target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"],#brevess-mechanism-drawing-host'));
        }
        function hoveredCandidate(target) {
            if (!target?.closest || editable(target) || target.closest(INTERACTIVE) || target.closest(FOREIGN_TRANSLATION)) return null;
            if (view.__brevessPdfBilingualReading?.openParagraph) {
                const span=target.closest('.pdf-native-page .textLayer span');
                if (span && view.SciLLM?.pdfTranslationParagraphKey(span) && !span.closest('[data-pdf-page-furniture]')) return span;
            }
            const display = target.closest('[data-sci-translation]');
            if (display) return displaySources.get(display) || null;
            if (isUi(target)) return null;
            if (isPubmed) {
                const snippet = target.closest('article.full-docsum .docsum-snippet');
                if (snippet) {
                    const expanded = snippet.querySelector('[data-wfg-complete="true"] [data-wfg-abstract-body]:not([hidden])');
                    if (expanded && readSourceText(expanded)) return sourceAnchor(expanded) ? expanded : null;
                    const full = snippet.querySelector('.full-view-snippet');
                    const source = full && readSourceText(full) ? full : snippet.querySelector('.short-view-snippet');
                    return source && sourceAnchor(source) ? source : null;
                }
            }
            const source = closestSourceCandidate(target);
            return source && sourceAnchor(source, true) ? source : null;
        }
        function cancelAltOnPdfDrag(event) {
            if (event.altKey && event.button === 0 && event.target?.closest?.('.pdf-native-text-layer')) resetShortcut();
            if (isPdfReader && event.target?.closest?.('.pdf-native-text-layer')) resetPdfReadingHover();
        }
        function onPointer(event) { rememberPoint(event); hoveredSource = hoveredCandidate(event.target); }
        function rememberPoint(event) {
            hoverPoint = {x:event.clientX,y:event.clientY,buttons:event.buttons,pointerType:event.pointerType,
                modified:event.altKey || event.shiftKey || event.ctrlKey || event.metaKey};
            if (!isPdfReader || !records.size) return;
            if (event.target?.closest?.('.pdf-native-text-layer')) {
                if (event.type === 'pointermove') dismissMovedPair(event);
            } else if (readingPair?.fromPdf) clearSentencePair();
        }
        function refreshHoveredSource() {
            // The adapter may be injected while the pointer is already stationary.
            // Resolve the live hover chain instead of requiring a new pointerover.
            const atPointer = hoverPoint && document.elementFromPoint?.(hoverPoint.x, hoverPoint.y);
            if (atPointer) { hoveredSource = hoveredCandidate(atPointer); return; }
            const hovered = document.querySelectorAll?.(':hover');
            hoveredSource = hovered?.length ? hoveredCandidate(hovered[hovered.length - 1]) : null;
        }
        function resetShortcut() { altSource = null; }
        function leaveDocument(event) {
            if (readingPair?.fromPdf && !event.relatedTarget?.closest?.('.pdf-native-text-layer')) clearSentencePair();
            if (event.type === 'blur' || !event.relatedTarget) { clearSentencePair(); hoveredSource = null; hoverPoint = null; resetShortcut(); releaseSelectionPreparation(); }
        }
        function editingEvent(event) {
            const interactive = target => {
                if (editable(target)) return true;
                const control=target?.closest?.(INTERACTIVE);
                // Returning from the floating window gives its pin keyboard
                // focus. Alt over the paper still belongs to the hovered passage.
                return Boolean(control && !(hoveredSource && control.matches?.('#sci-manual-toolbar:not([data-pinned="true"]) button')));
            };
            return interactive(event.target) || interactive(document.activeElement) || event.composedPath?.().some(interactive);
        }
        function onKeyDown(event) {
            if (!event.isTrusted) return;
            if (event.key === 'Escape' && readingPair) clearSentencePair();
            if (!standaloneTranslationAllowed()) { resetShortcut(); return; }
            if (event.key !== 'Alt') { resetShortcut(); return; }
            if (event.repeat) return;
            refreshHoveredSource();
            altSource = !event.defaultPrevented && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
                !event.getModifierState?.('AltGraph') && !editingEvent(event) ? hoveredSource : null;
        }
        function requestTranslationPersistence() {
            const admit = view.__brevessAdmitTranslationPersistence;
            if (typeof admit !== 'function') return;
            const requestedUrl = document.location.href;
            void Promise.resolve(admit(requestedUrl)).catch(error => {
                view.console?.warn?.('Brevess: translation library checkpoint not saved', error?.code || error?.message);
            });
        }
        function onKeyUp(event) {
            if (!event.isTrusted) return;
            if (!standaloneTranslationAllowed()) { resetShortcut(); return; }
            if (event.key !== 'Alt') { resetShortcut(); return; }
            refreshHoveredSource();
            const source = altSource; resetShortcut();
            if (!source || source !== hoveredSource || !source.isConnected || event.defaultPrevented || event.isComposing ||
                event.ctrlKey || event.metaKey || event.shiftKey || event.getModifierState?.('AltGraph') || editingEvent(event)) return;
            event.preventDefault();
            if (event.isTrusted === true) requestTranslationPersistence();
            if (source.closest('.pdf-native-page .textLayer') && view.__brevessPdfBilingualReading?.openParagraph) {
                // Opening a PDF updates the reader URL. Retiring the previous
                // document must happen before creating the new companion column.
                checkNavigation();
                void view.__brevessPdfBilingualReading.openParagraph(source).then(paragraph => {if (paragraph?.isConnected) toggleParagraph(paragraph);}).catch(()=>{});
            } else toggleParagraph(source);
        }
        function onMessage(message, sender, respond) {
            if (sender?.id && sender.id !== view.chrome?.runtime?.id) return;
            if (message?.action === 'validateTranslationContext') {
                if (!view.chrome?.runtime?.id || sender?.id !== view.chrome.runtime.id) return;
                try {
                    const binding = validateTranslationContext(message.request);
                    respond({ success: true, data: { documentBinding: binding } });
                } catch (error) {
                    respond({ success: false, error: { code: error?.code || 'TRANSLATION_CONTEXT_STALE' } });
                }
                return;
            }
            if (message?.action === 'BREVESS_TRANSLATION_GET_STATE') {
                checkNavigation(); respond({ success: true, state: getState() }); return;
            }
            if (['BREVESS_TRANSLATION_SET_ENABLED', 'BREVESS_TRANSLATION_PAUSE', 'BREVESS_TRANSLATION_RESUME',
                'BREVESS_TRANSLATION_HIDE', 'BREVESS_TRANSLATION_DISMISS', 'BREVESS_TRANSLATION_CONFIRM_STOP'].includes(message?.action)) {
                if (typeof message.expectedNavigationIdentity !== 'string' || !message.expectedNavigationIdentity ||
                    documentIdentity(message.expectedNavigationIdentity) !== documentIdentity(document.location.href) ||
                    (message.expectedPageId !== undefined && message.expectedPageId !== pageId)) {
                    respond({ success: false, error: {
                        code: 'TAB_MESSAGE_NAVIGATION_STALE', message: 'TAB_MESSAGE_NAVIGATION_STALE'
                    } });
                    return;
                }
                checkNavigation();
                if (sender?.id === view.chrome?.runtime?.id &&
                    ((message.action === 'BREVESS_TRANSLATION_SET_ENABLED' && message.enabled === true) ||
                        message.action === 'BREVESS_TRANSLATION_RESUME')) requestTranslationPersistence();
                const operation = message.action === 'BREVESS_TRANSLATION_PAUSE' ? pause()
                    : message.action === 'BREVESS_TRANSLATION_CONFIRM_STOP' ? confirmStopped()
                    : message.action === 'BREVESS_TRANSLATION_RESUME' ? resume({ retryFailed: message.retryFailed === true })
                    : message.action === 'BREVESS_TRANSLATION_HIDE' ? hideTranslations(message.hidden === true)
                    : message.action === 'BREVESS_TRANSLATION_DISMISS' ? dismissNotice() : setEnabled(message.enabled === true, { wholePage: message.wholePage === true });
                void Promise.resolve(operation).then(state => respond({ success: true, state }),
                    () => respond({ success: false, error: 'LOCAL_TRANSLATION_FAILED' }));
                return true;
            }
        }
        function onNavigation() { checkNavigation(); }
        function validateTranslationContext(request) {
            const stale = () => Object.assign(new Error('Translation source context changed.'), { code: 'TRANSLATION_CONTEXT_STALE' });
            if (destroyed || documentIdentity(document.location.href) !== url || request?.taskId !== 'full_text_translation') throw stale();
            const binding = captureBinding(), expected = request.documentBinding;
            if (expected?.kind === 'selection') {
                const {selectionRevision,selectionId} = expected;
                const candidate = {...binding, kind:'selection', selectionRevision, selectionId};
                if (!selectionId || !selectionRevision || !matchesIdentity(expected,candidate)) throw stale();
                // The toolbar may have closed by the time the cancellation arrives.
                // Background additionally checks operation owner and exact binding.
                if (request.type === 'LLM_CONTROL_OPERATION' && request.command === 'cancel') return candidate;
                const item = [...selectionTasks].find(task => task.selection?.binding.selectionId === selectionId)?.selection;
                if (!item?.current() || !matchesIdentity(item.binding,expected)) throw stale();
                if (request.type === 'TRANSLATION_TASK_ROUTE_GET') return candidate;
                const {sourceStart:start,sourceEnd:end} = request;
                if (!['LLM_TRANSLATE_TEXT','TRANSLATION_RECEIPT_GET'].includes(request.type) ||
                    request.sourceKey !== 'selection' || !Number.isInteger(start) || !Number.isInteger(end) ||
                    start < 0 || end <= start || end > item.text.length || item.text.slice(start,end) !== request.sourceText ||
                    request.expectedEngineSignature !== item.translator.getState().engineSignature) throw stale();
                const context = checkpointApi.sliceScientificContext(item.text,item.scientificContext,start,end);
                if (!sameScientificContext(request.scientificContext,context)) throw stale();
                return candidate;
            }
            const required = ['navigationIdentity', 'pageUrl', 'pageId'];
            if (binding.documentIdentity !== undefined) required.push('documentIdentity', 'workspaceLifecycle');
            if (!expected || required.some(key => !Object.hasOwn(expected, key) || !Object.hasOwn(binding, key) || expected[key] !== binding[key]) ||
                !matchesIdentity(expected, binding)) throw stale();
            function sourceFor(sourceKey, sourceText) {
                const source = knownSources.get(sourceKey);
                if (!source || !source.element.isConnected || !sourceAnchor(source.element, undefined, source.pageBlock) ||
                    checkpointApi?.sourceKey(source.element) !== sourceKey || !sourceMatches(source) ||
                    (sourceText !== undefined && sourceText !== source.text)) throw stale();
                return source;
            }
            if (['LLM_TRANSLATE_TEXT', 'TRANSLATION_RECEIPT_GET'].includes(request.type)) {
                if (state.configurationStale) throw stale();
                const source = sourceFor(request.sourceKey);
                if (request.expectedEngineSignature !== engineSignature() || !Number.isInteger(request.sourceStart) || !Number.isInteger(request.sourceEnd) ||
                    request.sourceStart < 0 || request.sourceEnd <= request.sourceStart || request.sourceEnd > source.text.length ||
                    source.text.slice(request.sourceStart, request.sourceEnd) !== request.sourceText) throw stale();
                let context;
                try { context = checkpointApi.sliceScientificContext(source.text, source.scientificContext, request.sourceStart, request.sourceEnd); }
                catch { throw stale(); }
                if (!sameScientificContext(request.scientificContext, context)) throw stale();
            } else if (request.type === 'TRANSLATION_CHECKPOINT_WRITE') {
                if (request.engineSignature !== engineSignature() || !Array.isArray(request.translations) || request.translations.length > 2000) throw stale();
                for (const value of request.translations) {
                    const entry = checkpointApi?.normalizeEntry(value);
                    if (!entry || entry.engineSignature !== request.engineSignature) throw stale();
                    const source = sourceFor(entry.sourceKey, entry.sourceText);
                    if (!sameScientificContext(entry.scientificContext, source.scientificContext)) throw stale();
                }
            } else if (request.type === 'LLM_CONTROL_OPERATION') {
                if (request.command !== 'cancel' || typeof request.operationId !== 'string' || !/^translation-[A-Za-z0-9_-]{1,180}$/u.test(request.operationId)) throw stale();
            } else if (!['TRANSLATION_TASK_ROUTE_GET', 'TRANSLATION_CHECKPOINT_READ'].includes(request.type)) throw stale();
            return { ...binding };
        }
        function onPageHide() { stop(); }
        view.chrome?.runtime?.onMessage?.addListener(onMessage);
        const removeGlossaryListener = view.location?.protocol !== 'chrome-extension:'
            ? view.SciLLM?.onPublicPreferencesChanged?.((changes, area) => {
                if (changes.sciGlobalAbbreviationMemoryV1) onSettingsChanged({sciGlobalAbbreviationMemoryV1:{}}, area);
              }) : null;
        view.chrome?.storage?.onChanged?.addListener(onSettingsChanged);
        view.addEventListener('popstate', onNavigation);
        view.addEventListener('hashchange', onNavigation);
        view.addEventListener('pagehide', onPageHide);
        for (const type of ['pointerdown','pointerup','click','keydown'])
            document.addEventListener?.(type, continueReaderPreparation, true);
        if (isPdfReader) {
            document.addEventListener('brevess:pdf-reading-display-change', resetPdfReadingHover);
            document.addEventListener('brevess:pdf-page-rendered', refreshPdfReadingHover);
            document.addEventListener('brevess:pdf-page-unmounted', refreshPdfReadingHover);
            document.addEventListener('brevess:pdf-semantic-ready', onPdfReady);
            document.addEventListener('brevess:native-pdf-ready', onPdfReady);
            document.addEventListener('brevess:pdf-source-changing', cancelPendingPdfActivation);
            document.addEventListener('brevess:native-pdf-error', onPdfError);
        }
        if (isReaderActive()) preloadForReader();
        document.addEventListener?.('pointerdown', resumeLocalDemand, true);
        document.addEventListener?.('pointerdown', cancelAltOnPdfDrag, true);
        document.addEventListener?.('keydown', resumeLocalDemand, true);
        document.addEventListener?.('pointerover', onPointer, true);
        document.addEventListener?.('pointermove', rememberPoint, {capture:true,passive:true});
        document.addEventListener?.('pointerout', leaveDocument, true);
        document.addEventListener?.('keydown', onKeyDown, true);
        // After extension reload a retired document listener may still see
        // trusted Alt releases. Claim only a valid shortcut before that listener
        // can cancel the event, without stopping propagation to the page.
        view.addEventListener('keyup', onKeyUp, true);
        view.addEventListener('blur', leaveDocument);
        document.addEventListener?.('visibilitychange', clearSentencePair);
        document.addEventListener?.('scroll', dismissMovedPair, true);
        view.addEventListener?.('resize', dismissMovedPair);
        view.visualViewport?.addEventListener?.('resize', dismissMovedPair);
        view.visualViewport?.addEventListener?.('scroll', dismissMovedPair);
        // Reader bindings can change without a URL change. Monitor only while
        // there is a translation, selection or restored record to invalidate.
        function ensureNavigationMonitor() {
            if (navigationTimer !== null || destroyed) return;
            navigationTimer = view.setInterval(() => {
                if (state.active || records.size || selectionTasks.size || selectionPreparation) {
                    checkNavigation();
                    return;
                }
                view.clearInterval(navigationTimer);
                navigationTimer = null;
            }, 500);
        }
        // A reopened document may display saved output without enabling translation.
        function restoreCurrentDocument() {
            if (destroyed || state.active || suppliedProvider || !translationBridge) return;
            const binding = captureBinding();
            void restoreSavedTranslations().catch(error => {
                if (!destroyed && !state.active && matchesIdentity(binding))
                    update({ checkpointPersistence: 'failed', checkpointError: error?.code || 'TRANSLATION_CHECKPOINT_READ_FAILED' });
            });
        }
        let preparedPdfGeneration;
        function cancelPendingPdfActivation() {
            pdfDisplayHistory = null;
            if (pendingPdfActivation) stop();
        }
        function onPdfError(event) {
            if (!pendingPdfActivation) return;
            const generation = event.detail?.documentGeneration;
            if (generation && view.__brevessNativePdfDocument?.documentGeneration &&
                generation !== view.__brevessNativePdfDocument.documentGeneration) return;
            pdfPreparationFailed('PDF 正文无法读取。' + (event.detail?.message || '请检查文件能否正常打开。'));
        }
        function onPdfReady() {
            const pdf = view.__brevessNativePdfDocument;
            if (pendingPdfActivation && view.__brevessPdfBilingualReading?.open()) {
                const {mode} = pendingPdfActivation;
                clearPendingPdfActivation();
                checkNavigation();
                void activate(mode);
            }
            if (!pdf?.structure?.documentHash || preparedPdfGeneration === pdf.documentGeneration) return;
            preparedPdfGeneration = pdf.documentGeneration;
            checkNavigation();
            preloadForReader();
            restoreCurrentDocument();
        }
        if (isPdfReader) onPdfReady();
        else if (!suppliedProvider && translationBridge) view.setTimeout(restoreCurrentDocument, 0);
        function destroy() {
            stop(); cachedResults = new WeakMap(); destroyed = true; controller?.destroy(); provider?.destroy();
            view.clearInterval(navigationTimer);
            if (isPdfReader) {
                document.removeEventListener('brevess:pdf-reading-display-change', resetPdfReadingHover);
                document.removeEventListener('brevess:pdf-page-rendered', refreshPdfReadingHover);
                document.removeEventListener('brevess:pdf-page-unmounted', refreshPdfReadingHover);
                document.removeEventListener('brevess:pdf-semantic-ready', onPdfReady);
                document.removeEventListener('brevess:native-pdf-ready', onPdfReady);
                document.removeEventListener('brevess:pdf-source-changing', cancelPendingPdfActivation);
                document.removeEventListener('brevess:native-pdf-error', onPdfError);
            }
            view.chrome?.runtime?.onMessage?.removeListener(onMessage);
            removeGlossaryListener?.();
            view.chrome?.storage?.onChanged?.removeListener(onSettingsChanged);
            view.removeEventListener('popstate', onNavigation);
            view.removeEventListener('hashchange', onNavigation);
            view.removeEventListener('pagehide', onPageHide);
            for (const type of ['pointerdown','pointerup','click','keydown'])
                document.removeEventListener?.(type, continueReaderPreparation, true);
            document.removeEventListener?.('pointerdown', resumeLocalDemand, true);
            document.removeEventListener?.('pointerdown', cancelAltOnPdfDrag, true);
            document.removeEventListener?.('keydown', resumeLocalDemand, true);
            document.removeEventListener?.('pointerover', onPointer, true);
            document.removeEventListener?.('pointermove', rememberPoint, true);
            document.removeEventListener?.('pointerout', leaveDocument, true);
            document.removeEventListener?.('keydown', onKeyDown, true);
            view.removeEventListener('keyup', onKeyUp, true);
            view.removeEventListener('blur', leaveDocument);
            document.removeEventListener?.('visibilitychange', clearSentencePair);
            document.removeEventListener?.('scroll', dismissMovedPair, true);
            view.removeEventListener?.('resize', dismissMovedPair);
            view.visualViewport?.removeEventListener?.('resize', dismissMovedPair);
            view.visualViewport?.removeEventListener?.('scroll', dismissMovedPair);
            if (hoverFrame) view.cancelAnimationFrame(hoverFrame);
        }
        return { setEnabled, getState, pause, resume, confirmStopped, hideTranslations, dismissNotice, captureDisplayedTranslations, captureExportSnapshot, captureSavedTranslations, restoreSavedTranslations, editSavedTranslation,
            clearSavedTranslations: () => stop(),
            validateTranslationContext, restorePdfSection, pdfReadingLayout, bindJoinedPdfHistory,
            captureDocumentBinding: captureBinding, sourceKeyForElement: checkpointApi?.sourceKey,
            captureTranslationSourceMap: () => new Map([...knownSources].filter(([sourceKey, source]) => source.element.isConnected &&
                checkpointApi?.sourceKey(source.element) === sourceKey && sourceMatches(source))
                .map(([sourceKey, source]) => [source.element, sourceKey])),
            translateSelection, preloadForReader, linkSelectionTranslation, sourceRangeForTranslation, prepareSelection, releaseSelectionPreparation, destroy };
    }
    return { createPageTranslator, readSourceText, readSourceProjection, localTranslationErrorMessage, localProgressStep, localProgressClock };
});
