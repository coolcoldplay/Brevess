importScripts('core/credential-boundary.js','core/private-editor-broker.js');
importScripts('core/page-access.js');
importScripts('core/browser-translation-bridge.js', 'core/safari-html-checkpoint.js');
importScripts('core/publisher-page-rule-store.js');
importScripts('core/figure-raster-type.js');
importScripts('core/abbreviation-lookup.js');
importScripts('core/video-publication.js');
BrevessBrowserTranslation.install(chrome.runtime, globalThis.Translator);
const credentialStorageReady = SciLLM.installCredentialBoundary(chrome);
importScripts('core/outbound-policy.js','core/r20-agent-bridge.js');
// Keep research transports closed until the local upgrade finishes. A failed
// privacy read must not take down the offline reader or manual saves.
const outboundPrivacy = SciLLM.createOutboundPolicy({
  async get(key) { await privacyUpgrade; return chrome.storage.local.get(key); },
  set: data => chrome.storage.local.set(data)
}, chrome.storage.onChanged);
function handleOutboundPermission(msg,sender,reply) {
  if (!['BREVESS_OUTBOUND_PERMISSION','BREVESS_WORKBENCH_AGENT_DISPATCH','BREVESS_ARTICLE_AGENT_DISPATCH'].includes(msg?.type)) return;
  if (sender.id !== chrome.runtime.id) { reply({allowed:false}); return; }
  const sources = [sender.url, ...(Array.isArray(msg.sources) ? msg.sources : [])];
  if (sources.length > 2048) { reply({allowed:false}); return; }
  if (msg.type !== 'BREVESS_OUTBOUND_PERMISSION') {
    const article = msg.type === 'BREVESS_ARTICLE_AGENT_DISPATCH';
    const page = String(sender.url || '').split(/[?#]/)[0];
    if (page !== chrome.runtime.getURL(article ? 'popup.html' : 'workbench/index.html') || !Number.isSafeInteger(msg.units) || msg.units < 0) { reply({allowed:false}); return; }
    const dispatch = async () => {
      if (article) {
        if (!Number.isInteger(msg.tabId) || !msg.documentId) throw Error('ARTICLE_CHANGED');
        if (typeof msg.turnLease==='string' && msg.turnLease.length<=128) {
          const owner=await chrome.tabs.sendMessage(msg.tabId,{action:'verifyConnectedArticleOwner',id:msg.turnLease},
            {documentId:msg.documentId,frameId:0});
          if (!owner?.success || !owner.source) throw Error('ARTICLE_CHANGED');
          sources.push(owner.source);
        } else {
          const document = await chrome.webNavigation.getFrame({tabId:msg.tabId,frameId:0});
          if (!document || document.documentId !== msg.documentId) throw Error('ARTICLE_CHANGED');
          sources.push(document.url);
        }
        // A connected reading turn can make several requests. Re-check consent
        // for each one, including after tool calls and before reserving usage.
        let settings;
        try { settings = await SciLLM.loadSettings(chrome.storage.local); }
        catch { return {allowed:false,code:'CONSENT_UNAVAILABLE'}; }
        if (settings?.consentGranted !== true) return {allowed:false,code:'CONSENT_REQUIRED'};
      }
      await outboundPrivacy.reserve(sources,{units:msg.units});
      return {allowed:true};
    };
    dispatch().then(reply,e=>reply({allowed:false,code:e.code})); return true;
  }
  const permission = async () => {
    if (msg.resourceOnly === true) {
      await outboundPrivacy.assertResource();
      return {allowed:true};
    }
    if (sender.tab?.url) sources.push(sender.tab.url);
    await globalThis.BrevessPageAccess?.assertAI(sources);
    const {rules}=await outboundPrivacy.assertSources(sources);
    const result={allowed:true,minimize:rules.minimize};
    if (msg.articleIdentity===true && Number.isInteger(sender.tab?.id) && sender.frameId===0 && sender.documentId) {
      result.browserDocumentId=sender.documentId;
    }
    if (msg.researcherIdentity === true && ['workbench/index.html', 'popup.html', 'options.html'].some(
      path => String(sender.url || '').split(/[?#]/)[0] === chrome.runtime.getURL(path))) {
      const settings = await SciLLM.loadSettings(chrome.storage.local);
      result.researcherInstruction = SciLLM.readerPromptInstruction(settings.readerPrompt);
    }
    if (['semantic_find','selection_chat'].includes(msg.pageAction)) {
      const settings=await SciLLM.loadSettings(chrome.storage.local);
      if (settings.mode!=='llm' || settings.consentGranted!==true) return {allowed:false};
      const route=SciLLM.resolveTaskProfile(settings,msg.pageAction);
      let endpoint='';
      try {endpoint=new URL(route.config?.baseUrl || route.config?.endpoint).origin;} catch {}
      result.recipient=[route.publicProfile?.name,route.providerId,route.publicProfile?.model,endpoint].filter(Boolean).join(' · ');
    }
    return result;
  };
  permission().then(reply,()=>reply({allowed:false})); return true;
}
SciLLM.outboundPrivacy = outboundPrivacy;
importScripts(
  'core/navigation-outline.js',
  'core/journal-metrics.js',
  'core/journal-directory.js',
  'core/citation-counts.js',
  'core/literature-radar-model.js',
  'core/literature-radar-store.js',
  'core/literature-radar-pubmed.js',
  'core/literature-radar-asta.js',
  'core/literature-radar-sources.js',
  'core/literature-radar-service.js',
  'core/literature-radar-background.js',
  'core/literature-radar-ai.js',
  'core/ui-action-icons.js',
  'core/i18n.js',
  'core/i18n-extension.js',
    'core/i18n-reader.js',
    'core/i18n-reader-extra.js',
    'core/i18n-system.js',
    'core/i18n-tools.js',
    'core/i18n-reader-patterns.js',
  'core/onboarding.js',
  'core/onboarding-window.js',
  'core/tab-activation.js',
  'core/page-tools.js',
  'core/literature-url.js',
  'core/page-load-indicator.js',
  'core/pdf-workspace.js',
  'core/pdf-source-store.js',
  'core/supplemental-pdf-import-store.js',
  'core/library-catalog-model.js',
  'core/library-catalog-store.js',
  'core/library-attachment-store.js',
  'core/library-html-reader.js',
  'core/pdf-figure-engine.js',
  'core/tab-messenger.js',
  'core/researcher-highlights.js',
  'core/category-store.js',
  'core/adaptive-catalog.js',
  'core/highlight-presentation.js',
  'core/study-profile.js',
  'core/confidence-policy.js',
  'core/publisher-adapters.js',
  'core/publisher-page-adaptation.js',
  'core/publisher-skill-request.js',
  'core/article-structure.js',
  'core/abbreviation-extractor.js',
  'providers/provider-utils.js',
  'core/article-chat-web-sources.js',
  'core/codex-native-client.js',
  'core/workspace-directory-native-client.js',
  'core/workspace-directory-controller.js',
  'core/prompt-compiler.js',
  'core/provider-probes.js',
  'core/chunker.js',
  'core/result-validator.js',
  'core/jev-highlight.js',
  'core/semantic-find.js',
  'core/semantic-find-service.js',
  'core/semantic-find-launcher.js',
  'core/highlight-stream.js',
  'core/evidence-ledger.js',
  'core/figure-panel-planner.js',
  'core/figure-panel-recovery.js',
  'core/figure-concurrency.js',
  'core/knowledge-projection.js',
  'core/research-knowledge.js',
  'core/figure-analysis.js',
  'core/figure-stage-diagnostics.js',
  'core/pdf-figure-request.js',
  'core/pdf-figure-panel-inventory.js',
  'core/supplemental-materials.js',
  'core/research-logic-map.js',
  'core/article-chat-tokenizer.js',
  'core/article-chat-index.js',
  'core/article-chat-retrieval.js',
  'core/article-chat-memory.js',
  'core/article-chat-context-planner.js',
  'core/article-chat-citations.js',
  'core/article-chat-stream.js',
  'core/article-chat-attachments.js',
  'core/article-chat-research.js',
  'core/article-chat-scholarly.js',
  'core/article-chat-pubmed.js',
  'core/article-chat-web-research.js',
  'core/agent-setup-prompt.js',
  'core/article-presentation.js',
  'core/figure-map-evidence.js',
  'core/article-chat.js',
  'core/article-presentation-background.js',
  'core/research-evidence.js',
  'core/research-logic-pipeline.js',
  'core/panel-ledger.js',
  'core/evidence-first-mechanism.js',
  'core/cross-figure-logic.js',
  'core/review-outline.js',
  'core/zotero-local-api.js',
  'core/zotero-connector.js',
  'core/cache-planner.js',
  'core/privacy-sanitizer.js',
  'core/mechanism-canvas-model.js',
  'core/figure-result-binding.js',
  'core/figure-workspace.js',
  'core/article-archive.js',
  'core/migration-bundle.js',
  'core/keyboard-shortcuts.js',
  'core/literature-note-sources.js',
  'core/literature-note-findings-review.js',
  'core/literature-note-review-execution.js',
  'core/researcher-identity.js',
  'core/reading-tools.js',
  'core/literature-note-source-storage.js',
  'core/selection-ai.js',
  'core/llm-task-catalog.js',
  'core/task-telemetry.js',
  'core/token-budget.js',
  'core/tts-service.js',
  'core/settings-store.js',
  'core/tts-router.js',
  'core/service-worker-keepalive.js',
  'core/offscreen-fetch.js',
  'core/tiff-decoder.js',
  'core/tiff-client.js',
  'core/tiff-source-cache.js',
  'providers/openai.js',
  'providers/anthropic.js',
  'providers/gemini.js',
  'providers/deepseek.js',
  'providers/typesafe.js',
  'providers/codex-local.js',
  'providers/deepseek-harness.js',
  'core/harness-native-client.js',
  'providers/openai-compatible.js',
  'providers/provider-registry.js',
  'core/provider-model-discovery.js',
  'core/module-ai-routes.js',
  'core/task-profile-router.js',
  'core/pdf-panel-evidence.js',
  'core/translation-checkpoint.js',
  'core/translation-glossary.js', 'core/local-translator.js',
  'core/provider-brand-icons.js', 'core/selection-translation-routes.js',
  'core/translation-task-service.js',
  'core/operation-control.js',
  'core/analysis-pipeline.js',
  'core/analysis-cache.js',
  'core/mechanism-operation-coordinator.js',
  'core/review-outline-pipeline.js',
  'core/corpus-store.js',
  'core/pdf-annotations.js',
  'core/manual-annotations.js',
  'core/cross-format-anchors.js',
  'core/paper-reading.js',
  'core/user-data-database.js',
  'core/figure-image-cache.js',
  'core/figure-viewer.js',
  'core/figure-image-tiles.js',
  'core/article-workspace.js',
  'core/article-workspace-save.js',
  'core/web-retention-policy.js',
  'core/article-workspace-store.js',
  'core/offline-article-workspace.js',
  'core/saved-reader-runtime.js',
  'core/local-library-tags.js',
  'core/article-bibliography.js',
  'core/pdf-bibliography.js',
  'core/pdf-article-metadata.js',
  'core/pdf-metadata-enrichment.js',
  'core/local-reading-library.js',
  'core/library-reading-sources.js',
  'core/library-reading-search.js',
  'core/token-usage-store.js',
  'core/document-store.js',
  'core/portable-config.js',
  'core/portable-config-manager.js',
  'core/web-retention-directory.js',
  'core/directory-sync.js',
  'core/research-workbench-group-table.js',
  'core/research-workbench-model.js',
  'core/research-workbench-store.js',
  'core/research-workbench-sync.js',
  'core/research-workbench-directories.js',
  'core/research-workbench-prototype-catalog.js',
  'core/research-workbench-import-export.js',
  'core/research-workbench-resources.js',
  'core/runtime-workbench-bridge.js',
  'core/document-agent-bridge.js',
  'workbench/global-library.js',
  'workbench/library-import-store.js',
  'workbench/library-catalog-reader.js',
  'workbench/operation-registry.js',
  'workbench/library-catalog-mcp.js',
  'core/agent-library-host.js',
  'mcp/extension/workbench-mcp-bridge.js',
  'core/agent-connection-manager.js',
  'core/figure-request-ledgers.js',
  'core/background-router.js'
);

// Remove legacy backup secrets even on devices that never edit a profile again.
const privacyUpgrade = credentialStorageReady.then(async () => {
  const local = chrome.storage.local;
  if ((await local.get('brevessPrivacyReviewedV92')).brevessPrivacyReviewedV92 === true) return;
  await SciLLM.scrubLegacyCredentials(local);
  const saved = await local.get(['sciLlmSettingsV2','brevessAiPrivacyAcknowledgementV1','brevessOutboundPolicyV1']);
  const profile = saved.sciLlmSettingsV2;
  if (profile?.consentGranted && saved.brevessAiPrivacyAcknowledgementV1?.acknowledged !== true) {
    await local.set({...SciLLM.migrationPrivacyChanges(saved.brevessOutboundPolicyV1),
      sciLlmSettingsV2:SciLLM.localOnlySettings(profile)});
  }
  await local.set({brevessPrivacyReviewedV92:true});
});
privacyUpgrade.catch(() => console.warn('BREVESS privacy settings unavailable'));

const agentLibraryHost = SciLLM.createAgentLibraryHost(async options =>
  SciLLM.queryLocalReadingLibrary(await loadLocalReadingLibrary(), {...options, kind:'articles'}),
  (...args) => documentAgentBroker.fromLibrary(...args));
const agentConnectionManager = SciLLM.createAgentConnectionManager(chrome, {libraryHost:agentLibraryHost});
void agentConnectionManager.restore().catch(() => {});
chrome.runtime.onConnect.addListener(port => agentConnectionManager.onConnect(port));

const documentAgentBroker = SciLLM.createDocumentAgentBroker({
  authorizeWorkbench: sender => getRuntimeWorkbenchBridge().authorize(sender),
  authorizeUi: (sender, previous, binding) => assertFigureResumeUiOwnerCurrent(sender, previous, chrome, binding),
  sourceAuthority: (sender, binding) => createFigureSourceTargetAuthority(sender, chrome, binding)
});
chrome.runtime.onConnect?.addListener(port => documentAgentBroker.connect(port));

const onboardingController = SciLLM.createOnboardingController({
  storageArea: chrome.storage.local
});
let onboardingSnapshot = null;
onboardingController.get().then(state => {
  onboardingSnapshot = state;
}).catch(() => {});

let abbreviationMemoryMutationTail = Promise.resolve();

async function loadGlobalAbbreviationMemory() {
  const key = SciLLM.GLOBAL_ABBREVIATION_MEMORY_KEY;
  const stored = await chrome.storage.local.get(key);
  return SciLLM.normalizeGlobalAbbreviationMemory(stored?.[key]);
}

function mergeGlobalAbbreviationEntries(entries, options = {}) {
  const operation = abbreviationMemoryMutationTail.then(async () => {
    const current = await loadGlobalAbbreviationMemory();
    const merged = SciLLM.mergeGlobalAbbreviationMemory(current, entries, {
      incrementSupport: options.incrementSupport === true,
      replaceTermFields: options.replaceTermFields === true,
      importedAt: options.importedAt
    });
    await chrome.storage.local.set({
      [SciLLM.GLOBAL_ABBREVIATION_MEMORY_KEY]: merged.memory
    });
    chrome.runtime.sendMessage({
      type: 'ABBREVIATION_MEMORY_CHANGED',
      memory: merged.memory
    }).catch(() => {});
    return merged;
  });
  abbreviationMemoryMutationTail = operation.catch(() => undefined);
  return operation;
}

function mutateGlobalAbbreviationEntry(mutation) {
  const operation = abbreviationMemoryMutationTail.then(async () => {
    const current = await loadGlobalAbbreviationMemory();
    const changed = SciLLM.mutateGlobalAbbreviationMemory(current, mutation, {
      now: new Date().toISOString()
    });
    await chrome.storage.local.set({
      [SciLLM.GLOBAL_ABBREVIATION_MEMORY_KEY]: changed.memory
    });
    localReadingLibraryCache = null;
    chrome.runtime.sendMessage({
      type: 'ABBREVIATION_MEMORY_CHANGED',
      memory: changed.memory
    }).catch(() => {});
    return changed;
  });
  abbreviationMemoryMutationTail = operation.catch(() => undefined);
  return operation;
}

async function configureSidePanelAction() {
  if (!chrome.sidePanel?.setPanelBehavior) return;
  // Keep the custom action flow so onboarding and activation are recorded
  // before the panel reads the current tab.
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  await setGlobalSidePanelAvailability(true);
}

function r20WorkbenchTab(tab){return BrevessR20AgentBridge.isProjectWorkbench(tab?.url,chrome.runtime.getURL(''));}
async function r20ResolveWorkbenchTab(tab) {
  if (!tab || tab.url || !Number.isInteger(tab.id) || !chrome.runtime.getContexts) return tab;
  // activeTab may omit the URL even for our own extension pages.
  const frame = await r20WorkbenchContext(tab.id).catch(() => null);
  return frame ? {...tab,url:frame.documentUrl,windowId:frame.windowId} : tab;
}
function r20SurfacePanelPath(tab){
  return 'workbench/agent-sidebar.html?windowId='+tab.windowId+'&tabId='+tab.id;
}
async function r20WorkbenchContext(tabId){const rows=await chrome.runtime.getContexts({contextTypes:['TAB']});const own=rows.filter(c=>c.tabId===tabId&&c.frameId===0&&r20WorkbenchTab({url:c.documentUrl}));return own.length===1?own[0]:null;}
async function setGlobalSidePanelAvailability(enabled) {
  if (!chrome.sidePanel?.setOptions) return;
  await chrome.sidePanel.setOptions({
    path: 'popup.html',
    enabled: enabled === true
  });
}

async function ensureGlobalSidePanelAvailability() {
  const current = chrome.sidePanel?.getOptions
    ? await chrome.sidePanel.getOptions({}).catch(() => null)
    : null;
  if (current && current.enabled === true && current.path === 'popup.html') {
    return;
  }
  await setGlobalSidePanelAvailability(true);
}

async function repairLegacyTabSidePanelOptions(tabOrId) {
  const tabId = Number(typeof tabOrId === 'object' ? tabOrId?.id : tabOrId);
  if (!Number.isInteger(tabId) || tabId < 0 || !chrome.sidePanel?.setOptions) {
    return false;
  }
  const current = chrome.sidePanel?.getOptions
    ? await chrome.sidePanel.getOptions({ tabId }).catch(() => null)
    : null;
  const resolved=await r20ResolveWorkbenchTab(typeof tabOrId==='object'?tabOrId:{id:tabId});
  const r20Path=r20WorkbenchTab(resolved)?r20SurfacePanelPath(resolved):'popup.html';
  if (current?.enabled === true && current?.path === r20Path) return false;
  // Builds before 2.4.10 wrote disabled tab-specific options. Those overrides
  // survive an unpacked-extension update and take precedence over the new
  // window-level default, which makes the panel vanish after a tab switch.
  await chrome.sidePanel.setOptions({
    tabId,
    path: r20Path,
    enabled: true
  });
  return true;
}

async function repairAllLegacyTabSidePanelOptions() {
  if (!chrome.tabs?.query) return { checked: 0, repaired: 0 };
  const tabs = await chrome.tabs.query({});
  const repaired = await Promise.all(tabs.map(tab =>
    repairLegacyTabSidePanelOptions(tab).catch(() => false)
  ));
  return {
    checked: tabs.length,
    repaired: repaired.filter(Boolean).length
  };
}

const activatedSidePanelTabIds = new Set();
// Use the persisted document activation, not the optimistic sidebar Set: J also
// injects content scripts and must never activate a page or its loading indicator.
const pageLoadIndicator = SciLLM.createPageLoadIndicator({
  chromeApi: chrome,
  isTabActivated: tab => SciLLM.isTabActivated(chrome.storage.session, tab)
});
pageLoadIndicator.start().catch(() => {});
const tabSidePanelNavigationGenerations = new Map();
let nextTabSidePanelNavigationGeneration = 0;
const actionPopupTabSnapshots = new Map();
const ACTION_POPUP_SNAPSHOT_TTL_MS = 60 * 1000;

function actionPopupReadableTab(tab) {
  if (!Number.isInteger(Number(tab?.id)) || !Number.isInteger(Number(tab?.windowId))) {
    return false;
  }
  if(r20WorkbenchTab(tab))return true;
  const value = String(tab?.url || tab?.pendingUrl || '').trim();
  if (!value) return false;
  if (SciLLM.parseOfflineArticleReaderUrl(value, chrome.runtime.getURL(''))) return true;
  if (SciLLM.parseLibraryHtmlReaderUrl?.(value, chrome.runtime.getURL(''))) return true;
  if (SciLLM.isPdfReaderUrl(value) || SciLLM.isLikelyPdfUrl(value, tab?.title)) return true;
  try {
    const url = new URL(value);
    return ['http:', 'https:', 'file:'].includes(url.protocol);
  } catch (_error) {
    return false;
  }
}

// Warm one already-cached native PDF while its toolbar menu is visible. Never
// initiate a network download or a disk write before the reader is requested.
let toolbarPdfPreparation = null;
function prepareToolbarPdf(tab, documentId) {
  if (!documentId || !/^https?:/i.test(tab.url)) return;
  if (toolbarPdfPreparation?.documentId === documentId && toolbarPdfPreparation.tabId === tab.id) return;
  const key = Symbol();
  const prepared = {key, tabId:tab.id, documentId, source:tab.url,
    promise:SciLLM.captureBrowserPdfSource(chrome, tab, documentId, 16 * 1024 * 1024, true).catch(() => null)};
  toolbarPdfPreparation = prepared;
  setTimeout(() => {if (toolbarPdfPreparation?.key === key) toolbarPdfPreparation = null;}, 20000);
}

function rememberActionPopupTab(tab, documentId, nativePdf) {
  if (nativePdf) prepareToolbarPdf(tab, documentId);
  const nonce = crypto.randomUUID();
  const now = Date.now();
  for (const [key, snapshot] of actionPopupTabSnapshots.entries()) {
    if (now - snapshot.createdAt > ACTION_POPUP_SNAPSHOT_TTL_MS) {
      actionPopupTabSnapshots.delete(key);
    }
  }
  actionPopupTabSnapshots.set(nonce, {
    nonce,
    createdAt: now,
    documentId,
    nativePdf,
    tab: {
      id: Number(tab.id),
      windowId: Number(tab.windowId),
      url: String(tab.url || ''),
      pendingUrl: String(tab.pendingUrl || ''),
      title: String(tab.title || '')
    }
  });
  return nonce;
}

async function actionPopupSetupPending() {
  // Read the saved configuration each time. Guide progress may be stale after
  // configuring settings elsewhere, skipping setup, or removing a connection.
  const [directory, settings] = await Promise.all([
    SciLLM.loadDirectoryHandle(indexedDB),
    SciLLM.loadSettings(portableSettingsStorage)
  ]);
  if (!Object.values(settings.profiles || {}).some(SciLLM.isConfiguredProfile)) return true;
  if (directory) return false;
  const guide = await onboardingController.get();
  return guide.steps.storage !== 'skipped' || guide.steps.api !== 'completed';
}

async function actionPopupOwnerWindow(sender, popupWindowId) {
  // A service worker's currentWindow can belong to another extension view.
  // Resolve the browser-owned popup context before issuing a tab receipt.
  const popupUrl = chrome.runtime.getURL('action-popup.html');
  const unavailable = () => new Error('ACTION_POPUP_OWNER_UNAVAILABLE');
  if (sender?.id !== chrome.runtime.id || sender.url !== popupUrl ||
      typeof chrome.runtime.getContexts !== 'function') throw unavailable();
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['POPUP'], documentUrls: [popupUrl],
    ...(sender.documentId ? { documentIds: [sender.documentId] } : {})
  });
  const owners = contexts.filter(context => context.contextType === 'POPUP' &&
    context.documentUrl === popupUrl &&
    (!sender.documentId || context.documentId === sender.documentId));
  if (owners.length !== 1) throw unavailable();
  // Native toolbar popups may report windowId -1 in getContexts. The trusted
  // popup supplies windows.getCurrent(), which is scoped to its own window.
  const ownerWindowId = owners[0].windowId >= 0 ? owners[0].windowId : popupWindowId;
  if (!Number.isInteger(ownerWindowId) || ownerWindowId < 0 ||
      (popupWindowId !== undefined && popupWindowId !== ownerWindowId)) throw unavailable();
  return ownerWindowId;
}

async function actionPopupPublicState(sender, popupWindowId) {
  const ownerWindowId = await actionPopupOwnerWindow(sender, popupWindowId);
  const tabs = await chrome.tabs.query({ active: true, windowId: ownerWindowId });
  const tab = await r20ResolveWorkbenchTab(tabs[0] || null);
  const readable = actionPopupReadableTab(tab);
  const activatedBefore = readable && (
    activatedSidePanelTabIds.has(tab.id) ||
    await SciLLM.isTabActivated(chrome.storage.session, tab).catch(() => false)
  );
  const frame = r20WorkbenchTab(tab)?await r20WorkbenchContext(tab.id):readable ? await chrome.webNavigation.getFrame({ tabId: tab.id, frameId: 0 }).catch(() => null) : null;
  const nativePdf = readable && await SciLLM.isBrowserPdfTab(chrome, tab, frame?.documentId);
  const pageTools = await independentPageTools.publicState(tab, {nativePdf});
  return {
    tabId: Number.isInteger(Number(tab?.id)) ? Number(tab.id) : null,
    title: String(tab?.title || '当前页面').trim().slice(0, 120),
    readable,
    nativePdf,
    activatedBefore,
    setupPending: await actionPopupSetupPending().catch(() => false),
    primaryLabel: r20WorkbenchTab(tab)?'Agent辅助':activatedBefore ? '继续研读' : '开始研读',
    historyUrl: 'options.html#page=data',
    settingsUrl: 'options.html#page=overview',
    nonce: readable ? rememberActionPopupTab(tab, frame?.documentId, nativePdf) : '',
    pageDocumentId: frame?.documentId || '',
    pageUrl: String(tab?.url || '').split('#')[0],
    pageTools
  };
}

async function disableSidePanelShortcutScope(info = {}) {
  const directTabId = Number(info?.tabId);
  if (Number.isInteger(directTabId)) {
    await chrome.tabs.sendMessage(directTabId, {
      action: 'setSidePanelShortcutScope',
      enabled: false,
      shortcuts: {}
    }).catch(() => {});
    return;
  }
  const windowId = Number(info?.windowId);
  if (!Number.isInteger(windowId)) return;
  const tabs = await chrome.tabs.query({ active: true, windowId });
  await Promise.all(tabs.map(tab => chrome.tabs.sendMessage(tab.id, {
    action: 'setSidePanelShortcutScope',
    enabled: false,
    shortcuts: {}
  }).catch(() => {})));
}

async function resolveOnboardingSourceTab(source = {}, preferredWindowId = null) {
  const suppliedTabId = Number(source?.tabId);
  if (Number.isInteger(suppliedTabId) && suppliedTabId >= 0) {
    const supplied = await chrome.tabs.get(suppliedTabId).catch(() => null);
    if (supplied) {
      return {
        tabId: supplied.id,
        windowId: supplied.windowId,
        url: supplied.url || source.url || ''
      };
    }
  }
  const tabs = await chrome.tabs.query({});
  const activationStates = await Promise.all(tabs.map(async tab => ({
    tab,
    activated: Boolean(tab?.id) &&
      !String(tab.url || '').startsWith(chrome.runtime.getURL('')) &&
      (activatedSidePanelTabIds.has(tab.id) ||
        await SciLLM.isTabActivated(chrome.storage.session, tab).catch(() => false))
  })));
  const candidates = activationStates.filter(item => item.activated).map(item => item.tab);
  candidates.sort((left, right) => {
    const leftPreferred = Number(left.windowId) === Number(preferredWindowId) ? 1 : 0;
    const rightPreferred = Number(right.windowId) === Number(preferredWindowId) ? 1 : 0;
    return rightPreferred - leftPreferred ||
      (Number(right.lastAccessed) || 0) - (Number(left.lastAccessed) || 0);
  });
  const candidate = candidates[0];
  if (candidate) {
    return {
      tabId: candidate.id,
      windowId: candidate.windowId,
      url: candidate.url || ''
    };
  }
  const remembered = onboardingSnapshot?.sourceTab || {};
  const rememberedTabId = Number(remembered.tabId);
  if (Number.isInteger(rememberedTabId) && rememberedTabId >= 0) {
    const tab = await chrome.tabs.get(rememberedTabId).catch(() => null);
    if (tab) {
      return { tabId: tab.id, windowId: tab.windowId, url: tab.url || remembered.url || '' };
    }
  }
  return {};
}

async function syncTabSidePanelAvailability(tab) {
  if (!tab?.id) return false;
  const activated = await SciLLM.isTabActivated(chrome.storage.session, tab);
  if (activated) activatedSidePanelTabIds.add(tab.id);
  else activatedSidePanelTabIds.delete(tab.id);
  // Microsoft Edge currently has a documented defect where a tab-specific
  // panel is not shown again after switching away and back. Keep one global
  // window-level panel instead; popup.html still follows the active tab and
  // shows an inactive state on pages that have not been activated.
  await ensureGlobalSidePanelAvailability();
  await repairLegacyTabSidePanelOptions(tab);
  return activated;
}

async function syncActiveTabSidePanels() {
  if (!chrome.tabs?.query) return;
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map(syncTabSidePanelAvailability));
}

function beginToolbarSidePanelOpen(tab) {
  if (!tab?.id || !tab?.windowId) return;
  // Both extension API calls must start before the toolbar listener yields;
  // Edge invalidates the sidePanel.open user gesture after an awaited storage read.
  const isWorkbench = r20WorkbenchTab(tab);
  const enablePromise = isWorkbench ? chrome.sidePanel.setOptions({tabId:tab.id,enabled:true,path:r20SurfacePanelPath(tab)}) : setGlobalSidePanelAvailability(true);
  const openPromise = chrome.sidePanel.open(isWorkbench ? {tabId:tab.id} : {windowId:tab.windowId});
  // Attach rejection observers immediately. The activation flow below still
  // receives the original promises and reports either failure.
  enablePromise.catch(() => {});
  openPromise.catch(() => {});
  return { enablePromise, openPromise };
}

async function activateTabAndOpenSidePanel(tab, panelOpen) {
  if (SciLLM.parseOfflineArticleReaderUrl(tab?.url || tab?.pendingUrl, chrome.runtime.getURL(''))) {
    return activateOfflineArticleReaderAndOpenSidePanel(tab, panelOpen);
  }
  if (!tab?.id || !tab?.windowId) return;
  const attempt = panelOpen || beginToolbarSidePanelOpen(tab);
  if (!attempt) return;
  await globalThis.BrevessPageAccess?.assertEnabled(tab.url);
  activatedSidePanelTabIds.add(tab.id);
  const generation = tabSidePanelNavigationGenerations.get(tab.id) ||
    (++nextTabSidePanelNavigationGeneration);
  tabSidePanelNavigationGenerations.set(tab.id, generation);
  const expectedUrl = normalizedWarmUrl(tab);
  const isCurrent = () => tabSidePanelNavigationGenerations.get(tab.id) === generation;
  const contentPromise = SciLLM.ensureContentScriptForActivation(chrome, tab.id, {
    expectedUrl,
    contextKey: String(generation),
    isCurrent
  });
  const activationPromise = SciLLM.markTabActivated(chrome.storage.session, tab);
  // Promise.all observes every branch even when another branch rejects.
  contentPromise.catch(() => {});
  activationPromise.catch(() => {});
  const [, , , activation] = await Promise.all([
    contentPromise, attempt.enablePromise, attempt.openPromise, activationPromise
  ]);
  // The receiver can finish before storage or the native panel. A same-URL
  // reload also retires the generation while those operations are pending.
  if (!isCurrent()) {
    throw Object.assign(new Error('当前标签页已经变化，请重新打开菜单。'), { code: 'TAB_MESSAGE_NAVIGATION_STALE' });
  }
  chrome.runtime.sendMessage({
    type: 'PANEL_TAB_ACTIVATED',
    activation
  }).catch(() => {});
  chrome.tabs.sendMessage(tab.id, { action: 'disarmSidePanelRestore', activatedUrl:expectedUrl }).catch(() => {});
  return { activation, pdfReader: false };
}

function normalizedWarmUrl(tab) {
  try {
    const url = new URL(String(tab?.url || tab?.pendingUrl || ''));
    url.hash = '';
    return url.href;
  } catch {
    return String(tab?.url || tab?.pendingUrl || '');
  }
}

async function readOfflineArticleForTab(tab, expectedUrl = '', includeAssets = false) {
  const readerUrl = normalizedWarmUrl(tab);
  if (expectedUrl && expectedUrl !== readerUrl) throw Object.assign(new Error('离线文献已切换，请重新打开'), { code: 'OFFLINE_READER_CHANGED' });
  const result = await SciLLM.readOfflineArticleWorkspace({ store: articleWorkspaceStore,
    readerUrl, runtimeBaseUrl: chrome.runtime.getURL(''), includeAssets });
  const current = await chrome.tabs.get(tab.id);
  if (current?.windowId !== tab.windowId || normalizedWarmUrl(current) !== readerUrl) {
    throw Object.assign(new Error('离线文献已切换，请重新打开'), { code: 'OFFLINE_READER_CHANGED' });
  }
  return result;
}

async function activateOfflineArticleReaderAndOpenSidePanel(tab, panelOpen) {
  const result = await readOfflineArticleForTab(tab);
  const attempt = panelOpen || beginToolbarSidePanelOpen(tab);
  if (!attempt) throw Object.assign(new Error('请从当前文献重新打开侧栏'), { code: 'OFFLINE_ACTIVATION_REQUIRED' });
  const activation = await SciLLM.markTabActivated(chrome.storage.session, tab);
  await Promise.all([attempt.enablePromise, attempt.openPromise]);
  activatedSidePanelTabIds.add(tab.id);
  chrome.runtime.sendMessage({ type: 'PANEL_TAB_ACTIVATED', activation }).catch(() => {});
  return { activation, offlineReader: true, binding: result.binding };
}

async function syncActivatedTabAfterUpdate(tabId, generation, tab, { warm = false } = {}) {
  const stillActivated = await SciLLM.isTabActivated(chrome.storage.session, tab);
  if (tabSidePanelNavigationGenerations.get(tabId) !== generation) {
    return false;
  }
  if (!stillActivated) {
    activatedSidePanelTabIds.delete(tabId);
    // Prepare recognized articles in the foreground without opening the panel
    // or activating the workspace. Unknown pages still use the normal entry.
    if (!warm || !tab.active || !SciLLM.classifyLiteratureUrl?.(normalizedWarmUrl(tab))?.recognized ||
        SciLLM.isLikelyPdfUrl?.(tab.url || tab.pendingUrl, tab.title)) return false;
  } else {
    activatedSidePanelTabIds.add(tabId);
    await ensureGlobalSidePanelAvailability().catch(() => {});
  }
  if (tabSidePanelNavigationGenerations.get(tabId) !== generation) return false;
  if (!warm) return true;
  // The recovery sender verifies/injects content before warming it. No article
  // content is included in this cross-context handshake.
  const expectedUrl = normalizedWarmUrl(tab);
  await SciLLM.sendTabMessageWithRecovery(chrome, tabId, {
    action: 'warmArticleIndex', expectedUrl
  }, {
    expectedUrl,
    contextKey: String(generation),
    isCurrent: () => tabSidePanelNavigationGenerations.get(tabId) === generation
  });
  return tabSidePanelNavigationGenerations.get(tabId) === generation;
}

function warmActivatedArticleTab(tabId, generation, tab) {
  return syncActivatedTabAfterUpdate(tabId, generation, tab, { warm: true });
}

async function activatePdfReaderAndOpenSidePanel(tab, panelOpen, expectedDocumentId) {
  if (!tab?.id || !tab?.windowId) return;
  const attempt = panelOpen || beginToolbarSidePanelOpen(tab);
  if (!attempt) return;
  const readerUrl = SciLLM.createPdfReaderUrl(
    chrome.runtime.getURL.bind(chrome.runtime),
    tab.url || tab.pendingUrl,
    tab.title
  );
  if (!readerUrl) {
    await activateTabAndOpenSidePanel(tab, attempt);
    return;
  }
  const source = SciLLM.normalizePdfSourceUrl(tab.url || tab.pendingUrl);
  if (/^https?:/i.test(source)) {
    const frame = await chrome.webNavigation.getFrame({tabId:tab.id, frameId:0}).catch(() => null);
    const documentId = expectedDocumentId || frame?.documentId;
    const prepared = toolbarPdfPreparation;
    const matches = documentId && prepared?.documentId === documentId && prepared.tabId === tab.id && prepared.source === tab.url;
    if (matches) toolbarPdfPreparation = null;
    const cached = matches ? await prepared.promise : null;
    const pdf = cached || await SciLLM.captureBrowserPdfSource(chrome, tab, documentId, SciLLM.PDF_MINERU_MAX_FILE_BYTES).catch(() => null);
    // Revalidate after reading and again before replacing the tab. Another
    // navigation must not receive the bytes or the redirect for this paper.
    await currentActivationTab(tab, documentId);
    if (pdf) await SciLLM.saveBrowserPdfHandoff(tab.id, source, pdf);
    else await SciLLM.discardBrowserPdfHandoff(tab.id).catch(() => {});
    await currentActivationTab(tab, documentId);
  }
  activatedSidePanelTabIds.add(tab.id);
  const activationTab = {
    ...tab,
    url: readerUrl,
    pendingUrl: readerUrl,
    title: String(tab.title || '文献 PDF')
  };
  const navigationPromise = chrome.tabs.update(tab.id, { url: readerUrl });
  const activationPromise = SciLLM.markTabActivated(
    chrome.storage.session,
    activationTab
  );
  const [, , , activation] = await Promise.all([
    attempt.enablePromise,
    attempt.openPromise,
    navigationPromise,
    activationPromise
  ]);
  chrome.runtime.sendMessage({
    type: 'PANEL_TAB_ACTIVATED',
    activation,
    pdfReader: true
  }).catch(() => {});
  return { activation, pdfReader: true, readerUrl };
}

async function activateTabFromOpenSidePanel(tab, nativePdf) {
  const panelOpen = {
    enablePromise: ensureGlobalSidePanelAvailability(),
    openPromise: Promise.resolve()
  };
  return nativePdf
    ? activatePdfReaderAndOpenSidePanel(tab, panelOpen)
    : activateTabAndOpenSidePanel(tab, panelOpen);
}

const openQuickSetupWindow = SciLLM.createQuickSetupWindow(chrome);
async function openOnboardingForTab(tab) {
  onboardingSnapshot = await onboardingController.begin(tab && actionPopupReadableTab(tab) ? {
    tabId: tab.id, windowId: tab.windowId, url: tab.url || ''
  } : {});
  return openQuickSetupWindow(tab?.windowId);
}

async function currentActivationTab(tab, expectedDocumentId) {
  // The menu may have remained open while this tab navigated or switched documents.
  const [current, frame] = await Promise.all([
    chrome.tabs.get(tab.id),
    expectedDocumentId ? chrome.webNavigation.getFrame({tabId:tab.id, frameId:0}).catch(() => null) : null
  ]);
  if (!current.active || current.windowId !== tab.windowId || normalizedWarmUrl(current) !== normalizedWarmUrl(tab) ||
      (expectedDocumentId && frame?.documentId !== expectedDocumentId)) {
    throw Object.assign(new Error('当前标签页已经变化，请重新打开菜单。'), {code:'ACTION_POPUP_TAB_CHANGED'});
  }
  return current;
}

async function handleToolbarAction(tab, panelOpen, expectedDocumentId, nativePdf) {
  if(r20WorkbenchTab(tab)){const current=await r20ResolveWorkbenchTab(await chrome.tabs.get(tab.id));const frame=await r20WorkbenchContext(tab.id);if(!r20WorkbenchTab(current)||!frame?.documentId||expectedDocumentId&&frame.documentId!==expectedDocumentId)throw Error('WORKBENCH_AGENT_OWNER_CHANGED');await panelOpen?.enablePromise;await repairLegacyTabSidePanelOptions(current);await panelOpen?.openPromise;return {agent:true};}

  const current = await currentActivationTab(tab, expectedDocumentId);
  return nativePdf ? activatePdfReaderAndOpenSidePanel(current, panelOpen, expectedDocumentId) : activateTabAndOpenSidePanel(current, panelOpen);
}

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  // A restored native side panel can miss its own tabs.onActivated notification.
  void chrome.runtime.sendMessage({ type: 'BREVESS_PANEL_ACTIVE_TAB', tabId, windowId }).catch(() => {});
  // The global panel stays open across tab changes. Only update which article
  // is active; popup.html will refresh against the newly selected tab.
  chrome.tabs.get(tabId).then(syncTabSidePanelAvailability).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!changeInfo.url && !changeInfo.status) return;
  if (changeInfo.url) {
    void chrome.tabs.sendMessage(tabId, {action:'brevessPageAccessChanged'}).catch(() => {});
  }
  let generation = tabSidePanelNavigationGenerations.get(tabId);
  // A complete notification belongs to the navigation that already started.
  // Retiring recovery here can race a pending injection (or a second complete
  // notification) and execute top-level content declarations twice.
  if (!generation || changeInfo.url || changeInfo.status === 'loading') {
    generation = ++nextTabSidePanelNavigationGeneration;
    tabSidePanelNavigationGenerations.set(tabId, generation);
    SciLLM.forgetContentScriptState?.(tabId);
  }
  // The controls follow the visible tab even if it has never been activated
  // for reading. A new tab can become a settings or workbench document in place.
  if (changeInfo.url || changeInfo.status === 'complete') {
    chrome.tabs.get(tabId).then(async current => {
      if (tabSidePanelNavigationGenerations.get(tabId) !== generation) return;
      await repairLegacyTabSidePanelOptions(current);
      if (current.active && tabSidePanelNavigationGenerations.get(tabId) === generation) {
        await ensureGlobalSidePanelAvailability();
      }
    }).catch(() => {});
  }
  syncActivatedTabAfterUpdate(tabId, generation, tab, {
    warm: changeInfo.status === 'complete' ||
      (Boolean(changeInfo.url) && tab?.status === 'complete')
  }).catch(() => {});
});

chrome.tabs.onRemoved.addListener(tabId => {
  void SciLLM.discardBrowserPdfHandoff(tabId).catch(() => {});
  activatedSidePanelTabIds.delete(tabId);
  tabSidePanelNavigationGenerations.delete(tabId);
  SciLLM.forgetContentScriptState?.(tabId);
  for (const [nonce, snapshot] of actionPopupTabSnapshots.entries()) {
    if (snapshot.tab.id === tabId) actionPopupTabSnapshots.delete(nonce);
  }
  SciLLM.clearTabActivation(chrome.storage.session, tabId).catch(() => {});
});

if (chrome.sidePanel?.onOpened?.addListener) {
  chrome.sidePanel.onOpened.addListener(info => {
    const directTabId = Number(info?.tabId);
    if (Number.isInteger(directTabId)) {
      chrome.tabs.sendMessage(directTabId, { action: 'disarmSidePanelRestore' }).catch(() => {});
      return;
    }
    if (Number.isInteger(Number(info?.windowId))) {
      chrome.tabs.query({ active: true, windowId: Number(info.windowId) }).then(tabs => {
        const tabId = tabs[0]?.id;
        if (tabId) chrome.tabs.sendMessage(
          tabId, { action: 'disarmSidePanelRestore' }
        ).catch(() => {});
      }).catch(() => {});
    }
  });
}
if (chrome.sidePanel?.onClosed?.addListener) {
  chrome.sidePanel.onClosed.addListener(info => {
    disableSidePanelShortcutScope(info).catch(() => {});
  });
}

chrome.runtime.onInstalled.addListener(details => {
  if (details?.reason === 'update') void SciLLM.restoreOpenReadersAfterUpdate(chrome).catch(() => {});
  Promise.all([
    configureSidePanelAction(),
    syncActiveTabSidePanels(),
    repairAllLegacyTabSidePanelOptions()
  ]).catch(error =>
    console.warn('Brevess：无法启用侧栏点击行为', error)
  );
});
chrome.runtime.onStartup.addListener(() => {
  Promise.all([
    configureSidePanelAction(),
    syncActiveTabSidePanels(),
    repairAllLegacyTabSidePanelOptions()
  ]).catch(error =>
    console.warn('Brevess：无法恢复侧栏点击行为', error)
  );
});
configureSidePanelAction().catch(error =>
  console.warn('Brevess：侧栏初始化失败', error)
);
Promise.all([
  syncActiveTabSidePanels(),
  repairAllLegacyTabSidePanelOptions()
]).catch(() => {});

const analysisCache = SciLLM.createIndexedDbAnalysisCache(indexedDB);
const corpusStore = SciLLM.createIndexedDbCorpusStore(indexedDB);
const documentStore = SciLLM.createIndexedDbDocumentStore(indexedDB);
const articleWorkspaceStore = SciLLM.createIndexedDbArticleWorkspaceStore(indexedDB);
let localReadingLibraryCache = null;

async function loadLocalReadingLibrary() {
  const [workspaces, globalMemory] = await Promise.all([
    articleWorkspaceStore.listWorkspaces(),
    loadGlobalAbbreviationMemory()
  ]);
  const signature = JSON.stringify({
    workspaces: workspaces.map(item => [
      item.workspaceId, item.storageRevision, item.workspaceGeneration,
      item.updatedAt, item.deletionPending
    ]),
    abbreviations: globalMemory.entries.map(item => [
      item.abbreviation, item.fullName, item.meaningZh, item.definitionZh,
      item.updatedAt, item.firstImportedAt, item.entryId, item.hiddenFromReading
    ])
  });
  if (localReadingLibraryCache?.signature === signature) {
    return localReadingLibraryCache.library;
  }
  const assets = await Promise.all(workspaces.map(workspace =>
    articleWorkspaceStore.listAssets(workspace.workspaceId, SciLLM.libraryMetadataAsset)
  ));
  const assetsByWorkspace = new Map(workspaces.map((workspace, index) => [
    workspace.workspaceId, assets[index]
  ]));
  const library = SciLLM.buildLocalReadingLibrary({
    workspaces, assetsByWorkspace, globalMemory
  });
  localReadingLibraryCache = { signature, library };
  return library;
}
async function sweepExpiredFigureRetryStagingBatches() {
  if (typeof articleWorkspaceStore.sweepExpiredFigureRetryStaging !== 'function') return;
  const deadline = Date.now() + 250;
  for (let pass = 0; pass < 4 && Date.now() <= deadline; pass += 1) {
    const result = await articleWorkspaceStore.sweepExpiredFigureRetryStaging({
      ttlMs: 7 * 24 * 60 * 60 * 1000,
      maxBatch: 50
    });
    if (result?.remainingExpired !== true) break;
  }
}
sweepExpiredFigureRetryStagingBatches().catch(() => {});
const figureImageCache = SciLLM.createIndexedDbFigureImageCache(indexedDB);
const tokenUsageStore = SciLLM.createTokenUsageStore(chrome.storage.local);
const directorySync = SciLLM.createDirectorySync({
  handleStore: SciLLM.createIndexedDbDirectoryHandleStore(indexedDB),
  queueStore: SciLLM.createIndexedDbSyncQueue(indexedDB),
  workspaceAssetStore: articleWorkspaceStore,
  sourceId: 'extension'
});
// Created before portable startup probe, so restoration cannot race router construction.
const settingsMutationBarrier = SciLLM.createSettingsMutationBarrier();
function createSettingsMutationStorage(storageArea, barrier, getRuntimeLastError = () => globalThis.chrome?.runtime?.lastError) {
  return {
    get(...args) { return storageArea.get(...args); },
    set(value, callback) {
      if (!Object.hasOwn(value || {}, 'sciLlmSettingsV2')) {
        return typeof callback === 'function' ? storageArea.set(value, callback) : storageArea.set(value);
      }
      const finish = barrier.begin();
      if (typeof callback === 'function') {
        try {
          const pending = storageArea.set(value, (...args) => { finish(); callback(...args); });
          return pending && typeof pending.then === 'function' ? pending.finally(finish) : pending;
        } catch (error) { finish(); throw error; }
      }
      return new Promise((resolve, reject) => {
        const done = result => {
          const error = getRuntimeLastError();
          finish();
          if (error) reject(new Error(error.message || 'Storage write failed'));
          else resolve(result);
        };
        try {
          const pending = storageArea.set(value, done);
          if (pending && typeof pending.then === 'function') pending.then(done, error => { finish(); reject(error); });
        } catch (error) { finish(); reject(error); }
      });
    }
  };
}
const portableSettingsStorage = {
  get(keys) {
    return chrome.storage.local.get(keys);
  }
};
const portableConfigManager = SciLLM.createPortableConfigManager({
  directorySync,
  storageArea: createSettingsMutationStorage(chrome.storage.local, settingsMutationBarrier),
  settingsKey: 'sciLlmSettingsV2',
  abbreviationKey: SciLLM.GLOBAL_ABBREVIATION_MEMORY_KEY,
  mineruSettingsKey: SciLLM.PDF_MINERU_SETTINGS_KEY,
  derivePortableConfigKey: SciLLM.derivePortableConfigKey,
  encryptPortableConfig: SciLLM.encryptPortableConfig,
  decryptPortableConfig: SciLLM.decryptPortableConfig,
  validatePortablePayload: SciLLM.validatePortablePayload,
  validatePortableEnvelope: SciLLM.validatePortableEnvelope,
  toBase64: SciLLM.toBase64,
  fromBase64: SciLLM.fromBase64,
  normalizeSettings: SciLLM.mergeSettings,
  async loadRestrictions() {
    const stored = await chrome.storage.local.get('brevessOutboundPolicyV1');
    return SciLLM.normalizeOutboundPolicy(stored.brevessOutboundPolicyV1);
  },
  async protectRestore(normalized, {explicit, sameJsonValue:same}) {
    const stored = await chrome.storage.local.get(['sciLlmSettingsV2','brevessOutboundPolicyV1',SciLLM.PDF_MINERU_SETTINGS_KEY]);
    const current = stored.sciLlmSettingsV2;
    const profile = normalized.settings;
    // A cached reopening of the same local settings must not reset local choices.
    if (!explicit && current &&
        same(SciLLM.localOnlySettings(SciLLM.mergeSettings(current)), SciLLM.localOnlySettings(profile)) &&
        (!normalized.hasMineruPdfSettings ||
         same(SciLLM.normalizeMineruPdfSettings(stored[SciLLM.PDF_MINERU_SETTINGS_KEY]), normalized.mineruPdfSettings))) {
      normalized.settings = SciLLM.mergeSettings(current);
      return {};
    }
    normalized.settings = SciLLM.localOnlySettings(profile);
    return SciLLM.migrationPrivacyChanges(stored.brevessOutboundPolicyV1,normalized.restrictions);
  },
  normalizeAbbreviations: SciLLM.normalizeGlobalAbbreviationMemory,
  normalizeMineruSettings: SciLLM.normalizeMineruPdfSettings,
  loadSettings: () => SciLLM.loadSettings(portableSettingsStorage),
  loadGlobalAbbreviations: async storageArea => {
    const key = SciLLM.GLOBAL_ABBREVIATION_MEMORY_KEY;
    const stored = await storageArea.get(key);
    return SciLLM.normalizeGlobalAbbreviationMemory(stored?.[key]);
  },
  loadMineruSettings: async storageArea => {
    const key = SciLLM.PDF_MINERU_SETTINGS_KEY;
    const stored = await storageArea.get(key);
    return SciLLM.normalizeMineruPdfSettings(stored?.[key]);
  },
  extensionVersion: chrome.runtime.getManifest().version,
  now: () => new Date().toISOString(),
  randomId: () => crypto.randomUUID(),
  cryptoRef: crypto,
  iterations: SciLLM.PORTABLE_CONFIG_KDF_ITERATIONS,
  path: SciLLM.PORTABLE_CONFIG_PATH,
  payloadKind: SciLLM.PORTABLE_CONFIG_PAYLOAD_KIND
});
if ([
  'probe', 'create', 'unlock', 'rotatePassphrase', 'forgetKey', 'backupNow',
  'scheduleBackup', 'runWhenReady', 'publicStatus'
].some(method => typeof portableConfigManager?.[method] !== 'function')) {
  throw new Error('Portable configuration manager is unavailable');
}
privacyUpgrade.then(() => portableConfigManager.probe()).catch(() => {});
const providerFetch = SciLLM.createOffscreenFetch(chrome);
const decodeTiffSource = SciLLM.createTiffDecodeClient(chrome, providerFetch.ensureDocument);
const fetchNativeTiffSource = SciLLM.createTiffSourceService({
  fetchOriginal: fetchExportImageResource, cache: figureImageCache, decode: decodeTiffSource
});
const codexNativeClient = SciLLM.createCodexNativeClient(chrome.runtime);
const harnessNativeClient = SciLLM.createHarnessNativeClient(chrome.runtime);
const workspaceDirectoryController = SciLLM.createWorkspaceDirectoryController({
  directorySync,
  nativeClient: SciLLM.createWorkspaceDirectoryNativeClient(chrome.runtime),
  articleWorkspaceStore, resolvePaperDirectory: savedPaperDirectory,
  runtimeExtensionId: chrome.runtime.id
});
let libraryHtmlCatalogStore = null;
let libraryHtmlAttachmentStore = null;
async function savedPaperDirectory(workspace, record) {
  if (!record) {
    const structure = await articleWorkspaceStore.getAsset(workspace.workspaceId, 'article/structure.json');
    const sourceId = structure?.content?.documentId;
    if (!/^sha256:[a-f0-9]{64}$/u.test(sourceId || '')) return workspace;
    record = await documentStore.getDocument(sourceId);
  }
  const doi = record?.sourceFormat === 'pdf' && record.paperWorkspaceId === workspace.workspaceId &&
    SciLLM.paperReadingKey(record);
  if (!doi) return workspace;
  const peers = (await documentStore.listPaperDocuments(record.documentId)).filter(peer =>
    peer.sourceFormat === 'html' && SciLLM.paperReadingKey(peer) === doi && peer.paperWorkspaceId);
  for (const peer of peers.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.documentId.localeCompare(b.documentId))) {
    const web = await articleWorkspaceStore.getWorkspace(peer.paperWorkspaceId);
    if (web && !web.deletionPending && (await articleWorkspaceStore.getAsset(web.workspaceId, 'article/offline-snapshot.html'))?.content) return web;
  }
  return workspace;
}
async function mirrorReaderPdfAttachments(workspace, documentId, sender) {
  if (sender?.id !== chrome.runtime.id || String(sender.url || '').split(/[?#]/u)[0] !== chrome.runtime.getURL('popup.html')) {
    throw Error('LIBRARY_READER_SAVE_OWNER_REQUIRED');
  }
  const record = documentId && await documentStore.getDocument(documentId);
  const doi = record?.paperWorkspaceId === workspace.workspaceId ? SciLLM.paperReadingKey(record) : '';
  libraryHtmlCatalogStore ||= BrevessLibraryCatalog.createLibraryCatalogStore();
  const catalog = await libraryHtmlCatalogStore.read();
  const entries = catalog.entries.filter(entry => !entry.removedAt && (entry.aliases.includes(workspace.workspaceId) ||
    doi && entry.aliases.includes('doi:' + doi)));
  if (entries.length > 1) throw Error('LIBRARY_CATALOG_IDENTITY_CONFLICT');
  const entry = entries[0];
  const attachments = entry?.attachments.filter(a => !a.removedAt && a.kind === 'pdf' &&
    a.locator.type === 'pdf-source' && a.availability === 'available' &&
    (a.id === 'attachment:' + a.sha256 || record?.documentHash === a.sha256)) || [];
  if (!attachments.length) { await directorySync.refreshLocalPaperShelf(); return []; }
  const target = await savedPaperDirectory(workspace, record);
  libraryHtmlAttachmentStore ||= BrevessLibraryAttachments.createLibraryAttachmentStore();
  const copies = [];
  for (const attachment of attachments) {
    const checkCurrent = async () => {
      const [fresh, library] = await Promise.all([articleWorkspaceStore.getWorkspace(target.workspaceId), libraryHtmlCatalogStore.read()]);
      const item = library.entries.find(e => e.id === entry.id && !e.removedAt)?.attachments.find(a => a.id === attachment.id);
      if (!fresh || fresh.deletionPending || fresh.workspaceGeneration !== target.workspaceGeneration ||
          !item || item.removedAt || item.assetId !== attachment.assetId) throw Error('LIBRARY_ATTACHMENT_SAVE_STALE');
    };
    copies.push(await directorySync.writeWorkspacePdfAttachment(target, attachment,
      () => libraryHtmlAttachmentStore.load(attachment), checkCurrent));
  }
  await directorySync.refreshLocalPaperShelf();
  return copies;
}

function libraryHtmlOwnerGuard(sender) {
  libraryHtmlCatalogStore ||= BrevessLibraryCatalog.createLibraryCatalogStore();
  libraryHtmlAttachmentStore ||= BrevessLibraryAttachments.createLibraryAttachmentStore();
  return SciLLM.createLibraryHtmlOwnerGuard({ chromeApi: chrome, sender,
    catalogStore: libraryHtmlCatalogStore, attachmentStore: libraryHtmlAttachmentStore });
}

const llmRouter = SciLLM.createBackgroundRouter({
  settingsMutationBarrier,
  storageArea: chrome.storage.local,
  sessionStorageArea: chrome.storage.session,
  fetchImpl: outboundPrivacy.guardFetch(providerFetch),
  articleResearchFetchImpl: outboundPrivacy.guardFetch((url, options) => globalThis.fetch(url, options)),
  nativeClient: codexNativeClient,
  harnessClient: harnessNativeClient,
  cacheStore: analysisCache,
  corpusStore,
  documentStore,
  articleWorkspaceStore,
  tokenUsageStore,
  directorySync,
  runtimeExtensionId: chrome.runtime.id,
  getRuntimeLastError: () => chrome.runtime.lastError,
  portableConfigManager
});
const semanticFindService = SciLLM.createSemanticFindService({
  runtimeExtensionId: chrome.runtime.id,
  runRequest: (message, context) => llmRouter.handle(message, { ...context,
    onSemanticUsage: event => recordTokenUsageProgress(message, { tab: { url: context.senderUrl } },
      { ...event, phase: 'provider_telemetry', featureId: 'semantic_find' }, {})
  }),
  sendProgress: (target, payload) => chrome.tabs.sendMessage(
    target.tabId,
    payload,
    { frameId: target.frameId, documentId: target.documentId }
  )
});

let runtimeWorkbenchStore;
function getRuntimeWorkbenchStore() {
  return runtimeWorkbenchStore ||= SciLLM.createResearchWorkbenchStore({ indexedDB });
}

function getRuntimeWorkbenchBridge() {
  if (getRuntimeWorkbenchBridge.instance) return getRuntimeWorkbenchBridge.instance;
  const store = getRuntimeWorkbenchStore();
  const getHandle = () => SciLLM.loadDirectoryHandle(indexedDB);
  const adapter = SciLLM.createResearchWorkbenchDirectoryAdapter({ getHandle });
  const dataDirectories = SciLLM.createResearchWorkbenchDataDirectoryService({getHandle,locks:store.locks,
    openDirectory:async target=>{
      const binding=await directorySync.readNativeDirectoryBinding();
      const client=SciLLM.createWorkspaceDirectoryNativeClient(chrome.runtime);
      const receipt=await client.openResearch({rootId:binding.rootId,identity:target.identity,
        mappingId:target.mappingId,mappingRecordId:target.mappingRecordId});
      const current=await directorySync.readNativeDirectoryBinding();
      if(current.rootId!==binding.rootId)throw SciLLM.wbError('WORKBENCH_DATA_DIRECTORY_ROOT_CHANGED');
      return receipt;
    }});
  const resources = SciLLM.createResearchWorkbenchResourceAdapter({
    call: message => llmRouter.handle(message, { trustedExtensionSender: true,
      senderExtensionId: chrome.runtime.id, runtimeBaseUrl: chrome.runtime.getURL('') })
  });
  const sourceUrl = value => {
    try {
      const url = new URL(value);
      if (url.username || url.password) return '';
      const local = SciLLM.withLocalPdfWorkspaceSource?.(chrome.runtime.getURL('pdf-reader.html'), url.href);
      if (local) return local;
      if (url.protocol === 'file:' && !url.host && !url.search && /\.pdf$/iu.test(decodeURIComponent(url.pathname))) {
        return SciLLM.createPdfReaderUrl(chrome.runtime.getURL.bind(chrome.runtime), url.href);
      }
      if (!['https:', 'http:'].includes(url.protocol)) return '';
      return SciLLM.isLikelyPdfUrl?.(url.href)
        ? SciLLM.createPdfReaderUrl(chrome.runtime.getURL.bind(chrome.runtime), url.href) : url.href;
    } catch (_) { return ''; }
  };
  getRuntimeWorkbenchBridge.instance = SciLLM.createRuntimeWorkbenchBridge({
    chromeApi: chrome, store, adapter, resources, getHandle, sourceUrl, dataDirectories,
    sync: SciLLM.syncResearchWorkbenchOutbox,
    getWorkspace: id => articleWorkspaceStore.getWorkspace(id),
    sendToSource: (tabId, message) => SciLLM.sendTabMessageWithRecovery(chrome, tabId, message)
  });
  return getRuntimeWorkbenchBridge.instance;
}
// The queue itself is durable. Resume it whenever the worker starts, and on
// every explicit save/sync request from the workbench; no new permission needed.
Promise.resolve().then(() => getRuntimeWorkbenchBridge().scheduleSync()).catch(() => {});

const ttsRouter = SciLLM.createTtsRouter({
  createRemoteService: source => SciLLM.createTtsService({fetchImpl:outboundPrivacy.guardFetch(fetch,[source])}),
  runtimeExtensionId: chrome.runtime.id,
  loadSettings: () => SciLLM.loadSettings(portableSettingsStorage),
  saveSettings: async settings => {
    const finish = settingsMutationBarrier.begin();
    try { return await SciLLM.saveSettings(chrome.storage.local, settings); }
    finally { finish(); }
  }
});

function commitTrustedNavigationOwner(details) {
  ttsRouter.commitDocument(details || {});
  const tabId = Number(details?.tabId);
  const frameId = Number(details?.frameId);
  const documentId = typeof details?.documentId === 'string'
    ? details.documentId : '';
  if (!Number.isSafeInteger(tabId) || tabId < 0 ||
      !Number.isSafeInteger(frameId) || frameId < 0 || !documentId) {
    return Promise.resolve({ ignored: true });
  }
  const trusted = {
    senderExtensionId: chrome.runtime.id,
    senderTabId: tabId,
    senderFrameId: frameId,
    senderDocumentId: documentId
  };
  return Promise.all([
    llmRouter.commitTrustedDocument(trusted),
    semanticFindService.commitTrustedDocument(trusted)
  ]).then(([router, semanticFind]) => ({ router, semanticFind }));
}

function retireTrustedTabOwner(tabId) {
  ttsRouter.retireTab(Number(tabId));
  if (!Number.isSafeInteger(Number(tabId)) || Number(tabId) < 0) return;
  const trusted = {
    senderExtensionId: chrome.runtime.id,
    senderTabId: Number(tabId)
  };
  return Promise.all([
    llmRouter.retireTrustedTab(trusted),
    semanticFindService.retireTrustedTab(trusted)
  ]).then(([router, semanticFind]) => ({ router, semanticFind }));
}

if (chrome.webNavigation?.onCommitted?.addListener) {
  chrome.webNavigation.onCommitted.addListener(details => {
    // onHistoryStateUpdated is deliberately not observed: same-document
    // history changes retain the current owner and its receipt authority.
    void SciLLM.keepAliveUntil(commitTrustedNavigationOwner(details), chrome)
      .catch(() => {});
  });
}

chrome.tabs.onRemoved.addListener(tabId => {
  const retirement = retireTrustedTabOwner(tabId);
  if (!retirement) return;
  void SciLLM.keepAliveUntil(retirement, chrome).catch(() => {});
});
const portableConfigStorageChangeListener = SciLLM.createPortableConfigStorageChangeListener(
  portableConfigManager
);
chrome.storage.onChanged.addListener(portableConfigStorageChangeListener);
chrome.storage.onChanged.addListener(settingsMutationBarrier.noteStorageChanges);

const CODEX_REVERSE_CHANNEL_TASKS = new Map([
  ['LLM_ANALYZE_FIGURES', 'figure'],
  ['LLM_ANALYZE_FIGURE_PANEL', 'panel'],
  ['LLM_ASK_FIGURE_PANEL', 'panel'],
  ['LLM_ANALYZE_CROSS_FIGURE_LOGIC', 'cross_figure']
]);

function codexReverseProviderId(value = {}) {
  return String(
    value?.providerId ||
    value?.route?.providerId ||
    value?.data?.route?.providerId ||
    ''
  );
}

function codexReverseFigureMetadata(message = {}) {
  const figures = Array.isArray(message.figures)
    ? message.figures
    : (message.figure && typeof message.figure === 'object' ? [message.figure] : []);
  return figures
    .slice(0, 50)
    .map(figure => ({
      figureId: String(figure?.figureId || ''),
      figureLabel: String(figure?.figureLabel || ''),
      panelHints: Array.isArray(figure?.panelHints) ? figure.panelHints.slice(0, 30) : [],
      imageCount: (
        (Array.isArray(figure?.images) ? figure.images.length : 0) +
        (Array.isArray(figure?.imageVariants) ? figure.imageVariants.length : 0)
      )
    }));
}

async function publishCodexReverseEvent(stage, message, sender, payload, state = {}) {
  const eventScope = CODEX_REVERSE_CHANNEL_TASKS.get(message?.type);
  if (!eventScope) return null;
  const providerId = codexReverseProviderId(payload);
  if (providerId === 'codex-local') state.localCodex = true;
  if (providerId && providerId !== 'codex-local') return null;
  if (!providerId && state.localCodex !== true) return null;
  const progress = stage === 'progress'
    ? sanitizeNativeLlmProgress(message, payload) : null;
  const response = stage === 'result' || stage === 'error' ? payload : null;
  const eventType = `reader.${eventScope}.${stage}`;
  return codexNativeClient.publishReaderEvent({
    eventType,
    streamKey: [
      Number(sender?.tab?.id) || 0,
      String(message?.operationId || ''),
      String(progress?.figureId || message?.figure?.figureId || ''),
      eventScope
    ].join(':'),
    operationId: String(message?.operationId || ''),
    source: {
      tabId: Number(sender?.tab?.id) || 0,
      url: String(sender?.tab?.url || ''),
      title: String(message?.document?.title || sender?.tab?.title || ''),
      workspaceLifecycle: Number.isInteger(message?.workspaceLifecycle)
        ? message.workspaceLifecycle : null
    },
    request: {
      messageType: String(message?.type || ''),
      analysisDepth: String(message?.analysisDepth || ''),
      figures: codexReverseFigureMetadata(message),
      figureId: String(message?.figure?.figureId || ''),
      panelId: String(message?.panelId || message?.panel?.panelId || '')
    },
    ...(progress ? { progress } : {}),
    ...(response?.success === true ? {
      result: sanitizeCodexReverseResult(message, response)
    } : {}),
    ...(response?.success === false ? { error: response.error || {} } : {})
  }, { timeoutMs: 3000 }).catch(error => {
    console.warn('Brevess: unable to publish local Codex reverse event', error);
    return null;
  });
}

const ROUTED_MESSAGE_TYPES = new Set([
  'RADAR_AI_ROUTE', 'RADAR_AI_QUERY', 'RADAR_AI_SCORE', 'RADAR_AI_CANCEL', 'RADAR_TRANSLATION',
  'PDF_BIBLIOGRAPHY_ENRICH',
  'RESEARCH_WORKBENCH_SYNC',
  'RESEARCH_WORKBENCH_DIRECTORY_STATUS',
  'RESEARCH_WORKBENCH_LOCATE_SOURCE',
  'RESEARCH_WORKBENCH_DATA_DIRECTORY_ENSURE',
  'RESEARCH_WORKBENCH_DATA_DIRECTORY_OPEN',
  'TRANSLATION_TASK_ROUTE_GET',
  'LLM_TRANSLATE_TEXT',
  'TRANSLATION_RECEIPT_GET',
  'TRANSLATION_CHECKPOINT_READ',
  'TRANSLATION_CHECKPOINT_WRITE',
  'LLM_GET_SETTINGS',
  'LLM_PREFLIGHT_TASK_ROUTE',
  'LLM_SAVE_PROFILE',
  'LLM_QUICK_SETUP_SAVE',
  'LLM_CONNECT_AGENT',
  'LLM_DUPLICATE_PROFILE',
  'LLM_DELETE_PROFILE',
  'LLM_UPDATE_PROFILE_ROUTING',
  'LLM_TEST_PROFILE',
  'LLM_LIST_MODELS',
  'HARNESS_LOCAL_STATUS',
  'CODEX_LOCAL_STATUS',
  'CODEX_LOCAL_LOGIN_START',
  'CODEX_LOCAL_LOGOUT',
  'LLM_SAVE_PROVIDER',
  'LLM_UPDATE_PREFERENCES',
  'CATEGORY_GET',
  'CATEGORY_SAVE_OVERRIDE',
  'CATEGORY_APPEND_FIXED_PHRASE',
  'CATEGORY_RESET_OVERRIDE',
  'CATEGORY_DELETE',
  'CATEGORY_RESTORE_BUILT_IN',
  'CATEGORY_TEST_REGEX',
  'LLM_SAVE_CUSTOM_CATEGORY',
  'LLM_DELETE_CUSTOM_CATEGORY',
  'LLM_TEST_PROVIDER',
  'LLM_PREPARE_DOCUMENT',
  'LLM_SET_STUDY_TYPE',
  'DOCUMENT_PREPARE',
  'DOCUMENT_GET',
  'DOCUMENT_FIND_ANNOTATED_SOURCE',
  'DOCUMENT_PAPER_SOURCES',
  'CROSS_FORMAT_LINK',
  'CROSS_FORMAT_NOTE_EDIT',
  'CROSS_FORMAT_NOTE_DELETE',
  'CROSS_FORMAT_SOURCE_ROLE',
  'ANNOTATION_UPSERT',
  'ANNOTATION_DELETE',
  'ANNOTATION_CLEAR_DOCUMENT',
  'ARTICLE_ARCHIVE_PROBE',
  'ARTICLE_ARCHIVE_SAVE',
  'ARTICLE_ARCHIVE_LOAD',
  'ARTICLE_ARCHIVE_COMMIT_RESTORE',
  'ARTICLE_RESTORE_REGISTER_COMMIT',
  'ARTICLE_WORKSPACE_ENSURE',
  'LITERATURE_NOTE_COMMIT_DELTA',
  'RUNTIME_TASK_CONFIRM_SAVE',
  'ARTICLE_WORKSPACE_SAVE_ASSET',
  'ARTICLE_WORKSPACE_FIGURE_SOURCE_WRITE_STATUS',
  'ARTICLE_WORKSPACE_FIGURE_SOURCE_WRITE_FENCE',
  'ARTICLE_WORKSPACE_CONFIRM_STAGED_ASSET',
  'ARTICLE_WORKSPACE_FIGURE_SAVE_STATUS',
  'ARTICLE_WORKSPACE_FINALIZE_STAGED_ASSET',
  'ARTICLE_WORKSPACE_ABORT_STAGED_ASSET',
  'ARTICLE_WORKSPACE_COMPENSATE_STAGED_ASSET',
  'ARTICLE_WORKSPACE_MIRROR_ALL',
  'ARTICLE_WORKSPACE_SAVE_BINARY_ASSET',
  'ARTICLE_WORKSPACE_GET_BINARY_ASSET',
  'ARTICLE_WORKSPACE_SAVE_SUPPLEMENTAL_DRAFT',
  'ARTICLE_WORKSPACE_GET_ASSET',
  'ARTICLE_WORKSPACE_LIST_ASSETS',
  'ARTICLE_WORKSPACE_GET_TURN',
  'ARTICLE_WORKSPACE_CONFIRM_TURN',
  'ARTICLE_WORKSPACE_SAVE_TURN',
  'ARTICLE_WORKSPACE_UPDATE_TURN',
  'ARTICLE_WORKSPACE_DELETE_TURN',
  'ARTICLE_WORKSPACE_PROBE',
  'ARTICLE_WORKSPACE_SCAN_RESTORE',
  'ARTICLE_WORKSPACE_COMMIT_RESTORE',
  'ARTICLE_WORKSPACE_COMMIT_PREPARED_RESTORE',
  'ARTICLE_WORKSPACE_LIST',
  'ARTICLE_WORKSPACE_DETAIL',
  'ARTICLE_WORKSPACE_STATS',
  'ARTICLE_WORKSPACE_EXPORT',
  'ARTICLE_WORKSPACE_BEGIN_DELETE',
  'ARTICLE_WORKSPACE_FINALIZE_DELETE',
  'ARTICLE_WORKSPACE_REBUILD_INDEX',
  'MIGRATION_EXPORT',
  'MIGRATION_IMPORT',
  'LLM_ANALYZE_DOCUMENT',
  'LLM_ANALYZE_FIGURES',
  'LLM_ANALYZE_FIGURE_PANEL',
  'LLM_CONTROL_OPERATION',
  'LLM_ADVANCE_FIGURE_WORKSPACE_LIFECYCLE',
  'LLM_ASK_FIGURE_PANEL',
  'LLM_ASK_ARTICLE',
  'LLM_ASK_SELECTION',
  'LLM_ANALYZE_CROSS_FIGURE_LOGIC',
  'LLM_ANALYZE_RESEARCH_LOGIC',
  'LLM_ANALYZE_PAPER_INNOVATION',
  'LLM_ANALYZE_PAPER_LIMITATIONS',
  'LLM_AUTOFILL_LITERATURE_NOTE',
  'LLM_SELECT_LITERATURE_NOTE_TEMPLATE',
  'LLM_LITERATURE_NOTE_CHECKPOINT_GET',
  'LLM_ANALYZE_REVIEW_OUTLINE',
  'LLM_TRANSLATE_ABBREVIATIONS',
  'LLM_RECORD_FEEDBACK',
  'LLM_CORPUS_STATUS',
  'LLM_TOKEN_USAGE_LIST',
  'LLM_TOKEN_USAGE_CLEAR',
  'LLM_EXPORT_CORPUS',
  'LLM_DISTILL_RULES',
  'PORTABLE_CONFIG_PROBE',
  'PORTABLE_CONFIG_CREATE',
  'PORTABLE_CONFIG_UNLOCK',
  'PORTABLE_CONFIG_ROTATE_PASSPHRASE',
  'PORTABLE_CONFIG_FORGET_KEY',
  'PORTABLE_CONFIG_CLEAR_MODEL_KEYS',
  'PORTABLE_CONFIG_BACKUP_NOW',
  'PORTABLE_CONFIG_STATUS',
  'USER_DATA_SYNC_STATUS',
  'USER_DATA_SYNC_NOW',
  'USER_DATA_REBUILD_INDEX',
  'USER_DATA_EXPORT_BUNDLE'
]);

const TOKEN_USAGE_FEATURES = new Map([
  ['LLM_ASK_SELECTION', 'default'],
  ['LLM_TRANSLATE_ABBREVIATIONS', 'default'],
  ['LLM_ANALYZE_FIGURES', 'default'],
  ['LLM_ANALYZE_FIGURE_PANEL', 'default'],
  ['LLM_ASK_FIGURE_PANEL', 'default'],
  ['LLM_ANALYZE_CROSS_FIGURE_LOGIC', 'default'],
  ['LLM_ANALYZE_RESEARCH_LOGIC', 'default'],
  ['LLM_ANALYZE_PAPER_INNOVATION', 'default'],
  ['LLM_ANALYZE_PAPER_LIMITATIONS', 'default'],
  ['LLM_SELECT_LITERATURE_NOTE_TEMPLATE', 'default'],
  ['LLM_AUTOFILL_LITERATURE_NOTE', 'default']
]);

const FIGURE_PUBLIC_PROGRESS_MESSAGE_TYPES = new Set([
  'LLM_ANALYZE_FIGURES',
  'LLM_ANALYZE_FIGURE_PANEL',
  'LLM_ASK_FIGURE_PANEL',
  'LLM_ANALYZE_CROSS_FIGURE_LOGIC'
]);

function sanitizeOriginTabLlmProgress(value, depth = 0, seen = new WeakSet()) {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') return value.slice(0, 32768);
  if (!value || typeof value !== 'object' || depth >= 8 || seen.has(value)) return null;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.slice(0, 200).map(item =>
      sanitizeOriginTabLlmProgress(item, depth + 1, seen));
  }
  const safe = {};
  for (const [key, item] of Object.entries(value).slice(0, 120)) {
    if (/^(?:api[_-]?key|authorization|password|secret|access[_-]?token|refresh[_-]?token)$/iu
      .test(key)) continue;
    safe[String(key).slice(0, 120)] = sanitizeOriginTabLlmProgress(
      item, depth + 1, seen
    );
  }
  return safe;
}

// This is a bounded decision receipt, not consent. Current source/frame and
// operation checks still run in content and in the router's decision handler.
function sanitizeFigureVisionProgressDecision(source = {}) {
  const own = (object, key) => {
    try {
      const descriptor = Object.getOwnPropertyDescriptor(object, key);
      return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
    } catch (_) { return undefined; }
  };
  const decision = own(source, 'visionConfirmation');
  if (own(source, 'phase') !== 'figure_vision_confirmation' || !decision ||
      typeof decision !== 'object' || Array.isArray(decision)) return null;
  const text = (key, limit, optional = false) => {
    const value = own(decision, key);
    return typeof value === 'string' && (optional || value.length > 0) &&
      value.length <= limit && !/[\u0000-\u001f\u007f]/u.test(value) ? value : null;
  };
  const id = text('id', 36), operationId = text('operationId', 100),
    figureId = text('figureId', 80), figureLabel = text('figureLabel', 120),
    documentId = text('documentId', 256), reason = text('reason', 80),
    taskId = text('taskId', 40), analysisDepth = text('analysisDepth', 16),
    sourceSignature = text('sourceSignature', 128), panelId = text('panelId', 16, true),
    tabId = own(decision, 'tabId'), workspaceLifecycle = own(decision, 'workspaceLifecycle'),
    pdfContinuationRequired = own(decision, 'pdfContinuationRequired');
  if (!/^[a-f0-9-]{36}$/u.test(id || '') || !operationId || !figureId || !figureLabel || !documentId ||
      operationId !== own(source, 'operationId') || figureId !== own(source, 'figureId') ||
      !Number.isSafeInteger(tabId) || tabId < 0 || !Number.isSafeInteger(workspaceLifecycle) ||
      workspaceLifecycle < 0 || workspaceLifecycle !== own(source, 'workspaceLifecycle') ||
      !['image_unavailable', 'profile_text_fallback', 'runtime_vision_unsupported',
        'provider_rejected_pixels', 'invalid_visual_response', 'visual_context_capacity',
        'visual_output_budget_rejected', 'visual_output_truncated'].includes(reason) ||
      !['figure_walkthrough', 'figure_panel_interpretation', 'figure_panel_followup'].includes(taskId) ||
      !['standard', 'deep'].includes(analysisDepth) ||
      !/^(?:[a-f0-9]{8,64}|sha256:[a-f0-9]{64})$/u.test(sourceSignature || '') || panelId === null ||
      typeof pdfContinuationRequired !== 'boolean') return null;
  return { id, operationId, figureId, figureLabel, documentId, reason, taskId,
    analysisDepth, sourceSignature, panelId, tabId, workspaceLifecycle, pdfContinuationRequired };
}

function sanitizeFigurePublicLlmProgress(value = {}) {
  const source = value && typeof value === 'object' ? value : {};
  const text = (key, limit = 120) => String(source[key] || '').slice(0, limit);
  // Progress events are patches: an omitted count must not erase a checkpoint.
  // An explicit zero still clears the field when a new stage reports one.
  const count = key => Object.hasOwn(source, key) ? {
    [key]: Math.max(0, Math.min(10000, Math.floor(Number(source[key]) || 0)))
  } : {};
  const panels = key => [...new Set((Array.isArray(source[key]) ? source[key] : [])
    .map(item => String(item || '').normalize('NFKC').trim().toUpperCase())
    .filter(item => /^[A-Z0-9][A-Z0-9.+-]{0,7}$/.test(item)))]
    .slice(0, 30);
  const providerAttemptLimit = Math.max(0, Math.min(
    96, Math.floor(Number(source.providerAttemptLimit) || 0)
  ));
  const providerAttempt = Math.max(0, Math.min(
    providerAttemptLimit || 96,
    Math.floor(Number(source.providerAttempt) || 0)
  ));
  const safe = {
    phase: text('phase', 64), taskType: text('taskType', 40),
    ...(source.phase === 'figure_stage_diagnostic' && source.figureStageDiagnostic &&
        typeof SciLLM.createFigurePanelStageDiagnostic === 'function'
      ? { figureStageDiagnostic: SciLLM.createFigurePanelStageDiagnostic(source.figureStageDiagnostic) } : {}),
    figureId: text('figureId', 80), figureLabel: text('figureLabel', 120),
    operationId: text('operationId', 100), providerId: text('providerId', 40),
    model: text('model', 160), capabilityMode: text('capabilityMode', 40),
    basis: text('basis', 40), errorCode: text('errorCode', 80),
    expectedPanels: panels('expectedPanels'), missingPanels: panels('missingPanels'),
    unresolvedPanels: panels('unresolvedPanels'), unexpectedPanels: panels('unexpectedPanels'),
    recoveredPanels: panels('recoveredPanels'),
    ...count('expectedPanelCount'),
    ...count('recognizedPanelCount'),
    ...count('batchRecognizedPanelCount'),
    ...count('savedPanelCount'),
    ...count('validatedPanelCount'),
    ...count('completedPanelBatches'),
    ...count('totalPanelBatches'),
    ...count('completedFigures'), ...count('totalFigures'),
    ...count('ignoredUnexpectedPanelCount'),
    ...count('recoveredPanelCount'),
    ...count('unresolvedPanelCount'),
    ...count('recoveryBatchIndex'),
    ...count('recoveryBatchCount'),
    ...count('panelBatchIndex'),
    startedAt: Math.max(0, Math.floor(Number(source.startedAt) || 0)),
    waitMs: Math.max(0, Math.min(300000, Math.floor(Number(source.waitMs) || 0))),
    ...count('attempt'), providerAttempt, providerAttemptLimit,
    cacheHit: source.cacheHit === true,
    visionFallback: source.visionFallback === true,
    unlabeledFigure: source.unlabeledFigure === true
  };
  const visionDecision = sanitizeFigureVisionProgressDecision(source);
  if (visionDecision) safe.visionConfirmation = visionDecision;
  const inputMode = text('inputMode', 40);
  if (['caption_context', 'figure_image', 'panel_crop'].includes(inputMode)) {
    safe.inputMode = inputMode;
  }
  const checkpointStatus = text('checkpointStatus', 40);
  if (['pending_save', 'saved', 'not_requested', 'save_failed'].includes(checkpointStatus)) {
    safe.checkpointStatus = checkpointStatus;
  }
  const route = source.route && typeof source.route === 'object' ? source.route : null;
  if (route) safe.route = {
    taskType: String(route.taskType || '').slice(0, 40),
    effectiveProfileId: String(route.effectiveProfileId || '').slice(0, 80),
    effectiveProfileName: String(route.effectiveProfileName || '').slice(0, 120),
    providerId: String(route.providerId || '').slice(0, 40),
    model: String(route.model || '').slice(0, 160),
    capabilityMode: String(route.capabilityMode || '').slice(0, 40),
    fallbackReason: String(route.fallbackReason || '').slice(0, 80)
  };
  return safe;
}

function sanitizeCrossFigurePublicLlmProgress(value = {}) {
  const source = value && typeof value === 'object' ? value : {};
  const safe = sanitizeFigurePublicLlmProgress(source);
  const boundedInteger = (key, maximum) => Math.max(0, Math.min(
    maximum, Math.floor(Number(source[key]) || 0)
  ));
  safe.operationEpoch = boundedInteger('operationEpoch', 1000000);
  safe.completedPanels = boundedInteger('completedPanels', 4096);
  safe.totalPanels = boundedInteger('totalPanels', 4096);
  safe.elapsedMs = boundedInteger('elapsedMs', 3600000);
  const status = String(source.status || '').slice(0, 24);
  if (['working', 'retrying'].includes(status)) safe.status = status;
  return safe;
}

function sanitizePublicLlmProgress(message = {}, value) {
  if (arguments.length < 2) {
    return sanitizeFigurePublicLlmProgress(message);
  }
  if (String(message?.type || '') === 'LLM_ANALYZE_CROSS_FIGURE_LOGIC') {
    return sanitizeCrossFigurePublicLlmProgress(value);
  }
  if (FIGURE_PUBLIC_PROGRESS_MESSAGE_TYPES.has(String(message?.type || ''))) {
    return sanitizeFigurePublicLlmProgress(value);
  }
  return sanitizeOriginTabLlmProgress(value) || {};
}

function sanitizeNativeLlmProgress(message = {}, value = {}) {
  if (String(message?.type || '') === 'LLM_ANALYZE_CROSS_FIGURE_LOGIC') {
    return sanitizeCrossFigurePublicLlmProgress(value);
  }
  const safe = sanitizeFigurePublicLlmProgress(value);
  // Decision receipts belong only to the originating content/UI bridge.
  delete safe.visionConfirmation;
  return safe;
}

function trustedOriginProgressTarget(sender, expectedRuntimeId) {
  try {
    const ownDataValue = (object, key) => {
      if (!object || (typeof object !== 'object' && typeof object !== 'function')) {
        return undefined;
      }
      const descriptor = Object.getOwnPropertyDescriptor(object, key);
      return descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')
        ? descriptor.value : undefined;
    };
    if (typeof expectedRuntimeId !== 'string' || !expectedRuntimeId ||
        ownDataValue(sender, 'id') !== expectedRuntimeId) return null;
    const tab = ownDataValue(sender, 'tab');
    const tabId = ownDataValue(tab, 'id');
    const frameId = ownDataValue(sender, 'frameId');
    const rawDocumentId = ownDataValue(sender, 'documentId');
    if (!Number.isSafeInteger(tabId) || tabId < 0 ||
        !Number.isSafeInteger(frameId) || frameId < 0 ||
        typeof rawDocumentId !== 'string' || !rawDocumentId.length ||
        rawDocumentId.length > 256) return null;
    const documentId = rawDocumentId.normalize('NFKC').trim();
    if (!documentId || documentId.length > 256) return null;
    return { tabId, frameId, documentId };
  } catch (_) {
    return null;
  }
}

function createRoutedLlmProgressTransport(
  message, sender, reverseState = {}, dependencies = {}
) {
  const recordUsage = typeof dependencies.recordTokenUsageProgress === 'function'
    ? dependencies.recordTokenUsageProgress : recordTokenUsageProgress;
  const sendTabProgress = typeof dependencies.sendTabProgress === 'function'
    ? dependencies.sendTabProgress
    : (tabId, payload, options) => chrome.tabs.sendMessage(tabId, payload, options);
  const publishReverse = typeof dependencies.publishCodexReverseEvent === 'function'
    ? dependencies.publishCodexReverseEvent : publishCodexReverseEvent;
  let expectedRuntimeId = typeof dependencies.expectedRuntimeId === 'string'
    ? dependencies.expectedRuntimeId : '';
  if (!expectedRuntimeId) {
    try {
      expectedRuntimeId = String(chrome.runtime.id || '');
    } catch (_) {
      expectedRuntimeId = '';
    }
  }
  const deliveryTarget = trustedOriginProgressTarget(sender, expectedRuntimeId);
  return progress => {
    const originProgress = sanitizePublicLlmProgress(message, progress);
    const nativeProgress = sanitizeNativeLlmProgress(message, progress);
    return Promise.allSettled([
      Promise.resolve().then(() => recordUsage(
        message, sender, progress, reverseState
      )),
      deliveryTarget
        ? Promise.resolve().then(() => sendTabProgress(deliveryTarget.tabId, {
          action: 'llmAnalysisProgress',
          progress: {
            ...originProgress,
            workspaceLifecycle: Number.isInteger(message.workspaceLifecycle)
              ? message.workspaceLifecycle : undefined
          }
        }, {
          frameId: deliveryTarget.frameId,
          documentId: deliveryTarget.documentId
        }))
        : Promise.resolve(),
      Promise.resolve().then(() => publishReverse(
        'progress', message, sender, nativeProgress, reverseState
      ))
    ]).then(outcomes => progress?.phase === 'figure_vision_confirmation'
      ? { delivered: Boolean(deliveryTarget) && outcomes[1].status === 'fulfilled' &&
          outcomes[1].value?.success !== false && outcomes[1].value?.ignored !== true }
      : outcomes);
  };
}

function sanitizeCodexReverseResult(message = {}, response = {}) {
  const data = response?.data && typeof response.data === 'object' ? response.data : {};
  const results = Array.isArray(data.figureResults) ? data.figureResults : [];
  return {
    success: response?.success === true,
    messageType: String(message?.type || '').slice(0, 80),
    operationId: String(data.operationId || message?.operationId || '').slice(0, 100),
    analysisDepth: String(data.analysisDepth || message?.analysisDepth || '').slice(0, 20),
    totalFigures: Math.max(0, Math.min(50, Math.floor(Number(data.totalFigures) || 0))),
    cacheHits: Math.max(0, Math.min(50, Math.floor(Number(data.cacheHits) || 0))),
    visionFallbacks: Math.max(0, Math.min(50, Math.floor(Number(data.visionFallbacks) || 0))),
    figures: results.slice(0, 50).map(item => ({
      figureId: String(item?.figureId || '').slice(0, 80),
      analysisDepth: String(item?.analysisDepth || '').slice(0, 20),
      inputMode: item?.visionFallback === true || item?.basis === 'caption_context'
        ? 'caption_context' : 'figure_image',
      validatedPanelCount: Math.max(0, Math.min(30,
        Array.isArray(item?.panels) ? item.panels.length : 0)),
      unresolvedPanels: (Array.isArray(item?.unresolvedPanels)
        ? item.unresolvedPanels : []).slice(0, 30).map(value => String(value).slice(0, 8))
    }))
  };
}
const LLM_TASK_ID_SET = new Set(SciLLM.LLM_TASK_IDS);

function allowedTokenUsageTaskIds(message) {
  if (message?.type === 'RADAR_TRANSLATION') return allowedTokenUsageTaskIds(message.request || {});
  if (message?.type === 'RADAR_AI_QUERY') return ['literature_radar_query'];
  if (message?.type === 'RADAR_AI_SCORE' || message?.type === 'LLM_SEMANTIC_FIND') return ['semantic_find'];
  const messageType = String(message?.type || '');
  let branches;
  if (messageType === 'LLM_ANALYZE_DOCUMENT') {
    branches = ['primary', 'evidence_ledger'];
  } else if (messageType === 'LLM_ANALYZE_REVIEW_OUTLINE') {
    branches = [message.paragraphOnly === true ? 'paragraph' : 'outline'];
  } else if (messageType === 'LLM_ASK_ARTICLE') {
    branches = [message.selectionEvidence ? 'selection' : 'article'];
  } else if (messageType === 'LLM_TRANSLATE_TEXT') {
    branches = ['full_text_translation', 'navigation_title_translation'].includes(message.taskId)
      ? [message.taskId] : [];
  } else {
    const branch = TOKEN_USAGE_FEATURES.get(messageType);
    branches = branch ? [branch] : [];
  }
  try {
    return branches.map(branch => SciLLM.resolveLlmTaskId(messageType, branch));
  } catch (_) {
    return [];
  }
}

function resolveTokenUsageFeature(message, progress) {
  const allowedTaskIds = allowedTokenUsageTaskIds(message);
  const reportedTaskId = LLM_TASK_ID_SET.has(progress?.featureId)
    ? progress.featureId : '';
  const taskId = allowedTaskIds.includes(reportedTaskId)
    ? reportedTaskId : (allowedTaskIds[0] || '');
  if (!LLM_TASK_ID_SET.has(taskId)) return null;
  try {
    const definition = SciLLM.getLlmTaskDefinition(taskId);
    return [definition.id, definition.labelZh];
  } catch (_) {
    return null;
  }
}

function recordTokenUsageProgress(message, sender, progress, reverseState) {
  if (progress?.phase !== 'provider_telemetry') return null;
  const feature = resolveTokenUsageFeature(message, progress);
  if (!feature) return null;
  if (!Array.isArray(reverseState.tokenUsageEvents)) reverseState.tokenUsageEvents = [];
  reverseState.tokenUsageEvents.push({
    providerId: String(progress.providerId || progress.route?.providerId || '').slice(0, 60),
    model: String(progress.model || progress.route?.model || '').slice(0, 160),
    elapsedMs: Math.max(0, Number(progress.elapsedMs) || 0),
    usageProvided: progress.usageProvided,
    inputTokensProvided: progress.inputTokensProvided,
    outputTokensProvided: progress.outputTokensProvided,
    inputTokens: Math.max(0, Number(progress.inputTokens) || 0),
    outputTokens: Math.max(0, Number(progress.outputTokens) || 0),
    reasoningTokens: Math.max(0, Number(progress.reasoningTokens) || 0),
    cacheHitTokens: Math.max(0, Number(progress.cacheHitTokens) || 0),
    cacheMissTokens: Math.max(0, Number(progress.cacheMissTokens) || 0),
    estimated: progress.estimated === true
  });
  const document = message?.document || {};
  const promise = tokenUsageStore.record({
    canonicalUrl: reverseState.translationBinding?.pageUrl || document.canonicalUrl || document.url ||
      message.documentUrl || sender?.tab?.url,
    documentKey: reverseState.translationBinding?.documentId || document.documentId || '',
    title: document.title || sender?.tab?.title || '',
    featureId: feature[0],
    featureLabel: feature[1],
    providerId: progress.providerId || progress.route?.providerId,
    model: progress.model || progress.route?.model,
    inputTokens: progress.inputTokens,
    outputTokens: progress.outputTokens,
    reasoningTokens: progress.reasoningTokens,
    cacheHitTokens: progress.cacheHitTokens,
    cacheMissTokens: progress.cacheMissTokens,
    estimated: progress.estimated === true
  }).catch(error => {
    console.warn('Brevess: unable to record token usage', error);
    return null;
  });
  if (!Array.isArray(reverseState.tokenUsageWrites)) reverseState.tokenUsageWrites = [];
  reverseState.tokenUsageWrites.push(promise);
  return promise;
}

function aggregateNotificationTokenUsage(events = []) {
  const rows = Array.isArray(events) ? events : [];
  const usage = rows.reduce((total, item) => ({
    requests: total.requests + 1,
    inputTokens: total.inputTokens + Math.max(0, Number(item?.inputTokens) || 0),
    outputTokens: total.outputTokens + Math.max(0, Number(item?.outputTokens) || 0),
    reasoningTokens: total.reasoningTokens +
      Math.max(0, Number(item?.reasoningTokens) || 0),
    cacheHitTokens: total.cacheHitTokens +
      Math.max(0, Number(item?.cacheHitTokens) || 0),
    cacheMissTokens: total.cacheMissTokens +
      Math.max(0, Number(item?.cacheMissTokens) || 0),
    estimated: total.estimated || item?.estimated === true
  }), {
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cacheHitTokens: 0,
    cacheMissTokens: 0,
    estimated: false
  });
  usage.totalTokens = usage.inputTokens + usage.outputTokens;
  return usage.requests > 0 ? usage : null;
}

async function coordinateOpenArticleWorkspaceTabs(action, workspaceId, workspaceGeneration = 1, deleteModules, context = {}) {
  const normalizedWorkspaceId = String(workspaceId || '');
  if (!normalizedWorkspaceId) return { checked: 0, matched: 0, failed: 0 };
  const preparing = action === 'prepareExternalArticleWorkspaceDeletion';
  const resuming = action === 'resumeExternalArticleWorkspaceDeletion';
  const committed = action === 'finalizeExternalArticleWorkspaceDeletion' || context.committed === true;
  const owner = context.workspace || await articleWorkspaceStore.getWorkspace(normalizedWorkspaceId) ||
    {workspaceId: normalizedWorkspaceId};
  const base = chrome.runtime.getURL('');
  const previous = context.coordinatedTabs || [];
  if (preparing) context.preparationRecipients = [];
  const candidates = (await BrevessWorkspaceStorage.queryWorkspaceTabs(chrome)).filter(tab => Number.isInteger(tab.id) &&
    (!resuming || !context.preparationRecipients || context.preparationRecipients.includes(tab.id)) &&
    (tab.id === context.tabId || previous.includes(tab.id) ||
      (!tab.discarded && BrevessWorkspaceStorage.isOpenWorkspaceTab(tab, owner, SciLLM, base))));
  const deadline = Date.now() + 2500;
  const responses = await Promise.all(candidates.map(async tab => {
    const required = !resuming && (tab.id === context.tabId || previous.includes(tab.id));
    const loading = preparing && (tab.status === 'loading' || Boolean(tab.pendingUrl));
    const missing = {matched:false, error:loading ? 'WORKSPACE_OPEN_TAB_LOADING' :
      required ? 'WORKSPACE_OPEN_TAB_MISSING' : ''};
    if (tab.discarded) return missing;
    let timer;
    try {
      const response = await Promise.race([
        (async () => {
          // Older readers invalidate tasks immediately on a whole-paper
          // prepare. Check the existing receiver before sending a mutation.
          const receiver = !resuming && await chrome.tabs.sendMessage(tab.id,
            {action:'getContentScriptRevision'}, {frameId:0});
          if (!resuming && !receiver) return null;
          if (receiver && receiver.contentRevision !== SciLLM.CONTENT_SCRIPT_REVISION) {
            return {success:false, error:'WORKSPACE_OPEN_TAB_STALE'};
          }
          if (Date.now() >= deadline) return {coordinationTimedOut:true};
          if (preparing) context.preparationRecipients.push(tab.id);
          return chrome.tabs.sendMessage(tab.id, {
            action,
            ...(deleteModules ? {deleteModules} : {}),
            ...(context.removeOfflineCopy ? {removeOfflineCopy:true} : {}),
            ...(preparing ? {coordinationDeadline: deadline} : {}),
            ...(receiver ? {expectedDocumentIdentity:receiver.documentIdentity,
              expectedNavigationIdentity:receiver.navigationIdentity} : {}),
            committed, coordinationId: context.coordinationId || '',
            workspaceId: normalizedWorkspaceId,
            workspaceGeneration: Math.max(1, Number(workspaceGeneration) || 1)
          }, {frameId: 0});
        })(),
        new Promise(resolve => {
          timer = setTimeout(() => resolve({ coordinationTimedOut: true }), 2500);
        })
      ]);
      if (response?.coordinationTimedOut) return {matched:false, error:'WORKSPACE_OPEN_TAB_TIMEOUT'};
      if (!response || response.matched === false) return missing;
      if (response.matched !== true && response.success !== false) return missing;
      return {tabId: tab.id, matched: response.matched === true,
        error: response.success === true ? '' : response.error || 'WORKSPACE_OPEN_TAB_BUSY'};
    } catch (error) {
      // An untouched page has no content listener. A closed message port
      // after delivery, however, cannot prove that the page was idle.
      if (/receiving end does not exist|no tab with id/i.test(error?.message)) return missing;
      return {matched:false, error:'WORKSPACE_OPEN_TAB_TIMEOUT'};
    } finally {
      clearTimeout(timer);
    }
  }));
  if (!resuming && Number.isInteger(context.tabId) && !candidates.some(tab => tab.id === context.tabId)) {
    responses.push({matched:false, error:'WORKSPACE_OPEN_TAB_MISSING'});
  }
  const matched = responses.filter(item => item.matched);
  if (preparing) context.coordinatedTabs = matched.map(item => item.tabId);
  const errors = responses.filter(item => item.error).map(item => item.error);
  const error = ['WORKSPACE_OPEN_TAB_DRAFT', 'WORKSPACE_OPEN_TAB_TASK', 'WORKSPACE_OPEN_TAB_SAVING',
    'WORKSPACE_DELETION_CONFLICT', 'WORKSPACE_OPEN_TAB_STALE', 'WORKSPACE_OPEN_TAB_LOADING',
    'WORKSPACE_OPEN_TAB_TIMEOUT', 'WORKSPACE_OPEN_TAB_MISSING']
    .find(code => errors.includes(code)) || (errors.length ? 'WORKSPACE_OPEN_TAB_BUSY' : '');
  return {
    checked: candidates.length,
    matched: matched.length,
    failed: errors.length,
    ...(error ? {error} : {})
  };
}

function validateOriginFigureCheckpointBinding(
  message, sender, checkpoint, runtimeId
) {
  if (message?.type !== 'LLM_ANALYZE_FIGURES' || sender?.id !== runtimeId ||
      !sender?.tab || !Number.isInteger(Number(sender.tab.id)) ||
      !Number.isSafeInteger(Number(sender.frameId)) || Number(sender.frameId) < 0 ||
      !String(sender.documentId || '')) {
    const error = new Error('FIGURE_CHECKPOINT_TRANSPORT_UNAVAILABLE');
    error.code = 'FIGURE_CHECKPOINT_TRANSPORT_UNAVAILABLE';
    throw error;
  }
  const senderTabId = Number(sender.tab.id);
  const operationId = String(message?.operationId || '');
  const workspaceLifecycle = Number(message?.workspaceLifecycle);
  const figureId = String(checkpoint?.figureId || '');
  const checkpointEnvelope = checkpoint?.checkpointEnvelope;
  const requestedFigures = Array.isArray(message?.figures) ? message.figures : [];
  if (!operationId || String(checkpoint?.operationId || '') !== operationId ||
      !Number.isInteger(workspaceLifecycle) || workspaceLifecycle < 0 ||
      (Number.isInteger(checkpoint?.workspaceLifecycle) &&
        checkpoint.workspaceLifecycle !== workspaceLifecycle) ||
      !figureId || !requestedFigures.some(figure => String(figure?.figureId || '') === figureId) ||
      checkpointEnvelope?.version !== 'figure-checkpoint-envelope-v1' ||
      !checkpointEnvelope.figureResult ||
      typeof checkpointEnvelope.figureResult !== 'object' ||
      String(checkpointEnvelope.figureId || '') !== figureId ||
      !checkpoint?.figureResult || typeof checkpoint.figureResult !== 'object') {
    const error = new Error('FIGURE_CHECKPOINT_BINDING_INVALID');
    error.code = 'FIGURE_CHECKPOINT_BINDING_INVALID';
    throw error;
  }
  return {
    senderTabId,
    senderFrameId: Number.isInteger(Number(sender.frameId))
      ? Number(sender.frameId) : 0,
    senderDocumentId: String(sender.documentId || ''),
    operationId, workspaceLifecycle, figureId
  };
}

async function persistOriginFigureCheckpoint(message, sender, checkpoint) {
  const binding = validateOriginFigureCheckpointBinding(
    message, sender, checkpoint, chrome.runtime.id
  );
  const {
    senderTabId, senderFrameId, senderDocumentId,
    operationId, workspaceLifecycle, figureId
  } = binding;
  const payload = {
    action: 'llmFigureCheckpoint',
    checkpoint: {
      figureId,
      operationId,
      workspaceLifecycle,
      analysisDepth: checkpoint.analysisDepth === 'standard' ? 'standard' : 'deep',
      inputMode: String(checkpoint.inputMode || ''),
      missingPanels: Array.isArray(checkpoint.missingPanels)
        ? checkpoint.missingPanels.slice(0, 30) : [],
      unresolvedPanels: Array.isArray(checkpoint.unresolvedPanels)
        ? checkpoint.unresolvedPanels.slice(0, 30) : [],
      validatedPanelCount: Math.max(0, Math.min(30,
        Math.floor(Number(checkpoint.validatedPanelCount) || 0))),
      checkpointEnvelope: checkpoint.checkpointEnvelope
    }
  };
  const target = { frameId: senderFrameId, documentId: senderDocumentId };
  // A dropped reply does not imply the write failed. Redeliver only the same
  // signed checkpoint to the same live document. Never repeat the provider call.
  const deliver = () => chrome.tabs.sendMessage(senderTabId, payload, target);
  let response;
  try {
    response = await deliver();
  } catch (error) {
    if (!/message (?:port|channel) closed|receiving end does not exist|could not establish connection|frame .* removed/iu.test(String(error?.message))) throw error;
  }
  if (response == null) {
    try { response = await deliver(); }
    catch (cause) {
      throw Object.assign(new Error('Figure checkpoint acknowledgement unavailable'), {
        code: 'FIGURE_CHECKPOINT_TRANSPORT_UNAVAILABLE', cause
      });
    }
  }
  if (response?.success !== true) {
    const error = new Error('Origin tab rejected the Figure checkpoint');
    error.code = String(response?.code || 'FIGURE_CHECKPOINT_PERSIST_FAILED');
    error.causeCode = response?.causeCode;
    throw error;
  }
  return {
    success: true,
    savedPanelCount: Math.max(0, Math.min(30,
      Math.floor(Number(response.savedPanelCount) || 0)))
  };
}

function validateOriginWorkspaceCommitGuardBinding(
  message, sender, binding, runtimeId
) {
  const commitGuardId = String(message?.commitGuardId || '');
  const allowedType = new Set([
    'ARTICLE_WORKSPACE_SAVE_ASSET',
    'ARTICLE_WORKSPACE_CONFIRM_STAGED_ASSET',
    'ARTICLE_WORKSPACE_FIGURE_SAVE_STATUS',
    'ARTICLE_WORKSPACE_FINALIZE_STAGED_ASSET',
    'ARTICLE_WORKSPACE_ABORT_STAGED_ASSET',
    'ARTICLE_WORKSPACE_COMPENSATE_STAGED_ASSET'
  ]).has(message?.type);
  const stagingMatches = message?.type === 'ARTICLE_WORKSPACE_SAVE_ASSET' || (
    String(message.stagingPath || '') === String(binding?.stagingPath || '') &&
    /^internal\/figure-retry-staging\/figure-retry-guard-[a-z0-9-]{8,100}\.json$/iu
      .test(String(message.stagingPath || ''))
  );
  if (!allowedType || !stagingMatches ||
      message?.commitGuardKind !== 'figure_retry' || sender?.id !== runtimeId ||
      !sender?.tab || !Number.isInteger(Number(sender.tab.id)) ||
      !Number.isSafeInteger(Number(sender.frameId)) || Number(sender.frameId) < 0 ||
      !String(sender.documentId || '') ||
      !/^figure-retry-guard-[a-z0-9-]{8,100}$/iu.test(commitGuardId) ||
      commitGuardId !== String(binding?.commitGuardId || '') ||
      String(message.workspaceId || '') !== String(binding?.workspaceId || '') ||
      Number(message.workspaceGeneration) !== Number(binding?.workspaceGeneration) ||
      String(message.relativePath || '') !== String(binding?.relativePath || '') ||
      !Number.isInteger(Number(message.workspaceLifecycle))) {
    const error = new Error('FIGURE_COMMIT_GUARD_UNAVAILABLE');
    error.code = 'FIGURE_COMMIT_GUARD_UNAVAILABLE';
    throw error;
  }
  return {
    senderTabId: Number(sender.tab.id),
    senderFrameId: Number(sender.frameId),
    senderDocumentId: String(sender.documentId),
    commitGuardId,
    workspaceLifecycle: Number(message.workspaceLifecycle),
    workspaceId: String(binding.workspaceId),
    workspaceGeneration: Number(binding.workspaceGeneration),
    relativePath: String(binding.relativePath),
    stagingPath: String(binding.stagingPath || '')
  };
}

async function persistOriginWorkspaceCommitGuard(message, sender, binding) {
  const validated = validateOriginWorkspaceCommitGuardBinding(
    message, sender, binding, chrome.runtime.id
  );
  const response = await chrome.tabs.sendMessage(validated.senderTabId, {
    action: 'llmFigureWorkspaceCommitGuard',
    commitGuardKind: 'figure_retry',
    commitGuardId: validated.commitGuardId,
    workspaceLifecycle: validated.workspaceLifecycle,
    workspaceId: validated.workspaceId,
    workspaceGeneration: validated.workspaceGeneration,
    relativePath: validated.relativePath,
    ...(validated.stagingPath ? { stagingPath: validated.stagingPath } : {})
  }, {
    frameId: validated.senderFrameId,
    ...(validated.senderDocumentId
      ? { documentId: validated.senderDocumentId } : {})
  });
  return response?.success === true
    ? { success: true }
    : {
      success: false,
      code: response?.code === 'FIGURE_PANEL_RETRY_SCOPE_STALE'
        ? response.code : 'FIGURE_COMMIT_GUARD_UNAVAILABLE'
    };
}

async function translationContextDigest(value) {
  const canonical = item => {
    if (item === null || ['string', 'boolean', 'number'].includes(typeof item)) return item;
    if (Array.isArray(item)) return item.map(canonical);
    if (!item || typeof item !== 'object') throw new Error('TRANSLATION_CONTEXT_STALE');
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, canonical(item[key])]));
  };
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(canonical(value))));
  return 'sha256:' + [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function verifyLiveTranslationContext(message, sender, assertCurrent, chromeApi = chrome) {
  const stale = () => Object.assign(new Error('TRANSLATION_CONTEXT_STALE'), { code: 'TRANSLATION_CONTEXT_STALE' });
  const taskId = message?.taskId || 'full_text_translation';
  if (!['full_text_translation', 'navigation_title_translation'].includes(taskId) ||
      sender?.id !== chromeApi.runtime.id || !Number.isSafeInteger(sender?.tab?.id) || sender.tab.id < 0 ||
      !Number.isSafeInteger(sender?.frameId) || sender.frameId < 0 ||
      typeof sender?.documentId !== 'string' || !sender.documentId || typeof assertCurrent !== 'function') throw stale();
  const abstract = message.documentBinding?.kind === 'evidence-abstract';
  if (abstract) {
    if (taskId !== 'full_text_translation' ||
        message.documentBinding.pageUrl !== chromeApi.runtime.getURL('workbench/index.html') ||
        !message.documentBinding.pageId || (message.sourceText !== undefined && message.sourceKey !== 'evidence-abstract')) throw stale();
    assertCurrent = () => getRuntimeWorkbenchBridge().authorize(sender);
  }
  await assertCurrent();
  let timer, response;
  try {
    // Extension pages cannot receive tabs.sendMessage. Only challenge the
    // live job with its random identifier and offsets. Never broadcast prose.
    response = await Promise.race([
      abstract ? chromeApi.runtime.sendMessage({
        action: 'validateEvidenceAbstract', pageId: message.documentBinding.pageId,
        ...(message.sourceText === undefined ? {} : {start:message.sourceStart, end:message.sourceEnd})
      }) : chromeApi.tabs.sendMessage(sender.tab.id, {
        action: taskId === 'navigation_title_translation' ? 'validateNavigationTranslationContext' : 'validateTranslationContext',
        request: { ...message, taskId }
      }, { frameId: sender.frameId, documentId: sender.documentId }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(stale()), 4000); })
    ]);
  } catch (_) { throw stale(); }
  finally { clearTimeout(timer); }
  await assertCurrent();
  const binding = response?.data?.documentBinding;
  if (response?.success !== true || !binding || !binding.documentIdentity || !binding.navigationIdentity ||
      !binding.pageUrl || !Number.isSafeInteger(binding.workspaceLifecycle) || binding.workspaceLifecycle < 0 ||
      (taskId === 'full_text_translation' && !binding.pageId) ||
      (taskId === 'navigation_title_translation' && (binding.kind !== 'navigation' || !binding.documentHash))) throw stale();
  const documentDigest = await translationContextDigest(binding);
  if (documentDigest !== await translationContextDigest(message.documentBinding)) throw stale();
  if (abstract && message.sourceText !== undefined &&
      response.data.sourceDigest !== await translationContextDigest(message.sourceText)) throw stale();
  const ownerDigest = await translationContextDigest([sender.id, sender.tab.id, sender.frameId, sender.documentId]);
  await assertCurrent();
  return { ownerDigest, documentDigest, documentBinding: binding };
}

async function assertFigureResumeUiOwnerCurrent(sender, previous = null, chromeApi = chrome, initialBinding = null) {
  const cancelled = () => {
    throw Object.assign(new Error('CANCELLED'), { code: 'CANCELLED', retryable: false });
  };
  const runtime = chromeApi.runtime;
  let expectedUrl, origin;
  try {
    const baseUrl = runtime.getURL('popup.html');
    if (!SciLLM.isPopupUiDocumentUrl(sender?.url, baseUrl)) cancelled();
    expectedUrl = sender.url;
    const page = new URL(expectedUrl);
    if (!/^(chrome|moz)-extension:$/.test(page.protocol) || page.host !== runtime.id ||
        page.pathname !== '/popup.html' || page.username || page.password) cancelled();
    origin = page.protocol + '//' + page.host;
  } catch (_) { cancelled(); }
  // Edge native side panels can omit all sender document/tab/frame identity.
  // That shape requires a caller pin captured while the original UI was live;
  // a first lookup alone could otherwise adopt a newly opened replacement UI.
  const discoverNativePanel = sender?.documentId === undefined;
  if (typeof runtime.id !== 'string' || !runtime.id.trim() || sender?.id !== runtime.id ||
      sender.url !== expectedUrl ||
      (discoverNativePanel
        ? sender.origin !== origin || sender.tab !== undefined || sender.frameId !== undefined || sender.windowId !== undefined
        : typeof sender.documentId !== 'string' || !sender.documentId.trim()) ||
      sender.origin !== undefined && sender.origin !== origin ||
      sender.documentLifecycle !== undefined && sender.documentLifecycle !== 'active' ||
      typeof runtime.getContexts !== 'function') cancelled();
  const fields = ['contextId', 'contextType', 'documentId', 'documentUrl', 'tabId', 'frameId', 'windowId', 'incognito'];
  const matches = (left, right) => fields.every(key => left[key] === right[key]);
  if (discoverNativePanel && !initialBinding || initialBinding != null &&
      (typeof initialBinding !== 'object' || Array.isArray(initialBinding))) cancelled();
  const initial = initialBinding == null ? null
    : Object.freeze(Object.fromEntries(fields.map(key => [key, initialBinding[key]])));
  if (initial && (typeof initial.contextId !== 'string' || !initial.contextId.trim() ||
      typeof initial.documentId !== 'string' || !initial.documentId.trim() ||
      initial.documentUrl !== expectedUrl || initial.frameId !== 0 ||
      !Number.isSafeInteger(initial.tabId) || initial.tabId < -1 ||
      !Number.isSafeInteger(initial.windowId) || initial.windowId < -1 ||
      typeof initial.incognito !== 'boolean' ||
      !['SIDE_PANEL', 'TAB'].includes(initial.contextType) ||
      discoverNativePanel && initial.contextType !== 'SIDE_PANEL')) cancelled();
  const readContext = async () => {
    let contexts;
    try { contexts = await runtime.getContexts(discoverNativePanel
      ? { documentUrls: [expectedUrl] } : { documentIds: [sender.documentId] }); }
    catch (_) { cancelled(); }
    if (!Array.isArray(contexts)) cancelled();
    // The browser's sender URL pins the document instance. Still reject
    // multiple contexts at that exact URL; never choose an arbitrary panel.
    const owners = contexts.filter(item => discoverNativePanel
      ? item?.documentUrl === expectedUrl : item?.documentId === sender.documentId);
    if (owners.length !== 1) cancelled();
    const owner = owners[0];
    if (discoverNativePanel && owner.contextType !== 'SIDE_PANEL' ||
        !['SIDE_PANEL', 'TAB'].includes(owner.contextType) ||
        typeof owner.contextId !== 'string' || !owner.contextId.trim() ||
        typeof owner.documentId !== 'string' || !owner.documentId.trim() ||
        owner.documentUrl !== expectedUrl || owner.frameId !== 0 ||
        !Number.isSafeInteger(owner.tabId) || owner.tabId < -1 ||
        !Number.isSafeInteger(owner.windowId) || owner.windowId < -1 ||
        owner.contextType === 'TAB' && (owner.tabId < 0 || owner.windowId < 0) ||
        owner.documentOrigin !== undefined && owner.documentOrigin !== origin ||
        owner.documentLifecycle !== undefined && owner.documentLifecycle !== 'active' ||
        sender.frameId !== undefined && sender.frameId !== owner.frameId ||
        sender.windowId !== undefined && sender.windowId !== owner.windowId ||
        sender.tab !== undefined && (!sender.tab || sender.tab.id !== owner.tabId ||
          sender.tab.windowId !== undefined && sender.tab.windowId !== owner.windowId ||
          sender.tab.url !== undefined && sender.tab.url !== expectedUrl ||
          sender.tab.incognito !== undefined && sender.tab.incognito !== owner.incognito)) cancelled();
    if (initial && !matches(initial, owner)) cancelled();
    return Object.freeze(Object.fromEntries(fields.map(key => [key, owner[key]])));
  };
  const owner = await readContext();
  if (previous && !matches(previous, owner)) cancelled();
  // Chromium may omit extension UI documents from webNavigation. A live
  // extension context proves this UI owner, but cannot override a different frame.
  if (owner.tabId >= 0 && typeof chromeApi.webNavigation?.getFrame === 'function') {
    let frame = null;
    try { frame = await chromeApi.webNavigation.getFrame({ tabId: owner.tabId, frameId: owner.frameId }); }
    catch (_) { /* Recheck the browser-owned extension context below. */ }
    if (frame && (frame.documentId !== owner.documentId || frame.url !== expectedUrl ||
        frame.documentLifecycle !== undefined && frame.documentLifecycle !== 'active' ||
        frame.parentFrameId !== undefined && frame.parentFrameId !== -1)) cancelled();
  }
  if (!matches(owner, await readContext())) cancelled();
  return owner;
}

function createFigureSourceTargetAuthority(sender, chromeApi = chrome, initialUiBinding = null) {
  let pinnedUi = null;
  let pinnedTarget = null;
  const fail = () => { throw Object.assign(new Error('FIGURE_SOURCE_OWNER_STALE'),
    { code: 'FIGURE_SOURCE_OWNER_STALE', retryable: false }); };
  const navigation = value => { const url = new URL(value); url.hash = ''; return url.href; };
  const canonical = value => {
    const url = new URL(value);
    if (/^(?:https?|file):$/u.test(url.protocol)) return SciLLM.normalizeWorkspaceCanonicalUrl(url.href);
    const reader = new URL(chromeApi.runtime.getURL('pdf-reader.html'));
    if (url.protocol !== reader.protocol || url.host !== reader.host || url.pathname !== reader.pathname ||
        url.username || url.password || url.searchParams.getAll('source').length !== 1) fail();
    const source = new URL(url.searchParams.get('source'));
    if (!/^(?:https?|file):$/u.test(source.protocol) || source.username || source.password) fail();
    return SciLLM.normalizeWorkspaceCanonicalUrl(source.href);
  };
  return async target => {
    let live = true, timer;
    const current = () => { if (!live) fail(); };
    const work = async () => {
      if (!Number.isSafeInteger(target?.targetArticleTabId) || target.targetArticleTabId < 0) fail();
      const ui = await assertFigureResumeUiOwnerCurrent(sender, pinnedUi, chromeApi, initialUiBinding); current();
      const readFrame = async () => {
        let frame = await chromeApi.webNavigation.getFrame({ tabId: target.targetArticleTabId, frameId: 0 });
        current();
        if (!frame) {
          // A browser-owned extension context supplies the PDF document ID;
          // neither the popup message nor a content-generated UUID may supply it.
          const contexts = await chromeApi.runtime.getContexts({ contextTypes: ['TAB'], tabIds: [target.targetArticleTabId] });
          current();
          const candidates = Array.isArray(contexts) ? contexts.filter(c => c.contextType === 'TAB' &&
            c.tabId === target.targetArticleTabId && c.frameId === 0) : [];
          if (candidates.length !== 1) fail();
          const c = candidates[0], expected = new URL(chromeApi.runtime.getURL('pdf-reader.html'));
          const url = new URL(c.documentUrl);
          if (url.protocol !== expected.protocol || url.host !== expected.host || url.pathname !== expected.pathname ||
              typeof c.documentId !== 'string' || !c.documentId ||
              c.documentLifecycle !== undefined && c.documentLifecycle !== 'active') fail();
          const reader = await SciLLM.resolveOwnPdfReaderSenderTab(chromeApi, {
            id: chromeApi.runtime.id, tab: { id: target.targetArticleTabId }, frameId: 0,
            documentId: c.documentId, url: c.documentUrl
          });
          current(); frame = { documentId: c.documentId, url: reader.url };
        }
        if (typeof frame.documentId !== 'string' || !frame.documentId || typeof frame.url !== 'string' ||
            frame.documentLifecycle !== undefined && frame.documentLifecycle !== 'active' ||
            frame.parentFrameId !== undefined && frame.parentFrameId !== -1) fail();
        const result = { senderTabId: target.targetArticleTabId, senderFrameId: 0,
          senderDocumentId: frame.documentId, canonicalUrl: canonical(frame.url), navigationIdentity: navigation(frame.url) };
        if (result.canonicalUrl !== target.canonicalUrl) fail();
        return result;
      };
      const first = await readFrame(); current();
      const checkReceipt = async () => {
        const receipt = await chromeApi.tabs.sendMessage(first.senderTabId,
          { action: 'validateFigureSourceTarget', target }, { frameId: 0, documentId: first.senderDocumentId });
        current();
        if (receipt?.success !== true || typeof receipt.documentIdentity !== 'string' || !receipt.documentIdentity ||
            !Number.isSafeInteger(receipt.workspaceLifecycle) || receipt.workspaceLifecycle < 0 ||
            navigation(receipt.navigationIdentity) !== first.navigationIdentity ||
            ['workspaceId', 'workspaceGeneration', 'canonicalUrl', 'documentHash', 'targetArticleTabId']
              .some(key => receipt.target?.[key] !== target[key])) fail();
        return { ...first, contentDocumentIdentity: receipt.documentIdentity, workspaceLifecycle: receipt.workspaceLifecycle,
          workspaceId: target.workspaceId, workspaceGeneration: target.workspaceGeneration, documentHash: target.documentHash };
      };
      const captured = await checkReceipt();
      const same = (a, b) => Object.keys(a).every(key => a[key] === b[key]);
      if (pinnedTarget && !same(pinnedTarget, captured)) fail();
      await assertFigureResumeUiOwnerCurrent(sender, ui, chromeApi, initialUiBinding); current();
      if (!same(first, await readFrame()) || !same(captured, await checkReceipt())) fail();
      await assertFigureResumeUiOwnerCurrent(sender, ui, chromeApi, initialUiBinding); current();
      if (!same(first, await readFrame())) fail();
      current(); pinnedUi = ui; pinnedTarget = captured;
      return first;
    };
    try {
      return await Promise.race([work(), new Promise((_, reject) => {
        timer = setTimeout(() => { live = false; reject(Object.assign(new Error('FIGURE_SOURCE_OWNER_TIMEOUT'),
          { code: 'FIGURE_SOURCE_OWNER_TIMEOUT', retryable: false })); }, 4000);
      })]);
    } finally { live = false; clearTimeout(timer); }
  };
}

const paperDocumentOwners = new Map();
const paperNotifications = new Map();
function notifyPaperReaders(owner, senderTabId) {
  if (!owner) return;
  const key=owner.workspaceId || owner.documentId;
  const next={...owner,senderTabId};
  const previous=paperNotifications.get(key);
  if (previous) {
    previous.senderTabId=previous.senderTabId===senderTabId ? senderTabId : null;
    Object.assign(previous,owner);
    return;
  }
  paperNotifications.set(key,next);
  setTimeout(async()=>{
    paperNotifications.delete(key);
    const {senderTabId:origin,...identity}=next;
    try {
      const tabs=await chrome.tabs.query({});
      await Promise.all(tabs.filter(t=>Number.isInteger(t.id) && t.id!==origin).map(t=>
        chrome.tabs.sendMessage(t.id,{type:'BREVESS_PAPER_READING_CHANGED',...identity}).catch(()=>{})));
    } catch (_) {}
  },180);
}

async function handleRoutedMessage(
  message, sender, onProgress, reverseState = {}, onFigureCheckpoint = null,
  onWorkspaceCommitGuard = null
) {
  try { await credentialStorageReady; await privacyUpgrade.catch(() => {}); SciLLM.assertCredentialMessageOwner(message, sender, chrome); }
  catch (_) { return {success:false,error:{code:'CREDENTIAL_ACCESS_DENIED'}}; }
  if (message?.type === 'BREVESS_DOCUMENT_AGENT_CALL') {
    try { return { success: true, data: await documentAgentBroker.handle(message, sender) }; }
    catch (error) { return { success: false, error: { code: error.code || 'DOCUMENT_HOST_FAILED', details: error.details } }; }
  }
  const savedReader = SciLLM.parseOfflineArticleReaderUrl(sender?.url, chrome.runtime.getURL(''));
  const assertSavedReaderCurrent = savedReader ? SciLLM.createSavedReaderOwnerGuard({ chromeApi: chrome, sender, store: articleWorkspaceStore }) : null;
  if (assertSavedReaderCurrent && SciLLM.isOfflineArticleMutationType(message?.type)) {
    try { SciLLM.assertSavedReaderMessage(message, await assertSavedReaderCurrent()); }
    catch (error) { return { success: false, error: { code: error.code || 'SAVED_READER_CONTEXT_CHANGED', message: error.message } }; }
  }
  if (globalThis.SciLLM?.RUNTIME_WORKBENCH_MESSAGE_TYPES?.has(message?.type)) {
    try { return { success: true, data: await getRuntimeWorkbenchBridge().handle(message, sender) }; }
    catch (error) { return { success: false, error: { code: error.code || 'WORKBENCH_RUNTIME_FAILED' } }; }
  }
  const htmlReader = SciLLM.parseLibraryHtmlReaderUrl?.(sender?.url, chrome.runtime.getURL(''));
  const assertHtmlReaderCurrent = htmlReader ? libraryHtmlOwnerGuard(sender) : null;
  if (assertHtmlReaderCurrent) await assertHtmlReaderCurrent();
  const taskStartedAt = Number.isFinite(reverseState.startedAt) ? reverseState.startedAt : Date.now();
  let figureResumeUiOwner = null;
  const assertOwnerCurrent = async (strictCreationOwner = false) => {
    if (assertSavedReaderCurrent) { await assertSavedReaderCurrent(); return true; }
    if (assertHtmlReaderCurrent) { await assertHtmlReaderCurrent(); return true; }
    if (!strictCreationOwner && message?.type === 'LLM_CONTROL_OPERATION' &&
        message.operationScope === 'figure' &&
        ['authorize-user-resume', 'figure-vision-decision'].includes(message.command)) {
      figureResumeUiOwner = await assertFigureResumeUiOwnerCurrent(sender, figureResumeUiOwner, chrome, message.figureUiOwnerBinding);
      return true;
    }
    // A creation receipt needs affirmative browser ownership evidence. Keep
    // the older callback's optional capability behavior for its existing uses.
    if (strictCreationOwner && (
      typeof chrome.runtime?.id !== 'string' || !chrome.runtime.id.trim() ||
      sender?.id !== chrome.runtime.id ||
      !Number.isSafeInteger(sender?.tab?.id) || sender.tab.id < 0 ||
      !Number.isSafeInteger(sender?.frameId) || sender.frameId < 0 ||
      typeof sender?.documentId !== 'string' || !sender.documentId.trim() ||
      typeof chrome.webNavigation?.getFrame !== 'function'
    )) {
      const error = new Error('CANCELLED');
      error.code = 'CANCELLED';
      error.retryable = false;
      throw error;
    }
    if (sender?.id !== chrome.runtime.id || !sender?.tab ||
        !Number.isSafeInteger(Number(sender.tab.id)) ||
        !Number.isSafeInteger(Number(sender.frameId)) ||
        typeof chrome.webNavigation?.getFrame !== 'function') return true;
    if (!String(sender.documentId || '')) {
      const error = new Error('CANCELLED');
      error.code = 'CANCELLED';
      error.retryable = false;
      throw error;
    }
    const readCurrentDocument = async () => {
      let frame = null;
      try {
        frame = await chrome.webNavigation.getFrame({
          tabId: Number(sender.tab.id), frameId: Number(sender.frameId)
        });
      } catch (_) {}
      if (frame) return frame;
      // Chromium omits extension-owned PDF pages from webNavigation.getFrame.
      // An exact browser document-ID message proves that our live PDF receiver
      // still exists. Never use this fallback to override a different document
      // returned by the browser, or accept ordinary/foreign extension pages.
      try {
        await SciLLM.resolveOwnPdfReaderSenderTab(chrome, sender);
        return { documentId: String(sender.documentId) };
      } catch (_) { return null; }
    };
    const current = await readCurrentDocument();
    if (!current || String(current.documentId || '') !== String(sender.documentId || '')) {
      if (current && String(current.documentId || '')) {
        await llmRouter.commitTrustedDocument({
          senderExtensionId: chrome.runtime.id,
          senderTabId: Number(sender.tab.id),
          senderFrameId: Number(sender.frameId),
          senderDocumentId: String(current.documentId)
        });
      }
      const error = new Error('CANCELLED');
      error.code = 'CANCELLED';
      error.retryable = false;
      throw error;
    }
    await llmRouter.commitTrustedDocument({
      senderExtensionId: chrome.runtime.id,
      senderTabId: Number(sender.tab.id),
      senderFrameId: Number(sender.frameId),
      senderDocumentId: String(current.documentId)
    });
    const confirmed = await readCurrentDocument();
    if (!confirmed || String(confirmed.documentId || '') !== String(sender.documentId || '')) {
      if (confirmed && String(confirmed.documentId || '')) {
        await llmRouter.commitTrustedDocument({
          senderExtensionId: chrome.runtime.id,
          senderTabId: Number(sender.tab.id),
          senderFrameId: Number(sender.frameId),
          senderDocumentId: String(confirmed.documentId)
        });
      }
      const error = new Error('CANCELLED');
      error.code = 'CANCELLED';
      error.retryable = false;
      throw error;
    }
    return true;
  };
  const readTrustedFrameUrl = async () => {
    // New HTML archive proofs need a live URL as well as a browser document ID:
    // history navigation can change the article without changing documentId.
    await assertOwnerCurrent(true);
    let frame = null;
    try {
      frame = await chrome.webNavigation.getFrame({ tabId: sender.tab.id, frameId: sender.frameId });
    } catch (_) {}
    if (!frame) {
      // Only our exact PDF receiver can prove an omitted extension frame.
      // The helper addresses the browser document ID and reads its live URL.
      const reader = await SciLLM.resolveOwnPdfReaderSenderTab(chrome, sender);
      return reader.url;
    }
    if (!frame || frame.documentId !== sender.documentId || typeof frame.url !== 'string' || !frame.url) {
      const error = new Error('CANCELLED');
      error.code = 'CANCELLED';
      error.retryable = false;
      throw error;
    }
    return frame.url;
  };
  const runtimeOwnerRequired=['CROSS_FORMAT_LINK','CROSS_FORMAT_NOTE_EDIT','CROSS_FORMAT_NOTE_DELETE','CROSS_FORMAT_SOURCE_ROLE','LLM_ANALYZE_DOCUMENT','LLM_ANALYZE_REVIEW_OUTLINE','LLM_AUTOFILL_LITERATURE_NOTE','LLM_LITERATURE_NOTE_CHECKPOINT_GET','RUNTIME_TASK_CONFIRM_SAVE'].includes(message?.type) || message?.operationScope==='runtime' || message?.runtimeCommit===true;
  const assertTrustedOwnerCurrent = () => assertOwnerCurrent(runtimeOwnerRequired);
  const assertDocumentCreationOwnerCurrent = () => assertOwnerCurrent(true);
  const routeMessage = () => llmRouter.handle(message, {
    noteTemplateUi: message.type === 'LLM_SELECT_LITERATURE_NOTE_TEMPLATE' && SciLLM.isPopupUiDocumentUrl(sender?.url, chrome.runtime.getURL('popup.html')),
    verifyLibraryHtmlIdentity: assertHtmlReaderCurrent,
    verifySavedReaderIdentity: assertSavedReaderCurrent,
    assertLibraryHtmlCurrent: assertHtmlReaderCurrent || assertSavedReaderCurrent,
    verifyNavigationArchiveContext: async binding => {
      await assertDocumentCreationOwnerCurrent();
      const result = await chrome.tabs.sendMessage(sender.tab.id, {
        action: 'validateNavigationArchiveContext', binding
      }, { frameId: sender.frameId, documentId: sender.documentId });
      await assertDocumentCreationOwnerCurrent();
      return result;
    },
    verifyTranslationContext: async request => {
      const receipt = await verifyLiveTranslationContext(request, sender, assertDocumentCreationOwnerCurrent);
      reverseState.translationBinding = receipt.documentBinding;
      return receipt;
    },
    verifyPdfMetadataContext: async query => {
      await SciLLM.resolveOwnPdfReaderSenderTab(chrome, sender);
      await assertDocumentCreationOwnerCurrent();
      const result = await chrome.tabs.sendMessage(sender.tab.id, {
        action: 'validatePdfMetadataContext', binding: query.binding
      }, {frameId: sender.frameId, documentId: sender.documentId});
      await assertDocumentCreationOwnerCurrent();
      return result;
    },
    verifyPdfFigureContext: async query => {
      let validReader = false;
      try {
        const reader = new URL(sender?.url);
        const runtime = new URL(chrome.runtime.getURL(''));
        validReader = /^(chrome|moz)-extension:$/.test(runtime.protocol) &&
          reader.protocol === runtime.protocol && reader.host === runtime.host &&
          !reader.username && !reader.password && reader.pathname === '/pdf-reader.html';
      } catch (_) { /* A missing or malformed sender is not a PDF owner. */ }
      if (sender?.id !== chrome.runtime.id || !Number.isInteger(sender?.tab?.id) ||
          !Number.isInteger(sender?.frameId) || !sender.documentId ||
          !validReader) {
        const error = new Error('PDF_FIGURE_OWNER_UNAVAILABLE');
        error.code = 'PDF_FIGURE_OWNER_UNAVAILABLE';
        throw error;
      }
      return chrome.tabs.sendMessage(sender.tab.id, {
        action: 'validatePdfFigureProductionContext', ...query
      }, { frameId: sender.frameId, documentId: sender.documentId });
    },
    onProgress,
    onFigureCheckpoint,
    ...createFigureTerminationTransport(sender, assertDocumentCreationOwnerCurrent),
    verifyFigureSourceTargetAuthority: message?.figureSourceWriteId ||
      ['ARTICLE_WORKSPACE_FIGURE_SOURCE_WRITE_STATUS', 'ARTICLE_WORKSPACE_FIGURE_SOURCE_WRITE_FENCE'].includes(message?.type)
      ? createFigureSourceTargetAuthority(sender, chrome, message.figureUiOwnerBinding) : undefined,
    confirmPdfFigureInventory: async request => {
      await assertTrustedOwnerCurrent();
      const result=await chrome.tabs.sendMessage(sender.tab.id,{
        action:'confirmPdfFigureRuntimeInventory',...request
      },{frameId:sender.frameId,documentId:sender.documentId});
      await assertTrustedOwnerCurrent();
      return result;
    },
    onWorkspaceCommitGuard,
    trustedContentScript: ['ARTICLE_RESTORE_REGISTER_COMMIT',
      'ARTICLE_WORKSPACE_COMMIT_PREPARED_RESTORE'].includes(message?.type) &&
      Boolean(sender?.tab?.id) && sender?.id === chrome.runtime.id,
    trustedExtensionSender: sender?.id === chrome.runtime.id,
    senderExtensionId: String(sender?.id || ''),
    senderTabId: Number(sender?.tab?.id),
    senderFrameId: Number(sender?.frameId),
    senderDocumentId: String(sender?.documentId || ''),
    assertTrustedOwnerCurrent,
    assertQuickSetupCurrent: async () => {
      const contexts = sender.documentId && await chrome.runtime.getContexts({ documentIds: [sender.documentId] });
      if (!Array.isArray(contexts) || !contexts.some(item =>
        item.documentId === sender.documentId && String(item.documentUrl || '').split(/[?#]/)[0] === chrome.runtime.getURL('options.html'))) {
        throw Object.assign(new Error('配置窗口已关闭。'), { code: 'QUICK_SETUP_OWNER_CLOSED' });
      }
    },
    assertRadarOwnerCurrent: globalThis.BrevessRadar.createRadarOwnerGuard({ runtime: chrome.runtime, webNavigation: chrome.webNavigation, sender }),
    readTrustedFrameUrl,
    assertDocumentCreationOwnerCurrent,
    senderUrl: String(sender?.url || ''),
    outboundSources: sender?.tab?.url ? [sender.tab.url] : [],
    mirrorReaderPdfAttachments: (workspace, documentId) => mirrorReaderPdfAttachments(workspace, documentId, sender),
    onAnnotationCommitted: record => {
      const doi = SciLLM.paperReadingKey?.(record);
      if (!doi) return;
      // No excerpt or note leaves the owning document. Readers check their own
      // paper identity and fetch the committed record after the IDB write.
      void chrome.tabs.query({}).then(tabs => Promise.all(tabs.filter(tab =>
        Number.isInteger(tab.id) && tab.id !== sender.tab?.id).map(tab =>
        chrome.tabs.sendMessage(tab.id, { type: 'BREVESS_PAPER_ANNOTATIONS_CHANGED',
          documentId: record.documentId, doi, revision: record.revision }, { frameId: 0 }).catch(() => {})))).catch(() => {});
    },
    runtimeBaseUrl: chrome.runtime.getURL('')
  }).catch(error => ({ success: false, error: {
    code: /^[A-Z][A-Z0-9_]{2,100}$/u.test(error?.code || '') ? error.code : 'LLM_TASK_FAILED',
    message: error?.code === 'CANCELLED' ? '任务已取消' : '任务未完成，请查看服务设置和诊断'
  } }));
  const coordinatedDeletion = message?.coordinateOpenTabs === true &&
    ['ARTICLE_WORKSPACE_BEGIN_DELETE', 'ARTICLE_WORKSPACE_FINALIZE_DELETE'].includes(message.type);
  if (coordinatedDeletion && (sender?.id !== chrome.runtime.id ||
      !sender?.url?.startsWith(chrome.runtime.getURL('')))) {
    return {success:false, error:{code:'CREDENTIAL_ACCESS_DENIED'}};
  }
  let response = coordinatedDeletion
    ? await BrevessWorkspaceStorage.coordinateWorkspaceRequest(message, routeMessage, {
        store:articleWorkspaceStore, coordinate:coordinateOpenArticleWorkspaceTabs, api:SciLLM
      })
    : await routeMessage();
  const taskFinishedAt = Date.now();
  if (response?.success) {
    const record=response.data?.record;
    if (message.type==='DOCUMENT_PREPARE' && SciLLM.paperReadingKey?.(record)) {
      const id=record.paperWorkspaceId || (await SciLLM.createArticleWorkspaceIdentity({canonicalUrl:record.canonicalUrl,doi:record.doi})).workspaceId;
      const owner={doi:record.doi,documentId:record.documentId,workspaceId:id};
      if (paperDocumentOwners.get(id)?.doi !== owner.doi) notifyPaperReaders(owner,sender.tab?.id);
      paperDocumentOwners.delete(id);
      paperDocumentOwners.set(id,owner);
      if (paperDocumentOwners.size>256) paperDocumentOwners.delete(paperDocumentOwners.keys().next().value);
    } else if (message.type==='ARTICLE_ARCHIVE_SAVE' && SciLLM.paperReadingKey?.(message.archive?.documentRecord)) {
      notifyPaperReaders({doi:message.archive.documentRecord.doi,documentId:message.archive.documentId},sender.tab?.id);
    } else {
      const path=message.relativePath;
      const changed = message.type==='ARTICLE_WORKSPACE_SAVE_ASSET' && ['annotations/literature-note.json','figures/inventory.json',
        'figures/workspace-draft.json','annotations/paragraph-notes.json','annotations/highlights.json'].includes(path) ||
        message.type==='ARTICLE_WORKSPACE_DELETE_TURN' ||
        ['ARTICLE_WORKSPACE_SAVE_TURN','ARTICLE_WORKSPACE_UPDATE_TURN'].includes(message.type) && !['queued','generating'].includes(message.turn?.status) ||
        message.type==='LITERATURE_NOTE_COMMIT_DELTA';
      const id=message.workspaceId || message.documentKey;
      if (changed && id) notifyPaperReaders(paperDocumentOwners.get(id) || {workspaceId:id},sender.tab?.id);
    }
  }
  if (response?.success && (message?.type === 'CROSS_FORMAT_SOURCE_ROLE' ||
      message?.type === 'CROSS_FORMAT_LINK' && message.input?.operation === 'state')) {
    // Invalidate projections in open readers; no annotations or account data
    // are broadcast. Each reader re-reads its own current record and ACLs.
    try {
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) if (Number.isInteger(tab.id)) {
        void chrome.tabs.sendMessage(tab.id, { type: 'BREVESS_CROSS_FORMAT_CHANGED' }).catch(() => {});
      }
    } catch (_) {}
  }
  if (Array.isArray(reverseState.tokenUsageWrites) &&
      reverseState.tokenUsageWrites.length) {
    await Promise.allSettled(reverseState.tokenUsageWrites);
  }
  const notificationUsage = aggregateNotificationTokenUsage(
    reverseState.tokenUsageEvents
  );
  if (response?.success && response.data && notificationUsage) {
    response = {
      ...response,
      data: {
        ...response.data,
        notificationUsage
      }
    };
  }
  const taskFeature = resolveTokenUsageFeature(message, {});
  if (taskFeature) {
    const task = SciLLM.createTaskTelemetry({
      taskId: taskFeature[0], label: taskFeature[1],
      operationId: message.operationId || '', startedAt: taskStartedAt, finishedAt: taskFinishedAt,
      status: response?.success ? 'success' : response?.error?.code === 'CANCELLED' ? 'cancelled' : 'failed',
      engine: response?.success && response.data?.cacheHits > 0 && !reverseState.tokenUsageEvents?.length
        ? '缓存（未调用模型）' : '', events: reverseState.tokenUsageEvents
    });
    const generationOnly = response?.success === true &&
      ['LLM_ANALYZE_FIGURES', 'LLM_ANALYZE_FIGURE_PANEL', 'LLM_AUTOFILL_LITERATURE_NOTE',
        'LLM_ANALYZE_DOCUMENT', 'LLM_ANALYZE_REVIEW_OUTLINE'].includes(message.type);
    if (generationOnly) Object.assign(task, {
      phase: 'validating', terminal: false, generationSucceeded: true, commitConfirmed: false
    });
    const formattedTask = SciLLM.formatTaskTelemetry(task);
    const taskUsage = { ...notificationUsage, ...task,
      taskSummaryText: generationOnly
        ? `${task.label}生成完成，正在核验/保存${formattedTask.slice(formattedTask.indexOf(' · '))}`
        : formattedTask };
    response = response?.success
      ? { ...response, data: { ...response.data, notificationTask: task, notificationUsage: taskUsage } }
      : { ...response, error: { ...response?.error, notificationTask: task, notificationUsage: taskUsage } };
    const target = trustedOriginProgressTarget(sender, chrome.runtime.id);
    if (target) {
      // A sleeping or navigating reader must not delay the actual reply.
      void chrome.tabs.sendMessage(target.tabId, {
        action: generationOnly ? 'llmTaskGenerated' : 'llmTaskFinished', task,
        workspaceLifecycle: Number.isInteger(message.workspaceLifecycle) ? message.workspaceLifecycle : undefined
      }, { frameId: target.frameId, documentId: target.documentId }).catch(() => {});
    }
  }
  await publishCodexReverseEvent(
    response?.success ? 'result' : 'error',
    message,
    sender,
    response,
    reverseState
  );
  return response;
}

function createFigureTerminationTransport(sender, assertCurrent) {
  const send = async (action, value) => {
    await assertCurrent();
    return chrome.tabs.sendMessage(sender.tab.id, { ...value, action },
      { frameId: sender.frameId, documentId: sender.documentId });
  };
  return {
    captureFigureTerminationOwner: value => send('captureFigureTerminationOwner', value),
    onFigureTerminationReceipt: value => send('applyFigureTerminationReceipt', value)
  };
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(
      offset, Math.min(bytes.length, offset + chunkSize)
    ));
  }
  return btoa(binary);
}

function parseRemoteFigureUrl(value, errorCode = 'FIGURE_INVALID_RESOURCE_URL') {
  let url;
  try {
    url = new URL(String(value || '').trim());
  } catch (_) {
    throw Object.assign(new Error('Figure 资源地址无效'), { code: errorCode });
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw Object.assign(new Error('只允许读取 HTTP(S) Figure 资源'), {
      code: errorCode
    });
  }
  if (url.username || url.password) throw Object.assign(new Error('资源地址含登录信息'), {code:errorCode});
  url.hash = '';
  return url;
}

function resourceAuthority(message, target) {
  let owner; try { owner = new URL(message.resourceOwnerUrl); } catch { /* standalone public lookup */ }
  const sameOrigin = Boolean(owner && owner.origin !== 'null' && owner.origin === target.origin);
  const host = target.hostname.toLowerCase().replace(/\.$/, '');
  const publicIpv6 = /^\[[23][0-9a-f]{3}:/i.test(host) && !host.startsWith('[2001:db8:');
  if (target.username || target.password || (!sameOrigin && !publicIpv6 &&
      (!host.includes('.') || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') ||
       /^(?:0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/u.test(host) || host.startsWith('[')))) {
    throw Object.assign(new Error('该站点无权代读此资源'), { code: 'FIGURE_RESOURCE_ORIGIN_DENIED' });
  }
  return { sameOrigin, partition: sameOrigin ? owner.origin + '/' + (message.resourceOwnerDocument || 'session') : owner?.origin || 'public' };
}

function figureFetchReferrer(message, resourceUrl) {
  try {
    const pageUrl = new URL(String(message?.documentUrl || ''));
    return ['http:', 'https:'].includes(pageUrl.protocol) &&
      pageUrl.origin === resourceUrl.origin ? `${pageUrl.origin}/` : '';
  } catch (_) {
    return '';
  }
}

async function readFigureHtmlResponse(response, maximumBytes = 4 * 1024 * 1024) {
  const declaredLength = Number(response.headers.get('content-length')) || 0;
  if (declaredLength > maximumBytes) {
    throw Object.assign(new Error('Figure 大图页面超过解析上限'), {
      code: 'FIGURE_VIEWER_HTML_TOO_LARGE'
    });
  }
  if (!response.body?.getReader) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maximumBytes) {
      throw Object.assign(new Error('Figure 大图页面超过解析上限'), {
        code: 'FIGURE_VIEWER_HTML_TOO_LARGE'
      });
    }
    return text;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maximumBytes) {
      await reader.cancel().catch(() => {});
      throw Object.assign(new Error('Figure 大图页面超过解析上限'), {
        code: 'FIGURE_VIEWER_HTML_TOO_LARGE'
      });
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

const figureViewerResolutionCache = new Map();

async function resolveFigureImageCandidates(message = {}, options = {}) {
  if (options.signal?.aborted) throw exportAbortError();
  const url = parseRemoteFigureUrl(message.url);
  const tileSource = typeof message.imageSource === 'string' && message.imageSource &&
    typeof SciLLM.parseNcbiFigureTileshopSource === 'function'
    ? SciLLM.parseNcbiFigureTileshopSource(url.href, message.documentUrl, message.imageSource)
    : null;
  if (tileSource) {
    const cacheKey = tileSource.manifestUrl + '|' + tileSource.imageSource;
    const cachedTile = figureViewerResolutionCache.get(cacheKey);
    if (cachedTile && Date.now() - cachedTile.capturedAt < 30 * 60 * 1000) {
      return { ...cachedTile.data, cacheHit: true };
    }
    const deadline = exportResourceDeadline(options.signal, 8000);
    try {
      await outboundPrivacy.assertResource();
      const response = await fetch(tileSource.manifestUrl, {
        method: 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit',
        referrerPolicy: 'no-referrer', signal: deadline.signal
      });
      if (!response.ok) throw Object.assign(new Error('NCBI Figure zoom source unavailable'), {
        code: 'NCBI_FIGURE_TILE_MANIFEST_INVALID'
      });
      const manifestText = await readFigureHtmlResponse(response, 128 * 1024);
      SciLLM.parseNcbiFigureTileshopManifest(manifestText, tileSource);
      const data = { candidates: [], sourceUrl: tileSource.viewerUrl,
        ncbiTileshopManifestText: manifestText };
      figureViewerResolutionCache.set(cacheKey, { capturedAt: Date.now(), data });
      if (figureViewerResolutionCache.size > 100) {
        figureViewerResolutionCache.delete(figureViewerResolutionCache.keys().next().value);
      }
      return { ...data, cacheHit: false };
    } finally { deadline.close(); }
  }
  const authority = resourceAuthority(message, url);
  const viewerKey = authority.partition + '\n' + url.href;
  const cached = figureViewerResolutionCache.get(viewerKey);
  if (cached && Date.now() - cached.capturedAt < 30 * 60 * 1000) {
    return { ...cached.data, cacheHit: true };
  }
  const deadline = exportResourceDeadline(options.signal, 30000);
  try {
    await outboundPrivacy.assertResource();
    const response = await fetch(url.href, {
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
      credentials: authority.sameOrigin ? 'include' : 'omit',
      headers: {
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=.9,text/html;q=.8'
      },
      referrer: figureFetchReferrer(message, url) || undefined,
      referrerPolicy: 'strict-origin-when-cross-origin',
      signal: deadline.signal
    });
    if (!response.ok) {
      throw Object.assign(new Error(`Figure 大图资源读取失败（HTTP ${response.status}）`), {
        code: 'FIGURE_VIEWER_FETCH_FAILED'
      });
    }
    const contentType = String(response.headers.get('content-type') || '')
      .split(';', 1)[0].trim().toLowerCase();
    let candidates = [];
    if (/^image\//.test(contentType)) {
      await response.body?.cancel?.().catch(() => {});
      candidates = [response.url || url.href];
    } else if (/^(?:text\/html|application\/xhtml\+xml|text\/plain)$/.test(contentType)) {
      const html = await readFigureHtmlResponse(response);
      if (SciLLM.isFigureViewerChallenge(html)) {
        throw Object.assign(new Error('出版社的大图页面返回了安全验证，改用页面内原图候选'), {
          code: 'FIGURE_VIEWER_SECURITY_CHALLENGE'
        });
      }
      candidates = SciLLM.extractFigureImageCandidatesFromHtml(
        html,
        response.url || url.href
      );
    } else {
      throw Object.assign(new Error('链接既不是图片，也不是可解析的大图页面'), {
        code: 'FIGURE_VIEWER_UNSUPPORTED_RESOURCE'
      });
    }
    const data = {
      candidates: candidates.slice(0, 80),
      sourceUrl: response.url || url.href,
      contentType
    };
    figureViewerResolutionCache.set(viewerKey, { capturedAt: Date.now(), data });
    if (figureViewerResolutionCache.size > 100) {
      figureViewerResolutionCache.delete(figureViewerResolutionCache.keys().next().value);
    }
    return { ...data, cacheHit: false };
  } catch (error) {
    if (options.signal?.aborted) throw exportAbortError();
    if (error?.name === 'AbortError' || deadline.timedOut) {
      throw Object.assign(new Error('Figure 大图页面解析超时'), {
        code: 'FIGURE_VIEWER_FETCH_TIMEOUT'
      });
    }
    throw error;
  } finally {
    deadline.close();
  }
}

const backgroundExportOperations = new Map();

function exportPublicError(error, fallback = 'CONTENT_EXPORT_FAILED') {
  const result = { code: String(error?.code || fallback), message: String(error?.message || fallback) };
  for (const key of ['stage', 'sessionID', 'itemState', 'snapshotState', 'notesAttached',
    'partial', 'writeOutcomeUnknown', 'retrySafe', 'operationId']) {
    if (error?.[key] !== undefined) result[key] = error[key];
  }
  return result;
}

function exportAbortError() {
  return Object.assign(new Error('导出已取消'), { code: 'CANCELLED', name: 'AbortError' });
}

function scopedBackgroundExport(message, sender, { create = true } = {}) {
  if (!message.operationId) return null;
  if (sender?.id !== chrome.runtime.id || !Number.isInteger(sender?.tab?.id) || sender.tab.id < 0 ||
      !Number.isInteger(Number(sender.frameId || 0)) || Number(sender.frameId || 0) < 0 ||
      !/^[a-zA-Z0-9:._-]{1,160}$/.test(String(message.operationId)) ||
      !String(message.contentDocumentIdentity || '') || !String(message.navigationIdentity || '') ||
      !String(message.documentUrl || '')) {
    throw Object.assign(new Error('导出来源无效'), { code: 'EXPORT_OPERATION_SOURCE_INVALID' });
  }
  const binding = { tabId: sender.tab.id, frameId: Number(sender.frameId || 0),
    chromeDocumentId: String(sender.documentId || ''),
    contentDocumentIdentity: String(message.contentDocumentIdentity),
    navigationIdentity: String(message.navigationIdentity), documentUrl: String(message.documentUrl),
    sourceLifecycle: Number(message.sourceLifecycle) || 0 };
  const key = JSON.stringify([message.operationId, binding.tabId, binding.frameId,
    binding.chromeDocumentId || binding.contentDocumentIdentity]);
  let record = backgroundExportOperations.get(key);
  if (record && JSON.stringify(record.binding) !== JSON.stringify(binding)) {
    throw Object.assign(new Error('导出来源已变化'), { code: 'EXPORT_OPERATION_SOURCE_CHANGED' });
  }
  if (!record && create) {
    for (const [oldKey, old] of backgroundExportOperations) {
      if (!old.active && Date.now() - old.createdAt > 15 * 60 * 1000) backgroundExportOperations.delete(oldKey);
    }
    if (backgroundExportOperations.size >= 256) {
      throw Object.assign(new Error('导出操作过多，请稍后重试'), { code: 'EXPORT_OPERATION_LIMIT' });
    }
    record = { operationId: String(message.operationId), connectorOperationId: 'export-' + Date.now() + '-' + Math.random().toString(36).slice(2), binding, controller: new AbortController(),
      resources: new Map(), cancelledResources: new Set(), createdAt: Date.now(), active: 0 };
    backgroundExportOperations.set(key, record);
  }
  return record;
}

function cancelBackgroundExport(message, sender) {
  const record = scopedBackgroundExport(message, sender);
  if (!record) return { success: false, cancelled: false };
  if (message.type === 'EXPORT_CANCEL_RESOURCE') {
    const resourceId = String(message.resourceId || '');
    if (!resourceId) return { success: false, cancelled: false };
    record.cancelledResources.add(resourceId);
    record.resources.get(resourceId)?.abort();
  } else {
    record.controller.abort();
    for (const controller of record.resources.values()) controller.abort();
  }
  return { success: true, cancelled: true };
}

function exportResourceDeadline(signal, timeoutMs) {
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort(); else signal?.addEventListener?.('abort', abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  return { signal: controller.signal, get timedOut() { return timedOut; },
    abort() { controller.abort(); },
    close() { clearTimeout(timer); signal?.removeEventListener?.('abort', abort); } };
}

function waitForBackgroundExportSignal(promise, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true; signal?.removeEventListener?.('abort', abort);
      error ? reject(error) : resolve(value);
    };
    const abort = () => finish(exportAbortError());
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener?.('abort', abort, { once: true });
    Promise.resolve(promise).then(value => finish(null, value), error => finish(error));
  });
}

async function waitForExportImageCache(promise, signal) {
  const deadline = exportResourceDeadline(signal, 5000);
  try { return await waitForBackgroundExportSignal(promise, deadline.signal); }
  finally { deadline.close(); }
}

async function runBackgroundExportResource(message, sender) {
  message = { ...message, resourceOwnerUrl: String(sender?.url || ''), resourceOwnerDocument: String(sender?.documentId || '') };
  const record = scopedBackgroundExport(message, sender);
  const resourceId = String(message.resourceId || '');
  if (record && (!/^[a-zA-Z0-9:._-]{1,160}$/.test(resourceId) ||
      record.controller.signal.aborted || record.cancelledResources.has(resourceId))) throw exportAbortError();
  const controller = new AbortController();
  const abort = () => controller.abort();
  record?.controller.signal.addEventListener('abort', abort, { once: true });
  if (record) { record.resources.set(resourceId, controller); record.active++; }
  try {
    if (message.type === 'EXPORT_DECODE_TIFF_RESOURCE') {
      const senderSource=new URL(sender.url || ''), boundSource=new URL(message.documentUrl || '');
      senderSource.hash='';boundSource.hash='';
      if(!record || senderSource.href!==boundSource.href || message.tiffBinding?.documentUrl!==message.documentUrl)
        throw Object.assign(new Error('TIFF_SOURCE_BINDING'), {code:'TIFF_SOURCE_BINDING'});
    }
    return await waitForBackgroundExportSignal((message.type === 'EXPORT_DECODE_TIFF_RESOURCE'
      ? fetchNativeTiffSource(message, { signal: controller.signal })
      : message.type === 'EXPORT_RESOLVE_IMAGE_CANDIDATES'
      ? resolveFigureImageCandidates(message, { signal: controller.signal })
      : message.type === 'EXPORT_FETCH_SNAPSHOT_RESOURCE'
      ? fetchExportSnapshotResource(message, { signal: controller.signal })
      : fetchExportImageResource(message, { signal: controller.signal })), controller.signal);
  } finally {
    record?.controller.signal.removeEventListener('abort', abort);
    if (record?.resources.get(resourceId) === controller) record.resources.delete(resourceId);
    if (record) record.active--;
  }
}

async function runBackgroundZoteroExport(message, sender) {
  const record = scopedBackgroundExport(message, sender);
  if (record?.controller.signal.aborted) throw exportAbortError();
  if (record) record.active++;
  try {
    return await SciLLM.saveEnhancedSnapshotToZotero(message.payload || {}, {
      operationId: record?.connectorOperationId,
      signal: record?.controller.signal, requestTimeoutMs: 120000,
      onProgress: progress => {
        if (!record || !chrome.tabs?.sendMessage) return;
        const options = record.binding.chromeDocumentId
          ? { documentId: record.binding.chromeDocumentId } : { frameId: record.binding.frameId };
        Promise.resolve(chrome.tabs.sendMessage(record.binding.tabId, {
          type: 'ARTICLE_CONTENT_EXPORT_BACKGROUND_PROGRESS', operationId: record.operationId,
          ...record.binding, progress
        }, options)).catch(() => undefined);
      }
    });
  } catch (error) { if (record) error.operationId = record.operationId; throw error; }
  finally { if (record) record.active--; }
}

function publicWebMediaPreviewLifetime(headers, now = Date.now()) {
  const rules = headers.get('cache-control') || '';
  if (/\b(?:private|no-store|no-cache)\b/i.test(rules)) return 0;
  const maxAge = /(?:^|,)\s*max-age\s*=\s*"?(\d+)"?(?=\s*(?:,|$))/i.exec(rules);
  const expires = Date.parse(headers.get('expires') || '');
  if (maxAge) return Math.min(60000, Math.max(0, (Number(maxAge[1]) - Number(headers.get('age') || 0)) * 1000)) || 0;
  return Number.isFinite(expires) ? Math.max(0, Math.min(60000, expires - now)) : 60000;
}

// PLOS publishes some supporting figures only as EPS. Never run PostScript.
// Use the publisher's public Figshare record and require an exact DOI and
// unique numbered filename or the exact file ID embedded by the publisher.
async function plosEpsPreview(articleDoi, number, owner, signal, expectedFileId = null) {
  const fail = () => Object.assign(new Error('未找到与补充图编号一致的公开预览'),{code:'EXPORT_IMAGE_FETCH_FAILED'});
  const read = async (url, image = false) => {
    await outboundPrivacy.assertSources([owner,url]);
    const response = await fetch(url, {credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', signal});
    if (!response.ok) throw fail();
    if (image) {
      if (response.headers.get('content-type')?.split(';')[0] !== 'image/jpeg') throw fail();
      const bytes = await SciLLM.readBoundedBytes(response, 12 * 1024 * 1024, 'EXPORT_IMAGE_TOO_LARGE');
      if (SciLLM.figureBinaryRasterType(bytes) !== 'image/jpeg') throw fail();
      return bytes;
    }
    const bytes = await SciLLM.readBoundedBytes(response, 1024 * 1024, 'EXPORT_IMAGE_TOO_LARGE');
    return JSON.parse(new TextDecoder().decode(bytes));
  };
  const api = 'https://api.figshare.com/v2/articles';
  const index = await read(api + '?resource_doi=' + encodeURIComponent(articleDoi) + '&page_size=30');
  const matches = item => item?.doi === articleDoi && item.resource_doi === articleDoi;
  const rows = Array.isArray(index) ? index.filter(matches) : [];
  if (rows.length !== 1 || !Number.isSafeInteger(rows[0].id) || rows[0].id < 1) throw fail();
  const record = await read(api + '/' + rows[0].id);
  if (!matches(record) || record.id !== rows[0].id || !Array.isArray(record.files)) throw fail();
  const files = record.files.filter(file => expectedFileId === null
    ? file?.name?.toLowerCase() === 's' + number + ' fig.eps'
    : file?.id === expectedFileId && /^S[1-9]\d{0,5} Fig\.(?:eps|tiff?)$/i.test(file.name));
  if (files.length !== 1 || !Number.isSafeInteger(files[0].id) || files[0].id < 1) throw fail();
  return read('https://s3-eu-west-1.amazonaws.com/ppreviews-plos-725668748/' + files[0].id + '/preview.jpg', true);
}

async function fetchExportImageResourceUncached(message = {}, options = {}) {
  const rawUrl = String(message.url || '').trim();
  let url;
  try {
    url = new URL(rawUrl);
  } catch (_) {
    throw Object.assign(new Error('图片地址无效'), { code: 'EXPORT_INVALID_IMAGE_URL' });
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw Object.assign(new Error('只允许导出 HTTP(S) Figure 图片'), {
      code: 'EXPORT_INVALID_IMAGE_URL'
    });
  }
  let referrer = '';
  try {
    const pageUrl = new URL(String(message.documentUrl || ''));
    if (['http:', 'https:'].includes(pageUrl.protocol) &&
        pageUrl.origin === url.origin) {
      referrer = `${pageUrl.origin}/`;
    }
  } catch (_) {}
  const automaticPreview = message.webMediaPreview === true && message.autoPreview === true;
  const deadline = exportResourceDeadline(options.signal, automaticPreview ? 9000 : 45000);
  if (options.signal?.aborted) { deadline.close(); throw exportAbortError(); }
  try {
    const authority = resourceAuthority(message,url);
    if (automaticPreview) {
      if (authority.sameOrigin || url.protocol !== 'https:' || !/^https?:\/\//i.test(message.resourceOwnerUrl)) {
        throw Object.assign(new Error('图片不支持自动预览'), {code:'FIGURE_RESOURCE_ORIGIN_DENIED'});
      }
      await outboundPrivacy.assertSources([message.resourceOwnerUrl, url.href]);
    }
    // The embedded Figshare preview redirects. Resolve only this exact file
    // under the sending article's DOI. Do not follow arbitrary preview links.
    const embedded = message.type === 'EXPORT_FETCH_SNAPSHOT_RESOURCE' && message.kind === 'image' &&
      !message.requireExactSource && !message.webMediaPreview && !message.tiffOnly &&
      /^https:\/\/ndownloader\.figstatic\.com\/files\/([1-9]\d{0,14})\/preview\/\1\/preview\.jpg$/.exec(url.href);
    if (embedded && message.resourceOwnerUrl) {
      const owner = new URL(message.resourceOwnerUrl);
      const doi = owner.searchParams.get('id');
      if (owner.origin === 'https://journals.plos.org' && /^\/[a-z]+\/article$/.test(owner.pathname) &&
          !owner.username && !owner.password && owner.searchParams.getAll('id').length === 1 &&
          /^10\.1371\/journal\.[a-z]+\.\d+$/i.test(doi)) {
        const bytes = await plosEpsPreview(doi, null, owner.href, deadline.signal, Number(embedded[1]));
        return {dataUrl:'data:image/jpeg;base64,' + bytesToBase64(bytes), contentType:'image/jpeg',
          sourceUrl:url.href, byteLength:bytes.length, privateResponse:true, previewSource:'PLOS Figshare'};
      }
    }
    // The public PLOS image route serves the DOI's artwork from a signed URL.
    // Only this fixed route for the sender's published article uses anonymous redirects.
    const plosOwner = authority.sameOrigin && url.origin === 'https://journals.plos.org' &&
      !message.requireExactSource && !message.webMediaPreview ? new URL(message.resourceOwnerUrl) : null;
    const articleDoi = plosOwner?.searchParams.get('id') || '';
    const figureDoi = url.searchParams.get('id') || '';
    const uniqueParams = allowed => [...url.searchParams.keys()].every(key =>
      allowed.includes(key) && url.searchParams.getAll(key).length === 1);
    const assetNumber = figureDoi.slice(articleDoi.length + 1);
    const plosFigure = url.pathname === plosOwner?.pathname + '/figure/image' &&
      /^[gt]\d+$/i.test(assetNumber) && ['small', 'inline', 'medium', 'large', 'original'].includes(url.searchParams.get('size')) &&
      uniqueParams(['id', 'size', 'download']) && !url.searchParams.get('download');
    const plosEquation = url.pathname === plosOwner?.pathname + '/file' && /^e\d+$/i.test(assetNumber) &&
      url.searchParams.get('type') === 'thumbnail' && uniqueParams(['id', 'type']);
    const plosTiff = message.tiffOnly === true && url.pathname === plosOwner?.pathname + '/file' &&
      /^s\d+$/i.test(assetNumber) && url.searchParams.get('type') === 'supplementary' &&
      uniqueParams(['id','type']) && message.tiffBinding?.materialId === figureDoi &&
      message.tiffBinding?.sourceUrl === url.href;
    if (message.plosEpsPreview === true) {
      if (!plosOwner || !/^\/[a-z]+\/article$/.test(plosOwner.pathname) ||
          !/^10\.1371\/journal\.[a-z]+\.\d+$/i.test(articleDoi) || plosOwner.searchParams.getAll('id').length !== 1 ||
          !figureDoi.startsWith(articleDoi + '.') || !/^s\d{1,6}$/.test(assetNumber) ||
          url.pathname !== plosOwner.pathname + '/file' || url.searchParams.get('type') !== 'supplementary' ||
          !uniqueParams(['id','type']) || message.tiffOnly) throw Object.assign(new Error('补图来源不匹配'),{code:'EXPORT_IMAGE_FETCH_FAILED'});
      const bytes = await plosEpsPreview(articleDoi, Number(assetNumber.slice(1)), plosOwner.href, deadline.signal);
      return {dataUrl:'data:image/jpeg;base64,' + bytesToBase64(bytes), contentType:'image/jpeg',
        sourceUrl:url.href, byteLength:bytes.length, privateResponse:true, previewSource:'PLOS Figshare'};
    }
    const plosImage = /^10\.1371\/journal\.[a-z]+\.\d+$/i.test(articleDoi) &&
      /^\/[a-z]+\/article$/.test(plosOwner.pathname) && figureDoi.startsWith(articleDoi + '.') &&
      (plosFigure || plosEquation || plosTiff);
    const request = async credentials => {
      await outboundPrivacy.assertResource();
      return fetch(url.href, {
        method: 'GET',
        redirect: plosImage && credentials === 'omit' ? 'follow' : 'error',
        cache: automaticPreview ? 'default' : 'no-store',
        credentials,
        referrer: referrer || undefined,
        referrerPolicy: automaticPreview ? 'no-referrer' : 'strict-origin-when-cross-origin',
        signal: deadline.signal
      });
    };
    let response = await request('omit');
    let privateResponse = false;
    if (plosImage && response.url !== url.href) {
      const delivered = new URL(response.url);
      const [doiPrefix,journalId] = articleDoi.split('/');
      const leaf = figureDoi.slice('10.1371/journal.'.length);
      const parts = delivered.pathname.split('/');
      if (!['https://corpus-prod.f505aadad1e46610c8f8563037eb3c4b.r2.cloudflarestorage.com',
            'https://plos-corpus-prod.storage.googleapis.com'].includes(delivered.origin) ||
          delivered.username || delivered.password || parts.length !== 5 || parts[1] !== doiPrefix ||
          parts[2] !== journalId || !/^\d+$/.test(parts[3]) || !parts[4].startsWith(leaf + '.') ||
          (plosTiff && !/^tiff?$/i.test(parts[4].slice(leaf.length + 1)))) {
        await response.body?.cancel();
        throw Object.assign(new Error('期刊图像地址与原图编号不符'), {code:'EXPORT_IMAGE_FETCH_FAILED'});
      }
    }
    if (authority.sameOrigin && !plosImage && [401,403].includes(response.status)) {
      await response.body?.cancel();
      response = await request('include');
      privateResponse = true;
    }
    if (message.requireExactSource === true && response.url !== url.href) {
      throw Object.assign(new Error('Figure tile source changed'), { code: 'EXPORT_IMAGE_FETCH_FAILED' });
    }
    if (!response.ok) {
      throw Object.assign(new Error(`高清图下载失败（HTTP ${response.status}）`), {
        code: 'EXPORT_IMAGE_FETCH_FAILED'
      });
    }
    let contentType = String(response.headers.get('content-type') || '')
      .split(';', 1)[0].trim().toLowerCase();
    const binary = ['application/octet-stream', 'binary/octet-stream'].includes(contentType) &&
      !message.tiffOnly && !message.requireExactSource;
    if (!binary && !/^image\/(?:avif|png|jpe?g|webp|gif|tiff?|bmp|svg\+xml)$/.test(contentType)) {
      throw Object.assign(new Error('高清图地址没有返回图片'), {
        code: 'EXPORT_IMAGE_NOT_IMAGE'
      });
    }
    if (message.tiffOnly === true && !['image/tiff', 'image/tif'].includes(contentType)) {
      await response.body?.cancel?.();
      throw Object.assign(new Error('TIFF_MIME'), {code:'TIFF_MIME'});
    }
    const preview = message.webMediaPreview === true;
    const bytes = preview ? await SciLLM.readBoundedBytes(response, 2 * 1024 * 1024, 'EXPORT_IMAGE_TOO_LARGE') :
      message.tiffOnly === true || /^image\/tiff?$/.test(contentType)
        ? await SciLLM.readBoundedTiffSourceBody(response, deadline.signal)
        : await SciLLM.readBoundedBytes(response, 40 * 1024 * 1024, 'EXPORT_IMAGE_TOO_LARGE');
    if(binary && !(contentType=SciLLM.figureBinaryRasterType(bytes)))throw Object.assign(new Error('图像文件内容无法识别'),{code:'EXPORT_IMAGE_NOT_IMAGE'});
    if (!bytes.length || bytes.length > 40 * 1024 * 1024) {
      throw Object.assign(new Error('单张高清图为空或超过 40 MB'), {
        code: 'EXPORT_IMAGE_TOO_LARGE'
      });
    }
    return {
      dataUrl: `data:${contentType};base64,${bytesToBase64(bytes)}`,
      privateResponse:privateResponse || /\b(?:private|no-store)\b/i.test(response.headers.get('cache-control') || ''),
      publicPreviewLifetimeMs: preview && !authority.sameOrigin && !privateResponse
        ? publicWebMediaPreviewLifetime(response.headers) : 0,
      contentType,
      byteLength: bytes.length,
      httpStatus: response.status,
      sourceUrl: plosImage ? url.href : response.url || url.href
    };
  } catch (error) {
    deadline.abort();
    if (options.signal?.aborted) throw exportAbortError();
    if (error?.name === 'AbortError' || deadline.timedOut) {
      throw Object.assign(new Error('高清图下载超时'), {
        code: 'EXPORT_IMAGE_FETCH_TIMEOUT'
      });
    }
    throw error;
  } finally {
    deadline.close();
  }
}

async function fetchExportSnapshotResource(message = {}, options = {}) {
  const kind = String(message.kind || 'image');
  if (kind === 'image') return fetchExportImageResource(message, options);
  if (!['stylesheet', 'font'].includes(kind)) {
    throw Object.assign(new Error('Unsupported snapshot resource'), { code: 'EXPORT_RESOURCE_TYPE' });
  }
  const url = parseRemoteFigureUrl(message.url, 'EXPORT_INVALID_RESOURCE_URL');
  resourceAuthority(message, url);
  const limit = (kind === 'stylesheet' ? 2 : 8) * 1024 * 1024;
  const deadline = exportResourceDeadline(options.signal, 15000);
  if (options.signal?.aborted) { deadline.close(); throw exportAbortError(); }
  try {
    await outboundPrivacy.assertResource();
    const response = await fetch(url.href, {
      method: 'GET', credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer', signal: deadline.signal
    });
    if (!response.ok) throw Object.assign(new Error('Snapshot resource download failed'), {
      code: 'EXPORT_RESOURCE_FETCH_FAILED'
    });
    parseRemoteFigureUrl(response.url || url.href, 'EXPORT_INVALID_RESOURCE_URL');
    const sourceContentType = String(response.headers.get('content-type') || '')
      .split(';', 1)[0].trim().toLowerCase();
    const woff2Alias = kind === 'font' && /^(?:application\/font-woff2|application\/x-font-woff2)$/.test(sourceContentType);
    const contentType = woff2Alias ? 'font/woff2' : sourceContentType;
    const validType = kind === 'stylesheet' ? contentType === 'text/css'
      : /^(?:font\/(?:woff2?|ttf|otf)|application\/(?:font-woff|x-font-woff|x-font-ttf|x-font-opentype|vnd\.ms-fontobject))$/.test(contentType);
    if (!validType) throw Object.assign(new Error('Snapshot resource returned an unexpected type'), {
      code: 'EXPORT_RESOURCE_TYPE'
    });
    if (Number(response.headers.get('content-length')) > limit) {
      throw Object.assign(new Error('Snapshot resource is too large'), { code: 'EXPORT_RESOURCE_TOO_LARGE' });
    }
    const reader = response.body?.getReader?.();
    if (!reader) throw Object.assign(new Error('Snapshot resource stream unavailable'), { code: 'EXPORT_RESOURCE_FETCH_FAILED' });
    const chunks = [];
    let size = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > limit) {
          await reader.cancel();
          throw Object.assign(new Error('Snapshot resource is too large'), { code: 'EXPORT_RESOURCE_TOO_LARGE' });
        }
        chunks.push(next.value);
      }
    } finally { reader.releaseLock(); }
    if (!size) throw Object.assign(new Error('Snapshot resource is empty'), { code: 'EXPORT_RESOURCE_FETCH_FAILED' });
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    if (woff2Alias && (bytes[0] !== 0x77 || bytes[1] !== 0x4f || bytes[2] !== 0x46 || bytes[3] !== 0x32)) {
      throw Object.assign(new Error('Snapshot font bytes do not match WOFF2 MIME'), { code: 'EXPORT_RESOURCE_TYPE' });
    }
    return {
      ...(kind === 'stylesheet' ? { text: new TextDecoder().decode(bytes) }
        : { dataUrl: `data:${contentType};base64,${bytesToBase64(bytes)}` }),
      contentType, sourceUrl: response.url || url.href, byteLength: size
    };
  } catch (error) {
    deadline.abort();
    if (options.signal?.aborted) throw exportAbortError();
    if (error?.name === 'AbortError' || deadline.timedOut) throw Object.assign(new Error('Snapshot resource download timed out'), {
      code: 'EXPORT_RESOURCE_FETCH_TIMEOUT'
    });
    throw error;
  } finally { deadline.close(); }
}

async function fetchExportImageResource(message = {}, options = {}) {
  if (options.signal?.aborted) throw exportAbortError();
  const url = parseRemoteFigureUrl(message.url, 'EXPORT_INVALID_IMAGE_URL');
  const {partition, sameOrigin} = resourceAuthority(message,url);
  const anonymous = sameOrigin ? url.origin : partition;
  const cacheMode = message.requireExactSource !== true && ['read-only', 'read-write'].includes(message.cacheMode)
    ? message.cacheMode : 'none';
  const cacheOnly = message.cacheMode === 'read-only';
  const cacheReceipt = async record => {
    const bytes = record?.bytes instanceof Uint8Array ? record.bytes : new Uint8Array(record?.bytes || []);
    if (!bytes.length || record.byteLength !== bytes.length || record.cacheKey !== url.href) return null;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return { cacheKey: url.href, sourceUrl: record.sourceUrl || url.href, byteLength: bytes.length,
      sha256: Array.from(digest, value => value.toString(16).padStart(2, '0')).join('') };
  };
  if (cacheMode !== 'none') {
    try {
      const cached = await waitForExportImageCache(figureImageCache.get(url.href,anonymous), options.signal) ||
        (partition !== anonymous && await waitForExportImageCache(figureImageCache.get(url.href,partition),options.signal));
      const bytes = cached?.bytes instanceof Uint8Array
        ? cached.bytes : new Uint8Array(cached?.bytes || []);
      if (options.signal?.aborted) throw exportAbortError();
      const receipt = await cacheReceipt(cached);
      if (receipt) {
        if(message.tiffOnly === true && bytes.length > 20*1024*1024) throw Object.assign(new Error('TIFF_BYTES'),{code:'TIFF_BYTES'});
        return {
          dataUrl: `data:${cached.contentType};base64,${bytesToBase64(bytes)}`,
          contentType: cached.contentType,
          byteLength: bytes.length,
          httpStatus: cached.httpStatus || null,
          sourceUrl: cached.sourceUrl || url.href,
          cacheHit: true, cacheStored: true, cacheReceipt: receipt
        };
      }
    } catch (_) {
      if (options.signal?.aborted) throw exportAbortError();
      // A regular viewer can still fetch; restoration is strictly cache-only.
    }
  }
  if (cacheOnly) throw Object.assign(new Error('已保存原图不在本地缓存中。'), { code: 'FIGURE_IMAGE_CACHE_MISS' });
  const data = await fetchExportImageResourceUncached({
    ...message,
    url: url.href
  }, options);
  if (options.signal?.aborted) throw exportAbortError();
  let receipt = null;
  if (cacheMode === 'read-write' && data?.dataUrl) {
    const encoded = String(data.dataUrl).split(',', 2)[1] || '';
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    try {
      const scope = data.privateResponse ? partition : anonymous;
      await waitForExportImageCache(figureImageCache.put({ partition:scope, requestedSourceUrl: url.href,
        sourceUrl: data.sourceUrl || url.href, contentType: data.contentType, httpStatus: data.httpStatus, bytes }), options.signal);
      const readback = await waitForExportImageCache(figureImageCache.get(url.href,scope), options.signal);
      const savedBytes = readback?.bytes instanceof Uint8Array ? readback.bytes : new Uint8Array(readback?.bytes || []);
      if (readback?.sourceUrl === (data.sourceUrl || url.href) && readback?.contentType === data.contentType &&
          savedBytes.length === bytes.length && savedBytes.every((value, index) => value === bytes[index]))
        receipt = await cacheReceipt(readback);
    } catch (_) { /* The viewer may still display bytes; no saved receipt is claimed. */ }
    if (options.signal?.aborted) throw exportAbortError();
  }
  return { ...data, cacheHit: false, cacheStored: Boolean(receipt), cacheReceipt: receipt };
}

async function relayPdfFromPublisherTab(message = {}, sender = {}) {
  const senderUrl = String(sender?.url || '');
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.documentId || !Number.isInteger(sender.tab?.id) ||
      senderUrl.split(/[?#]/, 1)[0] !== chrome.runtime.getURL('pdf-reader.html')) {
    throw Object.assign(new Error('PDF_RELAY_UNTRUSTED_SENDER'), {
      code: 'PDF_RELAY_UNTRUSTED_SENDER'
    });
  }
  await outboundPrivacy.assertSources([senderUrl,message.sourceUrl,message.expectedParentUrl]);
  const sourceTabId = Number(message.sourceTabId);
  if (!Number.isInteger(sourceTabId) || sourceTabId < 0) {
    throw Object.assign(new Error('PDF_RELAY_SOURCE_TAB_REQUIRED'), {
      code: 'PDF_RELAY_SOURCE_TAB_REQUIRED'
    });
  }
  let sourceUrl;
  let uploadUrl;
  try {
    sourceUrl = new URL(String(message.sourceUrl || ''));
    uploadUrl = new URL(String(message.uploadUrl || ''));
  } catch (_) {
    throw Object.assign(new Error('PDF_RELAY_INVALID_URL'), {
      code: 'PDF_RELAY_INVALID_URL'
    });
  }
  if (sourceUrl.protocol !== 'https:' || !SciLLM.isMineruUploadUrl(uploadUrl.href)) {
    throw Object.assign(new Error('PDF_RELAY_HTTPS_REQUIRED'), {
      code: 'PDF_RELAY_HTTPS_REQUIRED'
    });
  }
  const sourceTab = await chrome.tabs.get(sourceTabId);
  const sourceTabUrl = new URL(String(sourceTab?.url || sourceTab?.pendingUrl || ''));
  if (sourceTabUrl.origin !== sourceUrl.origin) {
    throw Object.assign(new Error('PDF_RELAY_SOURCE_ORIGIN_MISMATCH'), {
      code: 'PDF_RELAY_SOURCE_ORIGIN_MISMATCH'
    });
  }
  const expectedParentUrl = SciLLM.normalizeTabDocumentUrl(message.expectedParentUrl);
  if (expectedParentUrl) {
    let expectedParent;
    try {
      expectedParent = new URL(expectedParentUrl);
    } catch (_) {
      expectedParent = null;
    }
    if (!expectedParent || expectedParent.origin !== sourceTabUrl.origin ||
        expectedParent.pathname !== sourceTabUrl.pathname) {
      throw Object.assign(new Error('PDF_RELAY_SOURCE_TAB_CHANGED'), {
        code: 'PDF_RELAY_SOURCE_TAB_CHANGED'
      });
    }
  }
  const maxBytes = Math.min(
    SciLLM.PDF_MINERU_MAX_FILE_BYTES,
    Math.max(1, Math.floor(Number(message.maxBytes) || SciLLM.PDF_MINERU_MAX_FILE_BYTES))
  );
  const [{ result } = {}] = await chrome.scripting.executeScript({
    target: { tabId: sourceTabId },
    world: 'ISOLATED',
    func: async (publisherPdfUrl, signedUploadUrl, byteLimit) => {
      function fail(code, details = {}) {
        return { success: false, code, ...details };
      }
      try {
        await outboundPrivacy.assertSources([senderUrl,message.sourceUrl,message.expectedParentUrl,publisherPdfUrl]);
        const sourceResponse = await fetch(publisherPdfUrl, {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
          redirect: 'error'
        });
        if (!sourceResponse.ok) {
          return fail('PDF_RELAY_SOURCE_HTTP', { status: sourceResponse.status });
        }
        const announcedSize = Number(sourceResponse.headers.get('content-length')) || 0;
        if (announcedSize > byteLimit) {
          return fail('PDF_RELAY_FILE_TOO_LARGE', { size: announcedSize });
        }
        const reader = sourceResponse.body?.getReader();
        if (!reader) return fail('PDF_RELAY_SOURCE_EMPTY');
        const chunks = []; let size = 0;
        try {
          while (true) {
            const part = await reader.read(); if (part.done) break;
            size += part.value.byteLength;
            if (size > byteLimit) { await reader.cancel(); return fail('PDF_RELAY_FILE_TOO_LARGE', { size }); }
            chunks.push(part.value);
          }
        } finally { reader.releaseLock(); }
        const bytes = await new Blob(chunks).arrayBuffer();
        if (!bytes.byteLength || bytes.byteLength > byteLimit) {
          return fail(
            bytes.byteLength ? 'PDF_RELAY_FILE_TOO_LARGE' : 'PDF_RELAY_EMPTY_FILE',
            { size: bytes.byteLength }
          );
        }
        const signature = new Uint8Array(bytes, 0, Math.min(5, bytes.byteLength));
        if (signature.length < 5 || signature[0] !== 0x25 || signature[1] !== 0x50 ||
            signature[2] !== 0x44 || signature[3] !== 0x46 || signature[4] !== 0x2d) {
          return fail('PDF_RELAY_NOT_PDF', {
            contentType: String(sourceResponse.headers.get('content-type') || '')
          });
        }
        await outboundPrivacy.assertSources([senderUrl,message.sourceUrl,message.expectedParentUrl,signedUploadUrl]);
        const uploadResponse = await fetch(signedUploadUrl, {
          method: 'PUT', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
          body: bytes
        });
        if (!uploadResponse.ok) {
          return fail('PDF_RELAY_UPLOAD_HTTP', { status: uploadResponse.status });
        }
        return {
          success: true,
          size: bytes.byteLength,
          sourceStatus: sourceResponse.status,
          uploadStatus: uploadResponse.status
        };
      } catch (error) {
        return fail('PDF_RELAY_NETWORK_FAILED', {
          message: String(error?.message || error || 'PDF_RELAY_NETWORK_FAILED')
        });
      }
    },
    args: [sourceUrl.href, uploadUrl.href, maxBytes]
  });
  if (!result?.success) {
    const error = new Error(String(result?.message || result?.code || 'PDF_RELAY_FAILED'));
    error.code = String(result?.code || 'PDF_RELAY_FAILED');
    error.details = result || null;
    throw error;
  }
  return {
    byteLength: Math.max(0, Number(result.size) || 0),
    sourceTabId,
    sourceUrl: sourceUrl.href
  };
}

const independentPageTools = SciLLM.createPageToolsService({
  chromeApi: chrome,
  getSnapshot: nonce => actionPopupTabSnapshots.get(nonce),
  ensureContent: (tabId, options) => SciLLM.ensureContentScriptForActivation(chrome, tabId, options),
  getShortcutKey: async () => SciLLM.normalizeKeyboardShortcuts(
    (await SciLLM.loadSettings(portableSettingsStorage)).keyboardShortcuts
  ).semanticFind
});
const standaloneSemanticFind = SciLLM.createSemanticFindLauncher({
  chromeApi: chrome,
  isEnabled: async () => (await independentPageTools.read()).semantic,
  getShortcutKey: async () => SciLLM.normalizeKeyboardShortcuts(
    (await SciLLM.loadSettings(portableSettingsStorage)).keyboardShortcuts
  ).semanticFind,
  ensureContent: (tabId, options) => SciLLM.ensureContentScriptForActivation(chrome, tabId, options)
});

const journalMetrics = BrevessJournalIndex.createService({
  load: async url => {
    await outboundPrivacy.assertSources([url]);
    return BrevessJournalIndex.download(url);
  }
});
const journalDirectory = BrevessJournalDirectory.createService({
  load: async () => {
    await outboundPrivacy.assertSources([BrevessJournalDirectory.url,BrevessJournalDirectory.files]);
    return BrevessJournalDirectory.download();
  }
});
const citationCounts = BrevessCitations.createService({
  load: async keys => {
    await outboundPrivacy.assertSources([BrevessCitations.endpoint]);
    return BrevessCitations.download(keys);
  }
});
async function handleCitations(message, sender) {
  const page = String(sender.url || '').split(/[?#]/)[0], {items,mode} = message;
  const search = page === chrome.runtime.getURL('popup.html');
  if (sender.id !== chrome.runtime.id || !(search || ['workbench/index.html','literature-radar/index.html'].some(path => page === chrome.runtime.getURL(path))) ||
      !['read','update'].includes(mode) || !Array.isArray(items) || items.length > BrevessCitations.limit ||
      items.some(item => !BrevessCitations.clause(item?.key) || !Array.isArray(item.origins) || item.origins.length > 64 ||
        item.origins.some(s => typeof s !== 'string' || s.length > 300 || !/^https?:\/\/[^/?#@]+$|^file:\/\/$/.test(s)))) return {denied:true};
  const preference = search ? 'brevessCitationsSearch' : 'brevessCitationsLibrary';
  const settings = await chrome.storage.local.get(['brevessJournalMetricsEnabled',preference]);
  if (settings.brevessJournalMetricsEnabled === false) return {disabled:true};
  const online = search ? settings[preference] !== false : settings[preference] === true;
  const allowed = await Promise.all(items.map(async item => {
    if (!online || (search && !item.origins.length)) return false;
    try { await outboundPrivacy.assertSources([BrevessCitations.endpoint,...item.origins]); return true; }
    catch { return false; }
  }));
  return citationCounts(items.map(x => x.key),mode === 'update',allowed);
}

async function handleJournalMetrics(message, sender) {
  const page = String(sender.url || '').split(/[?#]/)[0];
  const { items, mode } = message;
  const settings = page === chrome.runtime.getURL('options.html');
  if (sender.id !== chrome.runtime.id ||
      !(settings || ['popup.html', 'workbench/index.html', 'literature-radar/index.html'].some(path => page === chrome.runtime.getURL(path))) ||
      !(mode === 'read' || mode === 'update' || (mode === 'force' && settings)) ||
      !Array.isArray(items) || items.length > 500 || items.some(item =>
        typeof item?.journal !== 'string' || item.journal.length > 500 || !Array.isArray(item.issns) ||
        item.issns.length > 8 || item.issns.some(id => typeof id !== 'string' || id.length > 12))) return { denied:true };
  const { brevessJournalMetricsEnabled } = await chrome.storage.local.get('brevessJournalMetricsEnabled');
  if (brevessJournalMetricsEnabled === false) return { disabled:true };
  const profiles = page === chrome.runtime.getURL('workbench/index.html') && message.profiles === true;
  const oa = profiles && message.doaj === true;
  const rules = await outboundPrivacy.current();
  const offline = rules.blockAll || rules.strictLocal;
  const [result,directory] = await Promise.all([
    journalMetrics(items,mode,offline,profiles), oa ? journalDirectory(mode,offline) : null
  ]);
  if (profiles) result.profiles.forEach((profile,i) => {
    if (oa) profile.doaj = BrevessJournalDirectory.lookup(directory.data,profile,items[i].journal);
    delete profile.ids;
  });
  if (oa) {
    result.doajAt = directory.data?.at;
    result.doajFailed = directory.failed;
    result.due ||= directory.due;
  }
  if (mode !== 'read' && result.updatedAt && !result.failed && !result.offline) {
    await chrome.storage.local.set({ brevessJournalMetricsUpdatedAt:result.updatedAt });
  }
  return result;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (typeof message?.type === 'string' && message.type.startsWith('WEB_RETENTION_')) {
    SciLLM.keepAliveUntil(webRetention.handle(message, sender), chrome).then(
      data => sendResponse({success:true, data}),
      failure => sendResponse({success:false, error:{code:failure.code || 'WEB_RETENTION_UNAVAILABLE'}}));
    return true;
  }
  if (message?.type === 'BREVESS_PAGE_ACCESS_GET') {
    if (sender.id !== chrome.runtime.id || !Number.isInteger(sender.tab?.id)) return false;
    // Resolve the browser-owned top-level URL, including for cross-origin
    // frames. No caller-supplied URL or linkage between tabs is exposed.
    chrome.tabs.get(sender.tab.id).then(tab => BrevessPageAccess.read(tab.url))
      .then(mode => sendResponse({mode}), () => sendResponse({mode:'all'}));
    return true;
  }
  if (message?.type === 'BREVESS_CITATIONS') {
    SciLLM.keepAliveUntil(handleCitations(message,sender), chrome).then(sendResponse,
      () => sendResponse({failed:true}));
    return true;
  }
  if (message?.type === 'BREVESS_JOURNAL_METRICS') {
    SciLLM.keepAliveUntil(handleJournalMetrics(message, sender), chrome).then(sendResponse,
      () => sendResponse({ failed:true }));
    return true;
  }
  if (message?.type === 'BREVESS_VIDEO_PUBLICATION') {
    BrevessVideoPublication.resolve(message, sender, chrome, outboundPrivacy).then(
      published => sendResponse({published}), () => sendResponse({published:null}));
    return true;
  }
  if (message?.type === 'BREVESS_SELECTION_TRANSLATION') {
    credentialStorageReady.then(() => SciLLM.createSelectionTranslationRoutes({storage:chrome.storage.local}).handle(message,sender))
      .then(data => sendResponse({success:true,data}), error => sendResponse({success:false,error:{code:error?.code}}));
    return true;
  }
  if (message?.type === 'BREVESS_SELECTION_LOOKUP') {
    SciLLM.handleSelectionLookup(message, sender, chrome, outboundPrivacy).then(
      data => sendResponse({success:true, data}),
      error => sendResponse({success:false, error:error.message}));
    return true;
  }
  if (message?.type === 'BREVESS_OPEN_TRANSLATOR_SETUP') {
    if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
        !/^https?:\/\//i.test(sender.url || '') || typeof message.pageId !== 'string' || message.pageId.length > 160) return false;
    const url = chrome.runtime.getURL('core/browser-translation-setup.html') + '#' + encodeURIComponent(message.pageId);
    chrome.tabs.create({url, openerTabId:sender.tab.id, windowId:sender.tab.windowId}).then(
      () => sendResponse({success:true}), () => sendResponse({success:false}));
    return true;
  }
  if (message?.type === 'BREVESS_LOCAL_HTML_CHECKPOINT') {
    BrevessSafariHtmlCheckpoint.htmlCheckpoint(message, sender).then(data => sendResponse({success:true, data}),
      error => sendResponse({success:false, error:{code:error.code || 'TRANSLATION_CONTEXT_STALE'}}));
    return true;
  }
  if (['BREVESS_OUTBOUND_PERMISSION','BREVESS_WORKBENCH_AGENT_DISPATCH','BREVESS_ARTICLE_AGENT_DISPATCH'].includes(message?.type)) {
    return handleOutboundPermission(message,sender,sendResponse);
  }
  if (message?.type === 'GENERATE_PDF_NAVIGATION_OUTLINE') {
    if (sender.id !== chrome.runtime.id || String(sender.url || '').split(/[?#]/)[0] !== chrome.runtime.getURL('popup.html')) {
      sendResponse({success:false, error:'请从 BREVESS 侧栏发起大纲生成'}); return false;
    }
    const job = (async () => {
      const tab = await chrome.tabs.get(message.tabId);
      if (tab.url !== message.url || !tab.url.startsWith(chrome.runtime.getURL('pdf-reader.html') + '?')) throw Error('PDF 页面已切换');
      const task = await llmRouter.createWebReadingTask({profileId: message.profileId,sources:[tab.url]});
      return BrevessNavigationOutline.generate(message, task);
    })();
    SciLLM.keepAliveUntil(job, chrome).then(rows => sendResponse({success:true, rows}),
      error => sendResponse({success:false, error:error.message || 'PDF 大纲生成失败'}));
    return true;
  }
  if (message?.type === 'BREVESS_AGENT_MANAGER') {
    return agentConnectionManager.onMessage(message, sender, sendResponse);
  }
  if (message?.type === 'BREVESS_DOCUMENT_AGENT_CALL') {
    SciLLM.keepAliveUntil(handleRoutedMessage(message, sender), chrome).then(sendResponse)
      .catch(error => sendResponse({success:false,error:{code:error.code || 'DOCUMENT_HOST_FAILED'}}));
    return true;
  }
  if (message?.type === 'OFFLINE_ARTICLE_GET_SNAPSHOT' || message?.type === 'OFFLINE_READER_START_READING') {
    const ownBase = chrome.runtime.getURL('');
    const readerSender = sender?.id === chrome.runtime.id && sender.frameId === 0 &&
      SciLLM.parseOfflineArticleReaderUrl(sender.url, ownBase);
    const panelSender = sender?.id === chrome.runtime.id &&
      String(sender.url || '').split(/[?#]/)[0] === chrome.runtime.getURL('popup.html');
    const tabId = readerSender ? sender.tab?.id : panelSender ? Number(message.tabId) : null;
    if (!Number.isInteger(tabId) || message.type === 'OFFLINE_READER_START_READING' && !readerSender) {
      sendResponse({ success: false, error: { code: 'OFFLINE_READER_SENDER_FORBIDDEN', message: '无法连接这篇离线文献，请从本机历史重新打开。' } });
      return false;
    }
    const opening = message.type === 'OFFLINE_READER_START_READING' ? beginToolbarSidePanelOpen(sender.tab) : null;
    chrome.tabs.get(tabId).then(async tab => {
      const expectedUrl = readerSender ? normalizedWarmUrl({ url: sender.url }) : String(message.readerUrl || '');
      if (!expectedUrl) throw Object.assign(new Error('离线文献已切换，请重新打开'), { code: 'OFFLINE_READER_CHANGED' });
      const result = await readOfflineArticleForTab(tab, expectedUrl, Boolean(readerSender && message.includeAssets));
      if (message.type === 'OFFLINE_READER_START_READING') return activateOfflineArticleReaderAndOpenSidePanel(tab, opening);
      return result;
    }).then(data => sendResponse({ success: true, data }))
      .catch(error => sendResponse({ success: false, error: { code: /^OFFLINE_[A-Z_]+$/.test(error?.code || '') ? error.code : 'OFFLINE_READER_UNAVAILABLE',
        message: '离线文献的保存记录暂不可用，请从本机历史重新打开。' } }));
    return true;
  }
  if (independentPageTools.handles(message?.type)) {
    SciLLM.keepAliveUntil(independentPageTools.handle(message, sender), chrome).then(sendResponse);
    return true;
  }
  if (ttsRouter.handles(message?.type)) {
    SciLLM.keepAliveUntil(ttsRouter.handle(message, sender), chrome).then(sendResponse);
    return true;
  }
  if (['USER_DATA_DIRECTORY_NATIVE_STATUS', 'USER_DATA_DIRECTORY_NATIVE_BIND',
    'LOCAL_READING_LIBRARY_OPEN_DIRECTORY'].includes(message?.type)) {
    SciLLM.keepAliveUntil(workspaceDirectoryController.handle(message, sender), chrome)
      .then(data => sendResponse({ success: true, data }))
      .catch(error => sendResponse({ success: false, error: SciLLM.publicWorkspaceDirectoryError(error) }));
    return true;
  }
  if (standaloneSemanticFind.handles(message?.type)) {
    SciLLM.keepAliveUntil(standaloneSemanticFind.handle(message, sender), chrome).then(sendResponse);
    return true;
  }
  if (message?.type === 'LIBRARY_HTML_START_READING') {
    const reader = SciLLM.parseLibraryHtmlReaderUrl?.(sender?.url, chrome.runtime.getURL(''));
    if (!reader || sender?.id !== chrome.runtime.id || sender?.frameId !== 0 || !Number.isInteger(sender?.tab?.id)) {
      sendResponse({ success: false, error: { code: 'LIBRARY_HTML_CONTEXT_STALE' } }); return false;
    }
    const tab = { ...sender.tab, url: sender.url };
    const opening = beginToolbarSidePanelOpen(tab);
    libraryHtmlOwnerGuard(sender)().then(() => activateTabAndOpenSidePanel(tab, opening))
      .then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: { code: error.code || 'LIBRARY_HTML_UNAVAILABLE' } }));
    return true;
  }
  if (message?.type === 'PDF_READER_START_READING' && sender.id === chrome.runtime.id &&
      sender.tab?.id && String(sender.url || '').startsWith(chrome.runtime.getURL('pdf-reader.html')) &&
      SciLLM.isPdfReaderUrl(sender.url)) {
    const readerTab = { ...sender.tab, url: sender.url };
    const opening = beginToolbarSidePanelOpen(readerTab);
    SciLLM.resolveOwnPdfReaderSenderTab(chrome, sender)
      .then(currentTab => activateTabAndOpenSidePanel(currentTab, opening))
      .then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: { message: error.message } }));
    return true;
  }
  if (message?.type === 'BREVESS_MCP_OPEN_LOCAL_PDF') {
    const workbenchPath = chrome.runtime.getURL('workbench/index.html');
    const senderPath = String(sender?.url || '').split(/[?#]/u)[0];
    const trusted = sender?.id === chrome.runtime.id && sender?.frameId === 0 &&
      senderPath === workbenchPath;
    if (!trusted) {
      sendResponse({ success: false, error: {
        code: 'MCP_PDF_SENDER_FORBIDDEN',
        message: 'Only the BREVESS Workbench may open a local PDF through MCP'
      } });
      return false;
    }
    let fileUrl = '';
    try {
      const parsed = new URL(String(message.fileUrl || ''));
      if (parsed.protocol !== 'file:' || !/\.pdf$/iu.test(decodeURIComponent(parsed.pathname))) {
        throw new Error('not a local PDF');
      }
      fileUrl = parsed.href;
    } catch (_) {
      sendResponse({ success: false, error: {
        code: 'MCP_PDF_FILE_URL_INVALID',
        message: 'A file:// PDF URL is required'
      } });
      return false;
    }
    const readerUrl = SciLLM.createPdfReaderUrl(
      chrome.runtime.getURL.bind(chrome.runtime), fileUrl, String(message.title || '')
    );
    if (!readerUrl) {
      sendResponse({ success: false, error: {
        code: 'MCP_PDF_READER_URL_FAILED',
        message: 'Unable to construct the PDF reader URL'
      } });
      return false;
    }
    SciLLM.keepAliveUntil(chrome.tabs.create({ url: readerUrl, active: true }), chrome)
      .then(tab => sendResponse({ success: true, data: {
        opened: true, fileUrl, readerUrl, tabId: Number.isSafeInteger(tab?.id) ? tab.id : null,
        title: String(message.title || '')
      } }))
      .catch(error => sendResponse({ success: false, error: {
        code: 'MCP_PDF_OPEN_FAILED',
        message: String(error?.message || 'Unable to open the local PDF')
      } }));
    return true;
  }
  if (message?.type === 'SEMANTIC_FIND_OPEN_SETTINGS') {
    const owner = trustedOriginProgressTarget(sender, chrome.runtime.id);
    if (!owner) {
      sendResponse({
        success: false,
        error: {
          code: 'SEMANTIC_FIND_OWNER_UNAVAILABLE',
          message: 'Semantic find settings require a trusted document owner'
        }
      });
      return false;
    }
    SciLLM.keepAliveUntil(chrome.tabs.create({
      url: chrome.runtime.getURL('options.html#page=models&task=semantic_find')
    }), chrome).then(tab => sendResponse({
      success: true,
      data: { opened: true, tabId: Number.isSafeInteger(tab?.id) ? tab.id : null }
    })).catch(error => sendResponse({
      success: false,
      error: {
        code: 'SEMANTIC_FIND_SETTINGS_OPEN_FAILED',
        message: String(error?.message || 'Unable to open semantic find settings')
      }
    }));
    return true;
  }
  if (semanticFindService.handles(message?.type)) {
    SciLLM.keepAliveUntil(
      semanticFindService.handle(message, sender),
      chrome
    ).then(sendResponse).catch(error => sendResponse({
      success: false,
      error: {
        code: String(error?.code || 'SEMANTIC_FIND_FAILED'),
        message: String(error?.message || 'Semantic find failed')
      }
    }));
    return true;
  }
  if (message?.type === 'LLM_FOUNDATION_STATUS') {
    sendResponse({
      success: true,
      data: {
        version: chrome.runtime.getManifest().version,
        categoryIds: Object.keys(SciLLM.createAdaptiveCategoryCatalog()),
        providerReady: true,
        adaptiveReadingReady: true
      }
    });
    return false;
  }

  if (message?.type === 'QUICK_SETUP_OPEN') {
    const page = String(sender?.url || '').split(/[?#]/)[0];
    const fromAction = page === chrome.runtime.getURL('action-popup.html');
    if (!fromAction && (sender?.id !== chrome.runtime.id || sender.frameId !== 0 ||
        !['options.html', 'popup.html'].some(path => page === chrome.runtime.getURL(path)))) {
      sendResponse({ success: false, error: { code: 'QUICK_SETUP_OWNER_INVALID' } }); return false;
    }
    if (page === chrome.runtime.getURL('options.html')) {
      onboardingController.begin({}).then(data => sendResponse({ success: true, data }))
        .catch(error => sendResponse({ success: false, error: { message: error.message } }));
      return true;
    }
    const tabs = fromAction
      ? actionPopupOwnerWindow(sender, message.windowId).then(windowId => chrome.tabs.query({ active: true, windowId }))
      : chrome.tabs.query({ active: true, lastFocusedWindow: true });
    tabs.then(found => openOnboardingForTab(found[0]))
      .then(data => sendResponse({ success: true, data }))
      .catch(() => sendResponse({ success: false, error: { message: '无法打开快速配置。' } }));
    return true;
  }

  if (message?.type === 'ONBOARDING_GET') {
    onboardingController.get()
      .then(data => {
        onboardingSnapshot = data;
        sendResponse({ success: true, data });
      })
      .catch(error => sendResponse({ success: false, error: { message: error.message } }));
    return true;
  }

  if (message?.type === 'SIDE_PANEL_DOCUMENT_READY' && sender.tab?.id) {
    const tab = {
      ...sender.tab,
      // Treat the browser-owned sender URL as authoritative. The payload is
      // only a fallback for older Chromium builds that omit it during pageshow.
      url: String(sender.tab.url || message.url || '')
    };
    SciLLM.isTabActivated(chrome.storage.session, tab).then(async activated => {
      if (activated) {
        activatedSidePanelTabIds.add(tab.id);
        await ensureGlobalSidePanelAvailability();
      }
      sendResponse({ success: true, activated, shouldArmRestore: false });
    }).catch(error => sendResponse({
      success: false,
      activated: false,
      error: error.message
    }));
    return true;
  }

  if (message?.type === 'ONBOARDING_SET_STEP') {
    onboardingController.setStep(message.step, message.status)
      .then(data => {
        onboardingSnapshot = data;
        sendResponse({ success: true, data });
      })
      .catch(error => sendResponse({ success: false, error: { message: error.message } }));
    return true;
  }

  if (message?.type === 'ONBOARDING_PREPARE_FINISH') {
    resolveOnboardingSourceTab(message.sourceTab || {}, sender.tab?.windowId)
      .then(async sourceTab => {
        if (!Number.isInteger(sourceTab?.tabId)) {
          return { prepared: false, reason: 'source-tab-missing' };
        }
        await ensureGlobalSidePanelAvailability();
        return { prepared: true, tabId: sourceTab.tabId };
      })
      .then(data => sendResponse({ success: true, data }))
      .catch(error => sendResponse({ success: false, error: { message: error.message } }));
    return true;
  }

  if (message?.type === 'ONBOARDING_RESTART') {
    resolveOnboardingSourceTab(message.sourceTab || {}, sender.tab?.windowId)
      .then(sourceTab => onboardingController.restart(sourceTab))
      .then(data => {
        onboardingSnapshot = data;
        sendResponse({ success: true, data });
      })
      .catch(error => sendResponse({ success: false, error: { message: error.message } }));
    return true;
  }

  if (message?.type === 'ONBOARDING_FINISH') {
    const sourceTab = message.sourceTab || {};
    const tabId = Number(sourceTab.tabId);
    const windowId = Number(sourceTab.windowId);
    if (!Number.isInteger(tabId)) {
      sendResponse({ success: true, data: { opened: false, reason: 'source-tab-missing' } });
      return false;
    }
    // Keep sidePanel.open in the completion click's user gesture. State is
    // already terminal before options.js enables this button.
    activatedSidePanelTabIds.add(tabId);
    // The global panel was enabled by ONBOARDING_PREPARE_FINISH before the
    // Finish button became clickable, so open() cannot race setOptions().
    const openPromise = chrome.sidePanel.open({ windowId });
    // Persist activation before focusing the source tab. Focusing fires
    // tabs.onActivated synchronously enough that the listener could otherwise
    // observe a stale inactive state and disable the panel we just opened.
    const activationPromise = chrome.tabs.get(tabId).then(currentTab =>
      SciLLM.markTabActivated(chrome.storage.session, currentTab)
    );
    const focusPromise = activationPromise.then(() =>
      chrome.tabs.update(tabId, { active: true })
    );
    const windowPromise = Number.isInteger(windowId) && chrome.windows?.update
      ? chrome.windows.update(windowId, { focused: true }) : Promise.resolve();
    Promise.all([openPromise, activationPromise, focusPromise, windowPromise])
      .then(([, activation]) => {
        chrome.runtime.sendMessage({ type: 'PANEL_TAB_ACTIVATED', activation }).catch(() => {});
        chrome.tabs.sendMessage(tabId, { action: 'disarmSidePanelRestore' }).catch(() => {});
        // Let options.js close its own tab after this response arrives. Closing
        // the sender here can destroy the message channel before completion.
        sendResponse({
          success: true,
          data: { opened: true, tabId, settingsTabId: sender.tab?.id || null }
        });
      })
      .catch(error => sendResponse({ success: false, error: { message: error.message } }));
    return true;
  }

  if (message?.type === 'BREVESS_OPEN_FIGURE_CHAT') {
    if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
        !sender.documentId || !/^https?:\/\//i.test(sender.url || '')) return false;
    // Open while the click still carries a gesture. Bind only to the browser's
    // current top frame, never a tab or URL supplied in the message.
    const tab = {id:sender.tab.id, windowId:sender.tab.windowId, url:sender.url};
    const opening = beginToolbarSidePanelOpen(tab);
    handleToolbarAction(tab, opening, sender.documentId)
      .then(() => sendResponse({success:true}), () => sendResponse({success:false}));
    return true;
  }
  if (message?.type === 'SIDE_PANEL_RESTORE_FROM_USER_GESTURE' && sender.tab?.id) {
    const tabId = sender.tab.id;
    Promise.all([
      ensureGlobalSidePanelAvailability(),
      chrome.sidePanel.open({ windowId: sender.tab.windowId })
    ]).then(() => {
      activatedSidePanelTabIds.add(tabId);
      chrome.tabs.sendMessage(tabId, { action: 'disarmSidePanelRestore' }).catch(() => {});
      sendResponse({ success: true });
    }).catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message?.type === 'R20_WORKBENCH_SURFACE_CHANGED') {
    const base = chrome.runtime.getURL('workbench/index.html');
    if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || sender.url?.split(/[?#]/)[0] !== base) return false;
    (async () => {
      const [context] = await chrome.runtime.getContexts({contextTypes:['TAB'], documentIds:[sender.documentId]});
      if (context?.frameId !== 0 || context.tabId < 0 || context.documentUrl.split(/[?#]/)[0] !== base) return;
      const tab = await chrome.tabs.get(context.tabId);
      await repairLegacyTabSidePanelOptions({...tab, url:tab.url || sender.url});
    })().then(()=>sendResponse({success:true}),()=>sendResponse({success:false}));
    return true;
  }
  if(message?.type==='R20_OPEN_WORKBENCH_AGENT'){
    const tabId=sender.tab?.id??message.tabId, windowId=sender.tab?.windowId??message.windowId;
    if(sender?.id!==chrome.runtime.id||sender.frameId!==undefined&&sender.frameId!==0||!r20WorkbenchTab({url:sender.url})||!Number.isInteger(tabId)||tabId<0||!Number.isInteger(windowId)||windowId<0){sendResponse({success:false,error:{code:'WORKBENCH_AGENT_OWNER_INVALID'}});return false;}
    const ownerTab={id:tabId,windowId,url:sender.url};
    const opening=beginToolbarSidePanelOpen(ownerTab);handleToolbarAction(ownerTab,opening,sender.documentId).then(()=>sendResponse({success:true})).catch(e=>sendResponse({success:false,error:{code:e.code||'WORKBENCH_AGENT_OPEN_FAILED'}}));return true;
  }
  if (message?.type === 'ACTION_POPUP_GET_STATE') {
    actionPopupPublicState(sender, message.windowId)
      .then(data => sendResponse({ success: true, data }))
      .catch(error => sendResponse({
        success: false,
        error: { code: 'ACTION_POPUP_STATE_FAILED', message: String(error?.message || error) }
      }));
    return true;
  }

  if (message?.type === 'ACTION_POPUP_START_READING') {
    const nonce = String(message.nonce || '');
    const snapshot = actionPopupTabSnapshots.get(nonce);
    actionPopupTabSnapshots.delete(nonce);
    const tab = snapshot?.tab;
    const fresh = snapshot && Date.now() - snapshot.createdAt <= ACTION_POPUP_SNAPSHOT_TTL_MS;
    if (!fresh || Number(message.tabId) !== tab?.id || !actionPopupReadableTab(tab)) {
      sendResponse({
        success: false,
        error: { code: 'ACTION_POPUP_TAB_CHANGED', message: '当前标签页已经变化，请重新打开菜单。' }
      });
      return false;
    }
    const panelOpen = beginToolbarSidePanelOpen(tab);
    if (!panelOpen) {
      sendResponse({
        success: false,
        error: { code: 'ACTION_POPUP_OPEN_FAILED', message: '无法打开研读侧栏。' }
      });
      return false;
    }
    handleToolbarAction(tab, panelOpen, snapshot.documentId, snapshot.nativePdf)
      .then(data => sendResponse({ success: true, data: { opened: true, ...data } }))
      .catch(error => sendResponse({
        success: false,
        error: {
          code: String(error?.code || 'ACTION_POPUP_OPEN_FAILED'),
          message: String(error?.message || '无法打开研读侧栏。')
        }
      }));
    return true;
  }

  if (message?.type === 'SIDE_PANEL_ACTIVATE_CURRENT_TAB') {
    const tabId = Number(message.tabId);
    chrome.tabs.get(tabId).then(async tab => {
      let currentUrl = SciLLM.normalizeTabDocumentUrl(tab?.url || tab?.pendingUrl);
      const expectedUrl = SciLLM.normalizeTabDocumentUrl(message.url);
      if (!currentUrl) {
        const state = await chrome.tabs.sendMessage(tabId, {
          action: 'getPdfWorkspaceState'
        }).catch(() => null);
        const readerUrl = SciLLM.normalizeTabDocumentUrl(state?.readerUrl);
        if (state?.pdfMode === true && SciLLM.isPdfReaderUrl(readerUrl)) {
          tab = {
            ...tab,
            url: readerUrl,
            pendingUrl: readerUrl,
            title: String(tab?.title || '文献 PDF')
          };
          currentUrl = readerUrl;
        }
      }
      if (!tab?.id || (expectedUrl && expectedUrl !== currentUrl)) {
        const error = new Error('SIDE_PANEL_TAB_CHANGED');
        error.code = 'SIDE_PANEL_TAB_CHANGED';
        throw error;
      }
      const extensionPage = currentUrl.startsWith(chrome.runtime.getURL(''));
      if (extensionPage && !SciLLM.isPdfReaderUrl(currentUrl) &&
          !SciLLM.parseOfflineArticleReaderUrl(currentUrl, chrome.runtime.getURL(''))) {
        const error = new Error('SIDE_PANEL_UNSUPPORTED_TAB');
        error.code = 'SIDE_PANEL_UNSUPPORTED_TAB';
        throw error;
      }
      const nativePdf = await SciLLM.isBrowserPdfTab(chrome, tab);
      let freshTab = await chrome.tabs.get(tabId);
      let freshUrl = SciLLM.normalizeTabDocumentUrl(freshTab?.url || freshTab?.pendingUrl);
      if (!freshUrl) {
        const state = await chrome.tabs.sendMessage(tabId, { action: 'getPdfWorkspaceState' }).catch(() => null);
        const readerUrl = SciLLM.normalizeTabDocumentUrl(state?.readerUrl);
        if (state?.pdfMode === true && SciLLM.isPdfReaderUrl(readerUrl)) {
          freshTab = { ...freshTab, url: readerUrl, pendingUrl: readerUrl };
          freshUrl = readerUrl;
        }
      }
      if (freshTab?.id !== tab.id || freshTab?.windowId !== tab.windowId || freshUrl !== currentUrl) {
        const error = new Error('SIDE_PANEL_TAB_CHANGED');
        error.code = 'SIDE_PANEL_TAB_CHANGED';
        throw error;
      }
      tab = freshTab;
      if (message.confirmedNonLiterature !== true && !nativePdf &&
          !SciLLM.parseOfflineArticleReaderUrl(currentUrl, chrome.runtime.getURL('')) &&
          (await BrevessReadingFocusController.preview(tab)).type !== 'paper') {
        const error = new Error('请先确认是否在此网页开启研读侧栏。');
        error.code = 'SIDE_PANEL_CONFIRMATION_REQUIRED';
        throw error;
      }
      return activateTabFromOpenSidePanel(tab, nativePdf);
    }).then(data => sendResponse({ success: true, data }))
      .catch(error => sendResponse({
        success: false,
        error: {
          code: String(error?.code || 'SIDE_PANEL_ACTIVATION_FAILED'),
          message: String(error?.message || 'SIDE_PANEL_ACTIVATION_FAILED')
        }
      }));
    return true;
  }

  if (message?.type === 'PDF_BROWSER_SESSION_UPLOAD') {
    SciLLM.keepAliveUntil(relayPdfFromPublisherTab(message, sender), chrome)
      .then(data => sendResponse({ success: true, data }))
      .catch(error => sendResponse({
        success: false,
        error: {
          code: String(error?.code || 'PDF_RELAY_FAILED'),
          message: String(error?.message || 'PDF_RELAY_FAILED'),
          details: error?.details || null
        }
      }));
    return true;
  }

  if (message?.type === 'ABBREVIATION_MEMORY_GET') {
    loadGlobalAbbreviationMemory()
      .then(async memory => {
        let signature;
        if (['en-zh', 'zh-en'].includes(message.glossaryDirection)) {
          const [source, target] = message.glossaryDirection.split('-');
          const index = BrevessTranslationGlossary.compile(memory, source === 'zh');
          signature = await BrevessTranslationGlossary.signature(index, source, target);
        }
        sendResponse({ success: true, data: { memory, ...(signature ? { signature } : {}) } });
      })
      .catch(error => sendResponse({
        success: false,
        error: { code: 'ABBREVIATION_MEMORY_GET_FAILED', message: error.message }
      }));
    return true;
  }

  if (message?.type === 'ABBREVIATION_MEMORY_MERGE') {
    mergeGlobalAbbreviationEntries(message.entries, {
      incrementSupport: message.incrementSupport === true,
      replaceTermFields: message.replaceTermFields === true,
      importedAt: new Date().toISOString()
    }).then(data => sendResponse({ success: true, data }))
      .catch(error => sendResponse({
        success: false,
        error: { code: 'ABBREVIATION_MEMORY_MERGE_FAILED', message: error.message }
      }));
    return true;
  }

  if (message?.type === 'ABBREVIATION_MEMORY_MUTATE') {
    mutateGlobalAbbreviationEntry(message.mutation)
      .then(data => sendResponse({ success: true, data }))
      .catch(error => sendResponse({
        success: false,
        error: {
          code: String(error?.code || 'ABBREVIATION_MEMORY_MUTATION_FAILED'),
          message: String(error?.message || 'ABBREVIATION_MEMORY_MUTATION_FAILED')
        }
      }));
    return true;
  }

  if (message?.type === 'LOCAL_READING_LIBRARY_QUERY') {
    const authorizeLibraryQuery = async () => {
      if (sender?.id !== chrome.runtime.id) throw Object.assign(new Error('LIBRARY_SENDER_INVALID'), {code:'LIBRARY_SENDER_INVALID'});
      const url = new URL(sender.url || '');
      if (url.pathname === '/workbench/index.html') await getRuntimeWorkbenchBridge().authorize(sender);
      else if (!['options.html', 'popup.html', 'action-popup.html'].some(path => {
        const allowed = new URL(chrome.runtime.getURL(path));
        return url.protocol === allowed.protocol && url.host === allowed.host && url.pathname === allowed.pathname;
      })) throw Object.assign(new Error('LIBRARY_SENDER_INVALID'), {code:'LIBRARY_SENDER_INVALID'});
    };
    SciLLM.keepAliveUntil(authorizeLibraryQuery().then(async () => {
      if (Object.hasOwn(message,'readingEvidence')) {
        if (new URL(sender.url).pathname !== '/workbench/index.html' || new URL(sender.url).search) {
          throw Object.assign(new Error('LIBRARY_SENDER_INVALID'), {code:'LIBRARY_SENDER_INVALID'});
        }
        const response = await SciLLM.searchLibraryReadings({store:articleWorkspaceStore, documents:documentStore,
          local:chrome.storage.local, collect:SciLLM.collectLibraryReadingSources}, message.readingEvidence);
        await getRuntimeWorkbenchBridge().authorize(sender);
        return response;
      }
      return SciLLM.queryLocalReadingLibrary(await loadLocalReadingLibrary(), {
        kind: message.kind,
        abbreviationId: message.abbreviationId,
        query: message.query,
        scope: message.scope,
        tags: message.tags,
        tagMode: message.tagMode,
        page: message.page,
        pageSize: message.pageSize
      });
    }), chrome)
      .then(data => sendResponse({ success: true, data }))
      .catch(error => sendResponse({
        success: false,
        error: {
          code: String(error?.code || 'LOCAL_READING_LIBRARY_QUERY_FAILED'),
          message: String(error?.message || 'LOCAL_READING_LIBRARY_QUERY_FAILED')
        }
      }));
    return true;
  }

  if (['EXPORT_BEGIN_OPERATION', 'EXPORT_CANCEL_OPERATION', 'EXPORT_CANCEL_RESOURCE'].includes(message?.type)) {
    try {
      if (message.type === 'EXPORT_BEGIN_OPERATION') {
        const record = scopedBackgroundExport(message, sender);
        if (record?.controller.signal.aborted) throw exportAbortError();
        sendResponse({ success: true });
      } else sendResponse(cancelBackgroundExport(message, sender));
    } catch (error) { sendResponse({ success: false, error: exportPublicError(error) }); }
    return false;
  }

  if (['EXPORT_DECODE_TIFF_RESOURCE', 'EXPORT_FETCH_IMAGE_RESOURCE', 'EXPORT_FETCH_SNAPSHOT_RESOURCE', 'EXPORT_RESOLVE_IMAGE_CANDIDATES'].includes(message?.type)) {
    SciLLM.keepAliveUntil(runBackgroundExportResource(message, sender), chrome)
      .then(data => sendResponse({ success: true, data }))
      .catch(error => sendResponse({ success: false, error: exportPublicError(error, 'EXPORT_IMAGE_FETCH_FAILED') }));
    return true;
  }

  if (message?.type === 'WEB_FIGURE_PANEL_EDITS') {
    const {figureId,fingerprint}=message.binding || {};
    const {labels,edit}=message;
    if (sender?.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 ||
        !/^(?:https?|file):/.test(sender.url || '') || !/^[a-z0-9_-]{1,100}$/i.test(figureId || '') ||
        !/^[a-f0-9]{64}-[1-9][0-9]{0,4}x[1-9][0-9]{0,4}$/.test(fingerprint || '') ||
        !Array.isArray(labels) || labels.length>26 || !labels.every(l=>/^[A-Z]$/.test(l))) {
      sendResponse({error:'网页 Panel 校正来源无效'}); return false;
    }
    const readEdits=async()=>{
      // The content script never receives extension storage access. Derive
      // the namespace from Chrome's sender and store only normalized boxes.
      const url=new URL(sender.url); url.hash='';
      if (url.href !== message.binding.pageUrl) throw Error('当前网页已切换');
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(url.href))),
        n=>n.toString(16).padStart(2,'0')).join('');
      const prefix='webPanelRect.v1:'+hash+':'+figureId+':'+fingerprint+':';
      if (edit) {
        const {x,y,width,height}=edit.rect || {};
        if (!labels.includes(edit.label) || ![x,y,width,height].every(Number.isFinite) || x<0 || y<0 ||
            width<=0 || height<=0 || x+width>1.000001 || y+height>1.000001) throw Error('网页 Panel 边界无效');
        const cuts=edit.cuts || [];
        const {polygon,additions} = edit;
        if (!SciLLM.PdfPanelEvidence.validCuts(cuts) || !SciLLM.PdfPanelEvidence.validOutline(polygon,additions)) throw Error('网页 Panel 校正范围无效');
        await chrome.storage.local.set({[prefix+edit.label]:{x,y,width,height,cuts:cuts.map(({x,y,width,height})=>({x,y,width,height})),...(polygon ? {polygon:polygon.map(({x,y})=>({x,y})),additions:(additions||[]).map(({x,y,width,height})=>({x,y,width,height}))} : {}),preserveMask:edit.preserveMask===true}});
      }
      const stored=await chrome.storage.local.get(labels.map(l=>prefix+l));
      return {rects:Object.fromEntries(labels.filter(l=>stored[prefix+l]).map(l=>[l,stored[prefix+l]]))};
    };
    readEdits().then(sendResponse,e=>sendResponse({error:e.message})); return true;
  }

  if (message?.type === 'WEB_FIGURE_PANEL_ANALYZE') {
    const job = message.job;
    if (sender?.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 ||
        !/^(?:https?|file):/.test(sender.url || '') || !job ||
        typeof job.raster !== 'string' || !job.raster.startsWith('data:image/png;base64,') ||
        job.raster.length > 17 * 1024 * 1024 ||
        !Array.isArray(job.expected) || job.expected.length > 26 || !job.expected.every(x => /^[A-Z]$/.test(x)) ||
        !['', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].includes(job.direct) ||
        ![job.sourceWidth,job.sourceHeight].every(n => Number.isSafeInteger(n) && n > 0 && n <= 65535)) {
      sendResponse({error:'网页图像来源或尺寸无效'}); return false;
    }
    SciLLM.keepAliveUntil(providerFetch.ensureDocument().then(() =>
      chrome.runtime.sendMessage({target:'brevess-web-panel-worker',job})), chrome)
      .then(result => sendResponse(result || {error:'Panel 分析器不可用'}), e => sendResponse({error:e.message}));
    return true;
  }

  if (message?.type === 'FIGURE_RESOLVE_IMAGE_CANDIDATES') {
    SciLLM.keepAliveUntil(resolveFigureImageCandidates({ ...message, resourceOwnerUrl: sender.url, resourceOwnerDocument: sender.documentId }), chrome)
      .then(data => sendResponse({ success: true, data }))
      .catch(error => sendResponse({
        success: false,
        error: {
          code: String(error?.code || 'FIGURE_VIEWER_FETCH_FAILED'),
          message: String(error?.message || '无法解析 Figure 大图链接')
        }
      }));
    return true;
  }

  if (message?.type === 'ZOTERO_IMPORT_ENHANCED_SNAPSHOT') {
    SciLLM.keepAliveUntil(runBackgroundZoteroExport(message, sender), chrome)
      .then(data => sendResponse({ success: true, data }))
      .catch(error => sendResponse({ success: false, error: exportPublicError(error, 'ZOTERO_IMPORT_FAILED') }));
    return true;
  }

  if (ROUTED_MESSAGE_TYPES.has(message?.type)) {
    const reverseState = {
      startedAt: Date.now(),
      localCodex: false,
      tokenUsageWrites: [],
      tokenUsageEvents: []
    };
    const onProgress = createRoutedLlmProgressTransport(
      message, sender, reverseState
    );
    const onFigureCheckpoint = message?.type === 'LLM_ANALYZE_FIGURES'
      ? checkpoint => persistOriginFigureCheckpoint(message, sender, checkpoint)
      : null;
    const onWorkspaceCommitGuard = new Set([
      'ARTICLE_WORKSPACE_SAVE_ASSET',
      'ARTICLE_WORKSPACE_CONFIRM_STAGED_ASSET',
      'ARTICLE_WORKSPACE_FIGURE_SAVE_STATUS',
      'ARTICLE_WORKSPACE_FINALIZE_STAGED_ASSET',
      'ARTICLE_WORKSPACE_ABORT_STAGED_ASSET',
      'ARTICLE_WORKSPACE_COMPENSATE_STAGED_ASSET'
    ]).has(message?.type) && message?.commitGuardKind === 'figure_retry'
      ? binding => persistOriginWorkspaceCommitGuard(message, sender, binding)
      : null;
    const run = payload => SciLLM.keepAliveUntil(handleRoutedMessage(
      payload, sender, onProgress, reverseState, onFigureCheckpoint, onWorkspaceCommitGuard
    ), chrome);
    const reply = message.aiReceipt && sender?.id === chrome.runtime.id
      ? SciLLM.receiveAiWithReceipt(message, sender, run)
      : run(message);
    reply.then(sendResponse, () => sendResponse({ success:false, error:{
      code:'BACKGROUND_TASK_INTERRUPTED', message:'后台任务意外中断，请核对已保存的内容。'
    } }));
    return true;
  }

  return false;
});

// RADAR-001: rebuild alarms on worker activation and resume due literature checks.
BrevessRadar.installRadarBackground({ fetch:async (url,options) => {await outboundPrivacy.assertSources([String(url)]);return fetch(url,options);}, keepAlive: task => SciLLM.keepAliveUntil(task, chrome) });

importScripts('core/reading-focus-model.js','core/reading-focus-classifier.js','core/reading-focus-background.js','core/web-reading-core.js','core/web-reading-background.js','core/page-storage-policy.js','core/workspace-storage.js');
const BrevessExperimentSharedStore=BrevessWebReading.createStore({store:articleWorkspaceStore,workspaceApi:SciLLM,directorySync});
importScripts('core/web-retention.js');
const webRetention = BrevessWebRetention.create({
  browser:chrome, store:articleWorkspaceStore, documents:documentStore, api:SciLLM, directory:directorySync,
  catalog:() => (libraryHtmlCatalogStore ||= BrevessLibraryCatalog.createLibraryCatalogStore()).read(),
  projects:() => getRuntimeWorkbenchStore().listProjects(),
  usage:tokenUsageStore, coordinate:coordinateOpenArticleWorkspaceTabs, safety:BrevessWorkspaceStorage,
  withNoteDeletion:llmRouter.withNoteDeletion, active:url => BrevessExperimentSharedStore.isActive(url),
  withDocumentLock:(id, operation) => SciLLM.withDocumentArchiveLock(indexedDB, id, operation)
});
webRetention.install();
const BrevessWebReadingController=BrevessWebReading.createWebController({browser:chrome,core:BrevessWebReading,focus:BrevessReadingFocusController,persistence:BrevessExperimentSharedStore,createTask:options=>llmRouter.createWebReadingTask(options),deletePaper:(m,tab,legacy)=>BrevessWorkspaceStorage.deletePaper({browser:chrome,clearCurrent:webRetention.clearCurrent,legacy,store:articleWorkspaceStore,directory:directorySync,documentStore,api:SciLLM,coordinate:coordinateOpenArticleWorkspaceTabs,withNoteDeletion:llmRouter.withNoteDeletion},m,tab)});
BrevessWebReadingController.register();

importScripts('web-filters-general/schema.js','web-filters-general/model.js','web-filters-general/background.js','web-filters-general/research.js','web-filters-general/pdf-research-source.js','web-filters-general/multitab.js','web-filters-general/ux-context.js','web-filters-general/filter-agent.js','web-filters-general/ux-background.js','web-filters-general/reading-modules.js','web-filters-general/reading-pubmed.js','web-filters-general/reading-background.js','web-filters-general/generalization.js');
globalThis.WFGUX_CONTENT_FILES=['schema.js','engine.js','reading-modules.js','reading-pubmed.js','reading-page.js','ux-page.js','ux-entry.js'].map(f=>'web-filters-general/'+f);
const BrevessGeneralBroker=WFGBackground.install({browser:chrome,createTask:options=>llmRouter.createWebReadingTask(options)});
const BrevessMultiController=WFGMulti.install({browser:chrome,broker:BrevessGeneralBroker,persistence:BrevessExperimentSharedStore,core:BrevessWebReading,store:articleWorkspaceStore,classify:async tab=>(await BrevessReadingFocusController.preview(tab)).type,createTask:options=>llmRouter.createWebReadingTask(options)});
const BrevessUXController=WFGUX.install({browser:chrome,broker:BrevessGeneralBroker,multi:BrevessMultiController,createTask:options=>llmRouter.createWebReadingTask(options)});
globalThis.BrevessReadingModulesController=WFGReadingBackground.install({browser:chrome,getLegacy:()=>BrevessUXController.legacy});

importScripts('core/r20-agent-broker.js','core/workbench-agent-connections.js','core/workbench-agent-api.js');
importScripts('core/reading-agent-tools.js','core/reading-job-controller.js','core/reading-pack.js','core/export-bundle.js','core/reading-agent-background.js');
const readingAgentController = BrevessReadingAgent.installReadingAgentBackground({
  browser: chrome, authorize: sender => getRuntimeWorkbenchBridge().authorize(sender),
  router: llmRouter, directory: directorySync,
  ensureContent: tab => SciLLM.ensureContentScriptForActivation(chrome, tab.id, {expectedUrl: tab.url}),
  keepAlive: task => SciLLM.keepAliveUntil(task, chrome)
});
