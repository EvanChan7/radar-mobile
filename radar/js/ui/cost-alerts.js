/* ============================================================
   ui/cost-alerts.js · 「建仓 / 止损」到价提醒胶囊（2026-12-17）
   ------------------------------------------------------------
   顶栏第二行、高抛低吸胶囊右侧：胶囊常驻（与高抛低吸同款），无事件时
   圆点与徽标转灰、数字 0；有到价事件转红并显示条数。
   点开是当天事件清单（半屏高），按 全部 / 建仓 / 止损 过滤；
   点某一行 = 切到那只票；点面板外空白 = 收回。

   数据源：R.CostAlerts（model/cost-alerts.js）—— 现价进入建仓/止损价
   ±1% 时产生事件，与高抛低吸胶囊共用一套视觉语言与交互手感。

   约定：DOM 只建一次，之后只改文本；新信号走未读角标 + 循环扫光；
   动画元素已进 base.css 的 prefers-reduced-motion 白名单。
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state;
  var bar, pill, txt, panel, listEl, cntEls = {};
  var scope = 'all';
  var listSig = '', pillSig = '', E = null;

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function px(v) { return v > 0 ? v.toFixed(2) : '-'; }

  /* 面板行的标签胶囊 */
  function rowKindHtml(kind) {
    var isE = kind === 'entry';
    var n = isE ? '建仓' : '止损';
    return '<i class="ca-rty ' + (isE ? 'is-entry' : 'is-stop') + '">' +
      '<span class="ca-rty-d" aria-hidden="true"></span>' + n + '</i>';
  }
  function tagHtml(code) {
    var holdGids = (R.App && R.App.holdGroupIds) ? R.App.holdGroupIds() : [];
    var tag = '';
    var list = S.stocks || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].code !== code) continue;
      if (holdGids.length && holdGids.indexOf(list[i].group) >= 0) { tag = 'hold'; break; }
      if (list[i].group === (R.Config.WATCH_GROUP_ID || 'sys_watch')) tag = tag || 'watch';
    }
    if (!tag) return '';
    return '<i class="hl-tag ' + tag + '">' + (tag === 'hold' ? '持仓' : '自选') + '</i>';
  }

  /* —— 胶囊内容：固定「建/止」标签 + 事件数徽标（与 B/S 同款实色圆挖字）——
     胶囊常驻（同高抛低吸）：无事件时圆点与徽标转灰、数字 0；有事件转红显示条数。
     pillSig 幂等：没变化就不重写 innerHTML，免得每轮心跳把进行中的动画掐断。 */
  function paintPill(a, anim) {
    var n = E.feed().length, idle = !n;
    var sig = idle ? 'idle' : ('n' + n);
    pill.hidden = false;
    pill.style.setProperty('--c', idle ? 'var(--label-3)' : 'var(--up)');
    pill.classList.toggle('is-idle', idle);
    if (sig !== pillSig) {
      pillSig = sig;
      txt.innerHTML = '<span class="ca-k">建/止</span>' +
        '<i class="hl-sig is-sell ca-num' + (idle ? ' is-idle' : '') + '" aria-label="到价事件 ' + n + ' 条">' +
        (n > 99 ? '99+' : n) + '</i>';
    }
    if (idle) { pill.classList.remove('has-unread'); return; }
    if (anim) {
      txt.classList.remove('ca-swap'); void txt.offsetWidth; txt.classList.add('ca-swap');
      pill.classList.remove('is-new'); void pill.offsetWidth; pill.classList.add('is-new');
    }
  }

  function filtered() {
    return E.feed().filter(function (a) { return scope === 'all' || a.kind === scope; });
  }

  function paintList() {
    var all = E.feed(), rows = filtered();
    var sig = (all[0] ? all[0].id : '') + '|' + all.length + '|' + scope;
    if (sig === listSig) return;
    listSig = sig;
    listEl.innerHTML = rows.length ? rows.map(function (a) {
      return '<div class="ca-row" data-code="' + a.code + '">' +
        '<span class="ca-rt num">' + a.t + '</span>' +
        '<span class="ca-rn"><span class="ca-rnm">' + esc(a.name) + '</span>' + tagHtml(a.code) + '</span>' +
        '<span class="ca-rty-w">' + rowKindHtml(a.kind) + '</span>' +
        '<span class="ca-rv num">' + px(a.price) + '<small>目标 ' + px(a.target) + '</small></span>' +
        '</div>';
    }).join('') : '<div class="ca-empty">今天还没有到价事件<br><small>建仓 / 止损价 ±1% 内触发</small></div>';
    cntEls.all.textContent = all.length;
    cntEls.entry.textContent = all.filter(function (a) { return a.kind === 'entry'; }).length;
    cntEls.stop.textContent = all.filter(function (a) { return a.kind === 'stop'; }).length;
  }

  /* 提示音开关：关闭时齿轮图标加删除线，试听按钮置灰 */
  function paintSoundBtn() {
    if (!panel || !R.AlertFeedback) return;
    var on = R.AlertFeedback.isEnabled();
    var b = panel.querySelector('[data-act="sound"]');
    var t = panel.querySelector('[data-act="test"]');
    if (b) { b.classList.toggle('is-off', !on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.title = on ? '提示音已开，点击关闭' : '提示音已关，点击开启'; }
    if (t) t.classList.toggle('is-disabled', !on);
  }

  function isOpen() { return !panel.hidden; }
  function open(v) {
    if (v) {
      var r = pill.getBoundingClientRect();
      panel.style.top = (r.bottom + 6) + 'px';
      panel.hidden = false; listSig = ''; paintList();
      pill.classList.remove('has-unread');
    } else panel.hidden = true;
    pill.setAttribute('aria-expanded', v ? 'true' : 'false');
  }

  function gotoStock(code) {
    var stk = null;
    for (var i = 0; i < S.stocks.length; i++) {
      if (S.stocks[i].code !== code) continue;
      if (!stk || S.stocks[i].group === S.activeGroupId) stk = S.stocks[i];
    }
    if (!stk) return;
    if (stk.group && stk.group !== S.activeGroupId && R.App && R.App.switchGroup) R.App.switchGroup(stk.group);
    if (R.Overview && R.Overview.switchTab) R.Overview.switchTab('list');
    if (R.App && R.App.switchStock) R.App.switchStock(code);
  }

  function onAlert(a) {
    paintPill(E.feed()[0] || null, !!a);
    /* 新事件：启动循环吸引动画（徽标数字始终=事件总数，由 paintPill 写） */
    if (a && !isOpen()) pill.classList.add('has-unread');
    if (isOpen()) paintList();
  }

  function build() {
    pill = document.createElement('button');
    pill.className = 'ca-pill';
    pill.id = 'caPill'; pill.type = 'button';
    pill.setAttribute('aria-expanded', 'false');
    pill.setAttribute('aria-label', '建仓止损到价提醒');
    pill.innerHTML = '<i class="ca-dot"></i><i class="ca-shine" aria-hidden="true"></i>' +
      '<span class="ca-txt" id="caTxt"></span>';
    bar.appendChild(pill);
    txt = R.$('caTxt');

    panel = document.createElement('div');
    panel.className = 'ca-panel';
    panel.hidden = true;
    panel.innerHTML = '<div class="ca-head"><b>建仓 / 止损到价</b><div class="ca-tools">' +
      '<button type="button" class="ca-tool" data-act="sound" title="提示音开关" aria-label="提示音开关">' +
        '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path class="ca-snd-w" d="M15.5 8.5a5 5 0 0 1 0 7"/><path class="ca-snd-w" d="M18.5 5.5a9 9 0 0 1 0 13"/><path class="ca-snd-x" d="m16 9 5 6m0-6-5 6"/></svg>' +
      '</button>' +
      '<button type="button" class="ca-tool" data-act="test" title="试听提示音" aria-label="试听提示音">' +
        '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5-11-6.5z"/></svg>' +
      '</button>' +
      '</div><div class="ca-seg" data-k="scope">' +
      '<button data-v="all" class="on">全部<u></u></button><button data-v="entry">建仓<u></u></button><button data-v="stop">止损<u></u></button>' +
      '</div></div><div class="ca-list scroll-y scroll-hidden"></div>';
    document.body.appendChild(panel);
    listEl = panel.querySelector('.ca-list');
    paintSoundBtn();
    var us = panel.querySelectorAll('.ca-seg u');
    cntEls = { all: us[0], entry: us[1], stop: us[2] };
  }

  function init() {
    bar = R.$('hlBar'); E = R.CostAlerts;
    if (!bar || !E) return;
    build();
    pill.addEventListener('click', function (e) { e.stopPropagation(); open(!isOpen()); });
    panel.addEventListener('click', function (e) {
      var t = e.target;
      var tool = t.closest('button[data-act]');
      if (tool && R.AlertFeedback) {
        e.stopPropagation();
        var act = tool.getAttribute('data-act');
        if (act === 'sound') { R.AlertFeedback.toggle(); paintSoundBtn(); }
        else if (act === 'test' && R.AlertFeedback.isEnabled()) R.AlertFeedback.preview('entry');
        return;
      }
      var g = t.closest('[data-k]');
      var b = t.closest('button[data-v]');
      if (b && g) {
        scope = b.getAttribute('data-v');
        Array.prototype.forEach.call(g.querySelectorAll('button'), function (x) { x.classList.toggle('on', x === b); });
        listSig = ''; paintList(); return;
      }
      var row = t.closest('.ca-row');
      if (row) { open(false); gotoStock(row.getAttribute('data-code')); }
    });
    document.addEventListener('pointerdown', function (e) {
      if (isOpen() && !panel.contains(e.target) && !pill.contains(e.target)) open(false);
    }, true);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && isOpen()) open(false); });
    window.addEventListener('resize', function () { if (isOpen()) open(false); });
    E.onAlert(onAlert);
    paintPill(E.feed()[0] || null, false);
  }

  /* 每轮心跳：先扫描（产生事件会走 onAlert），无事件时同步回灰态 0（胶囊常驻） */
  function render() {
    if (!E || !pill) return;
    E.tick();
    paintPill(E.feed()[0] || null, false);
  }

  R.CostAlertsUI = { init: init, render: render };
})(window.Radar);
