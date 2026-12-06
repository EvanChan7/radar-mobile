/* ============================================================
   ui/auction-sheet.js · 竞价体检详情（点卡片上的竞价胶囊弹出）
   ------------------------------------------------------------
   文档 §8 要求 tooltip 固定 7 段、每段一行。7 段压进一条 toast 会变成一长串读不完的字，
   所以改成底部弹层：顶部是「主信号 + 分数 + 档位 + 置信度」，下面每段一行。
   数据全部来自 model/auction-model.js 的 get()（tip 字段就是那 7 段）。
   ============================================================ */
(function (R) {
  'use strict';
  var el = {}, lastCode = '';

  function $(id) { return R.$(id); }
  function parseTip(tip) {
    var out = [];
    String(tip || '').split('\n').forEach(function (line) {
      var m = /^([①-⑦])\s*([^：]+)：([\s\S]*)$/.exec(line);
      if (m) out.push({ idx: m[1], label: m[2], text: m[3] });
    });
    return out;
  }
  function bandOf(score) {
    var G = R.AuctionCfg.GRADE;
    if (score >= G.strong) return '强';
    if (score >= G.good) return '偏强';
    if (score >= G.mid) return '中性';
    if (score >= G.weak) return '偏弱';
    return '弱';
  }

  function render(code, ev) {
    var stk = R.App && R.App.stockOf ? R.App.stockOf(code) : null;
    var q = (R.state.quotesMap && R.state.quotesMap[code]) || {};
    R.setText(el.title, (q.name || (stk && stk.name) || code) + ' · ' + (ev.label || '竞价'));
    R.setText(el.sub, R.marketPrefix(code) + ' ' + code + (ev.noScore ? '' : ' · 置信度 ' + Math.round((ev.conf || 0) * 100) + '%'));
    if (ev.noScore || ev.score === null || ev.score === undefined) {
      R.setText(el.score, '—');
      R.setClass(el.score, 'auc-sheet-score num is-mid');
    } else {
      R.setText(el.score, String(ev.score));
      R.setClass(el.score, 'auc-sheet-score num is-' + (ev.grade || 'mid'));
      R.setText(el.band, bandOf(ev.score));
      R.setClass(el.band, 'auc-sheet-band is-' + (ev.grade || 'mid'));
    }
    var rows = parseTip(ev.tip).filter(function (r) { return r.idx !== '①'; });
    var html = '';
    if (ev.tags && ev.tags.length) {
      html += '<div class="auc-row"><span class="auc-row-k">副标签</span>' +
        '<span class="auc-row-v">' + ev.tags.join(' / ').replace(/</g, '&lt;') + '</span></div>';
    }
    rows.forEach(function (r) {
      html += '<div class="auc-row"><span class="auc-row-k">' + r.idx + ' ' + r.label + '</span>' +
        '<span class="auc-row-v">' + String(r.text).replace(/</g, '&lt;') + '</span></div>';
    });
    R.setHtml(el.body, html);
  }

  function open(code) {
    if (!code) return;
    var ev = R.AuctionModel && R.AuctionModel.get ? R.AuctionModel.get(code) : null;
    if (!ev) { if (R.Toast) R.Toast.show('暂无竞价数据（9:15 后开始跟踪）'); return; }
    lastCode = code;
    render(code, ev);
    el.backdrop.hidden = false;
    document.body.classList.add('auc-sheet-open');
  }
  function close() {
    if (!el.backdrop || el.backdrop.hidden) return;
    el.backdrop.hidden = true;
    document.body.classList.remove('auc-sheet-open');
  }
  /* 打开期间每轮心跳刷新一次内容（竞价结论 9:25 定格，9:30–9:40 验证会变） */
  function refresh() {
    if (!el.backdrop || el.backdrop.hidden || !lastCode) return;
    var ev = R.AuctionModel && R.AuctionModel.get ? R.AuctionModel.get(lastCode) : null;
    if (ev) render(lastCode, ev);
  }

  function init() {
    el.backdrop = $('aucSheetBackdrop');
    if (!el.backdrop) return;
    el.title = $('aucSheetTitle'); el.sub = $('aucSheetSub');
    el.score = $('aucSheetScore'); el.band = $('aucSheetBand');
    el.body = $('aucSheetBody'); el.closeBtn = $('aucSheetClose');
    if (el.closeBtn) el.closeBtn.addEventListener('click', close);
    el.backdrop.addEventListener('click', function (e) { if (e.target === el.backdrop) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
  }

  R.AuctionSheet = { init: init, open: open, close: close, refresh: refresh };
})(window.Radar);
