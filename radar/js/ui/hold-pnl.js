/* ============================================================
   ui/hold-pnl.js · 顶栏两市状态胶囊（主力净流入 / 放量 / 涨跌家数）
   文件名里的 hold-pnl 是历史遗留（最初叫「今日盈亏」胶囊），现在**不含任何持仓/盈亏逻辑**，
   只是顶栏读数。改文件名要动 index.html 与 main.js 的引用，收益不大，故只更正说明。
   · 三枚胶囊常驻：开盘前、接口没回数时用短「-」占位，不再整块隐藏
     —— 隐藏会让顶栏高度跳动、也让人分不清「没有数据」和「没这个指标」
   · 放量口径 = 较昨日同刻的成交额差（亿元），只报真实金额，不报倍数
   ============================================================ */
(function (R) {
  'use strict';
  var el = {};
  var DASH = '-';

  function init() {
    el.mktMainPill = R.$('mktMainPill');
    el.mktMainVal = R.$('mktMainVal');
    el.mktVolPill = R.$('mktVolPill');
    el.mktVolLabel = R.$('mktVolLabel');
    el.mktVolVal = R.$('mktVolVal');
    el.mktBreadthPill = R.$('mktBreadthPill');
    el.mktBreadthUp = R.$('mktBreadthUp');
    el.mktBreadthDown = R.$('mktBreadthDown');
    el.mktKospiPill = R.$('mktKospiPill');
    el.mktKospiVal = R.$('mktKospiVal');
    [el.mktMainPill, el.mktVolPill, el.mktBreadthPill, el.mktKospiPill].forEach(function (p) {
      if (p && p.hidden) p.hidden = false;
    });
  }

  function renderMainFlow(S) {
    if (!el.mktMainPill || !el.mktMainVal) return;
    if (el.mktMainPill.hidden) el.mktMainPill.hidden = false;
    var mainYi = S.mktFlowYi;
    var has = mainYi !== null && mainYi !== undefined && isFinite(mainYi);
    /* 千亿级用整数：小数在 48px 高的胶囊里只是噪声，还会把第三枚挤出行外 */
    var txt = has ? R.Fmt.yiMoney(mainYi) : DASH;
    R.setText(el.mktMainVal, txt);
    R.setClass(el.mktMainVal, 'pnl-v num ' + (has ? R.Fmt.valClass(mainYi) : 'val-flat'));
  }

  function renderBreadth(S) {
    if (!el.mktBreadthPill || !el.mktBreadthUp || !el.mktBreadthDown) return;
    if (el.mktBreadthPill.hidden) el.mktBreadthPill.hidden = false;
    var b = S.mktBreadth;
    var has = !!(b && isFinite(b.adv) && isFinite(b.dec) && (b.adv > 0 || b.dec > 0));
    R.setText(el.mktBreadthUp, has ? String(Math.round(b.adv)) : DASH);
    R.setText(el.mktBreadthDown, has ? String(Math.round(b.dec)) : DASH);
  }

  function renderKospi(S) {
    if (!el.mktKospiPill || !el.mktKospiVal) return;
    if (el.mktKospiPill.hidden) el.mktKospiPill.hidden = false;
    var q = S.macroQuotes && S.macroQuotes.kospi;
    var has = !!(q && isFinite(q.pct));
    var txt = has ? R.Fmt.pct(q.pct, 2, true) : DASH;
    R.setText(el.mktKospiVal, txt);
    R.setClass(el.mktKospiVal, 'pnl-v num ' + (has ? R.Fmt.valClass(q.pct) : 'val-flat'));
  }

  function render() {
    var S = R.state || {};
    renderMainFlow(S);
    renderBreadth(S);
    renderKospi(S);
    if (!el.mktVolPill || !el.mktVolVal) return;
    if (el.mktVolPill.hidden) el.mktVolPill.hidden = false;

    /* 只认真实金额：S.mktVolInfo.deltaYi =（今日同刻成交额 − 昨日同刻成交额）/ 1e8。
       开盘前这条口径不成立（series-builder 会把它置空），此时显示「-」而不是倍数。 */
    var info = S.mktVolInfo;
    var hasDelta = !!(info && info.deltaYi !== null && info.deltaYi !== undefined && isFinite(info.deltaYi));
    var lbl = '放量', vTxt = DASH, cls = 'pnl-v num val-flat';
    if (hasDelta) {
      var d = info.deltaYi;
      lbl = d > 0 ? '放量' : (d < 0 ? '缩量' : '平量');
      vTxt = R.Fmt.yiMoney(d);
      cls = 'pnl-v num ' + R.Fmt.valClass(d);
    }
    R.setText(el.mktVolLabel, lbl);
    R.setText(el.mktVolVal, vTxt);
    R.setClass(el.mktVolVal, cls);
  }

  R.HoldPnl = { init: init, render: render };
})(window.Radar);
