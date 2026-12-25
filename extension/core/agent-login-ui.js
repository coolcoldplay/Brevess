(function (root) {
  'use strict';
  const catalog = root.BrevessAgentLogin;
  root.createAgentLoginGuide = function ({doc, add, open, choose, resume, inline}) {
    const panel = add('details', '', undefined, 'agent-login-guide');
    const summary = add('summary', '', panel);
    const body = add('div', '', panel, 'agent-guide-content');
    const nav = doc.defaultView.navigator;
    const platform = nav.userAgentData?.platform || nav.platform;
    let identity = '', revision = 0;
    function show(client, mode, info, required, missing) {
      const guide = catalog.guide(client.id, mode, info);
      panel.hidden = !guide;
      if (!guide) return;
      const key = [client.id, mode, info?.loginTarget, info?.cliAvailable, required, missing].join(':');
      if (identity === key) return;
      const version = ++revision;
      identity = key;
      body.replaceChildren();
      const terminal = !!guide.command;
      const unavailable = info?.cliAvailable === false && mode !== 'desktop';
      const embedded = guide.kind === 'embedded';
      const shortName = client.label.split(/[ ·（]/)[0];
      const desktop = mode === 'desktop';
      summary.textContent = embedded ? '怎样使用 WorkBuddy？' : desktop ? '如何在桌面版接单？'
        : guide.kind === 'manual' ? '如何导入配置？' : (unavailable ? '安装与登录指南' : terminal ? '如何登录命令行？' : '如何登录？');
      panel.open = !!(required || embedded || desktop || unavailable && !missing);
      const content = add('div', '', body, 'agent-guide-steps');
      const note = add('p', '', body, 'agent-guide-note');
      note.setAttribute('role','status');
      const action = (label, callback, parent = content) => {
        const b = add('button', label, parent);
        b.type = 'button';
        b.onclick = async event => {
          if (!event.isTrusted || b.disabled) return;
          b.disabled = true;
          try { await callback(); }
          finally { b.disabled = false; }
        };
        return b;
      };
      const step = text => add('li', text, list);
      const copy = (command, parent, name) => {
        const line = add('div', '', parent, 'agent-guide-command');
        const code = add('code', command, line);
        const button = action('复制', async () => {
          try {
            await nav.clipboard.writeText(command);
            button.textContent = '已复制';
            note.textContent = name === '终端' ? '请粘贴到系统终端，按回车。' : '请粘贴到已启动的客户端内，按回车。';
          } catch {
            const range = doc.createRange();
            range.selectNodeContents(code);
            const selection = doc.getSelection();
            selection.removeAllRanges(); selection.addRange(range);
            note.textContent = '请手动复制选中的命令。';
          }
        }, line);
        button.setAttribute('aria-label','复制' + name + '命令 ' + command);
      };
      if (unavailable && client.id==='codex') {
        add('p', /^win/i.test(platform) ? '在 Windows 上安装 Codex 命令行，完成后点「重新检测应用」。' :
          '请安装 Codex 应用或命令行，完成后点「重新检测应用」。', content);
        const link=add('a','查看 Codex 官方安装说明 ↗',body);
        link.href='https://developers.openai.com/codex/cli/';
        link.target='_blank';link.rel='noopener noreferrer';
        return;
      }
      if (unavailable && !info?.issue) add('p', terminal ? '先按官方说明安装命令行工具。若终端显示“找不到命令”，安装后请重开终端。' : '请先安装对应的官方应用或组件。', content);
      const canLaunch = !missing && !unavailable && info?.loginTarget === (terminal ? 'terminal' : 'desktop') && !embedded;
      if (canLaunch) {
        const launch = action(terminal ? '打开登录终端' : '打开 ' + (client.id === 'dsh' ? 'DeepSeek Harness' : shortName), async () => {
          note.textContent = '正在打开…';
          try {
            await open(client.id);
            if (version !== revision) return;
            note.textContent = terminal ? '已请求打开终端并执行第一条命令。请在终端按提示继续。' : '请在桌面应用中完成登录。';
            if (!desktop) resume();
          } catch {
            note.textContent = terminal ? '未能打开终端，请按下面的步骤手动登录。' : '请从应用列表手动打开客户端。';
          }
        });
        launch.className = 'agent-guide-launch';
      }
      if (guide.kind === 'inline' && !unavailable && !missing && inline) action(guide.action, inline).className = 'agent-guide-launch';
      const list = add('ol', '', content);
      if (terminal) {
        const first = step((canLaunch ? '上方按钮会自动运行这条命令。如要手动登录，' : '在系统终端运行。') + catalog.terminalHint(platform));
        copy(guide.command.join(' '), first, '终端');
        if (guide.inside) {
          const next = step('进入 ' + client.label.split(' · ')[0] + ' 后，若未出现登录选项，在客户端内输入并回车。');
          copy(guide.inside, next, '客户端');
        }
      }
      step(guide.step);
      if (terminal) step('终端提示成功后回到这里，点下方按钮测试并保存。');
      if (desktop) {
        step('在 WorkBuddy 的「专家·技能·连接器 → 连接器 → 自定义连接器 → MCP 服务管理」中信任并启用 brevess 和 brevess-presentations。');
        step('回到这里复制接单指令，粘贴到 WorkBuddy 新会话并发送，等待测试回复。');
      }
      if (embedded) {
        const row = add('div', '', content, 'agent-guide-switch');
        action('用桌面版接单', () => choose('workbuddy','desktop'), row);
        action('改用 CodeBuddy Code', () => choose('codebuddy'), row);
      }
      const link = add('a', '官方说明 ↗', body);
      link.href = guide.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
    }
    return {show, expand(){ panel.open = true; }, collapse(){ panel.open = false; }, disable(value){ body.inert = value; }};
  };
})(globalThis);
