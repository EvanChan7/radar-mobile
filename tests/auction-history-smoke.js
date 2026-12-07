const fs = require('fs');
const vm = require('vm');
const root = require('path').join(__dirname, '..', 'radar', 'js') + '/';
let now = Date.parse('2026-12-07T01:25:30.000Z');
const RealDate = Date;
function FixedDate(...args) { return new RealDate(...(args.length ? args : [now])); }
FixedDate.now = () => now;
FixedDate.parse = RealDate.parse;
FixedDate.UTC = RealDate.UTC;
FixedDate.prototype = RealDate.prototype;
const store = new Map();
const localStorage = { getItem:k=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k) };
const R = {
  Time: { todayYmd:()=> '2026-12-07' },
  Session: { prevTradingDay:()=> '2026-12-04' },
  marketPrefix: code => String(code).slice(0,1)==='6' ? 'SH' : 'SZ',
  isFundCode:()=>false
};
let mode='ok', fetchCalls=0;
function rowsFor(sym) {
  return { data: { [sym]: { day: [
    ['2026-12-02','10','10.1','10.2','9.9','100000'],
    ['2026-12-03','10.1','10.2','10.3','10.0','110000'],
    ['2026-12-04','10.2','10.3','10.4','10.1','120000']
  ] } } };
}
function fakeFetch(url) {
  fetchCalls++;
  if (mode==='fail') return Promise.reject(new Error('network offline'));
  const param = decodeURIComponent(String(url).split('param=')[1].split('&')[0]);
  const sym = param.split(',')[0];
  return Promise.resolve({ ok:true, json:()=>Promise.resolve(rowsFor(sym)) });
}
const document = {
  createElement: () => ({ parentNode:null, onerror:null, src:'' }),
  head: { appendChild(s) {
    s.parentNode = { removeChild(){ s.parentNode=null; } };
    Promise.resolve().then(()=>{ if (s.onerror) s.onerror(); });
  } }
};
const context = { window:{Radar:R}, document, localStorage, fetch:fakeFetch, console,
  Date:FixedDate, Math, JSON, isFinite, parseFloat, Number, String, Object, Array,
  setTimeout, clearTimeout };
vm.createContext(context);
vm.runInContext(fs.readFileSync(root+'model/auction-config.js','utf8'),context);
vm.runInContext(fs.readFileSync(root+'data/auction-data.js','utf8'),context);
const D=R.AuctionData;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function ok(v,m){if(!v)throw new Error(m)}
(async()=>{
  // Two concurrent jobs must not capture the same `var job` or overwrite one another.
  let doneA=null, doneB=null;
  D.ensureHist('600000','A',10,d=>doneA=d);
  D.ensureHist('600001','B',10,d=>doneB=d);
  await sleep(30);
  ok(D.histOf('600000') && D.histOf('600001'), 'both concurrent history jobs must populate their own stock key');
  ok(doneA && doneB && doneA.day==='2026-12-07' && doneB.day==='2026-12-07', 'each concurrent completion callback must fire');
  ok(fetchCalls===2, 'two concurrent symbols should cause exactly two daily K requests');

  // A fully failed TX + Sina fallback cycle is one attempt; subsequent calls respect backoff.
  mode='fail';
  D.ensureHist('600002','C',10);
  await sleep(30);
  const retryKey=R.AuctionCfg.KEYS.HIST_RETRY;
  let retry=JSON.parse(store.get(retryKey));
  ok(retry.map['600002'].attempts===1 && retry.map['600002'].nextAt===now+60000,
    'first failed history cycle should persist a 60-second cooldown');
  const afterFirst=fetchCalls;
  D.ensureHist('600002','C',10);
  await sleep(10);
  ok(fetchCalls===afterFirst, 'history must not retry on the next 6-second app refresh');

  now+=60000;
  D.ensureHist('600002','C',10);
  await sleep(30);
  retry=JSON.parse(store.get(retryKey));
  ok(retry.map['600002'].attempts===2 && retry.map['600002'].nextAt===now+180000,
    'second failed history cycle should persist a 180-second cooldown');

  now+=180000;
  D.ensureHist('600002','C',10);
  await sleep(30);
  retry=JSON.parse(store.get(retryKey));
  ok(retry.map['600002'].attempts===3 && retry.map['600002'].nextAt===0,
    'third failed history cycle should stop same-day retries');
  const afterThird=fetchCalls;
  now+=3600000;
  D.ensureHist('600002','C',10);
  await sleep(10);
  ok(fetchCalls===afterThird, 'a stock that exhausted three daily attempts must remain paused until next day');

  console.log('PASS: 8 auction-history assertions (concurrent isolation, callbacks, once-per-day cache, 60s/180s backoff, 3 attempts/day)');
})().catch(e=>{ console.error(e); process.exitCode=1; });
