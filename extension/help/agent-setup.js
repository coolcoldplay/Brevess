(function () {
  'use strict';
  const catalog = globalThis.BrevessAgentLogin;
  const release = SciLLM.agentCompanionRelease(chrome.runtime.getManifest().version_name);
  const component = document.getElementById('component-download');
  if (release.download) {
    component.href = release.download;
    component.textContent = 'GitHub 下载 ' + release.file;
  }
  const add = (parent, tag, text = '') => {
    const el = document.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  };
  document.getElementById('terminal-hint').textContent = catalog.terminalHint(navigator.userAgentData?.platform || navigator.platform);
  for (const {id,label} of SciLLM.getAgentSetupClients()) {
    const guide = catalog.guide(id);
    const section = add(document.getElementById('agent-logins'), 'section');
    section.id = id;
    catalog.decorate(add(section,'h3',label), id);
    if (guide.command) add(add(section, 'p','系统终端中运行 '),'code', guide.command.join(' '));
    if (guide.inside) add(add(section,'p','进入客户端后，若未出现登录选项，输入 '),'code',guide.inside);
    add(section, 'p', guide.step);
    const link = add(section, 'a', '官方说明 ↗');
    link.href = guide.url;
    link.rel = 'noopener noreferrer';
    link.target = '_blank';
  }
})();
