/* ============================================================
   model/cost-alerts.js · 「建仓 / 止损」到价提醒（2026-12-17）
   ------------------------------------------------------------
   监测所有已设建仓价 / 止损价的股票：现价进入目标价 ±1% 范围即产生
   一条事件（与分时图横线「接近」同一口径）。进入/离开状态机保证同一
   段接近只报一次：进入是 ±1%，解除要偏离到 ±2% 以外（回差），
   免得价格在 1% 边界来回蹭出一串事件；真走远了再回来才重新报。
   跨交易日 9:00 自动清零。

   现价直接读 state.quotesMap[code].price —— 主流程每轮快照更新，
   不需要像 hl-watch 那样逐票拉分时，轻量、无额外网络请求。
   tick() 由 UI 层在每次 render 时调用（心跳驱动）。

   当日回补（2026-12-17 晚）：实时 tick 只能看到轮询那一刻的现价，页面没开、
   或成本是盘后 / 盘中才设的，早盘到过价的那一段就永远漏掉（002724 早盘
   09:31–11:24 在 9.10 的 ±1% 内，盘后才设 9.10 → 0 条）。现在启动 / 新增
   成本时，对每只设了成本的票拉一次当天分时（App.scanPrice 只写 priceCache，
   不碰图），按同一 ±1% 口径逐分钟重放：每个「进入窗口」的连续段补一条
   事件（时间 / 价格取进入那一分钟，带 hist 标记），与实时事件同段的不重复；
   回补走 notify(null) 静默刷新胶囊与清单，不响不震（不是「刚刚发生」）。

   约定：feed 按触发时刻倒序；持久化在 localStorage；演示模式不落盘。
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, C = R.Config;

  var CFG = {
    NEAR: 0.01,          /* 到价判定：|现价 - 目标价| / 目标价 <= 1% */
    REARM: 0.02,         /* 回差：偏离超过 2% 才解除本段，回到 ±1% 内才再报（防边界抖动连报） */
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
  var bfPending = {};     /* 正在回补的票：期间 tick 跳过它，别先报「现在」再补「早盘」 */
  var bfDay = {};         /* 本次页面会话已回补（或放弃）的 股票→交易日 */
  var bfTry = {};         /* 回补失败重试次数 */
  var BF_MAX_TRY = 2;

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

  function tsOf(day, hm) {
    var t = Date.parse(day + 'T' + hm + ':00+08:00');
    return isNaN(t) ? Date.now() : t;
  }

  /* —— 当日分时回补 —— */
  function scanMinutes(code) {
    var cost = S.costs && S.costs[code];
    var pc = S.priceCache && S.priceCache[code];
    if (!cost || !pc || !pc.list || !pc.list.length) return 0;
    var day = sessionDay();
    if (pc.dataDate && pc.dataDate !== day) return 0;   /* 盘前/休市拿到的是上一交易日分时 */
    var pts = pc.list, added = 0;
    var pairs = [['entry', cost.e], ['stop', cost.s]];
    for (var pi = 0; pi < pairs.length; pi++) {
      var kind = pairs[pi][0], target = pairs[pi][1];
      if (!(target > 0)) continue;
      var k = keyOf(code, kind);
      var existing = [];
      for (var fi = 0; fi < feed.length; fi++) {
        var fa = feed[fi];
        if (fa.code === code && fa.kind === kind && String(fa.id).indexOf(day + '_') === 0) existing.push(fa);
      }
      /* 逐分钟按回差切段：进 ±1% 开一段，偏离超 ±2% 才收段；一段只报进入那一分钟 */
      var seg = null, segs = [], i;
      for (i = 0; i < pts.length; i++) {
        var dev = Math.abs(pts[i].price - target) / target;
        if (seg) {
          if (dev > CFG.REARM) { segs.push(seg); seg = null; }
          else seg.last = pts[i];
        } else if (dev <= CFG.NEAR) {
          seg = { enter: pts[i], last: pts[i] };
        }
      }
      if (seg) segs.push(seg);

      for (var si = 0; si < segs.length; si++) {
        var sg = segs[si], dup = false;
        for (var ei = 0; ei < existing.length; ei++) {
          var et = existing[ei].t || '';
          if (et >= sg.enter.time && et <= sg.last.time) { dup = true; break; }
        }
        if (dup) continue;
        var ets = tsOf(day, sg.enter.time);
        var id = day + '_' + code + '_' + kind + '_bf' + ets;
        for (var xi = 0; xi < feed.length; xi++) if (feed[xi].id === id) { dup = true; break; }
        if (dup) continue;
        feed.push({
          id: id, ts: ets, t: sg.enter.time, code: code, name: nameOf(code),
          kind: kind, price: sg.enter.price, target: target, hist: true
        });
        added++;
      }

      /* 状态对齐到最后一分钟：仍在段内（尚未偏离 2%）就保持已报，实时 tick 不重报 */
      var st = status[k];
      if (!st || st.day !== day) st = status[k] = { day: day, inRange: false };
      st.inRange = !!seg;
    }
    if (added) {
      feed.sort(function (a, b) { return b.ts - a.ts; });
      if (feed.length > CFG.MAX_FEED) feed.length = CFG.MAX_FEED;
    }
    persist();
    if (added) notify(null);            /* 静默：只刷胶囊数字 / 已打开的清单 */
    return added;
  }
  function bfFail(code, day) {
    bfPending[code] = false;
    var n = (bfTry[code] || 0) + 1;
    bfTry[code] = n;
    if (n > BF_MAX_TRY) { bfDay[code] = day; return; }  /* 拉不到就放弃，当天按实时行情走 */
    setTimeout(function () {
      if (bfDay[code] === day) return;
      startBackfill(code, day, 0);
    }, 3500 * n);
  }
  function startBackfill(code, day, delay) {
    if (bfPending[code]) return;
    if (!R.App || !R.App.scanPrice) return;
    bfPending[code] = true;             /* 同步占位：tick 立刻跳过这只票 */
    setTimeout(function () {
      var cost = S.costs && S.costs[code];
      if (!cost || (!cost.e && !cost.s)) { bfPending[code] = false; return; }
      R.App.scanPrice(code).then(function (ok) {
        if (ok) { scanMinutes(code); bfTry[code] = 0; bfDay[code] = day; bfPending[code] = false; }
        else bfFail(code, day);
      })['catch'](function () { bfFail(code, day); });
    }, Math.max(0, delay || 0));
  }
  function requestBackfill() {
    if (C.USE_MOCK_DATA) return;
    var codes = Object.keys(S.costs || {});
    if (!codes.length) return;
    var day = sessionDay();
    for (var i = 0; i < codes.length; i++) {
      var code = codes[i], cost = S.costs[code];
      if (!cost || (!cost.e && !cost.s)) continue;
      if (bfPending[code] || bfDay[code] === day) continue;
      startBackfill(code, day, 500 + i * 900);   /* 错峰请求，别在启动瞬间扎堆 */
    }
  }

  /* —— 一轮检查：遍历所有设了成本的票，进入/离开状态机去重 ——
     返回本轮新产生的事件数（0 表示没变化，UI 无需重画）。 */
  function tick() {
    requestBackfill();                  /* 成本是后来才设的/别的标签页改的，也补 */
    var codes = Object.keys(S.costs || {});
    if (!codes.length) return 0;
    var day = sessionDay(), now = Date.now();
    var fresh = [], stateChanged = false;

    for (var ci = 0; ci < codes.length; ci++) {
      var code = codes[ci], cost = S.costs[code];
      if (!cost || (!cost.e && !cost.s)) continue;
      if (bfPending[code]) continue;    /* 回补没回来之前别急着按现价报 */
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
        var dev = Math.abs(price - target) / target;
        var inRange = dev <= CFG.NEAR;
        if (inRange && !st.inRange) {
          st.inRange = true; stateChanged = true;
          fresh.push({
            id: day + '_' + code + '_' + kind + '_' + now,
            ts: now, t: hhmm(now), code: code, name: nameOf(code),
            kind: kind, price: price, target: target
          });
        } else if (st.inRange && dev > CFG.REARM) {
          st.inRange = false; stateChanged = true;   /* 回差外才算离开：解除后可再报 */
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
    requestBackfill();            /* 先占位：tick 跳过回补中的票，免得重复报 */
    tick();                       /* 快照先到的票按现价判一次 */
    if (C.USE_MOCK_DATA) { clearInterval(demoTimer); demoTimer = setInterval(demoPush, 18000); }
  }

  R.CostAlerts = {
    init: init,
    tick: tick,
    feed: function () { return feed; },
    clear: reset,
    onAlert: function (fn) { listeners.push(fn); },
    backfill: requestBackfill,
    kinds: KINDS,
    near: near,
    sessionDay: sessionDay
  };
})(window.Radar);
