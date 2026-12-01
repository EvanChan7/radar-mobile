/* ============================================================
 * chip_lab · api
 * 文件：src/js/07-api.js
 * 职责：东财数据接口层
 * 依赖：自包含。EM / PROXY / SUGGEST 端点、代理探测、请求闸门、fetch + JSONP 请求、日K 与资金流拉取合并、名称联想搜索
 * 导出（全局）：EM, PROXY, SUGGEST, emEndpoints, detectProxy, marketSecid, queryURL, jsonp, GATE, gateRun, gateCooling, gateCoolRemain, gateBreakers, gateReset, isUpstreamDown, friendlyUpstreamError, emRequest, fetchEastmoneyKline, parseFlowResponse, FLOW_MIN_DAYS, flowFields, mergeFlowRows, fetchEastmoneyFlow, parseSuggest, searchStocks
 * 说明：classic script 共享全局作用域，跨文件符号在「调用时」求值；
 *       编号即加载顺序，新增模块请同步修改 index.html 的 script 列表。
 * ============================================================ */
'use strict';
/* ===== 数据通道 =====
   dev：file:// 直接打开，浏览器直连东财（fetch CORS 优先，JSONP 兜底）
   prod：用 server.js 托管时，自动探测到同源 /api/em/* 代理并切换，统一跨域与服务端缓存 */
const EM={
  kline:'https://push2his.eastmoney.com/api/qt/stock/kline/get',
  flow:'https://push2.eastmoney.com/api/qt/stock/fflow/kline/get',
  flowFallback:'https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get'
};
const PROXY={kline:'/api/em/kline',flow:'/api/em/flow',flowFallback:'/api/em/flow-history',suggest:'/api/em/suggest'};
/* 名称联想：东财 suggest 接口支持按代码 / 名称 / 拼音检索，但响应没有 CORS 头，
   因此直连模式走 JSONP，代理模式走同源 /api/em/suggest（参数与结果结构保持一致） */
const SUGGEST={api:'https://searchapi.eastmoney.com/api/suggest/get',token:'D43BF722C8E33BDC906FB84D85E326E8',type:14,count:10};
let emEndpoints=EM;

/* ===== 上游请求闸门：限速 / 去重 / 熔断 =====
   为什么需要：东财对免费历史接口有源 IP 配额。超限后它不会返回 403 或 429，
   而是在 TCP 层直接断开——curl 看到 "Empty reply from server"，浏览器侧只看到
   `TypeError: Failed to fetch`，没有任何状态码可供判断。2026-11-11 实测：
   历史日K / 历史资金流 / push2delay / 82 前缀全部空回复，而实时快照与名称联想正常，
   说明是按「源 IP + 接口类别」降级，不是整体宕机。
   客户端唯一能做的就是把请求节奏压下来，并且失败后立刻停手：
   - 限速：两次上游请求至少间隔 GATE.minGap 毫秒，在途不超过 GATE.maxConc 个
   - 去重：同一资源在途时复用同一个 Promise（反复切股票、连点刷新不会叠加请求）
   - 熔断：同一接口族连续失败 GATE.failThreshold 次后冷却 GATE.cooldown，
     冷却期内直接失败，交给上层走备用源，绝不再去撞上游
   熔断状态写入 localStorage：刷新页面不会重置，否则最常用的「刷新」动作会
   立刻重新打一遍上游，等于熔断形同虚设。 */
const GATE={minGap:450,maxConc:2,failThreshold:3,cooldown:8*60*1000};
const BREAKER_KEY='breaker';
const gate={queue:[],inflight:0,lastAt:0,timer:null,inflightMap:new Map(),breakers:new Map()};
(function restoreBreakers(){
  try{
    const raw=JSON.parse(store.get(BREAKER_KEY)||'null');
    if(raw&&typeof raw==='object')Object.entries(raw).forEach(([k,v])=>{if(v&&typeof v==='object')gate.breakers.set(k,{fails:+v.fails||0,until:+v.until||0,lastFail:+v.lastFail||0});});
  }catch(e){/* 结构损坏就当作无记录 */}
})();
function persistBreakers(){
  try{
    const out={};
    gate.breakers.forEach((v,k)=>{
      // 只保留仍在冷却中或近期失败过的记录，避免无限膨胀
      if(v.until>Date.now()||Date.now()-v.lastFail<24*3600*1000)out[k]=v;
    });
    store.set(BREAKER_KEY,JSON.stringify(out));
  }catch(e){}
}
function gateBreakers(){return gate.breakers;}
function gateReset(src){
  if(src)gate.breakers.delete(src);else gate.breakers.clear();
  persistBreakers();
}
function gateCooling(src){
  const b=gate.breakers.get(src);
  if(!b)return false;
  if(b.until>Date.now())return true;
  // 冷却期已过：清零计数，允许重新试探
  if(b.until>0){b.until=0;b.fails=0;persistBreakers();}
  return false;
}
function gateCoolRemain(src){
  const b=gate.breakers.get(src);
  return b&&b.until>Date.now()?Math.ceil((b.until-Date.now())/1000):0;
}
function gateNoteFail(src){
  const b=gate.breakers.get(src)||{fails:0,until:0,lastFail:0};
  b.fails+=1;b.lastFail=Date.now();
  if(b.fails>=GATE.failThreshold)b.until=Date.now()+GATE.cooldown;
  gate.breakers.set(src,b);persistBreakers();
  return b;
}
function gateNoteOk(src){
  if(gate.breakers.delete(src))persistBreakers();
}
/* 网络层失败：浏览器把 DNS / 连接被拒 / 连接被重置一律报成 TypeError，
   fetch 本身不暴露更细的原因；代理通道则表现为 5xx。 */
function isUpstreamDown(e){
  if(!e)return false;
  if(e.name==='AbortError')return true;
  if(e.name==='TypeError')return true;
  const m=String(e.message||'');
  return /Failed to fetch|NetworkError|Load failed|network error|Empty reply|net::ERR|fetch failed|socket hang up|请求超时|脚本加载失败/i.test(m)||/\b(429|50[0-4])\b/.test(m);
}
/* 把底层错误翻译成用户能据此行动的话。上层直接展示 message，
   所以这里必须说清「是谁拒绝了、下一步做什么」，不要只丢一个 Failed to fetch。 */
function friendlyUpstreamError(e,src){
  if(!e)return '未知错误';
  if(e.code==='COOLING')return e.message;
  const m=String(e.message||'');
  if(isUpstreamDown(e))return `${src||'上游'}拒绝连接（网络层被断开，通常是该 IP 访问过于频繁被限流），不是本地网络故障`;
  if(/HTTP 5\d\d/.test(m))return `${src||'上游'}返回服务端错误（${m}），通常是上游限流或维护`;
  if(/HTTP 4\d\d/.test(m))return `${src||'上游'}拒绝请求（${m}）`;
  return m;
}
function gatePump(){
  if(!gate.queue.length)return;
  const wait=GATE.minGap-(Date.now()-gate.lastAt);
  if(wait>0){
    if(!gate.timer)gate.timer=setTimeout(()=>{gate.timer=null;gatePump();},wait);
    return;
  }
  if(gate.inflight>=GATE.maxConc)return;   // 等 gateRelease 触发下一轮
  gate.lastAt=Date.now();gate.inflight++;
  const next=gate.queue.shift();
  next();
  gatePump();                              // 继续尝试下一个（通常会被 minGap 拦下）
}
function gateAcquire(){return new Promise(resolve=>{gate.queue.push(resolve);gatePump();});}
function gateRelease(){gate.inflight=Math.max(0,gate.inflight-1);gatePump();}
/* src：接口族名（kline / flow / flow-history / suggest / tencent），熔断按它分组。
   key：去重键，同一 key 在途时复用同一个 Promise。 */
async function gateRun(src,key,fn){
  if(gateCooling(src)){
    const err=new Error(`${src} 已暂停请求 ${gateCoolRemain(src)} 秒（连续 ${GATE.failThreshold} 次失败，疑似上游限流）`);
    err.code='COOLING';throw err;
  }
  if(key&&gate.inflightMap.has(key))return gate.inflightMap.get(key);
  const task=(async()=>{
    await gateAcquire();
    try{
      const r=await fn();
      gateNoteOk(src);
      return r;
    }catch(e){
      if(isUpstreamDown(e)&&e.code!=='COOLING')gateNoteFail(src);
      throw e;
    }finally{
      gateRelease();
    }
  })();
  if(key){
    gate.inflightMap.set(key,task);
    const clear=()=>gate.inflightMap.delete(key);
    task.then(clear,clear);
  }
  return task;
}

async function detectProxy(){
  if(location.protocol==='file:')return false;   // 本地文件模式没有同源服务，直接走直连
  const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),1200);
  try{
    const r=await fetch('/api/em/health',{cache:'no-store',signal:ctl.signal});
    const j=await r.json();
    if(r.ok&&j&&j.ok){emEndpoints=PROXY;return true;}
  }catch(e){/* 普通静态服务器没有该端点，保持直连 */}
  finally{clearTimeout(timer);}
  return false;
}
function marketSecid(code){return (/^(6|5|9)/.test(code)?'1.':'0.')+code;}
// 相对 URL 需要 base，否则同源代理路径会抛 Invalid URL
function queryURL(base,params){const u=new URL(base,location.href);Object.entries(params).forEach(([k,v])=>u.searchParams.set(k,String(v)));return u.toString();}
function jsonp(url,timeout=11000){
  return new Promise((resolve,reject)=>{
    const cb='emcb_'+Date.now()+'_'+Math.random().toString(36).slice(2,8),script=document.createElement('script');let done=false;
    const timer=setTimeout(()=>finish(new Error('JSONP 请求超时')),timeout);
    function finish(err,data){if(done)return;done=true;clearTimeout(timer);delete window[cb];script.remove();err?reject(err):resolve(data);}
    window[cb]=data=>finish(null,data);script.onerror=()=>finish(new Error('接口脚本加载失败或被跨域策略拦截'));
    const u=new URL(url,location.href);u.searchParams.set('cb',cb);u.searchParams.set('_',Date.now());script.src=u.toString();script.async=true;document.head.appendChild(script);
  });
}
function dedupeKey(base,params){
  const o={};Object.keys(params||{}).sort().forEach(k=>{if(k!=='_')o[k]=params[k];});
  return base+'|'+JSON.stringify(o);
}
async function emRequest(base,params,src='大市行情',allowJsonp){
  return gateRun(src,dedupeKey(base,params),async()=>{
    const url=queryURL(base,{...params,_:Date.now()});
    try{
      const response=await fetch(url,{method:'GET',mode:'cors',cache:'no-store',credentials:'omit'});
      if(!response.ok)throw new Error('HTTP '+response.status);
      const data=await response.json();if(data&&(data.rc===0||data.data))return data;
      throw new Error(data?.message||'接口未返回有效数据');
    }catch(fetchError){
      // 同源代理本身已解决跨域，JSONP 回退没有意义（且代理返回 JSON 不是可执行脚本）
      if(emEndpoints===PROXY)throw new Error('同源代理请求失败：'+(fetchError.message||'未知错误'));
      /* JSONP 能绕 CORS，绕不过网络层封禁，而这两件事在浏览器里都表现为 TypeError，
         无法区分。历史接口（kline/flow）东财本身回显 CORS 头，直连不需要 JSONP；
         一旦被限流，再打一次 JSONP 只是多一次请求、多等一次 11 秒超时，让情况更糟。
         所以默认不做回退，只在调用方明确要求时（如名称联想）才用。 */
      if(!allowJsonp)throw fetchError;
      try{const data=await jsonp(queryURL(base,params));if(data&&(data.rc===0||data.data))return data;throw new Error(data?.message||'JSONP 无有效数据');}
      catch(jsonpError){throw new Error((fetchError.message||'Fetch失败')+'；JSONP：'+(jsonpError.message||'失败'));}
    }
  });
}
/* 周期 → 东财 klt。101 为日线，5/15/30/60 为分钟线（东财按「分钟数」直传）。
   分钟线必须是前复权 fqt=1，否则跨除权日会出现价格缺口。 */
const KLT={day:101,m5:5,m15:15,m30:30,m60:60};
async function fetchEastmoneyKline(code,period='day'){
  const klt=KLT[period]||101;
  // lmt 统一取 KLINE_BARS（300）：300 根足够 MA60/60 日窗口预热 + 默认 120 根视图，不必多要
  const base={secid:marketSecid(code),fields1:'f1,f2,f3,f4,f5,f6',fields2:'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61',klt,fqt:1,lmt:KLINE_BARS};
  // 日线用很早的起始日表示「不限」，实际长度由 lmt 截断；分钟线不能带 beg/end，否则会被日期区间裁成很少几根
  const params=period==='day'?{...base,beg:19900101,end:20500101}:base;
  const json=await emRequest(EM.kline,params,'kline'),rows=json?.data?.klines;
  if(!Array.isArray(rows)||!rows.length)throw new Error('东财 K 线接口没有返回 klines');
  const raw={name:json.data.name||code,t:[],o:[],c:[],h:[],l:[],v:[],amount:[],hsl:[]};
  rows.forEach(line=>{const x=String(line).split(',');if(x.length<7)return;raw.t.push(x[0]);raw.o.push(+x[1]);raw.c.push(+x[2]);raw.h.push(+x[3]);raw.l.push(+x[4]);raw.v.push(+x[5]);raw.amount.push(+x[6]);raw.hsl.push(x.length>10&&x[10]!==''?+x[10]:null);});
  if(raw.t.length<10)throw new Error('东财 K 线有效记录不足');
  return raw;
}
const indexKlineCache=new Map();
async function fetchIndexKline(period='day'){
  const cached=indexKlineCache.get(period);
  if(cached&&Date.now()-cached.at<5*60*1000)return cached.map;
  const klt=KLT[period]||101;
  const base={secid:'1.000001',fields1:'f1,f2,f3',fields2:'f51,f53',klt,fqt:1,lmt:KLINE_BARS};
  const params=period==='day'?{...base,beg:19900101,end:20500101}:base;
  const json=await emRequest(EM.kline,params,'kline'),rows=json?.data?.klines;
  if(!Array.isArray(rows)||!rows.length)return null;
  const map=new Map();
  rows.forEach(line=>{const x=String(line).split(',');if(x.length>=2){const c=+x[1];if(Number.isFinite(c)&&c>0)map.set(String(x[0]).slice(0,10),c);}});
  indexKlineCache.set(period,{at:Date.now(),map});
  return map;
}
/* ===== 暗盘历史资金（含暗盘 m8，与股票卡片【主力资金】同源） =====
   quotederivates.eastmoney.com 支持按 date=YYYYMMDD 查询单只个股的 m8（含暗盘总额）。
   历史交易日结果永久缓存在 localStorage，仅最新一天实时刷新；分批并发拉取后回调刷新画布。 */
const DARK_HOST='https://quotederivates.eastmoney.com/datacenter/darktrade';
const darkMemCache=new Map();
function darkMarketOf(code){
  const c=String(code||'');
  if(c.startsWith('6')||c.startsWith('5'))return '1';
  if(c.startsWith('9')&&!c.startsWith('92'))return '1';
  return '0';
}
function loadDarkCache(code){
  if(darkMemCache.has(code))return darkMemCache.get(code);
  const map=new Map();
  try{
    const raw=localStorage.getItem('dark_hist:'+code);
    if(raw){const obj=JSON.parse(raw);Object.entries(obj).forEach(([k,v])=>{if(Number.isFinite(+v))map.set(k,+v);});}
  }catch(e){}
  darkMemCache.set(code,map);
  return map;
}
function saveDarkCache(code,map){
  try{
    const obj={};
    const entries=[...map.entries()].slice(-180);
    entries.forEach(([k,v])=>{obj[k]=v;});
    localStorage.setItem('dark_hist:'+code,JSON.stringify(obj));
  }catch(e){}
}
async function fetchDarkOneDay(code,dateStr){
  const ymd=dateStr.replace(/-/g,'');
  if(!/^\d{8}$/.test(ymd))return null;
  const q=`version=100&date=${ymd}&NumPerPage=20&sortflag=6&desc=1&market=${darkMarketOf(code)}&label=${encodeURIComponent('个股')}&StartPage=1&code=${code}`;
  const url=`${DARK_HOST}?${q}&_=${Date.now()}`;
  let j=null;
  try{
    const r=await fetch(url,{mode:'cors'});
    if(r.ok)j=await r.json();
  }catch(e){}
  if(!j){
    try{j=await jsonp(url,'cb');}catch(e){return null;}
  }
  if(!j||j.errid!==0||!Array.isArray(j.data))return null;
  const row=j.data.find(x=>String(x['4']||'').replace(/\D/g,'')===code);
  if(!row)return null;
  const m8=+row['8'];
  return Number.isFinite(m8)?m8:null;
}
async function fetchDarkHistory(code,dates,onBatch){
  const map=loadDarkCache(code);
  const lastDate=dates.length?dates[dates.length-1]:'';
  const todo=dates.filter(d=>d===lastDate||!map.has(d)).reverse();
  if(!todo.length)return map;
  const CONC=6;
  for(let i=0;i<todo.length;i+=CONC){
    if(st.code!==code||isMinutePeriod())break;
    const chunk=todo.slice(i,i+CONC);
    const res=await Promise.all(chunk.map(d=>fetchDarkOneDay(code,d).then(v=>[d,v])));
    let changed=false;
    res.forEach(([d,v])=>{if(v!=null){map.set(d,v);changed=true;}});
    if(changed){
      saveDarkCache(code,map);
      if(typeof onBatch==='function')onBatch(map);
    }
  }
  return map;
}
function parseFlowResponse(json){
  const rows=json?.data?.klines||json?.data?.daykline||json?.data?.items||[];
  if(!Array.isArray(rows))return [];
  return rows.map(line=>{
    const x=Array.isArray(line)?line:String(line).split(',');
    if(x.length<3)return null;
    const num=i=>x[i]===undefined||x[i]===''||x[i]==='-'?null:Number(x[i]);
    const f={date:String(x[0]).slice(0,10),main:num(1),small:num(2),medium:num(3),large:num(4),superLarge:num(5),mainPct:num(6),smallPct:num(7),mediumPct:num(8),largePct:num(9),superPct:num(10),close:num(11),changePct:num(12),flowAmount:num(13)};
    if(f.main==null&&!Number.isFinite(f.large)&&!Number.isFinite(f.superLarge))return null;
    if(f.main==null)f.main=(f.large||0)+(f.superLarge||0);
    return f;
  }).filter(x=>x&&/^\d{4}-\d{2}-\d{2}$/.test(x.date)&&Number.isFinite(x.main));
}
/* ===== 资金流：修掉「主端点只返回 1 条当日数据即判成功、永不回退」的缺陷 =====
   策略：历史端点 + 当日端点并行请求 → 按日期合并 → 同一天保留字段更完整的记录
   任一端点成功即可渲染；两个都失败才由 load() 转本地缓存兜底 */
const FLOW_MIN_DAYS=20;
function flowFields(f){return ['main','small','medium','large','superLarge','mainPct','smallPct','mediumPct','largePct','superPct','close','changePct','flowAmount'].reduce((n,k)=>n+(Number.isFinite(f[k])?1:0),0);}
function mergeFlowRows(groups){
  const map=new Map();
  groups.flat().forEach(f=>{
    const prev=map.get(f.date);
    if(!prev||flowFields(f)>flowFields(prev))map.set(f.date,f);
  });
  return [...map.values()].sort((a,b)=>a.date.localeCompare(b.date));
}
async function fetchEastmoneyFlow(code){
  const params={secid:marketSecid(code),klt:101,lmt:800,fields1:'f1,f2,f3,f7',fields2:'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65'};
  const targets=[
    {ep:emEndpoints.flowFallback,label:'push2his · fflow/daykline/get',src:'flow-history'},
    {ep:emEndpoints.flow,label:'push2 · fflow/kline/get',src:'flow'}
  ];
  const settled=await Promise.allSettled(targets.map(async t=>{
    const json=await emRequest(t.ep,params,t.src),rows=parseFlowResponse(json);
    if(!rows.length)throw new Error(t.label+' 无有效记录');
    return {rows,label:t.label};
  }));
  const ok=settled.filter(r=>r.status==='fulfilled').map(r=>r.value);
  // 两个端点同时被限流时，翻译出来的话是一样的，去重后再拼，否则界面会重复同一句
  if(!ok.length)throw new Error([...new Set(settled.map(r=>friendlyUpstreamError(r.reason,'东财资金流')))].join('；'));
  const rows=mergeFlowRows(ok.map(x=>x.rows)),partial=rows.length<FLOW_MIN_DAYS;
  // 只剩当日一条，说明历史端点被上游拒绝：这不是「样本偏少」，而是功能退化，必须说清楚
  const onlyToday=rows.length<=1;
  const partialNote=!partial?'':onlyToday
    ? '历史资金流接口当前不可用（上游疑似限流或维护），仅取到当日 1 条记录；20 日累计与资金分层统计无法计算'
    : `资金流历史样本不足 ${FLOW_MIN_DAYS} 日，评分解释力有限`;
  return {rows,source:ok.map(x=>x.label).join(' + '),partial,partialNote,onlyToday};
}
/* ===== 名称联想（搜索框）：支持 6 位代码 / 中文名称 / 拼音首字母 =====
   响应结构：{ QuotationCodeTable: { Data: [{ Code, Name, Classify, SecurityTypeName, ... }] } }
   只保留 Classify==='AStock' 且代码为 6 位数字的记录：本工具的日K与资金流接口只面向 A 股，
   港股、美股、期货、三板、板块等即使能查到也无法诊断，混进候选只会误导。
   接口没有 CORS 头，所以直连模式走 JSONP，代理模式走同源 /api/em/suggest。 */
const suggestCache=new Map();
const SUGGEST_TTL=120000,SUGGEST_CACHE_MAX=80;
function parseSuggest(json){
  const data=json?.QuotationCodeTable?.Data;
  if(!Array.isArray(data))return [];
  return data.filter(x=>x&&x.Classify==='AStock'&&/^\d{6}$/.test(x.Code))
    .map(x=>({code:x.Code,name:String(x.Name||''),market:String(x.SecurityTypeName||'')}));
}
async function searchStocks(keyword){
  const kw=String(keyword||'').trim();
  if(!kw)return [];
  const hit=suggestCache.get(kw);
  if(hit&&Date.now()-hit.ts<SUGGEST_TTL)return hit.list;
  let json=null;
  if(emEndpoints===PROXY){
    try{
      const r=await fetch(queryURL(PROXY.suggest,{input:kw,type:SUGGEST.type,token:SUGGEST.token,count:SUGGEST.count}),{cache:'no-store',credentials:'omit'});
      if(r.ok)json=await r.json();
    }catch(e){json=null;}   // 代理异常时退回 JSONP，保证名称搜索不因通道问题失效
  }
  if(!json)json=await jsonp(queryURL(SUGGEST.api,{input:kw,type:SUGGEST.type,token:SUGGEST.token,count:SUGGEST.count}),8000);
  const list=parseSuggest(json);
  if(list.length){
    if(suggestCache.size>=SUGGEST_CACHE_MAX)suggestCache.delete(suggestCache.keys().next().value);
    suggestCache.set(kw,{ts:Date.now(),list});
  }
  return list;
}
