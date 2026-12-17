/* ============================================================
   model/cost-alerts.js · 「建仓 / 止损」到价提醒（2026-12-17）
   ------------------------------------------------------------
   监测所有已设建仓价 / 止损价的股票：现价进入目标价 ±1% 范围即产生
   一条事件（与分时图横线「接近」同一口径）。进入/离开状态机保证同一
   段接近只报一次，离开后再进入可再次报；跨交易日 9:00 自动清零。

   现价直接读 state.quotesMap[code].price —— 主流程每轮快照更新，
   不需要像 hl-watch 那样逐票拉分时，轻量、无额外网络请求。
   tick() 由 UI 层在每次 render 时调用（心跳驱动）。

   约定：feed 按触发时刻倒序；持久化在 localStorage；演示模式不落盘。
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, C = R.Config;

  var CFG = {
    NEAR: 0.01,          /* 到价判定：|现价 - 目标价| / 目标价 <= 1% */
    MAX_FEED: 120,
    KEY: 'em_radar_cost_alerts_v1'
  };

  /* 建仓 = 红（与卡片建仓价 / 分时红线一致）；止损 = 绿 */
  var KINDS = {
    entry: { n: '建仓', cls: 'val-up' },
    stop:  { n: '止损', cls: 'val-down' }
  };

  var feed = [];
  var status = {};        /* key(code_kind) -> { day, inRange } */
  var listeners = [];
  var clearTimer = 0;
  var demoTimer = 0, demoCursor = 0;

  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function bj(ms) { return new Date(ms + 8 * 3600000 + new Date(ms).getTimezoneOffset() * 60000); }
  function sessionDay(ms) {
    var d = bj(ms || Date.now());
    if (d.getHours() < 9) d = new Date(d.getTime() - 24 * 3600000);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function msToNextNine() {
    var d = bj(Date.now());
    var next = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0, 0).getTime();
    var now = d.getTime();
    if (now >= next) next += 24 * 3600000;
    return next - now;
  }
  function hhmm(ms) {
    var d = bj(ms || Date.now());
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function keyOf(code, kind) { return code + '_' + kind; }
  function nameOf(code) {
    var q = S.quotesMap && S.quotesMap[code];
    if (q && q.name) return q.name;
    var list = S.stocks || [];
    for (var i = 0; i < list.length; i++) if (list[i].code === code) return list[i].name || code;
    return code;
  }
  function near(price, target) {
    return target > 0 && price > 0 && Math.abs(price - target) / target <= CFG.NEAR;
  }

  /* —— 记账持久化 —— */
  function persist() {
    if (C.USE_MOCK_DATA) return;
    try { localStorage.setItem(CFG.KEY, JSON.stringify({ day: sessionDay(), feed: feed, status: status })); } catch (e) {}
  }
  function load() {
    if (C.USE_MOCK_DATA) return;
    try {
      var o = JSON.parse(localStorage.getItem(CFG.KEY) || 'null');
      if (!o || o.day !== sessionDay()) return;    /* 跨交易日 9:00 → 丢弃，等于清零 */
      if (Array.isArray(o.feed)) feed = o.feed.slice(0, CFG.MAX_FEED);
      if (o.status && typeof o.status === 'object') status = o.status;
    } catch (e) {}
  }
  function reset() {
    feed = []; status = {};
    if (!C.USE_MOCK_DATA) { try { localStorage.removeItem(CFG.KEY); } catch (e) {} }
  }
  function notify(a) { listeners.forEach(function (fn) { try { fn(a); } catch (e) {} }); }

  function scheduleClear() {
    clearTimeout(clearTimer);
    clearTimer = setTimeout(function () {
      var had = feed.length > 0;
      reset();
      if (had) { notify(null); if (R.App && R.App.renderSoon) R.App.renderSoon(0); }
      scheduleClear();
    }, msToNextNine() + 1000);
  }

  /* —— 一轮检查：遍历所有设了成本的票，进入/离开状态机去重 ——
     返回本轮新产生的事件数（0 表示没变化，UI 无需重画）。 */
  function tick() {
    var codes = Object.keys(S.costs || {});
    if (!codes.length) return 0;
    var day = sessionDay(), now = Date.now();
    var fresh = [], stateChanged = false;

    for (var ci = 0; ci < codes.length; ci++) {
      var code = codes[ci], cost = S.costs[code];
      if (!cost || (!cost.e && !cost.s)) continue;
      var q = S.quotesMap && S.quotesMap[code];
      var price = q && q.price;
      if (!(price > 0)) continue;               /* 现价未就绪 → 等下一轮 */

      var pairs = [['entry', cost.e], ['stop', cost.s]];
      for (var i = 0; i < pairs.length; i++) {
        var kind = pairs[i][0], target = pairs[i][1];
        if (!(target > 0)) continue;
        var k = keyOf(code, kind);
        var st = status[k];
        if (!st || st.day !== day) st = status[k] = { day: day, inRange: false };
        var inRange = Math.abs(price - target) / target <= CFG.NEAR;
        if (inRange && !st.inRange) {
          st.inRange = true; stateChanged = true;
          fresh.push({
            id: day + '_' + code + '_' + kind + '_' + now,
            ts: now, t: hhmm(now), code: code, name: nameOf(code),
            kind: kind, price: price, target: target
          });
        } else if (!inRange && st.inRange) {
          st.inRange = false; stateChanged = true;   /* 离开：解除，下次再进可重报 */
        }
      }
    }

    if (fresh.length) {
      for (var j = 0; j < fresh.length; j++) feed.push(fresh[j]);
      if (feed.length > CFG.MAX_FEED) feed.length = CFG.MAX_FEED;
      feed.sort(function (a, b) { return b.ts - a.ts; });
    }
    if (fresh.length || stateChanged) persist();
    if (fresh.length) notify(feed[0]);
    return fresh.length;
  }

  /* —— 演示模式：按预设价位造到价事件（仅验收 UI 用） —— */
  var DEMO = [
    { code: '603236', field: 'entry' }, { code: '603893', field: 'stop' },
    { code: '002281', field: 'entry' }, { code: '600519', field: 'stop' }
  ];
  function demoPush() {
    var pick = DEMO[demoCursor % DEMO.length]; demoCursor++;
    var cost = S.costs[pick.code] || (S.costs[pick.code] = { e: 0, s: 0 });
    if (!cost[pick.field === 'entry' ? 'e' : 's']) cost[pick.field === 'entry' ? 'e' : 's'] = 100 + demoCursor;
    var now = Date.now();
    var it = {
      id: 'demo_' + now, ts: now, t: hhmm(now), code: pick.code,
      name: nameOf(pick.code), kind: pick.field,
      price: cost[pick.field === 'entry' ? 'e' : 's'],
      target: cost[pick.field === 'entry' ? 'e' : 's']
    };
    feed.unshift(it);
    if (feed.length > CFG.MAX_FEED) feed.length = CFG.MAX_FEED;
    persist(); notify(it);
  }

  function init() {
    load();
    scheduleClear();
    tick();                       /* 启动即按当前快照判一次 */
    if (C.USE_MOCK_DATA) { clearInterval(demoTimer); demoTimer = setInterval(demoPush, 18000); }
  }

  R.CostAlerts = {
    init: init,
    tick: tick,
    feed: function () { return feed; },
    clear: reset,
    onAlert: function (fn) { listeners.push(fn); },
    kinds: KINDS,
    near: near,
    sessionDay: sessionDay
  };
})(window.Radar);
