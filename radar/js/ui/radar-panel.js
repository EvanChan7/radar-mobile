/* ============================================================
   ui/radar-panel.js · 展开分时面板：右上角主力意图胶囊 + 触控 HUD + 五档资金条
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, F = R.Fmt, $ = R.$;
  var el = {};
  var emptySince = 0, emptyCode = '', emptyTimer = 0;
  var lastIntentDetail = '';
  var min1Mode = false;

  function syncMin1View() {
    var on = min1Mode;
    if (el.btnMin1Toggle) {
      el.btnMin1Toggle.classList.toggle('is-active', on);
      el.btnMin1Toggle.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    if (el.chartTrend) el.chartTrend.hidden = on;
    if (el.chartMin1) el.chartMin1.hidden = !on;
    if (el.subMin1HighLow) el.subMin1HighLow.hidden = !on;
    if (el.subMin1Diff) el.subMin1Diff.hidden = !on;
  }

  function init() {
    ['expandPane', 'mLegend', 'mLegendMin1', 'mHud', 'mRtStrip', 'volScale', 'hudVol', 'absorbScale', 'hudAbsorb',
     'legendDark', 'hudChange', 'hudPrice', 'hudVwap', 'hudDark',
     'mainActionBadge', 'mainActionText', 'btnMin1Toggle',
     'mMin1Signals', 'min1SigHigh', 'min1SigLow',
     'chartTrend', 'chartMin1', 'subMin1HighLow', 'subMin1Diff',
     'hudMin1HighLow', 'hudMin1Diff',
     'chartLoading', 'chartLoadingText', 'chartRetry',
     'rtMainAmt', 'rtMainRatio', 'rtSuperAmt', 'rtSuperRatio',
     'rtBigAmt', 'rtBigRatio', 'rtMedAmt', 'rtMedRatio', 'rtSmallAmt', 'rtSmallRatio'
    ].forEach(function (id) { el[id] = $(id); });

    if (el.btnMin1Toggle) {
      el.btnMin1Toggle.addEventListener('click', function (e) {
        e.stopPropagation();
        min1Mode = !min1Mode;
        syncMin1View();
        if (min1Mode && S.selectedCode && R.App && R.App.fetchKline1m) {
          R.App.fetchKline1m(S.selectedCode);
        }
        if (R.Charts) R.Charts.invalidateData('min1');
        if (min1Mode && R.App && R.App.fetchKline1m) R.App.fetchKline1m(code);
    updateHud();
      });
    }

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

    /* 明暗图例与曲线同命运：只有东财真值到达时才显示，无真值时连图例一起隐藏，
       避免出现「图例写着明暗、图上却没这条线」的不一致。 */
    if (el.legendDark) {
      var demoFlow = !!(R.TrendChart && R.TrendChart.isDemo && R.TrendChart.isDemo());
      el.legendDark.hidden = !(demoFlow || (cache && cache.darkInfo && cache.darkInfo.mode === 'truth'));
    }

    if (!isEtf) {
      setTier(el.rtMainAmt, el.rtMainRatio, q.mainWan, q.mainRatio);
      setTier(el.rtSuperAmt, el.rtSuperRatio, q.superWan, q.superRatio);
      setTier(el.rtBigAmt, el.rtBigRatio, q.bigWan, q.bigRatio);
      setTier(el.rtMedAmt, el.rtMedRatio, q.medWan, q.medRatio);
      setTier(el.rtSmallAmt, el.rtSmallRatio, q.smallWan, q.smallRatio);
    }
    if (min1Mode && R.App && R.App.fetchKline1m) R.App.fetchKline1m(code);
    updateHud();
  }

  function updateMin1Hud(idx) {
    if (!R.Min1Charts) {
      if (el.mMin1Signals) el.mMin1Signals.hidden = true;
      return;
    }
    var data = R.Min1Charts.getData();
    if (!data || !data.res || !data.intraday.length) {
      if (el.mMin1Signals) el.mMin1Signals.hidden = true;
      R.setText(el.hudMin1HighLow, '-');
      R.setText(el.hudMin1Diff, '-');
      return;
    }
    var cache = S.seriesCache[S.selectedCode];
    var dp = (cache && cache.isEtf) ? 3 : 2;
    var res = data.res, pts = data.intraday, off = data.offset;
    var maxHigh = -Infinity, minLow = Infinity;
    for (var i = 0; i < pts.length; i++) {
      var idxK = off + i;
      if (res.highTrigger[idxK]) {
        var ph = pts[i].high > 0 ? pts[i].high : pts[i].price;
        if (ph > maxHigh) maxHigh = ph;
      }
      if (res.lowTrigger[idxK]) {
        var pl = pts[i].low > 0 ? pts[i].low : pts[i].price;
        if (pl > 0 && pl < minLow) minLow = pl;
      }
    }
    var hasHigh = maxHigh > -Infinity, hasLow = minLow < Infinity;
    if (el.mMin1Signals) el.mMin1Signals.hidden = !(hasHigh || hasLow);
    if (el.min1SigHigh) {
      el.min1SigHigh.hidden = !hasHigh;
      if (hasHigh) R.setText(el.min1SigHigh, '高抛 ' + maxHigh.toFixed(dp));
    }
    if (el.min1SigLow) {
      el.min1SigLow.hidden = !hasLow;
      if (hasLow) R.setText(el.min1SigLow, '低吸 ' + minLow.toFixed(dp));
    }

    var pos = (idx !== null && idx < pts.length) ? idx : (pts.length - 1);
    var k = off + pos;
    var lv = res.lowVal[k] || 0;
    var hv = res.highVal[k] || 0;
    var bv = res.bias[k] || 0;
    var dv = res.diff[k] || 0;
    R.setText(el.hudMin1HighLow, '抛' + (hv > 0 ? hv.toFixed(2) : '0') + ' 吸' + (lv > 0 ? lv.toFixed(2) : '0'));
    R.setText(el.hudMin1Diff, (bv >= 0 ? '+' : '') + bv.toFixed(2) + '% (' + (dv >= 0 ? '+' : '') + dv.toFixed(3) + ')');
  }

  function updateHud() {
    var idx = R.Hover ? R.Hover.activeIndex() : null;
    var cache = S.seriesCache[S.selectedCode];
    var active = idx !== null && cache && cache.intraday && cache.intraday[idx];
    if (el.mLegend) el.mLegend.hidden = !!active || min1Mode;
    if (el.mLegendMin1) el.mLegendMin1.hidden = !!active || !min1Mode;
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
    var demoFlow2 = !!(R.TrendChart && R.TrendChart.isDemo && R.TrendChart.isDemo());
    var hasDark = demoFlow2 || !!(cache.darkInfo && cache.darkInfo.mode === 'truth');
    var flowVal = demoFlow2 ? R.TrendChart.demoAt(idx) : pt.minDarkWan;

    R.setText(el.hudChange, chgPct === null ? '-' : F.pct(chgPct, 2, true));
    R.setClass(el.hudChange, chgPct === null ? 'val-flat' : F.valClass(chgPct));
    R.setText(el.hudPrice, pt.price > 0 ? pt.price.toFixed(dp) : '-');
    R.setText(el.hudVwap, pt.vwap > 0 ? '均' + pt.vwap.toFixed(dp) : '-');
    R.setText(el.hudDark, hasDark ? '主力' + F.flowAuto(flowVal, true) : '-');

    if (el.hudVol) R.setText(el.hudVol, pt.vol !== undefined ? F.volume(pt.vol) : '-');
    if (el.hudAbsorb && R.AbsorbChart) {
      var ab2 = R.AbsorbChart.compute(cache);
      var vAb = ab2.arr ? ab2.arr[idx] : null;
      R.setText(el.hudAbsorb, vAb != null ? vAb.toFixed(2) : '-');
    }
  }

  R.RadarPanel = { init: init, update: update, updateHud: updateHud };
})(window.Radar);
