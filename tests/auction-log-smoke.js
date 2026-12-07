const fs=require('fs'), vm=require('vm');
const root=require('path').join(__dirname,'..','radar','js','model')+'/';
const values=new Map();
const localStorage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
let hm=92530;
const fakeClock={getHours:()=>Math.floor(hm/10000),getMinutes:()=>Math.floor(hm/100)%100,getSeconds:()=>hm%100,getDay:()=>1};
const R={state:{stocks:[{code:'600000',name:'测试银行',group:'sys_watch',shares:0}],quotesMap:{},seriesCache:{}},
 Time:{beijingNow:()=>fakeClock,todayYmd:()=> '2026-12-07',sameSessionDay:d=>!d||d==='2026-12-07',ymdOfSec:sec=>{const d=new Date(sec*1000+8*3600000);return d.getUTCFullYear()+'-'+String(d.getUTCMonth()+1).padStart(2,'0')+'-'+String(d.getUTCDate()).padStart(2,'0');}},
 Session:{ymd:()=> '2026-12-07',isTradingDay:()=>true},App:{stockTier:()=>1,isEtf:()=>false,renderSoon:()=>{}},isFundCode:()=>false,
 AuctionData:{ensureHist:()=>{},histOf:()=>null,indices:()=>({sh:null,sz:null,cy:null,kc:null})},AuctionLog:null};
const context={window:{Radar:R},localStorage,console,setTimeout,clearTimeout,setInterval,clearInterval,Date,Math,JSON,isFinite,parseFloat,Number,String,Object,Array};vm.createContext(context);
vm.runInContext(fs.readFileSync(root+'auction-config.js','utf8'),context);
vm.runInContext(fs.readFileSync(root+'auction-log.js','utf8'),context);
vm.runInContext(fs.readFileSync(root+'auction-model.js','utf8'),context);
function ok(v,m){if(!v)throw new Error(m)}
const M=R.AuctionModel,L=R.AuctionLog;
const point={t:92500,px:105,pct:5,v:10000,a:5000000};
const q={price:105,priceFresh:true,quoteTs:Math.floor(Date.parse('2026-12-07T01:25:30Z')/1000),dataDay:'2026-12-07',preClose:100,open:100,amount:5000000,amountFresh:true,volume:10000,volumeFresh:true};
const ev=M.debugEval('600000',{pts:[],snap925:point,openPts:[],openHigh:105,openLow:105,hiSince:105,lostPc:0,flipped:false},q,{hms:92530});
let ent=M.items()['600000'];
L.clear(); L.onEval('600000',ent,ev,q);
let row=L.rows()[0]; ok(row && row.px25===105,'initial log row should be created'); ok(!row.e7Backfilled,'initial row should not claim an E7 backfill');
// E7 is the one permitted late update. The log row must reflect the final frozen score/signal.
ent.av.ev.e7=0.75; ent.av.sig='contra'; ent.av.sigName='逆势抢筹'; ent.av.S=67; ent.av.e7Backfilled=true;
hm=93030; L.onEval('600000',ent,ev,q); row=L.rows()[0];
ok(row.e7Backfilled===true && row.signal==='contra' && row.e7===0.75 && row.S===67,'E7-only update should synchronize initial score and signal to log');
// get() must flush 9:40 even though the frozen result already exists.
ent.eval=Object.assign({},ev,{live:{st:'watch',vwap:100,vsVwap:0}});
const q940={price:106,priceFresh:true,quoteTs:Math.floor(Date.parse('2026-12-07T01:40:06Z')/1000),dataDay:'2026-12-07',high:106};
R.state.quotesMap['600000']=q940; hm=94000; M.debugClock(94000); M.get('600000'); M.debugClock(0);
row=L.rows()[0]; ok(row.px940===106 && row.vsVwap940===6,'9:40 freeze path should persist quote fallback and compute vs VWAP');
// After 15:00, get() should trigger close/day-high backfill despite hiding the auction card.
const qClose={price:108,priceFresh:true,quoteTs:Math.floor(Date.parse('2026-12-07T07:00:03Z')/1000),dataDay:'2026-12-07',high:112,highFresh:false};
R.state.quotesMap['600000']=qClose; hm=150003; M.debugClock(150003); const hiddenCard=M.get('600000'); M.debugClock(0);
row=L.rows()[0]; ok(hiddenCard===null && row.close===108 && row.dayHigh===108,'15:00 backfill must not reuse a stale high when the current quote marks high as missing');
console.log('PASS: 4 auction-log assertions (E7 synchronization, 9:40 freeze, 15:00 close backfill, stale-high guard)');
