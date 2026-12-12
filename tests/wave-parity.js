/* 一次性校验：移动端移植版 vs K 线页原实现，逐值比对。
   用法：node tests/wave-parity.js [jsonFile]
   不给文件就用固定种子生成 4 组日线（含不足 60 根 / 大幅波动 / 单边下跌等边界）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const KLINE_IND = path.join(ROOT, 'kline/src/js/03-indicators.js');

const ctx = { console, Number, Math, isFinite, Array, Object, JSON };
ctx.globalThis = ctx;
vm.createContext(ctx);
/* K 线原文件依赖 01-core 里的 clamp；其余全局都能自给 */
vm.runInContext('function clamp(v,a,b){return v<a?a:(v>b?b:v);}', ctx);
/* K 线页里 st.indVolumeAvailable 表示「这只票有成交量口径」；日线始终有，移植版按 true 处理 */
vm.runInContext('var st={indVolumeAvailable:true};', ctx);
vm.runInContext(fs.readFileSync(KLINE_IND, 'utf8'), ctx);
vm.runInContext('globalThis.__k = { calcTongdaxin, calcMacdPct, calcWave };', ctx);
const K = ctx.__k;

const mine = require(path.join(ROOT, 'radar/js/model/wave-indicator.js'));

function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

function synth(n, seed, mode) {
  const r = rng(seed);
  let price = 8 + r() * 40;
  const out = [];
  const d0 = new Date(Date.UTC(2024, 0, 2));
  for (let i = 0; i < n; i++) {
    const drift = mode === 'bear' ? -0.006 : mode === 'bull' ? 0.008 : (Math.sin(i / 13) * 0.012);
    const o = price;
    const c = Math.max(1, price * (1 + drift + (r() - 0.5) * 0.05));
    const h = Math.max(o, c) * (1 + r() * 0.02);
    const l = Math.min(o, c) * (1 - r() * 0.02);
    const v = Math.round((60000 + r() * 180000) * (1 + Math.abs(c / o - 1) * 8));
    const d = new Date(d0.getTime() + i * 86400000).toISOString().slice(0, 10);
    out.push({ d, o, c, h, l, v });
    price = c;
  }
  return out;
}

function diffArr(name, a, b, tol) {
  const bad = [];
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i], y = b[i];
    const xn = (x === null || x === undefined), yn = (y === null || y === undefined);
    if (xn || yn) { if (xn !== yn) bad.push([i, x, y]); continue; }
    if (typeof x === 'boolean' || typeof y === 'boolean') { if (x !== y) bad.push([i, x, y]); continue; }
    if (Math.abs(x - y) > tol) bad.push([i, x, y]);
  }
  if (bad.length) {
    console.log(`  ✗ ${name}: ${bad.length} 处不一致，前三处 ${JSON.stringify(bad.slice(0, 3))}`);
    return false;
  }
  return true;
}

function runOne(label, bars) {
  const B = { mid: [], up: [], low: [] };
  for (let i = 0; i < bars.length; i++) { B.mid.push(null); B.up.push(null); B.low.push(null); }

  const kInd = K.calcTongdaxin(bars);
  const kMacd = K.calcMacdPct(bars);
  const kWave = K.calcWave(bars, kInd, B, kMacd);

  const res = mine.compute(bars);
  const mInd = res.ind, mMacd = res.macd, mWave = res.wave;

  let ok = true;
  ['rsi', 'adx', 'wrPrev', 'wrRawPrev', 'phase', 'pos60', 'wr10Now', 'kdjK', 'kdjD', 'ma5', 'ma10', 'ma20', 'ma60', 'volMA5'].forEach((k) => {
    ok = diffArr('ind.' + k, kInd[k], mInd[k], 1e-9) && ok;
  });
  ['warning', 'strike', 'extremeHigh', 'volExpand', 'volShrink', 'lowVolume', 'platformBreak', 'kdjUp', 'kdjDown', 'enhanced'].forEach((k) => {
    ok = diffArr('ind.' + k, kInd[k], mInd[k], 0) && ok;
  });
  ['diff', 'dea', 'macd1', 'macd2'].forEach((k) => {
    ok = diffArr('macd.' + k, kMacd[k], mMacd[k], 1e-9) && ok;
  });
  ['crossUp', 'crossDn', 'waterUp'].forEach((k) => {
    ok = diffArr('macd.' + k, kMacd[k], mMacd[k], 0) && ok;
  });
  ['score', 'buyScore', 'sellScore', 'upCondition', 'rawScore'].forEach((k) => {
    ok = diffArr('wave.' + k, kWave[k], mWave[k], 1e-9) && ok;
  });
  ['mainContinuation', 'strongCross', 'res1', 'res2', 'main', 'trueBottom', 'scoreIsSell', 'trendBull'].forEach((k) => {
    ok = diffArr('wave.' + k, kWave[k], mWave[k], 0) && ok;
  });
  console.log(`${ok ? '✓' : '✗'} ${label}（${bars.length} 根，可用评分 ${res.ready} 根）`);
  return ok;
}

let allOk = true;
const jsonFile = process.argv[2];
if (jsonFile) {
  const rows = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  const bars = rows.map((r) => ({ d: r[0], o: +r[1], c: +r[2], h: +r[3], l: +r[4], v: +r[5] }));
  allOk = runOne(path.basename(jsonFile), bars) && allOk;
} else {
  allOk = runOne('合成 · 正常 260 根', synth(260, 7, 'mix')) && allOk;
  allOk = runOne('合成 · 单边下跌 260 根', synth(260, 11, 'bear')) && allOk;
  allOk = runOne('合成 · 单边上涨 260 根', synth(260, 23, 'bull')) && allOk;
  allOk = runOne('合成 · 仅 45 根（预热不足）', synth(45, 5, 'mix')) && allOk;
  allOk = runOne('合成 · 仅 12 根（极端边界）', synth(12, 3, 'mix')) && allOk;
}
console.log(allOk ? '\n全部一致 ✓' : '\n存在不一致 ✗');
process.exit(allOk ? 0 : 1);
