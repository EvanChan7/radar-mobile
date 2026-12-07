const fs = require('fs');
const vm = require('vm');
const path = require('path').join(__dirname, '..', 'radar', 'js', 'model') + '/';
const store = new Map();
const localStorage = {
  getItem(k) { return store.has(k) ? store.get(k) : null; },
  setItem(k,v) { store.set(k, String(v)); },
  removeItem(k) { store.delete(k); }
};
const R = {
  state: {
    stocks: [{ code:'600000', name:'测试银行', group:'sys_watch', shares:0 }],
    quotesMap: {}, seriesCache: {},
  },
  Time: {
    beijingNow: () => new Date('2026-12-07T01:25:30.000Z'),
    todayYmd: () => '2026-12-07',
    sameSessionDay: d => !d || d === '2026-12-07',
  },
  Session: { ymd: ()=>'2026-12-07', isTradingDay: ()=>true },
  App: { stockTier: ()=>1, isEtf: ()=>false, renderSoon: ()=>{} },
  isFundCode: ()=>false,
  AuctionData: {
    ensureHist: ()=>{},
    histOf: ()=>null,
    indices: ()=>({ sh:null, sz:null, cy:null, kc:null }),
  },
  AuctionLog: { baseOf: ()=>null, onEval: ()=>{} },
};
const context = { window:{ Radar:R }, localStorage, console, setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, isFinite, parseFloat, Number, String, Object, Array };
vm.createContext(context);
vm.runInContext(fs.readFileSync(path+'auction-config.js','utf8'), context);
vm.runInContext(fs.readFileSync(path+'auction-model.js','utf8'), context);
const M = R.AuctionModel;
function assert(ok, msg) { if (!ok) throw new Error(msg); }
function freshQ(price=110) {
  return { price, priceFresh:true, quoteTs:Math.floor(Date.now()/1000), dataDay:'2026-12-07', preClose:100,
    open:100, volume:100000, volumeFresh:true, amount:10000000, amountFresh:true,
    mainWan:0, mainFlowFresh:false, volRatio:2, volRatioFresh:true, name:'测试银行' };
}
function snap(price=110, book=false) {
  const p={ t:92500, px:price, pct:(price-100), v:20000, a:6000000, hasBook:book };
  if (book) Object.assign(p,{rb:10000,rs:0,b1v:10000,a1v:0});
  return p;
}

// 1. Unverified book must never create one-word-board type or fake seal amount.
let result = M.debugEval('600000', { pts:[], snap925:snap(110,true), openPts:[], openHigh:0, openLow:0, hiSince:0, lostPc:0 }, freshQ(110), {hms:92530});
let item = M.items()['600000'];
assert(result.ot === 'B', 'unverified book should classify as OT-B');
assert(item.av.seal.level === 'unknown', 'seal level should be unknown without validated book source');
assert(item.av.seal.FA === null, 'seal amount should not be fabricated');
assert(result.tip.includes('封单未知'), 'tooltip should disclose unknown seal');

// 2. Missing/old live quote must not produce an opening validation signal.
result = M.debugEval('600000', { pts:[], snap925:snap(105,false), openPts:[], openHigh:0, openLow:0, hiSince:0, lostPc:0, flipped:false },
  Object.assign(freshQ(104), {priceFresh:false}), {hms:93030});
assert(!result.live, 'stale price must not participate in live verification');

// 3. Sticky L1 keeps the -30 adjustment through later ticks.
result = M.debugEval('600000', { pts:[], snap925:snap(105,false), openPts:[], openHigh:105, openLow:105, hiSince:105, lostPc:0, flipped:true }, freshQ(104), {hms:93030});
assert(result.live && result.live.st === 'L1' && result.live.dS === -30, 'flipped state should remain sticky');

// 4. Missing VWAP and missing money-flow must not be treated as positive validation.
result = M.debugEval('600000', { pts:[], snap925:snap(105,false), openPts:[], openHigh:105, openLow:105, hiSince:105, lostPc:0, flipped:false },
  Object.assign(freshQ(105.2), {amountFresh:false, volumeFresh:false, mainFlowFresh:false}), {hms:93030});
assert(result.live && result.live.vwap === 0 && result.live.vsVwap === null, 'VWAP should be unknown, not substituted with open/price');
assert(result.live.st !== 'L3', 'L3 must not pass when main-flow ratio is missing');

// 5. E7 backfill must not rebuild other evidence or reload historical data.
let idxCalls=0, histCalls=0;
R.AuctionData.indices = () => {
  idxCalls++;
  return idxCalls === 1 ? {sh:null,sz:null,cy:null,kc:null} : {sh:{pct:-0.8},sz:null,cy:null,kc:null};
};
R.AuctionData.histOf = () => { histCalls++; return null; };
result = M.debugEval('600000', { pts:[], snap925:snap(104,false), openPts:[], openHigh:104, openLow:104, hiSince:104, lostPc:0, flipped:false }, freshQ(104), {hms:93030});
item = M.items()['600000'];
assert(item.av.e7Backfilled === true, 'E7 should backfill once index data becomes available');
assert(histCalls === 1, 'E7 backfill must not rebuild/re-read historical evidence');
assert(item.av.e7Missing === false, 'E7 missing flag should clear after backfill');

// 6. No independent polling should be enabled.
assert(R.AuctionCfg.POLL.enabled === false, 'legacy high-frequency poller must remain disabled');

// 7. Enabling the validated-book feature does not remove the confidence penalty
//    from an Eastmoney primary snapshot that still has no order-book payload.
R.AuctionCfg.E5.enabled = true;
result = M.debugEval('600000', { pts:[], snap925:snap(105,false), openPts:[], openHigh:0, openLow:0, hiSince:0, lostPc:0 }, freshQ(105), {hms:92530});
item = M.items()['600000'];
assert(item.av.conf <= 0.40, 'a per-snapshot missing book must still apply confidence degradation');

// 8. Special limit-up scoring must also obey the static C-level cap.
const oneWord = { t:92500, px:110, pct:10, v:20000, a:6000000, hasBook:true,
  rb:20000, rs:0, b1v:20000, a1v:0, cmv:2000000000 };
result = M.debugEval('600000', { pts:[], snap925:oneWord, openPts:[], openHigh:0, openLow:0, hiSince:0, lostPc:0 }, freshQ(110), {hms:92530});
item = M.items()['600000'];
assert(item.av.ot === 'A', 'synthetic verified one-word limit-up should classify as OT-A');
assert(item.av.level === 'C' && item.av.S <= R.AuctionCfg.STATIC_CAP,
  'special limit-up branch must not bypass static C-level score cap');
R.AuctionCfg.E5.enabled = false;

// 9. Missing auction volume must not masquerade as a 1.0 ratio or a zero-volume flush.
const missingVolPts = [
  {t:91930,px:104,pct:4,v:10000,vFresh:false},
  {t:92010,px:102,pct:2,v:0,vFresh:false},
  {t:92230,px:101,pct:1,v:0,vFresh:false},
  {t:92330,px:100,pct:0,v:0,vFresh:false},
  {t:92405,px:101,pct:1,v:0,vFresh:false},
  {t:92510,px:103.6,pct:3.6,v:0,vFresh:false}
];
result = M.debugEval('600000', { pts:missingVolPts, snap925:missingVolPts[5], openPts:[], openHigh:0, openLow:0, hiSince:0, lostPc:0 }, freshQ(103.6), {hms:92530});
item = M.items()['600000'];
assert(!item.av.flags.X1p && !item.av.caps.some(c => c.id === 'V1'),
  'unknown auction volume must not trigger fake-cancel veto');
assert(!item.av.flags.X4,
  'unknown zero volumes must not trigger the low-volume shakeout confirmation');
const noVolHoldPts = [
  {t:91930,px:102,pct:2,v:0,vFresh:false},
  {t:92010,px:101.9,pct:1.9,v:0,vFresh:false},
  {t:92330,px:101.8,pct:1.8,v:0,vFresh:false},
  {t:92510,px:102,pct:2,v:0,vFresh:false}
];
M.debugEval('600000', { pts:noVolHoldPts, snap925:noVolHoldPts[3], openPts:[], openHigh:0, openLow:0, hiSince:0, lostPc:0 }, freshQ(102), {hms:92530});
item = M.items()['600000'];
assert(!item.av.flags.hold20, 'unknown volume must not trigger 9:20 hold confirmation');
const unverifiedBookPts = [
  {t:91930,px:104,pct:4,v:0,vFresh:false,rb:10000,rs:0,hasBook:true},
  {t:92010,px:102,pct:2,v:0,vFresh:false,rb:1000,rs:0,hasBook:true},
  {t:92330,px:102,pct:2,v:0,vFresh:false,rb:1000,rs:0,hasBook:true},
  {t:92510,px:103,pct:3,v:0,vFresh:false,rb:1000,rs:0,hasBook:true}
];
M.debugEval('600000', { pts:unverifiedBookPts, snap925:unverifiedBookPts[3], openPts:[], openHigh:0, openLow:0, hiSince:0, lostPc:0 }, freshQ(103), {hms:92530});
item = M.items()['600000'];
assert(!item.av.flags.X1p && !item.av.caps.some(c => c.id === 'V1'),
  'unverified five-level book must not leak into the E1 fake-cancel veto while E5 is disabled');

// 10. Normalize short/partial current-window volume coverage before comparing 1-minute intensity.
const openPts=[]; let cum=0;
const nowSec=9*3600+35*60; // 09:35:00 Beijing time
function secToHms(sec) {
  return Math.floor(sec/3600)*10000 + Math.floor((sec%3600)/60)*100 + sec%60;
}
// Previous 4-minute window: 40 genuine 6-second intervals, 4,000 volume.
for (let sec=nowSec-306; sec<=nowSec-66; sec+=6) {
  if (openPts.length) cum += 100;
  openPts.push({t:secToHms(sec),px:100,pct:0,v:cum,vFresh:true,vw:100.3});
}
// A 24-second gap is intentionally left between windows (>20s, so it is not counted).
// Current 42-second window: 7 intervals, 1,200 volume.
for (let sec=nowSec-42; sec<=nowSec; sec+=6) {
  if (sec>nowSec-42) cum += 1200/7;
  openPts.push({t:secToHms(sec),px:100.6,pct:0.6,v:cum,vFresh:true,vw:100.3});
}
const liveQ=Object.assign(freshQ(100.6),{amount:100300000,amountFresh:true,volume:10000,volumeFresh:true,mainWan:1,mainFlowFresh:true});
result=M.debugEval('600000',{pts:[],snap925:{t:92500,px:100,pct:0,v:10000,a:100000000,vFresh:true},
  openPts,openHigh:101,openLow:99,hiSince:101,lostPc:0,flipped:false},liveQ,{hms:secToHms(nowSec)});
assert(result.live && result.live.spike===true,
  '42 seconds of current-window volume must be normalized before 1-minute spike comparison');

console.log('PASS: 13 auction-model smoke assertion groups');
console.log('sample output:', JSON.stringify({ot:item.av.ot, score:result.score, e7:item.av.ev.e7, backfilled:item.av.e7Backfilled}));
