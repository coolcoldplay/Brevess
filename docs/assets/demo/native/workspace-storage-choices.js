(() => {
    'use strict';
    let pending = null;
    function choose(mode, options) {
        if (mode === 'save') return globalThis.BrevessClassification.choose(options);
        if (pending) return pending;
        const dialog = document.createElement('dialog');
        dialog.className = 'brevess-storage-choice';
        dialog.setAttribute('aria-labelledby', 'deleteLocalTitle');
        dialog.innerHTML = `<form method="dialog">
          <h3 id="deleteLocalTitle">删除当前资料</h3>
          <label><input name="page" type="checkbox">网页正文与离线副本</label>
          <fieldset><legend>用户数据</legend>
            <label><input name="modules" value="highlights" type="checkbox">高亮和备注</label>
            <label><input name="modules" value="figures" type="checkbox">图解</label>
            <label><input name="modules" value="chat" type="checkbox">问答</label>
            <label><input name="modules" value="notes" type="checkbox">笔记</label>
            <label><input name="modules" value="reading" type="checkbox">大纲分析、缩略词表与翻译</label>
          </fieldset>
          <small>只删除当前资料中勾选的内容。删除后无法撤销。</small>
          <div><button value="cancel" autofocus>取消</button><button value="confirm" disabled>删除所选内容</button></div>
        </form>`;
        const form = dialog.querySelector('form');
        form.addEventListener('change', () => {
            form.querySelector('[value="confirm"]').disabled = !form.querySelector('input:checked');
        });
        document.body.append(dialog);
        pending = new Promise(resolve => {
            dialog.addEventListener('close', () => {
                const values = new FormData(form);
                const choice = { page: values.has('page'), modules: values.getAll('modules') };
                dialog.remove();
                pending = null;
                resolve(dialog.returnValue === 'confirm' && (choice.page || choice.modules.length) ? choice : null);
            }, { once: true });
            dialog.showModal();
        });
        return pending;
    }
    globalThis.BrevessWorkspaceChoices = { choose };
})();
