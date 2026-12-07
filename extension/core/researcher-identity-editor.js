(function (root) {
  'use strict';
  function mountResearcherIdentityEditor(host, prefix, {onChange, editTemplate, editHighlight}) {
    const api = root.SciLLM;
    function picker(kind, title, edit) {
      return `<div class="researcher-picker"><label class="field qs-field">${title}<select data-researcher-${kind} aria-label="${title}"></select></label>
        <details data-others="${kind}"><summary>其他${title}</summary><select aria-label="其他${title}" data-other="${kind}"></select></details>
        <div class="researcher-identity-template"><small data-preview="${kind}" aria-live="polite"></small><button type="button" class="button quiet qs-text" data-edit="${kind}">${edit}</button></div></div>`;
    }
    host.innerHTML = `
      <details class="researcher-fields"><summary><span>研究领域（可多选）</span><strong data-selected-fields></strong></summary>
        <label class="researcher-group-jump">跳转到学科组 <select data-field-jump></select></label><div data-field-groups></div></details>
      <label class="field qs-field" data-prompt-editor>编辑哪个领域的提示词<select id="${prefix}Mode"></select></label>
      <label class="field qs-field"><span data-prompt-label>身份提示词</span><textarea id="${prefix}Context" rows="3" maxlength="4000" placeholder="填写你的研究领域、方法和关注点"></textarea></label>
      <div class="researcher-identity-actions"><button type="button" class="button quiet qs-text" data-restore-identity>恢复此领域的预设提示词</button></div>
      ${picker('highlights','高亮类别模板','编辑高亮模板')}
      ${picker('template','笔记模板','编辑笔记模板')}`;
    const q = s => host.querySelector(s);
    // Separate labels so the interface translator can switch each built-in
    // term independently. Custom names and editable prompt text stay intact.
    function labelParts(...parts) {
      return parts.map(part => {
        const span = document.createElement('span');
        span.textContent = part;
        return span;
      });
    }
    const roles = api.RESEARCHER_IDENTITIES, boxes = new Map(), groups = new Map();
    for (const role of roles) {
      const name = role.group || '通用与自定义';
      if (!groups.has(name)) {
        const group = document.createElement('fieldset'), legend = document.createElement('legend');
        legend.textContent = name; group.append(legend); groups.set(name, group); q('[data-field-groups]').append(group);
      }
      const label = document.createElement('label'), box = document.createElement('input');
      box.type = 'checkbox'; box.value = role.id; box.dataset.researcherField = role.id;
      label.append(box, document.createTextNode(role.label)); groups.get(name).append(label); boxes.set(role.id, box);
    }
    const jump=q('[data-field-jump]');
    jump.add(new Option('全部学科组',''));
    for (const name of groups.keys()) jump.add(new Option(name,name));
    jump.onchange=()=>{const field=groups.get(jump.value)?.querySelector('input'); if(field) {field.scrollIntoView({block:'nearest'});field.focus({preventScroll:true});} jump.value='';};
    const promptSelect = q('[data-prompt-editor] select'), area = q('textarea'), restore = q('[data-restore-identity]');
    const pickers = Object.fromEntries(['highlights','template'].map(kind => [kind, {
      select:q('[data-researcher-'+kind+']'), others:q('[data-others="'+kind+'"]'), more:q('[data-other="'+kind+'"]'),
      preview:q('[data-preview="'+kind+'"]'), edit:q('[data-edit="'+kind+'"]')
    }]));
    let original = {}, edits = {}, combinations = {}, active = ['general'], editing = 'general';
    let implicitGeneral = true;
    let customContext = '', modes = [], templates = [], categoryNames = new Map(), deleted = new Set();
    const view = () => ({mode:active[0], modes:active, edits, combinations});
    function prompt(id) { return id === 'custom' ? customContext : edits[id]?.prompt ?? api.readerIdentity(id).prompt; }
    function selected(kind) {
      const assignment = api.researcherAssignment(view());
      return kind === 'highlights' ? assignment.highlightTemplateId : assignment.templateId;
    }
    function choose(kind, value) {
      const multi = active.length > 1, target = multi ? combinations : edits;
      const key = multi ? api.researcherSelectionKey(view()) : active[0];
      target[key] = {...target[key], [kind === 'highlights' ? 'highlightTemplateId' : 'templateId']:value};
      renderPickers(); onChange?.();
    }
    function resolved(kind) {
      if (kind === 'highlights') return api.suggestedResearcherHighlight(view(), modes);
      const id = api.suggestedResearcherTemplate(view(), '', [], templates);
      return templates.find(t => t.id === id) || templates[0];
    }
    function renderPickers() {
      for (const [kind, control] of Object.entries(pickers)) {
        const highlight = kind === 'highlights';
        const choices = highlight ? [...new Map([...api.RESEARCHER_HIGHLIGHT_TEMPLATES,...modes].map(m => [m.id,m])).values()] : templates;
        const related = highlight ? api.researcherHighlightIds(view()) : api.researcherNoteIds(view());
        const current = choices.find(t => t.id === selected(kind));
        const preferred = choices.filter(t => related.has(t.id) || t === current);
        const more = choices.filter(t => !related.has(t.id) && t !== current);
        const auto = highlight ? '自动（按首选领域）' : '自动（按所选领域和论文结构）';
        control.select.replaceChildren(new Option(auto,''), ...preferred.map(t => new Option(t.name,t.id)));
        control.select.value = current?.id || '';
        control.others.hidden = !more.length;
        control.more.replaceChildren(new Option('选择其他模板…',''), ...more.map(t => new Option(t.name,t.id)));
        const row = resolved(kind);
        control.edit.disabled = !row;
        const labels = row && (highlight ? row.categoryIds.filter(id => !deleted.has(id)).map(id => categoryNames.get(id) || id) : row.fields.map(f => f.label));
        control.preview.replaceChildren(...(row ? labelParts(row.name, ' · ', ...labels.flatMap((label, i) => i ? [' / ', label] : [label])) : []));
      }
    }
    function renderPrompt() {
      area.value = prompt(editing); restore.hidden = editing === 'custom';
      q('[data-prompt-label]').replaceChildren(...labelParts(api.readerIdentity(editing).label, ' · ', '身份提示词'));
    }
    function renderSelection() {
      if (!active.includes(editing)) editing = active[0];
      for (const [id,box] of boxes) box.checked = active.includes(id);
      q('[data-selected-fields]').replaceChildren(...labelParts(...active.flatMap((id, i) => i ? [' / ', api.readerIdentity(id).label] : [api.readerIdentity(id).label])));
      promptSelect.replaceChildren(...active.map(id => new Option(api.readerIdentity(id).label, id)));
      promptSelect.value = editing; q('[data-prompt-editor]').hidden = active.length < 2;
      for (const control of Object.values(pickers)) control.others.open = false;
      renderPrompt(); renderPickers();
    }
    q('[data-field-groups]').addEventListener('change', event => {
      const box = event.target;
      if (!boxes.has(box.value)) return;
      if (box.checked) {
        active = [...new Set([...(implicitGeneral ? [] : active), box.value])];
        implicitGeneral = false;
      } else {
        active = active.filter(id => id !== box.value);
        if (!active.length) {active = ['general']; implicitGeneral = true;}
      }
      renderSelection(); onChange?.();
    });
    promptSelect.addEventListener('change', () => {editing = promptSelect.value; renderPrompt();});
    area.addEventListener('input', () => {
      if (editing === 'custom') customContext = area.value;
      else edits[editing] = {...edits[editing], prompt:area.value};
      onChange?.();
    });
    restore.addEventListener('click', () => {
      edits[editing] = {...edits[editing], prompt:api.readerIdentity(editing).prompt};
      renderPrompt(); onChange?.();
    });
    for (const [kind,control] of Object.entries(pickers)) {
      control.select.addEventListener('change', () => choose(kind,control.select.value));
      control.more.addEventListener('change', () => {
        if (!control.more.value) return;
        choose(kind,control.more.value);
        control.others.open = false; control.select.focus();
      });
      control.edit.addEventListener('click', () => (kind === 'highlights' ? editHighlight : editTemplate)(resolved(kind)?.id));
    }
    function setHighlights(settings, categories) {
      modes = settings?.analysisModes || []; deleted = new Set(settings?.deletedBuiltInCategoryIds || []);
      if (categories) categoryNames = new Map(categories.map(rule => [rule.categoryId, rule.name]));
      for (const [id,category] of Object.entries(api.createUnifiedCategoryCatalog(settings?.categoryOverrides))) if (category?.name) categoryNames.set(id,category.name);
      for (const category of settings?.customCategories || []) categoryNames.set(category.categoryId,category.name);
      renderPickers();
    }
    function setTemplates(rows) {templates = rows || []; renderPickers();}
    // Only send changed keys so a save from another settings page keeps its unrelated edits.
    function difference(next, before) {
      const changed = {};
      for (const [key, fields] of Object.entries(next)) {
        const delta = {};
        for (const [name,value] of Object.entries(fields)) {
          const prior = before?.[key]?.[name] ?? (name === 'prompt' ? api.readerIdentity(key).prompt : '');
          if (prior !== value) delta[name] = value;
        }
        if (Object.keys(delta).length) changed[key] = delta;
      }
      return changed;
    }
    return {setHighlights, setTemplates,
      load(value, rows, settings, categories) {
        original = api.normalizeReaderPrompt(value); active = api.researcherModes(original); editing = active[0]; implicitGeneral = active.length === 1 && active[0] === 'general';
        edits = {...original.edits}; combinations = {...original.combinations}; customContext = original.context;
        templates = rows || []; setHighlights(settings,categories); renderSelection();
      },
      patch() { return {mode:active[0], modes:[...active], followIdentity:true,
        ...(customContext !== original.context || active.includes('custom') ? {context:customContext} : {}),
        edits:difference(edits,original.edits), combinations:difference(combinations,original.combinations)}; },
      validate() {
        const empty = active.find(id => !prompt(id).trim());
        if (!empty) return true;
        editing = empty; promptSelect.value = empty; renderPrompt(); area.focus(); return false;
      }
    };
  }
  root.SciLLM = Object.assign(root.SciLLM || {}, {mountResearcherIdentityEditor});
})(globalThis);
