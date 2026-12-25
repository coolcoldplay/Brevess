/* Original BREVESS toolbar drawings, on the sidebar's 24-unit grid.
 * The toolbar uses the original controls, events and task receipts.
 * All paths are local. */
(function () {
  'use strict';

  const line = (d, cls = '') => '<path class="' + cls + '" d="' + d + '"/>';
  const ink = (d, cls = '') => '<path stroke="none" fill="currentColor" class="' + cls + '" d="' + d + '"/>';
  const group = (cls, art) => '<g class="' + cls + '">' + art + '</g>';
  const dot = (x, y, r, cls = '') => '<circle stroke="none" fill="currentColor" class="' + cls + '" cx="' + x + '" cy="' + y + '" r="' + r + '"/>';
  // One translucent plane inside a fine outline. Small marks remain legible
  // when drawn at 18px; the sloped I and ribbon echo the BREVESS wordmark.
  const shade = d => ink(d, 'bt-shade');
  const ribbon = (x,y,w) => ink('M'+x+' '+y+'h'+w+'l-1.3 1.3 1.3 1.3H'+x+'Z');
  const ai = ink('M1.2 18.7 9 4.4q.42-.8 1.3-.8h1.1q.89 0 1.07.92l2.8 14.15c.32 1.75-2.25 2.23-2.54.48l-2.23-12L3.42 19.8c-.82 1.5-3.01.39-2.22-1.1Z') +
    ribbon(6.7,13.1,5.1) + ink('M18.8 4.8c.27-1.77 3-1.51 2.73.38l-1.96 14c-.25 1.82-3 1.44-2.74-.38Z');
  const analysis = group('bt-idle', ai) +
    group('bt-busy', ink('M7 5a1.4 1.4 0 0 1 2.8 0v9a1.4 1.4 0 0 1-2.8 0ZM14.2 5a1.4 1.4 0 0 1 2.8 0v9a1.4 1.4 0 0 1-2.8 0Z','bt-pause') +
      ink('M8.6 4.3h6.8q2.1 0 2.1 2.1v6.8q0 2.1-2.1 2.1H8.6q-2.1 0-2.1-2.1V6.4q0-2.1 2.1-2.1Z','bt-stop') +
      line('M4 20h16','bt-shade') + line('M4 20h7','bt-scan')) +
    ink('M7 5.8q0-2.6 2.2-1.2l10 6.1q2.2 1.3 0 2.6l-10 6.1Q7 20.8 7 18.2Z','bt-play');

  // One browser window, two layouts. The reader has a text column and
  // a cut-out confirmation mark. The source view keeps the page's sidebar.
  const filter = line('M2 8V5.8Q2 3 4.8 3h14.4Q22 3 22 5.8V8ZM2 8v10.3Q2 21 4.8 21h5.5') +
    shade('M3 4h18v3H3Z') + dot(5.3,5.55,.88) +
    group('bt-on', line('M22 8v3.2M5.6 12h7.6m-7.6 4h4') +
      dot(17.7,17.45,5.8) + line('m15.1 17.45 1.8 1.8 3.46-3.68','bt-cut')) +
    group('bt-off',line('M22 8v10.2q0 2.8-2.8 2.8h-8.9M9 8v13m3.3-8.8h6.2m-6.2 4.3h4.3')+
      shade('M3 9h5v11H3Z')) +
    group('bt-na',line('M22 8v5M14 18h7')) +
    group('bt-loading', line('M22 8v3M5.5 12h5M5.5 16h3') +
      line('M18 12a5.2 5.2 0 1 1-5.2 5.2','bt-rotate'));

  // The small characters are hand-drawn paths, independent of system fonts.
  const wen = line('M8.1 2v2.4M2.2 4.7h12M11.8 5c-.94 4.9-4.22 8.36-9.5 10.55M4.7 7.7c1.6 3.5 4 5.82 7.4 7.12', 'bt-source');
  const language = wen + group('bt-target',
    shade('M12 21 16.8 9.4 21.7 21Z') +
    line('m11.5 21.1 4.6-11q.6-1.36 1.19 0l4.6 11M13.1 17.5h7.1'));
  const titleLanguage = wen + group('bt-target', line('M15.4 10.5h6.1m-7.5 4.9h7.5M3.2 20H20') + ribbon(3.1,18.7,6.5));
  // A disclosure beside a parent line and two indented entries.
  const disclosureList = group('bt-disclose', line('M2.5 2.8 6 6.3l-3.5 3.5')) +
    line('M9.5 6.3H21.5M11.5 12.6H21.5M11.5 18.9H21.5') +
    line('M5 12.6v4.3a2 2 0 0 0 2 2h.8');
  const refresh = line('M20.6 9a9 9 0 0 0-16-2.3M3.4 15a9 9 0 0 0 16 2.3') +
    ink('m2.52 4.45 5.9 4.1q.6.52-.25.7l-5.6.6q-.97.1-.92-.88l.14-4.2q.05-.78.73-.32ZM21.48 19.55l-5.9-4.1q-.6-.52.25-.7l5.6-.6q.97-.1.92.88l-.14 4.2q-.05.78-.73.32Z');
  const trash = shade('M5.5 7h13l-1 13h-11Z') + line('M5 7.1 6 19q.16 2 2.3 2h7.4q2.1 0 2.3-2l1-11.9M3.3 6.4h17.4M9 5.9V4q0-1.4 1.4-1.4h3.2Q15 2.6 15 4v1.9M10 10.8l.25 6.1M14 10.8l-.25 6.1');
  const tune = line('M2.5 7h3m6.5 0h9.5M2.5 17H12m6.5 0h3') +
    line('M5.5 7A3.2 3.2 0 1 0 12 7a3.2 3.2 0 1 0-6.5 0Z') + dot(15.25,17,3.45,'bt-detail');
  const eye = line('M1.6 12Q6 4.9 12 4.9T22.4 12Q18 19.1 12 19.1T1.6 12Z') +
    dot(12,12,3.6,'bt-detail') + dot(13.3,10.8,1,'bt-cut');
  const displayEye = line('M1.6 12Q6 4.9 12 4.9T22.4 12Q18 19.1 12 19.1T1.6 12Z') +
    group('bt-iris', ink('M11 6.9h2l.45 1.3 1.12.46 1.25-.57 1.4 1.42-.6 1.2.47 1.1 1.25.49v1.9l-1.25.46-.47 1.1.6 1.24-1.4 1.4-1.25-.58-1.12.47L13 19.6h-2l-.45-1.31-1.12-.47-1.25.58-1.4-1.4.6-1.24-.47-1.1-1.25-.46v-1.9l1.25-.49.47-1.1-.6-1.2 1.4-1.42 1.25.57 1.12-.46ZM9.6 13.25a2.4 2.4 0 1 0 4.8 0 2.4 2.4 0 1 0-4.8 0Z'));
  const conversation = line('M8 19.5 3.2 22l1.2-5A8.1 8.1 0 0 1 2 11C2 6 6.2 2.6 12 2.6S22 6 22 11s-4.2 8.7-10 8.7c-1.4 0-2.6-.12-4-.2Z') +
    dot(7.6,11,1.15) + dot(12,11,1.15) + dot(16.4,11,1.15);
  const disk = shade('M3 13.4h4.4l2 2.5h5.2l2-2.5H21V19q0 2-2 2H5q-2 0-2-2Z') +
    line('m6.3 8.3-3 4.6q-.54.83-.54 1.9V18q0 2.5 2.6 2.5h13.28q2.6 0 2.6-2.5v-3.2q0-1.06-.54-1.9l-3-4.6M3 13.5h4.65l2 2.7h4.7l2-2.7H21') +
    line('M12 2v9m-3.3-3.4L12 11l3.3-3.4','bt-write');
  const page = line('M4.5 2.8h10l5 5V21H4.5zM14 3v5h5');
  const tray = line('M3 15v5.7h18V15');
  const menuArt = {
    scanArticleWorkspace: line('M2.8 17.7V5H10l2.4 2.7h8V11M2.8 19.5 6 11h16l-3.3 8.5Z'),
    importCurrentArticleArchiveButton: tray + line('M12 3v12M7 8l5-5 5 5'),
    exportCurrentArticleArchive: tray + line('M12 3v12m-5-5 5 5 5-5'),
    exportPptMaterials: line('M3.3 8h17.4v12.4H3.3zM2 7.7l2.7-4h14.6l2.7 4M12 4v3.5') + ink('M9 11h4.2c4.6 0 4.6 5.5 0 5.5H11V19H9Zm2 1.8v2h2.3c1.7 0 1.7-2 0-2Z'),
    exportJournalClubPpt: line('M3 4h18v13H3Zm9 13v4m-4 0h8') +
      ink('M6 10.5h2.5V14H6zm4.5-3.8H13V14h-2.5zm4.5 2H18V14h-3Z','bt-detail'),
    exportEnhancedSnapshotToZotero: ink('M4.7 3h15v2.5L9 18.3h10.7V21H4.3v-2.5L15 5.7H4.7z'),
    exportAdapterDiagnosticBundle: line('M2 12h4l3-7 5.4 14 3.1-7H22') + dot(20.7,5,1.7),
    clearArticleWorkspace: trash
  };
  const art = {
    sidePanelDocumentStatusText: filter,
    sidePanelNotificationSummary: shade('M5 15c3-5 0-11 7-11v13H4Z') +
      line('M4.9 17.5q-2.1 0-1.06-1.8C5 14 5.8 12.7 5.8 9.5A6.2 6.2 0 0 1 12 3.3a6.2 6.2 0 0 1 6.2 6.2c0 3.2.8 4.5 1.96 6.2q1.04 1.8-1.06 1.8ZM12 2v1') +
      ink('M9.5 19.5H15a2.76 2.76 0 0 1-5.5 0Z'),
    showArticleAbbreviations: shade('M7.4 3 5.8 17.2H3.6L5 4Z') +
      line('M18.7 17.1H6.2a2 2 0 0 0 0 4h12.4M4.2 19 5.5 5.3Q5.7 3 8 3h10.4Q20.5 3 20.3 5L19 17.1M17.5 17.3l-.3 3.6M8.8 13.6l3.8-7 2.5 7m-4.8-2.4h3.8') +
      ink('M15.6 3h3.1l-.5 5-1.5-1.35L15 8Z'),
    toggleBilingualTranslation: language,
    saveCurrentArticleWorkspace: disk,
    openSidePanelSettings: line('M9.7 3.3c.6-1.4 4-1.4 4.6 0l.58 1.42 2 .98 1.48-.25c1.55-.22 3.2 2.72 2.32 3.98l-.94 1.3v2.54l.94 1.3c.88 1.26-.77 4.2-2.32 3.98l-1.48-.25-2 .98-.58 1.42c-.6 1.4-4 1.4-4.6 0l-.58-1.42-2-.98-1.48.25c-1.55.22-3.2-2.72-2.32-3.98l.94-1.3v-2.54l-.94-1.3c-.88-1.26.77-4.2 2.32-3.98l1.48.25 2-.98Z') +
      dot(12,12,4.5,'bt-shade') + line('M8.4 12a3.6 3.6 0 1 0 7.2 0 3.6 3.6 0 1 0-7.2 0Z'),
    sidePanelMoreToolsSummary: dot(4,12,1.85) + dot(12,12,1.85) + dot(20,12,1.85),
    ...menuArt,

    collapseAllOutlineLevels: disclosureList, collapseAllFigureLevels: disclosureList,
    collapseAllNoteLevels: disclosureList, collapseAllChatLevels: disclosureList,
    translateNavigationTitles: titleLanguage,
    refreshArticleNavigation: refresh, refreshFigureInventory: refresh,
    requestNavigationOutline: line('M4.7 3.2 3.1 17q-.3 2 1.7 2h3.4M4.8 5.5h7.6M4 12.2h4.6') +
      ink('M9.5 21.7 11 17l7.94-9q1-1.08 2-.18l1.2 1.11q.95.94.1 2L14 20.1Zm3.5-2.6-1.4-1.3-.69 2.14Z'),
    batchHighlights: analysis, batchOutline: analysis, batchFigures: analysis, batchNotes: analysis,
    openHighlightSettings: tune,
    figurePanelHeaderFieldsButton: tune,
    pdfPanelWorkspaceOpen: line('M2.8 8V5.3q0-2.5 2.5-2.5H8m8 0h2.7q2.5 0 2.5 2.5V8m0 8v2.7q0 2.5-2.5 2.5H16m-8 0H5.3q-2.5 0-2.5-2.5V16') +
      ink('M6.6 7.8q0-1.2 1.2-1.2h2.6v10.8H7.8q-1.2 0-1.2-1.2Z') + shade('M12.4 6.6h5v10.8h-5Z') + line('M13.2 7.2h3a1 1 0 0 1 1 1v7.6a1 1 0 0 1-1 1h-3Z'),
    figureBoardOpen: line('M6 7v9m0-4h10q2 0 2 2v2') + dot(6,5.5,3.3,'bt-nodes') +
      line('M3.3 18.6a2.7 2.7 0 1 0 5.4 0 2.7 2.7 0 1 0-5.4 0Zm12 0a2.7 2.7 0 1 0 5.4 0 2.7 2.7 0 1 0-5.4 0Z'),
    figureBoardReview: page + line('m8 14 2.5 2.5 5-5'),
    openSupplementalFigureImport: shade('M3.5 16.5 9 11l5 5 2.5-2.5L20 17v3H4Z') + line('M11.6 4H6.4Q3 4 3 7.4v9.8q0 3.3 3.4 3.3h10.2q3.4 0 3.4-3.3V13M3 16.7l4.7-4.6q1.4-1.4 2.9 0l3.4 3.5 1.2-1q1.1-1.1 2.3 0L20 17M18 2v8m-4-4h8') + dot(7.2,8,1.3),
    clearFigureResults: trash,
    copyLiteratureNote: shade('M8.5 9H20v12H8.5Z') + line('M11 8.4h7.1q2.7 0 2.7 2.7v7.4q0 2.7-2.7 2.7H11q-2.7 0-2.7-2.7v-7.4q0-2.7 2.7-2.7ZM15.8 5.4q0-2.6-2.7-2.6H5.8q-2.6 0-2.6 2.6v7.4q0 2.6 2.6 2.6'),
    exportLiteratureNoteMarkdown: line('M2.7 18V6l5.1 6.5L13 6v12m5.8-12v12M16 15l2.8 3 3-3'),
    toggleLiteratureNoteMarkdown: group('bt-rest', line('M7 6 2 12l5 6M17 6l5 6-5 6M14 3l-4 18')) + group('bt-alt', eye),
    autofillLiteratureNote: page + line('M8 12h7m-7 4h4'),
    chatDisplayMode: group('bt-rest', displayEye) + group('bt-alt', conversation),
    sidePanelSavedScripts: shade('M3 8h18v11H3Z') + line('M2.6 6.7q0-2.6 2.6-2.6h4.3l2.4 2.2h6.9q2.6 0 2.6 2.6v8.3q0 2.6-2.6 2.6H5.2q-2.6 0-2.6-2.6ZM9.3 10.6l-2.5 2.5 2.5 2.5m5.4-5 2.5 2.5-2.5 2.5'),

    importArticleAbbreviationsToGlobal: disk,
    configureAbbreviationLookup: line('m9 15 6-6m-7 1-4 4a4.3 4.3 0 0 0 6 6l4-4M10 8l4-4a4.3 4.3 0 0 1 6 6l-4 4'),
    addArticleAbbreviationEntry: line('M12 4v16M4 12h16'),
    editArticleAbbreviationEntry: line('M4 16 15.8 4.2a2.5 2.5 0 0 1 3.6 3.6L7.6 19.6 3 21ZM14 6l3.6 3.6M12 20h9'),
    removeArticleAbbreviationEntry: trash, translateArticleAbbreviations: ai
  };

  // Use task state, not a click or a timer. A paused analysis is still
  // aria-busy, but its button now means "resume" and must be stationary.
  const phases = {
    checking: 'prepare', rechecking: 'prepare', initializing: 'prepare',
    'preparing-document': 'prepare', downloading: 'download', glossary: 'prepare',
    queued: 'prepare', translating: 'translate', running: 'translate',
    'awaiting-user': 'wait', 'awaiting-gesture': 'wait', paused: 'paused',
    stopping: 'prepare', 'pending-receipt': 'wait',
    complete: 'done', partial: 'warn', unavailable: 'warn', error: 'warn'
  };
  function motion(button) {
    const busy = button.getAttribute('aria-busy') === 'true';
    if (button.id === 'toggleBilingualTranslation' || button.id === 'translateNavigationTitles') {
      const phase = button.dataset.translationPhase || button.dataset.translationState;
      if (busy && !['translating','running','downloading'].includes(phase)) return 'prepare';
      return Object.hasOwn(phases, phase) ? phases[phase] : 'idle';
    }
    if (button.hasAttribute('data-batch-shortcut')) {
      if (button.dataset.analysisAction === 'resume') return 'resume';
      if (button.dataset.analysisAction === 'pause') return 'pause';
      if (busy) return 'stop';
    }
    return busy ? 'working' : 'idle';
  }

  const status = group('bt-status', dot(19,18.8,6.1,'bt-disc') +
    line('m16.4 19 1.6 1.7 3.6-4', 'bt-done') +
    ink('M18.1 15.2h1.8v4.5h-1.8zm0 5.6h1.8v1.8h-1.8Z','bt-warn') +
    ink('M16.5 16h1.8v5.6h-1.8zm3.2 0h1.8v5.6h-1.8Z','bt-paused') +
    line('M19 15.9v3l2 1.2', 'bt-wait'));
  const translation = new Set(['toggleBilingualTranslation', 'translateNavigationTitles']);
  const legacyGlyph = ':scope > svg,:scope > i,:scope > .side-panel-tool-letter,:scope > .side-panel-more-glyph,:scope > .figure-panel-header-fields-triangle';
  function paint(button) {
    if (!button || !Object.hasOwn(art, button.id)) return;
    const id = button.id;
    let svg = button.querySelector(':scope > svg[data-toolbar-icon]');
    if (!svg) {
      const old = button.querySelector(legacyGlyph);
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const attrs = {viewBox:'0 0 24 24',width:18,height:18,fill:'none',stroke:'currentColor',
        'stroke-width':1.65,'stroke-linecap':'round','stroke-linejoin':'round','fill-rule':'evenodd',
        'aria-hidden':'true',focusable:'false','data-toolbar-icon':id};
      for (const [k,v] of Object.entries(attrs)) svg.setAttribute(k,v);
      // Only hard-coded local artwork is parsed. Keep notification text, menu
      // labels, progress controls and every original event target in place.
      svg.innerHTML = art[id] + (translation.has(id) ? status : '');
      if (old) old.replaceWith(svg); else button.prepend(svg);
    }
    const next = motion(button);
    if (svg.dataset.motion !== next) svg.dataset.motion = next;
  }
  // renderAnalysisShortcut sets data-analysis-action before calling this hook.
  globalThis.BrevessAnalysisIcon = paint;
  for (const id of Object.keys(art)) paint(document.getElementById(id));
  // A view may rebuild its figure actions or rewrite a label after first paint.
  // Ignore mutations inside icons and never reinsert on a progress tick.
  const observer = new MutationObserver(changes => {
    for (const change of changes) {
      paint(change.target);
      for (const node of change.addedNodes) {
        if (node.nodeType !== 1 || node.localName === 'svg') continue;
        paint(node);
        node.querySelectorAll('button[id],summary[id]').forEach(paint);
      }
    }
  });
  for (const id of ['sidePanelHeader','sidePanelDocumentStatus']) {
    const root = document.getElementById(id);
    if (root) observer.observe(root,{childList:true,subtree:true,attributes:true,
      attributeFilter:['aria-busy','data-analysis-action','data-translation-phase','data-translation-state']});
  }
  const bar = document.getElementById('sidePanelToolbar');
  if (!bar) return;
  const header = document.getElementById('sidePanelHeader');
  const statusRow = document.getElementById('sidePanelDocumentStatus');
  const tools = statusRow.querySelector('.side-panel-global-tools');
  // Keep all five shared controls visible. The two less frequent commands
  // live in More at every width, including after a module switch.
  function fit() {
    const width = bar.getBoundingClientRect().width;
    if (!width || !header.getClientRects().length) return;
    const visible = [...tools.querySelectorAll('button,select')].filter(el =>
      !el.closest('[hidden],[role="menu"]') && el.getClientRects().length);
    const hasChoice = visible.some(el => el.matches('select,.researcher-choice'));
    const slots = visible.length - Number(hasChoice) + 5 +
      Number(!!document.getElementById('sidePanelDocumentStatusText').getClientRects().length);
    const available = width - (statusRow.getClientRects().length ? 21 : 10);
    const choice = hasChoice ? Math.max(46, Math.min(122, available - slots * 24, width * .23)) : 0;
    const pitch = Math.max(20, Math.min(33, 9 + width * .055, (available - choice) / slots));
    bar.style.setProperty('--bt-slot', Math.floor(pitch * 64) / 64 + 'px');
    bar.style.setProperty('--bt-choice', choice + 'px');
    // Reserve space for a rule at every width so showing it cannot reflow
    // the toolbar. Only draw it when the two sets actually meet.
    const left = tools.getBoundingClientRect(), right = header.getBoundingClientRect();
    bar.classList.toggle('tools-adjacent', visible.length > 0 && left.width > 0 &&
      right.left - left.right <= 12);
  }
  let frame;
  function scheduleFit() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; fit(); });
  }
  new ResizeObserver(fit).observe(bar);
  new MutationObserver(scheduleFit).observe(tools, {
    childList:true, subtree:true, attributes:true, attributeFilter:['hidden']
  });
  new MutationObserver(scheduleFit).observe(document.getElementById('sidePanelApp'),
    {attributes:true,attributeFilter:['class']});
  fit();

  // Normal connection metadata stays available to the filter's accessible
  // description. Keep exceptions and partial-access warnings in plain sight.
  const label = document.getElementById('sidePanelDocumentLabel');
  const loading = document.getElementById('articleOutlineLoading');
  const notice = document.getElementById('sidePanelToolbarNotice');
  // Track navigation independently of article mutations. A change in the
  // old document or a stale timer must never clear a newer tab's indicator.
  let owner = null, navigation = null, changing = false, settled;
  const filterButton = document.getElementById('sidePanelDocumentStatusText');
  function readingFeed() {
    return loading.hasAttribute('data-feed-ready') &&
      document.getElementById('workspace-navigation')?.classList.contains('active') &&
      !statusRow.classList.contains('is-error') &&
      /^(等待正文加载|正在读取页面结构…|Waiting for the page text|Reading the page structure…)$/i.test(label.textContent.trim());
  }
  function activity() {
    if (!owner || owner !== activePanelTabContext || owner.pdfMode || owner.offlineMode ||
        !/^https?:/i.test(owner.url)) return '';
    if (navigation) return 'loading';
    if (changing) return 'changing';
    // Background outline sync has its own progress notice. Once the article
    // is ready it must not keep the page filter in a loading state.
    if (statusRow.classList.contains('is-ready') || statusRow.classList.contains('is-error')) return '';
    if (!loading.hidden || (!readingFeed() && /正在加载|等待正文加载|正在读取|loading|reading/i.test(label.textContent))) return 'loading';
    return '';
  }
  function draw() {
    const phase = activity();
    if ((filterButton.dataset.pageActivity || '') === phase) return;
    if (phase) filterButton.dataset.pageActivity = phase;
    else delete filterButton.dataset.pageActivity;
    renderPublisherReaderLayoutToggle();
  }
  function finish(ticket) {
    if (!ticket || ticket !== navigation || ticket.owner !== activePanelTabContext) return;
    navigation = null;
    draw();
  }
  async function checkBoundDocument(ticket, tab) {
    // Edge reports a loading tab while a child frame is fetching an ad.
    // It may never emit tabs.onUpdated(complete) for this subframe load.
    const context = ticket.owner;
    if (tab.pendingUrl || !context.activated || context.pageAccess === 'all' || !context.browserDocumentId ||
        !/^https?:/i.test(context.url) || !globalThis.chrome?.scripting?.executeScript) return;
    try {
      const [frame] = await chrome.scripting.executeScript({
        target:{tabId:context.tabId, frameIds:[0]}, injectImmediately:true,
        func:() => document.readyState
      });
      if (frame?.documentId === context.browserDocumentId && frame.result === 'complete') finish(ticket);
    } catch { /* Navigation may already have replaced this document. */ }
  }
  globalThis.BrevessFilterActivity = {
    bind(context, tab) {
      if (context !== owner) {
        clearTimeout(settled);
        changing = false;
        owner = context;
      }
      navigation = tab?.status === 'loading' ? {owner} : null;
      if (navigation) void checkBoundDocument(navigation, tab);
      draw();
    },
    status(tabId, status, documentId) {
      if (!owner || owner.tabId !== tabId || !['loading','complete'].includes(status)) return;
      if (documentId && owner.browserDocumentId && documentId !== owner.browserDocumentId) return;
      navigation = status === 'loading' ? {owner} : null;
      if (navigation) { clearTimeout(settled); changing = false; }
      draw();
    },
    // Reuse the visible-tab query. Capture the ticket before the asynchronous
    // lookup so an old 'complete' result cannot clear a later navigation.
    pendingCheck() {
      const ticket = navigation;
      if (ticket) return tab => {
        if (tab.id === ticket.owner.tabId && tab.status === 'complete') finish(ticket);
      };
    },
    mutation(sender, pending) {
      if (owner?.tabId !== sender?.tab?.id || sender?.frameId !== 0 ||
          (owner.browserDocumentId && sender.documentId && sender.documentId !== owner.browserDocumentId)) return;
      if (!pending && !changing) return;
      changing = true;
      clearTimeout(settled);
      settled = setTimeout(() => { changing = false; draw(); }, pending ? 1800 : 300);
      draw();
    }
  };
  function syncNotice() {
    draw();
    const text = label.textContent.trim();
    const ready = statusRow.classList.contains('is-ready') && !statusRow.classList.contains('is-error');
    const regular = label.querySelector('.side-panel-status-base') ||
      text === label.dataset.layoutStatusBase || /^(本机原文|Local original)/i.test(text);
    const show = !readingFeed() && (!ready || !regular || /仅公开预览|public preview/i.test(text));
    const message = [show ? text : '', loading.hidden ? '' : loading.textContent.trim()].filter(Boolean).join(' · ');
    if (notice.textContent !== message) notice.textContent = message;
    notice.hidden = !message;
  }
  const changes = new MutationObserver(syncNotice);
  changes.observe(statusRow,{attributes:true,attributeFilter:['class']});
  changes.observe(label,{childList:true,characterData:true,subtree:true});
  changes.observe(loading,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['hidden','data-feed-ready']});
  const navigationView = document.getElementById('workspace-navigation');
  if (navigationView) changes.observe(navigationView,{attributes:true,attributeFilter:['class']});
  syncNotice();
})();
