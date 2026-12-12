/* ============================================================
   charts/boll-chart.js · BOLL(20,2) 副图（分时卡片展开态）
   移植自 K 线页第四个副图，视觉语言一致但按移动端副图口径收敛：
     · 左上副标题给三轨读数，标题状态与 B/S 胶囊走 DOM（与波段信号灯同款）
     · 图区＝黄上轨 / 青中轨 / 紫下轨 + 细 K 线 + B/S 买卖标记
     · 默认只展示近 60 个交易日；不画日期轴、不画右侧数值列、不画通道填充框
   数据：直接复用 wave 图已拉好的 200 根前复权日K与量能指标，不再发网络请求。
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, D = R.Draw, P = R.Palette;

  var SHOW = 60;
  var PAD_X = 3;
  var GUTTER = PAD_X;              // 右侧不留标签列，图区延展到右缘
  var HEAD_H = 18;                 // 副标题（UP/MB/DN）行

  var el = null, chart = null, hudEl = null, chipsEl = null;
  var hoverIdx = null, geo = null;
  var cache = { key: '', bars: null, ind: null, boll: null };

  var YEL = '#ffd60a', CYA = '#64d2ff', PUR = '#bf5af2';
  var UP = '#ff453a', DN = '#30d158';

  function fin(v) { return typeof v === 'number' && isFinite(v); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* 从 wave 的日线缓存取数据，指标按 ent.ts 缓存一次 */
  function data() {
    var W = R.WaveChart;
    var ent = W && W.entry ? W.entry() : null;
    if (!ent || !ent.bars || !ent.bars.length || !R.BollInd) return null;
    var key = String(ent.ts || ent.lastDate || '');
    if (cache.key !== key || cache.bars !== ent.bars) {
      var b = R.BollInd.compute(ent.bars, ent.ind);
      cache = { key: key, bars: ent.bars, ind: ent.ind, boll: b };
    }
    return cache;
  }

  /* 当前读哪根：默认最新，按下/拖动跟随手指 */
  function focusIdx(d) {
    if (!d || !d.boll) return -1;
    var n = d.bars.length;
    return (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < n) ? hoverIdx : n - 1;
  }

  function stateText(d, i) {
    if (!d || !d.boll || i < 0) return null;
    var B = d.boll, k = d.bars[i];
    if (!fin(B.mid[i]) || !k) return null;
    var pb = B.pb[i], sl = B.slope(i), rank = B.bwRank[i];
    var exp = fin(B.bw[i - 3]) && B.bw[i] > B.bw[i - 3] * 1.08;
    var pos = pb > 0.9 ? '上轨附近' : pb < 0.1 ? '下轨附近' : (k.c >= B.mid[i] ? '中轨上方' : '中轨下方');
    var chg = rank <= 0.2 ? '缩口' : (exp && sl > 0.004) ? '开口向上' : (exp && sl < -0.004) ? '开口向下'
      : sl > 0.004 ? '偏强' : sl < -0.004 ? '偏弱' : '走平';
    var color = (k.c >= B.mid[i] && sl >= 0) ? '#ff8a80' : (k.c < B.mid[i] && sl < 0) ? '#32d74b' : '#98989f';
    return { text: pos + ' · ' + chg, color: color, sig: B.sig[i] };
  }

  /* 三角：图内 B/S 标记，与 K 线页同一套形状（买正三角 / 卖倒三角） */
  function tri(ctx, x, y, s, up, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    if (up) { ctx.moveTo(x, y - s); ctx.lineTo(x + s * 0.9, y + s * 0.7); ctx.lineTo(x - s * 0.9, y + s * 0.7); }
    else { ctx.moveTo(x, y + s); ctx.lineTo(x + s * 0.9, y - s * 0.7); ctx.lineTo(x - s * 0.9, y - s * 0.7); }
    ctx.closePath(); ctx.fill();
  }

  /* ===== 绘制：版面与 K 线页副图 4 完全一致（图形由 charts/kline-panes.js 原样绘制） ===== */
  function drawBase(ctx, ch) {
    var W = ch.W, H = ch.H;
    if (!(W > 0 && H > 0)) return;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    var d = data();

    if (!d || !d.boll || !d.bars || !d.bars.length) {
      ctx.font = D.font(11, 400);
      ctx.fillStyle = P.label || '#8e8e93';
      ctx.textAlign = 'center';
      var msg = S.selectedCode ? '日线加载中…' : '';
      if (msg) ctx.fillText(msg, W / 2, H / 2);
      ctx.textAlign = 'left';
      geo = null;
      return;
    }

    var bars = d.bars, n = bars.length;
    var v0 = Math.max(0, n - SHOW), v1 = n - 1, count = v1 - v0 + 1;
    var pi = (hoverIdx !== null && hoverIdx >= v0 && hoverIdx < n) ? hoverIdx : v1;

    /* 手机端与分时其它副图共用 3px 绘图区边距，确保标题、K线和三轨横向对齐。
       桌面端仍沿用 K 线页坐标，避免影响原有桌面绘制口径。 */
    var MOBILE = W < 600;
    var PAD_X = 3;
    var boxPad = 0;
    var L = MOBILE ? PAD_X : 13;
    var kx = W - (MOBILE ? PAD_X : 18);
    var pL = MOBILE ? L : L + 9, pR = MOBILE ? kx : kx - 9;
    var bw = (kx - L) / count;
    function X(i) { return L + (i - v0 + 0.5) * bw; }

    geo = { start: v0, count: count, X: X, plotTop: 34, plotBottom: H - 9, bw: bw };

    R.KlinePanes.drawBoll(ctx, {
      W: W, L: L, kx: kx, pL: pL, pR: pR, boxPad: boxPad, MOBILE: MOBILE,
      bw: bw, v0: v0, v1: v1, X: X, pi: pi,
      bollTop: 0, bollBottom: H,
      st: { boll: d.boll }, K: bars
    });
  }

  function drawOver(ctx, ch) {
    if (hoverIdx === null || !geo) return false;
    var d = data();
    if (!d || hoverIdx < geo.start || hoverIdx >= geo.start + geo.count) return false;
    var x = geo.X(hoverIdx);
    ctx.strokeStyle = P.axis || '#8e8e93';
    ctx.lineWidth = ch.hair;
    ctx.beginPath(); ctx.moveTo(ch.snap(x), geo.plotTop); ctx.lineTo(ch.snap(x), geo.plotBottom); ctx.stroke();
    var f = focusIdx(d);
    if (fin(d.boll.mid[f])) D.dot(ctx, x, geo.Y(d.boll.mid[f]), CYA);
    return true;
  }

  /* ===== HUD / 胶囊 ===== */
  function ensureChips() {
    chipsEl = R.$('bollChips');
    if (chipsEl || !el || !el.parentNode) return;
    var div = document.createElement('div');
    div.className = 'wave-chips';
    el.parentNode.insertBefore(div, el);
    chipsEl = div;
  }

  function updateHud() {
    if (!hudEl) return;
    var d = data(), i = focusIdx(d), st = stateText(d, i);
    R.setText(hudEl, st ? st.text : '-');
    R.setClass(hudEl, 'wave-hud num' + (st ? '' : ' val-flat'));
    if (hudEl && st) hudEl.style.color = st.color;
    if (chipsEl) {
      var sig = st && st.sig;
      if (sig && Math.abs(sig.w) >= 20) {
        var buy = sig.side === 'buy';
        chipsEl.innerHTML = '<span class="wave-chip" title="' + esc(sig.why || sig.name) + '"' +
          ' style="color:' + (buy ? UP : DN) + ';background:rgba(' + (buy ? '255,69,58' : '48,209,88') + ',.16)">' +
          (buy ? '▲ B · ' : '▼ S · ') + esc(sig.name) + '</span>';
      } else chipsEl.innerHTML = '';
    }
  }

  /* ===== 触摸读数 ===== */
  function barAt(clientX) {
    if (!geo || !chart) return null;
    var rect = chart.measure();
    var idx = clamp(Math.floor((clientX - rect.left - geo.x0) / geo.slotW), 0, geo.count - 1);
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
      ch.invalidate(); ch.invalidateOver();
      updateHud();
    }
    over.addEventListener('pointerdown', function (e) {
      if (!geo) return;
      dragging = true;
      if (over.setPointerCapture && e.pointerId !== undefined) { try { over.setPointerCapture(e.pointerId); } catch (err) {} }
      set(e.clientX);
    });
    over.addEventListener('pointermove', function (e) { if (dragging) { set(e.clientX); e.preventDefault(); } });
    function end() {
      if (!dragging) return;
      dragging = false; hoverIdx = null;
      ch.invalidate(); ch.invalidateOver(); updateHud();
    }
    over.addEventListener('pointerup', end);
    over.addEventListener('pointercancel', end);
    over.addEventListener('pointerleave', function () { if (dragging) end(); });
  }

  function sync() {
    hoverIdx = null;
    cache.key = '';
    if (chart) { chart.invalidate(); chart.invalidateOver(); }
    updateHud();
  }

  function init(node) {
    el = node;
    if (!el || !R.Charts) return;
    chart = R.Charts.create({ el: el, drawBase: drawBase, drawOver: drawOver, deps: ['wave'] });
    bindTouch(chart);
    hudEl = R.$('hudBoll');
    ensureChips();
    updateHud();
  }

  R.BollChart = {
    init: init,
    sync: sync,
    hud: updateHud,
    entry: data
  };
})(window.Radar);
