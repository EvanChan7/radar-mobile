/**
 * radar/js/model/auction-model.js —— v1.0 集合竞价轨迹采集 & 多因子体检模型
 *
 * 面向 09:15~09:25 集合竞价的四大专业维（小白可懂）：
 *  1. 9:20 试金石（25分）：对比 9:20 可撤单分界线前后的价量变化，过滤主力假单诱多；
 *  2. 9:20~9:25 抢筹斜率（30分）：不可撤单阶段（尤其 9:23:30~9:25）台阶式拉升还是砸盘出货；
 *  3. 竞价爆量承接比（25分）：竞价成交量 / 昨日全天成交量，识别「缩量高开易闷杀」与「放量真承接」；
 *  4. 9:25 盘口买卖余量（20分）：撮合后买一~买三 vs 卖一~卖三挂单占比，预判 9:30 开盘瞬间抛压。
 *
 * 仅针对【持仓】+【自选】+ 置顶 + 当前选中股采集（非 ETF），走腾讯快照，零东财风控开销。
 */
(function (R) {
  'use strict';
  var S = R.state;
  var AUCTION_KEY = 'em_radar_auction_v1';
  var PREV_VOL_KEY = 'em_radar_prev_vol_v1';

  var db = { day: '', items: {} };          // items[code] = { pts: [...], snap925: {...}, eval: {...} }
  var prevVolMap = { day: '', map: {} };   // map[code] = 昨日成交量（手）
  var prevVolInflight = {};
  var loaded = false;
  var saveTimer = 0;

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function bjNow() {
    return (R.Time && R.Time.beijingNow) ? R.Time.beijingNow() : new Date();
  }
  function todayYmd() {
    if (R.Session && R.Session.ymd) return R.Session.ymd(bjNow());
    var t = bjNow();
    return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
  }
  function isTradingDay() {
    var t = bjNow(), d = t.getDay();
    if (d === 0 || d === 6) return false;
    if (R.Session && R.Session.isTradingDay && !R.Session.isTradingDay(todayYmd())) return false;
    return true;
  }
  function nowHmsNum() {
    var t = bjNow();
    return t.getHours() * 10000 + t.getMinutes() * 100 + t.getSeconds();
  }

  function loadAll() {
    if (loaded) return;
    loaded = true;
    var today = todayYmd();
    try {
      var raw = localStorage.getItem(AUCTION_KEY);
      if (raw) {
        var obj = JSON.parse(raw);
        if (obj && obj.day === today && obj.items) db = obj;
      }
    } catch (e) {}
    if (db.day !== today) db = { day: today, items: {} };
    S.auctionMap = db.items;

    try {
      var pv = JSON.parse(localStorage.getItem(PREV_VOL_KEY) || 'null');
      if (pv && pv.day === today && pv.map) prevVolMap = pv;
    } catch (e) {}
    if (prevVolMap.day !== today) prevVolMap = { day: today, map: {} };
  }

  function saveSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(function () {
      saveTimer = 0;
      try { localStorage.setItem(AUCTION_KEY, JSON.stringify(db)); } catch (e) {}
    }, 1200);
  }
  function savePrevVol() {
    try { localStorage.setItem(PREV_VOL_KEY, JSON.stringify(prevVolMap)); } catch (e) {}
  }

  /* 判断是否需要采集该股票的竞价数据：持仓(T0) + 自选(T1)，跳过 ETF */
  function shouldTrack(code) {
    if (!code || (R.isFundCode && R.isFundCode(code))) return false;
    if (R.App && R.App.isEtf && R.App.isEtf(code)) return false;
    if (R.App && R.App.stockTier) return R.App.stockTier(code) <= 1;
    return true;
  }

  /* 异步获取昨日成交量（手）：优先用已拉取的腾讯/东财日K缓存，没有则调 txDayK（一天一次） */
  function ensurePrevVol(code) {
    loadAll();
    if (prevVolMap.map[code] > 0) return prevVolMap.map[code];
    if (!code || prevVolInflight[code] || !R.Api || !R.Api.txDayK) return 0;
    if (!shouldTrack(code)) return 0;
    prevVolInflight[code] = 1;
    var sym = (R.marketPrefix ? R.marketPrefix(code).toLowerCase() : (code[0] === '6' ? 'sh' : 'sz')) + code;
    var today = todayYmd();
    R.Api.txDayK(sym, 6).then(function (j) {
      var node = j && j.data && j.data[sym];
      var rows = node && (node.qfqday || node.day);
      if (!Array.isArray(rows) || !rows.length) return;
      /* 取最后一个日期严格小于今天的交易日成交量（手） */
      var lastRow = null;
      for (var i = rows.length - 1; i >= 0; i--) {
        if (rows[i] && String(rows[i][0]) < today && (+rows[i][5] || 0) > 0) {
          lastRow = rows[i]; break;
        }
      }
      if (lastRow) {
        prevVolMap.map[code] = +lastRow[5];
        savePrevVol();
        /* 拿到昨日量后重新算一次竞价评估 */
        var ent = db.items[code];
        if (ent) ent.eval = computeScore(code, ent);
        if (R.App && R.App.renderSoon) R.App.renderSoon(50);
      }
    }).catch(function () {}).then(function () { delete prevVolInflight[code]; });
    return 0;
  }

  /* 解析快照时间 HHMMSS（腾讯 timeTag 格式如 "20261126092435"） */
  function parseHms(quote) {
    var tag = quote && quote._txBook && quote._txBook.timeTag;
    if (tag && /^\d{14}$/.test(tag)) return +tag.slice(8, 14);
    return nowHmsNum();
  }

  /* -----------------------------------------------------------------
     竞价轨迹录制：由 series-builder.ingestSnapshots 每次快照到达时调用
     ----------------------------------------------------------------- */
  function record(code, q) {
    loadAll();
    if (!isTradingDay() || !q || !shouldTrack(code)) return;
    var today = todayYmd();
    if (db.day !== today) { db = { day: today, items: {} }; S.auctionMap = db.items; }

    var hms = parseHms(q);
    var curHms = nowHmsNum();
    /* 只在 09:15:00 ~ 09:27:00 记录竞价轨迹（允许略微延迟1~2分钟收尾09:25定格帧） */
    if (curHms < 91500 || curHms > 92700) {
      /* 若 09:27 之后首次进来、尚未有 snap925 且已有 open/preClose，也触发一次静态/昨日量拉取 */
      if (curHms >= 92500 && curHms <= 113000 && q.open > 0 && q.preClose > 0) {
        ensurePrevVol(code);
      }
      return;
    }

    ensurePrevVol(code);

    var px = q.price > 0 ? q.price : (q.open > 0 ? q.open : 0);
    var pc = q.preClose > 0 ? q.preClose : 0;
    if (!(px > 0) || !(pc > 0)) return;

    var ent = db.items[code];
    if (!ent) ent = db.items[code] = { pts: [], snap925: null, eval: null };

    var bk = q._txBook || {};
    var pt = {
      hms: hms,
      px: px,
      pct: +((px - pc) / pc * 100).toFixed(2),
      v: q.volume || 0,
      a: q.amount || 0,
      b1v: bk.bid1V || 0,
      b3v: bk.bidSum3 || 0,
      a1v: bk.ask1V || 0,
      a3v: bk.askSum3 || 0
    };

    /* 09:25 定格帧：取 09:25:00 ~ 09:27:00 之间最接近 09:25 的帧 */
    if (hms >= 92500 && hms <= 92700) {
      if (!ent.snap925 || hms >= ent.snap925.hms) ent.snap925 = pt;
    }

    var pts = ent.pts;
    var last = pts.length ? pts[pts.length - 1] : null;
    /* 至少隔 3 秒，或者刚跨过 09:20:00 / 09:25:00 关键节点 */
    var crossKey = last && ((last.hms < 92000 && hms >= 92000) || (last.hms < 92500 && hms >= 92500));
    if (!last || crossKey || (hms - last.hms >= 3 && hms <= 92600)) {
      if (pts.length < 180) {
        pts.push(pt);
        ent.eval = computeScore(code, ent, q);
        saveSoon();
      }
    } else if (ent.snap925) {
      ent.eval = computeScore(code, ent, q);
    }
  }

  /* -----------------------------------------------------------------
     核心：多因子竞价评分模型（0~100 分）
     ----------------------------------------------------------------- */
  function computeScore(code, ent, quote) {
    var pts = (ent && ent.pts) || [];
    var q = quote || (S.quotesMap && S.quotesMap[code]) || {};
    var snap = (ent && ent.snap925) || (pts.length ? pts[pts.length - 1] : null);
    var pc = q.preClose || 0;
    var openPx = (snap && snap.px > 0) ? snap.px : (q.open > 0 ? q.open : (q.price > 0 ? q.price : 0));
    if (!(pc > 0) || !(openPx > 0)) return null;

    var openPct = (openPx - pc) / pc * 100;
    var prevVol = prevVolMap.map[code] || 0;
    var aucVol = (snap && snap.v > 0) ? snap.v : 0;

    var f920 = 12.5, fSlope = 15, fVol = 12.5, fBook = 10;   // 各因子默认中性分（总 50 分）
    var tags = [], warns = [], isStatic = false;

    /* 找出关键时间节点样本 */
    var pre20 = null, post20 = null, p923 = null, last925 = snap;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (p.hms >= 91900 && p.hms < 92000) pre20 = p;
      if (!post20 && p.hms >= 92000 && p.hms <= 92130) post20 = p;
      if (p.hms >= 92300 && p.hms <= 92400) p923 = p;
    }
    var hasTrajectory = !!(post20 && last925 && pts.length >= 3);

    /* ---- 因子 1：9:20 试金石（0~25 分） ---- */
    if (pre20 && post20) {
      var dPct20 = post20.pct - pre20.pct;
      var vKeep = pre20.v > 0 ? (post20.v / pre20.v) : 1;
      if (dPct20 <= -1.2 || (dPct20 <= -0.6 && vKeep < 0.65)) {
        f920 = clamp(12.5 + dPct20 * 4.5, 0, 10);
        warns.push('9:20撤单跳水(' + (dPct20 > 0 ? '+' : '') + dPct20.toFixed(1) + '%)');
      } else if (dPct20 >= 0 && vKeep >= 0.85) {
        f920 = clamp(15 + Math.min(dPct20 * 3, 10), 15, 25);
        tags.push('9:20真单稳住');
      } else {
        f920 = clamp(12.5 + dPct20 * 2.5, 5, 18);
      }
    }

    /* ---- 因子 2：9:20~9:25 抢筹斜率（0~30 分） ---- */
    if (hasTrajectory) {
      var slopeAll = last925.pct - post20.pct;
      var slopeTail = p923 ? (last925.pct - p923.pct) : slopeAll;
      var volGrow = post20.v > 0 ? (last925.v / post20.v) : 1;
      var effSlope = slopeAll * 0.45 + slopeTail * 0.55;

      if (effSlope >= 0.8 && volGrow >= 1.1) {
        fSlope = clamp(18 + effSlope * 4.5 + (volGrow >= 1.5 ? 3 : 0), 18, 30);
        tags.push('尾盘抢筹(+' + effSlope.toFixed(1) + '%)');
      } else if (effSlope <= -0.8) {
        fSlope = clamp(15 + effSlope * 6.0, 0, 10);
        warns.push('尾盘砸盘(' + effSlope.toFixed(1) + '%)');
      } else {
        fSlope = clamp(15 + effSlope * 3.5, 8, 22);
      }
    } else {
      isStatic = true;
    }

    /* ---- 因子 3：竞价爆量承接比（0~25 分） ---- */
    var volRatioPct = (prevVol > 0 && aucVol > 0) ? (aucVol / prevVol * 100) : 0;
    if (volRatioPct > 0) {
      if (openPct >= 2.0 && volRatioPct < 1.2) {
        fVol = 4;
        warns.push('高开缩量无承接(' + volRatioPct.toFixed(1) + '%)');
      } else if (volRatioPct >= 8.0) {
        fVol = (openPct >= -1.0 && fSlope >= 12) ? 24 : 18;
        tags.push('巨量承接(' + volRatioPct.toFixed(1) + '%)');
      } else if (volRatioPct >= 3.0) {
        fVol = (openPct >= -2.0) ? 20 : 15;
        tags.push('放量承接(' + volRatioPct.toFixed(1) + '%)');
      } else if (openPct <= -2.0 && volRatioPct < 1.0) {
        fVol = 7;
        warns.push('低开无承接');
      } else {
        fVol = 13;
      }
    } else if (openPct >= 3.0 && !hasTrajectory) {
      fVol = 10;
    }

    /* ---- 因子 4：9:25 盘口委买/卖压比（0~20 分） ---- */
    var b3 = (snap && snap.b3v) || (q._txBook && q._txBook.bidSum3) || 0;
    var a3 = (snap && snap.a3v) || (q._txBook && q._txBook.askSum3) || 0;
    if (b3 + a3 > 0) {
      var bidShare = b3 / (b3 + a3);
      if (bidShare >= 0.65) {
        fBook = clamp(13 + (bidShare - 0.65) * 20, 13, 20);
        tags.push('买盘托底(' + Math.round(bidShare * 100) + '%)');
      } else if (bidShare <= 0.35 && openPct >= 1.0) {
        fBook = clamp(10 - (0.35 - bidShare) * 24, 0, 7);
        warns.push('卖压压顶');
      } else {
        fBook = clamp(5 + bidShare * 10, 5, 15);
      }
    }

    var total = Math.round(clamp(f920 + fSlope + fVol + fBook, 0, 100));
    /* 红线一票否决：高开缩量 + 尾盘砸盘同时成立时，强制压低防止误判良性 */
    if (warns.length >= 2 && total > 38) total = 36;

    var grade, shortTag, label, advice;
    if (total >= 68) {
      grade = 'good';
      shortTag = '竞价强 ' + total;
      label = '抢筹承接';
      advice = '竞价资金承接积极，开盘后优先看能否站稳均价线，不必急于恐慌卖出。';
    } else if (total <= 38) {
      grade = 'bad';
      shortTag = '防下杀 ' + total;
      label = '虚高/砸盘';
      advice = '竞价承接偏弱或尾盘存在抢跑抛压，开盘警惕贴边下杀，若反抽均价线无力可优先减仓。';
    } else {
      grade = 'mid';
      shortTag = '竞价平 ' + total;
      label = '温和分化';
      advice = '竞价表现中性，开盘前 5 分钟观察价格相对 VWAP 均价线的强弱再定方向。';
    }

    var allNotes = warns.concat(tags);
    var tipLines = [
      '【竞价体检 ' + total + '分 · ' + label + (isStatic ? '（静态估算）' : '') + '】',
      '开盘：' + (openPct >= 0 ? '+' : '') + openPct.toFixed(2) + '%' + (volRatioPct > 0 ? ' · 竞价爆量比 ' + volRatioPct.toFixed(2) + '%' : ''),
      '明细：9:20稳度 ' + Math.round(f920) + '/25 · 抢筹斜率 ' + Math.round(fSlope) + '/30 · 量能承接 ' + Math.round(fVol) + '/25 · 盘口比 ' + Math.round(fBook) + '/20',
      allNotes.length ? '特征：' + allNotes.join('，') : '特征：盘口平稳无明显异动',
      '建议：' + advice
    ];

    return {
      score: total,
      grade: grade,
      shortTag: shortTag,
      label: label,
      openPct: openPct,
      volRatioPct: volRatioPct,
      isStatic: isStatic,
      notes: allNotes,
      tip: tipLines.join('\n')
    };
  }

  /* 对外获取某只股票今日的竞价体检结果 */
  function get(code) {
    loadAll();
    if (!code || !shouldTrack(code)) return null;
    if (!isTradingDay()) return null;
    var hms = nowHmsNum();
    /* 09:15 前和 11:30 后界面上默认不打扰（午盘已有完整分时） */
    if (hms < 91500 || hms > 113000) return null;

    var ent = db.items[code];
    if (ent && ent.eval) return ent.eval;

    /* 09:25 之后才打开页面时，现场用快照做一次静态补算 */
    var q = S.quotesMap && S.quotesMap[code];
    if (hms >= 92500 && q && q.open > 0 && q.preClose > 0) {
      ensurePrevVol(code);
      var ev = computeScore(code, ent || { pts: [], snap925: null }, q);
      if (ev) {
        if (!ent) ent = db.items[code] = { pts: [], snap925: null, eval: ev };
        else ent.eval = ev;
      }
      return ev;
    }
    return null;
  }

  R.AuctionModel = {
    record: record,
    get: get,
    ensurePrevVol: ensurePrevVol,
    clear: function () { db = { day: todayYmd(), items: {} }; S.auctionMap = db.items; try { localStorage.removeItem(AUCTION_KEY); } catch (e) {} }
  };
})(window.Radar);
