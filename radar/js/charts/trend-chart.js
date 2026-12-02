/* ============================================================
   charts/trend-chart.js · 移动端分时主图
   股价（纯白高对比） / VWAP 均价（黄） / 主力资金 1 分钟柱状图（红流入/绿流出，0 轴居中）
   左轴 = 价格，右轴 = 主力资金 1 分钟净额（万元）
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, D = R.Draw, P = R.Palette;
  var PAD_T = 16, PAD_B = 24, ROWS = 4;
  var meta = null;

  function current() {
    var c = S.seriesCache[S.selectedCode];
    return (c && c.intraday && c.intraday.length) ? c : null;
  }

  function drawBase(ctx, ch) {
    meta = null;
    var cache = current();
    if (!cache) return;
    var pts = cache.intraday, n = pts.length, W = ch.W, H = ch.H;
    var plotH = H - PAD_T - PAD_B;
    var hasDark = !!(cache.darkInfo && cache.darkInfo.mode === 'truth');
    var i;

    /* —— 量程：价格含 VWAP / 昨收；主力资金以 0 轴为中心对称 —— */
    var minP = Infinity, maxP = -Infinity, hasPrice = false, maxAbsF = 0;
    for (i = 0; i < n; i++) {
      var pt = pts[i];
      if (pt.price > 0) { hasPrice = true; if (pt.price < minP) minP = pt.price; if (pt.price > maxP) maxP = pt.price; }
      if (pt.vwap > 0) { if (pt.vwap < minP) minP = pt.vwap; if (pt.vwap > maxP) maxP = pt.vwap; }
      if (hasDark) {
        var mv = Math.abs(pt.minDarkWan || 0);
        if (mv > maxAbsF) maxAbsF = mv;
      }
    }
    var pc = cache.preClose || 0;
    if (pc > 0 && hasPrice) { if (pc < minP) minP = pc; if (pc > maxP) maxP = pc; }

    if (!hasPrice) { minP = 0; maxP = 1; }
    else if (minP === maxP) { minP -= 0.5; maxP += 0.5; }
    else { var ps = maxP - minP; minP -= ps * 0.10; maxP += ps * 0.12; }

    if (maxAbsF <= 0) maxAbsF = 100;
    else maxAbsF *= 1.1;
    var minF = -maxAbsF, maxF = maxAbsF;

    var rangeP = maxP - minP, rangeF = maxF - minF;
    function yP(v) { return PAD_T + (1 - (v - minP) / rangeP) * plotH; }
    function yF(v) { return PAD_T + (1 - (v - minF) / rangeF) * plotH; }
    function xAt(k) { return D.slotX(W, pts[k].slotIdx); }

    /* —— 网格 —— */
    var r;
    for (r = 0; r <= ROWS; r++) D.hline(ch, ctx, PAD_T + (r / ROWS) * plotH, D.PAD_X, W - D.PAD_X, P.grid);
    for (r = 1; r <= 3; r++) D.vline(ch, ctx, D.slotX(W, r * 60), PAD_T, PAD_T + plotH, P.grid);
    if (hasDark) D.hline(ch, ctx, yF(0), D.PAD_X, W - D.PAD_X, P.zero);

    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    /* —— 主力资金 1 分钟柱状图（红流入 / 绿流出，0 轴居中） —— */
    if (hasDark) {
      var barW = Math.max(1.2, ((W - 2 * D.PAD_X) / 241) * 0.72);
      var y0 = yF(0);
      for (i = 0; i < n; i++) {
        var val = pts[i].minDarkWan || 0;
        if (val === 0) continue;
        var bx = xAt(i) - barW / 2;
        var y1 = yF(val);
        ctx.fillStyle = val > 0 ? 'rgba(255, 69, 58, 0.45)' : 'rgba(48, 209, 88, 0.45)';
        ctx.fillRect(bx, Math.min(y0, y1), barW, Math.max(1, Math.abs(y1 - y0)));
      }
    }

    if (hasPrice) {
      D.polyline(ctx, n, xAt, function (k) { return yP(pts[k].vwap); }, function (k) { return !(pts[k].vwap > 0); });
      ctx.strokeStyle = P.vwap; ctx.lineWidth = 1.1; ctx.stroke();

      /* 股价下方极淡白色渐变填充 */
      var firstX = -1, lastX = -1, bottomY = PAD_T + plotH;
      ctx.beginPath();
      for (i = 0; i < n; i++) {
        if (!(pts[i].price > 0)) continue;
        var px = xAt(i), py = yP(pts[i].price);
        if (firstX < 0) { firstX = px; ctx.moveTo(px, py); }
        else ctx.lineTo(px, py);
        lastX = px;
      }
      if (firstX >= 0) {
        ctx.lineTo(lastX, bottomY);
        ctx.lineTo(firstX, bottomY);
        ctx.closePath();
        var grad = ctx.createLinearGradient(0, PAD_T, 0, bottomY);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.11)');
        grad.addColorStop(0.65, 'rgba(255, 255, 255, 0.03)');
        grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = grad;
        ctx.fill();
      }

      /* 股价线 */
      D.polyline(ctx, n, xAt, function (k) { return yP(pts[k].price); }, function (k) { return !(pts[k].price > 0); });
      ctx.strokeStyle = P.price; ctx.lineWidth = 1.5; ctx.stroke();
    }

    /* —— 坐标轴文字 —— */
    var dp = cache.isEtf ? 3 : 2;
    ctx.font = D.font(11, 400); ctx.textBaseline = 'alphabetic';
    for (r = 0; r <= ROWS; r++) {
      var ratio = 1 - r / ROWS, ly = PAD_T + (r / ROWS) * plotH + (r === 0 ? 13 : -5);
      ctx.fillStyle = P.priceText; ctx.textAlign = 'left';
      ctx.fillText(hasPrice ? (minP + ratio * rangeP).toFixed(dp) : '-', D.PAD_X, ly);
      if (hasDark) {
        ctx.fillStyle = P.flowText; ctx.textAlign = 'right';
        ctx.fillText(String(Math.round(minF + ratio * rangeF)), W - D.PAD_X, ly);
      }
    }
    D.timeAxis(ctx, W, H - 6);

    meta = { minP: minP, rangeP: rangeP, minF: minF, rangeF: rangeF, hasDark: hasDark, plotH: plotH };
  }

  function drawOver(ctx, ch) {
    var idx = R.Hover.activeIndex();
    var cache = current();
    if (idx === null || !meta || !cache) return false;
    var pt = cache.intraday[idx], x = D.slotX(ch.W, pt.slotIdx);
    D.vline(ch, ctx, x, PAD_T, PAD_T + meta.plotH, P.axis);
    function yP(v) { return PAD_T + (1 - (v - meta.minP) / meta.rangeP) * meta.plotH; }
    function yF(v) { return PAD_T + (1 - (v - meta.minF) / meta.rangeF) * meta.plotH; }
    if (meta.hasDark) {
      var mf = pt.minDarkWan || 0;
      D.dot(ctx, x, yF(mf), mf >= 0 ? '#FF453A' : '#30D158');
    }
    if (pt.price > 0) D.dot(ctx, x, yP(pt.price), P.price);
    D.timePill(ctx, ch.W, ch.H, x, pt.time);
  }

  R.TrendChart = {
    init: function (el) {
      var ch = R.Charts.create({ el: el, drawBase: drawBase, drawOver: drawOver });
      R.Hover.link(ch);
      return ch;
    }
  };
})(window.Radar);
