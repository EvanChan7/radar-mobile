/* ============================================================
 * chip_lab · core
 * 文件：src/js/01-core.js
 * 职责：核心状态与通用工具
 * 依赖：无。定义 $ / clamp / ramp / pct / signedPct / avg / fmt / volWan、阶段表 STAGE、全局诊断状态 st、周期常量 PERIODS/PERIOD_LABEL/PERIOD_SPAN/isMinutePeriod/periodLabel、K 线上限 KLINE_BARS
 * 导出（全局）：$, clamp, ramp, pct, signedPct, avg, fmt, volWan, STAGE, st, PERIODS, PERIOD_LABEL, PERIOD_SPAN, isMinutePeriod, periodLabel, KLINE_BARS
 * 说明：classic script 共享全局作用域，跨文件符号在「调用时」求值；
 *       编号即加载顺序，新增模块请同步修改 index.html 的 script 列表。
 * ============================================================ */
'use strict';
const $=id=>document.getElementById(id);
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const ramp=(x,a,b)=>clamp((x-a)/(b-a||1));
const pct=x=>(x*100).toFixed(1)+'%';
const signedPct=x=>(x>=0?'+':'')+(x*100).toFixed(1)+'%';
const avg=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:0;
const fmt=x=>Number.isFinite(x)?x.toFixed(2):'—';
/* 成交量（手）读数：上万后换成「万」，否则 249576.00 这种 6 位数字会把副图标题栏挤爆，
   而且整数位太多反而看不清量级。不足 1 万仍按整数显示，避免出现 0.32万 这种读法。 */
const volWan=x=>!Number.isFinite(x)?'—':(x>=1e4?(x/1e4).toFixed(2)+'万':String(Math.round(x)));
const STAGE=[
 {id:'absorb',name:'吸筹迹象',color:'#0a84ff'},
 {id:'wash',name:'洗盘迹象',color:'#ff9f0a'},
 {id:'rise',name:'趋势拉升',color:'#bf5af2'},
 {id:'dist',name:'高位派发风险',color:'#ff453a'},
 {id:'bear',name:'下行趋势',color:'#ff6961'},
 {id:'neutral',name:'震荡 / 证据不足',color:'#8e8e93'}
];
/* sel：当前聚焦读数位置（最新一根 K 线） */
const SUB_CHARTS_CATALOG=[
  {id:'wave',      name:'波段信号灯',   tall:true},
  {id:'macd',      name:'MACD',         tall:false},
  {id:'vol',       name:'成交量',       tall:false},
  {id:'boll',      name:'BOLL(20,2)',   tall:false},
  {id:'netBuy',    name:'主力净买额',   tall:false},
  {id:'fishing',   name:'捕捞季节',     tall:false},
  {id:'mainState', name:'主力状态F',    tall:false},
  {id:'sailor',    name:'水手突破F',    tall:false},
  {id:'control',   name:'主力控盘(自制)',tall:false},
  {id:'cumNetBuy', name:'累计主力净买额',tall:false},
  {id:'dragonChip',name:'神龙筹码',     tall:false},
  {id:'dragonBand',name:'神龙波段',     tall:false},
  {id:'yn_fourDim',   name:'四维共振',          tall:false},
  {id:'yn_goldChip',  name:'黄金筹码',          tall:false},
  {id:'yn_bullBear',  name:'多空决策',          tall:false},
  {id:'yn_iceFire',   name:'冰火量能',          tall:false},
  {id:'yn_qianlong',  name:'钱龙短线',          tall:false},
  {id:'yn_energyBand',name:'多空区间能量线',    tall:false},
  {id:'yn_flowGrid',  name:'分时成交额(四宫格)', tall:false},
  {id:'yn_flowCurve', name:'分时成交额(曲线)',   tall:false},
  {id:'momentum2',    name:'动能二号',          tall:false}
];
/* 2026-12-10：波段信号灯已从默认副图里拿掉（用户不需要），但仍保留在目录里，
   编辑弹窗可随时加回来。其余 8 个维持 mobile 原生顺序。 */
const DEFAULT_SUB_CHARTS=['macd','vol','boll','netBuy','fishing','mainState','sailor','control'];
const st={k:[],v:null,sel:[0,0],hov:null,stage:'neutral',m:null,N:360,g:null,chipAvailable:false,ind:null,indReady:false,indVolumeAvailable:false,indWarnings:[],klineDegraded:false,klineNote:'',flowOnlyToday:false,period:'day',name:'',code:'',wave:null,macd:null,hy:null,zy:null,cy:null,yn:null,momentum2:null,jcdy:null,jcdyNetBuy:null,indexMap:null,darkMap:null,mainMode:'zhiyan',subCharts:DEFAULT_SUB_CHARTS.slice()};
/* 周期：day 为日线，其余为分钟线（值为该周期包含的分钟数）。
   分钟线只用于看图：阶段诊断 / 资金流 / 筹码都是日频概念，切到分钟周期时按 st.period 降级。 */
const PERIODS=['day','m5','m15','m30','m60'];
const PERIOD_LABEL={day:'日K',m5:'5分K',m15:'15分K',m30:'30分K',m60:'60分K'};
const PERIOD_SPAN={day:0,m5:5,m15:15,m30:30,m60:60};
/* 单次加载的 K 线上限（日线与各分钟周期统一）。
   2026-12-10：从 580 缩到 60 后长周期指标（MA60/BOLL/主力成本）缺预热样本，
   故定为 120 根 = 60 根预热 + 60 根默认视图（setView(60) 只显示最近 60 根），
   接口量约为原来的 1/5，指标完整且压力可控。 */
const KLINE_BARS=120;
const isMinutePeriod=()=>!!st.period&&st.period!=='day';
const periodLabel=()=>PERIOD_LABEL[st.period]||'日K';
/* 换股后把「选区 / 视野 / 悬停」夹到新 K 线范围内。
   个股日K条数会因停牌、上市时间不同而有差异；沿用上一只股票的索引就会越界，
   draw()/metrics() 读到 undefined 会直接抛错并中断页面渲染。 */
function clampBarIndices(n){
  if(!Number.isFinite(n)||n<=0)return;
  // 保留原来的窗口宽度：越界时整体贴到最新一端，而不是被压成 1 根
  const fit=(pair,fallback)=>{
    if(!Array.isArray(pair)||pair.length!==2)return null;
    let lo=Math.min(pair[0],pair[1]),hi=Math.max(pair[0],pair[1]);
    if(!Number.isFinite(lo)||!Number.isFinite(hi))return null;
    lo=Math.round(lo);hi=Math.round(hi);
    if(lo<0||hi>n-1){
      const width=Math.min(Math.max(hi-lo+1,fallback),n);
      lo=Math.max(0,n-width);hi=lo+width-1;
    }
    return [lo,hi];
  };
  // 聚焦到最新一根 K 线
  st.sel=[n-1,n-1];
  st.v=fit(st.v,120);
  if(st.hov!=null)st.hov=Number.isFinite(st.hov)?clamp(Math.round(st.hov),0,n-1):null;
}
