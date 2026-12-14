'use strict';
document.getElementById('phase').textContent = location.hash === '#focus-done' ? '本轮专注完成' : '休息结束';
document.querySelector('button').onclick = () => window.close();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.brevessReadingFocusV1) return;
  const s = changes.brevessReadingFocusV1.newValue?.active;
  if (s?.mode !== 'pomodoro' || '#' + s.phase !== location.hash) window.close();
});
