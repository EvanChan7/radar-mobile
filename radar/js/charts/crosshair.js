/* ============================================================
   charts/crosshair.js · 十字光标控制器（适配移动端触控 + 鼠标）
   · 指针事件里只做：算槽位 → 二分找点 → 失效交互层
   · 支持触屏按下即显、滑动跟随、松开收起
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, D = R.Draw;
  var linked = [];

  function series() {
    var c = S.seriesCache[S.selectedCode];
    return c && c.intraday;
  }

  function set(idx) {
    if (S.hoverIndex === idx) return;
    S.hoverIndex = idx;
    for (var i = 0; i < linked.length; i++) linked[i].invalidateOver();
    if (R.RadarPanel) R.RadarPanel.updateHud();
  }

  function indexAt(ch, clientX) {
    var list = series();
    if (!list || !list.length) return -1;
    var rect = ch.measure();
    if (!rect.width) return -1;
    var slot = Math.round(((clientX - rect.left - D.PAD_X) / (rect.width - 2 * D.PAD_X)) * 240);
    slot = Math.max(0, Math.min(240, slot));
    return R.nearestBySlot(list, slot);
  }

  function link(ch) {
    linked.push(ch);
    var cv = ch.over;
    cv.addEventListener('pointerenter', function () { ch.rect = null; });
    cv.addEventListener('pointerdown', function (e) {
      ch.rect = null;
      var i = indexAt(ch, e.clientX);
      if (i >= 0) set(i);
    });
    cv.addEventListener('pointermove', function (e) {
      var i = indexAt(ch, e.clientX);
      if (i >= 0) set(i);
    });
    cv.addEventListener('pointerup', function () { set(null); });
    cv.addEventListener('pointerleave', function () { set(null); });
    cv.addEventListener('pointercancel', function () { set(null); });
  }

  function activeIndex() {
    var list = series();
    if (S.hoverIndex !== null && list && S.hoverIndex < list.length) return S.hoverIndex;
    return null;
  }

  R.Hover = { link: link, set: set, clear: function () { set(null); }, activeIndex: activeIndex };
})(window.Radar);
