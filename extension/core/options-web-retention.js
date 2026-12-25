(function webRetentionOptions() {
  'use strict';
  const byId = suffix => document.getElementById('webRetention' + suffix);
  const api = globalThis.SciLLM;
  const text = (key, ...values) => api.translateInterfaceText(key).replace(/\{(\d+)\}/g, (match, i) => values[i] ?? match);
  const categories = { temporary: '临时网页', legacy: '历史记录', saved: '已主动保存' };
  const pageSize = 20;
  const days = byId('Days'), save = byId('Save'), dialog = byId('Dialog'), confirmation = byId('Confirm');
  let savedDays, periodPending = false, dirty = false;
  let records = [], warnings = [], page = 0, request = 0, loading = false;
  let review = [], reviewPage = 0, deleting = false, result = null;
  const chosen = new Set();
  const canSelect = item => !item.open && item.disabled !== true;

  async function send(type, args = {}) {
    const reply = await chrome.runtime.sendMessage({ type, ...args });
    if (!reply?.success || !reply.data) throw new Error(type);
    return reply.data;
  }

  function showStatus(suffix, message = '', error = false) {
    const node = byId(suffix);
    node.textContent = message;
    node.classList.toggle('is-error', error);
  }

  function validDays(value) {
    return Number.isInteger(value) && value >= 1 && value <= 365;
  }

  function acceptDays(value) {
    if (!validDays(value)) throw new Error('Invalid retention period');
    savedDays = value;
    if (!dirty) days.value = String(value);
    days.disabled = periodPending;
    save.disabled = periodPending || !dirty;
  }

  async function updatePeriod(write) {
    if (periodPending || (write && !dirty)) return;
    if (write && !validDays(days.valueAsNumber)) {
      days.setAttribute('aria-invalid', 'true');
      showStatus('Status', '请输入 1 至 365 之间的整数。', true);
      days.focus();
      return;
    }
    periodPending = true;
    save.disabled = days.disabled = byId('Manage').disabled = true;
    showStatus('Status');
    try {
      const data = await (write ? send('WEB_RETENTION_SET', { days: days.valueAsNumber }) : send('WEB_RETENTION_GET'));
      if (write && data.days !== days.valueAsNumber) throw new Error('Unexpected retention period');
      acceptDays(data.days);
      if (write) {
        dirty = false;
        showStatus('Status', '已保存保留期限。');
      }
    } catch {
      showStatus('Status', write ? '保留期限未能保存，请重试。' : '无法读取保留期限，请重新打开数据与备份。', true);
    } finally {
      periodPending = false;
      days.disabled = savedDays === undefined;
      save.disabled = !dirty;
      byId('Manage').disabled = false;
    }
  }

  function bytes(value) {
    if (!Number.isFinite(value) || value < 0) return text('大小未知');
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
    return Number(value.toFixed(unit ? 1 : 0)) + ' ' + units[unit];
  }

  function label(item) {
    let host = '', path = '';
    try {
      const url = new URL(item.canonicalUrl);
      host = url.hostname;
      path = host + url.pathname;
    } catch { /* No URL is needed to manage an older record. */ }
    const raw = String(item.title || '').trim();
    const title = (raw === item.canonicalUrl ? path : raw) || path || text('未命名网页');
    return { title, host: title === path ? '' : host, path };
  }

  function element(tag, value, className = '') {
    const node = document.createElement(tag);
    node.className = className;
    if (value) node.textContent = value;
    return node;
  }

  function row(item, index, formatter) {
    const li = element('li');
    const selectable = index !== undefined;
    const body = element(selectable ? 'label' : 'div', '', 'retention-row');
    const { title, host, path } = label(item);
    const heading = element('span', '', 'retention-name');
    if (selectable) {
      const box = element('input');
      box.type = 'checkbox';
      box.checked = chosen.has(item);
      box.disabled = !canSelect(item);
      box.dataset.index = String(index);
      box.setAttribute('aria-label', title);
      box.setAttribute('aria-describedby', 'webRetentionKinds' + index + ' webRetentionMeta' + index);
      body.append(box);
    }
    const name = element('bdi', title);
    name.title = path && path !== title ? title + '\n' + path : title;
    heading.append(name);
    if (host) heading.append(element('bdi', host, 'retention-domain'));
    const description = element('span', '', 'retention-description');
    description.append(heading);
    const tags = element('span', '', 'retention-details');
    tags.append(element('span', text(categories[item.category]), 'retention-category'));
    const kinds = item.types.filter(type => type !== '网页' && !(type === '已保存' && item.category === 'saved'));
    if (kinds.length) tags.append(element('span', kinds.map(kind => text(kind)).join(' · ')));
    if (item.open) tags.append(element('span', text('使用中，请关闭相关标签后刷新'), 'retention-in-use'));
    description.append(tags);
    const used = item.lastUsedAt;
    const time = Number.isFinite(used) && used > 0 && used <= 8640000000000000
      ? text('最后使用') + ' ' + formatter.format(used) : text('最后使用时间未知');
    const detail = element('span', '', 'retention-meta');
    detail.append(element('strong', bytes(item.bytes)), element('span', time));
    if (selectable) {
      tags.id = 'webRetentionKinds' + index;
      detail.id = 'webRetentionMeta' + index;
    }
    body.append(description, detail);
    li.append(body);
    return li;
  }

  function totalBytes(items) {
    let total = 0;
    for (const item of items) {
      if (!Number.isFinite(item.bytes) || item.bytes < 0) return text('大小未知');
      total += item.bytes;
    }
    return bytes(total);
  }

  function renderSelection() {
    const onPage = records.slice(page * pageSize, (page + 1) * pageSize).filter(item => chosen.has(item)).length;
    const message = text(chosen.size > onPage ? '跨页共选 {0} 个网页 · {1}' : '已选 {0} 个网页 · {1}', chosen.size, totalBytes(chosen));
    byId('Selected').textContent = message;
    byId('ConfirmSummary').textContent = message;
    byId('SelectAll').disabled = loading || deleting || !records.some(item => canSelect(item) && !chosen.has(item));
    byId('Review').disabled = byId('Clear').disabled = !chosen.size || loading || deleting;
  }

  function chooseAcrossPages(selectAll) {
    if (!dialog.open || loading || deleting || confirmation.open) return;
    const source = byId(selectAll ? 'SelectAll' : 'Clear');
    const focused = document.activeElement === source;
    chosen.clear();
    if (selectAll) for (const item of records) if (canSelect(item)) chosen.add(item);
    for (const box of byId('List').querySelectorAll('input[data-index]')) {
      box.checked = chosen.has(records[Number(box.dataset.index)]);
    }
    renderSelection();
    if (focused && source.disabled) byId(selectAll ? 'Clear' : 'SelectAll').focus({ preventScroll: true });
  }

  function renderPage(prefix, items, position) {
    const formatter = new Intl.DateTimeFormat(api.getInterfaceLanguage(), { dateStyle: 'medium', timeStyle: 'short' });
    const first = position * pageSize;
    const pages = Math.ceil(items.length / pageSize);
    const nodes = items.slice(first, first + pageSize).map((item, i) => row(item, prefix ? undefined : first + i, formatter));
    byId(prefix + 'List').replaceChildren(...nodes);
    byId(prefix + 'Pagination').hidden = pages <= 1;
    byId(prefix + 'Page').textContent = pages > 1 ? text('第 {0} / {1} 页', position + 1, pages) : '';
    byId(prefix + 'Previous').disabled = !position;
    byId(prefix + 'Next').disabled = position + 1 >= pages;
  }

  function render() {
    renderPage('', records, page);
    byId('Refresh').disabled = loading || deleting;
    byId('Summary').textContent = loading || byId('ListStatus').classList.contains('is-error')
      ? '' : text('共 {0} 个网页 · {1}', records.length, totalBytes(records));
    const messages = warnings.map(message => element('li', text(message)));
    if (result) {
      let status = text('已清理 {0} 个网页，保留 {1} 个。', result.deleted, result.skipped.length);
      if (result.unknown) status += ' ' + text('另有 {0} 个未确认清理，请刷新核对。', result.unknown);
      showStatus('Result', status, !!result.unknown || !result.deleted || result.warnings.length > 0);
      for (const skip of [...result.skipped,...result.warnings]) {
        const line = element('li');
        line.append(element('bdi', skip.title), ' · ', text(skip.message));
        messages.push(line);
      }
    } else showStatus('Result');
    byId('Warnings').replaceChildren(...messages);
    if (review.length) renderPage('Confirm', review, reviewPage);
    renderSelection();
  }

  function validItem(item) {
    return item && typeof item.workspaceId === 'string' && item.workspaceId &&
      typeof item.revision === 'string' && item.revision && Object.hasOwn(categories, item.category) &&
      typeof item.open === 'boolean' && Array.isArray(item.types) && item.types.every(value => typeof value === 'string');
  }

  // A backend recommendation alone must never preselect research records.
  function defaultChoice(item) {
    return item.selected === true && canSelect(item) && item.category !== 'saved' &&
      item.types.length > 0 && item.types.every(type => type === '网页' || type === '翻译');
  }

  async function loadList(keepResult = false) {
    const current = ++request;
    if (!keepResult) result = null;
    records = []; warnings = []; page = 0; chosen.clear();
    loading = true;
    byId('Scroll').scrollTop = 0;
    showStatus('ListStatus', '正在读取网页记录…');
    render();
    try {
      const data = await send('WEB_RETENTION_LIST');
      if (current !== request || !dialog.open) return;
      if (!Array.isArray(data.items) || !data.items.every(validItem) ||
          new Set(data.items.map(item => item.workspaceId)).size !== data.items.length) throw new Error('Invalid page list');
      acceptDays(data.days);
      records = data.items;
      warnings = Array.isArray(data.warnings) ? data.warnings.filter(value => typeof value === 'string') : [];
      if (!keepResult) for (const item of records) if (defaultChoice(item)) chosen.add(item);
      showStatus('ListStatus', records.length ? '' : '没有可清理的网页。');
    } catch {
      if (current === request) showStatus('ListStatus', '无法读取网页记录，请刷新后重试。', true);
    } finally {
      if (current === request) {
        loading = false;
        render();
      }
    }
  }

  async function deleteConfirmed() {
    if (deleting || !confirmation.open || !review.length) return;
    deleting = true;
    byId('Delete').disabled = byId('Cancel').disabled = true;
    const targets = review.slice();
    result = { deleted: 0, skipped: [], warnings:[], unknown: targets.length };
    try {
      for (let start = 0; start < targets.length; start += 20) {
        showStatus('Progress', text('已处理 {0} / {1}', start, targets.length));
        const batch = targets.slice(start, start + 20);
        const data = await send('WEB_RETENTION_DELETE', {
          confirmed: true, items: batch.map(({ workspaceId, revision }) => ({ workspaceId, revision }))
        });
        if (!Number.isInteger(data.deleted) || data.deleted < 0 || !Array.isArray(data.skipped) ||
            data.deleted + data.skipped.length !== batch.length) break;
        if (new Set(data.skipped.map(skip => skip.workspaceId)).size !== data.skipped.length) break;
        const skipped = data.skipped.map(skip => {
          const item = batch.find(entry => entry.workspaceId === skip.workspaceId);
          if (!item || typeof skip.message !== 'string') throw new Error('Invalid deletion receipt');
          return { title: label(item).title, message: skip.message };
        });
        for (const warning of data.warnings || []) {
          const item = batch.find(entry => entry.workspaceId === warning.workspaceId);
          if (item) result.warnings.push({title:label(item).title,message:warning.message});
        }
        result.deleted += data.deleted;
        result.skipped.push(...skipped);
        result.unknown -= batch.length;
      }
    } catch { /* A missing receipt is ambiguous. Stop here and re-read the list without retrying deletion. */ }
    finally {
      deleting = false;
      confirmation.close();
      review = [];
      byId('ConfirmList').replaceChildren();
      showStatus('Progress');
      byId('Delete').disabled = byId('Cancel').disabled = false;
      await loadList(true);
    }
  }

  days.addEventListener('input', () => {
    dirty = days.valueAsNumber !== savedDays;
    days.removeAttribute('aria-invalid');
    showStatus('Status');
    save.disabled = !dirty;
  });
  byId('Form').addEventListener('submit', event => { event.preventDefault(); void updatePeriod(true); });
  byId('Manage').addEventListener('click', () => { dialog.showModal(); void loadList(); });
  byId('Refresh').addEventListener('click', () => { void loadList(); });
  byId('Close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    request++; records = []; warnings = []; result = null;
    chosen.clear();
    byId('List').replaceChildren();
    byId('Warnings').replaceChildren();
  });
  byId('List').addEventListener('change', event => {
    const box = event.target;
    const item = records[Number(box.dataset.index)];
    if (!item || !canSelect(item) || deleting || loading || confirmation.open) return;
    if (box.checked) chosen.add(item);
    else chosen.delete(item);
    renderSelection();
  });
  byId('SelectAll').addEventListener('click', () => chooseAcrossPages(true));
  byId('Clear').addEventListener('click', () => chooseAcrossPages(false));
  function goTo(prefix, delta) {
    if (prefix) {
      reviewPage += delta;
      renderPage(prefix, review, reviewPage);
    } else {
      page += delta;
      renderPage('', records, page);
      renderSelection();
    }
    const scroll = byId(prefix + 'Scroll');
    scroll.scrollTop = 0;
    scroll.closest('dialog').scrollTop = 0;
    const focus = scroll.querySelector('input:enabled') || scroll;
    if (focus === scroll) scroll.tabIndex = -1;
    focus.focus({ preventScroll: true });
  }
  for (const prefix of ['', 'Confirm']) {
    byId(prefix + 'Previous').addEventListener('click', () => goTo(prefix, -1));
    byId(prefix + 'Next').addEventListener('click', () => goTo(prefix, 1));
  }
  byId('Review').addEventListener('click', () => {
    if (loading || deleting || !chosen.size) return;
    review = records.filter(item => chosen.has(item) && canSelect(item));
    reviewPage = 0;
    renderPage('Confirm', review, reviewPage);
    confirmation.showModal();
    byId('ConfirmScroll').scrollTop = 0;
  });
  confirmation.addEventListener('cancel', event => { if (deleting) event.preventDefault(); });
  confirmation.addEventListener('close', () => {
    if (!confirmation.open) { review = []; byId('ConfirmList').replaceChildren(); }
  });
  byId('Cancel').addEventListener('click', () => confirmation.close());
  byId('Delete').addEventListener('click', deleteConfirmed);
  api.onInterfaceLanguageChange(() => { if (dialog.open) render(); });
  window.addEventListener('brevess-settings-pagechange', event => {
    if (event.detail?.page === 'data' && !dirty) void updatePeriod(false);
  });
  if (document.body.dataset.activeSettingsPage === 'data') void updatePeriod(false);
})();
