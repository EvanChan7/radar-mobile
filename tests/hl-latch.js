/* 高抛 / 低吸锁存回归测试（Node 直接运行：node tests/hl-latch.js）
   2026-12-29 更新：公式换成桌面版「通达信 240 根口径」引擎后，旧夹具（241 根直接喂）
   在 10:39 已不满足高抛条件；本文件改用新口径下确实触发高抛 / 逃顶的合成序列，
   覆盖：触发即锁存、回落/重建不消失、影子捕获、刷新持久化、跨日清零、240 根口径映射。 */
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
/* 合成序列（80 根，09:30 起）：通达信 240 根口径（09:30 并入 09:31）下
   第 60 根（10:30，pts[60] = 54.66）触发高抛哨兵；第 39 根（10:09）触发冲高逃顶。 */
var PRICES = [51.38,51.49,51.41,51.31,51.43,51.63,51.65,51.85,51.95,52.08,52.14,52.31,52.18,51.98,52.1,52.03,51.99,51.85,51.84,51.91,52.12,52.03,51.88,51.79,51.67,51.87,51.82,52.01,51.9,52.06,52.23,52.08,52.25,52.28,52.49,52.69,52.75,52.84,52.68,52.48,52.52,52.63,52.66,52.84,52.64,52.49,52.56,52.46,52.5,52.63,52.81,52.55,53.02,53.42,53.11,53.75,53.77,54.3,54.11,54.69,54.66,54.63,55.19,55.72,55.58,55.85,56.42,56.11,55.69,56.03,55.51,55.38,55.96,55.64,56.26,56.1,56.14,56.26,56.84,57.58];
var TRIG_IDX = 60, TRIG_SLOT = 60, TRIG_PX = 54.66, TRIG_TIME = '10:30';

function slotOf(t) {
  var p = t.split(':'), m = +p[0] * 60 + +p[1];
  return m <= 750 ? m - 570 : 121 + (m - 781);
}
function timeOfSlot(slot) {
  var m = slot <= 120 ? (9 * 60 + 30 + slot) : (13 * 60 + 1 + (slot - 121));
  var h = Math.floor(m / 60), mm = m % 60;
  return (h < 10 ? '0' : '') + h + ':' + (mm < 10 ? '0' : '') + mm;
}
function loadPts(endIdx, lastPrice, lastHigh) {
  if (endIdx === undefined) endIdx = PRICES.length - 1;
  var pts = [];
  for (var i = 0; i <= endIdx; i++) {
    var tm = timeOfSlot(i), px = PRICES[i];
    var c = (i === endIdx && lastPrice > 0) ? lastPrice : px;
    var h = (i === endIdx && lastHigh > 0) ? lastHigh : Math.max(px, c);
    var vol = 1000 + ((i % 7) * 50);
    pts.push({
      date: DAY, time: tm, slotIdx: slotOf(tm),
      open: px, price: c, high: h, low: Math.min(px, c),
      vol: vol, amt: Math.round(px * Math.max(px, c) * 0 + px * vol * 100), vwap: px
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
      currentHHMM: function () { return '10:30'; },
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

console.log('用例1：10:30 冲到 54.66 触发高抛 → 立刻锁存');
(function () {
  var R = loadModules(freshRadar());
  var pts = loadPts(TRIG_IDX, 0, 0);
  setCache(R, CODE, pts);
  var hs = R.Series.hlOfPrices(CODE);
  ok(hs.hl.highTrigger[TRIG_IDX] === true, '公式在这一根成立');
  var rec = R.HlLatch.record(CODE, 'high', TRIG_SLOT);
  ok(!!rec, '锁存记录已写入');
  ok(rec && Math.abs(rec.px - TRIG_PX) < 1e-9, '记录价格 = 54.66', rec && String(rec.px));
  ok(rec && rec.t === TRIG_TIME, '记录时间 = 10:30', rec && rec.t);
  ok(hs.hl.topTrigger[39] === true, '冲高逃顶在 10:09 同样算得出来');
})();

console.log('用例2：同一分钟回落到 54.30 → 公式变 false，锁存顶住');
(function () {
  var R = loadModules(freshRadar());
  var pts = loadPts(TRIG_IDX, 54.30, 54.66);
  setCache(R, CODE, pts);
  var raw = R.Series.computeHLOn(CODE, pts, { skipLatch: true });
  ok(raw.highTrigger[TRIG_IDX] === false, '（前提）回落后期公式确实判 false');
  var hs = R.Series.hlOfPrices(CODE);
  ok(hs.hl.highTrigger[TRIG_IDX] === true, '锁存后 highTrigger 仍为 true');
  ok(hs.hl.highVal && hs.hl.highVal[TRIG_IDX] > 0, '副图强度不被抹成 0');
  var rec = R.HlLatch.record(CODE, 'high', TRIG_SLOT);
  ok(rec && Math.abs(rec.px - TRIG_PX) < 1e-9, '记录价格没被回落价覆盖，仍是 54.66', rec && String(rec.px));
  ok(hs.pts[TRIG_IDX].hlHighPx > 0 && Math.abs(hs.pts[TRIG_IDX].hlHighPx - TRIG_PX) < 1e-9,
     'pts 上挂出 hlHighPx=54.66（主图三角按它画）', String(hs.pts[TRIG_IDX].hlHighPx));
})();

console.log('用例3：序列重建（high 退化成收盘价）也不影响');
(function () {
  var R = loadModules(freshRadar());
  var pts = loadPts(TRIG_IDX, 54.30, 0);
  setCache(R, CODE, pts);
  var hs = R.Series.hlOfPrices(CODE);
  ok(hs.hl.highTrigger[TRIG_IDX] === true, '重建序列后信号仍在');
  ok(hs.pts[TRIG_IDX].hlHighPx === TRIG_PX, '三角落点仍是 54.66', String(hs.pts[TRIG_IDX].hlHighPx));
})();

console.log('用例4：影子捕获（现价已回落到 54.30，但本分钟 tick 摸过 54.66）');
(function () {
  var R = loadModules(freshRadar());
  var C2 = '603040Z';
  var pts = loadPts(TRIG_IDX, 54.30, 54.30);
  setCache(R, C2, pts);
  R.HlLatch.tick(C2, 54.66, TRIG_SLOT);
  ok(Math.abs(R.HlLatch.tickHigh(C2, TRIG_SLOT) - 54.66) < 1e-9, 'tick 高点已记 54.66');
  var hs = R.Series.hlOfPrices(C2);
  var rec = R.HlLatch.record(C2, 'high', TRIG_SLOT);
  ok(!!rec, '影子那一遍命中也锁存了');
  ok(rec && Math.abs(rec.px - 54.66) < 1e-9, '记录价格 = tick 高点 54.66', rec && String(rec.px));
  ok(rec && rec.src === 'tick', '来源标记为 tick', rec && rec.src);
  ok(hs.hl.highTrigger[TRIG_IDX] === true, '影子命中后主图照常显示');
})();

console.log('用例5：刷新页面（模块重载、localStorage 还在）→ 记录仍在且价格不变');
(function () {
  var R = loadModules(freshRadar());
  var rec = R.HlLatch.record(CODE, 'high', TRIG_SLOT);
  ok(!!rec && Math.abs(rec.px - TRIG_PX) < 1e-9, '内存锁存重建后读到 54.66', rec && String(rec.px));
  var pts = loadPts(TRIG_IDX, 54.30, 0);
  setCache(R, CODE, pts);
  var hs = R.Series.hlOfPrices(CODE);
  ok(hs.hl.highTrigger[TRIG_IDX] === true, '刷新后重新计算，信号照样在');
})();

console.log('用例6：同一槽位重复触发不重复记账、不改价');
(function () {
  var R = loadModules(freshRadar());
  var before = R.HlLatch.size(CODE).high;
  var pts = loadPts(TRIG_IDX, TRIG_PX, TRIG_PX);
  setCache(R, CODE, pts);
  R.Series.hlOfPrices(CODE);
  ok(R.HlLatch.size(CODE).high === before, '记录条数不变', before + ' → ' + R.HlLatch.size(CODE).high);
  ok(Math.abs(R.HlLatch.record(CODE, 'high', TRIG_SLOT).px - TRIG_PX) < 1e-9, '价格仍是首次触发的 54.66');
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

console.log('用例8：通达信 240 根口径 —— 09:30 并入 09:31、13:00 不单独成根、展开后槽位对齐');
(function () {
  var R = loadModules(freshRadar());
  var C3 = '603040K';
  var times = ['09:30', '09:31', '09:32', '13:00', '13:01'];
  var pts = times.map(function (tm, k) {
    var px = 10 + k * 0.1, vol = 100 * (k + 1);
    return { date: DAY, time: tm, slotIdx: slotOf(tm), open: px, price: px, high: px, low: px, vol: vol, amt: px * vol * 100, vwap: px };
  });
  var ser = R.Series.tdxSeries(pts);
  ok(ser.bars.length === 3, '5 个分时点归一化成 3 根（去掉 09:30 与 13:00）', String(ser.bars.length));
  ok(ser.bars[0].time === '09:31' && ser.bars[0].vol === 300, '09:30 的量并入 09:31（100+200=300）', ser.bars[0].time + ' / ' + ser.bars[0].vol);
  ok(ser.bars[1].time === '09:32' && ser.bars[2].time === '13:01', '时间序列为 09:31 / 09:32 / 13:01', ser.bars.map(function (b) { return b.time; }).join(','));
  ok(ser.map.join(',') === '1,2,4', '映射回 pts 下标 = 1,2,4', ser.map.join(','));
  var fake = {
    avg: [10, 10.1, 10.3], bias: [0, 1, 2], vwap: [10, 10.1, 10.3],
    highVal: [1, 1, 1], highActive: [true, true, true], highTrigger: [true, true, true],
    topVal: [0, 0, 0], topActive: [false, false, false], topTrigger: [false, false, false],
    lowVal: [0, 0, 0], lowActive: [false, false, false], lowTrigger: [false, false, false]
  };
  var out = R.Series.expandHL(fake, ser.map, pts);
  ok(out.highTrigger[0] === false && out.highVal[0] === 0, '09:30 槽位留空（值 0、触发 false）');
  ok(out.highTrigger[1] === true && out.highTrigger[2] === true, '09:31 / 09:32 映射正确');
  ok(out.highTrigger[3] === false && out.highVal[3] === 0, '13:00 槽位留空');
  ok(out.highTrigger[4] === true && out.bias[4] === 2, '13:01 映射到第 3 根结果');

  /* 锁存按展开后的 pts 槽位走（不再有 offset 语义） */
  R.HlLatch.reset(C3);
  R.HlLatch.capture(C3, out, pts, { src: 'bar' });
  var rec = R.HlLatch.record(C3, 'high', slotOf('13:01'));
  ok(rec && Math.abs(rec.px - 10.4) < 1e-9, '13:01 槽位记录到触发价 10.4', rec && String(rec.px));
  var out2 = R.Series.expandHL({
    avg: [0, 0, 0], bias: [0, 0, 0], vwap: [0, 0, 0],
    highVal: [0, 0, 0], highActive: [false, false, false], highTrigger: [false, false, false],
    topVal: [0, 0, 0], topActive: [false, false, false], topTrigger: [false, false, false],
    lowVal: [0, 0, 0], lowActive: [false, false, false], lowTrigger: [false, false, false]
  }, ser.map, pts);
  R.HlLatch.apply(C3, out2, pts);
  ok(out2.highTrigger[4] === true && out2.highTrigger[3] === false, 'apply 只把对应槽位补回 true');
  ok(pts[4].hlHighPx === 10.4 && out2.highVal[4] > 0, 'pts[4].hlHighPx / highVal 正确');
})();

console.log('用例9：跨日必须清空');
(function () {
  var R = freshRadar();
  R.Time.beijingNow = function () { return waitDate(2026, 12, 15); };
  loadModules(R);
  R.state.priceCache[CODE] = { dataDate: '2026-12-15', preClose: 49.0, list: [] };
  ok(R.HlLatch.size(CODE).high === 0, '新交易日锁存为空');
  ok(!R.HlLatch.record(CODE, 'high', TRIG_SLOT), '读不到昨天的记录');
})();

console.log('\n合计：' + HANDLED + ' 通过 / ' + FAILED + ' 失败');
process.exit(FAILED ? 1 : 0);
