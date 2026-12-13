(function (root) {
  'use strict';
  const S = root.MechanismStudio,
    F = S.figureWorkspace,
    E = S.esc;
  function interactions({ state, view, boardView, board, drop, moveTile, removeTile, showTile }) {
    const svg = document.getElementById('board-svg'),
      tip = document.getElementById('figure-chip-tip'),
      modal = document.getElementById('modal');
    let tipOwner = null,
      timer,
      drag = null,
      over = null,
      ghost = null,
      scrollFrame = 0,
      suppressClick = false;
    const get = (id) => state().sources.find((s) => s.id === id);
    const chipAt = (el) => el?.closest?.('[data-chip-source]') || null;
    function hideTip() {
      clearTimeout(timer);
      if (tipOwner?.getAttribute('aria-describedby') === tip.id) tipOwner.removeAttribute('aria-describedby');
      tipOwner = null;
      tip.hidden = true;
    }
    function showTip(owner) {
      if (tipOwner === owner || drag || !owner) return;
      hideTip();
      tipOwner = owner;
      timer = setTimeout(() => {
        const src = get(owner.dataset.chipSource);
        if (!src || !owner.isConnected || drag) return hideTip();
        (modal.open ? modal : document.body).append(tip);
        const name = F.summaryFields[src.kind],
          grade = F.grades[owner.dataset.grade];
        tip.innerHTML = `<strong>${E(src.locator)} · ${E(name)}${grade ? ' · ' + E(grade.label) : ''}</strong><p>${E(src.summary || '尚未记录' + name + '。')}</p>`;
        tip.hidden = false;
        owner.setAttribute('aria-describedby', tip.id);
        const rect = owner.getBoundingClientRect(),
          box = tip.getBoundingClientRect();
        tip.style.left = Math.max(7, Math.min(rect.left, innerWidth - box.width - 7)) + 'px';
        tip.style.top =
          (rect.bottom + box.height + 13 <= innerHeight
            ? rect.bottom + 6
            : Math.max(6, rect.top - box.height - 6)) + 'px';
      }, 220);
    }
    document.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'touch') showTip(chipAt(e.target));
    });
    document.addEventListener('pointerout', (e) => {
      if (tipOwner && !tipOwner.contains(e.relatedTarget)) hideTip();
    });
    document.addEventListener('focusin', (e) =>
      showTip(chipAt(e.target) || e.target.closest?.('button')?.querySelector('[data-chip-source]'))
    );
    document.addEventListener('focusout', hideTip);
    document.addEventListener('scroll', hideTip, true);
    window.addEventListener('resize', hideTip);
    const highlight = (el) => {
      if (over === el) return;
      over?.classList.remove('material-over');
      over = el;
      over?.classList.add('material-over');
    };
    function hit(e) {
      const r = svg.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom || !r.width)
        return null;
      const stack = document.elementsFromPoint(e.clientX, e.clientY);
      if (!svg.contains(stack[0])) return null;
      const hit = stack.find(
        (el) => svg.contains(el) && el.closest('.node[data-node],.edge[data-edge],.edge-label-set[data-edge]')
      );
      const group = hit?.closest('[data-node],[data-edge]'),
        edgeId = group?.dataset.edge,
        nodeId = group?.dataset.node;
      return { edgeId, nodeId, el: group, point: board.toWorld(e.clientX, e.clientY) };
    }
    function showDropTarget(e) {
      const h = hit(e);
      highlight(h?.el);
      ghost.lastElementChild.textContent = h?.nodeId
        ? '关联到节点'
        : h?.edgeId
          ? '关联到关系'
          : h
            ? '放到画布'
            : '拖到画布';
      ghost.style.left = Math.min(innerWidth - ghost.offsetWidth - 4, e.clientX + 14) + 'px';
      ghost.style.top = Math.min(innerHeight - ghost.offsetHeight - 4, e.clientY + 15) + 'px';
    }
    function scrollWithTouch() {
      scrollFrame = 0;
      if (!drag?.active || !drag.scrollStep) return;
      const before = window.scrollY;
      window.scrollBy(0, drag.scrollStep);
      if (window.scrollY === before) return;
      showDropTarget(drag.point);
      scrollFrame = requestAnimationFrame(scrollWithTouch);
    }
    function endDrag() {
      if (!drag) return;
      const id = drag.pointer;
      cancelAnimationFrame(scrollFrame);
      scrollFrame = 0;
      drag = null;
      if (document.body.hasPointerCapture(id)) document.body.releasePointerCapture(id);
      document.body.classList.remove('dragging-material');
      ghost?.remove();
      ghost = null;
      highlight(null);
    }
    document.addEventListener(
      'pointerdown',
      (e) => {
        suppressClick = false;
        const owner = chipAt(e.target);
        if (!owner || modal.open || e.button !== 0 || !e.isPrimary || drag) return;
        hideTip();
        drag = {
          pointer: e.pointerId,
          id: owner.dataset.chipSource,
          tileId: owner.dataset.tileId || '',
          grade: owner.dataset.grade,
          x: e.clientX,
          y: e.clientY,
          active: false
        };
        if (drag.tileId) {
          const tile = state().materialTiles.find((t) => t.id === drag.tileId),
            p = board.toWorld(e.clientX, e.clientY);
          drag.dx = tile.x - p.x;
          drag.dy = tile.y - p.y;
        }
      },
      true
    );
    document.addEventListener(
      'dragstart',
      (e) => {
        if (drag) e.preventDefault();
      },
      true
    );
    document.addEventListener(
      'pointermove',
      (e) => {
        if (!drag || drag.pointer !== e.pointerId) return;
        if (!drag.active) {
          if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
          const source = get(drag.id);
          if (!source) return endDrag();
          drag.active = true;
          document.body.setPointerCapture(e.pointerId);
          if (view() !== 'board') boardView();
          ghost = document.createElement('div');
          ghost.className = 'material-ghost';
          ghost.innerHTML = F.chipFace(source, drag.grade) + '<small></small>';
          ghost.setAttribute('aria-hidden', 'true');
          document.body.append(ghost);
          document.body.classList.add('dragging-material');
        }
        e.preventDefault();
        showDropTarget(e);
        if (e.pointerType === 'touch' && innerWidth <= 760) {
          drag.point = { clientX: e.clientX, clientY: e.clientY };
          drag.scrollStep = e.clientY < 48 ? -14 : e.clientY > innerHeight - 48 ? 14 : 0;
          if (drag.scrollStep && !scrollFrame) scrollFrame = requestAnimationFrame(scrollWithTouch);
        }
      },
      { capture: true, passive: false }
    );
    document.addEventListener(
      'pointerup',
      (e) => {
        if (!drag || drag.pointer !== e.pointerId) return;
        const g = drag,
          h = g.active && hit(e);
        if (g.active) {
          suppressClick = true;
          e.preventDefault();
          e.stopPropagation();
        }
        endDrag();
        if (h) {
          const point = { x: h.point.x + (g.dx || 0), y: h.point.y + (g.dy || 0) };
          drop(g.id, h.edgeId, h.nodeId, point, g.tileId, g.grade);
        }
      },
      true
    );
    document.addEventListener(
      'pointercancel',
      (e) => {
        if (drag?.pointer === e.pointerId) endDrag();
      },
      true
    );
    document.addEventListener(
      'lostpointercapture',
      (e) => {
        if (e.target === document.body && drag?.pointer === e.pointerId) endDrag();
      },
      true
    );
    window.addEventListener('blur', () => {
      endDrag();
      hideTip();
    });
    document.addEventListener(
      'click',
      (e) => {
        if (suppressClick && e.detail) {
          suppressClick = false;
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      true
    );
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') {
          hideTip();
          if (drag?.active) {
            e.preventDefault();
            e.stopImmediatePropagation();
            suppressClick = true;
            endDrag();
          }
          return;
        }
        const edgeChip = e.target.closest?.('.edge-material-chip,[data-more-edge]');
        if (edgeChip && ['Enter', ' '].includes(e.key)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          edgeChip.dispatchEvent(new MouseEvent('click', { bubbles: true }));
          return;
        }
        const tileId = e.target.closest?.('[data-tile-id]')?.dataset.tileId;
        if (!tileId || modal.open) return;
        const tile = state().materialTiles.find((t) => t.id === tileId);
        if (!tile) return;
        const delta = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
        if (delta) {
          const step = e.shiftKey ? 16 : 4;
          moveTile(tile.sourceId, { x: tile.x + delta[0] * step, y: tile.y + delta[1] * step }, tileId);
          svg.querySelector(`[data-tile-id="${CSS.escape(tileId)}"]`)?.focus();
        } else if (e.key === 'Delete' || e.key === 'Backspace') removeTile(tileId);
        else if (e.key === 'Enter' || e.key === ' ') showTile(tileId);
        else return;
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      true
    );
  }
  F.interactions = interactions;
})(globalThis);
