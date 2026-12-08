/* ============================================================
   ui/sub-charts.js · 分时副图管理
   能力对齐 K 线页「副图」：显示 / 隐藏、排序、默认恢复，选择跨刷新保留。
   「高抛低吸」副图与主图强绑定：主图为【高抛低吸】时强制显示且不可移除；
   主图为【小西八】时自动隐藏，编辑器里标注「随主图」并禁用移除。
   ============================================================ */
(function (R) {
  'use strict';
  var KEY = 'em_radar_trend_subcharts_v1';
  var MAX = 10;
  var CATALOG = [
    { id: 'highlow',   name: '高抛低吸',       el: 'subMin1HighLow', bound: true },
    { id: 'absorb',    name: '分时主力吸筹',   el: 'subAbsorb' },
    { id: 'volume',    name: '成交量',         el: 'subVolume' },
    { id: 'diff',      name: '现均差',         el: 'subMin1Diff' },
    { id: 'flow',      name: '实时资金流向图', el: 'subRealtime' }
  ];
  var DEFAULT = ['highlow', 'absorb', 'volume', 'diff', 'flow'];
  var active = DEFAULT.slice();
  var lastMain = 'highlow';
  var backdrop, sheet, btn, activeEl, allEl, countEl;

  function boundVisible() { return lastMain !== 'xiaoxiba'; }

  function load() {
    try {
      var arr = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!Array.isArray(arr)) return;
      var seen = {}, out = [];
      arr.forEach(function (id) {
        if (seen[id] || out.length >= MAX) return;
        if (!CATALOG.some(function (x) { return x.id === id; })) return;
        seen[id] = 1; out.push(id);
      });
      /* 高抛低吸副图随主图强绑定：任何存档都必须保留它，且排在首位 */
      if (out.indexOf('highlow') < 0) out.unshift('highlow');
      if (out.length) active = out;
    } catch (e) {}
    if (active.indexOf('highlow') < 0) active.unshift('highlow');
  }

  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(active)); } catch (e) {}
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function render() {
    if (!activeEl || !allEl) return;
    if (countEl) countEl.textContent = '已选 ' + active.length + ' / ' + MAX;
    activeEl.innerHTML = active.map(function (id, i) {
      var item = CATALOG.find(function (x) { return x.id === id; });
      if (!item) return '';
      var note = item.bound ? '<span class="sub-row-tag sub-row-tag-bound">随主图</span>' : '';
      var locked = !!item.bound;
      var lockedNote = locked && !boundVisible() ? ' title="切回【高抛低吸】主图后显示"' : '';
      return '<div class="sub-row' + (locked ? ' is-bound' : '') + '" data-id="' + id + '"' + lockedNote + '>' +
        '<span class="sub-order num">' + (i + 1 < 10 ? '0' : '') + (i + 1) + '</span>' +
        '<span class="sub-row-name">' + esc(item.name) + '</span>' + note +
        '<button class="sub-ctrl" type="button" data-act="up" aria-label="上移"' + (i === 0 || locked ? ' disabled' : '') + '>↑</button>' +
        '<button class="sub-ctrl" type="button" data-act="dn" aria-label="下移"' + (i === active.length - 1 || locked ? ' disabled' : '') + '>↓</button>' +
        '<button class="sub-ctrl sub-ctrl-remove" type="button" data-act="rem" aria-label="移除"' + (active.length <= 1 || locked ? ' disabled' : '') + '>移除</button>' +
      '</div>';
    }).join('');

    allEl.innerHTML = CATALOG.filter(function (x) { return active.indexOf(x.id) < 0; }).map(function (x) {
      return '<div class="sub-row" data-id="' + x.id + '">' +
        '<span class="sub-row-name">' + esc(x.name) + '</span>' +
        '<button class="sub-add" type="button" data-act="add"' + (active.length >= MAX ? ' disabled' : '') + '>添加</button>' +
      '</div>';
    }).join('') || '<div class="sub-empty">所有副图都已添加</div>';
  }

  /* 按用户排序重排 DOM；隐藏未选中的、以及随主图绑定而不适用的副图。 */
  function sync(main) {
    if (main === 'xiaoxiba' || main === 'highlow') lastMain = main;
    var parent = R.$('expandPane');
    if (!parent) return;
    var order = active.slice();
    CATALOG.forEach(function (x) { if (order.indexOf(x.id) < 0) order.push(x.id); });
    order.forEach(function (id) {
      var def = CATALOG.find(function (x) { return x.id === id; });
      var el = def && R.$(def.el);
      if (el && el.parentNode !== parent) parent.appendChild(el);
    });
    CATALOG.forEach(function (x) {
      var el = R.$(x.el);
      if (!el) return;
      var show = active.indexOf(x.id) >= 0 && (!x.bound || boundVisible());
      el.hidden = !show;
    });
    requestAnimationFrame(function () {
      if (R.Charts) R.Charts.invalidateData('intraday');
      if (R.RadarPanel) R.RadarPanel.updateHud();
    });
  }

  function open() {
    if (!backdrop) return;
    render();
    backdrop.hidden = false;
    if (btn) R.setAttr(btn, 'aria-expanded', 'true');
    if (sheet && sheet.focus) sheet.focus({ preventScroll: true });
  }

  function close() {
    if (!backdrop || backdrop.hidden) return;
    backdrop.hidden = true;
    if (btn) R.setAttr(btn, 'aria-expanded', 'false');
  }

  function apply(next) {
    if (next.indexOf('highlow') < 0) next.unshift('highlow');
    active = next;
    persist();
    render();
    sync(lastMain);
  }

  function init() {
    backdrop = R.$('subSheetBackdrop');
    sheet = R.$('subSheet');
    btn = R.$('btnSubEdit');
    activeEl = R.$('subSheetActive');
    allEl = R.$('subSheetAll');
    countEl = R.$('subSheetCount');
    if (!backdrop || !btn) return;
    load();

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (backdrop.hidden) open(); else close();
    });
    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) close();
    });
    R.$('subSheetDone').addEventListener('click', close);
    R.$('subSheetReset').addEventListener('click', function () {
      apply(DEFAULT.slice());
    });
    sheet.addEventListener('keydown', function (e) { R.trapTab(sheet, e); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close();
    });

    function onAction(e) {
      var b = e.target.closest('button[data-act]');
      if (!b || b.disabled) return;
      var row = b.closest('.sub-row');
      if (!row) return;
      var id = row.getAttribute('data-id'), act = b.getAttribute('data-act');
      var def = CATALOG.find(function (x) { return x.id === id; });
      if (def && def.bound) return;   /* 随主图：不可增删排序 */
      var next = active.slice(), idx = next.indexOf(id);
      if (act === 'up' && idx > 0) { var t = next[idx - 1]; next[idx - 1] = next[idx]; next[idx] = t; }
      else if (act === 'dn' && idx >= 0 && idx < next.length - 1) { var u = next[idx + 1]; next[idx + 1] = next[idx]; next[idx] = u; }
      else if (act === 'rem' && idx >= 0 && next.length > 1) next.splice(idx, 1);
      else if (act === 'add' && idx < 0 && next.length < MAX) next.push(id);
      else return;
      apply(next);
    }
    activeEl.addEventListener('click', onAction);
    allEl.addEventListener('click', onAction);
  }

  R.SubEditor = { init: init, sync: sync, open: open, close: close };
})(window.Radar);
