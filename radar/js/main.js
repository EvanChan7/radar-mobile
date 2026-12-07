/* ============================================================
   main.js · 移动端应用入口：股票卡片列表 + 单卡手风琴展开分时图
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, C = R.Config, $ = R.$;
  var App = R.App = {};
  var lastSig = '';

  function noop() {}

  function findStock(code) {
    if (!code) return null;
    var fallback = null;
    for (var i = 0; i < S.stocks.length; i++) {
      var s = S.stocks[i];
      if (s.code !== code) continue;
      if (s.group === S.activeGroupId) return s;
      if (!fallback) fallback = s;
    }
    return fallback;
  }

  function isEtf(stock) { return !!(stock && stock.kind === 'etf'); }
  var kline1mTs = {}, kline1mBusy = {};
  App.fetchKline1m = function (code) {
    if (!code || !R.Api.kline1m || kline1mBusy[code]) return;
    var cache = S.seriesCache[code];
    if (!cache) return;
    var now = Date.now();
    if (cache.kline1m && kline1mTs[code] && now - kline1mTs[code] < 55000) return;
    var stk = findStock(code);
    if (!stk) return;
    kline1mBusy[code] = true;
    R.Api.kline1m(R.secId(stk), code, { priority: 'normal' }).then(function (json) {
      var rows = json && json.data && json.data.klines;
      if (!Array.isArray(rows) || !rows.length) return;
      var out = [];
      for (var i = 0; i < rows.length; i++) {
        var p = String(rows[i] || '').split(',');
        if (p.length < 7) continue;
        var dt = String(p[0] || '');
        var date = dt.slice(0, 10), time = dt.slice(11, 16);
        var o = parseFloat(p[1]), c = parseFloat(p[2]), h = parseFloat(p[3]), l = parseFloat(p[4]);
        var vol = parseFloat(p[5]) || 0, amt = parseFloat(p[6]) || 0;
        if (!(c > 0)) continue;
        out.push({
          date: date, time: time, slotIdx: R.Time.slotIdx(time),
          open: o > 0 ? o : c, price: c, high: h > 0 ? h : c, low: l > 0 ? l : c,
          vol: vol, amt: amt, vwap: c
        });
      }
      if (out.length) {
        cache.kline1m = out;
        cache._min1Sig = '';
        kline1mTs[code] = Date.now();
        if (S.selectedCode === code && R.Charts) {
          R.Charts.invalidateData('min1');
          R.Charts.invalidateData('intraday');
          if (R.RadarPanel) R.RadarPanel.updateHud();
        }
      }
    }).catch(noop).then(function () { kline1mBusy[code] = false; });
  };

  App.isEtf = function (code) { return isEtf(findStock(code)); };
  App.stockOf = findStock;

  function dataSig() {
    var code = S.selectedCode, c = S.seriesCache[code];
    if (!code || !c) return (code || 'none') + '|none';
    var p = c.intraday, n = p.length, cs = 0;
    for (var i = 0; i < n; i++) {
      var x = p[i];
      cs += (x.price || 0) * 3 + (x.darkWan || 0) * 0.01 + (x.minDarkWan || 0) * 0.017 + i;
    }
    return [code, n, cs.toFixed(3), c.hasFlow ? 1 : 0, c.preClose].join('|');
  }

  App.render = function (force) {
    App.cancelRenderSoon();
    var stk = findStock(S.selectedCode);
    if (!stk && S.selectedCode) {
      S.selectedCode = '';
      S.hoverIndex = null;
    }

    R.Watchlist.render();
    if (R.WatchGroups) R.WatchGroups.render();
    if (R.HoldPnl) R.HoldPnl.render();
    if (R.Overview) R.Overview.render();
    if (R.AuctionSheet && R.AuctionSheet.refresh) R.AuctionSheet.refresh();

    if (stk) {
      R.RadarPanel.update();
      var sig = dataSig();
      if (force || sig !== lastSig) {
        lastSig = sig;
        R.Charts.invalidateData('intraday');
      }
      if (!isEtf(stk) && R.EmCharts) R.EmCharts.updateHuds();
    }
  };

  var renderTimer = 0, renderFirst = 0;
  App.renderSoon = function (delay) {
    var now = Date.now();
    if (!renderFirst) renderFirst = now;
    if (renderTimer) clearTimeout(renderTimer);
    var wait = Math.min(delay === undefined ? 80 : delay, Math.max(0, 300 - (now - renderFirst)));
    renderTimer = setTimeout(function () { renderTimer = 0; renderFirst = 0; App.render(); }, wait);
  };
  App.cancelRenderSoon = function () {
    if (renderTimer) { clearTimeout(renderTimer); renderTimer = 0; }
    renderFirst = 0;
  };

  function stockTier(code) {
    if (!code) return 2;
    if (code === S.selectedCode) return 0;
    var watchId = C.WATCH_GROUP_ID || 'sys_watch';
    for (var i = 0; i < S.stocks.length; i++) {
      if (S.stocks[i].code === code && S.stocks[i].group === watchId) return 1;
    }
    return 2;
  }
  App.stockTier = stockTier;

  function isPriorityGroup() {
    return S.activeGroupId === (C.WATCH_GROUP_ID || 'sys_watch');
  }

  /* —— 数据拉取 —— */
  var darkTs = 0, darkBusy = false, darkPendingTimer = 0, darkPendingRetries = 0;
  function pollDark(manual) {
    if (darkBusy || !R.Api.dark) return;
    var now = Date.now();
    /* 58s 闸门：后台定时器 60s 到期，但两处时间戳是先后两次 Date.now()，会差几毫秒；
       留 2s 余量保证后台到期那次刷新一定能越过闸门采到点（见 topbar.js BG_DARK_MS）。 */
    if (!manual && now - darkTs < 58000) return;
    if (darkPendingTimer) { clearTimeout(darkPendingTimer); darkPendingTimer = 0; }
    var codes = [];
    function add(c) { if (c && /^\d{6}$/.test(c) && !R.isFundCode(c) && codes.indexOf(c) < 0) codes.push(c); }
    var sel = findStock(S.selectedCode); if (sel && !isEtf(sel)) add(sel.code);
    App.groupStocks().forEach(function (s) { if (!isEtf(s) && codes.length < 12) add(s.code); });
    if (!codes.length) return;
    darkBusy = true; darkTs = now;
    R.Api.dark(codes).then(function (res) {
      if (res && R.Series.ingestDark(res)) App.renderSoon(0);
      if (res && res.pending && darkPendingRetries < 3 && !document.hidden) {
        darkPendingRetries += 1;
        darkPendingTimer = setTimeout(function () { darkPendingTimer = 0; pollDark(true); }, 3500);
      } else {
        darkPendingRetries = 0;
      }
    }).catch(noop).then(function () { darkBusy = false; });
  }

  var snapFallbackAt = 0, snapFallbackFails = 0, snapFallbackUntil = 0;
  function fetchSnapshots(manual) {
    if (C.USE_MOCK_DATA && R.MockData) {
      R.MockData.populateAll();
      return Promise.resolve();
    }
    pollDark(manual);
    var list = App.groupStocks();
    var txIds = list.map(function (s) { return R.secId(s); });
    var coreIds = [];
    function pushId(arr, id) { if (id && arr.indexOf(id) < 0) arr.push(id); }

    var sel = findStock(S.selectedCode);
    if (sel) {
      var selId = R.secId(sel);
      pushId(txIds, selId);
      pushId(coreIds, selId);
    }
    /* 竞价/开盘验证只观察 selected + sys_watch（stockTier 0/1），最多 40 只。
       其余分组仍按原来的选中股/当前优先组刷新，避免 2000 只观察池挤爆单批请求。 */
    var bj = R.Time && R.Time.beijingNow ? R.Time.beijingNow() : new Date();
    var hms = bj.getHours() * 10000 + bj.getMinutes() * 100 + bj.getSeconds();
    var inAuctionWindow = hms >= 91500 && hms <= 92700;
    var inLiveVerify = hms >= 93000 && hms <= 93959;
    var auctionIds = [];
    if (!(inAuctionWindow || inLiveVerify) && !txIds.length && !coreIds.length) return Promise.resolve();
    if (inAuctionWindow || inLiveVerify) {
      var maxAuction = (R.AuctionCfg && R.AuctionCfg.POLL && R.AuctionCfg.POLL.maxCodes) || 40;
      var seenAuction = {};
      function addAuction(stk) {
        if (!stk || !stk.code || seenAuction[stk.code] || auctionIds.length >= maxAuction) return;
        if (R.isFundCode && R.isFundCode(stk.code)) return;
        if (stockTier(stk.code) > 1) return;
        seenAuction[stk.code] = true;
        auctionIds.push(R.secId(stk));
      }
      addAuction(sel);
      (S.stocks || []).forEach(addAuction);
    }

    if ((inAuctionWindow || inLiveVerify) && !auctionIds.length) return Promise.resolve();
    var emIds = (inAuctionWindow || inLiveVerify)
      ? auctionIds.slice()
      : (isPriorityGroup() ? txIds.slice() : coreIds.slice());
    if (!emIds.length) return Promise.resolve();

    /* 四个大盘指数与个股同批请求，不另开腾讯 3 秒轮询。指数开盘涨幅用于 E7。 */
    if (inAuctionWindow || inLiveVerify) {
      ['1.000001', '0.399001', '0.399006', '1.000688'].forEach(function (id) { pushId(emIds, id); });
    }
    var fallbackIds = (inAuctionWindow || inLiveVerify) ? emIds : txIds;
    var txCodes = fallbackIds.map(function (id) {
      var part = String(id).split('.');
      return (part[0] === '1' ? 'sh' : (part[0] === '2' ? 'bj' : 'sz')) + part[1];
    });
    var emPath = function () {
      if (!emIds.length) return Promise.resolve();
      return R.Api.snapshots(emIds.join(','), { priority: manual ? 'high' : 'normal', urgent: manual })
        .then(function (json) {
          if (!R.Series.ingestSnapshots(json)) throw new Error('em empty');
          snapFallbackFails = 0; snapFallbackUntil = 0; snapFallbackAt = 0;
          if (R.AuctionData && R.AuctionData.ingestEmIndices) R.AuctionData.ingestEmIndices(json);
        });
    };

    /* 东财是唯一主源；只有失败才走腾讯兜底。东财熔断期间腾讯兜底也限频，
       最短 15 秒一次，失败后 15/30/60/120/180 秒退避，避免蜂窝网络下空转。 */
    return emPath().catch(function (e) {
      if (e && e.message === 'stale') return;
      var now = Date.now();
      if (!txCodes.length || now < snapFallbackUntil || now - snapFallbackAt < 15000) return;
      snapFallbackAt = now;
      return R.Api.snapshotsTx(txCodes).then(function (json) {
        snapFallbackFails = 0; snapFallbackUntil = 0;
        if (R.Series.ingestSnapshots(json)) {
          if (R.AuctionData && R.AuctionData.ingestEmIndices) R.AuctionData.ingestEmIndices(json);
          App.renderSoon(0);
        }
      }).catch(function () {
        snapFallbackFails = Math.min(snapFallbackFails + 1, 5);
        snapFallbackUntil = Date.now() + Math.min(180000, 15000 * Math.pow(2, snapFallbackFails - 1));
      });
    }).catch(noop);
  }

  var detailTs = {};
  function detailTtl(code) {
    var t = stockTier(code || S.selectedCode);
    var tr = !!(R.Api.transport && R.Api.transport());
    if (t === 0) return tr ? 20000 : C.DETAIL_TTL_MS;
    if (t === 1) return tr ? 45000 : 60000;
    return 90000;
  }

  function fetchDetail(code, manual) {
    if (!code) return Promise.resolve();
    if (C.USE_MOCK_DATA && R.MockData) {
      R.MockData.ensureStock(findStock(code) || { code: code, market: R.marketId(code) });
      return Promise.resolve();
    }
    var stk = findStock(code) || { code: code, market: R.marketId(code) };
    var secid = R.secId(stk);
    var hi = { priority: manual ? 'high' : 'normal', urgent: manual, tag: code };
    var progressive = !S.seriesCache[code];

    if (!manual && !progressive && (Date.now() - (detailTs[code] || 0) < detailTtl(code))) {
      R.Series.synthesizeTail(code);
      return Promise.resolve();
    }
    if (App.fetchKline1m) App.fetchKline1m(code);

    var pPrice = R.Api.trends(secid, code, hi)
      .then(function (res) { return R.Series.ingestTrends(code, res); })
      .catch(function () { return null; })
      .then(function (pr) {
        if (pr && pr.source === 'trends2') return pr;
        return R.Api.trendsTx(code).then(function (jx) {
          var p2 = R.Series.ingestTrends(code, jx);
          return (p2 && p2.source === 'trends2') ? p2 : R.Series.cachedPriceRes(code);
        }).catch(function () { return R.Series.cachedPriceRes(code); });
      });

    if (progressive) {
      pPrice.then(function (pr) {
        if (pr.list.length && S.selectedCode === code && !S.seriesCache[code]) {
          R.Series.buildDetail(code, null, pr, null, Date.now());
          App.renderSoon();
        }
      });
    }

    if (isEtf(stk)) {
      return pPrice.then(function (pr) {
        R.Series.buildDetail(code, null, pr, null, Date.now());
        if (pr && pr.source === 'trends2') detailTs[code] = Date.now();
        else detailTs[code] = Date.now() - detailTtl(code) + 6000;
      });
    }

    var pFlow = R.Api.minuteFlow(secid, code, hi).catch(function () { return null; });
    return Promise.all([pPrice, pFlow]).then(function (r) {
      var pr = r[0], fl = r[1];
      R.Series.buildDetail(code, fl, pr, null, Date.now());
      if (pr && pr.source === 'trends2') {
        detailTs[code] = (fl && fl.data && fl.data.klines && fl.data.klines.length)
          ? Date.now()
          : (Date.now() - detailTtl(code) + 10000);
      } else {
        detailTs[code] = Date.now() - detailTtl(code) + 6000;
      }
    });
  }

  var REFRESH_TIMEOUT_MS = 8000;
  var MKT_VOL5_KEY = 'em_radar_mkt_vol5_v1';
  var mktAvgVol5Cache = null;

  function loadMktVol5() {
    if (mktAvgVol5Cache && mktAvgVol5Cache.day === R.Session.ymd(R.Time.beijingNow())) return mktAvgVol5Cache.avg;
    try {
      var obj = JSON.parse(localStorage.getItem(MKT_VOL5_KEY) || 'null');
      if (obj && obj.day === R.Session.ymd(R.Time.beijingNow()) && obj.avg > 0) {
        mktAvgVol5Cache = obj;
        return obj.avg;
      }
    } catch (e) {}
    return 0;
  }

  function ensureMktVol5() {
    var cur = loadMktVol5();
    if (cur > 0 || !R.Api.txDayK) return Promise.resolve(cur);
    var today = R.Session.ymd(R.Time.beijingNow());
    function parseAvg(j, sym) {
      var node = j && j.data && j.data[sym];
      var rows = node && (node.qfqday || node.day);
      if (!Array.isArray(rows) || !rows.length) return 0;
      var closed = R.Time.beijingNow().getHours() * 100 + R.Time.beijingNow().getMinutes() >= 1505;
      var list = rows.filter(function (r) { return r && (closed || String(r[0]) !== today); }).slice(-5);
      if (!list.length) return 0;
      var sum = 0;
      for (var i = 0; i < list.length; i++) sum += (+list[i][5] || 0);
      return sum / list.length;
    }
    return Promise.all([
      R.Api.txDayK('sh000001', 10).catch(function () { return null; }),
      R.Api.txDayK('sz399001', 10).catch(function () { return null; })
    ]).then(function (r) {
      var a1 = parseAvg(r[0], 'sh000001'), a2 = parseAvg(r[1], 'sz399001');
      var avg = (a1 > 0 && a2 > 0) ? (a1 + a2) : 0;
      if (avg > 0) {
        mktAvgVol5Cache = { day: today, avg: avg };
        try { localStorage.setItem(MKT_VOL5_KEY, JSON.stringify(mktAvgVol5Cache)); } catch (e) {}
      }
      return avg;
    }).catch(function () { return 0; });
  }

  var mktTs = 0;
  function ensureMarketSeries() {
    if (C.USE_MOCK_DATA) return;
    var ttl = 45000;
    if (Date.now() - mktTs < ttl) return;
    mktTs = Date.now();
    var pSh = R.Api.marketTrends
      ? R.Api.marketTrends('1.000001', 'sh')
      : R.Api.trends('1.000001', '__mkt_sh__', { priority: 'low', tag: 'mkt_idx' });
    var pSz = R.Api.marketTrends
      ? R.Api.marketTrends('0.399001', 'sz').catch(function () { return null; })
      : R.Api.trends('0.399001', '__mkt_sz__', { priority: 'low', tag: 'mkt_idx_sz' }).catch(function () { return null; });
    var pOv = R.Api.marketOverview
      ? R.Api.marketOverview().catch(function () { return null; })
      : Promise.resolve(null);
    Promise.all([pSh, pSz, ensureMktVol5(), pOv])
      .then(function (r) {
        var changed = false;
        if (r[0] && R.Series.ingestMarketTrends && R.Series.ingestMarketTrends(r[0], r[1], r[2])) {
          changed = true;
        }
        var ov = r[3] && r[3].data && r[3].data.diff;
        if (Array.isArray(ov) && ov.length) {
          var mainSum = 0, hasMain = false, advSum = 0, decSum = 0, flatSum = 0, hasBreadth = false;
          /* 数据归属日校验：开盘前东财会把上一交易日的收盘概览原样发回来（f124 停在昨天），
             不校验就会把昨天的两市主力净流入 / 涨跌家数当成今天的展示。 */
          var dayOK = true, sawDay = false;
          for (var di = 0; di < ov.length; di++) {
            var dts = parseFloat(ov[di].f124);
            if (dts > 0) { sawDay = true; if (!R.Time.sameSessionDay(R.Time.ymdOfSec(dts))) dayOK = false; }
          }
          if (sawDay && !dayOK) {
            if (S.mktFlowYi !== null || S.mktBreadth) { S.mktFlowYi = null; S.mktBreadth = null; changed = true; }
          } else {
            for (var i = 0; i < ov.length; i++) {
              var v = parseFloat(ov[i].f62);
              if (!isNaN(v)) { mainSum += v; hasMain = true; }
              var upN = parseFloat(ov[i].f104), dnN = parseFloat(ov[i].f105), flN = parseFloat(ov[i].f106);
              if (isFinite(upN) && isFinite(dnN) && (upN > 0 || dnN > 0)) {
                advSum += upN; decSum += dnN; flatSum += (isFinite(flN) ? flN : 0);
                hasBreadth = true;
              }
            }
            /* 两市主力同样做一次「突变确认」：45 秒才拉一次，正常波动可以有几十亿，
               但 6 亿 → 60 亿 这种量级跳变必然是上游换口径。单帧异常不显示，
               连续两轮一致才认，避免顶栏胶囊跟着闪。 */
            if (hasMain) {
              var nextYi = mainSum / 1e8, curYi = S.mktFlowYi;
              var capYi = Math.max(Math.abs(isFinite(curYi) ? curYi : 0) * 0.8, 30);
              if (curYi === null || curYi === undefined || !isFinite(curYi) || Math.abs(nextYi - curYi) <= capYi) {
                S.mktFlowYi = nextYi; S._mktFlowPending = null; changed = true;
              } else {
                var pend = S._mktFlowPending;
                var pendTol = Math.max(Math.abs(pend ? pend.v : 0) * 0.1, 5);
                if (pend && Math.abs(nextYi - pend.v) <= pendTol) {
                  S.mktFlowYi = nextYi; S._mktFlowPending = null; changed = true;
                } else {
                  S._mktFlowPending = { v: nextYi, t: Date.now() };
                }
              }
            }
            if (hasBreadth) { S.mktBreadth = { adv: advSum, dec: decSum, flat: flatSum }; changed = true; }
          }
        }
        if (R.MacroQuotes && R.MacroQuotes.refresh) R.MacroQuotes.refresh(false);
        if (changed) App.renderSoon(0);
      })
      .catch(function () { mktTs = Date.now() - ttl + 10000; });
  }

  App.refresh = function (manual, quiet) {
    if (R.Store.clearStaleIfNeeded && R.Store.clearStaleIfNeeded()) {
      detailTs = {};
      lastSig = '';
      if (C.USE_MOCK_DATA && R.MockData) R.MockData.populateAll();
    }
    if (S.isRefreshing && !manual) return Promise.resolve();
    S.isRefreshing = true;
    R.Topbar.setBusy(true, manual);

    var settled = false, watchdog = 0;
    function finish() {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      S.isRefreshing = false;
      R.Topbar.setBusy(false);
    }

    var code = S.selectedCode;
    var pSnap = fetchSnapshots(manual);
    ensureMarketSeries();
    if (code) {
      fetchDetail(code, manual).then(function () {
        if (S.selectedCode === code) App.renderSoon(0);
      }, noop);
    }
    watchdog = setTimeout(finish, REFRESH_TIMEOUT_MS);
    return pSnap.then(function () {
      try {
        App.render();
        if (manual && !quiet) R.Toast.show('数据已同步');
      } finally {
        finish();
      }
    });
  };

  /* —— 分组 —— */
  App.groupStocks = function (gid) {
    var id = gid || S.activeGroupId;
    return S.stocks.filter(function (s) { return s.group === id; });
  };

  /* 兼容旧调用：实际排序由列表排序按钮统一控制（无 / 涨跌幅 / 主力资金） */
  App.sortByPct = function (list) {
    return R.ListSort ? R.ListSort.apply(list) : (list || []).slice();
  };

  App.countIn = function (id) {
    var n = 0;
    for (var i = 0; i < S.stocks.length; i++) if (S.stocks[i].group === id) n += 1;
    return n;
  };
  App.activeGroup = function () {
    var id = S.activeGroupId;
    return S.groups.find(function (g) { return g.id === id; }) || S.groups[0] || null;
  };

  App.switchGroup = function (id) {
    if (!id || id === S.activeGroupId) return false;
    var g = S.groups.find(function (x) { return x.id === id; });
    if (!g) return false;
    S.activeGroupId = id;
    S.selectedCode = '';
    S.hoverIndex = null;
    R.Store.saveWatchlist();
    App.render(true);
    App.refresh(false);
    return true;
  };

  function groupNameTaken(name, exceptId) {
    return S.groups.some(function (g) { return g.id !== exceptId && g.name === name; });
  }

  App.addGroup = function (name) {
    var n = R.Store.cleanName(name);
    if (!n) {
      var i = S.groups.length + 1;
      do { n = '分组 ' + i; i += 1; } while (groupNameTaken(n));
    }
    if (groupNameTaken(n)) { R.Toast.show('已有同名分组：' + n); return null; }
    var g = R.Store.makeGroup(n);
    S.groups.push(g);
    S.activeGroupId = g.id;
    S.selectedCode = '';
    S.hoverIndex = null;
    R.Store.saveWatchlist();
    App.render(true);
    return g;
  };

  App.renameGroup = function (id, name) {
    var g = S.groups.find(function (x) { return x.id === id; });
    if (!g) return false;
    var n = R.Store.cleanName(name);
    if (!n) { R.Toast.show('分组名不能为空'); return false; }
    if (groupNameTaken(n, id)) { R.Toast.show('已有同名分组：' + n); return false; }
    if (g.name === n) return true;
    g.name = n;
    R.Store.saveWatchlist();
    App.render(true);
    return true;
  };

  App.removeGroup = function (id) {
    var fixed = S.groups.find(function (g) { return g.id === id; });
    if (fixed && fixed.fixed) {
      R.Toast.show('「' + fixed.name + '」是系统分组，不能删除');
      return false;
    }
    if (S.groups.length <= 1) { R.Toast.show('至少保留一个分组'); return false; }
    var idx = -1;
    for (var i = 0; i < S.groups.length; i++) if (S.groups[i].id === id) { idx = i; break; }
    if (idx < 0) return false;

    var gone = S.groups[idx];
    var dropped = 0;
    S.stocks = S.stocks.filter(function (s) {
      if (s.group !== id) return true;
      dropped += 1;
      return false;
    });
    S.groups = S.groups.filter(function (g) { return g.id !== id; });

    if (S.activeGroupId === id) {
      S.activeGroupId = S.groups[Math.min(idx, S.groups.length - 1)].id;
      S.selectedCode = '';
      S.hoverIndex = null;
    }

    R.Store.saveWatchlist();
    App.render(true);
    App.refresh(false);
    R.Toast.show(dropped
      ? '已删除「' + gone.name + '」及组内 ' + dropped + ' 只股票'
      : '已删除「' + gone.name + '」');
    return true;
  };

  /* —— 手风琴展开 / 收起分时图 —— */
  App.toggleStock = function (code) {
    if (!code) return;
    if (S.selectedCode === code) {
      S.selectedCode = '';
      S.hoverIndex = null;
      if (R.EmCharts) R.EmCharts.resetHover();
      App.render(true);
      return;
    }
    App.switchStock(code);
  };

  App.switchStock = function (code) {
    if (!code) return;
    S.selectedCode = code;
    S.hoverIndex = null;
    if (R.EmCharts) R.EmCharts.resetHover();
    R.Guard.dropStale(code);
    if (!S.seriesCache[code] && (S.rawKlinesCache[code] || S.priceCache[code])) {
      try { R.Series.buildDetail(code, null, R.Series.cachedPriceRes(code), null, Date.now()); } catch (e) {}
    }
    R.Series.synthesizeTail(code);
    App.render(true);
    if (!isEtf(findStock(code)) && !R.Series.truthOf(code)) {
      darkPendingRetries = 0;
      setTimeout(function () { if (S.selectedCode === code) pollDark(true); }, 250);
    }
    var fresh = !!S.seriesCache[code] && (Date.now() - (detailTs[code] || 0) < detailTtl(code));
    fetchDetail(code, !fresh).then(function () { if (S.selectedCode === code) App.renderSoon(); }).catch(noop);
  };

  function inGroup(code, gid) {
    for (var i = 0; i < S.stocks.length; i++) {
      if (S.stocks[i].code === code && S.stocks[i].group === gid) return S.stocks[i];
    }
    return null;
  }

  function finishAdd(code, name, market, kind) {
    var g = App.activeGroup();
    var gname = g ? g.name : '';
    if (inGroup(code, S.activeGroupId)) {
      App.switchStock(code);
      R.Toast.show('已在当前分组');
      return;
    }
    var twin = findStock(code);
    S.stocks.push({
      code: code,
      name: name || (twin && twin.name) || code,
      market: market == null ? ((twin && twin.market) | 0) : (market | 0),
      kind: kind === undefined ? ((twin && twin.kind) || '') : kind,
      group: S.activeGroupId
    });
    S.selectedCode = code;
    S.hoverIndex = null;
    R.Guard.dropStale(code);
    R.Store.saveWatchlist();
    App.render(true);
    App.refresh(true, true);
    R.Toast.show('已添加到「' + gname + '」：' + (name || code));
  }

  function pickSecurity(list, input) {
    var usable = (list || []).filter(function (i) {
      if (!i || !i.Code) return false;
      var cls = i.Classify, mkt = String(i.MktNum);
      return (cls === 'AStock' || cls === 'Fund') && (mkt === '0' || mkt === '1');
    });
    for (var i = 0; i < usable.length; i++) if (String(usable[i].Code) === input) return usable[i];
    return usable[0] || null;
  }

  function refineStock(code, name, market, kind) {
    var changed = false, kindChanged = false, i;
    for (i = 0; i < S.stocks.length; i++) {
      var s = S.stocks[i];
      if (s.code !== code) continue;
      if (name && s.name !== name) { s.name = name; changed = true; }
      if (s.market !== market) { s.market = market; changed = true; }
      if (s.kind !== kind) { s.kind = kind; kindChanged = true; }
    }
    if (!changed && !kindChanged) return;
    if (kindChanged) {
      delete S.seriesCache[code];
      delete S.rawKlinesCache[code];
    }
    R.Store.saveWatchlist();
    App.render(true);
    if (kindChanged && code === S.selectedCode) { detailTs[code] = 0; fetchDetail(code, true); }
  }

  App.addStock = function (raw, preset) {
    if (preset && preset.code) {
      finishAdd(String(preset.code), String(preset.name || preset.code), preset.market | 0, preset.kind || '');
      if (C.USE_MOCK_DATA && R.MockData) { R.MockData.ensureStock(findStock(preset.code)); App.render(true); }
      return;
    }
    var input = String(raw || '').trim();
    if (!input) { R.Toast.show('请输入 6 位代码或名称'); return; }
    var six = /^\d{6}$/.test(input);
    var addedGid = null;
    if (six) {
      var existed = inGroup(input, S.activeGroupId);
      finishAdd(input, input, R.marketId(input), R.isFundCode(input) ? 'etf' : '');
      if (C.USE_MOCK_DATA && R.MockData) { R.MockData.ensureStock(findStock(input)); App.render(true); return; }
      if (!existed) addedGid = S.activeGroupId;
    }
    if (C.USE_MOCK_DATA) { R.Toast.show('演示模式请输入 6 位代码或从列表选择'); return; }

    R.Api.search(input).then(function (res) {
      var list = (res && res.QuotationCodeTable && res.QuotationCodeTable.Data) || [];
      var m = pickSecurity(list, input);
      if (!m) {
        if (!six) { R.Toast.show('没找到「' + input + '」，试试 6 位代码'); return; }
        var q = S.quotesMap && S.quotesMap[input];
        if (addedGid && res && res.QuotationCodeTable && !(q && q.price > 0)) {
          S.stocks = S.stocks.filter(function (s) { return !(s.code === input && s.group === addedGid); });
          if (S.selectedCode === input) { S.selectedCode = ''; S.hoverIndex = null; }
          R.Store.saveWatchlist();
          App.render(true);
          R.Toast.show('没找到代码 ' + input + '，已撤销添加', 3200);
        }
        return;
      }
      var c = String(m.Code);
      var kind = m.Classify === 'Fund' ? 'etf' : '';
      var mkt = String(m.MktNum) === '1' ? 1 : 0;
      if (six) { if (c === input) refineStock(c, String(m.Name || c), mkt, kind); return; }
      finishAdd(c, String(m.Name || c), mkt, kind);
    }).catch(function () {
      if (!six) R.Toast.show('请输入 6 位代码或名称');
    });
  };

  /* 识图等批量入口：一次落盘、一次渲染、一次刷新，避免逐只添加时反复拉行情 */
  App.addStocks = function (items) {
    var list = Array.isArray(items) ? items : [];
    var added = [], skipped = 0, seen = {};
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (!p || !/^\d{6}$/.test(String(p.code || ''))) continue;
      var code = String(p.code);
      if (seen[code] || inGroup(code, S.activeGroupId)) { skipped += 1; continue; }
      seen[code] = 1;
      S.stocks.push({
        code: code,
        name: String(p.name || code),
        market: p.market === 1 ? 1 : 0,
        kind: p.kind === 'etf' ? 'etf' : '',
        group: S.activeGroupId
      });
      added.push(code);
    }
    if (!added.length) return { added: [], skipped: skipped };
    R.Store.saveWatchlist();
    S.selectedCode = '';
    S.hoverIndex = null;
    App.render(true);
    App.refresh(true, true);
    if (C.USE_MOCK_DATA && R.MockData) {
      added.forEach(function (c) { R.MockData.ensureStock(findStock(c)); });
      App.render(true);
    }
    R.Toast.show('已添加 ' + added.length + ' 只' + (skipped ? '，跳过 ' + skipped + ' 只重复' : ''), 2600);
    return { added: added, skipped: skipped };
  };

  App.removeStock = function (code) {
    var gid = S.activeGroupId;
    var before = S.stocks.length;
    S.stocks = S.stocks.filter(function (s) { return !(s.code === code && s.group === gid); });
    if (S.stocks.length === before) return;
    if (S.selectedCode === code) {
      S.selectedCode = '';
      S.hoverIndex = null;
    }
    R.Store.saveWatchlist();
    App.render(true);
    App.refresh(false);
    R.Toast.show('已移除 ' + code, 2200);
  };

  /* —— 启动 —— */
  App.start = function () {
    R.Palette.load();
    R.Store.loadSnapshot();
    R.Store.loadWatchlist();
    if (C.USE_MOCK_DATA && R.MockData) {
      R.MockData.seedWatchlist();
      R.MockData.populateAll();
    }
    S.selectedCode = '';

    R.Topbar.init();
    R.ScrollFade.init();
    if (R.ScanStock) R.ScanStock.init();
    if (R.ListSort) R.ListSort.init();
    R.Watchlist.init();
    if (R.WatchGroups) R.WatchGroups.init();
    if (R.HoldPnl) R.HoldPnl.init();
    if (R.Overview) R.Overview.init();
    if (R.AuctionSheet) R.AuctionSheet.init();
    if (R.SubEditor) R.SubEditor.init();
    R.RadarPanel.init();
    if (R.PixelArena) R.PixelArena.init();
    R.TrendChart.init($('chartTrend'));
    if (R.Min1Charts) {
      R.Min1Charts.initMain($('chartMin1'));
      R.Min1Charts.initHighLow($('chartMin1HighLow'));
      R.Min1Charts.initDiff($('chartMin1Diff'));
    }
    if (R.VolumeChart) R.VolumeChart.init($('chartVolume'));
    if (R.AbsorbChart) R.AbsorbChart.init($('chartAbsorb'));
    if (R.EmCharts) R.EmCharts.init({ realtime: $('chartRealtime'), rtTime: $('rtFlowTime') });

    App.render(true);
    App.refresh(false);
    R.Topbar.restartCountdown();

    if (R.Store.pullRemote) {
      R.Store.pullRemote(function (changed) {
        if (R.WatchGroups) R.WatchGroups.render();
        if (!changed) return;
        detailTs = {};
        S.seriesCache = {};
        S.rawKlinesCache = {};
        S.priceCache = {};
        S.selectedCode = '';
        App.render(true);
        App.refresh(true);
        R.Toast.show('已同步硬盘存档（' + S.groups.length + ' 组 / ' + S.stocks.length + ' 只）', 3000);
      });
    }

    R.Store.onExternalChange(function () {
      App.cancelRenderSoon();
      detailTs = {};
      App.render(true);
      App.refresh(false);
    });

    var hiddenAt = 0;
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { hiddenAt = Date.now(); R.Store.flush(true); return; }
      var away = hiddenAt ? Date.now() - hiddenAt : 1e9;
      hiddenAt = 0;
      if (away < 20000) return;
      detailTs = {};
      if (S.isRefreshing) setTimeout(function () { App.refresh(false); }, 600);
      else App.refresh(false);
    });
    window.addEventListener('pagehide', function () { R.Store.flush(true); });
  };

  App.start();
})(window.Radar);
