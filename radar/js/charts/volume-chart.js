/* ============================================================
   charts/volume-chart.js · 量能柱副图（位于分时主图下方）
   红柱 = 该分钟收盘价不低于上一分钟，绿柱 = 下跌；持平沿用前一根颜色
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, D = R.Draw, P = R.Palette;
  var PAD_T = 6, PAD_B = 4;

  function current() {
    var c = S.seriesCache[S.selectedCode];
    return (c && c.intraday && c.intraday.length) ? c : null;
  }

  function scale(cache) {
    var mx = 0;
    if (cache) for (var i = 0; i < cache.intraday.length; i++) if (cache.intraday[i].vol > mx) mx = cache.intraday[i].vol;
    return { peak: mx, top: Math.max(100, mx * 1.1) };
  }

  function directions(cache) {
    var pts = cache.intraday, dirs = new Array(pts.length), prev = cache.preClose || 0, up = true;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i].price;
      if (p > 0 && prev > 0) { if (p > prev) up = true; else if (p < prev) up = false; }
      dirs[i] = up;
      if (p > 0) prev = p;
    }
    return dirs;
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

    var pts = cache.intraday, dirs = directions(cache), top = scale(cache).top, base = PAD_T + g.plotH;
    ctx.globalAlpha = 0.85;
    for (var pass = 0; pass < 2; pass++) {
      ctx.fillStyle = pass === 0 ? P.up : P.down;
      ctx.beginPath();
      for (var i = 0; i < pts.length; i++) {
        if ((dirs[i] ? 0 : 1) !== pass) continue;
        var h = Math.max(1 / ch.dpr, (pts[i].vol / top) * g.plotH);
        ctx.rect(ch.px(D.slotX(W, pts[i].slotIdx) - g.bw / 2), base - h, g.bw, h);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawOver(ctx, ch) {
    var idx = R.Hover.activeIndex(), cache = current();
    if (idx === null || !cache) return false;
    var pt = cache.intraday[idx], g = geometry(ch), x = D.slotX(ch.W, pt.slotIdx);
    var h = Math.max(1 / ch.dpr, (pt.vol / scale(cache).top) * g.plotH);
    ctx.fillStyle = directions(cache)[idx] ? P.up : P.down;
    ctx.fillRect(ch.px(x - g.bw / 2), PAD_T + g.plotH - h, g.bw, h);
    D.vline(ch, ctx, x, PAD_T, PAD_T + g.plotH, P.axis);
  }

  R.VolumeChart = {
    scale: scale,
    init: function (el) {
      var ch = R.Charts.create({ el: el, drawBase: drawBase, drawOver: drawOver });
      R.Hover.link(ch);
      return ch;
    }
  };
})(window.Radar);
