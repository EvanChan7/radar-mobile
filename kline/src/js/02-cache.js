/* ============================================================
 * chip_lab · cache
 * 文件：src/js/02-cache.js
 * 职责：本地持久化与查询历史（不再持久化 K 线 / 资金流缓存）
 * 依赖：自包含。localStorage + profile 镜像 + IndexedDB 双写恢复，与最近查询/自选/设置
 * 导出（全局）：CACHE_NS, CACHE_MAX_CODES, CACHE_TTL, lsAvailable, memStore, store, cacheKey, evictOldest, cacheSet, cacheRead, cacheResult, cacheStats, cacheClear, LEDGER_KEY, ledgerReadAll, ledgerGet, ledgerSave, ledgerStats, ledgerClear, fmtTime, WATCH_KEY, watchlist, watchEntries, rememberStock, offlineMode, FAV_KEY, favlist, isFav, favEntries, toggleFav, removeFav, STORE_API, fileStoreInfo, fileStorePull, fileStoreFlush, mergeLedgerRaw, watchReload, favReload, storeExportDoc, storeImportDoc, USER_SETTING_KEYS, markUserField, idbRestoreProfile, exportUserBackup, importUserBackup
 * 说明：classic script 共享全局作用域，跨文件符号在「调用时」求值；
 *       编号即加载顺序，新增模块请同步修改 index.html 的 script 列表。
 * ============================================================ */
'use strict';
/* ===== 存储层：Safari 5MB 配额防护 + 不缓存 K 线 =====
   - K 线 / 资金流 / 暗盘历史一律不写 localStorage，启动时主动清理历史遗留缓存键
   - localStorage 写入如遇配额溢出，自动清理同源可丢弃缓存后重试
   - 自选（favorites）、最近查询（watchlist）与界面设置（subCharts/mainMode/chipOn）
     采用「localStorage 主键 + profile 镜像 + IndexedDB 异步双写」三层防护 */
const CACHE_NS='chip_lab:v2:';
const CACHE_MAX_CODES=0;
const CACHE_TTL=5*60*1000;
const lsAvailable=(()=>{try{const k=CACHE_NS+'probe';localStorage.setItem(k,'1');localStorage.removeItem(k);return true;}catch(e){return false;}})();
const memStore=new Map();
let storageWriteFailed=false;
function evictDisposableStorage(){
  if(!lsAvailable)return;
  try{
    const drop=[];
    for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i);
      if(!k)continue;
      if(k.startsWith(CACHE_NS+'kline:')||k.startsWith(CACHE_NS+'flow:')||k.startsWith('dark_hist:')||k.startsWith('chip_lab:v1:')||k.startsWith('em_radar_real_snap_')||k==='em_radar_mkt_vol5_v1'){
        drop.push(k);
      }
    }
    drop.forEach(k=>{try{localStorage.removeItem(k);}catch(e){}});
  }catch(e){}
}
const CRITICAL_PREFIX=['favorites','watchlist','settings:','signalLedger'];
const isCriticalKey=k=>CRITICAL_PREFIX.some(p=>String(k||'').startsWith(p));
const store={
  get(k){try{return lsAvailable?localStorage.getItem(CACHE_NS+k):(memStore.get(k)??null);}catch(e){return null;}},
  set(k,v){
    try{
      if(lsAvailable)localStorage.setItem(CACHE_NS+k,v);else memStore.set(k,v);
      storageWriteFailed=false;
      return true;
    }catch(e){
      // 配额溢出：清理同源可丢弃行情缓存后重试一次，绝不让用户自选与设置静默写丢
      try{
        evictDisposableStorage();
        if(lsAvailable)localStorage.setItem(CACHE_NS+k,v);else memStore.set(k,v);
        storageWriteFailed=false;
        return true;
      }catch(e2){
        storageWriteFailed=true;
        if(isCriticalKey(k)){
          try{window.dispatchEvent(new CustomEvent('store-write-failed',{detail:{key:k}}));}catch(e3){}
        }
        return false;
      }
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
function evictOldest(){evictDisposableStorage();}
function cacheSet(){return false;}
function cacheRead(){return null;}
function cacheResult(kind){
  return {status:'rejected',reason:new Error('不缓存历史'+(kind==='kline'?'日K':'资金流')+'，请联网获取最新数据')};
}
function cacheStats(){return {codes:0,latest:0};}
function cacheClear(){evictDisposableStorage();}

/* 启动时立刻清理历史版本遗留的 K 线 / 资金流 / 暗盘缓存，释放 Safari 宝贵的 5MB localStorage 配额 */
(function purgeLegacyKlineCache(){
  evictDisposableStorage();
  try{
    const raw=lsAvailable?localStorage.getItem('chip_lab:sync:stamps'):null;
    if(raw){
      const m=JSON.parse(raw);
      if(m&&typeof m==='object'){
        let changed=false;
        Object.keys(m).forEach(k=>{if(k.startsWith('kline:')||k.startsWith('flow:')){delete m[k];changed=true;}});
        if(changed)localStorage.setItem('chip_lab:sync:stamps',JSON.stringify(m));
      }
    }
  }catch(e){}
})();

/* ===== 信号存档：慧眼主图「已经给过的结论不许抹掉」=====
   这里存的是「14:57 当时屏幕上亮着的信号」：当天 14:57 起记录一次并锁死，之后只读。
   控制体积上限，避免占用过多 localStorage 空间影响自选与设置保存。 */
const LEDGER_KEY='signalLedger:v2';
const LEDGER_MAX_DATES=120;
const LEDGER_MAX_CODES=50;
const LEDGER_MAX_BYTES=120*1024;
function ledgerReadAll(){
  try{const v=JSON.parse(store.get(LEDGER_KEY)||'{}');return v&&typeof v==='object'?v:{};}catch(e){return {};}
}
/* 取某只股票的存档：{ '2026-09-29': ['buy','full'], ... } */
function ledgerGet(code){
  if(!/^\d{6}$/.test(String(code||'')))return {};
  const box=ledgerReadAll()[code];
  return box&&box.d&&typeof box.d==='object'?box.d:{};
}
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
  const favOf=c=>(typeof favlist==='object'&&favlist&&favlist[c])?1:0;   // 自选股的记录优先保留
  const sorted=Object.entries(all).sort((a,b)=>(favOf(b[0])-favOf(a[0]))||((b[1]?.u||0)-(a[1]?.u||0))).slice(0,LEDGER_MAX_CODES);
  const trimmed={};
  sorted.forEach(([c,v])=>trimmed[c]=v);
  let json=JSON.stringify(trimmed);
  while(json.length>LEDGER_MAX_BYTES&&sorted.length>1){
    sorted.pop();
    const next={};sorted.forEach(([c,v])=>next[c]=v);
    json=JSON.stringify(next);
  }
  store.set(LEDGER_KEY,json);
}
function ledgerStats(){
  const all=ledgerReadAll();
  let codes=0,days=0;
  Object.keys(all).forEach(c=>{const d=all[c]?.d;if(d&&typeof d==='object'){codes++;days+=Object.keys(d).length;}});
  return {codes,days};
}
function ledgerClear(){store.del(LEDGER_KEY);}
function fmtTime(ts){if(!ts)return '—';return new Date(ts).toLocaleString('zh-CN',{hour12:false,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});}

/* ===== 用户核心配置与自选的双写保护层（localStorage + profile 镜像 + IndexedDB） =====
   Safari 在存储吃紧或长期未访问时可能清理部分键或超出 5MB 静默丢写；
   把「自选股 + 最近查询 + 副图设置 + 主图口径 + 筹码开关」集中做一份轻量镜像，
   写入时同步写 localStorage 镜像 + 异步写 IndexedDB；启动时反向核对恢复。 */
const PROFILE_BAK_KEY='profile:bak:v1';
const USER_SETTING_KEYS=['settings:subCharts','settings:mainMode','settings:chipOn'];
const IDB_NAME='chip_lab_user_db',IDB_STORE='kv',IDB_KEY='profile';

function readProfileBak(){
  try{
    const p=JSON.parse(store.get(PROFILE_BAK_KEY)||'null');
    if(p&&typeof p==='object'&&p.data&&typeof p.data==='object')return p;
  }catch(e){}
  return {v:1,ts:0,updated:{},data:{}};
}
function buildCurrentProfile(){
  const bak=readProfileBak();
  const data={...(bak.data||{})};
  const updated={...(bak.updated||{})};
  const syncField=(field,rawVal)=>{
    if(rawVal!==null&&rawVal!==undefined){
      data[field]=rawVal;
      if(!updated[field])updated[field]=bak.ts||Date.now();
    }
  };
  syncField('favorites',store.get('favorites'));
  syncField('watchlist',store.get('watchlist'));
  syncField('subCharts',store.get('settings:subCharts'));
  syncField('mainMode',store.get('settings:mainMode'));
  syncField('chipOn',store.get('settings:chipOn'));
  return {v:1,ts:Math.max(bak.ts||0,Date.now()),updated,data};
}
function idbOpen(){
  if(typeof indexedDB==='undefined')return Promise.resolve(null);
  return new Promise(resolve=>{
    try{
      const req=indexedDB.open(IDB_NAME,1);
      req.onupgradeneeded=()=>{
        try{const db=req.result;if(!db.objectStoreNames.contains(IDB_STORE))db.createObjectStore(IDB_STORE);}catch(e){}
      };
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>resolve(null);
    }catch(e){resolve(null);}
  });
}
function idbWriteProfile(doc){
  return idbOpen().then(db=>{
    if(!db)return false;
    return new Promise(resolve=>{
      try{
        const tx=db.transaction(IDB_STORE,'readwrite');
        tx.objectStore(IDB_STORE).put(doc,IDB_KEY);
        tx.oncomplete=()=>{try{db.close();}catch(e){}resolve(true);};
        tx.onerror=()=>{try{db.close();}catch(e){}resolve(false);};
      }catch(e){try{db.close();}catch(e2){}resolve(false);}
    });
  });
}
function idbReadProfile(){
  return idbOpen().then(db=>{
    if(!db)return null;
    return new Promise(resolve=>{
      try{
        const tx=db.transaction(IDB_STORE,'readonly');
        const req=tx.objectStore(IDB_STORE).get(IDB_KEY);
        req.onsuccess=()=>{try{db.close();}catch(e){}resolve(req.result&&typeof req.result==='object'?req.result:null);};
        req.onerror=()=>{try{db.close();}catch(e){}resolve(null);};
      }catch(e){try{db.close();}catch(e2){}resolve(null);}
    });
  });
}
let idbSaveTimer=null;
function scheduleIdbSync(doc){
  if(idbSaveTimer)clearTimeout(idbSaveTimer);
  idbSaveTimer=setTimeout(()=>{idbSaveTimer=null;idbWriteProfile(doc);},120);
}
function markUserField(field,rawVal){
  const bak=readProfileBak();
  const now=Date.now();
  bak.v=1;
  bak.ts=now;
  bak.updated=bak.updated||{};
  bak.data=bak.data||{};
  bak.updated[field]=now;
  bak.data[field]=String(rawVal);
  const payload=JSON.stringify(bak);
  try{if(lsAvailable)localStorage.setItem(CACHE_NS+PROFILE_BAK_KEY,payload);else memStore.set(PROFILE_BAK_KEY,payload);}catch(e){
    try{evictDisposableStorage();if(lsAvailable)localStorage.setItem(CACHE_NS+PROFILE_BAK_KEY,payload);}catch(e2){}
  }
  scheduleIdbSync(bak);
}
const FIELD_TO_LS_KEY={favorites:'favorites',watchlist:'watchlist',subCharts:'settings:subCharts',mainMode:'settings:mainMode',chipOn:'settings:chipOn'};

/* 启动时先用同源 localStorage 的 profile:bak:v1 同步兜底：只要主键缺失而镜像里有，立即写回 */
(function syncRestoreFromBak(){
  const bak=readProfileBak();
  if(!bak||!bak.data)return;
  Object.entries(FIELD_TO_LS_KEY).forEach(([field,lsKey])=>{
    const cur=store.get(lsKey),bVal=bak.data[field];
    if(cur===null&&typeof bVal==='string'){
      store.set(lsKey,bVal);
    }
  });
})();

/* 异步从 IndexedDB 对账恢复：若 Safari 清空了 localStorage 而 IndexedDB 仍在，自动把自选与设置救回 */
async function idbRestoreProfile(){
  try{
    if(typeof navigator!=='undefined'&&navigator.storage&&typeof navigator.storage.persist==='function'){
      navigator.storage.persist().catch(()=>{});
    }
  }catch(e){}
  const idbDoc=await idbReadProfile();
  const localBak=buildCurrentProfile();
  if(!idbDoc||!idbDoc.data){
    // IndexedDB 尚无记录：若本地已有用户数据，立刻写入 IndexedDB 作为第一份异构备份
    const hasLocal=Object.values(FIELD_TO_LS_KEY).some(k=>store.get(k)!==null);
    if(hasLocal){
      storeSetRaw(CACHE_NS+PROFILE_BAK_KEY,JSON.stringify(localBak));
      await idbWriteProfile(localBak);
    }
    return {restored:false,fields:[]};
  }
  const restoredFields=[];
  const merged={v:1,ts:Math.max(localBak.ts||0,idbDoc.ts||0),updated:{...(localBak.updated||{})},data:{...(localBak.data||{})}};
  Object.entries(FIELD_TO_LS_KEY).forEach(([field,lsKey])=>{
    const cur=store.get(lsKey);
    const lt=Number(localBak.updated?.[field])||0;
    const rt=Number(idbDoc.updated?.[field])||0;
    const rVal=idbDoc.data[field];
    if(typeof rVal!=='string')return;
    // 主键丢失、或 IndexedDB 更新时间戳严格更新时恢复
    const curMissing=cur===null||(field==='favorites'&&cur==='{}'&&lt===0)||(field==='watchlist'&&cur==='{}'&&lt===0);
    if(curMissing||(rt>lt)){
      store.set(lsKey,rVal);
      merged.updated[field]=Math.max(lt,rt)||Date.now();
      merged.data[field]=rVal;
      restoredFields.push(field);
    }
  });
  try{if(lsAvailable)localStorage.setItem(CACHE_NS+PROFILE_BAK_KEY,JSON.stringify(merged));else memStore.set(PROFILE_BAK_KEY,JSON.stringify(merged));}catch(e){}
  if(!restoredFields.length&&localBak.ts>(idbDoc.ts||0)){
    await idbWriteProfile(merged);
  }
  if(restoredFields.includes('watchlist'))watchReload();
  if(restoredFields.includes('favorites'))favReload();
  return {restored:restoredFields.length>0,fields:restoredFields};
}

/* ===== 查询历史：驱动搜索框联想 ===== */
const WATCH_KEY='watchlist';
const watchlist=(()=>{try{return JSON.parse(store.get(WATCH_KEY)||'{}')||{};}catch(e){return {};}})();
function watchEntries(){return Object.entries(watchlist).filter(([k])=>/^\d{6}$/.test(k)).sort((a,b)=>(b[1]?.ts||0)-(a[1]?.ts||0));}
function rememberStock(code,name){
  const latest=watchEntries().reduce((m,[,v])=>Math.max(m,v?.ts||0),0);
  watchlist[code]={name:name||watchlist[code]?.name||'',ts:Math.max(Date.now(),latest+1)};
  const keep=watchEntries().slice(0,30);
  Object.keys(watchlist).forEach(k=>delete watchlist[k]);
  keep.forEach(([k,v])=>watchlist[k]=v);
  const raw=JSON.stringify(watchlist);
  store.set(WATCH_KEY,raw);
  markUserField('watchlist',raw);
}
let offlineMode=false;

/* ===== 自选股：与「最近查询」分开存 ===== */
const FAV_KEY='favorites';
const favlist=(()=>{try{return JSON.parse(store.get(FAV_KEY)||'{}')||{};}catch(e){return {};}})();
const isFav=code=>!!favlist[code];
function favEntries(){return Object.entries(favlist).filter(([k])=>/^\d{6}$/.test(k)).sort((a,b)=>(b[1]?.ts||0)-(a[1]?.ts||0));}
function saveFav(){
  const raw=JSON.stringify(favlist);
  const ok=store.set(FAV_KEY,raw);
  markUserField('favorites',raw);
  return ok;
}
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

function exportUserBackup(){
  const doc=buildCurrentProfile();
  return {app:'chip_lab',v:2,exportedAt:new Date().toISOString(),profile:doc,ledger:ledgerReadAll()};
}
function importUserBackup(raw){
  let doc=null;
  try{doc=typeof raw==='string'?JSON.parse(raw):raw;}catch(e){return {ok:false,msg:'文件不是合法 JSON'};}
  if(doc&&doc.keys&&typeof doc.keys==='object')return storeImportDoc(doc);
  if(!doc||!doc.profile||!doc.profile.data)return {ok:false,msg:'备份文件格式不识别'};
  const p=doc.profile,now=Date.now();
  let count=0;
  Object.entries(FIELD_TO_LS_KEY).forEach(([field,lsKey])=>{
    const val=p.data[field];
    if(typeof val==='string'){
      store.set(lsKey,val);
      markUserField(field,val);
      count++;
    }
  });
  if(doc.ledger&&typeof doc.ledger==='object'){
    const merged=mergeLedgerRaw(store.get(LEDGER_KEY)||'{}',JSON.stringify(doc.ledger));
    store.set(LEDGER_KEY,merged);
  }
  watchReload();favReload();
  return {ok:true,imported:count,changed:true,ledger:ledgerStats(),ts:now};
}

/* ===== 轻量备份码（可复制粘贴进 iPhone 备忘录，防 Safari 7天自动清理） ===== */
const BACKUP_PREFIX='GSX1:';
function backupCodeExport(){
  const doc={v:1,ts:Date.now(),fav:favlist,sub:null,mode:store.get('settings:mainMode'),chip:store.get('settings:chipOn')};
  try{doc.sub=JSON.parse(store.get('settings:subCharts')||'null');}catch(e){}
  return BACKUP_PREFIX+btoa(unescape(encodeURIComponent(JSON.stringify(doc))));
}
function backupCodeImport(code){
  try{
    const raw=String(code||'').trim();
    if(!raw.startsWith(BACKUP_PREFIX))return {ok:false,msg:'这不是备份码（应以 '+BACKUP_PREFIX+' 开头）'};
    const doc=JSON.parse(decodeURIComponent(escape(atob(raw.slice(BACKUP_PREFIX.length)))));
    if(!doc||typeof doc!=='object')return {ok:false,msg:'备份码内容无法解析'};
    let n=0;
    if(doc.fav&&typeof doc.fav==='object'){
      Object.entries(doc.fav).forEach(([c,v])=>{if(/^\d{6}$/.test(c)&&!favlist[c]){favlist[c]=v;n++;}});
      saveFav();
    }
    if(Array.isArray(doc.sub)){
      const sRaw=JSON.stringify(doc.sub);
      store.set('settings:subCharts',sRaw);
      markUserField('subCharts',sRaw);
    }
    if(doc.mode){
      const mRaw=String(doc.mode);
      store.set('settings:mainMode',mRaw);
      markUserField('mainMode',mRaw);
    }
    if(doc.chip!=null){
      const cRaw=String(doc.chip);
      store.set('settings:chipOn',cRaw);
      markUserField('chipOn',cRaw);
    }
    return {ok:true,added:n,total:Object.keys(favlist).length};
  }catch(e){return {ok:false,msg:'备份码已损坏或不完整'};}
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
      if(k.startsWith('kline:')||k.startsWith('flow:'))return;   // 不再同步或回写 K 线 / 资金流缓存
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

