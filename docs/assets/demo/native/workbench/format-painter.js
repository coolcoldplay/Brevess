(function (root, factory) {
  'use strict';
  const common = typeof module === 'object' && module.exports;
  const api = factory(common ? require('./model.js') : root.Workbench);
  if (common) module.exports = api;
  else root.BrevessPainter = api;
})(globalThis, M => {
  'use strict';
  const translate = text => globalThis.SciLLM?.translateInterfaceText?.(text)||text;
  const validColor = color => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
  function ink(color) {
    if (!validColor(color)) return '#000000';
    const [r,g,b] = color.slice(1).match(/../g).map(x => {
      const v = parseInt(x,16)/255;
      return v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4;
    });
    return .2126*r + .7152*g + .0722*b > .179 ? '#000000' : '#ffffff';
  }
  function sample(row, panel) {
    const {w,h} = panel ? M.rect(row) : {w:row.width,h:row.height};
    const color = validColor(row.color) ? row.color : panel ? M.panelStatus(row).color : null;
    return Object.freeze({color,w,h});
  }
  function apply(rows, ids, style, panel) {
    const {color,w,h} = style;
    if ((color !== null && !validColor(color)) || ![w,h].every(n => Number.isFinite(n) && n>0))
      throw Error('无法读取样式');
    for (const row of rows) {
      if (!ids.has(row.id) || row.locked) continue;
      if (color) row.color=color;
      else delete row.color;
      if (panel) Object.assign(row,{w,h});
      else if (row.width !== w || row.height !== h)
        Object.assign(row,{width:w,height:h,sizeMode:'manual'});
    }
  }

  const button = '<button type="button" class="format-painter" data-action-icon="none" aria-label="格式刷" title="格式刷 · 复制颜色、宽度和高度" aria-pressed="false"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><rect x="3" y="3" width="15" height="7" rx="1.5"/><path d="M18 6.5h3v6L12 15v2"/><rect x="10.5" y="16" width="3" height="6" rx="1"/></svg></button>';
  function install({stage,rail,panel,scope,rows,selected,write,notify}) {
    let active=null, drag=null, queue=Promise.resolve();
    const selector=panel?'g.panel[data-object]':'g.node[data-node]';
    const getId=el=>panel?el?.dataset.object:el?.dataset.node;
    const hint=document.createElement('div'), box=document.createElement('div');
    hint.className='painter-hint';
    hint.setAttribute('role','status');
    hint.hidden=box.hidden=true;
    box.className='painter-box';
    stage.parentElement.append(hint);
    document.body.append(box);
    function cancelDrag() {
      if (drag && stage.hasPointerCapture(drag.pointerId)) stage.releasePointerCapture(drag.pointerId);
      drag=null; box.hidden=true;
    }
    function stop() {
      if (!active) return;
      cancelDrag();
      active=null;
      sync();
    }
    function sync() {
      const control=rail.querySelector('.format-painter');
      if (active && (!control || active.key!==scope() || (active.id && !rows().some(x=>x.id===active.id)))) return stop();
      stage.classList.toggle('is-painting',!!active);
      hint.hidden=!active;
      if (!control) return;
      for (const other of rail.querySelectorAll('button:not(.format-painter)')) {
        if (active && other.classList.contains('active')) {
          other.dataset.painterPaused='true';
          other.classList.remove('active');
          other.setAttribute('aria-pressed','false');
        } else if (!active && other.dataset.painterPaused) {
          delete other.dataset.painterPaused;
          other.classList.add('active');
          other.setAttribute('aria-pressed','true');
        }
      }
      control.classList.toggle('active',!!active);
      control.setAttribute('aria-pressed',String(!!active));
      if (active) {
        const {style}=active;
        hint.style.setProperty('--sample',style?.color||'var(--bv-surface,#fff)');
        hint.textContent=style ? Math.round(style.w)+' × '+Math.round(style.h)+' · '+translate('点选或框选目标 · Esc 退出')
          : translate(active.batch.length ? '点选样式来源，应用到已选对象 · Esc 退出' : '点选样式来源 · Esc 退出');
      }
      for (const el of stage.querySelectorAll(selector)) el.classList.toggle('paint-source',!!active && getId(el)===active.id);
    }
    function paint(ids) {
      const job=active, targets=new Set(ids);
      targets.delete(job.id);
      if (!targets.size) return;
      const locked=rows().filter(x=>x.locked && targets.has(x.id));
      if (locked.length) {
        locked.forEach(x=>targets.delete(x.id));
        notify('已跳过锁定对象');
      }
      if (!targets.size) return;
      // Serialize quick successive strokes against the acknowledged document.
      queue=queue.then(async()=>{
        if (job.key !== scope()) return;
        await write(items=>apply(items,targets,job.style,panel));
      }).catch(err=>{stop(); notify(err.message || '未能应用样式');});
    }
    function pick(id) {
      if (!active || !id) return;
      if (active.style) return paint([id]);
      const row=rows().find(x=>x.id===id);
      if (!row) return;
      active.id=id;
      active.style=sample(row,panel);
      sync();
      if (active.batch.length) paint(active.batch);
    }
    rail.addEventListener('click',e=>{
      if (!e.target.closest('.format-painter')) { stop(); return; }
      e.preventDefault();e.stopImmediatePropagation();
      if (active) return stop();
      const key=scope();
      if (!key) return notify('请先完成当前操作');
      const ids=selected();
      active={key,batch:ids.length>1?[...ids]:[]};
      if (ids.length===1) pick(ids[0]);
      sync();
    },true);
    function absorb(e){ e.preventDefault();e.stopImmediatePropagation(); }
    stage.addEventListener('pointerdown',e=>{
      if (!active || e.button!==0 || !e.isPrimary) return;
      if (active.key!==scope()) return stop();
      absorb(e);
      const id=getId(e.target.closest(selector)) || (panel && e.target.closest('[data-resize]')?.dataset.resize);
      drag={id,x:e.clientX,y:e.clientY,pointerId:e.pointerId};
      stage.setPointerCapture(e.pointerId);
    },true);
    function rectangle(e) {
      const left=Math.min(drag.x,e.clientX),top=Math.min(drag.y,e.clientY);
      const width=Math.abs(drag.x-e.clientX),height=Math.abs(drag.y-e.clientY);
      return {left,top,width,height};
    }
    stage.addEventListener('pointermove',e=>{
      if (e.pointerId!==drag?.pointerId) return;
      absorb(e);
      const {left,top,width,height}=rectangle(e);
      if (!active.style || Math.max(width,height)<4) return;
      box.hidden=false;
      Object.assign(box.style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'});
    },true);
    stage.addEventListener('pointerup',e=>{
      if (e.pointerId!==drag?.pointerId) return;
      absorb(e);
      const {id}=drag, {left,top,width,height}=rectangle(e);
      cancelDrag();
      if (!active || active.key!==scope()) return stop();
      if (Math.max(width,height)<4) return pick(id);
      if (!active.style) return;
      // Screen rectangles include every ancestor translation, zoom and scroll.
      const ids=[];
      for (const el of stage.querySelectorAll(selector)) {
        const b=(el.querySelector('.object-box')||el).getBoundingClientRect();
        if (b.right>left && b.bottom>top && b.left<left+width && b.top<top+height) ids.push(getId(el));
      }
      paint(ids);
    },true);
    for (const type of ['pointercancel','lostpointercapture']) stage.addEventListener(type,e=>{
      if (drag?.pointerId===e.pointerId) cancelDrag();
    });
    for (const type of ['click','dblclick','dragstart']) stage.addEventListener(type,e=>{if(active)absorb(e);},true);
    window.addEventListener('blur',cancelDrag);
    window.addEventListener('keydown',e=>{
      if (!active) return;
      if (e.key==='Escape') { absorb(e);stop(); }
      else if (!['Shift','Meta','Control','Alt',' '].includes(e.key)) stop();
    },true);
    document.addEventListener('pointerdown',e=>{
      if (active && !stage.contains(e.target) && !rail.contains(e.target) && !e.target.closest('#viewport-controls')) stop();
    },true);
    return {sync,stop};
  }
  return {install,button,sample,apply,ink,validColor};
});
