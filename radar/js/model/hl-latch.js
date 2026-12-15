/* ============================================================
   model/hl-latch.js · 高抛 / 低吸信号锁存器（移动端移植 2026-12-15，P0）
   ------------------------------------------------------------
   为什么要有这个东西（用户 2026-12-14 的原话）：
     「高抛信号只要出现过就要锁定，只要出现的一刹那就立马锁定。」
     当天中百集团 09:50 那一分钟冲到 6.14，高抛成立了，但股价冲得太快、
     瞬间回落，信号下一轮重算就变 false，人还没来得及卖，信号先没了。
     移动端同口径移植：只要出现那一刻成立，按 股票 + 交易日 + 槽位 永久锁存，
     之后价格怎么回落、序列怎么重建都不撤销。

   为什么公式本身一定会「自我取消」：
     01 高抛哨兵是逐根重算的 TDX 公式，判定里有四条直接吃**当前价**：
       · bias = (C - vwap) / vwap > 3%（cross1）
       · C > vwap * 1.03（aboveAvg3）
       · C[i] !== C[i-1]（sig0）
       · bias[i] >= 当日最大 bias（创新高才成立）
     冲到 6.14 那一刻四条同时成立；价格一回落到 6.08，四条同时变假，
     下一轮 compute() 就把它算成 false。
     更狠的是：分钟收盘后序列若从行情源重建，那一根的 high 会退回**收盘价**
     （腾讯分时只给每分钟收盘价，6.14 是 tick 极值），连「冲过高点」的证据都没了。

   所以这里锁的不是「状态」而是「事件」：
     · 只增不减：任何一轮算出的 true 都记成一条不可撤销的记录；
     · 记录里存**触发那一刻**的价格与时间（6.14 / 09:50），之后再怎么重算都不改；
     · 与公式解耦：锁存只往回补 true，绝不把公式的 false 改写成「新高」之类的假象，
       也不改 K 线的 OHLC —— 它只回答一件事：这一分钟响过没有。
     · 两条计算路径共用这一份：buildHL（正在看的那只）与 hlOfPrices（后台全池监控）。
       以前后者「不碰锁存」，所以没被选中的票，信号等于没记。

   还有两件事顺手做掉，都是在「减少漏记」：
     1. tick 极值累积（tick）：每轮快照把池内每只票的当前价按分钟记下最高/最低。
        盘中价格在两根快照之间冲高又回落是常态，只按「扫描那一刻的现价」判定，
        大量信号会在两次扫描之间被漏掉。
     2. 影子捕获（shadow）：用本分钟已见的 tick 最高价当收盘价，把公式再跑一遍，
        命中的只**记入锁存**、不参与画图。图上画的仍然是诚实的现价口径，
        但「这一分钟确实摸到过 6.14 并且成立过高抛」这件事不会丢。

   存储：localStorage 单键，只留当天；旧键 em_radar_hl_latch_v1 首次加载时迁移。
   ============================================================ */
(function (R) {
  'use strict';

  var KEY = 'radar:hl:latch:v2';
  var OLD_KEY = 'em_radar_hl_latch_v1';     /* series-builder 旧版内部锁存 */
  var MAX_CODES = 240;                      /* 一天最多留这么多只票的记录 */

  var db = null;                            /* { day, ts, codes: { code: { date, h:{}, l:{} } } } */
  var dirty = false;
  var TICK = {};                            /* code → { day, slot, hi, lo, dayHi, dayLo } */

  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function bj(ms) {
    if (!ms && R.Time && typeof R.Time.beijingNow === 'function') {
      return new Date(R.Time.beijingNow().getTime());
    }
    var d = new Date(ms || Date.now());
    return new Date(d.getTime() + 8 * 3600000 + d.getTimezoneOffset() * 60000);
  }
  function ymdOf(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  /* 会话日：与 model/hl-watch.js 的 sessionDay 完全一致 ——
     北京时间 9:00 前算上一自然日，跨日 9:00 自动清零，保证锁存与清单同一天边界。 */
  function day() {
    var d = bj();
    if (d.getHours() < 9) d = new Date(d.getTime() - 24 * 3600000);
    return ymdOf(d);
  }

  function emptyDb() { return { day: day(), ts: 0, codes: {} }; }

  function normCodeEntry(e) {
    if (!e || typeof e !== 'object') e = {};
    if (!e.h || typeof e.h !== 'object') e.h = {};
    if (!e.l || typeof e.l !== 'object') e.l = {};
    return e;
  }

  /* 从旧结构 {code:{date,h,l}} 迁移到 {day,codes:{code:{...}}} —— 旧结构里没有 ts，
     用 0 占位；只有 date 等于今天的才搬，跨日的一律不要（不许把昨天的信号带进来）。 */
  function migrate(old, out) {
    var d = day();
    for (var code in old) {
      if (!Object.prototype.hasOwnProperty.call(old, code)) continue;
      var e = old[code];
      if (!e || typeof e !== 'object' || e.date !== d) continue;
      var ne = normCodeEntry({ date: e.date, h: {}, l: {} });
      ['h', 'l'].forEach(function (k) {
        for (var slot in e[k]) {
          var r = e[k][slot];
          if (!r || typeof r !== 'object') continue;
          ne[k][slot] = { t: r.t || '', px: +r.px || 0, v: +r.v || 0, ts: +r.ts || 0, src: r.src || 'old' };
        }
      });
      out.codes[code] = ne;
    }
    return out;
  }

  function load() {
    if (db) return db;
    db = emptyDb();
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        var o = JSON.parse(raw);
        if (o && typeof o === 'object' && o.day === db.day && o.codes && typeof o.codes === 'object') {
          db.ts = +o.ts || 0;
          for (var code in o.codes) {
            if (!Object.prototype.hasOwnProperty.call(o.codes, code)) continue;
            db.codes[code] = normCodeEntry(o.codes[code]);
            db.codes[code].date = db.day;
          }
        }
      } else {
        var oldRaw = localStorage.getItem(OLD_KEY);
        if (oldRaw) {
          var old = JSON.parse(oldRaw);
          if (old && typeof old === 'object') {
            migrate(old, db);
            dirty = true;
            save();
            try { localStorage.removeItem(OLD_KEY); } catch (e2) {}
          }
        }
      }
    } catch (e) { /* 隐私模式 / file:// 禁存储：退化为纯内存锁存，逻辑照常 */ }
    return db;
  }

  function pruneCodes(d) {
    var keys = Object.keys(d.codes);
    if (keys.length <= MAX_CODES) return;
    /* 超量时按「最后写入时间」淘汰最旧的票，保留今天的活跃标的 */
    keys.sort(function (a, b) { return (lastTs(d.codes[a]) - lastTs(d.codes[b])); });
    while (keys.length > MAX_CODES) delete d.codes[keys.shift()];
  }
  function lastTs(e) {
    var mx = 0;
    ['h', 'l'].forEach(function (k) {
      for (var s in e[k]) if (e[k][s] && e[k][s].ts > mx) mx = e[k][s].ts;
    });
    return mx;
  }

  function save() {
    if (!dirty || !db) return;
    dirty = false;
    db.ts = Date.now();
    pruneCodes(db);
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {}
  }

  function entry(code, create) {
    var d = load();
    if (d.day !== day()) {          /* 跨日：整份重来，绝不把昨天的信号带进今天 */
      db = emptyDb();
      dirty = true;
      d = db;
    }
    if (!code) return null;
    var e = d.codes[code];
    if (!e) {
      if (!create) return null;
      e = d.codes[code] = normCodeEntry({ date: d.day });
      dirty = true;
    }
    if (e.date !== d.day) { e.date = d.day; e.h = {}; e.l = {}; dirty = true; }
    return normCodeEntry(e);
  }

  /* —— 写入（只增不减）——
     同一槽位只在「第一次成立」时写；已有的记录不覆盖 —— 那才是「触发那一刻」的证据。
     唯一的例外：旧记录价格是 0 / 空（早期版本或脏数据），后来拿到了真实价，补上。 */
  function capture(code, hl, pts, opt) {
    if (!code || !hl || !pts || !pts.length) return 0;
    opt = opt || {};
    var pxAt = typeof opt.pxAt === 'function' ? opt.pxAt : null;
    var src = opt.src || 'bar';
    var e = entry(code, true), added = 0, i, slot, rec, px;
    var off = opt.offset || 0;
    for (i = 0; i < pts.length; i++) {
      slot = pts[i].slotIdx;
      if (typeof slot !== 'number') continue;
      var k = off + i;
      if (hl.highTrigger && hl.highTrigger[k]) {
        rec = e.h[slot];
        px = pxAt ? pxAt(i) : ((pts[i].high > 0) ? pts[i].high : pts[i].price);
        if (!rec) {
          if (px > 0) {
            e.h[slot] = { t: pts[i].time || '', px: px, v: (hl.highVal && hl.highVal[k]) || 0,
                          ts: Date.now(), src: src, slot: slot };
            added++; dirty = true;
          }
        } else if (!(rec.px > 0) && px > 0) {
          rec.px = px; dirty = true;
        }
      }
      if (hl.lowTrigger && hl.lowTrigger[k]) {
        rec = e.l[slot];
        px = pxAt ? pxAt(i) : ((pts[i].low > 0) ? pts[i].low : pts[i].price);
        if (!rec) {
          if (px > 0) {
            e.l[slot] = { t: pts[i].time || '', px: px, v: (hl.lowVal && hl.lowVal[k]) || 0,
                          ts: Date.now(), src: src, slot: slot };
            added++; dirty = true;
          }
        } else if (!(rec.px > 0) && px > 0) {
          rec.px = px; dirty = true;
        }
      }
    }
    if (added || dirty) save();
    return added;
  }

  /* —— 并回 ——
     注意两件事：
       1) 只把 true 补回来，不新增公式本来没有的其他真假；
       2) highVal / lowVal 用记录里触发那一刻的值，取不到就保留公式算的，绝不写 0
          （副图柱高是有量纲的，写 0 等于把柱子抹掉）。 */
  function apply(code, hl, pts, opt) {
    if (!code || !hl || !pts || !pts.length) return null;
    var e = entry(code, false);
    if (!e) return null;
    var i, slot, rec;
    var off = (opt && opt.offset) || 0;
    for (i = 0; i < pts.length; i++) {
      slot = pts[i].slotIdx;
      if (typeof slot !== 'number') continue;
      var k = off + i;
      rec = e.h[slot];
      if (rec) {
        hl.highTrigger[k] = true;
        if (hl.highActive) hl.highActive[k] = true;
        if (hl.highVal && !(hl.highVal[k] > 0) && rec.v > 0) hl.highVal[k] = rec.v;
        if (pts[i]) pts[i].hlHighPx = rec.px;      /* 画图 / 统计行取这个，别取 pts.high */
      }
      rec = e.l[slot];
      if (rec) {
        hl.lowTrigger[k] = true;
        if (hl.lowActive) hl.lowActive[k] = true;
        if (hl.lowVal && !(hl.lowVal[k] > 0) && rec.v > 0) hl.lowVal[k] = rec.v;
        if (pts[i]) pts[i].hlLowPx = rec.px;
      }
    }
    hl.latch = e;
    return e;
  }

  /* 一步到位：先记本轮，再并回历史 */
  function merge(code, hl, pts, opt) {
    var added = capture(code, hl, pts, opt);
    apply(code, hl, pts, opt);
    return added;
  }

  /* —— tick 极值累积 ——
     每轮快照喂一次现价（池内每票一次，成本就是一次比较），按分钟记 hi/lo。
     同时维护当日高低水（dayHi）给 hl-watch 做「冲高插队」用。 */
  function tick(code, price, slot) {
    if (!code || !(price > 0)) return null;
    var d = day(), t = TICK[code];
    if (!t || t.day !== d) t = TICK[code] = { day: d, slot: -1, hi: 0, lo: 0, dayHi: 0, dayLo: 0, hiTs: 0 };
    if (typeof slot !== 'number') {
      slot = (R.Time && R.Time.slotIdx && R.Time.currentHHMM) ? R.Time.slotIdx(R.Time.currentHHMM()) : -1;
    }
    if (slot !== t.slot) { t.slot = slot; t.hi = price; t.lo = price; }
    else {
      if (price > t.hi) t.hi = price;
      if (price < t.lo) t.lo = price;
    }
    var newHigh = !(t.dayHi > 0) || price > t.dayHi + 1e-9;
    if (price > t.dayHi) { t.dayHi = price; t.hiTs = Date.now(); }
    if (!(t.dayLo > 0) || price < t.dayLo) t.dayLo = price;
    return { slot: slot, hi: t.hi, lo: t.lo, dayHi: t.dayHi, newHigh: newHigh };
  }
  function tickHigh(code, slot) {
    var t = TICK[code];
    if (!t || t.day !== day()) return 0;
    if (typeof slot === 'number' && t.slot !== slot) return 0;
    return t.hi || 0;
  }
  /* 这只票「最近 withinMs 内刚创出日内新高」—— hl-watch 用它决定插队扫描。
     冲高就是几秒到几十秒的事，等 60 秒的轮转回来，价格早回去了。 */
  function isNewHigh(code, withinMs) {
    var t = TICK[code];
    if (!t || t.day !== day() || !(t.dayHi > 0) || !t.hiTs) return false;
    return (Date.now() - t.hiTs) <= (withinMs || 60000);
  }
  function tickOf(code) { var t = TICK[code]; return (t && t.day === day()) ? t : null; }

  /* —— 读取 —— */
  function all(code) { return code ? entry(code, false) : load(); }
  function record(code, kind, slot) {
    var e = entry(code, false);
    if (!e) return null;
    var b = kind === 'high' ? e.h : e.l;
    var r = b[slot];
    return (r && r.px > 0) ? r : null;
  }
  function latest(code, kind) {
    var e = entry(code, false);
    if (!e) return null;
    var b = kind === 'high' ? e.h : e.l, best = null;
    for (var slot in b) {
      var r = b[slot];
      if (!r || !(r.px > 0)) continue;
      if (!best || (+slot > +best.slot)) { best = { slot: +slot, t: r.t, px: r.px, v: r.v, ts: r.ts, src: r.src }; }
    }
    return best;
  }
  function slots(code, kind) {
    var e = entry(code, false);
    if (!e) return [];
    var b = kind === 'high' ? e.h : e.l;
    return Object.keys(b).filter(function (s) { return b[s] && b[s].px > 0; }).map(Number).sort(function (a, c) { return a - c; });
  }
  function size(code) {
    var e = entry(code, false);
    if (!e) return { high: 0, low: 0 };
    return { high: Object.keys(e.h).length, low: Object.keys(e.l).length };
  }

  function reset(code) {
    if (code) { var d = load(); delete d.codes[code]; }
    else db = emptyDb();
    dirty = true; save();
  }

  R.HlLatch = {
    KEY: KEY, OLD_KEY: OLD_KEY,
    day: day,
    capture: capture, apply: apply, merge: merge,
    tick: tick, tickHigh: tickHigh, tickOf: tickOf, isNewHigh: isNewHigh,
    all: all, record: record, latest: latest, slots: slots, size: size,
    reset: reset, save: save,
    _debug: function () { return { db: load(), tick: TICK }; }
  };
})(window.Radar);
