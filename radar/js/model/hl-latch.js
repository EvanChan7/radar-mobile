/* ============================================================
   model/hl-latch.js · 高抛 / 低吸信号锁存器（2026-12-14 P0）
   ------------------------------------------------------------
   为什么要有这个东西（用户 2026-12-14 的原话）：
     「高抛信号只要出现过就要锁定，只要出现的一刹那就立马锁定。」
     今天中百集团 09:50 那一分钟冲到 6.14，高抛成立了，但股价冲得太快、
     瞬间回落，信号下一轮重算就变 false，人还没来得及卖，信号先没了。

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
     · 只增不减、只锁不删：任何一轮算出的 true 都记成一条不可撤销的记录；
       写入之后**没有任何代码路径会删除它**（2026-12-17 用户再次强调：
       「高抛信号只要出现过哪怕一秒，都应该锁定…出现了就锁定不消除」）；
     · 记录里存**触发那一刻**的价格与时间（6.14 / 09:50），之后再怎么重算都不改；
     · 与公式解耦：锁存只往回补 true，绝不把公式的 false 改写成「新高」之类的假象，
       也不改 K 线的 OHLC —— 它只回答一件事：这一分钟响过没有。
     · 两条计算路径共用这一份：buildHL（正在看的那只）与 hlOfPrices（后台全池监控）。
       以前后者「不碰锁存」，所以没被选中的票，信号等于没记。

   还有两件事顺手做掉，都是在「减少漏记」：
     1. tick 极值累积（tick）：每轮快照把池内每只票的当前价、以及快照自带的
        今日最高 / 最低（f15 / f16）按分钟记下最高 / 最低。盘中价格在两根快照之间
        冲高又回落是常态；f15 是交易所逐笔聚合出的日高，哪怕只摸了一秒也会留痕，
        只要它比上一轮高，就说明这 6 秒里价格到过那里 —— 记成当前分钟极值。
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
  var rev = 0;                              /* 新写入一条锁存就 +1：图表据此知道「刚刚多了一个信号」 */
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

  /* 公式版本指纹（由 min1-indicators.js 提供）：
     同一天内如果公式被改动 / 一比一还原，旧公式写下的触发是错的，
     不能继续靠「只锁不删」回放出来污染新图。版本一变就整份清空重建，
     之后新公式触发的信号照常锁定不撤销。 */
  function formula() {
    return (R.Min1Ind && R.Min1Ind.VERSION) || 'unknown';
  }
  function emptyDb() { return { day: day(), ts: 0, formula: formula(), codes: {} }; }

  /* 公式换版 / 跨日时，除了作废锁存，还要把内存里已算好的 cache.hl 一并作废。
     否则 buildHL 的签名缓存（_hlSig / _hlPts 命中即跳过）会让旧版公式算出的
     highVal / lowVal / topVal 继续挂在图上 —— 锁存清了、图却还是旧信号。 */
  function invalidateSeriesCache() {
    var sc = R.state && R.state.seriesCache;
    if (!sc || typeof sc !== 'object') return;
    for (var code in sc) {
      if (!Object.prototype.hasOwnProperty.call(sc, code)) continue;
      var c = sc[code];
      if (!c) continue;
      c.hl = null; c._hlSig = ''; c._hlPts = null;
    }
  }

  function normCodeEntry(e) {
    if (!e || typeof e !== 'object') e = {};
    if (!e.h || typeof e.h !== 'object') e.h = {};
    if (!e.l || typeof e.l !== 'object') e.l = {};
    if (!e.t || typeof e.t !== 'object') e.t = {};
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
      var ne = normCodeEntry({ date: e.date, h: {}, l: {}, t: {} });
      ['h', 'l', 't'].forEach(function (k) {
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
          if (o.formula !== db.formula) {
            /* 公式版本切换（含老存档没有 formula 字段）：当天旧公式的锁存一律作废 */
            db.codes = {};
            dirty = true;
            invalidateSeriesCache();
          } else {
            db.ts = +o.ts || 0;
            for (var code in o.codes) {
              if (!Object.prototype.hasOwnProperty.call(o.codes, code)) continue;
              db.codes[code] = normCodeEntry(o.codes[code]);
              db.codes[code].date = db.day;
            }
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
    ['h', 'l', 't'].forEach(function (k) {
      for (var s in e[k]) if (e[k][s] && e[k][s].ts > mx) mx = e[k][s].ts;
    });
    return mx;
  }

  function save() {
    if (!dirty || !db) return;
    dirty = false;
    db.ts = Date.now();
    db.formula = formula();
    pruneCodes(db);
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {}
  }

  function entry(code, create) {
    var d = load();
    if (d.day !== day() || d.formula !== formula()) { /* 跨日 / 公式换版：整份重来 */
      db = emptyDb();
      dirty = true;
      invalidateSeriesCache();
      d = db;
    }
    if (!code) return null;
    var e = d.codes[code];
    if (!e) {
      if (!create) return null;
      e = d.codes[code] = normCodeEntry({ date: d.day });
      dirty = true;
    }
    if (e.date !== d.day) { e.date = d.day; e.h = {}; e.l = {}; e.t = {}; dirty = true; }
    return normCodeEntry(e);
  }

  function makeRec(pt, slot, px, v, src) {
    return { t: pt.time || '', px: px, v: v || 0, ts: Date.now(), src: src, slot: slot };
  }
  /* 仅用于「旧记录价明显不对、这一根又确实触发」时纠正显示价（±1% 区间，与图表 fitSignalPx 同口径）。
     不通过就原样保留 —— 纠正价格可以，删除信号不行。 */
  function pxNear(px, pt) {
    if (!(px > 0) || !pt) return false;
    var hi = pt.high > 0 ? pt.high : pt.price;
    var lo = pt.low > 0 ? pt.low : pt.price;
    if (!(hi > 0) || !(lo > 0)) return true;
    return px >= lo * 0.99 && px <= hi * 1.01;
  }

  /* —— 写入（只增不减、只锁不删）——
     同一槽位只在「第一次成立」时写；已有的记录绝不覆盖 —— 那才是「触发那一刻」的证据。
     唯一的例外：旧记录价格是 0 / 空，后来拿到了真实价，补上。
     2026-12-17：删掉了旧版的 pxFits 写入闸门。它要求触发价必须落在该分钟 [low, high] ±1%
     （tick 记录 ±5%），而腾讯分时只有分钟收盘价、high=low=price，一个 1 秒冲高留下的
     极值价天然「对不上」，信号会在锁存前就被拒掉。用户的规则很简单：出现了就锁，
     后面怎么回落、数据源怎么修都不撤销。合成缺口柱（isGapFill）不是真实行情，仍然排除。 */
  function capture(code, hl, pts, opt) {
    if (!code || !hl || !pts || !pts.length) return 0;
    opt = opt || {};
    var pxAt = typeof opt.pxAt === 'function' ? opt.pxAt : null;
    var src = opt.src || 'bar';
    var e = entry(code, true), added = 0, i, slot, rec, px;
    for (i = 0; i < pts.length; i++) {
      if (pts[i].isGapFill) continue;              /* 合成缺口柱：只补形态，不作信号证据 */
      slot = pts[i].slotIdx;
      if (typeof slot !== 'number') continue;
      if (hl.highTrigger && hl.highTrigger[i]) {
        rec = e.h[slot];
        px = pxAt ? pxAt(i, 'high') : ((pts[i].high > 0) ? pts[i].high : pts[i].price);
        if (!rec) {
          if (px > 0) {
            e.h[slot] = makeRec(pts[i], slot, px, (hl.highVal && hl.highVal[i]) || 0, src);
            added++; dirty = true;
          }
        } else if (px > 0 && ((!(rec.px > 0)) || (!pxNear(rec.px, pts[i]) && pxNear(px, pts[i])))) {
          rec.px = px; dirty = true;              /* 只纠正显示价，记录与信号始终保留 */
        }
      }
      if (hl.lowTrigger && hl.lowTrigger[i]) {
        rec = e.l[slot];
        px = pxAt ? pxAt(i, 'low') : ((pts[i].low > 0) ? pts[i].low : pts[i].price);
        if (!rec) {
          if (px > 0) {
            e.l[slot] = makeRec(pts[i], slot, px, (hl.lowVal && hl.lowVal[i]) || 0, src);
            added++; dirty = true;
          }
        } else if (px > 0 && ((!(rec.px > 0)) || (!pxNear(rec.px, pts[i]) && pxNear(px, pts[i])))) {
          rec.px = px; dirty = true;
        }
      }
      if (hl.topTrigger && hl.topTrigger[i]) {
        rec = e.t[slot];
        px = pxAt ? pxAt(i, 'top') : ((pts[i].high > 0) ? pts[i].high : pts[i].price);
        if (!rec) {
          if (px > 0) {
            e.t[slot] = makeRec(pts[i], slot, px, (hl.topVal && hl.topVal[i]) || 0, src);
            added++; dirty = true;
          }
        } else if (px > 0 && ((!(rec.px > 0)) || (!pxNear(rec.px, pts[i]) && pxNear(px, pts[i])))) {
          rec.px = px; dirty = true;
        }
      }
    }
    if (added) rev++;
    if (added || dirty) save();
    return added;
  }

  /* —— 并回 ——
     只做一件事：把锁存里「响过」的槽位补回 true（以及触发那一刻的读数）。
     再也不删记录 —— 旧版会因为 rec.px 和当前分钟区间对不上而 delete + 清 trigger，
     那正是「移动端有、PC 端没有」的来源。锁存记录只在跨日时整体清空。 */
  function apply(code, hl, pts) {
    if (!code || !hl || !pts || !pts.length) return null;
    var e = entry(code, false);
    if (!e) return null;
    var i, slot, rec;
    for (i = 0; i < pts.length; i++) {
      if (pts[i].isGapFill) continue;
      slot = pts[i].slotIdx;
      if (typeof slot !== 'number') continue;
      rec = e.h[slot];
      if (rec) {
        if (hl.highTrigger) hl.highTrigger[i] = true;
        if (hl.highActive) hl.highActive[i] = true;
        if (hl.highVal && !(hl.highVal[i] > 0) && rec.v > 0) hl.highVal[i] = rec.v;
        if (pts[i]) pts[i].hlHighPx = rec.px;      /* 画图 / 统计行取这个，别取 pts.high */
      }
      rec = e.l[slot];
      if (rec) {
        if (hl.lowTrigger) hl.lowTrigger[i] = true;
        if (hl.lowActive) hl.lowActive[i] = true;
        if (hl.lowVal && !(hl.lowVal[i] > 0) && rec.v > 0) hl.lowVal[i] = rec.v;
        if (pts[i]) pts[i].hlLowPx = rec.px;
      }
      rec = e.t[slot];
      if (rec) {
        if (hl.topTrigger) hl.topTrigger[i] = true;
        if (hl.topActive) hl.topActive[i] = true;
        if (hl.topVal && !(hl.topVal[i] > 0) && rec.v > 0) hl.topVal[i] = rec.v;
        if (pts[i]) pts[i].hlTopPx = rec.px;
      }
    }
    hl.latch = e;
    return e;
  }

  /* 一步到位：先记本轮，再并回历史 */
  function merge(code, hl, pts, opt) {
    var added = capture(code, hl, pts, opt);
    apply(code, hl, pts);
    return added;
  }

  /* —— tick 极值累积 ——
     每轮快照喂一次现价（池内每票一次，成本就是几次比较），按分钟记 hi/lo；
     同时吃快照自带的今日最高 / 最低（ext.high / ext.low，即东财 f15 / f16、腾讯字段 33/34）。
     这两个字段是交易所逐笔聚合的日极值：两根快照之间哪怕只有 1 秒的冲高，只要它创了
     今日新高，f15 必然变大 —— 我们就在下一轮快照把这一秒抓回来，记进当前分钟的 hi。
     按分钟索引的 hist 小表保留最近几根：分钟刚翻过去、或分时慢一拍时，影子捕获仍能
     按槽位拿到「那一分钟摸到过多少」。 */
  function tick(code, price, slot, ext) {
    if (!code || !(price > 0)) return null;
    ext = ext || {};
    var d = day(), now = Date.now(), t = TICK[code];
    var extHi = +ext.high > 0 ? +ext.high : 0;
    var extLo = +ext.low > 0 ? +ext.low : 0;
    var freshHigh = false, freshLow = false;
    if (!t || t.day !== d) {
      t = TICK[code] = { day: d, slot: -1, hi: 0, lo: 0, dayHi: 0, dayLo: 0, hiTs: 0, loTs: 0, hist: {} };
    }
    if (!t.hist) t.hist = {};
    if (typeof slot !== 'number') {
      slot = (R.Time && R.Time.slotIdx && R.Time.currentHHMM) ? R.Time.slotIdx(R.Time.currentHHMM()) : -1;
    }
    var prevDayHi = t.dayHi, prevDayLo = t.dayLo;
    if (slot !== t.slot) { t.slot = slot; t.hi = 0; t.lo = 0; }

    if (extHi > 0) {
      if (prevDayHi > 0 && extHi > prevDayHi + 1e-9) {
        /* 这 6 秒里创了今日新高：把交易所的极值当成当前分钟的高点 */
        if (extHi > t.hi) t.hi = extHi;
        t.hiTs = now;
        freshHigh = true;
        t.dayHi = extHi;
      } else if (!(t.dayHi > 0) || extHi > t.dayHi) {
        /* 首次看到（页面中途打开）：只记今天已有的高点，不冒充「刚刚」 */
        t.dayHi = extHi;
      }
    }
    if (extLo > 0) {
      if (prevDayLo > 0 && extLo < prevDayLo - 1e-9) {
        if (!(t.lo > 0) || extLo < t.lo) t.lo = extLo;
        t.loTs = now;
        freshLow = true;
        t.dayLo = extLo;
      } else if (!(t.dayLo > 0) || extLo < t.dayLo) {
        t.dayLo = extLo;
      }
    }

    if (!(t.hi > 0) || price > t.hi) t.hi = price;
    if (!(t.lo > 0) || price < t.lo) t.lo = price;
    if (prevDayHi > 0 && price > prevDayHi + 1e-9) {
      freshHigh = true; t.hiTs = now;
      if (!(t.dayHi > price)) t.dayHi = price;
    } else if (!(t.dayHi > 0) || price > t.dayHi) {
      t.dayHi = price;
    }
    if (prevDayLo > 0 && price < prevDayLo - 1e-9) {
      freshLow = true; t.loTs = now;
      if (!(t.dayLo > 0) || price < t.dayLo) t.dayLo = price;
    } else if (!(t.dayLo > 0) || price < t.dayLo) {
      t.dayLo = price;
    }

    t.hist[slot] = { hi: t.hi, lo: t.lo };
    for (var k in t.hist) { if (+k < slot - 6) delete t.hist[k]; }
    return {
      slot: slot, hi: t.hi, lo: t.lo, dayHi: t.dayHi, dayLo: t.dayLo,
      newHigh: freshHigh, freshHigh: freshHigh, freshLow: freshLow
    };
  }
  function tickHigh(code, slot) {
    var t = TICK[code];
    if (!t || t.day !== day()) return 0;
    if (typeof slot === 'number') {
      if (t.hist && t.hist[slot] && t.hist[slot].hi > 0) return t.hist[slot].hi;
      if (t.slot === slot) return t.hi || 0;
      return 0;
    }
    return t.hi || 0;
  }
  function tickLow(code, slot) {
    var t = TICK[code];
    if (!t || t.day !== day()) return 0;
    if (typeof slot === 'number') {
      if (t.hist && t.hist[slot] && t.hist[slot].lo > 0) return t.hist[slot].lo;
      if (t.slot === slot) return t.lo || 0;
      return 0;
    }
    return t.lo || 0;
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
    var b = kind === 'high' ? e.h : (kind === 'top' ? e.t : e.l);
    var r = b[slot];
    return (r && r.px > 0) ? r : null;
  }
  function latest(code, kind) {
    var e = entry(code, false);
    if (!e) return null;
    var b = kind === 'high' ? e.h : (kind === 'top' ? e.t : e.l), best = null;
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
    var b = kind === 'high' ? e.h : (kind === 'top' ? e.t : e.l);
    return Object.keys(b).filter(function (s) { return b[s] && b[s].px > 0; }).map(Number).sort(function (a, c) { return a - c; });
  }
  function size(code) {
    var e = entry(code, false);
    if (!e) return { high: 0, low: 0, top: 0 };
    return { high: Object.keys(e.h).length, low: Object.keys(e.l).length, top: Object.keys(e.t).length };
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
    tick: tick, tickHigh: tickHigh, tickLow: tickLow, tickOf: tickOf, isNewHigh: isNewHigh,
    all: all, record: record, latest: latest, slots: slots, size: size,
    reset: reset, save: save, rev: function () { return rev; },
    _debug: function () { return { db: load(), tick: TICK }; }
  };
})(window.Radar);
