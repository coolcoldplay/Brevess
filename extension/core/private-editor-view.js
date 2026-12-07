(() => {
  const field = document.querySelector('textarea');
  let port;
  function bind(key) {
    if (port || !/^[a-f0-9-]{36}$/i.test(key || '')) return;
    const connection = chrome.runtime.connect({name:'brevess-private-text-view'}); port = connection;
    connection.onMessage.addListener(m => {
      if (m.type === 'present') {
        field.maxLength = Math.min(10000, Math.max(1, m.maxLength || 4000));
        field.placeholder = String(m.placeholder || '');
        field.setAttribute('aria-label', m.label || '私密编辑');
        if (field.value !== m.value) field.value = String(m.value || '');
        field.disabled = false;
        if (window.parent === window) field.focus();
      } else if (m.type === 'focus') field.focus();
      else if (m.type === 'mirror' && field.value !== m.value) field.value = m.value;
      else if (m.type === 'read') connection.postMessage({type:'value',id:m.id,value:field.value,unready:field.disabled});
    });
    connection.onDisconnect.addListener(() => {port = null; field.disabled = true; field.value = '';});
    connection.postMessage({type:'bind',key});
  }
  field.addEventListener('input', e => { if(e.isTrusted) port?.postMessage({type:'input',value:field.value}); });
  if (window.parent === window) bind(location.hash.slice(1));
  else window.addEventListener('message', e => {
    if (e.source === window.parent && e.data?.type === 'BREVESS_PRIVATE_FIELD') bind(e.data.key);
  });
})();
