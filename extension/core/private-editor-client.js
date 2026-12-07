(() => {
  const api = globalThis.SciLLM ||= {};
  const readers = new WeakMap();
  api.readPrivateTextField = field => readers.get(field)?.() ?? Promise.resolve(field.value);
  const pageGrants = new Map();
  api.confirmPageModelAction = async (task,scope,detail,interactive = true) => {
    const privacy = await chrome.runtime.sendMessage({type:'BREVESS_OUTBOUND_PERMISSION',pageAction:task});
    if (!privacy?.allowed || !privacy.recipient) return false;
    if (!/^(https?|file):$/.test(location.protocol)) return true;
    const key=JSON.stringify([location.href,task,privacy.recipient,scope]);
    if ((pageGrants.get(key)||0) > Date.now()) return true;
    if (!interactive) return false;
    const source=location.protocol==='file:' ? '本地文件' : location.hostname;
    if (!globalThis.confirm('BREVESS 请求将资料发送给模型。\n来源：'+source+'\n接收者：'+privacy.recipient+'\n资料：'+detail+'\n允许在当前页面十分钟内进行此类操作？')) return false;
    pageGrants.clear(); pageGrants.set(key,Date.now()+600000); return true;
  };
  api.privateTextField = field => {
    const doc = field.ownerDocument;
    if (!/^(https?|file):/.test(doc.location?.protocol || '')) return field;
    const wrapper = doc.createElement('div'), frame = doc.createElement('iframe');
    const fallback = doc.createElement('button');
    const url = chrome.runtime.getURL('core/private-editor.html');
    const origin = new URL(url).origin;
    const key = crypto.randomUUID();
    let port, ready = false, loaded = false, opened = false, focusPending = false;
    let hasView = false, pendingRead;
    frame.title = field.getAttribute('aria-label') || field.placeholder || 'BREVESS 私密编辑';
    frame.loading = 'lazy'; frame.referrerPolicy = 'no-referrer';
    frame.style.cssText = 'display:block;width:100%;height:' + Math.max(54, (field.rows || 3) * 23) + 'px;border:0';
    fallback.type = 'button'; fallback.textContent = '在扩展窗口编辑';
    wrapper.dataset.sciPluginUi = 'true';
    const post = message => { try { port?.postMessage(message); } catch {} };
    const introduce = () => {
      if (ready && loaded && frame.contentWindow) frame.contentWindow.postMessage({type:'BREVESS_PRIVATE_FIELD',key}, origin);
    };
    const present = () => post({type:'present',value:field.value,placeholder:field.placeholder,
      label:field.getAttribute('aria-label'),maxLength:field.maxLength > 0 ? field.maxLength : 4000});
    const value = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value');
    // A click in the article can arrive before the last keystroke's port message.
    // Ask the active editor on its ordered channel before committing the note.
    readers.set(field, () => {
      if (!hasView) return Promise.resolve(field.value);
      if (pendingRead) return pendingRead.promise;
      const id = crypto.randomUUID();
      const promise = new Promise((resolve, reject) => {
        const fail = () => reject(new Error('暂时无法读取最新备注，请再点一次弹窗外。'));
        const timer = setTimeout(() => { pendingRead = null; fail(); }, 2500);
        pendingRead = {id, finish(message) {
          clearTimeout(timer); pendingRead = null;
          if (!message) { fail(); return; }
          resolve(typeof message.value === 'string' ? message.value : field.value);
        }};
      });
      pendingRead.promise = promise;
      post({type:'read',id});
      return promise;
    });
    if (value?.get && value.set) {
      Object.defineProperty(field, 'value', {configurable:true, get:() => value.get.call(field),
        set:next => { value.set.call(field,next); if (ready) present(); }});
    }
    const connect = () => {
      if (port) return;
      const connection = chrome.runtime.connect({name:'brevess-private-text-client'});
      port = connection;
      connection.onMessage.addListener(m => {
        if (m.type === 'ready') { ready = true; introduce(); if (opened) {opened = false; post({type:'window'});} }
        if (m.type === 'load') { hasView = true; present(); if (focusPending) { focusPending = false; post({type:'focus'}); } }
        if (m.type === 'input') {
          if (value?.set) value.set.call(field,m.value); else field.value = m.value;
          field.dispatchEvent(new Event('input'));
        }
        if (m.type === 'value' && pendingRead?.id === m.id) pendingRead.finish(m);
        if (m.type === 'viewClosed') { hasView = false; if (!wrapper.isConnected) connection.disconnect(); }
      });
      connection.onDisconnect.addListener(() => {
        if (port === connection) { pendingRead?.finish(); port = null; ready = false; hasView = false; }
      });
      connection.postMessage({type:'bind',key});
    };
    field.focus = () => {focusPending = true; if (ready && frame.isConnected) post({type:'focus'});};
    field.addEventListener('brevess-private-refresh',present);
    frame.addEventListener('load', () => {loaded = true; connect(); introduce();});
    fallback.addEventListener('click', event => { if (!event.isTrusted) return; connect(); if (ready) post({type:'window'}); else opened = true; });
    frame.src = url; wrapper.append(frame,fallback); return wrapper;
  };
})();
