/* Transient Q&A activity. Only normalized public events reach this view.
 * A search preference or a reasoning setting is not evidence of live work. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BrevessChatProgress = api;
})(globalThis, root => {
  'use strict';

  function activity(item, event) {
    if (item.kind === 'public_reasoning') return 'reasoning';
    if (item.kind === 'search') return item.stage === 'reading' ? 'reading'
      : item.stage === 'completed' ? 'sources' : 'search';
    if (['waiting','tool','reading','thinking'].includes(event.activity)) return event.activity;
    if (item.kind === 'summary') return 'summary';
    switch (event.phase) {
      case 'chat_started': return 'prepare';
      case 'chat_search_deciding': return 'thinking';
      case 'chat_search_retry': return 'retry';
      case 'chat_repairing_format': case 'chat_json_fallback': return 'check';
      case 'chat_continuing': return 'writing';
      default: return 'waiting';
    }
  }

  // Decorate only the fresh copy returned by the bounded, sequence-aware reducer.
  function reduce(state, item, operationId, event = {}) {
    const next = root.SciLLM.reduceArticleChatProcess(state, item, operationId);
    if (next && next !== state && next.items.length) {
      const last = next.items.at(-1);
      last.activity = activity(item, event);
      last.setup = !event.activity && ['chat_started','chat_context_ready','chat_search_deciding'].includes(event.phase);
    }
    return next;
  }

  function describe(turn, state, active) {
    const last = state?.items.at(-1);
    if (!active) {
      if (turn.status === 'error' || turn.status === 'failed') return ['error', '回答失败'];
      if (['interrupted', 'cancelled', 'truncated', 'incomplete'].includes(turn.status)) return ['stopped', '处理记录'];
      return ['history', state?.items.some(row => row.kind === 'public_reasoning') ? '思考与处理记录' : '处理记录'];
    }
    if (turn.status === 'queued') return ['queued', '等待上一轮完成'];
    if (turn.chatStage === 'finishing') return ['check', '正在保存回答'];
    if (state?.writing) return ['writing', '正在生成回答 · 待核验'];
    if (last) {
      switch (last.activity) {
        case 'reasoning': return ['reasoning', '正在推理'];
        case 'summary': return ['thinking', '思考摘要'];
        case 'search': return ['search', '正在联网检索'];
        case 'retry': return ['search', '未找到可核验的引用，正在重新检索'];
        case 'sources': return ['sources', '检索完成 · 来源待核验'];
        case 'reading': return ['reading', last.kind === 'search' ? '正在阅读来源' : last.text];
        case 'prepare': return ['prepare', '正在准备问答'];
        case 'thinking': return ['thinking', last.kind === 'summary' ? last.text : '正在判断是否需要联网'];
        case 'tool': return ['tool', last.kind === 'summary' ? '正在调用网页工具' : last.text];
        case 'check': return ['check', '正在整理回答格式'];
        case 'writing': return ['writing', '正在继续生成'];
        default: return ['waiting', last.text.split('\n', 1)[0].replace(/[。…]+$/u, '')];
      }
    }
    if (turn.chatStage === 'saving') return ['prepare', '正在保存问题'];
    if (turn.chatStage === 'context') return ['reading', '正在准备原文和图表'];
    if (turn.answerBlocks?.length) return ['writing', '正在继续生成'];
    return ['waiting', '等待模型响应'];
  }

  // Drawings stay local. Each moving part is a separate path so only the
  // relevant detail moves, even when a provider emits dozens of deltas/sec.
  const art = {
    prepare: ['M6 2.5h8l5 5V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V4a1.5 1.5 0 0 1 1-1.5ZM14 3v5h5', 'M8.5 11.5h7M8.5 15h5'],
    queued: ['M5 3h14M5 21h14M7 3v3q0 2 5 6-5 4-5 6v3m10 0v-3q0-2-5-6 5-4 5-6V3', 'M10 7h4l-2 2Z'],
    waiting: ['M4 10v4', 'M9 6v12', 'M14 8v8', 'M19 10v4'],
    thinking: ['M10 4q1 8 8 9-7 1-8 8-1-7-8-8 7-1 8-9Z', 'M18 1.7v6M15 4.7h6M19.5 17.5v4m-2-2h4'],
    reasoning: ['M12 5a3 3 0 0 0-5.8.5A4.2 4.2 0 0 0 4 12a4 4 0 0 0 2.1 6.4A3 3 0 0 0 12 19Zm0 0a3 3 0 0 1 5.8.5A4.2 4.2 0 0 1 20 12a4 4 0 0 1-2.1 6.4A3 3 0 0 1 12 19', 'M6 5.5Q6 9 8.5 9M17.8 5.5Q18 9 15.5 9', 'M7 15q.3-2.5 2.5-2.5M17 15q-.3-2.5-2.5-2.5'],
    search: ['M18.5 10.5a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM16.2 16.2l5.3 5.3M3 10.5h15', 'M10.5 2.5q-7 8 0 16 7-8 0-16Z'],
    reading: ['M12 6Q8 3 2 4.5v14Q8 17 12 20q4-3 10-1.5v-14Q16 3 12 6v14', 'M5 9h4m6 0h4M5 12h4m6 0h4'],
    sources: ['M10 14a5 5 0 0 0 7-.4l3-3A5 5 0 0 0 13 3.5L11 5.5', 'M14 10a5 5 0 0 0-7 .4l-3 3A5 5 0 0 0 11 20.5l2-2'],
    tool: ['M21 4.5a6 6 0 0 1-7.6 7.7L6 20a2.4 2.4 0 0 1-3.4-3.4l7.9-7.5a6 6 0 0 1 7.5-7l-4 4 3 3Z'],
    writing: ['M12 21h9', 'M3 20.5l1-5L16.5 3a2.8 2.8 0 0 1 4 4L8 19.5l-5 1ZM14.5 5l4 4'],
    check: ['M12 2.5q4 2 8 2.5v7q-1 6-8 9.5Q5 18 4 12V5q4-.5 8-2.5Z', 'm8 12 2.5 2.5L16 9'],
    history: ['M4 6h16M4 12h10M4 18h6m4-1 2.5 2.5L22 14'],
    stopped: ['M4 6h16M4 12h10M4 18h6m5-3v6m5-6v6'],
    error: ['M12 3 1.8 21h20.4ZM12 9v5m0 3v.2']
  };

  function icon(action) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of art[action] || art.waiting) {
      const path = document.createElementNS(svg.namespaceURI, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    return svg;
  }
  function node(tag, cls) {
    const el = document.createElement(tag);
    el.className = cls;
    return el;
  }

  function heading(el, turn, label) {
    const providerId = String(turn.route?.providerId || turn.providerId || '');
    const profileId = turn.route?.effectiveProfileId || turn.selectedProfileId;
    const profile = typeof llmSettingsState !== 'undefined' && llmSettingsState?.settings?.profiles?.[profileId];
    const agent = (providerId?.startsWith('client:') || ['codex-local','deepseek-harness'].includes(providerId))
      && root.BrevessAgentLogin?.brand(providerId);
    const connection = profile && (!providerId || profile.providerId === providerId) ? profile : {providerId};
    const brand = agent || (connection.providerId && root.SciLLM?.getChatModelBrand?.(connection, turn.route?.model || turn.model))
      || root.SciLLM?.getProviderBrand?.(connection);
    if (el.dataset.brand === (brand?.src || '') && el.textContent === label) return;
    el.textContent = label;
    el.dataset.brand = brand?.src || '';
    if (brand) {
      const image = node('img', 'article-chat-brand');
      image.alt = ''; image.src = brand.src;
      image.addEventListener('error', () => image.remove(), {once:true});
      el.prepend(image);
    }
  }

  function create() {
    const panel = node('section', 'article-chat-process');
    const details = node('details', 'article-chat-process-details');
    const summary = document.createElement('summary');
    const live = node('span', 'article-chat-live-label');
    live.setAttribute('role', 'status');
    const log = node('div', 'article-chat-process-log');
    log.setAttribute('aria-live', 'off');
    summary.append(node('span', 'article-chat-live-icon'), live);
    details.append(summary, log);
    summary.addEventListener('click', () => { panel.dataset.manual = 'true'; });
    details.addEventListener('toggle', () => {
      if (details.open && panel.dataset.wasActive === 'true') log.scrollTop = log.scrollHeight;
    });
    panel.append(details);
    return panel;
  }

  function searchDetails(body, text) {
    body.replaceChildren();
    for (const line of text.split('\n')) {
      const child = document.createElement('div');
      child.textContent = line;
      if (/^https:\/\/[^\s]+$/u.test(line)) {
        try {
          const url = new URL(line);
          if (!url.username && !url.password) {
            const a = document.createElement('a');
            a.textContent = url.hostname; a.href = url.href; a.title = url.href;
            a.target = '_blank'; a.rel = 'noopener noreferrer'; child.replaceChildren(a);
          }
        } catch { /* Retain plain text for malformed links. */ }
      }
      body.append(child);
    }
  }

  function render(panel, turn, state, active) {
    const items = state?.items || [];
    panel.hidden = !active && !items.length;
    const operation = String(state?.operationId || turn.operationId || turn.turnId);
    const details = panel.firstElementChild, summary = details.firstElementChild, log = details.lastElementChild;
    if (operation !== panel.dataset.operationId || !active && panel.dataset.wasActive === 'true') {
      details.open = false;
      delete panel.dataset.manual;
      panel.dataset.operationId = operation;
      summary.querySelector('.article-chat-elapsed')?.remove();
    }
    panel.dataset.wasActive = String(active);
    if (panel.hidden) return;
    const [action, label] = describe(turn, state, active);
    if (panel.dataset.activity !== action) {
      panel.dataset.activity = action;
      summary.firstElementChild.replaceChildren(icon(action));
    }
    const live = summary.querySelector('.article-chat-live-label');
    const title = root.SciLLM?.translateInterfaceText?.(label) || label;
    if (live.textContent !== title) live.textContent = title;
    summary.title = state?.truncated ? '较早的过程已省略，显示最近的步骤' : '查看本轮步骤和服务返回的公开思考';
    const last = items.at(-1);
    const show = last && (last.kind === 'public_reasoning' || last.activity === 'summary' ||
      last.kind === 'search' && last.text.includes('\n') || last.activity === 'tool' && last.kind === 'summary');
    if (active && !panel.dataset.manual) details.open = Boolean(show && !state.writing && action !== 'check');
    const follow = active && details.open && log.scrollHeight - log.scrollTop - log.clientHeight <= 48;
    // Once there is actual activity, omit the preparation boilerplate.
    const entries = items.filter(item => !item.setup);
    const rows = entries.length ? entries : items.length ? items : [{text:label, activity:action, kind:'stage'}];
    rows.forEach((item, index) => {
      let row = log.children[index];
      if (!row) {
        row = node('div', 'article-chat-process-entry');
        row.append(node('div', 'article-chat-entry-text'));
        log.append(row);
      }
      if (row.dataset.activity !== item.activity) {
        row.dataset.activity = item.activity;
        row.querySelector('svg')?.remove();
        row.prepend(icon(item.activity === 'summary' ? 'thinking' : item.activity === 'retry' ? 'search' : item.activity));
      }
      const body = row.lastElementChild;
      if (row.dataset.kind === item.kind && row._renderedText === item.text) return;
      row.dataset.kind = item.kind || 'stage';
      row._renderedText = item.text;
      if (item.kind === 'search') searchDetails(body, item.text);
      else if (body.firstChild?.nodeType === 3 && item.text.startsWith(body.firstChild.data))
        body.firstChild.appendData(item.text.slice(body.firstChild.length));
      else body.textContent = item.text;
    });
    while (log.children.length > rows.length) log.lastChild.remove();
    if (follow) log.scrollTop = log.scrollHeight;
  }
  // Preparation, live model calls and cross-page reads can overlap. They
  // share an icon, but only the original route owns the cancel action.
  const activeSends = new Map();
  // Draw only at the start of a new send. Progress snapshots, retries and
  // overlapping tickets share the face until the button returns to idle.
  const catProbability = 0.01;
  let face = null;
  function syncSend(send) {
    if (!send) return;
    const busy = String(send.dataset.mode === 'cancel' || activeSends.size > 0);
    if (busy === 'false') face = null;
    else if (face === null) face = activeSends.size && Math.random() < catProbability ? 'cat' : 'brevie';
    if (face === 'cat') {
      if (send.dataset.brevieCat !== 'true') send.dataset.brevieCat = 'true';
    } else if (send.dataset.brevieCat !== undefined) delete send.dataset.brevieCat;
    if (send.getAttribute('aria-busy') !== busy) send.setAttribute('aria-busy', busy);
  }
  function setSending(source, value) {
    if (value) {
      if (activeSends.get(source) === value) return;
      activeSends.set(source, value);
    } else if (!activeSends.delete(source)) return;
    syncSend(root.document?.getElementById('sendArticleChat'));
  }
  function beginSend(source) {
    const ticket = {};
    setSending(source, ticket);
    return () => {
      if (activeSends.get(source) === ticket) setSending(source, false);
    };
  }
  function renderSend(send, label) {
    const loading = send.dataset.mode === 'cancel';
    send.classList.toggle('is-llm-pending', loading);
    const name = send.querySelector('#sendArticleChatLabel');
    if (name && name.textContent !== label) name.textContent = label;
    send.setAttribute('aria-label', label);
    if (loading) send.title = label;
    else send.removeAttribute('title');
    syncSend(send);
  }
  function resetSend(label) {
    activeSends.delete('preparing');
    activeSends.delete('connected');
    const send = root.document?.getElementById('sendArticleChat');
    if (send) {
      send.dataset.mode = 'send';
      renderSend(send, label);
    }
  }
  return {create, reduce, render, heading, describe, renderSend, setSending, beginSend, resetSend};
});
