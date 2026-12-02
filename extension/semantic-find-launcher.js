// Lightweight entry point. Load selection UI only when the user opts in;
// opening a page never starts translation or a model request.
(function attachSemanticFindShortcut() {
    if (globalThis.__brevessSemanticFindShortcut) return;
    let shortcutKey = '';
    globalThis.__brevessSemanticFindShortcut = { get shortcutKey() { return shortcutKey; } };
    let loading = false;
    let settingsSequence = 0;
    let failureNotice = null;
    async function refreshShortcut() {
        const sequence = ++settingsSequence;
        try {
            const response = await chrome.runtime.sendMessage({ type: 'SEMANTIC_FIND_GET_SHORTCUT' });
            if (sequence === settingsSequence && response?.success) {
                shortcutKey = String(response.key || '').normalize('NFKC').trim().toUpperCase();
            }
        } catch (_) { /* An extension reload requires the article to be refreshed. */ }
    }
    void refreshShortcut();
    let pageToolsReady = false, pendingBootstrap = null, retryAfter = 0;
    function refreshPageTools() {
        if (pendingBootstrap) return pendingBootstrap;
        pendingBootstrap = (async () => {
            try {
                const stored = await SciLLM.publicPageStorage.get('sciPageToolsV1');
                globalThis.__brevessPageToolsPreferences = SciLLM.normalizePageToolsSettings(stored.sciPageToolsV1);
                const result = await chrome.runtime.sendMessage({ type: 'PAGE_TOOLS_BOOTSTRAP' });
                pageToolsReady = result?.success === true;
            } catch { pageToolsReady = false; }
            finally { pendingBootstrap = null; retryAfter = Date.now() + 750; }
        })();
        return pendingBootstrap;
    }
    void refreshPageTools();
    // A first selection can arrive while the worker is waking or during prerender.
    document.addEventListener('selectionchange', () => {
        if (!pageToolsReady && Date.now() >= retryAfter && globalThis.__brevessPageToolsPreferences?.selection !== false &&
            !document.getSelection()?.isCollapsed) void refreshPageTools();
    });
    window.addEventListener('pageshow', e => { if (e.persisted || !pageToolsReady) void refreshPageTools(); });
    SciLLM.onPublicPreferencesChanged((changes, area) => {
        if (area === 'local' && (changes.sciLlmSettingsV2 || changes.sciPageToolsV1)) void refreshShortcut();
        if (area === 'local' && changes.sciPageToolsV1) void refreshPageTools();
    });
    function showFailure() {
        failureNotice?.remove();
        const notice = document.createElement('div');
        notice.dataset.sciPluginUi = 'true';
        notice.setAttribute('role', 'alert');
        notice.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;background:var(--bv-surface,#fff);color:var(--bv-text,#222);border:1px solid var(--bv-line,#555);padding:12px;font:14px/1.5 sans-serif;max-width:320px';
        notice.textContent = '语义检索暂时无法启动，请刷新页面后重试。';
        const close = document.createElement('button');
        close.textContent = '×';
        close.setAttribute('aria-label', '关闭');
        close.addEventListener('click', () => notice.remove());
        notice.append(close);
        document.documentElement.append(notice);
        failureNotice = notice;
    }
    document.addEventListener('keydown', event => {if (!event.isTrusted || globalThis.BrevessInputTools?.isEditingEvent(event)) return;
        if (event.target?.closest?.('#brevess-mechanism-drawing-host')) return;
        if (event.key === 'Escape') failureNotice?.remove();
        // Once loaded, the reader owns key handling, including Enter and Escape.
        if (globalThis.__brevessSemanticFind || event.defaultPrevented ||
            event.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
        const target = event.composedPath?.()[0] || event.target;
        if (target instanceof Element && target.closest(
            'input,textarea,select,option,[contenteditable]:not([contenteditable="false"]),[role="textbox"],dialog'
        )) return;
        if (!shortcutKey || String(event.key || '').normalize('NFKC').toUpperCase() !== shortcutKey) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (loading) return;
        loading = true;
        failureNotice?.remove();
        chrome.runtime.sendMessage({ type: 'SEMANTIC_FIND_OPEN' })
            .then(response => { if (response?.success !== true) showFailure(); })
            .catch(showFailure)
            .finally(() => { loading = false; });
    }, true);
})();
