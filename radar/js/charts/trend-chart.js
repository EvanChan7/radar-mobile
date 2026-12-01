/* ============================================================
   charts/trend-chart.js · 移动端分时主图（融入通达信 BS 主图指标）
   股价（纯白高对比） / VWAP 均价（黄） / 明+暗主力（低透蓝） / 明主力（低透紫）
   叠加：通达信 压力线/支撑线（柔和虚线） + 低吸/加仓/尝试买/卖出/减仓/尝试卖/拉/冲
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

  function pillBox(ctx, cx, cy, text, bgColor, textColor, dotColor) {
    ctx.font = D.font(9, 600);
    var tw = ctx.measureText(text).width;
    var pw = tw + 8, ph = 13;
    var x = Math.round(cx - pw / 2);
    var y = Math.round(cy - ph / 2);
    ctx.fillStyle = bgColor;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, pw, ph, 4);
    else ctx.rect(x, y, pw, ph);
    ctx.fill();
    if (dotColor) {
      ctx.strokeStyle = dotColor;
      ctx.lineWidth = 0.75;
      ctx.stroke();
    }
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy + 0.5);
    ctx.textBaseline = 'alphabetic';
  }

  function drawBase(ctx, ch) {
    meta = null;
    var cache = current();
    if (!cache) return;
    var pts = cache.intraday, n = pts.length, W = ch.W, H = ch.H;
    var plotH = H - PAD_T - PAD_B;
    var hasFlow = cache.hasFlow;
    /* 暗盘线只认东财真值：没有真值就不画，绝不画一条脱离真值的估算曲线 */
    var hasDark = !!(cache.darkInfo && cache.darkInfo.mode === 'truth');
    var i;

    /* —— 通达信分时 BS 指标计算（同步缓存供 HUD 悬停读取） —— */
    var quote = (S.quotesMap && S.quotesMap[cache.code]) || {};
    var tdx = (!cache.isEtf && R.TdxBs && R.TdxBs.compute) ? R.TdxBs.compute(cache, quote) : null;
    cache._tdxBs = tdx;

    /* —— 量程：价格含 VWAP / 昨收 / 支撑压力线 —— */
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
    if (tdx && hasPrice) {
      if (tdx.resist > 0) { if (tdx.resist > maxP) maxP = tdx.resist; if (tdx.resist < minP) minP = tdx.resist; }
      if (tdx.support > 0) { if (tdx.support < minP) minP = tdx.support; if (tdx.support > maxP) maxP = tdx.support; }
    }

    if (!hasPrice) { minP = 0; maxP = 1; }
    else if (minP === maxP) { minP -= 0.5; maxP += 0.5; }
    else { var ps = maxP - minP; minP -= ps * 0.10; maxP += ps * 0.12; }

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

    /* —— 通达信压力线 / 支撑线（细虚线克制叠加，避免抢夺曲线焦点） —— */
    var dp = cache.isEtf ? 3 : 2;
    if (tdx && hasPrice) {
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.lineWidth = 0.85;
      if (tdx.resist > 0) {
        var yr = ch.snap(yP(tdx.resist));
        ctx.strokeStyle = 'rgba(255, 79, 129, 0.36)';
        ctx.beginPath(); ctx.moveTo(D.PAD_X, yr); ctx.lineTo(W - D.PAD_X, yr); ctx.stroke();
      }
      if (tdx.support > 0) {
        var ys = ch.snap(yP(tdx.support));
        ctx.strokeStyle = 'rgba(48, 209, 88, 0.36)';
        ctx.beginPath(); ctx.moveTo(D.PAD_X, ys); ctx.lineTo(W - D.PAD_X, ys); ctx.stroke();
      }
      ctx.restore();
    }

    /* —— 曲线层次（主力线低透细线 → VWAP 黄色细线 → 股价白色主线） ——
       只有首尾两个真值点时（收盘后打开 / 开盘刚进来），线只是从 0 连到终值的插值，
       不代表真实盘中形态：用虚线 + 降透明度说清楚，等采样点攒起来再自动变实线。 */
    var sparse = hasDark && (cache.darkInfo.knots || 0) <= 2;
    if (sparse) { ctx.save(); ctx.setLineDash([4, 4]); ctx.globalAlpha = 0.55; }
    if (hasFlow) {
      D.polyline(ctx, n, xAt, function (k) { return yF(pts[k].mainWan); });
      ctx.strokeStyle = P.main; ctx.lineWidth = 0.95; ctx.stroke();
    }
    if (hasDark) {
      D.polyline(ctx, n, xAt, function (k) { return yF(pts[k].darkWan); });
      ctx.strokeStyle = P.flow; ctx.lineWidth = 1.05; ctx.stroke();
    }
    if (sparse) ctx.restore();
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

      /* 股价线：比均价线（1.1）明确粗一档，但不抢戏 —— 1.85 在高分屏上发糊、糊住了 BS 标记 */
      D.polyline(ctx, n, xAt, function (k) { return yP(pts[k].price); }, function (k) { return !(pts[k].price > 0); });
      ctx.strokeStyle = P.price; ctx.lineWidth = 1.5; ctx.stroke();
    }

    /* —— 坐标轴文字先于 BS 标签绘制，确保买卖点标签永远处于最上层不被数字遮挡 —— */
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

    /* —— 通达信 BS 买卖点 & 拉/冲标记（最上层 + 防重叠错层排布） —— */
    if (tdx && tdx.markers && tdx.markers.length && hasPrice) {
      var placedLow = [], placedHigh = [];
      for (i = 0; i < tdx.markers.length; i++) {
        var m = tdx.markers[i];
        var dotX = xAt(m.i);
        var pillX = Math.max(22, Math.min(W - 22, dotX));
        var my = yP(pts[m.i].price > 0 ? pts[m.i].price : m.price);

        if (m.side === 'mid') {
          ctx.fillStyle = P.surface || '#1C1C1E';
          ctx.beginPath(); ctx.arc(dotX, my, 4, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = m.color;
          ctx.beginPath(); ctx.arc(dotX, my, 2.3, 0, Math.PI * 2); ctx.fill();
          ctx.font = D.font(9, 700);
          ctx.textAlign = 'center';
          ctx.fillText(m.label, pillX, Math.max(PAD_T + 10, my - 8));
          continue;
        }

        var isLow = (m.side === 'low');
        var list = isLow ? placedLow : placedHigh;
        var rowShift = 0, clash = true;
        while (clash && rowShift < 4) {
          clash = false;
          for (var j = 0; j < list.length; j++) {
            if (list[j].row === rowShift && Math.abs(list[j].x - pillX) < 36) {
              rowShift++;
              clash = true;
              break;
            }
          }
        }
        list.push({ x: pillX, row: rowShift });

        var anchorY = isLow
          ? Math.min(PAD_T + plotH - 9, my + 12 + rowShift * 14)
          : Math.max(PAD_T + 9, my - 12 - rowShift * 14);

        /* 细引导线从真实曲线坐标 (dotX, my) 连向防裁切胶囊 (pillX, anchorY) */
        ctx.strokeStyle = m.color;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 0.8;
        ctx.beginPath(); ctx.moveTo(dotX, my); ctx.lineTo(pillX, anchorY); ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.fillStyle = P.surface || '#1C1C1E';
        ctx.beginPath(); ctx.arc(dotX, my, 3.8, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = m.color;
        ctx.beginPath(); ctx.arc(dotX, my, 2.2, 0, Math.PI * 2); ctx.fill();

        pillBox(
          ctx, pillX, anchorY, m.label,
          'rgba(28, 28, 30, 0.94)',
          m.color,
          'rgba(255, 255, 255, 0.16)'
        );
      }

      /* 压力 / 支撑内嵌微标签 + 远离均价警示 */
      ctx.font = D.font(9, 500);
      ctx.textAlign = 'center';
      if (tdx.resist > 0) {
        var yrL = yP(tdx.resist);
        ctx.fillStyle = 'rgba(255, 110, 150, 0.65)';
        ctx.fillText('压 ' + tdx.resist.toFixed(dp), W * 0.5, Math.max(PAD_T + 9, yrL - 4));
      }
      if (tdx.support > 0) {
        var ysL = yP(tdx.support);
        ctx.fillStyle = 'rgba(72, 224, 118, 0.65)';
        ctx.fillText('撑 ' + tdx.support.toFixed(dp), W * 0.5, Math.min(PAD_T + plotH - 3, ysL + 10));
      }
      if (tdx.awayUp || tdx.awayDown) {
        ctx.font = D.font(10, 600);
        ctx.textAlign = 'center';
        ctx.fillStyle = tdx.awayUp ? '#FF7AA2' : '#30D158';
        ctx.fillText(tdx.awayUp ? '↑远离均价' : '↓远离均价', W * 0.5, PAD_T + 10);
      }
    }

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
    if (meta.hasFlow) D.dot(ctx, x, yF(pt.mainWan), '#BF5AF2');
    if (meta.hasDark) D.dot(ctx, x, yF(pt.darkWan), '#0A84FF');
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
