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
  var collapseTimer = 0;
  var suggestEl, addWrapEl, inputEl, overlayEl, fabEl, suggestItems = [], suggestTimer = 0, suggestReqId = 0;
  var openSearch = function () {}, closeSearch = function () {};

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
            '<div class="wl-id"><div class="wl-name-row" role="button" tabindex="0" aria-label="查看K线图"><span class="wl-name"></span>' +
              '<svg class="wl-kline-corner" viewBox="0 0 10 10" aria-hidden="true"><path d="M8.5 1.8v5.9a.8.8 0 0 1-.8.8H1.8a.55.55 0 0 1-.39-.94l6.15-6.15a.55.55 0 0 1 .94.39z" fill="currentColor"/></svg>' +
              '<span class="wl-kind" hidden>ETF</span>' +
              /* 高抛低吸信号徽标（2026-12-08）：名称旁红 S 高抛 / 绿 B 低吸，
                 竞价强弱标签跟在它右边 —— 两个信号在名字这一行一次看完 */
              '<span class="wl-bs" hidden></span>' +
              '<span class="wl-auc num" hidden></span></div>' +
              '<span class="wl-code-line"><span class="wl-code num"></span><span class="wl-ind num" hidden></span></span></div>' +
            '<div class="wl-quote"><span class="wl-price num"></span><span class="wl-pill num"></span></div>' +
          '</div>' +
          '<div class="wl-flows">' +
            '<div class="wl-flow"><span class="wl-flabel">主力资金·估</span><span class="wl-fval num"><svg class="ic wl-farrow wl-farrow-up" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 12.5V3.5M4.5 7L8 3.5 11.5 7"/></svg><svg class="ic wl-farrow wl-farrow-down" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M4.5 9L8 12.5 11.5 9"/></svg><span class="wl-fnum"></span></span></div>' +
            '<div class="wl-flow"><span class="wl-flabel">明盘</span><span class="wl-fval num"><svg class="ic wl-farrow wl-farrow-up" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 12.5V3.5M4.5 7L8 3.5 11.5 7"/></svg><svg class="ic wl-farrow wl-farrow-down" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M4.5 9L8 12.5 11.5 9"/></svg><span class="wl-fnum"></span></span></div>' +
            '<div class="wl-flow"><span class="wl-flabel">暗盘</span><span class="wl-fval num"><svg class="ic wl-farrow wl-farrow-up" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 12.5V3.5M4.5 7L8 3.5 11.5 7"/></svg><svg class="ic wl-farrow wl-farrow-down" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M4.5 9L8 12.5 11.5 9"/></svg><span class="wl-fnum"></span></span></div>' +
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
      bs: el.querySelector('.wl-bs'),
      auc: el.querySelector('.wl-auc'),
      ind: el.querySelector('.wl-ind'),
      code: el.querySelector('.wl-code'),
      price: el.querySelector('.wl-price'),
      pill: el.querySelector('.wl-pill'),
      mainTotal: vals[0],
      mainOpen: vals[1],
      darkDelta: vals[2],
      mainTotalLabel: el.querySelectorAll('.wl-flabel')[0]
    };
  }

  function update(r, stk) {
    var q = S.quotesMap[stk.code] || {};
    var has = q.price > 0, chg = q.changePct || 0;
    var etf = stk.kind === 'etf', dp = etf ? 3 : 2;
    R.setText(r.name, q.name || stk.name || stk.code);
    if (r.kind.hidden !== !etf) r.kind.hidden = !etf;
    R.setText(r.code, R.marketPrefix(stk.code) + ' ' + stk.code);
    if (r.ind) {
      /* 换手率下架（2026-12-08 用户要求），改展示股票所在行业（纯文字）。
         行情字段来自东财快照 f100（行业板块名），演示模式由 MockData 提供。
         ETF / 场内基金没有「行业」一说，不显示。 */
      var ind = etf ? '' : (q.industry || '');
      var showInd = !!ind;
      if (r.ind.hidden !== !showInd) r.ind.hidden = !showInd;
      if (showInd) R.setText(r.ind, '· ' + ind);
    }
    if (r.bs) {
      /* 高抛低吸徽标：当日这只票的最新信号（红 S 高抛 / 绿 B 低吸），没有就不显示 */
      var bs = (!etf && R.HlWatch && R.HlWatch.latest) ? R.HlWatch.latest(stk.code) : null;
      if (r.bs.hidden !== !bs) r.bs.hidden = !bs;
      if (bs) {
        R.setText(r.bs, bs.kind === 'high' ? 'S' : 'B');
        R.setClass(r.bs, 'wl-bs ' + (bs.kind === 'high' ? 'is-sell' : 'is-buy'));
        r.bs.title = bs.kind === 'high' ? '高抛信号' : '低吸信号';
      } else {
        r.bs.title = '';
      }
    }
    if (r.auc) {
      var auc = (!etf && C.USE_MOCK_DATA && S.auctionMap && S.auctionMap[stk.code])
        ? S.auctionMap[stk.code]
        : ((!etf && R.AuctionModel && R.AuctionModel.get) ? R.AuctionModel.get(stk.code) : null);
      if (r.auc.hidden !== !auc) r.auc.hidden = !auc;
      if (auc) {
        R.setText(r.auc, auc.shortTag);
        R.setClass(r.auc, 'wl-auc num is-' + auc.grade);
        r.auc.__tip = auc.tip || auc.shortTag;
      } else {
        r.auc.__tip = '';
      }
    }
    R.setText(r.price, has ? q.price.toFixed(dp) : '-');
    R.setClass(r.price, 'wl-price num ' + (has ? F.valClass(chg) : 'val-flat'));
    R.setText(r.pill, has ? F.pct(chg, 2, true) : '-');
    R.setClass(r.pill, 'wl-pill num ' + (!has ? '' : (chg > 0 ? 'up' : (chg < 0 ? 'down' : ''))));

    var t = S.darkTruth && S.darkTruth[stk.code];
    var hasTruth = !!(t && isFinite(+t.m8));
    var totalWan = q.darkWan !== undefined ? q.darkWan : null;
    var openWan = q.mainWan !== undefined ? q.mainWan : null;
    var deltaWan = (hasTruth && q.darkDeltaWan !== undefined) ? q.darkDeltaWan : null;
    function setFlow(valEl, v) {
      var numEl = valEl.querySelector('.wl-fnum');
      R.setText(numEl || valEl, F.flowAuto(v, false));
      R.setClass(valEl, 'wl-fval num ' + F.valClass(v));
    }
    setFlow(r.mainTotal, totalWan);
    setFlow(r.mainOpen, openWan);
    setFlow(r.darkDelta, deltaWan);
    /* 有东财真值就标「主力资金」，没有才标「主力资金·估」，避免把估算值冒充真值 */
    R.setText(r.mainTotalLabel, hasTruth ? '主力资金' : '主力资金·估');

    var active = stk.code === S.selectedCode;
    var wasExpanded = r.el.classList.contains('is-expanded');
    var keepSwipe = !active && stk.code === swipedCode;
    if (active && stk.code === swipedCode) swipedCode = '';
    if (!keepSwipe && r.mainBtn.style.transform) r.mainBtn.style.transform = '';

    if (active && expandPane) {
      if (collapseTimer) { clearTimeout(collapseTimer); collapseTimer = 0; }
      if (expandPane.parentNode !== r.expand) {
        r.expand.appendChild(expandPane);
        if (!wasExpanded) r.el.offsetHeight; // 先挂载再触发 0fr -> 1fr 展开过渡
      }
    }

    R.setClass(r.el, 'wl-row' + (active ? ' active is-expanded' : '') + (keepSwipe ? ' is-swiped' : '') + (etf ? ' is-etf' : ''));
    R.setAttr(r.mainBtn, 'aria-expanded', active ? 'true' : 'false');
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

    var sorted = R.ListSort ? R.ListSort.apply(list) : list.slice();
    var alive = {};
    sorted.forEach(function (s) { alive[s.code] = 1; });

    if (!S.selectedCode || !alive[S.selectedCode]) {
      if (expandPane && chartPark && expandPane.parentNode !== chartPark) {
        /* 如果是收起当前仍存在的卡片，等 280ms 向上收起动画播完再移回隐藏区 */
        var parentRow = expandPane.parentNode && expandPane.parentNode.closest ? expandPane.parentNode.closest('.wl-row') : null;
        var parentCode = parentRow ? parentRow.getAttribute('data-code') : '';
        if (parentCode && alive[parentCode] && !collapseTimer) {
          collapseTimer = setTimeout(function () {
            collapseTimer = 0;
            if (!S.selectedCode && expandPane && chartPark && expandPane.parentNode !== chartPark) {
              chartPark.appendChild(expandPane);
            }
          }, 290);
        } else if (!parentCode || !alive[parentCode]) {
          chartPark.appendChild(expandPane);
        }
      }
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
      var aucTap = e.target.closest('.wl-auc');
      if (aucTap && aucTap.__tip) {
        e.stopPropagation();
        closeSwiped();
        var aucRow = aucTap.closest('.wl-row');
        var aucCode = aucRow && aucRow.getAttribute('data-code');
        /* 7 段详情用底部弹层展示；弹层模块缺失时退回 toast（会被截断，只当兜底） */
        if (R.AuctionSheet && R.AuctionSheet.open && aucCode) R.AuctionSheet.open(aucCode);
        else if (R.Toast && R.Toast.show) R.Toast.show(aucTap.__tip.replace(/\n/g, ' · '), 4200);
        return;
      }
      var idTap = e.target.closest('.wl-name-row');
      if (idTap) {
        var idRow = idTap.closest('.wl-row');
        var idCode = idRow && idRow.getAttribute('data-code');
        if (idCode && R.Overview && R.Overview.selectKlineStock && R.Overview.switchTab) {
          e.stopPropagation();
          closeSwiped();
          R.Overview.selectKlineStock(idCode);
          R.Overview.switchTab('kline');
          return;
        }
      }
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

    var searchMode = 'add';

    function renderKlineHistory() {
      if (!suggestEl) return;
      var hist = Array.isArray(R.klineHistory) ? R.klineHistory : [];
      if (!hist.length) { hideSuggest(); return; }
      suggestItems = hist.slice(0, 8);
      suggestEl.innerHTML = '<div class="wl-sug-head">最近查询</div>' + suggestItems.map(function (it, idx) {
        var prefix = R.marketPrefix ? R.marketPrefix(it.code) : '';
        return '<button class="wl-sug-item" type="button" role="option" data-sug-idx="' + idx + '">' +
          '<span class="wl-sug-l">' +
            '<span class="wl-sug-name">' + esc(it.name || it.code) + '</span>' +
            '<span class="wl-sug-code num">' + prefix + ' ' + esc(it.code) + '</span>' +
          '</span>' +
          '<span class="wl-sug-act">查看</span>' +
        '</button>';
      }).join('');
      suggestEl.hidden = false;
    }

    function renderSuggest(items, query) {
      if (!suggestEl) return;
      suggestItems = items || [];
      if (!query) {
        if (searchMode === 'kline') renderKlineHistory();
        else hideSuggest();
        return;
      }
      if (!suggestItems.length) {
        suggestEl.innerHTML = '<div class="wl-sug-empty">未找到匹配的股票或 ETF</div>';
        suggestEl.hidden = false;
        return;
      }
      suggestEl.innerHTML = suggestItems.map(function (it, idx) {
        var added = searchMode === 'add' && inCurGroup(it.code);
        var prefix = R.marketPrefix ? R.marketPrefix(it.code) : '';
        var actTxt = searchMode === 'kline' ? '查看' : (added ? '已添加' : '+ 添加');
        return '<button class="wl-sug-item" type="button" role="option" data-sug-idx="' + idx + '">' +
          '<span class="wl-sug-l">' +
            '<span class="wl-sug-name">' + esc(it.name) + '</span>' +
            (it.kind === 'etf' ? '<span class="wl-sug-tag">ETF</span>' : '') +
            '<span class="wl-sug-code num">' + prefix + ' ' + esc(it.code) + '</span>' +
          '</span>' +
          '<span class="wl-sug-act' + (added ? ' is-added' : '') + '">' + actTxt + '</span>' +
        '</button>';
      }).join('');
      suggestEl.hidden = false;
    }

    function querySuggest(raw) {
      var q = String(raw || '').trim();
      if (!q) {
        if (searchMode === 'kline') renderKlineHistory();
        else hideSuggest();
        return;
      }
      if (C.USE_MOCK_DATA && R.MockData && R.MockData.search) {
        renderSuggest(R.MockData.search(q), q);
        return;
      }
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
      if (searchMode === 'kline') {
        if (R.Overview && R.Overview.selectKlineStock) R.Overview.selectKlineStock(item.code);
        closeSearch();
        return;
      }
      if (C.USE_MOCK_DATA && R.MockData) {
        R.App.addStock(item.code, item);
        var stk = R.App.stockOf ? R.App.stockOf(item.code) : null;
        if (stk) {
          R.MockData.ensureStock(stk);
          R.Store.saveWatchlist();
          R.App.render(true);
        }
      } else {
        R.App.addStock(item.code, item);
      }
      closeSearch();
    }

    inputEl = R.$('addStockInput');
    suggestEl = R.$('searchSuggest');
    addWrapEl = R.$('wlAdd');
    overlayEl = R.$('searchOverlay');
    fabEl = R.$('fabAddBtn');
    var fabKlineEl = R.$('fabKlineSearchBtn');
    var backdropEl = R.$('searchBackdrop');

    function syncDockToKeyboard() {
      if (!addWrapEl || !window.visualViewport) return;
      var vv = window.visualViewport;
      var kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      addWrapEl.style.bottom = kb + 'px';
    }

    openSearch = function (mode) {
      if (!overlayEl) return;
      searchMode = mode === 'kline' ? 'kline' : 'add';
      overlayEl.hidden = false;
      syncDockToKeyboard();
      if (inputEl) {
        inputEl.placeholder = searchMode === 'kline'
          ? '输入代码、名称或拼音切换 K 线'
          : '输入代码或名称搜索添加，回车加入';
        inputEl.focus();
        if (String(inputEl.value || '').trim()) querySuggest(inputEl.value);
        else if (searchMode === 'kline') renderKlineHistory();
      }
    };

    closeSearch = function () {
      if (inputEl) { inputEl.value = ''; inputEl.blur(); }
      hideSuggest();
      if (addWrapEl) addWrapEl.style.bottom = '0px';
      if (overlayEl) overlayEl.hidden = true;
    };

    if (fabEl) fabEl.addEventListener('click', function () { openSearch('add'); });
    if (fabKlineEl) fabKlineEl.addEventListener('click', function () { openSearch('kline'); });
    if (backdropEl) backdropEl.addEventListener('click', closeSearch);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncDockToKeyboard);
      window.visualViewport.addEventListener('scroll', syncDockToKeyboard);
    }

    function submit() {
      if (suggestItems.length && !suggestEl.hidden) {
        pickSuggest(suggestItems[0]);
        return;
      }
      if (searchMode === 'kline') {
        var kw = String(inputEl.value || '').trim();
        if (/^\d{6}$/.test(kw) && R.Overview && R.Overview.selectKlineStock) {
          R.Overview.selectKlineStock(kw);
          closeSearch();
        }
        return;
      }
      R.App.addStock(inputEl.value);
      closeSearch();
    }

    var addBtnEl = R.$('addStockBtn');
    if (addBtnEl) addBtnEl.addEventListener('click', submit);
    inputEl.addEventListener('input', function () {
      var val = inputEl.value;
      clearTimeout(suggestTimer);
      if (!String(val || '').trim()) {
        if (searchMode === 'kline') renderKlineHistory();
        else hideSuggest();
        return;
      }
      suggestTimer = setTimeout(function () { querySuggest(val); }, C.USE_MOCK_DATA ? 60 : 220);
    });
    inputEl.addEventListener('focus', function () {
      syncDockToKeyboard();
      if (String(inputEl.value || '').trim()) querySuggest(inputEl.value);
      else if (searchMode === 'kline') renderKlineHistory();
    });
    inputEl.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeSearch(); return; }
      if (e.key === 'Enter' && !R.isComposing(e)) submit();
    });

    if (suggestEl) {
      suggestEl.addEventListener('click', function (e) {
        var btn = e.target.closest('.wl-sug-item');
        if (!btn) return;
        var idx = parseInt(btn.getAttribute('data-sug-idx'), 10);
        if (!isNaN(idx) && suggestItems[idx]) pickSuggest(suggestItems[idx]);
      });
    }
  }

  R.Watchlist = { init: init, render: render, closeSearch: closeSearch, openSearch: openSearch };
})(window.Radar);
