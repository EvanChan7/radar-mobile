/* ============================================================
 * chip_lab · loader
 * 文件：src/js/08-loader.js
 * 职责：加载编排
 * 依赖：全部模块。load()：在线优先 → 失败回退本地缓存 → 都没有才报错
 * 导出（全局）：load
 * 说明：classic script 共享全局作用域，跨文件符号在「调用时」求值；
 *       编号即加载顺序，新增模块请同步修改 index.html 的 script 列表。
 * ============================================================ */
'use strict';
/* ===== 加载主流程：在线优先 → 失败回退本地缓存 → 都没有才报错 ===== */
/* 缓存兜底优先，但不能丢掉「上游为什么失败」：直接返回 cacheResult 的 reason 会让界面
   统一显示成「本地缓存没有记录」，把真正的限流信息掩盖掉，用户只会反复点重试。 */
function keepUpstreamReason(cached,upstreamReason){
  if(cached.status==='fulfilled')return cached;
  return {status:'rejected',reason:upstreamReason||cached.reason};
}
async function load(code){
  code=String(code||'').trim();if(!/^\d{6}$/.test(code))return;
  /* 右侧首屏现在是选股面板，「正在读取…」不再有地方显示，
     所以加载反馈改由主图顶部的进度条承担；异常分支会把详细数据自动展开。 */
  setChartLoading(true);
  try{
  const requestId=(st.loadId||0)+1;st.loadId=requestId;
  const period=st.period||'day',minute=period!=='day',pLabel=PERIOD_LABEL[period]||'日K';
  st.code=code;st.flowRows=[];st.flowMap=new Map();st.flowError='';st.flowSource='';st.flowStatus='loading';
  st.flowPartial=false;st.flowPartialNote='';st.klineError='';st.klineSource='';st.klineFromCache=false;st.flowFromCache=false;
  st.klineDegraded=false;st.klineNote='';
  // 名称先取本地已知的（查询历史 / 自选），避免自选按钮的提示语是「600779 600779」
  st.name=watchlist[code]?.name||favlist[code]?.name||'';
  const nm0=$('nm');if(nm0)nm0.textContent=code;
  updateFavBtn();renderFavCard();
  const hero0=$('heroBody');
  if(hero0){
    const marioSVG=`<svg class="marioSprite" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">
      <rect x="4" y="0" width="6" height="1" fill="#ff453a"/>
      <rect x="3" y="1" width="9" height="1" fill="#ff453a"/>
      <rect x="3" y="2" width="3" height="1" fill="#8b4513"/><rect x="6" y="2" width="3" height="1" fill="#ffcc99"/><rect x="9" y="2" width="1" height="1" fill="#1c1c1e"/><rect x="10" y="2" width="1" height="1" fill="#ffcc99"/>
      <rect x="2" y="3" width="1" height="2" fill="#8b4513"/><rect x="3" y="3" width="1" height="1" fill="#ffcc99"/><rect x="4" y="3" width="1" height="2" fill="#8b4513"/><rect x="5" y="3" width="4" height="1" fill="#ffcc99"/><rect x="9" y="3" width="1" height="1" fill="#1c1c1e"/><rect x="10" y="3" width="3" height="1" fill="#ffcc99"/>
      <rect x="2" y="4" width="1" height="1" fill="#8b4513"/><rect x="3" y="4" width="1" height="1" fill="#ffcc99"/><rect x="5" y="4" width="4" height="1" fill="#ffcc99"/><rect x="9" y="4" width="4" height="1" fill="#ffcc99"/>
      <rect x="3" y="5" width="5" height="1" fill="#ffcc99"/><rect x="8" y="5" width="4" height="1" fill="#3a2010"/>
      <rect x="4" y="6" width="7" height="1" fill="#ffcc99"/>
      <rect x="3" y="7" width="8" height="1" fill="#ff453a"/><rect x="5" y="7" width="1" height="3" fill="#0a84ff"/><rect x="9" y="7" width="1" height="3" fill="#0a84ff"/>
      <rect x="2" y="8" width="10" height="1" fill="#ff453a"/><rect x="5" y="8" width="5" height="2" fill="#0a84ff"/>
      <rect x="5" y="9" width="1" height="1" fill="#ffd60a"/><rect x="9" y="9" width="1" height="1" fill="#ffd60a"/>
      <rect x="4" y="10" width="7" height="2" fill="#0a84ff"/>
      <g class="poseA">
        <rect x="1" y="9" width="2" height="2" fill="#ffcc99"/><rect x="12" y="8" width="2" height="2" fill="#ffcc99"/>
        <rect x="3" y="12" width="3" height="2" fill="#0a84ff"/><rect x="9" y="12" width="3" height="1" fill="#0a84ff"/>
        <rect x="2" y="14" width="4" height="2" fill="#8b4513"/><rect x="10" y="13" width="4" height="2" fill="#8b4513"/>
      </g>
      <g class="poseB">
        <rect x="2" y="8" width="2" height="2" fill="#ffcc99"/><rect x="11" y="10" width="2" height="2" fill="#ffcc99"/>
        <rect x="4" y="12" width="3" height="2" fill="#0a84ff"/><rect x="8" y="12" width="3" height="2" fill="#0a84ff"/>
        <rect x="4" y="14" width="3" height="2" fill="#8b4513"/><rect x="8" y="14" width="4" height="2" fill="#8b4513"/>
      </g>
    </svg>`;
    const mushSVG=`<svg class="marioObs marioMush" viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">
      <rect x="3" y="1" width="6" height="1" fill="#ff453a"/><rect x="1" y="2" width="10" height="4" fill="#ff453a"/>
      <rect x="3" y="2" width="2" height="2" fill="#fff"/><rect x="7" y="3" width="2" height="2" fill="#fff"/><rect x="5" y="5" width="2" height="1" fill="#fff"/>
      <rect x="2" y="6" width="8" height="1" fill="#ff453a"/>
      <rect x="3" y="7" width="6" height="4" fill="#f5e1c0"/>
      <rect x="4" y="8" width="1" height="2" fill="#1c1c1e"/><rect x="7" y="8" width="1" height="2" fill="#1c1c1e"/>
    </svg>`;
    const pipeSVG=`<svg class="marioPipe" viewBox="0 0 14 14" shape-rendering="crispEdges" aria-hidden="true">
      <rect x="0" y="0" width="14" height="4" fill="#30d158"/><rect x="1" y="1" width="2" height="2" fill="#6ee787"/><rect x="11" y="1" width="2" height="2" fill="#1e8e3e"/>
      <rect x="1" y="4" width="12" height="1" fill="#1e8e3e"/>
      <rect x="2" y="5" width="10" height="9" fill="#30d158"/><rect x="3" y="5" width="2" height="9" fill="#6ee787"/><rect x="10" y="5" width="2" height="9" fill="#1e8e3e"/>
    </svg>`;
    const plantSVG=`<svg class="marioPlant" viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">
      <rect x="5" y="7" width="2" height="5" fill="#30d158"/>
      <rect x="2" y="1" width="8" height="6" fill="#ff453a"/>
      <rect x="4" y="0" width="4" height="1" fill="#fff"/><rect x="3" y="2" width="2" height="1" fill="#fff"/><rect x="7" y="2" width="2" height="1" fill="#fff"/>
      <rect x="3" y="4" width="1" height="1" fill="#fff"/><rect x="8" y="4" width="1" height="1" fill="#fff"/>
    </svg>`;
    const blockSVG=`<svg class="marioObs marioBlock" viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">
      <rect x="0" y="0" width="12" height="12" fill="#ff9f0a"/>
      <rect x="1" y="1" width="10" height="10" fill="#ffd60a"/>
      <rect x="4" y="3" width="4" height="1" fill="#6e3b00"/><rect x="7" y="4" width="1" height="2" fill="#6e3b00"/>
      <rect x="5" y="6" width="2" height="1" fill="#6e3b00"/><rect x="5" y="8" width="2" height="1" fill="#6e3b00"/>
    </svg>`;
    const coinSVG=`<svg class="marioCoin" viewBox="0 0 8 10" shape-rendering="crispEdges" aria-hidden="true">
      <rect x="2" y="0" width="4" height="10" fill="#ffd60a"/><rect x="1" y="2" width="6" height="6" fill="#ffd60a"/>
      <rect x="3" y="2" width="2" height="6" fill="#fff3b0"/>
    </svg>`;
    hero0.innerHTML=`<div class="heroTop"><div class="heroStock"><div class="heroName">${escapeHTML(st.name||code)}</div><div class="heroCode">${escapeHTML(code)}</div></div></div><div class="marioLoader"><div class="marioStage"><div class="marioGround"></div><div class="marioProg"></div>${mushSVG}<div class="marioObs marioPipeWrap">${plantSVG}${pipeSVG}</div>${blockSVG}${coinSVG}<div class="marioRunner"><div class="marioJump">${marioSVG}</div></div></div><div class="marioStatus">${offlineMode?'读取本地缓存中…':'加载行情中…'}</div></div>`;
  }
  if(minute){
    st.flowStatus='na';
    $('res').innerHTML=`<div id="empty">正在读取 ${escapeHTML(code)} 的 ${pLabel} 行情…</div>`;
    $('flowCard').innerHTML=`<div class="cardHead"><h2>资金结构 · 东方财富</h2><span class="badge">仅日线</span></div><div class="note">资金流是日频数据，${pLabel} 视图不提供。</div>`;
  }else{
    $('res').innerHTML=`<div id="empty">${offlineMode?'正在读取本地缓存…':'正在从东方财富读取日K与资金流数据…'}</div>`;
    $('flowCard').innerHTML='<div class="cardHead"><h2>资金结构 · 东方财富</h2><span class="badge">连接中</span></div><div class="note">正在拉取历史资金流…</div>';
  }
  updateSourceBadge();

  let kr,fr;
  if(minute){
    // 分钟周期只做看图：不请求资金流，也不读写本地缓存——分钟数据时效性强，缓存价值很低，
    // 而且同一只股票的日线缓存会被挤掉。资金流状态置 na，由 render() 显示「仅日线支持」。
    const r=await Promise.allSettled([fetchKlineWithFallback(code,period)]);
    kr=r[0];
    fr={status:'rejected',reason:new Error('资金流为日频数据，'+pLabel+' 视图不提供')};
  }else if(offlineMode){
    kr=cacheResult('kline',code);fr=cacheResult('flow',code);
  }else{
    // 日K 走多源：东财优先，被限流时自动切腾讯备用源（07b-source.js）
    let idxRes;
    [kr,fr,idxRes]=await Promise.allSettled([
      fetchKlineWithFallback(code,period),
      fetchEastmoneyFlow(code),
      typeof fetchIndexKline==='function'?fetchIndexKline('day').catch(()=>null):Promise.resolve(null)
    ]);
    if(idxRes.status==='fulfilled'&&idxRes.value)st.indexMap=idxRes.value;
    // 在线成功即落缓存；任一路失败则用缓存兜底（允许使用过期数据，界面会标注）
    if(kr.status==='fulfilled')cacheSet('kline',code,kr.value);
    if(fr.status==='fulfilled')cacheSet('flow',code,fr.value);
    if(kr.status==='rejected')kr=keepUpstreamReason(cacheResult('kline',code),kr.reason);
    if(fr.status==='rejected')fr=keepUpstreamReason(cacheResult('flow',code),fr.reason);
  }
  if(requestId!==st.loadId)return;

  let raw=null;
  if(kr.status==='fulfilled'){
    raw=kr.value;st.klineFromCache=!!kr.value.fromCache;
    st.klineAt=st.klineFromCache?(Number(kr.value.cachedAt)||0):Date.now();   // 行情实际拉取时刻：14:57 记录只认「之后新拉的」
    if(st.klineFromCache){
      st.klineSource=`本地缓存 · 数据截至 ${fmtTime(kr.value.cachedAt)}`;
      st.klineDegraded=false;st.klineNote='';
    }else{
      st.klineSource=kr.value.source||'东财在线 · 历史日K';
      st.klineDegraded=!!kr.value.degraded;
      st.klineNote=kr.value.note||'';
    }
  }
  if(!raw){
    // 两个源都失败才会到这里：把「上游限流」和「真没数据」分开讲，否则用户只会反复刷新
    const reason=String(kr.reason?.message||'K线接口无数据');
    const limited=/拒绝连接|限流|熔断|暂停请求|Failed to fetch|超时/.test(reason);
    const head=limited?'行情数据获取失败 · 上游限流':'行情数据获取失败';
    const advice=limited
      ? `东财与腾讯两个${pLabel}源都没能取到数据，且失败发生在网络层（连接被上游直接断开），通常是你当前的出口 IP 短时间内请求过多被东财限流。处理方式：① 换一个网络（手机热点最有效，IP 一变即恢复）；② 等待 10 分钟到数小时不等；③ 若本机缓存里有该股票的日K，切回「日K」并打开离线模式仍可复盘。`
      : `两个${pLabel}源都没返回有效数据。请确认代码是否正确、该股是否已停牌退市，或稍后重试。`;
    st.flowError=fr.status==='rejected'?(fr.reason?.message||'资金流获取失败'):'K线不可用';
    const hero=$('heroBody');
    if(hero)hero.innerHTML=`<div class="heroTop"><div class="heroStock"><div class="heroName">${escapeHTML(st.name||code)}</div><div class="heroCode">${escapeHTML(code)}</div></div></div><div class="heroAct" style="color:var(--red);font-size:20px">${escapeHTML(head)}</div><div class="heroHeadline">${escapeHTML(reason)}</div><div class="heroProv">${escapeHTML(advice)}</div>`;
    $('res').innerHTML=`<h2>${escapeHTML(head)}</h2><div class="note">${escapeHTML(reason)}</div><div class="callout">${escapeHTML(advice)}</div><div class="callout"><a style="color:var(--blue)" target="_blank" rel="noopener" href="https://data.eastmoney.com/zjlx/${code}.html">打开东方财富资金流页面 ↗</a></div>`;
    $('ev').innerHTML='';$('lib').innerHTML='';updateSourceBadge('error');renderFlowCard(null);openDetail();
    $('indicatorCard').innerHTML=`<div class="cardHead"><h2>通达信综合指标</h2><span class="badge">无行情</span></div><div class="note">指标依赖 ${pLabel} 的 OHLCV；行情未获取成功，因此无法计算。请检查接口、网络或切换回日K。</div>`;
    return;
  }
  if(!minute&&typeof loadDarkCache==='function')st.darkMap=loadDarkCache(code);
  try{build(raw);}catch(e){
    const hero=$('heroBody');
    if(hero)hero.innerHTML=`<div class="heroTop"><div class="heroStock"><div class="heroName">${escapeHTML(st.name||code)}</div><div class="heroCode">${escapeHTML(code)}</div></div></div><div class="heroAct" style="color:var(--red);font-size:20px">K线解析失败</div><div class="heroHeadline">${escapeHTML(e.message)}</div>`;
    $('res').innerHTML=`<h2>K线解析失败</h2><div class="note">${escapeHTML(e.message)}</div>`;updateSourceBadge('error');return;
  }
  if(fr.status==='fulfilled'){
    st.flowRows=fr.value.rows;st.flowSource=fr.value.source;
    st.flowPartial=!!fr.value.partial;st.flowPartialNote=fr.value.partialNote||'';
    st.flowOnlyToday=!!fr.value.onlyToday;
    st.flowFromCache=!!fr.value.fromCache;
    if(st.flowFromCache)st.flowSource+=` · 本地缓存 ${fmtTime(fr.value.cachedAt)}`;
    st.flowRows.forEach(r=>st.flowMap.set(r.date,r));st.flowStatus='ready';
    if(typeof calcJcdyNetBuy==='function')st.jcdyNetBuy=calcJcdyNetBuy(st.k,st.flowMap,st.darkMap);
    if(typeof calcCumNetBuy==='function')st.jcdyCumNetBuy=calcCumNetBuy(st.k,st.flowMap,st.darkMap);
  }else{
    // 分钟周期本来就不请求资金流，状态保持 na，不要标成 error（否则徽标会显示「获取失败」）
    st.flowStatus=minute?'na':'error';
    st.flowError=fr.reason?.message||'资金流接口请求失败';
  }
  rememberStock(code,raw.name||'');
  st.v=null;st.hov=null;st.stage='neutral';
  const nm=$('nm');if(nm)nm.textContent=(raw.name||code)+' '+code;
  st.name=raw.name||st.name;
  updateFavBtn();
  updateSourceBadge();
  try{
    // 手机默认视野＝近 3 个月（约 60 根日 K）；分钟周期保持 200 根
    setView(minute?200:60);
    analyze();
    if(!minute&&!offlineMode&&typeof fetchDarkHistory==='function'){
      const dates=st.k.slice(-120).map(k=>k.d.slice(0,10));
      fetchDarkHistory(code,dates,map=>{
        if(requestId!==st.loadId)return;
        st.darkMap=map;
        if(typeof calcJcdyNetBuy==='function')st.jcdyNetBuy=calcJcdyNetBuy(st.k,st.flowMap,st.darkMap);
        if(typeof calcCumNetBuy==='function')st.jcdyCumNetBuy=calcCumNetBuy(st.k,st.flowMap,st.darkMap);
        requestDraw();
      });
    }
  }
  catch(e){
    // 兜底：渲染/计算抛错时必须给出可见反馈，否则用户无法判断发生了什么
    console.error('[chip_lab] 渲染失败',e);
    openDetail();
    const hero=$('heroBody');
    if(hero)hero.innerHTML=`<div class="heroTop"><div class="heroStock"><div class="heroName">${escapeHTML(st.name||code)}</div><div class="heroCode">${escapeHTML(code)}</div></div></div><div class="heroAct" style="color:var(--red);font-size:20px">界面计算出错</div><div class="heroHeadline">${escapeHTML(e.message)}</div>`;
    $('res').innerHTML=`<div class="sigTop">${escapeHTML(code)} · 渲染失败</div><div class="sigAct" style="color:var(--red)">界面计算出错</div><div class="sigLast">${pLabel} 已取到 ${st.k.length} 根，但前端计算或绘制中断：${escapeHTML(e.message)}</div><div class="sigLast">可点顶栏「数据源 → 清除本地缓存」后重试一次。</div>`;
    return;
  }
  // 降级说明放在结论卡内：数据换了源，口径必须当场交代
  if(st.klineNote){
    const hero=$('heroBody');
    if(hero)hero.insertAdjacentHTML('beforeend',`<div class="heroProv" style="margin-top:8px">${escapeHTML(st.klineNote)}</div>`);
    const tip=$('res');
    if(tip)tip.insertAdjacentHTML('afterbegin',`<div class="callout" style="border-left:3px solid #ffd60a;margin-bottom:12px"><strong style="color:#ffd60a">数据源已降级到备用源</strong><br>${escapeHTML(st.klineNote)}</div>`);
  }
  }finally{setChartLoading(false);}
}
