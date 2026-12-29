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
      if (pt.high > 0 && pt.high > maxP) maxP = pt.high;
      if (pt.low > 0 && pt.low < minP) minP = pt.low;
    }
    var pc = cache.preClose || 0;
    if (pc > 0 && hasPrice) { if (pc < minP) minP = pc; if (pc > maxP) maxP = pc; }

    if (!hasPrice) { minP = 0; maxP = 1; }
    else if (minP === maxP) { minP -= 0.5; maxP += 0.5; }
    else { var ps = maxP - minP; minP -= ps * 0.10; maxP += ps * 0.12; }

    var rangeP = maxP - minP;
    function yP(v) { return PAD_T + (1 - (v - minP) / rangeP) * plotH; }
    function xAt(k) { return D.slotX(W, pts[k].slotIdx); }
    function fitSignalPx(px, pt) {
      if (!(px > 0) || !pt) return 0;
      var hi = pt.high > 0 ? pt.high : pt.price;
      var lo = pt.low > 0 ? pt.low : pt.price;
      if (!(hi > 0) || !(lo > 0)) return px;
      return (px >= lo * 0.99 && px <= hi * 1.01) ? px : 0;
    }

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

      /* —— 分时信号标注（与桌面版 trend-chart 逐字对齐）——
         高抛哨兵：绿色下三角 + 高抛（COLOR58D130 → #30D158）
         低吸潜伏：红色上三角 + 低吸（COLOR3A45FF → #FF453A）
         冲高逃顶：黄色下三角 + 逃顶（#FFD60A）
         逐个画不筛，三角落在「触发那一刻」的锁存价上；ETF 不出信号。 */
      var hlSig = cache.hl;
      if (!cache.isEtf && hlSig && (hlSig.highTrigger || hlSig.lowTrigger || hlSig.topTrigger)) {
        for (i = 0; i < n; i++) {
          var sx = xAt(i), tx = Math.max(D.PAD_X + 16, Math.min(W - D.PAD_X - 16, sx));
          if (hlSig.highTrigger && hlSig.highTrigger[i]) {
            var sh = fitSignalPx(pts[i].hlHighPx, pts[i]);
            if (!(sh > 0)) sh = pts[i].high > 0 ? pts[i].high : pts[i].price;
            if (sh > 0) {
              var syH = Math.max(PAD_T + 14, yP(sh));
              R.Min1Charts.drawTriangle(ctx, sx, syH, false, '#30D158');
              R.Min1Charts.drawStrokedLabel(ctx, '高抛', tx, Math.max(PAD_T + 10, syH - 13), '#30D158');
            }
          }
          if (hlSig.lowTrigger && hlSig.lowTrigger[i]) {
            var sl = fitSignalPx(pts[i].hlLowPx, pts[i]);
            if (!(sl > 0)) sl = pts[i].low > 0 ? pts[i].low : pts[i].price;
            if (sl > 0) {
              var syL = Math.min(PAD_T + plotH - 14, yP(sl));
              R.Min1Charts.drawTriangle(ctx, sx, syL, true, '#FF453A');
              R.Min1Charts.drawStrokedLabel(ctx, '低吸', tx, Math.min(PAD_T + plotH - 3, syL + 20), '#FF453A');
            }
          }
          if (hlSig.topTrigger && hlSig.topTrigger[i]) {
            var st = fitSignalPx(pts[i].hlTopPx, pts[i]);
            if (!(st > 0)) st = pts[i].high > 0 ? pts[i].high : pts[i].price;
            if (st > 0) {
              var syT = Math.max(PAD_T + 14, yP(st));
              R.Min1Charts.drawTriangle(ctx, sx, syT, false, '#FFD60A');
              R.Min1Charts.drawStrokedLabel(ctx, '逃顶', tx, Math.max(PAD_T + 10, syT - 13), '#FFD60A');
            }
          }
        }
      }
    }

    /* —— 建仓 / 止损价横线（2026-12-17）——
       只在成本价落进当前价格量程时画：这就是用户说的「价格刚好在附近」。
       建仓红线 / 止损绿线，右端小字带深色描边，避免与背景糊在一起。
       量程 minP/maxP 已含 10%/12% 留白，所以「接近」天然有容差。 */
    if (hasPrice && R.Store && R.Store.getCost) {
      var cost = R.Store.getCost(S.selectedCode);
      var lines = [
        { v: cost.e, color: P.up || '#FF453A', label: '建仓' },
        { v: cost.s, color: P.down || '#30D158', label: '止损' }
      ];
      var lineTop = PAD_T, lineBottom = PAD_T + plotH;
      for (var li = 0; li < lines.length; li++) {
        var lv = lines[li].v;
        if (!(lv > 0) || lv < minP || lv > maxP) continue;
        var ly = Math.max(lineTop + 1, Math.min(lineBottom - 1, yP(lv)));
        var yy = ch.snap(ly);
        ctx.save();
        ctx.strokeStyle = lines[li].color;
        ctx.lineWidth = Math.max(ch.hair, 1.2);
        ctx.globalAlpha = .92;
        ctx.beginPath(); ctx.moveTo(D.PAD_X, yy); ctx.lineTo(W - D.PAD_X, yy); ctx.stroke();
        /* 右端标注：贴右缘、垂直居中于线，深色描边cheap */
        ctx.globalAlpha = 1;
        ctx.font = D.font(10, 700);
        ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round'; ctx.lineWidth = 3;
        ctx.strokeStyle = '#141416';
        ctx.strokeText(lines[li].label, W - D.PAD_X - 2, yy - 7);
        ctx.fillStyle = lines[li].color;
        ctx.fillText(lines[li].label, W - D.PAD_X - 2, yy - 7);
        ctx.restore();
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
