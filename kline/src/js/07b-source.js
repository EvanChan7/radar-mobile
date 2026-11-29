/* ============================================================
 * chip_lab · source（备用行情源）
 * 文件：src/js/07b-source.js
 * 职责：腾讯财经日K / 分钟K 备源、换手率补全、多源编排（东财优先 → 腾讯兜底）
 * 依赖：01-core.js（clamp/avg/PERIOD_LABEL/isMinutePeriod）、07-api.js（gateRun/isUpstreamDown/friendlyUpstreamError/marketSecid/fetchEastmoneyKline）
 * 导出（全局）：TENCENT, TENCENT_MIN, TX_PERIOD, txSymbol, parseTencentKline, fetchTencentKline, parseTencentMinute, fetchTencentMinutes, fetchKlineWithFallback
 * 说明：classic script 共享全局作用域，跨文件符号在「调用时」求值；
 *       编号即加载顺序，新增模块请同步修改 index.html 的 script 列表。
 * ============================================================ */
'use strict';
/* ===== 为什么需要备源 =====
   东财 push2his 这组历史接口对源 IP 有配额，超限后是 TCP 层直接断连（无状态码）。
   2026-11-11 实测：东财历史日K、历史资金流、push2delay、82 前缀全部空回复，
   而实时快照与名称联想仍正常。这种封禁客户端无法绕过，只能换源。
   腾讯 web.ifzq.gtimg.cn 的日K 接口实测可用，且响应带 Access-Control-Allow-Origin: *，
   所以 file:// 双击打开也能直连，不需要代理。 */

const TENCENT={
  kline:'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get',
  bars:KLINE_BARS          // 与东财 lmt 一致取 300；腾讯上限是 800，但请求更多既无必要也会拖慢首屏
};
/* ===== 分钟线走的是另一个域名 =====
   web.ifzq.gtimg.cn 只服务日K；分钟线 /appstock/app/kline/mkline 会 301 到 web3.ifzq.gtimg.cn，
   而本机实测 web3 这个域名解析为空。ifzq.gtimg.cn（主域）可直连，且同样回
   `access-control-allow-origin: *`，所以 file:// 双击模式也能用，不需要代理。
   实测 2026-11-11：m5/m15/m30/m60 请求 800 根都能拿满，m5 覆盖约 13 个交易日、
   m15 约 50 个、m60 约 200 个。现统一按 KLINE_BARS（300）请求：m5 覆盖约 5 个交易日、
   m15 约 19 个、m30 约 38 个、m60 约 75 个，够看图与指标预热。 */
const TENCENT_MIN={base:'https://ifzq.gtimg.cn/appstock/app/kline/mkline',bars:KLINE_BARS};
const TX_PERIOD={m5:'m5',m15:'m15',m30:'m30',m60:'m60'};
function txSymbol(code){return (/^(6|5|9)/.test(code)?'sh':'sz')+code;}

/* 腾讯日K 的字段顺序是「日期, 开, 收, 高, 低, 量(手)」——注意是 O-C-H-L，不是常见的 O-H-L-C。
   实测 sh600641 2026-11-11 为 [...,33.32,35.92,35.93,32.60,...]：开 33.32、收 35.92、高 35.93、低 32.60；
   若按 O-H-L-C 解读会得到「低 35.93 > 高 35.92」的矛盾，可据此确认顺序。
   同一响应里的 data[sym].qt 是实时快照数组，一次请求就能顺带拿到流通股本，
   因此换手率不必再向东财要一次（东财 push2 也没有 CORS 头，直连会被拦）。 */
const TX_QT={name:1,price:3,volume:6,amountWan:37,turnoverPct:38,floatCapYi:44,totalCapYi:45};

function parseTencentKline(json,code){
  const sym=txSymbol(code);
  const node=json?.data?.[sym];
  if(!node)throw new Error('腾讯返回中没有 '+sym+' 的数据');
  const rows=node.qfqday||node.day||[];
  if(!Array.isArray(rows)||!rows.length)throw new Error('腾讯日K 没有有效记录');
  const snap=Array.isArray(node.qt?.[sym])?node.qt[sym]:null;
  const name=(snap&&snap[TX_QT.name])||code;
  /* 流通股本（股）：优先「流通市值 ÷ 现价」，算不出再退到「成交量 ÷ 当日换手率」。
     两种算法在实测样本上互相印证（600641：9.30 亿股，与东财 f85 一致）。 */
  let floatShares=null;
  if(snap){
    const price=+snap[TX_QT.price],capYi=+snap[TX_QT.floatCapYi];
    if(price>0&&capYi>0)floatShares=capYi*1e8/price;
    else{
      const vol=+snap[TX_QT.volume],tp=+snap[TX_QT.turnoverPct];
      if(vol>0&&tp>0)floatShares=vol*100/(tp/100);
    }
  }
  const raw={name,t:[],o:[],c:[],h:[],l:[],v:[],amount:[],hsl:[]};
  rows.forEach(r=>{
    if(!Array.isArray(r)||r.length<6)return;
    const d=String(r[0]),o=+r[1],c=+r[2],h=+r[3],l=+r[4],v=+r[5];
    if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||![o,c,h,l].every(Number.isFinite)||o<=0||c<=0)return;
    const vol=Number.isFinite(v)&&v>0?v:0;
    raw.t.push(d);raw.o.push(o);raw.c.push(c);raw.h.push(h);raw.l.push(l);raw.v.push(vol);
    // 腾讯不给成交额：用量价估算（均价取四价均值，比直接用收盘价更接近真实成交均价）
    raw.amount.push(vol>0?vol*100*((o+h+l+c)/4):null);
    // 换手率 = 成交量(股) / 流通股本。流通股本取最新值，历史区间若发生过股本变动会有偏差，
    // 但这是腾讯源能拿到的唯一口径；下游按 98% 覆盖率判定筹码是否可用。
    raw.hsl.push(floatShares>0&&vol>0?clamp(vol*100/floatShares*100,0,100):null);
  });
  if(raw.t.length<10)throw new Error('腾讯日K 有效记录不足 10 根');
  raw.floatShares=floatShares;
  return raw;
}

async function fetchTencentKline(code){
  const sym=txSymbol(code);
  const url=TENCENT.kline+'?param='+sym+',day,,,'+TENCENT.bars+',qfq';
  return gateRun('tencent','tx-kline|'+sym,async()=>{
    const t0=Date.now();
    const r=await fetch(url,{method:'GET',mode:'cors',cache:'no-store',credentials:'omit'});
    if(!r.ok)throw new Error('腾讯日K HTTP '+r.status);
    const json=await r.json();
    if(json&&json.code!==undefined&&+json.code!==0)throw new Error('腾讯日K 返回 code='+json.code+' '+(json.msg||''));
    const raw=parseTencentKline(json,code);
    raw.ms=Date.now()-t0;
    return raw;
  });
}

/* ===== 分钟线解析 =====
   返回结构与 fetchEastmoneyKline 完全一致（t/o/c/h/l/v + 可选 amount/hsl），
   这样 build() 不用为分钟周期写第二套逻辑，KDJ / BOLL / 均线 / 量能全部自动按当前周期计算。
   字段顺序与日K相同：[时间, 开, 收, 高, 低, 量(手), {}, 未知]，同样是 O-C-H-L。
   时间为 YYYYMMDDHHMM，这里统一格式化成「YYYY-MM-DD HH:MM」以便悬停读数直接显示。 */
function parseTencentMinute(json,code,period){
  const sym=txSymbol(code),key=TX_PERIOD[period],node=json?.data?.[sym];
  if(!node)throw new Error('腾讯返回中没有 '+sym+' 的数据');
  const rows=node[key];
  if(!Array.isArray(rows)||!rows.length)throw new Error(`腾讯${PERIOD_LABEL[period]||period}没有有效记录（该接口不覆盖北交所等品种）`);
  const raw={name:'',t:[],o:[],c:[],h:[],l:[],v:[],amount:[],hsl:[]};
  const snap=Array.isArray(node.qt?.[sym])?node.qt[sym]:null;
  raw.name=(snap&&snap[TX_QT.name])||code;
  rows.forEach(r=>{
    const ts=String(r[0]);
    if(ts.length<12)return;
    const o=+r[1],c=+r[2],h=+r[3],l=+r[4],vv=+r[5];
    if(![o,c,h,l].every(Number.isFinite)||o<=0||c<=0)return;
    raw.t.push(`${ts.slice(0,4)}-${ts.slice(4,6)}-${ts.slice(6,8)} ${ts.slice(8,10)}:${ts.slice(10,12)}`);
    raw.o.push(o);raw.c.push(c);raw.h.push(h);raw.l.push(l);
    const vol=Number.isFinite(vv)&&vv>0?vv:0;
    raw.v.push(vol);
    raw.amount.push(vol>0?vol*100*((o+h+l+c)/4):null);
    raw.hsl.push(null);   // 分钟级不给换手率：筹码模型是日频的，给了反而会算出错的分布
  });
  if(raw.t.length<10)throw new Error(`腾讯${PERIOD_LABEL[period]||period}有效记录不足 10 根`);
  return raw;
}
async function fetchTencentMinutes(code,period){
  const sym=txSymbol(code),key=TX_PERIOD[period];
  if(!key)throw new Error('不支持的周期：'+period);
  const url=`${TENCENT_MIN.base}?param=${sym},${key},,${TENCENT_MIN.bars}`;
  return gateRun('tencent','tx-min|'+sym+'|'+key,async()=>{
    const t0=Date.now();
    const r=await fetch(url,{method:'GET',mode:'cors',cache:'no-store',credentials:'omit'});
    if(!r.ok)throw new Error('腾讯分钟线 HTTP '+r.status);
    const json=await r.json();
    if(json&&json.code!==undefined&&+json.code!==0)throw new Error('腾讯分钟线返回 code='+json.code+' '+(json.msg||''));
    const raw=parseTencentMinute(json,code,period);
    raw.ms=Date.now()-t0;
    return raw;
  });
}
/* 分钟线的双源编排。东财的分钟线支持 fqt=1 前复权，优先用；拿不到再切腾讯。
   腾讯分钟线是原始成交价（无复权），跨除权日会出现缺口，这一点必须在 note 里讲明白。 */
async function fetchMinuteWithFallback(code,period){
  const label=PERIOD_LABEL[period]||period,notes=[];
  try{
    const raw=await fetchEastmoneyKline(code,period);
    raw.source=(emEndpoints===PROXY?'同源代理 · 东财':'东财在线 · ')+label;
    raw.degraded=false;raw.note='';
    return raw;
  }catch(e){
    notes.push('东财'+label+' 不可用：'+friendlyUpstreamError(e,'东财'+label));
  }
  try{
    const raw=await fetchTencentMinutes(code,period);
    raw.source='腾讯财经 · '+label+'（东财限流备源）';
    raw.degraded=true;
    raw.note=`${label}取自腾讯财经的原始成交价，分钟级没有复权处理，跨越除权除息日会在图上留下价格缺口。`
      +'换手率缺失，因此筹码分布不可用；资金流为日频数据，分钟周期不提供。'
      +'KDJ、BOLL、均线、成交量均按当前周期根数计算（例如 5 分钟图的 MA20 即 100 分钟均线）。';
    return raw;
  }catch(e2){
    notes.push('腾讯'+label+' 也不可用：'+friendlyUpstreamError(e2,'腾讯财经'));
  }
  throw new Error(notes.join('；'));
}

/* ===== 多源编排：东财优先，失败后自动切腾讯 =====
   返回的 raw 上带三个元信息供界面展示：
   source  数据来源文案（顶栏徽标与卡片脚注直接用）
   degraded 是否处于降级状态（true 时界面需要用橙色提示口径差异）
   note    口径差异说明
   period 为 day 时走日K 链路，其余走分钟线链路（fetchMinuteWithFallback）。 */
async function fetchKlineWithFallback(code,period='day'){
  if(period&&period!=='day')return fetchMinuteWithFallback(code,period);
  const notes=[];
  try{
    const raw=await fetchEastmoneyKline(code);
    raw.source=emEndpoints===PROXY?'同源代理 · 东财历史日K':'东财在线 · 历史日K';
    raw.degraded=false;raw.note='';
    return raw;
  }catch(e){
    const b=gateBreakers().get('kline');
    const cooling=b&&b.until>Date.now()?`（东财日K 已熔断，剩余 ${gateCoolRemain('kline')} 秒）`:'';
    notes.push('东财日K 不可用：'+friendlyUpstreamError(e,'东财日K')+cooling);
  }
  try{
    const raw=await fetchTencentKline(code);
    raw.source='腾讯财经 · 前复权日K（东财限流备源）';
    raw.degraded=true;
    raw.note=raw.floatShares>0
      ? '东财历史日K 当前拒绝连接（其免费接口有源 IP 配额，超限后直接断开，不返回状态码），已自动切换到腾讯财经前复权日K。换手率由「成交量 ÷ 流通股本」换算，成交额由量价估算，筹码分布因此为近似值；K 线与均线、指标不受影响。'
      : '东财历史日K 当前拒绝连接，已切换到腾讯财经前复权日K。腾讯未返回流通股本，换手率缺失，筹码分布不可用；K 线、均线与通达信指标不受影响。';
    return raw;
  }catch(e2){
    notes.push('腾讯日K 也不可用：'+friendlyUpstreamError(e2,'腾讯财经'));
  }
  throw new Error(notes.join('；'));
}
