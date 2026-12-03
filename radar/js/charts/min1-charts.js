/* ============================================================
   charts/min1-charts.js · 1 分钟分时 K 线主图 & 副图
   主图：1 分钟蜡烛图 + VWAP 均价线 + 高抛(红)/低吸(绿)带描边信号标记
   副图1：高抛低吸（高抛红 / 低吸绿 / 重叠紫）
   副图2：现均差（现价乖离 % 红绿柱状图 + 零轴）
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, D = R.Draw, P = R.Palette;
  var PAD_T = 14, PAD_B = 20, SUB_PAD_T = 8, SUB_PAD_B = 6;
  /* UI 样式验收开关：false 使用真实数据 */
  var USE_MIN1_DEMO = false;
  var demoCache = null;
  var mainMeta = null;
  var subMetas = { highLow: null, diff: null };

  function slotToHHMM(slot) {
    var mins = slot <= 120 ? (9 * 60 + 30 + slot) : (13 * 60 + (slot - 120));
    var h = Math.floor(mins / 60), m = mins % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }

  function buildDemoData() {
    if (demoCache) return demoCache;
    var n = 241, intraday = [], i;
    var vwap = new Array(n), bias = new Array(n), diff = new Array(n);
    var lowVal = new Array(n), lowTrigger = new Array(n);
    var highVal = new Array(n), highTrigger = new Array(n);
    var base = 12.40, cumAmt = 0, cumVol = 0;

    for (i = 0; i < n; i++) {
      /* 构造有明确波峰（高抛）与波谷（低吸）的 241 根 1 分钟 K 线 */
      var wave = Math.sin(i / 22) * 0.28 + Math.sin(i / 7) * 0.08 + (i / n) * 0.14;
      var c = +(base + wave).toFixed(2);
      var prevC = i > 0 ? intraday[i - 1].price : base;
      var o = +(prevC + Math.sin(i * 1.7) * 0.015).toFixed(2);
      var h = +(Math.max(o, c) + 0.02 + Math.abs(Math.cos(i)) * 0.02).toFixed(2);
      var l = +(Math.min(o, c) - 0.02 - Math.abs(Math.sin(i)) * 0.02).toFixed(2);
      var vol = Math.round(800 + Math.abs(Math.sin(i / 10)) * 1400);
      cumVol += vol * 100;
      cumAmt += c * vol * 100;
      var vw = cumAmt / cumVol;

      intraday.push({
        date: '2026-12-03', time: slotToHHMM(i), slotIdx: i,
        open: o, price: c, high: h, low: l, vol: vol, amt: c * vol * 100, vwap: vw
      });
      vwap[i] = vw;
      diff[i] = c - vw;
      bias[i] = (diff[i] / vw) * 100;
      lowVal[i] = 0; lowTrigger[i] = false;
      highVal[i] = 0; highTrigger[i] = false;
    }

    /* 高抛信号（波峰） */
    [35, 195].forEach(function (idx) {
      highTrigger[idx] = true;
      highVal[idx] = 0.85;
      if (idx + 1 < n) highVal[idx + 1] = 0.48;
      if (idx + 2 < n) highVal[idx + 2] = 0.28;
      if (idx + 3 < n) highVal[idx + 3] = 0.16;
      if (idx + 4 < n) highVal[idx + 4] = 0.08;
    });

    /* 低吸信号（波谷） */
    [98, 162].forEach(function (idx) {
      lowTrigger[idx] = true;
      for (var k = 0; k < 5 && idx + k < n; k++) {
        lowVal[idx + k] = 0.72 - k * 0.10;
      }
    });

    /* 构造一段高抛与低吸重叠区间（用于验证紫色重叠显示） */
    for (var ov = 196; ov <= 198; ov++) {
      lowVal[ov] = 0.36;
    }

    demoCache = {
      intraday: intraday,
      offset: 0,
      res: {
        todayStart: 0,
        vwap: vwap,
        diff: diff,
        bias: bias,
        lowVal: lowVal,
        lowTrigger: lowTrigger,
        highVal: highVal,
        highTrigger: highTrigger
      }
    };
    return demoCache;
  }

  function getMin1Data() {
    if (USE_MIN1_DEMO) return buildDemoData();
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
      cache._min1Res = { intraday: intraday, offset: offset, res: res };
      cache._min1Sig = sig;
    }
    return cache._min1Res;
  }

  /* 与 chart-kit 的 D.slotX 共用同一套槽位映射，保证所有副图竖向严格对齐且首尾不裁切 */
  function xMapper(W) {
    var bw = Math.max(1.4, ((W - 2 * D.PAD_X) / 241) * 0.68);
    return {
      bw: bw,
      xAt: function (slotIdx) { return D.slotX(W, slotIdx); }
    };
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

  /* —— 1 分主图（蜡烛 + VWAP + 高抛/低吸带描边信号标记） —— */
  function drawMainBase(ctx, ch) {
    mainMeta = null;
    var data = getMin1Data();
    if (!data || !data.res) return;
    var pts = data.intraday, n = pts.length, off = data.offset, res = data.res;
    var W = ch.W, H = ch.H, plotH = H - PAD_T - PAD_B;
    var xm = xMapper(W), bw = xm.bw, halfW = bw / 2;
    function xAt(k) { return xm.xAt(pts[k].slotIdx); }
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
    else { var ps = maxP - minP; minP -= ps * 0.14; maxP += ps * 0.16; }

    var rangeP = maxP - minP;
    function yP(v) { return PAD_T + (1 - (v - minP) / rangeP) * plotH; }

    /* 网格 */
    var r;
    for (r = 0; r <= 4; r++) D.hline(ch, ctx, PAD_T + (r / 4) * plotH, D.PAD_X, W - D.PAD_X, P.grid);
    for (r = 1; r <= 3; r++) D.vline(ch, ctx, xm.xAt(r * 60), PAD_T, PAD_T + plotH, P.grid);

    /* 蜡烛图 */
    for (i = 0; i < n; i++) {
      var p = pts[i], c = p.price;
      if (!(c > 0)) continue;
      var o = p.open > 0 ? p.open : c;
      var h = p.high > 0 ? p.high : Math.max(o, c);
      var l = p.low > 0 ? p.low : Math.min(o, c);
      var x = xAt(i);
      var col = c >= o ? '#FF453A' : '#30D158';
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, yP(h)); ctx.lineTo(x, yP(l)); ctx.stroke();
      var yo = yP(o), yc = yP(c);
      ctx.fillRect(x - halfW, Math.min(yo, yc), bw, Math.max(1.2, Math.abs(yc - yo)));
    }

    /* VWAP 均价线 */
    D.polyline(ctx, n, xAt, function (k) { return yP(res.vwap[off + k]); }, function (k) { return !(res.vwap[off + k] > 0); });
    ctx.strokeStyle = P.vwap; ctx.lineWidth = 1.1; ctx.stroke();

    /* 高抛（红）& 低吸（绿）信号标记（带深色描边，防止与 K 线融合） */
    var lastHighX = -999, lastLowX = -999;
    for (i = 0; i < n; i++) {
      var idx = off + i;
      var sx = xAt(i);
      var tx = Math.max(16, Math.min(W - 16, sx));
      if (res.highTrigger[idx]) {
        var sh = pts[i].high > 0 ? pts[i].high : pts[i].price;
        var syH = Math.max(PAD_T + 14, yP(sh));
        drawTriangle(ctx, sx, syH, false, '#FF453A');
        if (sx - lastHighX >= 28) {
          lastHighX = sx;
          drawStrokedLabel(ctx, '高抛', tx, Math.max(PAD_T + 10, syH - 13), '#FF453A');
        }
      }
      if (res.lowTrigger[idx]) {
        var sl = pts[i].low > 0 ? pts[i].low : pts[i].price;
        var syL = Math.min(PAD_T + plotH - 14, yP(sl));
        drawTriangle(ctx, sx, syL, true, '#30D158');
        if (sx - lastLowX >= 28) {
          lastLowX = sx;
          drawStrokedLabel(ctx, '低吸', tx, Math.min(PAD_T + plotH - 3, syL + 20), '#30D158');
        }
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
    var pt = data.intraday[idx], xm = xMapper(ch.W), x = xm.xAt(pt.slotIdx);
    D.vline(ch, ctx, x, PAD_T, PAD_T + mainMeta.plotH, P.axis);
    var y = PAD_T + (1 - (pt.price - mainMeta.minP) / mainMeta.rangeP) * mainMeta.plotH;
    if (pt.price > 0) D.dot(ctx, x, y, P.price);
    D.timePill(ctx, ch.W, ch.H, x, pt.time);
  }

  /* —— 合并副图：高抛低吸（低吸绿 / 高抛红 / 重叠紫） —— */
  function drawHighLowBase(ctx, ch) {
    subMetas.highLow = null;
    var data = getMin1Data();
    if (!data || !data.res) return;
    var pts = data.intraday, n = pts.length, off = data.offset;
    var lowVals = data.res.lowVal, highVals = data.res.highVal;
    var W = ch.W, H = ch.H, plotH = H - SUB_PAD_T - SUB_PAD_B;
    var xm = xMapper(W), bw = xm.bw;
    function xAt(k) { return xm.xAt(pts[k].slotIdx); }

    var i, maxV = 0;
    for (i = 0; i < n; i++) {
      var lv = lowVals[off + i] || 0, hv = highVals[off + i] || 0;
      if (lv > maxV) maxV = lv;
      if (hv > maxV) maxV = hv;
    }
    if (maxV <= 0) maxV = 1;
    else maxV *= 1.15;

    function yV(v) { return SUB_PAD_T + (1 - v / maxV) * plotH; }

    var y0 = yV(0);
    D.hline(ch, ctx, y0, D.PAD_X, W - D.PAD_X, P.zero);
    for (i = 1; i <= 3; i++) D.vline(ch, ctx, xm.xAt(i * 60), SUB_PAD_T, SUB_PAD_T + plotH, P.grid);

    for (i = 0; i < n; i++) {
      var l = lowVals[off + i] || 0;
      var h = highVals[off + i] || 0;
      if (!(l > 0 || h > 0)) continue;
      var bx = xAt(i) - bw / 2;
      if (l > 0 && h > 0) {
        var topVal = Math.max(l, h);
        var ovVal = Math.min(l, h);
        var yTop = yV(topVal), yOv = yV(ovVal);
        ctx.fillStyle = l >= h ? '#30D158' : '#FF453A';
        ctx.fillRect(bx, yTop, bw, Math.max(1.5, y0 - yTop));
        ctx.fillStyle = '#BF5AF2';
        ctx.fillRect(bx, yOv, bw, Math.max(1.5, y0 - yOv));
      } else if (l > 0) {
        var yl = yV(l);
        ctx.fillStyle = '#30D158';
        ctx.fillRect(bx, yl, bw, Math.max(1.5, y0 - yl));
      } else {
        var yh = yV(h);
        ctx.fillStyle = '#FF453A';
        ctx.fillRect(bx, yh, bw, Math.max(1.5, y0 - yh));
      }
    }

    D.polyline(ctx, n, xAt, function (k) { return yV(lowVals[off + k] || 0); });
    ctx.strokeStyle = 'rgba(48, 209, 88, 0.85)'; ctx.lineWidth = 1; ctx.stroke();
    D.polyline(ctx, n, xAt, function (k) { return yV(highVals[off + k] || 0); });
    ctx.strokeStyle = 'rgba(255, 69, 58, 0.85)'; ctx.lineWidth = 1; ctx.stroke();

    ctx.font = D.font(10, 400); ctx.fillStyle = P.priceText; ctx.textAlign = 'left';
    ctx.fillText(maxV.toFixed(2), D.PAD_X, SUB_PAD_T + 9);

    subMetas.highLow = { maxV: maxV, plotH: plotH };
  }

  function drawHighLowOver(ctx, ch) {
    var idx = R.Hover.activeIndex();
    var data = getMin1Data();
    if (idx === null || !subMetas.highLow || !data || idx >= data.intraday.length) return false;
    var pt = data.intraday[idx], xm = xMapper(ch.W), x = xm.xAt(pt.slotIdx);
    D.vline(ch, ctx, x, SUB_PAD_T, SUB_PAD_T + subMetas.highLow.plotH, P.axis);
    var lv = data.res.lowVal[data.offset + idx] || 0;
    var hv = data.res.highVal[data.offset + idx] || 0;
    var yL = SUB_PAD_T + (1 - lv / subMetas.highLow.maxV) * subMetas.highLow.plotH;
    var yH = SUB_PAD_T + (1 - hv / subMetas.highLow.maxV) * subMetas.highLow.plotH;
    if (lv > 0) D.dot(ctx, x, yL, '#30D158');
    if (hv > 0) D.dot(ctx, x, yH, '#FF453A');
  }

  /* —— 副图 2：01_现均差 —— */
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
    var pt = data.intraday[idx], xm = xMapper(ch.W), x = xm.xAt(pt.slotIdx);
    D.vline(ch, ctx, x, SUB_PAD_T, SUB_PAD_T + subMetas.diff.plotH, P.axis);
    var v = data.res.bias[data.offset + idx] || 0;
    var m = subMetas.diff.maxAbs;
    var y = SUB_PAD_T + (1 - (v + m) / (2 * m)) * subMetas.diff.plotH;
    D.dot(ctx, x, y, v >= 0 ? '#FF453A' : '#30D158');
  }

  function make(el, drawBase, drawOver) {
    var ch = R.Charts.create({ el: el, drawBase: drawBase, drawOver: drawOver, deps: ['intraday', 'min1'] });
    R.Hover.link(ch);
    return ch;
  }

  R.Min1Charts = {
    initMain: function (el) { return make(el, drawMainBase, drawMainOver); },
    initHighLow: function (el) { return make(el, drawHighLowBase, drawHighLowOver); },
    initDiff: function (el) { return make(el, drawDiffBase, drawDiffOver); },
    getData: getMin1Data,
    drawTriangle: drawTriangle,
    drawStrokedLabel: drawStrokedLabel
  };
})(window.Radar);
