/* ============================================================
 * chip_lab · metrics
 * 文件：src/js/04-metrics.js
 * 职责：区间诊断与结论生成
 * 依赖：01-core + 03-indicators（capitalStats）。metrics() 及结论 / 证据 / 阶段描述文本
 * 导出（全局）：metrics, fmtVolRatio, priceState, verdictText, keyReasons, stageDescription, evidenceFor
 * 说明：classic script 共享全局作用域，跨文件符号在「调用时」求值；
 *       编号即加载顺序，新增模块请同步修改 index.html 的 script 列表。
 * ============================================================ */
'use strict';
function metrics(a,b){
  const K=st.k,n=b-a+1;
  // 索引越界直接判为「无有效区间」，不要让 undefined.c 抛出去中断整条加载流程
  if(n<5||a<0||!K[a]||!K[b])return null;   // 最短窗口 5 个交易日（对应「5日」诊断区间）
  const first=K[Math.max(0,a-1)].c,last=K[b].c,ret=last/first-1;
  const seg=K.slice(a,b+1),high=Math.max(...seg.map(k=>k.h)),low=Math.min(...seg.map(k=>k.l)),amplitude=high/Math.max(low,.0001)-1;
  let peak=0,maxDD=0;for(const k of seg){peak=Math.max(peak,k.h);maxDD=Math.max(maxDD,1-k.l/Math.max(peak,.0001));}
  const prior=K.slice(Math.max(0,a-20),a),priorVol=avg(prior.map(k=>k.v).filter(v=>v>0));
  const vols=seg.map(k=>k.v).filter(v=>v>0),meanVol=avg(vols),volRatio=priorVol>0?meanVol/priorVol:1;
  let upVol=0,downVol=0,totalVol=0,flowClv=0,obvDelta=0,upperWick=0,lowerWick=0,closeLoc=0,flatHighVol=0,flatHighVolCount=0,highVolDown=0;
  let upDays=0,downDays=0,downQuiet=0,turnover=[];
  const baseline=priorVol||meanVol||1;
  const half=Math.floor(seg.length/2);let earlyDn=0,earlyAll=0,lateDn=0,lateAll=0;
  for(let j=0;j<seg.length;j++){
    const k=seg[j],prev=K[a+j-1]?.c??k.o,range=Math.max(k.h-k.l,k.c*.001),loc=clamp((k.c-k.l)/range,0,1),uw=clamp((k.h-Math.max(k.o,k.c))/range),lw=clamp((Math.min(k.o,k.c)-k.l)/range);
    const isUp=k.c>=prev,isDown=k.c<prev,v=k.v;
    totalVol+=v;closeLoc+=loc;upperWick+=uw;lowerWick+=lw;
    if(isUp){upVol+=v;upDays++;}else{downVol+=v;downDays++;if(v>0&&v<baseline*.85)downQuiet++;}
    const clv=(2*k.c-k.h-k.l)/range;
    flowClv+=clv*v;
    obvDelta+=(isUp?1:isDown?-1:0)*v;
    if(v>baseline*1.5&&k.c<=prev*1.005){flatHighVol+=v;flatHighVolCount++;}
    if(isDown&&v>baseline*1.5)highVolDown+=v;
    if(j<half){earlyAll+=v;if(isDown)earlyDn+=v;}else{lateAll+=v;if(isDown)lateDn+=v;}
    if(k.hsl!=null)turnover.push(k.hsl);
  }
  const flow=totalVol?flowClv/totalVol:0,obvBalance=totalVol?obvDelta/totalVol:0;
  const upDown=totalVol>0?upVol/Math.max(downVol,1):1,downUp=totalVol>0?downVol/Math.max(upVol,1):1;
  const earlyDownShare=earlyDn/Math.max(earlyAll,1),lateDownShare=lateDn/Math.max(lateAll,1);
  const easing=earlyDownShare-lateDownShare;
  const prevHighs=K.slice(Math.max(0,b-20),b).map(k=>k.h),prevHigh=prevHighs.length?Math.max(...prevHighs):high;
  const ma20=st.m20[b],ma60=st.m60[b],ma20p=st.m20[Math.max(0,b-10)],ma60p=st.m60[Math.max(0,b-10)];
  const ma20Slope=Number.isFinite(ma20p)&&ma20p>0&&Number.isFinite(ma20)?ma20/ma20p-1:0;
  const ma60Slope=Number.isFinite(ma60p)&&ma60p>0&&Number.isFinite(ma60)?ma60/ma60p-1:0;
  const maReady=Number.isFinite(ma20)&&Number.isFinite(ma60);
  const preRet=prior.length>=5?prior[prior.length-1].c/prior[0].c-1:0;
  const regRet=regressionReturn(seg.map(k=>k.c));
  const look=K.slice(Math.max(0,b-119),b+1),rangeHi=Math.max(...look.map(k=>k.h)),rangeLo=Math.min(...look.map(k=>k.l));
  const position=clamp((last-rangeLo)/(rangeHi-rangeLo||1));
  const recovery=clamp((last-low)/(high-low||1));
  const split=Math.max(1,Math.floor(seg.length/2));
  const earlyFloor=Math.min(...seg.slice(0,split).map(k=>k.l));
  const lateFloor=Math.min(...seg.slice(split).map(k=>k.l));
  const floorChange=lateFloor/Math.max(earlyFloor,.0001)-1;
  const chipA=chipStats(Math.max(0,a-1),first),chipB=chipStats(b,last);
  const chipChange=chipA&&chipB?chipB.concentration-chipA.concentration:null;
  const chipPeakMove=chipA&&chipB?chipB.peak/chipA.peak-1:null;
  const capital=capitalStats(a,b);
  const downTrendVotes=[maReady&&last<ma20,maReady&&ma20<ma60,ma20Slope<-.012,ma60Slope<-.012,ret<-.07,regRet<-.06].filter(Boolean).length;
  const upTrendVotes=[maReady&&last>ma20,maReady&&ma20>ma60,ma20Slope>.008,ma60Slope>.004,ret>.05,regRet>.04].filter(Boolean).length;
  const downTrend=downTrendVotes>=4&&(ret<-.04||ma20<ma60);
  const upTrend=upTrendVotes>=4&&maReady;
  const baseScore=100*(1-(.55*ramp(amplitude,.10,.34)+.45*ramp(Math.abs(ret),.04,.18)));
  const positionLow=100*(1-position);
  const floorScore=100*ramp(floorChange,-.04,.035);
  const dryVolume=totalVol>0?100*(1-ramp(volRatio,.75,1.65)):50;
  const sellEasing=100*ramp(easing,-.02,.22);
  const flowScore=clamp(50+flow*90+obvBalance*35,0,100);
  const defend=clamp(closeLoc/seg.length*68 + 32*ramp(lowerWick/seg.length,.18,.42),0,100);
  const downVolQuiet=totalVol>0?100*(1-ramp(downUp,.75,1.45)):50;
  const priorRise=100*ramp(preRet,.06,.24);
  const pullbackFit=clamp(100*(1-Math.abs(maxDD-.105)/.12),0,100);
  const hasPullback=maxDD>=.035 && maxDD>=Math.max(.025,Math.abs(ret)*.45);
  const trendHold=maReady?clamp((last>=ma60?40:0)+(ma20>=ma60?35:0)+(ma20Slope>=0?15:0)+(ma60Slope>=0?10:0),0,100):50;
  const recoveryScore=clamp((last>=ma20?35:0)+recovery*65,0,100);
  const momentum=100*ramp(ret,.025,.20);
  const trendStrength=maReady?clamp((last>ma20?25:0)+(last>ma60?25:0)+(ma20>ma60?20:0)+ramp(ma20Slope,-.005,.025)*15+ramp(ma60Slope,-.008,.02)*15,0,100):50;
  const breakout=last>prevHigh*1.003?100:100*ramp(last/Math.max(prevHigh,.001),.94,1.003);
  const volumeConfirm=totalVol>0?100*ramp(volRatio,.85,1.75):50;
  const strongClose=100*ramp(recovery,.48,.9);
  const highPosition=100*ramp(position,.52,.88);
  const upperWickScore=100*ramp(upperWick/seg.length,.16,.42);
  const sellPressure=100*ramp(downUp,.85,1.55);
  const breakdown=maReady?clamp((last<ma20?35:0)+(ma20<ma60?35:0)+ramp(-ma20Slope,0,.025)*15+ramp(-ma60Slope,0,.025)*15,0,100):50;
  const negativeFlow=totalVol>0?100*(1-ramp(flowClv/totalVol,-.12,.18)):50;
  const stall=100*clamp((flatHighVol/Math.max(totalVol,1))*2.8,0,1)*(1-ramp(Math.abs(ret),.04,.14));
  const concentrationSupport=chipChange==null?null:100*ramp(-chipChange,-.025,.04);
  const chipDispersion=chipChange==null?null:100*ramp(chipChange,.005,.055);
  const bearishTrendScore=weighted([[breakdown,28],[100*ramp(-ma60Slope,-.002,.035),22],[100*ramp(-ret,.02,.22),20],[sellPressure,12],[negativeFlow,10],[upperWickScore,8]]);
  let absorb=weighted([[positionLow,8],[baseScore,13],[sellEasing,12],[flowScore,8],[defend,10],[dryVolume,7],[floorScore,10],[concentrationSupport,5],[capital?.accumulationScore??null,27]]);
  const accumulationFlowConfirmed=totalVol>0&&(flow>.06||obvBalance>.08);
  if(!accumulationFlowConfirmed)absorb=Math.min(absorb,48);
  let wash=weighted([[priorRise,16],[pullbackFit,14],[trendHold,22],[downVolQuiet,16],[defend,12],[recoveryScore,20]]);
  let rise=weighted([[momentum,18],[trendStrength,22],[breakout,18],[volumeConfirm,12],[flowScore,7],[strongClose,10],[capital?.pushScore??null,13]]);
  let dist=weighted([[highPosition,15],[stall,16],[upperWickScore,14],[sellPressure,15],[breakdown,14],[negativeFlow,12],[chipDispersion,5],[capital?.distributionScore??null,9]]);
  if(downTrend){absorb=Math.min(absorb,34);wash=Math.min(wash,30);rise=Math.min(rise,40);}
  if(!upTrend){wash=Math.min(wash,Math.min(50,Math.max(35,trendHold*.55)));}
  if(!hasPullback || priorRise<28){wash=Math.min(wash,44);}
  if(position<.45)dist=Math.min(dist,Math.max(35,highPosition*.55));
  // 洗盘必须由“先涨后回撤+趋势保持”定义，不用整段资金净额覆盖这个前提。
  let bear=Math.max(weighted([[bearishTrendScore,84],[capital?.bearScore??null,16]]),downTrend?58:0);
  const scores={absorb,wash,rise,dist,bear};
  const candidates=STAGE.filter(s=>s.id!=='neutral').map(s=>({...s,score:Math.round(scores[s.id])})).sort((x,y)=>y.score-x.score);
  const firstStage=candidates[0],secondStage=candidates[1];
  let chosen=firstStage.score>=54?firstStage.id:'neutral';
  if(downTrend&&bear>=50)chosen='bear';
  const win=candidates.find(x=>x.id===chosen);
  const margin=win?win.score-(candidates.find(x=>x.id!==chosen)?.score||0):0;
  const confidence=chosen==='neutral'?'不足':(win.score>=68&&margin>=13?'较强':win.score>=57&&margin>=8?'中等':'偏弱');
  const volumeAvailable=totalVol>0;
  return {a,b,n,ret,amplitude,maxDD,volRatio,meanVol,upDown,downUp,flow,obvBalance,position,preRet,regRet,ma20,ma60,ma20Slope,ma60Slope,maReady,downTrend,upTrend,downTrendVotes,upTrendVotes,high,low,rangeHi,rangeLo,recovery,closeLoc:closeLoc/seg.length,upperWick:upperWick/seg.length,lowerWick:lowerWick/seg.length,floorChange,earlyDownShare,lateDownShare,easing,turnover:avg(turnover),turnoverAvailable:turnover.length>0,chipB,chipChange,chipPeakMove,capital,volumeAvailable,priorVol,downDays,upDays,breakout:last>prevHigh*1.003,flowClv:flowClv/Math.max(totalVol,1),scores,chosen,confidence,margin,features:{positionLow,baseScore,dryVolume,sellEasing,flowScore,defend,floorScore,downVolQuiet,priorRise,pullbackFit,trendHold,recoveryScore,momentum,trendStrength,breakout,volumeConfirm,strongClose,highPosition,upperWickScore,sellPressure,breakdown,negativeFlow,stall,concentrationSupport,chipDispersion,bearishTrendScore}};
}

function fmtVolRatio(x){return Number.isFinite(x)?x.toFixed(2)+'×':'—';}
function priceState(m){
  if(m.downTrend)return '下降结构';
  if(m.upTrend)return '上升结构';
  if(m.maReady&&m.ma20<m.ma60)return '均线偏空';
  if(m.maReady&&m.ma20>m.ma60)return '均线偏多';
  return '震荡结构';
}
function verdictText(m){
  switch(m.chosen){
    case 'bear':return ['下行趋势，吸筹证据不足','股价与均线结构偏弱。低位、缩量只能说明价格跌深或交易活跃度下降，不能单独证明有资金持续承接。'];
    case 'absorb':return ['出现底部吸筹候选特征','低位整理与抛压缓和同时出现，且量价承接有一定改善。但日线数据无法识别买方身份，仍需等待低点抬高、均线走平及后续放量确认。'];
    case 'wash':return ['上涨趋势中的回撤，具备洗盘特征','前期已有上涨，回撤阶段的卖压相对收敛，趋势结构暂未明显破坏。只有重新站回关键均线或突破回撤平台，才能提高判断可信度。'];
    case 'rise':return ['趋势推进，具备建仓拉升特征','价格趋势、突破与量价配合相互印证。它说明走势处于主动推进阶段，不等于能够确认某个特定主力已经完成建仓。'];
    case 'dist':return ['高位出现派发风险信号','高位放量、冲高回落或卖压增强等特征值得警惕。单凭日线仍不能证明“主力出货”，需要观察关键均线失守及反弹量能是否持续减弱。'];
    default:return ['证据不足，暂不归类','当前波段没有形成足够强的多因子共振。不要为了得到一个主力行为标签而强行解释走势。'];
  }
}
function keyReasons(m){
  if(m.chosen==='bear')return [
    m.maReady&&m.ma20<m.ma60?'MA20 位于 MA60 下方，中期均线结构偏空':'均线结构尚未形成明确多头排列',
    m.ma60Slope<0?'MA60 近 10 日继续下行':'MA60 斜率未明显向下',
    m.downUp>1?'下跌日成交量总和高于上涨日':'下跌日成交量暂未显著占优'
  ];
  if(m.chosen==='absorb')return ['价格处于近 120 日区间偏低位置','区间振幅收敛，且下跌日卖压较前半段减轻','量价位置与承接特征改善，但仍需后续走势确认'];
  if(m.chosen==='wash')return ['所选区间之前已有一轮上涨','回撤幅度处于常见整理范围','MA60 趋势与下跌日量能暂未明显恶化'];
  if(m.chosen==='rise')return ['区间涨幅与趋势斜率为正','价格相对 MA20 / MA60 保持强势','突破或成交量确认至少有一项形成配合'];
  if(m.chosen==='dist')return ['价格位于近 120 日相对高位','上影线、放量滞涨或下跌量能出现警示','需要结合均线破位确认风险是否扩散'];
  return ['各类行为特征得分均未达到有效阈值','主要因子之间缺少一致方向','扩大观察区间，或等待新的价格结构形成'];
}
function stageDescription(id){
  const d={
    absorb:'吸筹并不是“跌到低位 + 缩量”这么简单。更有价值的线索是：下跌逐渐难以创新低、回撤时成交量收敛、相同价位反复出现承接，随后价格重心开始抬高。',
    wash:'洗盘只能发生在一段相对完整的上升结构里。先有上涨，再出现回撤；回撤时卖压相对减弱、关键支撑未被有效破坏，之后重新转强。没有前置上涨，就不要轻易称为洗盘。',
    rise:'趋势拉升更看重价格本身：均线多头、斜率向上、价格突破近期压力，成交量和量价位置提供确认。仅有放量但价格不涨，不属于健康的趋势推进。',
    dist:'高位派发风险通常不是某一根放量阴线，而是高位价格推进效率下降、上影线增多、下跌日量能增强、关键均线被跌破等信号持续共振。',
    bear:'下行趋势优先于“低位吸筹”的故事。只要中期均线向下、价格持续运行在均线下方、波段收益和回归斜率为负，就应先按弱势结构处理，除非随后出现止跌与反转证据。',
    neutral:'不清晰本身也是结论。没有趋势、量能、价格结构之间的共同证据时，保持观望比硬把走势解释成主力吸筹或出货更可靠。'
  };
  return d[id]||d.neutral;
}
function evidenceFor(m,id){
  const f=m.features,arr=[];
  const add=(name,score,value,desc)=>arr.push({name,score:Math.round(score),value,desc});
  if(id==='absorb'){
    add('价格位置',f.positionLow,pct(m.position)+'（越低越靠近区间底部）','低位是吸筹的必要背景之一，但不是吸筹证据本身。');
    add('区间收敛',f.baseScore,'振幅 '+pct(m.amplitude)+' · 涨跌 '+signedPct(m.ret),'窄幅整理可说明波动收敛；持续下跌中的反弹乏力不能算稳定底部。');
    add('中期趋势约束',m.downTrend?5:(m.upTrend?80:45),priceState(m)+' · MA60 '+signedPct(m.ma60Slope),'若 MA20、MA60 同时向下，低位和缩量不能抵消趋势风险。');
    add('卖压是否缓和',f.sellEasing,'前半段下跌量占比 '+pct(m.earlyDownShare)+' → 后半段 '+pct(m.lateDownShare),'对比区间前后半段下跌成交量占比；持续下降，比单纯缩量更有解释价值。');
    add('量价承接（CLV/OBV）',f.flowScore,'CLV '+(m.flow>=0?'+':'')+m.flow.toFixed(2)+' · OBV平衡 '+(m.obvBalance>=0?'+':'')+m.obvBalance.toFixed(2),'这是从日K成交量构造的代理指标，不是账户级资金流。');
    if(m.capital)add('东财主力资金流',m.capital.accumulationScore,'累计主力 '+money(m.capital.main)+' · 主力净占成交额 '+signedPct(m.capital.mainRatio)+' · 正流入日 '+pct(m.capital.positiveDays),'东财按单量级划分的估算资金方向，不代表具体机构身份；与低位结构同时出现时才构成辅助承接证据。');
    add('下影线与收盘位置',f.defend,'平均收盘位置 '+pct(m.closeLoc)+' · 下影线占比 '+pct(m.lowerWick),'下影线只有在重要支撑处反复出现、且收盘位置改善时才更有意义。');
    add('低点是否抬高',f.floorScore,'后半段最低价相对前半段 '+signedPct(m.floorChange),'底部结构要看低点能否守住或抬高；反复跌破前低会削弱吸筹解释。');
    if(m.chipChange!=null)add('估算筹码集中度',f.concentrationSupport,'集中度变化 '+signedPct(m.chipChange),'仅为换手率衰减模型的估算结果，作为低权重辅助，不视为真实账户筹码。');
  }else if(id==='wash'){
    add('前置上涨',f.priorRise,'区间前 20 日涨跌 '+signedPct(m.preRet),'没有此前的上涨，就缺少“洗盘”的前提条件。');
    add('回撤幅度',f.pullbackFit,'区间最大回撤 '+pct(m.maxDD),'适度回撤可以符合洗盘形态；跌幅过深或持续创新低通常不支持洗盘解释。');
    add('趋势完整性',f.trendHold,priceState(m)+' · MA20 '+signedPct(m.ma20Slope)+' / MA60 '+signedPct(m.ma60Slope),'关键均线和趋势斜率是否仍然向上，是区分洗盘与趋势破坏的核心。');
    add('下跌量能',f.downVolQuiet,'上涨/下跌成交量比 '+fmtVolRatio(m.upDown),'回撤缩量、上涨放量，比“全区间缩量”更有意义。');
    add('止跌恢复',f.recoveryScore,'收盘位于区间位置 '+pct(m.recovery),'回撤后能否收复 MA20、靠近区间上沿，比盘中一根下影线更重要。');
    add('日K量价承接',f.flowScore,'CLV '+m.flow.toFixed(2)+' · OBV平衡 '+m.obvBalance.toFixed(2),'用成交量加权收盘位置衡量价格内部强弱；东财资金流另行作为资金分类证据。');
    if(m.capital)add('资金结构确认',m.capital.accumulationScore,'主力累计 '+money(m.capital.main)+' · 净占比 '+signedPct(m.capital.mainRatio),'只有资金连续性、净额强度和价格回撤相互配合，才提高洗盘解释的可信度。');
  }else if(id==='rise'){
    add('价格推进',f.momentum,'区间涨跌 '+signedPct(m.ret),'趋势拉升首先要在价格上体现出来。');
    add('均线结构',f.trendStrength,priceState(m)+' · MA20 '+signedPct(m.ma20Slope)+' / MA60 '+signedPct(m.ma60Slope),'价格站上均线且均线斜率转正，才有趋势确认意义。');
    add('突破压力',f.breakout,m.breakout?'收盘价突破此前 20 日高点':'尚未有效突破此前 20 日高点','突破应以收盘确认，盘中瞬间刺穿不算有效突破。');
    add('成交量配合',f.volumeConfirm,'相对前 20 日均量 '+fmtVolRatio(m.volRatio),'放量不是越大越好；若量大但收盘走弱，反而可能是高位换手或抛压。');
    add('量价方向',f.flowScore,'CLV '+m.flow.toFixed(2)+' · OBV平衡 '+m.obvBalance.toFixed(2),'观察成交量更多落在日内区间上部还是下部。');
    add('收盘强度',f.strongClose,'收盘处于本段高低区间 '+pct(m.recovery),'收盘位置偏高说明当日价格控制力较强，但仍要连续观察。');
    if(m.capital)add('东财主力资金流',m.capital.pushScore,'主力累计 '+money(m.capital.main)+' · 净占成交额 '+signedPct(m.capital.mainRatio),'资金方向与价格推进是否共振；净流入不是机构身份确认。');
  }else if(id==='dist'){
    add('高位背景',f.highPosition,'近 120 日价格区间位置 '+pct(m.position),'高位是派发风险的背景条件，单独不能确认出货。');
    add('放量滞涨',f.stall,'相对均量 '+fmtVolRatio(m.volRatio)+' · 区间涨跌 '+signedPct(m.ret),'高成交量没有转化为有效价格推进，可能存在供给吸收或分歧。');
    add('冲高回落',f.upperWickScore,'上影线平均占日振幅 '+pct(m.upperWick),'高位反复出现放量上影，比偶发长上影更值得警惕。');
    add('下跌量能占优',f.sellPressure,'上涨/下跌成交量比 '+fmtVolRatio(m.upDown),'下跌日成交量总和持续高于上涨日，说明卖压更主动，但不等于已识别卖方。');
    add('均线破坏',f.breakdown,priceState(m)+' · MA20 '+signedPct(m.ma20Slope),'若价格跌破 MA20，且 MA20 向下并压制反弹，风险信号更完整。');
    add('量价方向',f.negativeFlow,'CLV '+m.flow.toFixed(2)+' · OBV平衡 '+m.obvBalance.toFixed(2),'CLV/OBV 是日线代理指标，不能区分机构、游资或散户。');
    if(m.chipChange!=null)add('估算筹码发散',f.chipDispersion,'集中度变化 '+signedPct(m.chipChange),'估算筹码分布可能受到换手率、价格分布假设影响，只作辅助观察。');
    if(m.capital)add('东财主力资金净流',m.capital.distributionScore,'主力累计 '+money(m.capital.main)+' · 正流入日 '+pct(m.capital.positiveDays),'高位价格走弱同时出现持续主力净流出，会加强派发风险判断，但无法证明卖方账户身份。');
  }else if(id==='bear'){
    add('价格与 MA20',m.maReady?(m.ma20>0&&st.k[m.b].c<m.ma20?90:20):50,m.maReady?(st.k[m.b].c<m.ma20?'收盘价低于 MA20':'收盘价高于 MA20'):'均线数据不足','股价持续位于短期均线下方，说明短线反弹尚未扭转弱势。');
    add('均线空头排列',m.maReady?(m.ma20<m.ma60?95:15):50,m.maReady?'MA20 '+fmt(m.ma20)+' / MA60 '+fmt(m.ma60):'均线数据不足','MA20 低于 MA60 且斜率向下，是中期弱势的重要结构证据。');
    add('MA60 方向',100*ramp(-m.ma60Slope,-.002,.035),'MA60 斜率 '+signedPct(m.ma60Slope),'中期均线继续下行时，不应因为价格处于低位就判定吸筹。');
    add('波段价格方向',100*ramp(-m.ret,.02,.22),'区间涨跌 '+signedPct(m.ret)+' · 回归斜率 '+signedPct(m.regRet),'收盘价和整个区间回归斜率同时为负，趋势证据比低位标签更直接。');
    add('下跌日卖压',f.sellPressure,'上涨/下跌成交量比 '+fmtVolRatio(m.upDown),'下跌日成交量更大说明卖压更主动；若缩量下跌，也只能说卖盘暂时减少。');
    add('成交量加权位置',f.negativeFlow,'CLV '+m.flow.toFixed(2)+' · OBV平衡 '+m.obvBalance.toFixed(2),'收盘总在日内低位且 OBV 走弱，属于价格弱势的量价佐证。');
    if(m.capital)add('东财资金流确认',m.capital.bearScore,'累计主力 '+money(m.capital.main)+' · 主力净占成交额 '+signedPct(m.capital.mainRatio),'资金持续净流出会加强下行判断；数据按订单规模分组，并非真实账户净买卖清单。');
  }else{
    add('区间方向',50,'涨跌 '+signedPct(m.ret)+' · 回归 '+signedPct(m.regRet),'趋势方向没有形成足够一致的证据。');
    add('量能状态',50,'相对均量 '+fmtVolRatio(m.volRatio),'量能变化不足以单独支持某一种行为解释。');
    add('趋势结构',50,priceState(m),'均线方向、价格位置和波段涨跌存在分歧。');
  }
  return arr;
}
