/* 建仓 / 止损到价「当日分时回补」回归（Node 直接运行：node tests/cost-backfill.js）
   ----------------------------------------------------------------------------
   2026-12-17 晚用户提问：002724 建仓价 9.10，早盘 09:31–11:24 明明在 9.10 的 ±1%
   窗口里（最低 9.01），为什么胶囊 0 条？—— 因为到价监测只看轮询那一刻的现价，
   且这个功能是当天盘后才上线的；页面没开 / 没设成本时发生过的到价段直接漏掉。
   修复：启动或新增成本时，拉当天分时按同一 ±1% 口径逐分钟重放，每个「进入窗口」
   的连续段补一条事件（进入那一分钟的时间 / 价格，hist 标记），静默刷新不响不震；
   与实时事件落在同一段的去重；回补完成后状态对齐最后一分钟，实时 tick 不会重报。
   本文件锁住这几条底线。 */
'use strict';
var PATH = require('path');
var ROOT = PATH.join(__dirname, '..');
var HANDLED = 0, FAILED = 0;
function ok(cond, name, extra) {
  if (cond) { HANDLED++; console.log('  ✓ ' + name); }
  else { FAILED++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

var MEM = {};
global.localStorage = {
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(MEM, k) ? MEM[k] : null; },
  setItem: function (k, v) { MEM[k] = String(v); },
  removeItem: function (k) { delete MEM[k]; }
};

function pad(n) { return n < 10 ? '0' + n : '' + n; }
function todayBJ() {
  var ms = Date.now();
  var d = new Date(ms + 8 * 3600000 + new Date(ms).getTimezoneOffset() * 60000);
  if (d.getHours() < 9) d = new Date(d.getTime() - 24 * 3600000);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
var DAY = todayBJ();
var CODE = '002724';

function pts(rows) {
  return rows.map(function (r, i) {
    return {
      date: DAY, time: r[0], slotIdx: i, open: r[1], price: r[1],
      high: r[1], low: r[1], vol: 100, amt: 100 * 100 * r[1], vwap: r[1]
    };
  });
}

/* 早盘先到价、随后拉涨停：一段 09:31–09:34 在 9.10 ±1% 内 */
var MORNING = pts([
  ['09:30', 9.28], ['09:31', 9.13], ['09:32', 9.08], ['09:33', 9.02],
  ['09:34', 9.06], ['09:35', 9.25], ['09:40', 10.10], ['15:00', 10.54]
]);
/* 两段：09:35–09:36 进一次，10:01 离开后又进一次 */
var TWICE = pts([
  ['09:30', 9.40], ['09:35', 9.10], ['09:36', 9.09], ['09:40', 9.30],
  ['10:01', 9.08], ['10:05', 9.20], ['15:00', 10.54]
]);

function fresh(opt) {
  opt = opt || {};
  Object.keys(MEM).forEach(function (k) { delete MEM[k]; });   /* 每个用例独立存档 */
  Object.keys(require.cache).forEach(function (k) { if (/cost-alerts\.js$/.test(k)) delete require.cache[k]; });
  var scanCalls = [];
  var R = {
    Config: { USE_MOCK_DATA: false },
    state: {
      costs: opt.costs || { '002724': { e: 9.10, s: 0 } },
      quotesMap: opt.quotes || {},
      priceCache: {},
      stocks: [{ code: CODE, name: '海洋王' }]
    },
    App: {
      scanPrice: function (code) {
        scanCalls.push(code);
        var pc = opt.priceCacheFor && opt.priceCacheFor[code];
        if (pc) R.state.priceCache[code] = pc;
        return Promise.resolve(!!pc && !opt.scanFail);
      }
    }
  };
  global.window = { Radar: R };
  require(PATH.join(ROOT, 'radar/js/model/cost-alerts.js'));
  R._scanCalls = scanCalls;
  return R;
}

async function main() {
  console.log('用例1：盘后才打开页面（现价 10.54 不在窗口），早盘 09:31 那一段被回补进清单');
  {
    var R = fresh({
      quotes: { '002724': { name: '海洋王', price: 10.54 } },
      priceCacheFor: { '002724': { dataDate: DAY, preClose: 9.58, list: MORNING } }
    });
    var seen = [];
    R.CostAlerts.onAlert(function (a) { seen.push(a); });
    R.CostAlerts.init();
    await sleep(900);
    var feed = R.CostAlerts.feed();
    ok(R._scanCalls.length === 1, '启动后拉了 1 次当天分时', JSON.stringify(R._scanCalls));
    ok(feed.length === 1, '回补出 1 条事件', 'feed=' + feed.length);
    ok(feed[0] && feed[0].t === '09:31', '时间取进入那一分钟 09:31', feed[0] && feed[0].t);
    ok(feed[0] && feed[0].price === 9.13 && feed[0].target === 9.10, '价格 / 目标价如实', feed[0] && (feed[0].price + '/' + feed[0].target));
    ok(feed[0] && feed[0].kind === 'entry' && feed[0].hist === true, '标记为 entry + hist');
    ok(seen.length === 1 && seen[0] === null, '回补静默（onAlert 只收到 null，不响不震）', JSON.stringify(seen));
    R.CostAlerts.tick();
    ok(R.CostAlerts.feed().length === 1, '回补后实时 tick 不重复报', 'feed=' + R.CostAlerts.feed().length);
  }

  console.log('用例2：一天内离开窗口后再次进入 → 每段各补一条');
  {
    var R2 = fresh({
      quotes: { '002724': { name: '海洋王', price: 10.54 } },
      priceCacheFor: { '002724': { dataDate: DAY, preClose: 9.58, list: TWICE } }
    });
    R2.CostAlerts.init();
    await sleep(900);
    var f2 = R2.CostAlerts.feed();
    ok(f2.length === 2, '两段共 2 条', 'feed=' + f2.length);
    var ts = f2.map(function (a) { return a.t; }).sort();
    ok(ts[0] === '09:35' && ts[1] === '10:01', '时间分别为 09:35 / 10:01', ts.join(','));
  }

  console.log('用例3：该段已存在实时事件 → 回补去重，不再补一条');
  {
    var R3 = fresh({
      quotes: { '002724': { name: '海洋王', price: 10.54 } },
      priceCacheFor: { '002724': { dataDate: DAY, preClose: 9.58, list: MORNING } }
    });
    var persisted = {};
    persisted['em_radar_cost_alerts_v1'] = JSON.stringify({
      day: DAY, status: {},
      feed: [{ id: DAY + '_002724_entry_1734500000000', ts: Date.now(), t: '09:33', code: '002724', name: '海洋王', kind: 'entry', price: 9.08, target: 9.10 }]
    });
    Object.keys(persisted).forEach(function (k) { MEM[k] = persisted[k]; });
    R3.CostAlerts.init();
    await sleep(900);
    ok(R3.CostAlerts.feed().length === 1, '仍只有原来那 1 条实时事件', 'feed=' + R3.CostAlerts.feed().length);
    delete MEM['em_radar_cost_alerts_v1'];
  }

  console.log('用例4：打开页面时现价就在窗口内 → 先回补，实时 tick 不重报；之后离开再进才报新的');
  {
    /* 打开页面时只到 09:34：分时最后一分钟仍在窗口内，现价 9.10 也在窗口内 */
    var soFar = MORNING.slice(0, 5);
    var R4 = fresh({
      quotes: { '002724': { name: '海洋王', price: 9.10 } },
      priceCacheFor: { '002724': { dataDate: DAY, preClose: 9.58, list: soFar } }
    });
    R4.CostAlerts.init();
    R4.CostAlerts.tick();                 /* 回补还没回来：应跳过，不急着按现价报 */
    ok(R4.CostAlerts.feed().length === 0, '回补期间 tick 不抢报');
    await sleep(900);
    var f4 = R4.CostAlerts.feed();
    ok(f4.length === 1 && f4[0].t === '09:31' && f4[0].hist === true, '补到早盘 09:31', JSON.stringify(f4.map(function (a) { return a.t + (a.hist ? '*' : ''); })));
    R4.CostAlerts.tick();
    ok(R4.CostAlerts.feed().length === 1, '同一段实时 tick 不重报', 'feed=' + R4.CostAlerts.feed().length);
    R4.state.quotesMap['002724'].price = 9.80;   /* 离开窗口 */
    R4.CostAlerts.tick();
    R4.state.quotesMap['002724'].price = 9.05;   /* 盘中再次进入 */
    R4.CostAlerts.tick();
    var f4b = R4.CostAlerts.feed();
    ok(f4b.length === 2 && f4b[0].kind === 'entry' && !f4b[0].hist, '离开后再进 → 实时新事件 1 条（非 hist）', 'feed=' + f4b.length);
  }

  console.log('用例5：分时是上一交易日的（盘前/休市脏数据）→ 不回补');
  {
    var R5 = fresh({
      quotes: { '002724': { name: '海洋王', price: 10.54 } },
      priceCacheFor: { '002724': { dataDate: '2000-01-01', preClose: 9.58, list: MORNING } }
    });
    R5.CostAlerts.init();
    await sleep(900);
    ok(R5.CostAlerts.feed().length === 0, '旧交易日分时不产生事件', 'feed=' + R5.CostAlerts.feed().length);
  }

  console.log('用例5b：在 ±1% 边界来回蹭（9.19→9.25→9.12，未偏离 2%）→ 同一段只报一次；走远再回才再报');
  {
    var WIGGLE = pts([
      ['09:30', 9.20], ['09:31', 9.10], ['09:32', 9.19], ['09:33', 9.25],
      ['09:34', 9.12], ['09:35', 9.25], ['09:36', 9.13], ['09:37', 9.30],
      ['09:45', 9.08], ['15:00', 10.54]
    ]);
    var R7 = fresh({
      quotes: { '002724': { name: '海洋王', price: 10.54 } },
      priceCacheFor: { '002724': { dataDate: DAY, preClose: 9.58, list: WIGGLE } }
    });
    R7.CostAlerts.init();
    await sleep(900);
    var f7 = R7.CostAlerts.feed();
    var t7 = f7.map(function (a) { return a.t; }).sort();
    ok(f7.length === 2, '边界抖动不连报，走远再回才再报（共 2 条）', 'feed=' + f7.length + ' ' + t7.join(','));
    ok(t7[0] === '09:31' && t7[1] === '09:45', '时间 09:31 / 09:45', t7.join(','));
  }

  console.log('用例6：分时拉取失败 → 重试；仍失败则退回实时口径，不卡死');
  {
    var R6 = fresh({ quotes: { '002724': { name: '海洋王', price: 10.54 } }, scanFail: true });
    R6.CostAlerts.init();
    await sleep(12000);
    ok(R6._scanCalls.length === 3, '首拉 + 失败重试 2 次 = 3 次', 'calls=' + R6._scanCalls.length);
    ok(R6.CostAlerts.feed().length === 0, '拉不到分时无事件');
    R6.state.quotesMap['002724'].price = 9.10;
    R6.CostAlerts.tick();
    ok(R6.CostAlerts.feed().length === 1 && !R6.CostAlerts.feed()[0].hist, '放弃回补后实时 tick 照常报', 'feed=' + R6.CostAlerts.feed().length);
  }

  console.log('\n' + (FAILED ? ('FAILED ' + FAILED + ' / ' + (HANDLED + FAILED)) : ('ALL PASS ' + HANDLED)));
  process.exit(FAILED ? 1 : 0);
}
main();
