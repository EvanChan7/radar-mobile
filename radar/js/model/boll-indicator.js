/* ============================================================
   model/boll-indicator.js · BOLL(20,2) 三轨 + B/S 信号
   从 K 线页 kline/src/js/04b-signal.js 的 calcBoll 原样移植（口径一致）：
     · 中轨 = 20 根收盘的算术平均；标准差用**总体**口径（除以 N，不是 N-1），
       与券商软件一致；上/下轨 = 中轨 ± 2σ。
     · 带宽 bw / 通道位置 pb / 中轨 3 日斜率 slope 都是逐日数组。
     · 买卖事件按「通道形态 + 轨道穿越 + 量能」逐日识别，只用到当日及之前数据，
       无未来函数；同一类信号 4 日内去重，避免图上刷屏。
   数据：复用 wave 图已经拉好的日线 K（前复权，200 根）+ 量能指标，不再发请求。
   ============================================================ */
(function (R) {
  'use strict';

  var N = 20, K = 2;

  function fin(v) { return typeof v === 'number' && isFinite(v); }

  /* K：日线数组 [{d,o,c,h,l,v}]，ind：wave-indicator 的指标（需 volExpand/volShrink/volMA5） */
  function compute(K2, ind) {
    if (!K2 || !K2.length) return null;
    var n = K2.length, i, j;
    var mid = new Array(n), up = new Array(n), dn = new Array(n), bw = new Array(n), pb = new Array(n);
    for (i = 0; i < n; i++) { mid[i] = up[i] = dn[i] = bw[i] = pb[i] = NaN; }

    for (i = N - 1; i < n; i++) {
      var s = 0;
      for (j = i - N + 1; j <= i; j++) s += K2[j].c;
      var m = s / N, q = 0;
      for (j = i - N + 1; j <= i; j++) q += (K2[j].c - m) * (K2[j].c - m);
      var sd = Math.sqrt(q / N);
      mid[i] = m; up[i] = m + K * sd; dn[i] = m - K * sd;
      bw[i] = m > 0 ? (up[i] - dn[i]) / m : NaN;
      pb[i] = up[i] === dn[i] ? 0.5 : (K2[i].c - dn[i]) / (up[i] - dn[i]);
    }

    function slope(i2) {
      return (fin(mid[i2]) && fin(mid[i2 - 3])) ? (mid[i2] - mid[i2 - 3]) / mid[i2 - 3] : NaN;
    }
    var bwRank = new Array(n);
    for (i = 0; i < n; i++) bwRank[i] = NaN;
    for (i = N + 19; i < n; i++) {
      if (!fin(bw[i])) continue;
      var c = 0, t = 0;
      for (j = Math.max(N - 1, i - 119); j <= i; j++) {
        if (fin(bw[j])) { t++; if (bw[j] <= bw[i]) c++; }
      }
      bwRank[i] = t ? c / t : NaN;
    }

    /* 量能是否可用：日线有成交量且量能均线算出来了。缺量的票只判轨道穿越，不判放量/缩量。 */
    var volOk = !!(ind && ind.volMA5 && n > 0 && fin(ind.volMA5[n - 1]));
    function vE(i2) { return volOk && !!(ind.volExpand && ind.volExpand[i2]); }
    function vS(i2) { return volOk && !!(ind.volShrink && ind.volShrink[i2]); }
    function vBig(i2) { return volOk && K2[i2].v > 0 && fin(ind.volMA5[i2]) && ind.volMA5[i2] > 0 && K2[i2].v > ind.volMA5[i2] * 1.6; }

    var ev = [];
    for (i = 0; i < n; i++) ev.push([]);
    function add(i2, side, w, name, why) { ev[i2].push({ side: side, w: w, name: name, why: why }); }

    for (i = N + 5; i < n; i++) {
      var k = K2[i], p = K2[i - 1];
      var body = Math.abs(k.c - k.o);
      var upSh = k.h - Math.max(k.o, k.c), dnSh = Math.min(k.o, k.c) - k.l;
      var sl = slope(i);
      var exp = fin(bw[i - 3]) && bw[i] > bw[i - 3] * 1.08;
      var squeezed = false;
      for (j = i - 15; j < i; j++) if (j >= 0 && fin(bwRank[j]) && bwRank[j] <= 0.2) { squeezed = true; break; }

      /* —— 买入 —— */
      if (k.c > up[i] && p.c <= up[i - 1] && squeezed && vE(i))
        add(i, 'buy', 48, '缩口后放量突破上轨', '长期缩口后首次放量站上上轨，主升浪起爆');
      if (k.c > mid[i] && p.c <= mid[i - 1]) {
        if (vE(i)) {
          var w = sl >= -0.004 ? 38 : 24;
          var why = sl >= -0.004 ? '放量上穿中轨，由弱转强' : '放量上穿中轨，但中轨仍向下，偏超跌反弹';
          var pierced = false;
          for (j = i - 25; j < i; j++) if (j >= 0 && fin(dn[j]) && K2[j].l < dn[j]) { pierced = true; break; }
          if (pierced) { w += 6; why += '（前期刺破过下轨，W 底确认）'; }
          add(i, 'buy', w, '放量上穿中轨', why);
        } else if (sl >= 0) add(i, 'buy', 12, '上穿中轨（量能不足）', '无量上穿，需次日放量确认');
      }
      if (sl > 0.004 && k.c >= mid[i] && k.l <= mid[i] * 1.015 && k.c > k.o && (vS(i) || (volOk && k.v < ind.volMA5[i] * 0.85)))
        add(i, 'buy', 32, '缩量回踩中轨企稳', '上升趋势中缩量回踩中轨不破，低吸点');
      if (k.l < dn[i] && k.c > dn[i] && dnSh >= body && !(sl < -0.02 && exp))
        add(i, 'buy', vE(i) ? 30 : 20, '刺破下轨收回', '恐慌盘宣泄后收回下轨内，超跌反弹');

      /* —— 卖出 —— */
      if (k.c < mid[i] && p.c >= mid[i - 1]) {
        if (vE(i)) add(i, 'sell', -42, '放量跌破中轨', '放量砸穿 20 日生命线，趋势转坏');
        else if (sl > 0.004 && vS(i)) add(i, 'sell', -8, '缩量跌破中轨', '上升趋势中缩量刺穿，可能是洗盘，等 2 日内能否收回');
        else add(i, 'sell', -28, '跌破中轨', '失守 20 日成本线，转入弱势区');
      }
      var touched = Math.max(p.h, k.h) >= Math.min(up[i], up[i - 1]) * 0.998;
      var ranUp = K2[i].c / K2[i - 10].c > 1.04;
      var notSqueeze = !(fin(bwRank[i]) && bwRank[i] <= 0.25);
      var steep = sl > 0.012;
      if (touched && ranUp && notSqueeze && k.c < up[i] && (k.c < k.o || upSh > body * 1.5) && p.c >= mid[i - 1] && (!steep || vBig(i))) {
        if (vBig(i) && upSh >= body) add(i, 'sell', -46, '上轨放量滞涨', '上轨附近放巨量收长上影，疑似主力出货');
        else if (!exp) add(i, 'sell', -34, '上轨受阻回落', '冲上轨失败收回，短线动能衰竭');
      }
      if (sl < -0.004 && k.h >= mid[i] * 0.99 && k.c < mid[i] && k.c < k.o && p.c < mid[i - 1])
        add(i, 'sell', -26, '反抽中轨不过', '下降趋势中反弹到中轨就被压回，别抄底');
      if (k.c < dn[i] && exp && sl < -0.004)
        add(i, 'sell', -40, '开口向下破下轨', '通道向下张口，瀑布式下跌，禁止抄底');
    }

    /* 当日信号：取权重绝对值最大的事件；同类 4 日内只标第一次 */
    var sig = [];
    for (i = 0; i < n; i++) {
      var list = ev[i];
      if (!list.length) { sig.push(null); continue; }
      var best = list[0];
      for (j = 1; j < list.length; j++) if (Math.abs(list[j].w) > Math.abs(best.w)) best = list[j];
      var dup = false;
      for (j = Math.max(0, i - 4); j < i; j++) {
        var prior = ev[j];
        for (var z = 0; z < prior.length; z++) if (prior[z].name === best.name) { dup = true; break; }
        if (dup) break;
      }
      sig.push(dup ? null : best);
    }

    return { mid: mid, up: up, dn: dn, bw: bw, pb: pb, bwRank: bwRank, slope: slope, ev: ev, sig: sig };
  }

  R.BollInd = { compute: compute, N: N, K: K };
})(window.Radar);
