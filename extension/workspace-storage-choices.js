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
          <header><h3 id="deleteLocalTitle">删除当前资料</h3>
            <button type="button" data-select-all>全选</button></header>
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
        const toggle = form.querySelector('[data-select-all]');
        const allSelected = () => !form.querySelector('input[type="checkbox"]:not(:checked)');
        const whole = () => options?.web && allSelected();
        const ui = value => globalThis.SciLLM?.translateInterfaceText?.(value) || value;
        function sync() {
            toggle.textContent = ui(allSelected() ? '取消全选' : '全选');
            const confirm = form.querySelector('[value="confirm"]');
            confirm.disabled = !form.querySelector('input:checked');
            confirm.textContent = ui(whole() ? '删除整页本地记录' : '删除所选内容');
            form.querySelector('small').textContent = ui(whole()
                ? '已全选。将删除本页的本地记录、离线副本和全部阅读成果。保留课题、独立附件及导出文件。无法撤销。'
                : '只删除当前资料中勾选的内容。删除后无法撤销。');
        }
        toggle.addEventListener('click', () => {
            const checked = !allSelected();
            for (const box of form.querySelectorAll('input[type="checkbox"]')) box.checked = checked;
            sync();
        });
        form.addEventListener('change', sync);
        sync();
        document.body.append(dialog);
        pending = new Promise(resolve => {
            dialog.addEventListener('close', () => {
                const values = new FormData(form);
                const choice = { page: values.has('page'), modules: values.getAll('modules'), wholePage: Boolean(whole()) };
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
