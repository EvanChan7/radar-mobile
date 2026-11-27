/* ============================================================
   ui/watchlist.js · 移动端一级股票卡片列表 + 手风琴展开 + 左滑删除
   · 默认收起状态支持左滑露出红色「删除」按钮，点击直接移除
   · 展开状态下禁止左滑删除，点击卡片头部或右下角箭头可收起
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, F = R.Fmt, C = R.Config;
  var rows = {}, listEl, countEl, emptyEl, expandPane, chartPark;
  var swipedCode = '';
  var suppressClickUntil = 0;
  var suggestEl, addWrapEl, inputEl, suggestItems = [], suggestTimer = 0, suggestReqId = 0;

  function closeSwiped(exceptCode) {
    if (!swipedCode || swipedCode === exceptCode) return;
    var prev = rows[swipedCode];
    if (prev) {
      prev.el.classList.remove('is-swiped', 'is-swiping');
      prev.mainBtn.style.transform = '';
      prev.delBtn.style.opacity = '';
      prev.delBtn.style.transform = '';
    }
    swipedCode = '';
  }

  function create(code) {
    var el = document.createElement('div');
    el.className = 'wl-row';
    el.setAttribute('role', 'listitem');
    el.setAttribute('data-code', code);
    el.innerHTML =
      '<div class="wl-swipe-wrap">' +
        '<button class="wl-swipe-del" type="button" data-del="' + code + '" aria-label="删除该股">' +
          '<svg class="ic" aria-hidden="true"><use href="#i-trash"/></svg>' +
        '</button>' +
        '<div class="wl-card-main" tabindex="0">' +
          '<div class="wl-top">' +
            '<div class="wl-id"><div class="wl-name-row"><span class="wl-name"></span>' +
              '<span class="wl-kind" hidden>ETF</span></div>' +
              '<span class="wl-code-line"><span class="wl-code num"></span><span class="wl-auc num" hidden></span></span></div>' +
            '<div class="wl-quote"><span class="wl-price num"></span><span class="wl-pill num"></span></div>' +
          '</div>' +
          '<div class="wl-flows">' +
            '<div class="wl-flow"><span class="wl-flabel">主力净流入</span><span class="wl-fval num"></span></div>' +
            '<div class="wl-flow"><span class="wl-flabel">含暗盘·估</span><span class="wl-fval num"></span></div>' +
          '</div>' +
          '<span class="wl-chevron" aria-hidden="true">' +
            '<svg class="ic"><use href="#i-chevron-down"/></svg></span>' +
        '</div>' +
      '</div>' +
      '<div class="wl-expand"><div class="wl-expand-clip"></div></div>';
    var vals = el.querySelectorAll('.wl-fval');
    return {
      el: el,
      mainBtn: el.querySelector('.wl-card-main'),
      delBtn: el.querySelector('.wl-swipe-del'),
      expand: el.querySelector('.wl-expand-clip'),
      name: el.querySelector('.wl-name'),
      kind: el.querySelector('.wl-kind'),
      auc: el.querySelector('.wl-auc'),
      code: el.querySelector('.wl-code'),
      price: el.querySelector('.wl-price'),
      pill: el.querySelector('.wl-pill'),
      main: vals[0],
      dark: vals[1]
    };
  }

  function update(r, stk) {
    var q = S.quotesMap[stk.code] || {};
    var has = q.price > 0, chg = q.changePct || 0;
    var etf = stk.kind === 'etf', dp = etf ? 3 : 2;
    R.setText(r.name, q.name || stk.name || stk.code);
    if (r.kind.hidden !== !etf) r.kind.hidden = !etf;
    R.setText(r.code, R.marketPrefix(stk.code) + ' ' + stk.code);
    if (r.auc) {
      var auc = (!etf && R.AuctionModel && R.AuctionModel.get) ? R.AuctionModel.get(stk.code) : null;
      if (r.auc.hidden !== !auc) r.auc.hidden = !auc;
      if (auc) {
        R.setText(r.auc, auc.shortTag);
        R.setClass(r.auc, 'wl-auc num is-' + auc.grade);
      }
    }
    R.setText(r.price, has ? q.price.toFixed(dp) : '-');
    R.setClass(r.price, 'wl-price num ' + (has ? F.valClass(chg) : 'val-flat'));
    R.setText(r.pill, has ? F.pct(chg, 2, true) : '-');
    R.setClass(r.pill, 'wl-pill num ' + (!has ? '' : (chg > 0 ? 'up' : (chg < 0 ? 'down' : ''))));

    var m = q.mainWan !== undefined ? q.mainWan : null, d = q.darkWan !== undefined ? q.darkWan : null;
    R.setText(r.main, F.flowAuto(m, true));
    R.setClass(r.main, 'wl-fval num ' + F.valClass(m));
    R.setText(r.dark, F.flowAuto(d, true));
    R.setClass(r.dark, 'wl-fval num ' + F.valClass(d));

    var active = stk.code === S.selectedCode;
    var keepSwipe = !active && stk.code === swipedCode;
    if (active && stk.code === swipedCode) swipedCode = '';
    if (!keepSwipe && r.mainBtn.style.transform) r.mainBtn.style.transform = '';
    R.setClass(r.el, 'wl-row' + (active ? ' active is-expanded' : '') + (keepSwipe ? ' is-swiped' : '') + (etf ? ' is-etf' : ''));
    R.setAttr(r.mainBtn, 'aria-expanded', active ? 'true' : 'false');

    if (active && expandPane && expandPane.parentNode !== r.expand) {
      r.expand.appendChild(expandPane);
    }
  }

  function ensureEmpty() {
    if (!emptyEl) {
      emptyEl = document.createElement('div');
      emptyEl.className = 'wl-empty';
      emptyEl.innerHTML =
        '<p class="wl-empty-title"></p>' +
        '<p class="wl-empty-sub">在上方输入 6 位代码或名称添加股票 / ETF</p>';
      emptyEl.__title = emptyEl.querySelector('.wl-empty-title');
    }
    return emptyEl;
  }

  function render() {
    var list = R.App.groupStocks ? R.App.groupStocks() : S.stocks;
    var g = R.App.activeGroup ? R.App.activeGroup() : null;
    if (countEl) R.setText(countEl, list.length);

    var sorted = R.App.sortByPct ? R.App.sortByPct(list) : list.slice();
    var alive = {};
    sorted.forEach(function (s) { alive[s.code] = 1; });

    if ((!S.selectedCode || !alive[S.selectedCode]) && expandPane && chartPark && expandPane.parentNode !== chartPark) {
      chartPark.appendChild(expandPane);
    }

    Object.keys(rows).forEach(function (code) {
      if (!alive[code]) {
        if (swipedCode === code) swipedCode = '';
        rows[code].el.remove();
        delete rows[code];
      }
    });

    if (!sorted.length) {
      var empty = ensureEmpty();
      R.setText(empty.__title, '「' + (g ? g.name : '分组') + '」还没有股票');
      if (empty.parentNode !== listEl) listEl.appendChild(empty);
      return;
    }
    if (emptyEl && emptyEl.parentNode) emptyEl.remove();

    sorted.forEach(function (stk, i) {
      var r = rows[stk.code] || (rows[stk.code] = create(stk.code));
      var ref = listEl.children[i];
      if (ref !== r.el) listEl.insertBefore(r.el, ref || null);
      update(r, stk);
    });
  }

  /* 左滑删除手势（仅在默认收起态可用，展开态禁止左滑） */
  function bindSwipe() {
    var DEL_W = 68;
    var drag = null;

    function onStart(clientX, clientY, target) {
      var main = target.closest('.wl-card-main');
      if (!main) return;
      var row = main.closest('.wl-row');
      if (!row || row.classList.contains('is-expanded') || row.classList.contains('is-removing')) return;
      var code = row.getAttribute('data-code');
      closeSwiped(code);
      var r = rows[code];
      drag = {
        row: row, main: main, delBtn: r ? r.delBtn : null, code: code,
        x0: clientX, y0: clientY,
        base: row.classList.contains('is-swiped') ? -DEL_W : 0,
        tx: row.classList.contains('is-swiped') ? -DEL_W : 0,
        locked: 0
      };
    }

    function onMove(clientX, clientY, e) {
      if (!drag) return;
      var dx = clientX - drag.x0, dy = clientY - drag.y0;
      if (drag.locked === 0) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (Math.abs(dy) >= Math.abs(dx)) { drag = null; return; }
        drag.locked = 1;
        drag.main.classList.add('is-dragging');
        drag.row.classList.add('is-swiping');
      }
      if (drag.locked === 1) {
        if (e && e.cancelable) e.preventDefault();
        var tx = Math.max(-DEL_W, Math.min(0, drag.base + dx));
        drag.tx = tx;
        drag.main.style.transform = 'translateX(' + tx + 'px)';
        if (drag.delBtn) {
          var p = Math.min(1, Math.abs(tx) / DEL_W);
          drag.delBtn.style.opacity = String(p);
          drag.delBtn.style.transform = 'translateY(-50%) scale(' + (0.35 + 0.65 * p).toFixed(3) + ')';
        }
      }
    }

    function onEnd() {
      if (!drag) return;
      var d = drag;
      drag = null;
      d.main.classList.remove('is-dragging');
      d.row.classList.remove('is-swiping');
      if (d.locked !== 1) return;
      suppressClickUntil = Date.now() + 260;
      d.main.style.transform = '';
      if (d.delBtn) {
        d.delBtn.style.opacity = '';
        d.delBtn.style.transform = '';
      }
      if (d.tx < -DEL_W * 0.42) {
        d.row.classList.add('is-swiped');
        swipedCode = d.code;
      } else {
        d.row.classList.remove('is-swiped');
        if (swipedCode === d.code) swipedCode = '';
      }
    }

    listEl.addEventListener('touchstart', function (e) {
      if (e.touches && e.touches.length === 1) onStart(e.touches[0].clientX, e.touches[0].clientY, e.target);
    }, { passive: true });
    listEl.addEventListener('touchmove', function (e) {
      if (e.touches && e.touches.length === 1) onMove(e.touches[0].clientX, e.touches[0].clientY, e);
    }, { passive: false });
    listEl.addEventListener('touchend', onEnd);
    listEl.addEventListener('touchcancel', onEnd);

    /* 桌面浏览器鼠标拖拽兜底 */
    listEl.addEventListener('mousedown', function (e) {
      if (e.button === 0) onStart(e.clientX, e.clientY, e.target);
    });
    window.addEventListener('mousemove', function (e) { onMove(e.clientX, e.clientY); });
    window.addEventListener('mouseup', onEnd);
  }

  function init() {
    listEl = R.$('stockListContainer');
    countEl = R.$('watchlistCount');
    expandPane = R.$('expandPane');
    chartPark = R.$('chartPark');

    bindSwipe();

    listEl.addEventListener('click', function (e) {
      if (Date.now() < suppressClickUntil) return;
      var del = e.target.closest('.wl-swipe-del');
      if (del) {
        e.stopPropagation();
        var code = del.getAttribute('data-del');
        var r = rows[code];
        swipedCode = '';
        if (r && r.el && !r.el.classList.contains('is-removing')) {
          r.el.style.maxHeight = r.el.offsetHeight + 'px';
          r.el.offsetHeight; // force reflow
          r.el.classList.add('is-removing');
          setTimeout(function () { R.App.removeStock(code); }, 230);
        } else {
          R.App.removeStock(code);
        }
        return;
      }
      if (e.target.closest('.wl-expand')) return;
      var row = e.target.closest('.wl-row');
      if (!row) return;
      if (row.classList.contains('is-swiped')) {
        closeSwiped();
        return;
      }
      closeSwiped();
      R.App.toggleStock(row.getAttribute('data-code'));
    });

    listEl.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var main = e.target.closest('.wl-card-main');
      if (main && e.target === main) {
        e.preventDefault();
        var row = main.closest('.wl-row');
        if (row) R.App.toggleStock(row.getAttribute('data-code'));
      }
    });

    function inCurGroup(code) {
      var list = R.App.groupStocks ? R.App.groupStocks() : S.stocks;
      return list.some(function (s) { return s.code === code; });
    }

    function hideSuggest() {
      suggestItems = [];
      if (suggestEl) { suggestEl.hidden = true; suggestEl.textContent = ''; }
    }

    function esc(s) {
      return String(s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }

    function renderSuggest(items, query) {
      if (!suggestEl) return;
      suggestItems = items || [];
      if (!query) { hideSuggest(); return; }
      if (!suggestItems.length) {
        suggestEl.innerHTML = '<div class="wl-sug-empty">未找到匹配的股票或 ETF</div>';
        suggestEl.hidden = false;
        return;
      }
      suggestEl.innerHTML = suggestItems.map(function (it, idx) {
        var added = inCurGroup(it.code);
        var prefix = R.marketPrefix ? R.marketPrefix(it.code) : '';
        return '<button class="wl-sug-item" type="button" role="option" data-sug-idx="' + idx + '">' +
          '<span class="wl-sug-l">' +
            '<span class="wl-sug-name">' + esc(it.name) + '</span>' +
            (it.kind === 'etf' ? '<span class="wl-sug-tag">ETF</span>' : '') +
            '<span class="wl-sug-code num">' + prefix + ' ' + esc(it.code) + '</span>' +
          '</span>' +
          '<span class="wl-sug-act' + (added ? ' is-added' : '') + '">' + (added ? '已添加' : '+ 添加') + '</span>' +
        '</button>';
      }).join('');
      suggestEl.hidden = false;
    }

    function querySuggest(raw) {
      var q = String(raw || '').trim();
      if (!q) { hideSuggest(); return; }
      var reqId = ++suggestReqId;
      if (R.Api && R.Api.search) {
        R.Api.search(q).then(function (res) {
          if (reqId !== suggestReqId) return;
          var list = (res && res.QuotationCodeTable && res.QuotationCodeTable.Data) || [];
          var usable = list.filter(function (i) {
            if (!i || !i.Code) return false;
            var cls = i.Classify, mkt = String(i.MktNum);
            return (cls === 'AStock' || cls === 'Fund') && (mkt === '0' || mkt === '1');
          }).slice(0, 8).map(function (i) {
            return {
              code: String(i.Code),
              name: String(i.Name || i.Code),
              market: String(i.MktNum) === '1' ? 1 : 0,
              kind: i.Classify === 'Fund' ? 'etf' : ''
            };
          });
          renderSuggest(usable, q);
        }).catch(function () {
          if (reqId === suggestReqId) hideSuggest();
        });
      }
    }

    function pickSuggest(item) {
      if (!item) return;
      R.App.addStock(item.code, item);
      inputEl.value = '';
      inputEl.blur();
      hideSuggest();
    }

    inputEl = R.$('addStockInput');
    suggestEl = R.$('searchSuggest');
    addWrapEl = R.$('wlAdd');

    function submit() {
      if (suggestItems.length && !suggestEl.hidden) {
        pickSuggest(suggestItems[0]);
        return;
      }
      R.App.addStock(inputEl.value);
      inputEl.value = '';
      inputEl.blur();
      hideSuggest();
    }

    R.$('addStockBtn').addEventListener('click', submit);
    inputEl.addEventListener('input', function () {
      var val = inputEl.value;
      clearTimeout(suggestTimer);
      if (!String(val || '').trim()) { hideSuggest(); return; }
      suggestTimer = setTimeout(function () { querySuggest(val); }, 220);
    });
    inputEl.addEventListener('focus', function () {
      if (String(inputEl.value || '').trim()) querySuggest(inputEl.value);
    });
    inputEl.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !R.isComposing(e)) submit(); });

    if (suggestEl) {
      suggestEl.addEventListener('click', function (e) {
        var btn = e.target.closest('.wl-sug-item');
        if (!btn) return;
        var idx = parseInt(btn.getAttribute('data-sug-idx'), 10);
        if (!isNaN(idx) && suggestItems[idx]) pickSuggest(suggestItems[idx]);
      });
    }
    document.addEventListener('click', function (e) {
      if (addWrapEl && !addWrapEl.contains(e.target)) hideSuggest();
    });
  }

  R.Watchlist = { init: init, render: render };
})(window.Radar);
