(() => {
  'use strict';
  const api = globalThis.SciLLM ||= {};
  api.bindSelectionTranslationPicker = options => api.bindModelPicker(options);
  api.bindModelPicker = ({trigger,content,current,language,activate,onSelect,beforeOpen,announce,relayout,sidebar}) => {
    const doc = trigger.ownerDocument;
    const t = (zh,en) => language === 'en' ? en : zh;
    const title = sidebar?.title || t('划句翻译','Selection translation');
    if (!sidebar) {
    trigger.title = t('单击翻译，双击切换默认模型','Click to translate, double-click to change the default model');
    trigger.setAttribute('aria-label',title);
    }
    trigger.setAttribute('aria-haspopup','dialog');
    trigger.setAttribute('aria-expanded','false');
    trigger.setAttribute('aria-keyshortcuts','Alt+ArrowDown');
    let timer, panel, generation = 0;
    const cancel = () => { clearTimeout(timer); timer = null; };
    async function request(action,values = {}) {
      if (sidebar) return sidebar.request(action,values);
      const result = await chrome.runtime.sendMessage({type:'BREVESS_SELECTION_TRANSLATION',action,...values});
      if (!result?.success) throw Object.assign(Error(),{code:result?.error?.code});
      return result.data;
    }
    function close() {
      cancel();
      generation++;
      if (!panel) return;
      panel.remove();
      panel = null;
      sidebar?.dismiss();
      content.classList.remove('sci-choosing-model');
      trigger.setAttribute('aria-expanded','false');
      relayout();
    }
    async function choose() {
      cancel();
      if (panel || !current() || sidebar?.running()) return;
      beforeOpen();
      const ticket = ++generation;
      const active = () => generation === ticket && current();
      let data;
      try { data = await request('list'); }
      catch {
        if (active()) announce(t('无法读取模型，请重试。','Could not load models. Try again.'),true);
        return;
      }
      if (!active()) return;
      const node = (tag,text = '') => {
        const el = doc.createElement(tag);
        if (tag === 'button') el.type = 'button';
        el.textContent = text;
        return el;
      };
      // A closed root also keeps profile names and model IDs out of publisher
      // selectors, clipboard projections, and the reader's extraction passes.
      panel = node('div');
      panel.className = 'sci-selection-models';
      const root = panel.attachShadow({mode:sidebar ? 'open' : 'closed'});
      const sheet = new CSSStyleSheet();
      sheet.replaceSync([
        '*{box-sizing:border-box;min-width:0}',
        'section{padding:0 3px 3px;color:var(--bv-text,#262724);font:inherit;line-height:1.4}',
        'header,button,div,.list>article{display:flex;gap:8px;align-items:center}',
        'header{padding-left:6px;justify-content:space-between;font-weight:600}',
        'button{font:inherit;color:inherit;border:0;border-radius:7px;background:transparent;cursor:pointer}',
        'button{padding:6px;text-align:left} header button{justify-content:center;width:29px;height:29px;font-size:18px}',
        'button:focus-visible{outline:2px solid var(--bv-focus,#47725d);outline-offset:-2px}',
        'button:hover,article.active{background:var(--bv-raised,#edf2ef)}',
        'p,h4,small,button.model{font-size:.89em;color:var(--bv-muted,#606961)}',
        'p{margin:0 6px 5px;overflow-wrap:anywhere} h4{margin:10px 6px 3px;font-weight:600}',
        '.list{display:block;max-height:min(255px,42vh);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}',
        'article{border-radius:7px;margin:1px 0} article button{flex:1;overflow:hidden}',
        'button span,small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
        'b{width:1.15em;flex:none;color:var(--bv-teal,#226749)}',
        'img,i{width:18px;height:18px;flex:none;object-fit:contain;text-align:center;font-style:normal;font-weight:600}',
        'small,button.model{margin-left:auto;max-width:48%}article button.model{justify-content:flex-end}',
        'button.model::after{content:"";width:6px;height:6px;flex:none;margin-right:4px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(45deg) translateY(-2px)}',
        '.models{display:block;margin:4px 0 4px 28px;border-left:1px solid var(--bv-line,#dde4df);padding-left:5px}',
        '.models button{width:100%;font-size:.94em;overflow:hidden}.models button[aria-pressed=true]{color:var(--bv-teal,#226749)}',
        '[role=status]:not(:empty){margin-top:6px;color:var(--bv-danger,#b54233)}'
      ].join('\n'));
      root.adoptedStyleSheets = [sheet];
      const box = node('section'), header = node('header'), back = node('button','×');
      box.setAttribute('role','dialog');
      box.setAttribute('aria-label',title);
      header.append(node('span',sidebar?.title || t('默认划句翻译','Translate selections with')),back);
      back.setAttribute('aria-label',t('关闭','Close'));
      const finish = () => { close(); trigger.focus({preventScroll:true}); };
      back.onclick = finish;
      const list = node('div'), status = node('p');
      list.className = 'list';
      status.setAttribute('role','status');
      let busy = false;
      async function apply(event,row,model) {
        if (!event.isTrusted || busy || !active()) return;
        if (row.selected && model === row.model) { finish(); if (!sidebar) activate(); return; }
        busy = true;
        try {
          const choice = await request('choose',{id:row.id,model,revision:data.revision});
          if (!active()) return;
          finish();
          onSelect(choice,row,model);
        } catch (error) {
          if (!active()) return;
          status.textContent = error.code === 'LLM_NOT_READY' ?
            t('请先在设置中允许发送原文。','First allow sharing text in Settings.') :
            error.code === 'OUTBOUND_DENIED' ? t('隐私设置已暂停外发。','External requests are disabled in Privacy.') :
            t('模型配置已变化，请重新打开列表。','Reopen the list to refresh available models.');
          relayout();
        } finally { busy = false; }
      }
      let expanded;
      function add(row) {
        const line = node('article'), button = node('button'), icon = node(row.icon ? 'img' : 'i',row.icon ? '' : '文');
        if (row.icon) { icon.src = row.icon; icon.alt = ''; }
        icon.setAttribute('aria-hidden','true');
        if (row.selected) line.className = 'active';
        button.setAttribute('aria-pressed',String(row.selected));
        button.append(node('b',row.selected ? '✓' : ''), icon, node('span',row.label));
        button.disabled = Boolean(row.disabled);
        button.title = [row.label,row.model].filter(Boolean).join(' · ');
        button.onclick = event => apply(event,row,row.model);
        line.append(button);
        if (row.disabled) {
          button.append(node('small',t('不支持此任务','Unsupported task')));
        } else if (row.available?.length > 1) {
          const select = node('button');
          select.className = 'model';
          select.title = row.model;
          select.append(node('span',row.model));
          select.setAttribute('aria-label',row.label + t(' 模型',' model'));
          select.setAttribute('aria-expanded','false');
          select.onclick = event => {
            if (!event.isTrusted || busy || !active()) return;
            const wasOpen = select.getAttribute('aria-expanded') === 'true';
            expanded?.();
            if (wasOpen) return;
            select.setAttribute('aria-expanded','true');
            const options = node('div');
            options.className = 'models';
            for (const id of row.available) {
              const selected = row.selected && id === row.model;
              const option = node('button');
              option.title = id;
              option.setAttribute('aria-pressed',String(selected));
              option.append(node('b',selected ? '✓' : ''),node('span',id));
              option.onclick = event => apply(event,row,id);
              options.append(option);
            }
            line.after(options);
            expanded = () => {
              expanded = null;
              select.setAttribute('aria-expanded','false');
              options.remove();
              relayout();
            };
            relayout();
            const distance = line.getBoundingClientRect().top - list.getBoundingClientRect().top;
            if (distance > list.clientHeight - 88) list.scrollTop += distance;
          };
          line.append(select);
        } else {
          button.append(node('small',row.textOnly ? t('仅文本','Text only') : row.detail || (row.desktop ? t('桌面接单','Desktop') :
            row.model && row.model !== 'auto' ? row.model : t('默认模型','Default'))));
        }
        list.append(line);
      }
      if (!sidebar) add({id:'local',label:t('浏览器本地翻译','Browser translator'),selected:data.local,detail:t('仅本机','On device')});
      for (const [key,label] of [['api',t('API 连接','API connections')],['agent',t('已连接的 Agent','Connected agents')]]) {
        const rows = data.rows.filter(row => row.group === key);
        if (rows.length) list.append(node('h4',label));
        rows.forEach(add);
      }
      const hint = !data.rows.length ? t('在设置中连接模型或 Agent。','Connect models or agents in Settings.') :
        sidebar ? t('仅更改本模块后续任务，选择后不会自动运行。','Applies to future tasks in this module. Selecting does not start a task.') :
        t('选用模型后，划句会自动发送所选原文。','A selected model receives text whenever you select it.');
      box.append(header,node('p',hint),list,status);
      if (!sidebar && !data.local && !data.rows.some(row=>row.selected)) status.textContent = t('上次的模型已不可用，请重新选择。','The previous model is unavailable. Choose another.');
      root.append(box);
      root.addEventListener('keydown',event => {
        event.stopPropagation();
        if (event.key === 'Escape') {event.preventDefault();finish();}
      });
      trigger.setAttribute('aria-expanded','true');
      content.classList.add('sci-choosing-model');
      content.append(panel);
      sidebar?.show(close);
      content.scrollTop = 0;
      relayout();
      const selected = list.querySelector('[aria-pressed=true]') || back;
      selected.focus({preventScroll:true});
      const distance = selected.getBoundingClientRect().top - list.getBoundingClientRect().top;
      if (distance > list.clientHeight-32) list.scrollTop += distance - list.clientHeight/2;
    }
    trigger.addEventListener('mousedown',event => { event.preventDefault(); if (event.detail > 1) cancel(); });
    trigger.addEventListener('click',event => {
      if (!event.isTrusted) return;
      cancel();
      if (panel) { close(); return; }
      if (event.detail > 1) return;
      if (!event.detail || sidebar?.running()) { if (current()) activate(event); return; }
      const owner = sidebar?.owner();
      timer = setTimeout(() => { if (current() && (!sidebar || sidebar.valid(owner))) activate(event); }, 430);
    });
    trigger.addEventListener('dblclick',event => {
      if (!event.isTrusted) return;
      event.preventDefault();
      void choose();
    });
    trigger.addEventListener('keydown',event => {
      if (event.isTrusted && event.altKey && event.key === 'ArrowDown') {
        event.stopPropagation(); event.preventDefault(); void choose();
      }
    });
    function errorMessage(error) {
      if (error?.code === 'NO_USABLE_PROFILE') return t('所选翻译模型已不可用。','This translation model is no longer available.');
      if (error?.code === 'TRANSLATION_CONFIGURATION_CHANGED') return t('翻译模型已变化，请重试。','The translation model changed. Try again.');
      if (error?.code === 'TRANSLATION_OUTCOME_UNKNOWN') return t('未能确认本次翻译结果，已暂停重复请求。','The translation could not be confirmed. Duplicate requests are paused.');
      if (error?.code === 'LLM_NOT_READY') return t('请先在设置中允许发送原文。','First allow sharing text in Settings.');
      return t('所选模型未完成翻译。','The selected model could not complete this translation.');
    }
    return {close,dispose:close,preference:() => request('current'),errorMessage,
      hint:t('双击翻译图标可切换模型或改用本地翻译。','Double-click Translate to change models or use the browser translator.')};

  };
})();
