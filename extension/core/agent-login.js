(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BrevessAgentLogin = api;
})(globalThis, function () {
  'use strict';
  // Keep shell arguments separate from slash commands typed *inside* a client.
  const codebuddy = {
    command: ['codebuddy'], inside: '/login',
    step: '选择账号所属的国内站或国际站，按提示在浏览器登录并授权。',
    url: 'https://www.codebuddy.cn/docs/cli/quickstart'
  };
  const desktop = {
    kind: 'desktop',
    step: '登录 WorkBuddy，回到这里点「连接并测试接单」。首次连接会添加两个 BREVESS 连接器。',
    url: 'https://open.workbuddy.cn/docs/connector'
  };
  const guides = {
    codex: {
      kind: 'inline', action: '登录 Codex',
      step: '点「登录 Codex」，在浏览器完成官方账号授权。BREVESS 使用独立会话，即使桌面版已登录，首次使用也可能需要授权。回来后会继续测试。',
      url: 'https://developers.openai.com/codex/auth/'
    },
    dsh: {
      kind: 'desktop', step: '打开 DeepSeek Harness 桌面版，在账号菜单完成登录。保持应用打开，回到这里测试问答。',
      url: 'https://github.com/deepseek-ai/deepseek-harness'
    },
    antigravity: {
      kind: 'inline', action: '使用 Google 账号登录',
      step: '点「使用 Google 账号登录」，在 Google 页面选择账号并授权。在本窗口粘贴一次性授权码，插件会自动验证并发出一条测试消息。',
      url: 'https://antigravity.google/docs/cli/reference/'
    },
    qwen: {
      command: ['qwen'], inside: '/auth',
      step: '选择你已有的订阅或模型服务，按提示完成授权。若需 API 密钥，只在官方客户端中填写。',
      url: 'https://qwenlm.github.io/qwen-code-docs/en/users/configuration/auth/'
    },
    kimi: {
      command: ['kimi', 'login'],
      step: '打开终端显示的授权网址，用 Kimi 账号登录。若网页要求设备码，输入终端显示的代码并确认。',
      url: 'https://moonshotai.github.io/kimi-code/en/reference/kimi-command'
    },
    zcode: {
      command: ['zcode', 'login'],
      step: '在浏览器确认授权。国内智谱账号可用 zcode login bigmodel。安装了 ZCode 桌面版也能直接测试，请先在 ZCode 里选好默认模型。',
      url: 'https://github.com/zai-org/ZCode/blob/main/apps/zcode-cli/docs/usage/01-quickstart.md'
    },
    qoder: {
      command: ['qoder', 'login'],
      step: '在打开的网页中登录 Qoder 并确认授权。如果此版本不支持该命令，运行 qoder，进入后输入 /login 并回车。',
      url: 'https://docs.qoder.com/cli/authentication'
    },
    workbuddy: desktop,
    codebuddy,
    trae: {
      command: ['traecli', 'login'],
      step: '按 TRAE CLI 2.0 的提示在浏览器登录。回到终端，可用 traecli login status 确认账号状态。',
      url: 'https://docs.trae.cn/cli_command-line-parameters'
    },
    claude: {
      command: ['claude', 'auth', 'login'],
      step: '选择账号类型，在浏览器登录 Claude 并授权。如果没有自动打开网页，请复制终端显示的网址到浏览器。',
      url: 'https://code.claude.com/docs/en/cli-reference'
    },
    gemini: {
      command: ['gemini'], inside: '/auth',
      step: '用方向键选择「Login with Google」，按回车，在浏览器选择 Google 账号并授权。',
      url: 'https://geminicli.com/docs/get-started/authentication/'
    },
    cursor: {
      command: ['cursor-agent', 'login'],
      step: '在浏览器登录并授权 Cursor。若只安装了 agent，请先确认它来自 Cursor，再运行 agent login。',
      url: 'https://cursor.com/docs/cli'
    },
    copilot: {
      command: ['copilot', 'login'],
      step: '在浏览器登录 GitHub，确认授权 Copilot CLI。若提示设备验证，请在 GitHub 设备授权页输入终端显示的代码。',
      url: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli'
    },
    opencode: {
      command: ['opencode', 'auth', 'login'],
      step: '选择要使用的模型服务，按提示登录或在 OpenCode 中填写服务商密钥。返回后确认已有可用模型。',
      url: 'https://opencode.ai/docs/cli/providers'
    },
    generic: {
      kind: 'manual', step: '先在你的客户端登录。点「获取 MCP 配置」，将配置导入客户端的 MCP 设置并启用。此方式仅用于在客户端调用文献工具。',
      url: 'https://modelcontextprotocol.io/docs/develop/connect-local-servers'
    }
  };
  function guide(id, mode, info) {
    if (!Object.hasOwn(guides, id)) return null;
    if (id === 'workbuddy' && mode === 'cli') {
      if (info?.loginTarget === 'terminal') return codebuddy;
      return {kind: 'embedded', url: desktop.url, step: info?.embedded
        ? '本机 WorkBuddy 内置的命令行没有交互登录界面。若已有账号可直接测试，否则请选择桌面接单。如需在终端登录，可单独安装 CodeBuddy Code。'
        : '如果安装了独立的 CodeBuddy Code，请切换到它查看登录命令。只安装了 WorkBuddy 桌面版，可以直接用桌面接单。'};
    }
    return guides[id];
  }
  function brand(source) {
    const id = source === 'codex-local' ? 'codex' : source === 'deepseek-harness' ? 'dsh'
      : String(source || '').replace(/^(?:client|local_agent):/, '');
    if (!Object.hasOwn(guides, id)) return null;
    const file = 'icons/agents/' + id + '.svg';
    return {id, src: globalThis.chrome?.runtime?.getURL?.(file) || file};
  }
  function decorate(element, source) {
    const api = source?.profile && globalThis.SciLLM?.getChatModelBrand?.(source.profile, source.model);
    const icon = api || brand(source);
    let img = element.querySelector(':scope > img.agent-brand');
    if (!icon) { img?.remove(); return; }
    if (img?.dataset[api ? 'provider' : 'agent'] === icon.id) return;
    if (!img) {
      img = element.ownerDocument.createElement('img');
      img.className = 'agent-brand'; img.width = img.height = 20; img.alt = '';
      element.prepend(img);
    }
    delete img.dataset.agent;
    delete img.dataset.provider;
    img.dataset[api ? 'provider' : 'agent'] = icon.id;
    img.src = icon.src;
  }
  function picker(select, resolve = value => value, face = true) {
    select.classList.add('agent-picker');
    for (const item of select.options) decorate(item, resolve(item.value));
    if (face) {
      const icon = brand(resolve(select.value));
      select.classList.toggle('agent-picker-logo', !!icon);
      if (icon) select.style.setProperty('--agent-logo', 'url("' + icon.src + '")');
      else select.style.removeProperty('--agent-logo');
    }
  }
  function terminalHint(platform) {
    if (/mac/i.test(platform)) return '按 ⌘ + 空格，搜索并打开「终端」。按 ⌘ + V 粘贴命令，按回车。';
    if (/win/i.test(platform)) return '按 Win + R，输入 powershell 并回车。按 Ctrl + V 粘贴命令，再按回车。';
    return '打开系统终端，粘贴命令并按回车。';
  }
  function settingsPath(source, login = false) {
    const id = brand(source)?.id;
    return 'options.html#page=models&connect=apps' + (id ? '&agent=' + id + (login ? '&login=1' : '') : '');
  }
  // Some ACP versions deliver provider failures as a completed message.
  function regionBlocked(text) {
    return typeof text === 'string' && /^\s*(?:⚠\uFE0F?\s*)?(?:FAILED_PRECONDITION(?:\s*\(code 400\))?\s*:\s*User location is not supported for the API use|(?:Your (?:account|user) is |You are )?not eligible for Gemini Code Assist for individuals because it is not currently available in your location)/i.test(text);
  }
  return {regionBlocked, guide, brand, decorate, picker, terminalHint, settingsPath};
});
