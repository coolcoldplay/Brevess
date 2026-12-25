// Chromium can keep the window-level panel document when the active tab changes.
(async () => {
  if (!chrome.runtime.getContexts || await chrome.tabs.getCurrent()) return;
  const base = chrome.runtime.getURL(''), workbench = base + 'workbench/index.html';
  const agent = base + 'workbench/agent-sidebar.html', reader = base + 'popup.html';
  const here = location.href, isAgent = here.split('?')[0] === agent;
  const owners = await chrome.runtime.getContexts({contextTypes:['SIDE_PANEL'], documentUrls:[here]});
  if (!owners.length) return;
  const windowId = (await chrome.windows.getCurrent()).id;
  let serial = 0;
  async function sync() {
    const check = ++serial;
    // Chromium keeps a hidden reader alive underneath a tab-specific panel.
    // Only the displayed document may follow a tab into another surface.
    if (document.hidden) return;
    const [tab] = await chrome.tabs.query({active:true,windowId});
    if (!tab) return;
    const frames = tab.url ? [] : await chrome.runtime.getContexts({contextTypes:['TAB'],tabIds:[tab.id]});
    const url = tab.url || frames.find(f => f.frameId === 0)?.documentUrl || '';
    if (document.hidden || check !== serial || location.href !== here) return;
    if (url.split(/[?#]/)[0] === workbench) {
      const target = agent + '?windowId=' + windowId + '&tabId=' + tab.id;
      if (target === here) return;
      // Give the browser-owned panel the first opportunity to appear. A second
      // document at this URL cannot be uniquely verified by the Agent broker.
      await new Promise(resolve => setTimeout(resolve, 180));
      if (document.hidden || check !== serial || location.href !== here) return;
      const existing = await chrome.runtime.getContexts({contextTypes:['SIDE_PANEL'], documentUrls:[target]});
      if (!existing.length && !document.hidden && check === serial && location.href === here) location.replace(target);
    } else if (isAgent) location.replace(reader);
  }
  const refresh = () => void sync().catch(() => {});
  chrome.tabs.onActivated.addListener(info => {if (info.windowId === windowId) refresh();});
  chrome.tabs.onUpdated.addListener((id, change, tab) => {
    if (tab.windowId === windowId && tab.active && (change.url || change.status === 'complete')) refresh();
  });
  document.addEventListener('visibilitychange', refresh);
  refresh();
})().catch(() => {});
