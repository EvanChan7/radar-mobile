/* ============================================================
   model/auction-config.js · 竞价强弱模型 v3 的**全部**阈值 / 权重 / 文案
   ------------------------------------------------------------
   设计原则（见《竞价强弱模型 v3 · 落地设计文档》§1）：
     · 所有 [初值] 和权重 w 集中在这一个文件里，改模型只改这里；
     · 校准靠战绩日志（auction-log.js）人工调参，**不做自动学习**；
     · 标记含义：[PDF] = 来自《三叔竞价技巧与板块逻辑》《三叔集合竞价心法》；
       [初值] = 初始经验值，没有数据背书，必须靠战绩校准；[待验] = 字段含义尚未实测。
   ============================================================ */
(function (R) {
  'use strict';

  var CFG = {
    VERSION: 3,

    /* —— localStorage 键（v3 起换键，旧 v2 轨迹直接丢弃）—— */
    KEYS: {
      TRAJ: 'em_radar_auction_v3',          // 当日轨迹 + 快照 + 评估
      HIST: 'em_radar_hist_v1',             // 日线派生量（不存原始 K 线）
      HIST_RETRY: 'em_radar_hist_retry_v1', // 日线失败退避状态，防止每轮快照重复请求
      LOG: 'em_radar_auction_log_v1',       // 战绩日志
      BASE: 'em_radar_auction_base_v1',     // 每股竞价 AVR 基线（滚动中位数）
      PROBE: 'em_radar_auction_probe_v1'    // 3.5 字段实测结论
    },

    /* —— 竞价采样统一走 App.refresh 的 6 秒东财快照节奏 ——
       不再另开 3 秒腾讯轮询，避免同一批股票重复请求、额外耗流量和触发上游风控。
       观察池 + 选中股最多 40 只，指数同批带回；东财失败才走一次腾讯兜底。 */
    POLL: {
      enabled: false,                 // 兼容旧入口；不再自行发起网络请求
      ms: 6000,
      fromHms: 91455,
      toHms: 92700,
      maxCodes: 40,
      liveMs: 6000,
      liveFromHms: 93000,
      liveToHms: 94000
    },

    /* —— 采样规则（§3.1）—— */
    SAMPLE: {
      maxPts: 240,            // 轨迹点数上限（v2 是 180）
      staleSec: 20,           // timeTag 与本地时钟相差超过这个秒数 → 丢弃（防上一轮缓存）
      recordFromHms: 91500,
      recordToHms: 92700,
      liveFromHms: 93000,
      liveToHms: 93959
    },

    /* —— 关键点窗口（§3.1，修复 v2 的取点 bug）——
       P19 / P22 / P23 取窗口内**最后**一点；P20 / P24 取窗口内**第一**点；P25 取首个 t≥9:25。 */
    KEYPOINTS: {
      P19: { from: 91900, to: 91959, pick: 'last' },
      P20: { from: 92000, to: 92040, pick: 'first' },
      P22: { from: 92200, to: 92259, pick: 'last' },
      P23: { from: 92300, to: 92359, pick: 'last' },
      P24: { from: 92400, to: 92410, pick: 'first' },
      P25: { from: 92500, to: 999999, pick: 'first' }
    },

    /* —— 数据完整度 → 置信度（§3.2）—— */
    CONF: {
      A: { conf: 1.00, minPts920: 30 },   // P19/P20/P24/P25 齐全且 9:20–9:25 点数 ≥30
      B: { conf: 0.70 },                  // 缺 P19 或 P24 其一
      C: { conf: 0.45 },                  // 只有 P25（页面开晚了）
      suffixB: '·缺段',
      suffixC: '·静态',
      suffixTemp: '·临时'
    },

    /* —— 历史日线（§3.3）—— */
    HIST: {
      bars: 65,
      concurrency: 2,
      minAgeForPos: 20,       // age < 20 视为次新，位置类证据（E8）记 0
      newStockAge: 6,         // age ≤ 5（上市 ≤5 天，无涨跌幅限制）→ OT-X 不评分
      resumeGapDays: 12,      // 上一根 K 线距今超过这个自然日 → 视为复牌首日 → OT-X
      limitEps: 0.006,        // |收盘 − 涨停价| < eps 判定涨停
      exGapPct: 22,           // 相邻两日收盘涨跌超过这个幅度 → 判定除权，改用前复权算均线/位置
      idxKey: { sh: 'sh000001', sz: 'sz399001', cy: 'sz399006', kc: 'sh000688' }
    },

    /* —— 开盘类型 OT（§4.1）—— */
    OT: {
      limitEps: 0.005,
      /* 封单强度分级 [初值]：FS2 = 封单额/竞价成交额，FS1 = 封单额/流通市值 */
      seal: { strong: { fs2: 5, fs1: 0.010 }, mid: { fs2: 2, fs1: 0.003 } },
      /* OT-A/B 基础分 [初值] */
      base: { A: { strong: 92, mid: 82, weak: 68 }, B: { strong: 87, mid: 77, weak: 63 } },
      baseDown: { C: 8, D: 15 },
      highNoLbnPenalty: 8,    // HIGH 且 lbn<2 再 −8
      wE6: 5, wE7: 3
    },

    /* —— 昨日形态 → 预期缺口 EG（§4.2，方向来自 [PDF] 顺势表，数值为 [初值]）—— */
    PREV_FORM: {
      yiziUp: { eg: 3.0, label: '一字涨停' },
      limitUp: { eg: 2.0, label: '涨停收' },
      spikeFade: { eg: -1.0, label: '冲高回落', hiMin: 5, dropMin: 4 },
      yiziDown: { eg: -3.0, label: '一字跌停' },
      limitDown: { eg: -2.0, label: '跌停收' },
      normal: { eg: 0, label: '普通' }
    },

    /* —— 八条证据的权重（§4.6，合计 100）—— */
    W: { e1: 14, e2: 18, e3: 14, e4: 16, e5: 14, e6: 12, e7: 6, e8: 6 },

    E1: {                                  // 9:20 撤单落差
      name: '9:20撤单落差',
      fakeMinP19: 3, fakeDrop: 1.0, fakeVk: 0.7, fakeCR: 0.5,   // X1' 诱多撤单
      baitMinP19: -3, baitRise: 1.0,                              // 诱空撤压
      holdDrop: -0.3, holdVk: 0.85, holdMinP19: 1.5,              // 稳住
      linDiv: 3, linLo: -0.5, linHi: 0.5
    },

    E2: {                                  // 尾段资金行为
      name: '尾段资金行为',
      a: { s1Max: 0, s2Min: 0.8, vgMin: 1.3, e: 1.0 },            // X2a 压价后抢筹
      b: { s2Min: 0.5, vgMin: 1.15, e: 0.7 },                     // X2b 持续抢筹
      c: { s3Max: -0.6, s2Max: -0.8, vgMin: 1.1, e: -0.8 },       // X2c 尾段砸盘
      x4: { e: 0.7, gMin: -1 },                                   // X4 诱空洗盘
      linDiv: 2, linLo: -0.4, linHi: 0.4
    },

    E3: {                                  // 开盘缺口：分段线性插值节点 (g → e)
      name: '开盘缺口',
      nodes: [[-10, -1.0], [-4, -0.8], [-1, -0.2], [0, 0], [1, 0.1], [2, 0.7],
        [3.5, 1.0], [5, 0.8], [6, 0.3], [7, 0], [9, -0.4]],
      wideBoardDiv: 1.5                    // 创业板/科创板先 g/1.5 [初值]
    },

    E4: {                                  // 竞价量能
      name: '竞价量能',
      defaultBase: 2.0,                    // AVR 默认基线（%），有 ≥5 天日志后换个股中位数
      baseMinDays: 5,
      fOffset: 0.3, fK: 0.35, fPivot: 2,   // f(QB)=clamp(0.3+0.35*log2(QB/2),-1,1)
      dirUp: 0.5, dirDown: -1.5,           // g≥+0.5 → +1；g≤−1.5 → −1
      minAmtYuan: 3000000,                 // 竞价额 < 300 万 → e4×0.3 [初值]
      thinFactor: 0.3
    },

    E5: {                                  // 盘口失衡（依赖 3.5(c) 实测结论）
      name: '盘口失衡',
      k: 1.2,
      lock: { gMin: 2, ibMin: 0.6, lkrMin: 3, e: 1.0 },            // X1 锁筹
      press: { gMin: 1, ibMax: -0.3, e: -0.7 },                   // 卖压压顶
      enabled: false                       // 默认关闭：必须先完成 3.5(c) 盘口字段实测，不能把未验证盘口用于打分
    },

    E6: {                                  // 顺势 / 逆势
      name: '顺势逆势',
      followStrong: 0.5, followWeak: -0.5,
      counterStrong: { dev: 3, qbStrong: 2, eStrong: 1.0, eWeak: 0.4 },
      counterWeak: { dev: 3, e: -1.0 },
      x6: { qbMin: 3, s2Min: 0.5, e: 1.0 }                        // X6 跌停抢筹
    },

    E7: {                                  // 大盘相对强度
      name: '大盘相对强度',
      contra: { idxMax: -0.5, gMin: 2, e: 1.0 },
      amplify: { idxMin: 0.8, lead: 1.5, e: 0.5 },
      fail: { idxMin: 0.8, gMax: 0.3, e: -0.7 },
      linDiv: 4, linLo: -0.4, linHi: 0.4,
      breadth: { minPeers: 4, gMin: 1, strong: 0.6, weak: 0.2, bonus: 0.3 }
    },

    E8: {                                  // 位置与趋势
      name: '位置趋势',
      lowPos: 0.35, highPos: 0.85, highR5: 30,
      eLow: 0.8, eHigh: -0.7,
      belowMa60Penalty: -0.3
    },

    /* —— 否决（封顶）与上调（下限）（§4.6）—— */
    VETO: {
      V1: { cap: 30, name: '诱多撤单' },
      V2: { cap: 40, name: '缩量高开', gMin: 2, qbMax: 1 },
      V3: { cap: 45, name: '高位高开', gMin: 3, qbMax: 2 },
      V4: { cap: 42, name: '该强不强' },
      V5: { cap: 45, name: '高开过大', gMin: 7, qbMax: 3 },
      V6: { cap: 45, name: '卖压压顶', gMin: 1, ibMax: -0.5 }
    },
    UPLIFT: {
      U1: { floor: 75, name: '锁筹抢筹' },
      U2: { floor: 72, name: '尾盘抢筹', gMin: 1, qbMin: 2 }
    },
    STATIC_CAP: 70,                        // C 级（只有 P25）封顶

    /* —— 分档（§4.6）—— */
    GRADE: { strong: 70, good: 55, mid: 45, weak: 30 },

    /* —— 主信号表（§5，自上而下取第一个命中的）——
       cand = 候选视角动作；hold = 持仓视角动作。措辞统一用「关注 / 回避 / 兑现窗口」。 */
    SIGNALS: [
      { id: 'seal', name: '一字封板', cand: '买不到，只跟踪封单与是否开板', hold: '持有；弱封则盯开板' },
      { id: 'fake', name: '诱多撤单', cand: '回避，开盘多为最高点', hold: '开盘冲高即兑现，不加仓' },
      { id: 'limitdown', name: '跌停开盘', cand: '回避', hold: '按预设止损预案' },
      { id: 'limitbid', name: '涨停竞价', cand: '观察是否开板回封，不追已封死', hold: '持有，盯封单' },
      { id: 'lock', name: '锁筹抢筹', cand: '开盘一点火就飞，买不到也要盯', hold: '持有待冲高' },
      { id: 'tailbid', name: '尾盘抢筹', cand: '重点盯，9:30–9:35 站稳 VWAP 再确认', hold: '持有' },
      { id: 'wash', name: '诱空洗盘', cand: '看开盘能否直线上拉', hold: '持有，别被吓出局' },
      { id: 'contra', name: '逆势抢筹', cand: '重点盯', hold: '持有' },
      { id: 'thinup', name: '缩量高开', cand: '放弃', hold: '高开无承接，冲高兑现' },
      { id: 'highsell', name: '高位出货', cand: '回避', hold: '以兑现为主' },
      { id: 'failstrong', name: '该强不强', cand: '回避', hold: '减仓 / 兑现' },
      { id: 'taildump', name: '尾盘砸盘', cand: '回避', hold: '减仓' },
      { id: 'toohigh', name: '高开过大', cand: '不追，等回踩', hold: '早盘冲高兑现' },
      { id: 'sellpress', name: '卖压压顶', cand: '回避', hold: '谨慎' },
      { id: 'sweet', name: '甜点高开', cand: '观察', hold: '持有' },
      { id: 'ignored', name: '无人关注', cand: '不参与', hold: '无变化' },
      { id: 'flat', name: '竞价平淡', cand: '—', hold: '—' }
    ],
    SWEET: { gMin: 2, gMax: 5, qbMin: 2, sMin: 55 },
    IGNORED: { gAbsMax: 1, qbMax: 1.5 },

    /* —— 副标签 —— */
    TAGS: {
      high: '高标', belowMa60: '60线下反抽', limitbid: '跌停抢筹', wash: '诱空洗盘',
      flipped: '曾翻脸', lone: '孤强', mainline: '主线', static: '静态'
    },

    /* —— 触发规则的中文名（tooltip ④ 段用，别把内部 flag 名直接给人看）—— */
    FLAG_NAMES: {
      X1: '锁筹', X1p: '诱多撤单', bait: '诱空撤压', hold20: '9:20稳住',
      X2a: '压价后抢筹', X2b: '持续抢筹', X2c: '尾段砸盘', X4: '诱空洗盘', X6: '跌停抢筹',
      conflict: '抢筹与砸盘并存', sellPress: '卖压压顶',
      counterStrong: '逆势强', counterWeak: '该强不强', contraIdx: '逆势抢筹(大盘)', lone: '孤强'
    },

    /* —— 开盘 9:30–9:40 验证（§7）—— */
    LIVE: {
      fromHms: 93000, freezeHms: 94000,
      vwapGuardPct: 25,                    // |vwap − px|/px > 25% → 均价证据记未知，不用现价冒充
      volSpikeK: 1.5, volSpikeWin: 5,      // 最近 1 分钟量 ≥ 此前 5 分钟均量 ×1.5
      L1: { sMin: 55, gMin: 1, vsOpen: -0.9, vsVwap: -0.35, mr: -8, askShare: 62, ddHi: -1.8, dS: -30, floor: 10 },
      L2: { sMax: 52, openLowK: 0.992, vsOpen: 0.45, vsVwap: 0.25, bidShare: 60, dS: 18, cap: 90 },
      L3: { sMin: 60, vsVwap: 0.1, vsOpen: -0.35, mr: -3, dS: 6 },
      L4: { gMin: 0.8, vsOpen: -0.3, pcK: 0.996, liveVr: 1.8, mr: -5 },
      L5: { needPts: 3, dS: -15 },
      label: {
        L1: '翻脸', L2: '弱转强', L3: '站稳', L4: '缩量洗盘', L5: '失守昨收', watch: '监测中'
      }
    },

    /* —— 持仓视角「冲高兑现窗口」（§6，仅提示）—— */
    HOLD_WIN: {
      fromHms: 93000, toHms: 100000,
      gainMin: 2, pullK: 0.35, pullMin: 0.8,
      stallGain: 1, stallVwap: 0.3
    },

    /* —— 降级（§10.1）—— */
    DEGRADE: {
      noBookConfK: 0.85,
      noHistConfK: 0.90
    },

    /* —— 战绩日志（§9）—— */
    LOG: {
      maxDays: 40, maxCodes: 60,
      minN: 10,                 // n < 10 只显示 n，不显示比例
      warnN: 20, warnHit: 0.50, warnHitWeak: 0.60,
      spikePct: 2
    }
  };

  /* 分段线性插值：nodes 升序 [[x,y],...]，超出区间取端点 */
  CFG.interp = function (nodes, x) {
    var n = nodes.length;
    if (x <= nodes[0][0]) return nodes[0][1];
    if (x >= nodes[n - 1][0]) return nodes[n - 1][1];
    for (var i = 1; i < n; i++) {
      if (x <= nodes[i][0]) {
        var x0 = nodes[i - 1][0], y0 = nodes[i - 1][1], x1 = nodes[i][0], y1 = nodes[i][1];
        return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
      }
    }
    return nodes[n - 1][1];
  };

  /* 板块 → 指数映射（§3.6） */
  CFG.indexOf = function (code) {
    var c = String(code || '');
    if (/^(600|601|603|605)/.test(c)) return 'sh';
    if (/^(000|001|002|003)/.test(c)) return 'sz';
    if (/^(300|301)/.test(c)) return 'cy';
    if (/^688/.test(c)) return 'kc';
    return 'sh';
  };

  /* 涨跌停幅度（沿用 main-force.js 的 calcLimit 口径） */
  CFG.limitRate = function (code, name) {
    var c = String(code || ''), nm = String(name || '');
    if (/^(688|30)/.test(c)) return 0.20;
    if (/^(8|4|92)/.test(c)) return 0.30;
    if (/ST/i.test(nm)) return 0.05;
    return 0.10;
  };
  CFG.isWideBoard = function (code) { return /^(688|30)/.test(String(code || '')); };
  CFG.isST = function (name) { return /ST/i.test(String(name || '')); };
  CFG.isBse = function (code) { return /^(8|4|92)/.test(String(code || '')); };

  R.AuctionCfg = CFG;
})(window.Radar);
