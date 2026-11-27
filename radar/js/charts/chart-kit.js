/* ============================================================
   charts/chart-kit.js · 图表引擎（性能核心）
   每个图表由两张叠放的画布组成：
     · 静态层 base：网格 / 曲线 / 坐标轴，只在数据、尺寸变化时重绘
     · 交互层 over：十字光标与高亮点，鼠标移动只重绘这一层（几条线段，毫秒以内）
   其它性能手段：
     · 全局只有一个 requestAnimationFrame 调度器，同帧多次失效合并成一次绘制
     · 不在屏幕内的图表不绘制（IntersectionObserver），滚进来再补画
     · 设备像素比上限 2，避免 3x 屏无谓的 9 倍像素填充
     · 网格线按设备像素对齐，Retina 屏上是清晰的 1 物理像素细线
   ============================================================ */
(function (R) {
  'use strict';
  var DPR_CAP = 2;
  var charts = [];
  var pending = false;

  /* —— 调色板：从 tokens.css 读一次，Canvas 绘制时直接取用 —— */
  var Palette = R.Palette = {};
  Palette.load = function () {
    var cs = getComputedStyle(document.documentElement);
    function v(k) { return cs.getPropertyValue(k).trim(); }
    Palette.font = v('--font');
    Palette.grid = v('--chart-grid');
    Palette.zero = v('--chart-zero');
    Palette.axis = v('--chart-axis');
    Palette.price = v('--chart-price');
    Palette.priceText = v('--chart-price-text');
    Palette.flow = v('--chart-flow');
    Palette.flowText = v('--chart-flow-text');
    Palette.main = v('--chart-main');
    Palette.vwap = v('--chart-vwap');
    Palette.aiUpper = v('--chart-ai-upper');
    Palette.up = v('--chart-up');
    Palette.down = v('--chart-down');
    Palette.warn = v('--chart-warn');
    Palette.surface = v('--surface');
    Palette.label = v('--label');
    Palette.em = { main: v('--em-main'), 'super': v('--em-super'), big: v('--em-big'), med: v('--em-med'), small: v('--em-small') };
  };

  function dprNow() { return Math.min(window.devicePixelRatio || 1, DPR_CAP); }

  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(flush);
  }
  function flush() {
    pending = false;
    for (var i = 0; i < charts.length; i++) charts[i]._flush();
  }

  var ro = new ResizeObserver(function (entries) {
    for (var i = 0; i < entries.length; i++) {
      var ch = entries[i].target.__chart;
      if (ch) ch._resize(entries[i].contentRect.width, entries[i].contentRect.height);
    }
  });
  var io = window.IntersectionObserver ? new IntersectionObserver(function (entries) {
    for (var i = 0; i < entries.length; i++) {
      var ch = entries[i].target.__chart;
      if (!ch) continue;
      ch.visible = entries[i].isIntersecting;
      if (ch.visible && (ch.baseDirty || ch.overDirty)) schedule();
    }
  }, { rootMargin: '200px 0px' }) : null;

  window.addEventListener('resize', function () {
    var d = dprNow();
    for (var i = 0; i < charts.length; i++) if (charts[i].W && charts[i].dpr !== d) charts[i]._resize(charts[i].W, charts[i].H);
  });

  /* —— 单个图表 —— */
  function Chart(opts) {
    this.el = opts.el;
    this.drawBase = opts.drawBase;
    this.drawOver = opts.drawOver || null;
    this.deps = opts.deps || null;    // 可选 ['intraday'] / ['daily']，按数据依赖精准失效
    this.base = document.createElement('canvas'); this.base.className = 'cv cv-base';
    this.over = document.createElement('canvas'); this.over.className = 'cv cv-over';
    this.bctx = this.base.getContext('2d');
    this.octx = this.over.getContext('2d');
    this.W = 0; this.H = 0; this.dpr = 1; this.hair = 1;
    this.baseDirty = true; this.overDirty = true;
    this.overInk = false;          // 交互层上一次是否画过东西（没有就不必清屏）
    this.visible = true;
    this.rect = null;
    this.el.__chart = this;
    this.el.appendChild(this.base);
    this.el.appendChild(this.over);
    charts.push(this);
    ro.observe(this.el);
    if (io) io.observe(this.el);
  }
  Chart.prototype._resize = function (w, h) {
    this.W = w; this.H = h; this.rect = null;
    if (!(w > 0 && h > 0)) return;
    this.dpr = dprNow(); this.hair = 1 / this.dpr;
    var pw = Math.round(w * this.dpr), ph = Math.round(h * this.dpr);
    if (this.base.width !== pw || this.base.height !== ph) {
      this.base.width = this.over.width = pw;
      this.base.height = this.over.height = ph;
    }
    this.baseDirty = this.overDirty = true;
    this.overInk = false;          // 画布尺寸变了会被浏览器自动清空
    schedule();
  };
  Chart.prototype._flush = function () {
    if (!this.visible || !(this.W > 0 && this.H > 0)) return;
    var c;
    if (this.baseDirty) {
      this.baseDirty = false;
      c = this.bctx;
      c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      c.clearRect(0, 0, this.W, this.H);
      try { this.drawBase(c, this); } catch (e) { console.error('[chart base]', e); }
    }
    if (this.overDirty) {
      this.overDirty = false;
      c = this.octx;
      c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      /* 没有悬停时这一层是空的：不必花几毫秒去清一张 Retina 尺寸的透明画布。
         绘制函数返回 false 表示「什么都没画」 */
      if (this.overInk) { c.clearRect(0, 0, this.W, this.H); this.overInk = false; }
      if (this.drawOver) {
        try { if (this.drawOver(c, this) !== false) this.overInk = true; } catch (e2) { console.error('[chart over]', e2); }
      }
    }
  };
  /* 数据 / 尺寸变化：静态层与交互层都需要重画 */
  Chart.prototype.invalidate = function () { this.baseDirty = this.overDirty = true; schedule(); };
  /* 只有十字光标变化：只重画交互层 */
  Chart.prototype.invalidateOver = function () { this.overDirty = true; schedule(); };
  /* 按设备像素对齐的细线坐标 */
  Chart.prototype.snap = function (v) { return Math.floor(v * this.dpr) / this.dpr + 0.5 / this.dpr; };
  Chart.prototype.px = function (v) { return Math.round(v * this.dpr) / this.dpr; };
  /* 缓存画布位置，指针事件里不再强制布局 */
  Chart.prototype.measure = function () { return this.rect || (this.rect = this.el.getBoundingClientRect()); };

  /* 所有图表的注册表，数据变化时统一失效 */
  var Charts = R.Charts = {
    list: charts,
    create: function (opts) { return new Chart(opts); },
    invalidateData: function (scope) {
      for (var i = 0; i < charts.length; i++) {
        var ch = charts[i];
        if (scope && ch.deps && ch.deps.indexOf(scope) < 0) continue;
        ch.invalidate();
      }
    },
    invalidateOverAll: function () { for (var i = 0; i < charts.length; i++) charts[i].invalidateOver(); }
  };

  /* —— 绘制小工具 —— */
  /* PAD_X = 0：绘图区左右边界严格贴住 canvas（= 卡片内容区），与卡片标题左边缘对齐，
     不再额外内缩，保证栅格严格对齐。坐标轴文字画在绘图区内的 4px 处 */
  var Draw = R.Draw = { PAD_X: 0 };

  /* 分时 241 槽位 → x 坐标（四个联动图表共用，保证竖向对齐） */
  Draw.slotX = function (W, slot) { return Draw.PAD_X + (slot / 240) * (W - 2 * Draw.PAD_X); };

  Draw.hline = function (ch, ctx, y, x1, x2, color) {
    var yy = ch.snap(y);
    ctx.strokeStyle = color; ctx.lineWidth = ch.hair;
    ctx.beginPath(); ctx.moveTo(x1, yy); ctx.lineTo(x2, yy); ctx.stroke();
  };
  Draw.vline = function (ch, ctx, x, y1, y2, color) {
    var xx = ch.snap(x);
    ctx.strokeStyle = color; ctx.lineWidth = ch.hair;
    ctx.beginPath(); ctx.moveTo(xx, y1); ctx.lineTo(xx, y2); ctx.stroke();
  };

  /* 折线：skip(i) 返回 true 时断开笔画 */
  Draw.polyline = function (ctx, n, xAt, yAt, skip) {
    ctx.beginPath();
    var down = false;
    for (var i = 0; i < n; i++) {
      if (skip && skip(i)) { down = false; continue; }
      var x = xAt(i), y = yAt(i);
      if (!down) { ctx.moveTo(x, y); down = true; } else ctx.lineTo(x, y);
    }
  };

  Draw.font = function (size, weight) { return (weight || 400) + ' ' + size + 'px ' + Palette.font; };

  /* 悬停圆点：实心点 + 与卡片同色的外环 */
  Draw.dot = function (ctx, x, y, color) {
    ctx.beginPath(); ctx.arc(x, y, 5.5, 0, Math.PI * 2); ctx.fillStyle = Palette.surface; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
  };

  /* 底部时间刻度：09:30 / 10:30 / 11:30·13:00 / 14:00 / 15:00 */
  Draw.timeAxis = function (ctx, W, y) {
    var ticks = [[0, '09:30', 'left'], [60, '10:30', 'center'], [120, '11:30/13:00', 'center'], [180, '14:00', 'center'], [240, '15:00', 'right']];
    ctx.font = Draw.font(11, 400); ctx.fillStyle = Palette.axis; ctx.textBaseline = 'alphabetic';
    for (var i = 0; i < ticks.length; i++) {
      ctx.textAlign = ticks[i][2];
      var x = Draw.slotX(W, ticks[i][0]);
      if (ticks[i][2] === 'left') x = Draw.PAD_X; else if (ticks[i][2] === 'right') x = W - Draw.PAD_X;
      ctx.fillText(ticks[i][1], x, y);
    }
  };

  /* 竖线下方的时间胶囊（分时图与实时资金流向图共用） */
  Draw.timePill = function (ctx, W, H, x, time) {
    if (!time) return;
    ctx.font = Draw.font(11, 600);
    var tw = ctx.measureText(time).width;
    var pw = tw + 14, ph = 18;
    var px = Math.max(pw / 2 + 2, Math.min(W - pw / 2 - 2, x));
    var py = H - 10;
    ctx.fillStyle = '#292D33';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(px - pw / 2, py - ph / 2, pw, ph, ph / 2);
    else ctx.rect(px - pw / 2, py - ph / 2, pw, ph);
    ctx.fill();
    ctx.fillStyle = Palette.label;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(time, px, py + 0.5);
    ctx.textBaseline = 'alphabetic';
  };
})(window.Radar);
