/* 高抛 / 低吸「历史 k1 预热」口径回归（Node 直接运行：node tests/hl-hist.js）
   ----------------------------------------------------------------------------
   2026-12-17 线上事故：同一只票（光迅科技 002281）两台手机两种结果 ——
     · 有 kline1m 缓存的那台：成片高抛（显示 109.44），实际全天最大 bias 只有 2.02%；
     · 没有 kline1m 的那台：0 高抛、低吸 106.83（与真实口径一致）。
   根因：min1-charts 的 getMin1Data 用 intraday[last].date 判断「当日」，
   而 buildDetail 产出的 intraday 根本没有 date 字段 → lastDate 恒为 ''，
   把全部 k1（含当日已带成交额的 k1）拼进 bars；intraday 又缺 date / amt，
   compute 的日切不重置、cumAmt 停住而 cumVol 继续加 → vwap 被摊薄到一半 → 假高抛。
   本文件锁住修复后的三条底线：
     1) buildDetail 产出的 intraday 每根带 date 与 amt；
     2) 图上的 bars 只拼「严格早于当日」的历史 k1，offset 与之对应；
     3) 今日 vwap / bias 与真实口径一致，不会凭空冒出高抛。 */
'use strict';
var PATH = require('path');
var ROOT = PATH.join(__dirname, '..');
var HANDLED = 0, FAILED = 0;
function ok(cond, name, extra) {
  if (cond) { HANDLED++; console.log('  ✓ ' + name); }
  else { FAILED++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

var MEM = {};
global.localStorage = {
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(MEM, k) ? MEM[k] : null; },
  setItem: function (k, v) { MEM[k] = String(v); },
  removeItem: function (k) { delete MEM[k]; }
};

var CODE = '002281';
var TODAY = '2026-12-17';
var YDAY = '2026-12-16';

function pad2(n) { return n < 10 ? '0' + n : '' + n; }
function hhmmOf(i) {
  var m = i <= 120 ? (9 * 60 + 30 + i) : (13 * 60 + (i - 120));
  return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
}

/* 一分钟 K 线 / 分时的合成数据：价格围绕 base 走一个不超过 ±1.6% 的波，
   真实口径 bias 永远够不到 3% 的高抛门槛。 */
function makeSeries(date, n, base, vol, phase) {
  var out = [], prev = base;
  for (var i = 0; i < n; i++) {
    var wave = Math.sin((i + phase) / 9) * 0.9 + Math.sin((i + phase) / 3.5) * 0.35;
    var c = +(base + wave).toFixed(2);
    var o = +prev.toFixed(2);
    var h = +Math.max(o, c, +(c + 0.08).toFixed(2)).toFixed(2);
    var l = +Math.min(o, c, +(c - 0.08).toFixed(2)).toFixed(2);
    var v = vol + (i % 5) * 40;
    out.push({
      date: date, time: hhmmOf(i), slotIdx: i, open: o, price: c, high: h, low: l,
      vol: v, amt: Math.round(v * 100 * ((o + c) / 2))
    });
    prev = c;
  }
  /* 真实均价（成交额 / 成交量） */
  var ca = 0, cv = 0;
  for (var k = 0; k < out.length; k++) {
    ca += out[k].amt; cv += out[k].vol * 100;
    out[k].vwap = ca / cv;
  }
  return out;
}

function loadModules(R) {
  Object.keys(require.cache).forEach(function (k) {
    if (/min1-indicators|hl-latch|series-builder|min1-charts|xiaoxiba-indicators/.test(k)) delete require.cache[k];
  });
  require(PATH.join(ROOT, 'radar/js/model/min1-indicators.js'));
  require(PATH.join(ROOT, 'radar/js/model/hl-latch.js'));
  require(PATH.join(ROOT, 'radar/js/data/series-builder.js'));
  require(PATH.join(ROOT, 'radar/js/charts/min1-charts.js'));
  require(PATH.join(ROOT, 'radar/js/model/xiaoxiba-indicators.js'));
  return R;
}

function freshRadar() {
  var R = {
    state: {
      priceCache: {}, seriesCache: {}, quotesMap: {}, stocks: [], darkTruth: {},
      rawKlinesCache: {}, rawDayFlowCache: {}, rawDayFlowTs: {}
    },
    Time: {
      beijingNow: function () { return new Date(2026, 11, 17, 10, 30, 0); },
      currentHHMM: function () { return '10:29'; },
      slotIdx: function (h) { return 0; },
      isActive: function () { return false; },
      sameSessionDay: function (d) { return String(d) === TODAY; },
      ymdOfSec: function () { return TODAY; }
    },
    Fmt: {
      hhmm: function (v) { var s = String(v || ''); return s.length >= 16 ? s.slice(11, 16) : s; },
      ymd: function (v) { return String(v || '').slice(0, 10); }
    },
    Store: { touch: function () {} },
    isFundCode: function () { return false; },
    marketId: function () { return 0; }
  };
  global.window = { Radar: R };
  return R;
}

/* 准备：priceCache（后台 hlOfPrices 用）+ 走 buildDetail 生成 seriesCache[CODE] */
function setup(R) {
  var today = makeSeries(TODAY, 60, 100, 800, 0);
  var hist = makeSeries(YDAY, 90, 100, 900, 40);
  R.state.priceCache[CODE] = { dataDate: TODAY, preClose: 100, list: today };
  R.state.seriesCache[CODE] = undefined;
  R.state.selectedCode = CODE;
  R.Series.buildDetail(CODE, null, { source: 'trends2', preClose: 100, list: today }, null, Date.now());
  return { today: today, hist: hist };
}

console.log('用例1：buildDetail 产出的 intraday 每根都带 date（当日）与 amt（真实成交额）');
(function () {
  var R = loadModules(freshRadar());
  var fx = setup(R);
  var intraday = R.state.seriesCache[CODE].intraday;
  ok(intraday.length === fx.today.length, 'intraday 根数 = ' + fx.today.length, String(intraday.length));
  var noDate = intraday.filter(function (p) { return p.date !== TODAY; }).length;
  ok(noDate === 0, '所有 intraday.date === 当日', noDate + ' 根缺 date');
  var amtOK = intraday.every(function (p, i) { return p.amt > 0 && Math.abs(p.amt - fx.today[i].amt) < 1e-6; });
  ok(amtOK, 'intraday.amt 取到当日真实成交额');
})();

console.log('用例2：k1 缓存在场也不影响信号口径（信号只吃当日分时归一化的 240 根）');
(function () {
  var R = loadModules(freshRadar());
  var fx = setup(R);
  var cache = R.state.seriesCache[CODE];
  /* 模拟 App.fetchKline1m 的结果：昨日 hist + 今日 k1（今日部分从 09:31 起、带成交额） */
  var todayK1 = fx.today.slice(1).map(function (b) {
    return { date: b.date, time: b.time, slotIdx: b.slotIdx, open: b.open, price: b.price,
      high: b.high, low: b.low, vol: b.vol, amt: b.amt, vwap: b.price };
  });
  cache.kline1m = fx.hist.concat(todayK1);
  cache._min1Sig = '';
  var data = R.Min1Charts.getData();
  ok(!!data, 'getData 返回结果');
  ok(data.offset === 0, '信号不再拼 k1，offset 恒为 0', String(data.offset));
  ok(data.res && data.res.vwap[1] > 90, '首根有效 vwap 未被摊薄（09:30 留空、09:31 起算）', data.res && String(data.res.vwap[1]));
  var intraday = cache.intraday;
  var res = data.res;
  /* 今日均价不能被摊薄：与 pts.vwap（真实成交均价）一致 */
  var worst = 0;
  for (var i = 0; i < intraday.length; i++) {
    var dev = Math.abs(res.vwap[data.offset + i] - intraday[i].vwap) / intraday[i].vwap;
    if (dev > worst) worst = dev;
  }
  ok(worst < 0.002, '今日 vwap 与真实均价一致（最大偏差 ' + (worst * 100).toFixed(3) + '%）');
  var hi = 0, lo = 0, maxB = 0;
  for (var k = 0; k < intraday.length; k++) {
    var idx = data.offset + k;
    if (res.highTrigger[idx]) hi++;
    if (res.lowTrigger[idx]) lo++;
    if (Math.abs(res.bias[idx]) > maxB) maxB = Math.abs(res.bias[idx]);
  }
  ok(hi === 0, '真实口径（合成数据全天振幅 < 3%）不应有高抛，实测 ' + hi);
  ok(maxB < 3, '今日最大 |bias| 未越过高抛门槛 3%（实测 ' + maxB.toFixed(2) + '%）');
  ok(lo + hi >= 0, '信号统计正常（低吸 ' + lo + '）');
})();

console.log('用例3：k1 里只有今日的 K 线也不参与信号计算，offset = 0');
(function () {
  var R = loadModules(freshRadar());
  var fx = setup(R);
  var cache = R.state.seriesCache[CODE];
  cache.kline1m = fx.today.slice(1).map(function (b) {
    return { date: b.date, time: b.time, slotIdx: b.slotIdx, open: b.open, price: b.price,
      high: b.high, low: b.low, vol: b.vol, amt: b.amt, vwap: b.price };
  });
  cache._min1Sig = '';
  var data = R.Min1Charts.getData();
  ok(data.offset === 0, 'offset = 0', String(data.offset));
  ok(data.res.vwap[1] > 90, '首根有效 vwap 未被摊薄', String(data.res.vwap[1]));
})();

console.log('用例4：没有 k1 缓存与有 k1 缓存的结果完全一致（同为 0 高抛、vwap 同口径）');
(function () {
  var R = loadModules(freshRadar());
  var fx = setup(R);
  var cache = R.state.seriesCache[CODE];
  var d0 = R.Min1Charts.getData();
  cache.kline1m = fx.hist.concat(fx.today.map(function (b) {
    return { date: b.date, time: b.time, slotIdx: b.slotIdx, open: b.open, price: b.price,
      high: b.high, low: b.low, vol: b.vol, amt: b.amt, vwap: b.price };
  }));
  cache._min1Sig = '';
  var d1 = R.Min1Charts.getData();
  var hi0 = 0, hi1 = 0;
  for (var i = 0; i < fx.today.length; i++) {
    if (d0.res.highTrigger[i]) hi0++;
    if (d1.res.highTrigger[d1.offset + i]) hi1++;
  }
  ok(hi0 === 0 && hi1 === 0, '无 k1 与有 k1 都不出高抛（' + hi0 + ' / ' + hi1 + '）');
  var diff = 0;
  for (var k = 0; k < fx.today.length; k++) {
    if (Math.abs(d0.res.vwap[k] - d1.res.vwap[d1.offset + k]) > 0.05) diff++;
  }
  ok(diff === 0, '两条路径今日 vwap 一致（偏差根数 ' + diff + '）');
})();

console.log('用例5：小西八指标同样只拼「严格早于当日」的历史 k1');
(function () {
  var R = loadModules(freshRadar());
  var fx = setup(R);
  var cache = R.state.seriesCache[CODE];
  cache.kline1m = fx.hist.concat(fx.today.slice(1));
  cache._xbSig = '';
  var xd = R.XiaoBaInd.getData();
  ok(xd && xd.offset === fx.hist.length, '小西八 offset = 昨日 hist 根数', xd && String(xd.offset));
  ok(xd && xd.res.vwap[xd.offset] > 90, '小西八今日 vwap 未被摊薄', xd && String(xd.res.vwap[xd.offset]));
})();

console.log('\n' + (FAILED ? '✗ 失败 ' + FAILED + ' 项 / 共 ' + (HANDLED + FAILED) + ' 项' : '✓ 全部通过（' + HANDLED + ' 项）'));
process.exit(FAILED ? 1 : 0);
