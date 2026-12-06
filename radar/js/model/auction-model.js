/* ============================================================
   model/auction-model.js · 竞价强弱模型 v3
   ------------------------------------------------------------
   落地《竞价强弱模型 v3 · 落地设计文档》。相对 v2 的根本改动：

   1. **证据账本**：八条证据 e∈[−1,+1] × 权重相加，**缺失的证据记 0，不做归一化** ——
      缺数据的股票自然向 50 收缩，而不是像 v2 那样被默认值（12.5/15/12.5/10 = 50）抬成「中性偏好」。
   2. **先分类再打分**：一字 / 涨停 / 跌停 / 普通 / 不评分，五条路径，量能阈值不再套在一字板上。
   3. **否决优先于加权**：资料里的「放弃 / 回避」是硬规则，用封顶实现，不被其他加分冲掉。
   4. **9:25 定格**：首个 t≥9:25 的快照生成竞价结论 AV 并固化，之后不再被覆盖；
      9:30–9:40 只做 **ΔS 增量修正**，不再像 v2 那样把总分改写成固定区间。
   5. **取点修复**：P19/P22/P23 取窗口内最后一点，P20/P24 取窗口内第一点
      （v2 的 p924 在循环里被逐点覆盖，实际只比较了最后约 5 秒）。
   6. **9:20 前不出分**：只录轨迹，卡片显示灰色「观察中」。
   7. **战绩日志**：所有 [初值] 靠日志校准，不做自动学习。

   数据源见 data/auction-data.js（腾讯实时 + 腾讯/新浪日线）；阈值全部在 model/auction-config.js。
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, CFG = R.AuctionCfg, D = R.AuctionData;
  var K = CFG.KEYS;

  var db = { day: '', items: {} };
  var loaded = false, saveTimer = 0;
  var pollTimer = 0, pollBusy = false, lastPollTs = 0;
  var breadthCache = { key: '', t: 0, val: null };

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function round2(x) { return Math.round(x * 100) / 100; }
  function has(v) { return v !== null && v !== undefined && isFinite(v); }

  function bjNow() { return (R.Time && R.Time.beijingNow) ? R.Time.beijingNow() : new Date(); }
  function todayYmd() { return (R.Session && R.Session.ymd) ? R.Session.ymd(bjNow()) : R.Time.todayYmd(); }
  function nowHmsNum() {
    var t = bjNow();
    return t.getHours() * 10000 + t.getMinutes() * 100 + t.getSeconds();
  }
  function isTradingDay() {
    if (hmsOverride) return true;                 // 冻结时钟的验收场景一律当作交易日
    var t = bjNow(), d = t.getDay();
    if (d === 0 || d === 6) return false;
    if (R.Session && R.Session.isTradingDay && !R.Session.isTradingDay(todayYmd())) return false;
    return true;
  }
  function hmsToSec(h) { return Math.floor(h / 10000) * 3600 + Math.floor(h / 100) % 100 * 60 + h % 100; }
  /* 验收入口（10.5 用例）可以冻结时钟：debugEval 的 opts.hms 会写进这里。
     调试时用 Radar.AuctionModel.debugClock(92530) 冻结整条链路（采样 / 定格 / 验证都跟着走）。 */
  var hmsOverride = 0;
  function curHms() { return hmsOverride || nowHmsNum(); }
  function fmtHms(h) {
    var s = String(h).padStart(6, '0');
    return s.slice(0, 2) + ':' + s.slice(2, 4);
  }
  function sgn(v, d) { return (v > 0 ? '+' : '') + v.toFixed(d === undefined ? 2 : d); }

  /* ---------------- 存储 ---------------- */
  function loadAll() {
    if (loaded) return;
    loaded = true;
    var today = todayYmd();
    try {
      var raw = localStorage.getItem(K.TRAJ);
      if (raw) {
        var obj = JSON.parse(raw);
        if (obj && obj.day === today && obj.items) db = obj;
      }
    } catch (e) {}
    if (db.day !== today) db = { day: today, items: {} };
    S.auctionMap = db.items;
  }
  function saveSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(function () {
      saveTimer = 0;
      try { localStorage.setItem(K.TRAJ, JSON.stringify(db)); } catch (e) {}
    }, 1200);
  }
  function ensureEnt(code) {
    var ent = db.items[code];
    if (!ent) {
      ent = db.items[code] = {
        pts: [], snap925: null, openPts: [], openHigh: 0, openLow: 0,
        eval: null, av: null, live: null, flipped: false, hiSince: 0, lostPc: 0
      };
    }
    if (!ent.openPts) ent.openPts = [];
    if (ent.flipped === undefined) ent.flipped = false;
    if (ent.lostPc === undefined) ent.lostPc = 0;
    return ent;
  }

  function shouldTrack(code) {
    if (!code || (R.isFundCode && R.isFundCode(code))) return false;
    if (R.App && R.App.isEtf && R.App.isEtf(code)) return false;
    if (R.App && R.App.stockTier) return R.App.stockTier(code) <= 1;
    return true;
  }
  function stockOf(code) {
    var list = S.stocks || [];
    for (var i = 0; i < list.length; i++) if (list[i].code === code) return list[i];
    return null;
  }
  /* 持仓视角：该股在持仓记录里有仓位（shares > 0）。信号与分数同一套，只有动作文案不同。 */
  function isHolding(code) {
    var stk = stockOf(code);
    return !!(stk && stk.shares > 0);
  }

  /* ---------------- 采样 ---------------- */
  /* 一个轨迹点。bk = 腾讯五档（可能为空：东财通道没有盘口） */
  function mkPoint(hms, px, pc, v, a, bk, extra) {
    var pt = {
      t: hms, px: px,
      pct: pc > 0 ? round2((px - pc) / pc * 100) : 0,
      v: v || 0, a: a || 0
    };
    if (bk) {
      pt.rb = bk.rb !== undefined ? bk.rb : (bk.bidSum3 || 0);
      pt.rs = bk.rs !== undefined ? bk.rs : (bk.askSum3 || 0);
      pt.b1p = bk.bid1P || 0; pt.b1v = bk.bid1V || 0;
      pt.a1p = bk.ask1P || 0; pt.a1v = bk.ask1V || 0;
      pt.lu = bk.limitUp > 0 ? bk.limitUp : 0;
      pt.ld = bk.limitDown > 0 ? bk.limitDown : 0;
      pt.cmv = bk.circMV > 0 ? bk.circMV : 0;
      pt.outer = bk.outer || 0; pt.inner = bk.inner || 0;
      pt.vw = bk.vwap || 0;
      pt.hasBook = (pt.rb + pt.rs) > 0;
    }
    if (extra) for (var k in extra) pt[k] = extra[k];
    return pt;
  }

  /* 去重 + 过期保护 + 点数上限（§3.1） */
  function pushPoint(ent, pt) {
    var pts = ent.pts;
    var last = pts.length ? pts[pts.length - 1] : null;
    if (last && last.t === pt.t && last.px === pt.px && last.v === pt.v) return false;
    /* 过期保护：timeTag 与本地时钟差超过 20 秒 → 拿到的是上一轮缓存，整点丢弃 */
    if (pt.t > 0 && Math.abs(hmsToSec(pt.t) - hmsToSec(curHms())) > CFG.SAMPLE.staleSec) return false;
    if (pts.length >= CFG.SAMPLE.maxPts) pts.shift();
    pts.push(pt);
    return true;
  }

  /* 主链路（东财 / 腾讯兜底快照）→ 每轮心跳都会调用 */
  function record(code, q) {
    loadAll();
    if (!isTradingDay() || !q || !shouldTrack(code)) return;
    var today = todayYmd();
    if (db.day !== today) { db = { day: today, items: {} }; S.auctionMap = db.items; }
    var cur = curHms();
    if (cur < CFG.SAMPLE.recordFromHms || cur > CFG.SAMPLE.liveToHms) return;

    var pc = q.preClose > 0 ? q.preClose : 0;
    var px = q.price > 0 ? q.price : (q.open > 0 ? q.open : 0);
    if (!(px > 0) || !(pc > 0)) return;
    var ent = ensureEnt(code);
    var bk = q._txBook || null;
    var hms = (bk && bk.timeTag && /^\d{14}$/.test(bk.timeTag)) ? +bk.timeTag.slice(8, 14) : cur;

    if (cur <= CFG.SAMPLE.recordToHms) {
      /* —— 竞价轨迹（9:15–9:27）—— */
      var added = pushPoint(ent, mkPoint(hms, px, pc, q.volume || 0, q.amount || 0, bk, {
        mw: q.mainWan !== undefined ? q.mainWan : null, vr: q.volRatio || 0
      }));
      /* 定格：首个 t≥9:25 的点固化，之后不再覆盖 */
      if (!ent.snap925 && hms >= CFG.KEYPOINTS.P25.from && hms <= CFG.SAMPLE.recordToHms) {
        ent.snap925 = mkPoint(hms, px, pc, q.volume || 0, q.amount || 0, bk, { frozen: 1 });
        ent.av = null;                      // 强制重算一次并固化
      }
      if (added) { ent.eval = null; saveSoon(); }
      D.ensureHist(code, q.name || '', pc, function () { ent.eval = null; if (R.App && R.App.renderSoon) R.App.renderSoon(60); });
      return;
    }

    if (cur >= CFG.SAMPLE.liveFromHms && cur <= CFG.SAMPLE.liveToHms) {
      /* —— 9:30–9:42 验证轨迹 —— */
      var vwap = (q.volume > 0 && q.amount > 0) ? (q.amount / (q.volume * 100)) : px;
      if (!(vwap > 0) || Math.abs(vwap - px) / px * 100 > CFG.LIVE.vwapGuardPct) vwap = px;
      var opt = mkPoint(hms, px, pc, q.volume || 0, q.amount || 0, bk, {
        vw: vwap, mw: q.mainWan !== undefined ? q.mainWan : null, vr: q.volRatio || 0
      });
      if (!(ent.openHigh > 0) || px > ent.openHigh) ent.openHigh = px;
      if (!(ent.openLow > 0) || px < ent.openLow) ent.openLow = px;
      if (!(ent.hiSince > 0) || px > ent.hiSince) ent.hiSince = px;
      var lastO = ent.openPts.length ? ent.openPts[ent.openPts.length - 1] : null;
      if (!lastO || hmsToSec(hms) - hmsToSec(lastO.t) >= 5) {
        if (ent.openPts.length < 150) ent.openPts.push(opt);
        /* 失守昨收：连续 ≥3 个采样点低于昨收 */
        if (px < pc) ent.lostPc += 1; else ent.lostPc = 0;
        ent.eval = null;
        saveSoon();
      }
    }
  }

  /* 竞价专用高频通道（腾讯批量快照，3 秒一次）→ 五档 / 涨跌停价 / 外盘内盘齐全 */
  function recordTx(o) {
    if (!o || !(o.px > 0) || !(o.pc > 0)) return;
    loadAll();
    var code = o.code;
    if (!shouldTrack(code)) return;
    var today = todayYmd();
    if (db.day !== today) { db = { day: today, items: {} }; S.auctionMap = db.items; }
    var cur = curHms();
    if (cur < CFG.SAMPLE.recordFromHms || cur > CFG.SAMPLE.recordToHms) return;
    var ent = ensureEnt(code);
    var hms = o.hms > 0 ? o.hms : cur;
    var bk = {
      rb: o.rb, rs: o.rs, bid1P: o.b1p, bid1V: o.b1v, ask1P: o.a1p, ask1V: o.a1v,
      limitUp: o.limitUp, limitDown: o.limitDown, circMV: o.circMV,
      outer: o.outer, inner: o.inner, vwap: o.vwap
    };
    var added = pushPoint(ent, mkPoint(hms, o.px, o.pc, o.vol, o.amt, bk, { src: 'tx' }));
    if (!ent.snap925 && hms >= CFG.KEYPOINTS.P25.from) {
      ent.snap925 = mkPoint(hms, o.px, o.pc, o.vol, o.amt, bk, { frozen: 1, src: 'tx' });
      ent.av = null;
    }
    if (added) { ent.eval = null; saveSoon(); }
    D.ensureHist(code, o.name || '', o.pc, function () { ent.eval = null; if (R.App && R.App.renderSoon) R.App.renderSoon(60); });
  }

  /* 定时器：竞价窗口内每 3 秒一次批量快照；9:30–9:31:30 补一次指数开盘涨幅 */
  function trackedCodes() {
    var out = [], seen = {};
    function add(c) { if (c && /^\d{6}$/.test(c) && !seen[c] && shouldTrack(c) && out.length < CFG.POLL.maxCodes) { seen[c] = 1; out.push(c); } }
    if (S.selectedCode) add(S.selectedCode);
    (S.stocks || []).forEach(function (s) { add(s.code); });
    return out;
  }
  function indexSyms() {
    var k = CFG.HIST.idxKey;
    return [k.sh, k.sz, k.cy, k.kc];
  }
  function pollTick() {
    if (!CFG.POLL.enabled || pollBusy || (document && document.hidden)) return;
    if (!isTradingDay()) return;
    var cur = curHms(), P = CFG.POLL;
    var inAuc = cur >= P.fromHms && cur <= P.toHms;
    var inIdx = cur >= P.liveFromHms && cur <= P.liveToHms;
    if (!inAuc && !inIdx) return;
    var want = inAuc ? P.ms : P.liveMs;
    if (Date.now() - lastPollTs < want - 200) return;
    var codes = inAuc ? trackedCodes() : [];
    if (inAuc && !codes.length) return;
    var syms = codes.map(function (c) { return (R.marketPrefix(c) || 'SZ').toLowerCase() + c; }).concat(indexSyms());
    pollBusy = true; lastPollTs = Date.now();
    D.txBatch(syms).then(function (map) {
      D.ingestIndices(map);
      if (inAuc) {
        codes.forEach(function (c) {
          var sym = (R.marketPrefix(c) || 'SZ').toLowerCase() + c;
          if (map[sym]) recordTx(map[sym]);
        });
        D.probeMaybe(map);
        if (R.App && R.App.renderSoon) R.App.renderSoon(120);
      }
    }).catch(function () {}).then(function () { pollBusy = false; });
  }
  function startPoller() {
    if (pollTimer) return;
    pollTimer = setInterval(pollTick, 1000);
  }

  /* ---------------- 关键点（§3.1，修复 v2 的取点 bug） ---------------- */
  function keyPoints(pts) {
    var K2 = CFG.KEYPOINTS, out = {}, i, p;
    Object.keys(K2).forEach(function (name) {
      var w = K2[name], hit = null;
      for (i = 0; i < pts.length; i++) {
        p = pts[i];
        if (p.t < w.from || p.t > w.to) continue;
        if (w.pick === 'first') { hit = p; break; }
        hit = p;                                  // last：继续往后覆盖
      }
      out[name] = hit;
    });
    return out;
  }
  function count920(pts) {
    var n = 0;
    for (var i = 0; i < pts.length; i++) if (pts[i].t >= 92000 && pts[i].t <= 92500) n++;
    return n;
  }

  /* ---------------- 分类与证据 ---------------- */
  function limitOf(code, name, pc, snap) {
    if (snap && snap.lu > 0 && snap.ld > 0) return { up: snap.lu, down: snap.ld, src: 'tx' };
    var r = CFG.limitRate(code, name);
    return { up: round2(pc * (1 + r)), down: round2(pc * (1 - r)), src: 'calc' };
  }

  function classify(code, name, pc, px25, snap, hist) {
    if (!(pc > 0)) return 'X';
    if (CFG.isST(name)) return 'X';
    if (CFG.isBse(code)) return 'X';
    if (hist) {
      if (hist.age < CFG.HIST.newStockAge) return 'X';       // 上市 ≤5 天，无涨跌幅限制
      if (hist.isResume) return 'X';                          // 复牌首日
    }
    var lim = limitOf(code, name, pc, snap), e = CFG.OT.limitEps;
    if (px25 >= lim.up - e) {
      var noAsk = snap ? ((snap.a1v || 0) === 0 && (snap.rs || 0) === 0) : false;
      return noAsk ? 'A' : 'B';
    }
    if (px25 <= lim.down + e) {
      var noBid = snap ? ((snap.b1v || 0) === 0 && (snap.rb || 0) === 0) : false;
      return noBid ? 'C' : 'D';
    }
    return 'E';
  }

  /* 分组同伴广度（§10.3 的本期替代品）：同组 ≥4 只时，g≥+1% 的占比 */
  function groupBreadth(code) {
    var stk = stockOf(code);
    if (!stk) return null;
    var key = stk.group + '|' + todayYmd();
    if (breadthCache.key === key && Date.now() - breadthCache.t < 20000) return breadthCache.val;
    var list = (S.stocks || []).filter(function (s) { return s.group === stk.group && shouldTrack(s.code); });
    var n = 0, up = 0;
    list.forEach(function (s) {
      var e = db.items[s.code];
      if (!e || !e.snap925) return;
      n++;
      if (e.snap925.pct >= CFG.E7.breadth.gMin) up++;
    });
    var val = n >= CFG.E7.breadth.minPeers ? { n: n, up: up, ratio: up / n } : null;
    breadthCache = { key: key, t: Date.now(), val: val };
    return val;
  }

  /* 八条证据。返回 { ev:{e1..e8}, flags:{}, vetoes:[], tags:[], notes:[] } */
  function evidences(ctx) {
    var P = ctx.P, hist = ctx.hist, g = ctx.g, snap = ctx.snap;
    var ev = { e1: 0, e2: 0, e3: 0, e4: 0, e5: 0, e6: 0, e7: 0, e8: 0 };
    var flags = {}, vetoes = [], tags = [], miss = [];
    var p19 = P.P19, p20 = P.P20, p22 = P.P22, p23 = P.P23, p24 = P.P24, p25 = ctx.px25pt;
    var i;

    /* —— E1 · 9:20 撤单落差 —— */
    if (p19 && p20) {
      var d20 = p20.pct - p19.pct;
      var vk = p19.v > 0 ? p20.v / p19.v : 1;
      var cr = (p19.rb > 0) ? 1 - (p20.rb || 0) / p19.rb : null;
      var E1 = CFG.E1;
      if (p19.pct >= E1.fakeMinP19 && d20 <= E1.fakeDrop && (vk <= E1.fakeVk || (cr !== null && cr >= E1.fakeCR))) {
        ev.e1 = -1; flags.X1p = 1; vetoes.push('V1');
      } else if (p19.pct <= E1.baitMinP19 && d20 >= E1.baitRise) {
        ev.e1 = 0.5; flags.bait = 1;
      } else if (d20 >= E1.holdDrop && vk >= E1.holdVk && p19.pct >= E1.holdMinP19) {
        ev.e1 = 0.6; flags.hold20 = 1;
      } else {
        ev.e1 = clamp(d20 / E1.linDiv, E1.linLo, E1.linHi);
      }
      ctx.dbg = ctx.dbg || {};
      ctx.dbg.d20 = d20; ctx.dbg.vk = vk; ctx.dbg.cr = cr;
    } else miss.push('E1');

    /* —— E2 · 尾段资金行为 —— */
    var x4 = false;
    if (p25 && p20 && p23) {
      var s1 = p22 ? (p22.pct - p20.pct) : null;
      var s2 = p25.pct - p23.pct;
      var s3 = p24 ? (p25.pct - p24.pct) : null;
      var vg = p23.v > 0 ? p25.v / p23.v : 1;
      var E2 = CFG.E2;
      /* X4 诱空洗盘（§4.4）：9:20–9:25 内最低点、下砸时量小、回升吃掉大部分跌幅 */
      var trough = null, minPct = 1e9;
      for (i = 0; i < ctx.pts.length; i++) {
        var q0 = ctx.pts[i];
        if (q0.t < 92000 || q0.t > 92500) continue;
        if (q0.pct < minPct) { minPct = q0.pct; trough = q0; }
      }
      if (p19 && trough && p25) {
        var sag = p19.pct - trough.pct;
        var back = p25.pct - trough.pct;
        if (sag >= 3 && back >= 0.6 * sag && trough.v <= 0.6 * p25.v) x4 = true;
      }
      var e2 = clamp(s2 / E2.linDiv, E2.linLo, E2.linHi);
      var c = E2.c, a = E2.a, b = E2.b;
      var isC = ((s3 !== null && s3 <= c.s3Max) || s2 <= c.s2Max) && vg >= c.vgMin;
      var isA = s1 !== null && s1 <= a.s1Max && s2 >= a.s2Min && vg >= a.vgMin;
      var isB = s1 !== null && s1 > 0 && s2 >= b.s2Min && vg >= b.vgMin;
      /* 冲突处理（文档未规定）：末分钟砸盘（X2c）与尾段抢筹（X2a）同时成立时，风险优先 ——
         与「否决优先于加权」同一条原则，取更近、更坏的那条。 */
      if (isC) { e2 = c.e; flags.X2c = 1; if (isA || isB) flags.conflict = 1; }
      else if (isA) { e2 = a.e; flags.X2a = 1; }
      else if (isB) { e2 = b.e; flags.X2b = 1; }
      if (x4 && g >= E2.x4.gMin) { e2 = Math.max(e2, E2.x4.e); flags.X4 = 1; tags.push(CFG.TAGS.wash); }
      ev.e2 = e2;
      ctx.dbg = ctx.dbg || {};
      ctx.dbg.s1 = s1; ctx.dbg.s2 = s2; ctx.dbg.s3 = s3; ctx.dbg.vg = vg;
    } else miss.push('E2');

    /* —— E3 · 开盘缺口 —— */
    var gEff = CFG.isWideBoard(ctx.code) ? g / CFG.E3.wideBoardDiv : g;
    ev.e3 = CFG.interp(CFG.E3.nodes, gEff);

    /* —— E4 · 竞价量能 —— */
    var avr = null, qb = null;
    if (hist && hist.V5 > 0 && snap && snap.v > 0) {
      avr = snap.v / hist.V5 * 100;
      var base = CFG.E4.defaultBase;
      if (R.AuctionLog && R.AuctionLog.baseOf) {
        var bs = R.AuctionLog.baseOf(ctx.code);
        if (bs && bs.n >= CFG.E4.baseMinDays) base = bs.median;
      }
      qb = avr / base;
      var f = clamp(CFG.E4.fOffset + CFG.E4.fK * Math.log(qb / CFG.E4.fPivot) / Math.LN2, -1, 1);
      var dir = 0;
      if (g >= CFG.E4.dirUp) dir = 1;
      else if (g <= CFG.E4.dirDown) dir = -1;
      else dir = ev.e2 > 0 ? 0.5 : (ev.e2 < 0 ? -0.5 : 0);
      ev.e4 = f * dir;
      if (snap.a > 0 && snap.a < CFG.E4.minAmtYuan) ev.e4 *= CFG.E4.thinFactor;
    } else miss.push('E4');
    ctx.avr = avr; ctx.qb = qb;

    /* —— E5 · 盘口失衡 —— */
    var ib = null, lkr = null;
    if (CFG.E5.enabled && snap && snap.hasBook) {
      var RB = snap.rb || 0, RS = snap.rs || 0;
      if (RB + RS > 0) ib = (RB - RS) / (RB + RS);
      if (snap.v > 0) lkr = RB / snap.v;
      var E5 = CFG.E5;
      ev.e5 = clamp(E5.k * ib, -1, 1);
      if (g >= E5.lock.gMin && ib >= E5.lock.ibMin && lkr !== null && lkr >= E5.lock.lkrMin) {
        ev.e5 = E5.lock.e; flags.X1 = 1;
      }
      if (g >= E5.press.gMin && ib <= E5.press.ibMax) {
        ev.e5 = Math.min(ev.e5, E5.press.e); flags.sellPress = 1;
      }
      if (g >= CFG.VETO.V6.gMin && ib <= CFG.VETO.V6.ibMax) vetoes.push('V6');
    } else miss.push('E5');
    ctx.ib = ib; ctx.lkr = lkr;

    /* —— E6 · 顺势 / 逆势 —— */
    if (hist) {
      var eg = hist.eg, E6 = CFG.E6;
      if (eg > 0 && g >= eg - 1) ev.e6 = E6.followStrong;
      else if (eg < 0 && g <= eg + 1) ev.e6 = E6.followWeak;
      else if (eg < 0 && g >= eg + E6.counterStrong.dev) {
        ev.e6 = (qb !== null && qb >= E6.counterStrong.qbStrong) ? E6.counterStrong.eStrong : E6.counterStrong.eWeak;
        flags.counterStrong = 1;
      } else if (eg > 0 && g <= eg - E6.counterWeak.dev) {
        ev.e6 = E6.counterWeak.e; flags.counterWeak = 1; vetoes.push('V4');
      }
      /* 跌停后高开 + 放量 + 尾段上行 → X6 跌停抢筹 */
      if ((hist.prevForm === 'yiziDown' || hist.prevForm === 'limitDown') && g >= 0 &&
        qb !== null && qb >= E6.x6.qbMin && ctx.dbg && ctx.dbg.s2 !== null && ctx.dbg.s2 !== undefined && ctx.dbg.s2 >= E6.x6.s2Min) {
        ev.e6 = E6.x6.e; flags.X6 = 1; tags.push(CFG.TAGS.limitbid);
      }
      ctx.eg = eg;
    } else miss.push('E6');

    /* —— E7 · 大盘相对强度 —— */
    var idxKey = CFG.indexOf(ctx.code);
    var idx = D.indices()[idxKey];
    var idxPct = (idx && idx.pct !== null && idx.pct !== undefined) ? idx.pct : null;
    if (idxPct !== null) {
      var E7 = CFG.E7;
      if (idxPct <= E7.contra.idxMax && g >= E7.contra.gMin) { ev.e7 = E7.contra.e; flags.contraIdx = 1; }
      else if (idxPct >= E7.amplify.idxMin && g >= idxPct + E7.amplify.lead) ev.e7 = E7.amplify.e;
      else if (idxPct >= E7.fail.idxMin && g <= E7.fail.gMax) ev.e7 = E7.fail.e;
      else ev.e7 = clamp((g - idxPct) / E7.linDiv, E7.linLo, E7.linHi);
    } else miss.push('E7');
    ctx.idxPct = idxPct; ctx.idxKey = idxKey;
    ctx.e7Missing = (idxPct === null);
    var br = groupBreadth(ctx.code);
    ctx.breadth = br;
    if (br) {
      if (br.ratio >= CFG.E7.breadth.strong) {
        ev.e7 = clamp(ev.e7 + CFG.E7.breadth.bonus, -1, 1);
        /* 同伴共振本身就是一条有效证据：指数缺不代表 E7 完全没有依据，别再报「缺 E7」 */
        var mi = miss.indexOf('E7');
        if (mi >= 0) miss.splice(mi, 1);
      } else if (br.ratio <= CFG.E7.breadth.weak) flags.lone = 1;
    }

    /* —— E8 · 位置与趋势 —— */
    var pos = 'MID';
    if (hist && hist.age >= CFG.HIST.minAgeForPos) {
      var E8 = CFG.E8;
      var p60 = hist.pos60, r5 = hist.r5;
      if ((p60 !== null && p60 <= E8.lowPos)) pos = 'LOW';
      else if ((p60 !== null && p60 >= E8.highPos) || (r5 !== null && r5 >= E8.highR5)) pos = 'HIGH';
      if (pos === 'LOW') ev.e8 = E8.eLow;
      else if (pos === 'HIGH') {
        if (hist.lbn >= 2) { tags.push(CFG.TAGS.high); }           // 连板高标不扣分，只加风险副标签
        else ev.e8 = E8.eHigh;
      }
      if (hist.ma60 > 0 && hist.pc < hist.ma60 && g > 0) {
        ev.e8 += E8.belowMa60Penalty; tags.push(CFG.TAGS.belowMa60);
      }
    } else miss.push('E8');
    ctx.pos = pos;

    return { ev: ev, flags: flags, vetoes: vetoes, tags: tags, miss: miss };
  }

  /* ---------------- 合成（§4.6） ---------------- */
  function compose(ctx, res) {
    var W = CFG.W, ev = res.ev, sum = 0, k;
    for (k in W) sum += W[k] * (ev[k] || 0);
    var S0 = 50 + sum / 2;
    var S1 = S0, caps = [], floors = [];
    var g = ctx.g, qb = ctx.qb, V = CFG.VETO;

    res.vetoes.forEach(function (id) { caps.push({ id: id, cap: V[id].cap, name: V[id].name }); });
    if (ctx.ot === 'E') {
      if (g >= V.V2.gMin && qb !== null && qb < V.V2.qbMax) caps.push({ id: 'V2', cap: V.V2.cap, name: V.V2.name });
      if (ctx.pos === 'HIGH' && ctx.hist && ctx.hist.lbn < 2 && g >= V.V3.gMin && qb !== null && qb < V.V3.qbMax) {
        caps.push({ id: 'V3', cap: V.V3.cap, name: V.V3.name });
      }
      if (g >= V.V5.gMin && qb !== null && qb < V.V5.qbMax) caps.push({ id: 'V5', cap: V.V5.cap, name: V.V5.name });
    }
    var cap = 1e9;
    caps.forEach(function (c) { if (c.cap < cap) cap = c.cap; });
    /* C 级封顶只在**已定格**（有真 P25）时生效；9:20–9:25 的临时结论不封顶，只标「·临时」 */
    if (ctx.level === 'C' && !ctx.provisional) cap = Math.min(cap, CFG.STATIC_CAP);
    S1 = Math.min(S1, cap);

    /* 上调只有两条，且必须没有任何否决 —— 防止再次人为抬分 */
    if (!caps.length) {
      var U = CFG.UPLIFT;
      if (res.flags.X1) { S1 = Math.max(S1, U.U1.floor); floors.push(U.U1.name); }
      if (res.flags.X2a && g >= U.U2.gMin && qb !== null && qb >= U.U2.qbMin) { S1 = Math.max(S1, U.U2.floor); floors.push(U.U2.name); }
    }
    return { sum: sum, S0: S0, S: clamp(S1, 0, 100), caps: caps, floors: floors };
  }

  function gradeOf(score) {
    var G = CFG.GRADE;
    if (score >= G.good) return 'good';
    if (score >= G.mid) return 'mid';
    return 'bad';
  }
  function bandOf(score) {
    var G = CFG.GRADE;
    if (score >= G.strong) return '强';
    if (score >= G.good) return '偏强';
    if (score >= G.mid) return '中性';
    if (score >= G.weak) return '偏弱';
    return '弱';
  }

  /* ---------------- 主信号（§5，自上而下取第一个命中的） ---------------- */
  function pickSignal(ctx, res, comp) {
    var f = res.flags, g = ctx.g, qb = ctx.qb, S = comp.S;
    var hasCap = function (id) { return comp.caps.some(function (c) { return c.id === id; }); };
    if (ctx.ot === 'A') return 'seal';
    if (hasCap('V1')) return 'fake';
    if (ctx.ot === 'C' || ctx.ot === 'D') return 'limitdown';
    if (ctx.ot === 'B') return 'limitbid';
    if (f.X1 && !comp.caps.length) return 'lock';
    if ((f.X2a || f.X2b) && !comp.caps.length) return 'tailbid';
    if (f.X4) return 'wash';
    if ((f.counterStrong && qb !== null && qb >= 2) || f.X6) return 'contra';
    if (hasCap('V2')) return 'thinup';
    if (hasCap('V3')) return 'highsell';
    if (hasCap('V4')) return 'failstrong';
    if (f.X2c) return 'taildump';
    if (hasCap('V5')) return 'toohigh';
    if (hasCap('V6')) return 'sellpress';
    var SW = CFG.SWEET;
    if (g >= SW.gMin && g <= SW.gMax && qb !== null && qb >= SW.qbMin && !comp.caps.length && S >= SW.sMin) return 'sweet';
    var IG = CFG.IGNORED;
    if (Math.abs(g) < IG.gAbsMax && qb !== null && qb < IG.qbMax) return 'ignored';
    return 'flat';
  }
  function signalDef(id) {
    var list = CFG.SIGNALS;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return list[list.length - 1];
  }

  /* ---------------- 竞价结论 AV（9:25 定格后固化） ----------------
     provisional = 还没有 9:25 定格点（9:20–9:25 临时阶段）：用最新一点当 px25 算一个**临时**结论，
     每次快照重算、**不固化**；一旦出现 t≥9:25 的点，snap925 定格，AV 固化不再覆盖。 */
  function buildAV(code, ent, q, provisional) {
    var pts = ent.pts || [];
    var snap = ent.snap925;
    var lastPt = pts.length ? pts[pts.length - 1] : null;
    var base = snap || (provisional ? lastPt : null);
    if (!base) return null;
    var pc = q && q.preClose > 0 ? q.preClose : (base.px / (1 + base.pct / 100));
    if (!(pc > 0)) return null;
    var name = (q && q.name) || (stockOf(code) && stockOf(code).name) || '';
    var hist = D.histOf(code);
    var px25 = base.px;
    var g = (px25 - pc) / pc * 100;
    var P = keyPoints(pts);
    if (!P.P25) P.P25 = base;
    var n920 = count920(pts);

    var ot = classify(code, name, pc, px25, base, hist);
    var level = 'C';
    if (P.P19 && P.P20 && P.P24 && n920 >= CFG.CONF.A.minPts920) level = 'A';
    else if (P.P19 || P.P24) level = 'B';
    var conf = CFG.CONF[level].conf;

    var ctx = {
      code: code, name: name, pc: pc, g: g, snap: base, px25pt: P.P25,
      P: P, pts: pts, hist: hist, ot: ot, level: level,
      provisional: !!provisional && !snap
    };
    var res = evidences(ctx);
    var comp = compose(ctx, res);

    /* 涨停 / 跌停开盘走独立路径（§4.5）：价格被钉死，缺口与斜率没有信息量 */
    if (ot === 'A' || ot === 'B') {
      var FA = (snap.b1v || 0) * 100 * px25;
      var cmv = snap.cmv > 0 ? snap.cmv : (q && q.circMV > 0 ? q.circMV : 0);
      var FS1 = cmv > 0 ? FA / cmv : null;
      var FS2 = snap.a > 0 ? FA / snap.a : null;
      var seal = 'weak';
      var sl = CFG.OT.seal;
      if ((FS2 !== null && FS2 >= sl.strong.fs2) || (FS1 !== null && FS1 >= sl.strong.fs1)) seal = 'strong';
      else if ((FS2 !== null && FS2 >= sl.mid.fs2) || (FS1 !== null && FS1 >= sl.mid.fs1)) seal = 'mid';
      var base = CFG.OT.base[ot][seal];
      if (ctx.pos === 'HIGH' && hist && hist.lbn < 2) base -= CFG.OT.highNoLbnPenalty;
      comp.S = clamp(base + CFG.OT.wE6 * res.ev.e6 + CFG.OT.wE7 * res.ev.e7, 0, 100);
      /* 硬规则仍然生效：诱多撤单（V1）是「放弃」级，封顶不被封单强度冲掉 */
      if (res.vetoes.indexOf('V1') >= 0) comp.S = Math.min(comp.S, CFG.VETO.V1.cap);
      comp.sum = (comp.S - 50) * 2;
      comp.S0 = comp.S;
      comp.seal = { FA: FA, FS1: FS1, FS2: FS2, level: seal };
    } else if (ot === 'C' || ot === 'D') {
      comp.S = ot === 'C' ? CFG.OT.baseDown.C : CFG.OT.baseDown.D;
      comp.sum = (comp.S - 50) * 2; comp.S0 = comp.S;
    }

    var sig = pickSignal(ctx, res, comp);
    var def = signalDef(sig);
    var tags = res.tags.slice(0, 2);
    /* C 级已经用 chip 后缀「·静态」表达，不再重复成副标签 */
    if ((ot === 'C' || ot === 'D') && sig !== 'limitdown') tags.unshift('跌停开盘');
    if (res.flags.lone && (comp.S >= CFG.GRADE.good)) tags.push(CFG.TAGS.lone);
    tags = tags.slice(0, 2);

    /* 降级（§10.1） */
    if (!CFG.E5.enabled) conf *= CFG.DEGRADE.noBookConfK;
    if (!hist) conf *= CFG.DEGRADE.noHistConfK;

    return {
      code: code, name: name, ot: ot, level: level, conf: conf, provisional: ctx.provisional,
      pc: pc, px25: px25, g: g, snap: base, P: P, n920: n920,
      hist: hist, ev: res.ev, flags: res.flags, miss: res.miss,
      vetoes: res.vetoes, caps: comp.caps, floors: comp.floors,
      sum: comp.sum, S0: comp.S0, S: comp.S, seal: comp.seal || null,
      sig: sig, sigName: def.name, tags: tags,
      avr: ctx.avr, qb: ctx.qb, ib: ctx.ib, lkr: ctx.lkr,
      idxPct: ctx.idxPct, idxKey: ctx.idxKey, breadth: ctx.breadth,
      e7Missing: ctx.e7Missing,
      pos: ctx.pos, eg: ctx.eg, dbg: ctx.dbg || {},
      ts: Date.now()
    };
  }

  /* ---------------- 9:30–9:40 验证（§7，ΔS 增量修正） ---------------- */
  function volSpike(code) {
    var c = S.seriesCache && S.seriesCache[code];
    var list = c && c.intraday;
    if (!list || list.length < 3) return null;
    var n = list.length, last = list[n - 1].vol || 0;
    var win = CFG.LIVE.volSpikeWin, sum = 0, cnt = 0;
    for (var i = Math.max(0, n - 1 - win); i < n - 1; i++) { sum += list[i].vol || 0; cnt++; }
    if (!cnt || !(sum > 0)) return null;
    return last >= (sum / cnt) * CFG.LIVE.volSpikeK;
  }

  function liveVerify(code, ent, av, q) {
    var L = CFG.LIVE;
    var cur = curHms();
    if (cur < L.fromHms || !av) return null;
    var px = q && q.price > 0 ? q.price : 0;
    if (!(px > 0)) return null;
    var open = av.px25;
    var lastO = ent.openPts.length ? ent.openPts[ent.openPts.length - 1] : null;
    var vwap = (lastO && lastO.vw > 0) ? lastO.vw : ((q && q.amount > 0 && q.volume > 0) ? q.amount / (q.volume * 100) : open);
    if (!(vwap > 0) || Math.abs(vwap - px) / px * 100 > L.vwapGuardPct) vwap = px;
    var openHi = Math.max(ent.openHigh || 0, px, open);
    var openLo = (ent.openLow > 0) ? Math.min(ent.openLow, px) : Math.min(open, px);
    var vsOpen = open > 0 ? (px - open) / open * 100 : 0;
    var vsVwap = vwap > 0 ? (px - vwap) / vwap * 100 : 0;
    var ddHi = openHi > 0 ? (px - openHi) / openHi * 100 : 0;
    var mr = (q && q.mainWan !== undefined && q.mainWan !== null && q.amount > 0) ? (q.mainWan * 1e4 / q.amount * 100) : null;
    var outer = (lastO && lastO.outer) || (q && q._txBook && q._txBook.outer) || 0;
    var inner = (lastO && lastO.inner) || (q && q._txBook && q._txBook.inner) || 0;
    var bidShare = (outer + inner) > 0 ? outer / (outer + inner) * 100 : null;
    var askShare = bidShare !== null ? 100 - bidShare : null;
    var liveVr = q && q.volRatio > 0 ? q.volRatio : 0;
    var spike = volSpike(code);

    var st = 'watch', dS = 0;
    var S = av.S, g = av.g;
    if (ent.flipped) { st = 'L1'; dS = 0; }              // L1 当日锁定
    else if ((S >= L.L1.sMin || g >= L.L1.gMin) && vsOpen <= L.L1.vsOpen && vsVwap <= L.L1.vsVwap &&
      ((mr !== null && mr <= L.L1.mr) || (askShare !== null && askShare >= L.L1.askShare) || ddHi <= L.L1.ddHi)) {
      st = 'L1'; dS = L.L1.dS; ent.flipped = true;
    } else if ((S <= L.L2.sMax || openLo <= open * L.L2.openLowK) && vsOpen >= L.L2.vsOpen && vsVwap >= L.L2.vsVwap &&
      ((mr !== null && mr >= 0) || (bidShare !== null && bidShare >= L.L2.bidShare)) && spike === true) {
      st = 'L2'; dS = L.L2.dS;
    } else if (S >= L.L3.sMin && vsVwap >= L.L3.vsVwap && vsOpen >= L.L3.vsOpen && (mr === null || mr >= L.L3.mr)) {
      st = 'L3'; dS = L.L3.dS;
    } else if (g >= L.L4.gMin && vsOpen < L.L4.vsOpen && px >= av.pc * L.L4.pcK && liveVr > 0 && liveVr < L.L4.liveVr &&
      (mr === null || mr >= L.L4.mr)) {
      st = 'L4'; dS = 0;
    } else if (g > 0 && px < av.pc && ent.lostPc >= L.L5.needPts) {
      st = 'L5'; dS = L.L5.dS;
    }
    var sLive = clamp(S + dS, 0, 100);
    if (st === 'L1') sLive = Math.max(sLive, L.L1.floor);
    if (st === 'L2') sLive = Math.min(sLive, L.L2.cap);

    return {
      st: st, label: L.label[st] || L.label.watch, dS: dS, S: sLive,
      px: px, vwap: vwap, vsOpen: vsOpen, vsVwap: vsVwap, ddHi: ddHi,
      mr: mr, bidShare: bidShare, askShare: askShare, liveVr: liveVr, spike: spike,
      frozen: cur >= L.freezeHms, ts: Date.now()
    };
  }

  /* 持仓视角「冲高兑现窗口」（§6，仅提示） */
  function holdWindow(ent, av, q) {
    var H = CFG.HOLD_WIN, cur = curHms();
    if (cur < H.fromHms || !av || !(ent.hiSince > 0)) return '';
    if (cur >= H.toHms) return '时间窗结束';
    var px = q && q.price > 0 ? q.price : 0;
    if (!(px > 0)) return '';
    var gain = (ent.hiSince - av.px25) / av.px25 * 100;
    var pull = (ent.hiSince - px) / ent.hiSince * 100;
    if (gain >= H.gainMin && pull >= Math.max(H.pullMin, H.pullK * gain)) return '冲高回落，兑现窗口';
    var lastO = ent.openPts.length ? ent.openPts[ent.openPts.length - 1] : null;
    var vwap = lastO && lastO.vw > 0 ? lastO.vw : 0;
    if (gain < H.stallGain && vwap > 0 && (px - vwap) / vwap * 100 <= -H.stallVwap) return '冲不动，转弱';
    return '';
  }

  /* ---------------- Tooltip（§8，固定 7 段） ---------------- */
  function buildTip(av, live, holdNote, view, missList, tags) {
    var L = [];
    var conf = Math.round(av.conf * 100);
    L.push('① 结论：' + av.sigName + ' · ' + Math.round(live ? live.S : av.S) + ' 分 · ' +
      bandOf(live ? live.S : av.S) + ' · 置信度 ' + conf + '%' +
      (tags && tags.length ? ' · 副标签：' + tags.join('/') : ''));
    var open = '② 开盘：' + sgn(av.g) + '%';
    if (av.hist) open += ' · 昨日' + av.hist.prevFormLabel + '（预期 ' + sgn(av.hist.eg, 1) + '%）';
    if (av.snap && av.snap.a > 0) open += ' · 竞价额 ' + (av.snap.a / 10000).toFixed(0) + ' 万';
    if (av.avr !== null && av.avr !== undefined) open += ' · AVR ' + av.avr.toFixed(2) + '% / QB ' + av.qb.toFixed(2);
    if (av.seal) {
      open += ' · 封单 ' + (av.seal.FA / 10000).toFixed(0) + ' 万';
      if (av.seal.FS2 !== null) open += ' · 占成交 ' + (av.seal.FS2 * 100).toFixed(0) + '%';
      open += ' · ' + ({ strong: '强封', mid: '中封', weak: '弱封' })[av.seal.level];
    }
    L.push(open);
    var names = { e1: '9:20撤单', e2: '尾段资金', e3: '缺口', e4: '竞价量能', e5: '盘口失衡', e6: '顺势逆势', e7: '大盘相对', e8: '位置趋势' };
    var evLine = [];
    for (var k in CFG.W) {
      var e = av.ev[k] || 0;
      if (Math.abs(e) < 1e-6) continue;
      evLine.push(names[k] + ' ' + sgn(e, 2) + '×' + CFG.W[k] + '=' + sgn(CFG.W[k] * e, 1));
    }
    L.push('③ 证据：' + (evLine.length ? evLine.join(' · ') : '无有效证据'));
    var trig = [];
    for (var f in av.flags) {
      if (!av.flags[f]) continue;
      trig.push((CFG.FLAG_NAMES && CFG.FLAG_NAMES[f]) || f);
    }
    av.caps.forEach(function (c) { trig.push(c.id + ' ' + c.name + '≤' + c.cap); });
    av.floors.forEach(function (n) { trig.push('上调 ' + n); });
    L.push('④ 触发：' + (trig.length ? trig.join(' · ') : '无'));
    L.push('⑤ 数据：' + av.level + ' 级' + (av.n920 ? '（9:20–9:25 ' + av.n920 + ' 点）' : '') +
      (av.snap && av.snap.recovered ? ' · 静态恢复（开晚了的补点）' : '') +
      (missList.length ? ' · 缺 ' + missList.join('/') : ''));
    var def = signalDef(av.sig);
    L.push('⑥ 动作：' + (view === 'hold' ? def.hold : def.cand) + (holdNote ? '；' + holdNote : ''));
    if (live) {
      L.push('⑦ 验证：' + live.label + ' · ΔS ' + sgn(live.dS, 0) +
        ' · 较开盘 ' + sgn(live.vsOpen) + '% · 较均价 ' + sgn(live.vsVwap) + '%' +
        (live.mr !== null ? ' · 主力占比 ' + sgn(live.mr, 1) + '%' : ''));
    } else {
      L.push('⑦ 验证：9:30 后开始');
    }
    return L.join('\n');
  }

  /* ---------------- 对外：get ---------------- */
  function factTag(code, q) {
    var pc = q && q.preClose > 0 ? q.preClose : 0;
    var px = q && q.price > 0 ? q.price : (q && q.open > 0 ? q.open : 0);
    if (!(pc > 0) || !(px > 0)) return '不评分';
    return '高开' + sgn((px - pc) / pc * 100, 1) + '%';
  }

  /* 页面开晚了（9:25 之后才打开 / 刷新）的**静态恢复**：
     9:25–9:30 之间还没有连续竞价，行情里的累计成交量**就是**竞价成交量，可以直接当 P25 用；
     9:30 之后成交量已被连续竞价污染，只取开盘价当 px25，量能证据（E4）记 0。
     恢复出来的点标记 recovered，永远是 C 级（缺过程证据），chip 带「·静态」。 */
  function recoverSnap(ent, q, cur) {
    if (ent.snap925 || !q || cur < 92500) return;
    var px = (cur < 93000) ? (q.price > 0 ? q.price : (q.open > 0 ? q.open : 0)) : (q.open > 0 ? q.open : 0);
    if (!(px > 0) || !(q.preClose > 0)) return;
    var v = (cur < 93000) ? (q.volume || 0) : 0;
    var a = (cur < 93000) ? (q.amount || 0) : 0;
    ent.snap925 = mkPoint(cur, px, q.preClose, v, a, q._txBook || null, { frozen: 1, recovered: 1 });
    ent.av = null;
  }

  /* §3.6「指数 open 若 9:25 没发布，9:30 后补上」：
     AV 在 9:25 已经定格，但 E7 是唯一一条「9:25 拿不到、9:30 才拿得到」的证据。
     这里允许**只补一次** E7（权重 6 → 最多改 3 分），补过就打标记，不再反复重算。 */
  function maybeBackfillE7(code, ent, q, cur) {
    var av = ent.av;
    if (!av || !av.e7Missing || ent.e7Backfilled || cur < 93000) return;
    var idx = D.indices()[CFG.indexOf(code)];
    if (!idx || idx.pct === null || idx.pct === undefined) return;
    var fresh = buildAV(code, ent, q, false);
    if (!fresh) return;
    fresh.e7Backfilled = true;
    ent.av = fresh;
    ent.e7Backfilled = true;
  }

  function evaluate(code, ent, q) {
    var cur = curHms();
    /* 9:20 前：只录轨迹，不出分（[PDF] 9:20 前多为虚晃） */
    if (cur < 92000) {
      return {
        score: null, grade: 'mid', shortTag: '观察中', label: '观察中', sig: 'watch',
        tip: '① 结论：观察中（9:20 前可撤单，多为虚晃）\n⑤ 数据：已录 ' + (ent.pts.length) + ' 点\n⑥ 动作：等 9:20 后再判断',
        isTemp: true, noScore: true
      };
    }
    recoverSnap(ent, q, cur);
    /* 定格前每次重算（临时），定格后固化不再覆盖。
       9:25 之后还没有定格点 = 页面开晚了但也没拿到行情，不能拿 9:16 的老点充数 → 不评分。 */
    var frozen = !!ent.snap925;
    var av = frozen ? (ent.av || (ent.av = buildAV(code, ent, q, false)))
      : (cur < 92500 ? buildAV(code, ent, q, true) : null);
    if (av && frozen) maybeBackfillE7(code, ent, q, cur), av = ent.av;
    if (!av) {
      return {
        score: null, grade: 'mid', shortTag: factTag(code, q), label: '不评分', sig: 'x',
        tip: '① 结论：不评分\n⑤ 数据：9:25 定格价未到（页面开晚了且行情未回）\n⑥ 动作：—', noScore: true
      };
    }
    if (av.ot === 'X') {
      return {
        score: null, grade: 'mid', shortTag: factTag(code, q), label: '不评分', sig: 'x', ot: 'X',
        tip: '① 结论：不评分（ST / 北交所 / 上市≤5 天 / 复牌首日）\n② 开盘：' + sgn(av.g) + '%\n⑥ 动作：—',
        noScore: true
      };
    }
    var live = (cur >= CFG.LIVE.fromHms) ? liveVerify(code, ent, av, q) : null;
    var holdNote = isHolding(code) ? holdWindow(ent, av, q) : '';
    var score = live ? live.S : av.S;
    var view = isHolding(code) ? 'hold' : 'cand';
    var suffix = '';
    if (cur < 92500) suffix += CFG.CONF.suffixTemp;
    else if (av.level === 'C') suffix += CFG.CONF.suffixC;
    else if (av.conf < 0.7) suffix += CFG.CONF.suffixB;
    var tags = av.tags.slice();
    if (ent.flipped) tags.unshift(CFG.TAGS.flipped);
    /* chip 严格按 §8：{主信号} {分} + 状态后缀 +（9:30 后）验证副标签。
       风险副标签（高标 / 孤强 / 诱空洗盘 / 跌停开盘 / 曾翻脸）只进 tooltip ——
       390px 宽的卡片里，代码行已经有「代码 + 换手率」，再塞标签会把代码挤到换行。 */
    var tagTxt = (live && live.label && live.st !== 'watch') ? ' · ' + live.label : '';
    return {
      score: Math.round(score), av: av.S, grade: gradeOf(score),
      shortTag: av.sigName + ' ' + Math.round(score) + suffix + tagTxt,
      label: av.sigName, sig: av.sig, ot: av.ot, level: av.level, conf: av.conf,
      tags: tags, live: live, view: view,
      isTemp: cur < 92500, isStatic: av.level === 'C',
      tip: buildTip(av, live, holdNote, view, av.miss, tags),
      openPct: av.g, volRatioPct: av.avr
    };
  }

  function get(code) {
    loadAll();
    if (!code || !shouldTrack(code)) return null;
    if (!isTradingDay()) return null;
    var hms = curHms();
    if (hms < CFG.SAMPLE.recordFromHms || hms > 113000) return null;
    var ent = db.items[code];
    var q = S.quotesMap && S.quotesMap[code];
    if (!ent) {
      if (hms < 92000) return { score: null, grade: 'mid', shortTag: '观察中', label: '观察中', tip: '① 结论：观察中\n⑤ 数据：等待首帧快照', isTemp: true, noScore: true };
      return null;
    }
    /* 9:40 之后冻结：不再重算，直接返回最后一次结论 */
    if (hms > CFG.SAMPLE.liveToHms && ent.eval) return ent.eval;
    var ev = evaluate(code, ent, q || {});
    ent.eval = ev;
    if (R.AuctionLog && R.AuctionLog.onEval) R.AuctionLog.onEval(code, ent, ev, q);
    return ev;
  }

  /* 调试 / 验收入口：直接给一组构造点算一次（10.5 用例走这里）。
     opts.hms 冻结时钟（不传就用真实时间）；opts.q 是构造的行情对象。 */
  function debugEval(code, ent, q, opts) {
    loadAll();
    opts = opts || {};
    hmsOverride = opts.hms || 0;
    var e = ensureEnt(code);
    for (var k in ent) e[k] = ent[k];
    e.av = null;
    var out;
    try { out = evaluate(code, e, q || {}); } finally { hmsOverride = 0; }
    return out;
  }

  R.AuctionModel = {
    record: record,
    recordTx: recordTx,
    get: get,
    startPoller: startPoller,
    debugEval: debugEval,
    /* 冻结时钟（验收 / 回放用）：传 0 恢复真实时间 */
    debugClock: function (hms) { hmsOverride = hms || 0; },
    keyPoints: keyPoints,
    buildAV: buildAV,
    ensureHist: function (code, name, pc) { D.ensureHist(code, name, pc); },
    /* 兼容 tdx-bs.js：它读 auctionMap[code].snap925.a */
    items: function () { loadAll(); return db.items; },
    clear: function () {
      db = { day: todayYmd(), items: {} };
      S.auctionMap = db.items;
      try { localStorage.removeItem(K.TRAJ); } catch (e) {}
    }
  };

  startPoller();
})(window.Radar);
