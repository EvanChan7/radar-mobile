/* ============================================================
   core/namespace.js · 全局命名空间与 DOM 微工具
   所有模块都挂在 window.Radar 上，按 02_radar.html 里的顺序加载。
   这里不用 ES Module，是为了双击本地打开（file://）也能正常运行。
   ============================================================ */
(function (global) {
  'use strict';
  var R = global.Radar = global.Radar || {};

  R.$ = function (id) { return document.getElementById(id); };

  /* 写 DOM 前先比对：内容没变就不碰 DOM，避免无谓的样式重算 */
  R.setText = function (el, text) {
    if (!el) return;
    text = String(text);
    if (el.__t !== text) { el.__t = text; el.textContent = text; }
  };
  R.setClass = function (el, cls) {
    if (!el) return;
    if (el.__c !== cls) { el.__c = cls; el.className = cls; }
  };
  R.setShow = function (el, show, shown) {
    if (!el) return;
    var v = show ? (shown || '') : 'none';
    if (el.__d !== v) { el.__d = v; el.style.display = v; }
  };
  R.setAttr = function (el, name, value) {
    if (!el) return;
    var key = '__a_' + name;
    if (el[key] !== value) { el[key] = value; el.setAttribute(name, value); }
  };

  /* innerHTML 也先比对：每轮心跳都会重画弹窗，内容没变却整块替换会让悬停提示消失、
     文字没法选中，鼠标按下和松开之间节点被换掉时点击也会丢 */
  R.setHtml = function (el, html) {
    if (!el) return;
    if (el.__h !== html) { el.__h = html; el.innerHTML = html; }
  };

  /* 输入法正在选字时的回车不能当「提交」：Chrome 的 key 会是 Process，
     Safari 的 keydown 却是 Enter（keyCode 229），不判断就会把拼音当成内容提交 */
  R.isComposing = function (e) { return !!(e && (e.isComposing || e.keyCode === 229)); };

  /* 弹窗里 Tab 循环：焦点不会跑到弹窗背后的页面上 */
  var FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])';
  R.trapTab = function (container, e) {
    if (!container || e.key !== 'Tab') return;
    var list = Array.prototype.filter.call(container.querySelectorAll(FOCUSABLE), function (n) {
      return n.offsetParent !== null || n === document.activeElement;
    });
    if (!list.length) { e.preventDefault(); if (container.focus) container.focus(); return; }
    var first = list[0], last = list[list.length - 1], cur = document.activeElement;
    if (!container.contains(cur)) { e.preventDefault(); first.focus(); return; }
    if (e.shiftKey && (cur === first || cur === container)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
  };

  /* 分段控件的方向键：左右键移动并选中（radiogroup / tablist 的标准键盘行为） */
  R.arrowNav = function (container, itemSel) {
    if (!container) return;
    container.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
      var items = Array.prototype.slice.call(container.querySelectorAll(itemSel));
      var i = items.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      var n = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
        : (i + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
      items[n].focus();
      items[n].click();
    });
  };

  /* 同一帧内多次调用只执行一次 */
  R.rafOnce = function (fn) {
    var pending = false;
    return function () {
      if (pending) return;
      pending = true;
      requestAnimationFrame(function () { pending = false; fn(); });
    };
  };

  /* 有序数组上二分查找最接近 slot 的点位下标 */
  R.nearestBySlot = function (pts, slot) {
    var lo = 0, hi = pts.length - 1;
    if (hi < 0) return -1;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if ((pts[mid].slotIdx || 0) < slot) lo = mid + 1; else hi = mid;
    }
    if (lo > 0 && Math.abs((pts[lo - 1].slotIdx || 0) - slot) <= Math.abs((pts[lo].slotIdx || 0) - slot)) lo--;
    return lo;
  };
})(window);
