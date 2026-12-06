/* ============================================================
 * chip_lab · indicators
 * 文件：src/js/03-indicators.js
 * 职责：指标计算与数据构建
 * 依赖：01-core（st、clamp、avg 等）。通达信原公式复现、build() 日K建模、筹码与资金统计
 * 导出（全局）：tdxSMA, tdxEMA, rollingMA, rollingSum, rollingExtreme, calcTongdaxin, calcMacdPct, calcWave, calcBbi, isLastBarProvisional, build, chipPrice, chipStats, regressionReturn, weighted, capitalStats
 * 说明：classic script 共享全局作用域，跨文件符号在「调用时」求值；
 *       编号即加载顺序，新增模块请同步修改 index.html 的 script 列表。
 * ============================================================ */
'use strict';
/* ===== 通达信原公式复现：日线、无未来引用 =====
   说明：SMA/EMA 使用递归平滑；所有 CROSS 均只比较当前及前一根K线。
   当前交易日未收盘时，最后一根K线仍会变化，因此只标记为临时信号。
*/
function tdxSMA(values,n,m){
  const out=new Array(values.length).fill(null);let prev=null;
  for(let i=0;i<values.length;i++){
    const x=values[i];if(!Number.isFinite(x))continue;
    prev=prev==null?x:(m*x+(n-m)*prev)/n;out[i]=prev;
  }
  return out;
}
function tdxEMA(values,n){
  const out=new Array(values.length).fill(null);let prev=null;const alpha=2/(n+1);
  for(let i=0;i<values.length;i++){
    const x=values[i];if(!Number.isFinite(x))continue;
    prev=prev==null?x:alpha*x+(1-alpha)*prev;out[i]=prev;
  }
  return out;
}
function rollingMA(values,n){
  const out=new Array(values.length).fill(null);
  for(let i=n-1;i<values.length;i++){
    let sum=0,ok=true;for(let j=i-n+1;j<=i;j++){if(!Number.isFinite(values[j])){ok=false;break;}sum+=values[j];}
    if(ok)out[i]=sum/n;
  }
  return out;
}
function rollingSum(values,n,i){
  if(i<n-1)return null;let sum=0;
  for(let j=i-n+1;j<=i;j++){if(!Number.isFinite(values[j]))return null;sum+=values[j];}
  return sum;
}
function rollingExtreme(values,n,i,mode,includeCurrent=true){
  const end=includeCurrent?i:i-1,start=Math.max(0,end-n+1);if(end<start)return null;
  let v=mode==='max'?-Infinity:Infinity;
  for(let j=start;j<=end;j++){if(!Number.isFinite(values[j]))return null;v=mode==='max'?Math.max(v,values[j]):Math.min(v,values[j]);}
  return v;
}
function calcTongdaxin(K){
  const n=K.length,close=K.map(k=>k.c),high=K.map(k=>k.h),low=K.map(k=>k.l),vol=K.map(k=>k.v);
  const change=close.map((v,i)=>i? v-close[i-1]:null);
  const up=change.map(v=>Number.isFinite(v)?Math.max(v,0):null);
  const abs=change.map(v=>Number.isFinite(v)?Math.abs(v):null);
  const rsiUp=tdxSMA(up,5,1),rsiAbs=tdxSMA(abs,5,1);
  const rsi=close.map((_,i)=>Number.isFinite(rsiUp[i])&&Number.isFinite(rsiAbs[i])?(rsiAbs[i]===0?50:rsiUp[i]/rsiAbs[i]*100):null);

  const tr=new Array(n).fill(null),dmP=new Array(n).fill(null),dmM=new Array(n).fill(null);
  for(let i=1;i<n;i++){
    const prevC=close[i-1],hd=high[i]-high[i-1],ld=low[i-1]-low[i];
    tr[i]=Math.max(high[i]-low[i],Math.abs(high[i]-prevC),Math.abs(low[i]-prevC));
    dmP[i]=(hd>0&&hd>ld)?hd:0;dmM[i]=(ld>0&&ld>hd)?ld:0;
  }
  const dx=new Array(n).fill(null),pdi=new Array(n).fill(null),mdi=new Array(n).fill(null);
  for(let i=0;i<n;i++){
    const tr10=rollingSum(tr,10,i),p10=rollingSum(dmP,10,i),m10=rollingSum(dmM,10,i);
    if(tr10==null||p10==null||m10==null)continue;
    pdi[i]=tr10===0?0:p10*100/tr10;mdi[i]=tr10===0?0:m10*100/tr10;
    const denom=pdi[i]+mdi[i];dx[i]=denom===0?0:Math.abs(mdi[i]-pdi[i])/denom*100;
  }
  const adx=rollingMA(dx,5);
  const wrPrev=new Array(n).fill(null),wrRawPrev=new Array(n).fill(null),phase=new Array(n).fill(null),warning=new Array(n).fill(false),strike=new Array(n).fill(false),extremeHigh=new Array(n).fill(false);
  const volMA5=rollingMA(vol,5),ma5=rollingMA(close,5),ma10=rollingMA(close,10),ma20=rollingMA(close,20),ma60=rollingMA(close,60);
  const volExpand=new Array(n).fill(false),volShrink=new Array(n).fill(false),lowVolume=new Array(n).fill(false),upVol=new Array(n).fill(false),downVol=new Array(n).fill(false);
  const platformBreak=new Array(n).fill(false),shortBull=new Array(n).fill(false),farMA=new Array(n).fill(false);
  const kdjRsv=new Array(n).fill(null);
  for(let i=0;i<n;i++){
    const hhPrev=rollingExtreme(high,10,i,'max',false),llPrev=rollingExtreme(low,10,i,'min',false);
    if(hhPrev!=null&&llPrev!=null){
      const wrRaw=(hhPrev-llPrev)===0?50:100*(hhPrev-close[i])/(hhPrev-llPrev);
      wrRawPrev[i]=wrRaw;
      // 与 model/波段AI评分.txt 一致：阶段底部使用截断后的 WR10_REF；真底反转另需保留原始 WR10_RAW 判断超界。
      wrPrev[i]=clamp(wrRaw,0,100);
    }
    if(Number.isFinite(rsi[i])&&Number.isFinite(adx[i])&&Number.isFinite(wrPrev[i]))phase[i]=rsi[i]+adx[i]+(rsi[i]-wrPrev[i]);
    if(Number.isFinite(phase[i])){
      warning[i]=phase[i]<0;extremeHigh[i]=phase[i]>230;
      strike[i]=i>0&&Number.isFinite(phase[i-1])&&phase[i]>0&&phase[i-1]<=0;
    }
    if(Number.isFinite(volMA5[i])&&volMA5[i]>0){volExpand[i]=vol[i]>volMA5[i]*1.3;volShrink[i]=vol[i]<volMA5[i]*.7;}
    if(i>0){upVol[i]=close[i]>close[i-1]&&volExpand[i];downVol[i]=close[i]<close[i-1]&&volShrink[i];}
    if(Number.isFinite(ma20[i]))lowVolume[i]=close[i]<ma20[i]*.92&&volExpand[i];
    const ph=rollingExtreme(high,20,i,'max',false);if(ph!=null&&i>0)platformBreak[i]=close[i]>ph&&close[i]/close[i-1]>1.02;
    if(Number.isFinite(ma5[i])&&Number.isFinite(ma10[i]))shortBull[i]=ma5[i]>ma10[i];
    if(Number.isFinite(ma10[i])&&ma10[i]>0)farMA[i]=(ma10[i]-close[i])/ma10[i]>.05;
    const hh9=rollingExtreme(high,9,i,'max',true),ll9=rollingExtreme(low,9,i,'min',true);
    if(hh9!=null&&ll9!=null)kdjRsv[i]=(hh9===ll9)?50:(close[i]-ll9)/(hh9-ll9)*100;
  }
  const kdjRsvE=tdxEMA(kdjRsv,3),kdjK=tdxEMA(kdjRsvE,3),kdjD=rollingMA(kdjK,3);
  const kdjUp=new Array(n).fill(false),kdjDown=new Array(n).fill(false);
  for(let i=1;i<n;i++){
    if(Number.isFinite(kdjK[i])&&Number.isFinite(kdjD[i])&&Number.isFinite(kdjK[i-1])&&Number.isFinite(kdjD[i-1])){
      kdjUp[i]=kdjK[i]>kdjD[i]&&kdjK[i-1]<=kdjD[i-1];
      kdjDown[i]=kdjD[i]>kdjK[i]&&kdjD[i-1]<=kdjK[i-1];
    }
  }
  const score=new Array(n).fill(null),buyScore=new Array(n).fill(null),sellScore=new Array(n).fill(null),scoreIsSell=new Array(n).fill(false),pos60=new Array(n).fill(null),wr10Now=new Array(n).fill(null);
  const upProbability=new Array(n).fill(null),downProbability=new Array(n).fill(null);
  for(let i=0;i<n;i++){
    const hh60=rollingExtreme(high,60,i,'max',true),ll60=rollingExtreme(low,60,i,'min',true);
    if(hh60!=null&&ll60!=null)pos60[i]=hh60===ll60?50:(close[i]-ll60)/(hh60-ll60)*100;
    const hh10=rollingExtreme(high,10,i,'max',true),ll10=rollingExtreme(low,10,i,'min',true);
    if(hh10!=null&&ll10!=null)wr10Now[i]=hh10===ll10?50:100*(hh10-close[i])/(hh10-ll10);
    if(!Number.isFinite(rsi[i])||!Number.isFinite(adx[i])||!Number.isFinite(kdjK[i])||!Number.isFinite(kdjD[i])||!Number.isFinite(pos60[i])||!Number.isFinite(wr10Now[i])||!Number.isFinite(hh60)||!Number.isFinite(ll60))continue;
    const sbt=2*rsi[i]+adx[i]-wr10Now[i];
    const sbMomentum=clamp(sbt,0,60)/60*25;
    const adxStrength=clamp((adx[i]-15)/35,0,1)*25;
    const kdjBull=kdjK[i]>kdjD[i]?(kdjK[i]<80?20:8):0;
    const upP=clamp(30+sbMomentum+adxStrength+kdjBull,0,100);
    const lowPosition=100-pos60[i];
    const upside=close[i]>0?clamp((hh60-close[i])/close[i]/.3*100,0,100):0;
    const buy=upP*.4+lowPosition*.3+upside*.3;
    const overbought=clamp((Number.isFinite(phase[i])?phase[i]:0)-230,0,120)/120*30;
    const kdjBear=kdjK[i]<kdjD[i]?(kdjK[i]>80?30:(kdjK[i]>50?15:0)):0;
    const downP=clamp(40+overbought+kdjBear,0,100);
    const highPosition=pos60[i];
    const downside=close[i]>0?clamp((close[i]-ll60)/close[i]/.3*100,0,100):0;
    const sell=-(downP*.4+highPosition*.3+downside*.3);
    buyScore[i]=buy;sellScore[i]=sell;upProbability[i]=upP;downProbability[i]=downP;
    scoreIsSell[i]=(Number.isFinite(phase[i])&&phase[i]>230)||kdjK[i]<kdjD[i];score[i]=scoreIsSell[i]?sell:buy;
  }
  const enhanced=strike.map((v,i)=>v&&volExpand[i]&&shortBull[i]);
  return {rsi,pdi,mdi,adx,wrPrev,wrRawPrev,phase,warning,strike,extremeHigh,volMA5,volExpand,volShrink,lowVolume,upVol,downVol,platformBreak,ma5,ma10,ma20,ma60,shortBull,farMA,kdjRsv,kdjK,kdjD,kdjUp,kdjDown,score,buyScore,sellScore,scoreIsSell,pos60,wr10Now,upProbability,downProbability,enhanced,readyCount:score.filter(Number.isFinite).length};
}
function isLastBarProvisional(index){
  if(index!==st.k.length-1)return false;
  const date=st.k[index]?.d;if(!date)return false;
  try{
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date());
    const get=t=>parts.find(p=>p.type===t)?.value||'';
    const today=`${get('year')}-${get('month')}-${get('day')}`;
    const minutes=Number(get('hour'))*60+Number(get('minute'));
    if(!isMinutePeriod())return date===today&&minutes<900;
    // 分钟级：时间戳是该根 K 线的「起始」时刻，加上周期分钟数才是它走完的时刻。
    // 尚未走完的那根成交量、收盘价都还会变，前端需要照常标注「临时」。
    const [dd,tt]=date.includes(' ')?date.split(' '):[date,'00:00'];
    const [hh,mm]=tt.split(':').map(Number);
    if(!Number.isFinite(hh)||!Number.isFinite(mm))return false;
    return dd===today&&minutes<hh*60+mm+(PERIOD_SPAN[st.period]||0);
  }catch(e){return false;}
}

/* ===== MACD 副图：百分比口径（PPO）=====
   原公式把 DIFF 定义为 (EMA12-EMA26)/EMA26*100，而不是绝对价差：
   绝对价差在 30 元与 3 元的股票上完全不可比，百分比口径才能让所有个股共用「0 轴附近」这条判断线。
   macd1=2*(DIFF-DEA) 是柱体；macd2=(3*m1+2*m1[-1]+m1[-2])/6 是 3 日加权，用来分「加速 / 衰竭 / 拐头」。 */
function calcMacdPct(K){
  const n=K.length,close=K.map(k=>k.c),low=K.map(k=>k.l),fin=Number.isFinite;
  const e12=tdxEMA(close,12),e26=tdxEMA(close,26);
  const diff=close.map((_,i)=>fin(e12[i])&&fin(e26[i])&&e26[i]>0?(e12[i]-e26[i])/e26[i]*100:null);
  const dea=tdxEMA(diff,9);
  const m1=diff.map((v,i)=>fin(v)&&fin(dea[i])?2*(v-dea[i]):null);
  const m2=m1.map((v,i)=>i<2||!fin(v)||!fin(m1[i-1])||!fin(m1[i-2])?null:(3*v+2*m1[i-1]+m1[i-2])/6);
  /* 四色柱体的判定（与公式一一对应）：
     0 零上加速（实心红） 1 零上衰竭（空心红） 2 零下杀跌（实心青） 3 零下拐头（加粗洋红） */
  const stage=new Array(n).fill(null);
  for(let i=0;i<n;i++){
    const a=m1[i],b=m2[i];if(!fin(a)||!fin(b))continue;
    stage[i]=a>0?(a>=b?0:1):(a<=b?2:3);
  }
  const crossUp=new Array(n).fill(false),crossDn=new Array(n).fill(false);
  for(let i=1;i<n;i++){
    if(!fin(diff[i])||!fin(dea[i])||!fin(diff[i-1])||!fin(dea[i-1]))continue;
    crossUp[i]=diff[i]>dea[i]&&diff[i-1]<=dea[i-1];
    crossDn[i]=diff[i]<dea[i]&&diff[i-1]>=dea[i-1];
  }
  // 金叉分层：水上（DIFF>=0，趋势内的二次启动）/ 水下（DIFF<0，超跌反弹）
  const waterUp=crossUp.map((v,i)=>v&&diff[i]>=0);
  const waterDn=crossUp.map((v,i)=>v&&diff[i]<0);
  // 水下二次金叉：DEA 转负以来第 2 次金叉，且近 21 根内只出现一次（原公式的 COUNT(...,21)=1 去抖）
  const jc=new Array(n).fill(0);let run=0;
  for(let i=0;i<n;i++){
    if(!fin(dea[i])){jc[i]=0;continue;}
    if(dea[i]>=0)run=0;
    if(crossUp[i])run++;
    jc[i]=run;
  }
  const twice=new Array(n).fill(false);
  for(let i=0;i<n;i++){
    if(!crossUp[i]||!(dea[i]<0))continue;
    const from=Math.max(0,i-20);let hits=0;
    for(let j=from;j<=i;j++)if(jc[j]===2)hits++;
    twice[i]=hits===1;
  }
  /* 底背离：本波（上次死叉以来）的最低价创新低，但最低 DIFF 抬高。
     两波都取「本波区间」内的 LLV，不用固定坐标，也不漏判收盘价创新低的情形。 */
  const lowWave=new Array(n).fill(null),difWave=new Array(n).fill(null);
  for(let i=0;i<n;i++){
    let back=NaN;
    for(let j=i;j>=0;j--)if(crossDn[j]){back=i-j;break;}
    const w=fin(back)?back:i;                 // 若历史上尚无死叉，从首根样本累计；否则本波长度 = BARSLAST(死叉)+1
    let lo=Infinity,dv=Infinity,ok=true;
    for(let j=i-w;j<=i;j++){
      if(j<0||!fin(low[j])||!fin(diff[j])){ok=false;break;}
      lo=Math.min(lo,low[j]);dv=Math.min(dv,diff[j]);
    }
    if(ok){lowWave[i]=lo;difWave[i]=dv;}
  }
  const diverge=new Array(n).fill(false);
  for(let i=0;i<n;i++){
    if(!crossUp[i]||!(diff[i]<0))continue;
    let up=NaN;                               // 上一次金叉距今（REF(CROSS,1) 的 BARSLAST）
    for(let j=i-1;j>=0;j--)if(crossUp[j]){up=i-j;break;}
    if(!fin(up))continue;
    const j=i-up;                           // 对齐 REF(..., BARSLAST(REF(金叉,1))+1)：落在上一次金叉当天
    if(j<0||!fin(lowWave[i])||!fin(lowWave[j])||!fin(difWave[i])||!fin(difWave[j]))continue;
    diverge[i]=lowWave[i]<lowWave[j]&&difWave[i]>difWave[j];
  }
  // 红 / 绿柱累计面积：同色段内累加，换色即清零（原公式的 SUM(...,BARSLAST(...))）
  const redArea=new Array(n).fill(null),grnArea=new Array(n).fill(null);
  let acc=0;
  for(let i=0;i<n;i++){
    const v=m1[i];if(!fin(v))continue;
    if(v>0){if(i===0||!(m1[i-1]>0))acc=0;acc+=v;redArea[i]=acc;grnArea[i]=0;}
    else{if(i===0||!(m1[i-1]<0))acc=0;acc+=v;grnArea[i]=acc;redArea[i]=0;}
  }
  return {diff,dea,macd1:m1,macd2:m2,stage,crossUp,crossDn,waterUp,waterDn,twice,diverge,redArea,grnArea};
}

/* ===== 副图1：波段信号灯（严格还原模型文件的正负双向输出） =====
   原公式有两条评分路径：
   1) 多头路径：上行条件分、60日低位位置、距60日高点的空间，计算 0~100 买入评分；
   2) 风险路径：阶段底部>230 或 KDJ 死叉时，切换为 -100~0 的卖出压力评分。
   只有多头路径满足主升延续条件时，才对买入评分做下限补偿；不把规则分伪装成概率。
*/
function calcWave(K,ind,B,M){
  const n=K.length,fin=Number.isFinite;
  const high=K.map(k=>k.h),low=K.map(k=>k.l);
  const trendBull=new Array(n).fill(false),bollOpen=new Array(n).fill(false);
  const score=new Array(n).fill(null),rawScore=new Array(n).fill(null),buyScore=new Array(n).fill(null),sellScore=new Array(n).fill(null),upCondition=new Array(n).fill(null);
  const scoreIsSell=new Array(n).fill(false),mainContinuation=new Array(n).fill(false),strongCross=new Array(n).fill(false);
  const res1=new Array(n).fill(false),res2=new Array(n).fill(false),main=new Array(n).fill(false),trueBottom=new Array(n).fill(false);
  const volUp=new Array(n).fill(false);
  for(let i=0;i<n;i++){
    const k=K[i],rsi=ind.rsi[i],adx=ind.adx[i],wrT=ind.wr10Now[i],kd=ind.kdjK[i],dd=ind.kdjD[i];
    const ma60=ind.ma60[i],ma60p=ind.ma60[i-3];
    // 趋势多头：收盘站上 MA60、MA60 近 3 根不明显下弯、MA5 >= MA10。
    if(fin(ma60)&&fin(ma60p)&&fin(ind.ma5[i])&&fin(ind.ma10[i]))
      trendBull[i]=k.c>ma60&&ma60>=ma60p*.995&&ind.ma5[i]>=ind.ma10[i];
    // BOLL 张口向上是独立观察条件，不额外塞进原公式的「主升共振」定义。
    if(fin(B.mid[i])&&fin(B.mid[i-1])&&fin(B.up[i])&&fin(B.up[i-1]))
      bollOpen[i]=k.c>B.mid[i]&&B.mid[i]>=B.mid[i-1]&&B.up[i]>B.up[i-1];

    if(fin(rsi)&&fin(adx)&&fin(wrT)&&fin(kd)&&fin(dd)&&fin(ind.pos60[i])){
      const sbt=2*rsi+adx-wrT;
      const mom=clamp(sbt,0,60)/60*25;
      const ast=clamp((adx-15)/35,0,1)*25;
      const kb=kd>dd?(kd<80?20:8):0;
      const upP=clamp(30+mom+ast+kb,0,100);
      upCondition[i]=upP;

      // 基础买入评分 = 上行条件分×40% + 60日低位位置×30% + 距60日高点的上行空间×30%。
      const hh60=rollingExtreme(high,60,i,'max',true);
      if(fin(hh60)){
        const lowPosition=100-ind.pos60[i];
        const upside=k.c>0?clamp((hh60-k.c)/k.c/.3*100,0,100):0;
        const base=clamp(upP*.4+lowPosition*.3+upside*.3,0,100);
        rawScore[i]=base;

        // 只在原公式定义的主升延续区间给予下限补偿：近5日突破 / 零上 MACD 动能延续，且多头结构成立。
        let recentBreak=false;
        for(let j=Math.max(0,i-4);j<=i;j++)if(ind.platformBreak[j]){recentBreak=true;break;}
        const macdContinue=fin(M.diff[i])&&fin(M.macd1[i])&&fin(M.macd2[i])
          &&M.diff[i]>0&&M.macd1[i]>=M.macd2[i];
        const phaseOK=fin(ind.phase[i])&&ind.phase[i]<230;
        const shortBull=fin(ind.ma5[i])&&fin(ind.ma10[i])&&ind.ma5[i]>=ind.ma10[i];
        mainContinuation[i]=(recentBreak||macdContinue)&&k.c>ma60&&shortBull&&kd>dd&&phaseOK;
        const trendFloor=Math.min(upP*.85+10,95);
        buyScore[i]=mainContinuation[i]?Math.max(base,trendFloor):base;

        // 卖出评分与原公式一致，结果取负值。触发条件严格为「阶段底部>230 或 KDJ 死叉」。
        const phase=ind.phase[i];
        const overbought=clamp(((fin(phase)?phase:0)-230)/120,0,1)*30;
        const kdjBear=kd<dd?(kd>80?30:(kd>50?15:0)):0;
        const downP=clamp(40+overbought+kdjBear,0,100);
        const ll60=rollingExtreme(low,60,i,'min',true);
        const downside=k.c>0&&fin(ll60)?clamp((k.c-ll60)/k.c/.3*100,0,100):0;
        const highPosition=ind.pos60[i];
        sellScore[i]=-(downP*.4+highPosition*.3+downside*.3);
        scoreIsSell[i]=(fin(phase)&&phase>230)||kd<dd;
        score[i]=scoreIsSell[i]?sellScore[i]:buyScore[i];
      }
    }

    // 高质量 MACD 金叉是新增的视觉强化层，不替代模型原有水上 / 水下金叉。
    strongCross[i]=!!M.waterUp[i]&&trendBull[i]&&fin(score[i])&&score[i]>=62&&fin(kd)&&fin(dd)&&kd>dd
      &&fin(M.macd1[i])&&fin(M.macd2[i])&&fin(M.macd1[i-1])
      &&M.macd1[i]>0&&M.macd1[i]>=M.macd2[i]&&M.macd1[i]>M.macd1[i-1]&&fin(ind.phase[i])&&ind.phase[i]<230;

    // 副图1主升共振：平台突破 + KDJ 多头 + 正向买入评分达标 + 阶段底部未过热。
    res1[i]=ind.platformBreak[i]&&fin(kd)&&fin(dd)&&kd>dd&&fin(buyScore[i])&&buyScore[i]>=62&&fin(ind.phase[i])&&ind.phase[i]<230;
    // 副图2主升共振：与 model 文件的 DIFF / DEA / MACD1 / MACD2 条件逐项对齐。
    res2[i]=fin(M.diff[i])&&fin(M.dea[i])&&fin(M.macd1[i])&&fin(M.macd2[i])&&fin(M.macd1[i-1])
      &&M.diff[i]>-.8&&M.dea[i]>-1.2&&M.diff[i]>=M.dea[i]&&M.macd1[i]>=M.macd2[i]&&M.macd1[i]>0&&M.macd1[i]>M.macd1[i-1];
    volUp[i]=!!st.indVolumeAvailable&&!!ind.volExpand[i];
    // 严格按原模型：趋势多头 + 副图1共振 + 副图2共振 + 放量 + 收阳；BOLL 张口另作独立观察，不擅自加成必要条件。
    main[i]=trendBull[i]&&res1[i]&&res2[i]&&volUp[i]&&k.c>k.o;

    // 真底反转按 model 文件第八节完整触发，而非用较宽松的「阶段<0」代替。
    if(i>=1&&st.indVolumeAvailable&&fin(ind.phase[i])&&fin(ind.phase[i-1])&&ind.phase[i]>ind.phase[i-1]
      &&fin(buyScore[i])&&fin(upCondition[i])&&fin(kd)&&fin(dd)&&kd>dd
      &&fin(M.diff[i])&&fin(M.diff[i-1])&&fin(M.macd1[i])&&fin(M.macd2[i])){
      let recentGolden=false,recentPit=false;
      for(let j=Math.max(0,i-5);j<=i;j++){
        if(ind.kdjUp[j]&&i-j<=1)recentGolden=true; // EXIST(CROSS(K,D),2)
        if((fin(ind.wrRawPrev[j])&&ind.wrRawPrev[j]>100)||(fin(ind.phase[j])&&ind.phase[j]<15))recentPit=true;
      }
      const goldenConfirmed=recentGolden&&(buyScore[i]>=68||upCondition[i]>=75);
      const macdTurn=M.diff[i]<0&&(M.macd1[i]>M.macd2[i]||M.crossUp[i])&&M.diff[i]>M.diff[i-1];
      const volStrong=fin(ind.volMA5[i])&&ind.volMA5[i]>0&&K[i].v>ind.volMA5[i]*1.2;
      const priceStrong=k.c>k.o&&K[i-1].c>0&&k.c/K[i-1].c>1.015;
      trueBottom[i]=recentPit&&goldenConfirmed&&macdTurn&&volStrong&&priceStrong;
    }
  }
  return {score,rawScore,buyScore,sellScore,scoreIsSell,upCondition,trendBull,bollOpen,mainContinuation,strongCross,res1,res2,main,trueBottom};
}
/* ===== 布林波段叠加 BBI（通达信原式复刻） =====
   原式：
     MID:=MA(C,20); TMP:=STD(C,20); TOP:=MID+2*TMP; BOTTOM:=MID-2*TMP;
     BOLLB:=(C-BOTTOM)/(TOP-BOTTOM);
     WIDTH:=0.6*(TOP-BOTTOM)/MID;
     B:=CROSS(BOLLB,WIDTH);
     S:=REF(BOLLB,1)>1 AND BOLLB<1;
     BBI:=(MA(C,3)+MA(C,5)+MA(C,8)+MA(C,13))/4;
   关键校正：通达信函数表区分 STD（估算标准差）与 STDP（总体标准差）。
   本主图公式写的是 STD，因此这里按样本标准差 sqrt(平方偏差和/(20-1)) 单独计算；
   不复用项目副图 BOLL 的总体标准差，避免两个公式口径被错误合并。
   CROSS 逐根比较当期 BOLLB/WIDTH 与前一根的值；所有历史值只依赖当日及之前收盘价。
   最后一根只会在行情重新载入/刷新后重算，不代表页面自动逐笔刷新。 */
function calcBbi(K){
  const n=K.length;
  const bbi=new Array(n).fill(NaN),mid=new Array(n).fill(NaN);
  const bollb=new Array(n).fill(NaN),width=new Array(n).fill(NaN);
  const buy=new Array(n).fill(false),sell=new Array(n).fill(false);

  // 四条 MA 使用滚动求和，窗口不足时保持 NaN（通达信 MA 的有效窗口语义）。
  const win=[3,5,8,13],sums=win.map(()=>0),out=win.map(()=>new Array(n).fill(NaN));
  for(let i=0;i<n;i++){
    win.forEach((w,wi)=>{
      sums[wi]+=K[i].c;
      if(i>=w)sums[wi]-=K[i-w].c;
      if(i>=w-1)out[wi][i]=sums[wi]/w;
    });
    if(i>=12)bbi[i]=(out[0][i]+out[1][i]+out[2][i]+out[3][i])/4;

    // MID=MA(C,20), TMP=STD(C,20)。STD 是估算/样本标准差，分母为 N-1。
    if(i<19)continue;
    let sum=0;
    for(let j=i-19;j<=i;j++)sum+=K[j].c;
    const m=sum/20;
    let squared=0;
    for(let j=i-19;j<=i;j++)squared+=(K[j].c-m)**2;
    const sd=Math.sqrt(squared/19);
    const top=m+2*sd,bottom=m-2*sd,band=top-bottom;
    mid[i]=m;
    // 分母为 0 时原公式无定义：保留 NaN，不伪造 0.5 位置或触发信号。
    if(m>0&&band>0&&Number.isFinite(band)){
      bollb[i]=(K[i].c-bottom)/band;
      width[i]=.6*band/m;
    }
  }

  for(let i=1;i<n;i++){
    const currReady=Number.isFinite(bollb[i])&&Number.isFinite(width[i]);
    const prevReady=Number.isFinite(bollb[i-1])&&Number.isFinite(width[i-1]);
    if(!currReady||!prevReady)continue;
    // CROSS(BOLLB,WIDTH)：本期 BOLLB>WIDTH，前一期 BOLLB<=WIDTH。
    buy[i]=bollb[i]>width[i]&&bollb[i-1]<=width[i-1];
    // S:=REF(BOLLB,1)>1 AND BOLLB<1，严格大于/小于，不改为 >= / <=。
    sell[i]=bollb[i-1]>1&&bollb[i]<1;
  }
  return {bbi,mid,bollb,width,buy,sell};
}
function build(raw){
  if(!raw||!Array.isArray(raw.t)||!raw.t.length)throw new Error('行情数据缺少日期序列');
  const n=raw.t.length;let K=[];
  for(let i=0;i<n;i++){
    const o=Number(raw.o?.[i]),c=Number(raw.c?.[i]),h=Number(raw.h?.[i]),l=Number(raw.l?.[i]);
    if(![o,c,h,l].every(Number.isFinite)||o<=0||c<=0)continue;
    const vv=Number(raw.v?.[i]);
    const aa=Number(raw.amount?.[i]??raw.a?.[i]);
    const hh=Number(raw.hsl?.[i]);
    const volume=Number.isFinite(vv)&&vv>0?vv:0;
    K.push({d:String(raw.t[i]),o,c,h:Math.max(h,o,c),l:Math.min(l,h,o,c),v:volume,amount:Number.isFinite(aa)&&aa>0?aa:(volume>0?volume*100*c:null),hsl:Number.isFinite(hh)&&hh>0?clamp(hh,0,100):null});
  }
  if(K.length<10)throw new Error('有效 K 线不足 10 根，无法诊断');
  // 统一裁剪到 KLINE_BARS：本地缓存里可能还留着旧版本写入的 800 根，这里兜底，
  // 保证指标窗口、筹码衰减与绘图使用同一段数据（只留最新一端，最老的样本对当前判断无贡献）。
  if(K.length>KLINE_BARS)K=K.slice(-KLINE_BARS);
  let mn=Infinity,mx=0;K.forEach(k=>{mn=Math.min(mn,k.l);mx=Math.max(mx,k.h)});
  const N=st.N,step=Math.max(Math.log(mx/mn)/N,1e-5),snap=new Float32Array(K.length*N),chip=new Float64Array(N),weights=new Float64Array(N);
  const chipCount=K.filter(k=>k.hsl!=null).length;
  // 筹码分布是「按日换手率衰减」的模型，分钟级没有对应口径（东财分钟线即使带 f61 也不是日换手），
  // 因此分钟周期一律判定不可用，由界面显示「仅日线支持」，避免给出一张看似合理的错图。
  const chipAvailable=!isMinutePeriod()&&chipCount/K.length>=.98;
  if(chipAvailable){
    K.forEach((k,i)=>{
      const tr=clamp(k.hsl/100,.001,.6),dec=1-tr;
      for(let j=0;j<N;j++)chip[j]*=dec;
      const bin=p=>clamp(Math.floor(Math.log(p/mn)/step),0,N-1);
      const a=bin(k.l),z=bin(k.h),typ=(k.o+k.h+k.l+k.c)/4;let total=0;
      for(let j=a;j<=z;j++){
        const p=mn*Math.exp(step*(j+.5));
        let w;
        if(a===z)w=1;
        else if(p<=typ)w=Math.max(.04,(p-k.l)/(typ-k.l||1));
        else w=Math.max(.04,(k.h-p)/(k.h-typ||1));
        weights[j]=w;total+=w;
      }
      for(let j=a;j<=z;j++)chip[j]+=tr*weights[j]/(total||1);
      snap.set(chip,i*N);
    });
  }
  const ma=m=>K.map((_,i)=>i<m-1?NaN:avg(K.slice(i-m+1,i+1).map(k=>k.c)));
  /* 量能均线：与价格均线同口径（简单算术平均，窗口不足时为 NaN，绘图自动断线）。
     放在这里而不是绘图函数里，是为了避免每帧重算 300 次 slice。 */
  const vma=m=>K.map((_,i)=>i<m-1?NaN:avg(K.slice(i-m+1,i+1).map(k=>k.v)));
  const ind=calcTongdaxin(K),volumeValid=K.filter(k=>k.v>0).length/K.length>=.98;
  Object.assign(st,{k:K,snap,mn,r:step,m5:ma(5),m10:ma(10),m20:ma(20),m60:ma(60),v5:vma(5),v10:vma(10),chipAvailable,ind,indReady:volumeValid&&ind.readyCount>0,indVolumeAvailable:volumeValid,indWarnings:[...(volumeValid?[]:['成交量字段缺失或覆盖不足，量能放大/缩量/量价配合信号不可判定']),...(K.length<60?[`不足 60 根${periodLabel()}，60 周期均线使用已有样本，不是完整窗口`]:[])]});
  // 依赖顺序：BOLL 先算（calcWave 要用中轨/上轨），MACD 次之（副图2共振），最后才是评分与共振。
  // calcBoll 内部读 st.indVolumeAvailable，所以必须排在 Object.assign 之后。
  st.boll=calcBoll(K,ind);
  // 主图第三套口径「布林波段 + BBI」独立计算 STD / BOLLB / WIDTH，不复用 st.boll；
  // 放在这里仅为保持 build() 的指标构建顺序清晰。
  st.bbi=calcBbi(K);
  st.macd=calcMacdPct(K);
  st.wave=calcWave(K,ind,st.boll,st.macd);
  // 主图指标（慧眼K线 + 牛熊线 + 量价信号）：独立于上面四个副图，主图切到「慧眼」时才会被绘制。
  st.hy=typeof calcHuiyan==='function'?calcHuiyan(K):null;
  // 算完之后与本地「信号存档」取并集：ZIG 会因后续新低抹掉几天前的信号，这里把给出过的结论补回来。
  // 只改 marks，不动任何指标数值；分钟周期内部会自行跳过。
  if(st.hy&&typeof hyApplyLedger==='function')hyApplyLedger(st.hy,K);
  st.zy=typeof calcZhiyan==='function'?calcZhiyan(K):null;
  st.cy=typeof calcChangying==='function'?calcChangying(K):null;
  st.yn=typeof calcYueniuSubs==='function'?calcYueniuSubs(K):null;
  st.momentum2=typeof calcMomentum2==='function'?calcMomentum2(K):null;
  st.jcdy=typeof calcJcdySubs==='function'?calcJcdySubs(K,st.indexMap):null;
  st.jcdyNetBuy=typeof calcJcdyNetBuy==='function'?calcJcdyNetBuy(K,st.flowMap,st.darkMap):null;
  st.jcdyCumNetBuy=typeof calcCumNetBuy==='function'?calcCumNetBuy(K,st.flowMap,st.darkMap):null;
  clampBarIndices(K.length); // K 线已换人：把上一只股票的选区/视野/悬停索引裁进新范围，否则 draw()/metrics() 会越界抛错
}
const chipPrice=b=>st.mn*Math.exp(st.r*(b+.5));
function chipStats(i,price){
  if(!st.chipAvailable)return null;
  const N=st.N,off=i*N,s=st.snap;let total=0,profit=0,cum=0,p5=0,p95=0,peak=0,peakV=-1,avgCost=0;
  for(let j=0;j<N;j++)total+=s[off+j];
  if(!total)return null;
  for(let j=0;j<N;j++){
    const v=s[off+j]/total,p=chipPrice(j),old=cum;cum+=v;
    avgCost+=v*p;
    if(old<.05&&cum>=.05)p5=p;
    if(old<.95&&cum>=.95)p95=p;
    if(p<=price)profit+=v;
    if(v>peakV){peakV=v;peak=p;}
  }
  return{profit,concentration:(p95-p5)/(p95+p5||1),peak,avgCost};
}
function regressionReturn(values){
  if(values.length<3)return 0;
  const logs=values.map(v=>Math.log(v)),n=logs.length,meanX=(n-1)/2,meanY=avg(logs);let num=0,den=0;
  for(let i=0;i<n;i++){num+=(i-meanX)*(logs[i]-meanY);den+=(i-meanX)**2;}
  return Math.exp((num/(den||1))*(n-1))-1;
}
function weighted(items){let s=0,w=0;for(const [v,weight] of items){if(v==null||!Number.isFinite(v))continue;s+=clamp(v,0,100)*weight;w+=weight;}return w?s/w:0;}
function capitalStats(a,b){
  if(!st.flowMap||!st.flowMap.size)return null;
  const K=st.k,rows=[];
  for(let i=a;i<=b;i++){
    const f=st.flowMap.get(K[i].d);
    if(f)rows.push({...f,index:i,amount:K[i].amount||0});
  }
  const n=b-a+1,coverage=rows.length/Math.max(n,1);
  if(rows.length<Math.max(5,Math.ceil(n*.45)))return null;
  const sum=key=>rows.reduce((s,r)=>s+(Number.isFinite(r[key])?r[key]:0),0);
  const main=sum('main'),small=sum('small'),medium=sum('medium'),large=sum('large'),superLarge=sum('superLarge');
  const amount=rows.reduce((s,r)=>s+(r.amount>0?r.amount:(r.flowAmount||0)),0);
  if(amount<=0)return null;
  const mainRatio=main/amount;
  const hasBig=rows.some(r=>Number.isFinite(r.large)||Number.isFinite(r.superLarge));
  const hasRetail=rows.some(r=>Number.isFinite(r.small)||Number.isFinite(r.medium));
  const big=hasBig?large+superLarge:null,retail=hasRetail?small+medium:null;
  const positiveDays=rows.filter(r=>r.main>0).length/rows.length;
  const negativeDays=rows.filter(r=>r.main<0).length/rows.length;
  const bucketAvailable=hasBig&&hasRetail;
  const compositionRatio=bucketAvailable?(big-retail)/amount:null;
  const intensityScore=clamp(50+mainRatio*1600,0,100);
  const compositionScore=compositionRatio==null?null:clamp(50+compositionRatio*850,0,100);
  const persistenceScore=positiveDays*100;
  const accumulationScore=weighted([[intensityScore,60],[compositionScore,20],[persistenceScore,20]]);
  const distributionScore=clamp(50-mainRatio*1450+(negativeDays-.5)*30,0,100);
  const pushScore=clamp(50+mainRatio*1250+Math.max(0,positiveDays-.5)*25,0,100);
  const bearScore=clamp(50-mainRatio*1250+(negativeDays-.5)*28,0,100);
  const priceReturn=K[b].c/K[Math.max(0,a-1)].c-1;
  let divergence='资金与价格暂未形成明显背离';
  if(priceReturn<-.035&&mainRatio>.008)divergence='价格下跌，但大单口径主力净流入为正：存在承接型背离，仍需确认后续止跌';
  else if(priceReturn<-.035&&mainRatio<-.012)divergence='价格下跌且主力净流出明显：资金数据对弱势走势形成确认';
  else if(priceReturn>.035&&mainRatio<-.008)divergence='价格上涨但主力净流出：警惕上涨过程中存在大单供给';
  else if(priceReturn>.035&&mainRatio>.008)divergence='价格上涨且主力净流入：价格与资金方向暂时共振';
  const days=rows.map(r=>({date:r.date,main:r.main,large:r.large,superLarge:r.superLarge,small:r.small,medium:r.medium}));
  let compositionText='订单规模分层字段不完整，暂不比较大单与中小单方向';
  if(bucketAvailable){
    compositionText='大单与中小单方向暂未形成明显分化';
    if(big>0&&retail<0)compositionText='大单/超大单口径净买入，中小单口径净卖出；属于订单规模分层差异，不等于机构吸筹';
    else if(big<0&&retail>0)compositionText='大单/超大单口径净卖出，中小单口径净买入；需警惕较大订单向较小订单转移供给';
    else if(big>0&&retail>0)compositionText='大单与中小单口径均为净买入，属于买方方向一致';
    else if(big<0&&retail<0)compositionText='大单与中小单口径均为净卖出，卖压具有广泛性';
  }
  return {rows,days,coverage,main,small,medium,large,superLarge,big,retail,amount,mainRatio,compositionRatio,positiveDays,negativeDays,bucketAvailable,hasBig,hasRetail,intensityScore,compositionScore,persistenceScore,accumulationScore,distributionScore,pushScore,bearScore,priceReturn,divergence,compositionText,first:rows[0].date,last:rows[rows.length-1].date};
}
