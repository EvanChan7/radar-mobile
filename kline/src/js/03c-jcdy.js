/* ============================================================
 * chip_lab · jcdy
 * 文件：src/js/03c-jcdy.js
 * 职责：经传多赢（jcdy）主图「智眼」与 5 个副图指标计算引擎
 *       （主力净买额 / 捕捞季节 / 主力状态F / 水手突破F / 主力控盘(自制)）
 * 依赖：01-core（st、clamp）、03b-huiyan（hyMA、hyLLV、hyHHV、hyForcast、hyBarsLast、hyCross）
 * 导出（全局）：calcZhiyan, calcJcdySubs, calcJcdyNetBuy
 * ============================================================ */
'use strict';

function jcdyEMA(arr, n) {
  const out = new Array(arr.length).fill(NaN);
  const k = 2 / (n + 1);
  let prev = NaN;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (!Number.isFinite(v)) continue;
    prev = Number.isFinite(prev) ? v * k + prev * (1 - k) : v;
    out[i] = prev;
  }
  return out;
}

function jcdySUM(arr, n) {
  const out = new Array(arr.length).fill(NaN);
  for (let i = n - 1; i < arr.length; i++) {
    let s = 0, ok = true;
    for (let j = i - n + 1; j <= i; j++) {
      if (!Number.isFinite(arr[j])) { ok = false; break; }
      s += arr[j];
    }
    if (ok) out[i] = s;
  }
  return out;
}

/* ==================== 主图 · 智眼 (01_主图_全叠加.txt) ==================== */
function calcZhiyan(K) {
  const n = K.length;
  const C = K.map(k => k.c), O = K.map(k => k.o), H = K.map(k => k.h), L = K.map(k => k.l);
  const hhvC10 = hyHHV(C, 10), llvC10 = hyLLV(C, 10), llvL7 = hyLLV(L, 7);

  const BB10 = new Array(n).fill(false);
  const CC10 = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(hhvC10[i]) && C[i] === hhvC10[i]) BB10[i] = true;
    if ((Number.isFinite(llvC10[i]) && C[i] === llvC10[i]) ||
        (O[i] > 0 && C[i] / O[i] < 0.96 && Number.isFinite(llvL7[i]) && L[i] === llvL7[i])) {
      CC10[i] = true;
    }
  }
  const refBB = BB10.map((_, i) => i > 0 ? BB10[i - 1] : false);
  const refCC = CC10.map((_, i) => i > 0 ? CC10[i - 1] : false);

  const kup = new Array(n).fill(false);
  const kdn = new Array(n).fill(false);
  const bPoint = new Array(n).fill(false);
  const sPoint = new Array(n).fill(false);
  const zt1 = new Array(n).fill(false);
  const zt2 = new Array(n).fill(false);

  for (let i = 0; i < n; i++) {
    const blb = hyBarsLast(refBB, i);
    const blc = hyBarsLast(refCC, i);
    const tsdn = blb > blc ? 0 : 1;
    const bp = BB10[i] && blb > blc;
    const sp = CC10[i] && blc > blb;
    bPoint[i] = bp;
    sPoint[i] = sp;
    kdn[i] = tsdn === 0 || (sp && !bp);
    kup[i] = bp || (tsdn === 1 && !sp);
    if (i > 0) {
      const pc = C[i - 1];
      if (C[i] === H[i]) {
        if (C[i] > pc * 1.2 - 0.01) zt2[i] = true;
        else if (C[i] >= pc * 1.1 - 0.01 && C[i] <= pc * 1.1 + 0.01) zt1[i] = true;
      }
    }
  }

  const ma3 = hyMA(C, 3), ma6 = hyMA(C, 6), ma12 = hyMA(C, 12), ma24 = hyMA(C, 24);
  const duoKong = C.map((_, i) => (ma3[i] + ma6[i] + ma12[i] + ma24[i]) / 4);
  const niuLine = hyForcast(hyLLV(C.map(c => c * 1.1), 21), 2);
  const xiongLine = hyForcast(hyHHV(C.map(c => c * 0.9), 21), 2);

  // HHJSJDA / HHJSJDB / HHJSJDC (跳过 REF(HHJSJDA, 19)，分母 210，乘 0.995)
  const hhjA = K.map(k => (3 * k.c + k.o + k.l + k.h) / 6);
  const hhjB = new Array(n).fill(NaN);
  for (let i = 20; i < n; i++) {
    let sum = hhjA[i - 20];
    for (let w = 20, off = 0; w >= 2; w--, off++) {
      sum += w * hhjA[i - off];
    }
    hhjB[i] = (sum / 210) * 0.995;
  }
  const hhjC = hyMA(hhjB, 5);
  const bias = C.map((c, i) => Number.isFinite(hhjB[i]) && hhjB[i] > 0 ? (c / hhjB[i] - 1) * 100 : NaN);

  return { valid: n >= 10, kup, kdn, bPoint, sPoint, zt1, zt2, duoKong, niuLine, xiongLine, hhjB, hhjC, bias };
}

/* ==================== 副图 5 · 主力净买额 (含暗盘主力资金口径) ==================== */
function calcJcdyNetBuy(K, flowMap, darkMap) {
  const n = K.length;
  const val = new Array(n).fill(NaN);
  const ratio = new Array(n).fill(NaN);
  const zt = new Array(n).fill(false);
  let hasAny = false;
  let hasDark = false;

  for (let i = 0; i < n; i++) {
    const k = K[i];
    if (i > 0) {
      const pc = K[i - 1].c;
      if (pc > 0 && ((k.c - pc) * 100 / pc) >= (10 - 0.01 * 100 / pc)) zt[i] = true;
    }
    if (isMinutePeriod()) continue;
    const dKey = k.d.slice(0, 10);
    const dm = darkMap ? darkMap.get(dKey) : undefined;
    const f = flowMap ? flowMap.get(dKey) : undefined;
    const yuan = Number.isFinite(dm) ? dm : (f && Number.isFinite(f.main) ? f.main : NaN);
    if (!Number.isFinite(yuan)) continue;
    if (Number.isFinite(dm)) hasDark = true;
    hasAny = true;
    const wan = yuan / 1e4;
    val[i] = wan;
    if (Number.isFinite(k.amount) && k.amount > 0) {
      ratio[i] = (wan / (k.amount / 1e4)) * 100;
    } else if (!Number.isFinite(dm) && f && Number.isFinite(f.mainPct)) {
      ratio[i] = f.mainPct;
    }
  }
  return { hasAny, hasDark, val, ratio, zt };
}

/* ==================== 副图 6 · 捕捞季节 (03_副图_捕捞季节.txt) ==================== */
function calcFishing(K) {
  const n = K.length;
  const wy1 = K.map(k => (2 * k.c + k.h + k.l) / 4);
  const wy2 = jcdyEMA(wy1, 3);
  const wy3 = jcdyEMA(wy2, 3);
  const wy4 = jcdyEMA(wy3, 3);

  const xys0 = new Array(n).fill(NaN);
  for (let i = 1; i < n; i++) {
    if (Number.isFinite(wy4[i]) && Number.isFinite(wy4[i - 1]) && wy4[i - 1] !== 0) {
      xys0[i] = (wy4[i] - wy4[i - 1]) / wy4[i - 1] * 159.5;
    }
  }
  const x1 = hyMA(xys0, 2);
  const x2 = xys0.slice();

  const vols = K.map(k => k.v);
  const amts = K.map(k => Number.isFinite(k.amount) && k.amount > 0 ? k.amount : NaN);
  const ssrcjl = jcdyEMA(vols, 13);
  const ssrcje = jcdyEMA(amts, 13);
  const cys13 = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(ssrcje[i]) && Number.isFinite(ssrcjl[i]) && ssrcjl[i] > 0) {
      const bj = ssrcje[i] / ssrcjl[i] / 100;
      if (bj > 0) cys13[i] = (K[i].c - bj) / bj * 100;
    }
  }
  // VOL/CAPITAL*100 即换手率 (%)
  const hslArr = K.map(k => Number.isFinite(k.hsl) ? k.hsl : NaN);
  const xyshsl = jcdyEMA(hslArr, 13);

  const colorCount = new Array(n).fill(0);
  const goldCross = new Array(n).fill(false);
  const deathCross = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(cys13[i]) && cys13[i] > 5 && Number.isFinite(xyshsl[i])) {
      let cnt = 0;
      if (xyshsl[i] > 6.1) cnt++;
      if (xyshsl[i] > 3.8) cnt++;
      if (xyshsl[i] > 2.1) cnt++;
      if (xyshsl[i] > 1.8) cnt++;
      colorCount[i] = cnt;
    }
    deathCross[i] = hyCross(x1, x2, i);
    goldCross[i] = hyCross(x2, x1, i);
  }
  return { xys0, x1, x2, cys13, xyshsl, colorCount, goldCross, deathCross };
}

/* ==================== 副图 7 · 水手突破F (04_副图_水手突破F.txt) ==================== */
function calcSailor(K) {
  const n = K.length;
  const L = K.map(k => k.l), H = K.map(k => k.h);
  const maL20 = hyMA(L, 20), maH20 = hyMA(H, 20);
  const up = maL20.map(v => v * 1.2);
  const subUp = maL20.map(v => v * 1.1);
  const subDn = maH20.map(v => v * 0.9);
  const dn = maH20.map(v => v * 0.8);
  const strength = new Array(n).fill(2);

  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(up[i])) continue;
    const c = K[i].c;
    if (c > subUp[i]) strength[i] = c > up[i] ? 4 : 3;
    else if (c > subDn[i] && c < subUp[i]) strength[i] = 2;
    else if (c < dn[i]) strength[i] = 0;
    else strength[i] = 1;
  }
  return { up, subUp, subDn, dn, strength };
}

/* ==================== 副图 8 · 主力状态F (05_副图_主力状态F.txt) ==================== */
function calcMainState(K, indexMap) {
  const n = K.length;
  const C = K.map(k => k.c), O = K.map(k => k.o), H = K.map(k => k.h), L = K.map(k => k.l), V = K.map(k => k.v);
  const xa1 = new Array(n).fill(0), xa3 = new Array(n).fill(0), xa4 = new Array(n).fill(0);

  for (let i = 0; i < n; i++) {
    const o = O[i], c = C[i], h = H[i], l = L[i];
    if (c < o) xa1[i] = (c - o) / o;
    xa3[i] = c > o ? (o - l) / o : (c - l) / o;
    xa4[i] = c > o ? (h - c) / o : (h - o) / o;
  }

  const ma5 = hyMA(C, 5), ma20 = hyMA(C, 20), ma60 = hyMA(C, 60), ma240 = hyMA(C, 240);
  const maL20 = hyMA(L, 20);
  const xa9 = maL20.map(v => v * 1.1);
  const hhv21 = hyHHV(C, 21);
  const sumXa1_20 = jcdySUM(xa1, 20);
  const sumV480 = jcdySUM(V, 480);
  // XA_7:=IF(COUNT(CLOSE>0,250)<240,CAPITAL,SUM(VOL,480)/8);
  const turnRatio = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (i + 1 >= 240 && Number.isFinite(sumV480[i]) && sumV480[i] > 0) {
      turnRatio[i] = V[i] / (sumV480[i] / 8);
    } else if (Number.isFinite(K[i].hsl) && K[i].hsl > 0) {
      turnRatio[i] = K[i].hsl / 100;
    }
  }
  const maTurn20 = hyMA(turnRatio, 20);

  // 上证指数 INDEXC 对齐
  const idxC = new Array(n).fill(NaN);
  if (indexMap && indexMap.size) {
    for (let i = 0; i < n; i++) {
      const v = indexMap.get(K[i].d.slice(0, 10));
      if (Number.isFinite(v)) idxC[i] = v;
    }
  }
  const idxMa240 = hyMA(idxC, 240);
  const idxDev = idxC.map((v, i) => (Number.isFinite(v) && Number.isFinite(idxMa240[i]) && idxMa240[i] > 0) ? (v / idxMa240[i] - 1) : 0);
  const idxDevMa3 = hyMA(idxDev, 3);

  const condAbove20 = C.map((c, i) => Number.isFinite(ma20[i]) && c > ma20[i]);
  const condAbove60 = C.map((c, i) => Number.isFinite(ma60[i]) && c > ma60[i]);
  const condAboveXa9 = C.map((c, i) => Number.isFinite(xa9[i]) && c > xa9[i]);
  const condHhv21 = C.map((c, i) => Number.isFinite(hhv21[i]) && c === hhv21[i]);

  const shortAttack = new Array(n).fill(NaN);
  const midStrong = new Array(n).fill(NaN);
  const midControlRaw = new Array(n).fill(NaN);
  const shortOversold = new Array(n).fill(NaN);
  const midOversold = new Array(n).fill(NaN);

  for (let i = 0; i < n; i++) {
    // 短线上攻
    if (i > 0 && Number.isFinite(ma5[i]) && Number.isFinite(ma5[i - 1]) && ma5[i - 1] > 0 && Number.isFinite(ma20[i])) {
      const blXa9 = hyBarsLast(condAboveXa9, i);
      const blHhv = hyBarsLast(condHhv21, i);
      shortAttack[i] = (blXa9 < 4 && C[i] > ma5[i] && blHhv < 4)
        ? (ma5[i] - ma5[i - 1]) / ma5[i - 1] * 300
        : 0;
    }
    // 中线强势
    if (Number.isFinite(ma240[i]) && ma240[i] > 0) {
      const idxTerm = Number.isFinite(idxDevMa3[i]) ? idxDevMa3[i] : 0;
      const denom = 1 + (C[i] / ma240[i] - 1) - idxTerm;
      if (denom !== 0) {
        const xa12 = C[i] / denom;
        if (xa12 !== 0) midStrong[i] = (C[i] / xa12 - 1) * 50;
      }
      // 中线控盘原料
      if (Number.isFinite(sumXa1_20[i]) && Number.isFinite(maTurn20[i]) && maTurn20[i] > 0) {
        const excess = (C[i] - ma240[i]) / ma240[i] + sumXa1_20[i];
        midControlRaw[i] = (C[i] > ma240[i] && excess > 0) ? excess / maTurn20[i] / 2.5 : 0;
      } else {
        midControlRaw[i] = 0;
      }
    }
    // 短线超跌
    if (Number.isFinite(ma20[i])) {
      if (C[i] < ma20[i]) {
        const xa5 = Math.min(34, hyBarsLast(condAbove20, i));
        const refIdx = Math.max(0, i - xa5);
        const refC = C[refIdx];
        let s3 = 0, s4 = 0;
        for (let j = Math.max(0, i - xa5 + 1); j <= i; j++) { s3 += xa3[j]; s4 += xa4[j]; }
        shortOversold[i] = refC > 0 ? ((refC - C[i]) / refC + s3 - s4) * 20 : 0;
      } else {
        shortOversold[i] = 0;
      }
    }
    // 中线超跌
    if (Number.isFinite(ma60[i])) {
      const xa6 = Math.min(120, hyBarsLast(condAbove60, i));
      const refC6 = C[Math.max(0, i - xa6)];
      midOversold[i] = C[i] > 0 ? (refC6 - C[i]) / C[i] * 2 : 0;
    }
  }

  const midControl = hyMA(midControlRaw, 10);
  return { shortAttack, midStrong, midControl, shortOversold, midOversold };
}

/* ==================== 副图 9 · 主力控盘（自制）(06_副图_主力控盘.txt) ==================== */
function calcControl(K) {
  const n = K.length;
  const C = K.map(k => k.c), V = K.map(k => k.v);
  const x1 = K.map(k => k.c < k.o ? (k.c - k.o) / k.o : 0);
  const ma240 = hyMA(C, 240);
  const sumX1_20 = jcdySUM(x1, 20);
  const sumV480 = jcdySUM(V, 480);
  const turnRatio = K.map((k, i) => {
    if (i + 1 >= 240 && Number.isFinite(sumV480[i]) && sumV480[i] > 0) {
      return k.v / (sumV480[i] / 8);
    }
    return (Number.isFinite(k.hsl) && k.hsl > 0) ? k.hsl / 100 : NaN;
  });
  const maTurn20 = hyMA(turnRatio, 20);

  const raw = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(ma240[i]) || ma240[i] <= 0) continue;
    if (!Number.isFinite(sumX1_20[i]) || !Number.isFinite(maTurn20[i]) || maTurn20[i] <= 0) {
      raw[i] = 0;
      continue;
    }
    const excess = (C[i] - ma240[i]) / ma240[i] + sumX1_20[i];
    raw[i] = (C[i] > ma240[i] && excess > 0) ? excess / maTurn20[i] : 0;
  }
  const degree = hyMA(raw, 10).map(v => Number.isFinite(v) ? v * 10 : NaN);
  return { degree };
}

function jcdyWMA(arr, n) {
  const out = new Array(arr.length).fill(NaN);
  const m = Math.max(1, Math.floor(n));
  for (let i = m - 1; i < arr.length; i++) {
    let s = 0, ws = 0, ok = true;
    for (let j = 0; j < m; j++) {
      const v = arr[i - m + 1 + j];
      if (!Number.isFinite(v)) { ok = false; break; }
      const w = j + 1;
      s += v * w;
      ws += w;
    }
    if (ok && ws > 0) out[i] = s / ws;
  }
  return out;
}

/* ==================== 副图 10 · 累计主力净买额 (3日累计，含暗盘口径) ==================== */
function calcCumNetBuy(K, flowMap, darkMap) {
  const nb = calcJcdyNetBuy(K, flowMap, darkMap);
  const n = K.length;
  const sum3 = new Array(n).fill(NaN);
  let hasAny = false;
  for (let i = 0; i < n; i++) {
    let s = 0, cnt = 0;
    for (let j = Math.max(0, i - 2); j <= i; j++) {
      if (Number.isFinite(nb.val[j])) { s += nb.val[j]; cnt++; }
    }
    if (cnt > 0) { sum3[i] = s; hasAny = true; }
  }
  return { hasAny, hasDark: nb.hasDark, val: sum3 };
}

/* ==================== 副图 11 · 神龙筹码 ==================== */
function calcDragonChip(K) {
  const n = K.length;
  const wHi = new Array(n).fill(NaN);
  const wLo = new Array(n).fill(NaN);
  const useSnap = !!(st.chipAvailable && st.snap && st.mn > 0 && st.r > 0);

  const winnerAt = (i, p) => {
    if (useSnap) {
      const N = st.N, off = i * N, s = st.snap;
      let tot = 0, win = 0;
      for (let j = 0; j < N; j++) {
        const w = s[off + j];
        tot += w;
        if (st.mn * Math.exp(st.r * (j + 0.5)) <= p) win += w;
      }
      return tot > 0 ? (win / tot) * 100 : 50;
    }
    const loI = Math.max(0, i - 59);
    let tot = 0, win = 0;
    for (let j = loI; j <= i; j++) {
      const w = K[j].v > 0 ? K[j].v : 1;
      tot += w;
      if (K[j].c <= p) win += w;
    }
    return tot > 0 ? (win / tot) * 100 : 50;
  };

  for (let i = 0; i < n; i++) {
    wHi[i] = winnerAt(i, K[i].c * 1.1);
    wLo[i] = winnerAt(i, K[i].c * 0.9);
  }
  const maHi = hyMA(wHi, 5);
  const profit = hyMA(wLo, 5); // 平均获利
  const trapped = maHi.map(v => Number.isFinite(v) ? Math.max(0, 100 - v) : NaN); // 平均套牢
  const floating = maHi.map((v, i) => (Number.isFinite(v) && Number.isFinite(profit[i])) ? Math.max(0, v - profit[i]) : NaN); // 平均浮动
  return { maHi, profit, trapped, floating };
}

/* ==================== 副图 12 · 神龙波段 ==================== */
function calcDragonBand(K) {
  const n = K.length;
  const C = K.map(k => k.c), V = K.map(k => k.v);
  const vma10 = hyMA(V, 10);
  const prct1 = jcdyWMA(C, 4).map((v, i) => v * 2 - jcdyWMA(C, 9)[i]);
  const prcs1 = jcdyWMA(prct1, 3);
  const wma18 = jcdyWMA(prcs1, 18), wma36 = jcdyWMA(prcs1, 36);
  const prct2 = wma18.map((v, i) => v * 2 - wma36[i]);
  const prcs2 = jcdyWMA(prct2, 6);
  const strength = prcs1.map((v, i) => v - prcs2[i]);
  const volBoost = strength.map((v, i) => Number.isFinite(v) && v > 0 && Number.isFinite(vma10[i]) && V[i] > vma10[i]);
  return { strength, volBoost };
}

function calcJcdySubs(K, indexMap) {
  return {
    fishing: calcFishing(K),
    mainState: calcMainState(K, indexMap),
    sailor: calcSailor(K),
    control: calcControl(K),
    dragonChip: calcDragonChip(K),
    dragonBand: calcDragonBand(K)
  };
}
