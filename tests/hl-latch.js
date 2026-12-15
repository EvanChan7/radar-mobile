/* 高抛 / 低吸锁存回归测试（Node 直接运行：node tests/hl-latch.js）
   覆盖：触发即锁存、回落/重建不消失、影子捕获、刷新持久化、跨日清零、分时偏移路径。 */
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

var CODE = '603040';
var DAY = '2026-12-14';
var FIXTURE = '09:30|49.5|1519|7519050.00;09:31|50.29|6827|34184944.07;09:32|50.92|5323|26902075.98;09:33|50.47|2953|14919273.70;09:34|49.8|2607|13115863.96;09:35|50.07|2101|10508295.32;09:36|50.06|1668|8391144.00;09:37|49.8|2342|11719305.02;09:38|49.22|3148|15534397.17;09:39|49.13|2483|12250081.39;09:40|49.36|819|4047425.84;09:41|49.5|1253|6185526.74;09:42|49.2|1846|9096927.61;09:43|49.0|1728|8508460.65;09:44|49.12|985|4836990.78;09:45|48.88|850|4172918.81;09:46|49.0|1425|6963506.63;09:47|49.02|682|3342576.86;09:48|48.9|394|1929695.92;09:49|48.75|956|4667722.76;09:50|48.83|867|4225270.78;09:51|48.63|770|3746976.80;09:52|49.2|622|3032567.86;09:53|50.09|1416|7058964.72;09:54|50.6|1802|9051412.38;09:55|50.75|1228|6233894.74;09:56|50.5|1478|7484045.22;09:57|49.8|926|4624080.49;09:58|50.03|1042|5207948.75;09:59|50.38|728|3652990.74;10:00|50.24|1226|6159539.94;10:01|50.19|958|4802658.24;10:02|49.71|1026|5137936.05;10:03|49.99|786|3925153.21;10:04|49.78|918|4592620.13;10:05|49.08|536|2650660.81;10:06|49.52|470|2316614.09;10:07|49.49|252|1246319.08;10:08|49.39|184|909086.45;10:09|49.28|410|2023010.82;10:10|49.11|342|1680396.18;10:11|49.59|492|2424156.38;10:12|49.45|238|1179097.94;10:13|49.35|342|1688404.87;10:14|49.49|580|2864725.79;10:15|49.53|174|861205.71;10:16|49.89|222|1100450.04;10:17|49.91|370|1846250.98;10:18|49.58|272|1352309.03;10:19|50.0|336|1677552.97;10:20|49.9|261|1302971.28;10:21|49.87|103|514010.00;10:22|50.11|412|2059406.99;10:23|50.28|489|2455252.97;10:24|50.13|199|999487.99;10:25|50.13|395|1983238.16;10:26|50.34|240|1206449.04;10:27|50.47|376|1896054.06;10:28|50.15|417|2101367.07;10:29|50.11|312|1561660.02;10:30|50.0|523|2623257.05;10:31|50.13|274|1378651.04;10:32|50.45|145|730588.02;10:33|50.7|1500|7598876.35;10:34|50.55|661|3353905.17;10:35|50.84|537|2720086.12;10:36|50.91|990|5029487.26;10:37|50.98|665|3386941.19;10:38|50.49|1132|5768044.32;10:39|51.49|1296|6630321.83';

function slotOf(t) {
  var p = t.split(':'), m = +p[0] * 60 + +p[1];
  return m <= 690 ? m - 570 : 121 + (m - 780);
}
function loadPts(lastPrice, lastHigh) {
  var rows = FIXTURE.split(';'), pts = [];
  for (var i = 0; i < rows.length; i++) {
    var f = rows[i].split('|'), tm = f[0], px = +f[1];
    var c = (i === rows.length - 1 && lastPrice > 0) ? lastPrice : px;
    var h = (i === rows.length - 1 && lastHigh > 0) ? lastHigh : Math.max(px, c);
    pts.push({
      time: tm, slotIdx: slotOf(tm), open: i ? +rows[i - 1].split('|')[1] : px,
      price: c, high: h, low: Math.min(px, c),
      vol: +f[2], amt: +f[3], vwap: px
    });
  }
  return pts;
}
function waitDate(y, m, d) { return new Date(y, m - 1, d, 10, 39, 0); }

function freshRadar() {
  var R = {
    state: { priceCache: {}, seriesCache: {}, quotesMap: {}, stocks: [], darkTruth: {} },
    Time: {
      beijingNow: function () { return waitDate(2026, 12, 14); },
      currentHHMM: function () { return '10:39'; },
      slotIdx: function (h) { return slotOf(h); }
    },
    Fmt: {},
    Session: { sessionNow: function () { return DAY; }, ymd: function () { return DAY; } },
    isFundCode: function () { return false; }
  };
  global.window = { Radar: R };
  return R;
}
function loadModules(R) {
  Object.keys(require.cache).forEach(function (k) {
    if (/min1-indicators|hl-latch|series-builder/.test(k)) delete require.cache[k];
  });
  require(PATH.join(ROOT, 'radar/js/model/min1-indicators.js'));
  require(PATH.join(ROOT, 'radar/js/model/hl-latch.js'));
  require(PATH.join(ROOT, 'radar/js/data/series-builder.js'));
  return R;
}
function setCache(R, code, pts) {
  R.state.priceCache[code] = { dataDate: DAY, preClose: 49.0, list: pts };
}

console.log('用例1：10:39 冲到 51.49 触发高抛 → 立刻锁存');
(function () {
  var R = loadModules(freshRadar());
  var pts = loadPts(0, 0);
  setCache(R, CODE, pts);
  var hs = R.Series.hlOfPrices(CODE);
  var last = pts.length - 1;
  ok(hs.hl.highTrigger[last] === true, '公式在这一根成立');
  var rec = R.HlLatch.record(CODE, 'high', pts[last].slotIdx);
  ok(!!rec, '锁存记录已写入');
  ok(rec && Math.abs(rec.px - 51.49) < 1e-9, '记录价格 = 51.49', rec && String(rec.px));
  ok(rec && rec.t === '10:39', '记录时间 = 10:39', rec && rec.t);
})();

console.log('用例2：同一分钟回落到 50.60 → 公式变 false，锁存顶住');
(function () {
  var R = loadModules(freshRadar());
  var pts = loadPts(50.60, 51.49);
  setCache(R, CODE, pts);
  var bars = R.Series.barsOfPts(pts);
  var raw = R.Min1Ind.compute(bars);
  var last = pts.length - 1;
  ok(raw.highTrigger[last] === false, '（前提）回落后期公式确实判 false');
  var hs = R.Series.hlOfPrices(CODE);
  ok(hs.hl.highTrigger[last] === true, '锁存后 highTrigger 仍为 true');
  ok(hs.hl.highVal && hs.hl.highVal[last] > 0, '副图强度不被抹成 0');
  var rec = R.HlLatch.record(CODE, 'high', pts[last].slotIdx);
  ok(rec && Math.abs(rec.px - 51.49) < 1e-9, '记录价格没被回落价覆盖，仍是 51.49', rec && String(rec.px));
  ok(pts[last].hlHighPx > 0 && Math.abs(pts[last].hlHighPx - 51.49) < 1e-9,
     'pts 上挂出 hlHighPx=51.49（主图三角按它画）', String(pts[last].hlHighPx));
})();

console.log('用例3：序列重建（high 退化成收盘价）也不影响');
(function () {
  var R = loadModules(freshRadar());
  var pts = loadPts(50.60, 0);
  setCache(R, CODE, pts);
  var hs = R.Series.hlOfPrices(CODE);
  var last = pts.length - 1;
  ok(hs.hl.highTrigger[last] === true, '重建序列后信号仍在');
  ok(pts[last].hlHighPx === 51.49, '三角落点仍是 51.49', String(pts[last].hlHighPx));
})();

console.log('用例4：影子捕获（现价已回落到 50.60，但本分钟 tick 摸过 51.60）');
(function () {
  var R = loadModules(freshRadar());
  var C2 = '603040Z';
  var pts = loadPts(50.60, 50.60);
  setCache(R, C2, pts);
  R.HlLatch.tick(C2, 51.60, slotOf('10:39'));
  ok(Math.abs(R.HlLatch.tickHigh(C2, slotOf('10:39')) - 51.60) < 1e-9, 'tick 高点已记 51.60');
  var hs = R.Series.hlOfPrices(C2);
  var rec = R.HlLatch.record(C2, 'high', pts[pts.length - 1].slotIdx);
  ok(!!rec, '影子那一遍命中也锁存了');
  ok(rec && Math.abs(rec.px - 51.60) < 1e-9, '记录价格 = tick 高点 51.60', rec && String(rec.px));
  ok(rec && rec.src === 'tick', '来源标记为 tick', rec && rec.src);
  ok(hs.hl.highTrigger[pts.length - 1] === true, '影子命中后主图照常显示');
})();

console.log('用例5：刷新页面（模块重载、localStorage 还在）→ 记录仍在且价格不变');
(function () {
  var R = loadModules(freshRadar());
  var rec = R.HlLatch.record(CODE, 'high', slotOf('10:39'));
  ok(!!rec && Math.abs(rec.px - 51.49) < 1e-9, '内存锁存重建后读到 51.49', rec && String(rec.px));
  var pts = loadPts(50.60, 0);
  setCache(R, CODE, pts);
  var hs = R.Series.hlOfPrices(CODE);
  ok(hs.hl.highTrigger[pts.length - 1] === true, '刷新后重新计算，信号照样在');
})();

console.log('用例6：同一槽位重复触发不重复记账、不改价');
(function () {
  var R = loadModules(freshRadar());
  var before = R.HlLatch.size(CODE).high;
  var pts = loadPts(51.49, 51.49);
  setCache(R, CODE, pts);
  R.Series.hlOfPrices(CODE);
  ok(R.HlLatch.size(CODE).high === before, '记录条数不变', before + ' → ' + R.HlLatch.size(CODE).high);
  ok(Math.abs(R.HlLatch.record(CODE, 'high', slotOf('10:39')).px - 51.49) < 1e-9, '价格仍是首次触发的 51.49');
})();

console.log('用例7：脏数据保护 —— 价格 0 不入库，val 0 不抹掉已有强度');
(function () {
  var R = loadModules(freshRadar());
  R.HlLatch.reset('000001');
  var pts = [{ time: '09:30', slotIdx: 0, price: 0, high: 0, low: 0, vol: 0, amt: 0, vwap: 0 }];
  var hl = { highTrigger: [true], highVal: [1.8], lowTrigger: [false], lowVal: [0] };
  R.HlLatch.capture('000001', hl, pts, { src: 'bar' });
  ok(R.HlLatch.size('000001').high === 0, '价格 0 不写记录');
  var pts2 = [{ time: '09:31', slotIdx: 1, price: 10, high: 10, low: 10, vol: 1, amt: 100, vwap: 10 }];
  var hl2 = { highTrigger: [true], highVal: [0], lowTrigger: [false], lowVal: [0] };
  R.HlLatch.capture('000001', hl2, pts2, { src: 'bar' });
  var rec = R.HlLatch.record('000001', 'high', 1);
  ok(rec && rec.px === 10, '正常价格入库');
  var hl3 = { highTrigger: [false], highVal: [1.8], lowTrigger: [false], lowVal: [0] };
  R.HlLatch.apply('000001', hl3, pts2);
  ok(Math.abs(hl3.highVal[0] - 1.8) < 1e-9, '记录强度为 0 时不许把公式算出的 1.8 抹成 0', String(hl3.highVal[0]));
  ok(hl3.highTrigger[0] === true, 'apply 把该槽位补回 true');
})();

console.log('用例8：分时偏移路径（kline1m 历史前缀 offset>0）也能锁存/并回');
(function () {
  var R = loadModules(freshRadar());
  var C3 = '603040K';
  var pts = [
    { time: '10:38', slotIdx: slotOf('10:38'), price: 50.49, high: 50.49, low: 50.49, open: 50.49, vol: 1, vwap: 50.49 },
    { time: '10:39', slotIdx: slotOf('10:39'), price: 50.60, high: 50.60, low: 50.60, open: 50.60, vol: 1, vwap: 50.60 }
  ];
  R.HlLatch.reset(C3);
  var res = {
    highTrigger: [false, false, true], highVal: [0, 0, 1.2], highActive: [false, false, true],
    lowTrigger: [false, false, false], lowVal: [0, 0, 0], lowActive: [false, false, false]
  };
  R.HlLatch.capture(C3, res, pts, { src: 'bar', offset: 1 });
  var rec = R.HlLatch.record(C3, 'high', slotOf('10:39'));
  ok(rec && rec.px === 50.60, 'offset 槽位记录到 pts[1] 触发价 50.60', rec && String(rec.px));
  var res2 = {
    highTrigger: [false, false, false], highVal: [0, 0, 0], highActive: [false, false, false],
    lowTrigger: [false, false, false], lowVal: [0, 0, 0], lowActive: [false, false, false]
  };
  R.HlLatch.apply(C3, res2, pts, { offset: 1 });
  ok(res2.highTrigger[2] === true && res2.highTrigger[1] === false, 'offset 只把对应槽位补回 true');
  ok(pts[1].hlHighPx === 50.60 && res2.highVal[2] > 0, '脚本 pts[1].hlHighPx / highVal 正确');
})();

console.log('用例9：跨日必须清空');
(function () {
  var R = freshRadar();
  R.Time.beijingNow = function () { return waitDate(2026, 12, 15); };
  loadModules(R);
  R.state.priceCache[CODE] = { dataDate: '2026-12-15', preClose: 49.0, list: [] };
  ok(R.HlLatch.size(CODE).high === 0, '新交易日锁存为空');
  ok(!R.HlLatch.record(CODE, 'high', slotOf('10:39')), '读不到昨天的记录');
})();

console.log('\n合计：' + HANDLED + ' 通过 / ' + FAILED + ' 失败');
process.exit(FAILED ? 1 : 0);
