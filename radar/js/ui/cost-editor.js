/* ============================================================
   ui/cost-editor.js · 建仓 / 止损价录入页（cost.html）
   · 顶部横向分组标签，点击切换（不改主页 activeGroupId，避免副作用）
   · 列表：名称 / 代码 / 当前价 / 建仓价 / 止损价，输入即存
   · 存档走 Store（三层链 + 演示模式前缀由 store.js 内部处理）
   · 当前价：先读本地快照秒显，再按需拉一次东财 ulist 刷新（轻量解析，不引入 series-builder）
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, C = R.Config, $ = R.$;
  var GROUP_KEY = 'em_radar_cost_group_v1';
  var listEl, tabsEl, savedEl;
  var curGid = '';
  var rows = {};                 // code -> { entry, stop, ... }
  var saveTimer = null;
  var savedTimer = null;
  var priceFetched = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function groupStocks(gid) {
    var id = gid || curGid;
    return (S.stocks || []).filter(function (s) { return s.group === id; });
  }
  function groupOf(id) {
    var gs = S.groups || [];
    for (var i = 0; i < gs.length; i++) if (gs[i].id === id) return gs[i];
    return null;
  }

  /* —— 当前价：读本地快照 —— */
  function loadLocalPrices() {
    try {
      var raw = localStorage.getItem(C.STORAGE_SNAP_KEY);
      var p = JSON.parse(raw || 'null');
      if (p && p.quotesMap && typeof p.quotesMap === 'object') {
        var qm = p.quotesMap;
        Object.keys(rows).forEach(function (code) {
          var q = qm[code];
          if (!q || !(q.price > 0)) return;
          paintPrice(rows[code], q.price, q.changePct || 0);
        });
      }
    } catch (e) {}
  }

  function paintPrice(row, price, pct) {
    var dp = row.etf ? 3 : 2;
    if (R.setText) R.setText(row.price, price > 0 ? price.toFixed(dp) : '-');
    else row.price.textContent = price > 0 ? price.toFixed(dp) : '-';
    var cls = 'cost-price-v num ' + (price > 0
      ? (pct > 0 ? 'val-up' : (pct < 0 ? 'val-down' : 'val-flat'))
      : 'val-flat');
    if (R.setClass) R.setClass(row.price, cls); else row.price.className = cls;
  }

  /* —— 当前价：拉一次东财 ulist（只解析价格字段，轻量） —— */
  function fetchPrices() {
    if (priceFetched || C.USE_MOCK_DATA) return;
    var codes = Object.keys(rows);
    if (!codes.length) return;
    priceFetched = true;
    var secids = codes.map(function (c) { return R.secId({ code: c }); }).join(',');
    if (!R.Api || !R.Api.snapshots) return;
    R.Api.snapshots(secids, { priority: 'high' }).then(function (json) {
      var diff = json && json.data && json.data.diff;
      if (!Array.isArray(diff)) return;
      for (var i = 0; i < diff.length; i++) {
        var d = diff[i];
        var code = String(d.f12 || '');
        var row = rows[code];
        if (!row) continue;
        var price = parseFloat(d.f2);
        var pct = parseFloat(d.f3);
        if (price > 0) paintPrice(row, price, isFinite(pct) ? pct : 0);
      }
    }).catch(function () {});
  }

  /* —— 列表渲染 —— */
  function cardHtml(stk, cost) {
    var etf = stk.kind === 'etf';
    var dp = etf ? 3 : 2;
    var eVal = cost.e > 0 ? cost.e.toFixed(dp) : '';
    var sVal = cost.s > 0 ? cost.s.toFixed(dp) : '';
    return '' +
      '<div class="cost-card" role="listitem" data-code="' + esc(stk.code) + '">' +
        '<div class="cost-id">' +
          '<span class="cost-name">' + esc(stk.name || stk.code) + '</span>' +
          '<span class="cost-price-v num val-flat">-</span>' +
        '</div>' +
        '<div class="cost-fields">' +
          '<div class="cost-field is-entry">' +
            '<label class="cost-field-label"><i class="cost-dot"></i>建仓价</label>' +
            '<div class="cost-input-wrap">' +
              '<input class="cost-input" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" ' +
                'data-code="' + esc(stk.code) + '" data-field="e" placeholder="--" value="' + esc(eVal) + '" aria-label="建仓价">' +
              '<button class="cost-clear" type="button" data-clear="e" data-code="' + esc(stk.code) + '" aria-label="清除建仓价"' + (eVal ? '' : ' hidden') + '>' +
                '<svg class="ic" aria-hidden="true"><use href="#i-xmark"/></svg></button>' +
            '</div>' +
          '</div>' +
          '<div class="cost-field is-stop">' +
            '<label class="cost-field-label"><i class="cost-dot"></i>止损价</label>' +
            '<div class="cost-input-wrap">' +
              '<input class="cost-input" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" ' +
                'data-code="' + esc(stk.code) + '" data-field="s" placeholder="--" value="' + esc(sVal) + '" aria-label="止损价">' +
              '<button class="cost-clear" type="button" data-clear="s" data-code="' + esc(stk.code) + '" aria-label="清除止损价"' + (sVal ? '' : ' hidden') + '>' +
                '<svg class="ic" aria-hidden="true"><use href="#i-xmark"/></svg></button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function renderList() {
    var list = groupStocks();
    var html = '';
    rows = {};
    if (!list.length) {
      var g = groupOf(curGid);
      html = '<div class="cost-empty">' +
        '<p class="cost-empty-t">「' + esc(g ? g.name : '当前分组') + '」还没有股票</p>' +
        '<p class="cost-empty-s">回到行情列表添加股票后，再来设置建仓 / 止损价</p></div>';
      listEl.innerHTML = html;
      return;
    } else {
      list.forEach(function (stk) {
        html += cardHtml(stk, R.Store.getCost(stk.code));
      });
    }
    listEl.innerHTML = html;

    Array.prototype.forEach.call(listEl.querySelectorAll('.cost-card'), function (card) {
      var code = card.getAttribute('data-code');
      var stk = null;
      for (var i = 0; i < list.length; i++) if (list[i].code === code) { stk = list[i]; break; }
      if (!stk) return;
      rows[code] = {
        code: code,
        etf: stk.kind === 'etf',
        price: card.querySelector('.cost-price-v'),
        entry: card.querySelector('[data-field="e"]'),
        stop: card.querySelector('[data-field="s"]')
      };
    });
    loadLocalPrices();
    fetchPrices();
  }

  function renderTabs() {
    var gs = S.groups || [];
    var html = '';
    gs.forEach(function (g) {
      var n = groupStocks(g.id).length;
      html += '<button class="cost-tab' + (g.id === curGid ? ' is-active' : '') + '" type="button" role="tab" ' +
        'aria-selected="' + (g.id === curGid ? 'true' : 'false') + '" data-gid="' + esc(g.id) + '">' +
        esc(g.name) + '<span class="cost-tab-n num">' + n + '</span></button>';
    });
    tabsEl.innerHTML = html;
  }

  function flashSaved() {
    if (!savedEl) return;
    savedEl.hidden = false;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(function () { savedEl.hidden = true; }, 1100);
  }

  function commitValue(input) {
    var code = input.getAttribute('data-code');
    var field = input.getAttribute('data-field');
    var raw = String(input.value || '').trim().replace(/,/g, '').replace(/[^\d.]/g, '');
    if (!raw) raw = '0';
    var val = parseFloat(raw);
    if (!isFinite(val) || val <= 0) val = 0;
    R.Store.setCost(code, field, val);
    var wrap = input.parentNode;
    var clear = wrap.querySelector('.cost-clear');
    if (clear) clear.hidden = !(val > 0);
    flashSaved();
  }

  function bind() {
    var back = $('costBack');
    if (back) back.addEventListener('click', function () {
      try { location.href = 'index.html'; } catch (e) { history.back(); }
    });

    tabsEl.addEventListener('click', function (e) {
      var tab = e.target.closest('.cost-tab');
      if (!tab) return;
      var gid = tab.getAttribute('data-gid');
      if (gid === curGid) return;
      curGid = gid;
      try { sessionStorage.setItem(GROUP_KEY, curGid); } catch (err) {}
      renderTabs();
      renderList();
    });

    /* 输入即存：input 防抖 500ms + blur / 回车立即提交 */
    listEl.addEventListener('input', function (e) {
      var input = e.target.closest('.cost-input');
      if (!input) return;
      clearTimeout(saveTimer);
      var el = input;
      saveTimer = setTimeout(function () { commitValue(el); }, 500);
    });
    listEl.addEventListener('change', function (e) {
      var input = e.target.closest('.cost-input');
      if (!input) return;
      clearTimeout(saveTimer);
      commitValue(input);
    });
    listEl.addEventListener('blur', function (e) {
      var input = e.target.closest && e.target.closest('.cost-input');
      if (!input) return;
      clearTimeout(saveTimer);
      commitValue(input);
    }, true);
    listEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        var input = e.target.closest('.cost-input');
        if (input) { e.preventDefault(); input.blur(); }
      }
    });

    listEl.addEventListener('click', function (e) {
      var clear = e.target.closest('.cost-clear');
      if (!clear) return;
      var code = clear.getAttribute('data-code');
      var field = clear.getAttribute('data-clear');
      var input = clear.parentNode.querySelector('.cost-input');
      if (input) input.value = '';
      R.Store.setCost(code, field, 0);
      clear.hidden = true;
      flashSaved();
      if (input) input.focus();
    });
  }

  function init() {
    listEl = $('costList');
    tabsEl = $('costTabs');
    savedEl = $('costSaved');
    if (!listEl || !tabsEl) return;

    R.Store.loadWatchlist();
    R.Store.loadSnapshot();

    var gs = S.groups || [];
    var want = '';
    try { want = sessionStorage.getItem(GROUP_KEY) || ''; } catch (e) {}
    curGid = gs.some(function (g) { return g.id === want; }) ? want : (gs[0] ? gs[0].id : '');

    renderTabs();
    renderList();
    bind();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window.Radar);
