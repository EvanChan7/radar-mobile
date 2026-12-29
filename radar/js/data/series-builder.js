/* ============================================================
   data/series-builder.js · 把东财原始数据组装成图表直接可用的序列
   · 241 分钟槽位字典对齐分时价格与五档资金流
   · 实时快照尾部合帧（盘中每次快照都刷新最后一根分钟线）
   · 盘后日线序列（含净占比、涨跌幅，供历史资金流向表使用）
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, T = R.Time, F = R.Fmt;

  /* 暗盘估算：只有累计快照（观察池列表、历史日线）时走这里；盘中分钟序列走 R.DarkModel.series。
     算法与口径见 model/dark-model.js。price / vwap / preClose 参数保留是为了兼容旧调用，不再参与计算
     （旧版用「价格相对 VWAP」的项推暗盘，等于用价格解释资金，已去掉）。 */
  function computeDarkPoolMinute(mainWan, superWan, bigWan, medWan, smallWan) {
    return R.DarkModel.pointwise(mainWan, medWan, smallWan);
  }

  /* —— 东财暗盘真值（由 /api/dark 取回，见 dark_feed.py）——
     S.darkTruth[code] = { an: 元, m7, m8, series: [["HH:MM", 元]...], date: 'YYYYMMDD', today, ts }
     有真值就用真值；没有（页面不是从本地服务打开、ETF、榜单里没有这只票）才退回 dark-model.js 的估算。 */
  function truthOf(code) {
    var t = S.darkTruth && S.darkTruth[code];
    return (t && isFinite(+t.m8)) ? t : null;
  }

  /* 卡片「含暗盘」读数只认东财真值：m8（含暗盘总额）+ an（暗盘增量）。
     绝不让图表估算值 / 日线回填值覆盖它 —— 那些路径量纲不可靠，正是 -31亿 误报的源头。
     真值日期必须是当下这个交易日，跨日榜单不能套到今天的快照上。 */
  function truthReading(code) {
    var t = truthOf(code);
    if (!t) return null;
    var dd = String(t.date || '');
    if (/^\d{8}$/.test(dd)) dd = dd.slice(0, 4) + '-' + dd.slice(4, 6) + '-' + dd.slice(6, 8);
    if (dd && !T.sameSessionDay(dd)) return null;
    var total = Number(t.m8) / 1e4, delta = Number(t.an) / 1e4;
    return {
      delta: isFinite(delta) ? delta : 0,
      total: isFinite(total) && Math.abs(total) > 0 ? total : undefined
    };
  }

  /* 把真值读数强制写回卡片与当日汇总（估算曲线仍留在 intraday 里画图） */
  function applyTruthReading(code, q, cache) {
    var tr = truthReading(code);
    if (!tr) return;
    if (tr.total !== undefined) q.darkWan = tr.total;
    q.darkDeltaWan = tr.delta;
    /* 榜单 m7 就是东财「主力明盘净流入」真值 —— 与含暗盘 m8 同源。
       用户要求东财真值是唯一正确值：只要榜单到了，主力读数一律以 m7 为准，
       快照 f62 仅在榜单未到时临时顶上，绝不反过来覆盖真值。 */
    var t = truthOf(code);
    if (t) {
      var m7 = Number(t.m7) / 1e4;
      if (isFinite(m7) && Math.abs(m7) > 0) q.mainWan = m7;
    }
    if (cache && cache.summary) cache.summary.dark['1d'] = q.darkWan;
  }

  /* 暗盘兜底（没有东财真值时）：场内基金不估（暗盘榜只有个股，估了也没意义），其余走价格驱动粗估 */
  function estimateDark(code, list) {
    if (R.isFundCode(code)) {
      var prev = 0;
      list.forEach(function (pt) { pt.darkDeltaWan = 0; pt.darkWan = pt.mainWan || 0; pt.minDarkWan = pt.darkWan - prev; prev = pt.darkWan; });
      return { mode: 'none' };
    }
    return R.DarkModel.series(list);
  }

  /* 把真值摊到整条分钟序列上；返回 anchor 结果（含 knots 真值点个数），没用上返回 null。
     knots 会让图表知道「现在只有首尾两点，是插值连线，不是真实分时形状」。 */
  function applyDarkTruth(code, list) {
    var t = truthOf(code);
    if (!t || !list || !list.length) return null;
    /* 榜单日期必须和这条序列是同一天：休市日榜单回退到上一交易日，分时也是上一交易日，对得上；
       但缓存里若还留着更早一天的分时，就别把今天的暗盘往上套。 */
    var pc = S.priceCache && S.priceCache[code];
    var seriesDay = pc && pc.dataDate ? String(pc.dataDate).replace(/-/g, '') : '';
    if (seriesDay && t.date && seriesDay !== t.date) return null;
    return R.DarkModel.anchor(list, t, T.slotIdx) || null;
  }

  /* 实时成交量 = 当日累计量 − 已入列分钟量之和。
     两路数据错开时（分时比快照新、或序列里有估算出来的量），这个差会变成负数或者
     大得离谱。旧实现遇到这种情况直接返回旧值，于是柱子永久冻住——「成交量卡死在
     某个高度不动」就是这么来的。现在退回增量法：这一小段时间实际多出来多少量，
     就加到当前这根上，单调、不回退，也不会算错。 */
  function liveVol(list, upto, q, fb, dv) {
    if (!(q.volume > 0)) return fb;
    var sum = 0, mx = 0;
    for (var i = 0; i < upto; i++) { var v = list[i].vol || 0; sum += v; if (v > mx) mx = v; }
    var d = q.volume - sum;
    if (d < 0) return (dv > 0) ? (fb + dv) : fb;

    /* 单分钟量不可能离谱到哪儿去。优先按「已入列分钟的最大量」卡上限；序列里几乎
       没有有效量时（分时数据缺失，sum ≈ 0），mx 会是 0，旧的 mx*6 保护完全失效，
       于是当天的累计量被整根塞进柱子，图上就是一根穿天的巨柱。这里用「当日均分钟
       量」补一个上限，把这种情况挡住。 */
    var cap = mx > 0 ? mx * 6 : (q.volume / Math.max(1, upto + 1)) * 10;
    if (cap > 0 && d > cap) return (dv > 0) ? (fb + dv) : fb;
    return d;
  }

  /* —— 分钟价格序列 —— */
  function parsePriceRows(rows) {
    var parsed = [], lastDate = '';
    for (var i = 0; i < rows.length; i++) {
      var p = String(rows[i] || '').split(',');
      if (p.length < 3) continue;
      var hhmm = F.hhmm(p[0]); if (!hhmm) continue;
      var date = F.ymd(p[0]);
      var px = parseFloat(p[2]);
      if (!(px > 0)) px = parseFloat(p[1]);
      if (!(px > 0)) continue;
      var openP = parseFloat(p[1]) || px;
      parsed.push({
        date: date, time: hhmm, open: openP, price: px,
        high: parseFloat(p[3]) || Math.max(openP, px), low: parseFloat(p[4]) || Math.min(openP, px),
        vol: parseFloat(p[5]) || 0, amt: parseFloat(p[6]) || 0, avg: parseFloat(p[7]) || 0
      });
      if (date) lastDate = date;
    }
    var out = [], cumVol = 0, cumAmt = 0;
    for (var k = 0; k < parsed.length; k++) {
      var r = parsed[k];
      if (lastDate && r.date && r.date !== lastDate) continue;
      cumVol += r.vol; cumAmt += r.amt;
      var calc = (cumVol > 0 && cumAmt > 0) ? cumAmt / (cumVol * 100) : r.price;
      var vwap = (r.avg > 0 && Math.abs(r.avg - r.price) / r.price < 0.25) ? r.avg : calc;
      if (!(vwap > 0) || Math.abs(vwap - r.price) / r.price >= 0.25) vwap = r.price;
      out.push({ date: lastDate, time: r.time, slotIdx: T.slotIdx(r.time), open: r.open, price: r.price, high: r.high, low: r.low, vol: r.vol, amt: r.amt, vwap: vwap });
    }
    return { dataDate: lastDate, list: out };
  }

  /* 单调合并：新交易日覆盖旧日，同日按分钟时间戳去重，永不回退 */
  function mergePriceList(oldEntry, newEntry) {
    if (!newEntry || !newEntry.list || !newEntry.list.length) return oldEntry || { dataDate: '', preClose: 0, list: [] };
    if (!oldEntry || !oldEntry.list || !oldEntry.list.length) return newEntry;
    if (newEntry.dataDate && oldEntry.dataDate && newEntry.dataDate > oldEntry.dataDate) return newEntry;
    if (newEntry.dataDate && oldEntry.dataDate && newEntry.dataDate < oldEntry.dataDate) return oldEntry;
    var map = {}, order = [], i;
    for (i = 0; i < oldEntry.list.length; i++) { var pt = oldEntry.list[i]; if (!map[pt.time]) order.push(pt.time); map[pt.time] = pt; }
    for (i = 0; i < newEntry.list.length; i++) { var np = newEntry.list[i]; if (!map[np.time]) order.push(np.time); map[np.time] = np; }
    order.sort();
    return {
      dataDate: newEntry.dataDate || oldEntry.dataDate,
      preClose: newEntry.preClose || oldEntry.preClose,
      list: order.map(function (t) { return map[t]; })
    };
  }

  function mergeFflowRows(oldObj, newRows) {
    if (!newRows || !newRows.length) return oldObj ? oldObj.rows : [];
    var newDate = F.ymd(newRows[newRows.length - 1]);
    if (!oldObj || !oldObj.rows || !oldObj.rows.length) return newRows;
    var oldDate = oldObj.dataDate || F.ymd(oldObj.rows[oldObj.rows.length - 1]);
    if (newDate && oldDate && newDate > oldDate) return newRows;
    if (newDate && oldDate && newDate < oldDate) return oldObj.rows;
    var map = {}, order = [];
    function put(r) { var t = F.hhmm(String(r).split(',')[0]); if (t) { if (!map[t]) order.push(t); map[t] = r; } }
    oldObj.rows.forEach(put);
    newRows.forEach(put);
    order.sort();
    return order.map(function (t) { return map[t]; });
  }

  function cachedPriceRes(code) {
    var c = S.priceCache[code];
    return (c && c.list && c.list.length) ? { source: 'cache', preClose: c.preClose, list: c.list } : { source: 'none', preClose: 0, list: [] };
  }

  /* 这只代码是不是场内基金（ETF / LOF）。类型记在观察池记录上，
     同一只票在多个分组里各有一条，随便命中哪条都一样。 */
  function isFundStock(code) {
    for (var i = 0; i < S.stocks.length; i++) if (S.stocks[i].code === code) return S.stocks[i].kind === 'etf';
    return false;
  }

  /* trends2 返回 → 合并进价格缓存 */
  function ingestTrends(code, res) {
    var data = res && res.data;
    var parsed = parsePriceRows((data && data.trends) || []);
    if (parsed.list.length) {
      var pc = data ? (parseFloat(data.preClose) || parseFloat(data.preKPrice) || 0) : 0;
      var merged = mergePriceList(S.priceCache[code], { dataDate: parsed.dataDate, preClose: pc, list: parsed.list });
      S.priceCache[code] = merged;
      return { source: 'trends2', preClose: merged.preClose, list: merged.list };
    }
    return cachedPriceRes(code);
  }

  /* 资金异常审计：环形缓冲 200 条，只记被拦下的异常帧，正常帧不占内存。
     现场取证用：控制台执行 Radar.debugFlow() 就能看到每次跳变被拦的原因与幅度。 */
  function auditFlow(code, rec) {
    S.flowAudit = S.flowAudit || [];
    rec.code = code; rec.t = Date.now();
    S.flowAudit.push(rec);
    if (S.flowAudit.length > 200) S.flowAudit.shift();
  }
  R.debugFlow = function () { return (S.flowAudit || []).slice(); };

  /* —— 观察池快照 —— */
  function ratioOf(raw, wanVal, amountYuan) {
    var r = parseFloat(raw);
    if (!isNaN(r)) return r;
    return amountYuan > 0 ? ((wanVal * 10000) / amountYuan) * 100 : 0;
  }

  function bookMatchesQuote(book, quoteTs) {
    if (!book || !/^\d{14}$/.test(String(book.timeTag || '')) || !(+quoteTs > 0)) return false;
    var tag = String(book.timeTag);
    var bookTs = Math.floor(Date.UTC(+tag.slice(0, 4), +tag.slice(4, 6) - 1, +tag.slice(6, 8),
      +tag.slice(8, 10) - 8, +tag.slice(10, 12), +tag.slice(12, 14)) / 1000);
    return Math.abs(bookTs - (+quoteTs)) <= 12;
  }

  function ingestSnapshots(json) {
    if (!(json && json.data && json.data.diff)) return false;
    var inPre = T.isPre0915();
    var active = T.isActive();
    for (var i = 0; i < json.data.diff.length; i++) {
      var d = json.data.diff[i], code = String(d.f12);
      if (!code) continue;
      /* 行情数组以 6 位代码为键，指数与个股可能同码（上证指数 000001 / 平安银行 000001）。
         这四个指数不写入个股 quotesMap，避免覆盖真实股票。 */
      var marketCode = String(d.f13) + '.' + code;
      if (marketCode === '1.000001' || marketCode === '0.399001' ||
          marketCode === '0.399006' || marketCode === '1.000688') continue;
      var prev = S.quotesMap[code] || {};
      var rawPrice = parseFloat(d.f2);
      var preClose = parseFloat(d.f18) || prev.preClose || 0;
      if (inPre && !(rawPrice > 0) && prev.price > 0) continue;

      /* —— 数据归属交易日校验（2026-12-01）——
         东财在开盘前、以及传输层抖动/回旧缓存时，会把「上一交易日的收盘快照」原样发回来
         （f2/f62 都是昨天的，f124 时间戳也停在昨天 15:00 之后）。旧代码不看这一层，
         于是把昨天的累计主力净流入当成今天的展示，出现「明明只流出一千多万，卡片却是几个亿」，
         09:15 一开又突然掉回真值 —— 这就是用户说的「跳变」。
         判据取 f124（行情最后更新时间）的北京自然日：
           · 盘中拿到非当日快照 = 脏数据，整条丢弃，宁可画面停一帧也不写错值；
           · 非盘中（盘前 / 隔日）= 只承接昨收价，资金与涨跌一律当作「无数据」。 */
      var dataDay = T.ymdOfSec(d.f124);
      /* 时间戳缺失时不能默认「是今天」——sameSessionDay('') 老实现直接放行，
         而中转回旧值 / 部分上游节点恰恰就是不返 f124。这里只让价格继续用，
         资金另由 flowOK 判死（见下）。 */
      var dayOK = dataDay ? T.sameSessionDay(dataDay) : true;
      if (!dayOK && active) continue;
      if (!dayOK) {
        var lastClose = rawPrice > 0 ? rawPrice : (prev.preClose > 0 ? prev.preClose : prev.price);
        if (!(lastClose > 0)) continue;
        var lastStk = S.stocks.find(function (s) { return s.code === code; });
        if (lastStk && d.f14) lastStk.name = d.f14;
        var staleQuoteTs = Number(d.f124) || 0;
        var lastBook = bookMatchesQuote(d._txBook, staleQuoteTs) ? d._txBook :
          (bookMatchesQuote(prev._txBook, staleQuoteTs) ? prev._txBook : null);
        S.quotesMap[code] = {
          code: code, name: d.f14 || prev.name || (lastStk ? lastStk.name : code),
          market: d.f13 !== undefined ? d.f13 : R.marketId(code),
          /* 昨收 = 上一交易日收盘价（f2），不是 f18（那是再前一天的收盘） */
          price: lastClose, priceFresh: false, preClose: lastClose, open: lastClose,
          changePct: 0, changeAmt: 0,
          volume: 0, amount: 0, turnover: 0, volRatio: 0,
          circMV: parseFloat(d.f21) || prev.circMV || 0,
          mainWan: undefined, darkWan: undefined, darkDeltaWan: undefined,
          mainFlowFresh: false, amountFresh: false, volRatioFresh: false, volumeFresh: false,
          superWan: undefined, bigWan: undefined, medWan: undefined, smallWan: undefined,
          mainRatio: undefined, superRatio: undefined, bigRatio: undefined,
          medRatio: undefined, smallRatio: undefined,
          dataDay: dataDay, quoteTs: staleQuoteTs, staleDay: true, _txBook: lastBook
        };
        continue;
      }

      var price = rawPrice > 0 ? rawPrice : (prev.price > 0 ? prev.price : preClose);
      var changePct = rawPrice > 0 ? (parseFloat(d.f3) || 0) : (prev.changePct || 0);
      var changeAmt = rawPrice > 0 ? (parseFloat(d.f4) || 0) : (prev.changeAmt || 0);
      var rawVol = parseFloat(d.f5), volumeFresh = d.f5 !== '-' && d.f5 !== null && d.f5 !== undefined && isFinite(rawVol) && rawVol >= 0;
      var volumeValue = volumeFresh ? rawVol : (prev.volume || 0);
      var amountRaw = parseFloat(d.f6), amountFresh = d.f6 !== '-' && d.f6 !== null && d.f6 !== undefined && isFinite(amountRaw) && amountRaw > 0;
      var amountYuan = amountFresh ? amountRaw : (prev.amount || 0);
      /* 今开（f17）：盘前 f17 可能是 '-'，这时退回上一轮拿到的今开，再退到昨收。 */
      var openPx = parseFloat(d.f17);
      if (!(openPx > 0)) openPx = prev.open > 0 ? prev.open : 0;
      var highRaw = parseFloat(d.f15), lowRaw = parseFloat(d.f16);
      var highFresh = d.f15 !== '-' && d.f15 !== null && d.f15 !== undefined && isFinite(highRaw) && highRaw > 0;
      var lowFresh = d.f16 !== '-' && d.f16 !== null && d.f16 !== undefined && isFinite(lowRaw) && lowRaw > 0;
      var highValue = highFresh ? highRaw : (prev.high || 0);
      var lowValue = lowFresh ? lowRaw : (prev.low || 0);

      /* 没有归属日的快照不采信资金（价格照常用）：盘前 / 中转回旧值时 f124 常常缺字段，
         旧逻辑会把它当成今天的资金。 */
      var flowOK = !!dataDay && dayOK;
      var hasFlow = flowOK && d.f62 !== '-' && d.f62 !== null && d.f62 !== undefined && (!inPre || rawPrice > 0);
      function wanOf(raw, key) { return hasFlow ? (parseFloat(raw) || 0) / 10000 : prev[key]; }
      var mainWan = wanOf(d.f62, 'mainWan'), superWan = wanOf(d.f66, 'superWan'), bigWan = wanOf(d.f72, 'bigWan');
      var medWan = wanOf(d.f78, 'medWan'), smallWan = wanOf(d.f84, 'smallWan');

      /* —— 资金可信管道（v2）——
         现象：盘中卡片上的主力净流入会在「一千万」和「几个亿」之间来回跳。
         根因不止是跨日（那层已被 dataDay 拦住）：
           · 上游偶发地返回一帧换了口径 / 换了统计窗口的累计值，写进 quotesMap 就直接显示；
           · 大票的成交额动辄几十亿，「净额 ≤ 成交额」这条量级校验对它几乎不设防
             （茅台成交 70 亿，6 亿的主力净额完全"自洽"）；
           · 单帧脏值只要 prev 没有基准（跨日清理后的第一帧、乱序旧帧）就会直接落地。
         所以资金改成「两票制」：单帧异常不显示，连续两帧一致才认。
         主力净额是分钟级慢变量，晚一个心跳周期确认不会丢信息，但卡片永远不会闪。

         变化上限：主力净额是成交额切出来的一部分，两次快照之间它的变化不可能超过
         这段时间新增的成交额（留 2% + 300 万给取整与时钟误差）。 */
      var flowTs = Number(d.f124) || 0;
      var flowAccepted = false, flowReason = '', flowUnconfOut = 0;
      if (hasFlow && mainWan !== undefined) {
        if (prev._flowUnconf) {
          /* 首帧还没被第二帧验证过：这一帧直接以它为准（允许纠正一次）。
             最坏情况是首帧恰好是脏值 —— 那它最多在屏上待一个心跳周期就被改回来，
             而不是像以前那样被当成「可信基准」一直留在那儿。 */
          flowAccepted = true; flowReason = 'settle';
        } else if (prev.mainWan === undefined || !(prev._flowTs > 0)) {
          /* 当日第一帧：没有可比基准，dataDay 已保证它属于今天，先显示出来 */
          flowAccepted = true; flowReason = 'first'; flowUnconfOut = 1;
        } else if (flowTs > 0 && flowTs < prev._flowTs) {
          /* 乱序到达的旧帧：资金整帧丢弃，只留价格 */
          flowAccepted = false; flowReason = 'out-of-order';
        } else {
          var baseAmt = prev._flowAmt !== undefined ? prev._flowAmt : (prev.amount || 0);
          var dAmtWan = Math.max(0, amountYuan - baseAmt) / 1e4;
          var flowCapWan = dAmtWan * 1.02 + 300;
          var delta = mainWan - prev.mainWan;
          if (Math.abs(delta) <= flowCapWan) {
            flowAccepted = true; flowReason = 'ok';
          } else {
            var pend = prev._flowPending;
            var tol = Math.max(Math.abs(pend && pend.v) * 0.1, 300);
            if (pend && Math.abs(mainWan - pend.v) <= tol) {
              flowAccepted = true; flowReason = 'confirmed';   // 连续两帧一致 → 真的变了
            } else {
              flowAccepted = false; flowReason = 'spike';
            }
          }
        }
      }

      if (!flowAccepted) {
        if (hasFlow) {
          /* 异常帧：保留上一次的可信值，候选值暂存等下一帧确认 */
          var rawMain = mainWan;
          if (flowReason === 'spike') prev._flowPending = { v: rawMain, ts: flowTs };
          mainWan = prev.mainWan; superWan = prev.superWan; bigWan = prev.bigWan;
          medWan = prev.medWan; smallWan = prev.smallWan;
          hasFlow = false;
          auditFlow(code, { r: flowReason, cur: Math.round(prev.mainWan), raw: Math.round(rawMain), amt: Math.round(amountYuan / 1e4), at: flowTs });
        }
      } else if (prev._flowPending) {
        prev._flowPending = undefined;
      }
      var flowAmt = flowAccepted ? amountYuan : prev._flowAmt;
      var flowTsOut = flowAccepted ? flowTs : prev._flowTs;

      var vwapEst = (parseFloat(d.f5) > 0 && amountYuan > 0) ? (amountYuan / (parseFloat(d.f5) * 100)) : price;
      if (!(vwapEst > 0) || Math.abs(vwapEst - price) / (price || 1) >= 0.25) vwapEst = price;
      /* 真值没到时「含暗盘」与明盘持平（暗盘增量 0）：宁可显示「没有额外暗盘」，
         也不再用「成交额×涨幅」估出几十亿的假数字 —— 那正是荣联科技 -31亿 误报的来源。
         真值到达后由 truthOf 分支覆盖为东财真实值。 */
      var dark = { mainWan: mainWan, darkDeltaWan: 0, totalWithDarkWan: mainWan !== undefined ? mainWan : prev.darkWan };
      var tr = truthReading(code);
      if (tr) {
        /* 东财榜单实测 400/400 满足「字段8 == 字段6 + 字段7」，即 m8 就是含暗盘总额。
           直接用 m8 做读数，与东财 App 显示严格一致（不再依赖 f62 与 m7 的微小口径差）。 */
        var totalWan = tr.total !== undefined ? tr.total : (mainWan !== undefined ? (mainWan + tr.delta) : prev.darkWan);
        /* 明盘读数同样锁定东财 m7：快照 f62 只是一路中间量，真值到了就以真值为准，
           避免「主力卡片走 f62、含暗盘走榜单」的两套口径。 */
        var t = truthOf(code);
        var m7 = t ? Number(t.m7) / 1e4 : NaN;
        var mainOut = (isFinite(m7) && Math.abs(m7) > 0) ? m7 : mainWan;
        dark = { mainWan: mainOut, darkDeltaWan: tr.delta, totalWithDarkWan: totalWan };
      }

      var stk = S.stocks.find(function (s) { return s.code === code; });
      if (stk && d.f14) stk.name = d.f14;

      var quoteTs = Number(d.f124) || 0;
      var freshBook = bookMatchesQuote(d._txBook, quoteTs) ? d._txBook :
        (bookMatchesQuote(prev._txBook, quoteTs) ? prev._txBook : null);
      S.quotesMap[code] = {
        code: code, name: d.f14 || prev.name || (stk ? stk.name : code),
        market: d.f13 !== undefined ? d.f13 : R.marketId(code),
        price: price, priceFresh: rawPrice > 0, preClose: preClose, open: openPx, high: highValue, low: lowValue,
        highFresh: highFresh, lowFresh: lowFresh, changePct: changePct, changeAmt: changeAmt,
        volume: volumeValue, volumeFresh: volumeFresh, amount: amountYuan,
        turnover: parseFloat(d.f8) || prev.turnover || 0,
        volRatio: parseFloat(d.f10) || prev.volRatio || 0,
        /* 行业板块名（f100）：'-' / 缺失时沿用上一轮的，不闪空 */
        industry: (d.f100 && d.f100 !== '-') ? String(d.f100) : (prev.industry || ''),
        circMV: parseFloat(d.f21) || prev.circMV || 0,
        mainFlowFresh: !!hasFlow,
        amountFresh: amountFresh,
        volRatioFresh: d.f10 !== '-' && d.f10 !== null && d.f10 !== undefined && isFinite(parseFloat(d.f10)) && parseFloat(d.f10) > 0,
        mainWan: dark.mainWan, darkWan: dark.totalWithDarkWan, darkDeltaWan: dark.darkDeltaWan,
        superWan: superWan, bigWan: bigWan, medWan: medWan, smallWan: smallWan,
        mainRatio: hasFlow ? ratioOf(d.f184, mainWan, amountYuan) : prev.mainRatio,
        superRatio: hasFlow ? ratioOf(d.f69, superWan, amountYuan) : prev.superRatio,
        bigRatio: hasFlow ? ratioOf(d.f75, bigWan, amountYuan) : prev.bigRatio,
        medRatio: hasFlow ? ratioOf(d.f81, medWan, amountYuan) : prev.medRatio,
        smallRatio: hasFlow ? ratioOf(d.f87, smallWan, amountYuan) : prev.smallRatio,
        dataDay: dataDay, quoteTs: quoteTs, staleDay: false,
        _flowAmt: flowAmt, _flowTs: flowTsOut, _flowPending: prev._flowPending, _flowUnconf: flowUnconfOut,
        _txBook: freshBook
      };
      /* 2026-12-15 P0：把现价喂给锁存器的 tick 累积器（池内每票每轮一次比较，不产生请求）。
         高抛公式吃的是「当前价」，而盘中冲高回落常常发生在一根快照之间 ——
         没有这层分钟极值，「摸到过 6.14」这件事就无从证明。 */
      if (R.HlLatch && R.HlLatch.tick) { try { R.HlLatch.tick(code, price, undefined, { high: highValue, low: lowValue }); } catch (e1) {} }
    }
    synthesizeTail(S.selectedCode);
    /* 这里原来还有一次 R.Store.saveWatchlist()，纯属多余：synthesizeTail 只动序列，
       不碰观察池。每轮快照都写一次 localStorage 的结果是——任何一次异常状态都会被
       立刻固化到存档里，所以去掉。观察池只在用户真正改动时落盘。 */
    R.Store.touch();
    return true;
  }

  /* —— 序列组装 —— */
  function buildDetail(code, fflowRes, priceRes, dayRes, nowTs) {
    var q = S.quotesMap[code];
    var prevCache = S.seriesCache[code];
    var plist = priceRes.list || [];
    var preClose = priceRes.preClose || (q ? q.preClose : 0) || (prevCache ? prevCache.preClose : 0) || 0;

    var rawKlines = (fflowRes && fflowRes.data && fflowRes.data.klines) ? fflowRes.data.klines : [];
    var klines = mergeFflowRows(S.rawKlinesCache[code], rawKlines);
    if (klines.length) S.rawKlinesCache[code] = { dataDate: F.ymd(klines[klines.length - 1]), rows: klines };

    var rawDay = (dayRes && dayRes.data && dayRes.data.klines) ? dayRes.data.klines : [];
    if (rawDay.length) { S.rawDayFlowCache[code] = rawDay; S.rawDayFlowTs[code] = nowTs; }
    else if (S.rawDayFlowCache[code]) rawDay = S.rawDayFlowCache[code];

    /* 没有任何可用数据时不要建空缓存（例如被丢弃的过时请求），否则会让之后首次进入该股票时失去「价格先出」 */
    var noIntraday = !klines.length && !plist.length;
    if (noIntraday && !rawDay.length) return;
    if (noIntraday && prevCache && prevCache.intraday && prevCache.intraday.length) return;

    var priceByTime = {}, i;
    for (i = 0; i < plist.length; i++) priceByTime[plist[i].time] = plist[i];

    var intraday = [], hasFlow = klines.length > 0;
    if (klines.length > 0 && plist.length > 0 && klines.length < plist.length * 0.8) {
      /* 稀疏资金流（例如服务端录制带只有部分分钟点）：保留全天全部价格/量能柱，
         将资金流按槽位线性插值对齐到 plist 上，不丢失分时主图精度。 */
      var fPts = [];
      for (var sj = 0; sj < klines.length; sj++) {
        var sfp = String(klines[sj] || '').split(',');
        if (sfp.length < 6) continue;
        var sTime = F.hhmm(sfp[0]); if (!sTime) continue;
        fPts.push({
          slotIdx: T.slotIdx(sTime),
          mainWan: (parseFloat(sfp[1]) || 0) / 10000, smallWan: (parseFloat(sfp[2]) || 0) / 10000,
          medWan: (parseFloat(sfp[3]) || 0) / 10000, bigWan: (parseFloat(sfp[4]) || 0) / 10000,
          superWan: (parseFloat(sfp[5]) || 0) / 10000
        });
      }
      fPts.sort(function (a, b) { return a.slotIdx - b.slotIdx; });
      if (fPts.length) {
        var fi = 0;
        for (var sp = 0; sp < plist.length; sp++) {
          var pp0 = plist[sp], sl = pp0.slotIdx;
          while (fi + 1 < fPts.length && fPts[fi + 1].slotIdx <= sl) fi++;
          var a = fPts[fi], b = (fi + 1 < fPts.length) ? fPts[fi + 1] : null;
          var w0 = 0, mW = 0, suW = 0, biW = 0, meW = 0, smW = 0;
          if (sl < fPts[0].slotIdx) {
            mW = suW = biW = meW = smW = 0;
          } else if (!b || b.slotIdx <= a.slotIdx || sl >= b.slotIdx) {
            mW = a.mainWan; suW = a.superWan; biW = a.bigWan; meW = a.medWan; smW = a.smallWan;
          } else {
            w0 = (sl - a.slotIdx) / (b.slotIdx - a.slotIdx);
            mW = a.mainWan + (b.mainWan - a.mainWan) * w0;
            suW = a.superWan + (b.superWan - a.superWan) * w0;
            biW = a.bigWan + (b.bigWan - a.bigWan) * w0;
            meW = a.medWan + (b.medWan - a.medWan) * w0;
            smW = a.smallWan + (b.smallWan - a.smallWan) * w0;
          }
          var sCalc = computeDarkPoolMinute(mW, suW, biW, meW, smW, pp0.price || 0, pp0.vwap || pp0.price || 0, preClose);
          var sPrev = intraday.length ? intraday[intraday.length - 1] : null;
          var firstSample = sl >= fPts[0].slotIdx && (!sPrev || sPrev.slotIdx < fPts[0].slotIdx);
          intraday.push({
            time: pp0.time, slotIdx: sl, price: pp0.price, vwap: pp0.vwap,
            open: pp0.open, high: pp0.high, low: pp0.low, vol: pp0.vol,
            mainWan: sCalc.mainWan, darkWan: sCalc.totalWithDarkWan, darkDeltaWan: sCalc.darkDeltaWan,
            minMainWan: (!sPrev || firstSample) ? 0 : (sCalc.mainWan - sPrev.mainWan),
            minDarkWan: (!sPrev || firstSample) ? 0 : (sCalc.totalWithDarkWan - sPrev.darkWan),
            superWan: suW, bigWan: biW, medWan: meW, smallWan: smW
          });
        }
      } else {
        hasFlow = false;
      }
    }
    if (!intraday.length && klines.length > 0) {
      var pi = 0, lastP = plist.length ? plist[0] : null;
      for (var j = 0; j < klines.length; j++) {
        var fp = String(klines[j] || '').split(',');
        if (fp.length < 6) continue;
        var fTime = F.hhmm(fp[0]); if (!fTime) continue;
        var mainWan = (parseFloat(fp[1]) || 0) / 10000, smallWan = (parseFloat(fp[2]) || 0) / 10000;
        var medWan = (parseFloat(fp[3]) || 0) / 10000, bigWan = (parseFloat(fp[4]) || 0) / 10000, superWan = (parseFloat(fp[5]) || 0) / 10000;

        while (pi < plist.length && plist[pi].time <= fTime) { lastP = plist[pi]; pi++; }
        var pObj = priceByTime[fTime] || lastP;
        var curPrice = pObj ? pObj.price : (q ? q.price : null);
        var curVwap = pObj ? (pObj.vwap > 0 ? pObj.vwap : pObj.price) : curPrice;
        var calc = computeDarkPoolMinute(mainWan, superWan, bigWan, medWan, smallWan, curPrice || 0, curVwap || 0, preClose);
        var prevPt = intraday.length ? intraday[intraday.length - 1] : null;

        intraday.push({
          time: fTime, slotIdx: T.slotIdx(fTime), price: curPrice, vwap: curVwap,
          open: pObj ? pObj.open : curPrice, high: pObj ? pObj.high : curPrice, low: pObj ? pObj.low : curPrice,
          vol: pObj ? pObj.vol : 0,
          mainWan: calc.mainWan, darkWan: calc.totalWithDarkWan, darkDeltaWan: calc.darkDeltaWan,
          minMainWan: prevPt ? (calc.mainWan - prevPt.mainWan) : calc.mainWan,
          minDarkWan: prevPt ? (calc.totalWithDarkWan - prevPt.darkWan) : calc.totalWithDarkWan,
          superWan: superWan, bigWan: bigWan, medWan: medWan, smallWan: smallWan
        });
      }
      /* 价格序列比资金流更新时，用最后一根资金流延续补齐，保证价格线不断 */
      if (plist.length > 0 && intraday.length > 0) {
        var lastF = intraday[intraday.length - 1], lastFSlot = lastF.slotIdx;
        for (var r = pi; r < plist.length; r++) {
          var pr = plist[r];
          if (pr.slotIdx > lastFSlot) {
            intraday.push({
              time: pr.time, slotIdx: pr.slotIdx, price: pr.price, vwap: pr.vwap, open: pr.open, high: pr.high, low: pr.low, vol: pr.vol,
              mainWan: lastF.mainWan, darkWan: lastF.darkWan, darkDeltaWan: lastF.darkDeltaWan, minMainWan: 0, minDarkWan: 0,
              superWan: lastF.superWan, bigWan: lastF.bigWan, medWan: lastF.medWan, smallWan: lastF.smallWan
            });
          }
        }
      }
    } else if (!intraday.length && plist.length > 0) {
      /* 资金流尚未返回：先只画价格线，资金线等数据到了再出现 */
      for (var o = 0; o < plist.length; o++) {
        var pp = plist[o];
        intraday.push({
          time: pp.time, slotIdx: pp.slotIdx, price: pp.price, vwap: pp.vwap, open: pp.open, high: pp.high, low: pp.low, vol: pp.vol,
          mainWan: 0, darkWan: 0, darkDeltaWan: 0, minMainWan: 0, minDarkWan: 0, superWan: 0, bigWan: 0, medWan: 0, smallWan: 0
        });
      }
    } else if (!intraday.length && prevCache && prevCache.intraday && prevCache.intraday.length) {
      intraday = prevCache.intraday; hasFlow = !!prevCache.hasFlow;
    }

    /* 2026-12-17 修：intraday 每根必须带上「归属交易日 date」与「分钟成交额 amt」。
       · date 缺失 → min1-indicators 的日切（DATE 变化才重置累计）认不出新的一天；
         历史 k1 与今日分时拼在一起时，vwap 会把昨日 / 重复量额一起累计（摊薄到一半），
         C > vwap*1.03 被放大成片假高抛 —— 两台手机一台有 k1 一台没有，表现就不一样。
       · amt 缺失 → compute 的 cumAmt 恒为 0，只能退回 pts.vwap；补上后
         图上信号与后台 hlOfPrices 用同一口径的 vwap。 */
    var intraDate = (S.priceCache[code] && S.priceCache[code].dataDate) ||
      (plist.length ? (plist[plist.length - 1].date || plist[0].date || '') : '') || '';
    if (intraDate) {
      for (var ud = 0; ud < intraday.length; ud++) {
        var pu = intraday[ud];
        if (!pu) continue;
        if (!pu.date) pu.date = intraDate;
        if (!(pu.amt > 0)) {
          var am = priceByTime[pu.time];
          if (am && am.amt > 0) pu.amt = am.amt;
        }
      }
    }

    /* 暗盘：有分钟资金流时先做价量兜底估算；有东财暗盘真值时无论是否有分钟流均应用真值桥接 */
    var darkInfo = hasFlow ? estimateDark(code, intraday) : null;
    if (intraday.length && !isFundStock(code)) {
      var a0 = applyDarkTruth(code, intraday);
      if (a0) darkInfo = { mode: 'truth', knots: a0.knots };
    }

    /* 盘后日线：净额 / 净占比 / 收盘价 / 涨跌幅 */
    var daily = [];
    for (var k = 0; k < rawDay.length; k++) {
      var dp = String(rawDay[k] || '').split(',');
      if (dp.length < 6) continue;
      var dMain = (parseFloat(dp[1]) || 0) / 10000, dSmall = (parseFloat(dp[2]) || 0) / 10000, dMed = (parseFloat(dp[3]) || 0) / 10000;
      var dBig = (parseFloat(dp[4]) || 0) / 10000, dSuper = (parseFloat(dp[5]) || 0) / 10000;
      var dClose = parseFloat(dp[11]) || null;
      var dCalc = computeDarkPoolMinute(dMain, dSuper, dBig, dMed, dSmall, dClose || 0, dClose || 0, preClose);
      function num(s) { var v = parseFloat(s); return isNaN(v) ? null : v; }
      daily.push({
        date: dp[0].slice(5), fullDate: dp[0], price: dClose, close: dClose, changePct: num(dp[12]),
        mainWan: dCalc.mainWan, darkWan: dCalc.totalWithDarkWan, darkDeltaWan: dCalc.darkDeltaWan,
        superWan: dSuper, bigWan: dBig, medWan: dMed, smallWan: dSmall,
        mainRatio: num(dp[6]), smallRatio: num(dp[7]), medRatio: num(dp[8]), bigRatio: num(dp[9]), superRatio: num(dp[10])
      });
    }
    if (!daily.length && prevCache && prevCache.daily) daily = prevCache.daily;

    var lastPt = intraday[intraday.length - 1];
    var pcDate = (S.priceCache[code] && S.priceCache[code].dataDate) || '';
    var dLast = daily.length ? daily[daily.length - 1] : null;
    /* 序列本身也必须属于当下这一天：缓存里留着的上一交易日分时不能被当成今天的资金回填 */
    var seriesDayOK = T.sameSessionDay(pcDate);
    var dTodayMatch = !!(seriesDayOK && dLast && ((pcDate && dLast.fullDate === pcDate) || (!pcDate && R.Session && R.Session.ymd && dLast.fullDate === R.Session.ymd(R.Time.beijingNow()))));

    /* 若分时资金流暂缺、但盘后日线已有当日（或最新分时同日）汇总，立即回填进快照以便右侧汇总表展示 */
    if (!hasFlow && dTodayMatch && q && q.mainWan === undefined) {
      q.mainWan = dLast.mainWan; q.superWan = dLast.superWan; q.bigWan = dLast.bigWan;
      q.medWan = dLast.medWan; q.smallWan = dLast.smallWan;
      if (dLast.mainRatio !== null) q.mainRatio = dLast.mainRatio;
      if (dLast.superRatio !== null) q.superRatio = dLast.superRatio;
      if (dLast.bigRatio !== null) q.bigRatio = dLast.bigRatio;
      if (dLast.medRatio !== null) q.medRatio = dLast.medRatio;
      if (dLast.smallRatio !== null) q.smallRatio = dLast.smallRatio;
      q.darkDeltaWan = dLast.darkDeltaWan;
      q.darkWan = dLast.darkWan;
      /* 日线回填的值同样要过管道：标记成「未确认」，下一帧快照一到就以快照为准。
         否则日线（收盘口径）会被当成本轮基准，之后的真实快照全被判成跳变、翻身不得。 */
      q._flowTs = 0; q._flowUnconf = 1;
    }

    var todayMain = (hasFlow && lastPt) ? lastPt.mainWan : ((q && q.mainWan !== undefined) ? q.mainWan : (dTodayMatch ? dLast.mainWan : null));
    var todayDark = (hasFlow && lastPt) ? lastPt.darkWan : ((q && q.darkWan !== undefined) ? q.darkWan : (dTodayMatch ? dLast.darkWan : null));

    /* 休市后仅在确有分钟资金流、且这条序列就是当日序列时才用末值校准快照，
       绝不用无资金流的 0 值、也不用上一交易日的序列覆盖快照真实净额 */
    if (q && lastPt && hasFlow && !T.isActive() && seriesDayOK) {
      q.mainWan = todayMain; q.darkWan = todayDark; q.darkDeltaWan = lastPt.darkDeltaWan;
      q.superWan = lastPt.superWan; q.bigWan = lastPt.bigWan; q.medWan = lastPt.medWan; q.smallWan = lastPt.smallWan;
      if (lastPt.price > 0 && !(q.price > 0)) q.price = lastPt.price;
    }

    function sumRecent(count, key) {
      if (!daily.length) return null;
      return daily.slice(-count).reduce(function (acc, it) { return acc + (it[key] || 0); }, 0);
    }

    var cache = S.seriesCache[code] = {
      code: code,
      /* ETF / 场内基金：资金线、卖点、预警这些都不用算，图上只有价格和 VWAP */
      isEtf: isFundStock(code),
      darkInfo: darkInfo,   // 暗盘估算的当前折算系数与置信度（{rMed, rSmall, conf, tMain}）
      preClose: preClose, intraday: intraday, daily: daily, hasFlow: hasFlow, sellCount: 0, cfgVer: S.cfgVer,
      /* 快照累计成交量的水位线：liveVol 的兜底分支要用它算增量 */
      prevQVol: (q && q.volume > 0) ? q.volume : 0,
      summary: {
        main: { '1d': todayMain, '5d': sumRecent(5, 'mainWan'), '20d': sumRecent(20, 'mainWan') },
        dark: { '1d': todayDark, '5d': sumRecent(5, 'darkWan'), '20d': sumRecent(20, 'darkWan') }
      }
    };
    /* 真值finally：卡片与汇总只看东财真值，估算曲线只服务于图形，绝不污染读数 */
    if (q) applyTruthReading(code, q, cache);
    /* 卖点引擎统一走「容器入参」：apply(cache) 会把 scores / signals / warnZones /
       state / threshold / warnThreshold 一起回填到 cache 上，图表和 HUD 直接读，
       不再各自调用一次再自己拼。v3.1 起 ETF 也启用（走纯价量路径，资金流权重自动归零）。 */
    synthesizeTail(code);
    /* 通达信三张独立副图（高抛哨兵 / 冲高逃顶 / 低吸潜伏）：240 根口径重算 + 锁存并回 */
    buildHL(cache);
    applyHighLowSignals(cache);
    if (R.SellModel) R.SellModel.apply(cache);
    if (R.BuyModel) R.BuyModel.apply(cache);
    R.Store.touch();
  }

  /* —— 实时尾部合帧：用最新快照刷新（或新增）最后一根分钟线 ——
     返回 true 表示序列被改过（调用方据此决定要不要跑卖点模型）。 */
  function synthesizeTail(code) {
    var cache = S.seriesCache[code], q = S.quotesMap[code];
    if (!cache || !cache.intraday || !cache.intraday.length || !q || !(q.price > 0)) return false;
    if (!T.isActive()) return false;

    var list = cache.intraday, lastIdx = list.length - 1, last = list[lastIdx];
    var curHHMM = T.currentHHMM(), curSlot = T.slotIdx(curHHMM);
    if (curSlot < last.slotIdx) return false;

    /* 快照累计量的水位线增量：liveVol 在「累计差异常」时用它兜底 */
    var qv = q.volume > 0 ? q.volume : 0;
    var prevQv = cache.prevQVol || 0;
    var dv = (prevQv > 0 && qv > prevQv) ? (qv - prevQv) : 0;
    if (qv > 0) cache.prevQVol = qv;

    var preClose = q.preClose || cache.preClose || last.price;
    var vwapNow = (q.volume > 0 && q.amount > 0) ? (q.amount / (q.volume * 100)) : (last.vwap || q.price);
    if (!(vwapNow > 0) || Math.abs(vwapNow - q.price) / q.price >= 0.25) vwapNow = last.vwap || q.price;

    var snapMain = q.mainWan !== undefined ? q.mainWan : last.mainWan;
    var snapSuper = q.superWan !== undefined ? q.superWan : last.superWan;
    var snapBig = q.bigWan !== undefined ? q.bigWan : last.bigWan;
    var snapMed = q.medWan !== undefined ? q.medWan : last.medWan;
    var snapSmall = q.smallWan !== undefined ? q.smallWan : last.smallWan;
    var dark = cache.hasFlow
      ? computeDarkPoolMinute(snapMain, snapSuper, snapBig, snapMed, snapSmall, q.price, vwapNow, preClose)
      : { mainWan: 0, darkDeltaWan: last.darkDeltaWan || 0, totalWithDarkWan: last.darkWan || 0 };

    if (curSlot === last.slotIdx) {
      var prevBase = lastIdx > 0 ? list[lastIdx - 1] : null;
      last.price = q.price;
      last.high = Math.max(last.high || q.price, q.price);
      last.low = Math.min(last.low || q.price, q.price);
      last.vwap = vwapNow;
      last.vol = liveVol(list, lastIdx, q, last.vol || 0, dv);
      last.mainWan = dark.mainWan; last.darkWan = dark.totalWithDarkWan; last.darkDeltaWan = dark.darkDeltaWan;
      last.minMainWan = prevBase ? (dark.mainWan - prevBase.mainWan) : dark.mainWan;
      last.minDarkWan = prevBase ? (dark.totalWithDarkWan - prevBase.darkWan) : dark.totalWithDarkWan;
      last.superWan = snapSuper; last.bigWan = snapBig; last.medWan = snapMed; last.smallWan = snapSmall;
    } else {
      /* 分钟已经翻过去了：把缺口一根不落地补出来。
         老实现只补一根，把缺口里所有分钟的成交量全堆到那一根上——分时 30s 才校准
         一次、快照每轮心跳一次，缺口常常是 2~4 根，于是柱状图先冒出一根 3~5 倍的巨柱，
         等分时回补时又塌回去，看起来就是「数据在乱跳、不可信」。
         这里按缺口根数把余量摊开：总量守恒，单根不会再畸形。 */
      var gap = curSlot - last.slotIdx;
      if (list.length + gap > 241) gap = 241 - list.length;
      if (gap <= 0) return false;

      var sum = 0;
      for (var vi = 0; vi <= lastIdx; vi++) sum += (list[vi].vol || 0);
      var rest = q.volume > 0 ? q.volume - sum : 0;
      /* 同样的上限保护：序列里没有有效量时，rest 会是整天的累计量，
         摊到几根上照样是巨柱。按「当日均分钟量」卡一下。 */
      var perCap = (q.volume / Math.max(1, curSlot + 1)) * 10;
      if (!(rest > 0) || (perCap > 0 && rest / gap > perCap)) rest = dv;
      if (!(rest > 0)) rest = 0;
      var per = Math.floor(rest / gap);

      for (var k = 1; k <= gap; k++) {
        var isLast = (k === gap);
        var slot = last.slotIdx + k;
        list.push({
          time: T.SLOTS[slot] || curHHMM, slotIdx: slot,
          open: last.price, price: q.price,
          high: Math.max(last.price, q.price), low: Math.min(last.price, q.price),
          vol: isLast ? Math.max(0, rest - per * (gap - 1)) : per,
          vwap: vwapNow,
          mainWan: dark.mainWan, darkWan: dark.totalWithDarkWan, darkDeltaWan: dark.darkDeltaWan,
          minMainWan: dark.mainWan - last.mainWan, minDarkWan: dark.totalWithDarkWan - last.darkWan,
          superWan: snapSuper, bigWan: snapBig, medWan: snapMed, smallWan: snapSmall,
          isLiveTail: true
        });
      }
      cache.tailGap = gap;
    }
    /* 暗盘：整条序列重算（因果、确定性，O(n·窗口)，每轮几万次乘加），保证图、HUD、列表同一口径 */
    var tailLast = list[list.length - 1];
    cache.darkInfo = cache.hasFlow ? estimateDark(code, list) : null;
    if (!cache.isEtf) {
      var a1 = applyDarkTruth(code, list);
      if (a1) cache.darkInfo = { mode: 'truth', knots: a1.knots };
    }
    if (cache.darkInfo || cache.hasFlow) {
      q.darkWan = tailLast.darkWan; q.darkDeltaWan = tailLast.darkDeltaWan;
    }
    /* 读数必须以东财真值为准；上面的 tailLast 只用于图形曲线 */
    applyTruthReading(code, q, cache);
    if (cache.summary) {
      if (cache.hasFlow) cache.summary.main['1d'] = dark.mainWan;
      if (cache.darkInfo || cache.hasFlow) cache.summary.dark['1d'] = q.darkWan;
    }
    buildHL(cache);
    applyHighLowSignals(cache);
    if (R.SellModel) R.SellModel.apply(cache);
    if (R.BuyModel) R.BuyModel.apply(cache);
    return true;
  }

  /* 把本次东财真值并入该股的采样序列。
     · 静态版每 60s 只拿到一个「当前时点」的 m8/m7/an，靠这里逐点累积成曲线；
     · 本地服务版还带 series（[[HH:MM, an元]]，只有暗盘增量），
       用当前 m7 还原成 m8 = an + m7，作为历史真值点。
     同一时刻后值覆盖前值，跨日清空 —— 序列里的每个点都是东财真值，没有估算。 */
  function mergeDarkSamples(code, it, res) {
    var old = S.darkTruth && S.darkTruth[code];
    var samples = (old && old.samples) ? old.samples.slice() : [];
    if (old && old.date && res.date && old.date !== res.date) samples = [];
    var map = {};
    samples.forEach(function (p) { if (p && p.t) map[p.t] = p; });

    var ser = (res.series && res.series[code]) || [];
    for (var i = 0; i < ser.length; i++) {
      var row = ser[i] || [];
      var t = String(row[0] || '');
      var an = Number(row[1]);            // 元
      if (!/^\d{1,2}:\d{2}$/.test(t) || !isFinite(an)) continue;
      map[t] = { t: t, an: an, m7: it.m7, m8: an + it.m7 };
    }
    /* 当前时点（静态版核心）：收盘后 currentHHMM() 恒为 15:00，自然覆盖为终值 */
    var nowT = T.currentHHMM();
    map[nowT] = { t: nowT, an: it.an, m7: it.m7, m8: it.m8 };

    var out = Object.keys(map).map(function (k) { return map[k]; });
    out.sort(function (a, b) { return a.t < b.t ? -1 : (a.t > b.t ? 1 : 0); });
    return out;
  }

  /* /api/dark 返回 → 存真值，并立刻刷新受影响的显示。返回 true 表示有东西变了，调用方据此重绘。 */
  function ingestDark(res) {
    if (!res || !res.ok || !res.items) return false;
    S.darkTruth = S.darkTruth || {};
    var changed = false;
    Object.keys(res.items).forEach(function (code) {
      var it = res.items[code];
      var old = S.darkTruth[code];
      var samples = mergeDarkSamples(code, it, res);
      if (!old || old.an !== it.an || old.m8 !== it.m8 || old.date !== res.date ||
          (old.samples || []).length !== samples.length) changed = true;
      S.darkTruth[code] = {
        an: it.an, m7: it.m7, m8: it.m8, samples: samples, series: (res.series && res.series[code]) || [],
        date: res.date, today: !!res.today, ts: it.ts
      };
      var q = S.quotesMap[code];
      if (q) applyTruthReading(code, q, S.seriesCache[code]);
    });
    if (changed) refreshDark(S.selectedCode);
    return changed;
  }

  /* 选中那只：真值到了 / 变了，重新摊一遍曲线，并把读数、汇总同步过去 */
  function refreshDark(code) {
    var cache = S.seriesCache[code];
    if (!cache || !cache.intraday || !cache.intraday.length) return;
    var a2 = applyDarkTruth(code, cache.intraday);
    if (!a2) return;
    cache.darkInfo = { mode: 'truth', knots: a2.knots };
    var q = S.quotesMap[code];
    /* 曲线用 anchor 摊到分钟，但卡片读数直接取东财 m8 —— 曲线的桥接尾值与真值可能有
       几分钱级差异，绝不能让曲线尾值反过来污染卡片（之前 -31亿 就是这么混进来的）。 */
    if (q) applyTruthReading(code, q, cache);
    R.Store.touch();
  }

  /* 因子参数 / 大盘环境变化后，对当前股票（含 ETF）重新打分 */
  function recomputeFactors(code) {
    var cache = S.seriesCache[code];
    if (cache && cache.intraday && cache.intraday.length) {
      buildHL(cache);
      applyHighLowSignals(cache);
      if (R.SellModel) R.SellModel.apply(cache);
      if (R.BuyModel) R.BuyModel.apply(cache);
      cache.cfgVer = S.cfgVer;
    }
  }

  /* A 股日内 U 型成交量权重（早盘高、午间低、尾盘翘尾），用于两市量能进度比 */
  function diurnalWeight(slot) {
    if (slot <= 15) return 2.2 - (slot / 15) * 0.8;
    if (slot <= 120) return 1.4 - ((slot - 15) / 105) * 0.65;
    if (slot <= 210) return 0.75 + ((slot - 120) / 90) * 0.35;
    return 1.1 + ((slot - 210) / 30) * 0.65;
  }

  /* 按日期分组提取最后一天（今天）与前一天（昨日）到同一分钟槽位的累计成交额（元） */
  function splitTwoDaysAmt(rows, uptoSlot) {
    var byDate = {}, dates = [], i;
    for (i = 0; i < (rows || []).length; i++) {
      var p = String(rows[i] || '').split(',');
      if (p.length < 7) continue;
      var d = F.ymd(p[0]), hhmm = F.hhmm(p[0]);
      if (!d || !hhmm) continue;
      var slot = T.slotIdx(hhmm);
      if (slot > uptoSlot) continue;
      if (!byDate[d]) { byDate[d] = 0; dates.push(d); }
      byDate[d] += (parseFloat(p[6]) || 0);
    }
    dates.sort();
    if (dates.length < 2) return null;
    return {
      prevAmt: byDate[dates[dates.length - 2]] || 0,
      curAmt: byDate[dates[dates.length - 1]] || 0
    };
  }

  /* 大盘指数分时与两市量能入库（上证 + 深证） */
  function ingestMarketTrends(shRes, szRes, avgVol5d) {
    var shData = shRes && shRes.data;
    var shRaw = (shData && shData.trends) || [];
    var shParsed = parsePriceRows(shRaw);
    if (!shParsed.list || !shParsed.list.length) return false;
    S.mktSeries = shParsed.list;

    var szData = szRes && szRes.data;
    var szRaw = (szData && szData.trends) || [];
    var szParsed = szRaw.length ? parsePriceRows(szRaw) : { list: [] };

    /* 计算沪深两市累计成交量/成交额与 5 日同期进度对比 */
    var shVol = 0, szVol = 0, shAmt = 0, szAmt = 0, i;
    for (i = 0; i < shParsed.list.length; i++) {
      shVol += (shParsed.list[i].vol || 0);
      shAmt += (shParsed.list[i].amt || 0);
    }
    for (i = 0; i < szParsed.list.length; i++) {
      szVol += (szParsed.list[i].vol || 0);
      szAmt += (szParsed.list[i].amt || 0);
    }
    var curSlot = shParsed.list[shParsed.list.length - 1].slotIdx || 0;
    var totalVol = shVol + szVol;
    /* 盘前东财的 ndays=2 分时只含「上一交易日 + 再前一交易日」两天：
       此时算出来的「较昨日同刻」其实是昨天 vs 前天，会凭空冒出一个放量/缩量数字。
       只有这条分时确实属于当下这一天，量能口径才成立。 */
    var mktDayOK = T.sameSessionDay(shParsed.dataDate);
    var totalAmtYi = mktDayOK ? (shAmt + szAmt) / 1e8 : 0;

    /* 较昨日同刻放量/缩量金额（亿元） */
    var deltaYi = null;
    if (mktDayOK) {
      var sh2 = splitTwoDaysAmt(shRaw, curSlot);
      var sz2 = splitTwoDaysAmt(szRaw, curSlot);
      if (sh2 && sz2) {
        deltaYi = ((sh2.curAmt + sz2.curAmt) - (sh2.prevAmt + sz2.prevAmt)) / 1e8;
      }
    }

    var ratio = null, prog = 0;
    if (mktDayOK && avgVol5d > 0 && curSlot >= 5) {
      var sumSoFar = 0, sumAll = 0;
      for (var s = 0; s <= 240; s++) {
        var w = (R.SellModel && typeof R.SellModel.diurnalFactor === 'function')
          ? R.SellModel.diurnalFactor(s)
          : diurnalWeight(s);
        sumAll += w;
        if (s <= curSlot) sumSoFar += w;
      }
      prog = sumAll > 0 ? (sumSoFar / sumAll) : 1;
      var expectedVol = avgVol5d * prog;
      if (expectedVol > 0 && totalVol > 0) {
        var rawRatio = totalVol / expectedVol;
        if (rawRatio >= 0.25 && rawRatio <= 4.0) ratio = rawRatio;
      }
    }
    S.mktVolRatio = ratio;
    S.mktVolInfo = {
      ratio: ratio,
      deltaYi: deltaYi,
      dataDay: shParsed.dataDate || '',
      dayOK: mktDayOK,
      prog: prog,
      curSlot: curSlot,
      totalAmtYi: totalAmtYi,
      totalVol: totalVol,
      avgVol5d: avgVol5d || 0
    };
    return true;
  }

  /* —— 通达信原版三张独立副图（2026-12-29 与桌面版对齐，方案 1）——
     分时点 → 通达信分时副图的 240 根输入。两条口径缺一条就对不上：
       ① 240 根，不是 241/242 根：09:31–11:30 + 13:01–15:00。集合竞价并入首根
          （09:30 的量并进 09:31，价取 09:31），且没有 13:00 这一根。
          多喂 09:30 / 13:00 会把 BARSCOUNT、累计均价、滑窗全部带偏。
       ② AMOUNT = 分时价 × 分时量：分时数据只有价和量、没有逐笔成交额，
          公式里的成交额按「分时价×量」合成（与通达信分时副图一致；用真实成交额会差几根）。
     移动版没有通达信主站分钟接口，统一走「把当日分时归一化成 240 根」这一条路径。 */
  function tdxSeries(pts, ovIdx, ovPrice) {
    var bars = [], map = [], i, n = pts.length, i31 = -1;
    for (i = 0; i < n; i++) if (pts[i].time === '09:31') { i31 = i; break; }
    for (i = 0; i < n; i++) {
      var p = pts[i], t = p.time;
      if (t === '13:00' || t === '11:31') continue;            /* 没有 13:00 这一根 */
      if (t === '09:30' && i31 >= 0) continue;                 /* 集合竞价并入 09:31 */
      var px = p.price > 0 ? p.price : 0;
      var c = (i === ovIdx && ovPrice > 0) ? ovPrice : px;
      var vol = p.vol || 0;
      if (t === '09:31' && i31 > 0 && pts[i31 - 1].time === '09:30') vol += (pts[i31 - 1].vol || 0);
      bars.push({
        date: 'today', time: t, slotIdx: p.slotIdx,
        open: c, price: c, high: c, low: c,
        vol: vol, amt: c * vol * 100, vwap: p.vwap || px
      });
      map.push(i);
    }
    return { bars: bars, map: map };
  }

  /* 把 240 根口径算出来的三条序列按时间映射回分时点索引（副图 / 锁存 / 主图都按 pts 索引读）。
     09:30 与 13:00 这两个「通达信没有的槽位」留空（值 0、触发 false）。 */
  function expandHL(f, map, pts, ovIdx, ovPrice) {
    var n = pts.length, i, k, j;
    var out = {
      todayStart: 0, avg: new Array(n), bias: new Array(n), vwap: new Array(n),
      highVal: new Array(n), highActive: new Array(n), highTrigger: new Array(n),
      topVal: new Array(n), topActive: new Array(n), topTrigger: new Array(n),
      lowVal: new Array(n), lowActive: new Array(n), lowTrigger: new Array(n)
    };
    for (i = 0; i < n; i++) {
      out.avg[i] = pts[i].vwap || pts[i].price || 0;
      out.vwap[i] = pts[i].vwap || pts[i].price || 0;
      out.bias[i] = 0;
      out.highVal[i] = 0; out.highActive[i] = false; out.highTrigger[i] = false;
      out.topVal[i] = 0; out.topActive[i] = false; out.topTrigger[i] = false;
      out.lowVal[i] = 0; out.lowActive[i] = false; out.lowTrigger[i] = false;
    }
    if (!f) return out;
    for (k = 0; k < map.length; k++) {
      j = map[k];
      out.avg[j] = f.avg[k]; out.bias[j] = f.bias[k]; out.vwap[j] = f.vwap[k];
      out.highVal[j] = f.highVal[k]; out.highActive[j] = f.highActive[k]; out.highTrigger[j] = f.highTrigger[k];
      out.topVal[j] = f.topVal[k]; out.topActive[j] = f.topActive[k]; out.topTrigger[j] = f.topTrigger[k];
      out.lowVal[j] = f.lowVal[k]; out.lowActive[j] = f.lowActive[k]; out.lowTrigger[j] = f.lowTrigger[k];
    }
    return out;
  }

  function computeHLBars(code, pts, ovIdx, ovPrice) {
    if (!R.Min1Ind) return null;
    var ser = tdxSeries(pts || [], ovIdx, ovPrice);
    var full = R.Min1Ind.compute(ser.bars);
    return expandHL(full, ser.map, pts || [], ovIdx, ovPrice);
  }

  /* 影子捕获：这一分钟内「确实摸到过」的高点也算一次触发。
     盘中价格在两根快照之间冲高又回落是常态，只按扫描那一刻的现价判定会大量漏记；
     这里用 tick 累积出来的本分钟最高价当收盘价再跑一遍公式，命中的**只进锁存**，
     不进副图、不改 K 线 —— 图上画的仍然是诚实的现价口径。 */
  function shadowCapture(code, pts) {
    if (!R.HlLatch || !R.Min1Ind || !pts || !pts.length) return 0;
    var i = pts.length - 1, last = pts[i];
    var hi = R.HlLatch.tickHigh(code, last.slotIdx);
    if (!(hi > 0) || !(hi > (last.price || 0) + 1e-9)) return 0;
    var hl = computeHLBars(code, pts, i, hi);
    if (!hl) return 0;
    /* 本分钟 tick 低点：影子这遍的 lowTrigger 不能被写成高点 hi
       （旧版 pxAt 不分高低、一律返回 high，低吸记录会被画到价格上方）。 */
    var lo = (R.HlLatch.tickLow ? R.HlLatch.tickLow(code, last.slotIdx) : 0);
    if (!(lo > 0)) lo = (last.low > 0 ? last.low : last.price);
    return R.HlLatch.capture(code, hl, pts, {
      src: 'tick',
      pxAt: function (k, kind) {
        if (k === i) return kind === 'low' ? (lo > 0 ? lo : last.price) : hi;
        var p = pts[k];
        return kind === 'low'
          ? ((p.low > 0) ? p.low : p.price)
          : ((p.high > 0) ? p.high : p.price);
      }
    });
  }

  /* 序列是不是「今天这一场」的？盘前 / 休市日拿到的是上一交易日的分时，
     拿它算出来的信号若被记成今天的，清单和统计行就会冒出一批根本没发生过的条目。
     认不出日期时放行，不让保护本身变成丢信号的理由。 */
  function seriesIsToday(code) {
    var pc = S.priceCache && S.priceCache[code];
    var d = pc && pc.dataDate;
    if (!d) return true;
    var tn = (R.HlLatch && R.HlLatch.day) ? R.HlLatch.day()
      : ((R.Session && R.Session.sessionNow) ? R.Session.sessionNow() : '');
    return !tn || String(d) === String(tn);
  }

  /* 锁存一波：记本轮 → 影子补记 → 把历史并回 */
  function latchHL(code, hl, pts) {
    if (!R.HlLatch || !code || !hl) return;
    if (!seriesIsToday(code)) return;
    R.HlLatch.capture(code, hl, pts, { src: 'bar' });
    shadowCapture(code, pts);
    R.HlLatch.apply(code, hl, pts);
  }

  function computeHLOn(code, pts, opt) {
    if (!R.Min1Ind || !code || !pts || !pts.length) return null;
    var hl = computeHLBars(code, pts);
    if (!hl) return null;
    for (var gi = 0; gi < pts.length; gi++) {
      if (!pts[gi].isGapFill) continue;
      if (hl.highTrigger) hl.highTrigger[gi] = false;
      if (hl.lowTrigger) hl.lowTrigger[gi] = false;
      if (hl.highActive) hl.highActive[gi] = false;
      if (hl.lowActive) hl.lowActive[gi] = false;
      if (hl.highVal) hl.highVal[gi] = 0;
      if (hl.lowVal) hl.lowVal[gi] = 0;
      if (hl.topTrigger) hl.topTrigger[gi] = false;
      if (hl.topActive) hl.topActive[gi] = false;
      if (hl.topVal) hl.topVal[gi] = 0;
    }
    if (!(opt && opt.skipLatch) && seriesIsToday(code)) latchHL(code, hl, pts);
    return hl;
  }

  /* —— 「当前可算信号的分时点」：priceCache 克隆 + 当前分钟实时尾巴 ——
     后台监控（hlOfPrices）与选中股共用这一条口径：
       · 不改写 priceCache（详情图 / 其它消费方读到的仍是原始缓存）；
       · 只有当天、交易时段内、缺口 ≤ 2 根时才补当前分钟（与 synthesizeTail 同一 P0 口径）；
       · 最后一根的高 / 低并入锁存器里本分钟极值（含快照 f15/f16 抓回来的 1 秒冲高）。 */
  function livePtsOf(code) {
    var pc = S.priceCache[code], q = S.quotesMap[code];
    if (!pc || !pc.list || !pc.list.length) return [];
    var src = pc.list, out = new Array(src.length), i, p;
    for (i = 0; i < src.length; i++) {
      p = src[i];
      out[i] = {
        date: p.date, time: p.time, slotIdx: p.slotIdx, open: p.open, price: p.price,
        high: p.high, low: p.low, vol: p.vol, amt: p.amt, vwap: p.vwap, isGapFill: p.isGapFill
      };
    }
    var today = (R.Session && R.Session.sessionNow) ? R.Session.sessionNow() : '';
    if (pc.dataDate && today && String(pc.dataDate) !== String(today)) return out;
    if (!q || !(q.price > 0)) return out;
    if (!(T.isActive && T.isActive())) return out;
    var hhmm = T.currentHHMM(), curSlot = T.slotIdx(hhmm);
    var last = out[out.length - 1];
    if (typeof curSlot !== 'number' || curSlot < last.slotIdx) return out;
    var gap = curSlot - last.slotIdx;
    if (gap > 2) return out;                       /* 分时断更：等真实数据回来，不合假 K 线 */

    var vwapNow = (q.volume > 0 && q.amount > 0) ? (q.amount / (q.volume * 100)) : (last.vwap || q.price);
    if (!(vwapNow > 0) || Math.abs(vwapNow - q.price) / q.price >= 0.25) vwapNow = last.vwap || q.price;
    var tkHi = (R.HlLatch && R.HlLatch.tickHigh) ? R.HlLatch.tickHigh(code, curSlot) : 0;
    var tkLo = (R.HlLatch && R.HlLatch.tickLow) ? R.HlLatch.tickLow(code, curSlot) : 0;

    if (gap === 0) {
      last.price = q.price;
      var hi0 = last.high > 0 ? last.high : q.price, lo0 = last.low > 0 ? last.low : q.price;
      last.high = Math.max(hi0, q.price, tkHi || 0);
      last.low = Math.min(lo0, q.price, tkLo > 0 ? tkLo : q.price);
      last.vwap = vwapNow;
      if (q.volume > 0) {
        var sumPrev = 0;
        for (i = 0; i < out.length - 1; i++) sumPrev += (out[i].vol || 0);
        var est = q.volume - sumPrev;
        var cap = (q.volume / Math.max(1, curSlot + 1)) * 10;
        if (est > 0 && !(cap > 0 && est > cap)) last.vol = est;
      }
      return out;
    }

    var sum = 0;
    for (i = 0; i < out.length; i++) sum += (out[i].vol || 0);
    var rest = q.volume > 0 ? Math.max(0, q.volume - sum) : 0;
    var perCap = q.volume > 0 ? (q.volume / Math.max(1, curSlot + 1)) * 10 : 0;
    if (rest > 0 && perCap > 0 && rest / gap > perCap) rest = 0;
    var per = Math.floor(rest / gap);
    for (var k = 1; k <= gap; k++) {
      var isLast = k === gap;
      var slot = last.slotIdx + k;
      var pk = isLast ? q.price : last.price;
      out.push({
        time: (T.SLOTS && T.SLOTS[slot]) || hhmm, slotIdx: slot,
        open: last.price, price: pk,
        high: isLast ? Math.max(last.price, q.price, tkHi || 0) : Math.max(last.price, q.price),
        low: isLast ? Math.min(last.price, q.price, tkLo > 0 ? tkLo : q.price) : Math.min(last.price, q.price),
        vol: isLast ? Math.max(0, rest - per * (gap - 1)) : per,
        amt: 0, vwap: vwapNow, isGapFill: !isLast, isLiveTail: true
      });
    }
    return out;
  }

  function hlOfPrices(code) {
    if (!R.Min1Ind || isFundStock(code)) return null;
    var pc = S.priceCache[code];
    if (!pc || !pc.list || !pc.list.length) return null;
    var pts = livePtsOf(code);
    if (!pts.length) pts = pc.list;
    var hl = computeHLOn(code, pts);
    if (!hl) return null;
    return { hl: hl, pts: pts, date: pc.dataDate || '' };
  }

  /* —— 三张通达信独立副图的输入 ——
     直接复用 cache.intraday，算一次挂在 cache.hl 上：副图、HUD、主图三角读的都是它。
     签名只看（根数 / 末价 / 末量 / 昨收 / 本分钟 tick 极值）：新的一根进来、或最后一根被
     快照改写、或 f15/f16 抓到新的 1 秒冲高时才重算，6 秒一次的心跳里不会重复跑那几圈扫描。 */
  function buildHL(cache) {
    if (!cache || !cache.intraday || !cache.intraday.length || !R.Min1Ind) return;
    var pts = cache.intraday, last = pts[pts.length - 1];
    var tkB = (R.HlLatch && R.HlLatch.tickOf) ? R.HlLatch.tickOf(cache.code) : null;
    var sig = pts.length + '|' + (last.price || 0) + '|' + (last.vol || 0) + '|' + (cache.preClose || 0) + '|' +
      (tkB ? (tkB.slot + ':' + tkB.hi + ':' + tkB.lo) : '0');
    /* 同一个签名但 intraday 换了新数组（buildDetail 重建）也必须重算：
       重建后的 pts 上没有 hlHighPx，锁存也没重新并回，信号位置会丢。 */
    if (cache.hl && cache._hlSig === sig && cache._hlPts === pts) {
      /* 缓存命中也要把后台锁存新记下的信号并回（选中股同时在被监控扫描） */
      if (R.HlLatch && R.HlLatch.apply) R.HlLatch.apply(cache.code, cache.hl, pts);
      return;
    }
    cache.hl = computeHLBars(cache.code, pts);
    if (!cache.hl) return;
    /* 合成缺口柱（isGapFill，见 synthesizeTail）：只为保持序列不断档，不是真实行情。
       公式在这些柱上给出的触发一律清掉，不能进锁存、更不能上主图。 */
    for (var gi = 0; gi < pts.length; gi++) {
      if (!pts[gi].isGapFill) continue;
      cache.hl.highTrigger[gi] = false; cache.hl.lowTrigger[gi] = false;
      if (cache.hl.highActive) cache.hl.highActive[gi] = false;
      if (cache.hl.lowActive) cache.hl.lowActive[gi] = false;
      if (cache.hl.highVal) cache.hl.highVal[gi] = 0;
      if (cache.hl.lowVal) cache.hl.lowVal[gi] = 0;
      if (cache.hl.topTrigger) cache.hl.topTrigger[gi] = false;
      if (cache.hl.topActive) cache.hl.topActive[gi] = false;
      if (cache.hl.topVal) cache.hl.topVal[gi] = 0;
    }
    /* 公式只负责"这一刻成不成立"；锁存负责"成立过就不撤销"。
       顺序不能反：先把本轮（含影子那一遍）新触发的记下来，再把历史锁存的并回去。 */
    latchHL(cache.code, cache.hl, pts);
    cache._hlSig = sig;
    cache._hlPts = pts;
  }

  /* —— 高抛信号 → 卖点标记（ETF 不出卖点）——
     每根 highTrigger 在主图上按锁存里「触发那一刻」的价格打三角；不做去抖 / 冷却。 */
  function applyHighLowSignals(cache) {
    if (!cache || !cache.intraday) return;
    var pts = cache.intraday, sigs = [], i, t;
    for (i = 0; i < pts.length; i++) { pts[i].isSell = false; pts[i].sellSignal = null; }
    if (!cache.isEtf && cache.hl && cache.hl.highTrigger) {
      for (i = 0; i < pts.length; i++) {
        if (!cache.hl.highTrigger[i] || !(pts[i].price > 0)) continue;
        var hpx = pts[i].hlHighPx > 0 ? pts[i].hlHighPx : (pts[i].high > 0 ? pts[i].high : pts[i].price);
        t = { i: i, slot: pts[i].slotIdx, price: hpx, time: pts[i].time,
              tm: pts[i].time, p: hpx, t: '高抛哨兵', type: 'hl' };
        pts[i].isSell = true; pts[i].sellSignal = t; sigs.push(t);
      }
    }
    cache.signals = sigs;
    cache.sellSignals = sigs;
    cache.sellCount = sigs.length;
    cache.warnSignals = [];
    cache.cancelSignals = [];
    cache.warnZones = [];
  }

  R.Series = {
    computeDarkPoolMinute: computeDarkPoolMinute,
    cachedPriceRes: cachedPriceRes, ingestTrends: ingestTrends, ingestSnapshots: ingestSnapshots,
    ingestMarketTrends: ingestMarketTrends,
    buildDetail: buildDetail, synthesizeTail: synthesizeTail, recomputeFactors: recomputeFactors,
    ingestDark: ingestDark, refreshDark: refreshDark, truthOf: truthOf,
    tdxSeries: tdxSeries, expandHL: expandHL, computeHLBars: computeHLBars,
    buildHL: buildHL, applyHighLowSignals: applyHighLowSignals,
    hlOfPrices: hlOfPrices, computeHLOn: computeHLOn, livePtsOf: livePtsOf, latchHL: latchHL
  };
})(window.Radar);
