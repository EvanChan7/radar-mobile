/* ============================================================
   charts/trend-chart.js · 移动端分时主图
   股价（橙） / VWAP 均价（白） / 主力净流入含暗盘（蓝） / 明盘主力（紫）
   左轴 = 价格，右轴 = 资金（万元）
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
    var hasFlow = cache.hasFlow;
    var hasDark = hasFlow || !!(cache.darkInfo && cache.darkInfo.mode === 'truth');
    var i;

    /* —— 量程：价格含 VWAP / 昨收；资金含 0 轴与两条线 —— */
    var minP = Infinity, maxP = -Infinity, hasPrice = false, minF = 0, maxF = 0;
    for (i = 0; i < n; i++) {
      var pt = pts[i];
      if (pt.price > 0) { hasPrice = true; if (pt.price < minP) minP = pt.price; if (pt.price > maxP) maxP = pt.price; }
      if (pt.vwap > 0) { if (pt.vwap < minP) minP = pt.vwap; if (pt.vwap > maxP) maxP = pt.vwap; }
      if (hasDark) {
        if (pt.darkWan < minF) minF = pt.darkWan; if (pt.darkWan > maxF) maxF = pt.darkWan;
        if (hasFlow) {
          if (pt.mainWan < minF) minF = pt.mainWan; if (pt.mainWan > maxF) maxF = pt.mainWan;
        }
      }
    }
    var pc = cache.preClose || 0;
    if (pc > 0 && hasPrice) { if (pc < minP) minP = pc; if (pc > maxP) maxP = pc; }

    if (!hasPrice) { minP = 0; maxP = 1; }
    else if (minP === maxP) { minP -= 0.5; maxP += 0.5; }
    else { var ps = maxP - minP; minP -= ps * 0.06; maxP += ps * 0.08; }

    if (minF === maxF) { minF -= 1000; maxF += 1000; }
    else {
      var fs = maxF - minF;
      if (maxF <= 0) { maxF = 0; minF -= fs * 0.05; }
      else if (minF >= 0) { minF = 0; maxF += fs * 0.05; }
      else { minF -= fs * 0.05; maxF += fs * 0.05; }
    }
    var rangeP = maxP - minP, rangeF = maxF - minF;
    function yP(v) { return PAD_T + (1 - (v - minP) / rangeP) * plotH; }
    function yF(v) { return PAD_T + (1 - (v - minF) / rangeF) * plotH; }
    function xAt(k) { return D.slotX(W, pts[k].slotIdx); }

    /* —— 网格 —— */
    var r;
    for (r = 0; r <= ROWS; r++) D.hline(ch, ctx, PAD_T + (r / ROWS) * plotH, D.PAD_X, W - D.PAD_X, P.grid);
    for (r = 1; r <= 3; r++) D.vline(ch, ctx, D.slotX(W, r * 60), PAD_T, PAD_T + plotH, P.grid);
    if (hasDark && minF < 0 && maxF > 0) D.hline(ch, ctx, yF(0), D.PAD_X, W - D.PAD_X, P.zero);

    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    /* —— 曲线（VWAP → 明盘 → 含暗盘 → 股价） —— */
    if (hasPrice) {
      D.polyline(ctx, n, xAt, function (k) { return yP(pts[k].vwap); }, function (k) { return !(pts[k].vwap > 0); });
      ctx.strokeStyle = P.vwap; ctx.lineWidth = 1; ctx.stroke();
    }
    if (hasFlow) {
      D.polyline(ctx, n, xAt, function (k) { return yF(pts[k].mainWan); });
      ctx.strokeStyle = P.main; ctx.lineWidth = 1.5; ctx.stroke();
    }
    if (hasDark) {
      D.polyline(ctx, n, xAt, function (k) { return yF(pts[k].darkWan); });
      ctx.strokeStyle = P.flow; ctx.lineWidth = 1.75; ctx.stroke();
    }
    if (hasPrice) {
      /* 股价线下方黄色不透明度渐变填充，突出分时主线 */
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
        grad.addColorStop(0, 'rgba(255, 159, 10, 0.22)');
        grad.addColorStop(0.65, 'rgba(255, 159, 10, 0.06)');
        grad.addColorStop(1, 'rgba(255, 159, 10, 0)');
        ctx.fillStyle = grad;
        ctx.fill();
      }

      D.polyline(ctx, n, xAt, function (k) { return yP(pts[k].price); }, function (k) { return !(pts[k].price > 0); });
      ctx.strokeStyle = P.price; ctx.lineWidth = 1.75; ctx.stroke();
    }

    /* —— 坐标轴文字：左价格（橙）/ 右资金（蓝） —— */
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

    meta = { minP: minP, rangeP: rangeP, minF: minF, rangeF: rangeF, hasFlow: hasFlow, hasDark: hasDark, plotH: plotH };
  }

  function drawOver(ctx, ch) {
    var idx = R.Hover.activeIndex();
    var cache = current();
    if (idx === null || !meta || !cache) return false;
    var pt = cache.intraday[idx], x = D.slotX(ch.W, pt.slotIdx);
    D.vline(ch, ctx, x, PAD_T, PAD_T + meta.plotH, P.axis);
    function yP(v) { return PAD_T + (1 - (v - meta.minP) / meta.rangeP) * meta.plotH; }
    function yF(v) { return PAD_T + (1 - (v - meta.minF) / meta.rangeF) * meta.plotH; }
    if (meta.hasFlow) D.dot(ctx, x, yF(pt.mainWan), P.main);
    if (meta.hasDark) D.dot(ctx, x, yF(pt.darkWan), P.flow);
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
