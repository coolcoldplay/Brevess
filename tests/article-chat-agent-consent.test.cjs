const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { articleChatMentionedModules } = require('../extension/core/reading-tools.js');

const panel = fs.readFileSync(require.resolve('../extension/core/article-chat-agent-controls.js'), 'utf8');
const background = fs.readFileSync(require.resolve('../extension/background.js'), 'utf8');
const permissions = background.slice(background.indexOf('function handleOutboundPermission('),
  background.indexOf('SciLLM.outboundPrivacy ='));
const question = '@@@解图 检查解图结果与原文是否一致';
const source = 'https://example.org/article';

function fixture({ mode = 'regex', consentGranted = true, cached = null, minimize = false, blocked = false } = {}) {
  const saved = { mode, consentGranted };
  const logs = { prepared: [], finished: [], errors: [], requests: 0, reservations: 0 };
  const sender = { id: 'test', url: 'chrome-extension://test/popup.html' };
  const worker = {
    chrome: {
      runtime: { id: sender.id, getURL: file => 'chrome-extension://test/' + file },
      storage: { local: {} },
      tabs: { sendMessage: async () => ({ success: true, source }) }
    },
    SciLLM: { loadSettings: async () => saved },
    outboundPrivacy: {
      assertSources: async () => {
        if (blocked) throw Error('OUTBOUND_DENIED');
        return { rules: { minimize } };
      },
      reserve: async () => { logs.reservations++; }
    }
  };
  vm.runInNewContext(permissions, worker);
  const sendMessage = message => new Promise(resolve => worker.handleOutboundPermission(message, sender, resolve));
  const input = { value: question, dispatchEvent() {} };
  const env = {
    document: { getElementById: () => null }, BrevessChatAgentControls: {},
    AbortController, Event, TextEncoder, setInterval, clearInterval,
    articleChatAttachments: [], articleChatContextScopes: new Map(),
    renderArticleChatContextScopes() {}, renderArticleChatAttachmentChips() {}, publishConnectedArticleChatProgress() {},
    chrome: { runtime: { sendMessage }, tabs: { connect: () => ({
      postMessage() {}, onDisconnect: { addListener() {} }, disconnect() {}
    }) } },
    capturePanelContext: () => ({ tabId: 42, url: source, browserDocumentId: 'document' }),
    isCurrentPanelContext: () => true,
    llmSettingsState: cached,
    SciLLM: { readerPromptInstruction: () => '' }, articleChatContextScopePayload: () => ({}),
    sendLlmMessage: async message => {
      assert.equal(message.type, 'LLM_GET_SETTINGS');
      return { settings: { ...saved } };
    },
    sendTabMessage: async (_, msg) => {
      if (msg.action === 'beginConnectedArticleChat') {
        logs.prepared.push(msg);
        return { success: true, id: 'lease', turnId: 'turn', materials: {}, source, moduleMode: msg.moduleMode };
      }
      assert.equal(msg.action, 'finishConnectedArticleChat');
      logs.finished.push(msg);
      return { success: true };
    },
    showStatus: text => logs.errors.push(text),
    BrevessArticleReadingTools: {
      async run({ authorize }) {
        await authorize(100);
        logs.requests++;
        return '已核对';
      }
    }
  };
  vm.runInNewContext(panel, env);
  const submit = () => env.BrevessChatAgentControls.submitConnected(input,
    { model: 'offline', source: 'codex-local' }, { moduleMode: 'edit' });
  return { env, worker, saved, logs, input, submit };
}

test('authorized @@@解图 uses saved consent independently of highlighting mode and stale panel state', async () => {
  assert.deepEqual(articleChatMentionedModules(question), ['figures']);
  for (const mode of ['regex', 'llm']) {
    const f = fixture({ mode, cached: { settings: { mode, consentGranted: false } } });
    await f.submit();
    assert.deepEqual(f.logs.errors, []);
    assert.equal(f.logs.prepared[0].question, question);
    assert.equal(f.logs.requests, 1);
    assert.equal(f.logs.reservations, 1);
    assert.equal(f.logs.finished[0].answer, '已核对');
    assert.equal(f.input.value, '');
  }
});

test('revoked, unreadable or restricted settings leave drafts intact and never start a turn', async () => {
  for (const [options, notice] of [
    [{ consentGranted: false }, /隐私与权限/],
    [{ unreadable: true }, /无法读取/],
    [{ consentGranted: 'true' }, /无法读取/],
    [{ minimize: true }, /选中内容/],
    [{ blocked: true }, /禁止发送/]
  ]) {
    const f = fixture({ ...options, cached: { settings: { mode: 'llm', consentGranted: true } } });
    if (options.unreadable) f.env.sendLlmMessage = async () => { throw Error('storage offline'); };
    await f.submit();
    assert.match(f.logs.errors[0], notice);
    assert.equal(f.input.value, question);
    assert.equal(f.logs.prepared.length, 0);
    assert.equal(f.logs.requests, 0);
    assert.equal(f.logs.reservations, 0);
  }
});

test('after a tool call, revocation or a storage failure stops the next dispatch before metering', async () => {
  for (const unreadable of [false, true]) {
    const f = fixture();
    f.env.BrevessArticleReadingTools.run = async ({ authorize }) => {
      await authorize(100);
      f.logs.requests++;
      if (unreadable) f.worker.SciLLM.loadSettings = async () => { throw Error('storage offline'); };
      else f.saved.consentGranted = false;
      await authorize(200);
      f.logs.requests++;
    };
    await f.submit();
    assert.equal(f.logs.requests, 1);
    assert.equal(f.logs.reservations, 1);
    assert.match(f.logs.finished[0].error, unreadable ? /无法读取/ : /正文发送许可/);
  }
});

test('a paper switch while preflighting permission cannot submit to a different paper', async () => {
  const f = fixture();
  f.env.sendLlmMessage = async () => {
    f.env.isCurrentPanelContext = () => false;
    return { settings: f.saved };
  };
  await f.submit();
  assert.equal(f.input.value, question);
  assert.equal(f.logs.prepared.length, 0);
  assert.equal(f.logs.requests, 0);
});

test('ordinary connected Q&A also works with RE and saved consent when the sidebar cache is empty', async () => {
  const f = fixture();
  f.input.value = '请概括本文';
  const transport = {
    async *streamTurn() {
      f.logs.requests++;
      yield { type: 'text_delta', text: '模拟回答' };
      yield { type: 'completed', success: true };
    }
  };
  await f.env.BrevessChatAgentControls.submitConnected(f.input, { source: 'codex-local', info: { transport } });
  assert.deepEqual(f.logs.errors, []);
  assert.equal(f.logs.requests, 1);
  assert.equal(f.logs.reservations, 1);
  assert.equal(f.logs.finished[0].answer, '模拟回答');
});

test('stop finishes the owned turn before a hung connector acknowledges, and rejects late snapshots', async () => {
  const f = fixture(), previews = [];
  const controls = f.env.BrevessChatAgentControls;
  let release, aborted = 0;
  f.env.applyArticleChatStateEvent = event => previews.push(event.text);
  f.env.BrevessArticleReadingTools.run = async ({ authorize, signal, onPartial }) => {
    await authorize(100);
    signal.addEventListener('abort', () => aborted++);
    onPartial('第 1 批核对完毕');
    await new Promise(resolve => { release = resolve; });
    onPartial('第 2 批迟到');
    return '过期回复';
  };
  const running = f.submit();
  await new Promise(setImmediate);
  assert.equal(controls.cancel(), true);
  assert.equal(controls.cancel(), true);
  await new Promise(setImmediate);
  try {
    assert.equal(aborted, 1);
    assert.equal(f.logs.finished.length, 1);
    assert.equal(f.logs.finished[0].id, 'lease');
    assert.equal(f.logs.finished[0].cancelled, true);
    assert.equal(f.logs.finished[0].answer, '第 1 批核对完毕');
    assert.equal(f.logs.finished[0].error, undefined);
    assert.equal(controls.cancel(), false);
    f.input.value = '新问题';
    f.env.BrevessArticleReadingTools.run = async () => '新回答';
    await f.submit();
  } finally {
    release();
    await running;
  }
  await new Promise(setImmediate);
  assert.deepEqual(previews, ['第 1 批核对完毕']);
  assert.deepEqual(f.logs.finished.map(m=>m.answer), ['第 1 批核对完毕','新回答']);
  assert.deepEqual(f.logs.errors, []);
});

test('stop during ordinary streaming does not turn unfinished output into an answer or error', async () => {
  const f = fixture();
  let release;
  const transport = { async *streamTurn() {
    yield { type:'text_delta', text:'未完成' };
    await new Promise(resolve => { release = resolve; });
    yield { type:'completed', success:true };
  }};
  const controls = f.env.BrevessChatAgentControls;
  const running = controls.submitConnected(f.input, { source:'codex-local', info:{ transport } });
  await new Promise(setImmediate);
  controls.cancel();
  await new Promise(setImmediate);
  try {
    assert.equal(f.logs.finished.length, 1);
    assert.equal(f.logs.finished[0].cancelled, true);
    assert.equal(f.logs.finished[0].answer, '');
  } finally {
    release();
    await running;
  }
  await new Promise(setImmediate);
  assert.equal(f.logs.finished.length, 1);
  assert.deepEqual(f.logs.errors, []);
});

test('stopping during preparation releases the lease with no dispatch and retains the draft', async () => {
  const f = fixture(), send = f.env.sendTabMessage;
  f.env.sendTabMessage = async (tab, msg) => {
    if(msg.action==='beginConnectedArticleChat')f.env.BrevessChatAgentControls.cancel();
    return send(tab, msg);
  };
  await f.submit();
  assert.equal(f.logs.requests, 0);
  assert.equal(f.logs.reservations, 0);
  assert.equal(f.logs.finished[0].cancelled, true);
  assert.equal(f.input.value, question);
  assert.deepEqual(f.logs.errors, []);
});

test('a stop after switching papers does not publish saved snippets to the new paper', async () => {
  const f = fixture();
  f.env.BrevessArticleReadingTools.run = async ({ onPartial }) => {
    onPartial('第一篇的资料');
    f.env.isCurrentPanelContext = () => false;
    f.env.BrevessChatAgentControls.cancel();
    return '过期资料';
  };
  await f.submit();
  assert.equal(f.logs.finished[0].answer, '');
  assert.equal(f.logs.finished[0].cancelled, true);
  assert.deepEqual(f.logs.errors, []);
});

test('connected answers retain every batch within public and archive block limits', () => {
  const src = fs.readFileSync(require.resolve('../extension/content.js'), 'utf8');
  const blocksFor = vm.runInNewContext(src.slice(src.indexOf('function connectedArticleChatBlocks'),
    src.indexOf('globalThis.BrevessConnectedArticleChat =')) + '\nconnectedArticleChatBlocks');
  assert.equal(blocksFor('q', '').length, 0);
  const short = blocksFor('q', 'a'.repeat(65536));
  assert.equal(short.length, 1);
  assert.equal(short[0].blockId, 'connected-q');
  const text = Array.from({length:8}, (_, i) => '### Figure ' + (i + 1) + '\n\n' + '段'.repeat(31000)).join('\n\n');
  const blocks = blocksFor('q', text);
  assert.equal(blocks.map(b => b.markdown).join('\n\n'), text);
  assert.equal(new Set(blocks.map(b => b.blockId)).size, blocks.length);
  assert.ok(blocks.every(b => b.markdown.startsWith('### Figure ') && b.markdown.length <= 65536));
  const dense = 'x'.repeat(65535) + '🔬' + 'y'.repeat(67000);
  const chunks = blocksFor('q', dense);
  assert.equal(chunks.map(b => b.markdown).join(''), dense);
  assert.ok(chunks[1].markdown.startsWith('🔬'));
  assert.match(src, /job\.turn\.answerBlocks=connectedArticleChatBlocks\(request\.id,text\)/);
});
