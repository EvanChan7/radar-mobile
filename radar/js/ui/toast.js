/* ============================================================
   ui/toast.js · 底部轻提示（纯文字胶囊，无图标无表情）
   ============================================================ */
(function (R) {
  'use strict';
  var timer = null;
  R.Toast = {
    /* ms 可选：默认 2.2s，重要提示（比如「这个浏览器存不住数据」）可以传长一点 */
    show: function (msg, ms) {
      var el = R.$('toast');
      if (!el) return;
      el.textContent = msg;
      el.classList.add('show');
      clearTimeout(timer);
      timer = setTimeout(function () { el.classList.remove('show'); }, ms || 2200);
    }
  };
})(window.Radar);
