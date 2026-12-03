/* ============================================================
   charts/trend-chart.js · 移动端分时主图
   股价（纯白高对比） / VWAP 均价（黄） / 主力资金 1 分钟柱状图（红流入/绿流出，0 轴居中）
   左轴 = 价格，右轴 = 主力资金 1 分钟净额（万元）
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, D = R.Draw, P = R.Palette;
  var PAD_T = 16, PAD_B = 24, ROWS = 4;
  /* UI 样式验收开关：false 使用真实数据 */
  var USE_FLOW_DEMO = false;
  var meta = null;

  function demoMinDark(i) {
    /* 构造有流入（正）与流出（负）的 1 分钟柱状图演示序列（单位：万元） */
    return Math.round(Math.sin(i / 14) * 320 + Math.cos(i / 5) * 140);
  }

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
    var hasDark = USE_FLOW_DEMO || !!(cache.darkInfo && cache.darkInfo.mode === 'truth');
    var i;

    /* —— 量程：价格含 VWAP / 昨收；主力资金以 0 轴为中心对称 —— */
    var minP = Infinity, maxP = -Infinity, hasPrice = false, maxAbsF = 0;
    for (i = 0; i < n; i++) {
      var pt = pts[i];
      if (pt.price > 0) { hasPrice = true; if (pt.price < minP) minP = pt.price; if (pt.price > maxP) maxP = pt.price; }
      if (pt.vwap > 0) { if (pt.vwap < minP) minP = pt.vwap; if (pt.vwap > maxP) maxP = pt.vwap; }
      if (hasDark) {
        var fVal = USE_FLOW_DEMO ? demoMinDark(i) : (pt.minDarkWan || 0);
        var mv = Math.abs(fVal);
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

    /* —— 主力资金 1 分钟柱状图（红流入 / 绿流出，0 轴居中，低透明不抢股价主线） —— */
    if (hasDark) {
      var barW = Math.max(1.2, ((W - 2 * D.PAD_X) / 241) * 0.72);
      var y0 = yF(0);
      for (i = 0; i < n; i++) {
        var val = USE_FLOW_DEMO ? demoMinDark(i) : (pts[i].minDarkWan || 0);
        if (val === 0) continue;
        var bx = xAt(i) - barW / 2;
        var y1 = yF(val);
        ctx.fillStyle = val > 0 ? 'rgba(255, 69, 58, 0.24)' : 'rgba(48, 209, 88, 0.24)';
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
            var syH = Math.max(PAD_T + 14, pySig);
            R.Min1Charts.drawTriangle(ctx, sx, syH, false, '#FF453A');
            if (sx - lastHX >= 28) {
              lastHX = sx;
              R.Min1Charts.drawStrokedLabel(ctx, '高抛', tx, Math.max(PAD_T + 10, syH - 13), '#FF453A');
            }
          }
          if (sg.low) {
            var syL = Math.min(PAD_T + plotH - 14, pySig);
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
      var mf = USE_FLOW_DEMO ? demoMinDark(idx) : (pt.minDarkWan || 0);
      D.dot(ctx, x, yF(mf), mf >= 0 ? '#FF453A' : '#30D158');
    }
    if (pt.price > 0) D.dot(ctx, x, yP(pt.price), P.price);
    D.timePill(ctx, ch.W, ch.H, x, pt.time);
  }

  R.TrendChart = {
    isDemo: function () { return USE_FLOW_DEMO; },
    demoAt: function (idx) { return demoMinDark(idx); },
    init: function (el) {
      var ch = R.Charts.create({ el: el, drawBase: drawBase, drawOver: drawOver });
      R.Hover.link(ch);
      return ch;
    }
  };
})(window.Radar);
