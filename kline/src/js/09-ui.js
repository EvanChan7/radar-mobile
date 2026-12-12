/* ============================================================
 * chip_lab · ui
 * 文件：src/js/09-ui.js
 * 职责：交互绑定
 * 依赖：全部模块。顶栏 / 画布 / 搜索联想（代码·名称·拼音）/ 数据源徽标面板 / 离线模式与清缓存事件 / 存档导出导入
 * 导出（全局）：cv, pointIndex, endDrag, q, drawDropdown, updateSourceBadge, storePlaceText, renderSrcPanel, exportStoreFile, importStoreFile, switchPeriod, setMainMode, updateFavBtn, renderFavCard, switchFav, setFavDock, favDockOpen
 * 说明：classic script 共享全局作用域，跨文件符号在「调用时」求值；
 *       编号即加载顺序，新增模块请同步修改 index.html 的 script 列表。
 * ============================================================ */
'use strict';
/* ===== 周期切换：日K / 5 / 15 / 30 / 60 分钟 =====
   分钟周期只做「看图」，视野可以用滚轮、双指缩放与单指滑动自由调整。 */
function switchPeriod(p){
  if(!PERIODS.includes(p)||st.period===p)return;
  st.period=p;
  syncSelectLabels();
  const minute=p!=='day';
  // 换周期等于换了一套 K 线：旧的视野、悬停全部作废，交给 load() 重新初始化
  st.v=null;st.hov=null;st.m=null;
  if(st.code)load(st.code);
}
/* ===== 主图口径切换：智眼 / 慧眼 / 长盈 / 均线 / 布林BBI ===== */
const MAIN_MODES=['huiyan','zhiyan','changying','simple','bbi'];
function setMainMode(m,persist=true){
  if(!MAIN_MODES.includes(m))return;
  st.mainMode=m;
  syncSelectLabels();
  if(persist){
    store.set('settings:mainMode',m);
    if(typeof markUserField==='function')markUserField('mainMode',m);
  }
  requestDraw();
}
/* ===== 手机版：主图口径 / 周期 下拉 =====
   两个下拉共用一套开合逻辑：互斥、点外面收起、Esc 收起；
   与搜索 / 自选浮层也互斥，避免菜单被贴底面板盖住。 */
const SELECT_PAIRS=[['modeSel','modeSelVal'],['periodSel','periodSelVal']];
function closeSelects(except){
  SELECT_PAIRS.forEach(([id])=>{
    const el=$(id);if(!el||el===except)return;
    el.classList.remove('open');
    const btn=el.querySelector('.mSelectBtn');
    if(btn)btn.setAttribute('aria-expanded','false');
    const menu=el.querySelector('.mSelectMenu');
    if(menu)menu.hidden=true;
  });
}
/* 触发器文字 + 菜单选中态统一由 st 推导，避免两处状态各写各的 */
function syncSelectLabels(){
  const mv={huiyan:'慧眼',zhiyan:'智眼',changying:'长盈',simple:'均线',bbi:'布林BBI'}[st.mainMode]||'智眼';
  const pv={day:'日K',m5:'5分',m15:'15分',m30:'30分',m60:'60分'}[st.period]||'日K';
  const m=$('modeSelVal'),p=$('periodSelVal');
  if(m)m.textContent=mv;
  if(p)p.textContent=pv;
  document.querySelectorAll('#gm button').forEach(x=>{
    const on=x.dataset.m===st.mainMode;
    x.classList.toggle('on',on);x.setAttribute('aria-selected',String(on));
  });
  document.querySelectorAll('#gp button').forEach(x=>{
    const on=x.dataset.p===st.period;
    x.classList.toggle('on',on);x.setAttribute('aria-selected',String(on));
  });
}
SELECT_PAIRS.forEach(([id])=>{
  const el=$(id);if(!el)return;
  const btn=el.querySelector('.mSelectBtn'),menu=el.querySelector('.mSelectMenu');
  btn.addEventListener('click',e=>{
    e.stopPropagation();
    const willOpen=!el.classList.contains('open');
    closeSelects(el);
    setSearchOpen(false);setFavDock(false);   // 打开下拉时先收起浮层
    el.classList.toggle('open',willOpen);
    btn.setAttribute('aria-expanded',String(willOpen));
    if(menu)menu.hidden=!willOpen;
  });
});
document.addEventListener('click',e=>{if(!e.target.closest('.mSelect'))closeSelects();});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeSelects();});
syncSelectLabels();   // 启动态：默认日K 不会触发 switchPeriod，这里补一次标签
/* 控件已从顶栏移入图表卡片头部（#chartHead），事件委托跟着搬过去。
   下拉菜单项也在这个子树里，选中后统一收起菜单。 */
$('chartHead').addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.id==='chipToggle'){
    st.chipOn=st.chipOn===false;               // 手机版默认为 false（关闭）
    b.setAttribute('aria-pressed',String(st.chipOn));
    b.classList.toggle('on',!!st.chipOn);
    const chipVal=st.chipOn?'1':'0';
    store.set('settings:chipOn',chipVal);
    if(typeof markUserField==='function')markUserField('chipOn',chipVal);
    closeSelects();
    requestDraw();
    return;
  }
  if(b.id==='subEditBtn'){
    closeSelects();
    openSubEditor();
    return;
  }
  if(b.dataset.p){switchPeriod(b.dataset.p);closeSelects();}
  if(b.dataset.v)setView(Number(b.dataset.v));
  if(b.dataset.m){setMainMode(b.dataset.m);closeSelects();}
});
/* ===== 手机版：四个副图常驻 =====
   切换会破坏「量价 + 指标 + 结构」的横向对照，所以不再提供副图切换控件，
   版面分配见 06-chart.js 的 MOBILE 分支。 */
$('stageCard').addEventListener('click',e=>{const r=e.target.closest('[data-stage]');if(r){st.stage=r.dataset.stage;render();}});
$('flowCard').addEventListener('click',e=>{if(e.target.closest('[data-refresh-flow]')&&st.code)load(st.code);});
const cv=$('cv');let drag=null;
function pointIndex(e){if(!st.g)return null;const rect=cv.getBoundingClientRect(),x=e.clientX-rect.left,q=st.g;if(x>q.kx+2||x<q.L-4)return null;return clamp(Math.floor((x-q.L)/q.bw)+q.v0,q.v0,q.v1);}
/* ===== 手机双指缩放视野（pinch）=====
   之前用 Pointer Events 实现，在 iOS Safari 上会被系统的「双指缩放页面」抢走手势，
   表现就是怎么捏都没反应。这里改为直接监听 Touch Events，并在 touchmove 里
   preventDefault() 明确接管；配合 CSS 的 touch-action:pan-y，纵向仍能正常滚页。
   规则：两指张开→可见 K 线变少（放大）；捏合→变多（缩小）；以两指中点为锚点。 */
let touchPinch=null;
function beginPinch(a,b){
  const d=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
  const mx=(a.clientX+b.clientX)/2;
  let anchor=null;
  if(st.v&&st.g&&st.k.length){
    const rect=cv.getBoundingClientRect(),q=st.g;
    anchor=clamp(Math.floor((mx-rect.left-q.L)/q.bw)+q.v0,q.v0,q.v1);
  }
  const n=st.k.length;
  touchPinch={
    d0:Math.max(1,d),
    count0:st.v?st.v[1]-st.v[0]+1:Math.min(60,n||60),
    start0:st.v?st.v[0]:0,
    anchor:anchor!=null?anchor:(st.v?st.v[1]:Math.max(0,n-1))
  };
  drag=null;
}
function movePinch(a,b){
  if(!touchPinch||!st.v||!st.g)return;
  const d=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
  const n=st.k.length;
  const scale=clamp(touchPinch.d0/Math.max(1,d),.2,5);
  const count=clamp(Math.round(touchPinch.count0*scale),Math.min(15,n),n);
  const frac=(touchPinch.anchor-touchPinch.start0)/Math.max(1,touchPinch.count0-1);
  const start=clamp(Math.round(touchPinch.anchor-frac*(count-1)),0,Math.max(0,n-count));
  const next=[start,start+count-1];
  if(next[0]!==st.v[0]||next[1]!==st.v[1]){st.v=next;requestDraw();}
}
/* ===== 手机单指手势 =====
   按「第一段位移的方向 / 是否长按」决定意图，互不抢手势：
   · 横向滑动      → 平移 K 线（松手带惯性）
   · 纵向滑动      → 交给页面滚动（touch-action:pan-y）
   · 长按 0.3 秒   → 十字光标，手指左右拖动逐根读数（带轻微震动）
   · 点一下        → 在该根 K 线上显示 / 收起十字光标
   十字光标之外一律不 preventDefault，所以不会把整页滚动锁死。 */
let tp=null,inertia=0;
function stopInertia(){if(inertia){cancelAnimationFrame(inertia);inertia=0;}}
function panTo(startIdx){
  if(!st.v)return false;
  const n=st.k.length,w=st.v[1]-st.v[0],start=clamp(startIdx,0,Math.max(0,n-1-w));
  if(start===st.v[0])return false;
  st.v=[start,start+w];requestDraw();return true;
}
cv.addEventListener('touchstart',e=>{
  stopInertia();
  if(e.touches.length>=2){if(tp){clearTimeout(tp.timer);tp=null;}beginPinch(e.touches[0],e.touches[1]);return;}
  if(e.touches.length!==1||touchPinch)return;
  const t=e.touches[0];
  tp={x0:t.clientX,y0:t.clientY,mode:'wait',start:st.v?st.v[0]:0,hist:[[performance.now(),t.clientX]],
      t0:performance.now()};
  tp.timer=setTimeout(()=>{
    if(!tp||tp.mode!=='wait')return;
    tp.mode='scrub';st.hov=pointIndex(t);requestDraw();
    try{navigator.vibrate&&navigator.vibrate(8);}catch(_){}
  },300);
},{passive:true});
cv.addEventListener('touchmove',e=>{
  if(e.touches.length>=2&&touchPinch){e.preventDefault();movePinch(e.touches[0],e.touches[1]);return;}
  if(!tp||e.touches.length!==1||touchPinch)return;
  const t=e.touches[0],dx=t.clientX-tp.x0,dy=t.clientY-tp.y0;
  if(tp.mode==='wait'&&(Math.abs(dx)>8||Math.abs(dy)>8)){
    clearTimeout(tp.timer);
    if(Math.abs(dx)>Math.abs(dy)*1.2){
      tp.mode='pan';
      st.hov=null;
    }else tp.mode='scroll';
  }
  if(tp.mode==='pan'){
    e.preventDefault();
    const bw=st.g?.bw||6;
    panTo(Math.round(tp.start-dx/bw));
    const now=performance.now();tp.hist.push([now,t.clientX]);
    while(tp.hist.length>2&&now-tp.hist[0][0]>90)tp.hist.shift();
  }else if(tp.mode==='scrub'){
    e.preventDefault();
    const i=pointIndex(t);
    if(i!=null&&i!==st.hov){st.hov=i;requestDraw();try{navigator.vibrate&&navigator.vibrate(3);}catch(_){}}
  }
},{passive:false});
cv.addEventListener('touchend',e=>{
  if(e.touches.length<2)touchPinch=null;
  if(!tp||e.touches.length)return;
  clearTimeout(tp.timer);
  const m=tp.mode,h=tp.hist;tp=null;
  if(m==='wait'){            // 点按：在该根 K 线上切换十字光标
    const t=e.changedTouches[0],i=pointIndex(t);
    st.hov=(i==null||i===st.hov)?null:i;requestDraw();
  }else if(m==='pan'&&h.length>1&&st.v){
    const a=h[0],b=h[h.length-1],dt=Math.max(1,b[0]-a[0]);
    let vel=-(b[1]-a[1])/dt/(st.g?.bw||6);            // 根 / 毫秒
    if(Math.abs(vel)<.02)return;
    let acc=st.v[0],last=performance.now();
    const step=now=>{
      const f=now-last;last=now;
      acc+=vel*f;vel*=Math.pow(.94,f/16);
      const moved=panTo(Math.round(acc));
      if(Math.abs(vel)>.01&&moved)inertia=requestAnimationFrame(step);else inertia=0;
    };
    inertia=requestAnimationFrame(step);
  }
});
cv.addEventListener('touchcancel',()=>{if(tp)clearTimeout(tp.timer);tp=null;touchPinch=null;});

/* 鼠标仍走 Pointer Events（桌面预览与调试用：悬停读数 + 拖动平移）；触摸完全交给上面的 Touch Events */
cv.addEventListener('pointerdown',e=>{
  if(e.pointerType==='touch'||!st.v||!st.g)return;
  drag={x0:e.clientX,start:st.v[0]};
  try{cv.setPointerCapture(e.pointerId);}catch(_){}
});
cv.addEventListener('pointermove',e=>{
  if(e.pointerType==='touch'||!st.g)return;
  if(drag){
    const bw=st.g.bw||6;
    panTo(Math.round(drag.start-(e.clientX-drag.x0)/bw));
    return;
  }
  const i=pointIndex(e);
  if(i!==st.hov){st.hov=i;requestDraw();}
});
function endDrag(){drag=null;}
cv.addEventListener('pointerup',e=>{if(e.pointerType!=='touch')endDrag();});
cv.addEventListener('pointercancel',e=>{if(e.pointerType!=='touch')endDrag();});
cv.addEventListener('pointerleave',e=>{if(e.pointerType==='touch')return;if(!drag){st.hov=null;requestDraw();}});
/* ===== 滚轮 / 触控板平移 =====
   改为按像素换算：滚动的像素数 → 图表应移动的像素数 → 折成 K 线根数，余数累积到下一次。
   触控板一帧会发多个小 delta，累积后连续跟手；旧实现每个事件固定跳 w/15 根并整图重绘，
   因此在 Mac 触控板上是一跳一跳的。 */
let panAcc=0;
cv.addEventListener('wheel',e=>{
  if(!st.v||!st.g)return;
  const unit=e.deltaMode===1?16:(e.deltaMode===2?cv.clientWidth:1);   // 行 / 页 统一成像素
  const dx=e.deltaX*unit,dy=e.deltaY*unit;
  /* 副图聚焦模式（桌面卡内嵌）：纵向滚动必须留给页面，否则 Mac 触控板上下滑
     全被这里吃掉，看不到下面的副图。横向仍平移 K 线。 */
  const embedSubs=document.documentElement.classList.contains('focus-subs');
  if(embedSubs&&Math.abs(dy)>=Math.abs(dx))return;
  e.preventDefault();
  const delta=Math.abs(dx)>Math.abs(dy)?dx:dy;                        // 横向滑动优先，否则用纵向
  const n=st.k.length,w=st.v[1]-st.v[0],maxStart=Math.max(0,n-1-w);
  if(!maxStart||!delta)return;
  panAcc+=delta/(st.g.bw||1);                                         // 1px ≈ 1/bw 根 K 线
  const step=Math.trunc(panAcc);
  if(!step)return;                                                    // 不足一根，等后续事件累积
  panAcc-=step;
  const start=clamp(st.v[0]+step,0,maxStart);
  if(start!==st.v[0]){st.v=[start,start+w];requestDraw();}
},{passive:false});
if('ResizeObserver'in window)new ResizeObserver(requestDraw).observe($('chartPanel'));else window.addEventListener('resize',requestDraw);
/* ===== 搜索框：代码 / 名称 / 拼音 =====
   输入为空 → 展示最近查询（localStorage 历史）；
   输入关键词 → 先给本地历史匹配，再异步补充东财 suggest 联想（防抖 250ms，过期响应丢弃）；
   支持 ↑↓ 选择、Enter 加载、Esc 关闭；联想不可用时仍可手输 6 位代码。 */
const q=$('q'),dd=$('dd');
let ddItems=[],ddActive=-1,searchTimer=null,searchSeq=0;

function recentItems(){
  return watchEntries().map(([code,v])=>({code,name:v?.name||'',market:''}));
}
function drawDropdown(items,{head='',note=''}={}){
  ddItems=items;ddActive=items.length?0:-1;
  const rows=items.map((x,i)=>{
    const tag=x.market?`<i>${escapeHTML(x.market)}</i>`:'';
    return `<div data-k="${escapeHTML(x.code)}" data-i="${i}" class="${i===ddActive?'active':''}"><span class="ddName">${escapeHTML(x.name||x.code)}</span><span class="ddCode">${escapeHTML(x.code)}${tag}</span></div>`;
  }).join('');
  const headHtml=head?`<div class="ddHead">${escapeHTML(head)}</div>`:'';
  const hint=!items.length&&note?`<div class="ddNote">${escapeHTML(note)}</div>`:'';
  dd.innerHTML=headHtml+rows+hint;
  dd.style.display='block';
}
function hideDropdown(){dd.style.display='none';ddActive=-1;}
function syncParentHistory(){
  if(window.parent&&window.parent!==window){
    try{window.parent.postMessage({type:'kline-history',items:recentItems().slice(0,8)},'*');}catch(e){}
  }
}
function chooseStock(code){
  if(!/^\d{6}$/.test(String(code||'')))return;
  hideDropdown();q.value='';q.blur();setSearchOpen(false);load(code);
  setTimeout(syncParentHistory,600);
}
if(window.parent&&window.parent!==window){
  setTimeout(syncParentHistory,400);
  window.addEventListener('message',e=>{
    if(e&&e.data&&e.data.type==='kline-select-stock'&&e.data.code){
      setFavDock(false);
      chooseStock(e.data.code);
    }
  });
}
function moveActive(step){
  if(dd.style.display!=='block'||!ddItems.length)return;
  ddActive=(ddActive+step+ddItems.length)%ddItems.length;
  dd.querySelectorAll('[data-i]').forEach(el=>el.classList.toggle('active',Number(el.dataset.i)===ddActive));
  const el=dd.querySelector('[data-i].active');if(el)el.scrollIntoView({block:'nearest'});
}
function localMatches(kw){
  const t=kw.toLowerCase();
  return recentItems().filter(x=>(x.code+x.name).toLowerCase().includes(t)).slice(0,8);
}
async function runSearch(kw){
  const seq=++searchSeq;
  try{
    const list=await searchStocks(kw);
    if(seq!==searchSeq||q.value.trim()!==kw)return;      // 已有更新的输入，丢弃过期结果
    const seen=new Set(),merged=[];
    list.forEach(x=>{if(!seen.has(x.code)){seen.add(x.code);merged.push(x);}});
    drawDropdown(merged.slice(0,8),{note:`没有找到与“${kw}”相关的 A 股`});
  }catch(e){
    if(seq!==searchSeq||q.value.trim()!==kw)return;
    drawDropdown(localMatches(kw),{note:'名称联想暂不可用（需联网），可直接输入 6 位代码'});
  }
}
function onSearchInput(){
  const kw=q.value.trim();
  clearTimeout(searchTimer);
  searchSeq++;                                           // 让在途请求失效
  if(!kw){
    const all=recentItems();
    drawDropdown(all.slice(0,8),{head:all.length?'最近查询':'',note:'输入 6 位代码、股票名称或拼音首字母'});
    return;
  }
  const local=localMatches(kw);
  if(/^\d{6}$/.test(kw)&&!local.some(x=>x.code===kw))local.unshift({code:kw,name:'',market:''});
  drawDropdown(local.slice(0,8),{note:'正在按名称搜索…'});
  searchTimer=setTimeout(()=>runSearch(kw),250);
}
q.addEventListener('input',onSearchInput);
q.addEventListener('focus',()=>{if(!q.value.trim())onSearchInput();});
dd.addEventListener('mousedown',e=>{const el=e.target.closest('[data-k]');if(el){e.preventDefault();chooseStock(el.dataset.k);}});
q.addEventListener('keydown',e=>{
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();moveActive(e.key==='ArrowDown'?1:-1);return;}
  if(e.key==='Escape'){hideDropdown();return;}
  if(e.key==='Enter'){
    e.preventDefault();
    const pick=ddItems[ddActive]||ddItems[0];
    if(dd.style.display==='block'&&pick){chooseStock(pick.code);return;}
    const kw=q.value.trim();
    if(/^\d{6}$/.test(kw))chooseStock(kw);
    else if(kw)runSearch(kw);                            // 联想尚未返回时回车，再触发一次
  }
});
q.addEventListener('blur',()=>setTimeout(hideDropdown,140));

/* ===== 手机版：右下角悬浮搜索按钮 =====
   收起时只有一个圆形放大镜；点开才显示输入框并聚焦。选完股 / 点空白处 / Esc 都收回，
   避免搜索框长期占着首屏。桌面版若没有该按钮则原地跳过。 */
const searchFab=$('searchFab'),searchBox=$('searchBox');
function setSearchOpen(on){
  if(!searchFab||!searchBox)return;
  searchFab.setAttribute('aria-expanded',String(!!on));
  searchBox.hidden=!on;
  syncSheetScrim();
  if(on){q.focus();if(!q.value.trim())onSearchInput();}
  else{q.blur();hideDropdown();q.value='';}
}
/* 任一浮层打开时压暗背景；两个都关掉才撤掉遮罩 */
function syncSheetScrim(){
  const any=(searchBox&&!searchBox.hidden)||favDockOpen();
  document.body.classList.toggle('sheetOpen',!!any);
  if(window.parent&&window.parent!==window){
    try{window.parent.postMessage({type:'kline-sheet-open',open:!!any},'*');}catch(e){}
  }
}
/* 键盘弹出时 iOS 不会自动上推 fixed 层：用 visualViewport 把悬浮件整体顶到键盘上方，
   否则输入框会被键盘挡住 —— 这正是「输入框贴底」这个设计的唯一风险点。 */
if(window.visualViewport){
  const dock=$('searchDock'),favDockEl=$('favDock'),fabStack=$('fabStack');
  const syncViewport=()=>{
    const vv=window.visualViewport;
    const lift=Math.max(0,Math.round(window.innerHeight-vv.height-vv.offsetTop));
    const tf=lift?`translateY(${-lift}px)`:'';
    if(dock)dock.style.transform=tf;
    if(favDockEl)favDockEl.style.transform=tf;
    if(fabStack)fabStack.style.transform=tf;
  };
  window.visualViewport.addEventListener('resize',syncViewport);
  window.visualViewport.addEventListener('scroll',syncViewport);
}
if(searchFab){
  searchFab.addEventListener('click',e=>{
    e.stopPropagation();
    const open=searchBox.hidden;
    setFavDock(false);                       // 搜索与自选互斥，避免两个悬浮件叠在一起
    setSearchOpen(open);
  });
  document.addEventListener('click',e=>{
    if(!searchBox.hidden&&!e.target.closest('#searchDock'))setSearchOpen(false);
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!searchBox.hidden)setSearchOpen(false);
  });
}
/* 选股后立即收回搜索框（已并入 chooseStock） */

/* ===== 加载态与详细数据的展开 =====
   换股加载动画统一由诊断卡里的马里奥承担；setChartLoading 仅保留兼容状态，不再绘制进度条。
   openDetail       = 行情失败 / 渲染失败时自动展开折叠区，否则错误信息会藏在里面。 */
function setChartLoading(on){
  const el=document.getElementById('chartPanel');
  if(!el)return;
  el.classList.toggle('is-loading',!!on);
}
function openDetail(){
  /* 手机版已按需求撤掉整个详细数据区，这里保留空实现，
     避免行情失败 / 渲染失败时旧代码因为找不到折叠面板而抛错。 */
  return;
}

/* ===== 数据源徽标 + 详情面板（离线模式开关 / 清缓存） ===== */
function updateSourceBadge(force){
  const el=$('srcBadge');if(!el)return;
  let cls='src-online',text='在线 · 直连';
  if(force==='error'){cls='src-error';text='数据获取失败';}
  else if(offlineMode){cls='src-cache';text='离线 · 本地缓存';}
  else if(st.klineFromCache||st.flowFromCache){cls='src-cache';text='部分使用缓存';}
  else if(st.klineDegraded){cls='src-warn';text='在线 · 备用源';}
  else if(emEndpoints===PROXY){cls='src-proxy';text='在线 · 同源代理';}
  else if(st.flowStatus==='loading')text='连接中…';
  el.className='pill '+cls;el.textContent='数据源：'+text+(isMinutePeriod()?' · '+periodLabel():'');el.title='点击查看数据源详情与缓存设置';
  if($('srcPanel')?.classList.contains('on'))renderSrcPanel();
}
/* 这个页面上的数据到底落在哪儿：硬盘文件（清缓存也不怕）还是只有浏览器 localStorage */
function storePlaceText(){
  if(typeof fileStoreInfo!=='function')return '浏览器 localStorage';
  const f=fileStoreInfo();
  if(!f.usable)return '浏览器 localStorage（双击打开写不了项目文件夹；用 node server.js 起服务后自动改为硬盘存档）';
  if(f.on&&!f.fail)return '项目 <b>data/store.json</b>（硬盘）'+(f.lastAt?'，最近写入 '+fmtTime(f.lastAt):'')+'；localStorage 作为副本';
  if(f.fail)return '浏览器 localStorage（硬盘写入失败 '+f.fail+' 次，检查 server.js 是否还在运行）';
  return '浏览器 localStorage（尚未连上 /api/store）';
}
/* 导出 / 导入：换打开方式（file:// → http://127.0.0.1:8787）时把旧数据搬过来，也当手动备份用 */
function exportStoreFile(){
  if(typeof storeExportDoc!=='function')return;
  const blob=new Blob([JSON.stringify(storeExportDoc(),null,1)],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;
  a.download='chip_lab-存档-'+new Date().toISOString().slice(0,10)+'.json';
  // 这个 <a> 是临时插到 body 上的，它的点击会冒泡到 document 上「点面板外面就关闭」的逻辑，
  // 结果一导出面板就没了。拦在这里，别让下载动作触发 UI 的关闭。
  a.addEventListener('click',ev=>ev.stopPropagation());
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
}
function importStoreFile(file){
  const r=new FileReader();
  r.onload=()=>{
    const res=storeImportDoc(String(r.result||''));
    if(!res.ok){alert('导入失败：'+res.msg);return;}
    alert('导入完成：文件里 '+res.imported+' 项；现存信号存档 '+res.ledger.codes+' 只股票 / '+res.ledger.days+' 个交易日。\n已有数据不会被覆盖，信号存档取并集。');
    renderSrcPanel();updateSourceBadge();
    if(st.code)load(st.code);
  };
  r.onerror=()=>alert('读取文件失败');
  r.readAsText(file);
}
/* ===== 副图管理弹窗（首页展示 1~10 个 + 排序 + 全部指标池） ===== */
function saveSubCharts(){
  try{
    const raw=JSON.stringify(st.subCharts);
    store.set('settings:subCharts',raw);
    if(typeof markUserField==='function')markUserField('subCharts',raw);
  }catch(e){}
  if(typeof syncChartPanelHeight==='function')syncChartPanelHeight();
  requestDraw();
}
function renderSubEditor(){
  const activeEl=$('subActiveList'),allEl=$('subAllList'),cntEl=$('subEditorCount');
  if(!activeEl||!allEl)return;
  const list=st.subCharts,byId=new Map(SUB_CHARTS_CATALOG.map(x=>[x.id,x]));
  if(cntEl)cntEl.textContent=`已选 ${list.length} / 10`;
  activeEl.innerHTML=list.map((id,idx)=>{
    const item=byId.get(id);if(!item)return '';
    const canDel=list.length>1;
    return `<div class="subItem" data-id="${id}">
      <span class="subItemName">${idx+1}. ${item.name}</span>
      <button class="subItemBtn" data-act="up" ${idx===0?'disabled':''} aria-label="上移">↑</button>
      <button class="subItemBtn" data-act="dn" ${idx===list.length-1?'disabled':''} aria-label="下移">↓</button>
      <button class="subItemBtn rem" data-act="rem" ${canDel?'':'disabled'}>移除</button>
    </div>`;
  }).join('');
  const more=SUB_CHARTS_CATALOG.filter(item=>!list.includes(item.id));
  const full=list.length>=10;
  allEl.innerHTML=more.map(item=>`<div class="subItem" data-id="${item.id}">
      <span class="subItemName">${item.name}</span>
      <button class="subItemBtn add" data-act="add" ${full?'disabled':''}>+ 添加</button>
    </div>`).join('');
}
function openSubEditor(){
  const m=$('subEditorMask');if(!m)return;
  renderSubEditor();
  m.classList.add('on');
  m.style.display='flex';
}
function closeSubEditor(){
  const m=$('subEditorMask');if(!m)return;
  m.classList.remove('on');
  m.style.display='none';
}
(function bindSubEditor(){
  const btnOpen=$('subEditBtn');
  if(btnOpen){
    btnOpen.addEventListener('click',e=>{
      e.stopPropagation();
      closeSelects();
      openSubEditor();
    });
  }
  const m=$('subEditorMask');if(!m)return;
  m.addEventListener('click',e=>{
    if(e.target===m){closeSubEditor();return;}
    const btn=e.target.closest('button');if(!btn)return;
    if(btn.id==='subEditorDone'){closeSubEditor();return;}
    if(btn.id==='subEditorReset'){
      st.subCharts=DEFAULT_SUB_CHARTS.slice();
      saveSubCharts();renderSubEditor();return;
    }
    const row=btn.closest('.subItem');if(!row)return;
    const id=row.dataset.id,act=btn.dataset.act,arr=st.subCharts.slice(),idx=arr.indexOf(id);
    if(act==='up'&&idx>0){[arr[idx-1],arr[idx]]=[arr[idx],arr[idx-1]];}
    else if(act==='dn'&&idx>=0&&idx<arr.length-1){[arr[idx],arr[idx+1]]=[arr[idx+1],arr[idx]];}
    else if(act==='rem'&&idx>=0&&arr.length>1){arr.splice(idx,1);}
    else if(act==='add'&&idx<0&&arr.length<10){arr.push(id);}
    else return;
    st.subCharts=arr;saveSubCharts();renderSubEditor();
  });
})();

function renderSrcPanel(){
  const s=cacheStats(),lg=typeof ledgerStats==='function'?ledgerStats():{codes:0,days:0};
  // 熔断中的上游直接列出来：用户看到「备用源」时必须能在这里查到原因和剩余冷却时间
  const brk=[...gateBreakers().entries()].filter(([,v])=>v.until>Date.now())
    .map(([k,v])=>`${k} 暂停 ${Math.ceil((v.until-Date.now())/1000)} 秒`).join('、');
  $('srcPanel').innerHTML=`<h4>数据源详情</h4>
    <div class="srcRow"><b>通道</b><span>${emEndpoints===PROXY?'同源代理 server.js':'浏览器直连东方财富'}</span></div>
    <div class="srcRow"><b>存储位置</b><span>${storePlaceText()}</span></div>
    <div class="srcRow"><b>${escapeHTML(periodLabel())}</b><span>${escapeHTML(st.klineSource||'尚未加载')}</span></div>
    <div class="srcRow"><b>资金流</b><span>${isMinutePeriod()?'日频数据，分钟周期不提供':escapeHTML(st.flowSource||(st.flowError?'不可用：'+st.flowError:'尚未加载'))}</span></div>
    <div class="srcRow"><b>行情缓存</b><span>已关闭 K 线本地缓存，每次实时拉取最新行情</span></div>
    <div class="srcRow"><b>信号存档</b><span>${lg.codes} 只股票 · ${lg.days} 个交易日；已给出的信号只增不减，不会因后续新低被抹掉</span></div>
    ${brk?`<div class="srcRow"><b>限流保护</b><span style="color:#ffd60a">${escapeHTML(brk)}（连续失败后自动停手，冷却结束会自动恢复）</span></div>
      <button type="button" data-reset-gate="1">解除限流保护（换过网络后点这里）</button>`:''}
    <button type="button" data-clear-cache="1">清理残留缓存</button>
    <button type="button" data-clear-ledger="1">清除信号记录（清除后历史信号不会重算，只能从今天起重新记录）</button>
    <button type="button" data-export-store="1">导出存档（存成文件，备份或搬机器）</button>
    <button type="button" data-import-store="1">导入存档（从旧地址或另一台搬过来）</button>
    <input type="file" id="storeFile" accept=".json,application/json" hidden>`;
}
/* 手机版已移除数据源徽标与刷新按钮：下列绑定仅在元素仍存在时挂载，避免空指针。
   保留代码是为了桌面版复用同一份逻辑时无需再改一遍。 */
if($('srcBadge')) $('srcBadge').addEventListener('click',e=>{e.stopPropagation();const p=$('srcPanel');p.classList.toggle('on');if(p.classList.contains('on'))renderSrcPanel();});
/* ===== 刷新按钮 =====
   重跑 load() 就是真刷新：它本身是「在线优先」，本地缓存只在请求失败时兜底，
   所以不需要先清缓存（先清反而会在上游失败时把可用的兜底数据一起丢掉）。
   请求期间按钮转圈并禁用，避免连点把上游打满（东财的免费接口对单 IP 有限流）。 */
{
  const btn=$('refreshBtn');
  let busy=false;
  if(btn) btn.addEventListener('click',async()=>{
    if(busy||!st.code)return;
    busy=true;btn.disabled=true;btn.classList.add('is-loading');
    try{await load(st.code);}
    catch(e){/* load 内部已把失败原因写进右侧面板，这里只保证按钮能复位 */}
    finally{busy=false;btn.disabled=false;btn.classList.remove('is-loading');}
  });
}
if($('srcPanel')) $('srcPanel').addEventListener('click',e=>{
  e.stopPropagation();
  if(e.target.closest('[data-clear-cache]')){cacheClear();gateReset();renderSrcPanel();updateSourceBadge();return;}
  // 存档是「历史结论」，清掉等于放弃留痕，所以必须二次确认
  if(e.target.closest('[data-clear-ledger]')){
    if(!confirm('清除信号记录？\n\n这些是「14:57 当时」记下的信号，清除后无法找回，也不会用事后重算的结果补上——历史日期将不再显示信号，只能从今天起重新记录。\n行情缓存与自选不受影响。'))return;
    ledgerClear();renderSrcPanel();if(st.code)load(st.code);return;
  }
  // 换了网络（换 IP）之后旧熔断不该继续压着，否则新 IP 也要白等一轮冷却
  if(e.target.closest('[data-reset-gate]')){gateReset();renderSrcPanel();updateSourceBadge();if(st.code)load(st.code);return;}
  if(e.target.closest('[data-export-store]')){exportStoreFile();return;}
  if(e.target.closest('[data-import-store]')){const f=$('storeFile');if(f)f.click();return;}
});
if($('srcPanel')) $('srcPanel').addEventListener('change',e=>{
  if(e.target.id==='offlineChk'){
    offlineMode=e.target.checked;store.set('settings:offline',offlineMode?'1':'0');
    updateSourceBadge();if(st.code)load(st.code);
    return;
  }
  if(e.target.id==='storeFile'){
    const f=e.target.files&&e.target.files[0];
    e.target.value='';                       // 允许连续导入同一个文件
    if(f)importStoreFile(f);
  }
});
document.addEventListener('click',e=>{if($('srcPanel')&&!e.target.closest('.srcWrap'))$('srcPanel').classList.remove('on');});

/* ===== 自选股：标题旁 ☆ 加入 / 移出，右下角悬浮件快速切换 =====
   自选存 store 的 favorites（与查询历史分开），只显示名称 + 代码，点一行即切换，✕ 删除。
   悬浮件（#favDock）默认收起成一个圆形图标：点图标展开小卡片，再点收回；
   展开状态记在 localStorage，刷新后保持。之所以不再贴在侧栏底部，
   是因为 sticky 会把右侧「综合判断」的风险区和「展开详细数据」按钮压住。 */
const FAV_DOCK_KEY='settings:favOpen';
function favDockOpen(){
  const card=$('favCard');
  return !!card&&!card.hasAttribute('hidden');
}
function setFavDock(open){
  const card=$('favCard'),fab=$('favFab');
  if(!card||!fab)return;
  if(open)card.removeAttribute('hidden');else card.setAttribute('hidden','');
  fab.setAttribute('aria-expanded',String(!!open));
  fab.title=open?'收起自选':'展开自选';
  syncSheetScrim();
}
const STAR_OUTLINE_SVG='<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" d="M12 2.9l2.75 5.58 6.16.9-4.46 4.34 1.05 6.13L12 16.95l-5.5 2.9 1.05-6.13-4.46-4.34 6.16-.9z"/></svg>';
const STAR_SOLID_SVG='<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" d="M12 2.9l2.75 5.58 6.16.9-4.46 4.34 1.05 6.13L12 16.95l-5.5 2.9 1.05-6.13-4.46-4.34 6.16-.9z"/></svg>';
function updateFavBtn(){
  const b=$('favBtn');if(!b)return;
  const code=st.code;
  b.style.display=code?'flex':'none';   // CSS 默认 display:none，这里必须给回一个具体值
  if(!code)return;
  const on=isFav(code),name=st.name||favlist[code]?.name||code;
  b.innerHTML=on?STAR_SOLID_SVG:STAR_OUTLINE_SVG;
  b.classList.toggle('on',on);
  b.setAttribute('aria-pressed',String(on));
  b.title=(on?'从自选移除 · ':'加入自选 · ')+name+' '+code;
  b.setAttribute('aria-label',b.title);
}
function exportFavBackup(){
  if(typeof exportUserBackup!=='function')return;
  const blob=new Blob([JSON.stringify(exportUserBackup(),null,1)],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;
  a.download='kline-自选与设置备份-'+new Date().toISOString().slice(0,10)+'.json';
  a.addEventListener('click',ev=>ev.stopPropagation());
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
}
function importFavBackup(file){
  if(!file||typeof importUserBackup!=='function')return;
  const r=new FileReader();
  r.onload=()=>{
    const res=importUserBackup(String(r.result||''));
    if(!res.ok){alert('导入失败：'+res.msg);return;}
    if(typeof applyLocalState==='function')applyLocalState();
    updateFavBtn();renderFavCard();requestDraw();
    alert('已恢复自选与界面设置（'+favEntries().length+' 只自选股）');
  };
  r.onerror=()=>alert('读取备份文件失败');
  r.readAsText(file);
}
function renderFavCard(){
  const el=$('favCard');if(!el)return;
  const list=favEntries(),n=list.length;
  // 数量同时反映到图标角标：收起状态下也能知道自选里有几只
  const cnt=$('favCount');if(cnt)cnt.textContent=String(n);
  const fab=$('favFab');if(fab)fab.classList.toggle('empty',!n);
  const rows=list.map(([code,v])=>{
    const name=v.name||code,on=code===st.code;
    return `<div class="favRow${on?' on':''}" data-fav-code="${code}" role="button" tabindex="0" aria-current="${on?'true':'false'}">
      <span class="favName">${escapeHTML(name)}</span><span class="favCode">${code}</span>
      <button type="button" class="favDel" data-fav-del="${code}" title="从自选移除" aria-label="从自选移除 ${escapeHTML(name)}">✕</button>
    </div>`;
  }).join('');
  const warn=(!lsAvailable||storageWriteFailed)?`<div class="note" style="color:var(--orange);margin:4px 8px 6px">当前浏览器限制了本地持久化或存储已满，建议点下方「复制备份码」存到备忘录。</div>`:'';
  el.innerHTML=`<div class="cardHead"><h2>自选</h2><div class="favHeadTools"><button type="button" class="favToolBtn" data-fav-export="1" title="导出完整存档文件">文件导出</button><button type="button" class="favToolBtn" data-fav-import="1" title="从存档文件恢复">导入</button><span class="badge">${n?n+' 只':'空'}</span></div></div><input type="file" id="favBackupInput" accept=".json,application/json" hidden>${warn}`+
    (n?`<div class="favList">${rows}</div>`
      :`<div class="note" style="margin-top:2px;padding:0 6px 6px">还没有自选股。搜到股票后点结论卡右上角 ☆ 加入，只保存索引，每次打开实时加载最新行情。</div>`)+
    `<div class="favCodeTools"><button type="button" data-fav-code-copy="1">复制备份码</button><button type="button" data-fav-code-paste="1">粘贴恢复</button></div>`;
}
async function copyBackupText(t){
  try{if(navigator.clipboard&&navigator.clipboard.writeText){await navigator.clipboard.writeText(t);return true;}}catch(e){}
  try{const ta=document.createElement('textarea');ta.value=t;ta.style.cssText='position:fixed;left:-999px;top:0;opacity:0';document.body.appendChild(ta);ta.focus();ta.select();const ok=document.execCommand('copy');ta.remove();return ok;}catch(e){return false;}
}
window.addEventListener('store-write-failed',()=>{
  renderFavCard();
  if(!window.__storeFailTold){
    window.__storeFailTold=true;
    alert('浏览器存储空间不足，刚才的收藏或设置未能写入。\n\n请打开自选面板点「复制备份码」存到备忘录以防丢失。');
  }
});
function switchFav(code){
  if(!/^\d{6}$/.test(String(code||'')))return;
  setFavDock(false);
  if(code!==st.code)load(code);
}
$('favBtn').addEventListener('click',()=>{
  if(!st.code)return;
  toggleFav(st.code,st.name||st.code);
  updateFavBtn();renderFavCard();
});
$('favFab').addEventListener('click',e=>{e.stopPropagation();setSearchOpen(false);setFavDock(!favDockOpen());});
/* 点卡片以外的任何地方 / 按 Esc 都收回，避免小卡片一直挡着右侧内容 */
document.addEventListener('click',e=>{if(favDockOpen()&&!e.target.closest('#favDock'))setFavDock(false);});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&favDockOpen())setFavDock(false);});
$('favCard').addEventListener('click',e=>{
  e.stopPropagation();                                  // 卡片内点击不算「点外面」
  if(e.target.closest('[data-fav-export]')){exportFavBackup();return;}
  if(e.target.closest('[data-fav-import]')){const inp=$('favBackupInput');if(inp)inp.click();return;}
  if(e.target.closest('[data-fav-code-copy]')&&typeof backupCodeExport==='function'){
    const code=backupCodeExport();
    copyBackupText(code).then(ok=>{if(ok)alert('备份码已复制。\n\n可粘贴到「备忘录」保存；以后若 Safari 清空了数据，点「粘贴恢复」即可找回。');else prompt('复制下面这串备份码保存到备忘录：',code);});
    return;
  }
  if(e.target.closest('[data-fav-code-paste]')&&typeof backupCodeImport==='function'){
    const code=prompt('粘贴之前保存的备份码（以 GSX1: 开头）：');
    if(!code)return;
    const r=backupCodeImport(code);
    if(!r.ok){alert(r.msg);return;}
    if(typeof applyLocalState==='function')applyLocalState();
    renderFavCard();updateFavBtn();
    alert('已恢复。自选共 '+r.total+' 只（新增 '+r.added+' 只），副图与主图设置已套用。');
    return;
  }
  const del=e.target.closest('[data-fav-del]');
  if(del){e.stopPropagation();removeFav(del.dataset.favDel);updateFavBtn();renderFavCard();return;}
  const row=e.target.closest('[data-fav-code]');
  if(row)switchFav(row.dataset.favCode);
});
$('favCard').addEventListener('change',e=>{
  if(e.target&&e.target.id==='favBackupInput'){
    const f=e.target.files&&e.target.files[0];
    e.target.value='';
    if(f)importFavBackup(f);
  }
});
$('favCard').addEventListener('keydown',e=>{
  if(e.key!=='Enter'&&e.key!==' ')return;
  const row=e.target.closest('[data-fav-code]');
  if(!row||e.target.closest('[data-fav-del]'))return;
  e.preventDefault();switchFav(row.dataset.favCode);
});

/* 悬浮按钮（自选 / 搜索）固定悬浮在右下角，滚动或触摸图表时不隐藏。 */
