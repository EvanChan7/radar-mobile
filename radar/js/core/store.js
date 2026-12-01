/* ============================================================
   core/store.js · 全局状态 + 本地持久化
   ============================================================ */
(function (R) {
  'use strict';
  var C = R.Config;

  var state = R.state = {
    refreshIntervalSec: C.DEFAULT_REFRESH_SEC,
    countdown: C.DEFAULT_REFRESH_SEC,
    cdTimer: null,
    isRefreshing: false,

    selectedCode: '',     // 当前选中；空池时就是空字符串，右栏交给空态占位
    groups: [],           // [{ id, name }] —— 观察池分组，至少一个
    activeGroupId: '',    // 当前分组 id；列表只显示这一组的股票
    stocks: [],           // 全部股票（含所有分组），每项带 group 字段
    notes: {},            // 股票备注：{ code: '文字' }，按 code 存 —— 同一只票在多个分组里共用一条备注
    /* 持仓盈亏的账本（只有「持仓」分组会写）：
         realized     已实现盈亏（元）：卡片被删除 = 按现价卖出，累加到这里，**跨天不清**
         realizedBase 已卖出部分的成本合计（元）：做分母，删掉一只票不会让总比例跳一下
       每股的持股数 shares 与成本价 cost 挂在股票记录上，见 main.js 的 setShares / setCost。
       day 是上一版「每日 09:00 重置」留下的字段，现在只做兼容读入，不再参与计算。 */
    hold: { realized: 0, realizedBase: 0 },
    quotesMap: {},        // 观察池实时快照
    seriesCache: {},      // 组装好的分时 / 日线序列
    rawKlinesCache: {},   // 分钟资金流原始行（用于单调合并）
    rawDayFlowCache: {},  // 盘后日线资金流原始行
    rawDayFlowTs: {},
    priceCache: {},       // 分钟价格原始序列
    mktSeries: null,      // 大盘指数分时序列（供 SellModel / BuyModel 推算大盘环境）
    mktVolRatio: null,    // 沪深两市实时量能比（<0.88 缩量, >1.15 放量）
    mktVolInfo: null,     // 两市量能详情（当日累计量/5日均量/进度）
    auctionMap: {},       // 9:15-9:25 竞价体检结果与轨迹缓存

    hoverIndex: null,     // 四个联动图表共用的十字光标位置
    cfgVer: 0,            // 因子配置版本号，变更时驱动图表重绘
    factorCfg: {
      wMom: 30, wSpace: 25, wFlow: 25, wVol: 20,
      nwMom: .30, nwSpace: .25, nwFlow: .25, nwVol: .20,
      threshold: 72, cooldown: 15, vwapDevTarget: 0.012, rsiLen: 14
    }
  };

  /* —— 观察池（带分组） ——
     存储结构 { v:4, ts, groups:[{id,name}], activeGroupId, stocks:[{code,name,market,kind,group}], notes }；
     kind === 'etf' 表示场内基金（ETF / LOF），空字符串或缺失就是普通股票。
     v3 及更早存的是纯数组，读到数组就整批并进默认分组，不丢用户之前挑的股票。

     唯一键是 **group + code**，不是 code：同一只票可以同时待在 A 组和 B 组（用户按
     「主题」分组时经常需要），行情 / 缓存 / 请求去重仍然只按 code 走，多份记录共享
     同一份数据，所以复制出来的那一份不花额外流量。

     —— 为什么要有三层存档 ——
     以前只有一个键：任何一次「读失败 → resetWatchlist() → 下一次保存」都会把用户
     攒了很久的分组就地覆盖，而且旧值已经没了，找不回来。现在写之前先把旧值推到
     上一版（_bak）和最近 6 份历史（_hist）；读的时候主键坏了就从这些存档里捞最完整
     的一份并回写主键（自愈）。主键正常但明显比存档少时不动数据，只提示可以恢复。 */
  var gidSeq = 0;
  function newGroupId() {
    gidSeq += 1;
    return 'g' + Date.now().toString(36) + gidSeq.toString(36);
  }
  function makeGroup(name) { return { id: newGroupId(), name: name || C.DEFAULT_GROUP_NAME }; }

  function cleanName(name) {
    var s = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
    return s.slice(0, C.GROUP_NAME_MAX);
  }

  /* 备注：压成一行、去首尾空白、按「字符」截断。
     用码点长度而不是 length，否则一个 emoji 会吃掉两个字数配额（还可能被截成半个）。 */
  function noteLen(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) i += 1;
      n += 1;
    }
    return n;
  }
  function cutNote(s, max) {
    if (s.length <= max) return s;
    var out = '', n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      var w = (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) ? 2 : 1;
      if (n + 1 > max) break;
      out += s.substr(i, w);
      i += w - 1;
      n += 1;
    }
    return out;
  }
  /* 备注：多行文本。
     以前是「压成一行」的（/\s+/g → ' '），因为那会儿只有 50 字的单行小气泡；
     现在备注是右栏一整张卡片，**换行是内容的一部分**，压平会把交易计划挤成一段。
     所以只做三件事：统一换行符、去掉每行首尾空白与行内连续空格、连续空行最多留一行。
     字数限制仍然按字符（码点）算，见 cutNote。 */
  function cleanNote(text) {
    var s = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
    s = s.split('\n').map(function (line) {
      return line.replace(/[ \t]+/g, ' ').replace(/^\s+|\s+$/g, '');
    }).join('\n');
    s = s.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\n+$/, '');
    return s ? cutNote(s, C.NOTE_MAX) : '';
  }

  /* —— 存档层 ——
     主键之外再留一份「上一版」和一圈历史，全部是同一份 JSON 的副本。
     键名不跟着版本号跑（v4 之后只升内部 v 字段），避免又在升级时换键丢数据。 */
  var BAK_KEY = C.WATCHLIST_KEY + '_bak';
  var BEST_KEY = C.WATCHLIST_KEY + '_best';
  var HIST_KEY = C.WATCHLIST_KEY + '_hist';
  var RESCUE_KEY = C.WATCHLIST_KEY + '_rescue';
  var HIST_MAX = 6;             // 历史快照保留份数：够回滚到误操作之前，又不至于吃满配额
  var loaded = false;           // 读完盘之前禁止保存，否则初始化的空 state 会把存档写没
  var lastContents = null;      // 本页上次落盘的内容（不含时间戳），「有没有变」只认它
  var recoveredInfo = null;     // 启动时从存档恢复的说明，交给上层提示
  var lastWriteTs = 0;          // 本次会话最后一次真正写盘成功的时间（界面上给用户看）
  var writeFail = false;        // 上一次保存是否真的失败（配额满 / 存储被禁），界面要看得见

  /* 浏览器到底能不能写 localStorage：file:// 在部分浏览器（Safari 的默认设置、
     无痕窗口）里是直接抛 SecurityError 的。这时候页面照样能跑，但每次刷新都从头开始，
     用户看到的就是「我建的分组又没了」。启动时探一次，探不通就明说，别让人猜。 */
  var storageOk = (function () {
    try {
      var k = C.WATCHLIST_KEY + '_probe';
      localStorage.setItem(k, '1');
      localStorage.removeItem(k);
      return true;
    } catch (e) { return false; }
  })();

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }

  /* 存档对象的唯一构造入口：写盘、比内容、导出都用它，少一处手写就少一次不一致。
     empty 是「用户主动把当前分组删空」的显式标记：空数组本身既可能是这个意思，
     也可能是某次写坏的残骸，加一个字段才能区分（见 adopt 里的判断）。 */
  function poolObj(withTs) {
    var o = { v: 5 };
    if (withTs) o.ts = Date.now();
    o.empty = !state.stocks.length;
    o.groups = state.groups;
    o.activeGroupId = state.activeGroupId;
    o.stocks = state.stocks;
    o.notes = state.notes || {};
    /* 持仓账本跟着观察池一起存：它和股票是同一条命，分开放会出现「股票回来了、盈亏没了」 */
    o.hold = state.hold || null;
    return o;
  }

  /* 内容本体（不含时间戳）：用于「有没有变」的判断。
     带上 ts 的话每次比较都是「变了」，历史会被同一条数据刷满。 */
  function contentRaw() { return JSON.stringify(poolObj(false)); }
  /* 实际写盘的样子：多一个 ts，方便排查时知道这份是什么时候存的 */
  function snapshotRaw() { return JSON.stringify(poolObj(true)); }

  /* 把任意形态（对象 / v3 数组）的存档归一到可比较的内容串 */
  function normContent(raw) {
    var p = null;
    try { p = JSON.parse(raw); } catch (e) { return null; }
    if (!p) return null;
    if (Array.isArray(p)) return JSON.stringify(p);
    return JSON.stringify({
      v: p.v, empty: p.empty === true, groups: p.groups,
      activeGroupId: p.activeGroupId, stocks: p.stocks, notes: p.notes || {},
      hold: p.hold || null
    });
  }

  /* 一份原始字符串里到底有多少东西 —— 用来判断哪份存档「更完整」。
     读不动就当 0，绝不抛错。 */
  function weigh(raw) {
    var p = null;
    try { p = JSON.parse(raw); } catch (e) { return null; }
    if (!p) return null;
    var stocks = Array.isArray(p) ? p : (Array.isArray(p.stocks) ? p.stocks : null);
    if (!stocks) return null;
    var groups = Array.isArray(p.groups) ? p.groups.length : 0;
    return { stocks: stocks.length, groups: groups, notes: (p.notes && Object.keys(p.notes).length) || 0 };
  }

  function readHist() {
    var arr = null;
    try { arr = JSON.parse(lsGet(HIST_KEY) || '[]'); } catch (e) { arr = null; }
    return Array.isArray(arr) ? arr : [];
  }

  function pushHist(raw) {
    if (!raw) return;
    var arr = readHist();
    var n = normContent(raw);
    if (n && arr.length && arr[0] && arr[0].raw && normContent(arr[0].raw) === n) return;  // 同一条不重复占位
    arr.unshift({ ts: Date.now(), raw: raw });
    if (arr.length > HIST_MAX) arr.length = HIST_MAX;
    lsSet(HIST_KEY, JSON.stringify(arr));
  }

  /* —— 系统固定分组（持仓 / 自选）——
     由 Config.FIXED_GROUPS 定义，始终存在、不可删除（可以改名）。
     老数据里已经有同名分组的（用户自己建的「持仓」），在这里就地收编：换成固定 id、
     挂上 fixed 标记，组内股票通过 remap 改指向 —— 一只都不会丢，也不会多出一个空组。
     顺序固定为「固定分组在前、用户自建分组在后」，和下拉里的排列一致。 */
  function normalizeGroups(raw) {
    var defs = C.FIXED_GROUPS || [];
    var byId = {}, byName = {};
    raw.forEach(function (g) {
      if (byId[g.id]) return;
      byId[g.id] = g;
      if (!byName[g.name]) byName[g.name] = g;
    });

    var out = [], used = {}, remap = {};
    defs.forEach(function (def) {
      var g = byId[def.id] || byName[def.name] || null;
      if (g) {
        used[g.id] = 1;
        if (g.id !== def.id) remap[g.id] = def.id;
      }
      out.push({
        id: def.id,
        name: (g && cleanName(g.name)) || def.name,
        fixed: true,
        hold: !!def.hold,
        /* paper = 「模拟」组：组内股票由模拟盘账本派生，不吃观察池里的卡片。
           标记必须跟着分组一起存进 state，界面据此决定能不能加票 / 删票。 */
        paper: !!def.paper
      });
    });
    raw.forEach(function (g) {
      if (used[g.id]) return;
      if (g.id === 'sys_paper') return;
      /* 用户自建分组不许占用固定分组的 id（理论上撞不上，撞上就以固定分组为准） */
      if (defs.some(function (d) { return d.id === g.id; })) return;
      out.push({ id: g.id, name: g.name });
    });
    return { groups: out, remap: remap };
  }

  /* 把一份存量数据装进 state；数据不可用时返回 false 交给 resetWatchlist。
     **校验通过才写 state**：先解析成局部变量，最后一步才赋值。否则一份空壳存档
     （比如 {"groups":[],"stocks":[]}）会先把手里的数据清掉再告诉你「没能用」——
     导入脏文件时就是这个后果，用户会看到观察池瞬间被清空。 */
  function adopt(parsed) {
    var raw = [];
    (Array.isArray(parsed.groups) ? parsed.groups : []).forEach(function (g) {
      if (!g || !g.id) return;
      raw.push({ id: String(g.id), name: cleanName(g.name) || C.DEFAULT_GROUP_NAME });
    });
    if (!raw.length) raw = [makeGroup()];

    var norm = normalizeGroups(raw);
    var groups = norm.groups, remap = norm.remap;

    var ids = {};
    groups.forEach(function (g) { ids[g.id] = 1; });
    /* 分组悬空的股票落到「自选」（第一个非持仓的固定分组）——
       不能落到持仓：持仓意味着有仓位，凭空塞进去会被算进总盈亏。 */
    var fallbackGid = (groups.filter(function (g) { return !g.hold; })[0] || groups[0]).id;

    var stocks = [];
    var seen = {};
    (Array.isArray(parsed.stocks) ? parsed.stocks : []).forEach(function (s) {
      if (!s || !s.code) return;
      var gg = remap[s.group] || s.group;
      var gid = ids[gg] ? gg : fallbackGid;
      var key = gid + '|' + s.code;
      if (seen[key]) return;                                // 同组内同一只票只留一份
      seen[key] = 1;
      stocks.push({
        code: String(s.code), name: s.name || String(s.code), market: s.market | 0,
        /* kind==='etf' 表示场内基金（ETF/LOF）。老数据没有这个字段时按代码段推断，
           否则升级之后老的 ETF 会被当成股票，去拉一堆它没有的资金流。 */
        kind: (s.kind === 'etf' || (!s.kind && R.isFundCode(s.code))) ? 'etf' : '',
        group: gid,
        /* 持股数与成本价：只有「持仓」分组会用到，其它分组带着也无害。
           持股数强制对齐到 100 股整数倍 —— A 股最小交易单位，脏数据在这里就被挡掉；
           成本价留 3 位小数（ETF 报价 4.193 这种）。成本 0 = 没填，这只票不计入盈亏。 */
        shares: Math.max(0, Math.round((+s.shares || 0) / C.HOLD_STEP) * C.HOLD_STEP),
        cost: +s.cost > 0 ? Math.min(C.HOLD_MAX_PRICE, Math.round(+s.cost * 1000) / 1000) : 0
      });
    });

    /* 空数组要么是「用户把最后一只也删了」，要么是某次写坏的残骸；只看长度分不出来。
       所以只有明确写了 empty:true 的存档才接受空池 —— 没有这个标记就仍然当作空壳，
       一个字段都不动，交给 resetWatchlist / 存档自愈。 */
    if (!stocks.length && parsed.empty !== true) return false;

    /* 备注按 code 存，老数据里没有这个字段就留空 */
    var notes = {};
    if (parsed.notes && typeof parsed.notes === 'object') {
      for (var k in parsed.notes) {
        if (!Object.prototype.hasOwnProperty.call(parsed.notes, k)) continue;
        var v = cleanNote(parsed.notes[k]);
        if (v) notes[String(k)] = v;
      }
    }

    /* 当前分组：老 id 可能被收编成固定 id，先过一遍 remap 再判断是否还存在 */
    var actRaw = remap[parsed.activeGroupId] || parsed.activeGroupId;
    var activeId = ids[actRaw] ? actRaw : groups[0].id;
    var want = stocks.filter(function (s) { return s.group === activeId; })[0];

    /* 持仓账本：老存档没有这个字段，缺省成空账。
       老存档里的 hold.day 是上一版「每日 09:00 重置」用的，现在盈亏一直累计，
       这个字段已经没有意义，读的时候直接丢掉（省得以后有人以为它还在起作用）。 */
    var hd = (parsed.hold && typeof parsed.hold === 'object') ? parsed.hold : null;
    state.hold = {
      realized: hd && isFinite(+hd.realized) ? +hd.realized : 0,
      realizedBase: hd && isFinite(+hd.realizedBase) ? +hd.realizedBase : 0
    };

    state.groups = groups;
    state.activeGroupId = activeId;
    state.stocks = stocks;
    state.notes = notes;
    /* 移动端一级为股票卡片列表，默认全部收起，点击卡片再展开分时图 */
    state.selectedCode = '';
    return true;
  }

  /* 试装一份存档：装得进去就返回它的体量，装不进去返回 null */
  function tryAdopt(raw) {
    if (!raw) return null;
    var parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) { return null; }
    if (!parsed) return null;
    var ok = Array.isArray(parsed)
      ? adopt({ groups: [], stocks: parsed })             // v3 旧数组
      : adopt(parsed);
    return ok ? { stocks: state.stocks.length, groups: state.groups.length } : null;
  }

  /* 「最完整的一份」永远单独存一份：历史只有 6 格，用户连续改十次就被挤空了，
     而这一份只在出现更多股票时才更新，所以不会因为后续操作而消失。
     2026-11 补一条：**同样多股票、同样多分组时按时间取新**。
     原来只比只数，于是主键一旦写坏，从这里捞回来的是「第一次存的那份」
     （只数一样就永不覆盖），用户刚敲的持股数、成本全丢 —— 这正是用户
     「刷新就丢数据」的体感来源之一。只数少的一律不覆盖，池子永远不会越救越小。 */
  function rawTs(raw) {
    try { return +JSON.parse(raw).ts || 0; } catch (e) { return 0; }
  }
  function keepBest(raw) {
    var w = weigh(raw);
    if (!w) return;
    var cur = lsGet(BEST_KEY);
    var cw = cur ? weigh(cur) : null;
    if (!cw || w.stocks > cw.stocks ||
        (w.stocks === cw.stocks && (w.groups > cw.groups ||
          (w.groups === cw.groups && rawTs(raw) >= rawTs(cur))))) {
      lsSet(BEST_KEY, raw);
    }
  }

  /* 所有能拿来救场的数据源，按可信度排序：上一版 → 历史（新到旧）→ 最完整的一份 →
     上次没读出来的原文 → 任何形似观察池的老键（历史上键名换过几回，这是保险丝）。 */
  function fallbackCands() {
    var list = [];
    var bak = lsGet(BAK_KEY);
    if (bak) list.push({ from: '上一版', raw: bak });
    readHist().forEach(function (h) {
      if (h && h.raw) list.push({ from: '历史存档', raw: h.raw, ts: h.ts });
    });
    var best = lsGet(BEST_KEY);
    if (best) list.push({ from: '最完整存档', raw: best });
    var rescue = lsGet(RESCUE_KEY);
    if (rescue) list.push({ from: '上次没读出来的数据', raw: rescue });
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k === C.WATCHLIST_KEY || k === BAK_KEY || k === HIST_KEY ||
            k === BEST_KEY || k === RESCUE_KEY) continue;
        if (!/watchlist/i.test(k)) continue;
        var raw = lsGet(k);
        if (raw) list.push({ from: '旧版存档', raw: raw });
      }
    } catch (e) {}
    return list;
  }

  /* 所有存档里股票最多的一份（并列时比分组数，再并列取最新的）。
     恢复时用它，用户点「恢复」就是想找回数据 —— 所以「一样多」的时候要拿新的那份，
     否则永远是「上一版」赢，最后一次录入白改。
     时间戳相同（同一毫秒内连续两次写盘）时按候选顺序取后者：fallbackCands 是
     「上一版 → 历史 → 最完整」的由旧到新顺序，后者更可信。 */
  function richestCand() {
    var best = null;
    fallbackCands().forEach(function (c) {
      var w = weigh(c.raw);
      if (!w) return;
      var ts = c.ts || rawTs(c.raw);
      var better = !best || w.stocks > best.w.stocks ||
        (w.stocks === best.w.stocks && (w.groups > best.w.groups ||
          (w.groups === best.w.groups && ts >= best.ts)));
      if (better) best = { from: c.from, raw: c.raw, w: w, ts: ts };
    });
    return best;
  }

  /* 主键读得出来、但内容正好等于「出厂默认」：两个系统分组（持仓 / 自选）+ 出厂那批票。
     用户不会把自己的观察池整理成恰好等于出厂值，所以这个形状几乎只有一种来路 ——
     上一次启动被 resetWatchlist() 覆盖过。
     出厂股票列表现在是空的，于是「2 个组 + 0 只票」也长得像出厂值；这种情况必须靠
     empty 标记区分：带 empty:true 的是用户自己把票删光了（合法状态，不许自作主张恢复），
     没有这个标记的才当作被重置过。 */
  function looksLikeReset(parsed) {
    if (parsed && parsed.empty === true) return false;
    var defs = C.FIXED_GROUPS || [];
    if (!defs.length || state.groups.length !== defs.length) return false;
    for (var i = 0; i < defs.length; i++) {
      if (state.groups[i].id !== defs[i].id) return false;
      if (state.groups[i].name !== defs[i].name) return false;
    }
    if (state.stocks.length !== C.DEFAULT_STOCKS.length) return false;
    var a = state.stocks.map(function (s) { return s.code; }).sort().join(',');
    var b = C.DEFAULT_STOCKS.map(function (s) { return s.code; }).sort().join(',');
    return a === b;
  }

  /* 从存档里取回最完整的一份。返回说明对象，取不回返回 null。 */
  function autoRestore() {
    var best = richestCand();
    if (!best || best.w.stocks <= state.stocks.length) return null;
    var res = tryAdopt(best.raw);
    if (!res) return null;
    loaded = true;
    lsSet(C.WATCHLIST_KEY, best.raw);
    lastContents = contentRaw();
    try { lastWriteTs = JSON.parse(best.raw).ts || 0; } catch (e) {}
    return { from: best.from, stocks: res.stocks, groups: res.groups };
  }

  function loadWatchlist() {
    /* 1) 主键能读就用主键 —— 用户当前的数据永远优先 */
    var primary = lsGet(C.WATCHLIST_KEY);
    if (primary) {
      if (tryAdopt(primary)) {
        loaded = true;
        lastContents = contentRaw();
        /* 本次会话还没写过盘，界面上要显示「上次保存」就取存档自带的 ts */
        try { lastWriteTs = JSON.parse(primary).ts || 0; } catch (e) {}
        /* 主键是「被重置过的出厂值」时不用问人，直接从存档换回来。
           用户关心的是股票还在，不是「要不要恢复」。 */
        var primObj = null;
        try { primObj = JSON.parse(primary); } catch (e) {}
        if (looksLikeReset(primObj)) recoveredInfo = autoRestore();
        return;
      }
      /* 读不出来不等于数据没了：原文原封不动留一份，下次换成正常代码还能捡回来。
             saveWatchlist 从不写这个键，所以它不会被后续操作覆盖。 */
      lsSet(RESCUE_KEY, primary);
    }

    /* 2) 主键缺失或坏了：在存档里挑股票最多的一份 */
    var best = richestCand();
    if (best) {
      var res = tryAdopt(best.raw);
      if (res) {
        loaded = true;
        lastContents = contentRaw();
        lsSet(C.WATCHLIST_KEY, best.raw);       // 自愈：把主键补回去，下次就不用再捞
        recoveredInfo = { from: best.from, stocks: res.stocks, groups: res.groups };
        return;
      }
    }

    /* 3) 一份都没有：这是真的第一次打开（或有数据但全被浏览器清了） */
    resetWatchlist();
    loaded = true;
    lastContents = contentRaw();
  }

  /* 出厂状态：两个系统固定分组（持仓 / 自选）+ 出厂股票（当前是空）+ 空账本。
     注意这里不再造用户分组 —— 用户点「新建分组」才会出第三个组。 */
  function resetWatchlist() {
    var defs = C.FIXED_GROUPS || [];
    state.groups = defs.length
      ? defs.map(function (def) {
          return { id: def.id, name: def.name, fixed: true, hold: !!def.hold, paper: !!def.paper };
        })
      : [makeGroup()];
    state.activeGroupId = state.groups[0].id;
    state.stocks = JSON.parse(JSON.stringify(C.DEFAULT_STOCKS)).map(function (s) {
      s.group = state.activeGroupId;
      return s;
    });
    state.notes = {};
    state.hold = { realized: 0, realizedBase: 0 };
    /* 出厂观察池是空数组（2026-11 用户要求默认不带股票），所以这里不能直接取 [0].code */
    state.selectedCode = state.stocks.length ? state.stocks[0].code : '';
  }

  /* 配额满了先腾地方再重试。
     观察池本身只有几百字节，真正占地方的是行情快照（em_radar_real_snap_*，
     一天的分时原始数据几 MB 都可能）。清掉它只是下次要重新拉一次行情，
     比丢掉用户的分组划算得多。 */
  function freeSpace() {
    try { localStorage.removeItem(C.STORAGE_SNAP_KEY); } catch (e) {}
    try { localStorage.removeItem(DARK_SAMPLES_KEY); } catch (e) {}
    (C.STORAGE_SNAP_LEGACY || []).forEach(function (k) {
      try { localStorage.removeItem(k); } catch (e) {}
    });
    var arr = readHist();
    if (arr.length > 2) { arr.length = 2; lsSet(HIST_KEY, JSON.stringify(arr)); }
  }

  /* 保存：内容没变就不写；变了先把旧值推进存档，再覆盖主键。
     硬闸 —— 没读完盘不写、分组没了不写 —— 保证任何初始化 / 异常状态都
     不可能把用户的存档冲掉。
     「股票为空」不再是闸门：把最后一只删掉是用户的合法操作（2026-11 用户明确提出），
     空池会带 empty:true 落盘。真正防误写的还是 loaded 那道闸：
     loadWatchlist 成功之前 loaded 恒为 false，初始化的空 state 永远写不出去。
     写失败不再「静默」：腾一次空间重试，还不行就把 writeFail 立起来让界面报警。 */
  function saveWatchlist() {
    if (!loaded) return false;
    if (!Array.isArray(state.stocks)) return false;
    if (!state.groups || !state.groups.length) return false;
    var content = contentRaw();
    if (content === lastContents) return false;              // 内容没变，不写也不占历史
    var prev = lsGet(C.WATCHLIST_KEY);
    if (prev) {
      pushHist(prev);                                        // 旧值进历史（内含去重）
      lsSet(BAK_KEY, prev);                                  // 上一版始终是最靠前的那份存档
      keepBest(prev);
    }
    var next = snapshotRaw();
    keepBest(next);                                          // 存档里永远留一份最完整的
    var ok = lsSet(C.WATCHLIST_KEY, next);
    if (!ok) {
      freeSpace();                                           // 配额满：清快照 + 砍历史再试
      ok = lsSet(C.WATCHLIST_KEY, next);
    }
    /* 硬盘存档和 localStorage 是两条腿：浏览器里没写成功，文件那份照样要写。 */
    remotePost(next);
    if (!ok) { writeFail = true; return false; }             // 写不进去就别把 lastContents 改成假的
    writeFail = false;
    lastContents = content;
    lastWriteTs = Date.now();
    return true;
  }

  /* —— 行情缓存：脏标记 + 空闲时写入，避免 localStorage 同步写入造成卡顿 —— */
  var dirty = false, timer = null;
  function touch() {
    dirty = true;
    if (timer) return;
    timer = setTimeout(function () {
      timer = null;
      (window.requestIdleCallback || function (f) { f(); })(function () { flush(false); }, { timeout: 4000 });
    }, C.PERSIST_INTERVAL_MS);
  }
  function flush(force) {
    if (!dirty && !force) return;
    dirty = false;
    saveDarkSamples();
    try {
      var keep = {};
      state.stocks.forEach(function (x) { keep[x.code] = 1; });
      var pick = function (o) { var r = {}; for (var k in o) if (keep[k]) r[k] = o[k]; return r; };
      var payload = {
        ts: Date.now(),
        quotesMap: pick(state.quotesMap),
        rawKlinesCache: pick(state.rawKlinesCache),
        rawDayFlowCache: pick(state.rawDayFlowCache),
        rawDayFlowTs: pick(state.rawDayFlowTs),
        priceCache: pick(state.priceCache)
      };
      var text = JSON.stringify(payload);
      /* 这份缓存只是「下次打开秒出图」的加速器，丢了完全不影响正确性。
         超过 1.2MB 先按「当前选中 + 当前活跃分组」保留分时与日线，避免直接全部清空。 */
      if (text.length > 1200 * 1024) {
        var hot = {};
        if (state.selectedCode) hot[state.selectedCode] = 1;
        state.stocks.forEach(function (x) { if (x.group === state.activeGroupId) hot[x.code] = 1; });
        var pickHot = function (o) { var r = {}; for (var k in o) if (hot[k]) r[k] = o[k]; return r; };
        payload = {
          ts: payload.ts, quotesMap: payload.quotesMap,
          rawKlinesCache: pickHot(payload.rawKlinesCache),
          rawDayFlowCache: pickHot(payload.rawDayFlowCache),
          rawDayFlowTs: pickHot(payload.rawDayFlowTs),
          priceCache: pickHot(payload.priceCache)
        };
        text = JSON.stringify(payload);
        if (text.length > 1200 * 1024) {
          text = JSON.stringify({ ts: payload.ts, quotesMap: payload.quotesMap });
        }
      }
      localStorage.setItem(C.STORAGE_SNAP_KEY, text);
    } catch (e) {
      /* 写不进去就把这份缓存清掉，别让它一直占着配额拖累观察池的保存 */
      try { localStorage.removeItem(C.STORAGE_SNAP_KEY); } catch (e2) {}
    }
  }
  var CACHE_DAY_KEY = 'em_radar_cache_day_v1';
  /* 暗盘真值采样点单独存：每 60s 一个点，刷新页面不该把当天已经采到的中间点丢掉。
     只存 samples + date，绝不存 an/m7/m8 —— 卡片读数必须等新一次东财真值回来才认。 */
  var DARK_SAMPLES_KEY = 'em_radar_dark_samples_v1';
  function normYmd(s) {
    s = String(s || '');
    return /^\d{8}$/.test(s) ? (s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8)) : s;
  }
  /* 「当前会话日」以 09:00 为界（session.js 的 sessionNow）：交易日 09:00 前算上一交易日，
     周末/节假日算最近交易日。清缓存、存/取采样点都按它，而不是自然日 ——
     否则盘前（零点~09:00）打开会看不到昨天的采样点，周末 09:00 也会把周五的数据清掉。 */
  function sessionDayYmd() {
    if (R.Session && R.Session.sessionNow) return normYmd(R.Session.sessionNow());
    if (R.Time && R.Time.todayYmd) return normYmd(R.Time.todayYmd());
    return '';
  }
  function saveDarkSamples() {
    try {
      var today = sessionDayYmd();
      var items = {}, any = false;
      Object.keys(state.darkTruth || {}).forEach(function (code) {
        var t = state.darkTruth[code];
        if (!t || !Array.isArray(t.samples) || !t.samples.length) return;
        var d = normYmd(t.date);
        /* 只存「当前会话日」的采样点：09:00 前会话日还是上一交易日，昨天的点照样保存；
           09:00 一到会话日翻到今天，旧点不再写盘（磁盘旧档也已被 clearStaleIfNeeded 清掉）。 */
        if (today && d && d !== today) return;
        items[code] = { date: t.date, samples: t.samples.slice(-241) };
        any = true;
      });
      if (any) lsSet(DARK_SAMPLES_KEY, JSON.stringify({ ts: Date.now(), day: today, items: items }));
      else localStorage.removeItem(DARK_SAMPLES_KEY);
    } catch (e) {}
  }
  function loadDarkSamples() {
    try {
      state.darkTruth = state.darkTruth || {};
      var p = JSON.parse(lsGet(DARK_SAMPLES_KEY) || 'null');
      if (!p || !p.items) return;
      var today = sessionDayYmd();
      Object.keys(p.items).forEach(function (code) {
        var it = p.items[code];
        if (!it || !Array.isArray(it.samples) || !it.samples.length) return;
        var d = normYmd(it.date);
        /* 与「当前会话日」对齐：09:00 前会话日仍是上一交易日，昨天的采样点必须恢复，
           这样盘前打开还能看到昨天的真实曲线；09:00 后会话日翻页，旧点不再恢复。 */
        if (!d || (today && d !== today)) return;
        /* 故意不带 an/m7/m8：这些是「当日累计」真值，隔一次打开就没有资格直接上卡片。 */
        state.darkTruth[code] = { date: it.date, samples: it.samples.slice(-241) };
      });
    } catch (e) {}
  }

  /* 每天 09:00 起自动清除昨日分时与行情缓存（保留自选分组与股票列表） */
  function clearStaleIfNeeded() {
    if (!R.Time || !R.Session) return false;
    var bj = R.Time.beijingNow();
    /* 09:00 是硬边界：这一刻之前绝不清，昨天的数据必须原样留到 9:00 */
    if (bj.getHours() < 9) return false;
    /* 用会话日而不是自然日比较：周末/节假日会话日仍是上一交易日，不会误清；
       到下一个交易日的 09:00 会话日翻页，才清空、等当天数据写入。 */
    var today = sessionDayYmd();
    var prev = lsGet(CACHE_DAY_KEY);
    if (prev === today) return false;
    try {
      localStorage.removeItem(C.STORAGE_SNAP_KEY);
      localStorage.removeItem(DARK_SAMPLES_KEY);
      localStorage.removeItem('em_radar_mkt_vol5_v1');
    } catch (e) {}
    state.quotesMap = {};
    state.seriesCache = {};
    state.rawKlinesCache = {};
    state.rawDayFlowCache = {};
    state.rawDayFlowTs = {};
    state.priceCache = {};
    state.mktSeries = null;
    state.mktVolRatio = null;
    state.mktVolInfo = null;
    state.darkTruth = {};
    lsSet(CACHE_DAY_KEY, today);
    return !!prev;
  }

  /* 存档里的「当日累计」字段一律丢弃：主力净流入 / 五档净额 / 净占比 / 涨跌额 / 成交量，
     跨会话（甚至跨一次重启）就不再是同一个基准。旧版本把它们原样恢复，于是打开页面第一眼
     看到的是上一次收盘时的几个亿，等真实快照回来再掉回真值 —— 用户看到的「主力资金跳变」
     有一半来自这里。价格 / 名称保留，秒出图不受影响；昨收对齐到价格，盘前涨跌显示 0.00%。 */
  var FLOW_KEYS = ['mainWan', 'darkWan', 'darkDeltaWan', 'superWan', 'bigWan', 'medWan', 'smallWan',
    'mainRatio', 'superRatio', 'bigRatio', 'medRatio', 'smallRatio', '_flowAmt'];
  function stripFlow(qm) {
    Object.keys(qm).forEach(function (code) {
      var q = qm[code];
      if (!q || typeof q !== 'object') return;
      for (var i = 0; i < FLOW_KEYS.length; i++) q[FLOW_KEYS[i]] = undefined;
      q.changePct = 0;
      q.changeAmt = 0;
      q.volume = 0;
      q.amount = 0;
      q.turnover = 0;
      q.volRatio = 0;
      if (q.price > 0) q.preClose = q.price;
      q.staleDay = true;
    });
    return qm;
  }

  function loadSnapshot() {
    clearStaleIfNeeded();
    loadDarkSamples();
    try {
      var keys = [C.STORAGE_SNAP_KEY].concat(C.STORAGE_SNAP_LEGACY), raw = null;
      for (var i = 0; i < keys.length && !raw; i++) raw = localStorage.getItem(keys[i]);
      var p = JSON.parse(raw || 'null');
      if (!p) return;
      ['quotesMap', 'rawKlinesCache', 'rawDayFlowCache', 'rawDayFlowTs', 'priceCache'].forEach(function (k) {
        if (p[k] && typeof p[k] === 'object') state[k] = p[k];
      });
    } catch (e) {}
    if (state.quotesMap) stripFlow(state.quotesMap);
  }

  /* —— 存档体检 + 手动备份 ——
     用户问过「你是不是没给我保存数据」，光在代码里做防御不够，得让他看得见：
     info() 给出当前池子规模、本次会话最后一次写盘时间、还有几份存档可回滚。
     exportJSON / importJSON 是最后一道保险：把池子存成一个文件，换浏览器、清缓存、
     换电脑都能搬回去 —— localStorage 被清掉时，任何同源内的备份都救不回来。 */
  function info() {
    var hist = readHist();
    var archives = hist.length;
    if (lsGet(BAK_KEY)) archives += 1;
    if (lsGet(BEST_KEY)) archives += 1;
    return {
      key: C.WATCHLIST_KEY,
      ok: storageOk,
      stocks: state.stocks ? state.stocks.length : 0,
      groups: state.groups ? state.groups.length : 0,
      notes: state.notes ? Object.keys(state.notes).length : 0,
      lastWrite: lastWriteTs,
      archives: archives,
      /* 界面要区分「存进浏览器」和「存进硬盘文件」：后者才是刷新、清缓存、
         换浏览器都不怕的那一份 */
      mode: storageMode(),
      remote: remote.on,
      remoteFail: remote.fail,
      remoteSavedAt: remote.savedAt,
      writeFail: writeFail
    };
  }

  function exportJSON() {
    return JSON.stringify(poolObj(true), null, 2);
  }

  /* 导入：先按 adopt 的规则校验（脏文件 / 空壳一律拒绝），通过才落盘。
     返回 { stocks, groups } 或 null（null = 这份文件不能当观察池用）。 */
  function importJSON(raw) {
    var parsed = null;
    try { parsed = JSON.parse(String(raw || '')); } catch (e) { return null; }
    if (!parsed) return null;
    var before = { stocks: state.stocks.length, groups: state.groups.length };
    var ok = Array.isArray(parsed) ? adopt({ groups: [], stocks: parsed }) : adopt(parsed);
    if (!ok) return null;
    lastContents = null;                 // 强制落盘：内容和当前不同才写，这里清掉确保写一次
    saveWatchlist();
    return { stocks: state.stocks.length, groups: state.groups.length, before: before };
  }

  /* —— 多个标签页同时开着同一个页面 ——
     这是「组莫名其妙不见了」最隐蔽的一种来路：A 页在 12:00 加载，B 页在 12:05 加了两个组，
     A 页里还端着 12:00 的旧 state。之后 A 页任何一次改动（哪怕只是改个备注）都会走
     saveWatchlist()，把 B 页的成果整份盖掉 —— 而且 A 页看起来毫无异常，用户只会觉得
     「刚才明明建过」。
     办法：别的标签页写了主键就立刻同步过来。storage 事件只在**其它**标签页触发，
     所以不会自己触发自己，也不会有回声。 */
  var externalCb = null;
  function bindCrossTab() {
    if (typeof window === 'undefined' || !window.addEventListener) return;
    window.addEventListener('storage', function (e) {
      if (!e || e.key !== C.WATCHLIST_KEY || !e.newValue || !loaded) return;
      if (!tryAdopt(e.newValue)) return;                   // 别人写坏的值不跟着一起坏
      lastContents = contentRaw();
      try { lastWriteTs = JSON.parse(e.newValue).ts || Date.now(); } catch (err) {}
      if (externalCb) { try { externalCb(); } catch (err) {} }
    });
  }
  bindCrossTab();

  /* —— 硬盘存档（配合 radar_server.py）——
     localStorage 再怎么做防御，都有三件事绕不开：按「源」隔离（file:// 和
     http://127.0.0.1:端口 是两套仓库）、会被浏览器整份清掉、写满时静默失败。
     所以页面由本地服务提供时，同一份存档再写一遍到硬盘文件（radar/data/watchlist.json），
     浏览器怎么清都丢不了。file:// 直接打开时协议对不上，这段自动不生效，
     行为与以前完全一致。 */
  var remote = { on: false, pending: null, timer: null, fail: 0, savedAt: 0 };

  function remoteUsable() {
    return false;
  }

  function remotePost(raw) {
    if (!remoteUsable()) return;
    remote.pending = raw;
    if (remote.timer) return;
    remote.timer = setTimeout(function () {
      remote.timer = null;
      var body = remote.pending;
      remote.pending = null;
      if (!body) return;
      fetch('/api/state', {
        method: 'POST', cache: 'no-store', keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: body
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.ok) {
          remote.on = true;
          remote.fail = 0;
          remote.savedAt = j.savedAt || Date.now();
        } else { remote.fail += 1; }
      })['catch'](function () { remote.fail += 1; });
    }, 350);
  }

  /* 启动时对一次账：硬盘那份比本地新或更完整就采纳，否则把本地推上去。
     返回 true 表示 state 被换过，上层要重画。 */
  function pullRemote(cb) {
    if (!remoteUsable()) { if (cb) cb(false); return; }
    fetch('/api/state', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || j.ok !== true) { if (cb) cb(false); return; }
        remote.on = true;
        var d = j.data;
        if (!d) {                                   // 硬盘上还没有：把现在这份推上去
          remotePost(snapshotRaw());
          if (cb) cb(false);
          return;
        }
        var remoteTs = Number(d.ts) || 0;
        var localTs = Number(lastWriteTs) || 0;
        var rw = weigh(JSON.stringify(d));
        var takeIt = remoteTs > localTs ||
          (!!rw && (rw.stocks > state.stocks.length ||
            (rw.stocks === state.stocks.length && rw.groups > state.groups.length)));
        var res = takeIt ? tryAdopt(JSON.stringify(d)) : null;
        if (!res) { remotePost(snapshotRaw()); if (cb) cb(false); return; }
        loaded = true;
        lastContents = contentRaw();
        lastWriteTs = remoteTs || Date.now();
        remote.savedAt = remoteTs;
        lsSet(C.WATCHLIST_KEY, JSON.stringify(d));  // 本地也补齐，下次打开不必等网络
        recoveredInfo = { from: '硬盘存档', stocks: res.stocks, groups: res.groups };
        if (cb) cb(true);
      })['catch'](function () { if (cb) cb(false); });
  }

  /* 界面用：这个页面的存档到底落在哪儿 */
  function storageMode() {
    if (remote.on && remote.fail === 0) return 'file';
    if (remote.on && remote.fail > 0) return 'file-fail';
    return storageOk ? 'local' : 'none';
  }

  R.Store = {
    loadWatchlist: loadWatchlist, resetWatchlist: resetWatchlist, saveWatchlist: saveWatchlist,
    loadSnapshot: loadSnapshot, clearStaleIfNeeded: clearStaleIfNeeded, touch: touch, flush: flush,
    makeGroup: makeGroup, cleanName: cleanName, cleanNote: cleanNote, noteLen: noteLen,
    recovered: function () { return recoveredInfo; },
    info: info, exportJSON: exportJSON, importJSON: importJSON,
    pullRemote: pullRemote, remotePost: remotePost, storageMode: storageMode,
    /* 别的标签页改了观察池时回调：上层拿它重画界面（store 不认识任何 UI） */
    onExternalChange: function (fn) { externalCb = fn; }
  };
})(window.Radar);
