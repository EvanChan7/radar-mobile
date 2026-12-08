/* ============================================================
   data/eastmoney-api.js · 东方财富接口封装
   只负责「拼参数 + 交给网关发请求」，不解析数据（解析在 series-builder.js）。
   想换数据源或调整请求参数，只改这个文件。

   2026-11-24：每个请求同时给出两条通道
     · 直连 URL（老路径：JSONP <script>，file:// 打开 / 老服务在跑时用）
     · 中转参数 { k, q }（新路径：本地服务 /api/quote，同源、有缓存、毫秒级返回）
   走哪条由 request-guard.js 决定（proxyOk），这里不做判断 —— 页面代码不用改。
   ============================================================ */
(function (R) {
  'use strict';
  var C = R.Config, G = R.Guard;

  /* 观察池快照字段：价格 / 成交 / 五档净额 f62,f66,f72,f78,f84 / 五档净占比 f184,f69,f75,f81,f87
     f100 = 所属行业板块名（2026-12-08 加：卡片换手率下架后改展示行业） */
  var SNAP_FIELDS = 'f2,f3,f4,f5,f6,f8,f10,f12,f13,f14,f15,f16,f17,f18,f20,f21,f62,f66,f69,f72,f75,f78,f81,f84,f87,f100,f124,f184';
  var TREND_F1 = 'f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13';
  var TREND_F2 = 'f51,f52,f53,f54,f55,f56,f57,f58';
  var HOST_PUSH2 = 'https://push2.eastmoney.com';
  var HOST_HIS = 'https://push2his.eastmoney.com'; // 历史资金流接口入口；与 push2 同属东财供应商，不作独立故障切换
  var HOST_DARK = 'https://quotederivates.eastmoney.com'; // 暗盘榜单（CORS 全开 + 支持 code 单只过滤与 JSONP）

  /* opts 是调用方传进来的对象：复制一份再挂 proxy，免得同一个 opts 被复用后串味 */
  function safeQueryEncode(value) {
    return encodeURIComponent(String(value == null ? '' : value)).replace(/[!'()*]/g, function (c) {
      return '%' + c.charCodeAt(0).toString(16).toUpperCase();
    });
  }

  function withProxy(opts, k, q) {
    var out = {}, key;
    for (key in (opts || {})) if (Object.prototype.hasOwnProperty.call(opts, key)) out[key] = opts[key];
    out.proxy = { k: k, q: q };
    return out;
  }

  /* 腾讯行情 → 东财 ulist 的同构 JSON。
     东财对「本地 http 页面」的跨站脚本请求偶尔会掐断，服务端也会 RST；这条兜底只填
     价格 / 量 / 换手等基础字段，资金流 f62..f87 置 '-'，ingestSnapshots 会沿用上一轮的值。 */
  function txToEm(txt) {
    var diff = [];
    String(txt || '').split('\n').forEach(function (line) {
      var i = line.indexOf('="');
      if (i < 0) return;
      var f = line.slice(i + 2).replace(/";?\s*$/, '').split('~');
      var code = String(f[2] || '').replace(/\D/g, '');
      if (code.length !== 6) return;
      var vendorSym = line.slice(0, i).replace(/^v_/, '').trim().toLowerCase();
      var marketId = vendorSym.indexOf('sh') === 0 ? 1 : (vendorSym.indexOf('bj') === 0 ? 2 : 0);
      var num = function (k) { var v = parseFloat(f[k]); return isNaN(v) ? '-' : v; };
      var yi = function (k) { var v = parseFloat(f[k]); return isNaN(v) ? '-' : v * 1e8; };
      var fn = function (k) { var v = parseFloat(f[k]); return isNaN(v) ? 0 : v; };
      /* 提取腾讯盘口五档（买一~买五 / 卖一~卖五），用于 9:15-9:25 竞价承接与挂单压力分析。
         腾讯 47/48 位是**交易所口径的涨跌停价**（ST / 新股 / 北交所都准），44 位是流通市值(亿)，
         一并带上：竞价模型判「一字 / 涨停开盘」和算封单强度都要用，不能靠自己按幅度推。 */
      var bid = [], ask = [], bi, rb = 0, rs = 0;
      for (bi = 0; bi < 5; bi++) {
        bid.push({ p: fn(9 + bi * 2), v: fn(10 + bi * 2) });
        ask.push({ p: fn(19 + bi * 2), v: fn(20 + bi * 2) });
        rb += bid[bi].v; rs += ask[bi].v;
      }
      var bid1P = bid[0].p, bid1V = bid[0].v, ask1P = ask[0].p, ask1V = ask[0].v;
      /* 腾讯第 30 位是「行情时间」yyyyMMddHHmmss（北京时间）。转成东财 f124 同口径的秒级时间戳，
         上层的「数据归属交易日」校验才能对这条兜底通道同样生效 —— 否则盘前腾讯给的也是
         上一交易日收盘价，会被当成今天的涨跌展示。 */
      var tag = String(f[30] || '').trim(), f124 = '-';
      if (/^\d{14}$/.test(tag)) {
        f124 = Math.floor(Date.UTC(+tag.slice(0, 4), +tag.slice(4, 6) - 1, +tag.slice(6, 8),
          +tag.slice(8, 10) - 8, +tag.slice(10, 12), +tag.slice(12, 14)) / 1000);
      }
      diff.push({
        f2: num(3), f3: num(32), f4: num(31), f5: num(36), f6: (f[37] !== undefined && !isNaN(parseFloat(f[37]))) ? parseFloat(f[37]) * 10000 : '-',
        /* 名称留空：GBK 解码偶尔会把中文弄乱，ingestSnapshots 会沿用观察池里已有的名字 */
        f8: num(38), f10: num(49), f12: code, f13: marketId, f14: '',
        f15: num(33), f16: num(34), f17: num(5), f18: num(4),
        f20: yi(45), f21: yi(44),
        f62: '-', f66: '-', f69: '-', f72: '-', f75: '-', f78: '-', f81: '-', f84: '-', f87: '-', f184: '-',
        f124: f124,
        _txBook: {
          bid1P: bid1P, bid1V: bid1V, bidSum3: bid[0].v + bid[1].v + bid[2].v,
          ask1P: ask1P, ask1V: ask1V, askSum3: ask[0].v + ask[1].v + ask[2].v,
          bid: bid, ask: ask, rb: rb, rs: rs,
          limitUp: fn(47), limitDown: fn(48), circMV: fn(44) * 1e8, vwap: fn(51),
          outer: fn(7), inner: fn(8),
          timeTag: tag
        }
      });
    });
    return diff.length ? { data: { total: diff.length, diff: diff } } : null;
  }

  /* 独立模式：腾讯行情是 GBK 脚本（v_sh600930="..."），直接 <script> 加载后读全局变量。
     中文名会被页面编码弄乱，但我们只用数字，f14 本来就留空。 */
  function txScript(syms) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      var timer = setTimeout(function () { cleanup(); reject(new Error('tx timeout')); }, 6000);
      function cleanup() {
        clearTimeout(timer);
        if (s.parentNode) s.parentNode.removeChild(s);
      }
      s.onload = function () {
        cleanup();
        var txt = syms.map(function (y) {
          var v = window['v_' + y];
          return typeof v === 'string' ? 'v_' + y + '="' + v + '"' : '';
        }).filter(Boolean).join('\n');
        var json = txToEm(txt);
        if (json) resolve(json); else reject(new Error('tx empty'));
      };
      s.onerror = function () { cleanup(); reject(new Error('tx load error')); };
      s.src = 'https://qt.gtimg.cn/q=' + syms.join(',') + '&_=' + Date.now();
      document.head.appendChild(s);
    });
  }

  R.Api = {
    /* 当前走的是不是本地中转（界面上「数据来源」提示、以及分时刷新间隔都用它） */
    transport: function () { return !!(G.proxyOk && !G.proxyDead); },

    /* 观察池批量快照（一次请求覆盖所有股票） */
    snapshots: function (secids, opts) {
      var q = 'fltt=2&invt=2&fields=' + SNAP_FIELDS + '&secids=' + secids + '&ut=' + C.EM_UT;
      return G.schedule('ulist_snap_' + String(secids).split(',').sort().join(','), function () {
        return HOST_PUSH2 + '/api/qt/ulist.np/get?' + q + '&_=' + Date.now();
      }, 'cb', withProxy(opts, 'snap', q));
    },

    /* 东财快照失败时的腾讯兜底：一次拿回所有股票的基础行情（价格 / 量 / 换手 / 市值）。
       独立运行时用 <script> 直接加载腾讯（腾讯不拦跨站脚本）；有数据中枢时走 /hub/fetch。 */
    snapshotsTx: function (codes) {
      if (!codes || !codes.length) return Promise.reject(new Error('no tx fallback'));
      var syms = codes.map(function (c) {
        var x = String(c || '').trim();
        if (/^(sh|sz|bj)\d{6}$/i.test(x)) return x.toLowerCase();
        return R.marketPrefix(x).toLowerCase() + x;
      });
      var H = window.TLensHub;
      if (!H || !H.on) return txScript(syms);
      return H.fetch('https://qt.gtimg.cn/q=' + syms.join(','), { prio: 'normal' }).then(function (r) {
        if (!r.ok) throw new Error('tx http ' + r.status);
        return r.arrayBuffer();
      }).then(function (buf) {
        var txt;
        try { txt = new TextDecoder('gbk').decode(buf); } catch (e) { txt = new TextDecoder('utf-8').decode(buf); }
        var json = txToEm(txt);
        if (!json) throw new Error('tx empty');
        return json;
      });
    },

    /* 腾讯近 N 日指数/个股日K（走 web.ifzq.gtimg.cn，零东财配额，用于算 5 日均量 / 昨日成交量） */
    txDayK: function (sym, bars) {
      var n = bars || 10;
      var url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=' + encodeURIComponent(sym) + ',day,,,' + n + ',qfq';
      var H = window.TLensHub;
      if (H && H.on && H.eligible(url)) return H.json(url, { prio: 'low', timeout: 7000 });
      var ctl = ('AbortController' in window) ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 7000);
      return fetch(url, { cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined })
        .then(function (r) { clearTimeout(timer); if (!r.ok) throw new Error('tx dayk ' + r.status); return r.json(); })
        .catch(function (e) { clearTimeout(timer); throw e; });
    },

    /* 分时价格 / 成交量 / 均价只请求主入口，不把 push2his 当成独立供应商备用。
       同一上游限流时跨子域名补发只会增加请求；旧分时由序列缓存继续展示。 */
    trends: function (secid, code, opts) {
      var q = 'secid=' + secid + '&fields1=' + TREND_F1 + '&fields2=' + TREND_F2 +
        '&iscr=0&ndays=1&ut=' + C.EM_UT_TRENDS;
      return G.schedule('trends2_' + code, function () {
        return HOST_PUSH2 + '/api/qt/stock/trends2/get?' + q + '&_=' + Date.now();
      }, 'cb', withProxy(opts, 'trends', q));
    },

    /* 1 分钟 K 线（近 500 根，约 2 个交易日，用于 1 分图及指标预热） */
    kline1m: function (secid, code, opts) {
      var q = 'secid=' + secid + '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58&klt=1&fqt=1&end=20500101&lmt=500&ut=' + C.EM_UT;
      return G.schedule('kline1m_' + code, function () {
        return HOST_PUSH2 + '/api/qt/stock/kline/get?' + q + '&_=' + Date.now();
      }, 'cb', opts);
    },

    /* 腾讯分时直连兜底（纯前端 CORS 请求 web.ifzq.gtimg.cn） */
    trendsTx: function (code, symOverride) {
      var sym = (symOverride || ((R.marketPrefix(code) || '') + code)).toLowerCase();
      var url = 'https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=' + encodeURIComponent(sym);
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 5000);
      return fetch(url, { cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctrl ? ctrl.signal : undefined })
        .then(function (r) {
          clearTimeout(timer);
          if (!r.ok) throw new Error('tx ' + r.status);
          return r.json();
        })
        .then(function (j) {
          var node = j && j.data && j.data[sym];
          var d = node && node.data;
          var rows = d && d.data;
          if (!Array.isArray(rows) || !rows.length) throw new Error('tx empty');
          var rawDate = String(d.date || '');
          var dateStr = rawDate.length === 8 ? (rawDate.slice(0, 4) + '-' + rawDate.slice(4, 6) + '-' + rawDate.slice(6, 8)) : '';
          var qt = node.qt && node.qt[sym];
          var preClose = qt && parseFloat(qt[4]) || 0;
          var prevVol = 0, prevAmt = 0, trends = [];
          for (var i = 0; i < rows.length; i++) {
            var p = String(rows[i]).trim().split(/\s+/);
            if (p.length < 2) continue;
            var hhmm = p[0].length === 4 ? (p[0].slice(0, 2) + ':' + p[0].slice(2, 4)) : p[0];
            var px = parseFloat(p[1]) || 0;
            var cumVol = parseFloat(p[2]) || 0;
            var cumAmt = parseFloat(p[3]) || 0;
            var vol = Math.max(0, cumVol - prevVol);
            var amt = Math.max(0, cumAmt - prevAmt);
            prevVol = cumVol; prevAmt = cumAmt;
            var avg = (cumVol > 0 && cumAmt > 0) ? (cumAmt / (cumVol * 100)) : px;
            var ts = dateStr ? (dateStr + ' ' + hhmm) : hhmm;
            trends.push([ts, px, px, px, px, vol, amt, avg].join(','));
          }
          if (!trends.length) throw new Error('tx empty');
          return { data: { preClose: preClose, trends: trends } };
        })
        .catch(function (e) { clearTimeout(timer); throw e; });
    },

    /* 大盘指数 2 日分时（用于算沪深两市较昨日同刻放量/缩量金额）。
       必须走 push2his：push2 的 trends2 即使 ndays=2 也只回当天一天（实测 241 根），
       昨日那一日缺失 → splitTwoDaysAmt 拿不到前一日累计额 → deltaYi 恒为空，
       概览卡片大数字和顶栏放量胶囊会一起变成「-」，只剩小字里的当日成交总额。
       push2his 同样支持 JSONP，ndays=2 实测回 482 根 / 两个交易日。 */
    marketTrends: function (secid, tag) {
      var q = 'secid=' + secid + '&fields1=' + TREND_F1 + '&fields2=' + TREND_F2 +
        '&iscr=0&ndays=2&ut=' + C.EM_UT_TRENDS;
      return G.schedule('mkt_trends_' + tag, function () {
        return HOST_HIS + '/api/qt/stock/trends2/get?' + q + '&_=' + Date.now();
      /* 大盘指数的失败不能拖累个股：单独占一个作用域，冷却只管自己 */
      }, 'cb', { priority: 'low', tag: tag, scope: 'mkt' });
    },

    /* 沪深两市实时大盘概览（获取两市主力净流入 f62 及上涨下跌平盘家数 f104/f105/f106）
       f124 = 这条行情最后更新时间，前端据此判断是不是「今天的」数据：
       开盘前东财会原样返回上一交易日收盘快照，不校验就会把昨天的资金当今天展示。 */
    marketOverview: function () {
      var q = 'fltt=2&invt=2&fields=f2,f3,f6,f12,f62,f104,f105,f106,f124&secids=1.000001,0.399001&ut=' + C.EM_UT;
      return G.schedule('mkt_overview', function () {
        return HOST_PUSH2 + '/api/qt/ulist.np/get?' + q + '&_=' + Date.now();
      }, 'cb', { priority: 'low', scope: 'mkt' });
    },

    /* 分钟级五档资金流（累计净额） */
    minuteFlow: function (secid, code, opts) {
      var q = 'lmt=0&klt=1&secid=' + secid +
        '&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63&ut=' + C.EM_UT;
      return G.schedule('minfflow_' + code, function () {
        return HOST_PUSH2 + '/api/qt/stock/fflow/kline/get?' + q + '&_=' + Date.now();
      }, 'cb', withProxy(opts, 'fflow', q));
    },

    /* 盘后日线资金流：净额 f52–f56、净占比 f57–f61、收盘价 f62、涨跌幅 f63 */
    dayFlow: function (secid, code, opts) {
      var q = 'lmt=' + C.DAY_FLOW_LIMIT + '&klt=101&secid=' + secid +
        '&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65&ut=' + C.EM_UT;
      return G.schedule('dayfflow_' + code, function () {
        return HOST_HIS + '/api/qt/stock/fflow/daykline/get?' + q + '&_=' + Date.now();
      }, 'cb', withProxy(opts, 'dayflow', q));
    },

    /* 暗盘真值：东财榜单接口 CORS 全开且支持 JSONP，静态部署也能直连取真值。
       以前静态版直接返回 null → 全部走 DarkModel 客户端估算，那个「成交额×涨幅」模型
       在大振幅个股上量纲会爆炸（荣联科技估出 -31亿，真值只有 -1754万），属于严重误报。
       现在：本地服务模式仍走 /api/dark（服务端有采样序列、缓存更优）；静态模式逐只 JSONP。
       返回结构统一为 {ok,date,today,items:{code:{an,m7,m8,ts}},series}，交给 Series.ingestDark。 */
    dark: function (codes) {
      if (!codes || !codes.length) return Promise.resolve(null);
      var ymd = String(R.Time.todayYmd() || '').replace(/-/g, '');
      if (!/^\d{8}$/.test(ymd)) return Promise.resolve(null);

      /* 单只过滤时 market 只分沪/其它（北交所用 0 才命中），与 dark_feed.single_market_of 一致 */
      function marketOf(code) {
        if (code.charAt(0) === '6' || code.charAt(0) === '5') return '1';
        if (code.charAt(0) === '9' && code.charAt(1) !== '2') return '1';
        return '0';
      }
      var tasks = codes.map(function (code) {
        if (!/^\d{6}$/.test(code)) return Promise.resolve(null);
        var q = 'version=100&date=' + ymd + '&NumPerPage=100&sortflag=6&desc=1&market=' + marketOf(code) +
          '&label=' + safeQueryEncode('个股') + '&StartPage=1&code=' + code;
        return G.schedule('dark_' + code, function () {
          return HOST_DARK + '/datacenter/darktrade?' + q + '&_=' + Date.now();
        }, 'cb', { priority: 'low', scope: 'dark', lane: 'dark' }).then(function (j) {
          if (!j || j.errid !== 0 || !j.data || !j.data.length) return null;
          var row = null;
          for (var i = 0; i < j.data.length; i++) {
            if (String(j.data[i]['4'] || '').replace(/\D/g, '') === code) { row = j.data[i]; break; }
          }
          if (!row) return null;
          var num = function (v) { var n = +v; return isFinite(n) ? n : 0; };
          /* 字段 6=暗盘资金(元) 7=明盘(元) 8=含暗盘(元)，东财实测 8 == 6 + 7（400/400 样本） */
          return { code: code, an: num(row['6']), m7: num(row['7']), m8: num(row['8']),
            ts: Date.now(), date: String(j['1'] || ymd) };
        }).catch(function () { return null; });
      });
      return Promise.all(tasks).then(function (rows) {
        var items = {}, date = '', any = false;
        rows.forEach(function (r) {
          if (!r) return;
          items[r.code] = { an: r.an, m7: r.m7, m8: r.m8, ts: r.ts };
          date = r.date; any = true;
        });
        if (!any) return null;
        return { ok: true, date: date, today: date === ymd, items: items, series: {} };
      });
    },

    /* 按名称 / 代码搜索股票（用户打字触发，低频；本地服务模式也纳入东财统一闸门） */
    search: function (input) {
      var q = 'input=' + safeQueryEncode(input) + '&type=14&token=' + safeQueryEncode(C.SEARCH_TOKEN) + '&count=5';
      var url = 'https://searchapi.eastmoney.com/api/suggest/get?' + q;
      return G.schedule('search_' + input, function () {
        return url + '&_=' + Date.now();
      }, 'cb', withProxy({ priority: 'high' }, 'search', q));
    }
  };
})(window.Radar);
