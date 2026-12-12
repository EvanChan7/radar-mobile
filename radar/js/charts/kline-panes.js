/* ============================================================
   charts/kline-panes.js · 分时卡片里的两个日线副图
   —— 本文件是 K 线页 kline/src/js/06-chart.js / 02b-glyph.js 的**原样搬运**：
      · 副图 1「波段信号灯」整段（原 06-chart.js 629–856 行）
      · 副图 4「BOLL(20,2)」整段（原 06-chart.js 1040–1127 行）
      · 依赖的绘图工具 panePath / paneBox / paneTitle / paneSubLine /
        panePill / paneRight / polyline / hexToRgb / drawGlyph / GLYPH / GLYPH_OPT
   口径、字号、颜色、三角尺寸、事件带比例一个字都没改，目的只有一个：
   分时卡片里看到的两个副图，和 K 线页里的长成同一个样子。
   唯一的两处按需求调整（不影响图形语言）：
     1. paneBox 不再填卡片底色（用户要求去掉副图卡片背景），只保留裁切；
     2. PANE_BG 取当前卡片底色，用于 B/S 字母与评分点的挖底描边 —— 若仍用 K 线页的
        #141416，而分时卡片是 #1C1C1E，描边会显出一圈脏边。
   ============================================================ */
(function (R) {
  'use strict';

  var CH_FONT = "'MiSans Num',-apple-system,BlinkMacSystemFont,\"PingFang SC\",sans-serif";
  /* 挖底用的底色：和副图所在卡片的底色一致（见 tokens.css --surface） */
  var PANE_BG = '#1C1C1E';
  var PANE_R = 13;

  var fin = Number.isFinite;
  var clamp = function (x, a, b) {
    a = (a == null) ? 0 : a; b = (b == null) ? 1 : b;
    return Math.max(a, Math.min(b, x));
  };

  /* ================= 符号表（02b-glyph.js 原样） ================= */
  var GLYPH = {
    warn:    { shape: 'bar',     color: '#ffd60a', bh: .6, domH: 9,  name: '警戒' },
    strike:  { shape: 'tri-up',  color: '#ff453a',                name: '出击' },
    enhanced:{ shape: 'diamond', color: '#bf5af2',                name: '增强出击' },
    hot:     { shape: 'bar',     color: '#30d158', bh: .6, domH: 9,  name: '过热' },
    volUp:   { shape: 'bar',     color: '#ff453a', bh: 1,  domH: 12, name: '放量' },
    volDown: { shape: 'bar',     color: '#30d158', bh: .5, domH: 7,  name: '缩量' },
    lowVol:  { shape: 'ring',    color: '#bf5af2',                name: '低位放量' },
    brk:     { shape: 'square',  color: '#f5f5f7',                name: '平台突破' },
    farMA:   { shape: 'dot',     color: '#ff9f0a',                name: '偏离MA10' },
    gold:    { shape: 'tri-up',  color: '#ff453a',                name: '金叉' },
    dead:    { shape: 'tri-down',color: '#30d158',                name: '死叉' },
    buy:     { shape: 'tri-up',  color: '#ff453a',                name: '买入信号' },
    sell:    { shape: 'tri-down',color: '#30d158',                name: '卖出信号' },
    mainRise:  { shape: 'gem',   color: '#ffd60a',                name: '主升共振' },
    trueBottom:{ shape: 'circle',color: '#bf5af2',                name: '真底反转' },
    res1:      { shape: 'hexagon',color: '#64d2ff',               name: '副图1共振' },
    macdStrong:{ shape: 'star',   color: '#ffd60a',                name: 'MACD 强势金叉' },
    macdGold:  { shape: 'diamond',color: '#ffd60a',               name: 'MACD 水上金叉' },
    macdWater: { shape: 'tri-up',color: '#64d2ff',                 name: 'MACD 水下金叉' },
    macdDeath: { shape: 'skull',  color: '#30d158',               name: 'MACD 死叉' },
    macdTwice: { shape: 'diamond',color: '#ff2d95',                name: '二次金叉' },
    diverge:   { shape: 'ring',  color: '#ffd60a',                 name: '底背离' }
  };
  var GLYPH_OPT = { circle: .74, star: .96, ring: 1.02, 'tri-up': 1.14, 'tri-down': 1.14, diamond: 1.02, hexagon: 1.02, square: 1.05, gem: 1, skull: 1.02 };

  function drawGlyph(g, key, x, y, s, barW, halo) {
    var def = GLYPH[key];
    if (!def || !g || !Number.isFinite(x) || !Number.isFinite(y) || !(s > 0)) return false;
    s *= GLYPH_OPT[def.shape] || 1;
    var paint = function (rule) {
      if (halo) {
        g.save(); g.strokeStyle = halo; g.lineWidth = 3.2; g.lineJoin = 'round'; g.stroke(); g.restore();
      }
      if (rule) g.fill(rule); else g.fill();
    };
    g.fillStyle = def.color; g.strokeStyle = def.color;
    switch (def.shape) {
      case 'bar': {
        var w = Math.max(1.4, barW || s * .9), h = Math.max(5, 2 * s * (def.bh || .6));
        if (halo) { g.fillStyle = halo; g.fillRect(x - w / 2 - 1, y - h / 2 - 1, w + 2, h + 2); g.fillStyle = def.color; }
        g.fillRect(x - w / 2, y - h / 2, w, h); return true;
      }
      case 'tri-up':
        g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + s, y + s * .75); g.lineTo(x - s, y + s * .75); g.closePath(); paint(); return true;
      case 'tri-down':
        g.beginPath(); g.moveTo(x, y + s); g.lineTo(x + s, y - s * .75); g.lineTo(x - s, y - s * .75); g.closePath(); paint(); return true;
      case 'diamond':
        g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + s, y); g.lineTo(x, y + s); g.lineTo(x - s, y); g.closePath(); paint(); return true;
      case 'ring': {
        var lw = g.lineWidth;
        if (halo) { g.lineWidth = Math.max(1.2, s * .34) + 2.4; g.strokeStyle = halo; g.beginPath(); g.arc(x, y, Math.max(2, s * .86), 0, Math.PI * 2); g.stroke(); g.strokeStyle = def.color; }
        g.lineWidth = Math.max(1.2, s * .34);
        g.beginPath(); g.arc(x, y, Math.max(2, s * .86), 0, Math.PI * 2); g.stroke();
        g.lineWidth = lw; return true;
      }
      case 'circle':
        g.beginPath(); g.arc(x, y, Math.max(1.8, s * .9), 0, Math.PI * 2); paint(); return true;
      case 'square':
        g.beginPath(); g.rect(x - s * .72, y - s * .72, s * 1.44, s * 1.44); paint(); return true;
      case 'hexagon': {
        g.beginPath();
        for (var j = 0; j < 6; j++) {
          var a = -Math.PI / 2 + j * Math.PI / 3, px = x + Math.cos(a) * s, py = y + Math.sin(a) * s;
          if (j === 0) g.moveTo(px, py); else g.lineTo(px, py);
        }
        g.closePath(); paint(); return true;
      }
      case 'star':
      case 'burst': {
        var points = def.shape === 'burst' ? 8 : 5, inner = def.shape === 'burst' ? .52 : .43;
        g.beginPath();
        for (var k = 0; k < points * 2; k++) {
          var r = k % 2 === 0 ? s : s * inner, angle = -Math.PI / 2 + k * Math.PI / points;
          var qx = x + Math.cos(angle) * r, qy = y + Math.sin(angle) * r;
          if (k === 0) g.moveTo(qx, qy); else g.lineTo(qx, qy);
        }
        g.closePath(); paint(); return true;
      }
      case 'gem': {
        g.beginPath();
        g.moveTo(x - s * .62, y - s * .78); g.lineTo(x + s * .62, y - s * .78);
        g.lineTo(x + s, y - s * .30); g.lineTo(x, y + s * .78); g.lineTo(x - s, y - s * .30);
        g.closePath(); paint(); return true;
      }
      case 'skull': {
        var rr = s * .94, cx1 = x - rr * .42, cx2 = x + rr * .42, cy0 = y - rr * .24;
        g.beginPath();
        g.moveTo(x + rr, y - rr * .24); g.arc(x, y - rr * .24, rr, 0, Math.PI * 2);
        g.moveTo(x - rr * .46, y + rr * .55); g.lineTo(x + rr * .46, y + rr * .55); g.lineTo(x + rr * .46, y + rr * .96); g.lineTo(x - rr * .46, y + rr * .96); g.closePath();
        g.moveTo(cx1 + rr * .26, cy0); g.arc(cx1, cy0, rr * .26, 0, Math.PI * 2);
        g.moveTo(cx2 + rr * .26, cy0); g.arc(cx2, cy0, rr * .26, 0, Math.PI * 2);
        paint('evenodd'); return true;
      }
      default:
        g.beginPath(); g.arc(x, y, Math.max(1.4, s * .5), 0, Math.PI * 2); paint(); return true;
    }
  }

  /* ================= 版面工具（06-chart.js 原样） ================= */
  function panePath(g, L, top, w, h, r) {
    g.beginPath();
    if (g.roundRect) { g.roundRect(L, top, w, h, r); return; }
    g.moveTo(L + r, top); g.lineTo(L + w - r, top); g.quadraticCurveTo(L + w, top, L + w, top + r);
    g.lineTo(L + w, top + h - r); g.quadraticCurveTo(L + w, top + h, L + w - r, top + h);
    g.lineTo(L + r, top + h); g.quadraticCurveTo(L, top + h, L, top + h - r);
    g.lineTo(L, top + r); g.quadraticCurveTo(L, top, L + r, top);
    g.closePath();
  }
  /* 调用前必须 g.save()，块末 g.restore() —— 裁切是随 save 回滚的。
     按需求去掉了卡片底色填充（原来这里填 PANE_BG + 圆角），只保留裁切边界。 */
  function paneBox(g, L, kx, top, bottom, padX) {
    padX = padX == null ? 0 : padX;
    var bl = L - padX, bw = kx - L + padX * 2;
    panePath(g, bl, top, bw, bottom - top, PANE_R);
    g.clip();
  }
  function paneTitle(g, text, x, y, color) {
    g.font = '600 11px ' + CH_FONT; g.fillStyle = color || '#8e8e93'; g.textAlign = 'left'; g.fillText(text, x, y);
  }
  function paneSubLine(g, segs, x, y, limit) {
    segs = segs.filter(function (q) { return q && q.t; });
    g.font = '9.5px ' + CH_FONT; g.textAlign = 'left';
    var cur = x;
    for (var i = 0; i < segs.length; i++) {
      var q = segs[i], w = g.measureText(q.t).width;
      if (cur + w > limit) { if (limit - cur > 10) { g.fillStyle = '#636366'; g.fillText('…', cur, y); } break; }
      g.fillStyle = q.c || '#8e8e93'; g.fillText(q.t, cur, y); cur += w + (q.gap == null ? 10 : q.gap);
    }
    g.font = '11px ' + CH_FONT;
  }
  function hexToRgb(hex) {
    var m = /^#([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return '255,69,58';
    var v = parseInt(m[1], 16);
    return ((v >> 16) & 255) + ',' + ((v >> 8) & 255) + ',' + (v & 255);
  }
  function panePill(g, text, rightX, y, side, glyphKey, minLeft) {
    var gCol = glyphKey && GLYPH[glyphKey] ? GLYPH[glyphKey].color : null;
    var fg = gCol || (side === 'bear' ? '#32d74b' : '#ff6961');
    var rgb = hexToRgb(fg);
    var bg = 'rgba(' + rgb + ',.18)';
    g.font = '600 9.5px ' + CH_FONT;
    var tw = g.measureText(text).width, hasG = !!(glyphKey && GLYPH[glyphKey]);
    var padL = hasG ? 18 : 8, padR = 8, w = Math.ceil(tw + padL + padR), px = rightX - w;
    if (minLeft != null && px < minLeft) return false;
    g.save();
    g.fillStyle = bg;
    g.beginPath();
    if (g.roundRect) g.roundRect(px, y - 12, w, 17, 8.5); else g.rect(px, y - 12, w, 17);
    g.fill();
    if (hasG) drawGlyph(g, glyphKey, px + 10, y - 3.6, 3.0);
    g.fillStyle = fg; g.textAlign = 'left'; g.fillText(text, px + padL, y - .5);
    g.restore();
    return true;
  }
  function paneRight(g, text, x, y, color, font) {
    g.font = font || '600 10.5px ' + CH_FONT; g.textAlign = 'right'; g.fillStyle = color || '#98989f'; g.fillText(text, x, y); g.textAlign = 'left';
  }
  function polyline(g, arr, v0, v1, X, Y, color, width) {
    g.strokeStyle = color; g.lineWidth = width; g.beginPath();
    var started = false;
    for (var i = v0; i <= v1; i++) {
      var v = arr[i];
      if (!Number.isFinite(v)) { started = false; continue; }
      if (!started) { g.moveTo(X(i), Y(v)); started = true; } else g.lineTo(X(i), Y(v));
    }
    g.stroke();
  }

  /* ============================================================
     副图 1 · 波段信号灯 —— 以下整段与 06-chart.js 629–856 行一致
     V = { W,L,kx,pL,pR,boxPad,MOBILE,bw,v0,v1,X,pi,waveTop,waveBottom,aiH,st,K }
     ============================================================ */
  function drawWave(g, V) {
    var W = V.W, L = V.L, kx = V.kx, pL = V.pL, pR = V.pR, boxPad = V.boxPad,
      MOBILE = V.MOBILE, bw = V.bw, v0 = V.v0, v1 = V.v1, X = V.X, pi = V.pi,
      waveTop = V.waveTop, waveBottom = V.waveBottom, aiH = V.aiH, st = V.st;
    PANE_BG = (R.Palette && R.Palette.surface) || '#1C1C1E';
    /*
     * 保留原图最有价值的视觉语言：一张坐标图里同时呈现评分曲线、KDJ 色带和事件标记。
     * 正向评分 0~100 与 KDJ 0~100 共用零轴以上区域；负向评分 -100~0 位于零轴以下。
     * 不再拆成上下两条轨道，也不增加新的图形类别。本段只负责视觉绘制，不参与模型计算。
     */
    var P = st.wave, IN = st.ind;
    g.save(); paneBox(g, L, kx, waveTop, waveBottom, boxPad);
    /* 事件带从 3 行扩到 4 行：最上面新增「信号」行放主升共振 / 真底反转，
       所以带宽按副图高度的 32% 反推（下限 44px 保证四行标签不挤在一起，
       上限 55% 防止副图很矮时绘图区被事件带吃掉）。 */
    var headH = MOBILE ? 34 : 22, stripH = Math.round(Math.min(clamp(aiH * (MOBILE ? .30 : .32), MOBILE ? 38 : 44, 56), aiH * .5)), laneH = stripH / 4;
    var plotTop = waveTop + headH + 3, plotBottom = waveBottom - stripH - 1;
    var plotH = Math.max(22, plotBottom - plotTop);
    // 与原版相同：零轴以上占 62%，零轴以下占 38%。KDJ 只映射到零轴以上。
    var upH = plotH * .62, zeroY = plotTop + upH, dnH = plotH - upH;
    var sy = function (v) { return v >= 0 ? zeroY - Math.min(v, 100) / 100 * upH : zeroY + Math.min(-v, 100) / 100 * dnH; };
    /* 颜色一律取项目调色板的红 / 绿，不再用降饱和的自定义色：
       副图与主图涨跌色同源后，红＝多方、绿＝空方的语义在五张图里才是一致的。 */
    var C = {
      up: '#ff453a', down: '#30d158',
      upBand: 'rgba(255,69,58,.52)', downBand: 'rgba(48,209,88,.44)',
      upArea: 'rgba(255,69,58,.075)', downArea: 'rgba(48,209,88,.065)',
      ref: '#5a5b60', axis: '#c7c7cc', muted: '#8e8e93',
      hi: '#ff7a6e', mid: '#9a9aa2', low: '#64d2ff'
    };
    var finP = !!(P && Array.isArray(P.score));
    var score = (P && P.score) || [];
    var pv = finP ? score[pi] : null;
    var phase = IN && IN.phase ? IN.phase[pi] : null, kv = IN && IN.kdjK ? IN.kdjK[pi] : null, dv = IN && IN.kdjD ? IN.kdjD[pi] : null;
    var kdjState = function (k, d) {
      if (!fin(k) || !fin(d)) return 'KDJ预热中';
      var z = '中轴附近';
      if (k >= 90 && d >= 90) z = '高压区'; else if (k >= 90 || d >= 90) z = '高位观察';
      else if (k <= 10 && d <= 10) z = '低压区'; else if (k <= 10 || d <= 10) z = '低位观察';
      else if (k > 50 && d > 50) z = '中高位'; else if (k < 50 && d < 50) z = '中低位';
      return z + ' · ' + (k > d ? 'K>D' : k < d ? 'K<D' : 'K=D');
    };

    // 参考线轻量呈现：90/50/10 是 KDJ 位置参考，0 是评分方向分界，-50 是风险观察线。
    /* 手机右侧只有 42px 通道，中文参考标签会挤成一团；只留数值，颜色已经区分含义 */
    var refs = MOBILE ? [
      [90, '90', C.hi, [3, 4]], [50, '50', C.mid, []], [10, '10', C.low, [3, 4]],
      [0, '0', C.axis, []], [-50, '−50', C.ref, [3, 4]]
    ] : [
      [90, '逆顶 90', C.hi, [3, 4]], [50, '中轴 50', C.mid, []], [10, '抄底 10', C.low, [3, 4]],
      [0, '0', C.axis, []], [-50, '-50', C.ref, [3, 4]]
    ];
    /* 当前值徽标（左边缘与参照线文字同一列 kx+7）先算位置：它落点所在的那一行标签让位，
       只保留参考线。理由是徽标是实心药丸，压在 9px 文字上会把字切成两半；
       与其半遮半掩，不如让那一行只显示数值——数值本身就是「我在这里」。 */
    var badge = (!MOBILE && fin(pv)) ? (function () {
      var tag = (pv > 0 ? '+' : '') + pv.toFixed(0);
      g.font = '600 9px ' + CH_FONT;
      var tw = g.measureText(tag).width, w = Math.max(33, tw + 16);
      return { tag: tag, tw: tw, w: w, x: kx + 7, y: clamp(sy(pv), plotTop + 8, plotBottom - 8) };
    })() : null;
    var usedLabelY = [];
    refs.forEach(function (rf) {
      var v = rf[0], label = rf[1], color = rf[2], dash = rf[3];
      var y = Math.round(sy(v)) + .5;
      g.strokeStyle = color; g.globalAlpha = v === 0 ? 0.86 : .66; g.lineWidth = dash.length ? .8 : 1;
      g.setLineDash(dash); g.beginPath(); g.moveTo(L, y); g.lineTo(kx, y); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
      if (MOBILE) return;                                           // 手机右侧不再挂任何文字
      if (!(kx + 8 < W - 18)) return;
      if (badge && Math.abs(y - badge.y) < 10) return;              // 徽标停在这一行，文字让位
      if (usedLabelY.some(function (q) { return Math.abs(q - y) < 9; })) return; // 10 与 0 这类相邻线太近，只留上面那条的字
      usedLabelY.push(y);
      g.font = '9px ' + CH_FONT; g.fillStyle = v === 0 ? '#A1A2A8' : v === 90 ? C.hi : v === 50 ? C.mid : v === 10 ? C.low : '#777980';
      g.fillText(label, kx + 7, y + 3);
    });

    // 主升共振 / 真底反转：不再画进评分区。
    // 原来的竖柱散落在曲线与色带之间，既挤占了 KDJ 区域，也很难一眼认出是「事件」；
    // 现在统一到底部事件带最上面一行（信号行），用五角星 / 圆点表达，见 strip 部分。

    // KDJ 色带：每根 K 线在 K / D 之间画一段窄色带；只用红绿区分相对位置，不再另画独立 KDJ 曲线图。
    // 底色透明度取 40% / 34% —— 再淡就和面板底色糊在一起（曾用 20% 时几乎看不清是色带还是噪点）。
    var bandW = Math.max(.8, Math.min(4.6, bw * .76));
    if (IN) for (var i = v0; i <= v1; i++) {
      var k = IN.kdjK ? IN.kdjK[i] : null, d = IN.kdjD ? IN.kdjD[i] : null;
      if (!fin(k) || !fin(d)) continue;
      var xb = X(i), y1 = sy(clamp(k, 0, 100)), y2 = sy(clamp(d, 0, 100));
      g.fillStyle = k > d ? C.upBand : C.downBand;
      g.fillRect(xb - bandW / 2, Math.min(y1, y2), bandW, Math.max(1, Math.abs(y2 - y1)));
    }
    // 金叉 / 死叉仍用原版小三角，位置固定在 KDJ 区域边缘，不新增图标种类。
    var tri = function (x, y, size, up, color) {
      g.fillStyle = color; g.beginPath();
      if (up) { g.moveTo(x, y - size); g.lineTo(x + size * .86, y + size * .7); g.lineTo(x - size * .86, y + size * .7); }
      else { g.moveTo(x, y + size); g.lineTo(x + size * .86, y - size * .7); g.lineTo(x - size * .86, y - size * .7); }
      g.closePath(); g.fill();
    };
    var crossSize = Math.max(2.1, Math.min(3.7, bw * .62));
    if (IN) for (var i2 = v0; i2 <= v1; i2++) {
      var xc = X(i2);
      if (IN.kdjUp && IN.kdjUp[i2]) tri(xc, sy(7), crossSize, true, C.up);
      if (IN.kdjDown && IN.kdjDown[i2]) tri(xc, sy(93), crossSize, false, C.down);
    }

    // AI 评分曲线：正分柔和暖红、负分柔和绿；曲线与零轴之间用低透明度面积辅助读方向。
    var drawScoreSeg = function (xa, va, xb2, vb) {
      var positive = (va + vb) >= 0, col = positive ? C.up : C.down, fill = positive ? C.upArea : C.downArea;
      var ya = sy(va), yb = sy(vb);
      g.fillStyle = fill; g.beginPath(); g.moveTo(xa, zeroY); g.lineTo(xa, ya); g.lineTo(xb2, yb); g.lineTo(xb2, zeroY); g.closePath(); g.fill();
      g.strokeStyle = col; g.lineWidth = 1.8; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); g.moveTo(xa, ya); g.lineTo(xb2, yb); g.stroke();
    };
    if (finP) for (var i3 = v0; i3 < v1; i3++) {
      var va = score[i3], vb2 = score[i3 + 1]; if (!fin(va) || !fin(vb2)) continue;
      var xa2 = X(i3), xb3 = X(i3 + 1);
      if ((va >= 0) === (vb2 >= 0)) drawScoreSeg(xa2, va, xb3, vb2);
      else {
        var t = va / (va - vb2), xm = xa2 + (xb3 - xa2) * t;
        drawScoreSeg(xa2, va, xm, 0); drawScoreSeg(xm, 0, xb3, vb2);
      }
    }
    g.lineCap = 'butt'; g.lineJoin = 'miter';

    // 当前读数点与右侧徽标：徽标左边缘与参照线文字同一列（kx+7），不再单独右移一段。
    if (fin(pv)) {
      var xp = X(pi), yp = sy(pv), colp = pv >= 0 ? C.up : C.down;
      g.fillStyle = PANE_BG; g.beginPath(); g.arc(xp, yp, 4.6, 0, Math.PI * 2); g.fill();
      g.fillStyle = colp; g.beginPath(); g.arc(xp, yp, 2.8, 0, Math.PI * 2); g.fill();
      if (badge && badge.x + badge.w < W - 4) {
        g.font = '600 9px ' + CH_FONT;
        g.fillStyle = colp; g.beginPath();
        if (g.roundRect) g.roundRect(badge.x, badge.y - 8, badge.w, 16, 8); else g.rect(badge.x, badge.y - 8, badge.w, 16);
        g.fill();
        g.fillStyle = '#171719'; g.textAlign = 'center'; g.fillText(badge.tag, badge.x + badge.w / 2, badge.y + 3); g.textAlign = 'left';
      }
    }

    // 标题行：第一行放「名称 + 核心评分 + 触发信号胶囊 / 方向结论」；第二行放紧凑的辅助上下文
    var hx = pL; var hy = waveTop + (MOBILE ? 15 : 15);
    paneTitle(g, '波段信号灯', hx, hy); hx += g.measureText('波段信号灯').width + 9;
    if (fin(pv)) {
      var col2 = pv >= 0 ? C.up : C.down, tag2 = (pv > 0 ? '+' : '') + pv.toFixed(0);
      g.font = '700 12px ' + CH_FONT; g.fillStyle = col2; g.fillText(tag2, hx, hy); hx += g.measureText(tag2).width + 6;
      if (!MOBILE) {
        g.font = '10px ' + CH_FONT; g.fillStyle = '#989AA1'; var typ = pv >= 0 ? '买入评分' : '卖出压力'; g.fillText(typ, hx, hy); hx += g.measureText(typ).width + 12;
      }
    } else {
      g.font = '10px ' + CH_FONT; g.fillStyle = '#777980'; g.fillText('指标预热中', hx, hy); hx += g.measureText('指标预热中').width + 10;
    }
    if (MOBILE) {
      // 槽位 1（左）：核心状态结论紧跟在分数后；槽位 2（右）：仅在触发信号时亮出统一胶囊
      if (fin(pv)) {
        var dirTxt = pv >= 62 ? '偏强' : pv >= 0 ? '偏多' : pv <= -60 ? '高风险' : '卖出压力';
        var dirCol = pv >= 62 ? '#ff8a80' : pv >= 0 ? '#98989f' : '#32d74b';
        g.font = '600 10.5px ' + CH_FONT; g.fillStyle = dirCol; g.fillText(dirTxt, hx, hy);
        hx += g.measureText(dirTxt).width + 6;
      }
      var sigPill = (P && P.main && P.main[pi]) ? ['主升共振', 'bull', 'mainRise']
        : (P && P.trueBottom && P.trueBottom[pi]) ? ['真底反转', 'bull', 'trueBottom']
        : (P && P.res1 && P.res1[pi]) ? ['副图1共振', 'bull', 'res1']
        : (IN && IN.enhanced && IN.enhanced[pi]) ? ['增强出击', 'bull', 'enhanced']
        : (IN && IN.strike && IN.strike[pi]) ? ['底部出击', 'bull', 'strike']
        : (IN && IN.kdjDown && IN.kdjDown[pi]) ? ['KDJ死叉', 'bear', 'dead']
        : (IN && IN.kdjUp && IN.kdjUp[pi]) ? ['KDJ金叉', 'bull', 'gold']
        : null;
      if (sigPill) panePill(g, sigPill[0], pR, hy, sigPill[1], sigPill[2], hx + 4);
      // 槽位 3（第二行左）：紧凑低调的辅助读数
      var segs = [];
      if (fin(kv) && fin(dv)) {
        var state = kdjState(kv, dv).split(' · ')[0];
        segs.push({ t: 'K' + kv.toFixed(0) + ' D' + dv.toFixed(0), c: '#8e8e93' });
        segs.push({ t: state, c: '#8e8e93' });
      }
      if (fin(phase)) segs.push({ t: '阶段 ' + phase.toFixed(0), c: '#8e8e93' });
      paneSubLine(g, segs, pL, waveTop + 28, pR);
    } else {
      if (fin(phase)) {
        var t3 = '阶段 ' + phase.toFixed(0); g.font = '10px ' + CH_FONT; g.fillStyle = '#8F9097';
        if (hx + g.measureText(t3).width < kx - 6) { g.fillText(t3, hx, hy); hx += g.measureText(t3).width + 10; }
      }
      if (fin(kv) && fin(dv)) {
        var t4 = 'K ' + kv.toFixed(0) + '  D ' + dv.toFixed(0) + ' · ' + kdjState(kv, dv);
        var zone = kdjState(kv, dv), zoneColor = (zone.indexOf('高压') >= 0 || zone.indexOf('高位') >= 0) ? '#D28B83' : (zone.indexOf('低压') >= 0 || zone.indexOf('低位') >= 0) ? '#79AFC5' : kv > dv ? C.up : C.down;
        g.font = '10px ' + CH_FONT; g.fillStyle = zoneColor;
        if (hx + g.measureText(t4).width < kx - 6) { g.fillText(t4, hx, hy); hx += g.measureText(t4).width + 10; }
      }
      var activeSignals = [];
      if (P && P.main && P.main[pi]) activeSignals.push(['主升共振', GLYPH.mainRise.color]);
      else if (P && P.trueBottom && P.trueBottom[pi]) activeSignals.push(['真底反转', GLYPH.trueBottom.color]);
      if (P && P.res1 && P.res1[pi]) activeSignals.push(['副图1共振', GLYPH.res1.color]);
      activeSignals.forEach(function (pair) {
        var tt = pair[0], cc = pair[1];
        g.font = '10px ' + CH_FONT; var w2 = g.measureText(tt).width;
        if (hx + w2 + 8 < kx - 5) { g.fillStyle = cc; g.fillText(tt, hx, hy); hx += w2 + 10; }
      });
    }

    /* 底部事件带：四行，从上到下＝信号 / 阶段 / 共振 / 量能。
       最上面一行专门放两个最高级别信号：黄色钻石＝主升共振，紫色圆点＝真底反转。
       它们原来以竖柱形式散落在评分区里，既压住 KDJ 色带，也很难被认成「事件」；
       挪到独立一行后，扫一眼这一行就知道哪些 K 线触发了强信号。 */
    var sTop = plotBottom, cy = [0, 1, 2, 3].map(function (j) { return sTop + laneH * (j + .5); });
    var bwid = Math.max(1.2, bw * .56);
    /* 事件带符号尺寸统一按「视觉半径」给：gS 是阶段 / 共振行的基准，sigR 是信号行（钻石 / 圆点）。
       形状之间的光学差由 GLYPH_OPT 补偿，所以这里不再给圆形单独放大、也不给三角单独缩小；
       以前圆点撑满整行、三角缩成一点，是因为两者共用了一个像素半径。 */
    var gS = clamp(laneH * .30, 2.4, 3.6);
    var sigR = clamp(laneH * .36, 2.8, 4.4);
    var laneFont = laneH >= 13 ? 9 : laneH >= 10 ? 8 : 7;
    g.font = laneFont + 'px ' + CH_FONT; g.fillStyle = '#82848B';
    if (!MOBILE) ['信号', '阶段', '共振', '量能'].forEach(function (t, j) { g.fillText(t, kx + 7, cy[j] + 3); });
    if (P) for (var i4 = v0; i4 <= v1; i4++) {
      var x4 = X(i4);
      if (P.main && P.main[i4]) drawGlyph(g, 'mainRise', x4, cy[0], sigR);
      else if (P.trueBottom && P.trueBottom[i4]) drawGlyph(g, 'trueBottom', x4, cy[0], sigR);
    }
    if (IN) for (var i5 = v0; i5 <= v1; i5++) {
      var x5 = X(i5);
      if (IN.warning && IN.warning[i5]) drawGlyph(g, 'warn', x5, cy[1], laneH * .36, bwid);
      else if (IN.extremeHigh && IN.extremeHigh[i5]) drawGlyph(g, 'hot', x5, cy[1], laneH * .36, bwid);
      if (IN.strike && IN.strike[i5]) drawGlyph(g, 'strike', x5, cy[1], gS);
      if (IN.enhanced && IN.enhanced[i5]) drawGlyph(g, 'enhanced', x5, cy[1], gS);
      if (P && P.res1 && P.res1[i5]) drawGlyph(g, 'res1', x5, cy[2], gS, bwid);
      else if (IN.platformBreak && IN.platformBreak[i5]) drawGlyph(g, 'brk', x5, cy[2], gS * .82);
      if (st.indVolumeAvailable) {
        if (IN.volExpand && IN.volExpand[i5]) drawGlyph(g, 'volUp', x5, cy[3], laneH * .34, bwid);
        else if (IN.volShrink && IN.volShrink[i5]) drawGlyph(g, 'volDown', x5, cy[3], laneH * .34, bwid);
        if (IN.lowVolume && IN.lowVolume[i5]) drawGlyph(g, 'lowVol', x5, cy[3], gS * .9);
      }
    }
    g.restore();
  }

  /* ============================================================
     副图 4 · BOLL(20,2) —— 以下整段与 06-chart.js 1040–1127 行一致
     V = { W,L,kx,pL,pR,boxPad,MOBILE,bw,v0,v1,X,pi,bollTop,bollBottom,st,K }
     ============================================================ */
  function drawBoll(g, V) {
    var L = V.L, kx = V.kx, pL = V.pL, pR = V.pR, boxPad = V.boxPad,
      MOBILE = V.MOBILE, bw = V.bw, v0 = V.v0, v1 = V.v1, X = V.X, pi = V.pi,
      bollTop = V.bollTop, bollBottom = V.bollBottom, st = V.st, K = V.K;
    PANE_BG = (R.Palette && R.Palette.surface) || '#1C1C1E';
    var B = st.boll, FF = CH_FONT, YEL = '#ffd60a', CYA = '#64d2ff', PUR = '#bf5af2';
    g.save(); paneBox(g, L, kx, bollTop, bollBottom, boxPad);
    var sg = B ? B.sig[pi] : null;
    var hx = pL; var hy = bollTop + (MOBILE ? 15 : 14);
    paneTitle(g, 'BOLL(20,2)', hx, hy); hx += g.measureText('BOLL(20,2)').width + 10;
    if (B && fin(B.mid[pi])) {
      g.font = '10px ' + FF;
      if (MOBILE) {
        /* 槽位 1（左）：通道位置 + 开口状态永远在左侧；槽位 2（右）：仅在触发 B/S 信号时亮出统一胶囊 */
        var pb = B.pb[pi], sl = B.slope(pi), rank = B.bwRank[pi], exp = fin(B.bw[pi - 3]) && B.bw[pi] > B.bw[pi - 3] * 1.08;
        var posTxt = pb > .9 ? '上轨附近' : pb < .1 ? '下轨附近' : (K[pi].c >= B.mid[pi] ? '中轨上方' : '中轨下方');
        var chTxt = rank <= .2 ? '缩口' : exp && sl > .004 ? '开口向上' : exp && sl < -.004 ? '开口向下' : sl > .004 ? '偏强' : sl < -.004 ? '偏弱' : '走平';
        var chCol = (K[pi].c >= B.mid[pi] && sl >= 0) ? '#ff8a80' : (K[pi].c < B.mid[pi] && sl < 0) ? '#32d74b' : '#98989f';
        var stateTxt = posTxt + ' · ' + chTxt;
        g.font = '600 10.5px ' + FF; g.fillStyle = chCol; g.fillText(stateTxt, hx, hy);
        hx += g.measureText(stateTxt).width + 6;
        var strong = sg && Math.abs(sg.w) >= 20;
        if (strong) {
          var buy = sg.side === 'buy', key = buy ? 'buy' : 'sell', tx = (buy ? 'B · ' : 'S · ') + sg.name;
          panePill(g, tx, pR, hy, buy ? 'bull' : 'bear', key, hx + 4);
        }
        paneSubLine(g, [
          { t: 'UP ' + B.up[pi].toFixed(2), c: '#8e8e93' },
          { t: 'MB ' + B.mid[pi].toFixed(2), c: '#8e8e93' },
          { t: 'DN ' + B.dn[pi].toFixed(2), c: '#8e8e93' }
        ], pL, bollTop + 28, pR);
      } else {
        [['UP', B.up[pi], YEL], ['MB', B.mid[pi], CYA], ['DN', B.dn[pi], PUR]].forEach(function (row) {
          var tx4 = row[0] + ' ' + row[1].toFixed(2); g.fillStyle = row[2]; g.fillText(tx4, hx, hy); hx += g.measureText(tx4).width + 9;
        });
        if (sg && Math.abs(sg.w) >= 20) {
          var buy2 = sg.side === 'buy', key2 = buy2 ? 'buy' : 'sell', col2 = GLYPH[key2].color, tx2 = (buy2 ? 'B · ' : 'S · ') + sg.name;
          g.font = '600 10px ' + FF; var w2 = g.measureText(tx2).width + 22;
          if (hx + w2 < kx - 4) {
            g.fillStyle = col2; g.beginPath(); if (g.roundRect) g.roundRect(hx + 2, hy - 11, w2, 15, 7); else g.rect(hx + 2, hy - 11, w2, 15); g.fill();
            drawGlyph(g, key2, hx + 10, hy - 3.6, 3.1);
            g.fillStyle = '#fff'; g.fillText(tx2, hx + 16, hy);
          }
        }
      }
    } else { g.font = '10px ' + FF; g.fillStyle = '#6e6e73'; g.fillText('需要至少 20 根日K', hx, hy); }
    var pT = bollTop + (MOBILE ? 34 : 22), pB = bollBottom - (MOBILE ? 9 : 6);
    if (B && pB - pT > 20) {
      var l2 = Infinity, h2 = -Infinity;
      for (var i = v0; i <= v1; i++) {
        l2 = Math.min(l2, K[i].l, fin(B.dn[i]) ? B.dn[i] : Infinity);
        h2 = Math.max(h2, K[i].h, fin(B.up[i]) ? B.up[i] : -Infinity);
      }
      var pd = (h2 - l2) * .06 || .01; l2 -= pd; h2 += pd;
      var Y2 = function (p) { return pT + (h2 - p) / (h2 - l2) * (pB - pT); };
      // 通道填充
      g.fillStyle = 'rgba(100,210,255,.07)'; g.beginPath(); var run = false, first = -1;
      var flush = function (end) {
        if (!run) return;
        for (var j = end; j >= first; j--) g.lineTo(X(j), Y2(B.dn[j]));
        g.closePath(); g.fill(); g.beginPath(); run = false;
      };
      for (var i2 = v0; i2 <= v1; i2++) {
        if (fin(B.up[i2]) && fin(B.dn[i2])) { if (!run) { g.moveTo(X(i2), Y2(B.up[i2])); run = true; first = i2; } else g.lineTo(X(i2), Y2(B.up[i2])); }
        else flush(i2 - 1);
      }
      flush(v1);
      // 三轨
      [[B.up, YEL, 1.2], [B.mid, CYA, 1.4], [B.dn, PUR, 1.2]].forEach(function (row) { polyline(g, row[0], v0, v1, X, Y2, row[1], row[2]); });
      // 细 K 线
      for (var i3 = v0; i3 <= v1; i3++) {
        var k = K[i3], x = X(i3), c = k.c >= k.o ? '#ff453a' : '#30d158', bt = Y2(Math.max(k.o, k.c)), bb = Y2(Math.min(k.o, k.c));
        g.strokeStyle = c; g.fillStyle = c; g.lineWidth = 1; g.beginPath(); g.moveTo(x, Y2(k.h)); g.lineTo(x, Y2(k.l)); g.stroke();
        g.fillRect(x - Math.max(.7, bw * .26), bt, Math.max(1.2, bw * .52), Math.max(1, bb - bt));
      }
      // 买卖标记：收敛尺寸 + 暗底描边 + 2D 碰撞检测，避免 B/S 字母与相邻三角压叠
      var placedBoll = [];
      var hitBoll = function (x, y, w, h) { return placedBoll.some(function (q) { return Math.abs(x - q.x) < (w + q.w) / 2 + 2 && Math.abs(y - q.y) < (h + q.h) / 2 + 1; }); };
      var evs = [];
      for (var i4 = v0; i4 <= v1; i4++) {
        var e = B.sig[i4]; if (!e || Math.abs(e.w) < 20) continue;
        var buy3 = e.side === 'buy', key3 = buy3 ? 'buy' : 'sell', strong3 = Math.abs(e.w) >= 34;
        var s2 = strong3 ? clamp(bw * .50, 2.4, 3.6) : clamp(bw * .40, 2.0, 2.8), x4 = X(i4);
        var y4 = buy3 ? Math.min(Y2(K[i4].l) + s2 + 3, pB - s2 - 4) : Math.max(Y2(K[i4].h) - s2 - 3, pT + s2 + 4);
        drawGlyph(g, key3, x4, y4, s2, null, PANE_BG);
        placedBoll.push({ x: x4, y: y4, w: s2 * 2.2, h: s2 * 2 });
        if (strong3 && bw >= 4.2) evs.push({ x: x4, y: y4, s2: s2, buy: buy3, key: key3 });
      }
      g.font = '700 9.5px ' + FF; g.textAlign = 'center';
      evs.forEach(function (ev) {
        var ly = ev.buy ? ev.y + ev.s2 + 10 : ev.y - ev.s2 - 4;
        if (ly > pB - 3) ly = ev.y - ev.s2 - 4;
        if (ly < pT + 9) ly = ev.y + ev.s2 + 10;
        ly = clamp(ly, pT + 9, pB - 3);
        if (hitBoll(ev.x, ly - 3, 9, 10)) return;
        placedBoll.push({ x: ev.x, y: ly - 3, w: 9, h: 10 });
        g.lineWidth = 2.5; g.strokeStyle = PANE_BG; g.lineJoin = 'round'; g.strokeText(ev.buy ? 'B' : 'S', ev.x, ly);
        g.fillStyle = GLYPH[ev.key].color; g.fillText(ev.buy ? 'B' : 'S', ev.x, ly);
      });
      g.textAlign = 'left'; g.lineJoin = 'miter';
      if (!MOBILE) { g.font = '9px ' + FF; g.fillStyle = '#6e6e73'; g.textAlign = 'left'; g.fillText(h2.toFixed(2), kx + 7, pT + 8); g.fillText(l2.toFixed(2), kx + 7, pB); }
    }
    g.font = '11px ' + CH_FONT; g.textAlign = 'left';
    g.restore();
  }

  R.KlinePanes = {
    drawWave: drawWave,
    drawBoll: drawBoll,
    GLYPH: GLYPH,
    GLYPH_OPT: GLYPH_OPT,
    drawGlyph: drawGlyph,
    CH_FONT: CH_FONT
  };
})(window.Radar);
