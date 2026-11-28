/* ============================================================
   model/tdx-bs.js · 通达信分时 BS 主图指标逐字复现引擎
   严格按给定通达信公式逐行实现：
     · 压力线 / 支撑线（基于 DYNAINFO(3/5/6)）
     · 低吸 / 加仓 / 尝试买 / 卖出 / 减仓 / 尝试卖（15 分钟自锁 + FILTER + 全天计数上限）
     · 主力强度 EMA(C/均价, 20) 上穿 1.02「拉」、1.04「冲」
     · 远离均价上/下 (>5%)、竞价金额(万)、开盘涨幅(%)
   ============================================================ */
(function (R) {
  'use strict';

  function round2(v) { return Math.round(v * 100) / 100; }

  /* 严格复现 TDX FILTER(X, N)：当 X[i] 为真时，输出 true 并屏蔽随后 N 根 K 线 */
  function applyFilter(arr, n) {
    var len = arr.length;
    var out = new Array(len);
    var suppress = 0;
    for (var i = 0; i < len; i++) {
      if (suppress > 0) {
        out[i] = false;
        suppress--;
      } else if (arr[i]) {
        out[i] = true;
        suppress = n;
      } else {
        out[i] = false;
      }
    }
    return out;
  }

  /* COUNT(arr, N) 在前导切片上统计最近 N 根（含当前下标 endIdx） */
  function countWin(arr, n, endIdx) {
    if (endIdx < 0) return 0;
    var start = n > 0 ? Math.max(0, endIdx - n + 1) : 0;
    var c = 0;
    for (var k = start; k <= endIdx; k++) if (arr[k]) c++;
    return c;
  }

  function compute(cache, quote) {
    if (!cache || !cache.intraday || !cache.intraday.length) return null;
    var pts = cache.intraday;
    var n = pts.length;
    var q = quote || {};
    var last = pts[n - 1];

    /* DYNAINFO(3/4/5/6/11/15) */
    var pc = cache.preClose > 0 ? cache.preClose : (q.preClose > 0 ? q.preClose : (pts[0].price || 0));
    if (!(pc > 0)) return null;

    var openPx = (q.open > 0) ? q.open : (pts[0].price || pc);
    var dayHigh = (q.high > 0) ? q.high : 0;
    var dayLow = (q.low > 0) ? q.low : 1e18;
    var i;
    for (i = 0; i < n; i++) {
      var ph = pts[i].high > 0 ? pts[i].high : pts[i].price;
      var pl = pts[i].low > 0 ? pts[i].low : pts[i].price;
      if (ph > dayHigh) dayHigh = ph;
      if (pl > 0 && pl < dayLow) dayLow = pl;
    }
    if (!(dayHigh > 0)) dayHigh = pc;
    if (dayLow >= 1e17) dayLow = pc;

    var X1 = Math.max(pc, dayHigh);
    var X2 = Math.min(pc, dayLow);
    var X3 = X1 - X2;
    var resist = X2 + X3 * 7 / 8;       // 压力线（卖出线）
    var support = X2 + X3 * 0.30 / 8;   // 支撑线（低吸线）
    var avgPrice = (last.vwap > 0) ? last.vwap : (last.price > 0 ? last.price : pc); // 均价 := DYNAINFO(11)

    var gridStep = pc * 0.10 / 10;      // 格幅 := 昨收 * 0.10 / 10
    var grid3 = 3 * gridStep;
    var grid5 = 5 * gridStep;

    var rawDixi = new Array(n);
    var rawJiacang = new Array(n);
    var rawSell = new Array(n);
    var rawJiancang = new Array(n);
    var rawBreakRes = new Array(n);
    var turnUp = new Array(n);
    var turnDn = new Array(n);

    var dixiEff = new Array(n);
    var jiacangEff = new Array(n);
    var sellEff = new Array(n);
    var jiancangEff = new Array(n);
    var formalBuy = new Array(n);
    var formalSell = new Array(n);

    var rawTryBuy = new Array(n);
    var rawTrySell = new Array(n);
    var tryBuyLockInput = new Array(n);
    var trySellLockInput = new Array(n);

    var lockPeriod = 15;
    var cumFormalBuy = 0, cumFormalSell = 0;

    for (i = 0; i < n; i++) {
      var C = pts[i].price > 0 ? pts[i].price : pc;
      var C1 = i >= 1 && pts[i - 1].price > 0 ? pts[i - 1].price : C;
      var C2 = i >= 2 && pts[i - 2].price > 0 ? pts[i - 2].price : C1;

      var devAvg = C - avgPrice;
      var up3 = devAvg > grid3;
      var dn3 = devAvg < -grid3;

      turnUp[i] = (i >= 2) && (C1 < C2) && (C > C1);
      turnDn[i] = (i >= 2) && (C1 > C2) && (C < C1);

      rawJiancang[i] = (i >= 1) && up3 && (C < C1);
      rawJiacang[i] = (i >= 1) && dn3 && (C < C1);

      var crossRes = (i >= 1) && (C1 <= resist) && (C > resist);
      rawBreakRes[i] = crossRes;
      var breakTurn = countWin(rawBreakRes, 3, i) > 0 && turnDn[i];
      rawSell[i] = breakTurn;

      var crossSup = (i >= 1) && (C1 <= support) && (C > support);
      var cntBelow = 0;
      if (C < support) cntBelow++;
      if (i >= 1 && C1 < support) cntBelow++;
      var pullSup = (cntBelow > 0) && (C > support);
      rawDixi[i] = crossSup || (pullSup && turnUp[i]);

      var dixiLock = i === 0 ? true : (countWin(rawDixi, lockPeriod, i - 1) === 0);
      var jiacangLock = i === 0 ? true : (countWin(rawJiacang, lockPeriod, i - 1) === 0);
      var sellLock = i === 0 ? true : (countWin(rawSell, lockPeriod, i - 1) === 0);
      var jiancangLock = i === 0 ? true : (countWin(rawJiancang, lockPeriod, i - 1) === 0);

      dixiEff[i] = rawDixi[i] && dixiLock;
      jiacangEff[i] = rawJiacang[i] && jiacangLock;
      sellEff[i] = rawSell[i] && sellLock;
      jiancangEff[i] = rawJiancang[i] && jiancangLock;

      formalBuy[i] = dixiEff[i] || jiacangEff[i];
      formalSell[i] = sellEff[i] || jiancangEff[i];
      if (formalBuy[i]) cumFormalBuy++;
      if (formalSell[i]) cumFormalSell++;

      var hasFormalBuy = cumFormalBuy > 0;
      var hasFormalSell = cumFormalSell > 0;

      var nearSup = support > 0 && (Math.abs(C - support) / support < 0.01) && (C > support);
      var nearRes = resist > 0 && (Math.abs(C - resist) / resist < 0.01) && (C < resist);
      var noCrossSup = !crossSup;
      var noCrossRes = !((i >= 1) && (C1 >= resist) && (C < resist));

      rawTryBuy[i] = !hasFormalBuy && nearSup && noCrossSup && turnUp[i];
      rawTrySell[i] = !hasFormalSell && nearRes && noCrossRes && turnDn[i];

      var tbLock = i === 0 ? true : (countWin(rawTryBuy, lockPeriod, i - 1) === 0);
      var tsLock = i === 0 ? true : (countWin(rawTrySell, lockPeriod, i - 1) === 0);
      tryBuyLockInput[i] = rawTryBuy[i] && tbLock;
      trySellLockInput[i] = rawTrySell[i] && tsLock;
    }

    var tryBuyUniq = applyFilter(tryBuyLockInput, lockPeriod);
    var trySellUniq = applyFilter(trySellLockInput, lockPeriod);
    var tryBuyFinal = new Array(n);
    var trySellFinal = new Array(n);
    var tbCount = 0, tsCount = 0;

    var dixiCap = new Array(n);
    var jiacangCap = new Array(n);
    var sellCap = new Array(n);
    var jiancangCap = new Array(n);
    var cntDixi = 0, cntJiacang = 0, cntSell = 0, cntJiancang = 0;

    for (i = 0; i < n; i++) {
      if (tryBuyUniq[i]) tbCount++;
      if (trySellUniq[i]) tsCount++;
      tryBuyFinal[i] = (tbCount === 1) && tryBuyUniq[i];
      trySellFinal[i] = (tsCount === 1) && trySellUniq[i];

      if (dixiEff[i]) cntDixi++;
      if (jiacangEff[i]) cntJiacang++;
      if (sellEff[i]) cntSell++;
      if (jiancangEff[i]) cntJiancang++;

      dixiCap[i] = dixiEff[i] && cntDixi <= 3;
      jiacangCap[i] = jiacangEff[i] && cntJiacang <= 2;
      sellCap[i] = sellEff[i] && cntSell <= 3;
      jiancangCap[i] = jiancangEff[i] && cntJiancang <= 2;
    }

    var dixiSig = applyFilter(dixiCap, 1);
    var jiacangSig = applyFilter(jiacangCap, 1);
    var sellSig = applyFilter(sellCap, 1);
    var jiancangSig = applyFilter(jiancangCap, 1);

    /* 主力强度 := EXPMA(C / 均价, 20) */
    var alpha = 2 / 21;
    var ema = avgPrice > 0 ? ((pts[0].price > 0 ? pts[0].price : pc) / avgPrice) : 1;
    var prevEma = ema;
    var markers = [];
    var byBar = {};

    function pushMark(idx, type, label, side, color, price) {
      var m = { i: idx, type: type, label: label, side: side, color: color, price: round2(price) };
      markers.push(m);
      if (!byBar[idx]) byBar[idx] = [];
      byBar[idx].push(m);
    }

    for (i = 0; i < n; i++) {
      var px = pts[i].price > 0 ? pts[i].price : pc;
      var loP = pts[i].low > 0 ? pts[i].low : px;
      var hiP = pts[i].high > 0 ? pts[i].high : px;
      var ratio = avgPrice > 0 ? (px / avgPrice) : 1;
      if (i > 0) ema = alpha * ratio + (1 - alpha) * ema;

      var pull = (i >= 1) && (prevEma <= 1.02) && (ema > 1.02);
      var rush = (i >= 1) && (prevEma <= 1.04) && (ema > 1.04);
      prevEma = ema;

      if (dixiSig[i]) pushMark(i, 'dixi', '低吸', 'low', '#FF7AA2', px);
      if (jiacangSig[i]) pushMark(i, 'jiacang', '加仓', 'low', '#FF6961', px);
      if (tryBuyFinal[i]) pushMark(i, 'trybuy', '尝试买', 'low', '#FFD60A', px);
      if (sellSig[i]) pushMark(i, 'sell', '卖出', 'high', '#30D158', px);
      if (jiancangSig[i]) pushMark(i, 'jiancang', '减仓', 'high', '#64D2FF', px);
      if (trySellFinal[i]) pushMark(i, 'trysell', '尝试卖', 'high', '#64D2FF', px);
      if (pull) pushMark(i, 'pull', '拉', 'mid', '#FF7AA2', px * 0.998);
      if (rush) pushMark(i, 'rush', '冲', 'mid', '#FF453A', px * 0.998);
      void loP; void hiP;
    }

    var lastC = last.price > 0 ? last.price : pc;
    var vwapDevPct = avgPrice > 0 ? (Math.abs(lastC - avgPrice) / avgPrice * 100) : 0;
    var awayUp = vwapDevPct > 5 && lastC > avgPrice;
    var awayDown = vwapDevPct > 5 && lastC < avgPrice;

    var jpZf = (openPx / pc - 1) * 100;
    var aucEntry = R.state && R.state.auctionMap && R.state.auctionMap[cache.code];
    var aucAmtYuan = (aucEntry && aucEntry.snap925 && aucEntry.snap925.a > 0)
      ? aucEntry.snap925.a
      : ((pts[0].amt > 0) ? pts[0].amt : ((pts[0].vol || 0) * openPx * 100));

    return {
      resist: resist,
      support: support,
      avgPrice: avgPrice,
      awayUp: awayUp,
      awayDown: awayDown,
      grid3: grid3,
      grid5: grid5,
      openPct: round2(jpZf),
      aucAmtWan: Math.floor(Math.max(0, aucAmtYuan) / 10000),
      markers: markers,
      byBar: byBar
    };
  }

  R.TdxBs = { compute: compute };
})(window.Radar);
