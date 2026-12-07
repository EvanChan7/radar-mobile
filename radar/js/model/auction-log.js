/* ============================================================
   model/auction-log.js · 竞价战绩日志与校准（文档 §9）
   ------------------------------------------------------------
   · 每日每只被跟踪的票写一条：{day, code, ot, signal, S, conf, g, QB, AVR, prevForm, e1..e8, flags, px25}
   · 回填点：9:40（px / vsVwap / 验证状态）、10:00（px / 开盘后最高 hi10）、15:00（收盘价 / 日高）
     —— 页面没开着就留空；之后打开时如果分时序列里有那一分钟的数据，会自动补上。
   · 统计按主信号分组：n / r10 均值 / hit10 占比 / spike 占比 / rc 均值；n<10 只显示 n。
   · 校准提示：某「偏强/强」信号 n≥20 且 hit10<50% → ⚠；某「偏弱/弱」信号 hit10>60% → ⚠。
   · 每股基线：累计 ≥5 天 AVR 后用中位数替换默认 2.0%（E4 的 base）。

   **口径声明**：这是「竞价价 → 10:00」的 T+0 溢价，不含手续费与滑点，只统计自选池，
   存在选择偏差，**不是回测**，别当作策略收益。
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, CFG = R.AuctionCfg, K = CFG.KEYS, LG = CFG.LOG;

  var store = { rows: [] };
  var base = { map: {} };                 // code -> [{day, avr}]
  var loaded = false, saveTimer = 0, baseTimer = 0;

  function bjNow() { return (R.Time && R.Time.beijingNow) ? R.Time.beijingNow() : new Date(); }
  function todayYmd() { return (R.Session && R.Session.ymd) ? R.Session.ymd(bjNow()) : R.Time.todayYmd(); }
  function nowHms() {
    var t = bjNow();
    return t.getHours() * 10000 + t.getMinutes() * 100 + t.getSeconds();
  }
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : null; }
  function median(arr) {
    if (!arr.length) return 0;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  function load() {
    if (loaded) return;
    loaded = true;
    try {
      var raw = JSON.parse(localStorage.getItem(K.LOG) || 'null');
      if (raw && Array.isArray(raw.rows)) store = raw;
    } catch (e) {}
    try {
      var b = JSON.parse(localStorage.getItem(K.BASE) || 'null');
      if (b && b.map) base = b;
    } catch (e) {}
  }
  function saveSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(function () {
      saveTimer = 0;
      try { localStorage.setItem(K.LOG, JSON.stringify(store)); } catch (e) {}
    }, 2000);
  }
  function saveBaseSoon() {
    if (baseTimer) return;
    baseTimer = setTimeout(function () {
      baseTimer = 0;
      try { localStorage.setItem(K.BASE, JSON.stringify(base)); } catch (e) {}
    }, 2000);
  }

  /* 保留 40 个交易日、最多 60 只票，超出删最旧 */
  function prune() {
    var days = {}, i;
    for (i = 0; i < store.rows.length; i++) days[store.rows[i].day] = 1;
    var dayList = Object.keys(days).sort();
    if (dayList.length > LG.maxDays) {
      var cut = dayList[dayList.length - LG.maxDays];
      store.rows = store.rows.filter(function (r) { return r.day >= cut; });
    }
    var codes = {}, order = [];
    for (i = 0; i < store.rows.length; i++) {
      var c = store.rows[i].code;
      if (!codes[c]) { codes[c] = 1; order.push(c); }
    }
    if (order.length > LG.maxCodes) {
      var keep = {};
      order.slice(order.length - LG.maxCodes).forEach(function (c) { keep[c] = 1; });
      store.rows = store.rows.filter(function (r) { return keep[r.code]; });
    }
  }

  function findRow(day, code) {
    for (var i = 0; i < store.rows.length; i++) {
      if (store.rows[i].day === day && store.rows[i].code === code) return store.rows[i];
    }
    return null;
  }

  /* 分时序列里取某一分钟的价格（没有就 null） */
  function priceAt(code, hhmm) {
    var c = S.seriesCache && S.seriesCache[code];
    var list = c && c.intraday;
    if (!list || !list.length) return null;
    for (var i = list.length - 1; i >= 0; i--) {
      if (String(list[i].time) <= hhmm) return list[i].price > 0 ? list[i].price : null;
    }
    return null;
  }
  function maxPriceUntil(code, hhmm) {
    var c = S.seriesCache && S.seriesCache[code];
    var list = c && c.intraday;
    if (!list || !list.length) return null;
    var m = 0;
    for (var i = 0; i < list.length; i++) {
      if (hhmm && String(list[i].time) > hhmm) break;
      if (list[i].price > m) m = list[i].price;
    }
    return m > 0 ? m : null;
  }

  function quoteHms(q, expectedDay) {
    if (!q || !(Number(q.quoteTs) > 0) || q.priceFresh !== true) return 0;
    var ts = Number(q.quoteTs);
    if (R.Time && R.Time.ymdOfSec && R.Time.ymdOfSec(ts) !== expectedDay) return 0;
    var d = new Date(ts * 1000 + 8 * 3600000);
    return d.getUTCHours() * 10000 + d.getUTCMinutes() * 100 + d.getUTCSeconds();
  }

  /* 每次 get() 都会调：定格后写/更新一条，并在数据可用时回填 */
  function onEval(code, ent, ev, q) {
    load();
    if (!ev || ev.noScore || !ev.sig) return;
    var day = todayYmd();
    var row = findRow(day, code);
    var av = ent && ent.av;
    var hms = nowHms();
    if (hms < 92500) return;                        // 临时结论不落账
    if (!row) {
      if (!av) return;
      row = {
        day: day, code: code, ot: av.ot, signal: av.sig, sigName: av.sigName,
        S: Math.round(av.S), band: bandOf(av.S), conf: +av.conf.toFixed(2),
        g: +av.g.toFixed(2), QB: av.qb !== null ? +av.qb.toFixed(2) : null,
        AVR: av.avr !== null ? +av.avr.toFixed(3) : null,
        prevForm: av.hist ? av.hist.prevForm : null,
        e1: +((av.ev.e1 || 0)).toFixed(2), e2: +((av.ev.e2 || 0)).toFixed(2),
        e3: +((av.ev.e3 || 0)).toFixed(2), e4: +((av.ev.e4 || 0)).toFixed(2),
        e5: +((av.ev.e5 || 0)).toFixed(2), e6: +((av.ev.e6 || 0)).toFixed(2),
        e7: +((av.ev.e7 || 0)).toFixed(2), e8: +((av.ev.e8 || 0)).toFixed(2),
        flags: Object.keys(av.flags).filter(function (k) { return av.flags[k]; }),
        caps: av.caps.map(function (c) { return c.id; }),
        px25: av.px25, level: av.level,
        px940: null, vsVwap940: null, liveState: null, e7Backfilled: !!av.e7Backfilled,
        px10: null, hi10: null, close: null, dayHigh: null
      };
      store.rows.push(row);
      prune();
      /* 每股 AVR 基线（滚动 20 天） */
      if (row.AVR !== null && row.AVR > 0) {
        var arr = base.map[code] || (base.map[code] = []);
        if (!arr.some(function (x) { return x.day === day; })) {
          arr.push({ day: day, avr: row.AVR });
          if (arr.length > 20) arr.shift();
          saveBaseSoon();
        }
      }
      saveSoon();
    }
    /* —— 回填 —— */
    var dirty = false;
    /* 9:30 后只补 E7 的那次修正，也必须同步到日志初值；不能继续把缺指数时的旧分数当成最终竞价分。 */
    if (!row.e7Backfilled && av && av.e7Backfilled) {
      row.ot = av.ot; row.signal = av.sig; row.sigName = av.sigName;
      row.S = Math.round(av.S); row.band = bandOf(av.S); row.conf = +av.conf.toFixed(2);
      row.e1 = +(av.ev.e1 || 0).toFixed(2); row.e2 = +(av.ev.e2 || 0).toFixed(2);
      row.e3 = +(av.ev.e3 || 0).toFixed(2); row.e4 = +(av.ev.e4 || 0).toFixed(2);
      row.e5 = +(av.ev.e5 || 0).toFixed(2); row.e6 = +(av.ev.e6 || 0).toFixed(2);
      row.e7 = +(av.ev.e7 || 0).toFixed(2); row.e8 = +(av.ev.e8 || 0).toFixed(2);
      row.flags = Object.keys(av.flags).filter(function (k) { return av.flags[k]; });
      row.caps = av.caps.map(function (c) { return c.id; });
      row.e7Backfilled = true; dirty = true;
    }
    if (row.px940 === null && hms >= 94000) {
      var p940 = priceAt(code, '09:40');
      var qHm940 = quoteHms(q, day);
      if (!(p940 > 0) && qHm940 >= 94000 && qHm940 < 94100) p940 = q.price;
      if (p940 > 0) {
        row.px940 = p940;
        var vwap940 = (qHm940 >= 94000 && qHm940 < 94100 && q.amountFresh === true && q.volumeFresh === true && q.amount > 0 && q.volume > 0)
          ? q.amount / (q.volume * 100) : (ev.live && ev.live.vwap > 0 ? ev.live.vwap : 0);
        row.vsVwap940 = vwap940 > 0 ? +((p940 / vwap940 - 1) * 100).toFixed(2) : null;
        row.liveState = ev.live ? ev.live.st : null;
        dirty = true;
      }
    }
    if (row.px10 === null && hms >= 100000) {
      var p10 = priceAt(code, '10:00');
      var hi = maxPriceUntil(code, '10:00');
      var qHm10 = quoteHms(q, day);
      if (!(p10 > 0) && qHm10 >= 100000 && qHm10 < 100100) p10 = q.price;
      if (!(hi > 0) && qHm10 >= 100000 && qHm10 < 100100 && q.highFresh === true && q.high > 0) hi = q.high;
      if (p10 > 0) { row.px10 = p10; row.hi10 = hi || p10; dirty = true; }
    }
    if (row.close === null && hms >= 150000) {
      var cl = priceAt(code, '15:00');
      var dh = maxPriceUntil(code, '');
      var qHmClose = quoteHms(q, day);
      if (!(cl > 0) && qHmClose >= 150000 && qHmClose <= 151000) cl = q.price;
      if (!(dh > 0) && qHmClose >= 150000 && qHmClose <= 151000 && q.highFresh === true && q.high > 0) dh = q.high;
      if (cl > 0) { row.close = cl; row.dayHigh = dh || cl; dirty = true; }
    }
    if (dirty) saveSoon();
  }

  function bandOf(score) {
    var G = CFG.GRADE;
    if (score >= G.strong) return '强';
    if (score >= G.good) return '偏强';
    if (score >= G.mid) return '中性';
    if (score >= G.weak) return '偏弱';
    return '弱';
  }

  /* 每股基线：n 天 AVR 的中位数（n<5 时返回 null，E4 继续用默认 2.0%） */
  function baseOf(code) {
    load();
    var arr = base.map[code];
    if (!arr || !arr.length) return null;
    var vals = arr.map(function (x) { return x.avr; }).filter(function (v) { return v > 0; });
    return { n: vals.length, median: median(vals) };
  }

  /* 按主信号分组统计 */
  function stats() {
    load();
    var groups = {};
    store.rows.forEach(function (r) {
      var k = r.sigName || r.signal;
      var g = groups[k] || (groups[k] = { sig: k, n: 0, n10: 0, sumR10: 0, hit10: 0, spike: 0, nC: 0, sumRc: 0, band: r.band });
      g.n++;
      if (r.px10 > 0 && r.px25 > 0) {
        g.n10++;
        g.sumR10 += r.px10 / r.px25 - 1;
        if (r.px10 > r.px25) g.hit10++;
        if (r.hi10 > 0 && (r.hi10 / r.px25 - 1) * 100 >= LG.spikePct) g.spike++;
      }
      if (r.close > 0 && r.px25 > 0) { g.nC++; g.sumRc += r.close / r.px25 - 1; }
    });
    var out = Object.keys(groups).map(function (k) {
      var g = groups[k];
      var o = { sig: g.sig, n: g.n, band: g.band, enough: g.n10 >= LG.minN };
      if (o.enough) {
        o.r10 = g.sumR10 / g.n10 * 100;
        o.hit10 = g.hit10 / g.n10 * 100;
        o.spike = g.spike / g.n10 * 100;
      }
      if (g.nC >= LG.minN) o.rc = g.sumRc / g.nC * 100;
      o.warn = '';
      if (g.n10 >= LG.warnN) {
        var strongSide = (g.band === '强' || g.band === '偏强');
        var weakSide = (g.band === '弱' || g.band === '偏弱');
        if (strongSide && o.hit10 < LG.warnHit * 100) o.warn = '与预期不符，建议调权';
        else if (weakSide && o.hit10 > LG.warnHitWeak * 100) o.warn = '与预期不符，建议调权';
      }
      return o;
    });
    out.sort(function (a, b) { return b.n - a.n; });
    return out;
  }

  function rows() { load(); return store.rows.slice(); }
  function clear() {
    store = { rows: [] };
    try { localStorage.removeItem(K.LOG); } catch (e) {}
  }

  R.AuctionLog = {
    onEval: onEval,
    baseOf: baseOf,
    stats: stats,
    rows: rows,
    clear: clear
  };
})(window.Radar);
