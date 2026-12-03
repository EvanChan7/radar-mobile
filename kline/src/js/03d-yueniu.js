/* ============================================================
 * chip_lab · yueniu
 * 文件：src/js/03d-yueniu.js
 * 职责：约牛指标体系计算引擎
 *       - 主图：「长盈」（09_趋势长盈12_安全修复版）
 *       - 8个副图：四维共振 / 黄金筹码 / 多空决策 / 冰火量能 /
 *                 钱龙短线 / 多空区间能量线 / 分时成交额分层(四宫格/累计曲线)
 * 依赖：01-core、03b-huiyan、03c-jcdy
 * 导出（全局）：calcChangying, calcYueniuSubs
 * ============================================================ */
'use strict';

function ynSMA(arr, n, m) {
  const out = new Array(arr.length).fill(NaN);
  let prev = NaN;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (!Number.isFinite(v)) continue;
    prev = Number.isFinite(prev) ? (m * v + (n - m) * prev) / n : v;
    out[i] = prev;
  }
  return out;
}

function ynSLOPE(arr, n) {
  const out = new Array(arr.length).fill(NaN);
  const meanX = (n - 1) / 2;
  let sumXX = 0;
  for (let j = 0; j < n; j++) sumXX += (j - meanX) * (j - meanX);
  for (let i = n - 1; i < arr.length; i++) {
    let sumY = 0, ok = true;
    for (let j = 0; j < n; j++) {
      const v = arr[i - n + 1 + j];
      if (!Number.isFinite(v)) { ok = false; break; }
      sumY += v;
    }
    if (!ok) continue;
    const meanY = sumY / n;
    let num = 0;
    for (let j = 0; j < n; j++) {
      num += (j - meanX) * (arr[i - n + 1 + j] - meanY);
    }
    out[i] = sumXX > 0 ? num / sumXX : 0;
  }
  return out;
}

function ynDMA(arr, a) {
  const out = new Array(arr.length).fill(NaN);
  let prev = NaN;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (!Number.isFinite(v)) continue;
    prev = Number.isFinite(prev) ? (a * v + (1 - a) * prev) : v;
    out[i] = prev;
  }
  return out;
}

function ynCOUNT(condArr, n, i) {
  const start = n > 0 ? Math.max(0, i - n + 1) : 0;
  let c = 0;
  for (let j = start; j <= i; j++) if (condArr[j]) c++;
  return c;
}

function ynEXIST(condArr, n, i) {
  return ynCOUNT(condArr, n, i) >= 1;
}

function ynBARSLAST(condArr) {
  const out = new Array(condArr.length).fill(NaN);
  let last = -1;
  for (let i = 0; i < condArr.length; i++) {
    if (condArr[i]) last = i;
    out[i] = last >= 0 ? (i - last) : NaN;
  }
  return out;
}

function ynCross(a, b) {
  const n = a.length, out = new Array(n).fill(false);
  for (let i = 1; i < n; i++) {
    out[i] = hyCross(a, b, i);
  }
  return out;
}

/* ==================== 共享状态机：趋势长盈12 & 四维共振 ==================== */
function calcChangyingCore(K) {
  const n = K.length;
  const C = K.map(k => k.c), O = K.map(k => k.o), H = K.map(k => k.h), L = K.map(k => k.l), V = K.map(k => k.v);
  const dayLock = K.map(k => !isMinutePeriod() && k.c > 0 && k.v > 0);
  const ma30 = hyMA(C, 30), ma72 = hyMA(C, 72);
  const down75 = new Array(n).fill(NaN), down71 = new Array(n).fill(NaN), down68 = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(ma30[i]) && Number.isFinite(ma72[i])) {
      const g = (ma30[i] + ma72[i]) / 2;
      down75[i] = g * 0.75;
      down71[i] = g * 0.71;
      down68[i] = g * 0.68;
    }
  }

  const var1 = jcdyEMA(jcdyEMA(C, 9), 9);
  const zijin = jcdyEMA(jcdyEMA(C, 8), 8);
  const kongpan = new Array(n).fill(0), zijinLift = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    if (Number.isFinite(var1[i]) && Number.isFinite(var1[i - 1]) && Math.abs(var1[i - 1]) > 0) {
      kongpan[i] = (var1[i] / var1[i - 1] - 1) * 1000;
    }
    if (Number.isFinite(zijin[i]) && Number.isFinite(zijin[i - 1]) && Math.abs(zijin[i - 1]) > 0) {
      zijinLift[i] = (zijin[i] / zijin[i - 1] - 1) * 1000;
    }
  }

  const buyLine = jcdyEMA(C, 3);
  const slope22 = ynSLOPE(C, 22);
  const sellRaw = slope22.map((s, i) => Number.isFinite(s) ? s * 20 + C[i] : NaN);
  const sellLine = jcdyEMA(sellRaw, 54);
  const BU1 = ynCross(buyLine, sellLine);
  const SEL1 = ynCross(sellLine, buyLine);
  const liftCrossUp = ynCross(zijinLift, new Array(n).fill(0));
  const kpCrossUp = ynCross(kongpan, new Array(n).fill(0));
  const kpCrossDn = ynCross(new Array(n).fill(0), kongpan);

  const BU2 = new Array(n).fill(false), BU = new Array(n).fill(false), SEL = new Array(n).fill(false);
  let lastSel1 = -1, lastBu = -1;
  for (let i = 0; i < n; i++) {
    if (SEL1[i]) lastSel1 = i;
    const spanSel1 = lastSel1 >= 0 ? (i - lastSel1 + 1) : (i + 1);
    const hasZhuang = zijinLift[i] > 0;
    let cntBu1NoZhuang = 0;
    for (let j = Math.max(0, i - spanSel1 + 1); j <= i; j++) {
      if (BU1[j] && zijinLift[j] <= 0) cntBu1NoZhuang++;
    }
    if (BU1[i] && hasZhuang) BU2[i] = true;
    else if (cntBu1NoZhuang === 1 && liftCrossUp[i]) BU2[i] = true;

    let cntBu2 = 0;
    for (let j = Math.max(0, i - spanSel1 + 1); j <= i; j++) if (BU2[j]) cntBu2++;
    BU[i] = BU2[i] && cntBu2 === 1;
    if (BU[i]) lastBu = i;

    const spanBu = lastBu >= 0 ? (i - lastBu + 1) : (i + 1);
    let cntSel1 = 0;
    for (let j = Math.max(0, i - spanBu + 1); j <= i; j++) if (SEL1[j]) cntSel1++;
    SEL[i] = SEL1[i] && cntSel1 === 1;
  }

  const stopCond = new Array(n).fill(false), SELNEW = new Array(n).fill(false);
  const reBuy = new Array(n).fill(false), BUNEW2 = new Array(n).fill(false);
  const reStop = new Array(n).fill(false), reSell = new Array(n).fill(false), SELNEW2 = new Array(n).fill(false);
  const BUNEW3 = new Array(n).fill(false), SELNEW3 = new Array(n).fill(false);

  lastBu = -1;
  let lastReBuy = -1, lastBuNew2 = -1, lastSelNew2 = -1, lastBuNew3 = -1, lastSelNew3 = -1;
  let reStopSum = 0;
  for (let i = 0; i < n; i++) {
    if (BU[i]) lastBu = i;
    const entryO = lastBu >= 0 ? O[lastBu] : NaN;
    const spanBu = lastBu >= 0 ? (i - lastBu + 1) : (i + 1);
    const cntBu = ynCOUNT(BU, spanBu, i), cntSel = ynCOUNT(SEL, spanBu, i);
    stopCond[i] = (entryO > 0 && C[i] / entryO < 0.93) && cntBu === 1 && cntSel === 0;

    const cntStop = ynCOUNT(stopCond, spanBu, i);
    if (stopCond[i] && cntStop === 1) SELNEW[i] = true;
    else if (SEL[i] && cntStop === 0) SELNEW[i] = true;

    const recentBuyO = lastBu >= 0 ? O[lastBu] : NaN;
    const prevCrossRe = i > 0 && recentBuyO > 0 && C[i - 1] <= 0.965 * recentBuyO && C[i] > 0.965 * recentBuyO;
    reBuy[i] = cntStop >= 1 && lastBu >= 0 && prevCrossRe;
    const notSame1 = !(reBuy[i] && SELNEW[i]);
    BUNEW2[i] = ((BU[i] && !SELNEW[i]) || reBuy[i]) && notSame1;
    if (BUNEW2[i]) lastBuNew2 = i;

    if (reBuy[i]) lastReBuy = i;
    const reEntryO = lastReBuy >= 0 ? O[lastReBuy] : NaN;
    const spanRe = lastReBuy >= 0 ? (i - lastReBuy + 1) : (i + 1);
    reStop[i] = (reEntryO > 0 && C[i] / reEntryO < 0.93) && ynCOUNT(reBuy, spanRe, i) === 1 && ynCOUNT(SEL, spanRe, i) === 0;
    if (reStop[i]) reStopSum++;

    const spanBn2 = lastBuNew2 >= 0 ? (i - lastBuNew2 + 1) : (i + 1);
    reSell[i] = (SEL[i] && ynCOUNT(reBuy, spanBn2, i) === 1) || (reStop[i] && reStopSum === 1);
    const notSame2 = !(reSell[i] && BUNEW2[i]);
    SELNEW2[i] = ((SELNEW[i] && ynCOUNT(SELNEW, spanBn2, i) === 1) || reSell[i]) && notSame2;
    if (SELNEW2[i]) lastSelNew2 = i;

    const spanSn2 = lastSelNew2 >= 0 ? (i - lastSelNew2 + 1) : (i + 1);
    BUNEW3[i] = BUNEW2[i] && ynCOUNT(BUNEW2, spanSn2, i) === 1;
    if (BUNEW3[i]) lastBuNew3 = i;
    const spanBn3 = lastBuNew3 >= 0 ? (i - lastBuNew3 + 1) : (i + 1);
    SELNEW3[i] = SELNEW2[i] && ynCOUNT(SELNEW2, spanBn3, i) === 1;
  }

  const D = new Array(n).fill(false), Kst = new Array(n).fill(false);
  const listFixB = new Array(n).fill(false), listFixS = new Array(n).fill(false);
  const listD = new Array(n).fill(false), listK = new Array(n).fill(false);
  const QB = new Array(n).fill(false), QS = new Array(n).fill(false), Kpatch = new Array(n).fill(false);
  lastBuNew3 = -1; lastSelNew3 = -1;
  let lastFixB = -1, lastFixS = -1, totalFixB = 0, totalFixS = 0, totalBn3 = 0, totalSn3 = 0;
  let cntUncertain = 0;

  const bullState = new Array(n).fill(false), bearState = new Array(n).fill(false);
  const finalB = new Array(n).fill(false), finalS = new Array(n).fill(false);

  for (let i = 0; i < n; i++) {
    if (BUNEW3[i]) { lastBuNew3 = i; totalBn3++; }
    if (SELNEW3[i]) { lastSelNew3 = i; totalSn3++; }
    D[i] = lastBuNew3 >= 0 && ynCOUNT(SELNEW3, i - lastBuNew3 + 1, i) === 0;
    Kst[i] = lastSelNew3 >= 0 && ynCOUNT(BUNEW3, i - lastSelNew3 + 1, i) === 0;

    const fixPos = (totalSn3 === 0 && totalBn3 === 0);
    listFixB[i] = fixPos && kpCrossUp[i];
    if (listFixB[i]) { lastFixB = i; totalFixB++; }
    listFixS[i] = fixPos && kpCrossDn[i] && totalFixB >= 1;
    if (listFixS[i]) { lastFixS = i; totalFixS++; }

    listD[i] = lastFixB >= 0 && ynCOUNT(listFixB, i - lastFixB + 1, i) === 1 && ynCOUNT(listFixS, i - lastFixB + 1, i) === 0 && totalSn3 === 0;
    listK[i] = lastFixS >= 0 && ynCOUNT(listFixS, i - lastFixS + 1, i) === 1 && ynCOUNT(listFixB, i - lastFixS + 1, i) === 0 && totalBn3 === 0;

    const eqGuard = (totalFixB === totalFixS && totalSn3 === 1 && totalBn3 === 0);
    QB[i] = fixPos ? listFixB[i] : BUNEW3[i];
    QS[i] = fixPos ? (listFixS[i] && !eqGuard) : (SELNEW3[i] && !eqGuard);
    Kpatch[i] = !(totalFixB === 0 && ynCOUNT(QB, i + 1, i) === 0);

    const prevD = i > 0 ? D[i - 1] : false, prevK = i > 0 ? Kst[i - 1] : false;
    if ((D[i] && !prevD && dayLock[i]) || (Kst[i] && !prevK && dayLock[i])) cntUncertain++;
    const uncertain = cntUncertain === 0 && !D[i] && !Kst[i];
    const probLock = !fixPos && uncertain;
    const supB = kpCrossUp[i] && probLock && dayLock[i];
    const supS = kpCrossDn[i] && probLock && dayLock[i];

    finalB[i] = (QB[i] && dayLock[i]) || supB;
    finalS[i] = (QS[i] && dayLock[i]) || supS;
  }

  const bBars = ynBARSLAST(QB), sBars = ynBARSLAST(QS);
  for (let i = 0; i < n; i++) {
    const drawBull = (D[i] && dayLock[i]) || (listD[i] && dayLock[i]);
    const drawBear = (Kst[i] && Kpatch[i] && dayLock[i]) || (listK[i] && dayLock[i]);
    let extra = 0;
    if (!drawBull && !drawBear && Number.isFinite(bBars[i]) && Number.isFinite(sBars[i])) {
      if (bBars[i] < sBars[i]) extra = 1;
      else if (bBars[i] > sBars[i]) extra = 2;
    }
    bullState[i] = drawBull || (dayLock[i] && extra === 1);
    bearState[i] = drawBear || (dayLock[i] && extra === 2);
  }

  /* 概率星级 & 一阳穿三线 */
  const mm1 = hyMA(C, 5), mm2 = hyMA(C, 10), mm3 = hyMA(C, 20), mm4 = hyMA(C, 30);
  const mv1 = hyMA(V, 6), mv2 = hyMA(V, 12);
  const star = new Array(n).fill(0);
  const lLt68 = L.map((lv, i) => Number.isFinite(down68[i]) && lv < down68[i]);
  const lLt71 = L.map((lv, i) => Number.isFinite(down71[i]) && lv < down71[i]);
  const lLt75 = L.map((lv, i) => Number.isFinite(down75[i]) && lv < down75[i]);

  for (let i = 0; i < n; i++) {
    const b68 = finalB[i] && ynEXIST(lLt68, 10, i);
    const b71 = finalB[i] && ynEXIST(lLt71, 10, i);
    const b75 = finalB[i] && ynEXIST(lLt75, 10, i);
    const p1 = b68 ? 0 : (b71 ? 4 : (b75 ? 3 : 0));
    const zdf = (i > 0 && C[i - 1] > 0) ? ((C[i] - C[i - 1]) * 100 / C[i - 1]) : 0;
    const align = mm1[i] > mm2[i] && mm2[i] > mm3[i] && mm3[i] > mm4[i];
    const b1 = align && C[i] > mm1[i] && O[i] < mm3[i];
    const yestS = i > 0 && finalS[i - 1];
    const dtpl = b1 && yestS && C[i] > mm1[i] && mv1[i] > mv2[i] && zdf > 3 && zdf < 8;
    star[i] = dtpl ? 5 : p1;
  }

  /* 上线 / 下线（HHJSJDB / HHJSJDC） */
  const hhA = K.map(k => (3 * k.c + k.o + k.l + k.h) / 6);
  const upLine = new Array(n).fill(NaN);
  for (let i = 20; i < n; i++) {
    let s = 0;
    for (let w = 0; w <= 20; w++) s += (20 - w) * hhA[i - w];
    upLine[i] = s / 210;
  }
  const downLine = hyMA(upLine, 5);

  return {
    bullState, bearState, finalB, finalS, star, upLine, downLine, dayLock,
    trendAlert: bullState
  };
}

function calcChangying(K) {
  if (!K || K.length < 30) return { valid: false };
  const core = calcChangyingCore(K);
  return Object.assign({ valid: true }, core);
}

/* ==================== 8 个约牛副图指标 ==================== */
function calcYueniuSubs(K) {
  const n = K.length;
  if (!n) return null;
  const C = K.map(k => k.c), O = K.map(k => k.o), H = K.map(k => k.h), L = K.map(k => k.l), V = K.map(k => k.v);
  const AMT = K.map(k => Number.isFinite(k.a) && k.a > 0 ? k.a : k.c * k.v * 100);

  /* 1. 四维共振 */
  const cyCore = st.cy?.valid ? st.cy : calcChangyingCore(K);
  const eRaw = K.map(k => {
    const mid = (k.h + k.l) / 2;
    return mid > 0 ? Math.sqrt(Math.max(k.v, 0)) * (k.c - mid) / mid : 0;
  });
  const eInertia = jcdyEMA(jcdyEMA(eRaw, 16), 16);
  const volAlert = eInertia.map(v => Number.isFinite(v) && v >= 0);

  const hh7 = hyHHV(H, 7), ll7 = hyLLV(L, 7);
  const rsv7 = C.map((c, i) => {
    const rng = hh7[i] - ll7[i];
    return rng > 0 ? (c - ll7[i]) / rng * 100 : 50;
  });
  const shortLong = ynSMA(rsv7, 3, 1), shortShort = ynSMA(shortLong, 3, 1);

  const hh38 = hyHHV(H, 38), ll38 = hyLLV(L, 38);
  const rsv38 = C.map((c, i) => {
    const rng = hh38[i] - ll38[i];
    return rng > 0 ? (c - ll38[i]) / rng * 100 : 50;
  });
  const midLong = ynSMA(rsv38, 5, 1), midShort = ynSMA(midLong, 10, 1);

  const fourDim = {
    trendAlert: cyCore.trendAlert,
    volAlert,
    midAlert: midLong.map((v, i) => v >= midShort[i]),
    shortAlert: shortLong.map((v, i) => v >= shortShort[i])
  };

  /* 2. 黄金筹码 */
  const lowChg = L.map((l, i) => i > 0 ? (l - L[i - 1]) : 0);
  const lowAbs = lowChg.map(x => Math.abs(x)), lowPos = lowChg.map(x => Math.max(x, 0));
  const smaAbs3 = ynSMA(lowAbs, 3, 1), smaPos3 = ynSMA(lowPos, 3, 1);
  const ratio3 = smaAbs3.map((a, i) => smaPos3[i] > 0 ? (a / smaPos3[i]) * 100 : 0);
  const smoothWave = jcdyEMA(ratio3.map(x => x * 10), 3);
  const ll38L = hyLLV(L, 38), hhWave38 = hyHHV(smoothWave, 38), ll90L = hyLLV(L, 90);
  const lowActRaw = L.map((l, i) => {
    const valid = ll90L[i] > 0 ? 1 : 0;
    const val = (Number.isFinite(ll38L[i]) && l <= ll38L[i]) ? (smoothWave[i] + hhWave38[i] * 2) / 2 : 0;
    return val * valid;
  });
  const lowAct = jcdyEMA(lowActRaw, 3).map(x => x / 618);

  const smaAbs30 = ynSMA(lowAbs, 30, 1), smaPos30 = ynSMA(lowPos, 30, 1);
  const ratio30 = smaAbs30.map((a, i) => smaPos30[i] > 0 ? a / smaPos30[i] : 0);
  const ll30L = hyLLV(L, 30);
  const dynBottom = jcdyEMA(L.map((l, i) => (Number.isFinite(ll30L[i]) && l <= ll30L[i]) ? ratio30[i] : 0), 3).map(x => x * 10);

  const hh27 = hyHHV(H, 27), ll27 = hyLLV(L, 27);
  const rsv27 = C.map((c, i) => {
    const rng = hh27[i] - ll27[i];
    return rng > 0 ? (c - ll27[i]) / rng * 100 : 50;
  });
  const goldLine = ynSMA(ynSMA(rsv27, 3, 1), 3, 1);
  const marketLine = ynSMA(goldLine, 3, 1);
  const goldCrossUp = ynCross(goldLine, marketLine);
  const goldCrossDn = ynCross(marketLine, goldLine);
  const goldChip = {
    lowAct, dynBottom, goldLine, marketLine,
    buySig: goldCrossUp.map((u, i) => u && goldLine[i] < 30),
    sellSig: goldCrossDn.map((d, i) => d && marketLine[i] > 75)
  };

  /* 3. 多空决策 */
  const bullBear = { shortLong, shortShort, midLong, midShort };

  /* 4. 冰火量能 */
  const iceFire = { inertia: eInertia };

  /* 5. 钱龙短线 */
  const qlRaw = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const pc = C[i - 1];
    const tb = H[i] > pc ? (H[i] - pc + C[i] - L[i]) : (C[i] - L[i]);
    const ts = pc > L[i] ? (pc - L[i] + H[i] - C[i]) : (H[i] - C[i]);
    const den = tb + ts;
    qlRaw[i] = den > 0 ? ((tb - ts) * V[i] / den / 100) : 0;
  }
  const dma01 = ynDMA(qlRaw, 0.1), dma005 = ynDMA(qlRaw, 0.05);
  const qlShort = dma01.map((v, i) => v - dma005[i]);
  const qlMa = hyMA(qlShort, 10);
  const qianlong = {
    short: qlShort, ma1: qlMa,
    buy: ynCross(qlShort, qlMa),
    sell: ynCross(qlMa, qlShort)
  };

  /* 6. 多空区间能量线 */
  const hh36 = hyHHV(H, 36), ll36 = hyLLV(L, 36);
  const bearRaw = C.map((c, i) => {
    const rng = hh36[i] - ll36[i];
    return rng > 0 ? (hh36[i] - c) / rng * 100 : 50;
  });
  const bearEnergy = ynSMA(bearRaw, 3, 1);

  const hh9 = hyHHV(H, 9), ll9 = hyLLV(L, 9);
  const bullRaw = C.map((c, i) => {
    const rng = hh9[i] - ll9[i];
    return rng > 0 ? (c - ll9[i]) / rng * 100 : 50;
  });
  const bullEnergy = ynSMA(bullRaw, 5, 1).map(v => v - 8);
  const energyBand = { bearEnergy, bullEnergy };

  /* 7 & 8. 分时成交额分层（四宫格版 & 累计曲线版） */
  const capShares = (st.floatShares > 0) ? (st.floatShares / 100) : 0; // CAPITALNOW (手)
  const bigThreshold = capShares > 0 ? capShares * 0.0002 : 0;
  const bigUpAmt = new Array(n).fill(0), bigDnAmt = new Array(n).fill(0);
  const smUpAmt = new Array(n).fill(0), smDnAmt = new Array(n).fill(0);
  const bigUpPct = new Array(n).fill(0), bigDnPct = new Array(n).fill(0);
  const smUpPct = new Array(n).fill(0), smDnPct = new Array(n).fill(0);

  let cumBU = 0, cumBD = 0, cumSU = 0, cumSD = 0, cumTot = 0;
  for (let i = 0; i < n; i++) {
    const dCur = String(K[i].d || '').slice(0, 10);
    const dPrev = i > 0 ? String(K[i - 1].d || '').slice(0, 10) : '';
    const isFirst = (i === 0) || (dCur && dPrev && dCur !== dPrev);
    if (isFirst) { cumBU = 0; cumBD = 0; cumSU = 0; cumSD = 0; cumTot = 0; }

    const dir = isFirst ? (C[i] - O[i]) : (C[i] - C[i - 1]);
    const isUp = dir >= 0;
    const isBig = bigThreshold > 0 && V[i] > bigThreshold;
    const a = AMT[i];
    cumTot += a;
    if (isUp && isBig) cumBU += a;
    else if (!isUp && isBig) cumBD += a;
    else if (isUp && !isBig) cumSU += a;
    else cumSD += a;

    bigUpAmt[i] = cumBU / 1e4;
    bigDnAmt[i] = cumBD / 1e4;
    smUpAmt[i] = cumSU / 1e4;
    smDnAmt[i] = cumSD / 1e4;
    if (cumTot > 0) {
      bigUpPct[i] = clamp(100 * cumBU / cumTot, 0, 100);
      bigDnPct[i] = clamp(100 * cumBD / cumTot, 0, 100);
      smUpPct[i] = clamp(100 * cumSU / cumTot, 0, 100);
      smDnPct[i] = clamp(100 * cumSD / cumTot, 0, 100);
    }
  }
  const flowGrid = { bigUpPct, bigDnPct, smUpPct, smDnPct };
  const flowCurve = { bigUpAmt, bigDnAmt, smUpAmt, smDnAmt, bigUpPct, bigDnPct, smUpPct, smDnPct };

  return { fourDim, goldChip, bullBear, iceFire, qianlong, energyBand, flowGrid, flowCurve };
}
