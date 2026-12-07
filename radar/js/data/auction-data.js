/* ============================================================
   data/auction-data.js · 竞价模型 v3 的数据源层
   ------------------------------------------------------------
   数据分工（互为兜底，不互相冒充）：

   ① 东方财富 push2（**实时主源**，个股快照 / 资金流 / 指数开盘）
      由 main.js 每约 6 秒批量拉取；本文件仅负责低频日线及历史数据派生。

   ② 腾讯 qt.gtimg.cn（**实时兜底**，仅在东财主快照失败且退避窗口允许时启用）
     · 实测 `access-control-allow-origin: *` → 可以直接 fetch（GBK 解码），
       比 <script> 注入更稳（不会污染全局、失败可超时控制）；仍保留 script 兜底。
     · 关键字段：3 现价 / 4 昨收 / 5 今开 / 6 成交量(手) / 9–18 买一~五(价,量) /
       19–28 卖一~五(价,量) / 30 时间戳 yyyyMMddHHmmss / 37 成交额(万) /
       44 流通市值(亿) / 47 涨停价 / 48 跌停价 / 49 量比 / 51 均价。
     · **47/48 是交易所口径的涨跌停价**（ST / 新股 / 北交所都准），优先于本地按幅度推算。

   ③ 腾讯 web.ifzq.gtimg.cn 日线（**历史主源**）
     · `param=sh600000,day,,,65,qfq` → qfqday（前复权）；`,day,,,65,` → day（不复权）。
     · 行格式 [日期, 开, 收, 高, 低, 量(手)]，**没有成交额**（amt3 只能估算）。
     · 涨停 / 连板 / 昨日形态必须用**不复权**（除权会把涨停价算错）；
       均线 / 60 日位置 / 5 日涨幅在检测到除权缺口时改用**前复权**。

   ④ 新浪 quotes.sina.cn（**历史兜底**）
     · `hq.sinajs.cn` 实测对非新浪 Referer 一律 403，浏览器里不能用；
       但 `quotes.sina.cn/cn/api/jsonp_v2.php/...getKLineData` 无 Referer 校验，可 JSONP。
     · volume 单位是**股**，要 /100 才是手。

   ⑤ 盘口说明：东财 UList 主快照不提供经验证的五档盘口；腾讯兜底解析保留盘口原始字段，
     但 CFG.E5.enabled 默认关闭。只有完成文档 §3.5(c) 实测后，才允许盘口参与分类与评分。
   ============================================================ */
(function (R) {
  'use strict';
  var CFG = R.AuctionCfg;
  var K = CFG.KEYS;

  var histMem = { day: '', map: {} };
  var histLoaded = false;
  var histRetryMem = { day: '', map: {} }, histRetryLoaded = false;
  var histQueue = [], histActive = 0, histInflight = {};
  var idxMap = {};                       // sym -> { open, pc, pct, ts }
  var lastRaw = {};                      // sym -> 最近一次原始行（探针用）

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function round2(x) { return Math.round(x * 100) / 100; }

  /* ---------------- 腾讯实时：批量快照 ---------------- */
  /* 解析一行 v_sh600000="..."；返回 null 表示这一行不可用 */
  function parseTxLine(sym, body) {
    var f = String(body || '').split('~');
    if (f.length < 35) return null;
    var code = String(f[2] || '').replace(/\D/g, '');
    var tag = String(f[30] || '').trim();
    var bid = [], ask = [], i;
    for (i = 0; i < 5; i++) {
      bid.push({ p: num(f[9 + i * 2]), v: num(f[10 + i * 2]) });
      ask.push({ p: num(f[19 + i * 2]), v: num(f[20 + i * 2]) });
    }
    /* 成交额：f35 是 "价/量(手)/额(元)"，f37 是万元。两个都取，优先 f35 */
    var amt = 0;
    var p35 = String(f[35] || '').split('/');
    if (p35.length >= 3) amt = num(p35[2]);
    if (!(amt > 0)) amt = num(f[37]) * 10000;
    var rb = 0, rs = 0;
    for (i = 0; i < 5; i++) { rb += bid[i].v; rs += ask[i].v; }
    return {
      sym: sym, code: code, name: String(f[1] || ''),
      px: num(f[3]), pc: num(f[4]), open: num(f[5]),
      vol: num(f[6]), amt: amt,
      outer: num(f[7]), inner: num(f[8]),   // 外盘（主动买）/ 内盘（主动卖），单位手
      high: num(f[33]), low: num(f[34]),
      bid: bid, ask: ask, rb: rb, rs: rs,
      b1p: bid[0].p, b1v: bid[0].v, a1p: ask[0].p, a1v: ask[0].v,
      bidSum3: bid[0].v + bid[1].v + bid[2].v,
      askSum3: ask[0].v + ask[1].v + ask[2].v,
      timeTag: tag,
      hms: /^\d{14}$/.test(tag) ? +tag.slice(8, 14) : 0,
      ymd: /^\d{14}$/.test(tag) ? (tag.slice(0, 4) + '-' + tag.slice(4, 6) + '-' + tag.slice(6, 8)) : '',
      changePct: num(f[32]), turnover: num(f[38]),
      circMV: num(f[44]) * 1e8,            // 流通市值（元）
      limitUp: num(f[47]), limitDown: num(f[48]),
      volRatio: num(f[49]), vwap: num(f[51])
    };
  }

  function parseTxText(txt) {
    var out = {};
    String(txt || '').split('\n').forEach(function (line) {
      var i = line.indexOf('="');
      if (i < 0) return;
      var sym = line.slice(0, i).replace(/^v_/, '').trim();
      var body = line.slice(i + 2).replace(/";?\s*$/, '');
      var o = parseTxLine(sym, body);
      if (o) { out[sym] = o; lastRaw[sym] = line; }
    });
    return out;
  }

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
        var map = parseTxText(txt);
        if (Object.keys(map).length) resolve(map); else reject(new Error('tx empty'));
      };
      s.onerror = function () { cleanup(); reject(new Error('tx load error')); };
      s.src = 'https://qt.gtimg.cn/q=' + syms.join(',') + '&_=' + Date.now();
      document.head.appendChild(s);
    });
  }

  /* 一次请求拿回一批 symbol（股票 + 指数）。先 fetch（CORS 全开），失败退 <script>。 */
  function txBatch(syms) {
    if (!syms || !syms.length) return Promise.reject(new Error('no symbols'));
    var url = 'https://qt.gtimg.cn/q=' + syms.join(',') + '&_=' + Date.now();
    var H = window.TLensHub;
    if (H && H.on && H.eligible && H.eligible(url)) {
      return H.fetch(url, { prio: 'normal' }).then(function (r) {
        if (!r.ok) throw new Error('tx http ' + r.status);
        return r.arrayBuffer();
      }).then(function (buf) {
        var txt;
        try { txt = new TextDecoder('gbk').decode(buf); } catch (e) { txt = new TextDecoder('utf-8').decode(buf); }
        var map = parseTxText(txt);
        if (!Object.keys(map).length) throw new Error('tx empty');
        return map;
      }).catch(function () { return txScript(syms); });
    }
    var ctl = ('AbortController' in window) ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 5000);
    return fetch(url, { cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined })
      .then(function (r) {
        clearTimeout(timer);
        if (!r.ok) throw new Error('tx http ' + r.status);
        return r.arrayBuffer();
      })
      .then(function (buf) {
        var txt;
        try { txt = new TextDecoder('gbk').decode(buf); } catch (e) { txt = new TextDecoder('utf-8').decode(buf); }
        var map = parseTxText(txt);
        if (!Object.keys(map).length) throw new Error('tx empty');
        return map;
      })
      .catch(function (e) {
        clearTimeout(timer);
        return txScript(syms);
      });
  }

  /* 指数：只取开盘涨幅（§3.6）。open 在 9:25 是否发布属 [待验]，没有就记 0。
     **必须校验归属日**：非交易日 / 盘前腾讯会把上一交易日的收盘快照原样发回来，
     不校验就会把昨天的开盘涨幅当成今天的大盘环境（E7 权重 6，但方向会错）。 */
  function ingestIndices(map) {
    var keys = CFG.HIST.idxKey, today = R.Time.todayYmd();
    Object.keys(keys).forEach(function (k) {
      var sym = keys[k], o = map && map[sym];
      if (!o) return;
      if (!today || !o.ymd || o.ymd !== today) return;  // 必须有明确的当日上游时间戳
      var pc = o.pc > 0 ? o.pc : 0;
      var open = o.open > 0 ? o.open : 0;
      idxMap[k] = {
        sym: sym, open: open, pc: pc,
        pct: (pc > 0 && open > 0) ? (open - pc) / pc * 100 : null,
        px: o.px, hms: o.hms, ts: Date.now(), dataDay: o.ymd
      };
    });
  }
  /* 东财快照中的指数开盘数据：与观察池同批获取，不另起高频指数请求。
     f124 必须属于今天；没有时间戳或开盘价时不伪造 0 涨幅，E7 保持缺失。 */
  function ingestEmIndices(json) {
    var diff = json && json.data && json.data.diff;
    if (!Array.isArray(diff) || !diff.length) return false;
    var keys = CFG.HIST.idxKey, today = R.Time.todayYmd();
    var wanted = { '1.000001': 'sh', '0.399001': 'sz', '0.399006': 'cy', '1.000688': 'kc' };
    var changed = false;
    diff.forEach(function (d) {
      var code = String(d.f12 || ''), marketCode = String(d.f13) + '.' + code, k = wanted[marketCode];
      if (!k) return;
      var ts = Number(d.f124) || 0;
      var day = ts > 0 ? R.Time.ymdOfSec(ts) : '';
      if (!day || day !== today || Math.abs(Date.now() / 1000 - ts) > CFG.SAMPLE.staleSec) return;
      var pc = Number(d.f18) || 0, open = Number(d.f17) || 0;
      if (!(pc > 0 && open > 0)) return;
      var old = idxMap[k];
      if (old && old.tsQuote && ts < old.tsQuote) return;
      idxMap[k] = {
        sym: keys[k], open: open, pc: pc,
        pct: (open - pc) / pc * 100,
        px: Number(d.f2) || open,
        hms: (function () { var x = new Date(ts * 1000 + 8 * 3600000); return x.getUTCHours() * 10000 + x.getUTCMinutes() * 100 + x.getUTCSeconds(); })(),
        ts: Date.now(), tsQuote: ts, dataDay: day, source: 'eastmoney'
      };
      changed = true;
    });
    return changed;
  }
  function indices() {
    var today = R.Time.todayYmd();
    Object.keys(idxMap).forEach(function (k) {
      var item = idxMap[k];
      if (!item || item.dataDay !== today) delete idxMap[k];
    });
    return idxMap;
  }

  /* ---------------- 历史日线 ---------------- */
  function txDayK(sym, bars, fq) {
    var url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=' +
      encodeURIComponent(sym) + ',day,,,' + bars + ',' + (fq ? 'qfq' : '');
    var H = window.TLensHub;
    if (H && H.on && H.eligible && H.eligible(url)) return H.json(url, { prio: 'low', timeout: 7000 });
    var ctl = ('AbortController' in window) ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 7000);
    return fetch(url, { cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { clearTimeout(timer); if (!r.ok) throw new Error('tx dayk ' + r.status); return r.json(); })
      .catch(function (e) { clearTimeout(timer); throw e; });
  }

  /* 新浪 JSONP 兜底：返回 [{day,open,high,low,close,volume(股)}] */
  var sinaSeq = 0;
  function sinaDayK(sym, bars) {
    return new Promise(function (resolve, reject) {
      var cb = 'RadarSinaK' + (++sinaSeq) + '_' + Date.now();
      var s = document.createElement('script');
      var timer = setTimeout(function () { cleanup(); reject(new Error('sina timeout')); }, 7000);
      function cleanup() {
        clearTimeout(timer);
        try { delete window[cb]; } catch (e) { window[cb] = undefined; }
        if (s.parentNode) s.parentNode.removeChild(s);
      }
      window[cb] = function (rows) { cleanup(); resolve(rows || []); };
      s.onerror = function () { cleanup(); reject(new Error('sina load error')); };
      s.src = 'https://quotes.sina.cn/cn/api/jsonp_v2.php/var%20' + cb +
        '=/CN_MarketDataService.getKLineData?symbol=' + encodeURIComponent(sym) +
        '&scale=240&datalen=' + bars;
      document.head.appendChild(s);
    });
  }

  /* 统一成 [date, open, close, high, low, vol(手)] 升序 */
  function normTxRows(j, sym) {
    var node = j && j.data && j.data[sym];
    var rows = node && (node.qfqday || node.day);
    if (!Array.isArray(rows)) return [];
    return rows.filter(function (r) { return r && r[0] && num(r[1]) > 0; })
      .map(function (r) { return [String(r[0]), num(r[1]), num(r[2]), num(r[3]), num(r[4]), num(r[5])]; });
  }
  function normSinaRows(rows) {
    if (!Array.isArray(rows)) return [];
    return rows.filter(function (r) { return r && r.day && num(r.open) > 0; })
      .map(function (r) {
        return [String(r.day), num(r.open), num(r.close), num(r.high), num(r.low), num(r.volume) / 100];
      });
  }

  /* 派生量（§3.3）。rowsRaw = 不复权（形态 / 连板 / 涨停价必须用它）；
     rowsQfq = 前复权（仅在检测到除权缺口时用于均线 / 位置 / 5 日涨幅）。 */
  function derive(rowsRaw, rowsQfq, ctx) {
    var today = ctx.today, rate = ctx.rate;
    var rows = rowsRaw.filter(function (r) { return String(r[0]) < today; });
    var n = rows.length;
    if (!n) return null;
    var q = (rowsQfq && rowsQfq.length) ? rowsQfq.filter(function (r) { return String(r[0]) < today; }) : null;
    var useQ = !!(q && q.length === n);
    if (useQ) {
      for (var qi = 0; qi < n; qi++) {
        if (String(q[qi][0]) !== String(rows[qi][0])) { useQ = false; break; }
      }
    }

    var last = rows[n - 1];
    var pc = ctx.pc > 0 ? ctx.pc : last[2];
    var V1 = last[5];
    var sum5 = 0, k, i;
    for (i = Math.max(0, n - 5); i < n; i++) sum5 += rows[i][5];
    var V5 = sum5 / Math.min(5, n);

    function ma(src, len) {
      if (!src || !src.length) return 0;
      var s = 0, c = 0;
      for (var j = Math.max(0, src.length - len); j < src.length; j++) { s += src[j][2]; c++; }
      return c ? s / c : 0;
    }
    var src = useQ ? q : rows;
    var ma5 = ma(src, 5), ma10 = ma(src, 10), ma20 = ma(src, 20), ma60 = ma(src, 60);

    var hi60 = 0, lo60 = 0;
    for (i = Math.max(0, n - 60); i < n; i++) {
      if (rows[i][3] > hi60) hi60 = rows[i][3];
      if (!(lo60 > 0) || rows[i][4] < lo60) lo60 = rows[i][4];
    }
    var pos60 = (hi60 > lo60) ? (pc - lo60) / (hi60 - lo60) : null;

    var r5 = null;
    if (n >= 6) {
      var base = (useQ ? q[n - 6][2] : rows[n - 6][2]);
      if (base > 0) r5 = (pc / base - 1) * 100;
    }

    /* 昨日形态 + 连板数（都用不复权） */
    var eps = CFG.HIST.limitEps;
    function limUpOf(prevClose) { return round2(prevClose * (1 + rate)); }
    function limDownOf(prevClose) { return round2(prevClose * (1 - rate)); }
    var prevForm = 'normal', eg = 0, formLabel = CFG.PREV_FORM.normal.label;
    if (n >= 2) {
      var pcl = rows[n - 2][2];
      var up = limUpOf(pcl), dn = limDownOf(pcl);
      var O = last[1], C = last[2], H = last[3], L = last[4];
      var isUp = Math.abs(C - up) < eps, isYiziUp = isUp && Math.abs(O - up) < eps && Math.abs(H - up) < eps && Math.abs(L - up) < eps;
      var isDn = Math.abs(C - dn) < eps, isYiziDn = isDn && Math.abs(O - dn) < eps && Math.abs(H - dn) < eps && Math.abs(L - dn) < eps;
      var hiPct = (H / pcl - 1) * 100, clPct = (C / pcl - 1) * 100;
      var SF = CFG.PREV_FORM.spikeFade;
      if (isYiziUp) { prevForm = 'yiziUp'; eg = CFG.PREV_FORM.yiziUp.eg; formLabel = CFG.PREV_FORM.yiziUp.label; }
      else if (isUp) { prevForm = 'limitUp'; eg = CFG.PREV_FORM.limitUp.eg; formLabel = CFG.PREV_FORM.limitUp.label; }
      else if (isYiziDn) { prevForm = 'yiziDown'; eg = CFG.PREV_FORM.yiziDown.eg; formLabel = CFG.PREV_FORM.yiziDown.label; }
      else if (isDn) { prevForm = 'limitDown'; eg = CFG.PREV_FORM.limitDown.eg; formLabel = CFG.PREV_FORM.limitDown.label; }
      else if (hiPct >= SF.hiMin && clPct <= hiPct - SF.dropMin) {
        prevForm = 'spikeFade'; eg = CFG.PREV_FORM.spikeFade.eg; formLabel = CFG.PREV_FORM.spikeFade.label;
      }
    }
    var lbn = 0;
    for (i = n - 1; i >= 1; i--) {
      var lu = limUpOf(rows[i - 1][2]);
      if (Math.abs(rows[i][2] - lu) < eps) lbn++; else break;
    }

    var amt3 = 0;
    for (i = Math.max(0, n - 3); i < n; i++) {
      amt3 += rows[i][5] * 100 * (rows[i][1] + rows[i][3] + rows[i][4] + rows[i][2]) / 4;
    }
    amt3 = amt3 / Math.min(3, n);

    /* 除权缺口检测：相邻两日收盘涨跌超过 22%（任何板块都做不到）→ 一定有除权 */
    var exGap = false;
    for (i = Math.max(1, n - 60); i < n; i++) {
      if (rows[i - 1][2] > 0 && Math.abs(rows[i][2] / rows[i - 1][2] - 1) * 100 > CFG.HIST.exGapPct) { exGap = true; break; }
    }

    var lastDate = String(last[0]);
    var isResume = !!(ctx.prevTradingDay && lastDate !== ctx.prevTradingDay);

    return {
      day: today, lastDate: lastDate,
      pc: pc, V1: V1, V5: V5, amt3: amt3,
      ma5: ma5, ma10: ma10, ma20: ma20, ma60: ma60,
      hi60: hi60, lo60: lo60, pos60: pos60, r5: r5,
      prevForm: prevForm, prevFormLabel: formLabel, eg: eg, lbn: lbn,
      age: n, exGap: exGap, usedQfq: useQ,
      isResume: isResume, src: ctx.src || 'tx'
    };
  }

  function loadHistRetry() {
    var today = R.Time.todayYmd();
    if (histRetryLoaded && histRetryMem.day === today) return;
    histRetryLoaded = true;
    histRetryMem = { day: today, map: {} };
    try {
      var raw = JSON.parse(localStorage.getItem(K.HIST_RETRY) || 'null');
      if (raw && raw.day === today && raw.map && typeof raw.map === 'object') histRetryMem = raw;
    } catch (e) {}
  }
  function saveHistRetry() {
    try { localStorage.setItem(K.HIST_RETRY, JSON.stringify(histRetryMem)); } catch (e) {}
  }
  function loadHist() {
    var today = R.Time.todayYmd();
    if (histLoaded && histMem.day === today) { loadHistRetry(); return; }
    histLoaded = true;
    try {
      var raw = JSON.parse(localStorage.getItem(K.HIST) || 'null');
      if (raw && raw.day === today && raw.map) histMem = raw;
    } catch (e) {}
    if (histMem.day !== today) histMem = { day: today, map: {} };
    loadHistRetry();
  }
  var histSaveTimer = 0;
  function saveHistSoon() {
    if (histSaveTimer) return;
    histSaveTimer = setTimeout(function () {
      histSaveTimer = 0;
      try { localStorage.setItem(K.HIST, JSON.stringify(histMem)); } catch (e) {}
    }, 1500);
  }

  function histOf(code) { loadHist(); return histMem.map[code] || null; }

  function fetchHist(code, name, pc) {
    var sym = (R.marketPrefix(code) || 'SZ').toLowerCase() + code;
    var today = R.Time.todayYmd();
    var ctx = {
      today: today, pc: pc || 0, rate: CFG.limitRate(code, name),
      prevTradingDay: R.Session.prevTradingDay(today), src: 'tx'
    };
    return txDayK(sym, CFG.HIST.bars, false).then(function (j) {
      var rows = normTxRows(j, sym);
      if (!rows.length) throw new Error('tx dayk empty');
      var d = derive(rows, null, ctx);
      if (d && d.exGap) {
        /* 有除权：补一次前复权，只用于均线 / 位置 / 5 日涨幅 */
        return txDayK(sym, CFG.HIST.bars, true).then(function (j2) {
          var q = normTxRows(j2, sym);
          var d2 = derive(rows, q, ctx);
          return d2 || d;
        }).catch(function () { return d; });
      }
      return d;
    }).catch(function () {
      ctx.src = 'sina';
      return sinaDayK(sym, CFG.HIST.bars).then(function (rows) {
        var r = normSinaRows(rows);
        if (!r.length) throw new Error('sina dayk empty');
        return derive(r, null, ctx);
      });
    });
  }

  function markHistFailure(code) {
    loadHistRetry();
    var row = histRetryMem.map[code] || { attempts: 0, nextAt: 0 };
    row.attempts = Math.min(3, (Number(row.attempts) || 0) + 1);
    /* 整组腾讯日线 + 新浪兜底都失败才记一次：最多尝试 3 次/股/日，
       首次失败后等 60 秒，第二次失败后等 180 秒，之后当日停止重试。 */
    var delays = [60000, 180000];
    row.nextAt = row.attempts <= delays.length ? Date.now() + delays[row.attempts - 1] : 0;
    row.failedAt = Date.now();
    histRetryMem.map[code] = row;
    saveHistRetry();
  }

  function pumpHist() {
    while (histActive < CFG.HIST.concurrency && histQueue.length) {
      var job = histQueue.shift();
      histActive++;
      (function (currentJob) {
        fetchHist(currentJob.code, currentJob.name, currentJob.pc).then(function (d) {
          if (d) {
            histMem.map[currentJob.code] = d;
            if (histRetryMem.map[currentJob.code]) {
              delete histRetryMem.map[currentJob.code];
              saveHistRetry();
            }
            saveHistSoon();
            if (currentJob.done) currentJob.done(d);
          } else {
            markHistFailure(currentJob.code);
          }
        }).catch(function () {
          markHistFailure(currentJob.code);
        }).then(function () {
          histActive--;
          delete histInflight[currentJob.code];
          pumpHist();
        });
      })(job);
    }
  }

  /* 低优先级、并发 ≤2、失败不影响竞价评分（相关证据记 0）。
     每股每日最多 3 轮；失败按 60s/180s 退避，避免随主快照 6 秒节奏反复打历史接口。 */
  function ensureHist(code, name, pc, done) {
    loadHist();
    if (!code) return;
    if (histMem.map[code]) { if (done) done(histMem.map[code]); return; }
    if (histInflight[code]) return;
    var retry = histRetryMem.map[code];
    if (retry && ((Number(retry.attempts) || 0) >= 3 || (Number(retry.nextAt) || 0) > Date.now())) return;
    histInflight[code] = 1;
    histQueue.push({ code: code, name: name || '', pc: pc || 0, done: done });
    pumpHist();
  }

  /* ---------------- 3.5 字段实测探针 ---------------- */
  /* 在 9:16 / 9:21 / 9:24 / 9:25:10 各抓一次原始串存档，供开工前核对 (a)~(e)。
     控制台 `Radar.AuctionData.probeDump()` 导出；结论写在 probeSet() 里。 */
  var probeSlots = [91600, 92100, 92400, 92510];
  var probeTaken = {};
  function probeCapture(map, slotKey) {
    var store = {};
    try { store = JSON.parse(localStorage.getItem(K.PROBE) || '{}') || {}; } catch (e) {}
    var day = R.Time.todayYmd();
    if (store.day !== day) store = { day: day, shots: {} };
    store.shots[slotKey] = { t: Date.now(), lines: {} };
    Object.keys(map).forEach(function (sym) { store.shots[slotKey].lines[sym] = lastRaw[sym] || ''; });
    try { localStorage.setItem(K.PROBE, JSON.stringify(store)); } catch (e) {}
  }
  function probeMaybe(map) {
    var hms = R.Time.beijingNow();
    var cur = hms.getHours() * 10000 + hms.getMinutes() * 100 + hms.getSeconds();
    for (var i = 0; i < probeSlots.length; i++) {
      var s = probeSlots[i];
      if (!probeTaken[s] && cur >= s && cur <= s + 1200) { probeTaken[s] = 1; probeCapture(map, String(s)); }
    }
  }
  function probeDump() {
    try { return JSON.parse(localStorage.getItem(K.PROBE) || 'null'); } catch (e) { return null; }
  }
  /* 结论开关：{ bookValid: true|false } —— 3.5(c) 不成立就关掉 E5 / X1 / V6 */
  function probeSet(o) {
    var cur = {};
    try { cur = JSON.parse(localStorage.getItem(K.PROBE) || '{}') || {}; } catch (e) {}
    cur.verdict = o || {};
    try { localStorage.setItem(K.PROBE, JSON.stringify(cur)); } catch (e) {}
    if (o && o.bookValid === false) CFG.E5.enabled = false;
    if (o && o.bookValid === true) CFG.E5.enabled = true;
    return cur.verdict;
  }
  function probeVerdict() {
    try { return (JSON.parse(localStorage.getItem(K.PROBE) || '{}') || {}).verdict || null; } catch (e) { return null; }
  }

  /* 启动时把 3.5 的实测结论应用到配置（(c) 不成立 → 关掉 E5 / X1 / V6） */
  (function applyVerdict() {
    var v = probeVerdict();
    if (v && v.bookValid === false) CFG.E5.enabled = false;
    if (v && v.bookValid === true) CFG.E5.enabled = true;
  })();

  R.AuctionData = {
    txBatch: txBatch,
    parseTxLine: parseTxLine,
    parseTxText: parseTxText,
    ingestIndices: ingestIndices,
    ingestEmIndices: ingestEmIndices,
    indices: indices,
    histOf: histOf,
    setHist: function (code, obj) { loadHist(); if (obj) histMem.map[code] = obj; else delete histMem.map[code]; },
    ensureHist: ensureHist,
    derive: derive,
    txDayK: txDayK,
    sinaDayK: sinaDayK,
    lastRaw: function (sym) { return lastRaw[sym] || ''; },
    probeMaybe: probeMaybe,
    probeDump: probeDump,
    probeSet: probeSet,
    probeVerdict: probeVerdict
  };
})(window.Radar);
