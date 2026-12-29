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
    /* 通达信原版三张独立副图（2026-12-29 与桌面版对齐）：高抛哨兵（绿）/ 冲高逃顶（黄）/ 低吸潜伏（红） */
    { id: 'highSentinel', name: '高抛哨兵',     el: 'subHighSentinel' },
    { id: 'topEscape',    name: '冲高逃顶',     el: 'subTopEscape' },
    { id: 'lowDive',      name: '低吸潜伏',     el: 'subLowDive' },
    { id: 'absorb',    name: '分时主力吸筹',   el: 'subAbsorb' },
    /* 波段信号灯：日线口径的评分曲线 + KDJ 色带 + 事件带，数据 5 分钟一刷（见 charts/wave-chart.js） */
    { id: 'wave',      name: '波段信号灯',     el: 'subWave' },
    /* BOLL(20,2)：日线口径三轨 + 细 K 线 + B/S 标记，复用波段图同一份日线缓存 */
    { id: 'boll',      name: 'BOLL(20,2)',     el: 'subBoll' },
    { id: 'volume',    name: '成交量',         el: 'subVolume' },
    { id: 'diff',      name: '现均差',         el: 'subMin1Diff' },
    { id: 'flow',      name: '实时资金流向图', el: 'subRealtime' }
  ];
  var DEFAULT = ['highSentinel', 'topEscape', 'lowDive', 'absorb', 'wave', 'boll', 'volume', 'diff', 'flow'];
  /* 波段信号灯是后加的副图，老存档里没有它。判定用「用户是否主动移除」这个反向标记：
     不能再用「是否已补过一次」——那样只要补完后没落盘，下次启动读到旧列表就永久消失。 */
  var REMOVED_KEY = 'em_radar_trend_subcharts_wave_removed_v1';
  var BOLL_REMOVED_KEY = 'em_radar_trend_subcharts_boll_removed_v1';
  var LEGACY_SEED_KEY = 'em_radar_trend_subcharts_seeded_wave_v1';
  var active = DEFAULT.slice();
  var lastMain = 'highlow';
  var backdrop, sheet, btn, activeEl, allEl, countEl;

  function boundVisible() { return lastMain !== 'xiaoxiba'; }

  function load() {
    var out = null, dirty = false;
    try {
      var arr = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (Array.isArray(arr)) {
        /* 老存档里的合并副图 highlow：原位展开成三张独立副图（一次性迁移） */
        if (arr.indexOf('highlow') >= 0) {
          var ex = [];
          arr.forEach(function (id) {
            if (id === 'highlow') ex.push('highSentinel', 'topEscape', 'lowDive');
            else ex.push(id);
          });
          arr = ex; dirty = true;
        }
        var seen = {}, list = [];
        arr.forEach(function (id) {
          if (seen[id] || list.length >= MAX) return;
          if (!CATALOG.some(function (x) { return x.id === id; })) return;
          seen[id] = 1; list.push(id);
        });
        out = list;
      }
    } catch (e) { out = null; }
    if (out && out.length) {
      /* 波段信号灯：老存档里没有就补到吸筹后面；用户自己移除过的（带标记）不再塞回来 */
      if (out.indexOf('wave') < 0 && !waveRemoved()) {
        var at = out.indexOf('absorb');
        out.splice(at < 0 ? out.length : at + 1, 0, 'wave');
        dirty = true;
      }
      /* BOLL：老存档里没有就补到波段信号灯后面；用户主动移除过的不再塞回来 */
      if (out.indexOf('boll') < 0 && !bollRemoved()) {
        var bt = out.indexOf('wave');
        out.splice(bt < 0 ? out.length : bt + 1, 0, 'boll');
        dirty = true;
      }
      active = out;
    }
    /* 补进来的条目必须立刻落盘：只改内存的话，下一次启动读到旧列表又会丢图 */
    if (dirty) persist();
    try { localStorage.removeItem(LEGACY_SEED_KEY); } catch (e) {}
  }

  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(active)); } catch (e) {}
  }
  function waveRemoved() {
    try { return localStorage.getItem(REMOVED_KEY) === '1'; } catch (e) { return false; }
  }
  function markWaveRemoved(removed) {
    try {
      if (removed) localStorage.setItem(REMOVED_KEY, '1');
      else localStorage.removeItem(REMOVED_KEY);
    } catch (e) {}
  }
  function bollRemoved() {
    try { return localStorage.getItem(BOLL_REMOVED_KEY) === '1'; } catch (e) { return false; }
  }
  function markBollRemoved(removed) {
    try {
      if (removed) localStorage.setItem(BOLL_REMOVED_KEY, '1');
      else localStorage.removeItem(BOLL_REMOVED_KEY);
    } catch (e) {}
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
      /* 波段信号灯刚被显示出来时要立刻补一次数据：隐藏期间 tick 不发请求，
         否则用户得等 20 秒才看到图（缓存还有效时 sync 内部直接返回，不会多发请求） */
      var wv = R.$('subWave');
      if (R.WaveChart && wv && !wv.hidden) {
        R.WaveChart.sync(R.state.selectedCode);
        if (R.Charts) R.Charts.invalidateData('wave');
        R.WaveChart.hud(null);
      }
      /* BOLL 与波段图同源：日线数据由 WaveChart 负责拉取，这里只刷新自己的读数与画布 */
      var bl = R.$('subBoll');
      if (R.BollChart && bl && !bl.hidden) {
        R.BollChart.sync();
        if (R.Charts) R.Charts.invalidateData('wave');
      }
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
    active = next;
    persist();
    /* 记下用户对波段信号灯 / BOLL 的真实取舍：移除就永不再自动加回，重新添加就清标记 */
    markWaveRemoved(active.indexOf('wave') < 0);
    markBollRemoved(active.indexOf('boll') < 0);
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
