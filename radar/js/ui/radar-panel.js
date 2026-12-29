/* ============================================================
   ui/radar-panel.js · 展开分时面板：右上角主力意图胶囊 + 触控 HUD + 五档资金条
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, F = R.Fmt, $ = R.$;
  var el = {};
  var emptySince = 0, emptyCode = '', emptyTimer = 0;
  var lastIntentDetail = '';
  var MAIN_KEY = 'em_radar_main_chart_v1';
  var mainChart = 'highlow';   /* highlow | xiaoxiba */
  var menuOpen = false;

  function loadMain() {
    try {
      var v = localStorage.getItem(MAIN_KEY);
      if (v === 'xiaoxiba' || v === 'highlow') mainChart = v;
    } catch (e) {}
  }
  function saveMain() {
    try { localStorage.setItem(MAIN_KEY, mainChart); } catch (e) {}
  }

  function mainName() { return mainChart === 'xiaoxiba' ? '小西八' : '高抛低吸'; }

  function closeMenu() {
    if (!menuOpen) return;
    menuOpen = false;
    if (el.mainPickMenu) el.mainPickMenu.hidden = true;
    if (el.btnMainChart) el.btnMainChart.setAttribute('aria-expanded', 'false');
  }

  function setMain(next) {
    if (next !== 'highlow' && next !== 'xiaoxiba') return;
    closeMenu();
    if (next === mainChart) return;
    mainChart = next;
    saveMain();
    syncMainView();
    if (R.Charts) { R.Charts.invalidateData('intraday'); R.Charts.invalidateData('min1'); }
    updateHud();
  }

  function syncMainView() {
    if (el.mainChartName) el.mainChartName.textContent = mainName();
    if (el.chartTrend) el.chartTrend.hidden = mainChart !== 'highlow';
    if (el.chartXiaoBa) el.chartXiaoBa.hidden = mainChart !== 'xiaoxiba';
    if (el.btnMainChart) el.btnMainChart.title = '分时主图：' + mainName() + '（点击切换）';
    if (el.mainPickMenu) {
      var opts = el.mainPickMenu.querySelectorAll('.main-pick-opt');
      for (var i = 0; i < opts.length; i++) {
        var on = opts[i].getAttribute('data-main') === mainChart;
        opts[i].classList.toggle('is-active', on);
        opts[i].setAttribute('aria-checked', on ? 'true' : 'false');
      }
    }
    if (R.SubEditor) R.SubEditor.sync(mainChart);
  }

  function init() {
    ['expandPane', 'mLegend', 'mLegendXiaoBa', 'mHud', 'mRtStrip', 'volScale', 'hudVol', 'absorbScale', 'hudAbsorb',
     'hudChange', 'hudPrice', 'hudVwap',
     'mainActionBadge', 'mainActionText', 'btnMainChart', 'btnSubEdit',
     'mainChartName', 'mainPickMenu',
     'mMin1Signals', 'min1SigHigh', 'min1SigLow', 'min1SigTop',
     'chartTrend', 'chartXiaoBa', 'subMin1Diff',
     'subHighSentinel', 'subTopEscape', 'subLowDive',
     'highSentinelScale', 'topEscapeScale', 'lowDiveScale',
     'hudHighSentinel', 'hudTopEscape', 'hudLowDive',
     'hudMin1Diff',
     'chartLoading', 'chartLoadingText', 'chartRetry',
     'rtMainAmt', 'rtMainRatio', 'rtSuperAmt', 'rtSuperRatio',
     'rtBigAmt', 'rtBigRatio', 'rtMedAmt', 'rtMedRatio', 'rtSmallAmt', 'rtSmallRatio'
    ].forEach(function (id) { el[id] = $(id); });

    loadMain();

    if (el.btnMainChart) {
      el.btnMainChart.addEventListener('click', function (e) {
        e.stopPropagation();
        menuOpen = !menuOpen;
        if (el.mainPickMenu) el.mainPickMenu.hidden = !menuOpen;
        el.btnMainChart.setAttribute('aria-expanded', menuOpen ? 'true' : 'false');
      });
    }
    if (el.mainPickMenu) {
      el.mainPickMenu.addEventListener('click', function (e) {
        e.stopPropagation();
        var b = e.target.closest('.main-pick-opt');
        if (b) setMain(b.getAttribute('data-main'));
      });
    }
    document.addEventListener('click', function (e) {
      if (!menuOpen) return;
      if (el.mainPickMenu && el.mainPickMenu.contains(e.target)) return;
      if (el.btnMainChart && el.btnMainChart.contains(e.target)) return;
      closeMenu();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(); });

    if (el.btnSubEdit) {
      el.btnSubEdit.addEventListener('click', function (e) {
        e.stopPropagation();
        if (R.SubEditor) R.SubEditor.open();
      });
    }
    syncMainView();

    if (el.mainActionBadge) {
      el.mainActionBadge.addEventListener('click', function (e) {
        e.stopPropagation();
        if (lastIntentDetail && R.Toast && R.Toast.show) R.Toast.show(lastIntentDetail, 3800);
      });
    }

    if (el.chartRetry) {
      el.chartRetry.addEventListener('click', function () {
        el.chartRetry.disabled = true;
        emptySince = Date.now() - 3000;
        if (R.Guard && R.Guard.unstick) R.Guard.unstick();
        if (R.App && R.App.refresh) R.App.refresh(true);
        paintEmpty();
        setTimeout(function () { el.chartRetry.disabled = false; }, 1200);
      });
    }
  }

  function hasIntraday() {
    var c = S.seriesCache[S.selectedCode];
    return !!(c && c.intraday && c.intraday.length);
  }

  function paintEmpty() {
    if (!el.chartLoadingText || !el.chartRetry) return;
    var code = S.selectedCode;
    if (!code) return;
    if (code !== emptyCode) { emptyCode = code; emptySince = 0; }
    if (!emptySince) emptySince = Date.now();
    var ms = Date.now() - emptySince;
    var cooling = !!(R.Guard && R.Guard.status && R.Guard.status().cooling);
    var txt;
    if (ms < 3000) txt = '分时数据加载中…';
    else if (cooling) txt = '行情接口暂时接不通，正在自动重试';
    else if (ms < 8000) txt = '分时数据加载中…';
    else txt = '分时数据没取到';
    R.setText(el.chartLoadingText, txt);
    el.chartRetry.hidden = ms < 3000;
  }

  function armEmptyTimer() {
    if (emptyTimer) return;
    emptyTimer = setTimeout(function () {
      emptyTimer = 0;
      if (!S.selectedCode || hasIntraday()) return;
      paintEmpty();
      if (!hasIntraday()) armEmptyTimer();
    }, 1000);
  }

  function stopEmptyTimer() {
    if (emptyTimer) { clearTimeout(emptyTimer); emptyTimer = 0; }
    emptySince = 0;
  }

  function setTier(amtEl, ratioEl, amt, ratio) {
    if (!amtEl || !ratioEl) return;
    var has = amt !== null && amt !== undefined && isFinite(amt);
    R.setText(amtEl, F.flowAuto(amt, false));
    R.setClass(amtEl, 'm-rt-v ' + (has ? F.valClass(amt) : 'val-flat'));
    R.setText(ratioEl, (ratio !== null && ratio !== undefined && isFinite(ratio)) ? F.pct(ratio, 1, false) : '-');
  }

  function update() {
    var code = S.selectedCode;
    if (!code) { stopEmptyTimer(); return; }
    var q = S.quotesMap[code] || {}, cache = S.seriesCache[code];
    var isEtf = !!(cache ? cache.isEtf : (R.App && R.App.isEtf && R.App.isEtf(code)));
    if (el.expandPane) el.expandPane.classList.toggle('is-etf', isEtf);

    var has = !!(cache && cache.intraday && cache.intraday.length);
    if (el.chartLoading) R.setClass(el.chartLoading, 'chart-loading' + (has ? '' : ' show'));
    if (has) stopEmptyTimer();
    else { paintEmpty(); armEmptyTimer(); }
    if (el.volScale) {
      R.setText(el.volScale, (has && R.VolumeChart) ? '峰值 ' + F.volume(R.VolumeChart.scale(cache).peak) : '-');
      R.setText(el.absorbScale, (has && R.AbsorbChart) ? '峰值 ' + R.AbsorbChart.scale(cache).peak.toFixed(1) : '-');
    }
    if (has && cache) paintSubNotes(cache);

    if (el.mainActionBadge) {
      if (isEtf || !has || !R.MainForce) {
        el.mainActionBadge.hidden = true;
        lastIntentDetail = '';
      } else {
        var act = R.MainForce.evaluate(code);
        el.mainActionBadge.hidden = false;
        R.setClass(el.mainActionBadge, 'm-intent-pill m-flow-only ' + (act.cls || 'act-neutral'));
        R.setText(el.mainActionText, act.shortLabel || act.label || '-');
        lastIntentDetail = act.detail || '';
        R.setAttr(el.mainActionBadge, 'title', lastIntentDetail);
      }
    }

    if (!isEtf) {
      setTier(el.rtMainAmt, el.rtMainRatio, q.mainWan, q.mainRatio);
      setTier(el.rtSuperAmt, el.rtSuperRatio, q.superWan, q.superRatio);
      setTier(el.rtBigAmt, el.rtBigRatio, q.bigWan, q.bigRatio);
      setTier(el.rtMedAmt, el.rtMedRatio, q.medWan, q.medRatio);
      setTier(el.rtSmallAmt, el.rtSmallRatio, q.smallWan, q.smallRatio);
    }
    if (R.App && R.App.fetchKline1m) R.App.fetchKline1m(code);
    /* 波段信号灯是日线口径，5 分钟一刷；sync 内部按 TTL 节流，不会跟着 6 秒心跳发请求 */
    if (R.WaveChart) R.WaveChart.sync(code);
    /* BOLL 与波段图共用日线数据：这里只重置读数与画布，请求仍由 WaveChart 统一节流 */
    if (R.BollChart) R.BollChart.sync();
    updateHud();
  }

  /* —— 三张通达信独立副图的标题注释（同桌面版 paintSubNotes）——
     量程徽标：当日峰值；副图读数：无光标时是「触发 N 分钟」，有光标时是那一分钟的强度。 */
  function paintSubNotes(cache) {
    var hl = cache && cache.hl, hh = 0, tt = 0, ll = 0, i;
    if (hl) {
      var len = hl.highVal ? hl.highVal.length : 0;
      for (i = 0; i < len; i++) {
        if (hl.highVal[i] > 0) hh++;
        if (hl.topVal && hl.topVal[i] > 0) tt++;
        if (hl.lowVal && hl.lowVal[i] > 0) ll++;
      }
    }
    var hs = R.HighSentinelChart ? R.HighSentinelChart.scale(cache) : null;
    var ts = R.TopEscapeChart ? R.TopEscapeChart.scale(cache) : null;
    var ls = R.LowDiveChart ? R.LowDiveChart.scale(cache) : null;
    if (el.highSentinelScale) R.setText(el.highSentinelScale, hs && hs.peak > 0 ? '峰值 ' + hs.peak.toFixed(2) : '-');
    if (el.topEscapeScale) R.setText(el.topEscapeScale, ts && ts.peak > 0 ? '峰值 ' + ts.peak.toFixed(2) : '-');
    if (el.lowDiveScale) R.setText(el.lowDiveScale, ls && ls.peak > 0 ? '峰值 ' + ls.peak.toFixed(2) : '-');
    if (el.hudHighSentinel) R.setText(el.hudHighSentinel, hl ? '触发 ' + hh + ' 分钟' : '-');
    if (el.hudTopEscape) R.setText(el.hudTopEscape, hl ? '触发 ' + tt + ' 分钟' : '-');
    if (el.hudLowDive) R.setText(el.hudLowDive, hl ? '触发 ' + ll + ' 分钟' : '-');
  }

  function updateMin1Hud(idx) {
    var cache = S.seriesCache[S.selectedCode];
    var dp = (cache && cache.isEtf) ? 3 : 2;
    var isEtf = !!(cache && cache.isEtf);
    var i, idxK, px, hasHigh = false, hasLow = false, hasTop = false;
    var maxHigh = -Infinity, minLow = Infinity, maxTop = -Infinity;

    if (mainChart === 'xiaoxiba') {
      /* 小西八：买卖点位沿用左上角同一处显示（↖买 / ↗卖 及背离信号） */
      var xd = R.XiaoBaInd && R.XiaoBaInd.getData ? R.XiaoBaInd.getData() : null;
      if (xd && xd.res && xd.intraday.length) {
        var xr = xd.res, xp = xd.intraday, xo = xd.offset;
        for (i = 0; i < xp.length; i++) {
          idxK = xo + i; px = xp[i].price;
          if (!(px > 0)) continue;
          var isSell = xr.crossResist[idxK] || xr.longCrossResist[idxK] || xr.strongSell[idxK] ||
            xr.divSell[idxK] || xr.highDeath[idxK];
          var isBuy = xr.crossSupport[idxK] || xr.longCrossSupport[idxK] || xr.strongBuy[idxK] ||
            xr.divBuy[idxK] || xr.lowGolden[idxK];
          if (isSell && px > maxHigh) maxHigh = px;
          if (isBuy && px > 0 && px < minLow) minLow = px;
        }
        hasHigh = maxHigh > -Infinity; hasLow = minLow < Infinity;
      }
    } else if (cache && cache.hl && cache.intraday) {
      /* 通达信三信号：高抛哨兵（绿）/ 低吸潜伏（红）/ 冲高逃顶（黄） */
      var hl = cache.hl, pts = cache.intraday;
      for (i = 0; i < pts.length; i++) {
        if (hl.highTrigger && hl.highTrigger[i]) {
          px = pts[i].hlHighPx > 0 ? pts[i].hlHighPx : (pts[i].high > 0 ? pts[i].high : pts[i].price);
          if (px > maxHigh) maxHigh = px;
        }
        if (hl.lowTrigger && hl.lowTrigger[i]) {
          px = pts[i].hlLowPx > 0 ? pts[i].hlLowPx : (pts[i].low > 0 ? pts[i].low : pts[i].price);
          if (px > 0 && px < minLow) minLow = px;
        }
        if (hl.topTrigger && hl.topTrigger[i]) {
          px = pts[i].hlTopPx > 0 ? pts[i].hlTopPx : (pts[i].high > 0 ? pts[i].high : pts[i].price);
          if (px > maxTop) maxTop = px;
        }
      }
      hasHigh = maxHigh > -Infinity; hasLow = minLow < Infinity; hasTop = maxTop > -Infinity;
    }

    /* 现均差 HUD */
    if (cache && cache.hl && cache.intraday && cache.intraday.length) {
      var mpts = cache.intraday, mres = cache.hl;
      var pos = (idx !== null && idx < mpts.length) ? idx : (mpts.length - 1);
      var bv = mres.bias[pos] || 0;
      var dv = (mpts[pos].price || 0) - (mpts[pos].vwap || 0);
      R.setText(el.hudMin1Diff, (bv >= 0 ? '+' : '') + bv.toFixed(2) + '% (' + (dv >= 0 ? '+' : '') + dv.toFixed(3) + ')');
    } else {
      R.setText(el.hudMin1Diff, '-');
    }

    /* 三张独立副图读数：有光标 = 那一分钟的强度；无光标 = 当日触发次数（同桌面版） */
    if (!isEtf) {
      if (idx !== null && cache && cache.intraday && cache.intraday[idx] && cache.hl) {
        var pt = cache.intraday[idx], tm = pt.time;
        var hsv = R.HighSentinelChart ? R.HighSentinelChart.at(cache, idx) : 0;
        var tev = R.TopEscapeChart ? R.TopEscapeChart.at(cache, idx) : 0;
        var ldv = R.LowDiveChart ? R.LowDiveChart.at(cache, idx) : 0;
        if (el.hudHighSentinel) R.setText(el.hudHighSentinel, tm + '  ' + (hsv > 0 ? hsv.toFixed(2) : '-'));
        if (el.hudTopEscape) R.setText(el.hudTopEscape, tm + '  ' + (tev > 0 ? tev.toFixed(2) : '-'));
        if (el.hudLowDive) R.setText(el.hudLowDive, tm + '  ' + (ldv > 0 ? ldv.toFixed(2) : '-'));
      } else {
        paintSubNotes(cache);
      }
    }

    if (el.mMin1Signals) {
      el.mMin1Signals.hidden = !(hasHigh || hasLow || hasTop);
      if (el.mMin1Signals.classList) el.mMin1Signals.classList.toggle('is-xb', mainChart === 'xiaoxiba');
    }
    var hiLabel = mainChart === 'xiaoxiba' ? '卖 ' : '高抛 ';
    var loLabel = mainChart === 'xiaoxiba' ? '买 ' : '低吸 ';
    if (el.min1SigHigh) {
      el.min1SigHigh.hidden = !hasHigh;
      if (hasHigh) R.setText(el.min1SigHigh, hiLabel + maxHigh.toFixed(dp));
    }
    if (el.min1SigLow) {
      el.min1SigLow.hidden = !hasLow;
      if (hasLow) R.setText(el.min1SigLow, loLabel + minLow.toFixed(dp));
    }
    if (el.min1SigTop) {
      el.min1SigTop.hidden = !hasTop;
      if (hasTop) R.setText(el.min1SigTop, '逃顶 ' + maxTop.toFixed(dp));
    }
  }

  function updateHud() {
    var idx = R.Hover ? R.Hover.activeIndex() : null;
    var cache = S.seriesCache[S.selectedCode];
    var active = idx !== null && cache && cache.intraday && cache.intraday[idx];
    if (el.mLegend) el.mLegend.hidden = !!active || mainChart !== 'highlow';
    if (el.mLegendXiaoBa) el.mLegendXiaoBa.hidden = !!active || mainChart !== 'xiaoxiba';
    if (el.mHud) el.mHud.hidden = !active;
    updateMin1Hud(active ? idx : null);
    if (!active) {
      if (el.hudVol) {
        var lastPt = (cache && cache.intraday && cache.intraday.length) ? cache.intraday[cache.intraday.length - 1] : null;
        R.setText(el.hudVol, (lastPt && lastPt.vol !== undefined) ? F.volume(lastPt.vol) : '-');
      }
      if (el.hudAbsorb && R.AbsorbChart) {
        var ab = R.AbsorbChart.compute(cache);
        var lastAb = (ab.arr && ab.arr.length) ? ab.arr[ab.arr.length - 1] : null;
        R.setText(el.hudAbsorb, lastAb != null ? lastAb.toFixed(2) : '-');
      }
      return;
    }

    var pt = cache.intraday[idx];
    var dp = cache.isEtf ? 3 : 2;
    var chgPct = (cache.preClose > 0 && pt.price > 0) ? ((pt.price - cache.preClose) / cache.preClose) * 100 : null;

    R.setText(el.hudChange, chgPct === null ? '-' : F.pct(chgPct, 2, true));
    R.setClass(el.hudChange, chgPct === null ? 'val-flat' : F.valClass(chgPct));
    R.setText(el.hudPrice, pt.price > 0 ? pt.price.toFixed(dp) : '-');
    R.setText(el.hudVwap, pt.vwap > 0 ? '均' + pt.vwap.toFixed(dp) : '-');

    if (el.hudVol) R.setText(el.hudVol, pt.vol !== undefined ? F.volume(pt.vol) : '-');
    if (el.hudAbsorb && R.AbsorbChart) {
      var ab2 = R.AbsorbChart.compute(cache);
      var vAb = ab2.arr ? ab2.arr[idx] : null;
      R.setText(el.hudAbsorb, vAb != null ? vAb.toFixed(2) : '-');
    }
  }

  R.RadarPanel = { init: init, update: update, updateHud: updateHud };
})(window.Radar);
