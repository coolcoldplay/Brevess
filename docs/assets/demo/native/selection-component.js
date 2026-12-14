/* Generated from production content.js by build-website-demo.mjs. */
window.BVCreateSelectionUI = function(env) {
 const {SciLLM,chrome,currentManualDocument,currentManualBlocks,currentManualCategories,currentManualAnalysisModes,
  saveSelectionSurfaceAnnotations,sendManualMessage,appendManualFixedPhrase,addCurrentArticleAbbreviation,
  showManualStatus,restoreManualAnnotations,updateCurrentManualRecord,ensureAutomaticHighlightAnnotation,
  showHighlightContextPopover}=env;
 let currentManualSelection=null,currentManualSelectionUi=null;
 let currentManualAnalysisModeId=currentManualAnalysisModes[0].id;
 const currentManualSelectionActions=env.actions,currentManualSelectionProfileId='prepared-example';
 const currentManualSelectionWebSearchEnabled=false,currentManualSelectionWebSearchSupported=false;
 const currentManualRebindId='',currentManualUnresolved=[],manualAnnotationDrafts=new Map();
 const manualSelectionDismissalRevision=0,articleWorkspaceLifecycleGeneration=1;
 const contentDocumentIdentity='public-alphafold-demo',currentArticleStructure={revision:1};
 const llmPresentationState={language:'zh-CN'},manualUiLifecycle={retain(){}};
 const contentNavigationIdentity=()=>location.href.split('#')[0];
 const effectiveArticlePageUrl=()=>env.source;
 const manualReadableText=element=>element.textContent;
 const isCurrentManualMutationCandidate=descriptor=>descriptor.validation?.valid===true;
 const scheduleCurrentArticleArchiveSave=()=>{},releaseSelectionAfterManualAction=()=>closeManualSelectionToolbar();
 /* production:showManualSelectionToolbar:start */
function showManualSelectionToolbar(descriptor, { event: selectionEvent } = {}) {
    if (currentManualSelectionUi?.dismissPending) {
        currentManualSelectionUi.nextSelection = {descriptor, event:selectionEvent};
        return;
    }
    const selectionInterfaceLanguage=SciLLM.getInterfaceLanguage?.() ||
        (typeof llmPresentationState === 'undefined' ? 'zh-CN' : llmPresentationState.language || 'zh-CN');
    const translateUi = value => selectionInterfaceLanguage === 'en' ?
        SciLLM.translateInterfaceText?.(String(value || ''),selectionInterfaceLanguage) || String(value || '') : String(value || '');
    const previousPin = currentManualSelectionUi?.pinnedLayout?.();
    closeManualSelectionToolbar();
    const toolbarDescriptor = { ...descriptor,
        manualAnalysisModeId: currentManualAnalysisModeId || descriptor.manualAnalysisModeId || '' };
    currentManualSelection = toolbarDescriptor;
    stageArticleChatReadingSelection(toolbarDescriptor);
    manualUiLifecycle.retain({ selection: toolbarDescriptor });
    const ranges = descriptor.sourceRanges || (descriptor.selectionRange ? [descriptor.selectionRange] : []);
    const selectionMark = ranges.length && globalThis.Highlight && globalThis.CSS?.highlights
        ? new Highlight(...ranges) : null;
    const retainedLayers = new Set();
    for (const range of ranges) {
        for (const node of [range.startContainer,range.endContainer]) {
            const layer=pdfPickerLayer(node);
            if (layer) { layer.classList.add('brevess-pdf-toolbar-source'); retainedLayers.add(layer); }
        }
    }
    const markName = 'brevess-active-selection';
    if (selectionMark) {
        selectionMark.priority = -2;
        CSS.highlights.set(markName, selectionMark);
        if (retainedLayers.size) refreshPdfSelectionPaint();
    }
    // Chromium exposes a single native range even when PDF text runs across
    // columns in the DOM. Copy the full logical selection while that range owns focus.
    const copyProjectedSelection = event => {
        if (event.defaultPrevented || !event.clipboardData || !descriptor.sourceCurrent?.() ||
            event.target?.closest?.('input,textarea,[contenteditable="true"]')) return;
        const selection = document.getSelection();
        const native = selection?.rangeCount === 1 && selection.getRangeAt(0);
        if (!native || native.compareBoundaryPoints(Range.START_TO_START, ranges[0]) !== 0 ||
            native.compareBoundaryPoints(Range.END_TO_END, ranges[0]) !== 0) return;
        event.clipboardData.setData('text/plain', descriptor.text);
        event.preventDefault();
    };
    if (ranges.length > 1) document.addEventListener('copy', copyProjectedSelection);
    const clearSelectionMark = () => {
        for (const layer of retainedLayers) layer.classList.remove('brevess-pdf-toolbar-source');
        if (selectionMark && CSS.highlights.get(markName) === selectionMark) {
            CSS.highlights.delete(markName);
            if (retainedLayers.size) refreshPdfSelectionPaint();
        }
        if (ranges.length > 1) document.removeEventListener('copy', copyProjectedSelection);
    };
    const toolbar = document.createElement('div');
    toolbar.addEventListener('click', event => { if (!event.isTrusted) event.stopImmediatePropagation(); }, true);
    toolbar.id = 'sci-manual-toolbar';
    toolbar.className = 'sci-selection-surface';
    toolbar.dataset.sciPluginUi = 'true';
    toolbar.setAttribute('role', 'dialog');
    toolbar.setAttribute('aria-label', translateUi('选区阅读工具'));
    const navigationIdentity = contentNavigationIdentity();
    const workspaceLifecycle = articleWorkspaceLifecycleGeneration;
    const pdfGeneration = globalThis.__brevessNativePdfDocument?.documentGeneration;
    let epoch = 0, translationController = null, saving = false, speechController = null;
    let cancelAfterPaint = () => {}, unlinkTranslation, stopTranslationMeter, controls, hoverSource = null, annotationPreparation = null;
    const speechLease = Object.freeze({ selectionId: automaticAnnotationId('selection'),
        documentId: toolbarDescriptor.documentId, navigationIdentity, workspaceLifecycle });
    const existingAnnotation = toolbarDescriptor.existingAnnotation;
    const rebindAnnotation = !existingAnnotation && currentManualRebindId && manualAnnotationById(currentManualRebindId);
    const opening = manualSelectionOpeningPolicy(descriptor, selectionInterfaceLanguage, previousPin?.mode, rebindAnnotation);
    const draftKey = existingAnnotation && manualAnnotationDraftKey(toolbarDescriptor.paperRow?.sourceDocumentId || toolbarDescriptor.documentId, existingAnnotation.annotationId);
    let selectedCategory = existingAnnotation?.categoryId ? manualCategoryById(existingAnnotation.categoryId) || {
        categoryId: existingAnnotation.categoryId, ...existingAnnotation.categorySnapshot
    } : toolbarDescriptor.initialCategory || null;
    let savedNote = existingAnnotation?.note || '';
    let requestedCategory = selectedCategory, colorChosen = false, hasSavedAnnotation = Boolean(existingAnnotation), saveTask;
    const surface = {
        descriptor: toolbarDescriptor, annotations: existingAnnotation ? (toolbarDescriptor.existingMembers?.length ? toolbarDescriptor.existingMembers : [existingAnnotation]).map(row => ({...row})) : [],
        dismissOutside,
        syncReadingMode() {
            toolbarDescriptor.manualAnalysisModeId=currentManualAnalysisModeId;
            updateModes();renderCategories();
        },
        restoreAfterLegacyClick() {
            if (toolbar.isConnected || toolbar.ownerDocument !== document || currentManualSelectionUi !== surface) return;
            document.documentElement.appendChild(toolbar);
            if (!surface.validSource()) { toolbar.remove(); return; }
            (toolbar.dataset.mode === 'note' ? note : tabs[toolbar.dataset.mode]).focus({ preventScroll: true });
        },
        current: () => currentManualSelectionUi === surface && toolbar.isConnected &&
            currentManualSelection === toolbarDescriptor &&
            (toolbarDescriptor.readOnly || currentManualDocument?.documentId === toolbarDescriptor.documentId) &&
            pdfGeneration === globalThis.__brevessNativePdfDocument?.documentGeneration &&
            articleWorkspaceLifecycleGeneration === workspaceLifecycle &&
            contentNavigationIdentity() === navigationIdentity,
        canMutate: () => !toolbarDescriptor.readOnly && surface.validSource(),
        validSource: () => surface.current() && (toolbarDescriptor.readOnly
            ? toolbarDescriptor.sourceCurrent?.() === true : existingAnnotation
            ? selectionSurfaceExistingAnnotationCurrent(toolbarDescriptor)
            : isCurrentManualMutationCandidate(toolbarDescriptor) &&
            (toolbarDescriptor.anchorSegments?.length ? toolbarDescriptor.anchorSegments :
                [{ blockId: toolbarDescriptor.blockId, anchor: toolbarDescriptor.anchor }]).every(segment => {
                if (segment.anchor?.pdfAnchor) return true; // Native generation is checked by the existing guard.
                const block = currentManualBlocks.find(item => item.blockId === segment.blockId);
                const anchor = segment.anchor;
                return block?.element?.isConnected && anchor &&
                    manualReadableText(block.element).slice(anchor.startOffset, anchor.endOffset) === anchor.quote;
            })),
        cancelTasks: ({ stopSpeech = true } = {}) => {
            stopTranslationMeter?.();
            epoch += 1;
            translationController?.abort(); translationController = null;
            if (stopSpeech) speechController?.stop();

        },
        pinnedLayout: () => toolbar.dataset.pinned === 'true' && {left:toolbar.style.left, top:toolbar.style.top,
            width:toolbar.style.width, height:toolbar.style.height, font:toolbar.style.getPropertyValue('--sci-selection-font'), mode:toolbar.dataset.mode},
        dispose: options => { clearSelectionMark(); globalThis.__brevessBilingualTranslation?.releaseSelectionPreparation?.(); unlinkTranslation?.(); controls?.dispose(options); cancelAfterPaint(); surface.cancelTasks(); speechController?.destroy(); clearInterval(leaseTimer); }
    };
    currentManualSelectionUi = surface;
    // No editor timeout. Only an actual document/navigation lease change retires the surface.
    const leaseTimer = setInterval(() => { if (!surface.current()) closeManualSelectionToolbar(); }, 200);
    const node = (tag, className, text = '') => {
        const item = document.createElement(tag); item.className = className; item.textContent = translateUi(text); return item;
    };
    const button = (text, className, label = text) => {
        const item = makeManualButton(translateUi(text), className); item.title = translateUi(label); item.setAttribute('aria-label', translateUi(label)); return item;
    };
    const status = node('div', 'sci-selection-status');
    status.setAttribute('role', 'status');
    const modeStatuses = new Map();
    const renderModeStatus = () => {
        const message = modeStatuses.get(toolbar.dataset.mode) || { text: '', error: false };
        status.textContent = message.text; status.classList.toggle('is-error', message.error);
        status.dataset.selectionStatusMode = toolbar.dataset.mode || '';
    };
    const announce = (text, error = false, mode = toolbar.dataset.mode || 'translation') => {
        if (!surface.current()) return;
        modeStatuses.set(mode, { text: translateUi(text), error }); renderModeStatus();
        positionManualFloating(toolbar, toolbarDescriptor.rect);
    };
    const speechStatus = node('div', 'sci-selection-speech-status');
    speechStatus.setAttribute('role', 'status');
    const top = node('div', 'sci-selection-top');
    const palette = node('div', 'sci-selection-palette');
    palette.setAttribute('aria-label', translateUi('高亮类别'));
    const categoryTip = node('div', 'sci-selection-category-tip');
    categoryTip.id = 'sci-selection-category-tip';
    categoryTip.setAttribute('role', 'tooltip');
    categoryTip.setAttribute('popover', 'manual');
    toolbar.append(categoryTip);
    let describedDot;
    function closeCategoryTip() {
        describedDot?.removeAttribute('aria-describedby');
        describedDot = null;
        if (categoryTip.matches(':popover-open')) categoryTip.hidePopover();
    }
    function positionCategoryTip() {
        const dot = describedDot;
        if (!dot || !categoryTip.matches(':popover-open')) return;
        const rect = dot.getBoundingClientRect(), win = dot.ownerDocument.defaultView;
        const width = categoryTip.offsetWidth, height = categoryTip.offsetHeight;
        const x = Math.max(3, Math.min(rect.left + (rect.width - width) / 2, win.innerWidth - width - 3));
        categoryTip.style.left = x + 'px';
        categoryTip.style.top = Math.max(0,rect.top - height - 5) + 'px';
    }
    function showCategoryTip(event) {
        const dot = event.target.closest('[data-category-id]');
        if (!dot || describedDot === dot || event.pointerType === 'touch') return;
        closeCategoryTip();
        describedDot = dot;
        categoryTip.textContent = dot.getAttribute('aria-label');
        dot.setAttribute('aria-describedby', categoryTip.id);
        categoryTip.showPopover();
        positionCategoryTip();
    }
    for (const type of ['pointerover','focusin']) palette.addEventListener(type, showCategoryTip);
    for (const type of ['pointerout','focusout','scroll','pointerdown']) palette.addEventListener(type, closeCategoryTip);
    palette.addEventListener('keydown', event => { if (event.key === 'Escape') closeCategoryTip(); });
    const context = node('div', 'sci-selection-context');
    const contextSelect = document.createElement('select');
    contextSelect.setAttribute('aria-label', translateUi('切换手动高亮类别的阅读情境'));
    if (toolbarDescriptor.readOnly && !toolbarDescriptor.pendingAnnotation) { palette.hidden = true; contextSelect.disabled = true; }
    contextSelect.hidden = true;
    const contextToggle = button('▾', 'sci-selection-context-toggle', '切换阅读情境');
    contextToggle.setAttribute('aria-expanded', 'false');
    contextToggle.setAttribute('aria-controls', 'sci-selection-context-menu');
    const contextMenu = node('div', 'sci-selection-context-menu');
    contextMenu.id = 'sci-selection-context-menu'; contextMenu.hidden = true;
    contextMenu.setAttribute('role', 'group'); contextMenu.setAttribute('aria-label', translateUi('阅读情境'));
    const closeContextMenu = () => { contextMenu.hidden = true; contextToggle.setAttribute('aria-expanded', 'false'); };
    function updateModes() {
        if (!toolbarDescriptor.manualAnalysisModeId) toolbarDescriptor.manualAnalysisModeId=currentManualAnalysisModeId;
        contextSelect.replaceChildren(); contextMenu.replaceChildren();
        for (const mode of currentManualAnalysisModes) {
            contextSelect.append(new Option(mode.name,mode.id));
            const choice=button(mode.name,'sci-selection-context-choice',mode.name);
            choice.dataset.modeId=mode.id;
            contextMenu.append(choice);
        }
        contextSelect.value=toolbarDescriptor.manualAnalysisModeId;
        contextSelect.disabled=!currentManualAnalysisModes.length || (toolbarDescriptor.readOnly && !toolbarDescriptor.pendingAnnotation);
    }
    updateModes();
    contextMenu.addEventListener('click',event=>{
        const choice=event.target.closest('button[data-mode-id]');
        if (!choice || contextSelect.disabled) return;
        contextSelect.value=choice.dataset.modeId; contextSelect.dispatchEvent(new Event('change',{bubbles:true}));
        closeContextMenu(); contextToggle.focus({preventScroll:true});
    });
    const openContextMenu = () => {
        if (contextSelect.disabled) return;
        contextMenu.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.modeId === contextSelect.value)));
        contextMenu.hidden = false; contextToggle.setAttribute('aria-expanded', 'true');
    };
    contextToggle.addEventListener('click', () => { if (contextMenu.hidden) openContextMenu(); else closeContextMenu(); });
    contextToggle.addEventListener('keydown', event => {
        if (event.key === 'ArrowDown') { event.preventDefault(); openContextMenu(); if (!contextMenu.hidden) contextMenu.querySelector('button')?.focus(); }
    });
    contextMenu.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeContextMenu(); contextToggle.focus(); }
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault(); const choices = [...contextMenu.querySelectorAll('button')]; const i = choices.indexOf(event.target);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : (i + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
            choices[next]?.focus();
        }
    });
    toolbar.addEventListener('pointerdown', event => { if (!context.contains(event.target) && !contextMenu.contains(event.target)) closeContextMenu(); });
    context.append(contextSelect, contextToggle);
    const dragHandle = button('', 'sci-selection-drag', '拖动划句弹窗');

    top.append(dragHandle, context, palette, contextMenu);
    const speech = button('', 'sci-selection-speech', '朗读所选文字');
    speech.dataset.state = 'idle';
    speech.setAttribute('aria-pressed', 'false'); speech.setAttribute('aria-busy', 'false');
    const speakerSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    speakerSvg.setAttribute('viewBox', '0 0 24 24'); speakerSvg.setAttribute('aria-hidden', 'true');
    speakerSvg.setAttribute('width', '18'); speakerSvg.setAttribute('height', '18');
    speakerSvg.setAttribute('fill', 'none'); speakerSvg.setAttribute('stroke', 'currentColor');
    speakerSvg.setAttribute('stroke-width', '1.6');
    const speakerPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const speechHeadPath = 'M4 9h4l5-4v14l-5-4H4ZM17 8a6 6 0 0 1 0 8M20 5a10 10 0 0 1 0 14';
    speakerPath.setAttribute('d', speechHeadPath);
    speakerPath.setAttribute('fill', 'none');
    speakerPath.setAttribute('stroke-linecap', 'round');
    speakerPath.setAttribute('stroke-linejoin', 'round');
    speakerSvg.appendChild(speakerPath); speech.appendChild(speakerSvg); top.appendChild(speech);
    speechController = SciLLM.createSelectionTtsController?.({
        sendMessage: message => chrome.runtime.sendMessage(message),
        getLease: () => speechLease,
        isCurrentLease: lease => lease?.selectionId === speechLease.selectionId && surface.validSource(),
        onState: state => {
            if (!surface.current()) return;
            speech.dataset.state = state.status;
            const active = ['loading', 'playing'].includes(state.status);
            speakerPath.setAttribute('d', state.status === 'playing' ? 'M6 6h12v12H6Z' : speechHeadPath);
            const label = active ? '停止朗读' : state.status === 'awaiting_play' ? '播放朗读' : '朗读所选文字';
            speech.title = translateUi(label); speech.setAttribute('aria-label', translateUi(label));
            speech.setAttribute('aria-pressed', String(active));
            speech.setAttribute('aria-busy', String(state.status === 'loading'));
            speechStatus.textContent = state.status === 'awaiting_play'
                ? translateUi('朗读：浏览器需要再次点击才能播放。') : state.status === 'error'
                ? translateUi(state.errorMessage || '朗读失败，请检查设置。')
                : state.noticeMessage ? translateUi(state.noticeMessage) : '';
            if (state.status === 'error' && state.canReadLocally) speechStatus.append(' ', localSpeech);
            speechStatus.classList.toggle('is-error', state.status === 'error');
            positionManualFloating(toolbar, toolbarDescriptor.rect);
        }
    }) || null;
    speech.disabled = !speechController;
    let speechButtonUsed = false;
    const speechText = () => toolbarDescriptor.translationText || toolbarDescriptor.text;
    const localSpeech = button('用本机音色朗读', 'sci-selection-speech-retry');
    localSpeech.addEventListener('click', event => {
        if (surface.validSource()) void speechController.speak({ text: speechText(), event, localOnly: true });
    });
    speech.addEventListener('click', event => {
        if (!surface.validSource() || !speechController) return;
        speechButtonUsed = true;
        const state = speechController.getState();
        if (['loading', 'playing'].includes(state.status)) speechController.stop();
        else if (state.status === 'awaiting_play') void speechController.resume({ event });
        else void speechController.speak({ text: speechText(), event, automatic: false });
    });
    const body = node('div', 'sci-selection-body');
    const content = node('div', 'sci-selection-content');
    const rail = node('div', 'sci-selection-rail'); rail.setAttribute('role', 'tablist');
    rail.setAttribute('aria-label', translateUi('选区工具模式')); rail.setAttribute('aria-orientation', 'vertical');
    const panes = {}, tabs = {};
    for (const [mode, label, icon] of [
        ['translation', '本地翻译', 'translate'], ['note', '手写备注', 'note-pencil'],
        ['addition', '缩略词表与高亮规则', 'glossary']
    ]) {
        const pane = node('section', 'sci-selection-pane');
        pane.id = 'sci-selection-pane-' + mode; pane.setAttribute('role', 'tabpanel');
        pane.setAttribute('aria-label', translateUi(label)); pane.hidden = true; panes[mode] = pane;
        const tab = button('', 'sci-selection-mode', label);
        tab.id = 'sci-selection-tab-' + mode; tab.dataset.selectionMode = mode;
        tab.setAttribute('role', 'tab'); tab.setAttribute('aria-controls', pane.id);
        pane.setAttribute('aria-labelledby', tab.id);
        if (icon === 'glossary') tab.appendChild(SciLLM.createGlossaryIcon(document, 18));
        else {
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
            svg.setAttribute('width', '18'); svg.setAttribute('height', '18');
            svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.6');
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', {
                translate: 'M3 5h12M9 2v3M12 5c-1 6-4 9-9 11M5 8c2 4 5 6 9 8m0 5 4-11 4 11m-7-3h6',
                'note-pencil': 'M13 3H4v18h16V11M8 17h8m-4-8 6-6 3 3-6 6-4 1 1-4Z'
            }[icon]);
            svg.appendChild(path); tab.appendChild(svg);
        }
        tabs[mode] = tab; rail.appendChild(tab);
        if (mode === 'translation' && !opening.translationAllowed) tab.disabled = true;
        if (toolbarDescriptor.readOnly && !toolbarDescriptor.pendingAnnotation && mode !== 'translation') tab.disabled = true;
        tab.addEventListener('click', () => switchMode(mode));
    }
    body.append(content, rail); toolbar.append(top, speechStatus, body, status);

    const translationResult = node('div', 'sci-selection-translation-result', '仅翻译所选文字，论文文本在本机处理。');
    translationResult.setAttribute('aria-live', 'polite');
    const translate = button('重新翻译', 'sci-selection-translate');
    translate.hidden = true;
    const translateHint = node('p', 'sci-selection-hint', '首次使用或资源缺失时，浏览器可能需要下载翻译资源。');
    const meter = node('div', 'sci-selection-progress'), meterLabel = node('span'), meterDetail = node('span');
    const track = document.createElement('progress'); track.max = 1;
    const meterLine = node('div', 'sci-selection-progress-line');
    meterLabel.setAttribute('role','status');
    meterLine.append(meterLabel, meterDetail); meter.append(meterLine, track); meter.hidden = true;
    panes.translation.append(translationResult, meter, translateHint, translate);
    const resize = button('', 'sci-selection-resize', '拖动或用方向键调整宽高，Ctrl / Option 加滚轮可调整字号');
    toolbar.append(resize);
    const sourceApi = globalThis.BrevessTranslationSource;
    function paint(element, text, spans, appearance) {
        if (sourceApi?.paintScientific) sourceApi.paintScientific(element,text,spans,appearance); else element.textContent=text;
    }
    function stopHover() {
        controls?.reset();
        if (!hoverSource) return;
        unlinkTranslation?.(); unlinkTranslation = null;
        hoverSource = null; surface.cancelTasks({stopSpeech:false});
        translationResult.textContent = ''; translate.hidden = false; translate.disabled = false; translate.removeAttribute('aria-busy');
    }
    if (toolbarDescriptor.translationSelection) {
        translationResult.textContent = toolbarDescriptor.text;
        translateHint.textContent = translateUi('已选中译文，可朗读；保存高亮或备注请选中对应原文。');
        tabs.translation.setAttribute('aria-label', translateUi('译文选区'));
        tabs.translation.title = translateUi('译文选区');
    }
    let selectedProjection = toolbarDescriptor.selectionProjection;
    const runTranslation = async () => {
        if (!opening.translationAllowed && !hoverSource) return;
        if (translationController) return;
        const reading = hoverSource;
        const valid = () => reading ? surface.current() && reading === hoverSource && reading.element.isConnected && (!reading.isCurrent || reading.isCurrent()) &&
            toolbar.dataset.pinned === 'true' && toolbar.dataset.mode === 'translation' : surface.validSource();
        if (!valid()) { announce('页面正文已变化，请重新选择文字', true, 'translation'); return; }
        const selected = !reading && !toolbarDescriptor.translationSelection && toolbarDescriptor.selectionRange &&
            (selectedProjection ||= sourceApi?.extractSource(toolbarDescriptor.selectionRange));
        if (selected?.text) toolbarDescriptor.translationText=selected.text;
        const source = reading || (selected?.text ? selected : {text:toolbarDescriptor.translationText ?? toolbarDescriptor.text});
        const adapter = globalThis.__brevessBilingualTranslation;
        if (!adapter?.translateSelection) {
            translate.hidden = false;
            announce('当前浏览器的本地翻译接口不可用，未启用云端翻译。', true, 'translation'); return;
        }
        surface.cancelTasks({ stopSpeech: false }); const ticket = epoch;
        const controller = new AbortController(); translationController = controller;
        unlinkTranslation?.(); unlinkTranslation = null;
        const sentenceBreaks = [];
        function present(text, sourceEnd) {
            unlinkTranslation?.();
            paint(translationResult, text, source.scientificContext, source.appearance);
            unlinkTranslation = adapter.linkSelectionTranslation?.(translationResult, source,
                () => valid() && ticket === epoch && toolbar.dataset.mode === 'translation', sourceEnd, sentenceBreaks);
        }
        translate.hidden = true; translateHint.hidden = true;
        translate.disabled = true; translate.setAttribute('aria-busy', 'true');
        translationResult.replaceChildren();
        const translationStartedAt = Date.now();
        const progressApi = globalThis.BrevessBilingualTranslationContent;
        const estimate = progressApi.localProgressClock();
        const duration = seconds => Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0');
        let step = progressApi.localProgressStep(), meterTimer;
        function renderMeter(value) {
            if (value) step = progressApi.localProgressStep(value);
            const elapsed = Math.floor((Date.now()-translationStartedAt)/1000), remaining = estimate(step);
            meter.hidden = false; meter.dataset.stage = step.stage;
            const label = translateUi(step.label);
            if (meterLabel.textContent !== label) meterLabel.textContent = label;
            track.setAttribute('aria-label', label);
            const detail = [];
            if (Number.isFinite(step.ratio)) {
                track.value = step.ratio;
                detail.push(Math.floor(step.ratio*100)+'%');
                if (step.total) detail.push(step.done+' / '+step.total);
            } else track.removeAttribute('value');
            if (remaining !== null) detail.push(translateUi('预计剩余')+' '+duration(remaining));
            else if (elapsed >= 2) detail.push(translateUi('已用时间')+' '+duration(elapsed));
            meterDetail.textContent = detail.join(' · ');
        }
        renderMeter();
        meterTimer = setInterval(() => renderMeter(), 1000);
        const stopMeter = () => {
            clearInterval(meterTimer);
            if (stopTranslationMeter === stopMeter) { meter.hidden = true; stopTranslationMeter = null; }
        };
        stopTranslationMeter = stopMeter;
        let translationOutcome = 'cancelled';
        try {
            const result = await adapter.translateSelection(source.text, {
                scientificContext:source.scientificContext,
                signal: controller.signal,
                onProgress: progress => {
                    if (!valid() || ticket !== epoch || controller.signal.aborted) return;
                    renderMeter({...progress, phase:progress?.phase === 'queued' ? 'queued' : 'translating'});
                    if (progress?.translatedText && progress.sourceEnd > 0) {
                        const end = progress.sourceEnd;
                        if (end > (sentenceBreaks.at(-1)?.en || 0)) sentenceBreaks.push({en:end, zh:progress.translatedText.length});
                        present(progress.translatedText, end);
                        translateHint.hidden = true;
                    }
                },
                onState: state => {
                    if (!surface.current() || ticket !== epoch) return;
                    if (step.stage !== 'text' && ['idle','checking','rechecking','initializing','downloading','ready','glossary','awaiting-gesture'].includes(state.phase))
                        renderMeter(state);
                }
            });
            if (valid() && ticket === epoch) {
                present(result, source.text.length); translateHint.hidden = true; translate.textContent = translateUi('重新翻译');
                translationOutcome = 'success';
            }
        } catch (error) {
            if (surface.current() && ticket === epoch && error.code !== 'ABORTED') {
                translationOutcome = 'failed';
                unlinkTranslation?.(); unlinkTranslation = null;
                translate.hidden = false; translateHint.hidden = false;
                translate.textContent = translateUi('重试翻译');
                const unavailable = ['API_UNAVAILABLE', 'LANGUAGE_UNAVAILABLE', 'NATIVE_UNAVAILABLE'].includes(error.code);
                const message = unavailable ? '当前浏览器无法启动本机英译中模型。'
                    : globalThis.BrevessBilingualTranslationContent?.localTranslationErrorMessage(error) || '本地翻译失败';
                paint(translationResult,(error.partialTranslation?.translatedText
                    ? error.partialTranslation.translatedText + '\n' + translateUi('其余内容未完成，可重试。') + '\n' : '') + translateUi(message), source.scientificContext);
                translateHint.textContent = translateUi(unavailable
                    ? '可在浏览器右键菜单中翻译选区，或稍后重试本地翻译。'
                    : '首次使用或资源缺失时，浏览器可能需要下载翻译资源。');

            }
        } finally {
            stopMeter();
            if (!reading && surface.current() && ticket === epoch) void chrome.runtime.sendMessage({
                type: 'ARTICLE_NOTIFICATION', timestamp: Date.now(), pageUrl: effectiveArticlePageUrl(), documentIdentity: contentDocumentIdentity,
                level: translationOutcome === 'failed' ? 'error' : translationOutcome === 'success' ? 'success' : 'info',
                task: { label: '划句翻译', engine: '浏览器本地翻译', models: [], requests: 0,
                    elapsedMs: Math.max(0, Date.now() - translationStartedAt), status: translationOutcome,
                    usageState: 'unavailable' }
            }).catch(() => {});
            if (ticket === epoch) { translationController = null; translate.disabled = false; translate.removeAttribute('aria-busy'); }
        }
    };
    translate.addEventListener('click', runTranslation);

    const note = node('textarea', 'sci-selection-note');
    note.rows = 5; note.maxLength = 4000; note.placeholder = translateUi('写下判断、疑问或后续线索');
    note.setAttribute('aria-label', translateUi('手写备注'));
    const retainedDraft = draftKey && manualAnnotationDrafts.get(draftKey);
    note.value = retainedDraft?.sourceIdentity === manualAnnotationSourceIdentity(existingAnnotation)
        ? retainedDraft.note : savedNote;
    note.addEventListener('input', () => {
        if (!draftKey) return;
        manualAnnotationDrafts.set(draftKey, { note: note.value, sourceIdentity: manualAnnotationSourceIdentity(existingAnnotation) });
    });
    async function deleteSelectedAnnotations() {
        if (toolbarDescriptor.paperRow) {
            await crossFormatNoteAction('delete', toolbarDescriptor.paperRow);
            surface.annotations = [];
        } else {
            if (!surface.current()) throw new Error('当前文献已变化');
            const item = surface.annotations[0];
            if (item && manualAnnotationById(item.annotationId)) {
                const response = await sendManualMessage({type:'ANNOTATION_DELETE', documentId:toolbarDescriptor.documentId,
                    annotationId:item.annotationId, expectedUpdatedAt:item.updatedAt, selectionMembers:item.selectionGroupId
                        ? surface.annotations.map(row => ({id:row.annotationId, version:row.updatedAt})) : undefined});
                if (currentManualDocument?.documentId !== toolbarDescriptor.documentId ||
                    articleWorkspaceLifecycleGeneration !== workspaceLifecycle || contentNavigationIdentity() !== navigationIdentity) return;
                updateCurrentManualRecord(response.record);
                restoreManualAnnotations(currentManualDocument.record.annotations); scheduleCurrentArticleArchiveSave();
            }
            surface.annotations = [];
        }
        if (draftKey) manualAnnotationDrafts.delete(draftKey);
    }
    if (existingAnnotation) {
        const quote = node('blockquote', 'sci-selection-note-quote'); quote.textContent = toolbarDescriptor.text || existingAnnotation.quote || '';
            quote.setAttribute('translate', 'no');
        const meta = node('div', 'sci-selection-note-meta');
        const categoryLabel = node('span', 'sci-selection-note-category');
        categoryLabel.textContent = selectedCategory?.name || translateUi('仅备注');
        const remove = button('删除标注', 'sci-selection-delete');
        remove.addEventListener('click', async event => {
            if (!event.isTrusted) return;
            if (saving || surface.dismissPending || !surface.validSource()) return;
            saving = true; remove.disabled = true;
            try {
                await deleteSelectedAnnotations();
                if (surface.current() || (currentManualDocument?.documentId === toolbarDescriptor.documentId &&
                    currentManualSelectionUi?.descriptor.existingAnnotation?.annotationId === existingAnnotation.annotationId)) closeManualSelectionToolbar();
                showManualStatus('手动标注已删除', 'success');
            } catch (error) { announce('删除失败：' + error.message, true, 'note'); }
            finally { saving = false; remove.disabled = false; }
        });
        meta.append(categoryLabel, remove); panes.note.append(quote, meta);
    }
    const noteSharing = node('div', 'sci-selection-note-sharing-controls');
    const editor = SciLLM.privateTextField(note);
    editor.classList.add('sci-selection-note-editor');
    panes.note.append(editor);
    if (toolbarDescriptor.translationSelection) panes.note.append(node('p', 'sci-selection-hint', '点击弹窗外即可将备注保存到对应原文。'));
    panes.note.append(noteSharing);
    appendManualNoteSharingControls(noteSharing, surface, note, announce, translateUi);
    const prepareAnnotation = () => {
        if (!toolbarDescriptor.pendingAnnotation) return Promise.resolve();
        if (annotationPreparation) return annotationPreparation;
        annotationPreparation = (async () => {
            const resolved = await toolbarDescriptor.prepareAnnotation?.();
            if (!surface.validSource()) throw new Error('页面正文已变化，请重新选择文字');
            if (!resolved?.validation?.valid || !resolved.documentId || !resolved.anchor) {
                throw new Error(resolved?.validation?.message || '标注位置尚未准备好，请稍后重试');
            }
            Object.assign(toolbarDescriptor, resolved, { readOnly:false, pendingAnnotation:false, manualAnalysisModeId:currentManualAnalysisModeId || toolbarDescriptor.manualAnalysisModeId });
            updateModes();
            renderCategories();
            announce('', false, 'note');
        })().finally(() => { annotationPreparation = null; });
        return annotationPreparation;
    };
    const writeAnnotation = async (category, text) => {
        if (!surface.validSource()) { announce('页面正文已变化，请重新选择文字', true, 'note'); return false; }
        saving = true; contextSelect.disabled = true;
        palette.querySelectorAll('button').forEach(item => { item.disabled = true; });
        try {
            if (toolbarDescriptor.pendingAnnotation) announce('正在准备标注位置，备注已保留…', false, 'note');
            await prepareAnnotation();
            const clearNote = !category && !text.trim();
            if (clearNote) await deleteSelectedAnnotations();
            else await saveSelectionSurfaceAnnotations(surface, category, text);
            if (!surface.current()) return false;
            selectedCategory = requestedCategory = category; savedNote = text; hasSavedAnnotation = !clearNote;
            if (draftKey && note.value === text) manualAnnotationDrafts.delete(draftKey);
            const categoryLabel = panes.note.querySelector('.sci-selection-note-category');
            if (categoryLabel) categoryLabel.textContent = category?.name || translateUi('仅备注');
            palette.querySelectorAll('button').forEach(item => item.setAttribute('aria-pressed', String(item.dataset.categoryId === category?.categoryId)));
            appendManualNoteSharingControls(noteSharing, surface, note, announce, translateUi);
            announce('已保存', false, 'note');
            return true;
        } catch (error) { announce('保存失败：' + error.message + '。草稿仍保留，可重试。', true, 'note'); return false; }
        finally {
            saving = false;
            if (surface.current()) {
                contextSelect.disabled = !currentManualAnalysisModes.length;
                palette.querySelectorAll('button').forEach(item => { item.disabled = false; });
            }
        }
    };
    function persist(category, text) {
        if (!saveTask) saveTask = writeAnnotation(category, text).finally(() => { saveTask = null; });
        return saveTask;
    }
    async function dismissOutside(pinned) {
        if (surface.dismissPending || (saving && !saveTask)) return;
        if (toolbarDescriptor.readOnly && !toolbarDescriptor.pendingAnnotation) {
            if (!pinned) closeManualSelectionToolbar();
            return;
        }
        surface.dismissPending = true;
        if (!pinned) { closeCategoryTip(); toolbar.hidden = true; }
        let saved = false;
        try {
            if (saveTask && !await saveTask) return;
            const text = await SciLLM.readPrivateTextField(note);
            if (!surface.current()) return;
            const needsWrite = hasSavedAnnotation
                ? text !== savedNote || requestedCategory?.categoryId !== selectedCategory?.categoryId
                : Boolean(text.trim() || colorChosen || surface.annotations.some(item => item.updatedAt));
            saved = !needsWrite || await persist(requestedCategory, text);
        } catch (error) { announce(error.message, true, 'note'); }
        finally {
            surface.dismissPending = false;
            if (surface.current()) {
                const next = surface.nextSelection; surface.nextSelection = null;
                if (saved) {
                    if (!pinned || (existingAnnotation && !hasSavedAnnotation)) closeManualSelectionToolbar();
                    if (next && next.descriptor.sourceCurrent?.() !== false) {
                        showManualSelectionToolbar(next.descriptor, {event:next.event});
                    }
                } else {
                    toolbar.hidden = false; switchMode('note');
                    note.focus({preventScroll:true});
                }
            }
        }
    }

    const ruleDetails = node('details', 'sci-selection-rule-options');
    ruleDetails.appendChild(node('summary', '', '加入高亮规则'));
    const ruleCategory = node('select', 'sci-selection-rule-category'); ruleCategory.setAttribute('aria-label', translateUi('选择要填入固定短语的高亮规则'));
    const ruleActions = node('div', 'sci-selection-rule-actions');
    const include = button('加入白名单', 'sci-manual-rule-include');
    const exclude = button('加入黑名单', 'sci-manual-rule-exclude');
    for (const [control, type] of [[include, 'include'], [exclude, 'exclude']]) control.addEventListener('click', () => {
        if (!surface.validSource()) { announce('页面正文已变化，请重新选择文字', true); return; }
        void appendManualFixedPhrase(ruleCategory.value, type, toolbarDescriptor, [ruleCategory, include, exclude], { keepOpen: true, isCurrent: surface.validSource });
    });
    ruleActions.append(include, exclude); ruleDetails.append(ruleCategory, ruleActions); panes.addition.appendChild(ruleDetails);
    let abbreviation;
    if (rebindAnnotation) {
        const rebind = button('重新绑定此标注', 'sci-selection-rebind');
        rebind.addEventListener('click', event => { if (event.isTrusted && surface.validSource()) void reanchorManualAnnotation(rebindAnnotation.annotationId); });
        panes.addition.appendChild(rebind);
    }
    if (currentManualUnresolved.length) {
        const details = node('details', 'sci-selection-unresolved');
        details.appendChild(node('summary', '', '待重新定位 ' + currentManualUnresolved.length));
        const unresolved = appendUnresolvedManualList(details); unresolved.hidden = false; panes.addition.appendChild(details);
    }
    const renderCategories = () => {
        const categories = manualCategoriesForAnalysisMode(toolbarDescriptor.manualAnalysisModeId);
        closeCategoryTip();
        palette.style.setProperty('--sci-color-count', String(Math.max(1, categories.length)));
        palette.replaceChildren(); ruleCategory.replaceChildren();
        categories.forEach(category => {
            const dot = button('', 'sci-selection-color', category.name);
            dot.removeAttribute('title'); dot.setAttribute('aria-label', category.name);
            dot.dataset.categoryId = category.categoryId;
            dot.style.setProperty('--sci-category-color', category.color);
            dot.setAttribute('aria-pressed', String(selectedCategory?.categoryId === category.categoryId));
            dot.addEventListener('click', event => {
                if (!event.isTrusted || saving || surface.dismissPending) return;
                colorChosen = true;
                requestedCategory = category;
                void persist(category, note.value);
            });
            palette.appendChild(dot); ruleCategory.appendChild(new Option(category.name, category.categoryId));
        });
        include.disabled = exclude.disabled = !categories.length;
        context.title = currentManualAnalysisModes.find(mode => mode.id === contextSelect.value)?.name || '阅读情境';
    };
    const prepareEditor = () => { if (toolbarDescriptor.pendingAnnotation)
        void prepareAnnotation().catch(error => announce(error.message + '；备注草稿仍保留。',true,'note'));
    };
    contextSelect.addEventListener('change', () => {
        const choice={id:contextSelect.value};
        pendingManualModeChoice=choice;
        currentManualAnalysisModeId=toolbarDescriptor.manualAnalysisModeId=choice.id;
        currentManualActiveCategories=manualCategoriesForAnalysisMode(choice.id);
        void sendManualMessage({type:'LLM_UPDATE_PREFERENCES',preferences:{readingViewId:choice.id}}).then(state=>{
            if (pendingManualModeChoice!==choice) return;
            pendingManualModeChoice=null;applyManualAnalysisSettings(state);
            currentManualSelectionUi?.syncReadingMode?.();
        }).catch(error=>{
            if (pendingManualModeChoice!==choice) return;
            pendingManualModeChoice=null;void refreshManualAnalysisSettings();
            announce('阅读情境未保存：'+error.message,true);
        });
        if (!surface.annotations.length) { selectedCategory = requestedCategory = null; colorChosen = false; }
        renderCategories(); positionManualFloating(toolbar, toolbarDescriptor.rect);
    });
    function switchMode(mode) {
        if (tabs[mode]?.disabled) return;
        if (toolbarDescriptor.readOnly && !toolbarDescriptor.pendingAnnotation && mode !== 'translation') return;
        if (toolbar.dataset.mode && toolbar.dataset.mode !== mode) {
            stopHover();
            if (translationController) {
                translationResult.textContent = translateUi('已取消，可重新翻译。');
                translate.hidden = false; translate.textContent = translateUi('重新翻译');
            }
            surface.cancelTasks();
            translate.disabled = false; translate.removeAttribute('aria-busy');
        }
        toolbar.dataset.mode = mode;
        if (mode==='addition' && !abbreviation) {
            abbreviation=appendManualAbbreviationEditor(panes.addition,toolbarDescriptor,{keepOpen:true,isCurrent:surface.validSource});
            abbreviation.hidden=false;
        }
        if (panes[mode].parentNode!==content) content.append(panes[mode]);
        renderModeStatus();
        for (const key of Object.keys(panes)) {
            panes[key].hidden = key !== mode; tabs[key].setAttribute('aria-selected', String(key === mode));
            tabs[key].tabIndex = key === mode ? 0 : -1;
        }
        positionManualFloating(toolbar, toolbarDescriptor.rect);
        if (toolbar.isConnected && mode!=='translation') prepareEditor();
    }
    rail.addEventListener('keydown', event => {
        const keys = Object.keys(tabs).filter(key => !tabs[key].disabled), index = keys.indexOf(event.target.dataset.selectionMode);
        if (index < 0 || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 :
            (index + (event.key === 'ArrowDown' ? 1 : -1) + keys.length) % keys.length;
        switchMode(keys[next]); tabs[keys[next]].focus();
    });
    toolbar.addEventListener('keydown', event => { if (globalThis.BrevessInputTools?.isEditingEvent(event)) return; if (event.key === 'Escape') { event.preventDefault(); closeManualSelectionToolbar(); } });
    toolbar.addEventListener('toggle', () => positionManualFloating(toolbar, toolbarDescriptor.rect), true);
    controls = bindSelectionReaderControls(toolbar,dragHandle,resize, pinned => {
        if (!pinned) {
            stopHover(); tabs.translation.disabled=!opening.translationAllowed;
            if (!opening.translationAllowed) switchMode('note');
            return;
        }
        tabs.translation.disabled=false;closeCategoryTip();
        if (!opening.translationAllowed) {translationResult.textContent=toolbarDescriptor.text; translateHint.hidden=true;}
        if (toolbar.dataset.mode !== 'translation') { switchMode('translation'); void runTranslation(); }
    }, source => {
        if (!surface.current()) return;
        clearSelectionMark(); surface.cancelTasks({stopSpeech:false}); hoverSource=source;
        void runTranslation();
    }, translateUi);
    renderCategories();
    switchMode(opening.mode);
    if (opening.mode === 'translation' && selectionEvent?.isTrusted && !toolbarDescriptor.translationSelection) {
        globalThis.__brevessBilingualTranslation?.prepareSelection?.(selectionEvent);
    }
    document.documentElement.appendChild(toolbar);
    positionManualFloating(toolbar,toolbarDescriptor.rect);
    if (previousPin) {
        Object.assign(toolbar.style,{left:previousPin.left,top:previousPin.top,width:previousPin.width,height:previousPin.height});
        if (previousPin.height) toolbar.dataset.resized='true';
        if (previousPin.font) toolbar.style.setProperty('--sci-selection-font',previousPin.font);
        controls.setPin(true);
    }
    if (descriptor.llmMark) appendAiFeedbackEditor(panes.note, descriptor.llmMark);
    (previousPin ? dragHandle : toolbar.dataset.mode==='note' ? note : descriptor.focusModeSelect ? contextToggle : tabs[toolbar.dataset.mode]).focus({ preventScroll: true });
    cancelAfterPaint = scheduleManualAfterPaint(() => {
        if (!surface.current()) return;
        if (toolbar.dataset.mode === 'translation' && !toolbarDescriptor.translationSelection) void runTranslation();
        else if (toolbarDescriptor.prepareText) toolbarDescriptor.translationText = toolbarDescriptor.prepareText();
        if (toolbar.dataset.mode!=='translation') prepareEditor();
        else if (toolbarDescriptor.pendingAnnotation && !currentManualCategories.length) {
            // A translation needs only the selected passage. Fetch the palette
            // independently; preparing an editable document may index a whole paper.
            void sendManualMessage({type:'LLM_GET_SETTINGS'}).then(settings=>{
                if (!surface.current()) return;
                applyManualAnalysisSettings(settings); updateModes(); renderCategories();
            }).catch(()=>{});
        }
        if (manualSelectionAutoRead !== false && selectionEvent?.isTrusted === true && !existingAnnotation && speechController) {
            const preference = manualSelectionAutoRead ?? sendManualMessage({type:'TTS_GET_PUBLIC_SETTINGS'})
                .then(settings => manualSelectionAutoRead ??= settings?.autoPlay === true, () => false);
            void Promise.resolve(preference).then(enabled => {
                if (enabled && manualSelectionAutoRead !== false && !speechButtonUsed && surface.validSource()) {
                    void speechController.speak({ text: speechText(), event: selectionEvent, automatic: true });
                }
            });
        }
    });
}
/* production:showManualSelectionToolbar:end */

/* production:closeManualSelectionToolbar:start */
function closeManualSelectionToolbar(options) {
    currentManualSelectionUi?.dispose(options);
    currentManualSelectionUi = null;
    document.getElementById('sci-manual-toolbar')?.remove();
    currentManualSelection = null;
    manualUiLifecycle.retain({ selection: null });
}
/* production:closeManualSelectionToolbar:end */

/* production:clampManualFloating:start */
function clampManualFloating(element, left, top, preferred) {
    if (element.ownerDocument !== document || !element.isConnected) return;
    const area=manualVisibleViewport();
    const edgeSize=preferred || manualEdgeSizes.get(element);
    if (edgeSize) { fitDraggedSelection(element,left,top,edgeSize,area); return; }
    const maxWidth=Math.max(0,area.right-area.left)+'px';
    if (element.style.maxWidth!==maxWidth) element.style.maxWidth=maxWidth;
    const {width,height}=element.getBoundingClientRect();
    element.style.left=Math.max(area.left,Math.min(left,area.right-width))+'px';
    element.style.top=Math.max(area.top,Math.min(top,area.bottom-height))+'px';
}
/* production:clampManualFloating:end */

/* production:bindManualFloatingDrag:start */
function bindManualFloatingDrag(element, handle, togglePin) {
    let drag = null;
    const stop = () => {
        const pointerId = drag?.pointerId;
        drag = null;
        handle.style.cursor = '';
        if (pointerId !== undefined && handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
    };
    const down = event => {
        if (event.button !== 0 || event.isPrimary === false) return;
        event.preventDefault(); event.stopPropagation();
        const rect = element.getBoundingClientRect();
        drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
        if (element.id==='sci-manual-toolbar' && element.ownerDocument===document) {
            drag.preferred=manualEdgeSizes.get(element) || {width:rect.width,height:rect.height,
                cssWidth:element.style.width,cssHeight:element.style.height};
        }
        handle.setPointerCapture?.(event.pointerId);
        if (element.ownerDocument === document) handle.style.cursor = 'grabbing';
    };
    const move = event => {
        if (!drag || drag.pointerId !== event.pointerId) return;
        event.preventDefault(); event.stopPropagation();
        if (!drag.moved && Math.hypot(event.clientX-drag.x, event.clientY-drag.y) < 4) return;
        drag.moved = true;
        element.dataset.manualPositioned = 'true';
        clampManualFloating(element, drag.left + event.clientX - drag.x, drag.top + event.clientY - drag.y, drag.preferred);
    };
    const key = event => {
        const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        if (!directions[event.key]) return;
        event.preventDefault(); event.stopPropagation();
        const rect = element.getBoundingClientRect(), [x, y] = directions[event.key];
        element.dataset.manualPositioned = 'true';
        clampManualFloating(element, rect.left + x * (event.shiftKey ? 32 : 8), rect.top + y * (event.shiftKey ? 32 : 8));
    };
    const up = event => {
        if (!drag || drag.pointerId !== event.pointerId) return;
        const clicked = !drag.moved; stop();
        if (clicked) togglePin?.();
    };
    const swallow = event => { event.preventDefault(); event.stopPropagation(); if (event.detail === 0) togglePin?.(); };
    const bindings = [['pointerdown', down], ['pointermove', move], ['pointerup', up],
        ['pointercancel', stop], ['lostpointercapture', stop], ['keydown', key], ['click', swallow]];
    for (const [type, callback] of bindings) handle.addEventListener(type, callback);
    window.addEventListener('blur', stop);
    return () => { stop(); window.removeEventListener('blur', stop);
        for (const [type, callback] of bindings) handle.removeEventListener(type, callback); };
}
/* production:bindManualFloatingDrag:end */

/* production:positionManualFloating:start */
function positionManualFloating(element, rect) {
    if (element.ownerDocument !== document || !element.isConnected) return;
    const area=manualVisibleViewport(), current=element.getBoundingClientRect();
    if (element.dataset.manualPositioned === 'true') {
        clampManualFloating(element,current.left,current.top);
        return;
    }
    const left=Math.max(area.left,Math.min((rect.left+rect.right-current.width)/2,area.right-current.width));
    const below=rect.bottom+8;
    const top=below+current.height<=area.bottom ? below : rect.top-current.height-8;
    element.style.left=left+'px';
    element.style.top=Math.max(area.top,Math.min(top,area.bottom-current.height))+'px';
}
/* production:positionManualFloating:end */

/* production:makeManualButton:start */
function makeManualButton(label, className = '') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    return button;
}
/* production:makeManualButton:end */

/* production:scheduleManualAfterPaint:start */
function scheduleManualAfterPaint(callback) {
    let disposed = false, timer = null;
    // The browser paints the toolbar before source projection or model work.
    if (typeof requestAnimationFrame !== 'function') { callback(); return () => {}; }
    const frame = requestAnimationFrame(() => {
        timer = setTimeout(() => { if (!disposed) callback(); }, 0);
    });
    return () => { disposed = true; cancelAnimationFrame(frame); if (timer !== null) clearTimeout(timer); };
}
/* production:scheduleManualAfterPaint:end */

/* production:manualAnnotationDraftKey:start */
function manualAnnotationDraftKey(documentId, annotationId) {
    return `${documentId}\u0000${annotationId}`;
}
/* production:manualAnnotationDraftKey:end */

/* production:manualAnnotationSourceIdentity:start */
function manualAnnotationSourceIdentity(annotation) {
    return JSON.stringify([annotation?.annotationId, annotation?.quote, annotation?.prefix,
        annotation?.suffix, annotation?.blockFingerprint, annotation?.startOffset,
        annotation?.endOffset, annotation?.pdfAnchor || null]);
}
/* production:manualAnnotationSourceIdentity:end */

/* production:selectionSurfaceExistingAnnotationCurrent:start */
function selectionSurfaceExistingAnnotationCurrent(descriptor) {
    const original = descriptor.existingAnnotation;
    if (descriptor.paperRow) {
        const live = crossFormatLocalView.rows.find(row => row.key === descriptor.paperRow.key);
        return live?.association?.state === 'active' && live.location?.status === 'located' &&
            manualAnnotationSourceIdentity(live.source) === manualAnnotationSourceIdentity(original);
    }
    const current = original && manualAnnotationById(original.annotationId);
    if (!current || manualAnnotationSourceIdentity(current) !== manualAnnotationSourceIdentity(original)) return false;
    if (!original.pdfAnchor) return true;
    const native = globalThis.__brevessNativePdfDocument;
    return Number(descriptor.pdfDocumentGeneration) === Number(native?.documentGeneration) &&
        SciLLM.pdfAnchorMatchesDocument?.(original.pdfAnchor, native?.structure?.documentHash || '') === true;
}
/* production:selectionSurfaceExistingAnnotationCurrent:end */

/* production:manualAnnotationById:start */
function manualAnnotationById(annotationId) {
    return currentManualDocument?.record?.annotations?.find(
        annotation => annotation.annotationId === annotationId
    ) || null;
}
/* production:manualAnnotationById:end */

/* production:manualCategoryById:start */
function manualCategoryById(categoryId) {
    return currentManualCategories.find(category => category.categoryId === categoryId) || null;
}
/* production:manualCategoryById:end */

/* production:manualCategoriesForAnalysisMode:start */
function manualCategoriesForAnalysisMode(modeId = currentManualAnalysisModeId) {
    const selectedModeId = String(modeId || '');
    const mode = currentManualAnalysisModes.find(item => item.id === selectedModeId);
    if (!mode) return currentManualCategories;
    const categoriesById = new Map(currentManualCategories.map(category => [
        category.categoryId, category
    ]));
    return mode.categoryIds.map(categoryId => categoriesById.get(categoryId))
        .filter(Boolean);
}
/* production:manualCategoriesForAnalysisMode:end */

/* production:pastelManualColor:start */
function pastelManualColor(color) {
    return SciLLM.manualHighlightColor(color);
}
/* production:pastelManualColor:end */

/* production:automaticAnnotationId:start */
function automaticAnnotationId(sourceType = 'automatic') {
    return globalThis.crypto?.randomUUID?.() ||
        `${sourceType}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
/* production:automaticAnnotationId:end */

/* production:appendManualAbbreviationEditor:start */
function appendManualAbbreviationEditor(toolbar, descriptor, options = {}) {
    const panel = document.createElement('section');
    panel.className = 'sci-manual-abbreviation-panel';
    panel.hidden = true;

    const heading = document.createElement('strong');
    heading.textContent = '加入本文缩略词表';
    const hint = document.createElement('p');
    hint.textContent = '缩写可留空。无缩写词条会加入本机翻译词库。';
    panel.append(heading, hint);

    const draft = SciLLM.inferSelectedAbbreviationDraft(descriptor?.text || '');
    const fields = document.createElement('div');
    fields.className = 'sci-manual-abbreviation-fields';
    const abbreviationLabel = document.createElement('label');
    abbreviationLabel.textContent = '缩写';
    const abbreviationInput = document.createElement('input');
    abbreviationInput.type = 'text';
    abbreviationInput.maxLength = 30;
    abbreviationInput.value = draft.abbreviation;
    abbreviationInput.setAttribute('aria-label', '手动缩写');
    abbreviationLabel.appendChild(abbreviationInput);
    const fullNameLabel = document.createElement('label');
    fullNameLabel.textContent = '全称';
    const fullNameInput = document.createElement('input');
    fullNameInput.type = 'text';
    fullNameInput.maxLength = 240;
    fullNameInput.value = draft.fullName;
    fullNameInput.placeholder = '例如 tumor necrosis factor';
    fullNameInput.setAttribute('aria-label', '手动缩写全称');
    fullNameLabel.appendChild(fullNameInput);
    const meaningLabel = document.createElement('label'), definitionLabel = document.createElement('label');
    meaningLabel.textContent = '中文全称'; definitionLabel.textContent = '含义';
    const meaningInput = document.createElement('input'), definitionInput = document.createElement('input');
    meaningInput.maxLength = 240; definitionInput.maxLength = 1000;
    meaningLabel.append(meaningInput); definitionLabel.append(definitionInput);
    fields.append(abbreviationLabel, fullNameLabel, meaningLabel, definitionLabel);
    panel.appendChild(fields);

    const status = document.createElement('span');
    status.className = 'sci-manual-abbreviation-status';
    status.setAttribute('role', 'status');
    const save = makeManualButton('加入缩略词表', 'sci-manual-primary-action');
    save.addEventListener('click', async () => {
        if (options.isCurrent && !options.isCurrent()) return;
        const entry = SciLLM.normalizeUserAbbreviationEntry({
            abbreviation: abbreviationInput.value, meaningZh: meaningInput.value, definitionZh: definitionInput.value,
            fullName: fullNameInput.value,
            paragraphId: descriptor?.blockId,
            sourceKey: descriptor?.blockId,
            navigationRevision: currentArticleStructure?.revision
        });
        if (!entry) {
            status.textContent = '请填写有效缩写和完整全称。';
            status.classList.add('is-error');
            (abbreviationInput.value.trim() ? fullNameInput : abbreviationInput).focus();
            return;
        }
        save.disabled = true;
        abbreviationInput.disabled = true;
        fullNameInput.disabled = true;
        status.classList.remove('is-error');
        status.textContent = '正在保存…';
        try {
            await addCurrentArticleAbbreviation(entry);
            if (options.isCurrent && !options.isCurrent()) return;
            showManualStatus(
                `已加入本文缩略词表：${[entry.abbreviation,entry.fullName].filter(Boolean).join(' — ')}`,
                'success'
            );
            if (!options.keepOpen) releaseSelectionAfterManualAction();
            else status.textContent = '已保存到本文缩略词表';
        } catch (error) {
            save.disabled = false;
            abbreviationInput.disabled = false;
            fullNameInput.disabled = false;
            status.classList.add('is-error');
            status.textContent = `保存失败：${error.message}`;
        } finally {
            save.disabled = false;
            abbreviationInput.disabled = false;
            fullNameInput.disabled = false;
        }
    });
    const actions = document.createElement('div');
    actions.className = 'sci-manual-abbreviation-actions';
    actions.append(status, save);
    panel.appendChild(actions);
    toolbar.appendChild(panel);
    return panel;
}
/* production:appendManualAbbreviationEditor:end */

/* production:appendManualNoteSharingControls:start */
function appendManualNoteSharingControls(host, surface, note, announce, translateUi = value => value) {
    return; // Store first release: no collaboration UI; persisted fields stay unchanged.
    host.replaceChildren();
    const record = currentManualDocument?.record;
    const annotations = surface.annotations.map(item =>
        record?.annotations?.find(saved => saved.annotationId === item.annotationId &&
            manualAnnotationSourceIdentity(saved) === manualAnnotationSourceIdentity(item))).filter(Boolean);
    if (!annotations.length) {
        host.textContent = translateUi('新备注默认仅个人可见；保存后可逐条设置可见性。');
        return;
    }
    for (const annotation of annotations) {
        const request = buildManualNoteSharingRequest(record, annotation, currentManualDocument?.documentHash);
        const sourceIdentity = manualAnnotationSourceIdentity(annotation);
        const control = document.createElement('button');
        control.type = 'button'; control.className = 'sci-selection-note-sharing';
        control.dataset.annotationId = annotation.annotationId;
        const prefix = annotations.length > 1 ? `标注 ${annotations.indexOf(annotation) + 1} · ` : '';
        const renderState = state => {
            if (!control.isConnected) return;
            const label = ({ private: '仅个人可见', group: '课题组内共享', public: '公开' })[state?.visibility] || '仅个人可见';
            const unverified = state?.resourceId && state.verified !== true;
            control.textContent = translateUi(unverified ? `${prefix}可见性（点击核验）` : `${prefix}可见性：${label}`);
            control.title = translateUi(unverified ? `上次记录：${label}；当前权限需服务核验` : label);
            control.setAttribute('aria-label', translateUi(`${prefix}设置高亮备注可见性${unverified ? '，点击核验' : `，当前${label}`}`));
        };
        const refresh = () => Promise.resolve(globalThis.BrevessSharing?.getLocalState?.(request.localKey))
            .then(renderState).catch(() => { control.textContent = translateUi(`${prefix}设置可见性`); });
        control.textContent = translateUi(`${prefix}可见性：仅个人可见`);
        control.addEventListener('click', async event => {
            if (!event.isTrusted) return;
            if (!surface.validSource()) { announce('页面正文已变化，请重新打开标注', true, 'note'); return; }
            const saved = manualAnnotationById(annotation.annotationId);
            if (!saved || manualAnnotationSourceIdentity(saved) !== sourceIdentity) {
                announce('标注来源已变化，请重新打开标注', true, 'note'); return;
            }
            // Match the persisted annotation's Unicode form without trimming edits or rewriting either value.
            if (String(note.value ?? '').normalize('NFKC') !== String(saved.note ?? '').normalize('NFKC')) {
                announce('请先保存备注，再设置可见性；当前编辑内容仍保留。', true, 'note'); return;
            }
            if (!globalThis.BrevessSharing?.open) { announce('共享模块尚未就绪，请重新打开页面', true, 'note'); return; }
            control.disabled = true;
            try {
                await globalThis.BrevessSharing.open(buildManualNoteSharingRequest(
                    currentManualDocument.record, saved, currentManualDocument.documentHash));
                await refresh();
            } catch (_) { announce('无法打开共享设置；备注仍保存在本机。', true, 'note'); }
            finally { control.disabled = false; }
        });
        host.appendChild(control); void refresh();
    }
}
/* production:appendManualNoteSharingControls:end */
 class NativeHighlighter { constructor(){this.matchCounts={};} /* production:buildRegexes:start */
    buildRegexes(categories) {
        const regexes = [];
        
        Object.entries(categories).forEach(([key, category]) => {
            const flags = category.caseSensitive ? 'g' : 'gi';
            const excludeRegexes = (Array.isArray(category.excludePatterns)
                ? category.excludePatterns : [])
                .map(pattern => {
                    try { return new RegExp(pattern, flags); } catch (_) { return null; }
                })
                .filter(Boolean);
            if (category.isRegex) {
                // 正则表达式模式
                const regex = new RegExp(category.patterns[0], flags);
                regexes.push({
                    regex: regex,
                    category: key,
                    color: category.color,
                    name: category.name,
                    originalPattern: category.patterns[0],
                    isRegex: true,
                    isBuiltIn: category.isBuiltIn === true,
                    excludeRegexes
                });
            } else {
                // 简单列表模式
                category.patterns.forEach(pattern => {
                    // 转义特殊字符，但保留.*用于通配
                    let regexPattern = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
                    regexPattern = regexPattern.replace(/\\\.\\\*/g, '.*?'); // 恢复.*的通配功能
                    
                    // 添加单词边界（忽略大小写）
                    const regex = new RegExp(`\\b${regexPattern}\\b`, 'gi');
                    
                    regexes.push({
                        regex: regex,
                        category: key,
                        color: category.color,
                        name: category.name,
                        originalPattern: pattern,
                        isRegex: false,
                        excludeRegexes
                    });
                });
            }
        });
        
        return regexes;
    }
/* production:buildRegexes:end */

/* production:findMatches:start */
    findMatches(text, regexes, mode) {
        const matches = [];
        
        regexes.forEach(({
            regex, category, color, name, originalPattern, isBuiltIn, excludeRegexes = []
        }) => {
            const excludedRanges = [];
            excludeRegexes.forEach(excludeRegex => {
                excludeRegex.lastIndex = 0;
                let excluded;
                while ((excluded = excludeRegex.exec(text)) !== null) {
                    if (!excluded[0]) {
                        excludeRegex.lastIndex = Math.max(
                            excludeRegex.lastIndex + 1, excluded.index + 1
                        );
                        continue;
                    }
                    excludedRanges.push({
                        start: excluded.index,
                        end: excluded.index + excluded[0].length
                    });
                }
            });
            regex.lastIndex = 0; // 重置正则状态
            let match;
            
            while ((match = regex.exec(text)) !== null) {
                const matchedText = match[0];
                if (!matchedText) { regex.lastIndex = match.index + 1; continue; }
                const startIndex = match.index;
                const endIndex = startIndex + matchedText.length;
                
                // 如果是句子模式，扩展到整个句子
                let highlightStart = startIndex;
                let highlightEnd = endIndex;
                
                if (mode === 'sentence') {
                    const bounds = SciLLM.findScientificSentenceBounds(text, startIndex, endIndex);
                    highlightStart = bounds.start;
                    highlightEnd = bounds.end;
                }
                // 内置规则只排除命中的词组，不能让否定分句抹掉同句中的独立证据。
                // 自定义类别保留原有的整句排除范围。
                const checkStart = isBuiltIn ? startIndex : highlightStart;
                const checkEnd = isBuiltIn ? endIndex : highlightEnd;
                if (excludedRanges.some(range => range.start < checkEnd && range.end > checkStart)) {
                    continue;
                }
                
                matches.push({
                    start: highlightStart,
                    end: highlightEnd,
                    color: color,
                    category: category,
                    name: name,
                    matchedText: text.substring(highlightStart, highlightEnd),
                    matchedKeyword: matchedText, // 实际匹配到的关键词
                    originalPattern: originalPattern
                });
                
                // 增加计数
                if (!this.matchCounts[category]) {
                    this.matchCounts[category] = 0;
                }
                this.matchCounts[category]++;
            }
        });
        
        // 按位置排序并合并重叠区域
        matches.sort((a, b) => a.start - b.start);
        return this.mergeOverlappingMatches(matches).map(item => ({
            ...item,
            matchedText: text.substring(item.start, item.end)
        }));
    }
/* production:findMatches:end */

/* production:mergeOverlappingMatches:start */
    mergeOverlappingMatches(matches) {
        if (matches.length === 0) return matches;
        
        const merged = [];
        let current = matches[0];
        
        for (let i = 1; i < matches.length; i++) {
            const next = matches[i];
            
            if (next.start <= current.end) {
                // 重叠，扩展当前匹配（保留第一个匹配的颜色和信息）
                if (next.end > current.end) {
                    current.end = next.end;
                }
            } else {
                merged.push(current);
                current = next;
            }
        }
        merged.push(current);
        
        return merged;
    }
/* production:mergeOverlappingMatches:end */

/* production:createHighlightSpan:start */
    createHighlightSpan(match, mode) {
        const span = document.createElement('span');
        span.className = 'sci-highlight';
        span.dataset.highlightMode = mode;
        span.dataset.analysisModeId = this.activeAnalysisModeId || 'regex-default';
        span.dataset.source = 'regex';
        span.dataset.categoryId = match.category;
        span.dataset.categoryName = match.name;
        span.setAttribute('data-category', match.category);
        span.setAttribute('data-category-name', match.name);
        span.setAttribute('data-matched-keyword', match.matchedKeyword);
        span.style.borderBottomColor = match.color;
        span.style.color = '#000';
        span.style.padding = '2px 4px';
        span.style.borderRadius = '3px';
        span.style.cursor = 'help';
        span.style.transition = 'all 0.2s';
        span.style.position = 'relative';
        span.tabIndex = 0;
        span.setAttribute('role', 'button');
        span.setAttribute(
            'aria-label',
            `${match.name}：${match.matchedText || match.matchedKeyword || ''}。按回车可修改类别或备注`
        );
        const tooltipText = mode === 'sentence'
            ? `${match.name}\n匹配词：${match.matchedKeyword}`
            : match.name;
        span.setAttribute('title', tooltipText);
        span.addEventListener('mouseenter', event => {
            if (span.closest('.sci-manual-highlight,.sci-paper-highlight')) return;
            event.target.style.transform = 'scale(1.02)';
            event.target.style.boxShadow = '0 2px 8px rgba(0,0,0,0.2)';
            event.target.style.zIndex = '1000';
            this.showTooltip(event.target, match);
        });
        span.addEventListener('mouseleave', event => {
            event.target.style.transform = 'scale(1)';
            event.target.style.boxShadow = 'none';
            event.target.style.zIndex = 'auto';
            this.hideTooltip(span);
        });
        const openEditor = async event => {
            event.preventDefault();
            event.stopPropagation();
            const dismissalRevision = manualSelectionDismissalRevision;
            const manualMark = await ensureAutomaticHighlightAnnotation(
                span, { sourceType: 'regex', match }
            );
            if (manualMark && dismissalRevision === manualSelectionDismissalRevision) {
                showHighlightContextPopover(manualMark);
            }
        };
        span.addEventListener('click', event => { void openEditor(event); });
        span.addEventListener('keydown', event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            void openEditor(event);
        });
        return span;
    }
/* production:createHighlightSpan:end */

/* production:showTooltip:start */
    showTooltip(element, match = {}, point) {
        this.hideTooltip();
        const tooltip = document.createElement('div');
        tooltip.id = 'sci-highlight-tooltip';
        tooltip.dataset.sciPluginUi = 'true';
        tooltip.setAttribute('role', 'tooltip');
        tooltip.setAttribute('translate', 'no');
        tooltip.style.cssText = 'all:initial;position:fixed;display:block;z-index:2147483647;pointer-events:none;' +
            'width:max-content;max-width:min(380px,calc(100vw - 20px));left:0;top:0;';
        // Render the note as text, isolated from the article, its styles and its translator.
        const root = tooltip.attachShadow({mode:'closed'});
        const card = document.createElement('div');
        card.style.cssText = 'box-sizing:border-box;max-width:inherit;overflow-wrap:anywhere;' +
            'color:#fff;background:#20242b;padding:9px 13px;border-radius:8px;text-align:left;' +
            'font:13px/1.55 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.22);' +
            'overflow:auto;overscroll-behavior:contain;color-scheme:dark;';
        card.append(...this.createTooltipContent(element, match));
        root.appendChild(card);
        document.body.appendChild(tooltip);
        const line = (Number.isFinite(point?.clientY) && [...element.getClientRects()].find(box =>
            point.clientY >= box.top && point.clientY <= box.bottom)) || element.getBoundingClientRect();
        const below = window.innerHeight - line.bottom - 16, above = line.top - 16;
        const down = tooltip.offsetHeight <= below || below >= above;
        card.style.maxHeight = Math.max(40, Math.min(window.innerHeight * .52, down ? below : above)) + 'px';
        const x = Number.isFinite(point?.clientX) ? point.clientX : (line.left + line.right) / 2;
        tooltip.style.left = Math.max(10, Math.min(x - tooltip.offsetWidth / 2, window.innerWidth - tooltip.offsetWidth - 10)) + 'px';
        tooltip.style.top = Math.max(6, down ? line.bottom + 6 : line.top - tooltip.offsetHeight - 6) + 'px';
        this.tooltip = { host: tooltip, owner: element, scrollable: card.scrollHeight > card.clientHeight };
        if (this.tooltip.scrollable) {
            tooltip.style.pointerEvents = 'auto';
            tooltip.addEventListener('mouseenter', () => clearTimeout(this.tooltipTimer));
            tooltip.addEventListener('mouseleave', () => this.leaveTooltip(element));
        }
    }
/* production:showTooltip:end */

/* production:createTooltipContent:start */
    createTooltipContent(element, match = {}) {
        const manualMark = element?.matches?.('.sci-manual-highlight')
            ? element : element?.closest?.('.sci-manual-highlight');
        const annotation = match.annotation || (manualMark
            ? manualAnnotationById(manualMark.dataset.annotationId) : null);
        const categoryName = annotation?.categoryId === null ? readerInterfaceText('备注') :
            annotation?.categorySnapshot?.name || match.name || element?.dataset?.categoryName || '未分类';
        const categoryColor = annotation?.categorySnapshot?.color ||
            match.color || element?.dataset?.categoryColor || '#F2D978';
        const heading = document.createElement('div');
        heading.style.cssText = 'font-weight:600;margin-bottom:4px;';
        heading.style.color = categoryColor;
        heading.textContent = categoryName;
        const tooltipCategoryId = annotation?.categoryId || match.category || element?.dataset?.categoryId;
        const builtinTooltipName = SciLLM.getBuiltinCatalog?.('zh-CN')?.categories?.[tooltipCategoryId]?.name;
        const hasAuthoredCategoryName = annotation?.categorySnapshot?.name || match.name || element?.dataset?.categoryName;
        if (hasAuthoredCategoryName && (!builtinTooltipName || builtinTooltipName.normalize('NFKC') !== categoryName.normalize('NFKC'))) {
            heading.setAttribute('translate', 'no');
        }
        const children = [heading];
        const matchedKeyword = String(
            match.matchedKeyword || annotation?.sourceQuery || ''
        ).trim();
        if (matchedKeyword) {
            const detail = document.createElement('div');
            detail.style.cssText = 'font-size:11px;opacity:.9;';
            detail.textContent = annotation?.sourceType === 'semantic'
                ? `检索意图：${matchedKeyword}` : `匹配词：${matchedKeyword}`;
            children.push(detail);
        }
        if (String(annotation?.note || '').trim()) {
            const note = document.createElement('div');
            note.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;unicode-bidi:plaintext;';
            note.textContent = annotation.note;
            children.push(note);
        }
        return children;
    }
/* production:createTooltipContent:end */

/* production:hideTooltip:start */
    hideTooltip(owner) {
        if (!this.tooltip || (owner && this.tooltip.owner !== owner)) return;
        clearTimeout(this.tooltipTimer);
        this.tooltip.host.remove();
        this.tooltip = null;
    }
/* production:hideTooltip:end */ }
 return {open:showManualSelectionToolbar,close:closeManualSelectionToolbar,pastel:pastelManualColor,
  highlighter:new NativeHighlighter(),setMode(id){currentManualAnalysisModeId=id;},
  reset(){closeManualSelectionToolbar();manualAnnotationDrafts.clear();}};
};
