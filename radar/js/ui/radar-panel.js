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
     'mMin1Signals', 'min1SigHigh', 'min1SigLow',
     'chartTrend', 'chartXiaoBa', 'subMin1HighLow', 'subMin1Diff',
     'hudMin1HighLow', 'hudMin1Diff',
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

  function updateMin1Hud(idx) {
    var cache = S.seriesCache[S.selectedCode];
    var dp = (cache && cache.isEtf) ? 3 : 2;
    var i, idxK, px, hasHigh = false, hasLow = false;
    var maxHigh = -Infinity, minLow = Infinity;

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
    } else if (R.Min1Charts) {
      var data = R.Min1Charts.getData();
      if (data && data.res && data.intraday.length) {
        var res = data.res, pts = data.intraday, off = data.offset;
        for (i = 0; i < pts.length; i++) {
          idxK = off + i;
          if (res.highTrigger[idxK]) {
            px = pts[i].hlHighPx > 0 ? pts[i].hlHighPx : (pts[i].high > 0 ? pts[i].high : pts[i].price);
            if (px > maxHigh) maxHigh = px;
          }
          if (res.lowTrigger[idxK]) {
            px = pts[i].hlLowPx > 0 ? pts[i].hlLowPx : (pts[i].low > 0 ? pts[i].low : pts[i].price);
            if (px > 0 && px < minLow) minLow = px;
          }
        }
        hasHigh = maxHigh > -Infinity; hasLow = minLow < Infinity;
      }
    }

    /* 副图 HUD 始终刷新（现均差在两种主图下都可显示） */
    var mdata = R.Min1Charts && R.Min1Charts.getData ? R.Min1Charts.getData() : null;
    if (mdata && mdata.res && mdata.intraday.length) {
      var mres = mdata.res, mpts = mdata.intraday, moff = mdata.offset;
      var pos = (idx !== null && idx < mpts.length) ? idx : (mpts.length - 1);
      var mk = moff + pos;
      var lv = mres.lowVal[mk] || 0, hv = mres.highVal[mk] || 0;
      var bv = mres.bias[mk] || 0, dv = mres.diff[mk] || 0;
      R.setText(el.hudMin1HighLow, '抛' + (hv > 0 ? hv.toFixed(2) : '0') + ' 吸' + (lv > 0 ? lv.toFixed(2) : '0'));
      R.setText(el.hudMin1Diff, (bv >= 0 ? '+' : '') + bv.toFixed(2) + '% (' + (dv >= 0 ? '+' : '') + dv.toFixed(3) + ')');
    } else {
      R.setText(el.hudMin1HighLow, '-'); R.setText(el.hudMin1Diff, '-');
    }

    if (el.mMin1Signals) el.mMin1Signals.hidden = !(hasHigh || hasLow);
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
