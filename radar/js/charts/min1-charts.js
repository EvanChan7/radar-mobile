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
  var subMetas = { highLow: null, diff: null };
  /* 信号锁存：code -> { date, h:{slot:1}, l:{slot:1} }
     独立于 seriesCache —— buildDetail 会整个替换 cache 对象，挂在它上面的状态会被冲掉。 */
  var latchMap = {};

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

  /* 把告警中心（hl-watch）已落盘的信号也视为「已固定」：
     它按 股票+交易日+槽位 存盘，刷新页面后图上标注仍与清单一一对应。 */
  function latchFromFeed(code, res, intraday, offset) {
    if (!R.HlWatch || !R.HlWatch.feed || !res) return;
    var feed = R.HlWatch.feed();
    if (!feed || !feed.length) return;
    var slotToIdx = {}, i;
    for (i = 0; i < intraday.length; i++) slotToIdx[intraday[i].slotIdx] = offset + i;
    for (i = 0; i < feed.length; i++) {
      var it = feed[i];
      if (!it || it.code !== code || typeof it.slot !== 'number') continue;
      var idx = slotToIdx[it.slot];
      if (idx === undefined) continue;
      if (it.kind === 'high' && res.highTrigger) res.highTrigger[idx] = true;
      else if (it.kind === 'low' && res.lowTrigger) res.lowTrigger[idx] = true;
    }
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
      /* 信号锁存：末根 bar 冲高回落不再撤销已出现的标注 */
      var code = S.selectedCode;
      var day = (intraday[intraday.length - 1].date) ||
                (R.Session && R.Session.sessionNow ? R.Session.sessionNow() : '');
      latchMap[code] = R.Min1Ind.latchTriggers
        ? R.Min1Ind.latchTriggers(latchMap[code], res, intraday, offset, day)
        : latchMap[code];
      latchFromFeed(code, res, intraday, offset);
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
    initHighLow: function (el) { return make(el, drawHighLowBase, drawHighLowOver); },
    initDiff: function (el) { return make(el, drawDiffBase, drawDiffOver); },
    getData: getMin1Data,
    drawTriangle: drawTriangle,
    drawStrokedLabel: drawStrokedLabel
  };
})(window.Radar);
