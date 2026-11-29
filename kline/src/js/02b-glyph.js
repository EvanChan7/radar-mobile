/* ============================================================
 * chip_lab · glyph
 * 文件：src/js/02b-glyph.js
 * 职责：信号符号的唯一来源（形状 + 颜色 + 名称）
 * 依赖：无
 * 导出（全局）：GLYPH, glyphDef, drawGlyph, glyphHTML, paintGlyphSlots
 * 说明：同一个信号在画布、说明书、指标标签里必须是同一个形状、同一个颜色，
 *       所以形状与颜色只在这张表里写一次，其它地方一律查表 —— 不再各自画各自的。
 *       画布用 drawGlyph()，DOM 用 glyphHTML()，两者共用 GLYPH。
 *       符号只在「表」里定义，新增信号时先在这里加一行，再去调用处引用 key。
 * ============================================================ */
'use strict';
/* shape：bar 竖柱 / tri-up 正三角 / tri-down 倒三角 / diamond 菱形 / ring 空心圆 /
          circle 实心圆 / square 方形 / hexagon 六边形 / dot 实心点 / star 五角星 / burst 八芒星 /
          gem 钻石 / skull 骷髅
   bh   ：竖柱半高，单位是「事件带行高的倍数」（画布用）
   domH ：竖柱在 DOM 里的像素高度（说明书 / 标签用）
   颜色取 01-base.css 的调色板，并与主图涨跌色同源：红 #ff453a / 绿 #30d158。
   同一形状在不同区域复用是刻意的：▲ 红色正三角 = 看多触发（出击 / 金叉 / BOLL 买入），
   ▼ 绿色倒三角 = 看空触发（死叉 / BOLL 卖出）；出现在哪个区域，就是那个区域的含义。 */
const GLYPH={
  warn:    {shape:'bar',     color:'#ffd60a', bh:.6, domH:9,  name:'警戒'},       // 阶段行 · 黄色短柱
  strike:  {shape:'tri-up',  color:'#ff453a',                name:'出击'},        // 阶段行 · 红色正三角
  enhanced:{shape:'diamond', color:'#bf5af2',                name:'增强出击'},    // 阶段行 · 紫色菱形
  hot:     {shape:'bar',     color:'#30d158', bh:.6, domH:9,  name:'过热'},       // 阶段行 · 绿色短柱
  volUp:   {shape:'bar',     color:'#ff453a', bh:1,  domH:12, name:'放量'},       // 量能行 · 红色高柱
  volDown: {shape:'bar',     color:'#30d158', bh:.5, domH:7,  name:'缩量'},       // 量能行 · 绿色矮柱
  lowVol:  {shape:'ring',    color:'#bf5af2',                name:'低位放量'},    // 量能行 · 紫色空心圆
  brk:     {shape:'square',  color:'#f5f5f7',                name:'平台突破'},    // 形态行 · 白色菱形
  farMA:   {shape:'dot',     color:'#ff9f0a',                name:'偏离MA10'},    // 形态行 · 橙色实心点
  gold:    {shape:'tri-up',  color:'#ff453a',                name:'金叉'},        // KDJ 底部 · 红色正三角
  dead:    {shape:'tri-down',color:'#30d158',                name:'死叉'},        // KDJ 顶部 · 绿色倒三角
  buy:     {shape:'tri-up',  color:'#ff453a',                name:'买入信号'},    // BOLL 买 · 红色正三角
  sell:    {shape:'tri-down',color:'#30d158',                name:'卖出信号'},    // BOLL 卖 · 绿色倒三角
  /* 共振事件：两个最高级别信号各用一个「不像普通柱/三角」的形状，
     并且统一放在事件带最上面一行（信号行），不再画进评分区域。 */
  mainRise:  {shape:'gem',   color:'#ffd60a',                name:'主升共振'},     // 信号行 · 黄色钻石
  trueBottom:{shape:'circle',color:'#bf5af2',                name:'真底反转'},     // 信号行 · 紫色实心圆点
  res1:      {shape:'hexagon',color:'#64d2ff',               name:'副图1共振'},
  /* MACD 分层：五角星＝趋势确认的高质量水上金叉；金菱形＝普通水上金叉；
     青色三角＝水下金叉；洋红菱形＝水下二次金叉；黄环＝底背离。 */
  macdStrong:{shape:'star',   color:'#ffd60a',                name:'MACD 强势金叉'},
  macdGold:  {shape:'diamond',color:'#ffd60a',               name:'MACD 水上金叉'},
  macdWater: {shape:'tri-up',color:'#64d2ff',                 name:'MACD 水下金叉'},
  macdDeath: {shape:'skull',  color:'#30d158',               name:'MACD 死叉'},
  macdTwice: {shape:'diamond',color:'#ff2d95',                name:'二次金叉'},
  diverge:   {shape:'ring',  color:'#ffd60a',                 name:'底背离'}
};
function glyphDef(key){return GLYPH[key]||null;}
/* 视觉大小补偿（光学尺寸，而不是像素尺寸）。
   同一个 s 画出来，实心圆的称重最大（面积 πr²），三角次之，五角星 / 钻石因为四角收尖显得更小；
   如果只让像素半径相等，事件带混排时就会出现「圆点一大坨、三角几乎看不见」。
   这里给每种形状一个系数，drawGlyph 先乘上去 —— 于是调用处传进来的 s 表示「视觉半径」，
   不同形状放在同一行里看起来才是同一个大小。 */
const GLYPH_OPT={circle:.74,star:.96,ring:1.02,'tri-up':1.14,'tri-down':1.14,diamond:1.02,hexagon:1.02,square:1.05,gem:1,skull:1.02};
/* 画布绘制：x/y 是符号中心，s 是「视觉半径」（三角/菱形的半宽，竖柱高 = 2*s*bh）。
   barW 只给竖柱用，传事件带的柱宽；不传则按 s 推算。 */
function drawGlyph(g,key,x,y,s,barW,halo){
  const def=GLYPH[key];
  if(!def||!g||!Number.isFinite(x)||!Number.isFinite(y)||!(s>0))return false;
  // 形状之间先做光学补偿，再把 s 交给各自的几何定义
  s*=GLYPH_OPT[def.shape]||1;
  const paint=(rule)=>{
    if(halo){
      g.save();g.strokeStyle=halo;g.lineWidth=3.2;g.lineJoin='round';g.stroke();g.restore();
    }
    rule?g.fill(rule):g.fill();
  };
  g.fillStyle=def.color;g.strokeStyle=def.color;
  switch(def.shape){
    case 'bar':{
      // 最小 5px：标题栏里符号只有 3px 级别，矮柱再按比例缩就会退化成「点」，
      // 又回到「图上柱、字前点」的不一致
      const w=Math.max(1.4,barW||s*.9),h=Math.max(5,2*s*(def.bh||.6));
      if(halo){g.fillStyle=halo;g.fillRect(x-w/2-1,y-h/2-1,w+2,h+2);g.fillStyle=def.color;}
      g.fillRect(x-w/2,y-h/2,w,h);return true;
    }
    case 'tri-up':
      g.beginPath();g.moveTo(x,y-s);g.lineTo(x+s,y+s*.75);g.lineTo(x-s,y+s*.75);g.closePath();paint();return true;
    case 'tri-down':
      g.beginPath();g.moveTo(x,y+s);g.lineTo(x+s,y-s*.75);g.lineTo(x-s,y-s*.75);g.closePath();paint();return true;
    case 'diamond':
      g.beginPath();g.moveTo(x,y-s);g.lineTo(x+s,y);g.lineTo(x,y+s);g.lineTo(x-s,y);g.closePath();paint();return true;
    case 'ring':{
      const lw=g.lineWidth;                       // 描边后会污染后续绘制，画完还原
      if(halo){g.lineWidth=Math.max(1.2,s*.34)+2.4;g.strokeStyle=halo;g.beginPath();g.arc(x,y,Math.max(2,s*.86),0,Math.PI*2);g.stroke();g.strokeStyle=def.color;}
      g.lineWidth=Math.max(1.2,s*.34);
      g.beginPath();g.arc(x,y,Math.max(2,s*.86),0,Math.PI*2);g.stroke();
      g.lineWidth=lw;return true;
    }
    case 'circle':
      // 实心圆：s 与五角星共用同一「半径」口径，混排时大小看起来一致
      g.beginPath();g.arc(x,y,Math.max(1.8,s*.9),0,Math.PI*2);paint();return true;
    case 'square':
      g.beginPath();g.rect(x-s*.72,y-s*.72,s*1.44,s*1.44);paint();return true;
    case 'hexagon':{
      g.beginPath();for(let j=0;j<6;j++){const a=-Math.PI/2+j*Math.PI/3,px=x+Math.cos(a)*s,py=y+Math.sin(a)*s;if(j===0)g.moveTo(px,py);else g.lineTo(px,py);}g.closePath();paint();return true;
    }
    case 'star':
    case 'burst':{
      const points=def.shape==='burst'?8:5,inner=def.shape==='burst'?.52:.43;
      g.beginPath();
      for(let j=0;j<points*2;j++){
        const r=j%2===0?s:s*inner,angle=-Math.PI/2+j*Math.PI/points;
        const px=x+Math.cos(angle)*r,py=y+Math.sin(angle)*r;
        if(j===0)g.moveTo(px,py);else g.lineTo(px,py);
      }
      g.closePath();paint();return true;
    }
    case 'gem':{
      /* 钻石（切工宝石的正面轮廓）：平顶 + 两侧切角 + 底部收尖。
         与「菱形」的区别在于顶部是一条平边而不是一个尖角，缩小后仍能分辨。 */
      g.beginPath();
      g.moveTo(x-s*.62,y-s*.78);g.lineTo(x+s*.62,y-s*.78);
      g.lineTo(x+s,y-s*.30);g.lineTo(x,y+s*.78);g.lineTo(x-s,y-s*.30);
      g.closePath();paint();return true;
    }
    case 'skull':{
      /* 骷髅：颅骨圆 + 下颌方，两个眼窝用 evenodd 真空挖掉。
         眼窝必须真空而不是填底色 —— 符号会压在柱体 / 曲线上，填色会盖出一块脏斑。 */
      const r=s*.94,cx1=x-r*.42,cx2=x+r*.42,cy0=y-r*.24;
      g.beginPath();
      g.moveTo(x+r,y-r*.24);g.arc(x,y-r*.24,r,0,Math.PI*2);
      // 下颌用显式折线而不是 rect()：rect 在部分 canvas 替身（测试桩）里不存在
      g.moveTo(x-r*.46,y+r*.55);g.lineTo(x+r*.46,y+r*.55);g.lineTo(x+r*.46,y+r*.96);g.lineTo(x-r*.46,y+r*.96);g.closePath();
      g.moveTo(cx1+r*.26,cy0);g.arc(cx1,cy0,r*.26,0,Math.PI*2);
      g.moveTo(cx2+r*.26,cy0);g.arc(cx2,cy0,r*.26,0,Math.PI*2);
      paint('evenodd');return true;
    }
    default:
      g.beginPath();g.arc(x,y,Math.max(1.4,s*.5),0,Math.PI*2);paint();return true;
  }
}
/* DOM 版：形状与颜色同样查表，尺寸用固定像素（画布是等比缩放，DOM 是排版尺寸）。
   muted=true 用于「未触发」状态：保留形状，只把颜色压成灰色。
   骷髅这种「带镂空」的图形用内联 SVG（evenodd 挖眼窝），CSS 画不出来又不该出现底色补丁。 */
const SKULL_SVG='<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M12 1.8C7.1 1.8 3.4 5.3 3.4 9.7c0 2.5 1.2 4.5 3 5.7l.5.3v3.6c0 1.2 1 2.1 2.1 2.1h.9v-2.1h1.8v2.1h1.6v-2.1h1.8v2.1h.9c1.1 0 2.1-.9 2.1-2.1v-3.6l.5-.3c1.8-1.2 3-3.2 3-5.7 0-4.4-3.7-7.9-8.6-7.9zM8.6 11.7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zm6.8 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"/></svg>';
function glyphHTML(key,opt={}){
  const def=GLYPH[key];
  if(!def)return '';
  const color=opt.muted?'var(--muted2)':def.color;
  const title=opt.title?` title="${String(opt.title).replace(/"/g,'&quot;')}"`:'';
  if(def.shape==='skull')return `<i class="gl glSvg" style="--c:${color}" aria-hidden="true"${title}>${SKULL_SVG}</i>`;
  const h=def.shape==='bar'?`;height:${def.domH||9}px`
    :(def.shape==='star'||def.shape==='burst')?';width:13px;height:13px'
    :def.shape==='gem'?';width:11px;height:9px'
    :(def.shape==='square'||def.shape==='hexagon')?';width:10px;height:10px':'';
  return `<i class="gl gl-${def.shape}" style="--c:${color}${h}" aria-hidden="true"${title}></i>`;
}
/* 说明书里的符号占位：<i data-glyph="warn"></i> → 真实的形状 + 颜色。
   外面再包一层定宽的小盒（.glBox），让三角/菱形的文字起点和竖柱对齐，否则每种形状宽度
   不同，一列标签会参差不齐。 */
function paintGlyphSlots(root){
  const scope=root||document;
  if(!scope.querySelectorAll)return 0;
  let n=0;
  scope.querySelectorAll('[data-glyph]').forEach(el=>{
    const key=el.getAttribute('data-glyph'),def=GLYPH[key];
    if(!def)return;
    el.outerHTML=`<span class="glBox">${glyphHTML(key,{title:def.name})}</span>`;n++;
  });
  return n;
}
