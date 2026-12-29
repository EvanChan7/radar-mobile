/* ============================================================
   charts/min1-charts.js · 分时副图（通达信原版三张独立副图 + 现均差）
   ------------------------------------------------------------
   2026-12-29 与桌面版 charts/highlow-chart.js 对齐：
     · 高抛哨兵（第 6 节）：STICKLINE + 折线，COLOR58D130 → #30D158 绿
     · 冲高逃顶（第 7 节）：STICKLINE + 折线，黄色 #FFD60A
     · 低吸潜伏（第 8 节）：STICKLINE + 折线，COLOR3A45FF → #FF453A 红
   三张各画各的、互不合并；数据来自 data/series-builder.js 的 cache.hl
   （当日分时归一化成 240 根口径 + 信号锁存）。
   另保留 01_现均差 副图（bias）。
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, D = R.Draw, P = R.Palette;
  var PAD_T = 6, PAD_B = 4;                 /* 通达信独立副图上下留白（同桌面版） */
  var SUB_PAD_T = 8, SUB_PAD_B = 6;         /* 现均差副图 */
  var subMetas = { diff: null };

  function current() {
    var c = S.seriesCache[S.selectedCode];
    if (!(c && c.intraday && c.intraday.length && c.hl)) return null;
    /* 缓存命中也要把后台锁存新记下的信号并回：选中股同时在被监控扫描，
       新锁存的事件要立刻在图上出现，不等下一根价格/量变化触发重算。 */
    if (R.HlLatch && R.HlLatch.apply) {
      try { R.HlLatch.apply(c.code || S.selectedCode, c.hl, c.intraday); } catch (e) {}
    }
    return c;
  }

  function getMin1Data() {
    var c = current();
    if (!c) return null;
    return { intraday: c.intraday, res: c.hl, offset: 0 };
  }

  /* 与 chart-kit 的 D.slotX 共用同一套槽位映射，保证所有副图竖向严格对齐 */
  function xMapper(W) {
    var step = (W - 2 * D.PAD_X) / 240;
    var bw = Math.max(1.4, step * 0.64);
    return { bw: bw, xAt: function (slotIdx) { return D.slotX(W, slotIdx); } };
  }
  /* 柱矩形：柱心压在 D.slotX 上，宽度按槽距 64% 占空比（同桌面版柱图几何） */
  function barRect(W, slot) {
    var bw = xMapper(W).bw;
    var x = D.slotX(W, slot) - bw / 2;
    if (x < 0) x = 0;
    return { x: x, w: bw };
  }

  function drawTriangle(ctx, x, y, up, fillCol) {
    ctx.save();
    ctx.beginPath();
    if (up) {
      ctx.moveTo(x, y + 3);
      ctx.lineTo(x - 4, y + 10);
      ctx.lineTo(x + 4, y + 10);
    } else {
      ctx.moveTo(x, y - 3);
      ctx.lineTo(x - 4, y - 10);
      ctx.lineTo(x + 4, y - 10);
    }
    ctx.closePath();
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1C1C1E';
    ctx.stroke();
    ctx.fillStyle = fillCol;
    ctx.fill();
    ctx.restore();
  }

  function drawStrokedLabel(ctx, text, x, y, fillCol) {
    ctx.save();
    ctx.font = D.font(9.5, 700);
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#1C1C1E';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fillCol;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  /* —— 通达信原版独立副图工厂：高抛哨兵 / 冲高逃顶 / 低吸潜伏 —— */
  function create(opts) {
    var color = opts.color, key = opts.key;

    function scale(cache) {
      var arr = cache && cache.hl && cache.hl[key], mx = 0;
      if (arr) for (var i = 0; i < arr.length; i++) if ((arr[i] || 0) > mx) mx = arr[i];
      return { peak: mx, top: mx > 0 ? mx * 1.15 : 1 };
    }
    function at(cache, idx) {
      var arr = cache && cache.hl && cache.hl[key];
      if (!arr || idx == null || idx < 0 || idx >= arr.length) return 0;
      return arr[idx] || 0;
    }

    function drawBase(ctx, ch) {
      var cache = current(), W = ch.W;
      var plotH = ch.H - PAD_T - PAD_B;
      var base = PAD_T + plotH;
      D.hline(ch, ctx, PAD_T, D.PAD_X, W - D.PAD_X, P.grid);
      D.hline(ch, ctx, PAD_T + plotH / 2, D.PAD_X, W - D.PAD_X, P.grid);
      D.hline(ch, ctx, base, D.PAD_X, W - D.PAD_X, P.zero);
      for (var r = 1; r <= 3; r++) D.vline(ch, ctx, D.slotX(W, r * 60), PAD_T, base, P.grid);
      if (!cache) return;

      var pts = cache.intraday, vals = cache.hl[key] || [], top = scale(cache).top, i;
      function yV(v) { return PAD_T + (1 - v / top) * plotH; }

      /* 先画柱：STICKLINE(向后*,0,显示值,-1,0) */
      ctx.fillStyle = color;
      for (i = 0; i < pts.length && i < vals.length; i++) {
        var v = vals[i] || 0;
        if (!(v > 0)) continue;
        var br = barRect(W, pts[i].slotIdx);
        var y = yV(v);
        ctx.fillRect(br.x, y, br.w, Math.max(1, base - y));
      }

      /* 再画线：显示值:显示值（0 值不断开，照原版逐点连） */
      ctx.lineWidth = 1;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.85;
      D.polyline(ctx, Math.min(pts.length, vals.length),
        function (k) { return D.slotX(W, pts[k].slotIdx); },
        function (k) { return yV(vals[k] || 0); });
      ctx.stroke();
      ctx.globalAlpha = 1;

      ctx.font = D.font(10, 400); ctx.fillStyle = P.priceText;
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(top.toFixed(2), D.PAD_X, PAD_T + 9);
    }

    function drawOver(ctx, ch) {
      var idx = R.Hover.activeIndex(), cache = current();
      if (idx === null || !cache) return false;
      var pts = cache.intraday;
      if (!pts[idx]) return false;
      var plotH = ch.H - PAD_T - PAD_B, top = scale(cache).top, base = PAD_T + plotH;
      var v = at(cache, idx);
      if (v > 0) {
        var br = barRect(ch.W, pts[idx].slotIdx);
        var h = Math.max(1 / ch.dpr, (v / top) * plotH);
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = color;
        ctx.fillRect(br.x, base - h, br.w, h);
        ctx.globalAlpha = 1;
      }
      D.vline(ch, ctx, D.slotX(ch.W, pts[idx].slotIdx), PAD_T, base, P.axis);
      return true;
    }

    return {
      scale: scale, at: at,
      init: function (el) {
        var ch = R.Charts.create({ el: el, drawBase: drawBase, drawOver: drawOver, deps: ['intraday', 'min1'] });
        R.Hover.link(ch);
        return ch;
      }
    };
  }

  /* —— 副图：01_现均差（现价乖离 % 红绿柱状图 + 零轴） —— */
  function drawDiffBase(ctx, ch) {
    subMetas.diff = null;
    var data = getMin1Data();
    if (!data || !data.res) return;
    var pts = data.intraday, n = pts.length, off = data.offset, vals = data.res.bias;
    var W = ch.W, H = ch.H, plotH = H - SUB_PAD_T - SUB_PAD_B;
    var xm = xMapper(W), bw = xm.bw;
    function xAt(k) { return xm.xAt(pts[k].slotIdx); }

    var i, maxAbs = 0;
    for (i = 0; i < n; i++) {
      var av = Math.abs(vals[off + i] || 0);
      if (av > maxAbs) maxAbs = av;
    }
    if (maxAbs <= 0) maxAbs = 1;
    else maxAbs *= 1.15;

    function yV(v) { return SUB_PAD_T + (1 - (v + maxAbs) / (2 * maxAbs)) * plotH; }

    var y0 = yV(0);
    D.hline(ch, ctx, y0, D.PAD_X, W - D.PAD_X, P.zero);
    for (i = 1; i <= 3; i++) D.vline(ch, ctx, xm.xAt(i * 60), SUB_PAD_T, SUB_PAD_T + plotH, P.grid);

    for (i = 0; i < n; i++) {
      var v = vals[off + i] || 0;
      if (v === 0) continue;
      var y1 = yV(v);
      ctx.fillStyle = v >= 0 ? 'rgba(255, 69, 58, 0.75)' : 'rgba(48, 209, 88, 0.75)';
      ctx.fillRect(xAt(i) - bw / 2, Math.min(y0, y1), bw, Math.max(1, Math.abs(y1 - y0)));
    }

    D.polyline(ctx, n, xAt, function (k) { return yV(vals[off + k] || 0); });
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'; ctx.lineWidth = 1; ctx.stroke();

    ctx.font = D.font(10, 400); ctx.fillStyle = P.priceText; ctx.textAlign = 'left';
    ctx.fillText('+' + maxAbs.toFixed(1) + '%', D.PAD_X, SUB_PAD_T + 9);
    ctx.fillText('-' + maxAbs.toFixed(1) + '%', D.PAD_X, SUB_PAD_T + plotH - 2);

    subMetas.diff = { maxAbs: maxAbs, plotH: plotH };
  }

  function drawDiffOver(ctx, ch) {
    var idx = R.Hover.activeIndex();
    var data = getMin1Data();
    if (idx === null || !subMetas.diff || !data || idx >= data.intraday.length) return false;
    var pt = data.intraday[idx], x = D.slotX(ch.W, pt.slotIdx);
    D.vline(ch, ctx, x, SUB_PAD_T, SUB_PAD_T + subMetas.diff.plotH, P.axis);
    var v = data.res.bias[data.offset + idx] || 0;
    var m = subMetas.diff.maxAbs;
    var y = SUB_PAD_T + (1 - (v + m) / (2 * m)) * subMetas.diff.plotH;
    D.dot(ctx, x, y, v >= 0 ? '#FF453A' : '#30D158');
  }

  R.HighSentinelChart = create({ key: 'highVal', color: '#30D158' });
  R.TopEscapeChart = create({ key: 'topVal', color: '#FFD60A' });
  R.LowDiveChart = create({ key: 'lowVal', color: '#FF453A' });

  R.Min1Charts = {
    initDiff: function (el) {
      var ch = R.Charts.create({ el: el, drawBase: drawDiffBase, drawOver: drawDiffOver, deps: ['intraday', 'min1'] });
      R.Hover.link(ch);
      return ch;
    },
    getData: getMin1Data,
    drawTriangle: drawTriangle,
    drawStrokedLabel: drawStrokedLabel
  };
})(window.Radar);
