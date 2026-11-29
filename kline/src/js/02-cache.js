/* ============================================================
 * chip_lab · cache
 * 文件：src/js/02-cache.js
 * 职责：本地缓存与查询历史
 * 依赖：自包含。localStorage 缓存层（TTL / 容量淘汰 / 离线兜底）与最近查询记录、offlineMode 开关
 * 导出（全局）：CACHE_NS, CACHE_MAX_CODES, CACHE_TTL, lsAvailable, memStore, store, cacheKey, evictOldest, cacheSet, cacheRead, cacheResult, cacheStats, cacheClear, LEDGER_KEY, ledgerReadAll, ledgerGet, ledgerSave, ledgerStats, ledgerClear, fmtTime, WATCH_KEY, watchlist, watchEntries, rememberStock, offlineMode, FAV_KEY, favlist, isFav, favEntries, toggleFav, removeFav, STORE_API, fileStoreInfo, fileStorePull, fileStoreFlush, mergeLedgerRaw, watchReload, favReload, storeExportDoc, storeImportDoc
 * 说明：classic script 共享全局作用域，跨文件符号在「调用时」求值；
 *       编号即加载顺序，新增模块请同步修改 index.html 的 script 列表。
 * ============================================================ */
'use strict';
/* ===== 本地缓存层（替代已失效的 data/kline_data.js）=====
   - 只缓存接口返回的原始日K / 资金流，计算结果一律不落盘
   - 在线优先；接口失败时允许使用「过期」缓存兜底，界面明确标注数据时间
   - 离线模式可强制只读缓存，适合断网复盘
   - localStorage 不可用（隐私模式 / 配额满）自动退化为内存 Map，不阻断主流程 */
const CACHE_NS='chip_lab:v2:';
const CACHE_MAX_CODES=20;                  // 每只股票约 60KB，留足 5MB 配额余量
const CACHE_TTL=5*60*1000;                 // 5 分钟内视为新鲜（仅用于状态提示，不跳过网络）
const lsAvailable=(()=>{try{const k=CACHE_NS+'probe';localStorage.setItem(k,'1');localStorage.removeItem(k);return true;}catch(e){return false;}})();
const memStore=new Map();
const store={
  get(k){try{return lsAvailable?localStorage.getItem(CACHE_NS+k):(memStore.get(k)??null);}catch(e){return null;}},
  set(k,v){
    try{if(lsAvailable)localStorage.setItem(CACHE_NS+k,v);else memStore.set(k,v);return true;}
    catch(e){
      // 配额溢出：淘汰最旧的一份行情缓存后重试一次
      try{evictOldest(1);if(lsAvailable)localStorage.setItem(CACHE_NS+k,v);else memStore.set(k,v);return true;}
      catch(e2){return false;}
    }
  },
  del(k){try{if(lsAvailable)localStorage.removeItem(CACHE_NS+k);else memStore.delete(k);}catch(e){}},
  // 用 Storage 标准 length/key 枚举，不依赖 Object.keys 对 named properties 的实现差异
  keys(){
    try{
      if(!lsAvailable)return [...memStore.keys()];
      const out=[];
      for(let i=0;i<localStorage.length;i++){
        const k=localStorage.key(i);
        if(k&&k.startsWith(CACHE_NS))out.push(k.slice(CACHE_NS.length));
      }
      return out;
    }catch(e){return [];}
  }
};
const cacheKey=(kind,code)=>kind+':'+code;
function evictOldest(extra){
  const entries=store.keys().filter(k=>k.startsWith('kline:')).map(k=>{
    let ts=0;try{ts=JSON.parse(store.get(k)||'{}').ts||0;}catch(e){}
    return {k,ts};
  }).sort((a,b)=>a.ts-b.ts);
  const drop=Math.max(0,entries.length-CACHE_MAX_CODES+(extra||0));
  entries.slice(0,drop).forEach(({k})=>{const code=k.slice(6);store.del(k);store.del(cacheKey('flow',code));});
}
function cacheSet(kind,code,data){
  const ok=store.set(cacheKey(kind,code),JSON.stringify({ts:Date.now(),data}));
  if(ok&&kind==='kline')evictOldest(0);
  return ok;
}
function cacheRead(kind,code){
  try{
    const v=JSON.parse(store.get(cacheKey(kind,code))||'null');
    if(!v||!v.data)return null;
    return {ts:v.ts||0,data:v.data,fresh:Date.now()-v.ts<CACHE_TTL};
  }catch(e){return null;}
}
/* 把缓存包装成 allSettled 的结果形状，与在线结果共用下游逻辑 */
function cacheResult(kind,code){
  const hit=cacheRead(kind,code);
  if(!hit)return {status:'rejected',reason:new Error('本地缓存中没有该股票的'+(kind==='kline'?'日K':'资金流')+'记录（首次查询需联网一次）')};
  return {status:'fulfilled',value:{...(hit.data&&typeof hit.data==='object'?hit.data:{}),fromCache:true,cachedAt:hit.ts}};
}
function cacheStats(){
  const ks=store.keys().filter(k=>k.startsWith('kline:'));
  let latest=0;ks.forEach(k=>{const h=cacheRead('kline',k.slice(6));if(h)latest=Math.max(latest,h.ts);});
  return {codes:ks.length,latest};
}
function cacheClear(){store.keys().filter(k=>k.startsWith('kline:')||k.startsWith('flow:')).forEach(k=>store.del(k));}

/* ===== 信号存档：慧眼主图「已经给过的结论不许抹掉」=====
   为什么需要它：ZIG 会重画，几天前显示过的信号可能消失、也可能事后凭空多出来。
   这里存的是「14:57 当时屏幕上亮着的信号」：当天 14:57 起记录一次并锁死，之后只读，
   **既不删除、也不追加**（空记录也算记录）。没有记录的历史日期就是不显示信号，不用事后重算的结果冒充。
   - 当天盘中不入档（实时显示，随价格变化）。
   - 分钟周期完全不用。
   - 存档不是缓存：`cacheClear()` 不会清它，要清只能显式点「清除信号记录」。 */
const LEDGER_KEY='signalLedger:v2';   // v1 混有事后重算的信号，整体作废；v2 只存「14:57 当时记录」
const LEDGER_MAX_DATES=400;                // 每只股票的存档上限（约 1.5 年交易日）
const LEDGER_MAX_CODES=300;           // 每天可能翻看几十只股票，上限放宽；超限时先淘汰「没加自选」的最旧记录
function ledgerReadAll(){
  try{const v=JSON.parse(store.get(LEDGER_KEY)||'{}');return v&&typeof v==='object'?v:{};}catch(e){return {};}
}
/* 取某只股票的存档：{ '2026-09-29': ['buy','full'], ... } */
function ledgerGet(code){
  if(!/^\d{6}$/.test(String(code||'')))return {};
  const box=ledgerReadAll()[code];
  return box&&box.d&&typeof box.d==='object'?box.d:{};
}
/* 写回：按日期裁到上限，并按「最近更新」保留最多 N 只股票，避免存档无限膨胀。
   内容没变就直接返回——切股票会重算一遍，但存档通常是同一份，
   每次都把整个存档（最多几百 KB）序列化一遍不值得。 */
function ledgerSave(code,dates){
  if(!/^\d{6}$/.test(String(code||'')))return;
  const all=ledgerReadAll(),ks=Object.keys(dates||{}).sort();
  const prev=all[code];
  if(!ks.length){
    if(!prev)return;
    delete all[code];
  }else{
    const keep={};
    ks.slice(-LEDGER_MAX_DATES).forEach(d=>keep[d]=dates[d]);
    if(prev&&JSON.stringify(prev.d)===JSON.stringify(keep))return;
    all[code]={u:Date.now(),d:keep};
  }
  const trimmed={};
  const favOf=c=>(typeof favlist==='object'&&favlist&&favlist[c])?1:0;   // 自选股的记录优先保留
  Object.entries(all).sort((a,b)=>(favOf(b[0])-favOf(a[0]))||((b[1]?.u||0)-(a[1]?.u||0)))
    .slice(0,LEDGER_MAX_CODES).forEach(([c,v])=>trimmed[c]=v);
  store.set(LEDGER_KEY,JSON.stringify(trimmed));
}
function ledgerStats(){
  const all=ledgerReadAll();
  let codes=0,days=0;
  Object.keys(all).forEach(c=>{const d=all[c]?.d;if(d&&typeof d==='object'){codes++;days+=Object.keys(d).length;}});
  return {codes,days};
}
function ledgerClear(){store.del(LEDGER_KEY);}
function fmtTime(ts){if(!ts)return '—';return new Date(ts).toLocaleString('zh-CN',{hour12:false,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});}

/* ===== 查询历史：驱动搜索框联想，替代原来依赖 KLINE_DATA 的股票字典 ===== */
const WATCH_KEY='watchlist';
const watchlist=(()=>{try{return JSON.parse(store.get(WATCH_KEY)||'{}')||{};}catch(e){return {};}})();
function watchEntries(){return Object.entries(watchlist).filter(([k])=>/^\d{6}$/.test(k)).sort((a,b)=>(b[1]?.ts||0)-(a[1]?.ts||0));}
function rememberStock(code,name){
  // 保证 ts 严格递增：同一毫秒内连续切换股票时，排序仍能反映真实先后
  const latest=watchEntries().reduce((m,[,v])=>Math.max(m,v?.ts||0),0);
  watchlist[code]={name:name||watchlist[code]?.name||'',ts:Math.max(Date.now(),latest+1)};
  const keep=watchEntries().slice(0,30);
  Object.keys(watchlist).forEach(k=>delete watchlist[k]);
  keep.forEach(([k,v])=>watchlist[k]=v);
  store.set(WATCH_KEY,JSON.stringify(watchlist));
}
let offlineMode=store.get('settings:offline')==='1';

/* ===== 自选股：与「最近查询」分开存 =====
   查询历史是自动写入的浏览记录，换一只新股票就会被挤出去（上限 30 条）；
   自选是用户主动标记、要长期留着的清单，两者语义不同，不能共用一个 key。 */
const FAV_KEY='favorites';
const favlist=(()=>{try{return JSON.parse(store.get(FAV_KEY)||'{}')||{};}catch(e){return {};}})();
const isFav=code=>!!favlist[code];
function favEntries(){return Object.entries(favlist).filter(([k])=>/^\d{6}$/.test(k)).sort((a,b)=>(b[1]?.ts||0)-(a[1]?.ts||0));}
function saveFav(){store.set(FAV_KEY,JSON.stringify(favlist));}
/* 返回切换后的状态：true = 已在自选 */
function toggleFav(code,name){
  if(!/^\d{6}$/.test(String(code||'')))return false;
  if(favlist[code])delete favlist[code];
  else favlist[code]={name:name||watchlist[code]?.name||'',ts:Date.now()};
  saveFav();return !!favlist[code];
}
function removeFav(code){
  if(!favlist[code])return false;
  delete favlist[code];saveFav();return true;
}

/* ===== 硬盘存档：把同一份数据写进项目文件夹（配合 server.js 的 /api/store）=====
   为什么还要硬盘：localStorage 按「源」隔离（file:// 和 http://127.0.0.1:端口 是两套仓库）、
   会被「退出时清除数据 / 清缓存 / 无痕」整份抹掉、写满时静默失败。而信号存档丢一次就等于
   「前几天给过的结论不见了」——这条线不能靠浏览器赏脸。
   做法：localStorage 仍是唯一同步读写源（所有既有代码一行都不用改），每次改动顺手把该键
   推给本地服务；启动时拉一次硬盘存档做合并。file:// 打开时协议对不上，这段自动不生效。 */
/* 公网版：存档按访问令牌分片。页面 URL 带 ?k=<token> 时，
   服务端据此给每个访问者一份独立存档，互不串数据；本机版没有 k，保持原行为。 */
const WEB_TOKEN=(()=>{
  try{const t=new URLSearchParams(location.search).get('k')||'';return /^[A-Za-z0-9_-]{6,64}$/.test(t)?t:'';}catch(e){return '';}
})();
const STORE_API='/api/store'+(WEB_TOKEN?'?k='+encodeURIComponent(WEB_TOKEN):'');
const SYNC_META='chip_lab:sync:stamps';      // 不挂在 CACHE_NS 下：它不是业务数据，不该被清缓存带走、也不该推到硬盘
const SYNC_DELAY=500;
const fileStore={usable:false,on:false,fail:0,retry:0,lastAt:0,pulled:false,mute:false,timer:null,pending:null};

function syncRawGet(){try{return lsAvailable?localStorage.getItem(SYNC_META):(memStore.get(SYNC_META)??null);}catch(e){return null;}}
function syncRawSet(s){try{if(lsAvailable)localStorage.setItem(SYNC_META,s);else memStore.set(SYNC_META,s);}catch(e){}}
function syncStamps(){try{const v=JSON.parse(syncRawGet()||'{}');return v&&typeof v==='object'?v:{};}catch(e){return {};}}
function syncStampGet(k){const t=Number(syncStamps()[k]);return isFinite(t)?t:0;}
function syncStampSet(k,t){const m=syncStamps();m[k]=t;syncRawSet(JSON.stringify(m));}
/* 只有「页面由本地服务提供」时才可能落盘；双击 index.html 时行为与以前完全一致 */
function fileStoreUsable(){
  if(fileStore.usable)return true;
  if(location.protocol!=='http:'&&location.protocol!=='https:')return false;
  if(typeof fetch!=='function')return false;
  fileStore.usable=true;return true;
}
const cacheTs=raw=>{try{return Number(JSON.parse(raw).ts)||0;}catch(e){return 0;}};
/* 存档合并：代码 → 日期 → 信号键，逐层取并集。只增不减是硬要求。 */
function ledgerSig(obj){
  const out={};
  Object.keys(obj||{}).sort().forEach(c=>{
    const d=obj[c]&&obj[c].d||{},dd={};
    Object.keys(d).sort().forEach(day=>{dd[day]=Array.from(new Set([].concat(d[day]||[]))).sort();});
    out[c]=dd;
  });
  return JSON.stringify(out);
}
function mergeLedgerRaw(aRaw,bRaw){
  let A={},B={};
  try{A=JSON.parse(aRaw)||{};}catch(e){}
  try{B=JSON.parse(bRaw)||{};}catch(e){}
  const out={};
  Object.keys(B).forEach(c=>{out[c]=B[c];});
  Object.keys(A).forEach(c=>{
    const X=A[c],Y=out[c];
    if(!Y||typeof Y!=='object'){out[c]=X;return;}
    const d={};Object.entries(Y.d||{}).forEach(([day,v])=>{d[day]=v;});
    Object.entries(X.d||{}).forEach(([day,arr])=>{
      const cur=d[day];
      d[day]=Array.isArray(cur)&&Array.isArray(arr)?[...new Set([...cur,...arr])]:(cur||arr);
    });
    out[c]={u:Math.max(Number(X&&X.u)||0,Number(Y.u)||0),d};
  });
  if(ledgerSig(out)===ledgerSig(A))return aRaw;   // 没有新内容就别改本地那份，省一次无谓写盘
  return JSON.stringify(out);
}
const storeSetRaw=store.set,storeDelRaw=store.del;
function fileStoreQueue(k){
  if(fileStore.mute||!fileStoreUsable())return;
  if(!fileStore.pending)fileStore.pending=new Map();
  const t=Date.now(),v=store.get(k);
  syncStampSet(k,t);
  fileStore.pending.set(k,{t,v:v===null?null:v});
  if(fileStore.timer)return;
  fileStore.timer=setTimeout(fileStoreFlush,SYNC_DELAY);
}
function fileStoreFlush(){
  fileStore.timer=null;
  if(!fileStoreUsable())return;
  const p=fileStore.pending;
  if(!p||!p.size)return;
  fileStore.pending=null;
  const keys={};p.forEach((e,k)=>{keys[k]=e;});
  const body=JSON.stringify({keys});
  const opt={method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body};
  /* keepalive 能让请求活过页面卸载，但浏览器对它的请求体有 64KB 硬上限：
     一次带上两三只股票的日K缓存就上百 KB，超过上限会被直接拒掉（静默丢失）。
     所以只在小批次时用它，大批次宁可不保活。 */
  if(body.length<60000)opt.keepalive=true;
  fetch(STORE_API,opt)
    .then(r=>r.json())
    .then(j=>{
      if(j&&j.ok){fileStore.on=true;fileStore.fail=0;fileStore.retry=0;fileStore.lastAt=j.savedAt||Date.now();return;}
      throw new Error((j&&j.message)||'存档写入失败');
    })
    .catch(()=>{
      fileStore.fail++;
      // 没写进去的改动塞回队列重试，别默默丢掉（最多 3 轮，避免服务挂掉时无限重试）
      if(fileStore.retry>=3)return;
      fileStore.retry+=1;
      if(!fileStore.pending)fileStore.pending=new Map();
      Object.entries(keys).forEach(([k,e])=>{
        const cur=fileStore.pending.get(k);
        if(!cur||cur.t<=e.t)fileStore.pending.set(k,e);
      });
      if(!fileStore.timer)fileStore.timer=setTimeout(fileStoreFlush,2000);
    });
}
/* 启动时对账：硬盘那份更新就采纳，本地更新的反向推上去。返回 true 表示本地数据被换过。 */
async function fileStorePull(){
  if(!fileStoreUsable())return false;
  fileStore.pulled=true;
  let doc=null;
  const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),2500);
  try{
    const r=await fetch(STORE_API,{cache:'no-store',signal:ctl.signal});
    const j=await r.json();
    if(!j||j.ok!==true)throw new Error('存档接口返回异常');
    doc=j;
  }catch(e){fileStore.fail++;return false;}
  finally{clearTimeout(timer);}
  fileStore.on=true;fileStore.fail=0;fileStore.lastAt=Number(doc.ts)||0;
  return fileStoreMerge(doc.keys||{});
}
function fileStoreMerge(serverKeys){
  const push={};let changed=false;
  fileStore.mute=true;                       // 合并过程中的写不各自推一次，最后统一提交
  try{
    Object.entries(serverKeys).forEach(([k,e])=>{
      if(!e||typeof e!=='object')return;
      const local=store.get(k),lt=syncStampGet(k),rt=Number(e.t)||0;
      if(e.v===null||e.v===undefined){       // 硬盘那边删掉了
        if(local!==null&&lt<=rt){storeDelRaw(k);syncStampSet(k,rt);changed=true;}
        return;
      }
      if(local===null){storeSetRaw(k,String(e.v));syncStampSet(k,rt);changed=true;return;}
      if(k===LEDGER_KEY){                    // 信号存档：并集，任何一方都不许覆盖另一方
        const merged=mergeLedgerRaw(local,String(e.v));
        if(merged!==local){storeSetRaw(k,merged);syncStampSet(k,Math.max(lt,rt));changed=true;push[k]={t:Date.now(),v:merged};}
        return;
      }
      if(k.startsWith('kline:')||k.startsWith('flow:')){   // 行情缓存比内容里的 ts，谁新用谁
        const a=cacheTs(local),b=cacheTs(e.v);
        if(b>a){storeSetRaw(k,String(e.v));syncStampSet(k,rt);changed=true;}
        else if(a>b)push[k]={t:lt,v:local};
        return;
      }
      if(rt>lt){storeSetRaw(k,String(e.v));syncStampSet(k,rt);changed=true;}
      else if(lt>rt)push[k]={t:lt,v:local};
    });
    store.keys().forEach(k=>{                // 本地独有的键：补推上去
      if(k in serverKeys||push[k])return;
      const v=store.get(k);
      if(v!==null)push[k]={t:syncStampGet(k)||Date.now(),v};
    });
  }finally{fileStore.mute=false;}
  if(Object.keys(push).length){fileStore.pending=new Map(Object.entries(push));fileStoreFlush();}
  // localStorage 变了，内存里那两份对象还是旧值——在这里就地刷新，调用方不必记得这件事
  if(changed){watchReload();favReload();}
  return changed;
}
function fileStoreInfo(){return {usable:fileStoreUsable(),on:fileStore.on,fail:fileStore.fail,lastAt:fileStore.lastAt,pulled:fileStore.pulled};}

/* ===== 导出 / 导入 =====
   用途有两个：① 换打开方式时把旧数据搬过来（file:// 与 http://127.0.0.1:端口 是两套存储）；
   ② 手动备一份到任意位置（U 盘、网盘），不必依赖项目文件夹还在。
   导出文件的形状和 data/store.json 完全一致——真出事时把它改名覆盖 store.json 也能救回来。 */
function storeExportDoc(){
  const keys={};
  store.keys().forEach(k=>{
    const v=store.get(k);
    if(v!==null)keys[k]={t:syncStampGet(k)||Date.now(),v};
  });
  return {v:1,ts:Date.now(),keys};
}
/* 导入走和「拉硬盘存档」完全相同的一套合并规则：信号存档取并集，其余比时间戳，旧的丢弃 */
function storeImportDoc(raw){
  let doc=null;
  try{doc=typeof raw==='string'?JSON.parse(raw):raw;}catch(e){return {ok:false,msg:'文件内容不是合法 JSON'};}
  if(!doc||!doc.keys||typeof doc.keys!=='object')return {ok:false,msg:'这份文件里没有 keys，不像是本项目的存档'};
  const n=Object.keys(doc.keys).length;
  if(!n)return {ok:false,msg:'这份存档是空的'};
  const changed=fileStoreMerge(doc.keys);
  // 合并只负责「本地认不认这份数据」；导入时硬盘那边还没有，得主动推一遍，
  // 否则自选 / 查询历史要等到下次改动才会落盘（file:// 下这里是空操作）
  Object.keys(doc.keys).forEach(k=>{if(store.get(k)!==null)fileStoreQueue(k);});
  return {ok:true,changed,imported:n,ledger:ledgerStats()};
}

/* 合并后 localStorage 变了，但内存里那几份对象还是旧值——必须就地刷新 */
function watchReload(){
  const fresh=(()=>{try{return JSON.parse(store.get(WATCH_KEY)||'{}')||{};}catch(e){return {};}})();
  Object.keys(watchlist).forEach(k=>{delete watchlist[k];});
  Object.entries(fresh).forEach(([k,v])=>{watchlist[k]=v;});
}
function favReload(){
  const fresh=(()=>{try{return JSON.parse(store.get(FAV_KEY)||'{}')||{};}catch(e){return {};}})();
  Object.keys(favlist).forEach(k=>{delete favlist[k];});
  Object.entries(fresh).forEach(([k,v])=>{favlist[k]=v;});
}
/* 所有写入都经过 store.set / store.del：在这里挂上「顺手推一份到硬盘」，调用方无需关心 */
store.set=function(k,v){const ok=storeSetRaw(k,v);if(ok)fileStoreQueue(k);return ok;};
store.del=function(k){storeDelRaw(k);fileStoreQueue(k);};
if(typeof window!=='undefined'&&window.addEventListener){
  // 关页面时还有没推完的改动：keepalive 的请求能活过页面卸载
  window.addEventListener('pagehide',()=>{if(fileStore.pending&&fileStore.pending.size)fileStoreFlush();});
}

