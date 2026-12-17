/* ============================================================
   model/xiaoxiba-indicators.js · 小西八分时主图指标引擎
   通达信原式移植：均线系统 / 阻力支撑中轴 / 买卖信号 / MACD 背离 / 资金统计
   输入 bars（历史 1 分钟预热 + 当日分时），输出与 bars 等长的数组与当日标量。
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state;

  function ema(arr, n) {
    var len = arr.length, out = new Array(len), k = 2 / (n + 1), i;
    if (!len) return out;
    out[0] = arr[0];
    for (i = 1; i < len; i++) out[i] = k * arr[i] + (1 - k) * out[i - 1];
    return out;
  }
  function cross(a, b, i) { return i > 0 && a[i - 1] <= b[i - 1] && a[i] > b[i]; }
  function crossVal(a, v, i) { return i > 0 && a[i - 1] <= v && a[i] > v; }
  function crossValUp(v, a, i) { return i > 0 && v <= a[i - 1] && v > a[i]; }

  /**
   * bars: [{ date, time, slotIdx, open, price, high, low, vol, amt, vwap }]
   * ctx : { preClose, high, low, amount, changePct, volRatio, turnover, outer, inner }
   */
  function compute(bars, ctx) {
    var n = bars ? bars.length : 0;
    if (!n) return null;
    ctx = ctx || {};
    var i;

    var C = new Array(n), O = new Array(n), H = new Array(n), L = new Array(n);
    var V = new Array(n), AMT = new Array(n), DATE = new Array(n);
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

    /* —— 日内重置：均价线 / 资金累计按自然日归零 —— */
    var vwap = new Array(n), todayStart = 0;
    var cumAmt = 0, cumVol = 0, a2 = 0, a3 = 0;
    for (i = 0; i < n; i++) {
      var isFirst = (i === 0) || (DATE[i] && DATE[i - 1] && DATE[i] !== DATE[i - 1]);
      if (isFirst) { cumAmt = 0; cumVol = 0; a2 = 0; a3 = 0; todayStart = i; }
      cumAmt += AMT[i]; cumVol += V[i] * 100;
      vwap[i] = cumVol > 0 && cumAmt > 0 ? cumAmt / cumVol : (bars[i].vwap > 0 ? bars[i].vwap : C[i]);
      /* 机构资金统计：成交额 V*C/100，/8>20 的大单方向累计（当日） */
      var turn = V[i] * C[i] / 100;
      var refC = i > todayStart ? C[i - 1] : C[i];
      if (turn / 8 > 20 && C[i] > refC) a2 += turn;
      if (turn / 8 > 20 && C[i] < refC) a3 += turn;
    }

    /* —— 均线系统 —— */
    var ma30 = ema(C, 30), qiangruo = ema(C, 900);

    /* —— 阻力 / 支撑 / 中轴（DYNAINFO(3/5/6)，当日常量） —— */
    var hi = ctx.high > 0 ? ctx.high : 0, lo = ctx.low > 0 ? ctx.low : 0;
    var priceHi = -Infinity, priceLo = Infinity;
    for (i = todayStart; i < n; i++) {
      if (H[i] > priceHi) priceHi = H[i];
      if (L[i] > 0 && L[i] < priceLo) priceLo = L[i];
      else if (C[i] < priceLo) priceLo = C[i];
    }
    if (!(hi > 0)) hi = isFinite(priceHi) ? priceHi : 0;
    if (!(lo > 0)) lo = isFinite(priceLo) ? priceLo : 0;
    var pc = ctx.preClose > 0 ? ctx.preClose : (hi > 0 ? hi : 1);
    var H1 = Math.max(pc, hi), L1 = Math.min(pc, lo), P1 = H1 - L1;
    var resist = L1 + P1 * 7 / 8, support = L1 + P1 * 0.5 / 8, mid = (support + resist) / 2;

    /* —— MACD 系统 —— */
    var e12 = ema(C, 12), e26 = ema(C, 26), dif = new Array(n), dea, macdBar = new Array(n);
    for (i = 0; i < n; i++) dif[i] = e12[i] - e26[i];
    dea = ema(dif, 9);
    for (i = 0; i < n; i++) macdBar[i] = (dif[i] - dea[i]) * 2;

    var golden = new Array(n), death = new Array(n);
    for (i = 0; i < n; i++) { golden[i] = cross(dif, dea, i); death[i] = cross(dea, dif, i); }

    /* —— 买卖信号 —— */
    var crossSupport = new Array(n), longCrossSupport = new Array(n);
    var crossResist = new Array(n), longCrossResist = new Array(n);
    var belowSupport = new Array(n), aboveResist = new Array(n);
    for (i = 0; i < n; i++) {
      crossSupport[i] = crossVal(C, support, i);                    /* CROSS(支撑,现价) */
      crossResist[i] = crossVal(C, resist, i);                      /* CROSS(现价,阻力) */
      longCrossSupport[i] = crossSupport[i] && i >= 2 && C[i - 1] > support && C[i - 2] > support;
      longCrossResist[i] = crossResist[i] && i >= 2 && C[i - 1] < resist && C[i - 2] < resist;
      belowSupport[i] = C[i] < support;
      aboveResist[i] = C[i] > resist;
    }

    /* —— 背离：金叉/死叉间隔与价格、DIF 反向 —— */
    var bullDiv = new Array(n), bearDiv = new Array(n);
    var lowGolden = new Array(n), highDeath = new Array(n);
    var strongBuy = new Array(n), divBuy = new Array(n);
    var strongSell = new Array(n), divSell = new Array(n);
    var lastG = -1, lastD = -1;
    for (i = 0; i < n; i++) {
      lowGolden[i] = golden[i] && dif[i] < 0;
      highDeath[i] = death[i] && dif[i] > 0;
      bullDiv[i] = false; bearDiv[i] = false;
      if (golden[i]) {
        var A1 = lastG >= 0 ? (i - lastG - 1) : 1e9;               /* BARSLAST(REF(金叉,1)) */
        if (lastG >= 0 && A1 >= 5 && C[lastG] > C[i] && dif[i] > dif[lastG]) bullDiv[i] = true;
        lastG = i;
      }
      if (death[i]) {
        var B1 = lastD >= 0 ? (i - lastD - 1) : 1e9;
        if (lastD >= 0 && B1 >= 5 && C[lastD] < C[i] && dif[i] < dif[lastD]) bearDiv[i] = true;
        lastD = i;
      }
      strongBuy[i] = bullDiv[i] && C[i] <= support + support / 100;
      divBuy[i] = bullDiv[i] && !strongBuy[i];
      strongSell[i] = bearDiv[i] && C[i] >= resist - resist / 100;
      divSell[i] = bearDiv[i] && !strongSell[i];
    }

    /* —— 机构资金 / 个股基础 / 买卖净（通达信 NODRAW 统计项） —— */
    var a6 = a2 + a3, a6x = a6 > 0 ? a6 : 1;
    var q = ctx, totalWan = (q.amount || 0) / 10000;
    var panHe = (q.outer || 0) + (q.inner || 0);
    var buyNow = panHe > 0 ? totalWan * q.outer / panHe : 0;
    var sellNow = panHe > 0 ? totalWan * q.inner / panHe : 0;
    var he = buyNow + sellNow, hex = he > 0 ? he : 1;
    var stats = {
      a2: a2, a3: a3, a6: a6, a6x: a6x, dd1: 1,
      buyAmt: buyNow, sellAmt: sellNow, netAmt: buyNow - sellNow,
      mpb1: buyNow / hex * 100, mpb2: sellNow / hex * 100,
      changePct: q.changePct || 0, volRatio: q.volRatio || 0, turnover: q.turnover || 0
    };

    return {
      todayStart: todayStart,
      vwap: vwap,
      ma30: ma30, qiangruo: qiangruo,
      dif: dif, dea: dea, macdBar: macdBar,
      golden: golden, death: death,
      crossSupport: crossSupport, longCrossSupport: longCrossSupport,
      crossResist: crossResist, longCrossResist: longCrossResist,
      belowSupport: belowSupport, aboveResist: aboveResist,
      bullDiv: bullDiv, bearDiv: bearDiv,
      lowGolden: lowGolden, highDeath: highDeath,
      strongBuy: strongBuy, divBuy: divBuy,
      strongSell: strongSell, divSell: divSell,
      support: support, resist: resist, mid: mid,
      stats: stats
    };
  }

  function getData() {
    var cache = S.seriesCache[S.selectedCode];
    if (!cache || !cache.intraday || !cache.intraday.length) return null;
    var intraday = cache.intraday, k1 = cache.kline1m, bars = intraday;
    var q = S.quotesMap[S.selectedCode] || {};
    var sig = intraday.length + '|' + (intraday[intraday.length - 1].price || 0) + '|' +
      (intraday[intraday.length - 1].vol || 0) + '|' + (k1 ? k1.length : 0) + '|' +
      (intraday[intraday.length - 1].date || (S.priceCache && S.priceCache[S.selectedCode] && S.priceCache[S.selectedCode].dataDate) || '') + '|' +
      (q.high || 0) + '|' + (q.low || 0) + '|' + (q.amount || 0);
    if (!cache._xbRes || cache._xbSig !== sig) {
      /* 2026-12-17 修：与 min1-charts 同一处口径 —— 历史 k1 只取严格早于当日的部分；
         当日日期认不出来就不拼 hist（旧写法 intraday 无 date 时会把当日 k1 也拼进来）。 */
      var xbLastDate = (intraday[intraday.length - 1] && intraday[intraday.length - 1].date) ||
        ((S.priceCache && S.priceCache[S.selectedCode] && S.priceCache[S.selectedCode].dataDate) || '');
      if (k1 && k1.length > intraday.length && xbLastDate) {
        var hist = [];
        for (var i = 0; i < k1.length; i++) {
          if (k1[i] && k1[i].date && k1[i].date < xbLastDate) hist.push(k1[i]);
        }
        if (hist.length) bars = hist.concat(intraday);
      }
      var res = compute(bars, {
        preClose: cache.preClose || q.preClose || 0,
        high: q.high || 0, low: q.low || 0,
        amount: q.amount || 0, changePct: q.changePct || 0,
        volRatio: q.volRatio || 0, turnover: q.turnover || 0,
        outer: (q._txBook && q._txBook.outer) || 0,
        inner: (q._txBook && q._txBook.inner) || 0
      });
      cache._xbRes = { intraday: intraday, offset: bars.length - intraday.length, res: res };
      cache._xbSig = sig;
    }
    return cache._xbRes;
  }

  R.XiaoBaInd = { compute: compute, getData: getData };
})(window.Radar);
