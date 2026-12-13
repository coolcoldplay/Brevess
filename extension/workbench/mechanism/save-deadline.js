(function (root, factory) {
  const run = factory();
  if (typeof module === 'object' && module.exports) module.exports = run;
  root.BrevessMechanismSaveDeadline = run;
})(globalThis, function () {
  'use strict';
  // A timeout does not cancel a write: its outcome is unknown until a receipt or re-read.
  return function withSaveDeadline(write, milliseconds = 20000) {
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error('保存尚未确认。仍在等待回执，收到后会自动恢复编辑。可先导出当前图。');
        error.code = 'MECHANISM_SAVE_OUTCOME_UNKNOWN';
        reject(error);
      }, milliseconds);
    });
    return Promise.race([Promise.resolve().then(write), deadline])
      .finally(() => clearTimeout(timer));
  };
});
