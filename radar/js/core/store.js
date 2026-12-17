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
    /* 建仓价 / 止损价（2026-12-17）：{ code: { e: number, s: number } }，按 code 存，
       同一只票在多个分组共用一条。0 表示未设置。随 watchlist 存档链落盘（含 _bak/_hist/_best），
       演示模式跟随 WATCHLIST_KEY 的 demo_ 前缀。这里只存价格标注，不带股数 / 盈亏账本 —— 移动端仍是只看盘。 */
    costs: {},
    quotesMap: {},        // 观察池实时快照
    seriesCache: {},      // 组装好的分时 / 日线序列
    rawKlinesCache: {},   // 分钟资金流原始行（用于单调合并）
    rawDayFlowCache: {},  // 盘后日线资金流原始行
    rawDayFlowTs: {},
    priceCache: {},       // 分钟价格原始序列
    waveCache: {},        // 波段信号灯日线（按 code 缓存，5 分钟 TTL，见 charts/wave-chart.js）
    mktSeries: null,      // 大盘指数分时序列（供 SellModel / BuyModel 推算大盘环境）
    mktVolRatio: null,    // 沪深两市实时量能比（<0.88 缩量, >1.15 放量）
    mktVolInfo: null,     // 两市量能详情（当日累计量/5日均量/进度）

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

  /* 建仓 / 止损价清洗：只认 0 < v < 1e6 的正数，保留 3 位小数（ETF 价用得到 3 位）。
     0 / 负数 / NaN / 非数字一律归零（未设置）；未设置的条目整条丢掉，存档不臃肿。
     按 code 存，不依赖分组 —— 一只票挪到别的组，成本价跟着走。 */
  function cleanCostVal(v) {
    var n = Number(v);
    if (!(n > 0) || !isFinite(n) || n >= 1e6) return 0;
    return Math.round(n * 1000) / 1000;
  }
  function cleanCosts(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (var code in raw) {
      if (!Object.prototype.hasOwnProperty.call(raw, code) || !/^\d{6}$/.test(code)) continue;
      var it = raw[code];
      if (!it || typeof it !== 'object') continue;
      var e = cleanCostVal(it.e), s = cleanCostVal(it.s);
      if (!e && !s) continue;
      out[code] = { e: e, s: s };
    }
    return out;
  }

  /* —— 存档层 ——
     主键之外再留一份「上一版」和一圈历史，全部是同一份 JSON 的副本。
     键名不跟着版本号跑（v4 之后只升内部 v 字段），避免又在升级时换键丢数据。 */
  /* 存档键全部**动态**由 Config.WATCHLIST_KEY 派生（2026-12-08 改）：
     演示模式（mock-data.js）会在启动前把主键换成 demo_ 命名空间，
     存档链（_bak / _best / _hist / _rescue）必须跟着走 ——
     否则演示数据会写进真实存档的历史链，将来被「最完整存档」自愈捞回来。 */
  function bakKey() { return C.WATCHLIST_KEY + '_bak'; }
  function bestKey() { return C.WATCHLIST_KEY + '_best'; }
  function histKey() { return C.WATCHLIST_KEY + '_hist'; }
  function rescueKey() { return C.WATCHLIST_KEY + '_rescue'; }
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
    o.costs = state.costs || {};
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
      costs: p.costs || {}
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
    try { arr = JSON.parse(lsGet(histKey()) || '[]'); } catch (e) { arr = null; }
    return Array.isArray(arr) ? arr : [];
  }

  function pushHist(raw) {
    if (!raw) return;
    var arr = readHist();
    var n = normContent(raw);
    if (n && arr.length && arr[0] && arr[0].raw && normContent(arr[0].raw) === n) return;  // 同一条不重复占位
    arr.unshift({ ts: Date.now(), raw: raw });
    if (arr.length > HIST_MAX) arr.length = HIST_MAX;
    lsSet(histKey(), JSON.stringify(arr));
  }

  /* —— 系统固定分组（出厂：自选 + 持仓，2026-12-08）——
     由 Config.FIXED_GROUPS 定义，始终存在、不可删除、不可改名。
     老数据里已经有同名分组的，在这里就地收编：换成固定 id、挂上 fixed 标记，
     组内股票通过 remap 改指向 —— 一只都不会丢，也不会多出一个空组。
     顺序固定为「固定分组在前、用户自建分组在后」，和下拉里的排列一致。

     注意：移动端**没有**仓位口径。「持仓」固定组仍然只是一份名单 ——
     不记录股数、不记成本。用户自建的旧「持仓」组在 normalizeGroups 里
     改名成「持仓1 / 持仓2 …」让位给出厂组，股票原样保留。 */
  function normalizeGroups(raw) {
    /* —— 「持仓」让位（2026-12-08 用户要求）——
       出厂固定组新增了 sys_hold「持仓」。老存档里用户自建的同名「持仓」组
       要先改名成「持仓1 / 持仓2 …」让位：改名发生在收编之前，后面 byName
       里就不会再有占着「持仓」名字的用户组，出厂组名得以原样保留。
       让位的组只换名字 —— id 不换、组内股票不 remap，一只不丢；
       它不再是固定组（可删可改名），但数据优先级仍由 main.js 的 holdGroupIds
       按组名里的「持仓」二字识别，持仓1 照样享受最高的行情优先级。 */
    var taken = {};
    raw.forEach(function (g) { if (g && g.name) taken[g.name] = (taken[g.name] || 0) + 1; });
    raw.forEach(function (g) {
      if (!g || g.id === 'sys_hold') return;      // 真正的 sys_hold（PC 端导入）不用让位
      if (g.name !== '持仓') return;
      var i = 1, nm = '持仓1';
      while (taken[nm]) { i += 1; nm = '持仓' + i; }
      taken[nm] = 1;
      g.name = nm;
    });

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
        fixed: true
      });
    });
    raw.forEach(function (g) {
      if (used[g.id]) return;
      /* 老存档里可能带 PC 端的「模拟」组（sys_paper，组内股票由账本派生）。
         移动端没有账本，这个组必然是空的；留着只会让人看到一个永远 0 只票的分组，
         所以在迁移时就地丢掉 —— 它从来没有过真实持仓，丢掉不损失任何用户数据。 */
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
    /* 分组悬空的股票落到第一个固定分组（「自选」）。移动端没有盈亏口径，
       所以这里不再需要「避开持仓组」的额外判断。 */
    var fallbackGid = groups[0].id;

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
        group: gid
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

    /* 建仓 / 止损价：按 code 读，坏值就地洗掉；老存档没有这个字段就是空 */
    var costs = cleanCosts(parsed.costs);

    state.groups = groups;
    state.activeGroupId = activeId;
    state.stocks = stocks;
    state.notes = notes;
    state.costs = costs;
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
    var cur = lsGet(bestKey());
    var cw = cur ? weigh(cur) : null;
    if (!cw || w.stocks > cw.stocks ||
        (w.stocks === cw.stocks && (w.groups > cw.groups ||
          (w.groups === cw.groups && rawTs(raw) >= rawTs(cur))))) {
      lsSet(bestKey(), raw);
    }
  }

  /* 所有能拿来救场的数据源，按可信度排序：上一版 → 历史（新到旧）→ 最完整的一份 →
     上次没读出来的原文 → 任何形似观察池的老键（历史上键名换过几回，这是保险丝）。 */
  function fallbackCands() {
    var list = [];
    var bak = lsGet(bakKey());
    if (bak) list.push({ from: '上一版', raw: bak });
    readHist().forEach(function (h) {
      if (h && h.raw) list.push({ from: '历史存档', raw: h.raw, ts: h.ts });
    });
    var best = lsGet(bestKey());
    if (best) list.push({ from: '最完整存档', raw: best });
    var rescue = lsGet(rescueKey());
    if (rescue) list.push({ from: '上次没读出来的数据', raw: rescue });
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k === C.WATCHLIST_KEY || k === bakKey() || k === histKey() ||
            k === bestKey() || k === rescueKey()) continue;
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

  /* 主键读得出来、但内容正好等于「出厂默认」：固定分组 + 出厂那批票。
     用户不会把自己的观察池整理成恰好等于出厂值，所以这个形状几乎只有一种来路 ——
     上一次启动被 resetWatchlist() 覆盖过。
     出厂股票列表现在是空的，于是「1 个组 + 0 只票」也长得像出厂值；这种情况必须靠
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

  /* —— 老存档洗盘（2026-12-07）——
     移动端不承载仓位：读入时已经把 shares / cost / 顶层 hold 账本 / sys_paper「模拟」组
     全部丢掉了。但盘上那份 JSON 还带着它们，会一直躺到用户下次改分组才被覆盖。
     留着只有一个后果：以后翻存档的人（包括我自己）又以为移动端有仓位口径。
     所以采用一份老存档后，发现这些字段就地重写一次，洗掉。
     只在「确认采用」之后调用，绝不在 tryAdopt 的试装路径里写 —— 试装的是候选存档，
     写回去会污染主键。 */
  var LEGACY_PC_KEYS = { shares: 1, cost: 1 };
  function slimLegacy(raw) {
    var p = null;
    try { p = JSON.parse(raw); } catch (e) { return false; }
    if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
    var stale = (p.hold !== undefined);
    if (Array.isArray(p.stocks)) {
      for (var i = 0; i < p.stocks.length && !stale; i++) {
        var s = p.stocks[i];
        if (!s) continue;
        for (var k in LEGACY_PC_KEYS) { if (s[k] !== undefined) { stale = true; break; } }
      }
    }
    if (!stale && Array.isArray(p.groups)) {
      for (var j = 0; j < p.groups.length; j++) {
        if (p.groups[j] && p.groups[j].id === 'sys_paper') { stale = true; break; }
      }
    }
    if (!stale) return false;
    var next = snapshotRaw();
    if (next === raw) return false;
    lsSet(C.WATCHLIST_KEY, next);
    lastContents = contentRaw();
    return true;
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
    slimLegacy(best.raw);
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
        else slimLegacy(primary);
        return;
      }
      /* 读不出来不等于数据没了：原文原封不动留一份，下次换成正常代码还能捡回来。
             saveWatchlist 从不写这个键，所以它不会被后续操作覆盖。 */
      lsSet(rescueKey(), primary);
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

  /* 出厂状态：固定分组（自选）+ 出厂股票（当前是空）。
     注意这里不再造用户分组 —— 用户点「新建分组」才会出现第二个组。 */
  function resetWatchlist() {
    var defs = C.FIXED_GROUPS || [];
    state.groups = defs.length
      ? defs.map(function (def) {
          return { id: def.id, name: def.name, fixed: true };
        })
      : [makeGroup()];
    state.activeGroupId = state.groups[0].id;
    state.stocks = JSON.parse(JSON.stringify(C.DEFAULT_STOCKS)).map(function (s) {
      s.group = state.activeGroupId;
      return s;
    });
    state.notes = {};
    state.costs = {};
    /* 出厂观察池是空数组（2026-11 用户要求默认不带股票），所以这里不能直接取 [0].code */
    state.selectedCode = state.stocks.length ? state.stocks[0].code : '';
  }

  /* 配额满了先腾地方再重试。
     观察池本身只有几百字节，真正占地方的是行情快照（em_radar_real_snap_*，
     一天的分时原始数据几 MB 都可能）。清掉它只是下次要重新拉一次行情，
     比丢掉用户的分组划算得多。 */
  function freeSpace() {
    try { localStorage.removeItem(C.STORAGE_SNAP_KEY); } catch (e) {}
    try { localStorage.removeItem(darkKey()); } catch (e) {}
    (C.STORAGE_SNAP_LEGACY || []).forEach(function (k) {
      try { localStorage.removeItem(k); } catch (e) {}
    });
    var arr = readHist();
    if (arr.length > 2) { arr.length = 2; lsSet(histKey(), JSON.stringify(arr)); }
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
      lsSet(bakKey(), prev);                                  // 上一版始终是最靠前的那份存档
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
  function cacheDayKey() { return (C.USE_MOCK_DATA ? 'demo_' : '') + 'em_radar_cache_day_v1'; }
  /* 暗盘真值采样点单独存：每 60s 一个点，刷新页面不该把当天已经采到的中间点丢掉。
     只存 samples + date，绝不存 an/m7/m8 —— 卡片读数必须等新一次东财真值回来才认。 */
  function darkKey() { return (C.USE_MOCK_DATA ? 'demo_' : '') + 'em_radar_dark_samples_v1'; }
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
      if (any) lsSet(darkKey(), JSON.stringify({ ts: Date.now(), day: today, items: items }));
      else localStorage.removeItem(darkKey());
    } catch (e) {}
  }
  function loadDarkSamples() {
    try {
      state.darkTruth = state.darkTruth || {};
      var p = JSON.parse(lsGet(darkKey()) || 'null');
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
    var prev = lsGet(cacheDayKey());
    if (prev === today) return false;
    try {
      localStorage.removeItem(C.STORAGE_SNAP_KEY);
      localStorage.removeItem(darkKey());
      localStorage.removeItem('em_radar_mkt_vol5_v1');
    } catch (e) {}
    state.quotesMap = {};
    state.seriesCache = {};
    state.rawKlinesCache = {};
    state.rawDayFlowCache = {};
    state.rawDayFlowTs = {};
    state.priceCache = {};
    state.waveCache = {};
    state.mktSeries = null;
    state.mktVolRatio = null;
    state.mktVolInfo = null;
    state.darkTruth = {};
    lsSet(cacheDayKey(), today);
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
    if (lsGet(bakKey())) archives += 1;
    if (lsGet(bestKey())) archives += 1;
    return {
      key: C.WATCHLIST_KEY,
      ok: storageOk,
      stocks: state.stocks ? state.stocks.length : 0,
      groups: state.groups ? state.groups.length : 0,
      notes: state.notes ? Object.keys(state.notes).length : 0,
      costs: state.costs ? Object.keys(state.costs).length : 0,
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

  /* —— 整包备份（分组面板底部的「导出 / 导入」）——
     只导观察池不够：用户删主屏图标重装时丢掉的是「所有他自己弄过的东西」，
     包括列表排序、分时副图选择。所以打成一个包。

     包结构（带 app/kind 前缀，是为了导入时能认出来这是备份，而不是一份裸观察池）：
       { app:'radar-mobile', kind:'backup', v:1, build, ts, pool:{...}, prefs:{...} }

     导入兼容三种输入，用户可能拿到老文件，也可能手工存了一份纯池子：
       ① 本函数产出的备份包；② poolObj 形态（{groups,stocks,notes}）；
       ③ 更早的纯数组存档。②③ 都直接交给 importJSON（它内部走 adopt 校验）。

     为什么要单独列 PREF 键：这些设置各自把 key 硬编码在自己的模块里
     （sort.js / sub-charts.js），store 不认识它们。
     备份是唯一需要跨模块搬运它们的地方，所以把 key 收在这一处，
     并在导入后由界面整页重载 —— 各模块重新读盘，不做半截状态的热更新。 */
  var BACKUP_APP = 'radar-mobile', BACKUP_VER = 1;
  var PREF_KEYS = [
    { k: 'sort', key: 'em_radar_list_sort_v1' },
    { k: 'subCharts', key: 'em_radar_trend_subcharts_v1' }
  ];
  function prefKeys() {
    return PREF_KEYS.slice();
  }
  function readJson(k) {
    var raw = lsGet(k);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  }

  function exportBackup() {
    var keys = prefKeys(), prefs = {}, i;
    for (i = 0; i < keys.length; i++) {
      var v = readJson(keys[i].key);
      if (v !== null) prefs[keys[i].k] = v;      // 没设置过的项不写，文件小一点也少误导
    }
    return JSON.stringify({
      app: BACKUP_APP, kind: 'backup', v: BACKUP_VER,
      build: R.BUILD || '', ts: Date.now(),
      pool: poolObj(true),
      prefs: prefs
    }, null, 2);
  }

  /* 备份文本可能从备忘录、微信里粘回来，开头常带 BOM 或首尾空白；
     JSON.parse 对 BOM 是直接报错的，所以统一在这里洗一次。 */
  function parseLoose(raw) {
    var t = String(raw == null ? '' : raw).replace(/^\uFEFF/, '').trim();
    if (!t) return null;
    try { return JSON.parse(t); } catch (e) { return null; }   // 也接受 {kind:'backup', ...}
  }

  /* 只看不写：给界面在覆盖前说清「这份文件里有什么」，避免用户盲导入 */
  function peekBackup(raw) {
    var b = parseLoose(raw);
    if (!b) return null;
    var pool = null;
    if (Array.isArray(b)) pool = { stocks: b, groups: [] };
    else if (b.kind === 'backup' && b.pool) pool = b.pool;
    else if (Array.isArray(b.stocks)) pool = b;
    if (!pool || !Array.isArray(pool.stocks)) return null;
    return {
      stocks: pool.stocks.length,
      groups: Array.isArray(pool.groups) ? pool.groups.length : 0,
      notes: pool.notes ? Object.keys(pool.notes).length : 0,
      ts: b.ts || 0,
      build: b.build || '',
      hasPrefs: !!(b.prefs && Object.keys(b.prefs).length),
      full: b.kind === 'backup'
    };
  }

  /* 导入：先校验（adopt 会拒脏文件与空壳），通过才落盘换池子。
     返回 { stocks, groups, prefs, before } / null（null = 文件不能用）。 */
  function importBackup(raw) {
    var b = parseLoose(raw);
    if (!b) return null;
    var pool = null, prefs = null;
    if (Array.isArray(b)) pool = b;
    else if (b.kind === 'backup' && b.pool) { pool = b.pool; prefs = b.prefs || null; }
    else if (Array.isArray(b.stocks)) pool = b;
    if (!pool) return null;

    var res = importJSON(JSON.stringify(pool));
    if (!res) return null;               // 池子不合法：什么都不写，保留现状

    if (prefs) {
      var keys = prefKeys(), i;
      for (i = 0; i < keys.length; i++) {
        var item = keys[i];
        if (prefs[item.k] === undefined || prefs[item.k] === null) continue;
        lsSet(item.key, JSON.stringify(prefs[item.k]));
      }
    }
    return { stocks: res.stocks, groups: res.groups, prefs: !!(prefs && Object.keys(prefs).length), before: res.before };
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

  /* —— 建仓 / 止损价读写（2026-12-17）——
     按 code 存 {e,s}，0 = 未设置；读写都走清洗，写后立刻落盘（输入即保存）。
     getCost 返回副本，避免调用方无意改到 state 却绕过存档。 */
  function getCost(code) {
    var it = state.costs && state.costs[code];
    return it ? { e: it.e || 0, s: it.s || 0 } : { e: 0, s: 0 };
  }
  function setCost(code, field, value) {
    if (!/^\d{6}$/.test(String(code || ''))) return false;
    if (field !== 'e' && field !== 's') return false;
    var v = cleanCostVal(value);
    var cur = state.costs[code] || { e: 0, s: 0 };
    if (cur[field] === v) return false;
    cur[field] = v;
    if (!cur.e && !cur.s) delete state.costs[code];
    else state.costs[code] = cur;
    saveWatchlist();
    return true;
  }

  R.Store = {
    loadWatchlist: loadWatchlist, resetWatchlist: resetWatchlist, saveWatchlist: saveWatchlist,
    getCost: getCost, setCost: setCost,
    loadSnapshot: loadSnapshot, clearStaleIfNeeded: clearStaleIfNeeded, touch: touch, flush: flush,
    makeGroup: makeGroup, cleanName: cleanName, cleanNote: cleanNote, noteLen: noteLen,
    recovered: function () { return recoveredInfo; },
    info: info, exportJSON: exportJSON, importJSON: importJSON,
    exportBackup: exportBackup, importBackup: importBackup, peekBackup: peekBackup,
    pullRemote: pullRemote, remotePost: remotePost, storageMode: storageMode,
    /* 别的标签页改了观察池时回调：上层拿它重画界面（store 不认识任何 UI） */
    onExternalChange: function (fn) { externalCb = fn; }
  };
})(window.Radar);
