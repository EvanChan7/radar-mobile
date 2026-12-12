/* ============================================================
 * chip_lab · 启动入口
 * 文件：src/js/10-boot.js
 * 职责：探测同源代理 → 加载默认标的；绑定说明书弹窗
 * 依赖：全部模块（必须最后加载）
 * 说明：入口只做编排，业务逻辑一律不要写在这里
 * ============================================================ */
'use strict';

/* 说明书里的符号占位（<i data-glyph="warn">）在这里填成真实形状：
   形状与颜色来自 02b-glyph.js 的同一张表，和画布上画出来的完全一致。 */
paintGlyphSlots(document);
/* 自选卡片先渲染空态，避免首屏缺一块；开始加载后还会按最新数据重画一次 */
renderFavCard();
/* 本地偏好（主图口径 / 自选悬浮件 / 离线模式）在这里统一恢复：
   硬盘存档合并完之后还要再来一次，原因见下方 applyLocalState() */
function applyLocalState(){
  offlineMode=false;
  /* 手机版筹码图默认关闭；只有用户显式开过才恢复为开 */
  st.chipOn=store.get('settings:chipOn')==='1';
  const chipBtn=document.getElementById('chipToggle');
  if(chipBtn){
    chipBtn.setAttribute('aria-pressed',String(!!st.chipOn));
    chipBtn.classList.toggle('on',!!st.chipOn);
  }
  let nextSub=DEFAULT_SUB_CHARTS.slice();
  try{
    const rawSub=store.get('settings:subCharts');
    if(rawSub){
      const parsed=JSON.parse(rawSub);
      const validIds=new Set(SUB_CHARTS_CATALOG.map(x=>x.id));
      let clean=Array.isArray(parsed)?parsed.filter(id=>validIds.has(id)).slice(0,10):[];
      /* 2026-12-10 迁移：波段信号灯已从默认副图移除，旧存档里若还留着它，
         这里剔除并回写一次，避免用户明明删了却因 localStorage 继续看到。 */
      if(clean.indexOf('wave')>=0){
        clean=clean.filter(id=>id!=='wave');
        if(!clean.length)clean=DEFAULT_SUB_CHARTS.slice();
        store.set('settings:subCharts',JSON.stringify(clean));
      }
      if(clean.length>=1)nextSub=clean;
    }
  }catch(e){}
  st.subCharts=nextSub;
  if(typeof syncChartPanelHeight==='function')syncChartPanelHeight();
  const savedMode=store.get('settings:mainMode');
  setMainMode(MAIN_MODES.includes(savedMode)?savedMode:'zhiyan',false);
  setFavDock(false);                       // 手机版自选是贴底浮层，不随上次状态自动弹开
  renderFavCard();
  if(st.code)updateFavBtn();
}
applyLocalState();

/* 启动：先核对 IndexedDB 异构备份（防 Safari 清空 localStorage），再探测代理与硬盘存档，然后加载默认标的。 */
const restoreReady=typeof idbRestoreProfile==='function'
  ? idbRestoreProfile().then(res=>{if(res&&res.restored)applyLocalState();}).catch(()=>{})
  : Promise.resolve();

Promise.allSettled([restoreReady,detectProxy().then(()=>fileStorePull())])
  .then(results=>{
    const fsRes=results[1];
    if(fsRes&&fsRes.status==='fulfilled'&&fsRes.value)applyLocalState();
    updateSourceBadge();load('603893');
  })
  .catch(()=>{updateSourceBadge();load('603893');});

/* 说明书弹窗：兼容 DOMContentLoaded 已触发 / 未触发两种情况 */
(function bindHelpOnReady() {
  function bind() {
    const m = document.getElementById('helpMask');
    if (!m || m.dataset.bound) return;
    m.dataset.bound = '1';
    const open = () => m.classList.add('on'), close = () => m.classList.remove('on');
    const hb=document.getElementById('helpBtn');
    if(hb)hb.addEventListener('click',open);
    document.getElementById('helpClose').addEventListener('click', close);
    m.addEventListener('click', e => { if (e.target === m) close(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();
})();

/* 右侧「详细数据」折叠：默认收起，只露出一句结论 */
(function bindDetailToggle() {
  const btn = document.getElementById('detailToggle'), box = document.getElementById('detail');
  if (!btn || !box) return;
  btn.addEventListener('click', () => {
    const open = box.hasAttribute('hidden');
    if (open) box.removeAttribute('hidden'); else box.setAttribute('hidden', '');
    btn.setAttribute('aria-expanded', String(open));
    btn.innerHTML = open ? '收起详细数据 <span class="dtArrow">⌃</span>' : '展开详细数据 <span class="dtArrow">⌄</span>';
  });
})();

/* 14:57 自动锁定：每 5 秒看一眼钟，14:57–14:59 之间若当前日K股票今天的信号还没锁定，就重新拉一次行情
   （hyApplyLedger 只认「14:57 之后新拉的」数据）。最多每 20 秒重试一次，直到锁定为止。
   只对当前打开的这一只股票生效；工具没开着、或停在分钟周期时不会记录。 */
setInterval(()=>{
  const d=new Date(),wd=d.getDay(),hm=d.getHours()*100+d.getMinutes();
  if(wd<1||wd>5||hm<1457||hm>1459)return;
  if(!st.code||isMinutePeriod())return;
  const s=st.hy&&st.hy.lock&&st.hy.lock.state;
  if(s==='locked'||s==='late'||s==='none')return;
  const now=Date.now();
  if(now-(st.hyLockTry||0)<20000)return;
  st.hyLockTry=now;load(st.code);
},5000);
