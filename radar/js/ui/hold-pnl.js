/* ============================================================
   ui/hold-pnl.js · 顶栏两市量能比胶囊
   （移动端已移除持仓/今日盈亏，仅保留大盘量能状态）
   ============================================================ */
(function (R) {
  'use strict';
  var el = {};

  function init() {
    el.mktMainPill = R.$('mktMainPill');
    el.mktMainVal = R.$('mktMainVal');
    el.mktVolPill = R.$('mktVolPill');
    el.mktVolLabel = R.$('mktVolLabel');
    el.mktVolVal = R.$('mktVolVal');
  }

  function renderMainFlow(S) {
    if (!el.mktMainPill || !el.mktMainVal) return;
    var mainYi = S.mktFlowYi;
    var has = mainYi !== null && mainYi !== undefined && isFinite(mainYi);
    if (!has) {
      if (!el.mktMainPill.hidden) el.mktMainPill.hidden = true;
      return;
    }
    if (el.mktMainPill.hidden) el.mktMainPill.hidden = false;
    var sign = mainYi > 0 ? '+' : '';
    R.setText(el.mktMainVal, sign + Number(mainYi).toFixed(2) + '亿');
    R.setClass(el.mktMainVal, 'pnl-v num ' + R.Fmt.valClass(mainYi));
  }

  function render() {
    var S = R.state || {};
    renderMainFlow(S);
    if (!el.mktVolPill || !el.mktVolVal) return;
    var info = S.mktVolInfo;
    var hasDelta = !!(info && info.deltaYi !== null && info.deltaYi !== undefined && isFinite(info.deltaYi));
    var vr = info && info.ratio > 0 ? info.ratio : null;
    if (!hasDelta && !vr) {
      if (!el.mktVolPill.hidden) el.mktVolPill.hidden = true;
      return;
    }
    var lbl, vTxt, cls;
    if (hasDelta) {
      var d = Math.round(info.deltaYi);
      lbl = d >= 0 ? '放量' : '缩量';
      vTxt = (d > 0 ? '' : '') + d + '亿';
      cls = 'pnl-v num ' + (d > 0 ? 'val-up' : (d < 0 ? 'val-down' : 'val-flat'));
    } else {
      lbl = vr < 0.88 ? '缩量' : (vr > 1.15 ? '放量' : '平量');
      vTxt = vr.toFixed(2) + 'x';
      cls = 'pnl-v num ' + (vr > 1.15 ? 'val-up' : (vr < 0.88 ? 'val-shrink' : 'val-flat'));
    }
    if (el.mktVolPill.hidden) el.mktVolPill.hidden = false;
    R.setText(el.mktVolLabel, lbl);
    R.setText(el.mktVolVal, vTxt);
    R.setClass(el.mktVolVal, cls);
  }

  R.HoldPnl = { init: init, render: render };
})(window.Radar);
