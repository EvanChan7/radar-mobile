/* ============================================================
   charts/xiaoxiba-chart.js · 小西八分时主图
   均线系统 / 阻力支撑中轴 / 均价·现价 / 买卖信号 / MACD 背离
   与分时图共用 241 槽位坐标系，保证交叉线与所有副图严格对齐。
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, D = R.Draw, P = R.Palette;
  var PAD_T = 16, PAD_B = 24, ROWS = 4;
  var meta = null;

  function getData() { return R.XiaoBaInd ? R.XiaoBaInd.getData() : null; }

  function dashed(ctx, ch, y, x1, x2, color, pattern, width) {
    ctx.save();
    ctx.setLineDash(pattern);
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 1;
    ctx.beginPath(); ctx.moveTo(x1, ch.snap(y)); ctx.lineTo(x2, ch.snap(y)); ctx.stroke();
    ctx.restore();
  }

  function drawBase(ctx, ch) {
    meta = null;
    var data = getData();
    if (!data || !data.res) return;
    var pts = data.intraday, n = pts.length, off = data.offset, res = data.res;
    var W = ch.W, H = ch.H, plotH = H - PAD_T - PAD_B;
    var xAt = function (k) { return D.slotX(W, pts[k].slotIdx); };
    var i, k;

    /* —— 量程：价格 + 均线 + 阻力支撑 —— */
    var minP = Infinity, maxP = -Infinity;
    function take(v) { if (v > 0) { if (v < minP) minP = v; if (v > maxP) maxP = v; } }
    take(res.support); take(res.resist); take(res.mid);
    for (i = 0; i < n; i++) {
      take(pts[i].price); take(pts[i].vwap);
    }
    if (!isFinite(minP)) { minP = 0; maxP = 1; }
    else if (minP === maxP) { minP -= 0.5; maxP += 0.5; }
    else { var ps = maxP - minP; minP -= ps * 0.10; maxP += ps * 0.12; }
    var rangeP = maxP - minP;
    function yP(v) { return PAD_T + (1 - (v - minP) / rangeP) * plotH; }

    /* —— 网格 —— */
    for (var r = 0; r <= ROWS; r++) D.hline(ch, ctx, PAD_T + (r / ROWS) * plotH, D.PAD_X, W - D.PAD_X, P.grid);
    for (r = 1; r <= 3; r++) D.vline(ch, ctx, D.slotX(W, r * 60), PAD_T, PAD_T + plotH, P.grid);

    /* —— STICKLINE(1,支撑,阻力,6,0) 区间底色（30% 不透明度） —— */
    ctx.fillStyle = 'rgba(16,16,32,0.30)';
    ctx.fillRect(D.PAD_X, yP(res.resist), W - 2 * D.PAD_X, Math.max(1, yP(res.support) - yP(res.resist)));

    /* —— 阻力 / 支撑 / 中轴（顶底线再细 50%、60% 不透明度） —— */
    dashed(ctx, ch, yP(res.resist), D.PAD_X, W - D.PAD_X, 'rgba(255,102,136,0.60)', [5, 3], 0.5);
    dashed(ctx, ch, yP(res.support), D.PAD_X, W - D.PAD_X, 'rgba(0,221,221,0.60)', [5, 3], 0.5);
    dashed(ctx, ch, yP(res.mid), D.PAD_X, W - D.PAD_X, 'rgba(170,170,170,0.55)', [1, 3], 0.5);

    /* —— 均价线 / 现价线：与【高抛低吸】同一套配色与线宽 —— */
    D.polyline(ctx, n, xAt, function (j) { return yP(pts[j].vwap); }, function (j) { return !(pts[j].vwap > 0); });
    ctx.strokeStyle = P.vwap; ctx.lineWidth = 1.1; ctx.stroke();
    D.polyline(ctx, n, xAt, function (j) { return yP(pts[j].price); }, function (j) { return !(pts[j].price > 0); });
    ctx.strokeStyle = P.price; ctx.lineWidth = 1.5; ctx.lineJoin = 'round'; ctx.stroke();

    /* —— 买卖信号 —— */
    var lastX = {};
    function label(text, x, y, color, key) {
      /* 右侧留出末端现价标签的空间，避免两个标签叠在一起 */
      if (x > W - 52) return;
      if (key) { if (x - (lastX[key] === undefined ? -999 : lastX[key]) < 30) return; lastX[key] = x; }
      if (R.Min1Charts && R.Min1Charts.drawStrokedLabel) {
        R.Min1Charts.drawStrokedLabel(ctx, text, x, y, color);
      } else {
        ctx.font = D.font(9.5, 700); ctx.textAlign = 'center';
        ctx.fillStyle = color; ctx.fillText(text, x, y);
      }
    }
    function clampX(x) { return Math.max(16, Math.min(W - 16, x)); }
    function clampY(y) { return Math.max(PAD_T + 11, Math.min(PAD_T + plotH - 8, y)); }

    for (i = 0; i < n; i++) {
      k = off + i;
      var px = pts[i].price;
      if (!(px > 0)) continue;
      var x = xAt(i), tx = clampX(x);

      /* 支撑上穿：买（仅文字标注，保持主图简洁） */
      if (res.longCrossSupport[k]) label('↖买', tx, clampY(yP(px * 0.9975)), '#FF44FF', 'buy');

      /* 阻力上穿：卖（仅文字标注） */
      if (res.longCrossResist[k]) label('↗卖', tx, clampY(yP(px * 1.0025)), '#44FF44', 'sell');

      /* MACD 背离与金叉死叉：仅文字标注，↖/↗ 已表达方向 */
      if (res.strongBuy[k]) label('↖强买', tx, clampY(yP(px - px / 250)), '#FF00FF', 'strongBuy');
      if (res.divBuy[k]) label('↖背离买', tx, clampY(yP(px - px / 334)), '#FF44FF', 'divBuy');
      if (res.divSell[k]) label('↗背离卖', tx, clampY(yP(px + px / 334)), '#44FF44', 'divSell');
      if (res.strongSell[k]) label('↗强卖', tx, clampY(yP(px + px / 250)), '#00FF00', 'strongSell');
      if (res.lowGolden[k]) label('↖低金', tx, clampY(yP(px - px / 167)), '#FF88FF', 'lowGolden');
      if (res.highDeath[k]) label('↗高死', tx, clampY(yP(px + px / 167)), '#88FF88', 'highDeath');
    }

    /* —— CURRBARSCOUNT=8：顶 / 底 / 中 标注 —— */
    var dp = (S.seriesCache[S.selectedCode] && S.seriesCache[S.selectedCode].isEtf) ? 3 : 2;
    var markI = Math.max(0, n - 8);
    var mx = Math.min(W - D.PAD_X - 2, xAt(markI) + 26);
    ctx.font = D.font(10, 500); ctx.textAlign = 'right';
    ctx.fillStyle = '#FF6688'; ctx.fillText('▼顶 ' + res.resist.toFixed(dp), mx, clampY(yP(res.resist) - 3));
    ctx.fillStyle = '#00DDDD'; ctx.fillText('▲底 ' + res.support.toFixed(dp), mx, clampY(yP(res.support) + 12));
    ctx.fillStyle = '#DDDDDD'; ctx.fillText('◆中', mx, clampY(yP(res.mid) - 3));

    /* —— 末端现价：← xx.xx（右对齐贴最后一根，避免被裁切） —— */
    if (n) {
      var last = pts[n - 1];
      if (last.price > 0) {
        var lastXPos = Math.min(W - D.PAD_X - 2, xAt(n - 1) + 4);
        ctx.save();
        ctx.font = D.font(9.5, 700); ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
        ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = '#1C1C1E';
        var endTxt = '← ' + last.price.toFixed(dp);
        ctx.strokeText(endTxt, lastXPos, clampY(yP(last.price) - 9));
        ctx.fillStyle = P.price; ctx.fillText(endTxt, lastXPos, clampY(yP(last.price) - 9));
        ctx.restore();
      }
    }

    /* —— 坐标轴 —— */
    ctx.font = D.font(11, 400); ctx.textBaseline = 'alphabetic';
    for (r = 0; r <= ROWS; r++) {
      var ratio = 1 - r / ROWS, ly = PAD_T + (r / ROWS) * plotH + (r === 0 ? 13 : -5);
      ctx.fillStyle = P.priceText; ctx.textAlign = 'left';
      ctx.fillText((minP + ratio * rangeP).toFixed(dp), D.PAD_X, ly);
    }
    D.timeAxis(ctx, W, H - 6);
    meta = { minP: minP, rangeP: rangeP, plotH: plotH };
  }

  function drawOver(ctx, ch) {
    var idx = R.Hover.activeIndex();
    var data = getData();
    if (idx === null || !meta || !data || idx >= data.intraday.length) return false;
    var pt = data.intraday[idx], x = D.slotX(ch.W, pt.slotIdx);
    D.vline(ch, ctx, x, PAD_T, PAD_T + meta.plotH, P.axis);
    var y = PAD_T + (1 - (pt.price - meta.minP) / meta.rangeP) * meta.plotH;
    if (pt.price > 0) D.dot(ctx, x, y, P.price);
    D.timePill(ctx, ch.W, ch.H, x, pt.time);
  }

  R.XiaoBaChart = {
    init: function (el) {
      var ch = R.Charts.create({ el: el, drawBase: drawBase, drawOver: drawOver, deps: ['intraday'] });
      R.Hover.link(ch);
      return ch;
    },
    getData: getData
  };
})(window.Radar);
