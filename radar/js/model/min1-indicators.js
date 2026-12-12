/* ============================================================
   model/min1-indicators.js · 1 分钟分时图三大修正版指标计算引擎
   1. 01_现均差_分时修正版
   2. 02_低吸潜伏_分时修正版
   3. 03_高抛哨兵_分时修正版（用于 1 分主图信号 + 副图柱状图）
   ============================================================ */
(function (R) {
  'use strict';

  function sma(arr, n, m) {
    var len = arr.length, out = new Array(len);
    if (!len) return out;
    out[0] = arr[0];
    for (var i = 1; i < len; i++) {
      out[i] = (m * arr[i] + (n - m) * out[i - 1]) / n;
    }
    return out;
  }

  function ema(arr, n) {
    var len = arr.length, out = new Array(len);
    if (!len) return out;
    var k = 2 / (n + 1);
    out[0] = arr[0];
    for (var i = 1; i < len; i++) {
      out[i] = k * arr[i] + (1 - k) * out[i - 1];
    }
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
    var start = n > 0 ? Math.max(0, i - n + 1) : 0;
    var mx = -Infinity;
    for (var j = start; j <= i; j++) if (arr[j] > mx) mx = arr[j];
    return mx;
  }

  function llv(arr, n, i) {
    var start = n > 0 ? Math.max(0, i - n + 1) : 0;
    var mn = Infinity;
    for (var j = start; j <= i; j++) if (arr[j] < mn) mn = arr[j];
    return mn;
  }

  function sumWin(arr, n, i) {
    var start = n > 0 ? Math.max(0, i - n + 1) : 0;
    var s = 0;
    for (var j = start; j <= i; j++) s += arr[j];
    return s;
  }

  function countWin(boolArr, n, i) {
    var start = n > 0 ? Math.max(0, i - n + 1) : 0;
    var c = 0;
    for (var j = start; j <= i; j++) if (boolArr[j]) c++;
    return c;
  }

  /**
   * bars: [{ date, time, slotIdx, open, price (close), high, low, vol (手), amt (元), vwap }]
   * 返回与 bars 等长的结果对象，并给出 todayStart 下标（当日首根 K 线）。
   */
  function compute(bars) {
    var n = bars ? bars.length : 0;
    if (!n) return null;

    var C = new Array(n), O = new Array(n), H = new Array(n), L = new Array(n);
    var V = new Array(n), AMT = new Array(n), DATE = new Array(n);
    var i;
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

    /* —— 日内重置基准 —— */
    var dayBars = new Array(n), vwap = new Array(n), todayStart = 0;
    var cumAmt = 0, cumVol = 0, dayCount = 0;
    for (i = 0; i < n; i++) {
      var isFirst = (i === 0) || (DATE[i] && DATE[i - 1] && DATE[i] !== DATE[i - 1]);
      if (isFirst) {
        cumAmt = 0; cumVol = 0; dayCount = 0;
        todayStart = i;
      }
      dayCount++;
      dayBars[i] = dayCount;
      cumAmt += AMT[i];
      cumVol += V[i] * 100;
      if (cumVol > 0 && cumAmt > 0) {
        vwap[i] = cumAmt / cumVol;
      } else {
        vwap[i] = (bars[i].vwap > 0) ? bars[i].vwap : C[i];
      }
    }

    /* —— 1. 现均差 —— */
    var diff = new Array(n), bias = new Array(n), diffOut = new Array(n);
    for (i = 0; i < n; i++) {
      var d = C[i] - vwap[i];
      diff[i] = d;
      bias[i] = vwap[i] > 0 ? (d / vwap[i]) * 100 : 0;
      diffOut[i] = (d >= -0.0005 && d <= 0.0005) ? 0 : d;
    }

    /* —— 共用 EMA(C,5)-EMA(C,12) 与 RSI 多层平滑 —— */
    var ema5 = ema(C, 5), ema12 = ema(C, 12);
    var macdDiff = new Array(n);
    for (i = 0; i < n; i++) macdDiff[i] = ema5[i] - ema12[i];
    var macdDea = ema(macdDiff, 9);

    var rsiNumRaw = new Array(n), rsiDenRaw = new Array(n);
    rsiNumRaw[0] = 0; rsiDenRaw[0] = 0;
    for (i = 1; i < n; i++) {
      var dc = C[i] - C[i - 1];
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

    /* —— 2. 低吸潜伏 —— */
    var lowNumRaw = new Array(n), lowDenRaw = new Array(n);
    lowNumRaw[0] = 0; lowDenRaw[0] = 0;
    for (i = 1; i < n; i++) {
      var dLow = C[i] - C[i - 1];
      lowNumRaw[i] = Math.abs(dLow);
      lowDenRaw[i] = Math.max(dLow, 0);
    }
    var lowNumSma = sma(lowNumRaw, 13, 1), lowDenSma = sma(lowDenRaw, 20, 1);
    var lowVar2 = new Array(n);
    for (i = 0; i < n; i++) lowVar2[i] = lowDenSma[i] > 0 ? lowNumSma[i] / lowDenSma[i] : 0;
    var lowVar3 = ema(lowVar2, 10);
    var lowCondArr = new Array(n);
    for (i = 0; i < n; i++) lowCondArr[i] = C[i] <= llv(C, 44, i) ? lowVar3[i] : 0;
    var lowVar5 = ema(lowCondArr, 3);
    var maV240 = ma(V, 240);

    var greenZone = new Array(n), lowSigRaw = new Array(n);
    var lastMidGe = -1, lastMidLt = -1, cntMidLt = 0;
    for (i = 0; i < n; i++) {
      if (midGeLong[i]) lastMidGe = i;
      if (midLtLong[i]) { lastMidLt = i; cntMidLt++; }
      var barsGe = lastMidGe >= 0 ? (i - lastMidGe) : 1e9;
      var barsLt = lastMidLt >= 0 ? (i - lastMidLt) : 1e9;
      var isLowPos = barsGe > barsLt || cntMidLt === 0;

      greenZone[i] = macdDea[i] >= macdDiff[i];
      var stat5 = countWin(greenZone, 5, i) > 0;
      var nearAvg = C[i] < vwap[i] * 1.003;
      var volOk = V[i] > maV240[i];
      var refC5 = i >= 5 ? C[i - 5] : C[0];
      var avgSpeedOk = Math.trunc(((C[i] - refC5) / 5) * 100000000) < -0.0111 * 100000000;
      var var5Up = i > 0 && lowVar5[i] > lowVar5[i - 1];
      lowSigRaw[i] = var5Up && stat5 && nearAvg && volOk && isLowPos && avgSpeedOk;
    }
    var lowVal = new Array(n), lowActive = new Array(n);
    for (i = 0; i < n; i++) {
      lowActive[i] = countWin(lowSigRaw, 5, i) > 0;
      lowVal[i] = lowActive[i] ? lowVar5[i] : 0;
    }

    /* —— 3. 高抛哨兵 —— */
    var ohlc4 = new Array(n);
    for (i = 0; i < n; i++) ohlc4[i] = (L[i] + O[i] + C[i] + H[i]) / 4;
    var highNumRaw = new Array(n), highDenRaw = new Array(n);
    highNumRaw[0] = 0; highDenRaw[0] = 0;
    for (i = 1; i < n; i++) {
      var hv1 = ohlc4[i - 1];
      highNumRaw[i] = Math.abs(H[i] - hv1);
      highDenRaw[i] = Math.max(H[i] - hv1, 0);
    }
    var highNumSma = sma(highNumRaw, 13, 1), highDenSma = sma(highDenRaw, 20, 1);
    var highVar2 = new Array(n);
    for (i = 0; i < n; i++) highVar2[i] = highDenSma[i] > 0 ? highNumSma[i] / highDenSma[i] : 0;
    var highVar3 = ema(highVar2, 10);
    var highCondArr = new Array(n);
    for (i = 0; i < n; i++) highCondArr[i] = H[i] >= hhv(H, 44, i) ? highVar3[i] : 0;
    var highVar5 = ema(highCondArr, 3);

    var refC5Arr = new Array(n), xyArr = new Array(n), xxArr = new Array(n);
    for (i = 0; i < n; i++) {
      var rc5 = i >= 5 ? C[i - 5] : C[0];
      refC5Arr[i] = rc5;
      xyArr[i] = rc5 * C[i];
      xxArr[i] = rc5 * rc5;
    }
    var regSlope = new Array(n);
    for (i = 0; i < n; i++) {
      var sX = sumWin(refC5Arr, 5, i), sY = sumWin(C, 5, i);
      var sXY = sumWin(xyArr, 5, i), sXX = sumWin(xxArr, 5, i);
      var denom = Math.max(5 * sXX - sX * sX, 0.000001);
      regSlope[i] = (5 * sXY - sX * sY) / denom;
    }
    var maSlope5 = ma(regSlope, 5), speed = new Array(n), speedGt1 = new Array(n);
    for (i = 0; i < n; i++) {
      speed[i] = Math.abs(regSlope[i] - maSlope5[i]);
      speedGt1[i] = speed[i] > 1;
    }

    var redZone = new Array(n), highTrigger = new Array(n), highVal = new Array(n), highActive = new Array(n);
    lastMidGe = -1; lastMidLt = -1;
    var cntMidGt = 0, lastTrigIdx = -1;
    for (i = 0; i < n; i++) {
      if (midGeLong[i]) lastMidGe = i;
      if (midLtLong[i]) lastMidLt = i;
      if (midGtLong[i]) cntMidGt++;
      var barsGe2 = lastMidGe >= 0 ? (i - lastMidGe) : 1e9;
      var barsLt2 = lastMidLt >= 0 ? (i - lastMidLt) : 1e9;
      var isHighPos = barsGe2 < barsLt2 || cntMidGt === 0;

      redZone[i] = macdDea[i] <= macdDiff[i];
      var statRed5 = countWin(redZone, 5, i) > 0;
      var aboveAvg3 = vwap[i] > 0 && C[i] > vwap[i] * 1.03;

      var dayMaxBias = hhv(bias, dayBars[i], i);
      var b1 = i >= 1 ? bias[i - 1] : bias[0];
      var b2 = i >= 2 ? bias[i - 2] : bias[0];
      var minB12 = Math.min(b1, b2);
      var cross1 = dayBars[i] > 2 && bias[i] > 3 && minB12 < 3 && bias[i] >= dayMaxBias;
      var cross2 = dayBars[i] > 2 && bias[i] > 4 && minB12 < 4 && bias[i] >= dayMaxBias;
      var cross3 = dayBars[i] > 2 && bias[i] > 5 && minB12 < 5 && bias[i] >= dayMaxBias;

      var speedAcc = i > 0 ? (speed[i] - speed[i - 1]) : 0;
      var avgSpd = ((C[i] - refC5Arr[i]) / 5) * 10000;
      var condSpeed = countWin(speedGt1, 5, i) > 0 && speedAcc < 0;

      var sig0 = (i > 0 && highVar5[i] < highVar5[i - 1]) && highVar5[i] > 0.01 &&
                 statRed5 && isHighPos && avgSpd > 99.999 &&
                 (i > 0 && C[i] !== C[i - 1]) && condSpeed && aboveAvg3;
      var sig1 = (cross1 || cross2 || cross3) && (avgSpd > 999.999 || condSpeed);

      highTrigger[i] = sig0 || sig1;
      if (highTrigger[i]) lastTrigIdx = i;
      var daysSince = lastTrigIdx >= 0 ? (i - lastTrigIdx) : 1e9;
      highActive[i] = countWin(highTrigger, 5, i) > 0;
      if (highTrigger[i]) highVal[i] = highVar5[i];
      else if (daysSince === 1) highVal[i] = highVar5[lastTrigIdx] * 0.45;
      else if (daysSince === 2) highVal[i] = highVar5[lastTrigIdx] * 0.25;
      else if (daysSince === 3) highVal[i] = highVar5[lastTrigIdx] * 0.15;
      else if (daysSince === 4) highVal[i] = highVar5[lastTrigIdx] * 0.075;
      else highVal[i] = 0;
    }

    return {
      todayStart: todayStart,
      vwap: vwap,
      diff: diffOut,
      bias: bias,
      lowVal: lowVal,
      lowActive: lowActive,
      lowTrigger: lowSigRaw,
      highVal: highVal,
      highActive: highActive,
      highTrigger: highTrigger
    };
  }

  /* —— 信号锁存 ——
     compute() 是纯函数：末根 bar 的价量每 tick 都在变，冲高瞬间成立的
     highTrigger 在股价回落后会被重算成 false，图上的标注就"闪一下没了"。
     这里把已成立过的信号按「槽位」固化：一旦某槽位触发过，整个交易日都保持
     true，不再随后续价格回落撤销。槽位是分钟级稳定标识，不随 offset 漂移。 */
  function latchTriggers(prev, res, intraday, offset, date) {
    var latch = (prev && prev.date === date) ? prev : { date: date, h: {}, l: {} };
    if (!res) return latch;
    var i, slot, idx, len = intraday ? intraday.length : 0;
    /* 1) 收集本轮（含此前累积）已成立的触发 */
    for (i = 0; i < len; i++) {
      slot = intraday[i].slotIdx;
      if (typeof slot !== 'number') continue;
      idx = offset + i;
      if (res.highTrigger && res.highTrigger[idx]) latch.h[slot] = 1;
      if (res.lowTrigger && res.lowTrigger[idx]) latch.l[slot] = 1;
    }
    /* 2) 回写：只置 true，从不撤销 —— "信号固定"的核心 */
    for (i = 0; i < len; i++) {
      slot = intraday[i].slotIdx;
      if (typeof slot !== 'number') continue;
      idx = offset + i;
      if (latch.h[slot]) res.highTrigger[idx] = true;
      if (latch.l[slot]) res.lowTrigger[idx] = true;
    }
    return latch;
  }

  R.Min1Ind = { compute: compute, latchTriggers: latchTriggers };
})(window.Radar);
