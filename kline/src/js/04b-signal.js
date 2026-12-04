/* ============================================================
 * chip_lab · signal（BOLL 信号引擎 + 五图综合判断）
 * 文件：src/js/04b-signal.js
 * 职责：① 计算 BOLL(20,2) ② 按「通道形态 + 轨道穿越 + 量能」逐日识别买卖信号
 *       ③ decide(i)：把主图趋势 / 波段信号灯 / MACD / 量能 / BOLL 合成结构化结论
 * 依赖：01-core + 03-indicators（st.ind、st.wave、st.macd、st.k）。由 build() 调用 calcBoll()
 * 导出（全局）：calcBoll, decide
 * 口径：本模块既有 BOLL 使用总体标准差；主图布林BBI按其公式中的通达信 STD 单独计算估算标准差。所有信号只用当日及之前数据，无未来函数。
 * ============================================================ */
'use strict';
const BOLL_N=20,BOLL_K=2;
function calcBoll(K,ind){
  const n=K.length,mid=new Array(n).fill(NaN),up=mid.slice(),dn=mid.slice(),bw=mid.slice(),pb=mid.slice();
  for(let i=BOLL_N-1;i<n;i++){
    let s=0;for(let j=i-BOLL_N+1;j<=i;j++)s+=K[j].c;const m=s/BOLL_N;let q=0;
    for(let j=i-BOLL_N+1;j<=i;j++)q+=(K[j].c-m)**2;const sd=Math.sqrt(q/BOLL_N);
    mid[i]=m;up[i]=m+BOLL_K*sd;dn[i]=m-BOLL_K*sd;bw[i]=m>0?(up[i]-dn[i])/m:NaN;pb[i]=up[i]===dn[i]?.5:(K[i].c-dn[i])/(up[i]-dn[i]);
  }
  const ok=v=>Number.isFinite(v);
  const slope=i=>ok(mid[i])&&ok(mid[i-3])?(mid[i]-mid[i-3])/mid[i-3]:NaN;          // 中轨 3 日斜率
  const bwRank=new Array(n).fill(NaN);                                              // 带宽在近 120 日里的分位：越小越「缩口」
  for(let i=BOLL_N+19;i<n;i++){
    if(!ok(bw[i]))continue;let c=0,t=0;for(let j=Math.max(BOLL_N-1,i-119);j<=i;j++){if(ok(bw[j])){t++;if(bw[j]<=bw[i])c++;}}
    bwRank[i]=t?c/t:NaN;
  }
  const ev=Array.from({length:n},()=>[]);                                           // 每日事件：{side:'buy'|'sell',w:权重,name,why}
  const add=(i,side,w,name,why)=>ev[i].push({side,w,name,why});
  const vol=i=>K[i].v>0&&st.indVolumeAvailable;
  for(let i=BOLL_N+5;i<n;i++){
    const k=K[i],p=K[i-1],body=Math.abs(k.c-k.o),upSh=k.h-Math.max(k.o,k.c),dnSh=Math.min(k.o,k.c)-k.l;
    const sl=slope(i),exp=ok(bw[i-3])&&bw[i]>bw[i-3]*1.08,flat=Math.abs(sl)<.006;
    const vE=vol(i)&&ind.volExpand[i],vS=vol(i)&&ind.volShrink[i],vBig=vol(i)&&ind.volMA5[i]>0&&k.v>ind.volMA5[i]*1.6;
    let squeezed=false;for(let j=i-15;j<i;j++)if(j>=0&&ok(bwRank[j])&&bwRank[j]<=.2){squeezed=true;break;}
    // ---- 买入类 ----
    if(k.c>up[i]&&p.c<=up[i-1]&&squeezed&&vE)add(i,'buy',48,'缩口后放量突破上轨','长期缩口后首次放量站上上轨，主升浪起爆');
    if(k.c>mid[i]&&p.c<=mid[i-1]){
      if(vE){
        let w=sl>=-.004?38:24,why=sl>=-.004?'放量上穿中轨，由弱转强':'放量上穿中轨，但中轨仍向下，偏超跌反弹';
        let pierced=false;for(let j=i-25;j<i;j++)if(j>=0&&ok(dn[j])&&K[j].l<dn[j]){pierced=true;break;}
        if(pierced){w+=6;why+='（前期刺破过下轨，W 底确认）';}
        add(i,'buy',w,'放量上穿中轨',why);
      }else if(sl>=0)add(i,'buy',12,'上穿中轨（量能不足）','无量上穿，需次日放量确认');
    }
    if(sl>.004&&k.c>=mid[i]&&k.l<=mid[i]*1.015&&k.c>k.o&&(vS||(vol(i)&&k.v<ind.volMA5[i]*.85)))add(i,'buy',32,'缩量回踩中轨企稳','上升趋势中缩量回踩中轨不破，低吸点');
    if(k.l<dn[i]&&k.c>dn[i]&&dnSh>=body&&!(sl<-.02&&exp))add(i,'buy',vE?30:20,'刺破下轨收回','恐慌盘宣泄后收回下轨内，超跌反弹');
    // ---- 卖出类 ----
    if(k.c<mid[i]&&p.c>=mid[i-1]){
      if(vE)add(i,'sell',-42,'放量跌破中轨','放量砸穿 20 日生命线，趋势转坏');
      else if(sl>.004&&vS)add(i,'sell',-8,'缩量跌破中轨','上升趋势中缩量刺穿，可能是洗盘，等 2 日内能否收回');
      else add(i,'sell',-28,'跌破中轨','失守 20 日成本线，转入弱势区');
    }
    const touched=Math.max(p.h,k.h)>=Math.min(up[i],up[i-1])*.998;
    // 上轨受阻只在「已经涨了一段 + 通道没在缩口 + 中轨没有陡峭上行」时才算；强势单边行情里骑上轨不是卖点
    const ranUp=K[i].c/K[i-10].c>1.04,notSqueeze=!(ok(bwRank[i])&&bwRank[i]<=.25),steep=sl>.012;
    if(touched&&ranUp&&notSqueeze&&k.c<up[i]&&(k.c<k.o||upSh>body*1.5)&&p.c>=mid[i-1]&&(!steep||vBig)){
      if(vBig&&upSh>=body)add(i,'sell',-46,'上轨放量滞涨','上轨附近放巨量收长上影，疑似主力出货');
      else if(!exp)add(i,'sell',-34,'上轨受阻回落','冲上轨失败收回，短线动能衰竭');
    }
    if(sl<-.004&&k.h>=mid[i]*.99&&k.c<mid[i]&&k.c<k.o&&p.c<mid[i-1])add(i,'sell',-26,'反抽中轨不过','下降趋势中反弹到中轨就被压回，别抄底');
    if(k.c<dn[i]&&exp&&sl<-.004)add(i,'sell',-40,'开口向下破下轨','通道向下张口，瀑布式下跌，禁止抄底');
  }
  // 当日「信号」：取权重绝对值最大的事件，供图上标记
  // 去重：同一类信号 4 日内重复出现，只在第一次打标记，避免图上刷屏
  const sig=ev.map((list,i)=>{
    if(!list.length)return null;const e=list.reduce((a,b)=>Math.abs(b.w)>Math.abs(a.w)?b:a);
    for(let j=Math.max(0,i-4);j<i;j++)if(ev[j].some(x=>x.name===e.name))return null;
    return e;
  });
  return {mid,up,dn,bw,pb,bwRank,slope,ev,sig};
}

/* ===== 五图核心评分计算（供 decide() 与离线选股索引共用，避免两套权重） ===== */
function calcFiveCore(K,B,ind,W,M,i,volAvail){
  const k=K[i],fin=Number.isFinite;
  const bollReady=!!B&&fin(B.mid?.[i])&&fin(B.up?.[i])&&fin(B.dn?.[i])&&fin(B.pb?.[i])&&fin(B.slope(i));
  const mid=bollReady?B.mid[i]:NaN,up=bollReady?B.up[i]:NaN,dn=bollReady?B.dn[i]:NaN,sl=bollReady?B.slope(i):NaN,pb=bollReady?B.pb[i]:NaN;
  const ma5=ind?.ma5[i],ma10=ind?.ma10[i],ma60=ind?.ma60[i];
  const slopeUp=sl>.004,slopeDn=sl<-.004;
  const expanding=bollReady&&fin(B.bw[i-3])&&B.bw[i]>B.bw[i-3]*1.08;
  const rank=bollReady?B.bwRank[i]:NaN;

  const trendReady=fin(ma60)&&fin(ma5)&&fin(ma10)&&fin(ind.ma60[i-3]);
  let trendDir=0;
  if(trendReady){
    const longMAUp=ma60>=ind.ma60[i-3]*.995;
    if(k.c>ma60&&ma5>=ma10&&longMAUp)trendDir=1;
    else if(k.c>ma60)trendDir=.35;
    else if(k.c<ma60&&ma5<ma10&&!longMAUp)trendDir=-1;
    else trendDir=-.55;
  }

  const sc=W?W.score[i]:null,phase=ind?.phase[i];
  let waveDir=0;
  if(fin(sc)){
    if(W.main[i])waveDir=1;
    else if(W.res1[i])waveDir=.85;
    else if(W.scoreIsSell[i])waveDir=clamp(sc/100,-1,0);
    else{
      waveDir=clamp((sc-50)/50,-1,1);
      if(sc>=62&&sc<90)waveDir=Math.max(.24,waveDir);
      else if(sc<50&&W.trueBottom[i])waveDir=.65;
    }
  }

  const sg=M?M.stage[i]:null;
  let macdDir=0;
  const macdReady=sg!=null&&fin(M.diff[i])&&fin(M.dea[i]);
  if(macdReady){
    if(W?.strongCross?.[i])macdDir=1;
    else if(M.twice[i])macdDir=.62;
    else if(M.waterUp[i])macdDir=.72;
    else if(M.waterDn[i])macdDir=.28;
    else if(M.diverge[i])macdDir=.48;
    else{
      macdDir=[.58,.12,-.88,.12][sg]??0;
      if(M.crossDn[i])macdDir=Math.min(macdDir,-.55);
    }
  }

  const vm=ind?.volMA5[i],vr=fin(vm)&&vm>0&&k.v>0?k.v/vm:null;
  const volumeReady=!!volAvail&&vr!=null;
  let volDir=0;
  if(volumeReady){
    if(ind.volExpand[i]&&k.c>k.o)volDir=1;
    else if(ind.volExpand[i]&&k.c<k.o)volDir=-1;
    else if(ind.volShrink[i]&&k.c>=k.o)volDir=.12;
    else if(ind.volShrink[i])volDir=-.12;
  }

  let bollDir=0;
  if(bollReady){
    if(k.c>=mid){
      bollDir=slopeUp?.78:(slopeDn?.08:.32);
      if(expanding&&slopeUp)bollDir=Math.min(1,bollDir+.18);
      if(pb>.96&&!expanding)bollDir=Math.max(.1,bollDir-.18);
    }else{
      bollDir=slopeDn?-.82:(slopeUp?-.12:-.48);
      if(expanding&&slopeDn)bollDir=-1;
      if(pb<.04&&slopeDn&&expanding)bollDir=-1;
    }
  }

  const dirs=[
    [25,clamp(trendDir,-1,1),trendReady],
    [20,clamp(waveDir,-1,1),fin(sc)],
    [25,clamp(macdDir,-1,1),macdReady],
    [10,clamp(volDir,-1,1),volumeReady],
    [20,clamp(bollDir,-1,1),bollReady]
  ];
  let aw=0,wd=0,bulls=0,bears=0,availableCount=0;
  for(const [w,d,ok2] of dirs){
    if(!ok2)continue;
    availableCount++;aw+=w;wd+=w*d;
    if(d>.15)bulls++;else if(d<-.15)bears++;
  }
  const weightedDirection=aw?wd/aw:0;
  const score=clamp(Math.round(50+50*weightedDirection),0,100);
  let act,tone,stance;
  if(availableCount<4){act='观望';tone='wait';stance='证据不足';}
  else if(score>=76&&bulls>=4&&trendDir>=.8&&macdDir>=.4){act='买入';tone='buy';stance='多头共振';}
  else if(score>=62&&bulls>=3&&trendDir>=.25){act='持有';tone='buy2';stance='偏多观察';}
  else if(score<=24&&bears>=4&&trendDir<=-.8){act='卖出';tone='sell';stance='空头共振';}
  else if(score<=39&&bears>=3&&trendDir<0){act='减仓';tone='sell2';stance='风险防守';}
  else{act='观望';tone='wait';stance='等待确认';}
  if(availableCount>=4&&bollReady&&act==='观望'&&pb<.12&&slopeDn&&expanding){act='别抄底';tone='sell2';stance='下降通道';}

  return {
    score,act,tone,stance,bulls,bears,availableCount,
    bollReady,mid,up,dn,sl,pb,slopeUp,slopeDn,expanding,rank,
    trendReady,trendDir,waveDir,macdReady,macdDir,sg,volumeReady,volDir,vr,bollDir,ma5,ma10,ma60,sc,phase
  };
}

/* ===== 投研级多图综合研判模型（势能 / 主力护盘 / 形态结构 / 筹码乖离 / 未来推演与风险） =====
   严格使用当前及历史 K 线与副图数据（无未来函数），不输出误导性的单一 0~100 买卖打分，
   而是围绕「上涨势能是否仍在、主力是否护盘、结构是否破坏、乖离与筹码风险」给出前瞻推演与关键防守锚点。 */
function decide(i){
  const K=st.k,B=st.boll,ind=st.ind,W=st.wave,M=st.macd;
  if(!K||!K[i]||i<10)return null;
  const k=K[i],fin=Number.isFinite,minute=isMinutePeriod();
  const core=calcFiveCore(K,B,ind,W,M,i,st.indVolumeAvailable);
  const {mid,up,dn,sl,pb,slopeUp,slopeDn,expanding,rank,bollReady,trendReady,trendDir,waveDir,macdReady,macdDir,sg,volumeReady,volDir,vr,bollDir,ma5,ma10,ma60,sc,phase}=core;
  const f=v=>fin(v)?v.toFixed(2):'—';
  const fp=v=>fin(v)?(v>=0?'+':'')+v.toFixed(1)+'%':'—';
  const fmtWan=w=>{
    if(!fin(w))return '—';
    const s=w<0?'-':'+';const a=Math.abs(w);
    return a>=1e4?s+(a/1e4).toFixed(2)+'亿':s+Math.round(a)+'万';
  };

  /* ---- 1. 多周期轨迹与主副图指标采集 ---- */
  const ZY=st.zy?.valid?st.zy:null;
  const CY=st.cy?.valid?st.cy:null;
  const JC=st.jcdy||null;
  const YN=st.yn||null;
  const NB=st.jcdyNetBuy||null;
  const c=k.c,prevC=K[i-1]?.c||c;
  const ret1=(c/prevC-1)*100;
  const ret3=i>=3?(c/K[i-3].c-1)*100:0;
  const ret5=i>=5?(c/K[i-5].c-1)*100:0;
  const ret10=i>=10?(c/K[i-10].c-1)*100:0;

  let hh20=c,ll20=c,hh60=c,ll60=c;
  for(let j=Math.max(0,i-19);j<=i;j++){hh20=Math.max(hh20,K[j].h);ll20=Math.min(ll20,K[j].l);}
  for(let j=Math.max(0,i-59);j<=i;j++){hh60=Math.max(hh60,K[j].h);ll60=Math.min(ll60,K[j].l);}
  const pos60=hh60>ll60?(c-ll60)/(hh60-ll60)*100:50;

  // 智眼与均线核心位
  const hhjB=ZY?.hhjB?.[i],hhjC=ZY?.hhjC?.[i],duoKong=ZY?.duoKong?.[i],niuLine=ZY?.niuLine?.[i],xiongLine=ZY?.xiongLine?.[i];
  const zyBias=fin(ZY?.bias?.[i])?ZY.bias[i]:(fin(mid)&&mid>0?(c/mid-1)*100:NaN);
  const ma20Bias=fin(mid)&&mid>0?(c/mid-1)*100:NaN;
  const cys13=JC?.fishing?.cys13?.[i];
  // 自身120日乖离分位：不同波动率个股用自身历史做标尺
  let biasPctile=NaN;
  if(fin(zyBias)){
    let le=0,tot=0;
    for(let j=Math.max(0,i-119);j<=i;j++){
      const bj=fin(ZY?.bias?.[j])?ZY.bias[j]:(fin(B?.mid?.[j])&&B.mid[j]>0?(K[j].c/B.mid[j]-1)*100:NaN);
      if(fin(bj)){tot++;if(bj<=zyBias)le++;}
    }
    if(tot>=30)biasPctile=le/tot;
  }
  const dkSlope=fin(duoKong)&&fin(ZY?.duoKong?.[i-3])&&ZY.duoKong[i-3]>0?(duoKong/ZY.duoKong[i-3]-1):0;
  const ma20Slope=fin(sl)?sl:0;
  const ma60Slope=fin(ma60)&&fin(ind?.ma60?.[i-5])&&ind.ma60[i-5]>0?(ma60/ind.ma60[i-5]-1):0;

  // 筹码分布（仅日线）+ 上方15%区间套牢密度
  const chip=!minute&&typeof chipStats==='function'?chipStats(i,c):null;
  const dcProfit=JC?.dragonChip?.profit?.[i];
  const profitPct=chip?chip.profit*100:(fin(dcProfit)?dcProfit:NaN);
  const trappedPct=fin(profitPct)?Math.max(0,100-profitPct):NaN;
  const chipPeak=chip?chip.peak:NaN;
  const chipConc=chip?chip.concentration:NaN;
  const avgCost=chip?chip.avgCost:NaN;
  const costBias=fin(avgCost)&&avgCost>0?(c/avgCost-1)*100:NaN;
  let overPct15=NaN;
  if(chip&&st.snap&&typeof chipPrice==='function'){
    let ov=0,totC=0;
    for(let j=0;j<st.N;j++){const v=st.snap[i*st.N+j];totC+=v;const pj=chipPrice(j);if(pj>c&&pj<=c*1.15)ov+=v;}
    if(totC>0)overPct15=ov/totC*100;
  }

  // 动能轨迹（MACD斜率、水上/水下区分、顶底背离、ADX、水手、神龙波段、四维共振）
  const m1=M?.macd1?.[i],m1_1=M?.macd1?.[i-1],m1_2=M?.macd1?.[i-2];
  const mDiff=M?.diff?.[i],mDea=M?.dea?.[i];
  const macdAboveZero=fin(mDiff)&&fin(mDea)&&mDiff>0&&mDea>0;
  const macdBelowZero=fin(mDiff)&&mDiff<0;
  const macdAccel=fin(m1)&&fin(m1_1)&&m1>0&&m1>m1_1&&(!fin(m1_2)||m1_1>=m1_2);
  const macdDecay=fin(m1)&&fin(m1_1)&&m1>0&&m1<m1_1&&(!fin(m1_2)||m1_1<=m1_2);
  const macdTurnUp=fin(m1)&&fin(m1_1)&&m1<=0&&m1>m1_1;
  let topDiverge=false;
  if(i>=25&&M&&fin(M.diff?.[i])){
    let hi1=-Infinity,d1=-Infinity,hi2=-Infinity,d2=-Infinity;
    for(let j=i-25;j<=i-7;j++){if(K[j].h>hi1)hi1=K[j].h;if(fin(M.diff[j])&&M.diff[j]>d1)d1=M.diff[j];}
    for(let j=i-6;j<=i;j++){if(K[j].h>hi2)hi2=K[j].h;if(fin(M.diff[j])&&M.diff[j]>d2)d2=M.diff[j];}
    if(hi2>hi1*1.015&&d1>0.4&&d2<d1*0.84&&(macdDecay||M.crossDn[i]))topDiverge=true;
  }
  const adx=ind?.adx?.[i],adxPrev=ind?.adx?.[i-3];
  const adxRising=fin(adx)&&fin(adxPrev)&&adx>adxPrev;
  const kdK=ind?.kdjK?.[i],kdD=ind?.kdjD?.[i],kdJ=fin(kdK)&&fin(kdD)?(3*kdK-2*kdD):NaN;
  const sailorLvl=JC?.sailor?.strength?.[i];
  const dragonBand=JC?.dragonBand?.strength?.[i],dragonBandPrev=JC?.dragonBand?.strength?.[i-1];
  const dragonUp=fin(dragonBand)&&fin(dragonBandPrev)&&dragonBand>dragonBandPrev;
  const fd=YN?.fourDim;
  const fourDimCnt=fd?([fd.trendAlert?.[i],fd.volAlert?.[i],fd.midAlert?.[i],fd.shortAlert?.[i]].filter(Boolean).length):null;

  // 量价结构（5日/10日量价平衡、放量滞涨、缩量虚涨、缩量洗盘、放量破位）
  let upVol5=0,dnVol5=0,vol5Sum=0,amt5Sum=0,nbSum3=0,nbSum5=0,nbCnt5=0,nbPos5=0;
  let highVolStall=false,longUpperCount=0,supportTouched=false,supportHeld=false;
  const refSup=fin(hhjB)?hhjB:(fin(mid)?mid:ma10);
  for(let j=Math.max(1,i-4);j<=i;j++){
    const kj=K[j],pj=K[j-1],rng=Math.max(kj.h-kj.l,kj.c*0.001);
    const upSh=(kj.h-Math.max(kj.o,kj.c))/rng,dnSh=(Math.min(kj.o,kj.c)-kj.l)/rng;
    const vm5=ind?.volMA5?.[j];
    vol5Sum+=kj.v||0;amt5Sum+=kj.amount||0;
    if(kj.c>=pj.c)upVol5+=kj.v||0;else dnVol5+=kj.v||0;
    if(upSh>0.42&&kj.v>(vm5||1)*1.15)longUpperCount++;
    if(j>=i-2&&pos60>=60&&fin(vm5)&&vm5>0&&kj.v>vm5*1.45){
      const chg=(kj.c/pj.c-1)*100;
      if(kj.c<kj.o||upSh>0.42||(chg<0.8&&kj.v>vm5*1.7))highVolStall=true;
    }
    const supJ=ZY?.hhjB?.[j]??B?.mid?.[j];
    if(fin(supJ)&&kj.l<=supJ*1.012){
      supportTouched=true;
      if(kj.c>=supJ*0.996&&(kj.c>=kj.o||dnSh>=0.3))supportHeld=true;
    }
    if(NB?.hasAny&&fin(NB.val?.[j])){
      if(j>=i-2)nbSum3+=NB.val[j];
      nbSum5+=NB.val[j];nbCnt5++;
      if(NB.val[j]>0)nbPos5++;
    }
  }
  const vol5Avg=vol5Sum/5;
  let vol20Sum=0;for(let j=Math.max(0,i-19);j<=i;j++)vol20Sum+=K[j].v||0;
  const vol20Avg=vol20Sum/Math.min(20,i+1);
  const upDn5=dnVol5>0?upVol5/dnVol5:(upVol5>0?2:1);
  const shrinkRally=volumeReady&&ret5>4.0&&vol20Avg>0&&vol5Avg<vol20Avg*0.84&&!macdAccel;
  const shrinkPullback=volumeReady&&(ret3<-0.5||c<hh20*0.985)&&vol5Avg<vol20Avg*0.95&&fin(refSup)&&c>=refSup*0.99;

  // 主力控盘 & 资金净买
  const ctrl=JC?.control?.degree?.[i],ctrlPrev=JC?.control?.degree?.[Math.max(0,i-5)];
  const ctrlDelta=fin(ctrl)&&fin(ctrlPrev)?ctrl-ctrlPrev:NaN;
  const nbToday=NB?.hasAny&&fin(NB.val?.[i])?NB.val[i]:NaN;
  const nbRatio5=nbCnt5>0&&amt5Sum>0?(nbSum5*1e4/amt5Sum)*100:NaN;
  const cyBull=!!CY?.bullState?.[i],cyBear=!!CY?.bearState?.[i];
  const recentSellSig=(ZY?.sPoint?.[i]||ZY?.sPoint?.[i-1])&&!(ZY?.bPoint?.[i]);
  const recentBuySig=ZY?.bPoint?.[i]||ZY?.bPoint?.[i-1];

  /* ---- 2. 关键防守位与上方压力位（精确结构锚点） ---- */
  const rawSups=[
    {name:'智能辅助',val:hhjB},
    {name:'多空线',val:duoKong},
    {name:'BOLL中轨',val:mid},
    {name:'牛线防守',val:niuLine},
    {name:'筹码主峰',val:fin(chipPeak)&&chipPeak<=c*1.005?chipPeak:NaN},
    {name:'MA60',val:ma60},
    {name:'20日低点',val:ll20},
    {name:'BOLL下轨',val:dn}
  ].filter(x=>fin(x.val)&&x.val>0&&x.val<=c*1.012).sort((a,b)=>b.val-a.val);
  const sups=[];
  for(const s of rawSups){
    const last=sups[sups.length-1];
    if(last&&Math.abs(s.val-last.val)/last.val<0.008){
      if(!last.name.includes(s.name))last.name+='/'+s.name;
    }else sups.push({...s});
  }
  const defend=sups[0]||{name:'20日低点',val:ll20};
  const nextSupport=sups.find(s=>s.val<defend.val*0.982)||sups[1]||{name:'60日低点',val:ll60};
  const distDefend=(c-defend.val)/c*100;
  const distNextSup=(c-nextSupport.val)/c*100;

  const rawRes=[
    {name:'20日高点',val:hh20},
    {name:'BOLL上轨',val:up},
    {name:'熊线压力',val:xiongLine},
    {name:'筹码套牢峰',val:fin(chipPeak)&&chipPeak>c*1.01?chipPeak:NaN},
    {name:'智能辅助',val:fin(hhjB)&&hhjB>c*1.008?hhjB:NaN},
    {name:'BOLL中轨',val:fin(mid)&&mid>c*1.008?mid:NaN},
    {name:'MA60',val:fin(ma60)&&ma60>c*1.008?ma60:NaN},
    {name:'60日高点',val:hh60}
  ].filter(x=>fin(x.val)&&x.val>c*1.005).sort((a,b)=>a.val-b.val);
  const ress=[];
  for(const r of rawRes){
    const last=ress[ress.length-1];
    if(last&&Math.abs(r.val-last.val)/last.val<0.008){
      if(!last.name.includes(r.name))last.name+='/'+r.name;
    }else ress.push({...r});
  }
  const resist=ress[0]||{name:'前高压力',val:Math.max(hh20,c*1.03)};
  const distResist=(resist.val-c)/c*100;

  /* ---- 3. 四大投研核心维度评估 ---- */
  // A. 形态与结构（是否被破坏）
  const aboveAssist=fin(hhjB)?c>=hhjB*0.996:(fin(mid)?c>=mid*0.996:c>=ma10);
  const aboveDK=fin(duoKong)?c>=duoKong*0.996:true;
  const aboveMid=fin(mid)?c>=mid*0.996:true;
  const aboveMA60=fin(ma60)?c>=ma60*0.996:null;
  const volBreakdown=volumeReady&&(!aboveAssist||!aboveMid)&&ret1<-2.0&&fin(ind?.volMA5?.[i])&&k.v>ind.volMA5[i]*1.25;
  const isSqueeze=bollReady&&fin(rank)&&rank<=0.24;

  let structStatus='intact',structBadge='结构完整',structTone='bull';
  let structSummary=`站稳${defend.name} ${f(defend.val)}`;
  if(volBreakdown||(!aboveAssist&&!aboveDK&&!aboveMid&&(aboveMA60===false||cyBear))){
    structStatus='broken';structBadge='结构破坏';structTone='bear';
    structSummary=`失守辅助/中轨${aboveMA60===false?'且在MA60下方':''}，短中期走弱`;
  }else if(!aboveAssist&&!aboveMid){
    structStatus='weakening';structBadge='短线破位';structTone='bear2';
    structSummary=`已跌破${fin(hhjB)?'智能辅助 '+f(hhjB):'中轨 '+f(mid)}，待收复`;
  }else if(isSqueeze){
    structStatus='squeeze';structBadge='缩口蓄势';structTone='flat';
    structSummary=`BOLL带宽压缩至低分位，临近变盘窗口`;
  }else if(!aboveAssist||!aboveDK){
    structStatus='testing';structBadge='回踩测试';structTone='warn';
    structSummary=`回踩${defend.name} ${f(defend.val)}附近（距${distDefend.toFixed(1)}%）`;
  }else{
    const ext=fin(xiongLine)&&fin(niuLine)&&xiongLine>niuLine?' · 牛熊区间扩张':'';
    structSummary=`站稳多空/辅助线${aboveMA60?'与MA60':''}${ext}`;
  }

  // B. 上涨势能（加速 / 延续 / 钝化衰减 / 枯竭转空）
  let momStatus='neutral',momBadge='动能胶着',momTone='flat';
  let momSummary='MACD与波段动能缺少单边加速';
  if(W?.main?.[i]||W?.strongCross?.[i]||(macdAccel&&sailorLvl>=3&&(fourDimCnt==null||fourDimCnt>=3))){
    momStatus='strong';momBadge='势能充沛';momTone='bull';
    momSummary=`MACD零上加速${sailorLvl>=3?' · 水手强势':''}${fourDimCnt!=null?' · '+fourDimCnt+'/4维共振':''}`;
  }else if(topDiverge||(macdDecay&&highVolStall)||(M?.crossDn?.[i]&&pos60>55)){
    momStatus='fading';momBadge='势能衰减';momTone='bear2';
    momSummary=topDiverge?'价高指标低现顶背离，动能明显钝化':(M?.crossDn?.[i]?'MACD高位死叉，推进动能转弱':'MACD红柱连续缩短且现放量滞涨');
  }else if((sg===2&&macdBelowZero)||(macdDir<=-0.45&&!macdAboveZero&&!macdTurnUp&&!W?.trueBottom?.[i])){
    momStatus='bear';momBadge='空头释放';momTone='bear';
    momSummary='DIFF位于零下且绿柱延伸，下行动能仍在释放';
  }else if(sg===2&&macdAboveZero){
    momStatus='adjusting';momBadge='水上回踩';momTone='warn';
    momSummary='DIFF仍在零上，短线绿柱属上升中的回踩蓄势';
  }else if(W?.trueBottom?.[i]||M?.diverge?.[i]||macdTurnUp||M?.waterDn?.[i]||M?.twice?.[i]){
    momStatus='turning';momBadge='止跌拐头';momTone='warn';
    momSummary=M?.diverge?.[i]?'MACD底背离待价格放量确认':(W?.trueBottom?.[i]?'真底反转组合触发，观察右侧延续':'零下动能收敛拐头，抛压边际减弱');
  }else if(sg===0||(macdDir>0.25&&(dragonUp||adxRising||sailorLvl>=3))||(sg===1&&M?.diff?.[i]>0&&M?.dea?.[i]>0&&(sailorLvl>=3||cyBull||fourDimCnt>=3)&&!topDiverge&&!highVolStall)){
    momStatus='alive';momBadge='势能延续';momTone='bull2';
    momSummary=`${sg===0?'MACD零上加速':sg===1?'MACD零上维持多头':'多头动能维持'}${fin(adx)?' · ADX '+adx.toFixed(0):''}`;
  }else if(sg===1){
    momStatus='slowing';momBadge='动能趋缓';momTone='warn';
    momSummary='MACD零上红柱缩短，冲高斜率放缓';
  }

  // C. 主力护盘与资金态度
  let spStatus='neutral',spBadge='资金中性',spTone='flat';
  let spSummary=minute?'分钟周期按量价承接评估':'主力流向暂无显著单边倾向';
  if(!minute&&NB?.hasAny){
    const flowTag=(NB.hasDark?'含暗盘 ':'')+'3日'+fmtWan(nbSum3);
    if((nbSum5<0&&nbRatio5<-2.2&&(ret5>1.5||highVolStall||structStatus==='broken'))||(nbSum3<0&&nbSum5<0&&nbPos5<=1&&!supportHeld)){
      spStatus='exit';spBadge='派发/撤离';spTone='bear';
      spSummary=`${flowTag} · 5日净比${fp(nbRatio5)}${highVolStall?' · 高位滞涨':''}`;
    }else if(nbSum5<0&&nbRatio5<-1.2&&ret5>2){
      spStatus='diverge';spBadge='拉高分歧';spTone='bear2';
      spSummary=`价涨但5日净流出${fmtWan(nbSum5)}，谨防拉高兑现`;
    }else if((nbSum3>0&&nbSum5>0&&(ctrl>=35||cyBull))||(supportHeld&&nbSum3>=0)){
      spStatus='strong';spBadge='主力护盘';spTone='bull';
      spSummary=`${flowTag}${fin(ctrl)?' · 控盘'+ctrl.toFixed(0)+(ctrlDelta>1?'↑':''):''}${supportHeld?' · 回踩有承接':''}`;
    }else if((ctrl>=45&&ctrlDelta>=-2&&cyBull)||(supportHeld&&shrinkPullback)){
      spStatus='defend';spBadge='锁仓维护';spTone='bull2';
      spSummary=`${fin(ctrl)?'控盘度'+ctrl.toFixed(0)+' · ':''}${supportHeld?'测试支撑收回':flowTag}`;
    }else if(nbSum3>0){
      spStatus='inflow';spBadge='尝试承接';spTone='warn';
      spSummary=`${flowTag}${fin(ctrl)?' · 控盘'+ctrl.toFixed(0):''}`;
    }else{
      spSummary=`${flowTag}${fin(ctrl)?' · 控盘'+ctrl.toFixed(0):''} · 承接一般`;
    }
  }else{
    if(volBreakdown||(cyBear&&!supportHeld&&upDn5<0.85)){
      spStatus='exit';spBadge='承接转弱';spTone='bear';
      spSummary=`下跌放量（5日量比 ${upDn5.toFixed(2)}），主动护盘不足`;
    }else if(supportHeld&&(cyBull||upDn5>=1.1)){
      spStatus='defend';spBadge='支撑有承接';spTone='bull';
      spSummary=`回踩${defend.name}收回，短线抛压可控`;
    }else if(cyBull&&upDn5>=1.1){
      spStatus='strong';spBadge='多头占优';spTone='bull2';
      spSummary=`多头状态维持，5日涨跌量比 ${upDn5.toFixed(2)}`;
    }
  }

  // D. 筹码结构与乖离率（结合绝对偏离与120日自身乖离分位）
  const overheated=(fin(zyBias)&&zyBias>=9.0)||(fin(biasPctile)&&biasPctile>=0.90&&fin(zyBias)&&zyBias>=5.8)||(fin(cys13)&&cys13>=11.5)||(fin(up)&&c>up*1.03)||(fin(phase)&&phase>245&&fin(zyBias)&&zyBias>=7.0)||(fin(zyBias)&&zyBias>=6.5&&fin(kdJ)&&kdJ>98);
  const elevated=!overheated&&((fin(zyBias)&&zyBias>=5.5)||(fin(biasPctile)&&biasPctile>=0.78&&fin(zyBias)&&zyBias>=4.0)||(fin(cys13)&&cys13>=7.5)||(fin(kdJ)&&kdJ>92));
  const oversold=(fin(zyBias)&&zyBias<=-7.0)||(fin(cys13)&&cys13<=-9.0)||(fin(phase)&&phase<15)||(fin(kdJ)&&kdJ<5);
  const overheadTrap=(fin(overPct15)&&overPct15>=28)||(fin(chipPeak)&&chipPeak>c*1.025&&fin(profitPct)&&profitPct<45);
  const chipLocked=fin(chipPeak)&&chipPeak<=c*1.005&&fin(profitPct)&&profitPct>=65&&(!fin(chipConc)||chipConc<=0.18);

  let cbStatus='healthy',cbBadge='乖离健康',cbTone='bull2';
  const biasStr=fin(zyBias)?`辅助乖离 ${fp(zyBias)}${fin(biasPctile)?'('+Math.round(biasPctile*100)+'分位)':''}`:(fin(ma20Bias)?`MA20乖离 ${fp(ma20Bias)}`:'');
  const profStr=fin(profitPct)?`获利盘 ${profitPct.toFixed(0)}%`:'';
  let cbSummary=[biasStr,profStr].filter(Boolean).join(' · ')||'筹码与乖离处于常规区间';
  if(overheated){
    cbStatus='overheated';cbBadge='高乖离过热';cbTone='bear2';
    cbSummary=`${biasStr}${fin(cys13)?' · CYS13 '+fp(cys13):''} · 均值回归压力大`;
  }else if(overheadTrap){
    cbStatus='trapped';cbBadge='上方套牢压制';cbTone='bear';
    cbSummary=fin(overPct15)&&overPct15>=28?`上方15%内套牢盘 ${overPct15.toFixed(0)}%（获利${fin(profitPct)?profitPct.toFixed(0)+'%':'低'}）`:`套牢峰压在 ${f(chipPeak)}（获利仅 ${profitPct.toFixed(0)}%）`;
  }else if(elevated){
    cbStatus='elevated';cbBadge='乖离偏高';cbTone='warn';
    cbSummary=`${biasStr}${profStr?' · '+profStr:''} · 追高性价比下降`;
  }else if(oversold){
    cbStatus='oversold';cbBadge='超跌负乖离';cbTone='warn';
    cbSummary=`${biasStr}${fin(cys13)?' · CYS13 '+fp(cys13):''} · 具反抽修复条件`;
  }else if(chipLocked){
    cbStatus='locked';cbBadge='筹码锁定良性';cbTone='bull';
    cbSummary=`主峰支撑 ${f(chipPeak)} · ${profStr}${biasStr?' · '+biasStr:''}`;
  }

  /* ---- 4. 前瞻趋势研判与三分支条件推演（若…则…） ---- */
  let act='震荡观望 · 等待方向选择',stance='震荡观望',tone='wait',headline='',thesis='',regBucket='range';
  const bigVolTxt=volumeReady&&fin(ind?.volMA5?.[i])?`（≥${volWan(1.3*ind.volMA5[i])}手）`:'';
  const toppingSignal=topDiverge||highVolStall||spStatus==='exit'||spStatus==='diverge'||(recentSellSig&&!shrinkPullback)||(!!M?.crossDn?.[i]&&!shrinkPullback);
  let scBull='',scMid='',scBear='';

  if(structStatus==='broken'||(structStatus==='weakening'&&(momStatus==='bear'||spStatus==='exit'))){
    act='结构破坏 · 谨防惯性下探';stance='破位风险';tone='sell';regBucket='down';
    headline=`形态走弱，上方${resist.name} ${f(resist.val)} 构成反压`;
    thesis=`关键防守位已失守且${spStatus==='exit'?'主力资金呈流出态势':'量能与MACD配合转空'}；在未放量站回 ${f(resist.val)} 前，反弹易遇阻回落。`;
    scBull=`放量${bigVolTxt}站回 ${f(resist.val)} 并企稳 → 破位警报解除，转为修复观察`;
    scMid=`反抽至 ${f(resist.val)} 附近缩量受阻 → 仍属弱势反弹，勿追高`;
    scBear=`继续运行在 ${f(defend.val)} 下方或再放量破低 → 下探次级支撑 ${f(nextSupport.val)}`;
  }else if(toppingSignal&&(pos60>55||!aboveAssist)){
    act='高位分歧 · 势能衰减预警';stance='见顶预警';tone='sell2';regBucket='fade';
    headline=`推进动能钝化${spStatus==='exit'||spStatus==='diverge'?'且主力现分歧':''}，警惕高位转弱`;
    thesis=`当前虽未完全破位，但${topDiverge?'已现顶背离':'MACD与量价呈现滞涨分歧'}；重点盯防 ${f(defend.val)}（${defend.name}）。`;
    scBull=`放量${bigVolTxt}突破 ${f(resist.val)} 且 MACD 重新加速 → 衰减解除，延续上攻`;
    scMid=`在 ${f(defend.val)}–${f(resist.val)} 之间高位横盘消化 → 等待量能再表态`;
    scBear=`放量${bigVolTxt}收盘跌破 ${f(defend.val)} → 确认阶段转弱，下看 ${f(nextSupport.val)}`;
  }else if(overheated&&(momStatus==='strong'||momStatus==='alive'||structStatus==='intact')){
    act='强趋势过热 · 警惕乖离回踩';stance='高乖离预警';tone='warn';regBucket='hot';
    headline=`上涨势能仍在但偏离成本过远（${fin(zyBias)?'辅助乖离 '+fp(zyBias):'短线过热'}）`;
    thesis=`主升趋势未坏，但短线获利盘丰厚、随时可能向 ${f(fin(hhjB)?hhjB:defend.val)} 回抽修复；未回踩前追高盈亏比差。`;
    scBull=`强势缩量横盘等待辅助线上移，随后放量突破 ${f(resist.val)} → 空中加油`;
    scMid=`向 ${f(defend.val)}（${defend.name}）回踩且缩量企稳 → 良性消化乖离，再看承接`;
    scBear=`冲高放量滞涨或跌破 ${f(defend.val)} → 短线兑现加速，退守 ${f(nextSupport.val)}`;
  }else if(structStatus==='intact'&&(momStatus==='strong'||momStatus==='alive')&&(spStatus==='strong'||spStatus==='defend'||spStatus==='inflow'||spStatus==='neutral')&&!shrinkRally){
    act='主升延续 · 势能与护盘共振';stance='趋势偏多';tone='buy';regBucket='trend';
    headline=`多头结构完整，${spStatus==='strong'?'主力控盘维护':'动能持续配合'}，上攻路径仍在`;
    thesis=`上涨势能、形态与主力维护形成正向配合，乖离可控。只要守住 ${f(defend.val)}，仍有向上试探 ${f(resist.val)} 的动力。`;
    scBull=`守住 ${f(defend.val)} 且量能配合 → 上行延续，向上测试 ${f(resist.val)}（+${distResist.toFixed(1)}%）`;
    scMid=`回踩 ${f(defend.val)} 附近缩量震荡 → 属趋势内正常换手，结构未坏`;
    scBear=`放量${bigVolTxt}收盘跌破 ${f(defend.val)} → 节奏转弱，下档看 ${f(nextSupport.val)}`;
  }else if((structStatus==='testing'||shrinkPullback||((ret3<-0.3||momStatus==='adjusting')&&aboveMA60!==false&&structStatus!=='broken'))&&momStatus!=='bear'&&spStatus!=='exit'){
    act='良性回踩 · 关注支撑承接';stance='回踩观察';tone='buy2';regBucket='dip';
    headline=`上升结构中的缩量整固，测试 ${defend.name} ${f(defend.val)} 有效性`;
    thesis=`回撤抛压相对收敛且${spStatus==='strong'||spStatus==='defend'?'主力控盘未松动':'未见恐慌放量破位'}。关键看防守位能否止跌。`;
    scBull=`在 ${f(defend.val)} 附近缩量止跌后放量反包 → 回踩确认完成，上看 ${f(resist.val)}`;
    scMid=`沿 ${f(defend.val)}–${f(resist.val)} 缩量整理 → 蓄势等待方向选择`;
    scBear=`放量${bigVolTxt}跌破 ${f(defend.val)} → 回踩演变为破位，下看 ${f(nextSupport.val)}`;
  }else if(structStatus==='squeeze'&&momStatus!=='bear'){
    act='缩口蓄势 · 变盘窗口临近';stance='等待突破';tone='wait';regBucket='squeeze';
    headline=`波动率压缩至阶段低位，筹码趋于集中，即将选择方向`;
    thesis=`多空在 ${f(defend.val)}–${f(resist.val)} 窄幅区间收敛，即将迎来方向性突破。`;
    scBull=`放量${bigVolTxt}站稳 ${f(resist.val)} 上方 → 向上变盘开启波段`;
    scMid=`继续在 ${f(defend.val)}–${f(resist.val)} 窄幅拉锯 → 保持观察不提前押注`;
    scBear=`放量${bigVolTxt}跌破 ${f(defend.val)} → 向下变盘，防守退至 ${f(nextSupport.val)}`;
  }else if((pos60<40||oversold)&&(momStatus==='turning'||spStatus==='inflow'||spStatus==='strong'||oversold)){
    act='低位筑底 · 观察右侧放量确认';stance='左侧筑底';tone='wait';regBucket='repair';
    headline=`跌势边际放缓${M?.diverge?.[i]||W?.trueBottom?.[i]?'并现底部反转信号':''}，但上方仍存反压`;
    thesis=`短线具超跌修复与资金试探迹象，但上方 ${f(resist.val)}（${resist.name}）仍有压制，需右侧放量确认。`;
    scBull=`放量${bigVolTxt}突破并站稳 ${f(resist.val)} → 右侧修复确认`;
    scMid=`守住 ${f(defend.val)} 反复震荡抬高重心 → 磨底蓄势阶段`;
    scBear=`再次放量跌破 ${f(defend.val)} → 修复失败，谨防惯性下探 ${f(nextSupport.val)}`;
  }else{
    act='弱势震荡 · 缺乏主线驱动';stance='震荡观望';tone='wait';regBucket='range';
    headline=shrinkRally?'虽有反弹但量能萎缩，价量背离下持续性存疑':'多空信号交织，尚未形成趋势性合力';
    thesis=`当前缺少持续动能与资金主线，大概率在 ${f(defend.val)}–${f(resist.val)} 区间拉锯。`;
    scBull=`放量${bigVolTxt}突破 ${f(resist.val)} → 震荡转强，打开上行空间`;
    scMid=`在 ${f(defend.val)}–${f(resist.val)} 之间箱体震荡 → 多看少动`;
    scBear=`放量${bigVolTxt}跌破 ${f(defend.val)} → 区间向下破位，退守 ${f(nextSupport.val)}`;
  }
  const scenarios=[
    {k:'偏多',tone:'bull',text:scBull},
    {k:'中性',tone:'neutral',text:scMid},
    {k:'偏空',tone:'bear',text:scBear}
  ];

  /* ---- 5. 针对性前瞻风险提示（带具体阈值与后果推演） ---- */
  const risks=[];
  if(overheated){
    risks.push(`高乖离风险：当前${fin(zyBias)?'偏离智能辅助 '+fp(zyBias):'偏离MA20 '+fp(ma20Bias)}${fin(biasPctile)?'（近120日 '+Math.round(biasPctile*100)+' 分位）':''}${fin(cys13)?'，CYS13 '+fp(cys13):''}，短线获利回吐压力大，追高易快速回抽均值 ${f(fin(hhjB)?hhjB:mid)}。`);
  }else if(elevated){
    risks.push(`乖离偏高：已高于短期成本线 ${fp(fin(zyBias)?zyBias:ma20Bias)}，追高盈亏比下降，警惕冲高后向 ${f(defend.val)} 技术回踩。`);
  }
  if(structStatus==='broken'){
    risks.push(`破位延续风险：形态已受破坏，若继续运行在 ${f(resist.val)} 下方，存在惯性下探次级支撑 ${f(nextSupport.val)} 的风险。`);
  }else if(distDefend<=2.8){
    risks.push(`支撑临界预警：距核心防守位 ${f(defend.val)}（${defend.name}）仅 ${distDefend.toFixed(1)}%，一旦放量${bigVolTxt}跌破，多头形态将被破坏并下看 ${f(nextSupport.val)}。`);
  }else{
    risks.push(`结构防守底线：若后续放量${bigVolTxt}跌破 ${f(defend.val)}（${defend.name}），当前波段结构将转弱，下档支撑退至 ${f(nextSupport.val)}。`);
  }
  if(topDiverge){
    risks.push('顶背离预警：价格创近期新高但 MACD DIFF 未同步新高且柱体转弱，谨防上涨势能枯竭后的波段回调。');
  }else if(shrinkRally){
    risks.push('量价背离预警：近5日股价反弹但成交量萎缩，缺少增量资金承接，冲高至压力位附近易遇阻回落。');
  }else if(highVolStall||longUpperCount>=2){
    risks.push('高位滞涨警示：近期出现放量长上影或滞涨阴线，表明上方抛压较重，需观察主力是否借机派发。');
  }
  if(!minute&&NB?.hasAny&&nbSum5<0&&nbRatio5<-1.5){
    risks.push(`资金流出警示：近5日主力${NB.hasDark?'（含暗盘）':''}累计净流出 ${fmtWan(nbSum5)}（占成交额 ${fp(nbRatio5)}），主力护盘意愿偏弱。`);
  }
  if(overheadTrap){
    risks.push(fin(overPct15)&&overPct15>=28
      ?`上方套牢密集：现价上方 15% 区间内堆积 ${overPct15.toFixed(0)}% 套牢筹码，反弹至此区域易引发解套抛压。`
      :`套牢盘压制：上方 ${f(chipPeak)} 附近堆积密集筹码峰（当前获利盘仅 ${profitPct.toFixed(0)}%），反弹至此易遭遇解套抛压。`);
  }
  if(isLastBarProvisional(i)){
    risks.push(minute?'当前分钟K线尚未走完，收盘前形态与指标仍可能变动。':'盘中实时研判，关键防守位的有效跌破/突破需以 15:00 收盘确认。');
  }

  /* ---- 6. 本股历史同类状态统计（严格无未来函数：仅用 j<=i-H 的历史表现验证） ---- */
  let histStats=null;
  if(K.length>=66&&i>=65){
    const histKey=[st.code,st.period,K.length,K[K.length-1].c,K[K.length-1].d].join('|');
    if(!st._regHist||st._regHist.key!==histKey){
      const arr=new Array(K.length).fill('na');
      for(let j=65;j<K.length;j++){
        const cj=K[j].c,m20j=B?.mid?.[j],m60j=ind?.ma60?.[j],hj=ZY?.hhjB?.[j];
        if(!fin(m20j)||!fin(m60j)||!fin(ind?.ma60?.[j-5]))continue;
        const s60=m60j/ind.ma60[j-5]-1,s20=fin(B?.mid?.[j-5])?m20j/B.mid[j-5]-1:0;
        const bj=fin(ZY?.bias?.[j])?ZY.bias[j]:(cj/m20j-1)*100;
        const dj=M?.diff?.[j],upj=B?.up?.[j];
        if(cj<m60j&&m20j<m60j&&s20<0)arr[j]='down';
        else if((fin(hj)&&cj<hj*0.996&&cj<m20j*0.996)||(m20j>=m60j&&cj<m20j))arr[j]='fade';
        else if(bj>=9.0||(fin(upj)&&cj>upj*1.03))arr[j]='hot';
        else if(cj>=m60j&&m20j>=m60j&&s60>=-0.003){
          arr[j]=(cj<(ind.ma10[j]||cj)&&(!fin(hj)||cj>=hj*0.99))?'dip':'trend';
        }else if(cj>m20j&&fin(dj)&&dj>=(M?.diff?.[j-3]??dj))arr[j]='repair';
        else arr[j]='range';
      }
      st._regHist={key:histKey,arr};
    }
    const targetTag=regBucket==='squeeze'?'range':regBucket;
    const flags=st._regHist.arr;
    const calcH=H=>{
      const rets=[],maes=[];let episodes=0,prev=false;
      for(let j=65;j<=i-H;j++){
        const on=flags[j]===targetTag;
        if(on){
          if(!prev)episodes++;
          rets.push(K[j+H].c/K[j].c-1);
          let mn=Infinity;for(let t=j+1;t<=j+H;t++)mn=Math.min(mn,K[t].l);
          maes.push(mn/K[j].c-1);
        }
        prev=on;
      }
      const n=rets.length;
      const med=a=>{if(!a.length)return NaN;const b=a.slice().sort((x,y)=>x-y),m=b.length>>1;return b.length%2?b[m]:(b[m-1]+b[m])/2;};
      return {n,episodes,win:n?rets.filter(x=>x>0).length/n:NaN,med:med(rets),mae:med(maes),enough:n>=15&&episodes>=4};
    };
    histStats={5:calcH(5),10:calcH(10)};
  }

  const pillars=[
    {key:'momentum',title:'上涨势能',badge:momBadge,tone:momTone,summary:momSummary},
    {key:'sponsor',title:minute?'量价承接':'主力护盘',badge:spBadge,tone:spTone,summary:spSummary},
    {key:'structure',title:'形态结构',badge:structBadge,tone:structTone,summary:structSummary},
    {key:'chipBias',title:minute?'短线乖离':'筹码乖离',badge:cbBadge,tone:cbTone,summary:cbSummary}
  ];

  // 保留隐藏详情卡所需的向后兼容字段，同时输出全新投研结构字段
  const panels=[
    {key:'trend',name:'形态结构',state:structBadge,note:structSummary,direction:trendDir,weight:25,available:trendReady},
    {key:'wave',name:'波段信号灯',state:momBadge,note:momSummary,direction:waveDir,weight:20,available:fin(sc)},
    {key:'macd',name:'MACD动能',state:M?['零上加速','零上衰竭','零下杀跌','零下拐头'][sg]||'运行中':'预热',note:momSummary,direction:macdDir,weight:25,available:macdReady},
    {key:'vol',name:'量价承接',state:spBadge,note:spSummary,direction:volDir,weight:10,available:volumeReady},
    {key:'boll',name:'筹码乖离',state:cbBadge,note:cbSummary,direction:bollDir,weight:20,available:bollReady}
  ];
  const neutral=core.availableCount-core.bulls-core.bears;
  const dominant=Math.max(core.bulls,core.bears),agreement=core.availableCount?dominant/core.availableCount:0;
  let lastEv=null,lastAt=-1;
  for(let j=i;j>=Math.max(0,i-30);j--){if(B.sig[j]&&Math.abs(B.sig[j].w)>=20){lastEv=B.sig[j];lastAt=i-j;break;}}
  const plan={
    action:act,pos:stance,
    entry:`${defend.name} ${f(defend.val)}`,
    stop:`${nextSupport.name} ${f(nextSupport.val)}`,
    target:`${resist.name} ${f(resist.val)}`,
    note:thesis
  };

  return {
    act,tone,stance,headline,thesis,scenarios,histStats,pillars,
    levels:{resist,defend,nextSupport,distResist,distDefend,distNextSup,zyBias,cys13,profitPct,biasPctile,overPct15},
    risks:risks.slice(0,4),
    score:core.score,plan,panels,
    bulls:core.bulls,bears:core.bears,neutral,availableCount:core.availableCount,
    coverageText:`${core.availableCount}/5 因子可用`,
    agreement,agreementLabel:stance,voteText:`${core.bulls}多 · ${core.bears}空 · ${neutral}中`,
    last:lastEv?{name:lastEv.name,days:lastAt,side:lastEv.side}:null,
    mid,up,dn,support:defend.val,stop:nextSupport.val,target:resist.val
  };
}
