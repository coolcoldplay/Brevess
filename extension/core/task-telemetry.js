(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const clean = (value, limit = 160) => String(value || '').normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, limit);
  const count = value => typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.min(Number.MAX_SAFE_INTEGER, Math.round(value)) : null;
  const add = (a, b) => Math.min(Number.MAX_SAFE_INTEGER, a + b);

  function translationProgress(value) {
    if (!Number.isSafeInteger(value?.total) || value.total <= 0 ||
        !Number.isSafeInteger(value.completed) || value.completed < 0 || value.completed > value.total) return null;
    return { total: value.total, completed: value.completed,
      cause: ['save', 'receipt', 'timeout', 'engine'].includes(value.cause) ? value.cause : '' };
  }

  // Only metadata is accepted here. Prompts, responses and document content are
  // deliberately absent from the public task summary.
  function createTaskTelemetry(options = {}) {
    const rows = Array.isArray(options.events) ? options.events : [];
    const models = new Map();
    let input = 0, output = 0, inputKnown = 0, outputKnown = 0, known = 0;
    for (const row of rows) {
      const providerId = clean(row?.providerId, 60);
      const model = clean(row?.model);
      const key = `${providerId}\u0000${model}`;
      if (model && !models.has(key) && models.size < 16) {
        models.set(key, { providerId, model, requests: 0 });
      }
      if (models.has(key)) models.get(key).requests += 1;
      const inCount = count(row?.inputTokens), outCount = count(row?.outputTokens);
      const explicit = row?.usageProvided !== false;
      const hasInput = explicit && row?.inputTokensProvided !== false && inCount !== null;
      const hasOutput = explicit && row?.outputTokensProvided !== false && outCount !== null;
      if (hasInput) { input = add(input, inCount); inputKnown += 1; }
      if (hasOutput) { output = add(output, outCount); outputKnown += 1; }
      if (hasInput && hasOutput) known += 1;
    }
    const requests = rows.length;
    const complete = requests > 0 && known === requests;
    const some = inputKnown > 0 || outputKnown > 0;
    const started = count(options.startedAt), finished = count(options.finishedAt);
    const progress = options.label === '全文翻译' && translationProgress(options.translationProgress);
    return {
      taskId: clean(options.taskId, 80), label: clean(options.label, 80),
      ...(progress ? { translationProgress: progress } : {}),
      operationId: clean(options.operationId, 160),
      status: ['success', 'failed', 'cancelled'].includes(options.status) ? options.status : 'success',
      startedAt: started, finishedAt: finished,
      engine: clean(options.engine), models: [...models.values()], requests,
      elapsedMs: started !== null && finished !== null ? Math.max(0, finished - started) : 0,
      inputTokens: inputKnown ? input : null, outputTokens: outputKnown ? output : null,
      totalTokens: inputKnown && outputKnown ? add(input, output) : null,
      usageState: complete ? 'complete' : some ? 'partial' : 'unavailable',
      missingUsageRequests: requests - known, estimated: rows.some(row => row?.estimated === true)
    };
  }

  function formatTaskTelemetry(value = {}) {
    const status = { success: '完成', failed: '失败', cancelled: '取消' }[value.status] || '完成';
    const modelList = Array.isArray(value.models) ? value.models.slice(0, 16)
      .map(row => clean(row?.model)).filter(Boolean) : [];
    const model = [...new Set(modelList)].join('、') || clean(value.engine) || '模型未确认';
    const ms = count(value.elapsedMs) || 0;
    const duration = ms < 60000 ? `${(ms / 1000).toFixed(1)} 秒`
      : `${Math.floor(ms / 60000)} 分 ${Math.round((ms % 60000) / 1000)} 秒`;
    const number = n => count(n) === null ? '未提供' : count(n).toLocaleString('en-US');
    const tokens = value.usageState === 'unavailable' ? 'Token：未提供'
      : `Token${value.estimated ? '（估算）' : ''}：输入 ${number(value.inputTokens)} · ` +
        `输出 ${number(value.outputTokens)} · 总计 ${number(value.totalTokens)}` +
        (value.usageState === 'partial' ? '（部分用量）' : '');
    const progress = value.label === '全文翻译' && translationProgress(value.translationProgress);
    const reason = progress && ({ save: '译文保存失败', receipt: '请求回执待确认', timeout: '翻译引擎响应超时',
      engine: '翻译引擎未能处理部分原文' })[progress.cause];
    const summary = progress ? `全文翻译已完成 ${progress.completed}/${progress.total} 段` +
      (progress.completed < progress.total ? `，${progress.total - progress.completed} 段未完成${reason ? '（' + reason + '）' : ''}` : '') :
      (clean(value.label, 80) || '任务') + status;
    return `${summary} · 模型：${model} · 耗时 ${duration} · ${tokens}` +
      (count(value.requests) > 0 ? ` · ${count(value.requests)} 次调用` : '');
  }
  function mergeTaskTelemetry(values, options = {}) {
    const rows = (Array.isArray(values) ? values : [values]).filter(v => v && typeof v === 'object');
    if (!rows.length) return null;
    const models = new Map();
    let requests = 0, missing = 0, input = 0, output = 0, hasInput = false, hasOutput = false;
    let elapsed = 0, estimated = false, complete = true;
    for (const row of rows) {
      const n = count(row.requests) ?? 1;
      requests = add(requests, n);
      elapsed = add(elapsed, count(row.elapsedMs) || 0);
      if (n === 0) continue;
      estimated ||= row.estimated === true;
      const unavailable = row.usageState === 'unavailable';
      const i = unavailable ? null : count(row.inputTokens), o = unavailable ? null : count(row.outputTokens);
      if (i !== null) { input = add(input, i); hasInput = true; }
      if (o !== null) { output = add(output, o); hasOutput = true; }
      const isComplete = row.usageState ? row.usageState === 'complete' : i !== null && o !== null;
      complete &&= isComplete;
      missing = add(missing, Math.min(n, count(row.missingUsageRequests) ?? (isComplete ? 0 : n)));
      for (const item of Array.isArray(row.models) ? row.models : []) {
        const model = clean(item?.model), providerId = clean(item?.providerId, 60);
        const key = `${providerId}\u0000${model}`;
        if (!model || (!models.has(key) && models.size >= 16)) continue;
        if (!models.has(key)) models.set(key, { model, providerId, requests: 0 });
        models.get(key).requests = add(models.get(key).requests, count(item.requests) || 0);
      }
    }
    const started = count(options.startedAt), finished = count(options.finishedAt);
    return {
      taskId: clean(options.taskId || rows[0].taskId, 80), label: clean(options.label || rows[0].label, 80),
      operationId: clean(options.operationId || rows[0].operationId, 160),
      status: ['success', 'failed', 'cancelled'].includes(options.status) ? options.status : rows.at(-1).status || 'success',
      startedAt: started, finishedAt: finished,
      engine: clean(options.engine || rows[0].engine), models: [...models.values()], requests,
      elapsedMs: started !== null && finished !== null ? Math.max(0, finished - started) : elapsed,
      inputTokens: hasInput ? input : null, outputTokens: hasOutput ? output : null,
      totalTokens: hasInput && hasOutput ? add(input, output) : null,
      usageState: complete && requests > 0 ? 'complete' : hasInput || hasOutput ? 'partial' : 'unavailable',
      missingUsageRequests: missing, estimated
    };
  }
  // Persist the receipt only. Never copy provider payloads, prompts, model
  // options or credentials to a turn. A prefix cache hit is still billed input.
  function normalizeChatUsage(value, elapsedMs = null) {
    const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const valid = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
    const duration = valid(raw.elapsedMs) ?? valid(elapsedMs);
    if (!value && duration === null) return null;
    const requests = valid(raw.requests);
    const cached = !requests && (raw.cached === true || raw.engine === '缓存（未调用模型）');
    // Older versions replaced missing counts with two zeroes on save.
    const legacyZero = !raw.usageState && raw.usageProvided !== true && raw.inputTokens === 0 && raw.outputTokens === 0;
    const absent = raw.usageState === 'unavailable' || raw.usageProvided === false || cached || legacyZero;
    const input = absent || raw.inputTokensProvided === false ? null
      : valid(raw.inputTokens ?? raw.input_tokens ?? raw.prompt_tokens ?? raw.promptTokenCount);
    const output = absent || raw.outputTokensProvided === false ? null
      : valid(raw.outputTokens ?? raw.output_tokens ?? raw.completion_tokens ?? raw.candidatesTokenCount);
    const partial = raw.usageState === 'partial' || raw.missingUsageRequests > 0 ||
      raw.searchUsageIncluded === false || input === null || output === null;
    const explicitTotal = absent || raw.inputTokensProvided === false || raw.outputTokensProvided === false
      ? null : valid(raw.totalTokens ?? raw.total_tokens ?? raw.totalTokenCount);
    const total = input !== null && output !== null ? valid(input + output) : explicitTotal;
    const known = input !== null || output !== null || total !== null;
    return {
      inputTokens: input, outputTokens: output, totalTokens: total,
      cacheHitTokens: valid(raw.cacheHitTokens),
      elapsedMs: duration, requests, estimated: raw.estimated === true,
      usageState: known ? (partial || total === null ? 'partial' : 'complete') : 'unavailable',
      ...(cached ? {cached: true} : {})
    };
  }

  function chatUsageForReply(result, operationId, elapsedMs, progress, prior) {
    const receipt = result?.notificationUsage || result?.notificationTask;
    if ((result?.operationId && result.operationId !== operationId) ||
        (receipt?.operationId && receipt.operationId !== operationId)) return null;
    const cached = (result?.cacheHit === true || result?.cacheHits > 0) && !receipt?.requests;
    // A provider can report measured generation counts while explicitly
    // excluding the external search work. Do not lose that qualification.
    let source = receipt || result?.usage || progress;
    if (cached) source = {...receipt, cached: true};
    else if (receipt?.usageState === 'unavailable' && (result?.usage || progress)) {
      // Some transports expose just the last stream, with no request-level
      // receipt. That is a lower bound when there might have been retries.
      const last = normalizeChatUsage(result?.usage || progress);
      if (last.usageState !== 'unavailable') {
        source = {...last, elapsedMs:receipt.elapsedMs, requests:receipt.requests || null, usageState:'partial'};
      }
    }
    else if (receipt && result?.usage?.searchUsageIncluded === false) {
      source = {...receipt, searchUsageIncluded:false, estimated:receipt.estimated || result.usage.estimated};
    }
    const current = normalizeChatUsage(source, elapsedMs);
    if (!prior || !current) return current;
    // A reply to an Agent clarification continues this turn. Count only
    // active requests, excluding the time spent waiting for the reader.
    const previous = normalizeChatUsage(prior);
    const combined = mergeTaskTelemetry([previous, current]);
    if (previous.elapsedMs == null || current.elapsedMs == null) combined.elapsedMs = null;
    return normalizeChatUsage(combined);
  }

  // Direct SDKs can send usage snapshots several times and repeat them on
  // completion. Each stream (including tool rounds and repairs) counts once.
  function chatUsageTransport(transport) {
    const rows = [];
    async function* observe(method, request) {
      const row = {usageProvided: false};
      const index = rows.push(row) - 1;
      let reported = false;
      const onProviderTelemetry = event => {
        // Web filters, repairs and fallback calls report once per request.
        // Their callbacks take precedence over streamed snapshots.
        const usage = normalizeChatUsage(event);
        if (reported) rows.push(usage);
        else rows[index] = usage;
        reported = true;
        request.onProviderTelemetry?.(event);
      };
      const options = method === 'streamTurn' ? request : {...request, onProviderTelemetry};
      for await (const event of transport[method](options)) {
        if (!reported && event?.usage && ['usage', 'metadata', 'completed'].includes(event.type)) {
          const u = event.usage;
          const snapshot = u.lastTokenUsage || u.last_token_usage || u.last || u;
          const usage = normalizeChatUsage(snapshot);
          if (usage.inputTokens !== null) row.inputTokens = usage.inputTokens;
          if (usage.outputTokens !== null) row.outputTokens = usage.outputTokens;
          if (usage.totalTokens !== null) row.totalTokens = usage.totalTokens;
          row.usageProvided = row.inputTokens != null || row.outputTokens != null || row.totalTokens != null;
          if (snapshot.usageState === 'partial' || snapshot.searchUsageIncluded === false || u.searchUsageIncluded === false)
            row.usageState = 'partial';
          row.estimated ||= usage.estimated || u.estimated === true;
        }
        yield event;
      }
    }
    return {
      generateTextStream: request => observe('generateTextStream', request),
      streamTurn: request => observe('streamTurn', request),
      receipt(startedAt) {
        const task = createTaskTelemetry({events:rows, startedAt, finishedAt:Date.now()});
        if (task.usageState === 'complete' && rows.some(row => row?.usageState === 'partial')) task.usageState = 'partial';
        if (task.totalTokens === null && rows.length && rows.every(row => Number.isSafeInteger(row?.totalTokens))) {
          task.totalTokens = rows.reduce((total,row) => add(total,row.totalTokens),0);
          task.usageState = 'partial';
        }
        return normalizeChatUsage(task);
      }
    };
  }

  function formatChatUsage(turn, english = globalThis.SciLLM?.getInterfaceLanguage?.() === 'en') {
    if (!turn || ['pending', 'queued', 'generating', 'waiting_agent', 'unanswered'].includes(turn.status) ||
        (turn.presentation && (turn.presentation.kind !== 'chat' || turn.presentation.state !== 'ready')) ||
        !(turn.answerBlocks?.length || turn.answer || turn.text || turn.summary)) return '';
    const usage = normalizeChatUsage(turn.usage);
    const label = (zh, en) => english ? en : zh;
    const missing = label('未提供', 'unavailable');
    const number = n => n === null ? missing : n.toLocaleString('en-US');
    const parts = [];
    if (usage?.cached) parts.push(label('缓存（未调用模型）', 'Cached (no model call)'));
    if (!usage || usage.usageState === 'unavailable') {
      parts.push(label('Token 未提供', 'Tokens unavailable'));
    } else {
      parts.push(label('输入 ', 'Input ') + number(usage.inputTokens));
      parts.push(label('输出 ', 'Output ') + number(usage.outputTokens));
      parts.push(label('总计 ', 'Total ') + number(usage.totalTokens) +
        (usage.totalTokens === null ? '' : label(' Token', ' tokens')));
      if (usage.estimated) parts.push(label('估算', 'Estimated'));
      if (usage.usageState === 'partial') parts.push(label('部分用量', 'Partial usage'));
    }
    const duration = usage?.elapsedMs == null ? label('耗时未提供', 'Duration unavailable')
      : (usage.elapsedMs / 1000).toFixed(1) + label(' 秒', ' s');
    parts.push(turn.presentation && usage?.elapsedMs != null
      ? label('委托总耗时 ', 'Handoff duration ') + duration + label('（含等待）', ' (including waits)') : duration);
    return parts.join(' · ');
  }

  function renderChatUsage(parent, turn, before = null) {
    const text = formatChatUsage(turn);
    let node = parent.querySelector(':scope > .article-chat-usage');
    if (!text) { node?.remove(); return; }
    if (!node) {
      node = parent.ownerDocument.createElement('small');
      node.className = 'article-chat-usage';
      node.setAttribute('translate', 'no');
      parent.insertBefore(node, before);
    }
    if (node.textContent === text) return;
    node.replaceChildren();
    for (const part of text.split(' · ')) {
      if (node.firstChild) node.append(' · ');
      const field = parent.ownerDocument.createElement('span');
      field.textContent = part;
      node.append(field);
    }
  }

  // A disconnected Chrome message is not proof the provider didn't run.
  // Wait for the original job in short windows. A lookup has no prompt, no
  // credentials and cannot start work, even if the worker or tab was replaced.
  const receiptActions = new Set([
    'LLM_ASK_ARTICLE','LLM_TRANSLATE_ABBREVIATIONS','LLM_AUTOFILL_LITERATURE_NOTE',
    'askArticleWithLLM','highlightArticleMatchesWithLLM','regenerateArticleChatTurn','cancelArticleChatWithLLM',
    'deleteArticleChatTurn','deleteArticleChatAnswer','deleteQueuedArticleChatTurn',
    'updateArticleAbbreviationTranslations','analyzeFiguresWithLLM','analyzeSingleFigurePanelWithLLM','autofillLiteratureNoteWithLLM'
  ]);
  const receipts = new Map();
  const disconnected = () => Object.assign(new Error(
    '连接已中断，无法确认本次结果。请检查已保存内容后再重试。'
  ), { code: 'AI_REPLY_UNCONFIRMED' });

  async function sendAiWithReceipt(send, message) {
    const name = message.action || message.type;
    if (!receiptActions.has(name) || !globalThis.crypto?.randomUUID) return send(message);
    const id = globalThis.crypto.randomUUID();
    const lookup = { [message.action ? 'action' : 'type']:name, aiReceipt:id, aiLookup:true };
    let next = { ...message, aiReceipt:id };
    let losses = 0;
    for (;;) {
      try {
        const result = await send(next);
        if (result?.aiMissing === id) throw disconnected();
        if (result?.aiPending !== id && result !== undefined) return result;
        if (result === undefined && ++losses > 2) throw disconnected();
      } catch (error) {
        if (!/message (?:channel|port) closed|asynchronous response|receiving end does not exist/i.test(String(error?.message))) throw error;
        if (++losses > 2) throw disconnected();
      }
      next = lookup;
    }
  }

  async function receiveAiWithReceipt(message, sender, run, waitMs = 15000) {
    const { aiReceipt:id, aiLookup, ...payload } = message;
    const name = payload.action || payload.type;
    if (!receiptActions.has(name) || !/^[a-f0-9-]{36}$/i.test(id) || !sender?.id) {
      return { aiMissing:id };
    }
    const key = JSON.stringify([sender.id,sender.tab?.id,sender.frameId,sender.documentId || sender.url,name,id]);
    let job = receipts.get(key);
    if (!job) {
      if (aiLookup || receipts.size >= 96) return { aiMissing:id };
      job = Promise.resolve().then(() => run(payload)).catch(() => ({
        success:false, code:'AI_TASK_INTERRUPTED',
        error:message.action ? '本次操作未完成，请检查已保存内容。' :
          { code:'AI_TASK_INTERRUPTED', message:'本次任务意外中断，请检查已保存内容。' }
      }));
      receipts.set(key,job);
      void job.then(() => {
        const expiry = setTimeout(() => receipts.delete(key), 45000);
        expiry?.unref?.();
      });
    }
    let timer;
    try {
      return await Promise.race([job, new Promise(resolve => {
        timer = setTimeout(() => resolve({aiPending:id}),waitMs);
      })]);
    } finally { clearTimeout(timer); }
  }

  return { createTaskTelemetry, mergeTaskTelemetry, formatTaskTelemetry,
    normalizeChatUsage, chatUsageForReply, chatUsageTransport, formatChatUsage, renderChatUsage,
    sendAiWithReceipt, receiveAiWithReceipt };
});
