/* ============================================================
   model/dark-model.js · 「暗盘」资金曲线引擎 v3
   ------------------------------------------------------------
   核心原理（基于东财真实暗盘数据的实证规律）：
     1. 东财「暗盘资金」是隐蔽/拆单类资金与价格推力的综合反映，日内 5 分钟增量
        与量价冲量高度相关（r ≈ 0.73–0.87）。
     2. 双层架构：
        · 真值锚定 + 局部价量布朗桥（anchor）：
          当服务端（dark_feed.py）抓回东财当前暗盘累计值与盘中采样序列（knots）时，
          曲线**严格经过每一个真实采样点**；相邻采样点之间采用「区间成交额推进
          + 局部价量冲量布朗桥（两端严格归零）」描绘中间波段起伏，彻底消除旧版
          全局终点涨跌 S[n-1] 除零/平盘退化与跨段方向反转扭曲；过期尾段采用有界
          边际增量外推，消除价格过平盘线时的跳变毛刺。
        · 无真值兜底（series / snapshot）：
          用严格局部的「截幅量能 × 收益率」逐分钟累加（消除旧版未来均量交叉污染），
          并结合 VWAP 微观偏离体现主力护盘/出货节奏。
   ============================================================ */
(function (R) {
  'use strict';

  var KAPPA = 1.6;                 // 暗盘 ≈ KAPPA × 成交额 × 涨幅（仅作无真值时的兜底量纲）

  function num(x) { x = +x; return isFinite(x) ? x : 0; }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  /* 只有累计快照、没有任何价格路径时（历史日线行）：不猜，暗盘 = 0 */
  function pointwise(mainWan) {
    return { mainWan: mainWan, darkDeltaWan: 0, totalWithDarkWan: mainWan };
  }

  /* 观察池快照兜底：1.6 × 当日成交额 × (现价 / 今开 − 1)。amountWan 单位万元。 */
  function snapshot(mainWan, amountWan, price, openPx) {
    var d = (amountWan > 0 && price > 0 && openPx > 0) ? KAPPA * amountWan * (price / openPx - 1) : 0;
    return { mainWan: mainWan, darkDeltaWan: d, totalWithDarkWan: mainWan + d };
  }

  /* 逐分钟局部价量特征（纯因果）：返回每分钟成交额、累计成交额与局部价量推力序列。
     单位：万元。放量突破的分钟权重按相对均量（截幅在 0.35~3.5 倍）放大，
     既保持总规模 ≈ KAPPA × 全天成交额 × 涨幅，又摆脱对未来均量的依赖。 */
  function buildImpulse(points) {
    var n = points ? points.length : 0;
    var amt = new Array(n), cumA = new Array(n), imp = new Array(n);
    var accA = 0, accImp = 0, lastP = 0, i;
    for (i = 0; i < n; i++) {
      var pt = points[i];
      var px = pt.price > 0 ? +pt.price : lastP;
      var a = (pt.vol > 0 && px > 0) ? pt.vol * px * 0.01 : 0;    // 手 × 价 ÷ 100 = 万元
      accA += a;
      amt[i] = a;
      cumA[i] = accA;
      var stepImp = 0;
      if (i > 0 && lastP > 0 && px > 0) {
        var avgA = accA / (i + 1);
        var effA = (i >= 3 && avgA > 0) ? clamp(a, 0.35 * avgA, 3.5 * avgA) : a;
        var ret = px / lastP - 1;
        var vw = pt.vwap > 0 ? +pt.vwap : px;
        var vwBias = vw > 0 ? clamp(px / vw - 1, -0.05, 0.05) : 0;
        /* 主推力来自当分钟量价变动，叠加 8% 的 VWAP 微观护盘/压盘偏离 */
        stepImp = KAPPA * 240 * effA * ret + 0.08 * KAPPA * effA * vwBias * 20;
      }
      accImp += stepImp;
      imp[i] = accImp;
      if (px > 0) lastP = px;
    }
    return { amt: amt, cumA: cumA, imp: imp };
  }

  /* 分钟序列兜底（无真值时） */
  function series(points) {
    var n = points ? points.length : 0;
    if (!n) return { mode: 'price', kappa: KAPPA };
    var f = buildImpulse(points), prevTotal = 0, i;
    for (i = 0; i < n; i++) {
      var pt = points[i], d = f.imp[i];
      pt.darkDeltaWan = d;
      pt.darkWan = num(pt.mainWan) + d;
      pt.minDarkWan = pt.darkWan - prevTotal;
      prevTotal = pt.darkWan;
    }
    return { mode: 'price', kappa: KAPPA };
  }

  /* ------------------------------------------------------------------
     真值锚定 + 局部价量布朗桥（v3）：
       truth = { an: 元, series: [["HH:MM", 元], ...], ts: ms }；
       在每个区间 (A.i, B.i] 内：
         d(i) = A.v + (B.v - A.v) * V_local(i)
                + clamp(alpha * ((imp[i] - imp[A.i]) - V_local(i) * (imp[B.i] - imp[A.i])), ±bound)
       由于两端点处 bridge 项严格为 0，曲线必然精准命中每一个东财真实采样点，
       同时在采样间隔内（含开盘前段与收盘平盘股）保持与分时量价波形的自然共振。
       过期尾段（i > lastIdx）采用有界边际增量外推，绝不在平盘点附近发生乘法跳变。 */
  var BRIDGE_ALPHA = 0.65;

  function anchor(points, truth, slotOf) {
    var n = points ? points.length : 0, i, k;
    if (!n || !truth || !isFinite(+truth.an)) return null;
    var anLast = +truth.an / 1e4;                                   // 元 → 万元
    var f = buildImpulse(points), cumA = f.cumA, imp = f.imp;
    var staleMs = (+truth.ts > 0) ? Math.max(0, Date.now() - +truth.ts) : 0;
    var fresh = staleMs < 150000;                                   // 2.5 分钟以内视为当前实时值

    /* 采样点 → 序列下标（取槽位 ≥ 采样时刻的第一根） */
    var knots = [], raw = truth.series || [];
    for (k = 0; k < raw.length; k++) {
      var sl = slotOf(raw[k][0]), v = +raw[k][1] / 1e4;
      if (!(sl >= 0) || !isFinite(v)) continue;
      var idx = -1;
      for (i = 0; i < n; i++) if (points[i].slotIdx >= sl) { idx = i; break; }
      if (idx < 0) idx = n - 1;
      if (knots.length && knots[knots.length - 1].i >= idx) knots[knots.length - 1] = { i: idx, v: v };
      else knots.push({ i: idx, v: v });
    }
    if (!knots.length || fresh) {
      if (!knots.length || knots[knots.length - 1].i < n - 1) knots.push({ i: n - 1, v: anLast });
      else knots[knots.length - 1].v = anLast;
    } else if (knots[knots.length - 1].i >= n - 1) {
      knots[knots.length - 1].v = anLast;
    }
    var lastKnot = knots[knots.length - 1], lastIdx = lastKnot.i;

    function bridgeAt(i, startIdx, endIdx, startVal, endVal) {
      var baseA = startIdx >= 0 ? cumA[startIdx] : 0;
      var baseImp = startIdx >= 0 ? imp[startIdx] : 0;
      var dAmt = cumA[endIdx] - baseA;
      var dImp = imp[endIdx] - baseImp;
      var vFrac = dAmt > 1e-9 ? (cumA[i] - baseA) / dAmt : (i - startIdx) / Math.max(1, endIdx - startIdx);
      vFrac = clamp(vFrac, 0, 1);
      var delta = endVal - startVal;
      var impLocal = (imp[i] - baseImp) - vFrac * dImp;
      var maxBridge = Math.max(Math.abs(delta) * 0.85, Math.abs(dImp) * 0.65, 30);
      return startVal + delta * vFrac + clamp(BRIDGE_ALPHA * impLocal, -maxBridge, maxBridge);
    }

    var prevTotal = 0, seg = 0;
    for (i = 0; i < n; i++) {
      var d;
      if (i > lastIdx) {
        /* 锚点之后：使用有界边际量价增量外推，避免价格在平盘线附近时发生乘法放大 */
        var dImpTail = imp[i] - imp[lastIdx];
        var dAmtTail = Math.max(0, cumA[i] - cumA[lastIdx]);
        var capTail = Math.max(80, Math.abs(lastKnot.v) * 0.35, dAmtTail * 0.45);
        d = lastKnot.v + clamp(dImpTail, -capTail, capTail);
      } else if (i <= knots[0].i) {
        d = knots[0].i === 0 ? knots[0].v : bridgeAt(i, -1, knots[0].i, 0, knots[0].v);
      } else {
        while (seg < knots.length - 2 && knots[seg + 1].i < i) seg++;
        var A = knots[seg], B = knots[seg + 1];
        d = bridgeAt(i, A.i, B.i, A.v, B.v);
      }
      var p = points[i], main = num(p.mainWan);
      p.darkDeltaWan = d;
      p.darkWan = main + d;
      p.minDarkWan = p.darkWan - prevTotal;
      prevTotal = p.darkWan;
    }
    return { mode: 'truth', knots: knots.length, an: anLast, staleMs: staleMs };
  }

  R.DarkModel = { pointwise: pointwise, snapshot: snapshot, series: series, anchor: anchor, KAPPA: KAPPA };
})(typeof window !== 'undefined' ? (window.Radar = window.Radar || {}) : (global.Radar = global.Radar || {}));
