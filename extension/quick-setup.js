/* Uses options.html's existing credential boundary and the normal directory store. */
(function (root) {
  'use strict';
  let leavePage;
  const riskKey = 'brevessAiPrivacyAcknowledgementV1';
  const validRisk = value => value?.version === 1 && value.acknowledged === true &&
    Number.isSafeInteger(value.updatedAt) && value.updatedAt > 0;
  async function call(message) {
    const result = await chrome.runtime.sendMessage(message);
    if (!result?.success) throw Object.assign(new Error(result?.error?.message || '操作未完成，请重试。'), result?.error);
    return result.data;
  }
  root.BrevessQuickSetup = {
    open: async () => activateSettingsPage('quick-setup'),
    async maybeOpen() {
      if (location.hash) return;
      const state = await call({ type: 'ONBOARDING_GET' });
      if (!state.acknowledged && !state.startedAt && !location.hash) await this.open();
    }
  };
  root.addEventListener('brevess-settings-pagechange', event => {
    if (event.detail.page !== 'quick-setup') { leavePage?.(); return; }
    const container = document.getElementById('focus-quick-setup');
    if (container && !container.firstElementChild) void mount(container);
  });

  async function mount(container) {
    const host = document.createElement('div');
    host.id = 'quickSetup';
    host.innerHTML = `
      <form id="qsForm">
        <section class="qs-section" aria-labelledby="qsFolderTitle">
          <div class="qs-heading"><span class="qs-number" aria-hidden="true">1</span><h2 id="qsFolderTitle">本地保存位置</h2></div>
          <div class="qs-directory"><div><p id="qsDirectoryName">当前浏览器</p><p class="qs-hint" id="qsDirectoryHint">选择文件夹可同步高亮和笔记。</p></div><div class="qs-directory-actions"><button id="qsChooseDirectory" type="button" class="qs-secondary" disabled>选择文件夹</button><button id="qsOtherDirectory" type="button" class="qs-text" hidden>另选文件夹</button></div></div>
        </section>
        <section class="qs-section" aria-labelledby="qsIdentityTitle">
          <div class="qs-heading"><span class="qs-number" aria-hidden="true">2</span><h2 id="qsIdentityTitle">研究者身份</h2></div>
          <p class="qs-hint qs-identity-hint">可多选研究领域，用于设置身份提示词和推荐常用笔记模板。高亮类别由阅读情境决定。</p>
          <div id="qsIdentityFields"></div>
        </section>
        <section class="qs-section qs-reading-choice" aria-labelledby="qsChoiceTitle">
          <div class="qs-heading"><span class="qs-number" aria-hidden="true">3</span><h2 id="qsChoiceTitle">是否接入 AI</h2></div>
          <table class="qs-capabilities"><caption>阅读功能对照</caption>
            <thead><tr><th scope="col">功能</th><th scope="col">手动阅读</th><th scope="col">接入大模型</th></tr></thead>
            <tbody id="qsCapabilityRows"></tbody>
          </table>
          <div class="qs-choice-actions"><button id="qsLater" type="button" class="qs-secondary" disabled>暂不接入，开始手动阅读</button><button id="qsConnect" type="button" class="qs-primary" aria-haspopup="dialog" aria-controls="qsModelConfig" aria-expanded="false" disabled>接入 AI</button></div>
          <p class="qs-hint qs-app-path"><button type="button" class="qs-inline" id="qsAppsOnly">连接本机 Agent</button> · 可使用已登录的客户端</p>
          <p id="qsExistingConnection" class="qs-hint" hidden>已有模型连接。选择手动阅读会暂停 AI，并保留已存密钥。</p>
        </section>
        <fieldset id="qsModelConfig" class="qs-model-config" hidden disabled><legend>大模型连接</legend>
          <div class="qs-fields">
            <label class="qs-field">服务商<span class="qs-provider"><img id="qsProviderIcon" alt="" hidden><select id="qsProvider" aria-label="服务商" disabled></select></span></label>
            <label class="qs-field">模型<input id="qsModel" class="qs-input" list="qsModels" required autocomplete="off" spellcheck="false" placeholder="选择或输入模型名称"><datalist id="qsModels"></datalist></label>
            <label class="qs-field qs-wide" id="qsEndpointField" hidden>API 地址<input id="qsEndpoint" class="qs-input" type="url" placeholder="https://api.example.com/v1" autocomplete="off" spellcheck="false"></label>
            <label class="qs-field qs-wide">API Key<span class="qs-key"><input id="qsKey" class="qs-input" type="password" autocomplete="off" spellcheck="false" placeholder="粘贴 API Key"><button id="qsToggleKey" type="button" aria-label="显示 API Key" aria-pressed="false">显示</button></span></label>
          </div>
          <p class="qs-hint qs-key-help" id="qsKeyHelp" hidden>API Key 是 DeepSeek 提供的调用密钥。<a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener noreferrer">去 DeepSeek 获取密钥 ↗</a></p>
          <p class="qs-hint qs-destination" id="qsDestination"></p>
          <footer class="qs-footer"><button id="qsSubmit" type="submit" class="qs-primary" disabled>测试连接并完成</button></footer>
        </fieldset>
        <p id="qsStatus" class="qs-status" role="status" aria-live="polite">正在读取配置…</p>
      </form>
      <dialog id="qsPrivacyDialog" aria-labelledby="qsPrivacyTitle" aria-describedby="qsPrivacyIntro">
        <h2 id="qsPrivacyTitle" tabindex="-1">AI 信息隐私与安全声明</h2>
        <p id="qsPrivacyIntro">调用 AI 时，BREVESS 会将本次任务需要的论文正文、图注或图片，以及相关提问、身份提示词和填写要求，发送给你选择的服务商或自定义接口。请确认这些内容适合发送，避免提交敏感或未获授权的数据。</p>
        <p>API Key 保存在本机扩展存储中，测试和调用时用于向所选接口鉴权。连接测试使用合成文本。含凭据的迁移文件请妥善保管。</p>
        <p>服务商按其政策处理收到的数据。请自行判断提交内容的风险并承担相应责任。</p>
        <p id="qsPrivacyStatus" class="qs-status" role="status"></p>
        <div class="qs-dialog-actions"><button id="qsDecline" type="button" class="qs-secondary">返回</button><button id="qsConsent" type="button" class="qs-primary">我已了解并同意，继续配置</button></div>
      </dialog>
      <section id="qsSuccess" class="qs-success" hidden aria-labelledby="qsSuccessTitle">
        <div class="qs-check" aria-hidden="true">✓</div><h1 id="qsSuccessTitle">可以开始了。</h1><p class="qs-intro">配置已保存，之后可随时在设置中修改。</p>
        <dl class="qs-summary"><div><dt>保存位置</dt><dd id="qsSavedFolder"></dd></div><div><dt>模型连接</dt><dd id="qsSavedModel"></dd></div></dl>
        <p class="qs-hint" id="qsReadyHint"></p>
        <button id="qsOpenAgents" class="qs-secondary qs-agent-link" type="button">连接本机应用</button>
        <p id="qsFinishStatus" class="qs-status" role="status" aria-live="polite"></p>
        <footer class="qs-footer"><button id="qsFullSettings" class="qs-text" type="button">查看完整设置</button><button id="qsStart" class="qs-primary" type="button">开始使用</button></footer>
      </section>`;
    container.append(host);
    const $ = id => host.querySelector('#' + id);
    const identity = root.SciLLM.mountResearcherIdentityEditor($('qsIdentityFields'), 'qsReader', {
      editTemplate: id => {
        replaceHash('#page=notes&template=' + encodeURIComponent(id));
        openResearcherTemplateEditor(id);
      }
    });
    const capabilityRows = [
      ['网页与本地 PDF 阅读、原文导航', true],
      ['学科正则高亮、原文摘录与图注浏览', true],
      ['按学科手写、保存及导出笔记', true],
      ['AI 填写笔记与生成引用', false],
      ['论文问答、摘要与模型翻译', false],
      ['AI 图解与证据分析', false]
    ];
    for (const [label, manual] of capabilityRows) {
      const row = document.createElement('tr');
      const name = document.createElement('th'); name.scope = 'row'; name.textContent = label; row.append(name);
      for (const available of [manual, true]) {
        const cell = document.createElement('td');
        const mark = document.createElement('span'); mark.setAttribute('aria-hidden', 'true'); mark.textContent = available ? '✓' : '—';
        const accessible = document.createElement('span'); accessible.className = 'qs-sr-only'; accessible.textContent = available ? '可用' : '需连接大模型';
        cell.dataset.available = String(available); cell.append(mark, accessible); row.append(cell);
      }
      $('qsCapabilityRows').append(row);
    }
    let busy = false, ready = false, retry = false, directory = null, directoryReady = false;
    let settings, choices = [], selected = '', sourceTab = {}, prepared = false;
    let profileId = '', existing = null, currentChoiceId = '', panelAuthorized = false, confirming = false;
    const drafts = new Map();
    const notice = (text, tone = '') => { $('qsStatus').textContent = text; $('qsStatus').dataset.tone = tone; };
    function setBusy(value) {
      busy = value;
      host.querySelectorAll('#qsForm button, #qsForm input, #qsForm select, #qsForm textarea').forEach(el => { el.disabled = value || !ready; });
      $('qsModelConfig').disabled = value || !panelAuthorized;
      $('qsSubmit').textContent = value ? '正在处理…' : retry ? '重新测试' : '测试连接并完成';
      $('qsForm').setAttribute('aria-busy', String(value));
    }
    function renderDirectory() {
      $('qsDirectoryName').textContent = directory?.name || '当前浏览器';
      $('qsDirectoryName').title = directory?.name || '';
      $('qsDirectoryHint').textContent = directoryReady ? '已授权 · 文件保存到此目录的 Brevess 文件夹' : directory ? '文件先保存在浏览器中。需要同步到此目录时，可点「授权文件夹」。' : '高亮与笔记先保存在此浏览器。选择文件夹可将资料同步到本地磁盘。';
      $('qsChooseDirectory').textContent = directoryReady ? '更改' : directory ? '授权文件夹' : '选择文件夹';
      $('qsOtherDirectory').hidden = !directory || directoryReady;
    }
    function choice() { return choices.find(item => item.id === $('qsProvider').value); }
    function rememberDraft() {
      if (selected) drafts.set(selected, { model: $('qsModel').value, key: $('qsKey').value, endpoint: $('qsEndpoint').value, profileId, existing });
    }
    function renderProvider() {
      const item = choice(); if (!item) return;
      selected = item.id;
      $('qsKeyHelp').hidden = selected !== 'deepseek';
      const draft = drafts.get(selected);
      existing = draft?.existing || null;
      profileId = draft?.profileId || `profile_setup_${crypto.randomUUID().replaceAll('-', '_')}`;
      $('qsModel').value = draft?.model ?? item.defaultModel;
      $('qsKey').value = draft?.key || '';
      $('qsKey').type = 'password'; $('qsToggleKey').textContent = '显示'; $('qsToggleKey').setAttribute('aria-pressed', 'false'); $('qsToggleKey').setAttribute('aria-label', '显示 API Key');
      $('qsKey').placeholder = existing?.config?.hasApiKey ? '已保存密钥；留空继续使用' : '粘贴 API Key';
      $('qsKey').required = !existing?.config?.hasApiKey;
      $('qsEndpoint').value = draft?.endpoint ?? item.baseUrl ?? '';
      // A previously customized endpoint stays visible, never disguised as official.
      $('qsEndpointField').hidden = !item.custom && !(existing?.config?.baseUrl);
      $('qsEndpoint').required = item.custom;
      $('qsModels').replaceChildren(...(item.models || []).map(model => new Option(model, model)));
      const brand = root.SciLLM.getProviderBrand({ providerId: item.providerId, config: item.config || {} });
      $('qsProviderIcon').hidden = !brand;
      if (brand) $('qsProviderIcon').src = brand.src;
      updateDestination();
    }
    function updateDestination() {
      const item = choice(); if (!item) return;
      const endpoint = $('qsEndpoint').value.trim() || item.host;
      let destination = endpoint;
      try { destination = new URL(endpoint).host; } catch (_) {}
      $('qsDestination').textContent = `连接至 ${destination || '你填写的 API 地址'} · 测试仅发送合成文本`;
    }
    async function saveRisk() {
      const commit = () => chrome.storage.local.set({ [riskKey]: { version: 1, acknowledged: true, updatedAt: Date.now() } });
      if (navigator.locks) await navigator.locks.request(riskKey, commit); else await commit();
    }
    let storageListener;
    let edited = false;
    host.addEventListener('input', () => { edited = true; });
    leavePage = () => {
      if (busy || (edited && !$('qsForm').hidden)) return;
      if (storageListener) chrome.storage.onChanged.removeListener(storageListener);
      host.remove();
      leavePage = null;
    };
    const privacy = $('qsPrivacyDialog');
    function closeModelPanel() {
      panelAuthorized = false;
      $('qsModelConfig').hidden = true;
      $('qsModelConfig').disabled = true;
      $('qsKey').value = '';
      drafts.forEach(draft => { draft.key = ''; });
      $('qsConnect').setAttribute('aria-expanded', 'false');
      $('qsConnect').hidden = false;
    }
    function openModelPanel() {
      panelAuthorized = true;
      if (privacy.open) privacy.close();
      $('qsProvider').replaceChildren(...choices.map(item => new Option(item.label, item.id)));
      if (currentChoiceId) $('qsProvider').value = currentChoiceId;
      renderProvider();
      $('qsModelConfig').hidden = false;
      $('qsModelConfig').disabled = false;
      $('qsConnect').setAttribute('aria-expanded', 'true');
      $('qsConnect').hidden = true;
      $('qsProvider').focus();
    }
    $('qsConnect').addEventListener('click', async () => {
      if (!ready || busy || confirming || privacy.open || panelAuthorized) return;
      confirming = true;
      $('qsPrivacyStatus').textContent = '';
      // Use the same versioned, revocable acknowledgement as the full settings
      // page. This only opens the form. It never enables AI or sends a request.
      try {
        const acknowledged = await root.BrevessRiskGate.requireAcknowledgement().catch(() => false);
        if (!host.isConnected || busy) return;
        if (acknowledged) return openModelPanel();
        privacy.showModal();
        $('qsPrivacyTitle').focus();
      } finally { confirming = false; }
    });
    function dismissPrivacy() {
      if (confirming) return;
      privacy.close();
      $('qsConnect').focus();
    }
    $('qsDecline').addEventListener('click', dismissPrivacy);
    privacy.addEventListener('cancel', event => {event.preventDefault(); dismissPrivacy();});
    $('qsConsent').addEventListener('click', async event => {
      if (!event.isTrusted || !privacy.open || confirming || busy) return;
      confirming = true;
      $('qsConsent').disabled = true;
      $('qsDecline').disabled = true;
      try {
        await saveRisk();
        const risk = await chrome.storage.local.get(riskKey);
        if (!validRisk(risk[riskKey])) throw new Error('consent');
        openModelPanel();
      } catch (_) {
        $('qsPrivacyStatus').textContent = '未能保存隐私确认。请重试，或返回手动阅读。';
      } finally {
        confirming = false; $('qsConsent').disabled = false; $('qsDecline').disabled = false;
      }
    });
    async function progress(storageStatus, apiStatus) {
      await call({ type: 'ONBOARDING_SET_STEP', step: 'storage', status: storageStatus });
      const state = await call({ type: 'ONBOARDING_SET_STEP', step: 'api', status: apiStatus });
      sourceTab = state.sourceTab || {};
    }
    $('qsProvider').addEventListener('change', () => { rememberDraft(); renderProvider(); notice(''); });
    $('qsEndpoint').addEventListener('input', () => {
      // A saved key belongs to its saved destination. Changing that destination
      // requires explicit key entry, not silently forwarding the old credential.
      const changed = existing?.config?.hasApiKey && $('qsEndpoint').value.trim() !== String(existing.config.baseUrl || '').trim();
      $('qsKey').required = Boolean(changed || !existing?.config?.hasApiKey);
      $('qsKey').placeholder = changed ? '地址已更改，请重新填写对应密钥' : existing?.config?.hasApiKey ? '已保存密钥；留空继续使用' : '粘贴 API Key';
      updateDestination();
    });
    $('qsToggleKey').addEventListener('click', () => {
      const show = $('qsKey').type === 'password'; $('qsKey').type = show ? 'text' : 'password';
      $('qsToggleKey').textContent = show ? '隐藏' : '显示'; $('qsToggleKey').setAttribute('aria-pressed', String(show)); $('qsToggleKey').setAttribute('aria-label', show ? '隐藏 API Key' : '显示 API Key');
    });
    async function chooseDirectory(forcePicker = false) {
      if (busy) return;
      if (!window.showDirectoryPicker) { notice('此浏览器不支持文件夹授权，请使用最新版 Chrome 或 Edge。', 'error'); return; }
      setBusy(true); notice('请选择用于保存 BREVESS 资料的文件夹。');
      try {
        let handle = directory;
        if (handle && !directoryReady && !forcePicker) {
          const selected = await root.SciLLM.loadDirectoryHandle(indexedDB);
          if (!selected || !await selected.isSameEntry(handle)) {
            directory = selected;
            directoryReady = await root.SciLLM.directoryHandlePermission(selected) === 'granted';
            notice('保存位置已更改，请核对当前文件夹。');
            return;
          }
          const permission = await root.SciLLM.directoryHandlePermission(selected,
            () => selected.requestPermission({ mode: 'readwrite' }));
          if (permission !== 'granted') throw new Error(permission === 'unknown'
            ? '暂时无法检查文件夹，请重试。' : '未获得读写权限，请重试或选择其他文件夹。');
          handle = selected;
        } else {
          handle = await window.showDirectoryPicker({ id: 'sci-highlighter-user-data', mode: 'readwrite', startIn: 'documents' });
          if (await root.SciLLM.directoryHandlePermission(handle) !== 'granted') throw Error('新目录未授权，保存位置未改变。');
          await root.SciLLM.saveDirectoryHandle(indexedDB, handle);
        }
        root.dispatchEvent(new Event('brevess-directory-changed'));
        directory = handle;
        directoryReady = await root.SciLLM.directoryHandlePermission(handle) === 'granted';
        if (!directoryReady) throw new Error('文件夹已选择，尚未确认读写权限。');
        const result = await call({ type: 'USER_DATA_SYNC_NOW', drain: true });
        if (result.permission !== 'granted') {
          directoryReady = await root.SciLLM.directoryHandlePermission(handle) === 'granted';
          throw new Error('文件夹同步尚未完成，请稍后重试。');
        }
        await call({ type: 'ONBOARDING_SET_STEP', step: 'storage', status: 'completed' });
        if (result.failed || result.pendingCount) notice('文件夹已授权，部分文件尚待同步。可继续配置模型。');
        else notice('文件夹已就绪。', 'success');
      } catch (error) {
        notice(error.name === 'AbortError' ? '已取消选择，原有保存位置未改变。' : error.message, error.name === 'AbortError' ? '' : 'error');
      } finally { renderDirectory(); setBusy(false); }
    }
    $('qsChooseDirectory').addEventListener('click', () => chooseDirectory());
    $('qsOtherDirectory').addEventListener('click', () => chooseDirectory(true));
    async function finishSetup(apiStatus, model, hint) {
      $('qsSavedFolder').textContent = directoryReady ? directory.name : '当前浏览器';
      $('qsSavedModel').textContent = model;
      $('qsReadyHint').textContent = hint;
      $('qsOpenAgents').hidden = apiStatus !== 'completed';
      $('qsForm').hidden = true; $('qsSuccess').hidden = false;
      try {
        await progress(directoryReady ? 'completed' : 'skipped', apiStatus);
        const finish = await call({type:'ONBOARDING_PREPARE_FINISH', sourceTab});
        prepared = finish.prepared === true;
        if (!prepared) $('qsStart').textContent = '完成';
      } catch (_) { $('qsFinishStatus').textContent = '设置已保存。可从工具栏打开 BREVESS。'; }
      $('qsStart').focus();
    }
    $('qsForm').addEventListener('submit', async event => {
      event.preventDefault(); if (busy || !ready || !panelAuthorized || $('qsModelConfig').disabled) return;
      if (!identity.validate()) { notice('请填写研究者身份提示词。', 'error'); return; }
      const item = choice();
      const config = { ...(item.config || {}), model: $('qsModel').value.trim(), apiKey: $('qsKey').value.trim() };
      const endpoint = $('qsEndpoint').value.trim();
      if (endpoint) config.baseUrl = endpoint;
      if (endpoint) {
        let url; try { url = new URL(endpoint); } catch (_) {}
        if (!url || url.username || url.password || url.search || url.hash || !(url.protocol === 'https:' || url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
          notice('API 地址请使用 HTTPS；本机接口可使用 localhost 或 127.0.0.1。地址不能包含密钥或查询参数。', 'error'); $('qsEndpoint').focus(); return;
        }
      }
      setBusy(true); notice('正在测试连接… 网络中断时会自动重试一次。');
      try {
        const request = { type: 'LLM_QUICK_SETUP_SAVE', consentGranted: true,
          readerPrompt: identity.patch(),
          profile: { id: profileId, name: existing?.name || item.label, providerId: item.providerId, config } };
        const result = await call(request).catch(async error => {
          if (error.code !== 'NETWORK_ERROR' || !panelAuthorized) throw error;
          notice('暂时连不上服务，正在自动重试一次…');
          await new Promise(resolve => setTimeout(resolve, 900));
          return call(request);
        });
        // The settings transaction is already complete. Retrying guide bookkeeping
        // must never re-test, duplicate or replace this saved connection.
        existing = result.settings.profiles[profileId]; settings = result.settings;
        $('qsKey').value = ''; drafts.clear();
        await finishSetup('completed', item.label + ' · ' + config.model, '可使用手动阅读和支持的 AI 功能。');
      } catch (error) {
        const messages = { AI_PRIVACY_ACK_REQUIRED: '请重新确认隐私风险。', QUICK_SETUP_CHANGED: '此连接刚刚在另一窗口修改，请重新打开快速配置后再试。', QUICK_SETUP_DIRECTORY_REQUIRED: '文件夹权限已失效，请重新授权。', AUTH_INVALID: 'API Key 未通过验证，请检查密钥与服务商是否匹配。', UNAUTHORIZED: 'API Key 未通过验证，请检查密钥。', NETWORK_ERROR: item.custom ? '当前地址未响应。请核对地址或网络，输入已保留。' : '服务暂时未响应。已保留密钥和模型，请检查网络后点「重新测试」。', REQUEST_TIMEOUT: '连接超时，已保留输入，请稍后重试。', QUOTA_EXHAUSTED: '账户额度不足，请充值或切换服务商后重试。', RATE_LIMITED: '服务暂时限流，已保留输入，请稍后重试。', QUICK_SETUP_OWNER_CLOSED: '配置窗口已关闭，设置未提交。' };
        if (error.code === 'AI_PRIVACY_ACK_REQUIRED') closeModelPanel();
        retry = true;
        notice(messages[error.code] || '连接或保存未完成。请检查密钥、模型名称、账户额度和网络后重试。', 'error');
      } finally { setBusy(false); }
    });
    $('qsLater').addEventListener('click', async () => {
      if (!ready) { activateSettingsPage('models'); return; }
      if (busy) return; setBusy(true);
      try {
        if (!identity.validate()) { notice('请填写研究者身份提示词。', 'error'); return; }
        await call({type: 'LLM_UPDATE_PREFERENCES', preferences: {readerPrompt: identity.patch(), mode: 'regex', consentGranted: false}});
        closeModelPanel();
        await finishSetup('skipped', '手动阅读', '可手动高亮和记录笔记。需要 AI 时，可重新打开快速配置。');
      } catch (error) { notice(error.message || '未能保存，请重试。', 'error'); }
      finally { setBusy(false); }
    });
    $('qsStart').addEventListener('click', async () => {
      if (!prepared) { activateSettingsPage('models'); return; }
      $('qsStart').disabled = true;
      try { await call({ type: 'ONBOARDING_FINISH', sourceTab }); activateSettingsPage('models'); }
      catch (_) { $('qsFinishStatus').textContent = '设置已保存。请回到网页，点击工具栏中的 BREVESS 开始阅读。'; $('qsStart').disabled = false; prepared = false; $('qsStart').textContent = '完成'; }
    });
    function openApps() {
      activateSettingsPage('models');
      document.getElementById('externalAgentManage')?.click();
    }
    $('qsOpenAgents').addEventListener('click', openApps);
    $('qsAppsOnly').addEventListener('click', openApps);
    $('qsFullSettings').addEventListener('click', () => activateSettingsPage('models'));
    try {
      const [data, handle, state] = await Promise.all([
        call({ type: 'LLM_GET_SETTINGS' }), root.SciLLM.loadDirectoryHandle(indexedDB).catch(() => null), call({ type: 'QUICK_SETUP_OPEN' })
      ]);
      if (!host.isConnected) return;
      settings = data.settings;
      root.SciLLM.setInterfaceLanguage(settings.language);
      directory = handle; sourceTab = state.sourceTab || {};
      directoryReady = await root.SciLLM.directoryHandlePermission(handle) === 'granted';
      if (!host.isConnected) return;
      const hosts = { deepseek: 'https://api.deepseek.com', openai: 'https://api.openai.com', anthropic: 'https://api.anthropic.com', gemini: 'https://generativelanguage.googleapis.com' };
      choices = ['deepseek', 'openai', 'anthropic', 'gemini'].map(id => ({ id, providerId: id, ...data.providers[id], host: hosts[id] }));
      for (const preset of data.compatibleProviderPresets || []) if (preset.id !== 'custom') choices.push({ ...preset, id: `compatible:${preset.id}`, providerId: 'openai-compatible', host: preset.baseUrl, config: { presetId: preset.id, authHeader: preset.authHeader, authPrefix: preset.authPrefix, jsonMode: preset.jsonMode, supportsVision: preset.supportsVision } });
      choices.push({ id: 'custom', label: '自定义兼容接口', providerId: 'openai-compatible', defaultModel: '', custom: true, config: { presetId: 'custom', authHeader: 'Authorization', authPrefix: 'Bearer', jsonMode: true } });
      identity.load(settings.readerPrompt, settings.literatureNoteTemplates);
      // Reflect template changes while preserving the current identity draft.
      storageListener = (changes, area) => {
        if (area !== 'local') return;
        if (changes[riskKey] && !validRisk(changes[riskKey].newValue) && panelAuthorized) {
          closeModelPanel();
          notice('隐私确认已撤销。再次接入 AI 时请重新确认。');
          $('qsConnect').focus();
        }
        const saved = changes.sciLlmSettingsV2?.newValue;
        if (saved?.literatureNoteTemplates) identity.setTemplates(saved.literatureNoteTemplates);
      };
      chrome.storage.onChanged.addListener(storageListener);
      $('qsExistingConnection').hidden = data.llmReady !== true;
      const current = settings.profiles[settings.globalProfileId];
      let currentChoice = choices.find(item => item.providerId === current?.providerId && (item.providerId !== 'openai-compatible' || item.config.presetId === current.config?.presetId));
      if (current?.providerId === 'openai-compatible' && !currentChoice) currentChoice = choices.find(item => item.id === 'custom');
      if (current?.config?.hasApiKey && currentChoice) {
        drafts.set(currentChoice.id, { model: current.config.model, endpoint: current.config.baseUrl || '', profileId: settings.globalProfileId, existing: current });
        currentChoiceId = currentChoice.id;
      }
      renderDirectory(); ready = true; setBusy(false);
      notice('');
    } catch (_) {
      if (!host.isConnected) return;
      notice('配置读取失败，请重新选择「快速配置」重试。', 'error');
      $('qsLater').disabled = false; $('qsLater').textContent = '返回设置';
    }
  }
})(globalThis);
