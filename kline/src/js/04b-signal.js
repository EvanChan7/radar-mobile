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

/* ===== 综合判断：五图联动 → 结论 / 策略 / 风险 =====
   评分口径：以 50 为中性基线，五张图各自贡献增量后夹到 0~100。
   为什么要拆成面板：用户最先要看的是「做什么、什么价位做什么」，其次才是「为什么」。
   所以每个副图只给一行「状态词 + 一句话依据」，结论和策略单独占最上面两块。 */
function decide(i){
  const K=st.k,B=st.boll,ind=st.ind,W=st.wave,M=st.macd;
  if(!K[i])return null;
  const k=K[i],fin=Number.isFinite;
  const core=calcFiveCore(K,B,ind,W,M,i,st.indVolumeAvailable);
  const {mid,up,dn,sl,pb,slopeUp,slopeDn,expanding,rank,bollReady,trendReady,trendDir,waveDir,macdReady,macdDir,sg,volumeReady,volDir,vr,bollDir,ma5,ma10,ma60,sc,phase,score,act,tone,stance,bulls,bears,availableCount}=core;
  const f=v=>Number.isFinite(v)?v.toFixed(2):'—';
  const WEIGHT={trend:25,wave:20,macd:25,vol:10,boll:20};
  const panels=[];
  const push=(key,name,state,note,direction,available=true)=>{
    const weight=WEIGHT[key];
    panels.push({key,name,state,note,direction:clamp(direction,-1,1),weight,available:!!available});
  };

  let tState='预热中',tNote='MA60 / 短均线数据不足';
  if(trendReady){
    if(trendDir===1){tState='多头结构';tNote=`收盘站上 MA60 ${f(ma60)}，MA5≥MA10，MA60未明显下弯`;}
    else if(trendDir>0){tState='站上MA60';tNote=`价格在 MA60 ${f(ma60)} 上方，但短均线或中期斜率未完全确认`;}
    else if(trendDir===-1){tState='空头结构';tNote=`价格低于 MA60 ${f(ma60)}，MA5<MA10，MA60走弱`;}
    else{tState='MA60下方';tNote=`价格仍低于 MA60 ${f(ma60)}，反弹尚未修复中期结构`;}
  }
  push('trend','主图',tState,tNote,trendDir,trendReady);

  let wState='预热中',wNote='波段评分尚未形成';
  if(fin(sc)){
    if(W.main[i]){wState='主升共振';wNote='趋势多头、平台突破、MACD 零上动能加速、放量阳线同时满足';}
    else if(W.res1[i]){wState='平台突破共振';wNote='收盘突破前20日高点，KDJ多头且正向买入评分达到62';}
    else if(W.scoreIsSell[i]){
      if(fin(phase)&&phase>230){wState='过热卖压';wNote=`阶段底部 ${phase.toFixed(1)} > 230，模型切换为负向卖出压力分；避免把高评分误读成追涨许可`;}
      else if(sc<=-70){wState='卖出压力较高';wNote=`负向评分 ${sc.toFixed(0)}，KDJ死叉状态下高位与下行空间共同抬高风险`;}
      else if(sc<=-40){wState='风险偏高';wNote=`负向评分 ${sc.toFixed(0)}，已切换到卖出压力路径，需观察是否收复短中期结构`;}
      else{wState='风险抬升';wNote=`负向评分 ${sc.toFixed(0)}，KDJ处于死叉状态，买入条件分暂不作为主读数`;}
    }else{
      if(sc>=90){wState='强势多头条件';wNote=`正向评分 +${sc.toFixed(0)}，条件集中；仍需核对乖离、量价和五图一致性`;}
      else if(sc>=62){wState='偏强待确认';wNote=`正向评分 +${sc.toFixed(0)} 达到平台共振门槛，但缺少完整事件确认`;}
      else if(sc>=50){wState='多头条件一般';wNote=`正向评分 +${sc.toFixed(0)}，还没有达到 62 分共振资格线`;}
      else if(W.trueBottom[i]){wState='真底反转';wNote='近6日出现超跌背景、KDJ近2日金叉、零下MACD拐头，并有放量阳线确认';}
      else{wState='上行条件不足';wNote=`正向评分 +${sc.toFixed(0)}，低位与上行空间等条件尚不充分`;}
    }
  }
  push('wave','波段信号灯',wState,wNote,waveDir,fin(sc));

  let mState='预热中',mNote='MACD 指标尚未形成';
  if(macdReady){
    if(W?.strongCross?.[i]){mState='强势金叉 ★';mNote='水上金叉 + 主图多头 + 波段评分≥62 + KDJ多头 + 零上柱体加速';}
    else if(M.twice[i]){mState='水下二次金叉';mNote='DEA在零轴下方，出现本轮第二次DIFF上穿DEA；反弹信号，级别低于水上强势金叉';}
    else if(M.waterUp[i]){mState='水上金叉';mNote='DIFF在零轴上方上穿DEA，趋势内的动能转强；尚未满足全部强势确认条件';}
    else if(M.waterDn[i]){mState='水下金叉';mNote='DIFF在零轴下方上穿DEA，偏向超跌反弹观察，不等同趋势反转';}
    else if(M.diverge[i]){mState='底背离';mNote='价格波段低点下移、DIFF波段低点抬高；需等待价格确认';}
    else{
      const base=[['零上加速','零上红柱加速，动能仍在增强'],['零上衰竭','红柱仍在零轴上方，但开始缩短'],['零下杀跌','零下青柱加长，下行动能仍在释放'],['零下拐头','零下柱体收敛，跌势有所放缓但尚未翻正']][sg];
      mState=base[0];mNote=base[1];
      if(M.crossDn[i]){mState='死叉';mNote='DIFF下穿DEA，短期动能转弱';}
    }
  }
  push('macd','MACD',mState,mNote,macdDir,macdReady);

  let vState=volumeReady?'平量':'数据缺失',vNote=volumeReady?`量比 ${vr.toFixed(2)}×，未出现显著放量方向`:'没有足够完整的成交量样本，本因子不计入总分';
  if(volumeReady){
    if(ind.volExpand[i]&&k.c>k.o){vState='放量上攻';vNote=`量比 ${vr.toFixed(2)}×，成交量超过5日均量1.3倍且收阳`;}
    else if(ind.volExpand[i]&&k.c<k.o){vState='放量下跌';vNote=`量比 ${vr.toFixed(2)}×，放量收阴，供给压力增强`;}
    else if(ind.volShrink[i]&&k.c>=k.o){vState='缩量整理';vNote=`量比 ${vr.toFixed(2)}×，缩量收阳/平盘，方向确认较弱`;}
    else if(ind.volShrink[i]){vState='缩量回落';vNote=`量比 ${vr.toFixed(2)}×，缩量下跌，暂不视为主动承接`;}
  }
  push('vol','量能',vState,vNote,volDir,volumeReady);

  let bState='预热中',bNote='BOLL 数据不足';
  if(bollReady){
    const zone=pb>.9?'上轨附近':pb<.1?'下轨附近':(k.c>=mid?'中轨上方':'中轨下方');
    bState=zone;
    bNote=rank<=.2?'带宽处于近120日低位，处于缩口状态':expanding&&slopeUp?'通道向上扩张，中轨抬升':expanding&&slopeDn?'通道向下扩张，中轨走弱':slopeUp?'中轨缓慢上行':slopeDn?'中轨向下倾斜':'中轨走平';
  }
  push('boll','BOLL',bState,bNote,bollDir,bollReady);

  const neutral=availableCount-bulls-bears;
  const dominant=Math.max(bulls,bears),agreement=availableCount?dominant/availableCount:0;
  const dominantSide=bulls>=bears?'多头':'空头';
  const agreementLabel=availableCount<4?'样本不足':agreement>=.8?'同向性高':agreement>=.6?'同向性中':'多空分歧';
  const voteText=`${bulls}多 · ${bears}空 · ${neutral}中`;
  const coverageText=`${availableCount}/5 因子可用`;

  const headline=availableCount<4?'可用因子不足 · 暂不输出方向结论'
    :W?.main[i]?'主升共振 · 五图多头确认'
    :W?.trueBottom[i]&&!W?.scoreIsSell[i]?'真底反转 · 左侧转折观察'
    :W?.trueBottom[i]&&W?.scoreIsSell[i]?'底部组合条件触发 · 但当前风险评分优先'
    :W?.res1[i]?'平台突破 · 波段条件共振'
    :agreement>=.8?`${dominantSide}因素 ${dominant}/${availableCount} · ${agreementLabel}`
    :agreement>=.6?`${dominantSide}因素占优 · 仍有反向信号`
    :'五图方向分歧 · 暂不强行给方向';

  // 参考价位只作结构锚点，不是自动下单价；沿用均线/轨道计算，明确提示需要人工核验。
  let hh20=0;for(let j=Math.max(0,i-19);j<=i;j++)hh20=Math.max(hh20,K[j].h);
  const support=fin(ma5)&&k.c>ma5?ma5:(fin(mid)&&k.c>=mid?mid:(fin(dn)?Math.max(dn*.995,k.l):k.l));
  const stop=fin(support)?Math.min(support*.97,k.l*.985):NaN;
  const target=Math.max(fin(up)?up:0,hh20);
  const plan={
    买入:{action:'偏多策略 · 等待确认',pos:'不建议仅凭单日评分追价',entry:f(support)+' 附近企稳',stop:f(stop),target:f(target),note:`只有价格守住 ${f(support)}、MACD 动能延续且量价不背离时，偏多结构才更完整。`},
    持有:{action:'持有观察',pos:'不因单一评分信号追加仓位',entry:'回踩 '+f(support),stop:f(stop),target:f(target),note:`观察 MA60 与 MACD 是否继续支持多头；若收盘失守 ${f(stop)}，当前结构需要重新评估。`},
    观望:{action:'等待更多确认',pos:'当前多空证据不足',entry:'站稳 '+f(mid)+' / MA60',stop:'—',target:f(target),note:`等待价格重新站稳中轨 ${f(mid)}，并观察 MACD、量能是否同步转强。`},
    减仓:{action:'风险优先',pos:'减少对弱势结构的暴露',entry:'反弹至 '+f(mid),stop:f(stop),target:'—',note:`若反弹无法收复中轨 ${f(mid)}，弱势结构仍未扭转；不要用下跌中的补仓替代风控。`},
    卖出:{action:'空头结构占优',pos:'按预设风控规则处理',entry:'—',stop:'—',target:'—',note:'主图与多张副图共同转弱；这里是技术结构提示，不替代个人仓位与风险规则。'},
    别抄底:{action:'回避下跌通道',pos:'等待通道收敛或重新站回中轨',entry:'—',stop:'—',target:'—',note:'BOLL 向下扩张且价格处于下轨附近/下方，超跌本身不足以构成反转。'}
  }[act];

  const risks=[];
  if(fin(phase)&&phase>230)risks.push('阶段底部 >230，处于模型过热警戒区，不宜只看高评分追涨');
  if(k.c>up*1.03)risks.push(`股价高出 BOLL 上轨 ${((k.c/up-1)*100).toFixed(1)}%，短线乖离偏大`);
  if(ind?.volExpand[i]&&k.c<k.o)risks.push('放量收阴，量价出现负向配合');
  if(M?.crossDn[i])risks.push('MACD 出现死叉，短期动能转弱');
  else if(sg===1)risks.push('MACD 零上红柱缩短，趋势仍偏多但推进动能衰减');
  if(W?.res1[i]&&!ind?.volExpand[i])risks.push('平台突破未放量，突破有效性仍需确认');
  if(W?.scoreIsSell[i])risks.push('波段评分已切换为负向卖出压力分：先按风险路径解读，不要把绝对值当成买入评分');
  if(!(fin(ma60)&&k.c>ma60))risks.push('收盘仍在 MA60 下方，中期趋势尚未修复');
  if(agreement<.6&&availableCount>=4)risks.push(`五图方向分歧（${voteText}），综合分不能替代逐项核对`);
  if(availableCount<5)risks.push(`仅 ${coverageText}，总分已按可用因子归一化，结论可靠性下降`);
  let lastEv=null,lastAt=-1;
  for(let j=i;j>=Math.max(0,i-30);j--){if(B.sig[j]&&Math.abs(B.sig[j].w)>=20){lastEv=B.sig[j];lastAt=i-j;break;}}
  return {act,tone,score,stance,headline,plan,panels,risks:risks.slice(0,4),
          bulls,bears,neutral,availableCount,coverageText,agreement,agreementLabel,voteText,
          last:lastEv?{name:lastEv.name,days:lastAt,side:lastEv.side}:null,
          mid,up,dn,support,stop,target};
}
