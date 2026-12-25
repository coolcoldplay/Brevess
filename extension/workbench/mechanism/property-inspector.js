(function (S) {
  'use strict';
  const E = S.esc,
    B = S.button,
    A = S.boardEvidence;
  const tabs = { overview: '概览', appearance: '外观', evidence: '证据' };
  const signs = { support: '+', oppose: '−', pending: '?' };
  // Glyphs from the workbench's bundled Phosphor Regular 2.1.2 font.
  const glyph = {
    node: '\ueb58',
    edge: '\ue2e2',
    edit: '\ue3b4',
    dots: '\ue1fe',
    document: '\ue23a',
    down: '\ue136',
    right: '\ue13a',
    locate: '\ue1d6',
    outgoing: '\ue06c',
    incoming: '\ue058',
    add: '\ue3d4'
  };
  const icon = (key) => '<i aria-hidden="true" class="ph pi-' + key + '">' + glyph[key] + '</i>';
  const section = (label, body, action = '') =>
    '<div class="pi-section"><div class="pi-line"><h3>' +
    E(label) +
    '</h3>' +
    action +
    '</div>' +
    body +
    '</div>';
  const edit = (edge) =>
    '<button data-cmd="edit-' +
    (edge ? 'edge' : 'node') +
    '" class="pi-icon" title="编辑' +
    (edge ? '关系' : '节点') +
    '" aria-label="编辑' +
    (edge ? '关系' : '节点') +
    '">' +
    icon('edit') +
    '</button>';
  function appearance(n, palette, route) {
    if (route) {
      const style = S.lineStyle(n);
      const buttons = Object.entries(S.lineStyles)
        .map(([k, v]) =>
          B('line-style', v, 'data-style="' + k + '" aria-pressed="' + (style === k) + '"', 'style-choice')
        )
        .join('');
      const message = route.blocked
        ? '没有可用走线，请移开相邻节点。'
        : route.temporary
          ? '原路径受阻，暂时自动绕行。'
          : '';
      return (
        section(
          '线型',
          '<div class="style-switch" role="group" aria-label="连线线型">' + buttons + '</div>'
        ) +
        section(
          '走线',
          '<div class="pi-tools">' +
            (route.editing
              ? B('finish-routing', '结束调整')
              : B('edit-routing', '调整走线', route.blocked ? 'disabled' : '')) +
            (route.canAlign ? B('align-bends', '对齐折角') : '') +
            (n.routing || n.sourcePort || n.targetPort ? B('reset-routing', '恢复自动走线') : '') +
            (Number.isFinite(n.labelFraction) ? B('reset-label', '标签归位') : '') +
            '</div><p class="pi-muted">' +
            (message || '拖动线段调整路径，拖动端点可改接其他节点。') +
            '</p>'
        )
      );
    }
    const pinned = !!(n.layoutPinned || n.locked);
    return (
      section('颜色与标签', palette) +
      section(
        '节点尺寸',
        '<div class="pi-line"><span>' +
          Math.round(n.width) +
          ' × ' +
          Math.round(n.height) +
          '</span>' +
          (n.sizeMode === 'auto' ? '随名称调整' : B('fit-node', '适应名称', n.locked ? 'disabled' : '')) +
          '</div>'
      ) +
      section(
        '位置与锁定',
        '<div class="pi-tools">' +
          B('pin-node', pinned ? '取消固定' : '固定位置', 'aria-pressed="' + pinned + '"') +
          B('lock', n.locked ? '解除锁定' : '锁定拖动和缩放', 'aria-pressed="' + !!n.locked + '"') +
          '</div><p class="pi-muted">' +
          (n.locked
            ? '节点已锁定。取消固定会同时解除锁定。'
            : '固定后，自动布局将保留当前位置，仍可手动拖动。') +
          '</p>'
      )
    );
  }
  function groupPapers(refs) {
    const stats = A.byPaper(refs),
      groups = new Map();
    for (const [i, r] of refs.entries()) {
      const group = stats.membership.get(r);
      const id = group || r;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push({ r, i, group });
    }
    return {
      stats,
      groups: [...groups.values()].map((rows) => {
        const primary =
          rows.find(({ r }) => r.src?.kind === 'paper') ||
          rows.find(({ r }) => A.stance(r.ref) !== 'pending') ||
          rows[0];
        const key = primary.group?.vote || (A.isReading(primary.r.ref) ? 'reading' : 'missing');
        return { rows, primary, key };
      })
    };
  }
  function provenance(state, { r }) {
    const { doc, src, ref } = r;
    if (ref.edgeId) return S.refRow(state, ref);
    const id = 'data-material-id="' + E(ref.id) + '"';
    return (
      '<article class="material-record"><div class="record-top">' +
      B(
        'material-origin',
        src ? A.locator(src) + ' ↗' : '整篇文献 ↗',
        'data-key="' + E(S.materialKey(ref)) + '"',
        'citation-title'
      ) +
      B(
        'edit-material',
        S.materialRoles[ref.role] || '编辑用途',
        id + ' title="编辑用途和判断"',
        'role-tag'
      ) +
      '</div>' +
      (doc ? S.citationDetails(doc, src || {}) : '原材料不可用') +
      S.annotation(ref, 'nodeMaterials') +
      '</article>'
    );
  }
  function paper(state, group, compact, open) {
    const { rows, primary, key } = group,
      { r, i } = primary;
    if (!r.doc) return provenance(state, primary);
    const desc =
      key === 'reading'
        ? r.ref.role === 'background' ? '背景资料' : r.ref.role === 'framework'
          ? '综述导读'
          : '概念定义'
        : key === 'missing'
          ? '未识别'
          : signs[key] + ' ' + A.voteLabels[key];
    const reason = primary.group?.identityConflict ? '论文标识或文章版本冲突，待核查。' : primary.group?.conflicted
      ? '同篇论文存在相反判断，请核查各项条件。'
      : (r.ref.note || '').replace(/^判读｜/, '').split('\n')[0];
    const links = rows.filter((o) => ['block', 'panel', 'figure'].includes(o.r.src?.kind));
    const anchor = links[0] || primary;
    const href = S.citationTarget(r.doc, anchor.r.src || {});
    const review = compact ? undefined : parent.BrevessReview?.match(r.doc);
    const tools = links
      .map((o) => {
        const id = A.locator(o.r.src),
          label = /^(?:S|ED)?\d/i.test(id) ? 'Fig. ' + id : id;
        return (
          '<button data-preview data-plate="' +
          o.i +
          '" title="悬停预览，点击查看原图">' +
          E(label) +
          ' ↗</button>'
        );
      })
      .join('');
    const head =
      icon('document') +
      '<b class="ref-paper">' +
      A.paperHeading(r, rows) +
      '</b>' +
      '<b class="pi-judge" data-kind="' +
      key +
      '">' +
      E(desc) +
      '</b>' +
      icon(compact ? 'right' : 'down') +
      A.metricFields();
    return (
      '<div class="citation-item" data-paper-index="' +
      i +
      '"><details class="citation-paper"' +
      (open ? ' open' : '') +
      '><summary ' +
      (compact ? 'data-jump="' + i + '"' : '') +
      '>' +
      head +
      '</summary>' +
      (compact
        ? ''
        : (reason ? '<div class="pi-reason">' + E(reason) + '</div>' : '') +
          '<div class="pi-title">' +
          E(r.doc.title || '未录入标题') +
          '</div>' +
          '<div class="pi-links">' +
          tools +
          '<button data-abstract-toggle aria-expanded="false" aria-controls="pi-abstract-' +
          i +
          '">摘要 ' +
          icon('down') +
          '</button>' +
          (href
            ? '<a target="_blank" rel="noopener noreferrer" href="' + E(href) + '">定位原文 ↗</a>'
            : '') +
          '</div><details id="pi-abstract-' +
          i +
          '" class="citation-abstract" data-abstract="' +
          i +
          '">' +
          '<summary>摘要 · Option / Alt 切换中文</summary><small role="status"></small><p tabindex="0">正在读取本地摘要…</p></details>' +
          '<details class="pi-more"><summary>出处与判断' +
          (rows.length > 1 ? ' · ' + rows.length + ' 项' : '') +
          '</summary>' +
          (Number.isInteger(review) && review >= 0
            ? '<button data-screening="' + review + '">查看筛选记录</button>'
            : '') +
          rows.map((row) => provenance(state, row)).join('') +
          '</details>') +
      '</details></div>'
    );
  }
  function filters(stats, active, compact) {
    const entries = Object.keys(signs);
    if (!compact) entries.unshift('all');
    return (
      '<div class="pi-counts" role="group" aria-label="按论文判断筛选">' +
      entries
        .map((k) => {
          const name = k === 'all' ? '全部' : A.voteLabels[k];
          return (
            '<button data-filter="' +
            k +
            '" data-kind="' +
            k +
            '" aria-label="' +
            name +
            ' ' +
            (k === 'all' ? stats.total : stats.counts[k]) +
            ' 篇"' +
            (compact ? '' : ' aria-pressed="' + (active === k) + '"') +
            '>' +
            (k === 'all' ? '全部 ' + stats.total : signs[k] + stats.counts[k] + (compact ? '' : ' ' + name)) +
            '</button>'
          );
        })
        .join('') +
      '</div>'
    );
  }
  function evidence(state, result, active, jump) {
    const { stats, groups } = result;
    const selected = groups.filter((g) => active === 'all' || g.key === active);
    const notes = [
      stats.readings ? '导读 ' + stats.readings + ' 项' : '',
      stats.unassigned ? '未识别 ' + stats.unassigned + ' 项' : ''
    ].filter(Boolean);
    return (
      filters(stats, active, false) +
      (notes.length && active === 'all'
        ? '<p class="pi-muted">' + notes.join(' · ') + '，不计入正反判断。</p>'
        : '') +
      (selected.length
        ? selected
            .map((g, i) => paper(state, g, false, jump == null ? i === 0 : g.primary.i === jump))
            .join('')
        : '<p class="pi-muted" role="status">暂无' + (A.voteLabels[active] || '关联') + '证据</p>')
    );
  }
  function overview(state, item, links, result) {
    const edge = !!item.from,
      text = edge ? item.claim : item.caption;
    const content = text
      ? '<p>' + E(text) + '</p>'
      : B(edge ? 'edit-edge' : 'edit-node', edge ? '添加条件' : '添加说明');
    const note = edge
      ? S.watchButton?.(item.id) || ''
      : item.existenceClaim
        ? '<details class="pi-more"><summary>存在性判断</summary><p>' +
          E(item.existenceClaim) +
          '</p></details>'
        : '';
    const papers = result.groups;
    const more =
      papers.length > 2
        ? '<button class="pi-more-papers" data-filter="all">查看全部 ' + papers.length + ' 条记录 ›</button>'
        : '';
    const adjacent = links
      .map((e) => {
        const out = item.id === e.from,
          other = state.nodes.find((n) => n.id === (out ? e.to : e.from));
        return (
          '<button class="pi-neighbor" data-cmd="select-edge" data-edge-id="' +
          E(e.id) +
          '" title="' +
          E(S.edgeLabel(e)) +
          '">' +
          icon(out ? 'outgoing' : 'incoming') +
          '<span>' +
          E(other?.label || '未命名') +
          '</span>' +
          icon('right') +
          '</button>'
        );
      })
      .join('');
    return (
      (S.entities?.summary(state,item)||'') +
      section(edge ? '关系与条件' : '课题限定', content + note, edit(edge)) +
      section(
        edge ? '关联证据' : '节点证据',
        papers.length
          ? papers
              .slice(0, 2)
              .map((g) => paper(state, g, true, false))
              .join('') + more
          : '<p class="pi-muted">还没有关联文献</p>',
        filters(result.stats, '', true)
      ) +
      (edge ? '' : section('相连关系 · ' + links.length, adjacent, B('connect-node', '＋ 连线')))
    );
  }

  S.installProperties = function installProperties(options) {
    const { box, state, showPlate, preview } = options,
      pane = box.closest('#inspector');
    const heading = pane.querySelector('#inspector-heading'),
      bar = pane.querySelector('.pane-title');
    const tools = document.createElement('div'),
      trace = pane.querySelector('#trace-evidence');
    const footer = pane.querySelector('#inspector-actions');
    tools.className = 'pi-header';
    bar.append(tools);
    let tab = 'overview',
      active = 'all',
      target = '',
      refs = [],
      item,
      result,
      palette,
      route,
      links,
      jump;
    const hide = A.previewController(box, (index, valid) => preview(item.id, refs[index].ref, valid));
    const reader = A.installReading(options, () => refs, hide);
    const visible = () => pane.classList.contains('tabbed') && !!box.getClientRects().length;
    const menu = (id, label, symbol, buttons) =>
      '<button type="button" popovertarget="' +
      id +
      '" aria-label="' +
      label +
      '" title="' +
      label +
      '">' +
      icon(symbol) +
      '</button>' +
      '<div id="' +
      id +
      '" class="pi-menu" popover>' +
      buttons +
      '</div>';
    function body() {
      const graph = state(),
        edge = !!item.from;
      const title = edge ? S.edgeLabel(item) || '未命名关系' : item.label;
      const color = S.nodeColors.hex(item.color);
      const subtitle = edge
        ? [item.from, item.to]
            .map((id) => E(graph.nodes.find((n) => n.id === id)?.label || '未命名'))
            .join(' → ')
        : (color
            ? '<i class="pi-color" style="background:' +
              color +
              '"></i>' +
              E(S.nodeColors.labels(graph).get(color) || '自定义颜色') +
              ' · '
            : '') +
          links.length +
          ' 条相连关系';
      return (
        '<h2 class="pi-name" data-type="' +
        (edge ? 'edge' : 'node') +
        '">' +
        E(title) +
        '</h2>' +
        '<div class="pi-sub">' +
        subtitle +
        '</div><div class="pi-tabs" role="tablist" aria-label="属性栏目">' +
        Object.entries(tabs)
          .map(
            ([id, name]) =>
              '<button role="tab" id="pi-tab-' +
              id +
              '" aria-controls="pi-body" data-tab="' +
              id +
              '" aria-selected="' +
              (tab === id) +
              '" tabindex="' +
              (tab === id ? 0 : -1) +
              '">' +
              name +
              '</button>'
          )
          .join('') +
        '</div><div id="pi-body" role="tabpanel" aria-labelledby="pi-tab-' +
        tab +
        '">' +
        (tab === 'overview'
          ? overview(graph, item, links, result)
          : tab === 'appearance'
            ? appearance(item, palette, route)
            : evidence(graph, result, active, jump)) +
        '</div>'
      );
    }
    function draw(scroll = 0) {
      hide();
      reader.resetReading();
      box.innerHTML = body();
      box.scrollTop = scroll;
      if (visible()) reader.fillMetrics();
    }
    function render(selected, colors, routing) {
      hide();
      reader.resetReading();
      pane.classList.toggle('tabbed', !!selected);
      tools.replaceChildren();
      tools.hidden = !selected;
      trace.textContent = '图上查看';
      if (!selected) {
        refs = [];
        item = null;
        return false;
      }
      item = selected;
      palette = colors;
      route = routing;
      const graph = state(),
        edge = !!item.from,
        id = (edge ? 'edge' : 'node') + item.id;
      const scroll = target === id && box.querySelector('.pi-tabs') ? box.scrollTop : 0;
      if (target !== id) {
        active = 'all';
        jump = null;
      }
      target = id;
      links = edge ? [] : graph.edges.filter((e) => e.from === item.id || e.to === item.id);
      refs = A.records(graph, item);
      result = groupPapers(refs);
      if (jump != null && !result.groups.some((g) => g.primary.i === jump)) jump = null;
      heading.innerHTML = icon(edge ? 'edge' : 'node') + (edge ? '关系' : '节点');
      trace.innerHTML = icon('locate') + '图上查看';
      tools.innerHTML =
        edit(edge) +
        menu(
          'pi-options',
          '更多操作',
          'dots',
          (item.paperOrigin ? '<button data-paper-origin>来源单篇</button>' : '') +
            (edge
              ? B('edit-routing', '调整走线', routing.blocked ? 'disabled' : '')
              : B('connect-node', '从这里连线')) +
            B(
              edge ? 'remove-edge' : 'remove-node',
              edge ? '移除关系' : '移除节点',
              'aria-keyshortcuts="Delete Backspace"'
            )
        );
      footer.hidden = false;
      footer.innerHTML =
        '<div class="pi-add"><button data-cmd="' +
        (edge ? 'pick' : 'add-material') +
        '">' +
        icon('add') +
        (edge ? '添加证据' : '添加材料') +
        '</button>' +
        menu(
          'pi-add-menu',
          '选择添加方式',
          'down',
          B(edge ? 'pick' : 'add-material', '从材料库选择') + B('cite-identifier', '输入 PMID / DOI')
        ) +
        '</div>';
      draw(scroll);
      return true;
    }
    pane.addEventListener('click', (event) => {
      if (!pane.classList.contains('tabbed')) return;
      const b = event.target.closest('button,[data-jump]');
      if (!b) return;
      const menu = b.closest('[popover]');
      if (menu) menu.hidePopover();
      if (b.dataset.cmd === 'edit-routing') tab = 'appearance';
      if (b.popoverTargetElement) {
        const rect = b.getBoundingClientRect(),
          pop = b.popoverTargetElement;
        pop.style.right = Math.max(4, innerWidth - rect.right) + 'px';
        pop.style.top = rect.top > innerHeight / 2 ? 'auto' : rect.bottom + 4 + 'px';
        pop.style.bottom = rect.top > innerHeight / 2 ? innerHeight - rect.top + 4 + 'px' : 'auto';
      } else if (b.hasAttribute('data-paper-origin')) options.origin(item.id);
      else if (b.hasAttribute('data-screening')) parent.BrevessReview?.open(Number(b.dataset.screening));
      else if (b.hasAttribute('data-plate')) {
        hide();
        showPlate(item.id, refs[Number(b.dataset.plate)].ref, () => visible() && b.isConnected);
      } else if (b.hasAttribute('data-abstract-toggle')) {
        const abstract = document.getElementById(b.getAttribute('aria-controls'));
        abstract.open = !abstract.open;
        if (abstract.open) abstract.scrollIntoView({ block: 'nearest' });
      } else if (b.dataset.tab || b.dataset.filter || b.hasAttribute('data-jump')) {
        event.preventDefault();
        tab = b.dataset.tab || 'evidence';
        if (!b.dataset.tab) {
          active = b.dataset.filter || 'all';
          jump = b.hasAttribute('data-jump') ? Number(b.dataset.jump) : null;
        }
        draw();
        const focus =
          jump != null && !b.dataset.tab
            ? '.citation-paper[open] summary'
            : b.dataset.filter
              ? '[data-filter="' + active + '"]'
              : '[data-tab="' + tab + '"]';
        const next = box.querySelector(focus);
        next?.focus({ preventScroll: true });
        if (jump != null && !b.dataset.tab) next?.scrollIntoView({ block: 'nearest' });
      }
    });
    pane.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && pane.querySelector(':popover-open')) event.stopPropagation();
      const id = event.target.dataset.tab;
      if (!id || !['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const ids = Object.keys(tabs),
        offset = event.key === 'ArrowLeft' ? -1 : 1;
      const index =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? ids.length - 1
            : (ids.indexOf(id) + offset + ids.length) % ids.length;
      box.querySelector('[data-tab="' + ids[index] + '"]').click();
    });
    box.addEventListener(
      'toggle',
      (event) => {
        if (event.target.matches('.citation-abstract')) {
          event.target
            .closest('.citation-item')
            ?.querySelector('[data-abstract-toggle]')
            ?.setAttribute('aria-expanded', event.target.open);
        }
      },
      true
    );
    new ResizeObserver(() => {
      if (visible()) reader.fillMetrics();
      else {
        hide();
        reader.resetReading();
      }
    }).observe(box);
    return { render, visible };
  };
})(window.MechanismStudio);
