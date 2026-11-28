/* ============================================================
   model/main-force.js · 主力意图判断（适配移动端右上角精简胶囊）
   · 复刻源项目 v4 流量加权持续性、五档拆解与状态确认逻辑
   · 无 SellModel 时自动退化使用内置 preClose / 涨跌停上下文，零依赖运行
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state;

  var CONFIRM = 3, CONFIRM_FAST = 2, MIN_DWELL = 5, START = 6, STAY_K = 0.6, LEAVE_N = 5, SUB_N = 4;
  var CLS = {
    pullup: 'act-pullup', accum: 'act-accumulate', under: 'act-accumulate', wash: 'act-wash',
    dist: 'act-distribute', dump: 'act-dump', out: 'act-dump', neutral: 'act-neutral'
  };

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function calcLimit(code, name, pc) {
    if (!(pc > 0)) return { up: 0, down: 0 };
    var c = String(code || ''), nm = String(name || '');
    var r = /^(688|30)/.test(c) ? 0.20 : /^(8|4|92)/.test(c) ? 0.30 : /ST/i.test(nm) ? 0.05 : 0.10;
    return { up: Math.round(pc * (1 + r) * 100) / 100, down: Math.round(pc * (1 - r) * 100) / 100 };
  }

  function getContext(cache, code) {
    if (R.SellModel && R.SellModel.context) return R.SellModel.context(cache);
    var q = (S.quotesMap && S.quotesMap[code]) || {};
    var pc = (cache && cache.preClose > 0) ? cache.preClose : (q.preClose || 0);
    var lim = calcLimit(code, q.name || '', pc);
    return {
      preClose: pc,
      limitUp: lim.up,
      limitDown: lim.down,
      hasFlowFlag: !!(cache && cache.hasFlow),
      sigD: 0.025
    };
  }

  function prepare(pts, ctx) {
    var n = pts.length;
    if (!n) return;
    var i, k;
    var varEw = 0.0016 * 0.0016;
    var sigSum = 0, sigCnt = 0;
    var hi = 0, lo = 0;
    var limU = ctx ? ctx.limitUp : 0, limD = ctx ? ctx.limitDown : 0;
    var touchedUp = false;

    for (i = 0; i < n; i++) {
      var pt = pts[i];
      var p = pt.price > 0 ? pt.price : (i ? pts[i - 1].price : 0);
      var pp = i > 0 ? pts[i - 1].price : 0;
      var h = pt.high > 0 ? pt.high : p;
      var l = pt.low > 0 ? pt.low : p;

      if (h > hi) hi = h;
      if (!(lo > 0) || (l > 0 && l < lo)) lo = l;
      pt.dayHigh = hi;
      pt.dayLow = lo;

      if (i > 0 && p > 0 && pp > 0) {
        var lr = Math.log(p / pp);
        varEw = 0.94 * varEw + 0.06 * lr * lr;
      }
      var sg = Math.sqrt(varEw) || 0.0016;
      sg = sg < 0.0004 ? 0.0004 : (sg > 0.02 ? 0.02 : sg);
      sigSum += sg; sigCnt++;

      var vSum = 0, vCnt = 0;
      for (k = i - 1; k >= 0 && k >= i - 10; k--) { vSum += (+pts[k].vol || 0); vCnt++; }
      var avgV = vCnt > 0 ? vSum / vCnt : 0;
      pt.vr = avgV > 0 ? (+pt.vol || 0) / avgV : 1;

      if (limU > 0 && h >= limU - 0.005) touchedUp = true;
    }

    var sigMean = sigCnt ? sigSum / sigCnt : 0.0016;
    if (ctx) {
      var sd = sigMean * Math.sqrt(240) * 1.15;
      ctx.sigD = sd < 0.012 ? 0.012 : (sd > 0.06 ? 0.06 : sd);
    }

    var last = pts[n - 1], lp = last.price > 0 ? last.price : 0;
    var regime = '';
    if (limU > 0 && lp >= limU - 0.005) regime = 'seal';
    else if (limU > 0 && touchedUp && (limU - lp) / limU >= 0.004) regime = 'broken';
    else if (limD > 0 && lp <= limD + 0.005 && lp > 0) regime = 'limitdown';
    last.regime = regime;
  }

  function rules(ft, k, flowOn) {
    var thrDev = ft.thrDev * k, thrTr = ft.thrTr * k;
    var thrDevOut = ft.thrDev / k, thrTrOut = ft.thrTr / k;
    var above = ft.devS >= thrDev, below = ft.devS <= -thrDev;
    var near = Math.abs(ft.devS) < thrDevOut;
    var up = ft.tr20 >= thrTr, down = ft.tr20 <= -thrTr;
    var notDown = ft.tr20 > -thrTrOut, notBelow = ft.devS > -thrDevOut;

    var tM = Math.max(0.035 * k, 2.0 * k * ft.sd20), tM2 = Math.max(0.07 * k, 3.5 * k * ft.sd20);
    var tS = Math.max(0.03 * k, 1.5 * k * ft.sd20), tSs = Math.max(0.02 * k, 1.2 * k * ft.sd20);
    var tD = Math.max(0.015 * k, 2.0 * k * ft.sdDay), t5 = Math.max(0.03 * k, 2.0 * k * ft.sd5);
    var tSup = Math.max(0.02 * k, 1.2 * k * ft.sd20);
    var tSupExit = Math.max(0.02 / k, (1.2 / k) * ft.sd20);
    var tMed = Math.max(0.02 * k, 1.3 * k * ft.sd20);

    var mIn = flowOn && ft.rM20 >= tM, mOut = flowOn && ft.rM20 <= -tM;
    var mInStrong = flowOn && ft.rM20 >= tM2;
    var sBuy = flowOn && ft.rS20 >= tS, sSell = flowOn && ft.rS20 <= -tSs;
    var sBuyDiv = flowOn && ft.rS20 >= (k < 1 ? tS / (k * k) : tS);
    var dayIn = flowOn && ft.rDay >= tD, dayOut = flowOn && ft.rDay <= -tD;

    var persIn = flowOn && (ft.eff20 >= 0.25 + 0.22 * k || (ft.pers >= 0.5 + 0.14 * k && ft.eff20 > 0));
    var persOut = flowOn && (ft.eff20 <= -(0.25 + 0.22 * k) || (ft.pers <= 0.5 - 0.14 * k && ft.eff20 < 0));

    var supIn = flowOn && ft.haveSuper && ft.rSup20 >= tSup;
    var supLeadOut = flowOn && ft.haveSuper && ft.rSup20 <= -tSup && ft.rSup5 < 0 && (ft.rM20 < 0 || ft.rMed20 > 0.015 || sBuy);
    var supLeadOutHard = flowOn && ft.haveSuper && ft.rSup20 <= -tSupExit && ft.rSup5 < 0 && (ft.rM20 < 0 || ft.rMed20 > 0.015 || sBuy);
    var supHold = !ft.haveSuper || (ft.rSup20 >= -tSupExit * 0.8 && ft.rSup5 >= -Math.max(0.025 / k, (1.5 / k) * ft.sd5));
    var medAccum = flowOn && ft.haveMed && ft.rMed20 >= tMed && ft.rM20 >= -(tM / k) * 0.5;

    var hadRally = ft.rise >= 0.55 * k;
    var nearHigh = ft.dd <= 0.25 / k, midPull = ft.dd >= 0.12 * k && ft.dd <= 0.55 / k;
    var shrink = ft.vr5 <= 0.85 / k || ft.pullShrink >= 0.3 * k, expand = ft.vr5 >= 1.3;
    var stall5 = ft.tr5 <= 0.04 * ft.sigD;
    var Out = {};

    Out.pullup = above && up && (mIn || (supIn && ft.rM20 >= tM * 0.7)) && (persIn || dayIn) && !(sBuyDiv && !mInStrong) && !supLeadOutHard;
    Out.dist = hadRally && nearHigh && notDown && flowOn && (
      mOut || supLeadOut || (ft.rM20 < 0 && sBuy) || (dayOut && ft.rM5 <= -t5) || (expand && stall5 && ft.rM5 <= -t5)
    );
    Out.dump = below && down && ft.aboveShare <= 0.4 / k && (flowOn ? (mOut || dayOut || supLeadOut) : true);
    Out.out = flowOn && notBelow && !Out.dump && ((mOut && (persOut || dayOut)) || (supLeadOut && ft.rSup20 <= -tSup * 1.3));
    Out.wash = hadRally && midPull && ft.devS >= -1.5 * thrDevOut && ft.aboveShare >= 0.4 * k && shrink && !(expand && k === 1) &&
      (!flowOn || (ft.rM20 >= -(tM / k) && supHold && (sSell || ft.rS20 <= 0.01 / k)));
    Out.accum = flowOn && near && !(ft.rise >= 0.55 / k) && ft.range20 <= 0.5 / k && (
      ft.rM20 >= Math.max(0.02 * k, 1.5 * k * ft.sd20) || medAccum ||
      (ft.darkTruth && ft.rK20 >= Math.max(0.03 * k, 2.0 * k * ft.sd20))
    ) && (sSell || ft.rS20 <= (k < 1 ? 0.01 : 0)) && notDown && !supLeadOutHard;
    Out.under = flowOn && below && (mIn || supIn) && notDown && !(flowOn && ft.rM20 <= -(tM / k)) && !supLeadOutHard;

    return Out;
  }

  var PRIORITY = ['dump', 'dist', 'out', 'pullup', 'wash', 'under', 'accum'];

  function analyze(ptsAll, ctx, flowOn, cache) {
    var live = !!(cache && cache.live && cache.live.isLive);
    var n = live ? ptsAll.length - 1 : ptsAll.length;
    var out = { state: 'neutral', since: 0, ft: null, n: ptsAll.length, idx: Math.max(0, n - 1) };
    if (n <= START) return out;

    var i, k;
    var P = new Array(n), Q = new Array(n), AMT = new Array(n);
    var M = new Array(n), SM = new Array(n), SUP = new Array(n), MED = new Array(n), DKD = new Array(n);
    var ABSM = new Array(n);
    var cum = 0, absAcc = 0;
    var haveSmall = false, haveSuper = false, haveMed = false;
    var darkTruth = !!(cache && cache.darkInfo && cache.darkInfo.mode === 'truth');

    for (i = 0; i < n; i++) {
      var q = ptsAll[i];
      P[i] = q.price > 0 ? q.price : (i ? P[i - 1] : 0);
      Q[i] = q.vol > 0 ? +q.vol : 0;
      cum += Q[i] * P[i] * 0.01;
      AMT[i] = cum;
      M[i] = +q.mainWan || 0;
      SM[i] = +q.smallWan || 0; if (q.smallWan !== undefined && q.smallWan !== null) haveSmall = true;
      SUP[i] = +q.superWan || 0; if (q.superWan !== undefined && q.superWan !== null && Math.abs(SUP[i]) > 0.01) haveSuper = true;
      MED[i] = +q.medWan || 0; if (q.medWan !== undefined && q.medWan !== null && Math.abs(MED[i]) > 0.01) haveMed = true;
      DKD[i] = darkTruth ? (+q.darkDeltaWan || 0) : 0;
      if (i > 0) absAcc += Math.abs(M[i] - M[i - 1]);
      ABSM[i] = absAcc;
    }

    function ratio(arr, idx, w) {
      var amtW = AMT[idx] - AMT[idx - w];
      if (amtW < 1) return 0;
      return clamp((arr[idx] - arr[idx - w]) / amtW, -1, 1);
    }

    var r1Sq = new Array(n), acc = 0;
    for (i = 0; i < n; i++) {
      if (i > 0) {
        var amt1 = AMT[i] - AMT[i - 1];
        var r1 = amt1 >= 1 ? clamp((M[i] - M[i - 1]) / amt1, -1, 1) : 0;
        acc += r1 * r1;
      }
      r1Sq[i] = Math.sqrt(acc / Math.max(1, i));
    }

    var sigD = (ctx && ctx.sigD > 0) ? ctx.sigD : 0.025;
    var thrDev = Math.max(0.0020, 0.10 * sigD);
    var thrTr = 0.12 * sigD;

    var state = 'neutral', since = START, cand = null, candN = 0, lowN = 0;
    var dayHigh = 0, dayLow = 1e18, idxHigh = 0, lastFt = null;

    for (i = 0; i < n; i++) {
      var hh = ptsAll[i].high > 0 ? ptsAll[i].high : P[i], ll = ptsAll[i].low > 0 ? ptsAll[i].low : P[i];
      if (hh > dayHigh) { dayHigh = hh; idxHigh = i; }
      if (ll < dayLow) dayLow = ll;
      if (i < START) continue;

      var w5 = Math.min(5, i), w20 = Math.min(20, i), w30 = Math.min(30, i);
      var pt = ptsAll[i], p = P[i], vw = pt.vwap > 0 ? pt.vwap : p;
      var ft = { thrDev: thrDev, thrTr: thrTr, sigD: sigD, haveSuper: haveSuper, haveMed: haveMed, darkTruth: darkTruth };

      ft.devS = vw > 0 ? (p - vw) / vw : 0;
      ft.tr20 = P[i - w20] > 0 ? (p - P[i - w20]) / P[i - w20] : 0;
      ft.tr5 = P[i - w5] > 0 ? (p - P[i - w5]) / P[i - w5] : 0;
      ft.dd = dayHigh > 0 ? (dayHigh - p) / dayHigh / sigD : 0;
      var basePx = (ctx && ctx.preClose > 0) ? ctx.preClose : (P[0] || p || 1);
      ft.rise = basePx > 0 ? (dayHigh - basePx) / basePx / sigD : 0;
      if (dayHigh > 0) ft.rise = Math.max(ft.rise, (dayHigh - dayLow) / dayHigh / sigD * 0.8);

      var ab = 0;
      for (k = i - w30 + 1; k <= i; k++) if (P[k] >= (ptsAll[k].vwap > 0 ? ptsAll[k].vwap : P[k])) ab++;
      ft.aboveShare = ab / w30;

      var hi20 = 0, lo20 = 1e18;
      for (k = i - w20; k <= i; k++) { if (P[k] > hi20) hi20 = P[k]; if (P[k] < lo20) lo20 = P[k]; }
      ft.range20 = p > 0 ? (hi20 - lo20) / p / sigD : 0;

      var sd1 = Math.max(0.02, r1Sq[i]);
      ft.sd20 = sd1 / Math.sqrt(w20); ft.sd5 = sd1 / Math.sqrt(w5); ft.sdDay = sd1 / Math.sqrt(i + 1);
      ft.rM20 = ratio(M, i, w20); ft.rM5 = ratio(M, i, w5);
      ft.rS20 = haveSmall ? ratio(SM, i, w20) : 0;
      ft.rSup20 = haveSuper ? ratio(SUP, i, w20) : 0;
      ft.rSup5 = haveSuper ? ratio(SUP, i, w5) : 0;
      ft.rMed20 = haveMed ? ratio(MED, i, w20) : 0;
      ft.rK20 = darkTruth ? ratio(DKD, i, w20) : 0;
      ft.rDay = AMT[i] >= 1 ? clamp(M[i] / AMT[i], -1, 1) : 0;

      var absW20 = ABSM[i] - ABSM[i - w20], absW5 = ABSM[i] - ABSM[i - w5];
      ft.eff20 = absW20 > 1 ? clamp((M[i] - M[i - w20]) / absW20, -1, 1) : 0;
      ft.eff5 = absW5 > 1 ? clamp((M[i] - M[i - w5]) / absW5, -1, 1) : 0;

      var pos = 0;
      for (k = i - w20 + 1; k <= i; k++) pos += (M[k] - M[k - 1]) > 0 ? 1 : ((M[k] - M[k - 1]) < 0 ? 0 : 0.5);
      ft.pers = pos / w20;

      var medArr = [];
      for (k = Math.max(0, i - 60); k <= i; k++) medArr.push(Q[k]);
      medArr.sort(function (a, b) { return a - b; });
      var med = medArr[Math.floor(medArr.length / 2)] || 0;
      var vs = 0;
      for (k = i - w5 + 1; k <= i; k++) vs += Q[k];
      ft.vr5 = med > 0 ? (vs / w5) / med : 1;

      var pushS = 0, pushN = 0, pullS = 0, pullN = 0;
      if (i - idxHigh >= 3) {
        for (k = Math.max(0, idxHigh - 9); k <= idxHigh; k++) { pushS += Q[k]; pushN++; }
        for (k = idxHigh + 1; k <= i; k++) { pullS += Q[k]; pullN++; }
      }
      ft.pullShrink = (pushS > 0 && pullN > 0) ? clamp(1 - (pullS / pullN) / (pushS / pushN), 0, 1) : 0;

      var enter = rules(ft, 1, flowOn), stay = rules(ft, STAY_K, flowOn);
      var best = 'neutral';
      for (k = 0; k < PRIORITY.length; k++) if (enter[PRIORITY[k]]) { best = PRIORITY[k]; break; }

      var t5abs = Math.max(0.04, 2.5 * ft.sd5);
      var supDumpNow = haveSuper && ft.rSup20 <= -Math.max(0.025, 1.3 * ft.sd20) && ft.rSup5 <= -0.025;
      var strongTurn =
        (best === 'dump' && ft.dd >= 0.7 && ft.rM5 <= -t5abs) ||
        (best === 'dist' && (supDumpNow || (ft.vr5 >= 1.3 && ft.rM5 <= -t5abs))) ||
        (best === 'pullup' && ft.eff5 >= 0.65 && ft.rM5 >= t5abs);
      var needConfirm = strongTurn ? CONFIRM_FAST : CONFIRM;
      var needDwell = strongTurn ? Math.max(2, Math.floor(MIN_DWELL / 2)) : MIN_DWELL;
      var urgent = (best === 'dump' && ft.dd >= 0.9 && ft.rM5 <= -Math.max(0.05, 3 * ft.sd5));
      var dwellOK = (i - since) >= needDwell;

      if (best !== 'neutral' && best !== state) {
        if (cand === best) candN++; else { cand = best; candN = 1; }
        if (urgent || (candN >= needConfirm && dwellOK) || (state === 'neutral' && candN >= needConfirm)) {
          state = best; since = i; cand = null; candN = 0; lowN = 0;
        }
      } else {
        cand = null; candN = 0;
      }

      if (state !== 'neutral') {
        if (stay[state] || enter[state]) lowN = 0;
        else { lowN++; if (lowN >= LEAVE_N && (i - since) >= 3) { state = 'neutral'; since = i; lowN = 0; } }
      }
      lastFt = ft;
    }

    out.state = state; out.since = since; out.ft = lastFt; out.n = ptsAll.length; out.idx = n - 1;
    return out;
  }

  function pct(v, d) { return (v >= 0 ? '+' : '') + (v * 100).toFixed(d === undefined ? 1 : d) + '%'; }

  function describe(res, flowOn) {
    var st = res.state, ft = res.ft;
    var label = '多空均衡', sub = '均衡', why = '主力净流向不明显，围绕均价线窄幅博弈。';
    if (!ft) return { label: label, sub: sub, detail: label + '：' + why };
    switch (st) {
      case 'pullup': label = '主多拉升'; sub = '拉升'; why = '站稳均价上方且主力近20分净占比 ' + pct(ft.rM20) + '（流效率 ' + Math.round(ft.eff20 * 100) + '%）。'; break;
      case 'accum': label = '暗盘吸筹'; sub = '吸筹'; why = '贴近均价窄幅整理，主力/拆单温和吸纳，小单净卖出。'; break;
      case 'under': label = '水下承接'; sub = '承接'; why = '股价在均价下方但主力近20分仍净流入 ' + pct(ft.rM20) + '。'; break;
      case 'wash': label = '震荡洗盘'; sub = '洗盘'; why = '前期走强后缩量回踩且守住均价，主力与超大单未撤离。'; break;
      case 'dist': label = '诱多派发'; sub = '诱多'; why = '高位资金分歧，近20分主力 ' + pct(ft.rM20) + '、小单 ' + pct(ft.rS20) + '。'; break;
      case 'dump': label = '破位派发'; sub = '派发'; why = '均价下方弱势下行，近20分主力 ' + pct(ft.rM20) + '。'; break;
      case 'out': label = '主力流出'; sub = '流出'; why = '股价暂撑但主力撤离（全天累计 ' + pct(ft.rDay) + '）。'; break;
    }
    if (!flowOn && st === 'neutral') {
      sub = '待同步';
      why = '资金流尚在同步中，暂按均衡展示。';
    }
    var conf = st === 'neutral' ? '' : ('，已持续 ' + Math.max(1, res.idx - res.since + 1) + ' 分钟');
    return { label: label, sub: sub, detail: label + '：' + why + conf };
  }

  var memo = {};
  function evaluate(code) {
    var cache = S.seriesCache[code];
    var pts = (cache && cache.intraday) ? cache.intraday : [];
    if (!pts.length) {
      return { cls: 'act-neutral', label: '等待数据', shortLabel: '同步中', detail: '正在同步分时与资金数据…' };
    }
    var last = pts[pts.length - 1];
    var ctx = getContext(cache, code);
    var flowSeen = false;
    for (var i = 0; i < pts.length && !flowSeen; i++) {
      if (Math.abs(pts[i].mainWan) > 0.5 || Math.abs(pts[i].smallWan) > 0.5) flowSeen = true;
    }
    var flowOn = ctx.hasFlowFlag && flowSeen;

    var key = [code, pts.length, last.price, last.mainWan, last.vol, flowOn ? 1 : 0].join('|');
    if (memo[code] && memo[code].key === key) return memo[code].out;

    prepare(pts, ctx);

    var out, quiet = true;
    for (var qk = Math.max(0, pts.length - 5); qk < pts.length; qk++) if (pts[qk].vol > 0) { quiet = false; break; }
    if (quiet) {
      out = { cls: 'act-neutral', label: '多空均衡', shortLabel: '无成交', detail: '近5分钟无成交。' };
    } else if (pts.length <= START) {
      out = { cls: 'act-neutral', label: '多空均衡', shortLabel: '开盘观察', detail: '开盘样本较少，暂观察。' };
    } else if (last.regime === 'seal') {
      var loose = last.vr >= 2.5;
      out = {
        cls: loose ? 'act-wash' : 'act-pullup',
        label: loose ? '封板松动' : '封板锁筹',
        shortLabel: loose ? '封板松动' : '封板锁筹',
        detail: loose ? '涨停板放量松动，留意封单消化。' : '缩量封死涨停，筹码锁定。'
      };
    } else if (last.regime === 'broken') {
      out = { cls: 'act-distribute', label: '炸板回落', shortLabel: '炸板回落', detail: '股价自涨停回落并放量，资金撤退。' };
    } else if (last.regime === 'limitdown') {
      out = { cls: 'act-dump', label: '跌停锁死', shortLabel: '跌停锁死', detail: '股价封在跌停价。' };
    } else {
      var res = analyze(pts, ctx, flowOn, cache);
      var d = describe(res, flowOn);
      out = { cls: CLS[res.state] || 'act-neutral', label: d.label, shortLabel: d.label, detail: d.detail };
    }
    memo[code] = { key: key, out: out };
    return out;
  }

  R.MainForce = { evaluate: evaluate };
})(window.Radar);
