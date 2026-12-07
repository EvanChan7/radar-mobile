const fs = require('fs');
const vm = require('vm');
const root = require('path').join(__dirname, '..', 'radar', 'js', 'model') + '/';
const RealDate = Date;
const fixedNow = RealDate.parse('2026-12-07T01:25:30.000Z'); // 09:25:30 Beijing
function FixedDate(...args) { return new RealDate(...(args.length ? args : [fixedNow])); }
FixedDate.now = () => fixedNow;
FixedDate.parse = RealDate.parse;
FixedDate.UTC = RealDate.UTC;
FixedDate.prototype = RealDate.prototype;
const values = new Map();
const localStorage = { getItem:k=>values.has(k)?values.get(k):null, setItem:(k,v)=>values.set(k,String(v)), removeItem:k=>values.delete(k) };
const R = {
  state:{stocks:[{code:'600000',name:'测试银行',group:'sys_watch',shares:0}],quotesMap:{},seriesCache:{}},
  Time:{beijingNow:()=>new RealDate(fixedNow),todayYmd:()=> '2026-12-07',sameSessionDay:d=>!d||d==='2026-12-07'},
  Session:{ymd:()=> '2026-12-07',isTradingDay:()=>true},
  App:{stockTier:()=>1,isEtf:()=>false,renderSoon:()=>{}}, isFundCode:()=>false,
  AuctionData:{ensureHist:()=>{},histOf:()=>null,indices:()=>({sh:null,sz:null,cy:null,kc:null})},
  AuctionLog:{baseOf:()=>null,onEval:()=>{}}
};
const context={window:{Radar:R},localStorage,console,setTimeout,clearTimeout,setInterval,clearInterval,Date:FixedDate,Math,JSON,isFinite,parseFloat,Number,String,Object,Array};
vm.createContext(context);
vm.runInContext(fs.readFileSync(root+'auction-config.js','utf8'),context);
vm.runInContext(fs.readFileSync(root+'auction-model.js','utf8'),context);
const M=R.AuctionModel;
function ok(v,m){if(!v)throw new Error(m)}
function q(ts){return {price:105,priceFresh:true,quoteTs:ts,dataDay:'2026-12-07',preClose:100,open:100,
  volume:10000,volumeFresh:true,amount:5000000,amountFresh:true,mainFlowFresh:false,volRatio:1,volRatioFresh:true};}
M.debugClock(92530);
M.record('600000',q(0));
ok(!M.items()['600000'] || M.items()['600000'].pts.length===0,'missing source timestamp must not be sampled');
M.clear();
M.record('600000',q(fixedNow/1000-60));
ok(!M.items()['600000'] || M.items()['600000'].pts.length===0,'stale source timestamp must not be sampled');
M.clear();
M.record('600000',q(fixedNow/1000));
const ent=M.items()['600000'];
ok(ent && ent.pts.length===1,'fresh same-day source timestamp should be sampled');
ok(ent.snap925 && ent.snap925.t===92530,'first source-timestamped sample at/after 09:25 should freeze P25');
M.debugClock(0);
console.log('PASS: 4 timestamp / P25 sampling assertions');
