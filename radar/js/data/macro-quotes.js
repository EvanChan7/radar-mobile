/* ============================================================
   data/macro-quotes.js · 概览页 9 项全球与 A 股核心指标行情聚合
   · 对齐 market 项目口径（无迷你图，纯数据展示）：
     纳指100期货 / 韩国综合指数 / 日经225 / 台湾加权指数 /
     富时中国 A50 / 美元指数(DXY) / 布伦特原油 / A股平均股价 / VIX恐慌指数
   · Mock 模式下直接跳过网络请求
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, C = R.Config;

  /* swapPct：卡片主数字显示涨跌幅、副行显示点位（指数类看涨跌幅更直观）。
     美元指数 / 布伦特原油 / VIX 保持主数字为点位，不参与对换。 */
  var ITEMS = [
    { key: 'nq',    title: '纳指100期货', tag: 'NQ1!',    em: '103.NQ00Y', tv: ['CME_MINI:NQ1!', 'NASDAQ:NDX'], swapPct: true },
    { key: 'kospi', title: '韩国综合指数', tag: 'KOSPI',  em: '100.KS11',  tv: ['KRX:KOSPI', 'TVC:KOSPI'], swapPct: true },
    { key: 'n225',  title: '日经225',     tag: 'N225',    em: '100.N225',  tv: ['TVC:NI225'], emFirst: true, swapPct: true },
    { key: 'twii',  title: '台湾加权指数', tag: 'TWII',   em: '100.TWII',  tv: ['TVC:TWII'], emFirst: true, swapPct: true },
    { key: 'a50',   title: '富时中国 A50', tag: 'A50期指', em: '104.CN00Y', tv: ['SGX:CN1!', 'TVC:CN1!'], swapPct: true },
    { key: 'dxy',   title: '美元指数（DXY）', tag: 'DXY', kind: 'dxy' },
    { key: 'brent', title: '布伦特原油',   tag: 'UKOIL',  em: '112.B00Y',  tv: ['ICEEUR:BRN1!', 'TVC:UKOIL'] },
    { key: 'avg',   title: 'A股平均股价',  tag: '800005', unit: '元', em: '47.800005', swapPct: true },
    { key: 'vix',   title: 'VIX恐慌指数',  tag: 'VIX',    kind: 'vix' }
  ];

  var busy = false, lastFetch = 0;

  function fetchJson(url, opts) {
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 5500);
    return fetch(url, Object.assign({ cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctrl ? ctrl.signal : undefined }, opts || {}))
      .then(function (r) { clearTimeout(timer); if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .catch(function (e) { clearTimeout(timer); throw e; });
  }

  function fetchEmUlist(secids) {
    var q = 'fltt=2&invt=2&fields=f2,f3,f4,f12,f13,f18&secids=' + encodeURIComponent(secids.join(',')) + '&ut=' + (C.EM_UT || 'b2884a393a59ad64002292a3e90d46a5');
    if (R.Guard && R.Guard.schedule) {
      return R.Guard.schedule('macro_em_ulist', function () {
        return 'https://push2.eastmoney.com/api/qt/ulist.np/get?' + q + '&_=' + Date.now();
      }, 'cb', { priority: 'low' });
    }
    return Promise.resolve(null);
  }

  function fetchTvScan(tickers) {
    return fetchJson('https://scanner.tradingview.com/global/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbols: { tickers: tickers, query: { types: [] } }, columns: ['close', 'change', 'change_abs'] })
    }).then(function (res) {
      var map = {};
      ((res && res.data) || []).forEach(function (row) {
        if (row && Array.isArray(row.d)) {
          map[row.s] = { p: parseFloat(row.d[0]), pct: parseFloat(row.d[1]), chg: parseFloat(row.d[2]) };
        }
      });
      return map;
    });
  }

  function fetchCnbc(sym) {
    var url = 'https://quote.cnbc.com/quote-html-webservice/quote.htm?symbols=' + encodeURIComponent(sym) + '&requestMethod=quick&noform=1&partnerId=2&fund=1&exthrs=1&output=json';
    return fetchJson(url).then(function (res) {
      var q = res && res.QuickQuoteResult && res.QuickQuoteResult.QuickQuote && res.QuickQuoteResult.QuickQuote[0];
      var p = parseFloat(q && q.last);
      return (p > 0) ? { p: p, pct: parseFloat(q.change_pct) || 0, chg: parseFloat(q.change) || 0 } : null;
    });
  }

  function fetchDxySina() {
    return new Promise(function (resolve, reject) {
      var VAR = '_mktDxyMob';
      var s = document.createElement('script');
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; cleanup(); reject(new Error('timeout')); } }, 7000);
      function cleanup() { clearTimeout(t); if (s.parentNode) s.parentNode.removeChild(s); }
      s.charset = 'gbk';
      s.onload = function () {
        if (done) return;
        done = true; cleanup();
        var raw = window[VAR];
        try { delete window[VAR]; } catch (e) { window[VAR] = undefined; }
        if (typeof raw !== 'string') { reject(new Error('empty')); return; }
        var chunks = raw.split('|').filter(Boolean);
        if (chunks.length < 2) { reject(new Error('short')); return; }
        var a = chunks[chunks.length - 1].split(','), b = chunks[chunks.length - 2].split(',');
        var c = parseFloat(a[4]), prev = parseFloat(b[4]);
        if (!(c > 0) || !(prev > 0)) { reject(new Error('bad')); return; }
        resolve({ p: c, pct: ((c - prev) / prev) * 100, chg: c - prev });
      };
      s.onerror = function () { if (!done) { done = true; cleanup(); reject(new Error('err')); } };
      s.src = 'https://vip.stock.finance.sina.com.cn/forex/api/jsonp.php/var%20' + VAR + '=/NewForexService.getDayKLine?symbol=DINIW';
      document.head.appendChild(s);
    });
  }

  function refresh(force) {
    if (C.USE_MOCK_DATA) return Promise.resolve();
    if (busy || (!force && Date.now() - lastFetch < 45000)) return Promise.resolve();
    busy = true;
    lastFetch = Date.now();
    S.macroQuotes = S.macroQuotes || {};

    var emSecids = [];
    var tvTickers = [];
    ITEMS.forEach(function (it) {
      if (it.em) emSecids.push(it.em);
      if (it.tv) it.tv.forEach(function (sym) { if (tvTickers.indexOf(sym) < 0) tvTickers.push(sym); });
    });

    var pEm = fetchEmUlist(emSecids).catch(function () { return null; });
    var pTv = fetchTvScan(tvTickers).catch(function () { return null; });
    var pVix = fetchCnbc('.VIX').catch(function () { return null; });
    var pDxy = fetchDxySina().catch(function () { return fetchCnbc('.DXY').catch(function () { return null; }); });

    return Promise.all([pEm, pTv, pVix, pDxy]).then(function (res) {
      var emMap = {};
      var diff = res[0] && res[0].data && res[0].data.diff;
      if (Array.isArray(diff)) {
        diff.forEach(function (d) {
          if (d && d.f12 !== undefined) {
            emMap[(d.f13 + '.' + d.f12).toUpperCase()] = d;
            emMap[String(d.f12).toUpperCase()] = d;
          }
        });
      }
      var tvMap = res[1] || {};
      var vixQ = res[2], dxyQ = res[3];

      ITEMS.forEach(function (it) {
        var q = null;
        if (it.kind === 'vix') q = vixQ;
        else if (it.kind === 'dxy') q = dxyQ;
        else {
          var emD = emMap[(it.em || '').toUpperCase()] || (it.em && emMap[it.em.split('.')[1].toUpperCase()]);
          var emQ = (emD && parseFloat(emD.f2) > 0) ? { p: parseFloat(emD.f2), pct: parseFloat(emD.f3) || 0, chg: parseFloat(emD.f4) || 0 } : null;
          var tvQ = null;
          if (it.tv) {
            for (var i = 0; i < it.tv.length; i++) {
              if (tvMap[it.tv[i]] && tvMap[it.tv[i]].p > 0) { tvQ = tvMap[it.tv[i]]; break; }
            }
          }
          q = it.emFirst ? (emQ || tvQ) : (tvQ || emQ);
        }
        if (q && q.p > 0) S.macroQuotes[it.key] = q;
      });
      if (R.Overview && R.Overview.render) R.Overview.render();
      if (R.HoldPnl && R.HoldPnl.render) R.HoldPnl.render();
    }).then(function () { busy = false; }, function () { busy = false; });
  }

  R.MacroQuotes = { ITEMS: ITEMS, refresh: refresh };
})(window.Radar);
