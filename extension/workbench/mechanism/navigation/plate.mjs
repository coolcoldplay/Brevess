// The graph owns selection and history. This dialog holds one citation only.
import { attachPlate, list, projectCitation, restoreBoxes, text } from './model.mjs';
import { btn, esc, ext, ib } from './ui.mjs';

function citation(context, { target, sourceId, refId, obsId }) {
  const graphs = context.graphs.filter((g) => g.id === context.current);
  if (graphs.length !== 1 || !target) throw Error('当前假说已变化，请重新选择。');
  const g = graphs[0];
  if ([...g.nodes, ...g.edges].filter((x) => x.id === target).length !== 1)
    throw Error('当前对象已移除或编号重复。');
  const node = g.nodes.some((x) => x.id === target);
  const refs = (node ? g.nodeMaterials : g.bindings).filter(
    (link) =>
      (node ? link.nodeId : link.edgeId) === target &&
      (!sourceId || link.sourceId === sourceId) &&
      (!refId || link.id === refId) &&
      (!obsId || (link.obsId || link.observationId) === obsId)
  );
  if (!refs.length || (refId && refs.length !== 1)) throw Error('此节点或连线没有对应的材料，请重新核对。');
  const link = refs[0],
    sources = g.sources.filter((s) => s.id === link.sourceId);
  if (sources.length !== 1) throw Error('材料已失效或编号重复。');
  const src = sources[0],
    documents = g.documents.filter((d) => d.id === src.docId);
  if (documents.length !== 1) throw Error('来源文献不存在或编号重复。');
  const observation = link.obsId || link.observationId,
    observations = list(src.observations);
  // Old links may use the implicit "finding" even on a text-only citation.
  if (
    observation &&
    observations.filter((o) => o.id === observation).length !== 1 &&
    !(
      observation === 'finding' &&
      (!observations.length || (observations.length === 1 && !observations[0].id))
    )
  )
    throw Error('原观察已失效或编号重复，请重新核对。');
  const selected = (observation && observations.find((o) => o.id === observation)) || observations[0];
  return projectCitation(g, link, src, documents[0], context.assets, selected);
}

// Both the hover preview and the viewer resolve the exact same binding. The
// caller owns the object URL and cancels any late result when its view closes.
async function readIllustration(b, host, check) {
  check();
  if (b.art) {
    const blob = await host.readImage(b.art.id);
    check();
    return blob;
  }
  if (!b.imageCandidate) throw Error('本地没有可核对的原图。');
  const data = await host.readPlate(b.src.id);
  check();
  await restoreBoxes(data, globalThis.chrome?.storage?.local);
  check();
  attachPlate(b, data);
  return data.blob;
}

export async function previewPlate(context, host, options) {
  const { b } = citation(context, options);
  const blob = await readIllustration(b, host, host.guard);
  const requested = [...new Set(list(b.plate?.letters || b.spec.letters || b.src.panelIds)
    .filter(l => typeof l === 'string' && /^[a-z0-9]{1,4}$/i.test(l) && !/^all$/i.test(l)))];
  const panels = requested.flatMap(letter => {
    const matches = b.panels.filter(([key]) => key.toLowerCase() === letter.toLowerCase());
    return matches.length === 1 ? matches : [];
  });
  // Never crop just the first panel of a multi-panel citation.
  const crop = requested.length === 1 && panels.length === 1 ? panels[0][1] : null;
  const manual = b.plate?.manual?.has(panels[0]?.[0]);
  return { blob, title: b.citation + ' · ' + b.fig, crop, panels, requested,
    automatic: !!b.plate && !!crop && !manual };
}

export function openPlate(context, host, options) {
  host.guard?.();
  const { b, status, note } = citation(context, options);
  const metadata = [
    b.doc.articleVersion,
    b.doc.pmid && 'PMID ' + b.doc.pmid,
    b.doc.doi && 'DOI ' + b.doc.doi,
    Number.isInteger(b.src.origin?.source?.revision) && '素材修订 ' + b.src.origin.source.revision
  ]
    .filter(Boolean)
    .join(' · ');
  const previous = document.activeElement;
  const dialog = document.createElement('dialog'),
    container = document.createElement('div');
  dialog.id = 'evidence-plate';
  const title = [b.citation, b.fig].filter(Boolean).join(' · ');
  dialog.setAttribute('aria-label', title);
  dialog.style.cssText = 'padding:0;max-height:88dvh;margin:auto;overflow:hidden;border-radius:14px';
  dialog.append(container);
  const root = container.attachShadow({ mode: 'open' }),
    $ = (selector) => root.querySelector(selector);
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('./plate.css', import.meta.url).href;
  const details = [
    ['条件', b.condition],
    ['方法与分组', b.src.method],
    ['解释', b.inference],
    ['限定', b.spec.limit],
    ['附注', note]
  ].filter(([, v], i, a) => text(v) && v !== b.result && a.findIndex(([, other]) => other === v) === i);
  const paragraphs = list(b.spec.paragraphs).filter(Number.isSafeInteger);
  const links = paragraphs.map((n) => ext(b.doc.url + '#P' + n, '段落 P' + n)).join('');
  const sourceLinks =
    (b.src.sourceUrl && /\.(?:png|jpe?g|webp|gif)(?:[?#]|$)/i.test(b.src.sourceUrl)
      ? ext(b.src.sourceUrl,'原图链接') + ext(b.doc.url || (b.doc.doi ? 'https://doi.org/'+b.doc.doi : ''),'论文原文')
      : ext(b.src.sourceUrl || b.doc.url || (b.doc.doi ? 'https://doi.org/' + b.doc.doi : ''), '论文原文')) +
    (b.workspace && host.locate ? btn('locate', '回到文献') : '');
  root.innerHTML = `<header><div><h2>${esc(b.fig)}</h2><span>${esc(status)}</span></div><div class="links">${sourceLinks}</div>
    ${ib('close', 'close', '关闭')}</header>
    <section hidden><div id="imagearea"><div id="plate"><img alt="${esc(title)}" draggable="false"><div id="marks"></div></div></div>
    <div class="controls"><div class="panels"></div><div class="zoom">
    ${ib('out', 'minus', '缩小')}${ib('fit', 'full', '适应画面')}${ib('in', 'plus', '放大')}</div></div></section>
    <div role="status"></div>
    <article><strong>${esc(b.doc.title || b.citation)}</strong>
    ${metadata ? '<div class="meta">' + esc(metadata) + '</div>' : ''}
    <p>${esc(b.result)}</p>${details.map(([k, d]) => '<p class="detail"><b>' + k + '</b>　' + esc(d) + '</p>').join('')}
    ${links ? '<footer>' + links + '</footer>' : ''}</article>`;
  root.prepend(css);
  $('[data-a=close]').autofocus = true;
  const frame = $('section'),
    stage = $('#imagearea'),
    plate = $('#plate'),
    img = $('img'),
    marks = $('#marks'),
    controls = $('.panels');
  let url,
    edit,
    drag,
    selected = '',
    moved = false,
    scale = 1,
    x = 0,
    y = 0;
  function check() {
    if (!dialog.open) throw Error('查看已关闭。');
    host.guard?.();
  }
  function message(value) {
    $('[role=status]').textContent = value;
  }
  function report(error) {
    if (dialog.open) message(error?.message || '无法显示这份材料。');
  }
  function size(illustrated) {
    dialog.style.width = illustrated ? 'min(1080px,88vw)' : 'min(660px,90vw)';
    frame.hidden = !illustrated;
  }
  function move() {
    plate.style.transform = 'translate(-50%,-50%) translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';
  }
  function fit() {
    if (!img.naturalWidth || !stage.clientWidth) return;
    const ratio = Math.min(
      (stage.clientWidth - 32) / img.naturalWidth,
      (stage.clientHeight - 32) / img.naturalHeight
    );
    plate.style.width = ratio * img.naturalWidth + 'px';
    plate.style.height = ratio * img.naturalHeight + 'px';
    scale = 1;
    x = y = 0;
    move();
  }
  function zoom(factor, cx = 0, cy = 0) {
    const next = Math.max(0.4, Math.min(12, scale * factor)),
      r = next / scale;
    x = cx + (x - cx) * r;
    y = cy + (y - cy) * r;
    scale = next;
    move();
  }
  function focus(rect) {
    fit();
    const [a, t, r, d] = rect;
    scale = Math.max(
      1,
      Math.min(
        10,
        ((stage.clientWidth - 32) * 100) / (plate.clientWidth * (r - a)),
        ((stage.clientHeight - 32) * 100) / (plate.clientHeight * (d - t))
      )
    );
    x = ((100 - a - r) * plate.clientWidth * scale) / 200;
    y = ((100 - t - d) * plate.clientHeight * scale) / 200;
    move();
  }
  function box([a, t, r, d]) {
    return 'left:' + a + '%;top:' + t + '%;width:' + (r - a) + '%;height:' + (d - t) + '%';
  }
  function render() {
    const data = b.plate;
    plate.classList.toggle('adjust', !!edit);
    if (edit) {
      marks.innerHTML = '<i class="selection" hidden></i>';
      controls.innerHTML =
        '<label>拖框定位 <select aria-label="要校正的面板">' +
        data.editable
          .map((l) => '<option ' + (edit.label === l ? 'selected' : '') + '>' + esc(l) + '</option>')
          .join('') +
        '</select></label>' +
        btn('saveBox', '保存到本机', 'active') +
        (data.manual.has(edit.label) ? btn('resetBox', '撤销手工框') : '') +
        btn('cancelBox', '取消');
      return;
    }
    const marked = (l) => (selected ? selected === l : b.letters.includes(l));
    marks.innerHTML = b.panels
      .map(
        ([l, rect]) =>
          '<button type="button" data-a="panel:' +
          l +
          '" aria-label="定位 Panel ' +
          l +
          '" class="spot' +
          (marked(l) ? ' marked' : '') +
          '" style="' +
          box(rect) +
          '"></button>'
      )
      .join('');
    controls.innerHTML =
      btn('whole', '整图', selected === '*' ? 'active' : '') +
      b.panels.map(([l]) => btn('panel:' + l, esc(l), marked(l) ? 'active' : '', 'Panel ' + l)).join('') +
      (data?.editable?.length ? btn('adjust', '校正面板') : '') +
      (data
        ? '<small>' +
          (!b.panels.length ? '未取得可靠的面板框' : data.manual?.size ? '含手工框' : '自动定位 · 请核对') +
          '</small>'
        : '');
  }
  async function load() {
    const blob = await readIllustration(b, host, check);
    check();
    url = URL.createObjectURL(blob);
    img.src = url;
    await img.decode();
    check();
    if (b.plate?.pdfPage) {
      const hint=document.createElement('span');
      hint.textContent='PDF 第 '+b.plate.pdfPage+' 页 · '+(b.plate.userSelected?'手选页':'自动选页，请核对');
      $('header div').append(hint);
    }
    message('');
    size(true);
    render();
    fit();
  }
  function adjust(label) {
    if (!b.plate?.editable.includes(label)) return;
    edit = { label };
    message('');
    fit();
    render();
  }
  async function save(reset) {
    const draft = edit;
    if (!draft || draft.saving) return;
    if (!reset && !draft.rect) throw Error('请在原图拖出所选面板的范围。');
    draft.saving = true;
    try {
      const fresh = await host.readPlate(b.src.id);
      check();
      if (fresh?.scope !== b.plate.scope) throw Error('图像已变化，请重新核对。');
      const panels = await b.plate.save(draft.label, reset ? null : draft.rect, () => {
        check();
        if (edit !== draft) throw Error('已取消校正。');
      });
      if (edit !== draft || !dialog.open) return;
      b.panels = panels;
      b.letters = panels.map(([l]) => l).filter((l) => list(b.plate.letters).includes(l));
      edit = null;
      selected = reset ? '' : draft.label;
      message('');
      fit();
      render();
    } finally {
      draft.saving = false;
    }
  }
  async function act(raw) {
    const [key, label] = raw.split(':');
    if (key === 'close') return dialog.close();
    check();
    if (key === 'locate') return host.locate(b.src.id);
    if (key === 'in' || key === 'out') return zoom(key === 'in' ? 1.25 : 0.8);
    if (key === 'fit') return fit();
    if (key === 'adjust') {
      const labels = b.plate.editable;
      return adjust(labels.includes(selected) ? selected : labels[0]);
    }
    if (key === 'saveBox' || key === 'resetBox') return save(key === 'resetBox');
    if (key === 'cancelBox') {
      edit = null;
      message('');
      fit();
      render();
      return;
    }
    if (key === 'panel' || key === 'whole') {
      const match = b.panels.find(([l]) => l === label);
      selected = match ? label : '*';
      message(match && !b.letters.includes(label) ? '此处仅定位面板，所选证据的范围和判断保持不变。' : '');
      render();
      if (match) focus(match[1]);
      else fit();
      controls.querySelector('.active')?.focus({ preventScroll: true });
    }
  }
  root.addEventListener('click', (e) => {
    e.stopPropagation();
    const action = e.target.closest('[data-a]');
    if (moved && stage.contains(e.target) && e.detail) return;
    if (action) void act(action.dataset.a).catch(report);
  });
  root.addEventListener('change', (e) => {
    if (edit && e.target.matches('select')) adjust(e.target.value);
  });
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (drag) return;
      const box = stage.getBoundingClientRect();
      zoom(
        Math.exp(-Math.max(-140, Math.min(140, e.deltaY)) * 0.002),
        e.clientX - box.left - box.width / 2,
        e.clientY - box.top - box.height / 2
      );
    },
    { passive: false }
  );
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || drag || (edit && !plate.contains(e.target))) return;
    moved = false;
    drag = { id: e.pointerId, cx: e.clientX, cy: e.clientY, x, y };
    if (edit) {
      delete edit.rect;
      $('.selection').hidden = true;
    }
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.cx,
      dy = e.clientY - drag.cy;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    moved = true;
    stage.setPointerCapture(e.pointerId);
    if (!edit) {
      x = drag.x + dx;
      y = drag.y + dy;
      move();
      return;
    }
    const r = plate.getBoundingClientRect(),
      pct = (v) => Math.max(0, Math.min(100, v * 100));
    const a = pct((drag.cx - r.left) / r.width),
      t = pct((drag.cy - r.top) / r.height);
    const c = pct((e.clientX - r.left) / r.width),
      d = pct((e.clientY - r.top) / r.height);
    const rect = [Math.min(a, c), Math.min(t, d), Math.max(a, c), Math.max(t, d)];
    $('.selection').hidden = false;
    $('.selection').style.cssText = box(rect);
    edit.rect = Math.abs(c - a) * r.width >= 600 && Math.abs(d - t) * r.height >= 600 ? rect : null;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    dialog.addEventListener(type, () => {
      drag = null;
    });
  dialog.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      dialog.close();
    }
    if (e.target !== container || root.activeElement?.matches('select') || frame.hidden) return;
    if (e.key === '0') fit();
    if (e.key === '+' || e.key === '=') zoom(1.25);
    if (e.key === '-') zoom(0.8);
  });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
    e.stopPropagation();
  });
  const observer = new ResizeObserver(fit);
  dialog.addEventListener(
    'close',
    () => {
      observer.disconnect();
      if (url) URL.revokeObjectURL(url);
      dialog.remove();
      if (previous?.isConnected && document.activeElement === document.body)
        previous.focus({ preventScroll: true });
    },
    { once: true }
  );
  size(false);
  document.body.append(dialog);
  dialog.showModal();
  if (b.art || b.imageCandidate) {
    message('正在核对原图…');
    observer.observe(stage);
    void load().catch(report);
  }
  return dialog;
}
