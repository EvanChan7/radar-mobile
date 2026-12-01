/* ============================================================
   charts/absorb-chart.js · 分时主力吸筹副图（位于成交量下方，与成交量等高）
   源自通达信公式【分时主力吸筹】：蓝柱 + 粉红核心线表示分时低位吸筹强度
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, D = R.Draw, P = R.Palette;
  var PAD_T = 6, PAD_B = 4;

  function current() {
    var c = S.seriesCache[S.selectedCode];
    return (c && c.intraday && c.intraday.length) ? c : null;
  }

  function computeSeries(cache) {
    if (!cache || !cache.intraday || !cache.intraday.length) return { arr: [], peak: 0 };
    var pts = cache.intraday, n = pts.length;
    if (cache._absorb && cache._absorbLen === n) return cache._absorb;

    var arr = new Array(n);
    var var3Arr = new Array(n);
    var smaAbs = NaN, smaMax = NaN, emaVar3 = NaN, emaVar7 = NaN;
    var k3 = 2 / 4, peak = 0;

    for (var i = 0; i < n; i++) {
      var p = pts[i].price > 0 ? pts[i].price : (i > 0 ? pts[i - 1].price : 0);
      if (i === 0 || p <= 0) {
        var3Arr[i] = 0;
        arr[i] = 0;
        continue;
      }
      var prev = pts[i - 1].price > 0 ? pts[i - 1].price : p;
      var dAbs = Math.abs(p - prev);
      var dMax = Math.max(p - prev, 0);
      smaAbs = isNaN(smaAbs) ? dAbs : (dAbs + 2 * smaAbs) / 3;
      smaMax = isNaN(smaMax) ? dMax : (dMax + 2 * smaMax) / 3;
      var var2 = smaMax > 1e-9 ? (smaAbs / smaMax) * 100 : 0;
      var raw3 = var2 * 10;
      emaVar3 = isNaN(emaVar3) ? raw3 : raw3 * k3 + emaVar3 * (1 - k3);
      var3Arr[i] = emaVar3;

      var lo38 = p, hi3 = emaVar3;
      var from = Math.max(0, i - 37);
      for (var j = from; j <= i; j++) {
        var pj = pts[j].price > 0 ? pts[j].price : p;
        if (pj < lo38) lo38 = pj;
        if (var3Arr[j] > hi3) hi3 = var3Arr[j];
      }
      var cond = p <= lo38 ? (emaVar3 + hi3 * 2) / 2 : 0;
      emaVar7 = isNaN(emaVar7) ? cond : cond * k3 + emaVar7 * (1 - k3);
      var v7 = Math.max(0, emaVar7 / 618);
      arr[i] = v7;
      if (v7 > peak) peak = v7;
    }

    var res = { arr: arr, peak: peak };
    cache._absorb = res;
    cache._absorbLen = n;
    return res;
  }

  function scale(cache) {
    var s = computeSeries(cache);
    return { peak: s.peak, top: Math.max(1, s.peak * 1.15) };
  }

  function geometry(ch) {
    var slotW = (ch.W - 2 * D.PAD_X) / 240;
    return { bw: Math.max(1.5, slotW * 0.62), plotH: ch.H - PAD_T - PAD_B };
  }

  function drawBase(ctx, ch) {
    var cache = current();
    var W = ch.W, g = geometry(ch);
    D.hline(ch, ctx, PAD_T, D.PAD_X, W - D.PAD_X, P.grid);
    D.hline(ch, ctx, PAD_T + g.plotH / 2, D.PAD_X, W - D.PAD_X, P.grid);
    D.hline(ch, ctx, PAD_T + g.plotH, D.PAD_X, W - D.PAD_X, P.zero);
    for (var r = 1; r <= 3; r++) D.vline(ch, ctx, D.slotX(W, r * 60), PAD_T, PAD_T + g.plotH, P.grid);
    if (!cache) return;

    var pts = cache.intraday, s = computeSeries(cache), top = scale(cache).top, base = PAD_T + g.plotH;
    ctx.fillStyle = '#0a84ff';
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    for (var i = 0; i < pts.length; i++) {
      var v = s.arr[i];
      if (!(v > 0)) continue;
      var h = Math.max(1 / ch.dpr, (v / top) * g.plotH);
      ctx.rect(ch.px(D.slotX(W, pts[i].slotIdx) - g.bw / 2), base - h, g.bw, h);
    }
    ctx.fill();
    ctx.globalAlpha = 1;

    // 核心粉红线（STICKLINE(..., 0, 0), COLORFF99FF）
    ctx.fillStyle = '#ff66ff';
    ctx.beginPath();
    for (var j = 0; j < pts.length; j++) {
      var vj = s.arr[j];
      if (!(vj > 0)) continue;
      var hj = Math.max(1 / ch.dpr, (vj / top) * g.plotH);
      ctx.rect(ch.px(D.slotX(W, pts[j].slotIdx) - 0.5), base - hj, 1, hj);
    }
    ctx.fill();
  }

  function drawOver(ctx, ch) {
    var idx = R.Hover.activeIndex(), cache = current();
    if (idx === null || !cache) return false;
    var pts = cache.intraday, s = computeSeries(cache), g = geometry(ch), x = D.slotX(ch.W, pts[idx].slotIdx);
    var v = s.arr[idx] || 0;
    if (v > 0) {
      var h = Math.max(1 / ch.dpr, (v / scale(cache).top) * g.plotH);
      ctx.fillStyle = '#5ac8fa';
      ctx.fillRect(ch.px(x - g.bw / 2), PAD_T + g.plotH - h, g.bw, h);
    }
    D.vline(ch, ctx, x, PAD_T, PAD_T + g.plotH, P.axis);
  }

  R.AbsorbChart = {
    scale: scale,
    compute: computeSeries,
    init: function (el) {
      var ch = R.Charts.create({ el: el, drawBase: drawBase, drawOver: drawOver });
      R.Hover.link(ch);
      return ch;
    }
  };
})(window.Radar);
