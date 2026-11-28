/**
 * radar/js/model/auction-model.js —— v2.0 集合竞价(09:15~09:25) + 开盘10分钟(09:30~09:40) 耦合体检模型
 *
 * 融合《集合竞价实战体系》核心规则 + 开盘后 10 分钟主力防骗线实盘验证：
 *  【阶段一：09:15~09:25 集合竞价四维体检（0~100分）】
 *   1. 9:20 撤单试金石（25分）：对比 9:20 可撤单分界线前后的价量，识别「红柱转绿柱·诱多撤单」；
 *   2. 9:20~9:25 抢筹斜率与尾分钟异动（30分）：识别「最后一分钟抢筹（绿变红）」与尾盘砸盘；
 *   3. 开盘甜点 + 爆量承接比（25分）：高开 2%~5% 甜点配合量比>=2/爆量>=3% 为真承接；>6% 缩量防闷杀；
 *   4. 9:25 盘口锁筹与抛压（20分）：识别「红柱密集+买盘托底锁筹」vs 卖盘压顶。
 *
 *  【阶段二：09:30~09:40 开盘 10 分钟防翻脸实时监测】
 *   · 开盘翻脸 / 骗炮出货：竞价偏强却在 09:30~09:40 放量跌破开盘价与 VWAP 均价线（立即警示）；
 *   · 先抑后扬 · 弱转强：早盘下探洗盘不放量，随后放量收复开盘价与均价线；
 *   · 站稳确认 · 竞价兑现：高开站稳均价上方且主力净流入，确认非诱多；
 *   · 缩量洗盘承接：温和回踩未破昨收且量能萎缩，提示轻度洗盘而非出货。
 */
(function (R) {
  'use strict';
  var S = R.state;
  var AUCTION_KEY = 'em_radar_auction_v2';
  var PREV_VOL_KEY = 'em_radar_prev_vol_v1';

  var db = { day: '', items: {} };          // items[code] = { pts, snap925, openPts, openHigh, openLow, eval }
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

  function shouldTrack(code) {
    if (!code || (R.isFundCode && R.isFundCode(code))) return false;
    if (R.App && R.App.isEtf && R.App.isEtf(code)) return false;
    if (R.App && R.App.stockTier) return R.App.stockTier(code) <= 1;
    return true;
  }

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
      var lastRow = null;
      for (var i = rows.length - 1; i >= 0; i--) {
        if (rows[i] && String(rows[i][0]) < today && (+rows[i][5] || 0) > 0) {
          lastRow = rows[i]; break;
        }
      }
      if (lastRow) {
        prevVolMap.map[code] = +lastRow[5];
        savePrevVol();
        var ent = db.items[code];
        if (ent) ent.eval = computeScore(code, ent);
        if (R.App && R.App.renderSoon) R.App.renderSoon(50);
      }
    }).catch(function () {}).then(function () { delete prevVolInflight[code]; });
    return 0;
  }

  function parseHms(quote) {
    var tag = quote && quote._txBook && quote._txBook.timeTag;
    if (tag && /^\d{14}$/.test(tag)) return +tag.slice(8, 14);
    return nowHmsNum();
  }

  function ensureEnt(code) {
    var ent = db.items[code];
    if (!ent) {
      ent = db.items[code] = { pts: [], snap925: null, openPts: [], openHigh: 0, openLow: 0, eval: null };
    }
    if (!ent.openPts) ent.openPts = [];
    return ent;
  }

  /* -----------------------------------------------------------------
     竞价 + 开盘10分钟（09:15~09:41）双阶段轨迹录制
     ----------------------------------------------------------------- */
  function record(code, q) {
    loadAll();
    if (!isTradingDay() || !q || !shouldTrack(code)) return;
    var today = todayYmd();
    if (db.day !== today) { db = { day: today, items: {} }; S.auctionMap = db.items; }

    var hms = parseHms(q);
    var curHms = nowHmsNum();

    /* 非跟踪时段 */
    if (curHms < 91500 || curHms > 94200) {
      if (curHms >= 92500 && curHms <= 113000 && q.open > 0 && q.preClose > 0) {
        ensurePrevVol(code);
      }
      return;
    }

    ensurePrevVol(code);

    var px = q.price > 0 ? q.price : (q.open > 0 ? q.open : 0);
    var pc = q.preClose > 0 ? q.preClose : 0;
    if (!(px > 0) || !(pc > 0)) return;

    var ent = ensureEnt(code);
    var bk = q._txBook || {};
    var pt = {
      hms: hms,
      px: px,
      pct: +((px - pc) / pc * 100).toFixed(2),
      v: q.volume || 0,
      a: q.amount || 0,
      vr: q.volRatio || 0,
      mw: q.mainWan !== undefined ? q.mainWan : null,
      b1v: bk.bid1V || 0,
      b3v: bk.bidSum3 || 0,
      a1v: bk.ask1V || 0,
      a3v: bk.askSum3 || 0
    };

    /* —— 阶段一：09:15:00 ~ 09:27:00 集合竞价轨迹 —— */
    if (curHms <= 92700) {
      if (hms >= 92500 && hms <= 92700) {
        if (!ent.snap925 || hms >= ent.snap925.hms) ent.snap925 = pt;
      }
      var pts = ent.pts;
      var last = pts.length ? pts[pts.length - 1] : null;
      var crossKey = last && ((last.hms < 92000 && hms >= 92000) || (last.hms < 92400 && hms >= 92400) || (last.hms < 92500 && hms >= 92500));
      if (!last || crossKey || (hms - last.hms >= 3 && hms <= 92600)) {
        if (pts.length < 180) {
          pts.push(pt);
          ent.eval = computeScore(code, ent, q);
          saveSoon();
        }
      } else if (ent.snap925) {
        ent.eval = computeScore(code, ent, q);
      }
      return;
    }

    /* —— 阶段二：09:30:00 ~ 09:42:00 开盘10分钟实盘验证轨迹 —— */
    if (curHms >= 93000 && curHms <= 94200) {
      var vwap = (pt.v > 0 && pt.a > 0) ? (pt.a / (pt.v * 100)) : px;
      if (!(vwap > 0) || Math.abs(vwap - px) / px > 0.25) vwap = px;
      pt.vw = vwap;
      if (!(ent.openHigh > 0) || px > ent.openHigh) ent.openHigh = px;
      if (!(ent.openLow > 0) || px < ent.openLow) ent.openLow = px;

      var opts = ent.openPts;
      var lastO = opts.length ? opts[opts.length - 1] : null;
      if (!lastO || hms - lastO.hms >= 5) {
        if (opts.length < 150) opts.push(pt);
        ent.eval = computeScore(code, ent, q);
        saveSoon();
      }
    }
  }

  function fmtHms(hms) {
    var s = String(hms).padStart(6, '0');
    return s.slice(0, 2) + ':' + s.slice(2, 4);
  }

  /* -----------------------------------------------------------------
     核心：阶段一（集合竞价4维）+ 阶段二（开盘10分钟防骗线）耦合评估
     ----------------------------------------------------------------- */
  function computeScore(code, ent, quote) {
    var pts = (ent && ent.pts) || [];
    var openPts = (ent && ent.openPts) || [];
    var q = quote || (S.quotesMap && S.quotesMap[code]) || {};
    var snap = (ent && ent.snap925) || (pts.length ? pts[pts.length - 1] : null);
    var pc = q.preClose || 0;
    var openPx = (snap && snap.px > 0) ? snap.px : (q.open > 0 ? q.open : (q.price > 0 ? q.price : 0));
    if (!(pc > 0) || !(openPx > 0)) return null;

    var openPct = (openPx - pc) / pc * 100;
    var prevVol = prevVolMap.map[code] || 0;
    var aucVol = (snap && snap.v > 0) ? snap.v : 0;

    var f920 = 12.5, fSlope = 15, fVol = 12.5, fBook = 10;
    var tags = [], warns = [], isStatic = false;

    /* 关键时间点：9:20 前 / 后、9:23、9:24 最后1分钟 */
    var pre20 = null, post20 = null, p923 = null, p924 = null, last925 = snap;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (p.hms >= 91900 && p.hms < 92000) pre20 = p;
      if (!post20 && p.hms >= 92000 && p.hms <= 92130) post20 = p;
      if (p.hms >= 92300 && p.hms < 92400) p923 = p;
      if (p.hms >= 92400 && p.hms < 92455) p924 = p;
    }
    var hasTrajectory = !!(post20 && last925 && pts.length >= 3);

    /* ---- 因子 1：9:20 撤单试金石（0~25 分） ---- */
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

    /* ---- 因子 2：9:20~9:25 抢筹斜率 + 最后1分钟抢筹（0~30 分） ---- */
    if (hasTrajectory) {
      var slopeAll = last925.pct - post20.pct;
      var slopeTail = p923 ? (last925.pct - p923.pct) : slopeAll;
      var slopeLastMin = p924 ? (last925.pct - p924.pct) : 0;
      var volGrow = post20.v > 0 ? (last925.v / post20.v) : 1;
      var effSlope = slopeAll * 0.4 + slopeTail * 0.6;

      if (slopeLastMin >= 0.6 && volGrow >= 1.15) {
        fSlope = clamp(21 + slopeLastMin * 5 + effSlope * 2.5, 20, 30);
        tags.push('尾分钟抢筹(+' + slopeLastMin.toFixed(1) + '%)');
      } else if (effSlope >= 0.8 && volGrow >= 1.1) {
        fSlope = clamp(18 + effSlope * 4.5 + (volGrow >= 1.5 ? 3 : 0), 18, 30);
        tags.push('尾盘抢筹(+' + effSlope.toFixed(1) + '%)');
      } else if (effSlope <= -0.8) {
        fSlope = clamp(15 + effSlope * 6.0, 0, 10);
        if (last925.v < Math.max(1, prevVol * 0.008)) {
          warns.push('缩量下压(疑似诱空)');
        } else {
          warns.push('红转绿砸盘(' + effSlope.toFixed(1) + '%)');
        }
      } else {
        fSlope = clamp(15 + effSlope * 3.5, 8, 22);
      }
    } else {
      isStatic = true;
    }

    /* ---- 因子 3：PDF 三硬指标 · 开盘甜点(2%~5%) + 爆量承接比（0~25 分） ---- */
    var volRatioPct = (prevVol > 0 && aucVol > 0) ? (aucVol / prevVol * 100) : 0;
    var sweetSpot = openPct >= 1.8 && openPct <= 5.5;
    var tooHigh = openPct >= 6.5;
    if (volRatioPct > 0) {
      if (openPct >= 2.0 && volRatioPct < 1.2) {
        fVol = 4;
        warns.push('高开缩量无承接(' + volRatioPct.toFixed(1) + '%)');
      } else if (tooHigh && volRatioPct < 2.8) {
        fVol = 7;
        warns.push('高开过大(' + openPct.toFixed(1) + '%)防跳水');
      } else if (volRatioPct >= 8.0) {
        fVol = (openPct >= -1.0 && fSlope >= 12) ? 24 : 18;
        tags.push('巨量承接(' + volRatioPct.toFixed(1) + '%)');
      } else if (volRatioPct >= 2.5) {
        fVol = sweetSpot ? 23 : (openPct >= -2.0 ? 20 : 15);
        tags.push((sweetSpot ? '甜点高开+' : '') + '放量(' + volRatioPct.toFixed(1) + '%)');
      } else if (openPct <= -2.0 && volRatioPct < 1.0) {
        fVol = 9;
        warns.push('低开缩量待观望');
      } else {
        fVol = sweetSpot ? 16 : 13;
      }
    } else if (tooHigh && !hasTrajectory) {
      fVol = 8;
      warns.push('高开>6.5%防回落');
    } else if (openPct >= 3.0 && !hasTrajectory) {
      fVol = 10;
    }

    /* ---- 因子 4：9:25 盘口委买锁筹比（0~20 分） ---- */
    var b1 = (snap && snap.b1v) || (q._txBook && q._txBook.bid1V) || 0;
    var b3 = (snap && snap.b3v) || (q._txBook && q._txBook.bidSum3) || 0;
    var a3 = (snap && snap.a3v) || (q._txBook && q._txBook.askSum3) || 0;
    if (b3 + a3 > 0) {
      var bidShare = b3 / (b3 + a3);
      if (openPct >= 5.0 && a3 === 0 && b1 > 0) {
        fBook = 20;
        tags.push('红柱锁筹顶格');
      } else if (bidShare >= 0.65) {
        fBook = clamp(13 + (bidShare - 0.65) * 20, 13, 20);
        tags.push('买盘托底(' + Math.round(bidShare * 100) + '%)');
      } else if (bidShare <= 0.35 && openPct >= 1.0) {
        fBook = clamp(10 - (0.35 - bidShare) * 24, 0, 7);
        warns.push('卖压压顶');
      } else {
        fBook = clamp(5 + bidShare * 10, 5, 15);
      }
    }

    var stage1 = Math.round(clamp(f920 + fSlope + fVol + fBook, 0, 100));
    if (warns.length >= 2 && stage1 > 38) stage1 = 36;

    /* ================================================================
       阶段二：09:30~09:40 开盘 10 分钟防翻脸连续监测修正
       ================================================================ */
    var total = stage1;
    var openState = ''; // '' | 'flipBear' | 'weakToStrong' | 'confirmBull' | 'washHold' | 'watching'
    var openNote = '';
    var curPx = q.price > 0 ? q.price : openPx;
    var lastO = openPts.length ? openPts[openPts.length - 1] : null;
    var curHms = nowHmsNum();

    if (curHms >= 93000 && (openPts.length > 0 || (q.price > 0 && q.open > 0))) {
      var cache = S.seriesCache && S.seriesCache[code];
      var lastCachePt = (cache && cache.intraday && cache.intraday.length) ? cache.intraday[cache.intraday.length - 1] : null;
      var vwapNow = (lastO && lastO.vw > 0) ? lastO.vw : ((lastCachePt && lastCachePt.vwap > 0) ? lastCachePt.vwap : openPx);
      var mainNow = (q.mainWan !== undefined) ? q.mainWan : ((lastO && lastO.mw !== null) ? lastO.mw : 0);
      var openHi = Math.max((ent && ent.openHigh) || 0, curPx, openPx);
      var openLo = (ent && ent.openLow > 0) ? Math.min(ent.openLow, curPx) : Math.min(openPx, curPx);
      var ddFromOpenHi = openHi > 0 ? (curPx - openHi) / openHi * 100 : 0;
      var vsOpenPct = openPx > 0 ? (curPx - openPx) / openPx * 100 : 0;
      var vsVwapPct = vwapNow > 0 ? (curPx - vwapNow) / vwapNow * 100 : 0;
      var ob3 = (q._txBook && q._txBook.bidSum3) || 0;
      var oa3 = (q._txBook && q._txBook.askSum3) || 0;
      var obWeak = (ob3 + oa3 > 0) && (oa3 / (ob3 + oa3) >= 0.62);
      var obStrong = (ob3 + oa3 > 0) && (ob3 / (ob3 + oa3) >= 0.60);

      /* 1) 竞价骗炮 → 开盘翻脸：竞价偏强或高开，开盘 10 分钟内破开盘价+均价线或放量急杀 */
      var fellHard = (vsOpenPct <= -0.9 && vsVwapPct <= -0.35)
        || (vsOpenPct <= -1.6 && curPx <= vwapNow * 1.001)
        || (ddFromOpenHi <= -1.6 && vsVwapPct <= -0.3);
      if ((stage1 >= 48 || openPct >= 1.0) && fellHard && (mainNow < -150 || obWeak || ddFromOpenHi <= -1.8)) {
        openState = 'flipBear';
        total = clamp(Math.min(stage1 - 28, 34), 12, 34);
        openNote = '09:30-40跌破开盘(' + vsOpenPct.toFixed(1) + '%)与均线(' + vsVwapPct.toFixed(1) + '%)，主力翻脸兑现';
        warns.unshift('开盘翻脸出货');
      } else if ((stage1 <= 52 || openLo <= openPx * 0.992) && vsOpenPct >= 0.45 && vsVwapPct >= 0.25 && (mainNow >= 0 || obStrong)) {
        /* 2) 先抑后扬 · 弱转强：下探或偏弱开局后强势收复开盘价与均价线 */
        openState = 'weakToStrong';
        total = clamp(Math.max(stage1 + 18, 76), 72, 92);
        openNote = '先抑后扬站上均线+' + vsVwapPct.toFixed(1) + '%，资金回流弱转强';
        tags.unshift('开盘弱转强');
      } else if (stage1 >= 60 && vsVwapPct >= 0.1 && vsOpenPct >= -0.35 && mainNow >= -100) {
        /* 3) 高开站稳 · 竞价兑现 */
        openState = 'confirmBull';
        total = clamp(stage1 + 6, 68, 95);
        openNote = '开盘站稳均价上方(' + (vsVwapPct >= 0 ? '+' : '') + vsVwapPct.toFixed(1) + '%)，竞价强承接兑现';
        tags.unshift('开盘站稳兑现');
      } else if (openPct >= 0.8 && vsOpenPct < -0.3 && curPx >= pc * 0.996 && (q.volRatio > 0 && q.volRatio < 1.8) && mainNow >= -150) {
        /* 4) 缩量温和回踩不破昨收 -> 疑似洗盘承接 */
        openState = 'washHold';
        total = clamp(stage1, 48, 66);
        openNote = '回踩幅度有限且未见恐慌放量，暂按洗盘承接观察';
        tags.push('开盘缩量回踩');
      } else if (curHms <= 94100) {
        openState = 'watching';
        openNote = '开盘10分钟监测(' + fmtHms(curHms) + ')：较均价' + (vsVwapPct >= 0 ? '+' : '') + vsVwapPct.toFixed(2) + '%';
      }
    }

    var grade, shortTag, label, advice;
    if (openState === 'flipBear') {
      grade = 'bad';
      shortTag = '开盘翻脸 ' + total;
      label = '骗炮翻脸';
      advice = '主力竞价后在开盘 10 分钟内反手兑现并破均价线，切忌盲目接飞刀，反抽无力先避险。';
    } else if (openState === 'weakToStrong') {
      grade = 'good';
      shortTag = '弱转强 ' + total;
      label = '弱转强兑现';
      advice = '早盘下探洗盘后迅速放量收复开盘价与均价线，资金主动转强，可重点跟踪承接。';
    } else if (openState === 'confirmBull') {
      grade = 'good';
      shortTag = '站稳强 ' + total;
      label = '竞价兑现';
      advice = '竞价强势并在开盘前 10 分钟稳守 VWAP 均价上方，主力未撤退，按强势结构持有/跟随。';
    } else if (openState === 'washHold') {
      grade = 'mid';
      shortTag = '洗盘稳 ' + total;
      label = '缩量洗盘';
      advice = '高开后缩量回踩未破昨收支撑，留意能否止跌转强重新站回均价线。';
    } else if (total >= 68) {
      grade = 'good';
      shortTag = '竞价强 ' + total;
      label = '抢筹承接';
      advice = '竞价资金承接积极，开盘 10 分钟继续盯紧均价线防主力翻脸。';
    } else if (total <= 38) {
      grade = 'bad';
      shortTag = '防下杀 ' + total;
      label = '虚高/砸盘';
      advice = '竞价承接偏弱或存在虚高撤单抛压，开盘警惕贴边下杀，反抽均价无力可减仓。';
    } else {
      grade = 'mid';
      shortTag = '竞价平 ' + total;
      label = '温和分化';
      advice = '竞价表现中性，结合开盘 10 分钟量价相对均价线强弱定方向。';
    }

    var allNotes = warns.concat(tags);
    var tipLines = [
      '【竞价 & 开盘10m体检 ' + total + '分 · ' + label + (isStatic ? '（静态）' : '') + '】',
      '开盘：' + (openPct >= 0 ? '+' : '') + openPct.toFixed(2) + '%' + (volRatioPct > 0 ? ' · 竞价占比 ' + volRatioPct.toFixed(2) + '%' : '') + (openState === 'watching' ? ' · 监测中' : ''),
      '四维：9:20稳 ' + Math.round(f920) + '/25 · 抢筹 ' + Math.round(fSlope) + '/30 · 量能 ' + Math.round(fVol) + '/25 · 盘口 ' + Math.round(fBook) + '/20'
    ];
    if (openNote) tipLines.push('10m验证：' + openNote);
    tipLines.push(allNotes.length ? '特征：' + allNotes.join('，') : '特征：盘口平稳');
    tipLines.push('建议：' + advice);

    return {
      score: total,
      stage1: stage1,
      openState: openState,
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

  function get(code) {
    loadAll();
    if (!code || !shouldTrack(code)) return null;
    if (!isTradingDay()) return null;
    var hms = nowHmsNum();
    if (hms < 91500 || hms > 113000) return null;

    var ent = db.items[code];
    var q = S.quotesMap && S.quotesMap[code];
    if (ent && ent.eval && hms > 94200) return ent.eval;

    /* 09:25 之后或在 09:30~09:42 开盘10分钟验证窗口内实时刷新结论 */
    if (hms >= 92500 && q && q.open > 0 && q.preClose > 0) {
      ensurePrevVol(code);
      var ev = computeScore(code, ent || ensureEnt(code), q);
      if (ev) {
        ent = ensureEnt(code);
        ent.eval = ev;
      }
      return ev;
    }
    return (ent && ent.eval) ? ent.eval : null;
  }

  R.AuctionModel = {
    record: record,
    get: get,
    ensurePrevVol: ensurePrevVol,
    clear: function () { db = { day: todayYmd(), items: {} }; S.auctionMap = db.items; try { localStorage.removeItem(AUCTION_KEY); } catch (e) {} }
  };
})(window.Radar);
