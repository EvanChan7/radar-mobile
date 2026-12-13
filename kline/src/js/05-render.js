/* ============================================================
 * chip_lab · render
 * 文件：src/js/05-render.js
 * 职责：面板渲染
 * 依赖：01/02/03/04 模块。资金流卡片、指标卡片、主结论 render()、analyze() 编排
 * 导出（全局）：renderSignalCard, renderStageDetail, money, renderFlowCard, escapeHTML, indicatorFlag, renderIndicatorCard, render, analyze
 * 说明：classic script 共享全局作用域，跨文件符号在「调用时」求值；
 *       编号即加载顺序，新增模块请同步修改 index.html 的 script 列表。
 * ============================================================ */
'use strict';
function money(v){
  if(v==null||!Number.isFinite(v))return '—';
  const sign=v<0?'-':'';v=Math.abs(v);
  if(v>=1e8)return sign+(v/1e8).toFixed(2)+'亿';
  if(v>=1e4)return sign+(v/1e4).toFixed(1)+'万';
  return sign+Math.round(v)+'元';
}
function renderFlowCard(m){
  const el=$('flowCard');if(!el)return;
  const cap=m?.capital;
  if(!st.flowRows?.length){
    const err=String(st.flowError||'');
    const limited=/拒绝连接|限流|熔断|暂停请求/.test(err);
    const status=err?`资金流接口暂不可用：${escapeHTML(err)}`:'尚未获得资金流数据';
    // 资金流是东财独家的订单规模分类数据，没有第二家免费来源可以替代；
    // 被限流时只能如实说明「哪部分还能用、哪部分要等」，而不是丢一句「获取失败」。
    const why=limited
      ? `历史日K已从 ${escapeHTML(st.klineSource||'备用源')} 正常读取，K 线、均线与通达信指标不受影响。资金流（大单 / 超大单分类）是东财独有数据，没有可替代的免费源，这部分只能等接口恢复：换一个网络（手机热点最有效，出口 IP 一变即解封）或冷却 10 分钟后点「重新获取」。`
      : `历史日K已从 ${escapeHTML(st.klineSource||'本地缓存')} 读取。${offlineMode?'当前为离线模式，仅使用本地缓存。':'资金流采用东财公开接口在线获取；接口限流或断网时会自动回退本地缓存。'}点击「重新获取」可重试。`;
    el.innerHTML=`<div class="cardHead"><h2>资金流向 · 东方财富</h2><button class="pill" data-refresh-flow="1">重新获取</button></div><div class="note">${status}</div><div class="callout">${why}<br>数据入口：<a style="color:var(--blue)" target="_blank" rel="noopener" href="https://data.eastmoney.com/zjlx/${st.code||'600779'}.html">东方财富个股资金流页面</a></div>`;
    return;
  }
  if(!cap){
    const why=st.flowOnlyToday
      ? '历史资金流接口当前不可用（上游限流或维护），只取到当日 1 条记录，无法做区间累计与分层统计。日K、均线与通达信指标不受影响；等接口恢复后重新加载即可补齐。'
      : '当前区间与资金流数据日期重叠不足。';
    el.innerHTML=`<div class="cardHead"><h2>资金流向 · 东方财富</h2><span class="badge">已拉取 ${st.flowRows.length} 日</span></div><div class="note">${why}</div>`;
    return;
  }
  const pctFlow=(cap.mainRatio*100).toFixed(2)+'%';
  const kpi=(label,value,sub)=>`<div class="metric"><div class="k">${label}</div><div class="v">${value}</div><div class="sub">${sub}</div></div>`;
  const bars=cap.days.slice(-24).map(r=>{
    const v=r.main||0,scale=Math.max(...cap.days.slice(-24).map(x=>Math.abs(x.main||0)),1),w=Math.max(2,Math.abs(v)/scale*100),color=v>=0?'#ff453a':'#30d158';
    return `<div class="flowBar" title="${r.date} 主力净流入 ${money(v)}"><span>${r.date.slice(5)}</span><div class="flowTrack"><i style="width:${w}%;background:${color}"></i></div><b style="color:${color}">${money(v)}</b></div>`;
  }).join('');
  const bucket=(name,value,color)=>`<div class="bucketRow"><span><i class="dot" style="background:${color}"></i>${name}</span><b style="color:${value==null?'var(--muted)':value>=0?'var(--red)':'var(--green)'}">${money(value)}</b></div>`;
  const warning=cap.coverage<.8?`资金流覆盖 ${pct(cap.coverage)}，样本不完整，评分已降低解释权重。`:`资金流覆盖 ${pct(cap.coverage)}，区间 ${cap.first} 至 ${cap.last}。`;
  el.innerHTML=`<div class="cardHead"><h2>资金结构 · 东财订单规模统计</h2><span class="badge">${cap.rows.length}/${m.n} 日</span></div>
    <div class="metrics flowMetrics">
      ${kpi('主力累计净额',money(cap.main),'超大单 + 大单口径')}
      ${kpi('大单类净额',money(cap.big),'大单 + 超大单')}
      ${kpi('中小单净额',money(cap.retail),'中单 + 小单')}
      ${kpi('主力净额 / 成交额',pctFlow,'归一化强度')}
    </div>
    <div class="sectionTitle" style="margin-top:13px"><span>资金分层净额</span><span class="badge">${cap.positiveDays*100|0}% 交易日主力净流入</span></div>
    <div class="bucketList">${bucket('超大单',cap.superLarge,'#bf5af2')}${bucket('大单',cap.large,'#0a84ff')}${bucket('中单',cap.medium,'#ff9f0a')}${bucket('小单',cap.small,'#8e8e93')}</div>
    <div class="sectionTitle" style="margin-top:13px"><span>每日主力净流入 · 最近24日</span><span class="muted tiny">红=净流入 / 绿=净流出</span></div>
    <div class="flowBars">${bars}</div>
    <div class="callout"><strong>资金与价格关系</strong><br>${cap.divergence}<br><span class="muted">${cap.compositionText}<br>${warning}</span></div>
    <div class="note">说明：大/超大单是东财按订单规模划分的统计类别，不是账户标签。不能据此断定买方是公募、私募、游资或某个主力账户。资金净额是数据商模型输出，可能与其他软件不同。</div>
    <div class="note">交叉验证：<a style="color:var(--blue)" target="_blank" rel="noopener" href="https://data.eastmoney.com/stock/lhb/${st.code||'600779'}.html">龙虎榜席位</a>　<a style="color:var(--blue)" target="_blank" rel="noopener" href="https://data.eastmoney.com/dzjy/detail/${st.code||'600779'}.html">大宗交易买卖方</a>　<a style="color:var(--blue)" target="_blank" rel="noopener" href="https://data.eastmoney.com/rzrq/stock/${st.code||'600779'}.html">融资融券</a><br><a style="color:var(--blue)" target="_blank" rel="noopener" href="https://data.eastmoney.com/zlsj/detail/${st.code||'600779'}.html">主力持仓</a>　<a style="color:var(--blue)" target="_blank" rel="noopener" href="https://data.eastmoney.com/gdhs/detail/${st.code||'600779'}.html">股东户数</a>　<a style="color:var(--blue)" target="_blank" rel="noopener" href="https://data.eastmoney.com/hsgtcg/StockHdStatistics/${st.code||'600779'}.html">沪深港通持股</a>　<a style="color:var(--blue)" target="_blank" rel="noopener" href="https://data.eastmoney.com/zjlx/${st.code||'600779'}.html">东财原始资金流页面</a></div>
    <div class="note">${escapeHTML(st.flowSource||'东财公开接口')} · 数据非交易所统一口径${st.flowFromCache?' · 当前为本地缓存，非实时行情':''}</div>
    ${st.flowPartialNote?`<div class="note" style="color:var(--orange)">${escapeHTML(st.flowPartialNote)}${st.flowOnlyToday?'':'；东财历史资金流仅保留约半年，更早区间无法回溯。'}</div>`:''}`;
}
function escapeHTML(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}

/* 指标标签：形状与颜色一律查 02b-glyph.js 的表，未触发时保留形状只把颜色压灰，
   这样「红三角＝出击」「紫菱形＝增强出击」在任何地方看到都是同一个图形。 */
function indicatorFlag(active,label,color,detail='',glyphKey=''){
  const mark=glyphKey?glyphHTML(glyphKey,{muted:!active}):`<i class="gl gl-dot" style="--c:${active?color:'var(--muted2)'}"></i>`;
  return `<span class="indicatorTag" title="${escapeHTML(detail||label)}">${mark}<span>${label}${active?' · 触发':' · 未触发'}</span></span>`;
}
function renderIndicatorCard(m){
  const el=$('indicatorCard');if(!el)return;
  const b=st.sel?.[1]??st.k.length-1,ind=st.ind,K=st.k[b],W=st.wave;
  if(!K||!ind){el.innerHTML='<div class="cardHead"><h2>通达信综合指标</h2><span class="badge">数据不足</span></div><div class="note">尚未取得日K或指标预热数据。</div>';return;}
  const score=W?.score[b];
  if(!Number.isFinite(score)){
    el.innerHTML='<div class="cardHead"><h2>通达信综合指标</h2><span class="badge">预热中</span></div><div class="note">指标需要足够的历史K线计算 RSI、DMI/ADX、WR10 与 KDJ。请加载至少 60 根。</div>';
    return;
  }
  const provisional=isLastBarProvisional(b);
  const fmtNum=(v,n=1)=>Number.isFinite(v)?v.toFixed(n):'—';
  const scoreTone=score>=0?(score>=62?'var(--red)':'var(--orange)'):'var(--green)';
  const scoreMode=W?.scoreIsSell[b]?'卖出压力分':'买入条件分';
  const scoreText=(score>0?'+':'')+score.toFixed(0);
  const hits=[
    indicatorFlag(ind.warning[b],'阶段底部 < 0','#ffd60a','阶段底部小于0：仍在警戒区','warn'),
    indicatorFlag(ind.strike[b],'阶段底部上穿0','#ff453a','CROSS(阶段底部,0)：出击信号','strike'),
    indicatorFlag(ind.enhanced[b],'增强出击','#bf5af2','出击 + 放量 + MA5>MA10','enhanced'),
    indicatorFlag(ind.extremeHigh[b],'阶段底部 > 230','#30d158','过热：短期涨得过于集中','hot'),
    indicatorFlag(ind.platformBreak[b],'平台突破','#f5f5f7','收盘突破前20日高点且涨幅>2%','brk'),
    indicatorFlag(W?.res1[b],'副图1共振','#f5f5f7','平台突破 + K>D + 正向买入评分≥62 + 阶段底部<230','res1'),
    indicatorFlag(W?.main[b],'主升共振',GLYPH.mainRise.color,'趋势多头 + 平台突破共振 + MACD零上动能加速 + 放量阳线','mainRise'),
    indicatorFlag(W?.trueBottom[b],'真底反转',GLYPH.trueBottom.color,'近6日超跌背景 + 近2日KDJ金叉 + 评分/上行条件达标 + 零下MACD拐头 + 放量阳线确认','trueBottom'),
    indicatorFlag(W?.strongCross[b],'MACD 强势金叉','#ffd60a','水上金叉 + 主图多头 + 波段评分≥62 + KDJ多头 + 零上柱体加速','macdStrong'),
    indicatorFlag(st.macd?.waterUp[b],'MACD 水上金叉','#ffd60a','DIFF≥0 时上穿 DEA；未必达到强势趋势确认级别','macdGold'),
    indicatorFlag(st.macd?.waterDn[b],'MACD 水下金叉','#64d2ff','DIFF<0 时上穿 DEA；主要作为超跌反弹观察','macdWater'),
    indicatorFlag(st.macd?.crossDn[b],'MACD 死叉',GLYPH.macdDeath.color,'DIFF 下穿 DEA，短期动能转弱','macdDeath'),
    indicatorFlag(W?.trendBull[b],'趋势多头','#0a84ff','价>MA60 且 MA60 不下弯 且 MA5≥MA10'),
    indicatorFlag(W?.bollOpen[b],'BOLL 张口向上','#64d2ff','站上中轨 + 中轨抬升 + 上轨抬升'),
    indicatorFlag(st.indVolumeAvailable&&ind.volExpand[b],'量能放大','#ff453a','成交量大于5日均量的1.3倍','volUp'),
    indicatorFlag(st.indVolumeAvailable&&ind.lowVolume[b],'低位放量','#bf5af2','收盘低于MA20的92%，且量能放大','lowVol'),
    indicatorFlag(ind.kdjUp[b],'KDJ金叉','#ff453a','K上穿D','gold'),
    indicatorFlag(ind.kdjDown[b],'KDJ死叉','#30d158','D上穿K','dead')
  ].join('');
  const warnings=st.indWarnings.length?`<div class="note">数据提示：${st.indWarnings.map(escapeHTML).join('；')}</div>`:'';
  const phaseText=fmtNum(ind.phase[b],1),kdjText=`K ${fmtNum(ind.kdjK[b],1)} / D ${fmtNum(ind.kdjD[b],1)}`;
  const kVal=ind.kdjK[b],dVal=ind.kdjD[b];
  let kdjZone='中轴附近';
  if(Number.isFinite(kVal)&&Number.isFinite(dVal)){
    if(kVal>=90&&dVal>=90)kdjZone='高压区';
    else if(kVal>=90||dVal>=90)kdjZone='高位观察';
    else if(kVal<=10&&dVal<=10)kdjZone='低压区';
    else if(kVal<=10||dVal<=10)kdjZone='低位观察';
    else if(kVal>50&&dVal>50)kdjZone='中高位';
    else if(kVal<50&&dVal<50)kdjZone='中低位';
  }
  const kdjDirection=Number.isFinite(kVal)&&Number.isFinite(dVal)?(kVal>dVal?'K>D · 动能偏强':kVal<dVal?'K<D · 动能偏弱':'K=D · 动能持平'):'数据预热中';
  const m1=st.macd?.macd1[b],SG=['零上加速','零上衰竭','零下杀跌','零下拐头'];
  const rangeStat='';
  el.innerHTML=`
    <div class="cardHead"><h2>通达信综合指标 · 主升共振</h2><span class="badge">${isMinutePeriod()?escapeHTML(periodLabel()):'日线'} · ${provisional?'当日临时':'已收盘K线'}</span></div>
    <div class="indicatorHero"><div><div class="muted tiny">波段信号灯 · ${scoreMode}</div><div class="indicatorScore" style="color:${scoreTone}">${scoreText}<span style="font-size:13px;letter-spacing:0"> 分</span></div></div><div class="indicatorExplain">正分＝买入条件匹配度；负分＝卖出压力。<br>这是规则评分，不是实际上涨概率或胜率。${W?.mainContinuation[b]&&!W?.scoreIsSell[b]?'已触发主升延续补偿。':''}</div></div>
    <div class="indicatorGrid">
      <div class="metric"><div class="k">上行条件分</div><div class="v">${fmtNum(W?.upCondition[b],0)}</div><div class="sub">SB动能 + ADX强度 + KDJ状态</div></div>
      <div class="metric"><div class="k">阶段底部</div><div class="v">${phaseText}</div><div class="sub">RSI5 + ADX + (RSI5 − WR10_REF)</div></div>
      <div class="metric"><div class="k">KDJ 位置 / 动能</div><div class="v">${kdjText}</div><div class="sub">${kdjZone} · ${kdjDirection}</div></div>
      <div class="metric"><div class="k">MACD 柱</div><div class="v">${fmtNum(m1,2)}</div><div class="sub">${Number.isFinite(st.macd?.stage[b])?SG[st.macd.stage[b]]:'—'}</div></div>
      <div class="metric"><div class="k">5日量能比</div><div class="v">${Number.isFinite(ind.volMA5[b])&&ind.volMA5[b]>0?(K.v/ind.volMA5[b]).toFixed(2)+'×':'—'}</div><div class="sub">VOL / MA(VOL,5)</div></div>
      <div class="metric"><div class="k">60日价格位置</div><div class="v">${fmtNum(ind.pos60[b],1)}%</div><div class="sub">0=60日低点 · 100=60日高点</div></div>
      <div class="metric"><div class="k">RSI5 / ADX</div><div class="v">${fmtNum(ind.rsi[b],1)} / ${fmtNum(ind.adx[b],1)}</div><div class="sub">动能与趋势强度</div></div>
      <div class="metric"><div class="k">WR10T</div><div class="v">${fmtNum(ind.wr10Now[b],1)}</div><div class="sub">含当日高低点 · 评分用</div></div>
    </div>
    <div class="sectionTitle" style="margin-top:13px"><span>当前K线信号</span><span class="badge">${K.d}${provisional?' · 盘中临时':''}</span></div>
    <div class="indicatorTags">${hits}</div>
    ${rangeStat}
    <div class="note">评分口径（与 model/波段AI评分.txt 对齐）：正分路径 = 上行条件分×40% + 60日低位位置×30% + 距60日高点的上行空间×30%；近5日平台突破或零上MACD动能延续，且站上MA60、MA5≥MA10、KDJ多头、阶段底部<230时，才应用主升延续补偿。阶段底部>230或KDJ死叉时，切换为负向卖出压力评分。+62 是副图1共振门槛，-50/-80 仅为风险观察带，不是机械卖点。</div>
    <div class="note">KDJ 位置说明：90–100 为高位观察、0–10 为低位观察、50 为中轴；K&gt;D 表示短期摆动动能偏强，K&lt;D 表示偏弱。高低位仅描述 KDJ 自身区间，不等同于股价绝对阻力 / 支撑，也不单独构成买卖信号。</div>
    <div class="note">原模型的主升共振条件为：趋势多头 + 平台突破/KDJ/正向评分共振 + MACD零上柱体加速 + 放量阳线。BOLL张口作为独立观察项，不擅自加为原公式必要条件。MACD 五角星是本次新增的更严格水上金叉提示；普通水上金叉仍用金菱形，水下金叉用青色三角。</div>
    ${provisional?'<div class="note" style="color:var(--orange)">当前交易日尚未到北京时间15:00，最后一根K线仍在形成。当前评分、阶段底部、成交量及信号都可能随盘中数据变化；收盘后才作为已确认信号。</div>':''}
    ${warnings}${!st.indVolumeAvailable?'<div class="note" style="color:var(--orange)">量能相关信号当前不可判定：数据源没有提供足够完整的每日成交量。</div>':''}
  `;
}

function renderStageDetail(){
  const m=st.m,K=st.k,[a,b]=st.sel;
  renderFlowCard(m);renderIndicatorCard(m);
  if(!m){
    $('stageCard').innerHTML=`<div id="empty"><h2>聚焦最新一根 K 线</h2><p style="margin-top:8px">当前按最新一根 K 线（${K[b]?.d||''}）给出综合判断。</p></div>`;
    $('ev').innerHTML='';
    $('lib').innerHTML='';return;
  }
  const stage=STAGE.find(x=>x.id===m.chosen)||STAGE[5],v=verdictText(m),reason=keyReasons(m);
  const metric=(k,val,sub)=>`<div class="metric"><div class="k">${k}</div><div class="v">${val}</div><div class="sub">${sub}</div></div>`;
  const scoreRows=STAGE.filter(x=>x.id!=='neutral').map(x=>{
    const sc=Math.round(m.scores[x.id]),active=x.id===st.stage;
    return `<div class="scoreRow ${active?'active':''}" data-stage="${x.id}"><div class="scoreName">${x.name}</div><div class="track"><div class="fill" style="width:${sc}%;background:${x.color}"></div></div><div class="scoreVal">${sc}</div></div>`;
  }).join('');
  $('stageCard').innerHTML=`
    <div id="period">${K[a].d} — ${K[b].d}　·　${m.n} 个交易日</div>
    <div id="verdict" style="color:${stage.color}">${v[0]}</div>
    <div id="verdictSub">${v[1]}</div>
    <div id="statusRow"><span class="tag"><i class="dot" style="background:${stage.color}"></i>${stage.name}</span><span class="tag">判断强度：${m.confidence}</span><span class="tag">趋势：${priceState(m)}</span></div>
    <div class="metrics">
      ${metric('区间涨跌',signedPct(m.ret),`最大回撤 ${pct(m.maxDD)}`)}
      ${metric('相对成交量',fmtVolRatio(m.volRatio),m.turnoverAvailable?'前 20 日均量 · 换手 '+m.turnover.toFixed(2)+'%':'前 20 日均量 · 无换手率')}
      ${metric('MA60 斜率',signedPct(m.ma60Slope),m.maReady?'近 10 个交易日':'均线数据不足')}
      ${metric('上涨 / 下跌量比',fmtVolRatio(m.upDown),'按成交量总和计算')}
    </div>
    ${m.n<10?`<div class="note" style="color:var(--orange)">所选区间仅 ${m.n} 个交易日，样本偏短：均线斜率、回归方向与资金统计的稳定性都会下降，建议同时对照 20 日区间。</div>`:''}
    <div class="sectionTitle" style="margin-top:15px"><span>行为特征匹配分</span><span class="badge">0–100 · 非概率</span></div>
    <div class="scoreList">${scoreRows}</div>
    <div class="callout"><strong>为什么这样判断</strong><br>${reason.map(x=>'• '+x).join('<br>')}</div>
    <div class="note">评分表示这段行情与各类价格行为特征的匹配程度，不表示真实主力身份、持仓量或未来涨跌概率。点击某一行可查看该阶段的因子拆解。</div>
  `;
  const selected=STAGE.find(x=>x.id===st.stage)||stage;
  const evidence=evidenceFor(m,st.stage);
  const evidenceHtml=evidence.map(e=>{
    const state=e.score>=68?'支持':e.score<35?'反证':'一般';
    const col=e.score>=68?'var(--green)':e.score<35?'var(--red)':'var(--orange)';
    return `<div class="ev"><div><div class="evName"><i class="evMark" style="background:${col}"></i>${e.name}</div><div class="evText">${e.value}<br>${e.desc}</div></div><div class="evRight"><div class="evScore" style="color:${col}">${e.score}</div><div class="evState">${state}</div></div></div>`;
  }).join('');
  $('ev').innerHTML=`<div class="cardHead"><h2>因子拆解 · ${selected.name}</h2><span class="badge">${Math.round(m.scores[st.stage]||0)} 分</span></div><div class="evidence">${evidenceHtml}</div><div class="callout"><strong>阅读重点</strong><br>${stageDescription(st.stage)}</div>`;
  const library={
    absorb:['吸筹迹象','低位的横盘和缩量只是“可能形成底部”的背景。真正值得跟踪的是：下跌时价格越来越难创新低，低位反复有承接，卖压逐步减轻，随后出现价格重心抬升。'],
    wash:['洗盘迹象','洗盘的逻辑必须有前提：先上涨，后回撤。回撤期间最好看到成交量收敛、关键趋势没有破坏，随后重新收复均线。没有“先涨”这一环，不要把下跌解释成洗盘。'],
    rise:['趋势拉升','健康拉升看价格推进效率：上涨能否突破压力、均线是否向上、放量能否转化为有效涨幅。放量滞涨或冲高回落，不应简单解读为主力加仓。'],
    dist:['高位派发风险','派发风险通常来自多项信号累积：高位推进乏力、放量不涨、上影线反复出现、下跌日量能占优、短中期均线转弱。任何单一信号都不足以确认出货。'],
    bear:['下行趋势','先尊重价格趋势，再讨论资金行为。中期均线向下、价格在均线下方、区间回归斜率为负时，先归类为下行趋势。低位、缩量不等于吸筹，止跌需要后续结构确认。'],
    neutral:['震荡 / 证据不足','市场并不总有清晰的主力行为。因子冲突或强度不够时，模型应该明确说“不知道”，而不是把任何低位横盘都包装成吸筹。']
  }[st.stage]||['震荡 / 证据不足','暂时没有足够证据。'];
  $('lib').innerHTML=`<div class="cardHead"><h2>行为图鉴 · ${library[0]}</h2><span class="badge">学习参考</span></div><div id="libText">${library[1]}</div><div class="learnList">
    <div class="learnItem"><b>第一步：看方向</b><br>先看价格相对 MA20 / MA60 的位置、均线斜率，以及波段本身是上涨还是下跌。</div>
    <div class="learnItem"><b>第二步：看量价</b><br>不要只看“放量 / 缩量”，要比较上涨日和下跌日的成交量总和，并观察成交量出现时价格收在日内什么位置。</div>
    <div class="learnItem"><b>第三步：看后续确认</b><br>吸筹需要止跌与重心抬高；洗盘需要回撤后转强；拉升需要突破确认；派发风险需要价格推进失败与卖压扩大。</div>
  </div>
  <div id="footerNote">数据边界：东财大/超大单是订单规模分类而非账户身份；CLV / OBV 是量价代理指标，筹码分布是换手率衰减估算。所有数据用于历史形态学习，不构成投资建议。</div>`;
}
/* 右侧主结论：结论 → 策略 → 五图依据 → 风险。
   这一块的定位是「只给做什么」：先看动作，再看价位，最后才看理由；
   理由按副图拆成五行，方便和左边图上的形态逐一对上。 */
const TONE_COLOR={buy:'#ff453a',buy2:'#ff453a',warn:'#30d158',wait:'#98989f',sell2:'#30d158',sell:'#30d158'};
const PILLAR_COLOR={bull:'#ff453a',bull2:'#ff453a',warn:'#30d158',flat:'#98989f',bear2:'#30d158',bear:'#30d158'};
const TONE_DOT={bull2:'#ff453a',bull:'#ff453a',flat:'#98989f',bear:'#30d158',bear2:'#30d158'};
/* 价位单元格：没有该价位（如卖出时没有目标位）就显示灰色破折号，不要染成红色假装有数值 */
function planCell(v,color){
  const empty=!v||v==='—'||v==='-';
  return empty?'<b class="heroEmpty">-</b>':`<b style="color:${color}">${escapeHTML(v)}</b>`;
}
/* 顶部报价：涨跌幅一律相对「前一个交易日收盘」。
   日线就是前一根；分钟线要往前找到上一个自然日的最后一根，否则 5 分钟线显示的会是 0.0x% 的噪音。 */
function heroPrevClose(b){
  const cur=st.k[b];if(!cur)return NaN;
  const day=String(cur.d||'').slice(0,10);
  for(let i=b-1;i>=0;i--){
    const p=st.k[i];
    if(p&&Number.isFinite(p.c)&&p.c>0&&String(p.d||'').slice(0,10)!==day)return p.c;
  }
  return NaN;
}
function heroQuoteHTML(px,prev){
  const stat=(v,k,cls)=>`<div class="heroStat"><b class="heroStatV ${cls}">${v}</b><span class="heroStatK">${k}</span></div>`;
  const nil='—';
  const delta=Number.isFinite(px)&&Number.isFinite(prev)&&prev>0?px-prev:NaN;
  const pct=Number.isFinite(delta)?delta/prev*100:NaN;
  const dir=!Number.isFinite(pct)||Math.abs(pct)<0.005?'flat':pct>0?'up':'down';
  const sg=dir==='up'?'+':'';
  return `<div class="heroQuote" data-dir="${dir}">`
    +stat(Number.isFinite(px)?px.toFixed(2):nil,'现价','heroStatPx')
    +stat(Number.isFinite(pct)?`${sg}${pct.toFixed(2)}%`:nil,'涨跌幅','heroStatChg')
    +stat(Number.isFinite(delta)?`${sg}${delta.toFixed(2)}`:nil,'涨跌额','heroStatChg heroStatAmt')
    +'</div>';
}
/* 收藏按钮要和结论大字同一行，但按钮本身只有一个（点击事件绑在它身上），不能随卡片内容一起被重写掉。
   做法：拦截 #heroBody 的 innerHTML 赋值——重写前先把按钮请回卡片根节点，重写后若新内容里有
   .heroFavSlot 就把按钮放进去；没有（加载中 / 数据不足等简化版）就留在卡片右上角。 */
(function mountFavBtnIntoHero(){
  const hb=$('heroBody');if(!hb)return;
  const desc=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML');
  if(!desc||!desc.set||!desc.get)return;
  Object.defineProperty(hb,'innerHTML',{configurable:true,
    get(){return desc.get.call(hb);},
    set(v){
      const f=$('favBtn');
      if(f&&hb.contains(f))hb.parentNode.appendChild(f);
      desc.set.call(hb,v);
      const slot=hb.querySelector('.heroFavSlot'),f2=$('favBtn');
      if(slot&&f2)slot.appendChild(f2);
    }});
})();
function renderSignalCard(){
  const el=$('res'),b=st.sel?.[1]??st.k.length-1,d=decide(b),label=periodLabel();
  if(!d){
    if(el)el.innerHTML=`<div id="empty">数据不足：BOLL 需要至少 20 根${escapeHTML(label)}。</div>`;
    const aura=$('heroAura');
    if(aura)aura.dataset.tone='is-neutral';
    const hero=$('heroBody');
    if(hero)hero.innerHTML=`<div class="heroTop"><div class="heroStock"><div class="heroName">${escapeHTML(st.name||st.code||'—')}</div><div class="heroCode">${escapeHTML(st.code||'')}</div></div></div><div class="heroEditorial"><div class="heroStatusBlock is-neutral"><div class="heroSafetyValue is-neutral">数据不足</div></div></div>`;
    return;
  }
  const col=TONE_COLOR[d.tone]||TONE_COLOR.wait,prov=isLastBarProvisional(b),K=st.k[b];
  const unit=isMinutePeriod()?'根':'天';
  const last=d.last?`${glyphHTML(d.last.side==='buy'?'buy':'sell',{title:d.last.side==='buy'?'买入信号':'卖出信号'})}<span>${d.last.days===0?'今日':d.last.days+' '+unit+'前'} ${d.last.side==='buy'?'买入':'卖出'}信号 · ${escapeHTML(d.last.name)}</span>`:`近 30 ${unit}没有明确的 BOLL 买卖信号`;
  const availableWeight=d.panels.filter(p=>p.available).reduce((sum,p)=>sum+p.weight,0)||1;
  const panes=d.panels.map(p=>{
    const delta=p.available?50*p.weight*p.direction/availableWeight:NaN;
    const factorColor=!p.available?'#636366':p.direction>.15?TONE_DOT.bull2:p.direction<-.15?TONE_DOT.bear2:'#98989f';
    const deltaText=Number.isFinite(delta)?`${delta>0?'+':''}${delta.toFixed(1)}`:'—';
    const effectiveWeight=p.available?`${(p.weight/availableWeight*100).toFixed(1)}%`:'未计入';
    return `<div class="paneRow">
      <i style="background:${factorColor}"></i>
      <div class="paneMain"><div class="paneMeta"><b>${escapeHTML(p.name)}</b><span class="paneState" style="color:${factorColor}">${escapeHTML(p.state)}</span></div><div class="paneNote">${escapeHTML(p.note)}</div></div>
      <div class="paneScore"><strong style="color:${factorColor}">${deltaText}</strong><small>设定 ${p.weight}%</small><small>有效 ${effectiveWeight}</small></div>
    </div>`;
  }).join('');
  const risks=d.risks.length?d.risks.map(r=>`<li>${escapeHTML(r)}</li>`).join(''):'<li>当前未触发高乖离或破位警报，按防守位纪律跟踪即可</li>';
  const scoreColor=d.score>=62?'#ff453a':d.score>=45?'#ff9f0a':'#30d158';
  const scorePct=clamp(d.score,0,100);
  const consistencyTone=d.agreement>=.8?'#ff453a':d.agreement>=.6?'#ff9f0a':'#98989f';
  const lv=d.levels;
  const emptyValue='<span class="heroEmpty">-</span>';
  const fmtLv=v=>Number.isFinite(v)?v.toFixed(2):emptyValue;
  const pillarsHtml=(d.pillars||[]).map(p=>{
    const pc=PILLAR_COLOR[p.tone]||'#98989f';
    return `<div class="heroPillar">
      <div class="hpTop"><span class="hpTitle">${escapeHTML(p.title)}</span><b class="hpBadge" style="color:${pc}">${escapeHTML(p.badge)}</b></div>
      <div class="hpDesc">${escapeHTML(p.summary)}</div>
    </div>`;
  }).join('');
  const heroRisksHtml=d.risks.length?`<ul class="heroRisks">${d.risks.slice(0,3).map(r=>`<li>${escapeHTML(r)}</li>`).join('')}</ul>`:'';
  const scenColor={bull:'#ff453a',neutral:'#8e8e93',bear:'#30d158'};
  const scenHtml=(d.scenarios||[]).length?`<div class="heroScens">${d.scenarios.map(s=>`<div class="hsRow"><i style="background:${scenColor[s.tone]||'#8e8e93'}">${escapeHTML(s.k)}</i><span>${escapeHTML(s.text)}</span></div>`).join('')}</div>`:`<div class="heroThesis">${escapeHTML(d.thesis)}</div>`;
  let histHtml='';
  if(d.histStats){
    const h5=d.histStats[5],h10=d.histStats[10];
    let hText='';
    if(!h5||!h5.n)hText='本股已加载历史中尚未出现过同类状态，无法做历史对照。';
    else if(!h5.enough)hText=`本股历史出现过 ${h5.n} ${unit}（约 ${h5.episodes} 段），样本偏少，不作为统计依据。`;
    else{
      const seg=(H,v)=>`${H}${unit}后上涨占比 ${(v.win*100).toFixed(0)}%、中位涨跌 ${v.med>=0?'+':''}${(v.med*100).toFixed(1)}%、期间中位最大回撤 ${(v.mae*100).toFixed(1)}%`;
      hText=`本股历史同类状态共 ${h5.n} ${unit}（${h5.episodes} 段）：${seg(5,h5)}${h10&&h10.n>=15?'；'+seg(10,h10):''}。（仅作历史统计参考，相邻交易日高度相关，非胜率保证）`;
    }
    histHtml=`<details class="heroHist"${st.heroHistOpen?' open':''}><summary>本股历史同类状态对照</summary><p>${escapeHTML(hText)}</p></details>`;
  }
  const dateTag=K?.d?`${K.d}${isMinutePeriod()?' · '+label:''}`:label;
  /* ---- 首屏诊断卡：先判断结构状态，再看关键价位与止盈/止损触发条件 ---- */
  const hero=$('heroBody');
  if(hero){
    const safetyMap={
      buy:{label:'趋势延续',cls:'is-bull'},
      buy2:{label:'回踩未破',cls:'is-bull-soft'},
      warn:{label:'短线过热',cls:'is-bear-soft'},
      wait:{label:d.stance==='左侧筑底'?'低位待确认':d.stance==='等待突破'?'等待突破':'方向未明',cls:'is-neutral'},
      sell2:{label:d.stance==='见顶预警'?'高位转弱':'防守优先',cls:'is-bear-soft'},
      sell:{label:'结构破坏',cls:'is-bear'}
    };
    const safety=safetyMap[d.tone]||safetyMap.wait;
    /* 顶部情绪光带跟随结论大字的色系：绿=防守、红=进攻、灰=中性 */
    const aura=$('heroAura');
    if(aura)aura.dataset.tone=safety.cls;
    /* K 是当前这根 K 线对象（st.k[b]），不是数组：写成 K[b].c 会永远取到 undefined，
       最新价就一直显示成「-」。 */
    const quoteHtml=heroQuoteHTML(K?.c,heroPrevClose(b));
    const defendGap=Number.isFinite(lv.distDefend)
      ? (lv.distDefend>=0?'距现价 '+lv.distDefend.toFixed(1)+'%':'已低于 '+Math.abs(lv.distDefend).toFixed(1)+'%')
      : emptyValue;
    const nextGap=Number.isFinite(lv.distNextSup)
      ? (lv.distNextSup>=0?'下方 '+lv.distNextSup.toFixed(1)+'%':'已跌破 '+Math.abs(lv.distNextSup).toFixed(1)+'%')
      : emptyValue;
    const resistGap=Number.isFinite(lv.distResist)?'上方 '+lv.distResist.toFixed(1)+'%':emptyValue;
    const defendMeta=lv.defend?.name&&lv.defend.name!=='—'?`${escapeHTML(lv.defend.name)} · ${defendGap}`:defendGap;
    const supportMeta=lv.nextSupport?.name&&lv.nextSupport.name!=='—'?`${escapeHTML(lv.nextSupport.name)} · ${nextGap}`:nextGap;
    const compactPillars=(d.pillars||[]).map(p=>{
      const pc=PILLAR_COLOR[p.tone]||'#98989f';
      return `<div class="heroEvidenceRow"><span class="heroEvidenceName">${escapeHTML(p.title)}</span><b style="color:${pc}">${escapeHTML(p.badge)}</b><span class="heroEvidenceNote">${escapeHTML(p.summary)}</span></div>`;
    }).join('');
    const allScenarios=(d.scenarios||[]).map(s=>`<div class="heroScenarioRow"><b>${escapeHTML(s.k)}</b><span>${escapeHTML(s.text)}</span></div>`).join('');
    const riskDetails=(d.risks||[]).length?`<ul class="heroMoreRisks">${d.risks.map(r=>`<li>${escapeHTML(r)}</li>`).join('')}</ul>`:'';
    const closeBasis=isMinutePeriod()?'本周期收盘':'日线收盘';
    const stopText=Number.isFinite(lv.distDefend)&&lv.distDefend<0
      ? '当前已低于核心防守位，反抽未能收回则维持防守。'
      : `${closeBasis}有效跌破核心防守位，按结构转弱处理。`;
    const profitText='接近压力位后，若放量滞涨或出现顶背离，分批止盈；放量站稳则观察突破。';
    hero.innerHTML=`
      <div class="heroTop">
        <div class="heroStock">
          <div class="heroCode">${escapeHTML(st.code||'')} <i>·</i> ${escapeHTML(dateTag)}${prov?' <i>·</i> 盘中':''}</div>
          <div class="heroName">${escapeHTML(st.name||st.code||'—')}</div>
        </div>
      </div>

      ${quoteHtml}

      <div class="heroEditorial">
        <div class="heroStatusBlock ${safety.cls}">
          <div class="heroSafetyValue ${safety.cls}">${safety.label}</div>
        </div>
        <div class="heroFavSlot"></div>
      </div>

      <div class="heroSectionHead"><b>关键价位</b></div>
      <div class="heroLevels">
        <div class="heroLevelPrimary">
          <span class="heroLevelLabel">核心防守</span>
          <b>${fmtLv(lv.defend.val)}</b>
          <small>${defendMeta}</small>
        </div>
        <div class="heroLevelSide">
          <div class="heroLevelMini heroLevelResist">
            <span>上方压力</span>
            <b>${fmtLv(lv.resist.val)}</b>
            <small>${resistGap}</small>
          </div>
          <div class="heroLevelMini heroLevelSupport">
            <span>次级支撑</span>
            <b>${fmtLv(lv.nextSupport.val)}</b>
            <small>${supportMeta}</small>
          </div>
        </div>
      </div>

      <div class="heroSectionHead heroActionHead"><b>离场条件</b></div>
      <div class="heroTriggers">
        <div class="heroTrigger heroTriggerProfit">
          <b class="heroTriggerLabel">止盈</b>
          <p>${profitText}</p>
        </div>
        <div class="heroTrigger heroTriggerStop">
          <b class="heroTriggerLabel">止损</b>
          <p>${stopText}</p>
        </div>
      </div>

      <details class="heroMore">
        <summary><span>更多诊断依据</span><i aria-hidden="true"></i></summary>
        <div class="heroMoreBody">
          <div class="heroMoreSection"><div class="heroSectionHead"><b>四维体检</b></div><div class="heroEvidence">${compactPillars}</div></div>
          <div class="heroMoreSection"><div class="heroSectionHead"><b>多空情景</b></div><div class="heroScenarios">${allScenarios}</div></div>
          ${riskDetails?`<div class="heroMoreSection"><div class="heroSectionHead"><b>风险提示</b></div>${riskDetails}</div>`:''}
          ${histHtml}
        </div>
      </details>`;
    if(!hero.dataset.histBound){
      hero.dataset.histBound='1';
      hero.addEventListener('toggle',e=>{if(e.target&&e.target.classList&&e.target.classList.contains('heroHist'))st.heroHistOpen=e.target.open;},true);
    }
  }
  /* ---- 详细卡：折叠区已从前端移除，这里仅在隐藏容器里保留 DOM，避免旧代码空指针 ---- */
  if(el)el.innerHTML=`
    <div class="sigTop"><span>${K.d} · 五图综合判断详细${isMinutePeriod()?'（'+escapeHTML(label)+'）':''}</span>${prov?`<span class="badge" style="color:var(--orange)">${isMinutePeriod()?'本根未走完':'盘中临时'}</span>`:''}</div>
    <div class="sigHero">
      <div class="sigAct" style="color:${col}">${escapeHTML(d.act)}</div>
      <div class="sigVerdict">${escapeHTML(d.headline)}</div>
      <div class="sigChips"><span class="sigChip" style="color:${col}">${escapeHTML(d.stance)}</span><span class="sigChip">${escapeHTML(d.coverageText)}</span></div>
    </div>
    <div class="scorePanel">
      <div class="scoreReadout"><div><strong style="color:${scoreColor}">${d.score}</strong><span>/ 100　综合方向分</span></div><b style="color:${consistencyTone}">${escapeHTML(d.agreementLabel)}</b></div>
      <div class="scoreMeter" role="img" aria-label="综合方向分 ${d.score} 分"><i class="scoreBear"></i><i class="scoreNeutral"></i><i class="scoreBull"></i><b style="left:clamp(3px,${scorePct}%,calc(100% - 3px));--marker:${scoreColor}"></b></div>
      <div class="scoreAxis"><span>偏空</span><span>均衡 · 50</span><span>偏多</span></div>
      <div class="scoreVotes"><span>${escapeHTML(d.voteText)}</span><span>同向 ${Math.max(d.bulls,d.bears)}/${d.availableCount||0}</span></div>
    </div>
    <div class="planCard">
      <div class="planHead"><span>策略参考</span><b style="color:${col}">${escapeHTML(d.plan.action)}</b></div>
      <div class="planSub">${escapeHTML(d.plan.pos)}</div>
      <div class="planGrid">
        <div><span>结构支撑</span><b>${escapeHTML(d.plan.entry)}</b></div>
        <div><span>失效参考</span>${planCell(d.plan.stop,'var(--green)')}</div>
        <div><span>上方参考</span>${planCell(d.plan.target,'var(--red)')}</div>
      </div>
      <div class="planNote">${escapeHTML(d.plan.note)}</div>
    </div>
    <div class="sectionTitle" style="margin-top:14px"><span>五图因子拆解</span><span class="muted tiny">贡献分 · 权重</span></div>
    <div class="paneList">${panes}</div>
    <div class="riskBox"><b>风险 / 证伪</b><ul>${risks}</ul></div>
    <div class="sigLast">最近信号：${last}</div>
    <div class="note">模型说明：总分是五因子规则加权后的方向倾向，不是上涨概率、胜率或收益预测；尚未经过本项目的历史样本外回测。缺失因子不会按中性处理，而是从可用权重中剔除并单独提示。</div>`;
}
/* 分钟周期下右侧的降级说明：阶段诊断 / 资金流 / 筹码都是日频概念，
   这里不给结论，只交代清楚为什么，以及分钟视图下还能看什么。 */
function renderMinuteNotice(){
  const K=st.k,i=st.hov!=null?clamp(st.hov,0,K.length-1):(st.sel?.[1]??K.length-1),k=K[i]||K[K.length-1]||{};
  const ind=st.ind,label=periodLabel();
  // 证据卡与图鉴是按日线 metrics 生成的，分钟周期必须清空，否则会残留上一只股票的日线内容
  if($('ev'))$('ev').innerHTML='';
  if($('lib'))$('lib').innerHTML='';
  const cell=(k2,v2,sub)=>`<div class="metric"><div class="k">${k2}</div><div class="v">${v2}</div><div class="sub">${sub}</div></div>`;
  const kv=ind?.kdjK?.[i],dv=ind?.kdjD?.[i],jv=Number.isFinite(kv)&&Number.isFinite(dv)?3*kv-2*dv:NaN;
  const vm=ind?.volMA5?.[i];
  $('stageCard').innerHTML=`
    <div class="cardHead"><h2>阶段诊断 · 仅日线支持</h2><span class="badge">${escapeHTML(label)}</span></div>
    <div class="note">当前是 <b>${escapeHTML(label)}</b> 视图，已取到 ${K.length} 根。阶段评分、资金流、筹码分布都建立在「日」这个时间单位上（筹码按日换手率衰减、资金流按日汇总），分钟周期没有对应口径，所以这里不生成结论——避免给出看起来合理、其实对不上的判断。</div>
    <div class="note">分钟视图下可用：K 线、MA5/10/20/60、成交量、波段信号灯、MACD 与 BOLL(20,2)。切回「日K」即可恢复完整诊断。</div>`;
  $('indicatorCard').innerHTML=`
    <div class="cardHead"><h2>${escapeHTML(label)}指标快照</h2><span class="badge">${escapeHTML(k.d||'')}</span></div>
    <div class="metrics">
      ${cell('K 值',fmt(kv),'KDJ(9,3,3)')}
      ${cell('D 值',fmt(dv),'KDJ(9,3,3)')}
      ${cell('J 值',fmt(jv),'3K − 2D')}
      ${cell('量 / 5 周期均量',Number.isFinite(vm)&&vm>0?((k.v||0)/vm).toFixed(2)+'×':'—','VOL / MA(VOL,5)')}
    </div>
    <div class="note">以上按 ${escapeHTML(label)} 的 ${K.length} 根计算，与日线数值不可直接对比：5 分钟图的 KDJ(9) 只覆盖最近 45 分钟。</div>`;
}
function render(){
  if(isMinutePeriod()){renderSignalCard();renderMinuteNotice();return;}
  renderSignalCard();renderStageDetail();
}
function analyze(auto=true){
  st.m=null;
  render();draw();
}
