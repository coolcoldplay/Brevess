(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;Object.assign(root.Workbench ||= {},api);})(globalThis,()=>{
  'use strict';
  const glyphs = Object.freeze({
    'align-left': '<path d="M4 3V21"/><rect x="8" y="5" width="12" height="4"/><rect x="8" y="15" width="8" height="4"/>',
    'align-center-x': '<path d="M12 2V22"/><rect x="4" y="5" width="16" height="4"/><rect x="7" y="15" width="10" height="4"/>',
    'align-right': '<path d="M20 3V21"/><rect x="4" y="5" width="12" height="4"/><rect x="8" y="15" width="8" height="4"/>',
    'align-top': '<path d="M3 4H21"/><rect x="5" y="8" width="4" height="12"/><rect x="15" y="8" width="4" height="8"/>',
    'align-center-y': '<path d="M2 12H22"/><rect x="5" y="4" width="4" height="16"/><rect x="15" y="7" width="4" height="10"/>',
    'align-bottom': '<path d="M3 20H21"/><rect x="5" y="4" width="4" height="12"/><rect x="15" y="8" width="4" height="8"/>',
    'distribute-horizontal': '<path d="M2 4V20M22 4V20"/><rect x="5" y="7" width="2" height="10"/><rect x="11" y="7" width="2" height="10"/><rect x="17" y="7" width="2" height="10"/>',
    'distribute-vertical': '<path d="M4 2H20M4 22H20"/><rect x="7" y="5" width="10" height="2"/><rect x="7" y="11" width="10" height="2"/><rect x="7" y="17" width="10" height="2"/>',
    'distribute-horizontal-centers': '<path d="M4 3V21M12 3V21M20 3V21"/><rect x="2" y="8" width="4" height="8"/><rect x="9" y="6" width="6" height="12"/><rect x="18" y="8" width="4" height="8"/>',
    'distribute-vertical-centers': '<path d="M3 4H21M3 12H21M3 20H21"/><rect x="8" y="2" width="8" height="4"/><rect x="6" y="9" width="12" height="6"/><rect x="8" y="18" width="8" height="4"/>',
    group: '<rect x="3" y="3" width="18" height="18"/><rect x="6" y="6" width="5" height="5"/><rect x="13" y="13" width="5" height="5"/>',
    ungroup: '<rect x="3" y="3" width="18" height="18" stroke-dasharray="2 3"/><rect x="5" y="5" width="5" height="5"/><rect x="14" y="14" width="5" height="5"/>',
    copy: '<path d="M8 4H20V16"/><rect x="4" y="8" width="12" height="12"/>',
    duplicate: '<path d="M8 3H20V15"/><rect x="4" y="7" width="12" height="14"/><path d="M7 14H13M10 11V17"/>',
    'delete-selection': '<path d="M3 7H21M9 7V3H15V7M9 11V17M15 11V17"/><path d="M5 7V21H19V7"/>',
  });
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

  // Extra attributes are controlled markup from the application, never user content.
  function iconButton(action,label,extra='') {
    if (!Object.prototype.hasOwnProperty.call(glyphs,action)) throw new RangeError('Unsupported workbench icon action');
    const name = escape(label);
    return `<button type="button" class="icon-button" data-action="${escape(action)}" title="${name}" aria-label="${name}"${extra ? ' '+extra : ''}><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true" focusable="false">${glyphs[action]}</svg></button>`;
  }
  const icons = {
    panelRight: 'M5 3.5h14A2.5 2.5 0 0 1 21.5 6v12a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 18V6A2.5 2.5 0 0 1 5 3.5ZM15.5 4v16',
    layout: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 10h18M10 10v11',
    figureChat: 'M12 4H6a3 3 0 0 0-3 3v13l5-3h9a3 3 0 0 0 3-3v-3M17 2l1.5 3.5L22 7l-3.5 1.5L17 12l-1.5-3.5L12 7l3.5-1.5ZM7 10h3m-3 3h7',
    help: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM9.1 9a3 3 0 0 1 5.9.4c0 2.4-3 2.5-3 4.5M12 17h.01',
    present: 'M2 4h20M4 4v12h16V4M12 16v5m-4 0h8M10 7l5 3-5 3Z',
    download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    pointer: 'M5 19V5h14M5 5l13 13',
    multi: 'M4 8V4h4m3 0h2m3 0h4v4m0 3v2m0 3v4h-4m-3 0h-2m-3 0H4v-4m0-3v-2',
    move: 'M12 2v20M2 12h20m-13-7 3-3 3 3m-6 14 3 3 3-3M5 9l-3 3 3 3m14-6 3 3-3 3',
    node: 'M4 4h16v16H4zM8 12h8m-4-4v8',
    connect: 'M4 15h4v4H4zM16 4h4v4h-4zM8 17h4V6h4',
    arrange: 'M8 3h8v5H8zM2 16h7v5H2zM15 16h7v5h-7zM12 8v4M5.5 16v-4h13v4',
    route: 'M5 16a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5ZM7.5 18.5H10a2 2 0 0 0 2-2v-9a2 2 0 0 1 2-2h7m-4-4 4 4-4 4',
    minus: 'M5 12h14',
    plus: 'M5 12h14m-7-7v14',
    fit: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6'
  };
  function canvasGlyph(name){
    return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
  }
  function syncCanvasAgent(button, status) {
    if (!button) return;
    const label = button.getAttribute('aria-label') || 'Agent 辅助';
    const detail = status.textContent.trim();
    button.title = detail && detail !== label ? label + ' · ' + detail : label;
    if (detail && detail !== label) button.setAttribute('aria-description', detail);
    else button.removeAttribute('aria-description');
  }
  function download(name, text, type) {
    const url = URL.createObjectURL(text instanceof Blob ? text : new Blob([text], { type })),
      link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async function saveCanvasImage({svg,width,height},name,format) {
    const file = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (format === 'svg') return download(name + '.svg', file);
      // Limit memory on very large graphs, preserving the whole viewBox.
      const scale = Math.min(2, 8192 / Math.max(width, height), Math.sqrt(24000000 / (width * height)));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!png) throw Error();
      download(name + '.png', png);
    } catch {
      throw Error('图片生成失败，请重试或换一种图片格式。');
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return {iconButton,canvasGlyph,syncCanvasAgent,saveCanvasImage,downloadCanvasFile:download};
});
