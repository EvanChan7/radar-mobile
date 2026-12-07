const fs=require('fs'),vm=require('vm');
const root=require('path').join(__dirname,'..','radar','js')+'/';
let today='2026-12-07';
const R={
  state:{stocks:[],quotesMap:{},seriesCache:{},selectedCode:''},
  Time:{todayYmd:()=>today,ymdOfSec:sec=>{const d=new Date(sec*1000+8*3600000);return d.getUTCFullYear()+'-'+String(d.getUTCMonth()+1).padStart(2,'0')+'-'+String(d.getUTCDate()).padStart(2,'0');},
    sameSessionDay:d=>d===today,isPre0915:()=>false,isActive:()=>true,slotIdx:()=>0,currentHHMM:()=>'09:25'},
  Fmt:{ymd:()=>today,hhmm:()=> '09:25'},
  Store:{touch:()=>{}},
  secId:()=>'',marketId:()=>0,isFundCode:()=>false
};
const context={window:{Radar:R},console,Date,Math,JSON,isFinite,parseFloat,Number,String,Object,Array,setTimeout,clearTimeout};
vm.createContext(context);
vm.runInContext(fs.readFileSync(root+'model/auction-config.js','utf8'),context);
vm.runInContext(fs.readFileSync(root+'data/auction-data.js','utf8'),context);
const D=R.AuctionData;
function ok(v,m){if(!v)throw new Error(m)}
const now=Math.floor(Date.now()/1000);
const indices={data:{diff:[
  {f12:'000001',f13:1,f124:now,f18:3000,f17:3010,f2:3008},
  {f12:'399001',f13:0,f124:now,f18:10000,f17:10030,f2:10020},
  {f12:'399006',f13:0,f124:now,f18:2000,f17:2010,f2:2005},
  {f12:'000688',f13:1,f124:now,f18:1000,f17:1005,f2:1002}
]}};
ok(D.ingestEmIndices(indices)===true,'same-day Eastmoney index quotes should ingest');
let idx=D.indices();
ok(idx.sh && Math.abs(idx.sh.pct-(3010/3000-1)*100)<1e-6,'Shanghai index should map by market + code');
ok(idx.sz && idx.cy && idx.kc,'all four configured indices should map');
const savedTs=idx.sh.tsQuote;
D.ingestEmIndices({data:{diff:[{f12:'000001',f13:1,f124:now-60,f18:3000,f17:3100,f2:3090}]}});
ok(D.indices().sh.tsQuote===savedTs,'stale index quote must not replace a fresher quote');
today='2026-12-08';
ok(Object.keys(D.indices()).length===0,'previous-session index readings must be cleared on day change');

// Verify the Shanghai Composite (1.000001) cannot overwrite Shenzhen stock 000001.
today='2026-12-07';
R.state.stocks=[{code:'000001',name:'平安银行',group:'sys_watch'}];
R.state.quotesMap={'000001':{code:'000001',name:'平安银行',price:12.34}};
R.Time.todayYmd=()=>today;
R.Time.ymdOfSec=()=>today;
R.Time.sameSessionDay=()=>true;
R.Time.isPre0915=()=>false; R.Time.isActive=()=>true;
R.Store.touch=()=>{};
vm.runInContext(fs.readFileSync(root+'data/series-builder.js','utf8'),context);
R.Series.ingestSnapshots({data:{diff:[
  {f12:'000001',f13:1,f2:3000,f3:0,f4:0,f5:0,f6:0,f17:3000,f18:3000,f124:now},
  {f12:'000001',f13:0,f14:'平安银行',f2:12.5,f3:1,f4:0.12,f5:100,f6:125000,f17:12.4,f18:12.38,f124:now}
]}});
ok(R.state.quotesMap['000001'].name==='平安银行' && R.state.quotesMap['000001'].price===12.5,
  'index/stock code collision must preserve the actual Shenzhen stock snapshot');
console.log('PASS: 5 data-source assertions (index mapping, stale protection, day rollover, index/stock collision)');
