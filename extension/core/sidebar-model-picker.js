(() => {
  'use strict';
  const api = globalThis.SciLLM ||= {};
  const labels = {navigation:['导航','Outline'], highlights:['摘句','Highlights'],
    figures:['图解','Figures'], note:['笔记','Notes']};
  const english = () => document.documentElement.lang.startsWith('en');
  api.sidebarModelHint = () => english() ? ' · Double-click to switch API or Agent' : ' · 双击切换 API 或 Agent';
  let dismiss;
  api.bindSidebarModelPicker = (button,{owner,current,send,onSettings,notify,canUse,activate}) => {
    const module = button.dataset.batchShortcut;
    const dialog = document.createElement('dialog');
    dialog.className = 'sidebar-model-dialog';
    // The shared renderer already owns Close inside its shadow root. Keep
    // profile names out of automatic translation and dialog decoration.
    dialog.setAttribute('data-i18n-user-content','');
    const title = labels[module][english() ? 1 : 0] + (english() ? ' · Model' : ' · 选择模型');
    dialog.setAttribute('aria-label',title);
    dialog.style.cssText = 'box-sizing:border-box;inset:0;margin:auto;width:min(380px,calc(100vw - 20px));max-height:calc(100vh - 24px);padding:10px;border:1px solid var(--bv-line,#d4ded7);border-radius:12px;background:var(--bv-surface,#fff);color:var(--bv-text,#242722);font:14px/1.4 system-ui;box-shadow:0 10px 38px #0002';
    button.title = button.getAttribute('aria-label') + api.sidebarModelHint();
    const running = () => button.getAttribute('aria-busy') === 'true' || Boolean(button.dataset.analysisAction);
    let context, picker;
    const close = () => { picker.close(); if (dismiss === close) dismiss = null; };
    dialog.addEventListener('close',() => { if (!dialog.open) close(); });
    dialog.addEventListener('cancel',e => { e.preventDefault(); close(); });
    dialog.addEventListener('click',e => {
      if (e.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) close();
    });
    picker = api.bindModelPicker({
      trigger:button,content:dialog,language:english() ? 'en' : 'zh',activate,
      current:() => button.isConnected && !button.disabled,
      beforeOpen() { dismiss?.(); dismiss = close; context = owner(); },
      relayout() {}, announce: text => notify(text,'error'),
      onSelect(state,row,model) {
        onSettings(state);
        notify(title.split(' · ')[0]+' · '+[row.label,model].filter(Boolean).join(' · '),'success');
      },
      sidebar:{
        title,running,owner,valid: captured => current(captured) && !running(),
        async request(action,values) {
          if (!canUse() || !current(context) || running()) throw Object.assign(Error(),{code:'OUTBOUND_DENIED'});
          const result = await send({type:'LLM_UPDATE_PROFILE_ROUTING',modulePicker:{module,action,...values}});
          if (!current(context) || dismiss !== close || running()) close();
          return result;
        },
        show() { document.body.append(dialog); dialog.showModal(); },
        dismiss() { dialog.close(); dialog.remove(); if (dismiss === close) dismiss = null; }
      }
    });
    return picker;
  };
})();
