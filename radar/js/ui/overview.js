/* ============================================================
   ui/overview.js · 底部「概览」标签页：两市核心 + 9 项全球与 A 股数据卡
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, F = R.Fmt, $ = R.$;
  var el = {};
  var macroNodes = {};
  var activeTab = 'list';

  function syncGlider() {
    var glider = $('tabGlider');
    var tabs = $('bottomTabs');
    if (!glider || !tabs) return;
    var activeBtn = tabs.querySelector('.m-tab.active');
    if (!activeBtn) return;
    var tr = tabs.getBoundingClientRect();
    var br = activeBtn.getBoundingClientRect();
    if (!br.width) return;
    glider.style.width = br.width + 'px';
    glider.style.transform = 'translateX(' + (br.left - tr.left) + 'px)';
  }

  function syncKlineFrame(isKline) {
    var frame = $('klineFrame');
    if (!frame || !frame.contentWindow) return;
    try {
      frame.contentWindow.postMessage({ type: 'kline-tab-active', active: !!isKline }, '*');
    } catch (e) {}
  }

  function switchTab(tab) {
    if (tab !== 'list' && tab !== 'overview' && tab !== 'kline') return;
    activeTab = tab;
    var pList = $('tabList'), pOv = $('tabOverview'), pKline = $('tabKline'), fab = $('fabAddBtn'), fabKline = $('fabKlineSearchBtn');
    var topbar = document.querySelector('.topbar');
    if (pList) pList.hidden = (tab !== 'list');
    if (pOv) pOv.hidden = (tab !== 'overview');
    if (pKline) {
      pKline.classList.toggle('is-active', tab === 'kline');
      pKline.setAttribute('aria-hidden', tab === 'kline' ? 'false' : 'true');
    }
    if (topbar) topbar.hidden = (tab !== 'list');
    if (fab) fab.classList.toggle('is-hidden', tab !== 'list');
    if (fabKline) fabKline.classList.toggle('is-hidden', tab !== 'kline');
    if (tab !== 'kline') document.body.classList.remove('m-kline-sheet-open');
    syncKlineFrame(tab === 'kline');
    if (tab !== 'list' && R.WatchGroups && R.WatchGroups.close) R.WatchGroups.close();
    var btns = document.querySelectorAll('#bottomTabs .m-tab');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-tab') === tab;
      btns[i].classList.toggle('active', on);
      btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    syncGlider();
    if (tab === 'overview') {
      render();
      if (R.MacroQuotes && R.MacroQuotes.refresh) R.MacroQuotes.refresh(false);
    }
  }

  function init() {
    ['ovMainFlow', 'ovSuperFlow', 'ovVolLabel', 'ovVolDelta', 'ovTotalAmt'].forEach(function (id) {
      el[id] = $(id);
    });
    var cards = document.querySelectorAll('#ovGrid [data-macro]');
    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      var key = card.getAttribute('data-macro');
      macroNodes[key] = {
        val: card.querySelector('[data-role="val"]'),
        sub: card.querySelector('[data-role="sub"]')
      };
    }
    var tabs = $('bottomTabs');
    if (tabs) {
      tabs.addEventListener('click', function (e) {
        var btn = e.target.closest('.m-tab');
        if (!btn) return;
        var target = btn.getAttribute('data-tab');
        if (target !== activeTab) switchTab(target);
      });
    }
    requestAnimationFrame(syncGlider);
    window.addEventListener('resize', syncGlider);
    var frame = $('klineFrame');
    if (frame) {
      frame.addEventListener('load', function () {
        syncKlineFrame(activeTab === 'kline');
      });
    }
    window.addEventListener('message', function (e) {
      if (!e || !e.data) return;
      if (e.data.type === 'kline-sheet-open') {
        document.body.classList.toggle('m-kline-sheet-open', !!(e.data.open && activeTab === 'kline'));
      } else if (e.data.type === 'kline-history' && Array.isArray(e.data.items)) {
        R.klineHistory = e.data.items;
      }
    });
  }

  function renderMacroCard(key, q, unit) {
    var node = macroNodes[key];
    if (!node) return;
    if (!q || !(q.p > 0)) {
      R.setText(node.val, '-');
      R.setClass(node.val, 'm-ov-v num val-flat');
      R.setText(node.sub, '暂无行情');
      R.setClass(node.sub, 'm-ov-sub num');
      return;
    }
    var valTxt = q.p >= 1000 ? q.p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : q.p.toFixed(2);
    if (unit) valTxt += unit;
    var pct = isFinite(q.pct) ? q.pct : 0;
    var chg = isFinite(q.chg) ? q.chg : 0;
    var sign = pct > 0 ? '+' : '';
    var chgTxt = chg.toFixed(2);
    R.setText(node.val, valTxt);
    R.setClass(node.val, 'm-ov-v num ' + F.valClass(pct));
    R.setText(node.sub, sign + pct.toFixed(2) + '% (' + chgTxt + ')');
    R.setClass(node.sub, 'm-ov-sub num ' + F.valClass(pct));
  }

  function render() {
    if (activeTab !== 'overview') return;

    /* 1. 两市主力净流入 */
    var mainYi = S.mktFlowYi;
    if (mainYi !== null && mainYi !== undefined && isFinite(mainYi)) {
      R.setText(el.ovMainFlow, Number(mainYi).toFixed(2) + '亿');
      R.setClass(el.ovMainFlow, 'm-ov-v num ' + F.valClass(mainYi));
    } else {
      R.setText(el.ovMainFlow, '-');
      R.setClass(el.ovMainFlow, 'm-ov-v num val-flat');
    }
    var supYi = S.mktSuperYi;
    R.setText(el.ovSuperFlow, (supYi !== null && supYi !== undefined && isFinite(supYi))
      ? ('超大单 ' + Number(supYi).toFixed(2) + '亿')
      : '沪深两市合计');

    /* 2. 较昨日同刻放量（只用真实金额；开盘前口径不成立时给「-」） */
    var info = S.mktVolInfo || {};
    if (info.deltaYi !== null && info.deltaYi !== undefined && isFinite(info.deltaYi)) {
      var d = Math.round(info.deltaYi);
      R.setText(el.ovVolLabel, d >= 0 ? '较昨日同刻放量' : '较昨日同刻缩量');
      R.setText(el.ovVolDelta, d + '亿');
      R.setClass(el.ovVolDelta, 'm-ov-v num ' + F.valClass(d));
    } else {
      R.setText(el.ovVolLabel, '较昨日同刻');
      R.setText(el.ovVolDelta, '-');
      R.setClass(el.ovVolDelta, 'm-ov-v num val-flat');
    }
    R.setText(el.ovTotalAmt, info.totalAmtYi > 0
      ? ('两市成交 ' + (info.totalAmtYi >= 10000 ? (info.totalAmtYi / 10000).toFixed(2) + '万亿' : Math.round(info.totalAmtYi) + '亿'))
      : '两市成交 -');

    /* 3. 9 项全球与 A 股核心指标卡片 */
    var mq = S.macroQuotes || {};
    var items = (R.MacroQuotes && R.MacroQuotes.ITEMS) || [];
    for (var i = 0; i < items.length; i++) {
      renderMacroCard(items[i].key, mq[items[i].key], items[i].unit || '');
    }
  }

  function selectKlineStock(code) {
    var frame = $('klineFrame');
    if (!frame || !frame.contentWindow || !code) return;
    try {
      frame.contentWindow.postMessage({ type: 'kline-select-stock', code: String(code) }, '*');
    } catch (e) {}
  }

  R.Overview = {
    init: init, render: render, switchTab: switchTab, syncGlider: syncGlider,
    selectKlineStock: selectKlineStock,
    isListTab: function () { return activeTab === 'list'; },
    isKlineTab: function () { return activeTab === 'kline'; }
  };
})(window.Radar);
