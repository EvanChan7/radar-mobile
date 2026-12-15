/* ============================================================
   model/hl-watch.js · 高抛低吸监控（2026-12-08，从 PC 主线移植到移动端）
   ------------------------------------------------------------
   全天盯着「自选 + 持仓」两组里的每一只票，谁哪一分钟出了
   高抛 / 低吸信号就提示一条 —— 时间、股票名称、事件、价格。

   数据从哪来：不新增任何「重型」请求。
     · R.App.scanPrice(code) 只取分时（trends2），不拉分钟资金流；
     · 算指标走 R.Series.hlOfPrices(code)：从 priceCache 拼 bars，
       跑同一份 TDX 公式（R.Min1Ind.compute），不碰 seriesCache。

   节奏：每 4 秒挑一只票扫（轮转），同一只票最快 60 秒扫一次。

   2026-12-15 P0：信号以 model/hl-latch.js 的锁存为准。
     高抛公式吃当前价，冲高瞬间成立、回落就变 false；只看扫描那一刻必丢信号。
     所以：① 指标走 hlOfPrices（内部已过锁存，算到过就留得住）；
     ② 每次开页面 / 切组，先把锁存里今天已有的记录补进清单；
     ③ 池内哪只票刚创日内新高，立刻插队扫一次，不等 60 秒轮转。

   报过的信号不再报：按「股票 + 交易日 + 分钟槽位」记账（seen）。
   第一次扫到一只票时，把它当天已经成立的信号一次性补进列表（标 hist），
   不发红点、不弹动画 —— 它们不是「刚刚发生」。

   —— 演示模式（C.USE_MOCK_DATA）——
   不发任何请求：预载一份静态信号清单（与验收截图一致），
   并每 25 秒推一条新信号，专门用于验收「新信号胶囊动画 + 未读角标」。
   演示数据不落盘，每次打开都从干净状态开始。
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, C = R.Config;

  var CFG = {
    SCAN_GAP_MS: 60000,     /* 同一只票最快扫一次：服务端分时缓存 TTL 就是 45s 量级 */
    URGENT_GAP_MS: 20000,   /* 插队扫描的最小间隔（刚创新高的票） */
    URGENT_WINDOW_MS: 90000,/* 「刚创新高」的判定窗口 */
    TICK_MS: 4000,          /* 每 4 秒挑一只 */
    MAX_FEED: 240,
    KEY: 'em_radar_hl_watch_v1',
    DEMO_PUSH_MS: 25000     /* 演示模式：每 25 秒推一条新信号（验收动画用） */
  };

  var KINDS = {
    high: { n: '高抛', cls: 'val-up',   tip: '冲高动能拐头' },
    low:  { n: '低吸', cls: 'val-down', tip: '低位承接出现' }
  };

  var feed = [];
  var seen = {};
  var lastScan = {};
  var listeners = [];
  var timer = 0, busy = false, cursor = 0;
  var demoTimer = 0, demoCursor = 0;

  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function bj(ms) { return new Date(ms + 8 * 3600000 + new Date(ms).getTimezoneOffset() * 60000); }
  /* —— 会话日：信号归属的「交易日」。北京时间 9:00 前算上一个自然日 ——
     这样昨天的信号能一直挂到今天早上 9:00（2026-12-08 用户要求：
     「下个交易日 9:00 自动清零」，不能在半夜 0 点就清掉）。 */
  function sessionDay(ms) {
    var d = bj(ms || Date.now());
    if (d.getHours() < 9) d = new Date(d.getTime() - 24 * 3600000);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  /* 距下一个 9:00（北京时间）的毫秒数：页面一直开着也要在点上准时清零 */
  function msToNextNine() {
    var d = bj(Date.now());
    var next = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0, 0).getTime();
    var now = d.getTime();
    if (now >= next) next += 24 * 3600000;
    return next - now;
  }

  /* —— 监控池：自选 + 持仓 ——
     返回 { code: tag }，tag 'hold' | 'watch'（同票两个组都有时按持仓算）。
     持仓组识别走 App.holdGroupIds（hold 标记 + 组名含「持仓」），和行情优先级同一条口径。 */
  function pool() {
    var out = {}, list = S.stocks || [];
    var holdGids = (R.App && R.App.holdGroupIds) ? R.App.holdGroupIds() : [];
    var watchId = C.WATCH_GROUP_ID || 'sys_watch';
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (!s || !/^\d{6}$/.test(s.code)) continue;
      if (s.group === watchId && !out[s.code]) out[s.code] = 'watch';
      if (holdGids.length && holdGids.indexOf(s.group) >= 0) out[s.code] = 'hold';
    }
    return out;
  }

  function nameOf(code) {
    var q = S.quotesMap[code];
    if (q && q.name) return q.name;
    for (var i = 0; i < (S.stocks || []).length; i++) if (S.stocks[i].code === code) return S.stocks[i].name || code;
    return code;
  }

  /* —— 记账 —— */
  function entry(code) {
    var day = sessionDay(), e = seen[code];
    if (!e || e.day !== day) e = seen[code] = { day: day, ready: false, h: {}, l: {} };
    return e;
  }
  function persist() {
    if (C.USE_MOCK_DATA) return;    /* 演示数据不落盘 */
    try { localStorage.setItem(CFG.KEY, JSON.stringify({ day: sessionDay(), feed: feed, seen: seen })); } catch (e) {}
  }
  function load() {
    if (C.USE_MOCK_DATA) return;
    try {
      var o = JSON.parse(localStorage.getItem(CFG.KEY) || 'null');
      /* 存档的会话日和当前会话日不一致（跨了交易日 9:00）→ 丢弃，等于自动清零 */
      if (!o || o.day !== sessionDay()) return;
      if (Array.isArray(o.feed)) feed = o.feed.slice(0, CFG.MAX_FEED);
      if (o.seen && typeof o.seen === 'object') seen = o.seen;
    } catch (e) {}
  }

  function notify(a, bulk) { listeners.forEach(function (fn) { try { fn(a, bulk); } catch (e) {} }); }

  function bySlot(a, b) { return (b.slot || 0) - (a.slot || 0); }

  function push(list, bulk) {
    for (var i = 0; i < list.length; i++) feed.push(list[i]);
    if (feed.length > CFG.MAX_FEED) feed.length = CFG.MAX_FEED;
    feed.sort(bySlot);
    persist();
    notify(feed[0] || null, bulk);
    /* 卡片名称旁的 S / B 徽标读的就是这份 feed：有新信号立刻推一帧渲染，
       不等 6s 心跳 —— 否则徽标会慢一拍才出现 */
    if (R.App && R.App.renderSoon) R.App.renderSoon(0);
  }

  function makeItem(code, kind, pt, slot) {
    var px = kind === 'high'
      ? (pt.hlHighPx > 0 ? pt.hlHighPx : (pt.high || pt.price))
      : (pt.hlLowPx > 0 ? pt.hlLowPx : (pt.low || pt.price));
    return {
      id: sessionDay() + '_' + code + '_' + kind + '_' + slot,
      ts: Date.now(), t: pt.time, slot: slot,
      code: code, name: nameOf(code), kind: kind,
      price: px, tag: pool()[code] || ''
    };
  }

  /* —— 锁存回填 ——
     锁存是「触发事实」的权威记录（含影子捕获到的那一瞬间）。清单只依赖
     「扫描当时算出来的 true」的话，刷新一次、或那一分钟刚好落在两次扫描之间，
     就再也补不回来了。 */
  function recItem(code, kind, rec) {
    return {
      id: sessionDay() + '_' + code + '_' + kind + '_' + rec.slot,
      ts: rec.ts || Date.now(), t: rec.t || '', slot: rec.slot,
      code: code, name: nameOf(code), kind: kind,
      price: rec.px, tag: pool()[code] || '', locked: true, src: rec.src || ''
    };
  }
  function replay(code) {
    if (!R.HlLatch || !R.HlLatch.all) return false;
    var e = R.HlLatch.all(code);
    if (!e) return false;
    var ent = entry(code), list = [];
    [['high', 'h'], ['low', 'l']].forEach(function (pair) {
      var kind = pair[0], bag = e[pair[1]] || {};
      for (var slot in bag) {
        var rec = bag[slot];
        if (!rec || !(rec.px > 0)) continue;
        if (ent[pair[1]][slot]) continue;                 /* 已经报过 */
        var it = recItem(code, kind, { slot: +slot, t: rec.t, px: rec.px, ts: rec.ts, src: rec.src });
        if (feed.some(function (f) { return f.id === it.id; })) { ent[pair[1]][slot] = 1; continue; }
        ent[pair[1]][slot] = 1;
        list.push(it);
      }
    });
    if (!list.length) { persist(); return false; }
    push(list, true);                                     /* bulk：不弹红点，它们不是「刚刚」 */
    return true;
  }

  /* —— 扫一只票：算信号 → 和已报过的槽位比对 —— */
  function check(code) {
    if (!R.Series || !R.Series.hlOfPrices) return;
    var hs = R.Series.hlOfPrices(code);
    if (!hs || !hs.hl) return;
    /* 序列必须是「今天这一场」的：盘前 / 休市日拿到的是上一交易日的分时，
       拿它算出来的信号如果被记成今天的，清单里会出现一批根本没发生过的条目。 */
    if (hs.date && hs.date !== sessionDay()) return;
    var hl = hs.hl, pts = hs.pts, e = entry(code), fresh = [], i, slot;

    for (i = 0; i < pts.length; i++) {
      slot = pts[i].slotIdx;
      if (typeof slot !== 'number') continue;
      if (hl.highTrigger && hl.highTrigger[i] && !e.h[slot]) fresh.push({ kind: 'high', i: i, slot: slot });
      if (hl.lowTrigger && hl.lowTrigger[i] && !e.l[slot]) fresh.push({ kind: 'low', i: i, slot: slot });
    }
    /* 记「报过」放在发之前：万一 push 里抛了，也不会下一轮再报一遍 */
    fresh.forEach(function (x) { if (x.kind === 'high') e.h[x.slot] = 1; else e.l[x.slot] = 1; });
    var first = !e.ready;
    e.ready = true;
    if (!fresh.length) { persist(); return; }

    var list = fresh.map(function (x) { return makeItem(code, x.kind, pts[x.i], x.slot); });
    push(list, first);          /* first = 这一批是「补历史」，UI 不发红点 */
  }

  /* —— 轮转扫描 —— */
  function tickScan() {
    if (busy || document.hidden) return;
    if (!(R.Time && R.Time.isActive && R.Time.isActive())) return;
    var p = pool(), codes = Object.keys(p);
    if (!codes.length) return;
    var now = Date.now(), code = '';
    for (var k = 0; k < codes.length; k++) {
      var c = codes[(cursor + k) % codes.length];
      if (now - (lastScan[c] || 0) >= CFG.SCAN_GAP_MS) { code = c; break; }
    }
    /* 插队：刚创日内新高的票优先 —— 冲高只有几秒到几十秒，等轮转回来早就回落了。
       仍然保留 20 秒的最小间隔，避免一只票反复冲高时被连续猛扫。 */
    if (!code && R.HlLatch && R.HlLatch.isNewHigh) {
      for (var u = 0; u < codes.length; u++) {
        var cu = codes[(cursor + u) % codes.length];
        if (R.HlLatch.isNewHigh(cu, CFG.URGENT_WINDOW_MS) && now - (lastScan[cu] || 0) >= CFG.URGENT_GAP_MS) { code = cu; break; }
      }
    }
    if (!code) return;
    cursor = (cursor + 1) % codes.length;
    lastScan[code] = now;
    busy = true;
    R.App.scanPrice(code).then(function (ok) {
      busy = false;
      if (ok) check(code);
      replay(code);
    })['catch'](function () { busy = false; });
  }

  /* —— 收盘后的一次性补扫 ——（只在非交易时段跑一次，不发红点） */
  var backfilled = false;
  function backfill(tries) {
    if (backfilled) return;
    var codes = Object.keys(pool());
    if (!codes.length) {
      if ((tries || 0) < 4) setTimeout(function () { backfill((tries || 0) + 1); }, 2000);
      return;
    }
    backfilled = true;
    codes.forEach(function (c, i) {
      setTimeout(function () {
        R.App.scanPrice(c).then(function (ok) {
          if (ok) check(c);
          replay(c);                 /* 拉不到分时也要把锁存补进清单 */
        })['catch'](function () { replay(c); });
      }, 600 + i * 1200);
    });
  }

  /* ============ 演示模式（验收 UI 用）============ */
  var DEMO_SIGS = [
    { code: '603369', kind: 'low',  t: '14:34', slot: 195, price: 35.10 },
    { code: '600667', kind: 'high', t: '13:04', slot: 155, price: 12.43 },
    { code: '603369', kind: 'low',  t: '13:01', slot: 152, price: 34.82 },
    { code: '601318', kind: 'low',  t: '10:42', slot: 79,  price: 55.32 },
    { code: '300378', kind: 'high', t: '11:30', slot: 121, price: 33.72 },
    { code: '603236', kind: 'high', t: '11:30', slot: 121, price: 90.90 },
    { code: '603236', kind: 'high', t: '13:00', slot: 151, price: 90.90 },
    { code: '300378', kind: 'high', t: '11:29', slot: 120, price: 33.71 },
    { code: '603236', kind: 'high', t: '11:27', slot: 118, price: 90.10 },
    { code: '603236', kind: 'high', t: '11:26', slot: 117, price: 90.30 },
    { code: '603236', kind: 'high', t: '11:25', slot: 116, price: 90.20 },
    { code: '300378', kind: 'high', t: '11:20', slot: 111, price: 33.20 }
  ];
  /* 循环推送用的「新信号」剧本：轮到哪条演哪条，保证 S / B、持仓 / 自选都轮得到 */
  var DEMO_NEXT = [
    { code: '603893', kind: 'low',  price: 236.40 },
    { code: '601318', kind: 'high', price: 56.12 },
    { code: '603236', kind: 'low',  price: 88.35 },
    { code: '300378', kind: 'low',  price: 32.86 },
    { code: '600667', kind: 'low',  price: 12.18 },
    { code: '603369', kind: 'high', price: 35.66 }
  ];

  function demoNowHM() {
    var d = bj(Date.now());
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function demoPush(sig) {
    var p = pool(), pt = { time: demoNowHM(), price: sig.price, high: sig.price, low: sig.price };
    var item = makeItem(sig.code, sig.kind, pt, 241 + (demoCursor % 5));
    /* 演示槽位比真实槽位大，保证新信号永远排在清单第一行 */
    item.slot = 300 + demoCursor;
    item.id = 'demo_' + demoCursor + '_' + sig.code + '_' + sig.kind;
    demoCursor += 1;
    if (!item.tag) item.tag = p[sig.code] || (demoCursor % 2 ? 'hold' : 'watch');
    push([item], false);
  }
  function demoStart() {
    var p = pool();
    var hist = DEMO_SIGS.filter(function (s) { return p[s.code]; }).map(function (s, i) {
      return {
        id: 'demo_h' + i + '_' + s.code + '_' + s.kind,
        ts: Date.now() - (DEMO_SIGS.length - i) * 600000,
        t: s.t, slot: s.slot, code: s.code, name: nameOf(s.code),
        kind: s.kind, price: s.price, tag: p[s.code] || ''
      };
    });
    feed = hist;
    notify(feed[0] || null, true);
    if (R.App && R.App.renderSoon) R.App.renderSoon(0);   /* 卡片 BS 徽标立刻跟上 */
    /* 定时推新信号：验收「胶囊动画 + 未读角标 + 清单冒泡」 */
    demoTimer = setInterval(function () {
      if (document.hidden) return;
      var sig = DEMO_NEXT[demoCursor % DEMO_NEXT.length];
      demoPush(sig);
    }, CFG.DEMO_PUSH_MS);
  }

  function start() {
    if (timer) return;
    timer = setInterval(tickScan, CFG.TICK_MS);
    setTimeout(tickScan, 1200);
  }
  function stop() { if (timer) { clearInterval(timer); timer = 0; } }

  /* —— 交易日 9:00 自动清零（页面开着的场景）——
     跨日打开页面由 load() 的会话日比对兜底；页面一直开着的，由这个定时器负责。 */
  function scheduleClear() {
    setTimeout(function () {
      feed = []; seen = {};
      persist(); notify(null, true);
      if (R.App && R.App.renderSoon) R.App.renderSoon(0);
      scheduleClear();
    }, msToNextNine());
  }

  function init() {
    load();
    if (C.USE_MOCK_DATA) {
      /* 演示模式：不发请求，等观察池 seed 完再灌静态信号 */
      setTimeout(function () { demoStart(); }, 900);
      return;
    }
    /* 先把锁存里今天已有的记录补进清单：刷新页面、换分组、甚至那一瞬间没扫到，
       只要锁存里有，清单里就该有。 */
    try { Object.keys(pool()).forEach(replay); } catch (e) {}
    start();
    scheduleClear();
    if (!(R.Time && R.Time.isActive && R.Time.isActive())) backfill();
    document.addEventListener('visibilitychange', function () { if (document.hidden) stop(); else start(); });
  }

  function latestOf(code) {
    for (var i = 0; i < feed.length; i++) if (feed[i].code === code) return feed[i];
    return null;
  }

  R.HlWatch = {
    CFG: CFG, KINDS: KINDS,
    init: init,
    feed: function () { return feed; },
    latest: latestOf,
    clear: function () {
      feed = [];
      /* 清空只清列表，不清 seen —— 清完再扫一遍还是同一批槽位，不该重新报一次 */
      persist(); notify(null, true);
    },
    onAlert: function (fn) { listeners.push(fn); },
    scanNow: function () { if (C.USE_MOCK_DATA) demoPush(DEMO_NEXT[demoCursor % DEMO_NEXT.length]); else tickScan(); },
    replayAll: function () { Object.keys(pool()).forEach(replay); },
    _reset: function () {
      feed = []; seen = {}; lastScan = {}; stop();
      if (demoTimer) { clearInterval(demoTimer); demoTimer = 0; }
    }
  };
})(window.Radar);
