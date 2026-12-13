(function arranged(root) {
  'use strict';
  const S = root.MechanismStudio,
    F = S.figureWorkspace,
    E = S.esc;
  const marks = {
    auto: 'M3 4h4m4 0h2M5 8h7M3 12h3m4 0h3',
    row: 'M2 6h3v4H2zM7 6h3v4H7zM12 6h2v4h-2z',
    column: 'M5 2h6v2H5zM5 7h6v2H5zM5 12h6v2H5z',
    grid: 'M2 3h5v4H2zM9 3h5v4H9zM2 9h5v4H2zM9 9h5v4H9z'
  };
  const icon = (key) =>
    `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.25" aria-hidden="true"><path d="${marks[key]}"/></svg>`;
  function arrangementForm(state, edge) {
    const all = F.edgeMaterials(state, edge.id);
    return `<form id="evidence-arrangement-form" data-edge-id="${E(edge.id)}">
     <p class="form-target">${E(S.edgeName(state, edge, false))} · ${all.length} 项材料</p>
     <fieldset class="arrange-modes"><legend>画布陈列</legend>${Object.entries(F.modes)
       .map(
         ([id, name]) =>
           `<label><input type="radio" name="display" value="${id}" ${F.modeOf(edge) === id ? 'checked' : ''}><span>${icon(id)}${name}</span></label>`
       )
       .join('')}</fieldset>
     <label class="arrange-all"><input type="checkbox" name="showAll" ${edge.showAllEvidence ? 'checked' : ''}>在图上显示全部材料</label><div class="arrange-preview" aria-label="连线标签预览"></div>
     <div class="arrange-heading"><strong>材料顺序</strong><small>排在前面的优先显示</small></div>
     <ol class="arrange-list">${all
       .map(
         ({ src, ref, grade }) => `<li data-arrange-ref="${E(ref.id)}">
       <input type="hidden" name="ref" value="${E(ref.id)}"><button type="button" class="arrange-grip" aria-label="拖动调整 ${E(src.locator)} 的顺序" title="上下拖动调整顺序，聚焦后也可按上下键"><svg viewBox="0 0 12 18" width="12" height="18" fill="currentColor" aria-hidden="true">${[4, 9, 14].map((y) => `<circle cx="4" cy="${y}" r="1.1"/><circle cx="8" cy="${y}" r="1.1"/>`).join('')}</svg></button>
       ${F.chipFace(src, grade)}<span class="arrange-title">${E(src.title)}<small>${E(F.levels[src.kind])} · ${F.grades[grade].label}</small></span>
       <button type="button" data-shift="-1" title="上移" aria-label="上移 ${E(src.locator)}">↑</button><button type="button" data-shift="1" title="下移" aria-label="下移 ${E(src.locator)}">↓</button>
     </li>`
       )
       .join(
         ''
       )}</ol><p class="field-error" role="alert"></p><div class="commit-row">${S.button('close-dialog', '取消')}<button type="submit" class="primary">应用陈列</button></div></form>`;
  }
  function bindArrangement(form, state, edge) {
    const list = form.querySelector('ol'),
      preview = form.querySelector('.arrange-preview');
    const refs = new Map(F.edgeMaterials(state, edge.id).map((m) => [m.ref.id, m.ref]));
    const update = () => {
      const nodes = Array.from(list.children);
      nodes.forEach((row, i) => {
        row.querySelector('[data-shift="-1"]').disabled = i === 0;
        row.querySelector('[data-shift="1"]').disabled = i === nodes.length - 1;
      });
      const ordered = nodes.map((row) => refs.get(row.dataset.arrangeRef));
      const layout = S.drawnLabel(
        { ...state, bindings: ordered },
        {
          ...edge,
          evidenceLayout: form.elements.display.value,
          showAllEvidence: form.elements.showAll.checked
        }
      );
      const w = Math.max(150, layout.width + 58),
        h = Math.max(26, layout.height + 16),
        mid = { x: w / 2, y: h / 2 };
      const tag = layout.width
        ? `<g class="edge-label-set"><rect x="${mid.x - layout.width / 2}" y="${mid.y - layout.height / 2}" width="${layout.width}" height="${layout.height}" rx="4"/>${S.materialLabelMarkup(layout, mid, false)}</g>`
        : '';
      preview.innerHTML = `<svg role="img" aria-label="预览，线上显示 ${layout.visible} 项，收起 ${layout.hidden} 项" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><path d="M2 ${mid.y}H${w - 3}" stroke="currentColor" fill="none"/>${tag}</svg>`;
    };
    function shift(row, direction, control) {
      const other = direction < 0 ? row.previousElementSibling : row.nextElementSibling;
      if (!other) return;
      list.insertBefore(row, direction < 0 ? other : other.nextElementSibling);
      update();
      (control.disabled ? row.querySelector('.arrange-grip') : control).focus({ preventScroll: true });
      row.scrollIntoView({ block: 'nearest' });
    }
    form.addEventListener('change', (e) => {
      if (e.target.name === 'display' || e.target.name === 'showAll') update();
    });
    list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-shift]');
      if (b) shift(b.closest('li'), Number(b.dataset.shift), b);
    });
    list.addEventListener('keydown', (e) => {
      const grip = e.target.closest('.arrange-grip');
      if (grip && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        shift(grip.closest('li'), e.key === 'ArrowUp' ? -1 : 1, grip);
      }
    });
    let drag = null,
      frame = 0;
    function reorderAt(y) {
      if (!drag) return;
      const bounds = list.getBoundingClientRect(),
        x = bounds.left + bounds.width / 2;
      const target = document
        .elementFromPoint(x, Math.min(bounds.bottom - 3, Math.max(bounds.top + 3, y)))
        ?.closest('li');
      if (!target || target.parentElement !== list || target === drag.row) return;
      const box = target.getBoundingClientRect();
      const anchor = y < box.y + box.height / 2 ? target : target.nextElementSibling;
      if (anchor === drag.row || anchor === drag.row.nextElementSibling) return;
      list.insertBefore(drag.row, anchor);
      update();
    }
    function autoscroll() {
      frame = 0;
      if (!drag) return;
      const bounds = list.getBoundingClientRect(),
        step = drag.y < bounds.top + 18 ? -8 : drag.y > bounds.bottom - 18 ? 8 : 0,
        old = list.scrollTop;
      if (!step) return;
      list.scrollTop += step;
      if (list.scrollTop !== old) {
        reorderAt(drag.y);
        frame = requestAnimationFrame(autoscroll);
      }
    }
    list.addEventListener('pointerdown', (e) => {
      const grip = e.target.closest('.arrange-grip');
      if (!grip || e.button !== 0 || !e.isPrimary) return;
      drag = { id: e.pointerId, row: grip.closest('li'), before: [...list.children], y: e.clientY };
      list.setPointerCapture(e.pointerId);
      drag.row.classList.add('being-sorted');
      e.preventDefault();
    });
    list.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      drag.y = e.clientY;
      reorderAt(drag.y);
      if (!frame) frame = requestAnimationFrame(autoscroll);
    });
    const end = (e, cancel) => {
      if (!drag || drag.id !== e.pointerId) return;
      const previous = drag;
      drag = null;
      cancelAnimationFrame(frame);
      frame = 0;
      if (list.hasPointerCapture(e.pointerId)) list.releasePointerCapture(e.pointerId);
      if (cancel) {
        list.replaceChildren(...previous.before);
        update();
      }
      previous.row.classList.remove('being-sorted');
    };
    list.addEventListener('pointerup', (e) => end(e, false));
    list.addEventListener('pointercancel', (e) => end(e, true));
    list.addEventListener('lostpointercapture', (e) => end(e, true));
    form.closest('dialog').addEventListener(
      'close',
      () => {
        drag = null;
        cancelAnimationFrame(frame);
      },
      { once: true }
    );
    update();
  }
  Object.assign(F, { arrangementForm, bindArrangement });
})(globalThis);
