/* ============================================================
   ui/sort.js · 股票列表悬浮排序按钮
   · 涨跌幅 / 主力资金 / 换手率：点一下降序，再点升序，循环切换
   · 无：按添加顺序（最新添加在最上面）
   · 排序偏好跨刷新保留；排序结果随行情心跳实时更新
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state;
  var KEY = 'em_radar_list_sort_v1';
  var state = { mode: 'none', pctDir: -1, flowDir: -1, turnoverDir: -1 }; // dir: -1 降序，1 升序
  var btn, menu, backdrop, hints = {};

  function load() {
    try {
      var p = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!p || typeof p !== 'object') return;
      if (p.mode === 'none' || p.mode === 'pct' || p.mode === 'flow' || p.mode === 'turnover') state.mode = p.mode;
      state.pctDir = p.pctDir === 1 ? 1 : -1;
      state.flowDir = p.flowDir === 1 ? 1 : -1;
      state.turnoverDir = p.turnoverDir === 1 ? 1 : -1;
    } catch (e) {}
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
  }

  function flowOf(code) {
    var q = S.quotesMap && S.quotesMap[code];
    if (!q) return null;
    var v = q.darkWan !== undefined && q.darkWan !== null ? q.darkWan : q.mainWan;
    return (v !== undefined && v !== null && isFinite(+v)) ? +v : null;
  }

  function pctOf(code) {
    var q = S.quotesMap && S.quotesMap[code];
    if (!q || !(q.price > 0)) return null;
    return (q.changePct !== undefined && q.changePct !== null && isFinite(+q.changePct)) ? +q.changePct : null;
  }

  function turnoverOf(code) {
    var q = S.quotesMap && S.quotesMap[code];
    if (!q) return null;
    var v = q.turnover;
    return (v !== undefined && v !== null && isFinite(+v)) ? +v : null;
  }

  /* list 来自 App.groupStocks()，已经是「按添加时间从旧到新」的顺序。
     「无」直接反转；有值时同值仍按最新在前，保证排序稳定不会逐帧乱跳。 */
  function apply(list) {
    var arr = (list || []).slice();
    if (!arr.length || state.mode === 'none') return arr.reverse();
    var rank = {};
    arr.forEach(function (s, i) { rank[s.code] = i; });
    var dir = state.mode === 'pct' ? state.pctDir : (state.mode === 'turnover' ? state.turnoverDir : state.flowDir);
    var valueOf = state.mode === 'pct' ? pctOf : (state.mode === 'turnover' ? turnoverOf : flowOf);
    return arr.sort(function (a, b) {
      var va = valueOf(a.code), vb = valueOf(b.code);
      var ha = va !== null, hb = vb !== null;
      if (!ha && !hb) return rank[b.code] - rank[a.code];
      if (!ha) return 1;
      if (!hb) return -1;
      if (va !== vb) return (vb - va) * -dir;
      return rank[b.code] - rank[a.code];
    });
  }

  function hintOf(mode) {
    if (mode === 'pct') return state.pctDir < 0 ? '涨最多在前' : '跌最多在前';
    if (mode === 'flow') return state.flowDir < 0 ? '流入最多在前' : '流出最多在前';
    if (mode === 'turnover') return state.turnoverDir < 0 ? '换手最高在前' : '换手最低在前';
    return '添加顺序';
  }

  function render() {
    if (!btn || !menu) return;
    var active = state.mode !== 'none';
    R.setClass(btn, 'm-fab-add m-liquid-glass m-sort-fab' + (active ? ' is-active' : ''));
    R.setAttr(btn, 'aria-expanded', menu.hidden ? 'false' : 'true');
    R.setAttr(btn, 'title', state.mode === 'none' ? '股票列表排序：添加顺序' : '股票列表排序：' + hintOf(state.mode));
    var items = menu.querySelectorAll('.sort-menu-item');
    for (var i = 0; i < items.length; i++) {
      var item = items[i], mode = item.getAttribute('data-sort');
      R.setAttr(item, 'aria-checked', mode === state.mode ? 'true' : 'false');
    }
    ['pct', 'flow', 'turnover'].forEach(function (k) {
      if (hints[k]) R.setText(hints[k], hintOf(k));
    });
  }

  function close() {
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    if (backdrop) backdrop.hidden = true;
    render();
  }

  function toggleMenu(e) {
    if (e) { e.stopPropagation(); e.preventDefault(); }
    if (!menu) return;
    var opening = menu.hidden;
    menu.hidden = !opening;
    if (backdrop) backdrop.hidden = !opening;
    render();
  }

  function choose(mode) {
    if (mode === 'none') {
      state.mode = 'none';
    } else if (mode === 'pct') {
      state.pctDir = state.mode === 'pct' ? -state.pctDir : -1;
      state.mode = 'pct';
    } else if (mode === 'flow') {
      state.flowDir = state.mode === 'flow' ? -state.flowDir : -1;
      state.mode = 'flow';
    } else if (mode === 'turnover') {
      state.turnoverDir = state.mode === 'turnover' ? -state.turnoverDir : -1;
      state.mode = 'turnover';
    }
    save();
    close();
    if (R.App && R.App.render) R.App.render(true);
  }

  function init() {
    btn = R.$('fabSortBtn');
    menu = R.$('sortMenu');
    backdrop = R.$('sortBackdrop');
    if (!btn || !menu) return;
    load();
    hints.pct = menu.querySelector('[data-sort-hint="pct"]');
    hints.flow = menu.querySelector('[data-sort-hint="flow"]');
    hints.turnover = menu.querySelector('[data-sort-hint="turnover"]');

    btn.addEventListener('click', toggleMenu);
    menu.addEventListener('click', function (e) {
      var item = e.target.closest('.sort-menu-item');
      if (!item) return;
      e.stopPropagation();
      e.preventDefault();
      choose(item.getAttribute('data-sort'));
    });
    // 遮罩承接点击：直接关闭，绝不落到下层卡片
    if (backdrop) backdrop.addEventListener('click', function (e) {
      e.stopPropagation();
      e.preventDefault();
      close();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close();
    });
    render();
  }

  R.ListSort = { init: init, apply: apply, close: close, state: state };
})(window.Radar);
