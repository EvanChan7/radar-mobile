/* ============================================================
   model/mock-data.js · UI 验收演示模式（2026-12-08）
   ------------------------------------------------------------
   ⚠ 这个文件只服务于「静态假数据验收 UI」。验收通过、接入真实数据时，
   把 index.html 里这一行 <script> 删掉即可 —— 其它任何代码都不用动，
   Config.USE_MOCK_DATA 会回到 config.js 里的 false，全部接口照常工作。

   它做四件事：
     1. 存储键整体换名（demo_ 前缀）：演示模式的读写绝不碰真实存档；
     2. 置 C.USE_MOCK_DATA = true：main.js 的所有网络取数口自动短路；
     3. seedWatchlist / populateAll / ensureStock / search：观察池、行情、
        顶栏胶囊、概览卡全部用静态假数据喂满；
     4. 高抛低吸信号由 hl-watch.js 的演示 feeder 提供（每 25 秒推一条新
        信号，专门验收「新信号动画 + 未读角标」）。

   覆盖的 UI 状态清单（验收对照）：
     · 卡片：上涨 / 大涨 / 下跌 / ETF（无资金行）/
       S 徽标 / B 徽标 / 有无行业文字 / 展开态手风琴
     · 分组：自选（固定）/ 持仓（固定）/ 盯盘（自建，可删可改名）
     · 顶栏：主力 / 放量 / 涨跌 / 韩国四枚胶囊有数
     · 高抛低吸：有信号胶囊 / 无信号空态 / 展开面板三档过滤 / 未读角标
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, C = R.Config;

  /* —— 1. 存储键换名：演示数据进 demo_ 命名空间，真实存档一眼不会碰 —— */
  C.WATCHLIST_KEY = 'demo_capital_watchlist_v4';
  C.STORAGE_SNAP_KEY = 'demo_radar_real_snap_v7';
  C.STORAGE_SNAP_LEGACY = [];
  C.PINS_KEY = 'demo_radar_pins_v1';

  /* —— 2. 总开关：放在文件尾统一置位（上方注释里已说明）—— */

  /* —— 3a. 演示观察池：3 个分组 7 只票 ——
     行业 / 涨跌覆盖尽量多的卡片形态；ETF 用来验收「无资金行」的布局。 */
  var DEMO = {
    groups: [
      { id: 'sys_watch', name: '自选', fixed: true },
      { id: 'sys_hold', name: '持仓', fixed: true },
      { id: 'g_demo_stare', name: '盯盘' }
    ],
    stocks: [
      { code: '603236', name: '移远通信', market: 1, group: 'sys_watch' },
      { code: '603893', name: '瑞芯微', market: 1, group: 'sys_watch' },
      { code: '601318', name: '中国平安', market: 1, group: 'sys_watch' },
      { code: '510300', name: '沪深300ETF', market: 1, kind: 'etf', group: 'sys_watch' },
      { code: '603369', name: '今世缘', market: 1, group: 'sys_hold' },
      { code: '600667', name: '太极实业', market: 1, group: 'sys_hold' },
      { code: '300378', name: '鼎捷数智', market: 0, group: 'sys_hold' },
      { code: '603893', name: '瑞芯微', market: 1, group: 'g_demo_stare' },
      { code: '603369', name: '今世缘', market: 1, group: 'g_demo_stare' }
    ]
  };

  function seedWatchlist() {
    S.groups = JSON.parse(JSON.stringify(DEMO.groups));
    S.stocks = JSON.parse(JSON.stringify(DEMO.stocks));
    S.activeGroupId = 'sys_watch';
    S.notes = { '603236': '演示备注：模组放量，盯高抛位' };
    S.selectedCode = '';
    try { localStorage.setItem(C.WATCHLIST_KEY, JSON.stringify({
      v: 5, ts: Date.now(), empty: false,
      groups: S.groups, activeGroupId: S.activeGroupId,
      stocks: S.stocks, notes: S.notes
    })); } catch (e) {}
  }

  /* —— 3b. 静态行情：价格 / 涨跌 / 行业 / 三列资金，全部手写 ——
     万为单位（与真实口径一致）：darkWan=主力资金(含暗盘)、mainWan=明盘、darkDeltaWan=暗盘 */
  var QUOTES = {
    '603236': { price: 87.37, chg: 3.29, industry: '通信设备',   main: 33100, dark: 54800, delta: 21600 },
    '603893': { price: 243.06, chg: 10.00, industry: '半导体',   main: 69900, dark: 99600, delta: 29700 },
    '601318': { price: 55.90, chg: 0.52,  industry: '保险',     main: 22500, dark: 24400, delta: 1948 },
    '510300': { price: 4.325, chg: 0.35,  industry: '沪深300',  main: null, dark: null, delta: null },
    '603369': { price: 35.10, chg: -1.12, industry: '酿酒行业',  main: -8600, dark: -12400, delta: -3800 },
    '600667': { price: 12.43, chg: 0.81,  industry: '半导体',   main: 5210, dark: 7380, delta: 2170 },
    '300378': { price: 33.72, chg: 2.05,  industry: '软件开发',  main: 15800, dark: 21400, delta: 5600 }
  };

  function populateAll() {
    var today = (R.Session && R.Session.sessionNow) ? R.Session.sessionNow() : '';
    /* 名称以观察池（S.stocks）为准：首次填充时 quotesMap 还是空的，
       不能拿 code 占位 —— 占了位就永远不会再被真实名字覆盖。 */
    var nameOf = function (code) {
      for (var i = 0; i < (S.stocks || []).length; i++) if (S.stocks[i].code === code) return S.stocks[i].name;
      return code;
    };
    Object.keys(QUOTES).forEach(function (code) {
      var d = QUOTES[code];
      var hasFlow = d.main !== null;
      S.quotesMap[code] = {
        code: code, name: nameOf(code),
        market: R.marketId(code),
        price: d.price, priceFresh: true,
        preClose: +(d.price / (1 + d.chg / 100)).toFixed(3),
        open: d.price, high: d.price, low: d.price,
        changePct: d.chg, changeAmt: +(d.price - d.price / (1 + d.chg / 100)).toFixed(3),
        volume: 86400, amount: d.price * 86400 * 100,
        turnover: hasFlow ? +(3.5 + d.chg).toFixed(2) : 0,
        volRatio: 1.24, circMV: 4.8e10,
        industry: d.industry,
        mainWan: d.main, darkWan: d.dark, darkDeltaWan: d.delta,
        mainFlowFresh: hasFlow, amountFresh: true, volRatioFresh: true, volumeFresh: true,
        superWan: hasFlow ? Math.round(d.main * 0.52) : undefined,
        bigWan: hasFlow ? Math.round(d.main * 0.31) : undefined,
        medWan: hasFlow ? Math.round(d.main * 0.10) : undefined,
        smallWan: hasFlow ? Math.round(d.main * 0.07) : undefined,
        dataDay: today, quoteTs: Math.floor(Date.now() / 1000), staleDay: false
      };
      /* 卡片「主力资金」标签要显示真值口径（不带 ·估） */
      if (hasFlow) {
        S.darkTruth = S.darkTruth || {};
        S.darkTruth[code] = {
          date: today,
          m7: d.main * 1e4, m8: d.dark * 1e4,
          samples: [{ slot: 0, v: d.dark * 1e4 }]
        };
      }
    });

    /* 顶栏四枚胶囊 + 概览两市卡 */
    S.mktFlowYi = 128.6;
    S.mktBreadth = { adv: 3120, dec: 1880, flat: 342 };
    S.mktVolInfo = { ratio: 1.12, deltaYi: 1862, prog: 0.62, curSlot: 150, totalAmtYi: 17650, totalVol: 0, avgVol5d: 0, dayOK: true, dataDay: today };

    /* 概览页 9 项全球指标（shape 与 macro-quotes 一致：{p, pct, chg}） */
    S.macroQuotes = S.macroQuotes || {};
    var MQ = {
      nq:    { p: 24880.25, pct: 0.86, chg: 212.5 },
      kospi: { p: 2540.12, pct: -0.86, chg: -22.01 },
      n225:  { p: 39480.5, pct: 1.35, chg: 526.4 },
      twii:  { p: 22841.7, pct: -0.42, chg: -96.3 },
      a50:   { p: 13420.0, pct: 0.31, chg: 41.5 },
      dxy:   { p: 103.42, pct: -0.18, chg: -0.19 },
      brent: { p: 72.86, pct: 1.24, chg: 0.89 },
      avg:   { p: 21.86, pct: 0.64, chg: 0.14 },
      vix:   { p: 14.28, pct: -3.2, chg: -0.47 }
    };
    Object.keys(MQ).forEach(function (k) { S.macroQuotes[k] = MQ[k]; });

    /* 日线副图（波段信号灯 / BOLL）共用同一份缓存：按每只票生成 200 根前复权假日线，
       用真实指标函数算出结果塞进 waveCache。txDayK 也在下面短路成同一份数据，
       这样验收期两个副图都出图，又完全不发网络请求。 */
    seedDayK();
  }

  function seedDayK() {
    if (!R.WaveInd || !R.Api) return;
    S.waveCache = S.waveCache || {};
    var codes = Object.keys(QUOTES);
    codes.forEach(function (code, ci) {
      var q = QUOTES[code], seed = 0, z;
      for (z = 0; z < code.length; z++) seed += code.charCodeAt(z);
      var base = q.price / (1 + q.chg / 100) * (0.84 + (ci % 4) * 0.02);
      var bars = [];
      /* 确定性伪随机（同一只票每次刷新都一样）：真实日线是随机游走，不是正弦叠加。
         正弦叠加有两个致命副作用——60 根内价格被拉成单向趋势，会把 BOLL 副图
         纵向 range 撑到 55%、单根蜡烛压成 1px；周期项还会和 KDJ 的 9 日窗口共振，
         把波段信号灯画成一串规律性跳水尖峰。随机游走两头都自然。 */
      var rnd = function (n) { var x = Math.sin((n + seed) * 12.9898) * 43758.5453; return x - Math.floor(x); };
      for (var i = 0; i < 200; i++) {
        var t = i + seed;
        var c = i === 0 ? base
          : bars[i - 1].c * (1 + (rnd(i) - 0.5) * 0.035 + 0.0007 + 0.0006 * Math.sin(t / 25));
        var o = i ? bars[i - 1].c : c * (1 - rnd(i + 7) * 0.01);
        var dt = new Date(); dt.setDate(dt.getDate() - (199 - i));
        bars.push({
          d: dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0'),
          o: o, c: c, h: Math.max(o, c) * 1.012, l: Math.min(o, c) * 0.988,
          v: 600000 + 500000 * Math.abs(Math.sin(t / 6))
        });
      }
      var res = R.WaveInd.compute(bars);
      S.waveCache[code] = {
        bars: bars, ind: res.ind, wave: res.wave, macd: res.macd, ready: res.ready,
        ts: Date.now(), lastDate: bars[bars.length - 1].d
      };
    });
    var origDayK = R.Api.txDayK;
    R.Api.txDayK = function (sym, n) {
      var code = String(sym || '').replace(/^(sh|sz|bj)/, '');
      var ent = S.waveCache[code];
      if (!ent) return origDayK ? origDayK(sym, n) : Promise.resolve(null);
      var rows = ent.bars.map(function (b) { return [b.d, b.o, b.c, b.h, b.l, b.v]; });
      var box = {}; box[String(sym || '').toLowerCase()] = { qfqday: rows };
      return Promise.resolve({ data: box });
    };
  }

  /* 演示搜索：按名称 / 代码前缀在演示池里挑，保证「已添加」态也能看到 */
  function search(q) {
    var kw = String(q || '').trim().toLowerCase();
    var seen = {}, out = [];
    DEMO.stocks.forEach(function (s) {
      if (seen[s.code]) return;
      if (kw && s.name.toLowerCase().indexOf(kw) < 0 && s.code.indexOf(kw) < 0) return;
      seen[s.code] = 1;
      out.push({ code: s.code, name: s.name, market: s.market, kind: s.kind || '' });
    });
    return out;
  }

  function ensureStock(stk) { /* 演示模式没有分时序列，展开卡片显示「加载中」占位即可 */ }

  R.MockData = {
    seedWatchlist: seedWatchlist,
    populateAll: populateAll,
    ensureStock: ensureStock,
    search: search
  };

  /* —— 2. 总开关：放在文件尾，整页加载顺序里它先于 main.js 执行 —— */
  C.USE_MOCK_DATA = true;
})(window.Radar);
