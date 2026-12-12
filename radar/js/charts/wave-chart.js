/* ============================================================
   charts/wave-chart.js · 波段信号灯副图（日线，近 60 个交易日）
   由 K 线页 kline/src/js/06-chart.js 的副图 1 移植：保留原图最有价值的视觉语言 ——
   一张坐标图里同时呈现「评分曲线 + KDJ 色带 + 事件带」，不拆成三条轨道。
     · 零轴以上：正向评分 0~100（买入条件匹配度）与 KDJ 0~100 共用
     · 零轴以下：负向评分 -100~0（卖出压力）
     · 底部事件带四行：信号 / 阶段 / 共振 / 量能
   数据：腾讯日 K（qfq，200 根 = 60 根展示 + 140 根预热），5 分钟一次，
   不占东财配额，也不跟持仓组的 6 秒心跳抢通道。
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, D = R.Draw, P = R.Palette;

  var BARS = 200;                  // 请求根数：60 根展示 + MA60/EMA26 预热
  var SHOW = 60;                   // 展示根数
  var TTL = 5 * 60 * 1000;         // 刷新频率：5 分钟
  var WARM_MAX = 8;                // 后台预热上限（只给持仓组，切票时瞬间出图）
  var CACHE_MAX = 24;              // 缓存上限：一只约 200 根日线 + 指标数组，超了按最旧淘汰
  var PAD_X = 3;                   // 左右留白（与其它副图一致）
  var GUTTER = PAD_X;              // 右侧数值 / 事件带标签列已按验收要求移除，图区延展到右缘

  var el = null, chart = null, hudEl = null, chipsEl = null;
  var busy = {}, failAt = {}, geo = null, hoverIdx = null, warmQueue = [];

  function noop() {}
  function fin(v) { return typeof v === 'number' && isFinite(v); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  /* ===== 信号符号表：与 K 线页同一套形状 + 颜色，只保留本副图用到的键 ===== */
  var GLYPH = {
    warn:      { shape: 'bar',     color: '#ffd60a', bh: 0.6 },   // 阶段行 · 黄色短柱
    strike:    { shape: 'tri-up',  color: '#ff453a' },            // 阶段行 · 红色正三角
    enhanced:  { shape: 'diamond', color: '#bf5af2' },            // 阶段行 · 紫色菱形
    hot:       { shape: 'bar',     color: '#30d158', bh: 0.6 },   // 阶段行 · 绿色短柱
    volUp:     { shape: 'bar',     color: '#ff453a', bh: 1 },     // 量能行 · 红色高柱
    volDown:   { shape: 'bar',     color: '#30d158', bh: 0.5 },   // 量能行 · 绿色矮柱
    lowVol:    { shape: 'ring',    color: '#bf5af2' },            // 量能行 · 紫色空心圆
    brk:       { shape: 'square',  color: '#f5f5f7' },            // 共振行 · 白色方块
    mainRise:  { shape: 'gem',     color: '#ffd60a' },            // 信号行 · 黄色钻石
    trueBottom:{ shape: 'circle',  color: '#bf5af2' },            // 信号行 · 紫色实心圆
    res1:      { shape: 'hexagon', color: '#64d2ff' },            // 共振行 · 青色六边形
    gold:      { shape: 'tri-up',  color: '#ff453a' },
    dead:      { shape: 'tri-down',color: '#30d158' }
  };
  var GLYPH_OPT = { circle: 0.74, ring: 1.02, 'tri-up': 1.5, 'tri-down': 1.5, diamond: 1.02, hexagon: 1.02, square: 1.05, gem: 1 };

  function drawGlyph(g, key, x, y, s, barW) {
    var def = GLYPH[key];
    if (!def || !fin(x) || !fin(y) || !(s > 0)) return;
    s *= GLYPH_OPT[def.shape] || 1;
    g.fillStyle = def.color;
    g.strokeStyle = def.color;
    if (def.shape === 'bar') {
      var w = Math.max(1.4, barW || s * 0.9), h = Math.max(5, 2 * s * (def.bh || 0.6));
      g.fillRect(x - w / 2, y - h / 2, w, h);
      return;
    }
    if (def.shape === 'ring') {
      var lw = g.lineWidth;
      g.lineWidth = Math.max(1.2, s * 0.34);
      g.beginPath(); g.arc(x, y, Math.max(2, s * 0.86), 0, Math.PI * 2); g.stroke();
      g.lineWidth = lw;
      return;
    }
    g.beginPath();
    if (def.shape === 'tri-up') { g.moveTo(x, y - s); g.lineTo(x + s, y + s * 0.75); g.lineTo(x - s, y + s * 0.75); }
    else if (def.shape === 'tri-down') { g.moveTo(x, y + s); g.lineTo(x + s, y - s * 0.75); g.lineTo(x - s, y - s * 0.75); }
    else if (def.shape === 'diamond') { g.moveTo(x, y - s); g.lineTo(x + s, y); g.lineTo(x, y + s); g.lineTo(x - s, y); }
    else if (def.shape === 'square') { g.rect(x - s * 0.72, y - s * 0.72, s * 1.44, s * 1.44); }
    else if (def.shape === 'hexagon') {
      for (var j = 0; j < 6; j++) {
        var a = -Math.PI / 2 + j * Math.PI / 3;
        var px = x + Math.cos(a) * s, py = y + Math.sin(a) * s;
        if (j === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
    } else if (def.shape === 'gem') {
      g.moveTo(x - s * 0.62, y - s * 0.78); g.lineTo(x + s * 0.62, y - s * 0.78);
      g.lineTo(x + s, y - s * 0.30); g.lineTo(x, y + s * 0.78); g.lineTo(x - s, y - s * 0.30);
    } else {
      g.arc(x, y, Math.max(1.8, s * 0.9), 0, Math.PI * 2);
    }
    g.closePath();
    g.fill();
  }

  function hexToRgb(hex) {
    var h = String(hex || '').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    if (!isFinite(n)) return '255,255,255';
    return ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255);
  }

  /* ===== 数据：取 / 缓存 / 解析 / 5 分钟节流 ===== */
  function entryOf(code) { return (code && S.waveCache) ? S.waveCache[code] : null; }

  function parse(json, sym) {
    var node = json && json.data && json.data[sym];
    var rows = node && (node.qfqday || node.day);
    if (!rows || !rows.length) return null;
    var out = [], i;
    for (i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r || r.length < 5) continue;
      var o = +r[1], c = +r[2], h = +r[3], l = +r[4], v = +r[5];
      /* 停牌 / 脏行：收盘价非正直接丢，否则会把整条均线拖歪 */
      if (!(c > 0) || !(h > 0) || !(l > 0)) continue;
      out.push({ d: String(r[0] || ''), o: o > 0 ? o : c, c: c, h: h, l: l, v: v > 0 ? v : 0 });
    }
    return out.length ? out : null;
  }

  /* 缓存淘汰：日线一天才变一次，留着是为了切票即出图；但翻票多了会一直涨，
     超过上限就按最久没刷新的丢，当前选中那只是保底不丢的。 */
  function trimCache(keep) {
    if (!S.waveCache) return;
    var keys = [], k;
    for (k in S.waveCache) if (k !== keep && k !== S.selectedCode) keys.push(k);
    var over = keys.length + 1 - CACHE_MAX;
    if (over <= 0) return;
    keys.sort(function (a, b) { return (S.waveCache[a].ts || 0) - (S.waveCache[b].ts || 0); });
    for (var i = 0; i < over && i < keys.length; i++) delete S.waveCache[keys[i]];
  }

  function ensure(code, force) {
    if (!code || !R.WaveInd || !R.Api || !R.Api.txDayK) return;
    var ent = entryOf(code);
    if (!force && ent && (Date.now() - ent.ts) < TTL) return;
    if (busy[code]) return;
    if (!force && failAt[code] && Date.now() - failAt[code] < 60000) return;   // 失败退避 60s，别把上游打成连续重试
    busy[code] = true;
    var sym = ((R.marketPrefix(code) || '') + code).toLowerCase();
    R.Api.txDayK(sym, BARS).then(function (json) {
      var bars = parse(json, sym);
      if (!bars || bars.length < 30) throw new Error('dayk empty');
      var res = R.WaveInd.compute(bars);
      if (!res) throw new Error('compute failed');
      failAt[code] = 0;
      S.waveCache[code] = {
        bars: bars, ind: res.ind, wave: res.wave, macd: res.macd, ready: res.ready,
        ts: Date.now(), lastDate: bars[bars.length - 1].d
      };
      trimCache(code);
      if (S.selectedCode === code) {
        if (R.Charts) R.Charts.invalidateData('wave');
        /* 刷新时若手指还停在某一天，读数就还留在那一天 —— 归零会让竖线指着旧日子、胶囊却跳回最新 */
        updateHud(hoverIdx);
      }
    }).catch(function () { failAt[code] = Date.now(); })
      .then(function () { busy[code] = false; });
  }

  /* 持仓组优先：先给持仓组的票把日线预热好，切过去就是现成的图。
     只在卡片可见时预热（用户正在看盘），一次一只、间隔 25s，数量封顶 8 只 —— 
     既不会和 6 秒心跳抢带宽，也不会在后台默默跑满一个交易日的流量。 */
  function rebuildWarmQueue() {
    warmQueue = [];
    if (!el || el.hidden || !S.selectedCode) return;
    var App = R.App;
    if (!App || !App.holdGroupIds) return;
    var gids = App.holdGroupIds();
    if (!gids.length) return;
    var seen = {};
    for (var i = 0; i < S.stocks.length; i++) {
      var s = S.stocks[i];
      if (!s || gids.indexOf(s.group) < 0 || seen[s.code]) continue;
      if (!/^\d{6}$/.test(s.code)) continue;
      seen[s.code] = 1;
      if (warmQueue.length >= WARM_MAX) break;
      var ent = entryOf(s.code);
      if (ent && Date.now() - ent.ts < TTL) continue;
      warmQueue.push(s.code);
    }
  }

  /* 卡片挂载点：分时图展开时才会调用；隐藏状态下不请求 */
  function sync(code) {
    if (!code) return;
    if (el && el.hidden) return;
    /* 切票：先把光标状态清干净，再立刻把胶囊 / 结论条刷成新票的（新票没缓存就是「-」）——
       只清 hoverIdx 不刷 DOM 的话，请求回来之前那片读数还挂着上一只票的数字 */
    hoverIdx = null;
    if (chart) chart.invalidate();
    updateHud(null);
    ensure(code, false);
  }

  function tick() {
    if (document.hidden) return;
    if (el && el.hidden) return;
    var code = S.selectedCode;
    if (code) ensure(code, false);
    if (!warmQueue.length) rebuildWarmQueue();
    if (warmQueue.length) {
      var next = warmQueue.shift();
      if (next && next !== code) ensure(next, false);
    }
  }

  /* ===== 绘制 ===== */
  function current() {
    var ent = entryOf(S.selectedCode);
    return (ent && ent.bars && ent.bars.length) ? ent : null;
  }

  function kdjZone(k, d) {
    if (k >= 90 && d >= 90) return '高压区';
    if (k >= 90 || d >= 90) return '高位观察';
    if (k <= 10 && d <= 10) return '低压区';
    if (k <= 10 || d <= 10) return '低位观察';
    if (k > 50 && d > 50) return '中高位';
    return '中低位';
  }

  /* 五项判断：主升共振 / 真底反转 / 底部出击 / KDJ 金叉 / KDJ 死叉。
     统一返回五项（含不成立的），顺序按重要性排 —— 结论条只渲染成立的那几条，
     但顺序决定了窄屏裁剪时先丢谁；顺序一旦定了就别按当天命中情况重排，
     否则同一天里几条并行信号的位置会跟着变，读起来像换了一张图。 */
  function signalsOf(ent, i) {
    var WV = ent.wave, IN = ent.ind;
    return [
      ['主升共振', 'gem', GLYPH.mainRise.color, !!(WV.main && WV.main[i])],
      ['真底反转', 'circle', GLYPH.trueBottom.color, !!(WV.trueBottom && WV.trueBottom[i])],
      ['底部出击', 'tri-up', GLYPH.strike.color, !!(IN.strike && IN.strike[i])],
      ['KDJ 金叉', 'tri-up', '#ff453a', !!(IN.kdjUp && IN.kdjUp[i])],
      ['KDJ 死叉', 'tri-down', '#30d158', !!(IN.kdjDown && IN.kdjDown[i])]
    ];
  }

  var C = null;
  function colors() {
    if (C) return C;
    C = {
      up: P.up || '#ff453a', down: P.down || '#30d158',
      upBand: 'rgba(255,69,58,.52)', downBand: 'rgba(48,209,88,.44)',
      upArea: 'rgba(255,69,58,.075)', downArea: 'rgba(48,209,88,.065)',
      ref: '#5a5b60', zero: '#9a9a9f', axis: '#8e8e93', muted: '#82848b',
      hi: '#ff7a6e', mid: '#9a9aa2', low: '#64d2ff'
    };
    return C;
  }

  /* ===== 绘制：版面与 K 线页副图 1 完全一致（图形由 charts/kline-panes.js 原样绘制） ===== */
  function drawBase(ctx, ch) {
    var W = ch.W, H = ch.H;
    if (!(W > 0 && H > 0)) return;
    var col = colors();
    var ent = current();

    if (!ent) {
      ctx.font = D.font(11, 400);
      ctx.fillStyle = col.muted;
      ctx.textAlign = 'center';
      var msg = S.selectedCode ? '日线加载中…' : '';
      if (msg) ctx.fillText(msg, W / 2, H / 2);
      ctx.textAlign = 'left';
      geo = null;
      return;
    }

    var bars = ent.bars, n = bars.length;
    var v0 = Math.max(0, n - SHOW), v1 = n - 1, count = v1 - v0 + 1;
    var pi = (hoverIdx !== null && hoverIdx >= v0 && hoverIdx < n) ? hoverIdx : v1;

    /* 手机端与分时其它副图共用 3px 绘图区边距，确保标题、曲线和事件带横向对齐。
       桌面端仍沿用 K 线页坐标，避免影响原有桌面绘制口径。 */
    var MOBILE = W < 600;
    var PAD_X = 3;
    var boxPad = 0;
    var L = MOBILE ? PAD_X : 13;
    var kx = W - (MOBILE ? PAD_X : 18);
    var pL = MOBILE ? L : L + 9, pR = MOBILE ? kx : kx - 9;
    var bw = (kx - L) / count;
    function X(i) { return L + (i - v0 + 0.5) * bw; }

    /* geo 供交互层（十字光标 / 触摸读数）使用，映射与 K 线页同一套公式 */
    var headH = MOBILE ? 34 : 22;
    var stripH = Math.round(Math.min(clamp(H * (MOBILE ? 0.30 : 0.32), MOBILE ? 38 : 44, 56), H * 0.5));
    var plotTop = headH + 3, plotBottom = H - stripH - 1;
    var plotH = Math.max(22, plotBottom - plotTop);
    var upH = plotH * 0.62, zeroY = plotTop + upH, dnH = plotH - upH;
    var sy = function (v) { return v >= 0 ? zeroY - Math.min(v, 100) / 100 * upH : zeroY + Math.min(-v, 100) / 100 * dnH; };
    geo = { start: v0, count: count, X: X, sy: sy, x0: L, x1: kx, plotTop: plotTop, plotBottom: plotBottom, zeroY: zeroY, bw: bw, slotW: bw };

    R.KlinePanes.drawWave(ctx, {
      W: W, L: L, kx: kx, pL: pL, pR: pR, boxPad: boxPad, MOBILE: MOBILE,
      bw: bw, v0: v0, v1: v1, X: X, pi: pi,
      waveTop: 0, waveBottom: H, aiH: H,
      st: { wave: ent.wave, ind: ent.ind, indVolumeAvailable: true },
      K: bars
    });
  }

  function drawOver(ctx, ch) {
    if (hoverIdx === null || !geo) return false;
    if (hoverIdx < geo.start || hoverIdx >= geo.start + geo.count) return false;
    var ent = current();
    if (!ent) return false;
    var x = geo.X(hoverIdx);
    var col = colors();
    ctx.strokeStyle = P.axis || col.axis;
    ctx.lineWidth = ch.hair;
    ctx.beginPath(); ctx.moveTo(ch.snap(x), geo.plotTop); ctx.lineTo(ch.snap(x), geo.plotBottom); ctx.stroke();
    var v = ent.wave.score[hoverIdx];
    if (fin(v)) {
      var y = geo.sy(v);
      D.dot(ctx, x, y, v >= 0 ? col.up : col.down);
    }
    return true;
  }

  /* ===== HUD：默认最新一根，触摸时显示被按到的那根 ===== */

  /* ===== 判断结论条：只写「当根成立」的结论 =====
     默认读最新一根；手指按到 / 拖到某一天，就换成那天的结论。
     当天没信号就整条为空，不拿四条灰字占位 —— 每天都挂着的「未触发」读起来等于噪声。 */
  /* 结论条上的符号：形状与事件带里画的完全一致，只是改成 currentColor，
     颜色由 chip 的行内 color 决定 */
  function chipIcon(shape) {
    var o = '<svg width="7" height="7" viewBox="0 0 8 8" aria-hidden="true">';
    if (shape === 'circle') return o + '<circle cx="4" cy="4" r="3.2" fill="currentColor"/></svg>';
    if (shape === 'ring') return o + '<circle cx="4" cy="4" r="2.7" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
    if (shape === 'square') return o + '<rect x="1.3" y="1.3" width="5.4" height="5.4" rx="1" fill="currentColor"/></svg>';
    if (shape === 'bar') return o + '<rect x="2.7" y="1" width="2.6" height="6" rx="1.1" fill="currentColor"/></svg>';
    var d = {
      gem: 'M4 .8 L7.2 3.1 L4 7.2 L.8 3.1 Z',
      'tri-up': 'M4 .9 L7.2 6.7 L.8 6.7 Z',
      'tri-down': 'M4 7.1 L7.2 1.3 L.8 1.3 Z',
      diamond: 'M4 .8 L7.2 4 L4 7.2 L.8 4 Z',
      hexagon: 'M2.4 1 L5.6 1 L7.2 4 L5.6 7 L2.4 7 L.8 4 Z'
    }[shape] || 'M4 .9 L7.2 6.7 L.8 6.7 Z';
    return o + '<path d="' + d + '" fill="currentColor"/></svg>';
  }

  function ensureChips() {
    chipsEl = R.$('waveChips');
    if (chipsEl || !el || !el.parentNode) return;
    var d = document.createElement('div');
    d.className = 'wave-chips';
    el.parentNode.insertBefore(d, el);
    chipsEl = d;
  }
  function renderChips(idx) {
    if (!chipsEl) return;
    var ent = current();
    if (!ent || !ent.bars.length) { chipsEl.innerHTML = ''; return; }
    var n = ent.bars.length;
    var i = (idx === null || idx === undefined) ? n - 1 : clamp(idx, 0, n - 1);
    /* 只留成立的那几条，顺序按 signalsOf 的重要性排（主升共振 > 真底反转 > 出击 > 金叉 > 死叉），
       窄屏放不下时被拿掉的一定是优先级最低的那条 */
    var list = signalsOf(ent, i).filter(function (s) { return s[3]; });
    function paint() {
      chipsEl.innerHTML = list.map(function (s) {
        return '<span class="wave-chip" title="' + s[0] + '"' +
          ' style="color:' + s[2] + ';background:rgba(' + hexToRgb(s[2]) + ',.16)">' +
          chipIcon(s[1]) + s[0] + '</span>';
      }).join('');
    }
    paint();
    /* 放不下就整条拿掉，不做半截裁切 —— 容器是 flex-end 对齐，溢出的那一截正好是最左边
       （也就是优先级最高的那条），靠 CSS 裁会裁错人，所以在这里按宽度自己算。
       宽度为 0 说明卡片还没布局，不能据此裁剪 */
    var avail = chipsEl.clientWidth;
    if (avail > 0) {
      var gap = parseFloat(getComputedStyle(chipsEl).columnGap) || 0;
      function total() {
        var t = 0, cs = chipsEl.children;
        for (var k = 0; k < cs.length; k++) t += cs[k].offsetWidth;
        return t + (cs.length > 1 ? (cs.length - 1) * gap : 0);
      }
      while (list.length > 1 && total() > avail + 1) { list.pop(); paint(); }
    }
  }

  function hudText(idx) {
    var ent = current();
    if (!ent) return '-';
    var i = idx === null || idx === undefined ? ent.bars.length - 1 : idx;
    var v = ent.wave.score[i];
    var bar = ent.bars[i];
    var head = '';
    if (idx !== null && idx !== undefined && bar && bar.d) head = String(bar.d).slice(5) + ' ';
    if (!fin(v)) return head + '预热中';
    var tag = (v > 0 ? '+' : '') + v.toFixed(0);
    /* 方向词沿用 K 线页的口径：≥62 偏强、≥0 偏多、≤-60 高风险、其余按卖出压力处理 */
    var word = v >= 62 ? '偏强' : v >= 0 ? '偏多' : v <= -60 ? '高风险' : '卖出压力';
    return head + tag + ' ' + word;
  }

  function updateHud(idx) {
    if (!hudEl) return;
    var ent = current();
    var i = (idx === null || idx === undefined) ? null : idx;
    R.setText(hudEl, hudText(i));
    var v = ent ? ent.wave.score[i === null ? ent.bars.length - 1 : i] : null;
    R.setClass(hudEl, 'wave-hud num ' + (fin(v) ? (v >= 0 ? 'val-up' : 'val-down') : 'val-flat'));
    renderChips(i);
  }

  /* ===== 触摸读数：按下 / 拖动定位到最近的日线，抬起回到最新 ===== */
  function barAt(clientX) {
    if (!geo || !chart) return null;
    var rect = chart.measure();
    var rel = clientX - rect.left;
    var idx = Math.floor((rel - geo.x0) / geo.slotW);
    idx = clamp(idx, 0, geo.count - 1);
    return geo.start + idx;
  }

  function bindTouch(ch) {
    var over = ch.over;
    if (!over || !over.addEventListener) return;
    var dragging = false;
    function set(clientX) {
      var i = barAt(clientX);
      if (i === hoverIdx) return;
      hoverIdx = i;
      /* 静态层也要重画：头部那行 K/D · 位置 · 阶段读的是被指到的那一天 */
      ch.invalidate();
      updateHud(i);
    }
    over.addEventListener('pointerdown', function (e) {
      if (!geo) return;
      dragging = true;
      if (over.setPointerCapture && e.pointerId !== undefined) { try { over.setPointerCapture(e.pointerId); } catch (err) {} }
      set(e.clientX);
    });
    over.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      set(e.clientX);
      e.preventDefault();
    });
    function end() {
      if (!dragging) return;
      dragging = false;
      hoverIdx = null;
      ch.invalidate();
      updateHud(null);
    }
    over.addEventListener('pointerup', end);
    over.addEventListener('pointercancel', end);
    over.addEventListener('pointerleave', function () { if (dragging) end(); });
  }

  var timer = 0;
  function init(node) {
    el = node;
    if (!el || !R.Charts) return;
    chart = R.Charts.create({ el: el, drawBase: drawBase, drawOver: drawOver, deps: ['wave'] });
    bindTouch(chart);
    hudEl = R.$('hudWave');
    ensureChips();
    updateHud(null);
    if (timer) clearInterval(timer);
    /* 20s 一跳：负责「选中股到期刷新」与「持仓组预热」两件事，实际请求受 5 分钟 TTL 约束 */
    timer = setInterval(tick, 20000);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      if (el && el.hidden) return;
      var code = S.selectedCode;
      if (code) ensure(code, false);
    });
  }

  R.WaveChart = {
    init: init,
    sync: sync,
    ensure: ensure,
    refresh: function () { if (S.selectedCode) ensure(S.selectedCode, true); },
    hud: updateHud,
    entry: function () { return current(); },
    SHOW: SHOW,
    TTL: TTL
  };
})(window.Radar);
