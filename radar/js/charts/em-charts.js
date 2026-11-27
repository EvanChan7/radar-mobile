/* ============================================================
   charts/em-charts.js · 移动端实时资金流向图（当日分时五档累计净流入）
   5 条曲线：主力(紫) / 超大单(红) / 大单(橙) / 中单(黄) / 小单(蓝)
   时间显示在标题行右侧；触控滑动时同步更新上方五档资金数值
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, D = R.Draw, P = R.Palette, F = R.Fmt;

  var KEYS = ['mainWan', 'superWan', 'bigWan', 'medWan', 'smallWan'];
  var AMT_IDS = {
    mainWan: 'rtMainAmt', superWan: 'rtSuperAmt', bigWan: 'rtBigAmt',
    medWan: 'rtMedAmt', smallWan: 'rtSmallAmt'
  };
  function colorOf(key) {
    return { mainWan: P.em.main, superWan: P.em['super'], bigWan: P.em.big, medWan: P.em.med, smallWan: P.em.small }[key];
  }
  var LINE_ORDER = [['smallWan', 1.25], ['medWan', 1.25], ['bigWan', 1.4], ['superWan', 1.5], ['mainWan', 1.9]];

  var hoverIdx = null;
  var timeEl = null;
  var RT = { padL: 0, padR: 0, padT: 16, padB: 24 };
  var rtMeta = null;

  function intraday() {
    var c = S.seriesCache[S.selectedCode];
    return (c && c.intraday && c.intraday.length) ? c : null;
  }

  function gridLabels(ctx, ch, padL, padR, padT, plotH, min, max, rows) {
    ctx.font = D.font(11, 400); ctx.fillStyle = P.axis; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    for (var r = 0; r <= rows; r++) {
      var y = padT + (r / rows) * plotH;
      D.hline(ch, ctx, y, padL, ch.W - padR, P.grid);
      var ly = y + (r === 0 ? 13 : -5);
      ctx.fillText(F.emAxis(min + (1 - r / rows) * (max - min)), padL, ly);
    }
  }

  function rtDraw(ctx, ch) {
    rtMeta = null;
    var cache = intraday();
    if (!cache) return;
    var pts = cache.intraday;
    var hasFlow = !!cache.hasFlow;
    var W = ch.W, H = ch.H, plotW = W - RT.padL - RT.padR, plotH = H - RT.padT - RT.padB, i, k;
    var min = 0, max = 0;
    if (hasFlow) {
      for (i = 0; i < pts.length; i++) {
        for (k = 0; k < KEYS.length; k++) {
          var v = pts[i][KEYS[k]] || 0;
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
    }
    if (min === max) { min -= 500; max += 500; }
    else { var sp = max - min; min -= sp * 0.08; max += sp * 0.08; }

    function xAt(slot) { return RT.padL + (slot / 240) * plotW; }
    function yAt(v) { return RT.padT + (1 - (v - min) / (max - min)) * plotH; }

    gridLabels(ctx, ch, RT.padL, RT.padR, RT.padT, plotH, min, max, 4);
    var xt = [[1, '09:31', 'left'], [60, '10:30', 'center'], [120, '11:30', 'center'], [180, '14:00', 'center'], [240, '15:00', 'right']];
    ctx.font = D.font(11, 400); ctx.fillStyle = P.axis; ctx.textBaseline = 'alphabetic';
    xt.forEach(function (t) {
      var x = xAt(t[0]);
      if (t[0] > 1 && t[0] < 240) D.vline(ch, ctx, x, RT.padT, RT.padT + plotH, P.grid);
      ctx.textAlign = t[2]; ctx.fillText(t[1], t[2] === 'left' ? RT.padL : (t[2] === 'right' ? W - RT.padR : x), H - 6);
    });
    if (min < 0 && max > 0) D.hline(ch, ctx, yAt(0), RT.padL, W - RT.padR, P.zero);

    if (!hasFlow) {
      ctx.font = D.font(12, 400); ctx.fillStyle = P.axis; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('分时资金流暂未获取到', RT.padL + plotW / 2, RT.padT + plotH / 2 - 8);
      ctx.textBaseline = 'alphabetic';
      return;
    }

    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    LINE_ORDER.forEach(function (d) {
      D.polyline(ctx, pts.length, function (j) { return xAt(pts[j].slotIdx); }, function (j) { return yAt(pts[j][d[0]] || 0); });
      ctx.strokeStyle = colorOf(d[0]); ctx.lineWidth = d[1]; ctx.stroke();
    });
    rtMeta = { min: min, max: max, plotH: plotH, plotW: plotW };
  }

  function rtOver(ctx, ch) {
    var cache = intraday();
    if (hoverIdx === null || !cache || !rtMeta || hoverIdx >= cache.intraday.length) return false;
    var pt = cache.intraday[hoverIdx], x = RT.padL + (pt.slotIdx / 240) * rtMeta.plotW;
    D.vline(ch, ctx, x, RT.padT, RT.padT + rtMeta.plotH, P.axis);
    KEYS.forEach(function (k) {
      D.dot(ctx, x, RT.padT + (1 - ((pt[k] || 0) - rtMeta.min) / (rtMeta.max - rtMeta.min)) * rtMeta.plotH, colorOf(k));
    });
    D.timePill(ctx, ch.W, ch.H, x, pt.time);
  }

  function updateHuds() {
    var cache = intraday();
    var hasRtFlow = !!(cache && cache.hasFlow);
    var pts = cache ? cache.intraday : null;
    var ri = (hasRtFlow && pts && pts.length)
      ? ((hoverIdx !== null && hoverIdx < pts.length) ? hoverIdx : pts.length - 1)
      : -1;
    /* 触控滑动时同步更新五档数值，松手后恢复最新值 */
    if (ri >= 0 && hoverIdx !== null) {
      var pt = pts[ri];
      KEYS.forEach(function (k) {
        var el = R.$(AMT_IDS[k]);
        if (!el) return;
        var v = pt[k];
        R.setText(el, F.flowAuto(v, true));
        R.setClass(el, 'm-rt-v ' + F.valClass(v));
      });
    } else if (R.RadarPanel && R.RadarPanel.update) {
      /* 恢复快照的五档资金与占比 */
      var q = S.quotesMap[S.selectedCode] || {};
      if (hasRtFlow) {
        KEYS.forEach(function (k) {
          var el = R.$(AMT_IDS[k]);
          if (!el) return;
          var v = q[k];
          R.setText(el, F.flowAuto(v, true));
          R.setClass(el, 'm-rt-v ' + (v !== undefined ? F.valClass(v) : 'val-flat'));
        });
      }
    }
  }

  function bindHover(ch, toIdx) {
    var cv = ch.over;
    function setAt(clientX) {
      var rect = ch.measure();
      var i = toIdx(clientX - rect.left, rect.width);
      if (i !== null && i !== hoverIdx) { hoverIdx = i; ch.invalidateOver(); updateHuds(); }
    }
    cv.addEventListener('pointerenter', function () { ch.rect = null; });
    cv.addEventListener('pointerdown', function (e) { ch.rect = null; setAt(e.clientX); });
    cv.addEventListener('pointermove', function (e) { setAt(e.clientX); });
    var leave = function () { if (hoverIdx !== null) { hoverIdx = null; ch.invalidateOver(); updateHuds(); } };
    cv.addEventListener('pointerup', leave);
    cv.addEventListener('pointerleave', leave);
    cv.addEventListener('pointercancel', leave);
  }

  R.EmCharts = {
    init: function (els) {
      if (!els || !els.realtime) return;
      var ch = R.Charts.create({ el: els.realtime, drawBase: rtDraw, drawOver: rtOver, deps: ['intraday'] });
      timeEl = els.rtTime || R.$('rtFlowTime');
      bindHover(ch, function (x, w) {
        var cache = intraday(); if (!cache || !w) return null;
        var slot = Math.round(((x - RT.padL) / (w - RT.padL - RT.padR)) * 240);
        return R.nearestBySlot(cache.intraday, Math.max(0, Math.min(240, slot)));
      });
    },
    updateHuds: updateHuds,
    resetHover: function () { hoverIdx = null; }
  };
})(window.Radar);
