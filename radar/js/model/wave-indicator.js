/* ============================================================
   model/wave-indicator.js · 波段信号灯（日线口径）
   来源：K 线页 kline/src/js/03-indicators.js 的 calcTongdaxin / calcMacdPct / calcWave，
   逐条移植为 ES5（移动端老 WebKit 也吃得下），公式与常数一个不改。
     ① calcTongdaxin：RSI5 / ADX(10,5) / WR10 / 阶段底部 / 底部出击 / KDJ / 量能 / 平台突破
     ② calcMacdPct  ：百分比口径 MACD（DIFF=(EMA12-EMA26)/EMA26*100）
     ③ calcWave     ：正负双向评分（正分买入匹配度 / 负分卖出压力）+ 主升共振 / 真底反转 / 副图1共振
   铁律：无未来函数，第 i 根只依赖 0..i；不足窗口的指标留 null，不伪造 0 或 50。
   注意：这里只做计算，不碰 DOM、不碰行情请求 —— 方便在 Node 里和 K 线页逐值比对。
   ============================================================ */
(function (root) {
  'use strict';

  function fin(v) { return typeof v === 'number' && isFinite(v); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  /* —— 通达信同名函数 —— */
  function fillNull(n) {
    var out = new Array(n);
    for (var i = 0; i < n; i++) out[i] = null;
    return out;
  }
  function tdxSMA(values, n, m) {
    var out = fillNull(values.length), prev = null;
    for (var i = 0; i < values.length; i++) {
      var x = values[i];
      if (!fin(x)) continue;
      prev = prev === null ? x : (m * x + (n - m) * prev) / n;
      out[i] = prev;
    }
    return out;
  }
  function tdxEMA(values, n) {
    var out = fillNull(values.length), prev = null, alpha = 2 / (n + 1);
    for (var i = 0; i < values.length; i++) {
      var x = values[i];
      if (!fin(x)) continue;
      prev = prev === null ? x : alpha * x + (1 - alpha) * prev;
      out[i] = prev;
    }
    return out;
  }
  function rollingMA(values, n) {
    var out = fillNull(values.length);
    for (var i = n - 1; i < values.length; i++) {
      var sum = 0, ok = true;
      for (var j = i - n + 1; j <= i; j++) {
        if (!fin(values[j])) { ok = false; break; }
        sum += values[j];
      }
      if (ok) out[i] = sum / n;
    }
    return out;
  }
  function rollingSum(values, n, i) {
    if (i < n - 1) return null;
    var sum = 0;
    for (var j = i - n + 1; j <= i; j++) {
      if (!fin(values[j])) return null;
      sum += values[j];
    }
    return sum;
  }
  /* 通达信 HHV/LLV 语义：窗口不足时用现有样本，不返回 null（与原实现的 includeCurrent 分支一致） */
  function rollingExtreme(values, n, i, mode, includeCurrent) {
    var end = includeCurrent === false ? i - 1 : i;
    var start = Math.max(0, end - n + 1);
    if (end < start) return null;
    var v = mode === 'max' ? -Infinity : Infinity;
    for (var j = start; j <= end; j++) {
      if (!fin(values[j])) return null;
      v = mode === 'max' ? Math.max(v, values[j]) : Math.min(v, values[j]);
    }
    return v;
  }

  /* ===== ① 主指标：RSI / ADX / 阶段底部 / KDJ / 量能 / 平台突破 ===== */
  function tongdaxin(K) {
    var n = K.length, i, j;
    var close = [], high = [], low = [], vol = [];
    for (i = 0; i < n; i++) { close.push(K[i].c); high.push(K[i].h); low.push(K[i].l); vol.push(K[i].v); }

    var change = [], up = [], abs = [];
    for (i = 0; i < n; i++) {
      var ch = i ? close[i] - close[i - 1] : null;
      change.push(ch);
      up.push(fin(ch) ? Math.max(ch, 0) : null);
      abs.push(fin(ch) ? Math.abs(ch) : null);
    }
    var rsiUp = tdxSMA(up, 5, 1), rsiAbs = tdxSMA(abs, 5, 1), rsi = [];
    for (i = 0; i < n; i++) {
      rsi.push(fin(rsiUp[i]) && fin(rsiAbs[i]) ? (rsiAbs[i] === 0 ? 50 : rsiUp[i] / rsiAbs[i] * 100) : null);
    }

    var tr = [], dmP = [], dmM = [];
    for (i = 0; i < n; i++) { tr.push(null); dmP.push(null); dmM.push(null); }
    for (i = 1; i < n; i++) {
      var prevC = close[i - 1], hd = high[i] - high[i - 1], ld = low[i - 1] - low[i];
      tr[i] = Math.max(high[i] - low[i], Math.abs(high[i] - prevC), Math.abs(low[i] - prevC));
      dmP[i] = (hd > 0 && hd > ld) ? hd : 0;
      dmM[i] = (ld > 0 && ld > hd) ? ld : 0;
    }
    var pdi = [], mdi = [], dx = [];
    for (i = 0; i < n; i++) {
      var tr10 = rollingSum(tr, 10, i), p10 = rollingSum(dmP, 10, i), m10 = rollingSum(dmM, 10, i);
      pdi.push(null); mdi.push(null); dx.push(null);
      if (tr10 === null || p10 === null || m10 === null) continue;
      pdi[i] = tr10 === 0 ? 0 : p10 * 100 / tr10;
      mdi[i] = tr10 === 0 ? 0 : m10 * 100 / tr10;
      var denom = pdi[i] + mdi[i];
      dx[i] = denom === 0 ? 0 : Math.abs(mdi[i] - pdi[i]) / denom * 100;
    }
    var adx = rollingMA(dx, 5);

    var wrPrev = [], wrRawPrev = [], phase = [], warning = [], strike = [], extremeHigh = [];
    for (i = 0; i < n; i++) { wrPrev.push(null); wrRawPrev.push(null); phase.push(null); warning.push(false); strike.push(false); extremeHigh.push(false); }
    var volMA5 = rollingMA(vol, 5), ma5 = rollingMA(close, 5), ma10 = rollingMA(close, 10), ma20 = rollingMA(close, 20), ma60 = rollingMA(close, 60);
    var volExpand = [], volShrink = [], lowVolume = [], upVol = [], downVol = [];
    var platformBreak = [], shortBull = [], kdjRsv = [];
    for (i = 0; i < n; i++) {
      volExpand.push(false); volShrink.push(false); lowVolume.push(false); upVol.push(false); downVol.push(false);
      platformBreak.push(false); shortBull.push(false); kdjRsv.push(null);
    }
    for (i = 0; i < n; i++) {
      var hhPrev = rollingExtreme(high, 10, i, 'max', false), llPrev = rollingExtreme(low, 10, i, 'min', false);
      if (hhPrev !== null && llPrev !== null) {
        var wrRaw = (hhPrev - llPrev) === 0 ? 50 : 100 * (hhPrev - close[i]) / (hhPrev - llPrev);
        wrRawPrev[i] = wrRaw;
        /* 阶段底部用截断后的 WR10_REF；真底反转另需原始 WR10_RAW 判超界（与原式一致） */
        wrPrev[i] = clamp(wrRaw, 0, 100);
      }
      if (fin(rsi[i]) && fin(adx[i]) && fin(wrPrev[i])) phase[i] = rsi[i] + adx[i] + (rsi[i] - wrPrev[i]);
      if (fin(phase[i])) {
        warning[i] = phase[i] < 0;
        extremeHigh[i] = phase[i] > 230;
        strike[i] = i > 0 && fin(phase[i - 1]) && phase[i] > 0 && phase[i - 1] <= 0;
      }
      if (fin(volMA5[i]) && volMA5[i] > 0) {
        volExpand[i] = vol[i] > volMA5[i] * 1.3;
        volShrink[i] = vol[i] < volMA5[i] * 0.7;
      }
      if (i > 0) {
        upVol[i] = close[i] > close[i - 1] && volExpand[i];
        downVol[i] = close[i] < close[i - 1] && volShrink[i];
      }
      if (fin(ma20[i])) lowVolume[i] = close[i] < ma20[i] * 0.92 && volExpand[i];
      var ph = rollingExtreme(high, 20, i, 'max', false);
      if (ph !== null && i > 0) platformBreak[i] = close[i] > ph && close[i] / close[i - 1] > 1.02;
      if (fin(ma5[i]) && fin(ma10[i])) shortBull[i] = ma5[i] > ma10[i];
      var hh9 = rollingExtreme(high, 9, i, 'max', true), ll9 = rollingExtreme(low, 9, i, 'min', true);
      if (hh9 !== null && ll9 !== null) kdjRsv[i] = (hh9 === ll9) ? 50 : (close[i] - ll9) / (hh9 - ll9) * 100;
    }
    var kdjRsvE = tdxEMA(kdjRsv, 3), kdjK = tdxEMA(kdjRsvE, 3), kdjD = rollingMA(kdjK, 3);
    var kdjUp = [], kdjDown = [];
    for (i = 0; i < n; i++) { kdjUp.push(false); kdjDown.push(false); }
    for (i = 1; i < n; i++) {
      if (fin(kdjK[i]) && fin(kdjD[i]) && fin(kdjK[i - 1]) && fin(kdjD[i - 1])) {
        kdjUp[i] = kdjK[i] > kdjD[i] && kdjK[i - 1] <= kdjD[i - 1];
        kdjDown[i] = kdjD[i] > kdjK[i] && kdjD[i - 1] <= kdjK[i - 1];
      }
    }

    var pos60 = [], wr10Now = [];
    for (i = 0; i < n; i++) {
      var hh60 = rollingExtreme(high, 60, i, 'max', true), ll60 = rollingExtreme(low, 60, i, 'min', true);
      pos60.push(null); wr10Now.push(null);
      if (hh60 !== null && ll60 !== null) pos60[i] = hh60 === ll60 ? 50 : (close[i] - ll60) / (hh60 - ll60) * 100;
      var hh10 = rollingExtreme(high, 10, i, 'max', true), ll10 = rollingExtreme(low, 10, i, 'min', true);
      if (hh10 !== null && ll10 !== null) wr10Now[i] = hh10 === ll10 ? 50 : 100 * (hh10 - close[i]) / (hh10 - ll10);
    }

    var enhanced = [];
    for (i = 0; i < n; i++) enhanced.push(!!(strike[i] && volExpand[i] && shortBull[i]));

    return {
      rsi: rsi, pdi: pdi, mdi: mdi, adx: adx, wrPrev: wrPrev, wrRawPrev: wrRawPrev,
      phase: phase, warning: warning, strike: strike, extremeHigh: extremeHigh,
      volMA5: volMA5, volExpand: volExpand, volShrink: volShrink, lowVolume: lowVolume,
      upVol: upVol, downVol: downVol, platformBreak: platformBreak,
      ma5: ma5, ma10: ma10, ma20: ma20, ma60: ma60, shortBull: shortBull,
      kdjRsv: kdjRsv, kdjK: kdjK, kdjD: kdjD, kdjUp: kdjUp, kdjDown: kdjDown,
      pos60: pos60, wr10Now: wr10Now, enhanced: enhanced
    };
  }

  /* ===== ② MACD（百分比口径）：只取 calcWave 需要的那几项 ===== */
  function macdPct(K) {
    var n = K.length, i, close = [];
    for (i = 0; i < n; i++) close.push(K[i].c);
    var e12 = tdxEMA(close, 12), e26 = tdxEMA(close, 26), diff = [], dea, m1, m2;
    for (i = 0; i < n; i++) diff.push(fin(e12[i]) && fin(e26[i]) && e26[i] > 0 ? (e12[i] - e26[i]) / e26[i] * 100 : null);
    dea = tdxEMA(diff, 9);
    m1 = [];
    for (i = 0; i < n; i++) m1.push(fin(diff[i]) && fin(dea[i]) ? 2 * (diff[i] - dea[i]) : null);
    m2 = [];
    for (i = 0; i < n; i++) {
      m2.push(i < 2 || !fin(m1[i]) || !fin(m1[i - 1]) || !fin(m1[i - 2]) ? null : (3 * m1[i] + 2 * m1[i - 1] + m1[i - 2]) / 6);
    }
    var crossUp = [], crossDn = [], waterUp = [];
    for (i = 0; i < n; i++) { crossUp.push(false); crossDn.push(false); waterUp.push(false); }
    for (i = 1; i < n; i++) {
      if (!fin(diff[i]) || !fin(dea[i]) || !fin(diff[i - 1]) || !fin(dea[i - 1])) continue;
      crossUp[i] = diff[i] > dea[i] && diff[i - 1] <= dea[i - 1];
      crossDn[i] = diff[i] < dea[i] && diff[i - 1] >= dea[i - 1];
      waterUp[i] = crossUp[i] && diff[i] >= 0;
    }
    return { diff: diff, dea: dea, macd1: m1, macd2: m2, crossUp: crossUp, crossDn: crossDn, waterUp: waterUp };
  }

  /* ===== ③ 波段信号灯评分 ===== */
  function wave(K, ind, M) {
    var n = K.length, i, j, fin_ = fin;
    var high = [], low = [];
    for (i = 0; i < n; i++) { high.push(K[i].h); low.push(K[i].l); }

    var trendBull = [], score = [], rawScore = [], buyScore = [], sellScore = [], upCondition = [];
    var scoreIsSell = [], mainContinuation = [], strongCross = [];
    var res1 = [], res2 = [], main = [], trueBottom = [];
    for (i = 0; i < n; i++) {
      trendBull.push(false); score.push(null); rawScore.push(null); buyScore.push(null); sellScore.push(null);
      upCondition.push(null); scoreIsSell.push(false); mainContinuation.push(false); strongCross.push(false);
      res1.push(false); res2.push(false); main.push(false); trueBottom.push(false);
    }

    for (i = 0; i < n; i++) {
      var k = K[i], rsi = ind.rsi[i], adx = ind.adx[i], wrT = ind.wr10Now[i], kd = ind.kdjK[i], dd = ind.kdjD[i];
      var ma60 = ind.ma60[i], ma60p = ind.ma60[i - 3];
      if (fin_(ma60) && fin_(ma60p) && fin_(ind.ma5[i]) && fin_(ind.ma10[i])) {
        trendBull[i] = k.c > ma60 && ma60 >= ma60p * 0.995 && ind.ma5[i] >= ind.ma10[i];
      }

      if (fin_(rsi) && fin_(adx) && fin_(wrT) && fin_(kd) && fin_(dd) && fin_(ind.pos60[i])) {
        var sbt = 2 * rsi + adx - wrT;
        var mom = clamp(sbt, 0, 60) / 60 * 25;
        var ast = clamp((adx - 15) / 35, 0, 1) * 25;
        var kb = kd > dd ? (kd < 80 ? 20 : 8) : 0;
        var upP = clamp(30 + mom + ast + kb, 0, 100);
        upCondition[i] = upP;

        var hh60 = rollingExtreme(high, 60, i, 'max', true);
        if (fin_(hh60)) {
          var lowPosition = 100 - ind.pos60[i];
          var upside = k.c > 0 ? clamp((hh60 - k.c) / k.c / 0.3 * 100, 0, 100) : 0;
          var base = clamp(upP * 0.4 + lowPosition * 0.3 + upside * 0.3, 0, 100);
          rawScore[i] = base;

          /* 主升延续：近5日突破 / 零上 MACD 动能延续，且多头结构成立 —— 只在这条路径上给下限补偿 */
          var recentBreak = false;
          for (j = Math.max(0, i - 4); j <= i; j++) if (ind.platformBreak[j]) { recentBreak = true; break; }
          var macdContinue = fin_(M.diff[i]) && fin_(M.macd1[i]) && fin_(M.macd2[i]) &&
            M.diff[i] > 0 && M.macd1[i] >= M.macd2[i];
          var phaseOK = fin_(ind.phase[i]) && ind.phase[i] < 230;
          var shortBull = fin_(ind.ma5[i]) && fin_(ind.ma10[i]) && ind.ma5[i] >= ind.ma10[i];
          mainContinuation[i] = (recentBreak || macdContinue) && k.c > ma60 && shortBull && kd > dd && phaseOK;
          var trendFloor = Math.min(upP * 0.85 + 10, 95);
          buyScore[i] = mainContinuation[i] ? Math.max(base, trendFloor) : base;

          var phase = ind.phase[i];
          var overbought = clamp(((fin_(phase) ? phase : 0) - 230) / 120, 0, 1) * 30;
          var kdjBear = kd < dd ? (kd > 80 ? 30 : (kd > 50 ? 15 : 0)) : 0;
          var downP = clamp(40 + overbought + kdjBear, 0, 100);
          var ll60 = rollingExtreme(low, 60, i, 'min', true);
          var downside = k.c > 0 && fin_(ll60) ? clamp((k.c - ll60) / k.c / 0.3 * 100, 0, 100) : 0;
          var highPosition = ind.pos60[i];
          sellScore[i] = -(downP * 0.4 + highPosition * 0.3 + downside * 0.3);
          scoreIsSell[i] = (fin_(phase) && phase > 230) || kd < dd;
          score[i] = scoreIsSell[i] ? sellScore[i] : buyScore[i];
        }
      }

      /* 高质量 MACD 金叉：视觉强化层，不替代模型原有水上/水下金叉 */
      strongCross[i] = !!M.waterUp[i] && trendBull[i] && fin_(score[i]) && score[i] >= 62 && fin_(kd) && fin_(dd) && kd > dd &&
        fin_(M.macd1[i]) && fin_(M.macd2[i]) && fin_(M.macd1[i - 1]) &&
        M.macd1[i] > 0 && M.macd1[i] >= M.macd2[i] && M.macd1[i] > M.macd1[i - 1] && fin_(ind.phase[i]) && ind.phase[i] < 230;

      res1[i] = ind.platformBreak[i] && fin_(kd) && fin_(dd) && kd > dd && fin_(buyScore[i]) && buyScore[i] >= 62 && fin_(ind.phase[i]) && ind.phase[i] < 230;
      res2[i] = fin_(M.diff[i]) && fin_(M.dea[i]) && fin_(M.macd1[i]) && fin_(M.macd2[i]) && fin_(M.macd1[i - 1]) &&
        M.diff[i] > -0.8 && M.dea[i] > -1.2 && M.diff[i] >= M.dea[i] && M.macd1[i] >= M.macd2[i] && M.macd1[i] > 0 && M.macd1[i] > M.macd1[i - 1];
      /* 成交量始终可用（日线自带 VOL），所以 volUp 直接取放量判定 */
      var volUp = !!ind.volExpand[i];
      main[i] = trendBull[i] && res1[i] && res2[i] && volUp && k.c > k.o;

      if (i >= 1 && fin_(ind.phase[i]) && fin_(ind.phase[i - 1]) && ind.phase[i] > ind.phase[i - 1] &&
        fin_(buyScore[i]) && fin_(upCondition[i]) && fin_(kd) && fin_(dd) && kd > dd &&
        fin_(M.diff[i]) && fin_(M.diff[i - 1]) && fin_(M.macd1[i]) && fin_(M.macd2[i])) {
        var recentGolden = false, recentPit = false;
        for (j = Math.max(0, i - 5); j <= i; j++) {
          if (ind.kdjUp[j] && i - j <= 1) recentGolden = true;                                  // EXIST(CROSS(K,D),2)
          if ((fin_(ind.wrRawPrev[j]) && ind.wrRawPrev[j] > 100) || (fin_(ind.phase[j]) && ind.phase[j] < 15)) recentPit = true;
        }
        var goldenConfirmed = recentGolden && (buyScore[i] >= 68 || upCondition[i] >= 75);
        var macdTurn = M.diff[i] < 0 && (M.macd1[i] > M.macd2[i] || M.crossUp[i]) && M.diff[i] > M.diff[i - 1];
        var volStrong = fin_(ind.volMA5[i]) && ind.volMA5[i] > 0 && K[i].v > ind.volMA5[i] * 1.2;
        var priceStrong = k.c > k.o && K[i - 1].c > 0 && k.c / K[i - 1].c > 1.015;
        trueBottom[i] = recentPit && goldenConfirmed && macdTurn && volStrong && priceStrong;
      }
    }

    return {
      score: score, rawScore: rawScore, buyScore: buyScore, sellScore: sellScore,
      scoreIsSell: scoreIsSell, upCondition: upCondition, trendBull: trendBull,
      mainContinuation: mainContinuation, strongCross: strongCross,
      res1: res1, res2: res2, main: main, trueBottom: trueBottom
    };
  }

  /* 一次算完：K 线侧只关心 ind / macd / wave 三块 */
  function compute(K) {
    if (!K || !K.length) return null;
    var ind = tongdaxin(K), macd = macdPct(K), w = wave(K, ind, macd);
    return { ind: ind, macd: macd, wave: w, ready: countReady(w.score) };
  }
  function countReady(arr) {
    var c = 0;
    for (var i = 0; i < arr.length; i++) if (fin(arr[i])) c++;
    return c;
  }

  var api = { compute: compute, tongdaxin: tongdaxin, macdPct: macdPct, wave: wave, fin: fin, clamp: clamp, rollingExtreme: rollingExtreme };
  if (root.Radar) root.Radar.WaveInd = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);
