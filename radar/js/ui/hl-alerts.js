/* ============================================================
   ui/hl-alerts.js · 「高抛低吸」监控胶囊（顶栏第二行，2026-12-08）
   ------------------------------------------------------------
   一枚胶囊 = 最新一条信号（时间 / 名称 / S·B 徽标 / 触发价）+ 未读数；
   点开是当天的完整信号清单（半屏高），可按 全部 / 持仓 / 自选 过滤；
   点清单某一行 = 切到那只票；点面板以外的任何空白 = 收回。
   有新信号时：胶囊底色圆点脉冲两次 + 内容向上换行进场 + 未读角标。

   数据源：R.HlWatch（model/hl-watch.js）—— 自选 + 持仓，全天按分钟检索。
   演示模式（C.USE_MOCK_DATA）下数据由 hl-watch 的演示 feeder 提供。

   约定：DOM 只建一次，之后只改文本；列表按签名重画。
   动画元素已加入 base.css 的 prefers-reduced-motion 白名单 ——
   用户设备开着「减弱动态效果」，不进白名单的动画根本看不见。
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, C = R.Config, E = null;
  var bar, pill, txt, badge, panel, listEl, cntEls = {};
  var scope = 'all';
  var unread = 0, listSig = '';

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function tagHtml(tag) { return tag ? '<i class="hl-tag ' + tag + '">' + (tag === 'hold' ? '持仓' : '自选') + '</i>' : ''; }
  /* 顶栏胶囊里的方向徽标：16px 实色圆 + 挖空字母（红 S 高抛 / 绿 B 低吸），
     与股票卡片名称旁那一对是同一套语言。title / aria 仍写中文。 */
  function sigHtml(kind) {
    var hi = kind === 'high';
    var tip = hi ? '高抛' : '低吸';
    return '<i class="hl-sig ' + (hi ? 'is-sell' : 'is-buy') + '" title="' + tip + '" aria-label="' + tip + '">' +
      (hi ? 'S' : 'B') + '</i>';
  }
  /* 面板行用「图标 + 文字」的组合胶囊：14px 实色圆 + 高抛/低吸两个字 */
  function hltyHtml(kind) {
    var hi = kind === 'high';
    var tip = hi ? '高抛' : '低吸';
    return '<i class="hl-hlty ' + (hi ? 'is-sell' : 'is-buy') + '" title="' + tip + '">' +
      '<span class="hl-hlt-i" aria-hidden="true">' + (hi ? 'S' : 'B') + '</span>' + tip + '</i>';
  }
  /* 高抛低吸只出在股票上（ETF 没有这套信号），价格一律两位小数 */
  function px(v) { return (v > 0 ? v.toFixed(2) : '-'); }

  function paintPill(a, anim) {
    if (!a) {
      txt.innerHTML = '<span class="hl-k">高抛低吸</span><span class="hl-idle">' +
        (R.Time && R.Time.isActive && R.Time.isActive() ? '暂无信号' : '休市中') + '</span>';
      pill.style.setProperty('--c', 'var(--label-3)');
      return;
    }
    pill.style.setProperty('--c', a.kind === 'high' ? 'var(--up)' : 'var(--down)');
    txt.innerHTML = '<span class="hl-t num">' + a.t + '</span><b class="hl-nm">' + esc(a.name) +
      '</b>' + sigHtml(a.kind) + '<span class="hl-v num ' + E.KINDS[a.kind].cls + '">' + px(a.price) + '</span>';
    if (anim) {
      txt.classList.remove('hl-swap'); void txt.offsetWidth; txt.classList.add('hl-swap');
      pill.classList.remove('is-new'); void pill.offsetWidth; pill.classList.add('is-new');
    }
  }

  function filtered() {
    return E.feed().filter(function (a) { return scope === 'all' || a.tag === scope; });
  }

  function paintList() {
    var all = E.feed(), rows = filtered();
    var sig = (all[0] ? all[0].id : '') + '|' + all.length + '|' + scope;
    if (sig === listSig) return;
    listSig = sig;
    listEl.innerHTML = rows.length ? rows.map(function (a) {
      return '<div class="hl-row ' + E.KINDS[a.kind].cls + '" data-code="' + a.code + '">' +
        '<span class="hl-rt num">' + a.t + '</span>' +
        /* 名字单独包一层：面板不宽，长名字要能自己缩成省略号，不能把标签顶出去 */
        '<span class="hl-rn"><span class="hl-rnm">' + esc(a.name) + '</span>' + tagHtml(a.tag) + '</span>' +
        '<span class="hl-rty">' + hltyHtml(a.kind) + '</span>' +
        '<span class="hl-rv num">' + px(a.price) + '</span></div>';
    }).join('') : '<div class="hl-empty">今天还没有信号<br><small>自选 + 持仓组，全天按分钟检索高抛低吸</small></div>';
    ['all', 'hold', 'watch'].forEach(function (s) {
      cntEls[s].textContent = all.filter(function (a) { return s === 'all' || a.tag === s; }).length;
    });
  }

  function isOpen() { return !panel.hidden; }
  function open(v) {
    if (v) {
      var r = pill.getBoundingClientRect();
      panel.style.top = (r.bottom + 6) + 'px';
      panel.hidden = false; unread = 0; badge.hidden = true; listSig = ''; paintList();
      /* 打开即视为已读：摘掉循环吸引动画（高光扫过 / 圆点呼吸 / 角标弹跳） */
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

  function onAlert(a, bulk) {
    paintPill(E.feed()[0] || null, !!a && !bulk);
    /* 补历史那一批（打开页面时一次灌进来的当天信号）不算未读 —— 它们不是「刚刚发生」 */
    if (a && !bulk && !isOpen()) {
      unread++; badge.textContent = unread > 99 ? '99+' : unread; badge.hidden = false;
      /* 未读 > 0：启动循环吸引动画（CSS：.hl-pill.has-unread），打开面板后摘除 */
      pill.classList.add('has-unread');
    }
    if (isOpen()) paintList();
  }

  function build() {
    pill = document.createElement('button');
    pill.className = 'hl-pill';
    pill.id = 'hlPill'; pill.type = 'button';
    pill.setAttribute('aria-expanded', 'false');
    pill.setAttribute('aria-label', '高抛低吸监控');
    pill.innerHTML = '<i class="hl-dot"></i><i class="hl-shine" aria-hidden="true"></i><span class="hl-txt" id="hlTxt"></span><span class="hl-badge num" id="hlBadge" hidden></span>';
    bar.appendChild(pill);
    txt = R.$('hlTxt'); badge = R.$('hlBadge');

    panel = document.createElement('div');
    panel.className = 'hl-panel';
    panel.hidden = true;
    panel.innerHTML = '<div class="hl-head"><b>高抛低吸</b><div class="hl-seg" data-k="scope">' +
      '<button data-v="all" class="on">全部<u></u></button><button data-v="hold">持仓<u></u></button><button data-v="watch">自选<u></u></button></div></div>' +
      '<div class="hl-list scroll-y scroll-hidden"></div>';
    /* 底栏（口径说明 + 清空今日）已按 2026-12-08 用户要求移除：
       清空不再手动做，信号在下个交易日 9:00 由 hl-watch 自动清零。 */
    document.body.appendChild(panel);
    listEl = panel.querySelector('.hl-list');
    var us = panel.querySelectorAll('.hl-seg u');
    cntEls = { all: us[0], hold: us[1], watch: us[2] };
  }

  function init() {
    bar = R.$('hlBar'); E = R.HlWatch;
    if (!bar || !E) return;
    build();
    pill.addEventListener('click', function (e) { e.stopPropagation(); open(!isOpen()); });
    panel.addEventListener('click', function (e) {
      var t = e.target, g = t.closest('[data-k]');
      var b = t.closest('button[data-v]');
      if (b && g) {
        scope = b.getAttribute('data-v');
        Array.prototype.forEach.call(g.querySelectorAll('button'), function (x) { x.classList.toggle('on', x === b); });
        listSig = ''; paintList(); return;
      }
      var row = t.closest('.hl-row');
      if (row) { open(false); gotoStock(row.getAttribute('data-code')); }
    });
    /* 点空白收回：pointerdown 而不是 click，手指按下面板立刻收，不用等抬手 */
    document.addEventListener('pointerdown', function (e) {
      if (isOpen() && !panel.contains(e.target) && !pill.contains(e.target)) open(false);
    }, true);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && isOpen()) open(false); });
    window.addEventListener('resize', function () { if (isOpen()) open(false); });
    E.onAlert(onAlert);
    paintPill(E.feed()[0] || null, false);
  }

  /* 每轮心跳调用：只刷「休市 / 暂无信号」这类状态文案 */
  function render() {
    if (!E || !pill) return;
    if (!E.feed().length) paintPill(null, false);
  }

  R.HlAlerts = { init: init, render: render };
})(window.Radar);
