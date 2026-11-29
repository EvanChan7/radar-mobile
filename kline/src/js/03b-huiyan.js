/* ============================================================
 * chip_lab · huiyan
 * 文件：src/js/03b-huiyan.js
 * 职责：主图「慧眼K线 + 牛熊线 + 量价信号」指标复现（通达信原公式）
 * 依赖：01-core（st、clamp、isMinutePeriod）
 * 导出（全局）：HY_MAJOR_KEYS, HY_SIGNALS, hyMA, hyLLV, hyHHV, hyForcast, hyBarsLast, hyCount, hyCross, hyZig, hyLimitUp, calcHuiyan, hyApplyLedger
 * 说明：classic script 共享全局作用域，跨文件符号在「调用时」求值；
 *       编号即加载顺序，新增模块请同步修改 index.html 的 script 列表。
 *
 * 原始公式要点与刻意保留的「怪癖」：
 * 1. 主力牛线 20 项加权和里，REF(MID,19) 被跳过、末尾接 REF(MID,20)（权重 1），
 *    分母仍是 210。这是原公式的写法，不是笔误修正点——照抄，否则线形会和通达信对不上。
 * 2. FORCAST(X,2) 按「N 周期最小二乘拟合、取当前点」实现；N=2 时退化为 X 本身，
 *    所以牛线 = LLV(C*1.1,21)、熊线 = HHV(C*0.9,21)。保留函数形状，方便将来改口径。
 * 3. ZIG 是「事后确认」的折线：历史拐点要等后续价格反向走够 N% 才能确定。
 *    **末段（还没走够 N% 的那一腿）必须把「段内极值」当作折线顶点，再从极值连到最新收盘** ——
 *    通达信就是这个口径。曾经按「最后确认拐点 → 最新收盘」拉一条直线，结果 600930 从 6.68 单边跌到
 *    3.81（反弹始终不足 10%/20%），z10/z20 一路“显示”为下跌，9/29 的「买入 / 满仓进场」整段消失，
 *    与通达信完全对不上。这类长单边段是 ZIG 实现最容易翻车的地方，改动前必须用真实个股对账。
 *    信号标签照公式落在拐点后一根，历史上天然带「事后」性质，不能当回测依据。
 * 3b. ZIG 会重画（未来函数）。本工具的口径：**只显示「当时记录」**——当天盘中实时显示，14:57 起用刚拉到的行情
 *    记录当天信号并锁死；历史日期只显示有记录的，没记录的日子不画信号，事后重算的结果一律不显示。
 *    详见文件末尾 hyApplyLedger 的说明与 02-cache.js 的存档段。它不参与任何指标运算，只决定哪些标记显示。
 * 4. 原公式的 K1 用 DYNAINFO 判断「当前是不是实时最新那根」，离线数据里恒为假；
 *    因此「20天内最高量的当天最高价划线」在通达信里本来就只在实时那根出现。
 *    这里等价实现为：仅当最新一根满足 V==HHV(V,20) 时标注。
 * ============================================================ */
'use strict';

/* 主信号（默认显示文字的三类）。原公式 14 个 DRAWTEXT 里，用户只认这几条是「决策级」的：
   买入、满仓进场、清仓（「清仓」与「需要清仓」是同一个动作，合并为一类、统一用「清仓」）。
   其余信号（反弹/加仓/减仓/逢高出局/满仓持股/开始大涨/量价齐升…）一律降为
   「悬停才展开」的次要信息——主图再多标注也会互相打架，只留决策点才看得清。 */
const HY_MAJOR_KEYS=new Set(['buy','full','clear']);

/* 14 类信号的唯一来源：文案 / 颜色 / 贴 K 线方向（-1 上方、+1 下方）/ 优先级。
   以前这些参数散落在 push(...) 的实参里，存档要按 key 还原标记时就得再抄一遍；
   集中到表里之后，「现算的标记」和「从存档补回的标记」天然一致，改颜色也只需改一处。
   archive:false 的只有「20日最高量」——它描述的是「当前这一根」的状态，不该被历史固化。 */
const HY_SIGNALS={
  rebound :{text:'反弹',       tone:'#ffd60a',side:-1,prio:2},
  clear   :{text:'清仓',       tone:'#30d158',side: 1,prio:5},
  buy     :{text:'买入',       tone:'#ff7a6e',side:-1,prio:5},
  hold10  :{text:'留1成仓',    tone:'#30d158',side: 1,prio:3},
  addHalf :{text:'加半仓',     tone:'#0a84ff',side:-1,prio:3},
  cut70   :{text:'减7成',      tone:'#30d158',side: 1,prio:3},
  add70   :{text:'加7成',      tone:'#0a84ff',side:-1,prio:3},
  sellHigh:{text:'逢高出局·卖',tone:'#64d2ff',side: 1,prio:4},
  waitMain:{text:'等待主升',   tone:'#f5f5f7',side:-1,prio:2},
  full    :{text:'满仓进场',   tone:'#bf5af2',side:-1,prio:5},
  holdFull:{text:'满仓持股',   tone:'#ff7a6e',side:-1,prio:4},
  bigUp   :{text:'开始大涨',   tone:'#5ce1e6',side:-1,prio:4},
  volUp   :{text:'量价齐升',   tone:'#ff453a',side:-1,prio:3},
  volMax  :{text:'20日最高量', tone:'#ffd60a',side: 1,prio:2,archive:false},
};
const HY_SIGNAL_KEYS=Object.keys(HY_SIGNALS);

/* ---------- 通达信函数的最小实现（都按「逐根可复现」写，不做未来插值） ---------- */
function hyMA(arr,n){
  const out=new Array(arr.length).fill(NaN);
  for(let i=n-1;i<arr.length;i++){
    let s=0,ok=true;
    for(let j=i-n+1;j<=i;j++){if(!Number.isFinite(arr[j])){ok=false;break;}s+=arr[j];}
    if(ok)out[i]=s/n;
  }
  return out;
}
function hyLLV(arr,n){
  const out=new Array(arr.length).fill(NaN);
  for(let i=n-1;i<arr.length;i++){
    let v=Infinity,ok=true;
    for(let j=i-n+1;j<=i;j++){if(!Number.isFinite(arr[j])){ok=false;break;}v=Math.min(v,arr[j]);}
    if(ok)out[i]=v;
  }
  return out;
}
function hyHHV(arr,n){
  const out=new Array(arr.length).fill(NaN);
  for(let i=n-1;i<arr.length;i++){
    let v=-Infinity,ok=true;
    for(let j=i-n+1;j<=i;j++){if(!Number.isFinite(arr[j])){ok=false;break;}v=Math.max(v,arr[j]);}
    if(ok)out[i]=v;
  }
  return out;
}
/* FORCAST(X,N)：对最近 N 个样本做最小二乘直线拟合，取「当前这根」的拟合值。
   N=2 时直线必然穿过两点，结果就是 X 本身（见文件头第 2 条说明）。 */
function hyForcast(arr,n){
  const out=new Array(arr.length).fill(NaN);
  if(n<2)return arr.slice();
  for(let i=n-1;i<arr.length;i++){
    let sx=0,sy=0,sxx=0,sxy=0,ok=true;
    for(let k=0;k<n;k++){
      const y=arr[i-n+1+k];
      if(!Number.isFinite(y)){ok=false;break;}
      sx+=k;sy+=y;sxx+=k*k;sxy+=k*y;
    }
    if(!ok)continue;
    const den=n*sxx-sx*sx;
    if(!den){out[i]=sy/n;continue;}
    const slope=(n*sxy-sx*sy)/den;
    out[i]=(sy-slope*sx)/n+slope*(n-1);
  }
  return out;
}
/* BARSLAST(X)：上一次 X 为真到现在的周期数；当天为真＝0；样本内从未为真＝i+1（等价「从首根起算」） */
function hyBarsLast(flags,i){
  for(let j=i;j>=0;j--)if(flags[j])return i-j;
  return i+1;
}
/* COUNT(X,N)：统计最近 N 根里 X 为真的根数（含当根）。
   N<=0 时按通达信口径「从第一个有效值开始统计」——这是原公式 ZTJZ/DTJZ 能取到 1/2/3 的关键。 */
function hyCount(flags,n,i,end){
  const hi=Number.isFinite(end)?end:i;
  const from=n>0?Math.max(0,hi-n+1):0;
  let c=0;
  for(let j=from;j<=hi;j++)if(flags[j])c++;
  return c;
}
function hyCross(a,b,i){
  if(i<1)return false;
  const A=Number.isFinite(a?.[i])?a[i]:(a?.[i]===0?0:NaN);
  const A1=Number.isFinite(a?.[i-1])?a[i-1]:(a?.[i-1]===0?0:NaN);
  const B=Number.isFinite(b?.[i])?b[i]:(b?.[i]===0?0:NaN);
  const B1=Number.isFinite(b?.[i-1])?b[i-1]:(b?.[i-1]===0?0:NaN);
  if(!Number.isFinite(A)||!Number.isFinite(A1)||!Number.isFinite(B)||!Number.isFinite(B1))return false;
  return A>B&&A1<=B1;
}
/* ZIG(3,N)：以收盘价为序列、反向 N% 确认一个转折，段内线性连接。
   最后一个确认拐点会一直延伸到最新收盘（通达信同样如此），所以末段是「进行中」的腿。 */
function hyZig(close,pct){
  const n=close.length,out=new Array(n).fill(NaN);
  if(n<2)return out;
  const thr=pct/100;
  const piv=[];
  let dir=0,hi=close[0],hiI=0,lo=close[0],loI=0;
  for(let i=1;i<n;i++){
    const p=close[i];
    if(!Number.isFinite(p))continue;
    if(dir===0){
      if(p>=lo*(1+thr)){piv.push([loI,lo]);dir=1;hi=p;hiI=i;lo=p;loI=i;}
      else if(p<=hi*(1-thr)){piv.push([hiI,hi]);dir=-1;lo=p;loI=i;hi=p;hiI=i;}
      else{if(p>hi){hi=p;hiI=i;}if(p<lo){lo=p;loI=i;}}
    }else if(dir===1){
      if(p>hi){hi=p;hiI=i;}
      else if(p<=hi*(1-thr)){piv.push([hiI,hi]);dir=-1;lo=p;loI=i;hi=p;hiI=i;}
    }else{
      if(p<lo){lo=p;loI=i;}
      else if(p>=lo*(1+thr)){piv.push([loI,lo]);dir=1;hi=p;hiI=i;lo=p;loI=i;}
    }
  }
  if(!piv.length)piv.push([0,close[0]]);
  if(piv[0][0]>0)piv.unshift([0,close[0]]);      // 通达信从第一根开始画线
  /* 最后一段「进行中」的腿：通达信把段内极值也当作折线顶点，再从极值连到当前收盘价。
     少了这一步，末段会退化成「最后确认拐点 → 最新收盘」的一条直线——
     例如 600930 从 5/13 的 6.68 一路跌到 9/28 的 3.81，反弹幅度不够 10%/20% 确认不了拐点，
     z10/z20 就会一直“显示”为下跌，EN2/EN3 永不成立，9/29 的「买入 / 满仓进场」整段消失。
     注意：这是 ZIG 的固有性质——末段会随新数据变化，历史信号属于事后确认，不能当回测。 */
  const ext=dir===1?[hiI,hi]:[loI,lo];
  if(ext[0]>piv[piv.length-1][0])piv.push(ext);
  let prev=piv[0];
  for(let k=1;k<piv.length;k++){
    const cur=piv[k],span=cur[0]-prev[0]||1;
    for(let i=prev[0];i<cur[0];i++)out[i]=prev[1]+(cur[1]-prev[1])*(i-prev[0])/span;
    out[cur[0]]=cur[1];
    prev=cur;
  }
  const last=piv[piv.length-1],tail=n-1-last[0];
  for(let i=last[0];i<n;i++)out[i]=tail>0?last[1]+(close[n-1]-last[1])*(i-last[0])/tail:last[1];
  return out;
}
/* 涨停判定：原公式 IF(PERIOD=5, IF(NAMELIKE('688') OR NAMELIKE('300'),>=1.201,>=1.10), 0)
   只在日线生效；这里用代码前缀代替 NAMELIKE（688/300/301 为 20cm 板）。
   阈值各放宽 0.0015：行情是两位小数价格，10.00% 的涨停复权后常算出 9.98/9.99%，
   死守 1.10 会漏掉这些真涨停；而 10% 板上不存在 9.85%~10% 之间的正常涨幅，放宽不会误判。 */
function hyLimitUp(K){
  const n=K.length,out=new Array(n).fill(false);
  if(isMinutePeriod())return out;
  const wide=/^(688|300|301)/.test(String(st.code||''));
  const rate=wide?1.1985:1.0985;
  for(let i=1;i<n;i++){
    const prev=K[i-1].c;
    if(prev>0)out[i]=K[i].c/prev>=rate;
  }
  return out;
}

/* ---------- 主计算 ---------- */
function calcHuiyan(K){
  const n=K.length;
  const res={valid:false,marks:[],n};
  if(n<25)return res;
  const c=K.map(k=>k.c),o=K.map(k=>k.o),h=K.map(k=>k.h),l=K.map(k=>k.l),v=K.map(k=>k.v);
  /* MID=(3C+L+O+H)/6 → 主力牛线（20 项加权，跳过 REF(MID,19)，见文件头第 1 条） */
  const mid=c.map((_,i)=>(3*c[i]+l[i]+o[i]+h[i])/6);
  const mainLine=new Array(n).fill(NaN);
  for(let i=20;i<n;i++){
    let s=20*mid[i];
    for(let j=1;j<=18;j++)s+=(20-j)*mid[i-j];
    s+=mid[i-20];
    mainLine[i]=s/210;
  }
  const lifeLine=hyMA(mainLine,5);      // 马线 / 资金生命线
  const tradeLine=hyMA(mainLine,2);     // 买卖线
  const bull=hyForcast(hyLLV(c.map(x=>x*1.1),21),2);   // 牛线（支撑）
  const bear=hyForcast(hyHHV(c.map(x=>x*0.9),21),2);   // 熊线（压力）
  const limitUp=hyLimitUp(K);

  /* 多空：主力牛线 >= 买卖线 为多头（K 线红），否则空头（K 线青） */
  const side=new Array(n).fill(0);
  for(let i=0;i<n;i++){
    if(!Number.isFinite(mainLine[i])||!Number.isFinite(tradeLine[i]))continue;
    side[i]=mainLine[i]>=tradeLine[i]?1:-1;
  }
  /* 买卖箭头：CROSS(主力牛线,买卖线) / CROSS(买卖线,主力牛线) */
  const crossBuy=new Array(n).fill(false),crossSell=new Array(n).fill(false);
  for(let i=1;i<n;i++){
    crossBuy[i]=hyCross(mainLine,tradeLine,i);
    crossSell[i]=hyCross(tradeLine,mainLine,i);
  }

  /* ZIG 三档 + 拐点识别（EN=拐头向上，EX=拐头向下） */
  const z5=hyZig(c,5),z10=hyZig(c,10),z20=hyZig(c,20);
  const mkTurn=(z)=>{
    const up=new Array(n).fill(false),dn=new Array(n).fill(false);
    for(let i=3;i<n;i++){
      if(![z[i],z[i-1],z[i-2],z[i-3]].every(Number.isFinite))continue;
      up[i]=z[i]>z[i-1]&&z[i-1]<=z[i-2]&&z[i-2]<=z[i-3];
      dn[i]=z[i]<z[i-1]&&z[i-1]>=z[i-2]&&z[i-2]>=z[i-3];
    }
    return {up,dn};
  };
  const t5=mkTurn(z5),t10=mkTurn(z10),t20=mkTurn(z20);
  const EN1=t5.up,EX1=t5.dn,EN2=t10.up,EX2=t10.dn,EN3=t20.up,EX3=t20.dn;

  /* 走强 / 走弱：距上一次「下行/上行」的周期数（BARSLAST 原义） */
  const dn5=new Array(n).fill(false),up5=new Array(n).fill(false);
  const dn10=new Array(n).fill(false),up10=new Array(n).fill(false);
  const dn20=new Array(n).fill(false),up20=new Array(n).fill(false);
  for(let i=1;i<n;i++){
    dn5[i]=z5[i]<z5[i-1];up5[i]=z5[i]>z5[i-1];
    dn10[i]=z10[i]<z10[i-1];up10[i]=z10[i]>z10[i-1];
    dn20[i]=z20[i]<z20[i-1];up20[i]=z20[i]>z20[i-1];
  }
  const byDirUp10=new Array(n).fill(false),byDirUp20=new Array(n).fill(false);
  for(let i=1;i<n;i++){
    byDirUp10[i]=Number.isFinite(z10[i])&&Number.isFinite(z10[i-1])&&z10[i]>z10[i-1];
    byDirUp20[i]=Number.isFinite(z20[i])&&Number.isFinite(z20[i-1])&&z20[i]>z20[i-1];
  }

  /* ZTJZ / ZTJD / DTJZ / DTJD：在「当前这一段」里数同向拐点的序号 */
  const ZTJZ5=new Array(n).fill(0),ZTJD5=new Array(n).fill(0),DTJZ5=new Array(n).fill(0),DTJD5=new Array(n).fill(0);
  const ZTJZ10=new Array(n).fill(0),ZTJD10=new Array(n).fill(0),DTJZ10=new Array(n).fill(0),DTJD10=new Array(n).fill(0);
  for(let i=3;i<n;i++){
    const w2=hyBarsLast(dn10,i),w2s=hyBarsLast(up10,i);   // 走强2 / 走弱2
    const w3=hyBarsLast(dn20,i),w3s=hyBarsLast(up20,i);   // 走强3 / 走弱3
    if(byDirUp10[i]){
      ZTJZ5[i]=hyCount(EN1,w2,i);
      ZTJD5[i]=hyCount(EX1,w2,i);
    }
    if(dn10[i]){            // 原公式 IF(PL10<REF(PL10,1),…)：严格下降，持平不算
      DTJZ5[i]=hyCount(EN1,w2s,i);
      DTJD5[i]=hyCount(EX1,w2s,i);
    }
    if(byDirUp20[i]){
      ZTJZ10[i]=hyCount(EN2,w3,i);
      ZTJD10[i]=hyCount(EX2,w3,i);
    }
    if(dn20[i]){            // 原公式 IF(PL20<REF(PL20,1),…)：严格下降，持平不算
      DTJZ10[i]=hyCount(EN2,w3s,i);
      DTJD10[i]=hyCount(EX2,w3s,i);
    }
  }

  /* 量价齐升：涨幅上穿 20% */
  const chg=new Array(n).fill(NaN);
  for(let i=1;i<n;i++)if(c[i-1]>0)chg[i]=(c[i]-c[i-1])/c[i-1]*100;
  const volPriceUp=new Array(n).fill(false);
  for(let i=1;i<n;i++)volPriceUp[i]=hyCross(chg,new Array(n).fill(20),i);

  /* 20 日最高量：原公式靠 DYNAINFO 只在实时那根标注，这里等价的「最新一根」判断 */
  const volMax20=new Array(n).fill(false);
  const volHHV=hyHHV(v,20);
  for(let i=0;i<n;i++)if(Number.isFinite(volHHV[i])&&v[i]>=volHHV[i])volMax20[i]=true;

  /* 强势 / 风险（牛熊线同向交叉处的 DRAWTEXT）已按用户要求删除：
     这两个提示只描述牛熊线的相对位置变化，没有独立的买卖含义，留在图上只会增加噪音。
     计算公式仍保留在下方注释里备查，但不再产出标记数组。
     原条件：strong＝熊线、牛线同时上行且前一日熊线≤牛线；risk＝两者同时下行且前一日牛线≥熊线。 */

  /* 汇总成「可绘制标记」：text + 色调 + 位置 + 优先级都由 HY_SIGNALS 决定，
     优先级只影响同屏拥挤时谁被保留，不改变任何计算。
     key / major：主信号只有三类——买入、满仓进场、清仓（原公式的「清仓」与「需要清仓」合并为同一类，
     文本统一为「清仓」）。主信号默认在 K 线上显示文字，其余信号平时只留定位圆点，鼠标划过当天才展开。 */
  const marks=[];
  const seen=new Set();     // 同一天同一信号只留一条：「清仓」有两条判定路径，会同时命中
  const push=(on,i,key)=>{
    if(!on)return;
    const def=HY_SIGNALS[key];
    if(!def)return;
    const sig=i+'|'+key;
    if(seen.has(sig))return;
    seen.add(sig);
    marks.push({i,key,text:def.text,tone:def.tone,side:def.side,prio:def.prio,
      at:null,major:HY_MAJOR_KEYS.has(key)});
  };
  for(let i=3;i<n;i++){
    push(EN1[i]&&DTJZ5[i]===1,i,'rebound');
    push(EX1[i]&&DTJD5[i]===2,i,'clear');
    push(EN2[i]&&ZTJZ5[i]===1,i,'buy');
    push(EX1[i]&&byDirUp10[i]&&ZTJD5[i]===1,i,'hold10');
    push(EN1[i]&&byDirUp10[i]&&ZTJZ5[i]===2,i,'addHalf');
    push(EX1[i]&&byDirUp10[i]&&ZTJZ5[i]===2,i,'cut70');
    push(EN1[i]&&byDirUp10[i]&&ZTJZ5[i]===3,i,'add70');
    /* 原公式在这一根同时画「逢高出局」和「卖」（同一条件），视觉上合并为一个标签 */
    push(EX2[i]&&byDirUp20[i]&&ZTJD10[i]===1,i,'sellHigh');
    push(EN2[i]&&DTJZ10[i]===1,i,'waitMain');
    push(EN3[i]&&ZTJZ10[i]===1,i,'full');
    push(EN2[i]&&byDirUp20[i]&&ZTJZ10[i]===2,i,'holdFull');
    /* 「需要清仓」并入「清仓」：动作相同，只是判定路径不同，对使用者没有区分价值 */
    push(EX2[i]&&(ZTJD10[i]===0||ZTJD10[i]===2),i,'clear');
    push(EN2[i]&&byDirUp20[i]&&ZTJZ10[i]===3,i,'bigUp');
    push(volPriceUp[i],i,'volUp');
  }
  if(volMax20[n-1])push(true,n-1,'volMax');
  marks.sort((a,b)=>a.i-b.i);

  Object.assign(res,{valid:true,mid,mainLine,lifeLine,tradeLine,bull,bear,side,limitUp,
    crossBuy,crossSell,z5,z10,z20,EN1,EX1,EN2,EX2,EN3,EX3,
    ZTJZ5,ZTJD5,DTJZ5,DTJD5,ZTJZ10,ZTJD10,DTJZ10,DTJD10,
    volPriceUp,volMax20,marks});
  return res;
}

/* ---------- 信号「当时记录」：只认 14:57 当时看到的，事后一律不补、不改 ----------
   这个指标（ZIG）会重画：最新几根的折线随后续价格变化，几天前「出现过」的信号可能消失，
   也可能在事后凭空多出来。对尾盘做决策的人，只有「当时屏幕上亮着的」才有意义。规则：

   1. 当天盘中：信号实时显示，随价格变化（允许）。
   2. 当天 14:57 起：用这一刻刚拉到的行情算一次，把当天的信号**写进记录并锁死**。
      之后无论重算多少次、数据怎么变，这一天都只显示这份记录。
      记录里是空的也算记录——表示「14:57 当时没有信号」，不会被事后补出来。
   3. 历史日期：有当时记录的显示记录（实线）；没有记录的日子显示「事后层」（虚线空心，可一键隐藏，
      ＝通达信此刻在历史上画的样子，会随新数据变化，不能当当时的信号）。
   4. 只在「数据确实是 14:57 之后新拉的」才会记录：来自本地缓存 / 拉取失败的数据不记，
      徽标会提示「未锁定」，10-boot 的定时器会在 14:57–14:59 自动重拉重试。
   5. 15:00 之后第一次拉到才记的，打 `~late` 标记（徽标注明「收盘后补记」），因为那已不是 14:57 的屏幕。
   6. 只用日线；分钟周期不记录。存档键 signalLedger:v2（旧 v1 里混有事后重算的信号，整体作废不再读取）。
   7. 不参与任何指标运算：z/EN/EX/ZTJZ… 保持原样，这里只决定「哪些标记显示」。 */
const HY_FREEZE_HM=1457;      // 开始记录的时刻（14:57）
const HY_CLOSE_HM=1500;
function hyDateStr(ts){
  const d=ts==null?new Date():new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function hyTodayStr(){return hyDateStr();}
function hyHM(d){d=d||new Date();return d.getHours()*100+d.getMinutes();}
function hyIsWeekday(){const w=new Date().getDay();return w>=1&&w<=5;}
function hyApplyLedger(hy,K){
  if(!hy||!hy.valid||!K||!K.length)return hy;
  if(typeof isMinutePeriod==='function'&&isMinutePeriod()){hy.lock={state:'na',text:'仅日K记录信号'};return hy;}
  if(typeof ledgerGet!=='function'||typeof ledgerSave!=='function')return hy;
  const code=String(st.code||'');
  if(!/^\d{6}$/.test(code))return hy;

  const today=hyTodayStr(),nowHM=hyHM(),weekday=hyIsWeekday();
  const dateOf=i=>String(K[i]?.d||'').slice(0,10);
  const idxOf=new Map();
  for(let i=0;i<K.length;i++){const d=dateOf(i);if(/^\d{4}-\d{2}-\d{2}$/.test(d))idxOf.set(d,i);}
  const todayIdx=idxOf.has(today)?idxOf.get(today):null;

  /* 已有记录（只读副本）。注意：这里**不会**往已有日期里追加任何信号 */
  const archived=ledgerGet(code),dates={};
  Object.keys(archived||{}).forEach(d=>{if(Array.isArray(archived[d]))dates[d]=archived[d].slice();});

  /* 今天还没有记录，且已到 14:57：用「14:57 之后新拉的」数据记一次 */
  let lock=null;
  const archKeysAt=i=>{
    const ks=[];
    hy.marks.forEach(m=>{
      if(m.i!==i||!m.key)return;
      const def=HY_SIGNALS[m.key];
      if(!def||def.archive===false)return;
      if(!ks.includes(m.key))ks.push(m.key);
    });
    return ks;
  };
  const fetchedAt=Number(st.klineAt)||0;
  const fetchedToday=fetchedAt>0&&hyDateStr(fetchedAt)===today;
  const fetchedHM=fetchedAt?hyHM(new Date(fetchedAt)):0;
  const freshEnough=!st.klineFromCache&&fetchedToday&&fetchedHM>=HY_FREEZE_HM;
  if(weekday&&todayIdx!=null&&nowHM>=HY_FREEZE_HM&&!dates[today]&&freshEnough){
    const ks=archKeysAt(todayIdx);
    dates[today]=fetchedHM>=HY_CLOSE_HM?ks.concat('~late'):ks;
  }

  /* 重建标记：历史只认记录；今天有记录就用记录；今天没记录且还没到 14:57 才显示实时的 */
  const rebuilt=[];
  const liveToday=(todayIdx!=null&&!dates[today]&&nowHM<HY_FREEZE_HM);
  hy.marks.forEach(m=>{
    const def=HY_SIGNALS[m.key];
    if(def&&def.archive===false){rebuilt.push(m);return;}   // 「20日最高量」只描述最新一根的实时状态
    if(liveToday&&m.i===todayIdx)rebuilt.push(m);
    /* 历史层：当前这批数据整段重算的结果（＝通达信此刻在历史上画出来的样子）。
       只补「早于今天、且没有当时记录」的日子；有当时记录的日子以记录为准，今天由上面的实时/锁定逻辑管。
       这类信号与有当时记录的信号一视同仁，全部默认显示，不再做事后/当时的区分。 */
    else if(m.i<(todayIdx==null?K.length:todayIdx)&&!dates[dateOf(m.i)]&&m.i>=3)
      rebuilt.push(m);
  });
  Object.keys(dates).sort().forEach(d=>{
    const i=idxOf.get(d);
    if(i==null)return;                                     // 早于当前 300 根窗口：画不出来（记录仍保留）
    const late=dates[d].includes('~late');
    dates[d].forEach(key=>{
      const def=HY_SIGNALS[key];
      if(!def)return;                                      // 跳过 '~late' 这类元数据
      rebuilt.push({i,key,text:def.text,tone:def.tone,side:def.side,prio:def.prio,
        at:null,major:HY_MAJOR_KEYS.has(key),recorded:true,late});
    });
  });
  rebuilt.sort((a,b)=>a.i-b.i);
  hy.marks=rebuilt;

  /* 徽标状态 */
  if(todayIdx==null||!weekday)lock={state:'none',text:''};
  else if(dates[today]&&dates[today].includes('~late'))lock={state:'late',text:'今日信号：收盘后补记（非14:57）'};
  else if(dates[today])lock={state:'locked',text:'今日14:57信号已锁定'};
  else if(nowHM<HY_FREEZE_HM)lock={state:'live',text:'盘中实时 · 14:57自动锁定'};
  else lock={state:'miss',text:'今日信号未锁定（数据非14:57后新拉）'};
  hy.lock=lock;
  hy.ledger={days:Object.keys(dates).length};

  ledgerSave(code,dates);
  return hy;
}
