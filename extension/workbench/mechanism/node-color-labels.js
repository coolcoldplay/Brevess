(function (S) {
  'use strict';
  const E = S.esc;
  const hex = (color) => typeof color === 'string' && /^#[a-f\d]{6}$/i.test(color) ? color.toUpperCase() : '';
  const palette = ['#D9EFE1', '#DDF0F7', '#FBE9D4', '#EDE6FA', '#E4ECFF', '#F9DDDD', '#F8F0CD', '#DBEEEE'];
  function nextColor(taken) {
    const first = palette.find((color) => !taken.has(color));
    if (first) return first;
    for (let i = 0; i <= taken.size; i++) {
      const color = '#' + ((0xe6f2ed + i * 0x13579b) & 0xffffff).toString(16).padStart(6, '0').toUpperCase();
      if (!taken.has(color)) return color;
    }
  }
  function labels(graph) {
    const names = new Map();
    for (const item of Array.isArray(graph.nodeColorLabels) ? graph.nodeColorLabels : []) {
      const color = hex(item?.color);
      const name = typeof item?.name === 'string' ? item.name.trim() : '';
      if (color && name && !names.has(color)) names.set(color, name);
    }
    return names;
  }
  function members(graph) {
    const groups = new Map();
    for (const n of graph.nodes) {
      const color = hex(n.color);
      if (!color) continue;
      if (!groups.has(color)) groups.set(color, new Set());
      groups.get(color).add(n.id);
    }
    return groups;
  }
  function definitions(rows) {
    const colors = new Set(), names = new Set();
    return rows.map(({ color, name }) => {
      color = hex(color);
      name = name.trim();
      if (!color || !name) throw Error('请填写标签名称，或移除空行。');
      if (colors.has(color)) throw Error('颜色已使用，请选择另一种颜色。');
      if (names.has(name)) throw Error('标签名称已使用，请换一个名称。');
      colors.add(color);
      names.add(name);
      return { color, name };
    });
  }
  // Match the original fills once, so swapping two labels cannot merge their nodes.
  function apply(graph, rows) {
    const next = definitions(rows);
    const changes = new Map();
    rows.forEach(({ original }, i) => {
      if (original && original !== next[i].color) changes.set(original, next[i].color);
    });
    for (const n of graph.nodes) {
      const color = hex(n.color);
      if (changes.has(color)) n.color = changes.get(color);
    }
    graph.nodeColorLabels = next;
  }
  function options(graph, current) {
    const named = labels(graph);
    const item = (value, title) => '<option value="' + value + '"' +
      (value === current ? ' selected' : '') + '>' + E(title) + '</option>';
    return (current === null ? '<option selected disabled>多种颜色</option>' : '') +
      item('', '默认颜色') + (current && !named.has(current) ? item(current, '自定义 ' + current) : '') +
      [...named].map(([color, name]) => item(color, name)).join('');
  }
  function nodeFields(graph, node) {
    const current = hex(node?.color);
    const named = labels(graph);
    const color = current && !named.has(current) ? current : nextColor(new Set([...named.keys(), ...members(graph).keys()]));
    return '<label class="field"><span>节点颜色标签</span><select name="nodeLabel">' +
      options(graph, current) + '<option value="new">＋ 新建标签</option></select></label>' +
      '<div class="new-color-label" hidden><input type="color" name="newColor" value="' + color +
      '" aria-label="新标签颜色"><input name="newLabel" maxlength="40" placeholder="标签名称" aria-label="新标签名称"></div>';
  }
  function saveNode(graph, node, form) {
    const field = form.elements.nodeLabel;
    if (!field) return;
    let color = hex(field.value);
    if (field.value === 'new') {
      color = hex(form.elements.newColor.value);
      const old = [...labels(graph)].map(([color, name]) => ({ color, name }));
      graph.nodeColorLabels = definitions([...old, {color, name:form.elements.newLabel.value}]);
    }
    if (color) node.color = color;
    else delete node.color;
  }
  function editor(graph, dialog) {
    const groups = members(graph), named = labels(graph);
    dialog('节点颜色标签',
      '<form id="color-labels-form"><p class="meta">标签只用于当前假说图。更换标签颜色会同步更新同色节点，移除标签会保留节点和原色。</p>' +
      '<div class="color-rows"></div><button type="button" data-add-color>＋ 添加标签</button>' +
      '<p class="field-error" role="alert"></p><div class="commit-row">' +
      '<button data-cmd="close-dialog" type="button">取消</button><button class="primary">保存标签</button></div></form>');
    const form = document.getElementById('color-labels-form');
    const list = form.querySelector('.color-rows');
    function add(original, color, name) {
      const row = document.createElement('div');
      row.className = 'color-row';
      row.dataset.original = original;
      row.innerHTML = '<input type="color" aria-label="标签颜色" value="' + color +
        '"><input type="text" aria-label="标签名称" placeholder="标签名称" maxlength="40" value="' + E(name) +
        '"><small></small><button type="button" data-remove-color>移除</button>';
      row.querySelector('button').onclick = () => { row.remove(); counts(); };
      list.append(row);
      return row;
    }
    function counts() {
      form.querySelector('.field-error').textContent = '';
      const rows = values(form);
      const changes = new Map(rows.filter((r) => r.original).map((r) => [r.original,r.color]));
      const sizes = new Map();
      for (const [color, ids] of groups) {
        const next = changes.get(color) || color;
        sizes.set(next, (sizes.get(next) || 0) + ids.size);
      }
      [...list.children].forEach((row,i) => {
        row.querySelector('small').textContent = (sizes.get(rows[i].color) || 0) + ' 个节点';
      });
    }
    function insert() {
      const taken = new Set(values(form).map((r) => r.color));
      const row = add('', nextColor(new Set([...taken, ...groups.keys()])), '');
      counts();
      row.querySelector('input[type=text]').focus();
    }
    for (const [color, name] of named) add(color, color, name);
    for (const color of groups.keys()) if (!named.has(color)) {
      const row = add(color, color, '');
      row.dataset.unnamed = 'true';
      row.querySelector('input[type=text]').placeholder = '未命名颜色（可选）';
    }
    if (!list.children.length) insert();
    else counts();
    list.addEventListener('input', counts);
    form.querySelector('[data-add-color]').onclick = insert;
  }
  function values(form) {
    return [...form.querySelectorAll('.color-row')].map((row) => ({
      original:row.dataset.original, unnamed:row.dataset.unnamed === 'true',
      color:hex(row.querySelector('input[type=color]').value), name:row.querySelector('input[type=text]').value.trim()
    }));
  }
  function save(graph, form) {
    apply(graph, values(form).filter((r) => !r.unnamed || r.name || r.original !== r.color));
  }
  // Only actual imports count. A shared node belongs to each recorded source
  // and a different workspace generation is a separate navigation target.
  function paperGroups(graph) {
    const key = p => JSON.stringify([p.workspaceId,p.workspaceGeneration]);
    const papers = new Map((graph.documents || []).map(p=>[key(p),p]));
    const groups = new Map();
    for (const n of graph.nodes) {
      for (const p of [n.paperOrigin,...(Array.isArray(n.paperMatches) ? n.paperMatches : [])]) {
        if (!p?.workspaceId || !p.workspaceGeneration) continue;
        const k = key(p);
        if (!groups.has(k)) {
          const doc = papers.get(k);
          const author = typeof doc?.authors === 'string' ? doc.authors.split(/[,，]/)[0].trim() : '';
          const cite = author ? [author,doc.year].filter(Boolean).join(' ') : '';
          const title = p.title || doc?.title || p.doi || (p.pmid && 'PMID '+p.pmid) || '未命名文献';
          groups.set(k, {name:[cite,title].filter(Boolean).join(' · '),ids:new Set()});
        }
        groups.get(k).ids.add(n.id);
      }
    }
    return [...groups.values()];
  }
  function install({bar, svg, state, ready, focus}) {
    const swatches = bar.querySelector('#color-swatches');
    const locator = bar.querySelector('#paper-locate');
    let papers = [], paperSignature;
    if (locator) locator.onchange = () => {
      const selected = locator.value;
      locator.value = '';
      if (!selected || !ready()) return;
      current = '';
      paint(new Map());
      focus(papers[selected]?.ids);
    };
    let current = '', signature, owner;
    function paint(groups) {
      const ids = groups.get(current);
      svg.classList.toggle('color-focus', !!ids);
      for (const n of svg.querySelectorAll('.node')) n.classList.toggle('same-color', !!ids?.has(n.dataset.node));
      for (const b of bar.querySelectorAll('button[data-color]'))
        b.setAttribute('aria-pressed', String(b.dataset.color === current));
    }
    function update(view, id) {
      const graph = state(), groups = members(graph);
      if (locator) {
        papers = paperGroups(graph);
        locator.hidden = papers.length < 2;
        const names = papers.map((p,i) => (i+1)+' · '+p.name+' ('+p.ids.size+')');
        const signature = JSON.stringify(names);
        if (signature !== paperSignature) {
          paperSignature = signature;
          locator.replaceChildren(new Option('按论文定位',''),new Option('显示全图','all'),
            ...names.map((name,i)=>new Option(name,String(i))));
          locator.options[0].disabled = true;
        }
      }
      const used = [...labels(graph)].filter(([color]) => groups.has(color));
      bar.hidden = view !== 'board';
      if (id !== owner || bar.hidden || !used.some(([color]) => color === current)) current = '';
      owner = id;
      const key = JSON.stringify(used);
      if (signature !== key) {
        signature = key;
        swatches.innerHTML = used.map(([color, name]) =>
          '<button type="button" data-color="' + color + '" title="突出同色节点，再点一次恢复全图"><i style="background:' +
          color + '"></i>' + E(name) + '</button>').join('');
      }
      paint(groups);
    }
    bar.addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-color]');
      if (!b || !ready()) return;
      current = current === b.dataset.color ? '' : b.dataset.color;
      const groups = members(state());
      focus(groups.get(current));
      paint(groups);
    });
    return { update, clear() { current = ''; paint(new Map()); } };
  }
  S.nodeColors = { hex, labels, members, paperGroups, options, nodeFields, saveNode, editor, save, apply, install };
})(window.MechanismStudio);
