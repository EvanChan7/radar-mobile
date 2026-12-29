/* ============================================================
   model/min1-indicators.js · 分时（1 分钟）通达信公式引擎
   ------------------------------------------------------------
   2026-12-28 按用户要求一比一还原《蜻蜓保命12套件.txt》：
     · 第 6 节「高抛哨兵」（档位=3，按价格缩放=1）
     · 第 7 节「冲高逃顶」（档位=2）
     · 第 8 节「低吸潜伏」（档位=2）
   逐行照抄通达信公式，不额外添加去重 / 滤波 / 冷却等自创逻辑。
   同一份 compute() 输出三条独立序列：
     highVal / highActive / highTrigger  → 高抛哨兵
     topVal  / topActive  / topTrigger   → 冲高逃顶
     lowVal  / lowActive  / lowTrigger   → 低吸潜伏
   字段名沿用 high/low 以兼容既有锁存（hl-latch）与监控链路。

   输入：bars = [{ date, time, slotIdx, open, price(收盘), high, low, vol(手), amt(元), vwap }]
   ============================================================ */
(function (R) {
  'use strict';

  /* 通达信 SMA(X, N, M)：(M*X + (N-M)*SMA') / N */
  function sma(arr, n, m) {
    var len = arr.length, out = new Array(len);
    if (!len) return out;
    out[0] = arr[0];
    for (var i = 1; i < len; i++) out[i] = (m * arr[i] + (n - m) * out[i - 1]) / n;
    return out;
  }
  function ema(arr, n) {
    var len = arr.length, out = new Array(len);
    if (!len) return out;
    var k = 2 / (n + 1);
    out[0] = arr[0];
    for (var i = 1; i < len; i++) out[i] = k * arr[i] + (1 - k) * out[i - 1];
    return out;
  }
  function ma(arr, n) {
    var len = arr.length, out = new Array(len), sum = 0;
    for (var i = 0; i < len; i++) {
      sum += arr[i];
      if (i >= n) sum -= arr[i - n];
      out[i] = sum / Math.min(n, i + 1);
    }
    return out;
  }
  function hhv(arr, n, i) {
    var start = n > 0 ? Math.max(0, i - n + 1) : 0, mx = -Infinity;
    for (var j = start; j <= i; j++) if (arr[j] > mx) mx = arr[j];
    return mx;
  }
  function llv(arr, n, i) {
    var start = n > 0 ? Math.max(0, i - n + 1) : 0, mn = Infinity;
    for (var j = start; j <= i; j++) if (arr[j] < mn) mn = arr[j];
    return mn;
  }
  function sumWin(arr, n, i) {
    var start = n > 0 ? Math.max(0, i - n + 1) : 0, s = 0;
    for (var j = start; j <= i; j++) s += arr[j];
    return s;
  }
  function countWin(boolArr, n, i) {
    var start = n > 0 ? Math.max(0, i - n + 1) : 0, c = 0;
    for (var j = start; j <= i; j++) if (boolArr[j]) c++;
    return c;
  }
  /* COUNT(REF(X,1),N) 在 i 处 = X[i-1..i-N] 中为真的个数 */
  function countRef1(boolArr, n, i) {
    var end = i - 1, start = Math.max(0, end - n + 1), c = 0;
    for (var j = start; j <= end; j++) if (boolArr[j]) c++;
    return c;
  }
  function ref(arr, i, k) { return arr[Math.max(0, i - k)]; }

  function compute(bars) {
    var n = bars ? bars.length : 0;
    if (!n) return null;

    var C = new Array(n), O = new Array(n), H = new Array(n), L = new Array(n);
    var V = new Array(n), AMT = new Array(n), DATE = new Array(n), i;
    for (i = 0; i < n; i++) {
      var b = bars[i];
      C[i] = b.price > 0 ? b.price : (i > 0 ? C[i - 1] : 0);
      O[i] = b.open > 0 ? b.open : C[i];
      H[i] = b.high > 0 ? b.high : Math.max(O[i], C[i]);
      L[i] = b.low > 0 ? b.low : Math.min(O[i], C[i]);
      V[i] = b.vol > 0 ? b.vol : 0;
      AMT[i] = b.amt > 0 ? b.amt : 0;
      DATE[i] = b.date || '';
    }

    /* ===== 当天累计均价（含量纲自适应）
       首根:=DATE<>REF(DATE,1);  N日:=BARSLAST(首根)+1;
       日内根数:=IF(BARSCOUNT(C)>300,N日,BARSCOUNT(C)); ===== */
    var dayBars = new Array(n), vwap = new Array(n), todayStart = 0;
    var cumAmt = 0, cumVol = 0, dayCount = 0;
    for (i = 0; i < n; i++) {
      var isFirst = (i === 0) || (DATE[i] && DATE[i - 1] && DATE[i] !== DATE[i - 1]);
      if (isFirst) { cumAmt = 0; cumVol = 0; dayCount = 0; todayStart = i; }
      dayCount++;
      dayBars[i] = (i + 1 > 300) ? dayCount : (i + 1);
      cumAmt += AMT[i];
      cumVol += V[i] * 100;
      if (cumVol > 0 && cumAmt > 0) vwap[i] = cumAmt / cumVol;
      else vwap[i] = (bars[i].vwap > 0) ? bars[i].vwap : C[i];
    }
    var rawAvg = new Array(n), avgLine = new Array(n);
    for (i = 0; i < n; i++) {
      var dayAmt = sumWin(AMT, dayBars[i], i);
      var dayVol = sumWin(V, dayBars[i], i) * 100;
      rawAvg[i] = dayVol > 0 ? dayAmt / dayVol : C[i];
      avgLine[i] = rawAvg[i] > C[i] * 2 ? rawAvg[i] / 100
        : (rawAvg[i] < C[i] * 0.5 ? rawAvg[i] * 100 : rawAvg[i]);
    }

    /* ===== 公共：MACD / RSI三级平滑 ===== */
    var macdDiffTmp = new Array(n);
    var ema5 = ema(C, 5), ema12 = ema(C, 12);
    for (i = 0; i < n; i++) macdDiffTmp[i] = ema5[i] - ema12[i];
    var macdDea = ema(macdDiffTmp, 9);

    var lc = new Array(n), rsiNumRaw = new Array(n), rsiDenRaw = new Array(n);
    for (i = 0; i < n; i++) {
      lc[i] = i > 0 ? C[i - 1] : C[0];
      var dc = C[i] - lc[i];
      rsiNumRaw[i] = Math.max(dc, 0);
      rsiDenRaw[i] = Math.abs(dc);
    }
    var rsiNum = sma(rsiNumRaw, 3, 1), rsiDen = sma(rsiDenRaw, 3, 1);
    var rsiAbs = new Array(n);
    for (i = 0; i < n; i++) {
      var raw = rsiDen[i] > 0 ? (rsiNum[i] / rsiDen[i]) * 100 : 50;
      rsiAbs[i] = raw > 100 ? 100 : (raw < 0 ? 0 : raw);
    }
    var shortLine = ema(rsiAbs, 5), midLine = ema(shortLine, 8), longLine = ema(midLine, 13);
    var midGeLong = new Array(n), midLtLong = new Array(n), midGtLong = new Array(n);
    for (i = 0; i < n; i++) {
      midGeLong[i] = midLine[i] >= longLine[i];
      midLtLong[i] = midLine[i] < longLine[i];
      midGtLong[i] = midLine[i] > longLine[i];
    }

    /* 高位:=BARSLAST(中线>=长线)<BARSLAST(中线<长线) OR COUNT(中线>长线,日内根数)=0;
       低位:=BARSLAST(中线>=长线)>BARSLAST(中线<长线) OR COUNT(中线<长线,日内根数)=0;
       从未成立的一侧按「自首根起的根数」计（=i+1），与通达信 BARSLAST 一致。 */
    var isHighPos = new Array(n), isLowPos = new Array(n);
    var lastGe = -1, lastLt = -1;
    for (i = 0; i < n; i++) {
      if (midGeLong[i]) lastGe = i;
      if (midLtLong[i]) lastLt = i;
      var bGe = lastGe >= 0 ? (i - lastGe) : (i + 1);
      var bLt = lastLt >= 0 ? (i - lastLt) : (i + 1);
      isHighPos[i] = (bGe < bLt) || (countWin(midGtLong, dayBars[i], i) === 0);
      isLowPos[i] = (bGe > bLt) || (countWin(midLtLong, dayBars[i], i) === 0);
    }

    /* ===== 6 高抛哨兵（档位=3，按价格缩放=1）===== */
    var ohlc4 = new Array(n), hv1 = new Array(n), hv2NumRaw = new Array(n), hv2DenRaw = new Array(n);
    for (i = 0; i < n; i++) ohlc4[i] = (L[i] + O[i] + C[i] + H[i]) / 4;
    for (i = 0; i < n; i++) {
      hv1[i] = i > 0 ? ohlc4[i - 1] : ohlc4[0];
      hv2NumRaw[i] = Math.abs(H[i] - hv1[i]);
      hv2DenRaw[i] = Math.max(H[i] - hv1[i], 0);
    }
    var hv2NumSma = sma(hv2NumRaw, 13, 1), hv2DenSma = sma(hv2DenRaw, 20, 1);
    var hv2 = new Array(n);
    for (i = 0; i < n; i++) hv2[i] = hv2DenSma[i] > 0 ? hv2NumSma[i] / hv2DenSma[i] : 0;
    var hv3 = ema(hv2, 10), hv5In = new Array(n);
    for (i = 0; i < n; i++) hv5In[i] = H[i] >= hhv(H, 44, i) ? hv3[i] : 0;
    var hv5 = ema(hv5In, 3);

    var dev = new Array(n);
    for (i = 0; i < n; i++) dev[i] = avgLine[i] > 0 ? ((C[i] - avgLine[i]) / avgLine[i]) * 100 : 0;

    /* 回归斜率与速率（与源码逐字对应） */
    var refC5 = new Array(n), xy = new Array(n), xx = new Array(n);
    for (i = 0; i < n; i++) {
      var rc5 = ref(C, i, 5);
      refC5[i] = rc5; xy[i] = rc5 * C[i]; xx[i] = rc5 * rc5;
    }
    var slope = new Array(n);
    for (i = 0; i < n; i++) {
      var sX = sumWin(refC5, 5, i), sY = sumWin(C, 5, i);
      var sXY = sumWin(xy, 5, i), sXX = sumWin(xx, 5, i);
      slope[i] = (5 * sXY - sX * sY) / Math.max(5 * sXX - sX * sX, 0.000001);
    }
    var speed = new Array(n), speedGt1 = new Array(n), avgSpeed = new Array(n);
    var slopeMa5 = ma(slope, 5);
    for (i = 0; i < n; i++) {
      speed[i] = Math.abs(slope[i] - slopeMa5[i]);
      speedGt1[i] = speed[i] > 1;
      avgSpeed[i] = (C[i] - refC5[i]) / 5;
    }

    var deaLeDiff = new Array(n), highRedZone = new Array(n);
    for (i = 0; i < n; i++) deaLeDiff[i] = macdDea[i] <= macdDiffTmp[i];
    for (i = 0; i < n; i++) highRedZone[i] = countWin(deaLeDiff, 5, i) > 0;

    var highTrigger = new Array(n), highActive = new Array(n), highVal = new Array(n);
    var lastHighTrig = -1;
    for (i = 0; i < n; i++) {
      var nb = dayBars[i];
      var dayMaxDev = hhv(dev, nb, i);
      var d1 = ref(dev, i, 1), d2 = ref(dev, i, 2), minD12 = Math.min(d1, d2);
      var devCross = (dev[i] > 3 && minD12 < 3 && dev[i] >= dayMaxDev) ||
                     (dev[i] > 4 && minD12 < 4 && dev[i] >= dayMaxDev) ||
                     (dev[i] > 5 && minD12 < 5 && dev[i] >= dayMaxDev);
      var priceBase = C[i] / 10;
      var condSpeed = countWin(speedGt1, 5, i) > 0 && (i > 0 ? speed[i] - speed[i - 1] : 0) < 0;
      var sig0 = (i > 0 && hv5[i] < hv5[i - 1]) && hv5[i] > 0.01 &&
                 highRedZone[i] && isHighPos[i] &&
                 avgSpeed[i] > 0.0099999 * priceBase &&
                 C[i] !== ref(C, i, 1) && condSpeed;
      /* 档位=3 → 高_均线上:=IF(档位=3,1,...)，恒为真 */
      var sig1 = devCross && (avgSpeed[i] > 0.0999999 * priceBase || condSpeed);
      highTrigger[i] = sig0 || sig1;
      if (highTrigger[i]) lastHighTrig = i;
      highActive[i] = countWin(highTrigger, 5, i) > 0;
      var daysH = lastHighTrig >= 0 ? (i - lastHighTrig) : 1e9;
      if (highTrigger[i]) highVal[i] = hv5[i];
      else if (daysH === 1) highVal[i] = hv5[lastHighTrig] * 0.45;
      else if (daysH === 2) highVal[i] = hv5[lastHighTrig] * 0.25;
      else if (daysH === 3) highVal[i] = hv5[lastHighTrig] * 0.15;
      else if (daysH === 4) highVal[i] = hv5[lastHighTrig] * 0.075;
      else highVal[i] = 0;
      if (!highActive[i]) highVal[i] = 0;
    }

    /* ===== 7 冲高逃顶（档位=2）===== */
    var devHighArr = new Array(n);
    for (i = 0; i < n; i++) devHighArr[i] = avgLine[i] > 0 ? ((H[i] - avgLine[i]) / avgLine[i]) * 100 : 0;
    var topTrigger = new Array(n), topActive = new Array(n), topVal = new Array(n), baseTopArr = new Array(n);
    var lastDayHighIdx = -1, lastTopTrig = -1;
    for (i = 0; i < n; i++) {
      var nbT = dayBars[i];
      var dayHigh = hhv(H, nbT, i);
      var rushDev = hhv(devHighArr, nbT, i);
      var newDayHigh = H[i] >= dayHigh;
      if (newDayHigh) lastDayHighIdx = i;
      var distHigh = lastDayHighIdx >= 0 ? (i - lastDayHighIdx) : (i + 1);
      var n3 = Math.min(3, nbT);
      var shortAvg = sumWin(C, n3, i) / n3;
      var dropPct = dayHigh > 0 ? ((dayHigh - C[i]) / dayHigh) * 100 : 0;
      var baseTop = nbT >= 3 && nbT <= 60 &&
                    rushDev >= 1.5 &&
                    dropPct >= Math.max(0.3, rushDev * 0.35) &&
                    distHigh >= 2 && C[i] < shortAvg && C[i] < ref(C, i, 1) &&
                    C[i] > avgLine[i];
      /* 信号顶:=基础顶 AND COUNT(REF(基础顶,1),冷却根数)=0; 冷却根数=8 */
      baseTopArr[i] = baseTop;
      topTrigger[i] = baseTop && countRef1(baseTopArr, 8, i) === 0;
      if (topTrigger[i]) lastTopTrig = i;
      topActive[i] = countWin(topTrigger, 5, i) > 0;
      var daysT = lastTopTrig >= 0 ? (i - lastTopTrig) : 1e9;
      if (topTrigger[i]) topVal[i] = 1;
      else if (daysT === 1) topVal[i] = 0.45;
      else if (daysT === 2) topVal[i] = 0.25;
      else if (daysT === 3) topVal[i] = 0.15;
      else if (daysT === 4) topVal[i] = 0.075;
      else topVal[i] = 0;
      if (!topActive[i]) topVal[i] = 0;
    }

    /* ===== 8 低吸潜伏（档位=2）===== */
    var emaC8 = ema(C, 8), maV30 = ma(V, 30);
    var lowTrigger = new Array(n), lowActive = new Array(n), lowVal = new Array(n), baseLowArr = new Array(n);
    var lastLowIdx = -1, lastLowTrig = -1;
    for (i = 0; i < n; i++) {
      var nbL = dayBars[i];
      var dayLow = llv(C, nbL, i);
      var newDayLow = C[i] <= dayLow * 1.001;
      if (newDayLow) lastLowIdx = i;
      var distLow = lastLowIdx >= 0 ? (i - lastLowIdx) : (i + 1);
      var deep = avgLine[i] > 0 ? ((avgLine[i] - dayLow) / avgLine[i]) * 100 : 0;
      var panicVol = hhv(V, 20, i) > maV30[i] * 1.4;
      var bounce = dayLow > 0 ? ((C[i] - dayLow) / dayLow) * 100 : 0;
      var baseLow = nbL >= 15 &&
                    deep >= 1.8 &&
                    countWin(isLowPos, 10, i) > 0 &&
                    panicVol &&
                    distLow >= 3 && distLow <= 30 &&
                    bounce >= 0.2 && bounce <= 1.5 &&
                    llv(macdDiffTmp, 5, i) > llv(macdDiffTmp, 30, i) &&
                    C[i] > emaC8[i] &&
                    macdDiffTmp[i] > ref(macdDiffTmp, i, 1) &&
                    shortLine[i] > ref(shortLine, i, 2);
      baseLowArr[i] = baseLow;
      lowTrigger[i] = baseLow && countRef1(baseLowArr, 5, i) === 0;
      if (lowTrigger[i]) lastLowTrig = i;
      lowActive[i] = countWin(lowTrigger, 5, i) > 0;
      var daysL = lastLowTrig >= 0 ? (i - lastLowTrig) : 1e9;
      if (lowTrigger[i]) lowVal[i] = 1;
      else if (daysL === 1) lowVal[i] = 0.45;
      else if (daysL === 2) lowVal[i] = 0.25;
      else if (daysL === 3) lowVal[i] = 0.15;
      else if (daysL === 4) lowVal[i] = 0.075;
      else lowVal[i] = 0;
      if (!lowActive[i]) lowVal[i] = 0;
    }

    return {
      todayStart: todayStart,
      vwap: vwap,
      avg: avgLine,
      bias: dev,
      highVal: highVal,
      highActive: highActive,
      highTrigger: highTrigger,
      topVal: topVal,
      topActive: topActive,
      topTrigger: topTrigger,
      lowVal: lowVal,
      lowActive: lowActive,
      lowTrigger: lowTrigger
    };
  }

  /* 公式版本指纹：锁存器用它隔离不同版本公式产生的历史信号。
     公式一比一还原后必须改这个版本号，否则旧公式当天误触发的记录会被
     锁存回放出来，和新公式的正确信号混在一起（2026-12-28 实测）。 */
  var VERSION = 'tdx-shifentong-20261228j';

  R.Min1Ind = { compute: compute, VERSION: VERSION };
})(window.Radar);
