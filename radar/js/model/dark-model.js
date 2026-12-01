/* ============================================================
   model/dark-model.js · 暗盘曲线引擎 v4（单一真值源）
   ------------------------------------------------------------
   核心原则（用户明确要求）：东财的暗盘数值是唯一正确值。
     · 卡片读数、曲线末点、分时线全部来自同一份东财真值；
     · 曲线上不出现任何「估算模型」生成的数值 —— 每个点要么是真值
       采样点本身，要么是两个相邻真值采样点之间的线性插值；
     · 没有真值就不画暗盘线，绝不编造一条脱离真值的估算曲线。

   truth 结构（S.darkTruth[code]）：
     { an, m7, m8,                       // 最新真值（元）；m8 = 含暗盘，m7 = 明盘，an = 暗盘增量
       samples: [ {t:'HH:MM', m8, m7, an, ts}, ... ],   // 累积的东财真值采样点
       date, today, ts }

   points 是 buildDetail 生成的分钟序列（含 slotIdx）。anchor 把真值采样点
   映射到分钟槽位，逐分钟线性插值，末点严格 == 最新真值 m8 / an。
   ============================================================ */
(function (R) {
  'use strict';

  function num(x) { x = +x; return isFinite(x) ? x : 0; }

  /* 没有真值时：暗盘不估算，直接等于明盘（暗盘增量为 0）。
     这样图上不会出现一条与东财真值无关的第二套曲线。 */
  function pointwise(mainWan) {
    return { mainWan: mainWan, darkDeltaWan: 0, totalWithDarkWan: mainWan };
  }

  /* 兼容旧调用：无任何真值信息时，含暗盘 == 明盘（暗盘 0），不猜。 */
  function snapshot(mainWan) {
    return { mainWan: mainWan, darkDeltaWan: 0, totalWithDarkWan: mainWan };
  }

  /* 兼容旧调用：无真值的分钟序列，暗盘曲线与明盘重合，不画第二条数值。 */
  function series(points) {
    var n = points ? points.length : 0, prev = 0, i;
    for (i = 0; i < n; i++) {
      var pt = points[i], main = num(pt.mainWan);
      pt.darkDeltaWan = 0;
      pt.darkWan = main;
      pt.minDarkWan = pt.darkWan - prev;
      prev = pt.darkWan;
    }
    return { mode: 'none' };
  }

  /* ------------------------------------------------------------------
     纯真值锚定（v4）：
       1. 把每个东财真值采样点映射到分钟序列的槽位下标；
       2. 采样点之间线性插值（只是「连线」，不是估算模型）；
       3. 末点强制 == 最新真值 —— 保证曲线终点与卡片读数逐字一致；
       4. 不在任何位置引入价量推算、布朗桥或外推。
     返回 { mode:'truth', knots, an, m8, m7 }。 */
  function anchor(points, truth, slotOf) {
    var n = points ? points.length : 0, i, k;
    if (!n || !truth) return null;
    var m8Last = num(truth.m8) / 1e4;      // 元 → 万元（含暗盘总额，东财真值）
    var m7Last = num(truth.m7) / 1e4;      // 明盘真值
    var anLast = num(truth.an) / 1e4;      // 暗盘增量真值
    if (!isFinite(Number(truth.m8))) return null;

    /* 采样点 → (槽位下标, 真值)。同一槽位后者覆盖前者；下标单调递增。 */
    var raw = truth.samples || [];
    var knots = [];
    for (k = 0; k < raw.length; k++) {
      var s = raw[k];
      var v8 = num(s.m8) / 1e4;
      var v7 = num(s.m7) / 1e4;
      var va = num(s.an) / 1e4;
      if (!isFinite(Number(s.m8))) continue;
      var sl = slotOf(s.t);
      if (!(sl >= 0)) continue;
      var idx = -1;
      for (i = 0; i < n; i++) if (points[i].slotIdx >= sl) { idx = i; break; }
      if (idx < 0) idx = n - 1;
      var knot = { i: idx, v8: v8, v7: v7, va: va };
      if (knots.length && knots[knots.length - 1].i === idx) knots[knots.length - 1] = knot;
      else if (!knots.length || knots[knots.length - 1].i < idx) knots.push(knot);
    }

    /* 末点必须是最新真值：榜单返回的是「查询时刻的累计值」，对应当下。
       即便它和最后一个采样点同一分钟，也用最新值覆盖，确保曲线末点 == 卡片。 */
    var last = { i: n - 1, v8: m8Last, v7: m7Last, va: anLast };
    if (knots.length && knots[knots.length - 1].i >= n - 1) knots[knots.length - 1] = last;
    else knots.push(last);
    if (!knots.length) knots.push(last);

    /* 逐分钟线性插值：首点之前从 0 连到第一个真值点，之后逐段连线。 */
    var seg = 0, prev8 = 0, i;
    for (i = 0; i < n; i++) {
      var v8, va, v7;
      if (i <= knots[0].i) {
        var span0 = knots[0].i > 0 ? knots[0].i : 1;
        var w0 = knots[0].i > 0 ? (i / span0) : 1;
        v8 = knots[0].v8 * w0;
        va = knots[0].va * w0;
        v7 = knots[0].v7 * w0;
        /* 首点（i===knot.i）必须精确等于真值，避免除法取整误差 */
        if (i === knots[0].i) { v8 = knots[0].v8; va = knots[0].va; v7 = knots[0].v7; }
      } else {
        while (seg < knots.length - 2 && knots[seg + 1].i < i) seg++;
        var A = knots[seg], B = knots[seg + 1];
        var w = B.i > A.i ? (i - A.i) / (B.i - A.i) : 1;
        if (i >= B.i) w = 1;
        v8 = A.v8 + (B.v8 - A.v8) * w;
        va = A.va + (B.va - A.va) * w;
        v7 = A.v7 + (B.v7 - A.v7) * w;
      }
      /* 末点绝对精确：直接写最新真值，杜绝任何浮点插值误差 */
      if (i === n - 1) { v8 = m8Last; va = anLast; v7 = m7Last; }

      var p = points[i];
      /* 明盘线同样锚定东财真值 m7 —— 「明暗 / 主力」两条线同源，
         不再出现「明盘走快照 f62、暗盘走榜单」的两套口径。 */
      if (isFinite(v7)) p.mainWan = v7;
      p.darkWan = v8;
      p.darkDeltaWan = va;
      p.minDarkWan = v8 - prev8;
      prev8 = v8;
    }
    return { mode: 'truth', knots: knots.length, an: anLast, m8: m8Last, m7: m7Last };
  }

  R.DarkModel = {
    pointwise: pointwise, snapshot: snapshot, series: series, anchor: anchor
  };
})(typeof window !== 'undefined' ? (window.Radar = window.Radar || {}) : (global.Radar = global.Radar || {}));
