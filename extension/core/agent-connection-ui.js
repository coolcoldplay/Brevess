(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;Object.assign(root.SciLLM ||= {},api);})(globalThis,function(){
  'use strict';
  const SETUP_PROMPT='请帮我配置当前 Agent 与 BREVESS 的连接。先从设置的“查看所有 Agent”选择当前客户端并取得匹配提示词；阅读 docs/AGENT_QUICK_CONNECT.md，保留已有配置、登录和研究资料，先备份再增量配置。完成后点击“配置并连接文献工具”，再从客户端真实调用 brevess.status、brevess.capabilities 和 library.query_global_library。分别报告浏览器连接、客户端读取和模型调用的真实状态，不以配置完成代替验收。凭据不要出现在聊天或报告；不要自动修改研究资料。';
  function parseAgentPairingLink(value, separateToken = '') {
    const invalid = () => Error('请核对本机 MCP 服务地址和配对令牌。');
    let url;
    try { url = new URL(String(value || '').trim()); } catch { throw invalid(); }
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) ||
        url.username || url.password || url.hash || !['/', '/connect'].includes(url.pathname)) throw invalid();
    let token = String(separateToken).trim();
    if (url.search) {
      // Older companions supplied a single link. Read it only inside extension settings.
      if (token || url.pathname !== '/connect' || url.searchParams.size !== 1 || !url.searchParams.has('token')) throw invalid();
      token = url.searchParams.get('token');
    }
    if (!token || token.length > 512 || /[\s\u0000-\u001f\u007f]/u.test(token)) throw invalid();
    return { server: url.origin, token };
  }
  function requestNativeAgentConnection(action,{runtime=globalThis.chrome?.runtime,timeoutMs=35000}={}){
    if(!['status','pair'].includes(action)||!runtime?.connectNative)return Promise.reject(Object.assign(Error('本地连接组件不可用'),{code:'AGENT_CONNECTION_NATIVE_UNAVAILABLE'}));
    return new Promise((resolve,reject)=>{
      let port,timer,settled=false;const requestId='agent-'+globalThis.crypto.randomUUID();
      const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);try{port?.disconnect();}catch{}if(error)reject(error);else resolve(value);};
      const fail=code=>Object.assign(Error(code),{code});
      timer=setTimeout(()=>finish(fail('AGENT_CONNECTION_TIMEOUT')),timeoutMs);
      try{
        port=runtime.connectNative('com.sci_reader.codex_bridge');
        port.onDisconnect.addListener(()=>{void runtime.lastError;finish(fail('AGENT_CONNECTION_NATIVE_UNAVAILABLE'));});
        port.onMessage.addListener(message=>{
          if(message?.requestId!==requestId)return;
          if(['agent.connection.error','host.error','error'].includes(message.type))return finish(fail(message.error?.code||'AGENT_CONNECTION_COMPONENT_UPDATE_REQUIRED'));
          if(message.type!=='agent.connection.'+action+'.result'||message.ok!==true||message.extensionId!==runtime.id)return finish(fail('AGENT_CONNECTION_RECEIPT_INVALID'));
          if(action==='pair'){
            let url;try{url=new URL(message.serverUrl);}catch{return finish(fail('AGENT_CONNECTION_RECEIPT_INVALID'));}
            if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.pathname!=='/'||url.search||url.hash||url.username||url.password||message.pairing?.protocol!=='brevess-mcp-bridge-v1'||typeof message.pairing.token!=='string'||!message.pairing.token||message.pairing.token.length>512||/[\s\u0000-\u001f]/u.test(message.pairing.token))return finish(fail('AGENT_CONNECTION_RECEIPT_INVALID'));
          }else if(message.pairing||!['not-started','ready'].includes(message.service))return finish(fail('AGENT_CONNECTION_RECEIPT_INVALID'));
          finish(null,message);
        });
        port.postMessage({type:'agent.connection.'+action,requestId});
      }catch{finish(fail('AGENT_CONNECTION_NATIVE_UNAVAILABLE'));}
    });
  }
  async function startCodexAgentLogin({ request, openTab }) {
    const login = await request({ type: 'CODEX_LOCAL_LOGIN_START', force: false });
    let url;
    try { url = new URL(String(login?.authUrl || '')); } catch {}
    if (!url || url.protocol !== 'https:' || !['auth.openai.com', 'chatgpt.com'].includes(url.hostname) || url.port || url.username || url.password) {
      throw Object.assign(Error('Invalid official Codex login URL'), { code: 'CODEX_PROVIDER_REJECTED' });
    }
    await openTab({ url: url.href });
  }

  // RC92 stored each mode separately. Never derive connection state from translated labels.
  function lastVerifiedAgentMode(client, tests = {}) {
    return (client === 'workbuddy' ? ['desktop','cli'] : ['cli'])
      .filter(mode => tests[mode]?.result === 'passed' && Number.isSafeInteger(tests[mode].checkedAt) && tests[mode].checkedAt > 0)
      .sort((a,b) => tests[b].checkedAt - tests[a].checkedAt)[0] || '';
  }
  function agentConnectionView(status, tested = false) {
    const state = status?.bridge?.state || 'unknown';
    const views = {
      connected: [tested ? '浏览器连接测试通过' : '浏览器已配对', tested ? '本机服务已响应。' : '在高级选项中查看文献工具状态。', tested ? 'success' : 'idle'],
      unpaired: ['尚未连接', '选择客户端，点击一键连接。首次安装本机组件可使用配置提示词。', 'idle'],
      waiting: ['正在恢复配对', '正在连接 BREVESS 文献总库。', 'idle'],
      blocked: ['隐私设置已暂停连接','请检查隐私与权限。','warning'],
      paused: ['连接已暂停', '点击连接并测试即可恢复，已保存的配对仍然有效。', 'idle'],
      connecting: ['正在连接', '正在等待本机服务响应。', 'busy'],
      multiple: ['请保留一个工作台', '关闭多余的 BREVESS 工作台标签页，再重新测试。', 'warning'],
      unauthorized: ['需要重新连接', '配对已失效，点击连接并测试可重新配对。', 'warning'],
      incompatible: ['文献工具握手失败', '本机服务的协议或连接回执不匹配。请核对服务地址，保存任务并退出旧连接，再重新配对。', 'warning'],
      offline: ['暂时未连接', '点击连接并测试可启动本机服务并重试。', 'warning'],
      disconnecting: ['正在断开', '请等待当前操作完成。', 'busy'],
      error: ['连接尚未确认', '请重新测试；仍未成功时，复制配置提示词让 Agent 修复。', 'warning'],
      unknown: ['正在读取连接状态', '稍候即可查看连接结果。', 'idle']
    };
    const [title, detail, tone] = views[state] || views.unknown;
    return { state, title, detail, tone };
  }

  // One explicit action owns startup, pairing, starting the library host and checking it.
  // A successful browser probe is not a claim that the selected external client
  // has discovered its MCP tools or that an official model account is signed in.
  async function connectAndTestAgent(options) {
    const progress = options.progress || (() => {});
    const alive = () => { if (options.signal?.aborted) throw Object.assign(Error('CANCELLED'), { code: 'CANCELLED' }); };
    const sleep = options.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
    const native = options.native || requestNativeAgentConnection;
    alive(); progress('正在检查连接…');
    let status = await options.status(); alive();
    if (['multiple','blocked'].includes(status?.bridge?.state)) return status;
    if(status?.bridge?.manual) {
      options={...options,manualPairing:true};
      if(status.bridge.state==='offline') {await options.reconnect(); alive(); status=await options.status();}
    }
    if (!options.manualPairing && !['connected', 'connecting', 'waiting', 'paused'].includes(status?.bridge?.state)) {
      progress('正在启动并配对…');
      const receipt = await native('pair'); alive();
      const config = { server: receipt.serverUrl, token: receipt.pairing.token };
      delete receipt.pairing;
      try { await options.pair(config); } finally { config.token = ''; }
      alive(); status = await options.status();
    }
    if (['paused','waiting'].includes(status?.bridge?.state)) {
      try { await options.reconnect(); }
      catch (error) {
        status=await options.status();alive();
        if(status?.bridge?.state!=='offline' || options.manualPairing)throw error;
      }
      alive();
    }
    const waitForHost = async (allowOfflineGrace = false) => {
      for (let i = 0; i < (options.pollAttempts ?? 60); i++) {
        status = await options.status(); alive();
        const state = status?.bridge?.state;
        const wakingUp = allowOfflineGrace && i < 6 && state === 'offline';
        if (!wakingUp && !['waiting', 'connecting'].includes(state) &&
            !(status?.bridge?.configured && ['unpaired', 'unknown'].includes(state))) break;
        progress('正在连接本机服务…'); await sleep(500); alive();
      }
    };
    await waitForHost(!options.manualPairing);
    if (status?.bridge?.state === 'offline' && !options.manualPairing) {
      progress('正在恢复本机服务…');
      const receipt = await native('pair'); alive();
      const config = { server: receipt.serverUrl, token: receipt.pairing.token }; delete receipt.pairing;
      try { await options.pair(config); } finally { config.token = ''; }
      alive(); await waitForHost(true);
    }
    if (status?.bridge?.state === 'connected') {
      progress('正在测试连接…'); await options.check(); alive();
      status = await options.status();
      if (status?.bridge?.state === 'offline' && !options.manualPairing) await waitForHost(true);
    }
    return status;
  }

  function componentNotice(code) {
    switch (code) {
      case 'AGENT_CONNECTION_COMPONENT_UPDATE_REQUIRED':
        return ['需要更新本机组件','当前组件无法列出应用。请安装与插件配套的版本，保留原来的浏览器插件。'];
      case 'AGENT_CONNECTION_NATIVE_BLOCKED':
        return ['浏览器不允许连接','请核对扩展来源和浏览器管理策略。请勿关闭安全防护或反复安装。'];
      case 'AGENT_CONNECTION_NATIVE_FAILED':
      case 'AGENT_INSTALLATION_MISMATCH':
        return ['本机组件没有启动','检查 Node.js 和组件是否仍在原位置。若移动过文件，可重新安装组件。'];
      case 'AGENT_CONNECTION_TIMEOUT':
        return ['检测超时','请先重新检测。若仍然超时，请检查本机应用是否可以正常启动。'];
      case 'AGENT_NOT_INSTALLED':
      case 'AGENT_CONNECTION_NATIVE_UNAVAILABLE':
        return ['没有检测到本机组件','每台电脑只需安装一次。已安装过？请确认使用了同一个系统账户。'];
      default:
        return ['暂时无法检测应用','请重新检测，仍未恢复时查看高级选项中的诊断代码。'];
    }
  }

  function buildCompanionPanel({add, dialog, primaryRow, doc, options, onDownload}) {
    const version = globalThis.chrome?.runtime?.getManifest?.().version_name || '';
    const release = globalThis.SciLLM.agentCompanionRelease(version);
    const platform = doc.defaultView.navigator?.userAgentData?.platform || doc.defaultView.navigator?.platform || '';
    const system = /^win/i.test(platform) ? 'Windows' : /^mac/i.test(platform) ? 'Mac' : '';
    const link = (node,url) => {
      node.target='_blank'; node.rel='noopener noreferrer'; node.href=url;
      return node;
    };
    const download = link(add('a', release.download ? `下载${system ? ' '+system+' ' : ''}组件` : '查找配套版本', primaryRow,
      'agent-download agent-primary'), release.download || release.page);
    const setup = add('div', '', dialog, 'agent-install');
    dialog.insertBefore(setup,primaryRow);
    const badge = add('p','',setup,'agent-version');
    const steps = add('ol','',setup,'agent-install-steps');
    const first = add('li','下载并完整解压组件包。',steps);
    const second = add('li','',steps);
    const file = system==='Windows' ? 'Install-Windows.cmd' : system==='Mac' ? 'Install-Mac.command' : '';
    if (system) {
      add('span','双击 ',second);add('code',file,second);
      add('span','，按窗口提示安装。',second);
    } else {
      second.textContent='按包内 README.txt 操作。Windows 双击 Install-Windows.cmd，Mac 双击 Install-Mac.command。';
    }
    add('li','安装完成后，回到这里点「重新检测」。',steps);
    const node = add('p','',setup,'agent-node');
    add('span','需要 ',node);
    link(add('a','Node.js 22 或以上版本 ↗',node),'https://nodejs.org/en/download');
    add('span','。已安装可跳过。',node);
    const info=add('span','',badge);
    const alt = link(add('a','获取配套组件 ↗',badge),release.download || release.page);
    alt.onclick = download.onclick = onDownload;
    const retryOnly = new Set(['AGENT_CONNECTION_NATIVE_BLOCKED','AGENT_CONNECTION_TIMEOUT']);
    setup.hidden = download.hidden = true;
    return (missing, inspected) => {
      const current = options.getCompanionVersion?.();
      const installed = current || (missing==='AGENT_CONNECTION_COMPONENT_UPDATE_REQUIRED' ? '旧版，未报告版本' :
        missing ? '未确认' : '已检测，版本未知');
      info.textContent = `插件 ${version}  ·  组件 ${installed}`;
      setup.hidden = !missing && !inspected;
      const offer = !!missing && !retryOnly.has(missing);
      steps.hidden = node.hidden = download.hidden = !offer;
      alt.hidden = !!missing || current===version;
      first.textContent = release.download ? '下载并完整解压组件包。' : '找到同版本组件包后完整解压。';
    };
  }

  function showAgentConnectionCenter(options) {
    if (!options.settingsOwner) return showAgentModuleStatus(options);
    const doc = options.document;
    const existing = doc.querySelector('.brevess-agent-connection');
    if (existing) { existing.querySelector('select')?.focus(); return { dialog: existing }; }
    const dialog = doc.createElement('dialog');
    dialog.className = 'brevess-agent-connection'; dialog.setAttribute('aria-label', '连接 Agent');
    dialog.setAttribute('data-action-icon', 'none');
    const style = doc.createElement('style');
    style.textContent = `
      body dialog.brevess-agent-connection {box-sizing:border-box;width:min(500px,calc(100vw - 32px));max-height:calc(100dvh - 40px);overflow:auto;padding:28px;border:1px solid var(--bv-line, #e7e7e9);border-radius:20px;background:var(--bv-surface, #fff);color:var(--bv-text, #222);box-shadow:0 24px 90px #0002;font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif}
      .brevess-agent-connection::backdrop {background:#17171750;backdrop-filter:blur(3px)}
      .brevess-agent-connection [hidden] {display:none!important}
      .brevess-agent-connection .agent-head {display:flex;align-items:center;justify-content:space-between;margin:0 0 8px}
      .brevess-agent-connection h2 {font-size:22px;line-height:1.3;letter-spacing:-.5px;margin:0;font-weight:650}
      .brevess-agent-connection p {margin:0;overflow-wrap:anywhere}
      .brevess-agent-connection .agent-subtitle {color:var(--bv-muted, #787b80);font-size:13px;margin-bottom:24px}
      .brevess-agent-connection .agent-label {display:block;font-size:12px;font-weight:600;color:var(--bv-muted, #64686d);margin-bottom:8px}
      dialog.brevess-agent-connection :is(select,input) {box-sizing:border-box;display:block;width:100%;height:44px;padding:9px 12px;border:1px solid var(--bv-line, #dddfe2);border-radius:10px;background:var(--bv-surface, #fff);color:var(--bv-text, #222);font:inherit}
      .brevess-agent-connection label[for="agentWorkBuddyMode"] {margin-top:14px}
      .brevess-agent-connection .agent-capability {font-size:13px;color:var(--bv-muted, #777b81);margin-top:8px;min-height:18px}
      .brevess-agent-connection .agent-primary-actions {display:flex;gap:10px;margin-top:22px}
      dialog.brevess-agent-connection button {box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;width:auto;height:auto;min-height:38px;margin:0;padding:9px 14px;gap:6px;border:1px solid var(--bv-line, #e2e3e5);border-radius:10px;background:var(--bv-surface, #fff);color:var(--bv-text, #25272b);font-family:inherit;font-size:13px;font-weight:500;line-height:1.4;cursor:pointer;box-shadow:none}
      dialog.brevess-agent-connection .agent-primary-actions button {flex:1;min-height:42px;white-space:nowrap}
      dialog.brevess-agent-connection .agent-primary {background:var(--bv-selected, #222);color:var(--bv-on-selected, #fff);border-color:var(--bv-line-strong, #222)}
      dialog.brevess-agent-connection button:hover:not(:disabled) {background:var(--bv-hover, #f4f4f5)}
      dialog.brevess-agent-connection .agent-primary:hover:not(:disabled) {background:var(--bv-selected-hover, #3a3a3a)}
      dialog.brevess-agent-connection button:disabled {opacity:.5;cursor:default}
      dialog.brevess-agent-connection .agent-close {flex:none;padding:5px;min-height:28px;width:28px;height:28px;border:0;background:transparent;color:var(--bv-muted, #777);font-size:24px;font-weight:300;line-height:1}
      .brevess-agent-connection :is(button,select,input,summary):focus-visible {outline:2px solid var(--bv-focus, #3866ba);outline-offset:3px}
      .brevess-agent-connection .agent-result {display:flex;align-items:flex-start;gap:11px;margin:22px 0 18px;padding:15px 16px;border-radius:12px;background:var(--bv-raised, #f6f6f7)}
      .brevess-agent-connection .agent-result-icon {width:18px;height:18px;flex:none;margin-top:2px;color:var(--bv-subtle, #92969c)}
      .brevess-agent-connection .agent-result-icon svg {width:18px;height:18px;display:block}
      .brevess-agent-connection .agent-result[data-state="success"] .agent-result-icon {color:var(--bv-teal, #24815b)}
      .brevess-agent-connection .agent-result[data-state="warning"] .agent-result-icon,.brevess-agent-connection .agent-result[data-state="error"] .agent-result-icon {color:var(--bv-amber, #a46b17)}
      .brevess-agent-connection .agent-result[data-state="busy"] .agent-result-icon {animation:agent-connect-spin 1.2s linear infinite}
      .brevess-agent-connection .agent-result-title {font-size:13px;font-weight:600;line-height:1.5}
      .brevess-agent-connection .agent-result-detail {color:var(--bv-muted, #72767c);font-size:14px;line-height:1.6;margin-top:4px}
      dialog.brevess-agent-connection .agent-text-action {padding:0;min-height:24px;border:0;background:none;color:var(--bv-text, #30343a);font-size:12px;text-decoration:underline;text-underline-offset:3px;margin-top:8px}
      .brevess-agent-connection details {border-top:1px solid var(--bv-line, #ededee);padding-top:14px;margin-top:18px}
      .brevess-agent-connection summary {font-size:12px;color:var(--bv-muted, #7a7e83);cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between}
      .brevess-agent-connection summary::-webkit-details-marker {display:none}
      .brevess-agent-connection summary::after {content:'⌄';font-size:16px}
      .brevess-agent-connection details[open]>summary::after {content:'⌃'}
      .brevess-agent-connection .agent-advanced-body {padding-top:16px}
      .brevess-agent-connection .agent-advanced-actions {display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
      .brevess-agent-connection .agent-advanced-body p {font-size:12px;color:var(--bv-muted, #777b81);margin:10px 0}
      .brevess-agent-connection .agent-diagnostic {font-size:11px;color:var(--bv-muted, #85898e);white-space:pre-wrap;overflow-wrap:anywhere}
      .brevess-agent-connection .agent-manual {margin-top:18px}
      .brevess-agent-connection a {color:inherit;font-size:12px;text-underline-offset:3px}
      .brevess-agent-connection .agent-help {display:inline-block;padding:5px 0;font-size:14px}
      .brevess-agent-connection .agent-head {position:sticky;top:0;background:var(--bv-surface,#fff);z-index:1}
      .brevess-agent-connection .agent-login-code input {box-sizing:border-box;width:100%;margin-top:8px;padding:8px;border:1px solid var(--bv-line,#ddd);border-radius:6px;background:transparent;color:inherit}
      .brevess-agent-connection .agent-result>div {min-width:0;flex:1}
      .brevess-agent-connection .agent-primary-actions {margin-top:15px}
      .brevess-agent-connection .agent-result {margin:16px 0 12px}
      .brevess-agent-connection .agent-result-detail {font-size:13px}
      .brevess-agent-connection .agent-advanced-body {overflow-wrap:anywhere}
      .brevess-agent-connection .agent-risk {max-height:30vh;overflow:auto;font-size:12px;padding:12px;margin:12px 0;border:1px solid var(--bv-line,#ddd);border-radius:10px}
      .brevess-agent-connection .agent-risk label {display:flex;gap:8px;margin-top:8px;align-items:start}
      dialog.brevess-agent-connection .agent-risk input {flex:none;width:16px;height:16px;margin:2px 0;padding:0}
      @keyframes agent-connect-spin {to {transform:rotate(360deg)}}
      @media(max-width:420px) {dialog.brevess-agent-connection {padding:22px;width:calc(100vw - 24px)}.brevess-agent-connection .agent-primary-actions {gap:8px}dialog.brevess-agent-connection .agent-primary-actions button {padding:10px 8px;font-size:12px}}
      @media(prefers-reduced-motion:reduce) {.brevess-agent-connection .agent-result[data-state="busy"] .agent-result-icon {animation:none}}
    `;
    dialog.append(style);
    const add = (tag, text, parent = dialog, cls = '') => { const node = doc.createElement(tag); node.textContent = text || ''; if (cls) node.className = cls; parent.append(node); return node; };
    const head = add('div', '', dialog, 'agent-head'); add('h2', '本机 Agent', head);
    const close = add('button', '×', head, 'agent-close'); close.type = 'button'; close.setAttribute('aria-label', '关闭'); close.onclick = () => dialog.close();
    const subtitle = add('p', '连接一次，之后可在问答和工作台直接使用。', dialog, 'agent-subtitle');
    const label = add('label', '选择你的 Agent', dialog, 'agent-label'); label.htmlFor = 'agentSetupClient';
    const select = add('select'); select.id = 'agentSetupClient';
    const clients = globalThis.SciLLM.getAgentSetupClients();
    let loginHelp=options.loginHelp, inventory=[], inspected=false, missing='', userPicked=false, finished=false, waitingLogin=false;
    function populate(preferred) {
      select.replaceChildren?.();
      const listed=new Set(),installed = c => inventory.some(x=>x.id===c.id && x.cliAvailable);
      for (const [name,predicate] of [['本机已检测到',installed], ['国内 Agent', c=>c.region==='cn'||c.id==='dsh'],
        ['海外 Agent', c=>c.id!=='generic'],['其他',()=>true]]) {
        const entries=clients.filter(c=>!listed.has(c.id)&&predicate(c));
        if(!entries.length)continue;
        const group=add('optgroup','',select);group.label=name;
        for(const client of entries){
          const item=add('option',client.label,group);item.value=client.id;listed.add(client.id);
        }
      }
      select.value=clients.some(c=>c.id===preferred)?preferred:clients.find(installed)?.id||clients[0].id;
      globalThis.BrevessAgentLogin?.picker(select);
    }
    populate(options.client);
    const modeLabel = add('label', 'WorkBuddy 问答方式', dialog, 'agent-label');
    modeLabel.htmlFor = 'agentWorkBuddyMode';
    const mode = add('select'); mode.id = 'agentWorkBuddyMode';
    for (const [id, name] of [['cli','命令行直连'], ['desktop','桌面客户端接单']]) {
      const item = add('option', name, mode); item.value = id;
    }
    const workbuddyHint = add('p', '', dialog, 'agent-capability');
    const workbuddyCopy = add('button', '复制给 WorkBuddy 的接单指令', dialog, 'agent-text-action');
    workbuddyCopy.type = 'button';
    let desktopTask = ''; workbuddyCopy.hidden = true;
    const copyStatus = add('p', '', dialog, 'agent-capability');
    copyStatus.setAttribute('role','status'); copyStatus.hidden = true;
    workbuddyCopy.onclick = async () => {
      if (!desktopTask) return;
      const pickupPrompt = '请用已信任的 brevess-presentations 连接器，仅领取 BREVESS 聊天任务 ' + desktopTask +
        '（brevess_claim_task），按该任务材料中的说明回答，并用 brevess_complete_task 把答案交回浏览器。';
      try {
        await doc.defaultView.navigator.clipboard.writeText(pickupPrompt);
        copyStatus.textContent = '已复制。粘贴到 WorkBuddy 的新会话并发送，再回到这里等回答。';
      } catch { copyStatus.textContent = pickupPrompt; }
      copyStatus.hidden = false;
    };
    const capability = add('p', '', dialog, 'agent-capability');
    const entry = () => inventory.find(item=>item.id===select.value);
    const selected = () => clients.find(c=>c.id===select.value);
    const desktopMode = () => select.value==='workbuddy' && mode.value==='desktop';
    const supportsChat = () => !!(selected()?.modelAdapter || selected()?.transport);
    const modeId = () => desktopMode()?'desktop':'cli';
    const guide = options.discover && globalThis.createAgentLoginGuide?.({
      doc, add,
      open: client => options.setupClient('openLogin', client, {signal:controller.signal}),
      inline: options.loginModel && (() => loginAction?.click()),
      resume: () => { if(!finished && !busy) connectButton.textContent = '已登录，继续连接'; },
      choose: (client, preferred) => {
        select.value = client;
        if (preferred) mode.value = preferred;
        select.onchange({target:preferred ? mode : select});
      }
    });
    const updateClient = (resetMode=false) => {
      globalThis.BrevessAgentLogin?.picker(select);
      const current=entry();
      if(resetMode) mode.value=current?.active?.mode || lastVerifiedAgentMode(select.value,current?.tests) ||
        (current?.embedded || current?.cliAvailable===false?'desktop':'cli');
      mode.hidden = modeLabel.hidden = workbuddyHint.hidden = select.value !== 'workbuddy';
      desktopTask='';workbuddyCopy.hidden=true;copyStatus.hidden=true;waitingLogin=false;
      workbuddyHint.textContent = desktopMode()
        ? '使用桌面账号接单，无需在命令行登录。'
        : current?.embedded ? '直连仅适用于内置命令行已有授权的情况。' : '直连使用独立的命令行账号。';
      capability.textContent=missing ? '需要本机组件才能检测应用。' : !inspected && options.discover ? '正在检测本机应用…' :
        !supportsChat() ? '仅支持导入 MCP 配置，在客户端内调用文献工具。' :
        desktopMode() ? '将配置文献工具，并发送一条测试任务。' :
        current?.issue ? '已找到应用，当前版本暂不支持。' :
        current?.cliAvailable===false ? '未检测到兼容的应用或命令行。' :
        current?.cliAvailable ? '已在本机找到 · 支持问答直连' : '支持问答直连';
    };
    const risk = add('div','',dialog,'agent-risk'); risk.hidden=true;
    const primaryRow = add('div', '', dialog, 'agent-primary-actions');
    let checkAfterDownload=false;
    const showCompanion = options.discover && buildCompanionPanel({add,dialog,primaryRow,doc,options,
      onDownload: () => {checkAfterDownload=true;}
    });
    const result = add('div', '', dialog, 'agent-result'); result.setAttribute('role', 'status'); result.setAttribute('aria-live', 'polite'); result.setAttribute('aria-atomic', 'true');
    const glyph = add('span', '', result, 'agent-result-icon'); glyph.setAttribute('aria-hidden', 'true');
    const resultCopy = add('div', '', result); const title = add('div', '', resultCopy, 'agent-result-title'); const detail = add('p', '', resultCopy, 'agent-result-detail');
    const helpLink=add('a','连接帮助 ↗',dialog,'agent-help');
    if(options.readmeUrl) {helpLink.href=options.readmeUrl;helpLink.target='_blank';helpLink.rel='noopener';} else helpLink.hidden=true;
    const advanced = add('details'); add('summary', '高级选项', advanced); const advancedBody = add('div', '', advanced, 'agent-advanced-body');
    add('strong','从 Agent 读取文献',advancedBody);
    const diagnostic = add('p', '', advancedBody, 'agent-diagnostic');
    const mcpActions=add('div','',advancedBody,'agent-advanced-actions');
    const controller = new AbortController(); const actions = []; let busy = false, latest = null, tested = false, epoch = 0, loginAction = null, installAction = null;
    const report = (headline, description = '', tone = 'idle') => {
      if (!dialog.isConnected) return;
      title.textContent = headline; detail.textContent = description; result.dataset.state = tone;
      const path = tone === 'success' ? 'M5 12l4 4L19 6' : tone === 'busy' ? 'M20 12a8 8 0 1 1-5-7.4' : 'M12 8v4m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0';
      glyph.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="' + path + '"/></svg>';
    };
    const knownErrors = {
      BRIDGE_VERSION_MISMATCH: '文献工具协议不匹配。请核对服务地址，退出旧连接后重新配对。',
      MCP_BRIDGE_RECEIPT_INVALID: '文献工具未返回有效登记信息。请确认地址属于 BREVESS 并重新配对。',
      AGENT_CLI_MISSING:'没有找到该客户端的命令行。安装并登录后回到这里检测。',
      OUTBOUND_DENIED:'隐私设置已暂停连接，请检查隐私与权限。',
      AGENT_LOGIN_CODE_INVALID:'授权码格式不正确，请重新打开 Google 授权页并复制完整的授权码。',
      AGENT_CLIENT_LOGIN_FAILED:'Google 未能确认登录，请重新打开授权页使用新授权码。',
      AGENT_LOGIN_EXPIRED:'授权窗口已过期，请重新打开 Google 登录。',
      AGENT_CONNECTION_TIMEOUT: '连接超时，请确认客户端配置已完成后重试。',
      CONFIG_CONFLICT:'客户端已存在同名配置。请在客户端核对后重试，已有条目已保留。',
      CONFIG_PARSE_FAILED:'客户端配置格式有误，请检查配置后重试。',
      AGENT_RUNTIME_DOWNLOAD_FAILED:'官方下载暂未完成，请检查网络后重试。',
      AGENT_CONNECTION_BUSY: '另一项连接操作正在进行，请稍后重试。',
      AGENT_CONNECTION_COMPONENT_UPDATE_REQUIRED: '请重新复制配置提示词，让 Agent 更新连接组件。',
      AGENT_INSTALLATION_MISMATCH: '请重新复制配置提示词，让 Agent 修复安装路径。',
      AGENT_ORIGIN_MISMATCH: '请重新复制配置提示词，匹配当前安装的 BREVESS。',
      SERVICE_RESTART_REQUIRED: '连接组件已更新。请在高级选项断开连接，退出旧客户端连接后重试。',
      MCP_BRIDGE_CONFIG_INVALID: '请核对本机服务的地址和配对令牌。',
      CANCELLED: '连接操作已停止，可重新测试。'
    };
    const errorView = error => {
      const code = typeof error?.code === 'string' && /^(?:AGENT|CONFIG|MCP|SERVICE|BRIDGE|DOCUMENT)_[A-Z_]{1,70}$/.test(error.code) ? error.code : 'AGENT_CONNECTION_FAILED';
      diagnostic.textContent = '诊断代码：' + code;
      if(['AGENT_CONNECTION_NATIVE_UNAVAILABLE','AGENT_NOT_INSTALLED','AGENT_CONNECTION_COMPONENT_UPDATE_REQUIRED',
          'AGENT_CONNECTION_NATIVE_FAILED','AGENT_CONNECTION_NATIVE_BLOCKED','AGENT_INSTALLATION_MISMATCH'].includes(code)){
        missing=code; render(latest); return;
      }
      report('连接未完成', knownErrors[code] || '请重试；仍未成功时，复制配置提示词让 Agent 检查。', 'error');
    };
    const render = status => {
      if (loginAction) loginAction.hidden = true;
      if (installAction) installAction.hidden = true;
      latest = status;
      const view = agentConnectionView(status, tested);
      const history = loginHelp && options.client === select.value && !userPicked
        ? {result:'login'} : entry()?.tests?.[modeId()];
      const direct=supportsChat()&&!desktopMode();
      guide?.show(selected(),modeId(),entry(),history?.result==='login',!!missing);
      finished=false;
      privacyAction.hidden = true;
      readButton.hidden = view.state !== 'connected' || !entry()?.registered;
      diagnostic.textContent = 'MCP · '+view.title+(view.state==='incompatible' ? '。'+view.detail :
        entry()?.registered?' · 当前客户端已登记':'');
      if (missing && /^[A-Z_]{2,64}$/.test(missing)) diagnostic.textContent+=' · '+missing;
      if (showCompanion) {
        showCompanion(missing,inspected);
        dialog.dataset.setup = missing ? 'component' : 'agent';
        subtitle.textContent = missing ? '让浏览器找到这台电脑上的应用。' : '连接一次，之后可在问答和工作台直接使用。';
        label.hidden = select.hidden = capability.hidden = !!missing;
      }
      disconnectButton.hidden = ['unpaired','paused','unknown'].includes(view.state);
      forgetButton.hidden = view.state === 'unpaired';
      mcpButton.hidden=!!missing || !direct;
      recheck.hidden=true;
      connectButton.textContent = direct ? '一键连接' : desktopMode()?'连接并测试接单':'获取 MCP 配置';
      if(missing){
        risk.hidden=true;
        connectButton.textContent='重新检测';
        const [heading, description]=componentNotice(missing);
        report(heading,description,'warning');
        helpLink.textContent='查看安装步骤 ↗';
        quickCopy.hidden=missing==='AGENT_CONNECTION_NATIVE_BLOCKED';
        return;
      }
      helpLink.textContent='连接帮助 ↗';quickCopy.hidden=true;
      if(!options.discover){report(view.title,view.detail,view.tone);return;}
      if(!inspected){report('正在检测本机应用','','busy');return;}
      if (!supportsChat()) {report('手动导入','仅在客户端内使用文献工具。导入后请在客户端确认已启用。');return;}
      if (view.state==='blocked'){
        privacyAction.hidden=false; report('连接已暂停','请检查隐私与权限中的外发设置。','warning');return;
      }
      if (history?.result==='passed' && (desktopMode() || entry()?.cliAvailable!==false)){
        finished=true;guide?.collapse();connectButton.textContent='完成';recheck.hidden=false;
        report('上次问答已通过',desktopMode()?'已记住桌面接单方式。使用时需由客户端领取任务。':'已保存连接。下次提问时自动调用，无需再次测试。','success');
      } else if (entry()?.cliAvailable===false && direct){
        connectButton.textContent='重新检测应用';
        if (select.value==='codex') {
          report('还没找到 Codex','安装后若仍找不到，请保存工作，退出并重新打开浏览器。','warning');
        } else report('未找到可用版本',select.value==='zcode'?'请安装 ZCode 桌面版或官方命令行发行包，登录并选择一个默认模型。':entry()?.issue?'请检查 DeepSeek Harness 的兼容版本。':'请安装并登录所选客户端。使用桌面版时，部分应用还需安装官方命令行。','warning');
        if(installAction)installAction.hidden=select.value!=='antigravity';
      } else if(history?.result==='region' && select.value==='antigravity'){
        report('Google 暂不支持当前地区','上次模型请求因地区限制被拒绝。已保留原有连接，无需重复粘贴授权码。','warning');
        connectButton.textContent='重新测试';
      } else if(history?.result==='login'){
        report('需要登录',entry()?.embedded?'请使用桌面接单，或选择独立的 CodeBuddy Code。':'请按上方步骤登录，完成后再继续连接。','warning');
        if(loginAction)loginAction.hidden=!!guide || !['codex','antigravity'].includes(select.value);
        if (direct) connectButton.textContent='已登录，继续连接';
      } else report('只发送一条测试消息',direct?'测试不包含论文。文献库访问可在高级选项中单独开启。':'需要你在桌面客户端领取测试任务。');
    };
    mode.onchange = select.onchange = event => {
      userPicked=true; updateClient(event?.target===select); manualRecipe=null;recipeButton.hidden=true;
      tested=false;render(latest);
      if(!missing && inspected)void riskNotice();
    };
    const refresh = async () => {
      const version = ++epoch; const status = await options.status();
      if (dialog.isConnected && version === epoch && !busy && !waitingLogin && (!latest || status?.bridge?.state !== latest?.bridge?.state)) { tested = false; render(status); }
      return status;
    };
    const button = (text, parent, handler, cls = '') => {
      const node = add('button', text, parent, cls); node.type = 'button'; actions.push(node);
      node.onclick = async () => {
        if (busy) return;
        busy = true; guide?.disable(true); epoch++; select.disabled = mode.disabled = true; actions.forEach(a => { a.disabled = true; }); node.setAttribute('aria-busy', 'true');
        try { await handler(); } catch (error) { if (dialog.isConnected) errorView(error); }
        finally { busy = false; guide?.disable(false); node.removeAttribute('aria-busy'); select.disabled = mode.disabled = false; actions.forEach(a => { a.disabled = false; }); }
      };
      return node;
    };
    async function copySetup(hostOnly=false) {
      const copied = await globalThis.SciLLM.copyAgentSetupPrompt(select.value, { document: doc, hostOnly });
      const name = clients.find(c => c.id === select.value)?.label || 'Agent';
      report(copied.copied ? '提示词已复制' : '请复制提示词', '粘贴到 ' + name + '，完成安装后回到这里。');
    }
    const copyButton = button('复制配置提示词', advancedBody, () => copySetup()); copyButton.id = 'copyAgentSetupPrompt';
    const quickCopy=button('复制给 Agent 的安装指令',resultCopy,()=>copySetup(true),'agent-text-action');
    quickCopy.hidden=true;
    const loginForm = add('div','',resultCopy,'agent-login-code'); loginForm.hidden=true;
    const codeField = add('input','',loginForm); codeField.type='password';codeField.autocomplete='off';
    codeField.placeholder='粘贴 Google 返回的一次性授权码';codeField.setAttribute('aria-label','一次性授权码');
    const submitCode=add('button','完成登录',loginForm,'agent-text-action');submitCode.type='button';
    if (options.loginModel) {
      loginAction = button('官方账号登录', resultCopy, async () => {
        if (!['antigravity','codex'].includes(select.value)) return;
        if (options.discover) {
          await riskNotice();
          if (!risk.hidden) { report('请先确认隐私提醒','确认后可打开官方登录页。','warning'); return; }
        }
        guide?.collapse();
        if(select.value === 'antigravity'){
          report('正在打开 Google 登录','请在 Google 官方页面完成授权。','busy');
          try{
            await options.setupClient('login','antigravity',{signal:controller.signal,authorize:async(url,submit)=>{
              await chrome.tabs.create({url});
              if(controller.signal.aborted)return;
              loginForm.hidden=false; codeField.focus();
              report('等待 Google 授权','粘贴一次性授权码后会自动验证，也可以输入后按回车。');
              let sent=false;
              submitCode.onclick=()=>{const code=codeField.value.trim();if(!code || sent)return;
                if(!/^[^\s\x00-\x1f]{1,2048}$/.test(code) || /^https?:/i.test(code)){
                  report('请检查授权码','请只粘贴 Google 显示的授权码，不含网址或空格。','warning');return;
                }
                sent=true;codeField.value='';loginForm.hidden=true;submit(code);report('已提交授权码','正在确认 Google 登录，随后会发送一条测试消息。','busy');};
              codeField.oninput=e=>{if(e.inputType==='insertFromPaste')submitCode.click();};
              codeField.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();submitCode.click();}};
            }});
            if(dialog.isConnected && !controller.signal.aborted)await connectSelected();
          }finally{loginForm.hidden=true;codeField.value='';codeField.oninput=codeField.onkeydown=submitCode.onclick=null;}
        }else{
          await options.loginModel('codex');
          waitingLogin=!!options.checkLogin;
          report('官方登录页已打开', '完成登录后回到这里，将继续验证问答。', 'warning');
        }
      }, 'agent-text-action');
      loginAction.id = 'loginAgentModel'; loginAction.hidden = true;
    }
    if(options.setupClient){
      installAction=button('安装官方 Antigravity CLI',resultCopy,async()=>{
        report('正在下载 Antigravity CLI','从 Google 下载并校验运行组件，完成后会继续测试。','busy');
        await options.setupClient('install','antigravity',{signal:controller.signal});
        if(!dialog.isConnected || controller.signal.aborted)return;
        installAction.hidden=true;
        await scan();
        await connectSelected();
      },'agent-text-action');
      installAction.id='installAgentRuntime';installAction.hidden=true;
    }
    const privacyAction = add('button', '打开隐私与权限', resultCopy, 'agent-text-action');
    privacyAction.type = 'button'; privacyAction.hidden = true;
    privacyAction.onclick = () => { dialog.close(); options.openPrivacy?.(); };
    const connectModel = async () => {
      if (loginAction) loginAction.hidden = true;
      if (!dialog.isConnected || !options.connectModel ) return;
      const client=clients.find(c=>c.id===select.value);
      if(!client?.modelAdapter && !client?.transport){
        report('浏览器已连接，MCP 已配置','在客户端刷新 MCP 工具后，可使用下方试读指令。','success');return;
      }
      const desktop = select.value === 'workbuddy' && mode.value === 'desktop';
      privacyAction.hidden = true;
      connectButton.textContent = desktop ? '等待桌面回复…' : '正在测试问答…';
      report(desktop ? '等待 WorkBuddy 桌面回复' : '正在测试 Agent 问答', desktop
        ? '点上方「复制给 WorkBuddy 的接单指令」，粘贴到 WorkBuddy 的新会话并发送。收到回复后这里会自动更新，关闭此窗口可停止测试。'
        : '正在等待短消息回复，首次启动可能需要一点时间。', 'busy');
      try {
        const profile = await options.connectModel(select.value,controller.signal,desktop ? 'desktop' : 'cli', progress => {
          if (!dialog.isConnected || controller.signal.aborted) return;
          desktopTask = progress.id;
          workbuddyCopy.hidden = progress.stage !== 'pending';
          report(progress.stage === 'working' ? 'WorkBuddy 已领取测试' : '等待 WorkBuddy 桌面回复',
            progress.stage === 'working' ? '客户端正在处理，回答会自动回到这里。' : '点「复制给 WorkBuddy 的接单指令」，粘贴到 WorkBuddy 新会话并发送。指令只领取本次测试。', 'busy');
        });
        if(!dialog.isConnected || controller.signal.aborted)return;
        if(!profile)throw Object.assign(Error(),{code:'AGENT_MODEL_TEST_FAILED'});
        if(options.recordTest){
          try {await options.recordTest(select.value,modeId(),'passed');}
          catch{report('问答已通过，保存未完成','请检查浏览器本机存储后重试。','warning');return;}
          if(entry())entry().tests[modeId()]={result:'passed',checkedAt:Date.now()};
          doc.defaultView.dispatchEvent(new CustomEvent('brevess:agent-configured',{detail:{client:select.value}}));
        }
        finished=true;guide?.collapse();recheck.hidden=false;
        loginHelp=false;
        diagnostic.textContent='问答 · 已通过';
        if (profile?.desktop) report('WorkBuddy 桌面问答已通过', '已收到这次测试的回答。在侧栏选择 WorkBuddy 和「桌面客户端接单」即可提问。', 'success');
        else report(options.discover?'已连接，问答测试通过':'浏览器与问答连接测试通过', profile.name+' 已保存。下次打开问答或工作台，直接选择即可。','success');
      } catch (error) {
        const help = {
          OUTBOUND_DENIED:'隐私设置已暂停外发，请检查隐私与权限。',
          AGENT_CONNECTOR_UNAVAILABLE:'请确认本机组件已安装并更新到配套版本。',
          CODEX_NOT_INSTALLED:'请先安装官方 Codex 应用或命令行。',
          HARNESS_NOT_INSTALLED:'请先安装并登录 DeepSeek Harness 桌面版。',
          HARNESS_VERSION_UNSUPPORTED:'请检查 DeepSeek Harness 版本是否兼容。',
          AGENT_MODEL_TEST_FAILED:'收到了回复，但未通过测试。请检查账号和模型权限。',
          CODEX_NOT_AUTHENTICATED: loginAction ? '点「登录 Codex」。完成官方登录后回到这里，插件会继续连接。' : 'Codex 尚未登录插件专用会话，请到模型连接中完成登录后重试。',
          AGENT_LOGIN_UNCONFIRMED:'账号验证尚未返回。可重新测试，或通过官方登录确认账号。',
          AGENT_CLI_MISSING:select.value==='antigravity'?'点击下方安装 Google 官方 CLI，再使用 Google 账号登录。':'请先安装并登录此客户端的官方命令行。',
          AGENT_CLIENT_LOGIN_REQUIRED:select.value==='zcode'?'请登录 ZCode，在客户端中选择默认模型并发送一条消息，然后回到这里测试。':select.value==='antigravity'?'请点「使用 Google 账号登录」。':entry()?.embedded?'内置命令行无法交互登录，请改用桌面接单。':'请按上方步骤登录，完成后再继续连接。',
          AGENT_ACCOUNT_REGION_UNAVAILABLE:'Google 拒绝了当前地区的模型请求。重复粘贴授权码无法解决，请切换其他连接。',
          AGENT_CLIENT_EXITED:'命令行在返回结果前退出。请更新 BREVESS 本机组件，并检查命令行能否正常启动。',
          AGENT_ACCOUNT_ACCESS_DENIED:'服务方拒绝了当前账号或地区的模型访问。',
          NETWORK_ERROR:'连接服务时网络中断。请检查网络后重试。已保存的连接会保留。',
          RATE_LIMITED:'服务暂时限流，请稍后再试。已保存的连接会保留。',
          REQUEST_TIMEOUT:desktop?'桌面回复超时。请检查 WorkBuddy 的两个连接器已信任，再打开会话重新测试。':'等待回复超时，请重新测试。',
          AGENT_CLIENT_TURN_FAILED:'客户端未返回有效回复，请检查账号及模型权限后重试。',
          HARNESS_NOT_AUTHENTICATED: '请先在官方 DeepSeek Harness 中登录，再回来重新测试。',
          HARNESS_MODEL_UNAVAILABLE: '已保存的 Harness 模型当前不可用，请在模型连接中更换后重试。',
          AGENT_PROFILE_CHANGED: '连接配置已在其他窗口变化，请重新测试。',
          AI_PRIVACY_ACK_REQUIRED: '请先在设置中确认 AI 隐私提醒，再重新测试。'
        };
        if (!dialog.isConnected) return;
        if (loginAction) {
          loginAction.hidden = !(error.code === 'CODEX_NOT_AUTHENTICATED' && select.value==='codex' || ['AGENT_CLIENT_LOGIN_REQUIRED','AGENT_LOGIN_UNCONFIRMED'].includes(error.code) && select.value==='antigravity');
          loginAction.textContent = select.value==='antigravity'?'使用 Google 账号登录':'登录 Codex';
        }
        privacyAction.hidden = error.code !== 'AI_PRIVACY_ACK_REQUIRED' || !options.openPrivacy;
        if (installAction) installAction.hidden = select.value!=='antigravity' || error.code!=='AGENT_CLI_MISSING';
        const outcome = error.code === 'AGENT_ACCOUNT_REGION_UNAVAILABLE' ? 'region'
          : ['AGENT_CLIENT_LOGIN_REQUIRED','CODEX_NOT_AUTHENTICATED','HARNESS_NOT_AUTHENTICATED'].includes(error.code) ? 'login' : 'incomplete';
        if(/^[A-Z_]{3,64}$/.test(error.code||''))diagnostic.textContent='问答 · '+error.code;
        if(entry())entry().tests[modeId()]={result:outcome,checkedAt:Date.now()};
        if (outcome === 'login' || error.code === 'AGENT_LOGIN_UNCONFIRMED') {
          if (loginAction && guide) loginAction.hidden = true;
          guide?.show(client,modeId(),entry(),true,false);
          if (guide) guide.expand();
        }
        if (options.recordTest && error.code !== 'CANCELLED') await options.recordTest(select.value, modeId(), outcome).catch(()=>{});
        const headline = error.code === 'AGENT_ACCOUNT_REGION_UNAVAILABLE' ? '浏览器已连接，Google 账号地区受限' : '浏览器已连接，问答尚未就绪';
        report(outcome==='region'?'Google 暂不支持当前地区':options.discover?(outcome==='login'?'需要登录，问答尚未就绪':'问答尚未就绪'):headline, help[error.code] || '没有收到有效测试回复。请查看连接步骤后重新测试。', 'warning');
      } finally {
        desktopTask = ''; workbuddyCopy.hidden = true; copyStatus.hidden = true;
        if (dialog.isConnected) connectButton.textContent = finished?'完成':entry()?.tests?.[modeId()]?.result==='login'?'已登录，继续连接':'重试连接';
      }
    };
    async function connectMcp() {
      tested = false;
      let clientSetup;
      if(options.setupClient) {
        report('正在配置所选客户端','将 BREVESS 添加到本机 MCP 配置。','busy');
        clientSetup=await options.setupClient('configure',select.value,{signal:controller.signal});
        if(controller.signal.aborted)return;
        updateClient();
        if(clientSetup.registered)doc.defaultView.dispatchEvent(new CustomEvent('brevess:agent-configured',{detail:{client:select.value}}));
      }
      const status = await connectAndTestAgent({ ...options, signal: controller.signal, progress: text => report(text, '', 'busy') });
      tested = status?.bridge?.state === 'connected'; render(status);
      if(clientSetup && !clientSetup.registered){
        manualRecipe=clientSetup.configuration; recipeButton.hidden=!manualRecipe;
        report('客户端还需导入 MCP 配置','复制配置，在所选客户端的 MCP 设置中导入后使用试读指令。','warning');
        return;
      }
      if(!tested){const view=agentConnectionView(status,false); report(view.title,view.detail,view.tone);return;}
      if(entry())entry().registered=true;
      readButton.hidden=false;
      if(desktopMode() || !options.discover)await connectModel();
      else report('文献工具已配对','请在对应客户端刷新 MCP 工具并确认启用。','success');
    }
    async function connectSelected() {
      waitingLogin=false;finished=false;recheck.hidden=true;
      if(missing || (options.discover && supportsChat() && !desktopMode() && entry()?.cliAvailable===false)){await scan();return;}
      if(supportsChat()) {
        await riskNotice();
        try { await options.requireRisk?.(); }
        catch { privacyAction.hidden=!risk.hidden;report('请先确认隐私提醒','确认后即可继续连接。','warning');return; }
      }
      if (controller.signal.aborted)return;
      if(!options.discover || !supportsChat() || desktopMode())return connectMcp();
      if(!selected().modelAdapter && entry()?.cliAvailable!==false) {
        report('正在连接本机应用','','busy');
        await options.setupClient('enable',select.value,{signal:controller.signal});
      }
      if(!controller.signal.aborted)await connectModel();
    }
    const connectButton = button('一键连接', primaryRow, () => finished ? dialog.close() : connectSelected(), 'agent-primary');
    connectButton.id='testAgentConnection';
    const rescan = button('重新检测应用', advancedBody, () => scan(), 'agent-text-action');
    rescan.hidden = !options.discover;
    const recheck=button('重新测试问答',resultCopy,connectSelected,'agent-text-action');recheck.hidden=true;
    const mcpButton=button('配置并连接文献工具',mcpActions,connectMcp);
    let manualRecipe=null;
    const recipeButton=button('复制 MCP 配置',resultCopy,async()=>{
      if(manualRecipe)await doc.defaultView.navigator.clipboard.writeText(JSON.stringify(manualRecipe,null,2));
    },'agent-text-action');recipeButton.hidden=true;
    const readButton = button('复制试读指令', mcpActions, async () => {
      const text = '请使用 BREVESS MCP：先调用 brevess.status 和 brevess.capabilities，再调用 library.query_global_library（pageSize: 3）。只返回连接是否正常、文献总数及最多 3 篇标题。不要创建或修改资料；若工具未加载，请检查当前客户端的 MCP 配置并重新加载。';
      await doc.defaultView.navigator.clipboard.writeText(text);
      report('试读指令已复制', '粘贴到所选 Agent，核对它是否能读到你的文献。', 'success');
    }, 'agent-text-action'); readButton.hidden = true;
    const advancedActions = add('div', '', advancedBody, 'agent-advanced-actions');
    const disconnectButton = button('暂停 MCP', advancedActions, async () => { await options.disconnect(); tested = false; render(await options.status()); });
    const forgetButton = button('移除 MCP 配对', advancedActions, async () => {
      if (!doc.defaultView.confirm('移除本机配对？文献和课题会保留，再次连接时需要重新配对。')) return;
      await options.forget(); tested = false; render(await options.status());
    });
    if (options.revoke) button('撤回写入权限', advancedActions, async () => { await options.revoke(); render(await options.status()); });
    if (options.pair && doc.location?.protocol === 'chrome-extension:' && doc.location.host === globalThis.chrome?.runtime?.id) {
      const manual = add('div', '', advancedBody, 'agent-manual');
      const manualLabel = add('label', '本机 MCP 服务地址或旧版配对链接', manual, 'agent-label'); manualLabel.htmlFor = 'agentPairingLink';
      const input = add('input', '', manual); input.id = 'agentPairingLink'; input.type = 'password'; input.autocomplete = 'off'; input.placeholder = 'http://127.0.0.1:端口';
      const tokenLabel = add('label', '配对令牌', manual, 'agent-label'); tokenLabel.htmlFor = 'agentPairingToken';
      const secret = add('input', '', manual); secret.id = 'agentPairingToken'; secret.type = 'password'; secret.autocomplete = 'off';
      add('p', '单独启动 MCP 服务时，令牌保存在服务终端列出的 token file，或由启动者设置。使用旧版配对链接时留空。', manual, 'agent-help');
      const row = add('div', '', manual, 'agent-advanced-actions');
      button('手动连接', row, async () => {
        let config;
        try { config = parseAgentPairingLink(input.value, secret.value); } catch { throw Object.assign(Error('invalid pairing configuration'), { code: 'MCP_BRIDGE_CONFIG_INVALID' }); }
        input.value = ''; secret.value = '';
        try { await options.pair(config,true); } finally { config.token = ''; }
        const status = await connectAndTestAgent({ ...options, manualPairing: true, signal: controller.signal, progress: text => report(text, '', 'busy') });
        tested = status?.bridge?.state === 'connected'; render(status);
        const view=agentConnectionView(status,tested);report(view.title,view.detail,view.tone);
      });
    }
    add('p', '支持问答的客户端会收到一条测试消息。读取总库可在工作台关闭时使用，修改课题需打开对应工作台并授权。', advancedBody);
    let scanning=false, checkingLogin=false, lastScan=0;
    async function scan() {
      if (!options.discover || scanning || controller.signal.aborted) return;
      scanning=true; checkAfterDownload=false; lastScan=Date.now();
      if (missing) report('正在重新检测本机组件','','busy');
      try{
        inventory=await options.discover();
        if(controller.signal.aborted)return;
        const recent=inventory.flatMap(c=>Object.values(c.tests||{}).map(t=>({...t,id:c.id})))
          .filter(t=>t.result==='passed').sort((a,b)=>b.checkedAt-a.checkedAt)[0]?.id;
        populate((userPicked || inspected && !missing) ? select.value : options.client||recent);
        missing=''; inspected=true;
        updateClient(!userPicked);
      }catch(error){
        if (controller.signal.aborted) return;
        inventory=[]; inspected=false;
        missing=error.code||'AGENT_CONNECTION_NATIVE_UNAVAILABLE';updateClient();
      }
      finally{scanning=false;}
      if(!controller.signal.aborted){
        render(latest);
        options.onInventory?.(inventory,missing);
        if(!missing)await riskNotice();
      }
    }
    async function riskNotice(){
      if (entry()?.cliAvailable===false && !desktopMode()) { risk.hidden=true;return; }
      if (!options.requireRisk) return;
      if(await options.requireRisk().catch(()=>false)){risk.hidden=true;return;}
      const source=doc.getElementById('aiPrivacyModelWarning');
      if(!source || missing || controller.signal.aborted || !risk.hidden || (entry()?.cliAvailable===false && !desktopMode()))return;
      risk.hidden=false;risk.replaceChildren();
      for(const p of source.querySelectorAll('p:not([id])'))add('p',p.textContent,risk);
      const label=add('label','',risk),box=add('input','',label);box.type='checkbox';
      add('span',source.querySelector('label span').textContent,label);
      box.onchange=async event=>{
        if(!event.isTrusted||!box.checked)return;
        box.disabled=true;
        try{await options.acknowledge();risk.hidden=true;render(latest);}
        catch{box.disabled=false;box.checked=false;report('未能保存隐私选择','请重试。','warning');}
      };
    }
    const onStatus = () => { if (!busy) void refresh().catch(errorView); };
    const onReturn=async()=>{
      if(busy || !dialog.open || doc.visibilityState==='hidden')return;
      if(waitingLogin && !checkingLogin){
        checkingLogin=true;
        try{
          const ok=await options.checkLogin();
          if(ok && waitingLogin && dialog.open && !busy && select.value==='codex')await connectButton.onclick();
        }catch{}finally{checkingLogin=false;}
      }else if((checkAfterDownload || missing || entry()?.cliAvailable===false) && Date.now()-lastScan>2000)await scan();
    };
    doc.defaultView.addEventListener('brevess:mcp-status', onStatus);
    doc.defaultView.addEventListener('focus',onReturn);
    doc.addEventListener?.('visibilitychange',onReturn);
    const timer = setInterval(() => {
      if (!busy && dialog.open && doc.visibilityState !== 'hidden') {
        if(waitingLogin) void onReturn();
        else onStatus();
      }
    }, 5000);
    dialog.addEventListener('close', () => {
      controller.abort(); epoch++; clearInterval(timer);
      doc.defaultView.removeEventListener('brevess:mcp-status', onStatus);
      doc.defaultView.removeEventListener('focus',onReturn);
      doc.removeEventListener?.('visibilitychange',onReturn);
      dialog.remove();
    }, { once: true });
    doc.body.append(dialog); dialog.showModal();updateClient(true);
    report('正在读取连接状态', '', 'busy');
    if(options.discover){
      select.disabled=mode.disabled=true;actions.forEach(a=>{a.disabled=true;});
      void Promise.all([refresh(),scan()]).then(()=>{
        if(controller.signal.aborted)return;
        select.disabled=mode.disabled=false;actions.forEach(a=>{a.disabled=false;});
        if(options.quick && options.client===select.value && !finished && !missing && !desktopMode() &&
          entry()?.cliAvailable && entry()?.tests?.[modeId()]?.result!=='login' && risk.hidden)void connectButton.onclick();
      }).catch(error=>{select.disabled=mode.disabled=false;actions.forEach(a=>{a.disabled=false;});errorView(error);});
    } else void refresh().catch(errorView);
    return { dialog, refresh };
  }
  function showAgentModuleStatus(options){
    const doc=options.document,dialog=doc.createElement('dialog');dialog.className='brevess-agent-module-status';dialog.setAttribute('aria-label','当前任务 Agent');
    const title=doc.createElement('h2');title.textContent='当前任务 Agent';
    const status=doc.createElement('p');status.setAttribute('role','status');status.textContent='正在读取当前目标权限…';
    const settings=doc.createElement('a');settings.textContent='前往设置管理连接 ↗';settings.href=chrome.runtime.getURL('options.html')+'#page=models&connect=apps';settings.target='_blank';settings.rel='noopener';
    const close=doc.createElement('button');close.textContent='关闭';close.onclick=()=>dialog.close();dialog.append(title,status,settings);
    if(options.revoke){const revoke=doc.createElement('button');revoke.textContent='撤回当前目标写权限';revoke.onclick=async()=>{revoke.disabled=true;try{await options.revoke();status.textContent='已撤回当前目标写权限';}catch{status.textContent='撤回未确认，请重试';}finally{revoke.disabled=false;}};dialog.append(revoke);}
    dialog.append(close);dialog.addEventListener('close',()=>dialog.remove(),{once:true});doc.body.append(dialog);dialog.showModal();
    Promise.resolve().then(()=>options.status()).then(value=>{if(!dialog.isConnected)return;const states={connected:'已连接',connecting:'连接中',unpaired:'未配对',offline:'未连接',unauthorized:'配对失效',incompatible:'版本不匹配',unknown:'状态未确认'};status.textContent=[value.module,value.target,value.permission,'MCP：'+(states[value.bridge?.state]||'状态未确认'),value.document?'文献：'+(value.document.state==='connected'?'已登记':'尚未登记'):''].filter(Boolean).join(' · ');}).catch(()=>{status.textContent='当前目标状态读取失败';});return{dialog};
  }
  return{showAgentConnectionCenter,componentNotice,lastVerifiedAgentMode,parseAgentPairingLink,requestNativeAgentConnection,connectAndTestAgent,startCodexAgentLogin,agentConnectionView,AGENT_SETUP_PROMPT:SETUP_PROMPT};
});
