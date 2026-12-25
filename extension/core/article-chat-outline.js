/* A projection of the current, already loaded turns. Keep the original answer
 * nodes mounted, including their citations, interactive tools and live stream. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BrevessChatOutline = api;
})(globalThis, root => {
  'use strict';

  function tree(rows) {
    const roots = [], stack = [];
    for (const row of rows) {
      while (stack.length && stack.at(-1).level >= row.level) stack.pop();
      const node = {...row, children:[]};
      (stack.at(-1)?.children || roots).push(node);
      stack.push(node);
    }
    return roots;
  }

  // Match the bold, standalone subheadings in the conversation navigator.
  const boldTitle = value => value.length >= 2 && value.length <= 96 && !/[。；;.!！]$/u.test(value);
  function plainHeadings(text='') {
    const rows = [];
    let fence = '', offset = 0;
    for (const line of text.split('\n')) {
      const pos = offset;
      offset += line.length + 1;
      const value = line.trim();
      if (fence) {
        if (value.startsWith(fence) && [...value].every(ch => ch === fence[0])) fence = '';
        continue;
      }
      const marker = value.match(/^(`{3,}|~{3,})/);
      if (marker) { fence = marker[0]; continue; }
      const heading = value.match(/^(#{1,6})\s+(.+)$/u);
      const bold = value.match(/^(\*\*|__)(.+)\1$/u);
      if (!heading && !(bold && boldTitle(bold[2]))) continue;
      rows.push({title:(heading || bold)[2], level:heading ? heading[1].length : 4, offset:pos});
    }
    return rows;
  }

  function sections(answer) {
    const rows = [];
    let first = '';
    for (const body of answer.querySelectorAll(':scope > .article-chat-message-content, :scope > .article-chat-answer-blocks > .article-chat-answer-block > .article-chat-message-content')) {
      if (!first) first = (body.firstElementChild || body).textContent.trim().slice(0,420);
      if (!body.childElementCount) {
        for (const row of plainHeadings(body.textContent)) rows.push({...row, target:body});
        continue;
      }
      for (const node of body.children) {
        const heading = node.matches('h1,h2,h3,h4,h5,h6');
        const title = node.textContent.trim();
        if (!heading && !(node.matches('p') && node.childElementCount === 1 &&
            node.firstElementChild.matches('strong,b') && node.firstElementChild.textContent.trim() === title &&
            boldTitle(title))) continue;
        if (title) rows.push({title, level:heading ? Number(node.dataset.markdownLevel || node.tagName[1]) : 4, target:node});
      }
    }
    if (rows.length) return tree(rows);
    const title = first && root.BrevessUnifiedReading?.answerExcerpt?.({text:first});
    return title ? [{title, excerpt:true, children:[]}] : [];
  }

  function make(tag, cls, label) {
    const el = document.createElement(tag);
    el.className = cls;
    if (tag === 'button') el.type = 'button';
    if (label) el.textContent = label;
    return el;
  }
  function mount() {
    const toggle = document.getElementById('collapseAllChatLevels');
    const log = document.getElementById('articleChatMessages');
    if (!toggle || !log) return;
    let timer, saved, mode = '', serial = 0;
    // Compare threads replace their cards together whenever one answer changes.
    const compareFolds = new Map();
    const cards = () => [...log.querySelectorAll('.article-chat-turn:not([hidden])')];
    const label = text => root.SciLLM?.translateInterfaceText?.(text) || text;
    function buttonState() {
      toggle.setAttribute('aria-pressed', String(Boolean(mode)));
      toggle.setAttribute('aria-expanded', String(!!mode && cards().some(card => card.dataset.chatFold !== 'closed')));
      const title = mode ? '单击返回问答，双击仅显示提问' : '单击查看问答大纲，双击仅显示提问';
      toggle.title = label(title);
      toggle.setAttribute('aria-label', toggle.title);
    }

    function display(card, value) {
      card.dataset.chatFold = value;
      if (card.dataset.compareTurn) compareFolds.set(card.dataset.compareTurn,value);
      card.querySelector('.chat-index-question').setAttribute('aria-expanded', String(value !== 'closed'));
    }
    function openAnswer(card, row) {
      display(card, 'answer');
      const target = row?.target || card.querySelector('.article-chat-answer');
      if (!target) return;
      if (!target.hasAttribute('tabindex')) {
        target.tabIndex = -1;
        target.addEventListener('blur', () => target.removeAttribute('tabindex'), {once:true});
      }
      target.focus({preventScroll:true});
      const text = target.firstChild;
      let point = target;
      if (text?.nodeType === 3 && Number.isInteger(row?.offset)) {
        point = document.createRange();
        point.setStart(text, Math.min(text.length,row.offset));
        point.collapse(true);
      }
      log.scrollTop += point.getBoundingClientRect().top - log.getBoundingClientRect().top - 8;
    }
    function headings(card, rows, host) {
      for (const row of rows) {
        const branch = row.children.length > 0;
        const group = make(branch ? 'details' : 'div','chat-index-section');
        const line = make(branch ? 'summary' : 'div','chat-index-row');
        const jump = make('button','chat-index-jump',row.title);
        jump.dataset.conversationPart = row.excerpt ? 'excerpt' : 'heading';
        jump.title = label('查看回答原文');
        jump.addEventListener('click', event => {
          event.preventDefault();
          openAnswer(card, row);
        });
        if (branch) {
          group.open = true;
          line.setAttribute('aria-label', row.title);
        }
        line.append(jump); group.append(line);
        headings(card, row.children, group);
        host.append(group);
      }
    }

    function sync(container, reset = false) {
      if (!mode || container !== log) return;
      cards().forEach((card, index) => {
        const question = card.querySelector('.article-chat-question');
        const answer = card.querySelector('.article-chat-answer');
        if (!question || !answer) return;
        const running = card.matches('.is-generating,.is-queued,[data-status="pending"]');
        let view = card.querySelector(':scope > .chat-index');
        if (!view) {
          view = make('div','chat-index');
          view.setAttribute('data-i18n-user-content','');
          const topic = make('button','chat-index-question');
          const body = make('div','chat-index-headings');
          body.id = 'chat-index-'+(++serial);
          if (!answer.id) answer.id = body.id+'-answer';
          const text = (question.querySelector('.article-chat-message-content') || question).textContent;
          topic.append(make('span','chat-index-title',text));
          topic.title = text;
          topic.addEventListener('click', () => {
            const closed = card.dataset.chatFold === 'closed';
            const expanded = mode === 'outline' && body.childElementCount ? 'list' : 'answer';
            display(card, closed ? expanded : 'closed');
            buttonState();
          });
          topic.setAttribute('aria-controls',body.id+' '+answer.id);
          view.append(topic,body);
          card.prepend(view);
        }
        const topic = view.firstElementChild, body = view.lastElementChild;
        topic.dataset.turn = String(index+1).padStart(2,'0');
        if (reset || !topic.hasAttribute('aria-expanded')) {
          const prior = !reset && (card.dataset.chatFold || compareFolds.get(card.dataset.compareTurn));
          display(card, prior || (mode === 'questions' ? 'closed' : running ? 'answer' : 'list'));
        }
        // Build once for a finished answer; avoid rescanning every streamed token.
        if (card.dataset.chatFold === 'list' && !body.childElementCount) {
          const rows = !running && sections(answer);
          if (rows?.length) headings(card,rows,body);
          else display(card,'answer');
        }
      });
      buttonState();
    }

    function change(next) {
      clearTimeout(timer);
      if (!mode && next) saved = {top:log.scrollTop, bottom:log.scrollHeight-log.scrollTop-log.clientHeight<8};
      mode = next;
      compareFolds.clear();
      if (next) {
        log.dataset.chatIndex = next;
        sync(log, true);
        log.scrollTop = 0;
      } else {
        delete log.dataset.chatIndex;
        for (const card of log.querySelectorAll('[data-chat-fold]')) {
          delete card.dataset.chatFold;
          const index = card.querySelector(':scope > .chat-index');
          const answer = card.querySelector('.article-chat-answer');
          if (index && answer?.id === index.lastElementChild.id+'-answer') answer.removeAttribute('id');
          index?.remove();
        }
        if (saved) log.scrollTop = saved.bottom ? log.scrollHeight : saved.top;
        saved = null;
        buttonState();
      }
    }
    toggle.addEventListener('click', event => {
      if (event.detail > 1) return;
      clearTimeout(timer);
      const run = () => change(mode ? '' : 'outline');
      if (!event.detail) run();
      else timer = setTimeout(run,240);
    });
    toggle.addEventListener('dblclick', event => { event.preventDefault(); change('questions'); });
    toggle.addEventListener('keydown', event => {
      if (event.key === 'ArrowLeft') { event.preventDefault(); change('questions'); }
    });
    buttonState();
    return {sync, reset:() => { clearTimeout(timer); if (mode) change(''); }};
  }
  return {tree, plainHeadings, mount};
});
