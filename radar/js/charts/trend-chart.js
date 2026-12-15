/* ============================================================
   charts/trend-chart.js · 移动端分时主图
   股价（纯白高对比） / VWAP 均价（黄）
   左轴 = 价格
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
    var i;

    /* —— 量程：价格含 VWAP / 昨收 —— */
    var minP = Infinity, maxP = -Infinity, hasPrice = false;
    for (i = 0; i < n; i++) {
      var pt = pts[i];
      if (pt.price > 0) { hasPrice = true; if (pt.price < minP) minP = pt.price; if (pt.price > maxP) maxP = pt.price; }
      if (pt.vwap > 0) { if (pt.vwap < minP) minP = pt.vwap; if (pt.vwap > maxP) maxP = pt.vwap; }
    }
    var pc = cache.preClose || 0;
    if (pc > 0 && hasPrice) { if (pc < minP) minP = pc; if (pc > maxP) maxP = pc; }

    if (!hasPrice) { minP = 0; maxP = 1; }
    else if (minP === maxP) { minP -= 0.5; maxP += 0.5; }
    else { var ps = maxP - minP; minP -= ps * 0.10; maxP += ps * 0.12; }

    var rangeP = maxP - minP;
    function yP(v) { return PAD_T + (1 - (v - minP) / rangeP) * plotH; }
    function xAt(k) { return D.slotX(W, pts[k].slotIdx); }

    /* —— 网格 —— */
    var r;
    for (r = 0; r <= ROWS; r++) D.hline(ch, ctx, PAD_T + (r / ROWS) * plotH, D.PAD_X, W - D.PAD_X, P.grid);
    for (r = 1; r <= 3; r++) D.vline(ch, ctx, D.slotX(W, r * 60), PAD_T, PAD_T + plotH, P.grid);

    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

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

      /* —— 共用 1 分时高抛/低吸信号标注（与 1 分图同源，带深色描边） —— */
      var min1Data = R.Min1Charts && R.Min1Charts.getData ? R.Min1Charts.getData() : null;
      if (min1Data && min1Data.res && R.Min1Charts.drawTriangle && R.Min1Charts.drawStrokedLabel) {
        var mRes = min1Data.res, mPts = min1Data.intraday, mOff = min1Data.offset;
        var sigBySlot = {};
        for (i = 0; i < mPts.length; i++) {
          var mi = mOff + i;
          if (mRes.highTrigger[mi] || mRes.lowTrigger[mi]) {
            sigBySlot[mPts[i].slotIdx] = {
              high: !!mRes.highTrigger[mi],
              low: !!mRes.lowTrigger[mi]
            };
          }
        }
        var lastHX = -999, lastLX = -999;
        for (i = 0; i < n; i++) {
          if (!(pts[i].price > 0)) continue;
          var sg = sigBySlot[pts[i].slotIdx];
          if (!sg) continue;
          var sx = xAt(i);
          var tx = Math.max(16, Math.min(W - 16, sx));
          var pySig = yP(pts[i].price);
          if (sg.high) {
            /* 三角落在「触发那一刻」的价格上（锁存记录），不是回落后的现价 */
            var hp = pts[i].hlHighPx > 0 ? pts[i].hlHighPx : pts[i].price;
            var syH = Math.max(PAD_T + 14, Math.min(PAD_T + plotH, yP(hp)));
            R.Min1Charts.drawTriangle(ctx, sx, syH, false, '#FF453A');
            if (sx - lastHX >= 28) {
              lastHX = sx;
              R.Min1Charts.drawStrokedLabel(ctx, '高抛', tx, Math.max(PAD_T + 10, syH - 13), '#FF453A');
            }
          }
          if (sg.low) {
            var lp = pts[i].hlLowPx > 0 ? pts[i].hlLowPx : pts[i].price;
            var syL = Math.min(PAD_T + plotH - 14, Math.max(PAD_T, yP(lp)));
            R.Min1Charts.drawTriangle(ctx, sx, syL, true, '#30D158');
            if (sx - lastLX >= 28) {
              lastLX = sx;
              R.Min1Charts.drawStrokedLabel(ctx, '低吸', tx, Math.min(PAD_T + plotH - 3, syL + 20), '#30D158');
            }
          }
        }
      }
    }

    /* —— 坐标轴文字 —— */
    var dp = cache.isEtf ? 3 : 2;
    ctx.font = D.font(11, 400); ctx.textBaseline = 'alphabetic';
    for (r = 0; r <= ROWS; r++) {
      var ratio = 1 - r / ROWS, ly = PAD_T + (r / ROWS) * plotH + (r === 0 ? 13 : -5);
      ctx.fillStyle = P.priceText; ctx.textAlign = 'left';
      ctx.fillText(hasPrice ? (minP + ratio * rangeP).toFixed(dp) : '-', D.PAD_X, ly);
    }
    D.timeAxis(ctx, W, H - 6);

    meta = { minP: minP, rangeP: rangeP, plotH: plotH };
  }

  function drawOver(ctx, ch) {
    var idx = R.Hover.activeIndex();
    var cache = current();
    if (idx === null || !meta || !cache) return false;
    var pt = cache.intraday[idx], x = D.slotX(ch.W, pt.slotIdx);
    D.vline(ch, ctx, x, PAD_T, PAD_T + meta.plotH, P.axis);
    function yP(v) { return PAD_T + (1 - (v - meta.minP) / meta.rangeP) * meta.plotH; }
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
