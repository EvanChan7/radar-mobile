/* ============================================================
   charts/min1-charts.js · 1 分钟分时 K 线主图 & 三大修正版副图
   主图：1 分钟蜡烛图 + VWAP 均价线 + 03_高抛哨兵信号标记
   副图1：02_低吸潜伏
   副图2：01_现均差（现价乖离 % 柱状图 + 零轴）
   副图3：03_高抛哨兵（柱状图 + 衰减线 + 零轴）
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, D = R.Draw, P = R.Palette;
  var PAD_T = 14, PAD_B = 20, SUB_PAD_T = 8, SUB_PAD_B = 6;
  var mainMeta = null;
  var subMetas = { low: null, diff: null, high: null };

  function getMin1Data() {
    var cache = S.seriesCache[S.selectedCode];
    if (!cache || !cache.intraday || !cache.intraday.length) return null;
    if (!R.Min1Ind) return null;

    var intraday = cache.intraday;
    var k1 = cache.kline1m;
    var bars = intraday;
    var sig = intraday.length + '|' + (intraday[intraday.length - 1].price || 0) + '|' + (intraday[intraday.length - 1].vol || 0) + '|' + (k1 ? k1.length : 0);

    if (!cache._min1Res || cache._min1Sig !== sig) {
      if (k1 && k1.length > intraday.length) {
        var lastDate = intraday[intraday.length - 1].date || '';
        var hist = [];
        for (var i = 0; i < k1.length; i++) {
          if (!lastDate || (k1[i].date && k1[i].date < lastDate)) hist.push(k1[i]);
        }
        bars = hist.concat(intraday);
      }
      var res = R.Min1Ind.compute(bars);
      var offset = bars.length - intraday.length;
      cache._min1Res = {
        intraday: intraday,
        offset: offset,
        res: res
      };
      cache._min1Sig = sig;
    }
    return cache._min1Res;
  }

  /* —— 1 分主图（蜡烛 + VWAP + 高抛哨兵标记） —— */
  function drawMainBase(ctx, ch) {
    mainMeta = null;
    var data = getMin1Data();
    if (!data || !data.res) return;
    var pts = data.intraday, n = pts.length, off = data.offset, res = data.res;
    var W = ch.W, H = ch.H, plotH = H - PAD_T - PAD_B;
    var i;

    var minP = Infinity, maxP = -Infinity, hasPrice = false;
    for (i = 0; i < n; i++) {
      var pt = pts[i];
      var hi = pt.high > 0 ? pt.high : pt.price;
      var lo = pt.low > 0 ? pt.low : pt.price;
      var vw = res.vwap[off + i];
      if (hi > 0) { hasPrice = true; if (hi > maxP) maxP = hi; }
      if (lo > 0) { hasPrice = true; if (lo < minP) minP = lo; }
      if (vw > 0) { if (vw > maxP) maxP = vw; if (vw < minP) minP = vw; }
    }
    if (!hasPrice) { minP = 0; maxP = 1; }
    else if (minP === maxP) { minP -= 0.5; maxP += 0.5; }
    else { var ps = maxP - minP; minP -= ps * 0.10; maxP += ps * 0.14; }

    var rangeP = maxP - minP;
    function yP(v) { return PAD_T + (1 - (v - minP) / rangeP) * plotH; }
    function xAt(k) { return D.slotX(W, pts[k].slotIdx); }

    /* 网格 */
    var r;
    for (r = 0; r <= 4; r++) D.hline(ch, ctx, PAD_T + (r / 4) * plotH, D.PAD_X, W - D.PAD_X, P.grid);
    for (r = 1; r <= 3; r++) D.vline(ch, ctx, D.slotX(W, r * 60), PAD_T, PAD_T + plotH, P.grid);

    /* 蜡烛图 */
    var bw = Math.max(1.4, ((W - 2 * D.PAD_X) / 241) * 0.68);
    var halfW = bw / 2;
    for (i = 0; i < n; i++) {
      var p = pts[i];
      var c = p.price;
      if (!(c > 0)) continue;
      var o = p.open > 0 ? p.open : c;
      var h = p.high > 0 ? p.high : Math.max(o, c);
      var l = p.low > 0 ? p.low : Math.min(o, c);
      var x = xAt(i);
      var isUp = c >= o;
      var col = isUp ? '#FF453A' : '#30D158';
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, yP(h));
      ctx.lineTo(x, yP(l));
      ctx.stroke();
      var yo = yP(o), yc = yP(c);
      var top = Math.min(yo, yc), bh = Math.max(1.2, Math.abs(yc - yo));
      ctx.fillRect(x - halfW, top, bw, bh);
    }

    /* VWAP 均价线 */
    D.polyline(ctx, n, xAt, function (k) { return yP(res.vwap[off + k]); }, function (k) { return !(res.vwap[off + k] > 0); });
    ctx.strokeStyle = P.vwap; ctx.lineWidth = 1.1; ctx.stroke();

    /* 高抛哨兵主图信号标记 */
    var lastPillX = -999;
    for (i = 0; i < n; i++) {
      var idx = off + i;
      if (!res.highTrigger[idx]) continue;
      var sx = xAt(i);
      var sh = pts[i].high > 0 ? pts[i].high : pts[i].price;
      var sy = yP(sh);
      /* 绿色向下三角标记 */
      ctx.fillStyle = '#30D158';
      ctx.beginPath();
      ctx.moveTo(sx, sy - 3);
      ctx.lineTo(sx - 3.5, sy - 9);
      ctx.lineTo(sx + 3.5, sy - 9);
      ctx.closePath();
      ctx.fill();
      if (sx - lastPillX >= 28) {
        lastPillX = sx;
        ctx.font = D.font(9, 600);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#30D158';
        ctx.fillText('高抛', Math.max(16, Math.min(W - 16, sx)), Math.max(PAD_T + 9, sy - 12));
      }
    }

    /* 坐标轴 */
    var cache = S.seriesCache[S.selectedCode];
    var dp = (cache && cache.isEtf) ? 3 : 2;
    ctx.font = D.font(11, 400); ctx.textBaseline = 'alphabetic';
    for (r = 0; r <= 4; r++) {
      var ratio = 1 - r / 4, ly = PAD_T + (r / 4) * plotH + (r === 0 ? 12 : -4);
      ctx.fillStyle = P.priceText; ctx.textAlign = 'left';
      ctx.fillText((minP + ratio * rangeP).toFixed(dp), D.PAD_X, ly);
    }
    D.timeAxis(ctx, W, H - 5);

    mainMeta = { minP: minP, rangeP: rangeP, plotH: plotH };
  }

  function drawMainOver(ctx, ch) {
    var idx = R.Hover.activeIndex();
    var data = getMin1Data();
    if (idx === null || !mainMeta || !data || idx >= data.intraday.length) return false;
    var pt = data.intraday[idx], x = D.slotX(ch.W, pt.slotIdx);
    D.vline(ch, ctx, x, PAD_T, PAD_T + mainMeta.plotH, P.axis);
    var y = PAD_T + (1 - (pt.price - mainMeta.minP) / mainMeta.rangeP) * mainMeta.plotH;
    if (pt.price > 0) D.dot(ctx, x, y, P.price);
    D.timePill(ctx, ch.W, ch.H, x, pt.time);
  }

  /* —— 副图 1：02_低吸潜伏 —— */
  function drawLowBase(ctx, ch) {
    subMetas.low = null;
    var data = getMin1Data();
    if (!data || !data.res) return;
    var pts = data.intraday, n = pts.length, off = data.offset, vals = data.res.lowVal;
    var W = ch.W, H = ch.H, plotH = H - SUB_PAD_T - SUB_PAD_B;
    var i, maxV = 0;
    for (i = 0; i < n; i++) {
      var v = vals[off + i] || 0;
      if (v > maxV) maxV = v;
    }
    if (maxV <= 0) maxV = 1;
    else maxV *= 1.15;

    function yV(v) { return SUB_PAD_T + (1 - v / maxV) * plotH; }
    function xAt(k) { return D.slotX(W, pts[k].slotIdx); }

    D.hline(ch, ctx, yV(0), D.PAD_X, W - D.PAD_X, P.zero);
    for (i = 1; i <= 3; i++) D.vline(ch, ctx, D.slotX(W, i * 60), SUB_PAD_T, SUB_PAD_T + plotH, P.grid);

    var bw = Math.max(1.5, ((W - 2 * D.PAD_X) / 241) * 0.72);
    var y0 = yV(0);
    ctx.fillStyle = '#FF453A';
    for (i = 0; i < n; i++) {
      var v2 = vals[off + i] || 0;
      if (!(v2 > 0)) continue;
      var y1 = yV(v2);
      ctx.fillRect(xAt(i) - bw / 2, y1, bw, Math.max(1.5, y0 - y1));
    }

    D.polyline(ctx, n, xAt, function (k) { return yV(vals[off + k] || 0); });
    ctx.strokeStyle = 'rgba(255, 69, 58, 0.85)'; ctx.lineWidth = 1; ctx.stroke();

    ctx.font = D.font(10, 400); ctx.fillStyle = P.priceText; ctx.textAlign = 'left';
    ctx.fillText(maxV.toFixed(2), D.PAD_X, SUB_PAD_T + 9);

    subMetas.low = { maxV: maxV, plotH: plotH };
  }

  function drawLowOver(ctx, ch) {
    var idx = R.Hover.activeIndex();
    var data = getMin1Data();
    if (idx === null || !subMetas.low || !data || idx >= data.intraday.length) return false;
    var pt = data.intraday[idx], x = D.slotX(ch.W, pt.slotIdx);
    D.vline(ch, ctx, x, SUB_PAD_T, SUB_PAD_T + subMetas.low.plotH, P.axis);
    var v = data.res.lowVal[data.offset + idx] || 0;
    var y = SUB_PAD_T + (1 - v / subMetas.low.maxV) * subMetas.low.plotH;
    D.dot(ctx, x, y, '#FF453A');
  }

  /* —— 副图 2：01_现均差 —— */
  function drawDiffBase(ctx, ch) {
    subMetas.diff = null;
    var data = getMin1Data();
    if (!data || !data.res) return;
    var pts = data.intraday, n = pts.length, off = data.offset, vals = data.res.bias;
    var W = ch.W, H = ch.H, plotH = H - SUB_PAD_T - SUB_PAD_B;
    var i, maxAbs = 0;
    for (i = 0; i < n; i++) {
      var av = Math.abs(vals[off + i] || 0);
      if (av > maxAbs) maxAbs = av;
    }
    if (maxAbs <= 0) maxAbs = 1;
    else maxAbs *= 1.15;

    function yV(v) { return SUB_PAD_T + (1 - (v + maxAbs) / (2 * maxAbs)) * plotH; }
    function xAt(k) { return D.slotX(W, pts[k].slotIdx); }

    var y0 = yV(0);
    D.hline(ch, ctx, y0, D.PAD_X, W - D.PAD_X, P.zero);
    for (i = 1; i <= 3; i++) D.vline(ch, ctx, D.slotX(W, i * 60), SUB_PAD_T, SUB_PAD_T + plotH, P.grid);

    var bw = Math.max(1.2, ((W - 2 * D.PAD_X) / 241) * 0.72);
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

  /* —— 副图 3：03_高抛哨兵 —— */
  function drawHighBase(ctx, ch) {
    subMetas.high = null;
    var data = getMin1Data();
    if (!data || !data.res) return;
    var pts = data.intraday, n = pts.length, off = data.offset, vals = data.res.highVal;
    var W = ch.W, H = ch.H, plotH = H - SUB_PAD_T - SUB_PAD_B;
    var i, maxV = 0;
    for (i = 0; i < n; i++) {
      var v = vals[off + i] || 0;
      if (v > maxV) maxV = v;
    }
    if (maxV <= 0) maxV = 1;
    else maxV *= 1.15;

    function yV(v) { return SUB_PAD_T + (1 - v / maxV) * plotH; }
    function xAt(k) { return D.slotX(W, pts[k].slotIdx); }

    D.hline(ch, ctx, yV(0), D.PAD_X, W - D.PAD_X, P.zero);
    for (i = 1; i <= 3; i++) D.vline(ch, ctx, D.slotX(W, i * 60), SUB_PAD_T, SUB_PAD_T + plotH, P.grid);

    var bw = Math.max(1.5, ((W - 2 * D.PAD_X) / 241) * 0.72);
    var y0 = yV(0);
    ctx.fillStyle = '#30D158';
    for (i = 0; i < n; i++) {
      var v2 = vals[off + i] || 0;
      if (!(v2 > 0)) continue;
      var y1 = yV(v2);
      ctx.fillRect(xAt(i) - bw / 2, y1, bw, Math.max(1.5, y0 - y1));
    }

    D.polyline(ctx, n, xAt, function (k) { return yV(vals[off + k] || 0); });
    ctx.strokeStyle = 'rgba(48, 209, 88, 0.85)'; ctx.lineWidth = 1; ctx.stroke();

    ctx.font = D.font(10, 400); ctx.fillStyle = P.priceText; ctx.textAlign = 'left';
    ctx.fillText(maxV.toFixed(2), D.PAD_X, SUB_PAD_T + 9);

    subMetas.high = { maxV: maxV, plotH: plotH };
  }

  function drawHighOver(ctx, ch) {
    var idx = R.Hover.activeIndex();
    var data = getMin1Data();
    if (idx === null || !subMetas.high || !data || idx >= data.intraday.length) return false;
    var pt = data.intraday[idx], x = D.slotX(ch.W, pt.slotIdx);
    D.vline(ch, ctx, x, SUB_PAD_T, SUB_PAD_T + subMetas.high.plotH, P.axis);
    var v = data.res.highVal[data.offset + idx] || 0;
    var y = SUB_PAD_T + (1 - v / subMetas.high.maxV) * subMetas.high.plotH;
    D.dot(ctx, x, y, '#30D158');
  }

  function make(el, drawBase, drawOver) {
    var ch = R.Charts.create({ el: el, drawBase: drawBase, drawOver: drawOver, deps: ['intraday', 'min1'] });
    R.Hover.link(ch);
    return ch;
  }

  R.Min1Charts = {
    initMain: function (el) { return make(el, drawMainBase, drawMainOver); },
    initLow: function (el) { return make(el, drawLowBase, drawLowOver); },
    initDiff: function (el) { return make(el, drawDiffBase, drawDiffOver); },
    initHigh: function (el) { return make(el, drawHighBase, drawHighOver); },
    getData: getMin1Data
  };
})(window.Radar);
