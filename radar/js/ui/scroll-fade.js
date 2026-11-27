/* ============================================================
   ui/scroll-fade.js · 滚动状态标记（顺带给自定义滚动条用）
   滚动时给容器（以及 <html>）加上 .is-scrolling，停手 ~900ms 后摘掉。
   2026-11-09 起页面/卡片的滚动条都不再绘制（见 base.css），所以这个类现在主要有两个用处：
     · 自定义滚动条的显隐（如果哪天某个容器要画细条，直接给 .is-scrolling 写样式即可）
     · 「滚动中避让渲染」的判断位 —— 见 PERF-ARCH 的优化 J：
       滚动帧里把非关键面板推到 idle 再画，别和滚轮抢帧
   · 只处理 .scroll-y / .scroll-xy 里**没有** .scroll-hidden 的容器（如配置 sheet）
   ============================================================ */
(function (R) {
  'use strict';

  var IDLE_MS = 900;      // 停手多久后摘掉标记
  var SEL = '.scroll-y:not(.scroll-hidden), .scroll-xy:not(.scroll-hidden)';

  /* 通用：on 上监听滚动，给 cls 元素加 .is-scrolling */
  function bind(target, cls) {
    var timer = null;
    target.addEventListener('scroll', function () {
      if (!cls.classList.contains('is-scrolling')) cls.classList.add('is-scrolling');
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        timer = null;
        cls.classList.remove('is-scrolling');
      }, IDLE_MS);
    }, { passive: true });
  }

  function init() {
    var list = document.querySelectorAll(SEL);
    for (var i = 0; i < list.length; i++) bind(list[i], list[i]);
    bind(window, document.documentElement);   // 页面滚动也打标记
  }

  R.ScrollFade = { init: init };
})(window.Radar);
