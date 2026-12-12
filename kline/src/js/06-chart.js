/* ============================================================
 * chip_lab · chart
 * 文件：src/js/06-chart.js
 * 职责：Canvas 绘制。主图 + 四个副图（波段信号灯 / MACD / 成交量 / BOLL）
 * 依赖：01-core + 02b-glyph（drawGlyph 符号表）+ 03-indicators（st.ind / st.wave / st.macd）+ 04b-signal（st.boll）
 * 导出（全局）：draw, requestDraw, setView
 * 主图：三套口径（st.mainMode）——huiyan＝慧眼K线（多空变色 + 主力成本/生命线/牛熊线 + 信号文字），
 *       simple＝MA5/10/20/60 均线图，bbi＝布林波段叠加 BBI（白线 + B/S 提示）。
 *       三套共用同一份 K 线，切换只换画法。
 * 版面：主图约占 1/3，其余按 4 个副图等分；主图下方固定顺序＝波段信号灯 → MACD → 成交量 → BOLL，
 *       与参考图一致（评分在最上，MACD 紧邻，量能其次，BOLL 压底）。
 * 说明：classic script 共享全局作用域，跨文件符号在「调用时」求值；
 *       编号即加载顺序，新增模块请同步修改 index.html 的 script 列表。
 * ============================================================ */
'use strict';
/* 绘制调度：所有交互（滚轮平移 / 单指滑动 / 缩放 / 悬停）都走 requestDraw()，
   同一帧内的多次请求合并成一次 draw()。原因是每次 draw 都要清空并重绘整张画布，
   触控板一帧内能产生多个 wheel / pointermove 事件，逐事件重绘会明显掉帧、手感发涩。 */
let rafId=0;
const raf=window.requestAnimationFrame?cb=>window.requestAnimationFrame(cb):cb=>setTimeout(cb,16);
function requestDraw(){
  if(rafId)return;
  rafId=raf(()=>{rafId=0;draw();});
}
/* 画布字体：与 01-base.css 的 @font-face 同名，数字（含标题里的 MACD(12,26,9) 等）
   走 MiSans Num，中文按每字回退到系统字体。字体是异步下载的，首帧可能先按回退字体画，
   所以加载完成后再请求一次重绘；DOM 数字由 unicode-range 自动生效，无需重绘。 */
const CH_FONT="'MiSans Num',-apple-system,BlinkMacSystemFont,\"PingFang SC\",sans-serif";
if(typeof document!=='undefined'&&document.fonts&&document.fonts.load){
  try{
    Promise.resolve(document.fonts.load('500 12px "MiSans Num"','0123456789'))
      .then(()=>requestDraw()).catch(()=>{});
  }catch(e){}
}
const PANE_BG='#141416',PANE_R=13;
/* 副图底板＝一张独立的小卡片。
   以前每块上面压一条 #242426 的 1px 灰线做分割，但卡片之间本来就有 6px 的纯黑间隙，
   两重分界叠在一起只会把版面画脏；圆角本身已经足够说明「这是一块」。
   圆角路径单独抽出来，既用于填充也用于裁切（内容溢出会顶掉圆角）。 */
function panePath(g,L,top,w,h,r){
  g.beginPath();
  if(g.roundRect){g.roundRect(L,top,w,h,r);return;}
  g.moveTo(L+r,top);g.lineTo(L+w-r,top);g.quadraticCurveTo(L+w,top,L+w,top+r);
  g.lineTo(L+w,top+h-r);g.quadraticCurveTo(L+w,top+h,L+w-r,top+h);
  g.lineTo(L+r,top+h);g.quadraticCurveTo(L,top+h,L,top+h-r);
  g.lineTo(L,top+r);g.quadraticCurveTo(L,top,L+r,top);
  g.closePath();
}
/* 调用前必须 g.save()，块末 g.restore() —— 裁切是随 save 回滚的 */
function paneBox(g,L,kx,top,bottom,padX=0){
  const bl=L-padX,bw=kx-L+padX*2;
  /* 桌面「日K副图」卡（focus-subs）：底板铺满画布全宽，与卡头标题栏两侧齐平，
     颜色压到比外层 --surface(#111317) 更深的一档，圆角统一 16px，和主图卡同规格。
     原生 mobile 仍用 L/kx 边界、PANE_R 圆角、给筹码走廊留白，绘制一行都不动。 */
  const focus=document.documentElement.classList.contains('focus-subs');
  panePath(g,focus?0:bl,top,focus?(g.canvas.clientWidth||kx+padX):bw,bottom-top,focus?16:PANE_R);
  g.fillStyle=focus?'#0a0c10':PANE_BG;g.fill();
  panePath(g,bl,top,bw,bottom-top,PANE_R);
  if(!padX)g.rect(kx+6,top,60,bottom-top);
  g.clip();
}
function paneTitle(g,text,x,y,color){
  g.font='600 11px '+CH_FONT;g.fillStyle=color||'#8e8e93';g.textAlign='left';g.fillText(text,x,y);
}
/* 副图第二行（紧凑左对齐，不做两端拉伸，避免数字之间出现大块空洞） */
function paneSubLine(g,segs,x,y,limit){
  segs=segs.filter(q=>q&&q.t);
  g.font='9.5px '+CH_FONT;g.textAlign='left';
  let cur=x;
  for(const q of segs){
    const w=g.measureText(q.t).width;
    if(cur+w>limit){if(limit-cur>10){g.fillStyle='#636366';g.fillText('…',cur,y);}break;}
    g.fillStyle=q.c||'#8e8e93';g.fillText(q.t,cur,y);cur+=w+(q.gap==null?10:q.gap);
  }
  g.font='11px '+CH_FONT;
}
/* 副图第一行右端信号胶囊（全副图统一样式，颜色与图形同源）：
   有 glyphKey 时直接取 GLYPH[glyphKey].color（水下金叉青、真底反转紫、二次金叉洋红、主升共振金等），
   让「右侧胶囊」与「图上图形」形成 1:1 色彩映射；统一样式＝17px 高圆角胶囊 + 淡色底 + 1px 细描边 */
function hexToRgb(hex){
  const m=/^#([0-9a-f]{6})$/i.exec(hex||'');
  if(!m)return '255,69,58';
  const v=parseInt(m[1],16);
  return `${(v>>16)&255},${(v>>8)&255},${v&255}`;
}
function panePill(g,text,rightX,y,side,glyphKey,minLeft){
  const gCol=glyphKey&&GLYPH[glyphKey]?GLYPH[glyphKey].color:null;
  const fg=gCol||(side==='bear'?'#32d74b':'#ff6961');
  const rgb=hexToRgb(fg);
  const bg=`rgba(${rgb},.18)`;
  g.font='600 9.5px '+CH_FONT;
  const tw=g.measureText(text).width,hasG=!!(glyphKey&&GLYPH[glyphKey]);
  const padL=hasG?18:8,padR=8,w=Math.ceil(tw+padL+padR),px=rightX-w;
  if(minLeft!=null&&px<minLeft)return false;
  g.save();
  g.fillStyle=bg;
  g.beginPath();
  if(g.roundRect)g.roundRect(px,y-12,w,17,8.5);else g.rect(px,y-12,w,17);
  g.fill();
  if(hasG)drawGlyph(g,glyphKey,px+10,y-3.6,3.0);
  g.fillStyle=fg;g.textAlign='left';g.fillText(text,px+padL,y-.5);
  g.restore();
  return true;
}
/* 副图第一行右端读数：右对齐贴着面板右缘，和左端标题上下呼应 */
function paneRight(g,text,x,y,color,font){
  g.font=font||'600 10.5px '+CH_FONT;g.textAlign='right';g.fillStyle=color||'#98989f';g.fillText(text,x,y);g.textAlign='left';
}
/* 折线：自动断开空值段（指标预热区间不画 0，也不连线到 0） */
function polyline(g,arr,v0,v1,X,Y,color,width){
  g.strokeStyle=color;g.lineWidth=width;g.beginPath();
  let started=false;
  for(let i=v0;i<=v1;i++){
    const v=arr[i];
    if(!Number.isFinite(v)){started=false;continue;}
    if(!started){g.moveTo(X(i),Y(v));started=true;}else g.lineTo(X(i),Y(v));
  }
  g.stroke();
}
function chartMetrics(mobile){
  return {MAIN_H:mobile?290:300,AI_H:mobile?152:144,SUB_H:mobile?114:104,GAP:5,bottomPad:8};
}
function syncChartPanelHeight(){
  const panel=$('chartPanel');
  if(!panel)return;
  const W=panel.clientWidth||window.innerWidth||375;
  const mobile=W<600;
  const {MAIN_H,AI_H,SUB_H,GAP,bottomPad}=chartMetrics(mobile);
  const list=(st.subCharts&&st.subCharts.length)?st.subCharts:['wave'];
  const headH=($('chartHead')?.offsetHeight)||46;
  const top=mobile?26:39;
  let subSum=0;
  list.forEach(id=>{subSum+=(id==='wave'?AI_H:SUB_H);});
  const total=headH+top+MAIN_H+subSum+list.length*GAP+bottomPad;
  panel.style.height=total+'px';
  panel.style.minHeight=total+'px';
  panel.style.maxHeight='none';
}
function draw(){
  const cv=$('cv'),W=cv.clientWidth,H=cv.clientHeight,dpr=window.devicePixelRatio||1,K=st.k;
  if(!W||!H)return;
  // 只在尺寸真正变化时重设 backing store：赋值 canvas.width 会丢弃并重建像素缓冲，
  // 逐帧无条件赋值会带来明显的卡顿
  const pw=Math.round(W*dpr),ph=Math.round(H*dpr);
  if(cv.width!==pw||cv.height!==ph){cv.width=pw;cv.height=ph;}
  const g=cv.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,W,H);
  if(!K.length||!st.v)return;
  // 索引一律夹到当前 K 线范围内：换股时若上游漏了裁剪，这里也不应抛错或画到界外
  const n=K.length;
  const v0=clamp(st.v[0],0,n-1),v1=clamp(st.v[1],0,n-1);
  if(v1<v0)return;
  /* 手机版筹码图默认关闭，由开关 st.chipOn 控制；关闭时把右侧留给纵轴读数与 K 线，
     开启时才切出筹码走廊。桌面版 st.chipOn 未定义时按「开启」处理，保持原行为。 */
  const chipOn=st.chipOn!==false;
  /* ===== 移动端版式：主图 + 四个副图全部常驻 =====
     五个维度能一起看才是这套工具的价值，切换会丢掉「量价 + 指标 + 结构」的横向对照。
     所以手机版不是砍掉副图，而是重新定一套比例：主图吃 44%，四个副图按信息量分配
     （波段信号灯 > MACD > BOLL > 量能），间距压到 5px，字号统一 9px 起。
     面板高度由 CSS 给足（近一屏），保证每块都能读出形状而不是一条缝。 */
  const MOBILE=W<600;
  /* 手机构图：价格刻度从右侧搬到左侧，并且画在图表内部。
     原来右侧单开了一条 40px 通道专门放纵轴读数，那条通道里除了 5 个数字什么都没有，
     等于白白吃掉 K 线宽度。现在刻度以半透明小标签压在 K 线区左缘，右侧通道还给 K 线。
     只有筹码打开时才在右边切出一条走廊（筹码是横条，必须有自己的横向空间）。 */
  const axisW=MOBILE?0:56;
  const corridor=chipOn?(MOBILE?Math.min(104,Math.max(78,W*.24)):Math.max(112,Math.min(176,W*.19))):0;
  const boxPad=MOBILE?10:0;
  const L=MOBILE?18:13,kx=W-axisW-corridor-(MOBILE?(chipOn?8:18):0);
  const pL=MOBILE?L:L+9,pR=MOBILE?kx:kx-9;
  /* 主图口径先确定，慧眼模式在主图顶部预留一条固定的信号标注带。 */
  const HY=st.mainMode==='huiyan'&&st.hy?.valid?st.hy:null;
  const ZY=st.mainMode==='zhiyan'&&st.zy?.valid?st.zy:null;
  const CY=st.mainMode==='changying'&&st.cy?.valid?st.cy:null;
  const BB=st.mainMode==='bbi'&&st.bbi?st.bbi:null;
  const top=MOBILE?26:39;
  const {AI_H,SUB_H,GAP,bottomPad}=chartMetrics(MOBILE);
  const activeSubs=(st.subCharts&&st.subCharts.length)?st.subCharts:['wave'];
  const panePos={};
  let curY=H-bottomPad;
  for(let idx=activeSubs.length-1;idx>=0;idx--){
    const id=activeSubs[idx];
    const h=id==='wave'?AI_H:SUB_H;
    panePos[id]={top:curY-h,bottom:curY,h};
    curY=curY-h-GAP;
  }
  const priceTop=top+(HY?36:0);
  const priceBottom=curY-(MOBILE?2:4);
  const chartBottom=H-bottomPad;
  const waveTop=panePos.wave?panePos.wave.top:0,waveBottom=panePos.wave?panePos.wave.bottom:0,aiH=panePos.wave?panePos.wave.h:AI_H;
  const macdTop=panePos.macd?panePos.macd.top:0,macdBottom=panePos.macd?panePos.macd.bottom:0,macdH=panePos.macd?panePos.macd.h:SUB_H;
  const volTop=panePos.vol?panePos.vol.top:0,volBottom=panePos.vol?panePos.vol.bottom:0,volH=panePos.vol?panePos.vol.h:SUB_H;
  const bollTop=panePos.boll?panePos.boll.top:0,bollBottom=panePos.boll?panePos.boll.bottom:0,bollH=panePos.boll?panePos.boll.h:SUB_H;
  const netBuyTop=panePos.netBuy?panePos.netBuy.top:0,netBuyBottom=panePos.netBuy?panePos.netBuy.bottom:0;
  const fishTop=panePos.fishing?panePos.fishing.top:0,fishBottom=panePos.fishing?panePos.fishing.bottom:0;
  const stateTop=panePos.mainState?panePos.mainState.top:0,stateBottom=panePos.mainState?panePos.mainState.bottom:0;
  const sailorTop=panePos.sailor?panePos.sailor.top:0,sailorBottom=panePos.sailor?panePos.sailor.bottom:0;
  const ctrlTop=panePos.control?panePos.control.top:0,ctrlBottom=panePos.control?panePos.control.bottom:0;
  const cumTop=panePos.cumNetBuy?panePos.cumNetBuy.top:0,cumBottom=panePos.cumNetBuy?panePos.cumNetBuy.bottom:0;
  const dChipTop=panePos.dragonChip?panePos.dragonChip.top:0,dChipBottom=panePos.dragonChip?panePos.dragonChip.bottom:0;
  const dBandTop=panePos.dragonBand?panePos.dragonBand.top:0,dBandBottom=panePos.dragonBand?panePos.dragonBand.bottom:0;
  const subH=SUB_H;
  if(kx-L<80||priceBottom-priceTop<56)return;
  const count=v1-v0+1,bw=(kx-L)/count,X=i=>L+(i-v0+.5)*bw;
  let lo=Infinity,hi=0,vm=1;
  for(let i=v0;i<=v1;i++){
    lo=Math.min(lo,K[i].l);hi=Math.max(hi,K[i].h);vm=Math.max(vm,K[i].v);
    if(BB&&Number.isFinite(BB.bbi[i])){lo=Math.min(lo,BB.bbi[i]);hi=Math.max(hi,BB.bbi[i]);}
    if(ZY){
      [ZY.duoKong[i],ZY.niuLine[i],ZY.xiongLine[i]].forEach(v=>{
        if(Number.isFinite(v)){lo=Math.min(lo,v);hi=Math.max(hi,v);}
      });
    }
    if(CY){
      [CY.upLine[i],CY.downLine[i]].forEach(v=>{
        if(Number.isFinite(v)){lo=Math.min(lo,v);hi=Math.max(hi,v);}
      });
    }
  }
  const pad=(hi-lo)*.07||.01;lo-=pad;hi+=pad;const Y=p=>priceTop+(hi-p)/(hi-lo)*(priceBottom-priceTop);
  st.g={L,kx,bw,v0,v1,top,priceTop,priceBottom,waveTop,waveBottom,macdTop,macdBottom,volTop,volBottom,bollTop,bollBottom,
        netBuyTop,netBuyBottom,fishTop,fishBottom,stateTop,stateBottom,sailorTop,sailorBottom,ctrlTop,ctrlBottom,chartBottom,mobile:MOBILE,
        indicatorTop:waveTop,indicatorBottom:waveBottom};
  /* 桌面「日K副图」卡：主图也补一层同色底板，和下面每块副图组成一列对齐的圆角卡片。
     必须在网格 / K 线之前画；原生 mobile 不画，主图保持透明。 */
  if(document.documentElement.classList.contains('focus-subs')){
    panePath(g,0,top,W,priceBottom-top,16);
    g.fillStyle='#0a0c10';g.fill();
  }
  const infoY=MOBILE?12:top-18;
  g.font='11px '+CH_FONT;g.textAlign='left';
  const b=clamp(st.sel?.[1]??n-1,0,n-1);
  // ---------- 主图：网格 / 图例 / 指标线 / K 线 ----------
  g.strokeStyle='rgba(255,255,255,.06)';g.lineWidth=1;g.fillStyle='#8e8e93';
  /* 手机的价格刻度先收集、最后再画（K 线画完之后才轮到它，否则会被蜡烛盖住） */
  const priceTicks=[];
  for(let t=0;t<5;t++){
    const p=lo+(hi-lo)*t/4,y=Y(p),gy=Math.round(y)+.5;
    g.beginPath();g.moveTo(L,gy);g.lineTo(kx,gy);g.stroke();
    if(MOBILE)priceTicks.push({txt:p.toFixed(2),y:gy,topMost:t===4});
    else g.fillText(p.toFixed(2),kx+7,y+4);
  }
  if(HY){
    // 固定信号带：标签有自己的版面，不挤占 K 线附近的价格空间。
    g.fillStyle='#171719';g.fillRect(L,top,kx-L,priceTop-top);
    g.strokeStyle='#2b2b2e';g.lineWidth=1;g.beginPath();g.moveTo(L,priceTop+.5);g.lineTo(kx,priceTop+.5);g.stroke();
  }
  /* 顶部信息行统一基线：左侧是悬停 OHLC 读数、中间是图例、右侧是筹码摘要，三者同一条线上。
     图例右边缘贴住价格轴（kx），与右侧数值列左边界对齐。 */
  const pi=st.hov!=null?clamp(st.hov,v0,v1):clamp(b,v0,v1);
  const fin=Number.isFinite;
  /* 主图三套口径：
     huiyan = 慧眼K线（多空变色 + 主力成本/生命线/牛熊线 + 日期锚定信号）
     simple = 原来的 MA5/10/20/60 均线图
     bbi    = 布林波段叠加 BBI（一条白线 + B/S 两个字母）
     三者互斥，避免多条线挤在一张图上。 */
  g.font='11px '+CH_FONT;
  let legendLeft=kx;
  const hideLegend=st.hov!=null;
  if(HY){
    const narrow=MOBILE;
    const item=[['主力成本',HY.mainLine[pi],'#ffd60a'],['生命线',HY.lifeLine[pi],'#ff453a'],
                ['牛线',HY.bull[pi],'#0a84ff'],['熊线',HY.bear[pi],'#30d158']];
    const shortName=t=>narrow?t.replace(/(成本|线)$/,''):t;
    const label=([t,v])=>shortName(t)+(fin(v)?' '+v.toFixed(2):' —');
    if(hideLegend){
      legendLeft=kx;
    }else{
      legendLeft=L;
      st.g.legendLeft=legendLeft;
      let lx=L;
      item.forEach(it=>{
        const txt=label(it);
        g.fillStyle=it[2];g.beginPath();g.arc(lx+3,infoY-3.8,3.1,0,Math.PI*2);g.fill();
        g.fillStyle='#98989f';g.fillText(txt,lx+11,infoY);
        lx+=11+g.measureText(txt).width+(narrow?8:12);
      });
    }
  }else if(ZY){
    if(hideLegend){
      legendLeft=kx;
    }else{
      legendLeft=L;
      st.g.legendLeft=legendLeft;
      const items=[['多空',ZY.duoKong[pi],'#f5f5f7'],['牛线',ZY.niuLine[pi],'#ff453a'],['熊线',ZY.xiongLine[pi],'#30d158']];
      let lx=L;
      items.forEach(([t,v,c])=>{
        const txt=t+(fin(v)?' '+v.toFixed(2):' —');
        if(lx+11+g.measureText(txt).width>kx)return;
        g.fillStyle=c;g.beginPath();g.arc(lx+3,infoY-3.8,3.1,0,Math.PI*2);g.fill();
        g.fillStyle='#98989f';g.fillText(txt,lx+11,infoY);
        lx+=11+g.measureText(txt).width+(MOBILE?8:12);
      });
    }
  }else if(CY){
    if(hideLegend){
      legendLeft=kx;
    }else{
      legendLeft=L;
      st.g.legendLeft=legendLeft;
      const items=[['上线',CY.upLine[pi],'#ff58e5'],['下线',CY.downLine[pi],'#20abff']];
      let lx=L;
      items.forEach(([t,v,c])=>{
        const txt=t+(fin(v)?' '+v.toFixed(2):' —');
        if(lx+11+g.measureText(txt).width>kx)return;
        g.fillStyle=c;g.beginPath();g.arc(lx+3,infoY-3.8,3.1,0,Math.PI*2);g.fill();
        g.fillStyle='#98989f';g.fillText(txt,lx+11,infoY);
        lx+=11+g.measureText(txt).width+(MOBILE?8:12);
      });
    }
  }else if(BB){
    const f2=x=>Number.isFinite(x)?x.toFixed(2):'—';
    const pctTxt=x=>Number.isFinite(x)?(x*100).toFixed(1)+'%':'—';
    const main=['BBI',BB.bbi[pi],'#f5f5f7'];
    const subs=[['位置',pctTxt(BB.bollb[pi])],['阈值',pctTxt(BB.width[pi])]];
    if(hideLegend){
      legendLeft=kx;
    }else{
      legendLeft=L;
      st.g.legendLeft=legendLeft;
      g.font='11px '+CH_FONT;
      const mt=main[0]+' '+(Number.isFinite(main[1])?f2(main[1]):'—');
      let lx=L;
      g.fillStyle=main[2];g.beginPath();g.arc(lx+3,infoY-3.8,3.1,0,Math.PI*2);g.fill();
      g.fillStyle='#98989f';g.fillText(mt,lx+11,infoY);lx+=11+g.measureText(mt).width+14;
      subs.forEach(([t,v])=>{
        g.fillStyle='#777980';const s=t+' '+v;g.fillText(s,lx,infoY);lx+=g.measureText(s).width+12;
      });
    }
  }else{
    const maLegend=[['MA5','#f5f5f7'],['MA10','#ffd60a'],['MA20','#ff9f0a'],['MA60','#0a84ff']];
    const lDot=3.2,lGap=8,lItem=10;
    if(hideLegend){
      legendLeft=kx;
    }else{
      legendLeft=L;
      st.g.legendLeft=legendLeft;
      let lgx=L;
      maLegend.forEach(([t,c])=>{
        g.fillStyle=c;g.beginPath();g.arc(lgx+lDot,infoY-3.6,lDot,0,Math.PI*2);g.fill();
        g.fillStyle='#98989f';g.fillText(t,lgx+lDot*2+lGap,infoY);
        lgx+=lDot*2+lGap+g.measureText(t).width+lItem;
      });
    }
    // 均线系统：MA5 白 / MA10 黄 / MA20 橙 / MA60 蓝（短线两条在视野过宽时降低透明度，避免噪声盖过 K 线）
    const maLines=[[st.m5,'#f5f5f7',1.1],[st.m10,'#ffd60a',1.2],[st.m20,'#ff9f0a',1.5],[st.m60,'#0a84ff',1.5]];
    maLines.forEach(([arr,color,width],idx)=>{
      if(!arr)return;
      g.globalAlpha=idx<2&&count>320?.5:1;
      polyline(g,arr,v0,v1,X,Y,color,width);
    });
    g.globalAlpha=1;
  }
  if(HY){
    /* K 线三态：涨停全紫；多头（主力牛线≥买卖线）红；空头青。
       阳线画空心、阴线画实心（涨空跌实）。
       空心实体必须真的留空：上下影线各画一段，到实体边缘就停，不许有一根线穿过空腔。 */
    const bodyW=Math.max(1.4,bw*.62),half=bodyW/2;
    for(let i=v0;i<=v1;i++){
      const k=K[i],x=X(i),lim=HY.limitUp[i],col=lim?'#bf5af2':(HY.side[i]<0?'#64d2ff':'#ff453a');
      const hollow=!lim&&k.c>=k.o;
      const bt=Y(Math.max(k.o,k.c)),bb=Y(Math.min(k.o,k.c)),bh=Math.max(1,bb-bt);
      g.strokeStyle=col;g.fillStyle=col;g.lineWidth=Math.max(.8,bw*.12);
      g.beginPath();g.moveTo(x,Y(k.h));g.lineTo(x,bt);g.stroke();       // 上影：最高 → 实体顶
      g.beginPath();g.moveTo(x,bb);g.lineTo(x,Y(k.l));g.stroke();       // 下影：实体底 → 最低
      if(!hollow){g.fillRect(x-half,bt,bodyW,bh);}
      /* 空心阴线：描边跟柱宽挂钩但要压上限——宽视野下 bw 很大，1.4px 以上就会把空腔吃掉，
         整根变成一块实心「相框」，反而看不出「空心」这层信息。 */
      else{g.lineWidth=clamp(bw*.14,1.1,1.6);g.strokeRect(x-half,bt+.5,bodyW,Math.max(1,bh-1));}
    }
    /* 四条线画在 K 线之上（原公式也是后声明后绘制）：黄色主力成本最重，
       蓝色牛线／绿色熊线是上下轨，红色生命线最轻，避免四等粗把图压花。 */
    polyline(g,HY.bull,v0,v1,X,Y,'#0a84ff',1.5);
    polyline(g,HY.bear,v0,v1,X,Y,'#30d158',1.5);
    g.globalAlpha=.9;polyline(g,HY.lifeLine,v0,v1,X,Y,'#ff453a',1.1);g.globalAlpha=1;
    polyline(g,HY.mainLine,v0,v1,X,Y,'#ffd60a',1.9);
    // 买卖箭头：CROSS(主力牛线,买卖线) 落在最低价下方，死叉落在最高价上方。
    // 注意 clamp 方向：箭头既要贴着 K 线，又不许被顶出面板，所以是「先取目标位置、再夹回区间」。
    for(let i=v0;i<=v1;i++){
      const x=X(i);
      if(HY.crossBuy[i])drawGlyph(g,'buy',x,clamp(Y(K[i].l)+9,priceTop+8,priceBottom-2),3.4);
      if(HY.crossSell[i])drawGlyph(g,'sell',x,clamp(Y(K[i].h)-9,priceTop+8,priceBottom-2),3.4);
    }
    /* 信号标注（v3）：只把「决策级」信号留在主图上，其余退到悬停里
       ① 空心圆点保留——每个信号日仍在 K 线上落一个同色空心点，作为「这天有东西」的位置线索；
       ② 默认只给三类主信号（买入 / 满仓进场 / 清仓）出文字，且文字紧贴触发那根 K 线；
       ③ 次要信号平时只有圆点，鼠标划过当天才展开该日全部信号名；
       ④ 标签不写日期——顶部读数行已经给了日期，重复只会把标签挤成两排；
       ⑤ 仍然做碰撞让位：实在放不下就只留圆点，宁可少字也不叠字。 */
    const hexA=(hex,a)=>{const m=/^#([0-9a-f]{6})$/i.exec(hex||'');if(!m)return hex||'#fff';const v=parseInt(m[1],16);return `rgba(${v>>16&255},${v>>8&255},${v&255},${a})`;};
    const byBar=new Map();
    const addBarMark=(m)=>{
      if(m.i<v0||m.i>v1)return;
      if(!byBar.has(m.i))byBar.set(m.i,[]);
      byBar.get(m.i).push(m);
    };
    HY.marks.forEach(m=>addBarMark(m));
    // 买卖箭头也纳入当日详情，确保图上的箭头与悬停信息使用同一根 K 线口径。
    for(let i=v0;i<=v1;i++){
      if(HY.crossBuy[i])addBarMark({i,text:'主力线金叉',tone:'#ff453a',side:1,prio:4,at:null,key:'maBuy',major:false});
      if(HY.crossSell[i])addBarMark({i,text:'主力线死叉',tone:'#30d158',side:-1,prio:4,at:null,key:'maSell',major:false});
    }
    const groups=[...byBar.entries()].map(([i,items])=>{
      items.sort((a,b)=>b.prio-a.prio);
      return {i,items,primary:items[0],major:items.find(x=>x.major)||null};
    }).sort((a,b)=>a.i-b.i);
    /* 焦点＝真正的鼠标悬停那一根。没有悬停时不设焦点（用区间右端只做「距离参考」），
       否则默认视图会误把最新一根的次要信号也展开成文字。 */
    const hoverIdx=st.hov!=null?clamp(st.hov,v0,v1):null;
    const focusIdx=hoverIdx!=null?hoverIdx:clamp(b,v0,v1);
    const focusGroup=hoverIdx!=null?(groups.find(x=>x.i===hoverIdx)||null):null;

    // 所有信号日都落一个小定位点：即使拥挤时没分到文字标签，也不会失去 K 线上的位置线索。
    // 主信号的圆点画大一号——扫图时先看到「有决策」的那几天，再去看细节。
    groups.forEach(group=>{
      const m=group.primary,k=K[group.i],x=X(group.i),base=group.major?2.9:2.2;
      const raw=m.at!=null?m.at:(m.side<0?k.h:k.l);
      const y=clamp(Y(raw),priceTop+3,priceBottom-3);
      const active=hoverIdx!=null&&group.i===hoverIdx;
      g.save();g.globalAlpha=active?1:.72;
      g.fillStyle='#141416';g.strokeStyle=m.tone;g.lineWidth=active?1.5:1.15;
      g.beginPath();g.arc(x,y,active?3.5:base,0,Math.PI*2);g.fill();g.stroke();
      if(active){g.fillStyle=m.tone;g.beginPath();g.arc(x,y,1.15,0,Math.PI*2);g.fill();}
      g.restore();
    });

    /* 出文字的组＝三类主信号 + 悬停日，**不做数量截断**。
       曾经用过「最多 8 个、按最新优先取」：那会让最早（最左）的决策信号被无声删掉，
       而且悬停一根远处的 K 线时还会再顶掉一条——表面上像是「隔很远也隐藏」，
       实际是总数配额在动，和标签之间的距离无关。
       现在只有真的在轨道上横向撞车才隐藏，远近一律无关。 */
    const majorGroups=groups.filter(x=>x.major);
    const labelGroups=focusGroup&&!majorGroups.includes(focusGroup)
      ? majorGroups.concat(focusGroup)
      : majorGroups;
    g.font='600 9px '+CH_FONT;
    /* 固定双轨道：标签只落在 top+2 / top+19 两条线上，绝不上下漂移。
       分两趟布：
       ① 默认层——只放三类主信号，顺序固定（新→旧）：先在不偏移的位置试两条轨道，
          都撞车才在同一行内左右微调（≤18px），最后仍放不下才隐藏；
       ② 焦点层——鼠标划过那根最后放，就地占位，被它压住的默认标签才本轮隐藏。
       这样默认标签的布局与鼠标无关：划过任意一根，除了焦点那一小块，其它标签既不消失也不换行。 */
    const laneH=16,laneY=[top+2,top+19],placed=[[],[]],items=[];
    const takenOn=(row,x,w,gap=3)=>placed[row].some(q=>x<q.x+q.w+gap&&x+w+gap>q.x);
    const maxW=Math.max(40,kx-L-6);
    const layoutOne=(group,isFocus)=>{
      const m=isFocus?group.primary:group.major;
      // 悬停日展开全部信号名；其余只写主信号本身——次要信号的个数也不提示，
      // 默认视图只留决策信息，否则「买入 +1」「买入 +2」又会变成新的噪音。
      let text=isFocus?group.items.map(x=>x.text).join(' / ')
                      :group.items.filter(x=>x.major).map(x=>x.text).join(' / ');
      if(g.measureText(text).width>maxW-12){
        let cut=text;
        while(cut.length>2&&g.measureText(cut+'…').width>maxW-12)cut=cut.slice(0,-1);
        text=cut+'…';
      }
      const w=Math.ceil(g.measureText(text).width+12),k=K[group.i],ax=X(group.i);
      const raw=m.at!=null?m.at:(m.side<0?k.h:k.l);
      /* 横向基准＝严格对齐锚点；放不下时允许在同一行内左右微调（≤18px），
         虚线折回锚点仍然读得出归属。以前一撞车就整条隐藏，右端密集时会莫名少一条。 */
      return {group,isFocus,text,w,ax,tone:m.tone,
              ay:clamp(Y(raw),priceTop+3,priceBottom-3),
              natural:clamp(ax-w/2,L+2,kx-w-2)};
    };
    // ① 默认层：最新的信号先占位（右端不至于因为被旧标签挤满而丢字）
    const defaultLayer=labelGroups.filter(x=>x!==focusGroup).slice().sort((x,y)=>y.i-x.i);
    for(const group of defaultLayer){
      const it=layoutOne(group,false);
      let row=-1,bx=it.natural;
      search:
      for(const dx of [0,-6,6,-12,12,-18,18])
        for(const r of [0,1]){
          const x=clamp(it.natural+dx,L+2,kx-it.w-2);
          if(takenOn(r,x,it.w))continue;
          row=r;bx=x;break search;
        }
      if(row<0)continue;                // 两轨都放不下：这个标签本轮不画，圆点仍在
      it.x=bx;it.y=laneY[row];
      placed[row].push({x:bx,w:it.w,it});
      items.push(it);
    }
    // ② 焦点层：就地占位，不重排别人
    if(focusGroup){
      const it=layoutOne(focusGroup,true);
      let row=-1,bx=it.natural;
      for(const dx of [0,-6,6,-12,12,-18,18]){
        for(const r of [0,1]){
          const x=clamp(it.natural+dx,L+2,kx-it.w-2);
          if(takenOn(r,x,it.w,1))continue;   // 焦点允许贴得更紧，少让一条默认标签消失
          row=r;bx=x;break;
        }
        if(row>=0)break;
      }
      if(row<0){
        // 两行都被默认标签占着：焦点优先，挑重叠最少的那一行，把撞上的默认标签摘掉。
        let bestN=Infinity;
        for(const r of [0,1])
          for(const dx of [0,-6,6,-12,12,-18,18]){
            const x=clamp(it.natural+dx,L+2,kx-it.w-2);
            const n=placed[r].filter(q=>x<q.x+q.w+3&&x+it.w+3>q.x).length;
            if(n<bestN){bestN=n;row=r;bx=x;}
          }
        const hit=placed[row].filter(q=>bx<q.x+q.w+3&&bx+it.w+3>q.x);
        hit.forEach(q=>{q.it.hidden=true;});
        placed[row]=placed[row].filter(q=>!q.it.hidden);
      }
      it.x=bx;it.y=laneY[row];
      items.push(it);
    }
    const layouts=items.filter(it=>!it.hidden);
    // 本轮实际画出的标签快照：供自检 / 调试确认「隐藏只发生在横向撞车处」。
    st.g.hyLabels=layouts.map(L=>({text:L.text,x:Math.round(L.x),w:Math.round(L.w),row:L.y===laneY[1]?1:0,focus:L.isFocus,ax:Math.round(L.ax)}));

    // 先画引导线再画标签：标签底衬不透明，后画才能保证线不穿过文字。
    // 虚线从标签底边中点下到标注带底沿，再垂直落到定位点——两段折线比一条斜线更容易读。
    layouts.forEach(L=>{
      g.save();
      g.globalAlpha=L.isFocus?.8:.42;g.strokeStyle=L.tone;g.lineWidth=.85;g.setLineDash([2,3]);
      g.beginPath();g.moveTo(L.x+L.w/2,L.y+laneH);g.lineTo(L.ax,priceTop+4);g.lineTo(L.ax,L.ay);g.stroke();g.setLineDash([]);
      g.restore();
    });
    layouts.forEach(L=>{
      g.save();
      // 悬停那条加同色微光：轨道上一眼能认出「我现在指着的是哪一条」
      if(L.isFocus){g.shadowColor=hexA(L.tone,.6);g.shadowBlur=9;}
      g.fillStyle=L.isFocus?hexA(L.tone,.34):'#1c1c1f';
      g.strokeStyle=hexA(L.tone,L.isFocus?1:.66);g.lineWidth=L.isFocus?1.3:.9;
      g.beginPath();if(g.roundRect)g.roundRect(L.x,L.y,L.w,laneH,4);else g.rect(L.x,L.y,L.w,laneH);g.fill();g.stroke();
      g.shadowBlur=0;
      g.setLineDash([]);g.font='600 9px '+CH_FONT;g.textAlign='left';g.fillStyle=L.isFocus?'#ffffff':L.tone;
      g.fillText(L.text,L.x+6,L.y+11);
      g.restore();
    });
  }else if(ZY){
    /* 智眼全叠加：KUP 红 / KDN 青（阳线空心、阴线实心，影线分两段不穿空腔），ZT1 10% 涨停紫实心，ZT2 20% 涨停黄实心 */
    const zBodyW=Math.max(1.4,bw*.62),zHalf=zBodyW/2;
    for(let i=v0;i<=v1;i++){
      const k=K[i],x=X(i);
      const isZt2=ZY.zt2[i],isZt1=ZY.zt1[i];
      const col=isZt2?'#ffd60a':isZt1?'#e040fb':(ZY.kup[i]?'#ff453a':'#64d2ff');
      const hollow=!isZt1&&!isZt2&&k.c>=k.o;
      const bt=Y(Math.max(k.o,k.c)),bb=Y(Math.min(k.o,k.c)),bh=Math.max(1,bb-bt);
      g.strokeStyle=col;g.fillStyle=col;g.lineWidth=Math.max(.8,bw*.12);
      g.beginPath();g.moveTo(x,Y(k.h));g.lineTo(x,bt);g.stroke();
      g.beginPath();g.moveTo(x,bb);g.lineTo(x,Y(k.l));g.stroke();
      if(!hollow){g.fillRect(x-zHalf,bt,zBodyW,bh);}
      else{g.lineWidth=clamp(bw*.14,1.1,1.6);g.strokeRect(x-zHalf,bt+.5,zBodyW,Math.max(1,bh-1));}
    }
    polyline(g,ZY.duoKong,v0,v1,X,Y,'#f5f5f7',1.3);
    polyline(g,ZY.niuLine,v0,v1,X,Y,'#ff453a',1.7);
    polyline(g,ZY.xiongLine,v0,v1,X,Y,'#30d158',1.7);
    g.font='700 10px '+CH_FONT;g.textAlign='center';
    for(let i=v0;i<=v1;i++){
      const x=X(i);
      if(ZY.bPoint[i]){
        const y=clamp(Y(K[i].l)+11,priceTop+10,priceBottom-3);
        g.lineWidth=3;g.strokeStyle=PANE_BG;g.lineJoin='round';g.strokeText('B',x,y);
        g.fillStyle='#ff453a';g.fillText('B',x,y);
      }
      if(ZY.sPoint[i]){
        const y=clamp(Y(K[i].h)-5,priceTop+10,priceBottom-3);
        g.lineWidth=3;g.strokeStyle=PANE_BG;g.lineJoin='round';g.strokeText('S',x,y);
        g.fillStyle='#30d158';g.fillText('S',x,y);
      }
    }
    g.textAlign='left';g.lineJoin='miter';
  }else if(CY){
    const cBodyW=Math.max(1.4,bw*.62),cHalf=cBodyW/2;
    for(let i=v0;i<=v1;i++){
      const k=K[i],x=X(i);
      const col=CY.bullState[i]?'#ff453a':(CY.bearState[i]?'#30d158':(k.c>=k.o?'#ff453a':'#30d158'));
      const hollow=k.c>=k.o;
      const bt=Y(Math.max(k.o,k.c)),bb=Y(Math.min(k.o,k.c)),bh=Math.max(1,bb-bt);
      g.strokeStyle=col;g.fillStyle=col;g.lineWidth=Math.max(.8,bw*.12);
      g.beginPath();g.moveTo(x,Y(k.h));g.lineTo(x,bt);g.stroke();
      g.beginPath();g.moveTo(x,bb);g.lineTo(x,Y(k.l));g.stroke();
      if(!hollow){g.fillRect(x-cHalf,bt,cBodyW,bh);}
      else{g.lineWidth=clamp(bw*.14,1.1,1.6);g.strokeRect(x-cHalf,bt+.5,cBodyW,Math.max(1,bh-1));}
    }
    polyline(g,CY.upLine,v0,v1,X,Y,'#ff58e5',1.6);
    polyline(g,CY.downLine,v0,v1,X,Y,'#20abff',1.5);
    g.font='700 10px '+CH_FONT;g.textAlign='center';
    for(let i=v0;i<=v1;i++){
      const x=X(i);
      if(CY.finalB[i]){
        const y=clamp(Y(K[i].l)+11,priceTop+10,priceBottom-3);
        const lbl=CY.star[i]>=3?(CY.star[i]+'★'):'B';
        g.lineWidth=3;g.strokeStyle=PANE_BG;g.lineJoin='round';g.strokeText(lbl,x,y);
        g.fillStyle=CY.star[i]>=3?'#ffd60a':'#ff453a';g.fillText(lbl,x,y);
      }
      if(CY.finalS[i]){
        const y=clamp(Y(K[i].h)-5,priceTop+10,priceBottom-3);
        g.lineWidth=3;g.strokeStyle=PANE_BG;g.lineJoin='round';g.strokeText('S',x,y);
        g.fillStyle='#30d158';g.fillText('S',x,y);
      }
    }
    g.textAlign='left';g.lineJoin='miter';
  }else{
    /* 均线口径沿用同一套 K 线读法：阳线空心、阴线实心，影线到实体边缘就停，不穿空腔。 */
    const sBodyW=Math.max(1.4,bw*.62),sHalf=sBodyW/2;
    for(let i=v0;i<=v1;i++){
      const k=K[i],up=k.c>=k.o,color=up?'#ff453a':'#30d158',x=X(i);
      const bt=Y(Math.max(k.o,k.c)),bb=Y(Math.min(k.o,k.c)),bh=Math.max(1.2,bb-bt);
      g.strokeStyle=color;g.fillStyle=color;g.lineWidth=Math.max(1,bw*.13);
      g.beginPath();g.moveTo(x,Y(k.h));g.lineTo(x,bt);g.stroke();
      g.beginPath();g.moveTo(x,bb);g.lineTo(x,Y(k.l));g.stroke();
      if(!up)g.fillRect(x-sHalf,bt,sBodyW,bh);
      else{g.lineWidth=clamp(bw*.14,1.1,1.6);g.strokeRect(x-sHalf,bt+.5,sBodyW,Math.max(1,bh-1));}
    }
  }
  /* ===== 布林波段 + BBI 的叠加层 =====
     白线画在 K 线之上（原公式里 BBI 也是后声明后绘制），价格量纲相同，共用同一根 Y 轴。
     线宽固定 1.6：它是这条口径里唯一的连续线，比 MA 稍粗一点就够分辨，再粗会把实心阳线切断。
     B / S 用「深色描边 + 彩色字」画在 K 线外侧（B 在最低价下方、S 在最高价上方），
     不用实心胶囊——单个字母做成贴纸反而比两个字更花。描边保证压在影线/实心上仍然清晰。 */
  if(BB){
    polyline(g,BB.bbi,v0,v1,X,Y,'#f5f5f7',1.6);
    g.font='700 10px '+CH_FONT;g.textAlign='center';
    const mark=(i,y,ch,color)=>{
      // 先描边后填色：同一个字母画两遍，外圈挖出一层底色，字才不会被 K 线吃掉
      g.lineWidth=3;g.strokeStyle=PANE_BG;g.lineJoin='round';g.strokeText(ch,X(i),y);
      g.fillStyle=color;g.fillText(ch,X(i),y);
    };
    for(let i=v0;i<=v1;i++){
      if(BB.buy[i])mark(i,clamp(Y(K[i].l)+12,priceTop+10,priceBottom-3),'B','#ffd60a');
      if(BB.sell[i])mark(i,clamp(Y(K[i].h)-5,priceTop+10,priceBottom-3),'S','#30d158');
    }
    g.textAlign='left';g.lineJoin='miter';
  }
  // ==================== 副图 1 · 波段信号灯（恢复原版融合式图形） ====================
  if(panePos.wave){
  /*
   * 保留原图最有价值的视觉语言：一张坐标图里同时呈现评分曲线、KDJ 色带和事件标记。
   * 正向评分 0~100 与 KDJ 0~100 共用零轴以上区域；负向评分 -100~0 位于零轴以下。
   * 不再拆成上下两条轨道，也不增加新的图形类别。本段只负责视觉绘制，不参与模型计算。
   */
  const P=st.wave,IN=st.ind;
  g.save();paneBox(g,L,kx,waveTop,waveBottom,boxPad);
  /* 事件带从 3 行扩到 4 行：最上面新增「信号」行放主升共振 / 真底反转，
     所以带宽按副图高度的 32% 反推（下限 44px 保证四行标签不挤在一起，
     上限 55% 防止副图很矮时绘图区被事件带吃掉）。 */
  const headH=MOBILE?34:22,stripH=Math.round(Math.min(clamp(aiH*(MOBILE?.30:.32),MOBILE?38:44,56),aiH*.5)),laneH=stripH/4;
  const plotTop=waveTop+headH+3,plotBottom=waveBottom-stripH-1;
  const plotH=Math.max(22,plotBottom-plotTop);
  // 与原版相同：零轴以上占 62%，零轴以下占 38%。KDJ 只映射到零轴以上。
  const upH=plotH*.62,zeroY=plotTop+upH,dnH=plotH-upH;
  const sy=v=>v>=0?zeroY-Math.min(v,100)/100*upH:zeroY+Math.min(-v,100)/100*dnH;
  /* 颜色一律取项目调色板的红 / 绿，不再用降饱和的自定义色：
     副图与主图涨跌色同源后，红＝多方、绿＝空方的语义在五张图里才是一致的。 */
  const C={
    up:'#ff453a',down:'#30d158',
    upBand:'rgba(255,69,58,.52)',downBand:'rgba(48,209,88,.44)',
    upArea:'rgba(255,69,58,.075)',downArea:'rgba(48,209,88,.065)',
    ref:'#5a5b60',axis:'#c7c7cc',muted:'#8e8e93',
    hi:'#ff7a6e',mid:'#9a9aa2',low:'#64d2ff'
  };
  const finP=!!(P&&Array.isArray(P.score));
  const score=P?.score||[];
  const pv=finP?score[pi]:null;
  const phase=IN?.phase?.[pi],kv=IN?.kdjK?.[pi],dv=IN?.kdjD?.[pi];
  const kdjState=(k,d)=>{
    if(!fin(k)||!fin(d))return 'KDJ预热中';
    let z='中轴附近';
    if(k>=90&&d>=90)z='高压区';else if(k>=90||d>=90)z='高位观察';
    else if(k<=10&&d<=10)z='低压区';else if(k<=10||d<=10)z='低位观察';
    else if(k>50&&d>50)z='中高位';else if(k<50&&d<50)z='中低位';
    return z+' · '+(k>d?'K>D':k<d?'K<D':'K=D');
  };

  // 参考线轻量呈现：90/50/10 是 KDJ 位置参考，0 是评分方向分界，-50 是风险观察线。
  /* 手机右侧只有 42px 通道，中文参考标签会挤成一团；只留数值，颜色已经区分含义 */
  const refs=MOBILE?[
    [90,'90',C.hi,[3,4]],[50,'50',C.mid,[]],[10,'10',C.low,[3,4]],
    [0,'0',C.axis,[]],[-50,'−50',C.ref,[3,4]]
  ]:[
    [90,'逆顶 90',C.hi,[3,4]],[50,'中轴 50',C.mid,[]],[10,'抄底 10',C.low,[3,4]],
    [0,'0',C.axis,[]],[-50,'-50',C.ref,[3,4]]
  ];
  /* 当前值徽标（左边缘与参照线文字同一列 kx+7）先算位置：它落点所在的那一行标签让位，
     只保留参考线。理由是徽标是实心药丸，压在 9px 文字上会把字切成两半；
     与其半遮半掩，不如让那一行只显示数值——数值本身就是「我在这里」。 */
  const badge=(!MOBILE&&fin(pv))?(()=>{
    const tag=(pv>0?'+':'')+pv.toFixed(0);
    g.font='600 9px '+CH_FONT;
    /* 胶囊两端是半圆（半径 8），左右留白必须 ≥ 半径才不会被弧线切字，
       所以宽度按「文字 + 16」算，文字在胶囊内居中，而不是固定左移 5px。 */
    const tw=g.measureText(tag).width,w=Math.max(33,tw+16);
    return {tag,tw,w,x:kx+7,y:clamp(sy(pv),plotTop+8,plotBottom-8)};
  })():null;
  const usedLabelY=[];
  refs.forEach(([v,label,color,dash])=>{
    const y=Math.round(sy(v))+.5;
    g.strokeStyle=color;g.globalAlpha=v===0?0.86:.66;g.lineWidth=dash.length?.8:1;
    g.setLineDash(dash);g.beginPath();g.moveTo(L,y);g.lineTo(kx,y);g.stroke();g.setLineDash([]);g.globalAlpha=1;
    if(MOBILE)return;                                           // 手机右侧不再挂任何文字
    if(!(kx+8<W-18))return;
    if(badge&&Math.abs(y-badge.y)<10)return;                    // 徽标停在这一行，文字让位
    if(usedLabelY.some(q=>Math.abs(q-y)<9))return;              // 10 与 0 这类相邻线太近，只留上面那条的字
    usedLabelY.push(y);
    g.font='9px '+CH_FONT;g.fillStyle=v===0?'#A1A2A8':v===90?C.hi:v===50?C.mid:v===10?C.low:'#777980';
    g.fillText(label,kx+7,y+3);
  });

  // 主升共振 / 真底反转：不再画进评分区。
  // 原来的竖柱散落在曲线与色带之间，既挤占了 KDJ 区域，也很难一眼认出是「事件」；
  // 现在统一到底部事件带最上面一行（信号行），用五角星 / 圆点表达，见 strip 部分。

  // KDJ 色带：每根 K 线在 K / D 之间画一段窄色带；只用红绿区分相对位置，不再另画独立 KDJ 曲线图。
  // 底色透明度取 40% / 34% —— 再淡就和面板底色糊在一起（曾用 20% 时几乎看不清是色带还是噪点）。
  const bandW=Math.max(.8,Math.min(4.6,bw*.76));
  if(IN)for(let i=v0;i<=v1;i++){
    const k=IN.kdjK?.[i],d=IN.kdjD?.[i];if(!fin(k)||!fin(d))continue;
    const x=X(i),y1=sy(clamp(k,0,100)),y2=sy(clamp(d,0,100));
    g.fillStyle=k>d?C.upBand:C.downBand;
    g.fillRect(x-bandW/2,Math.min(y1,y2),bandW,Math.max(1,Math.abs(y2-y1)));
  }
  // 金叉 / 死叉仍用原版小三角，位置固定在 KDJ 区域边缘，不新增图标种类。
  const tri=(x,y,size,up,color)=>{
    g.fillStyle=color;g.beginPath();
    if(up){g.moveTo(x,y-size);g.lineTo(x+size*.86,y+size*.7);g.lineTo(x-size*.86,y+size*.7);}
    else{g.moveTo(x,y+size);g.lineTo(x+size*.86,y-size*.7);g.lineTo(x-size*.86,y-size*.7);}
    g.closePath();g.fill();
  };
  const crossSize=Math.max(2.1,Math.min(3.7,bw*.62));
  if(IN)for(let i=v0;i<=v1;i++){
    const x=X(i);
    if(IN.kdjUp?.[i])tri(x,sy(7),crossSize,true,C.up);
    if(IN.kdjDown?.[i])tri(x,sy(93),crossSize,false,C.down);
  }

  // AI 评分曲线：正分柔和暖红、负分柔和绿；曲线与零轴之间用低透明度面积辅助读方向。
  const drawScoreSeg=(xa,va,xb,vb)=>{
    const positive=(va+vb)>=0,col=positive?C.up:C.down,fill=positive?C.upArea:C.downArea;
    const ya=sy(va),yb=sy(vb);
    g.fillStyle=fill;g.beginPath();g.moveTo(xa,zeroY);g.lineTo(xa,ya);g.lineTo(xb,yb);g.lineTo(xb,zeroY);g.closePath();g.fill();
    g.strokeStyle=col;g.lineWidth=1.8;g.lineCap='round';g.lineJoin='round';g.beginPath();g.moveTo(xa,ya);g.lineTo(xb,yb);g.stroke();
  };
  if(finP)for(let i=v0;i<v1;i++){
    const va=score[i],vb=score[i+1];if(!fin(va)||!fin(vb))continue;
    const xa=X(i),xb=X(i+1);
    if((va>=0)===(vb>=0))drawScoreSeg(xa,va,xb,vb);
    else{
      const t=va/(va-vb),xm=xa+(xb-xa)*t;
      drawScoreSeg(xa,va,xm,0);drawScoreSeg(xm,0,xb,vb);
    }
  }
  g.lineCap='butt';g.lineJoin='miter';

  // 当前读数点与右侧徽标：徽标左边缘与参照线文字同一列（kx+7），不再单独右移一段。
  if(fin(pv)){
    const x=X(pi),y=sy(pv),col=pv>=0?C.up:C.down;
    g.fillStyle=PANE_BG;g.beginPath();g.arc(x,y,4.6,0,Math.PI*2);g.fill();
    g.fillStyle=col;g.beginPath();g.arc(x,y,2.8,0,Math.PI*2);g.fill();
    if(badge&&badge.x+badge.w<W-4){
      g.font='600 9px '+CH_FONT;
      /* 胶囊形：高度 16px，圆角取半径 8 正好吃掉整条边，两端是半圆。
         方块圆角在深色底上容易被读成「标签贴纸」，胶囊更像一枚读数。 */
      g.fillStyle=col;g.beginPath();
      if(g.roundRect)g.roundRect(badge.x,badge.y-8,badge.w,16,8);else g.rect(badge.x,badge.y-8,badge.w,16);
      g.fill();
      g.fillStyle='#171719';g.textAlign='center';g.fillText(badge.tag,badge.x+badge.w/2,badge.y+3);g.textAlign='left';
    }
  }

  // 标题行：第一行放「名称 + 核心评分 + 触发信号胶囊 / 方向结论」；第二行放紧凑的辅助上下文
  let hx=pL;const hy=waveTop+(MOBILE?15:15);
  paneTitle(g,'波段信号灯',hx,hy);hx+=g.measureText('波段信号灯').width+9;
  if(fin(pv)){
    const col=pv>=0?C.up:C.down,tag=(pv>0?'+':'')+pv.toFixed(0);
    g.font='700 12px '+CH_FONT;g.fillStyle=col;g.fillText(tag,hx,hy);hx+=g.measureText(tag).width+6;
    if(!MOBILE){
      g.font='10px '+CH_FONT;g.fillStyle='#989AA1';const typ=pv>=0?'买入评分':'卖出压力';g.fillText(typ,hx,hy);hx+=g.measureText(typ).width+12;
    }
  }else{
    g.font='10px '+CH_FONT;g.fillStyle='#777980';g.fillText('指标预热中',hx,hy);hx+=g.measureText('指标预热中').width+10;
  }
  if(MOBILE){
    // 槽位 1（左）：核心状态结论紧跟在分数后；槽位 2（右）：仅在触发信号时亮出统一胶囊
    if(fin(pv)){
      const dirTxt=pv>=62?'偏强':pv>=0?'偏多':pv<=-60?'高风险':'卖出压力';
      const dirCol=pv>=62?'#ff8a80':pv>=0?'#98989f':'#32d74b';
      g.font='600 10.5px '+CH_FONT;g.fillStyle=dirCol;g.fillText(dirTxt,hx,hy);
      hx+=g.measureText(dirTxt).width+6;
    }
    const sigPill=P?.main?.[pi]?['主升共振','bull','mainRise']
      :P?.trueBottom?.[pi]?['真底反转','bull','trueBottom']
      :P?.res1?.[pi]?['副图1共振','bull','res1']
      :IN?.enhanced?.[pi]?['增强出击','bull','enhanced']
      :IN?.strike?.[pi]?['底部出击','bull','strike']
      :IN?.kdjDown?.[pi]?['KDJ死叉','bear','dead']
      :IN?.kdjUp?.[pi]?['KDJ金叉','bull','gold']
      :null;
    if(sigPill)panePill(g,sigPill[0],pR,hy,sigPill[1],sigPill[2],hx+4);
    // 槽位 3（第二行左）：紧凑低调的辅助读数
    const segs=[];
    if(fin(kv)&&fin(dv)){
      const state=kdjState(kv,dv).split(' · ')[0];
      segs.push({t:`K${kv.toFixed(0)} D${dv.toFixed(0)}`,c:'#8e8e93'});
      segs.push({t:state,c:'#8e8e93'});
    }
    if(fin(phase))segs.push({t:'阶段 '+phase.toFixed(0),c:'#8e8e93'});
    paneSubLine(g,segs,pL,waveTop+28,pR);
  }else{
    if(fin(phase)){
      const t='阶段 '+phase.toFixed(0);g.font='10px '+CH_FONT;g.fillStyle='#8F9097';
      if(hx+g.measureText(t).width<kx-6){g.fillText(t,hx,hy);hx+=g.measureText(t).width+10;}
    }
    if(fin(kv)&&fin(dv)){
      const t='K '+kv.toFixed(0)+'  D '+dv.toFixed(0)+' · '+kdjState(kv,dv);
      const zone=kdjState(kv,dv),zoneColor=(zone.includes('高压')||zone.includes('高位'))?'#D28B83':(zone.includes('低压')||zone.includes('低位'))?'#79AFC5':kv>dv?C.up:C.down;
      g.font='10px '+CH_FONT;g.fillStyle=zoneColor;
      if(hx+g.measureText(t).width<kx-6){g.fillText(t,hx,hy);hx+=g.measureText(t).width+10;}
    }
    const activeSignals=[];
    if(P?.main?.[pi])activeSignals.push(['主升共振',GLYPH.mainRise.color]);
    else if(P?.trueBottom?.[pi])activeSignals.push(['真底反转',GLYPH.trueBottom.color]);
    if(P?.res1?.[pi])activeSignals.push(['副图1共振',GLYPH.res1.color]);
    activeSignals.forEach(([t,c])=>{
      g.font='10px '+CH_FONT;const w=g.measureText(t).width;
      if(hx+w+8<kx-5){g.fillStyle=c;g.fillText(t,hx,hy);hx+=w+10;}
    });
  }

  /* 底部事件带：四行，从上到下＝信号 / 阶段 / 共振 / 量能。
     最上面一行专门放两个最高级别信号：黄色钻石＝主升共振，紫色圆点＝真底反转。
     它们原来以竖柱形式散落在评分区里，既压住 KDJ 色带，也很难被认成「事件」；
     挪到独立一行后，扫一眼这一行就知道哪些 K 线触发了强信号。 */
  const sTop=plotBottom,cy=[0,1,2,3].map(j=>sTop+laneH*(j+.5));
  const bwid=Math.max(1.2,bw*.56);
  /* 事件带符号尺寸统一按「视觉半径」给：gS 是阶段 / 共振行的基准，sigR 是信号行（钻石 / 圆点）。
     形状之间的光学差由 GLYPH_OPT 补偿，所以这里不再给圆形单独放大、也不给三角单独缩小；
     以前圆点撑满整行、三角缩成一点，是因为两者共用了一个像素半径。 */
  const gS=clamp(laneH*.30,2.4,3.6);
  const sigR=clamp(laneH*.36,2.8,4.4);
  const laneFont=laneH>=13?9:laneH>=10?8:7;
  g.font=laneFont+'px '+CH_FONT;g.fillStyle='#82848B';
  if(!MOBILE)['信号','阶段','共振','量能'].forEach((t,j)=>g.fillText(t,kx+7,cy[j]+3));
  if(P)for(let i=v0;i<=v1;i++){
    const x=X(i);
    if(P.main?.[i])drawGlyph(g,'mainRise',x,cy[0],sigR);
    else if(P.trueBottom?.[i])drawGlyph(g,'trueBottom',x,cy[0],sigR);
  }
  if(IN)for(let i=v0;i<=v1;i++){
    const x=X(i);
    if(IN.warning?.[i])drawGlyph(g,'warn',x,cy[1],laneH*.36,bwid);
    else if(IN.extremeHigh?.[i])drawGlyph(g,'hot',x,cy[1],laneH*.36,bwid);
    if(IN.strike?.[i])drawGlyph(g,'strike',x,cy[1],gS);
    if(IN.enhanced?.[i])drawGlyph(g,'enhanced',x,cy[1],gS);
    if(P?.res1?.[i])drawGlyph(g,'res1',x,cy[2],gS,bwid);
    else if(IN.platformBreak?.[i])drawGlyph(g,'brk',x,cy[2],gS*.82);
    if(st.indVolumeAvailable){
      if(IN.volExpand?.[i])drawGlyph(g,'volUp',x,cy[3],laneH*.34,bwid);
      else if(IN.volShrink?.[i])drawGlyph(g,'volDown',x,cy[3],laneH*.34,bwid);
      if(IN.lowVolume?.[i])drawGlyph(g,'lowVol',x,cy[3],gS*.9);
    }
  }
  g.restore();}
  // ==================== 副图 2 · MACD（百分比口径） ====================
  /* 四色柱体是这套指标的核心语言：红实心＝零上加速、红空心＝零上衰竭、
     青实心＝零下杀跌、洋红加粗＝零下拐头。文字只在「二次金叉 / 底背离」出现，
     普通金叉用三角标记，避免原版每个金叉都写字导致的重叠。 */
  if(panePos.macd){
  const M=st.macd,P=st.wave;
  g.save();paneBox(g,L,kx,macdTop,macdBottom,boxPad);
  const headH=MOBILE?34:18,plotT=macdTop+headH,plotB=macdBottom-4;
  const zeroY=(plotT+plotB)/2,half=Math.max(6,(plotB-plotT)/2);
  let mx=0;if(M)for(let i=v0;i<=v1;i++){mx=Math.max(mx,Math.abs(M.macd1[i]||0),Math.abs(M.diff[i]||0),Math.abs(M.dea[i]||0));}
  mx=Math.max(mx*1.12,.001);
  const Ym=v=>zeroY-clamp(v,-mx,mx)/mx*half;
  // 零轴
  g.strokeStyle='#3a3a3c';g.lineWidth=1;g.beginPath();g.moveTo(L,zeroY);g.lineTo(kx,zeroY);g.stroke();
  if(!MOBILE){g.font='9px '+CH_FONT;g.fillStyle='#6e6e73';g.fillText('0',kx+7,zeroY+3);}
  if(M){
    // 柱体：四态严格等宽、等间距，空心柱描边内缩以避免外扩变粗
    const mw=Math.max(1.2,bw*.56);
    for(let i=v0;i<=v1;i++){
      const v=M.macd1[i],sg=M.stage[i],x=X(i);
      if(!fin(v)||sg==null)continue;
      const y1=Ym(v),top2=Math.min(zeroY,y1),h2=Math.max(1,Math.abs(y1-zeroY)),bx=x-mw/2;
      if(sg===0){g.fillStyle='#ff453a';g.fillRect(bx,top2,mw,h2);}
      else if(sg===1){
        const lw=clamp(bw*.09,.7,1);
        g.strokeStyle='#ff453a';g.lineWidth=lw;
        g.strokeRect(bx+lw/2,top2+lw/2,Math.max(.5,mw-lw),Math.max(.5,h2-lw));
      }
      else if(sg===2){g.fillStyle='#64d2ff';g.fillRect(bx,top2,mw,h2);}
      else {g.fillStyle='#ff2d95';g.fillRect(bx,top2,mw,h2);}
    }
    // 零轴补画一次：柱体密集时它会被吃掉，而它恰恰是判断「水上 / 水下」的基准
    g.strokeStyle='#5a5a5e';g.lineWidth=1;g.beginPath();g.moveTo(L,zeroY);g.lineTo(kx,zeroY);g.stroke();
    // DIFF / DEA
    polyline(g,M.diff,v0,v1,X,Ym,'#f5f5f7',1.1);
    polyline(g,M.dea,v0,v1,X,Ym,'#ffd60a',1.1);
    // 信号标注：全部锚定到 DIFF/DEA 曲线上的精确位置（先画暗底环圆点，再用细线连向符号），
    // 并按优先级互斥（strongCross > twice > waterUp > waterDn），避免同柱符号互相压叠。
    const markOnCurve=(x,ay,gy,key,col)=>{
      g.strokeStyle=col;g.globalAlpha=.65;g.lineWidth=1;
      g.beginPath();g.moveTo(x,ay);g.lineTo(x,gy);g.stroke();
      g.globalAlpha=1;
      g.fillStyle=PANE_BG;g.beginPath();g.arc(x,ay,3.2,0,Math.PI*2);g.fill();
      g.fillStyle=col;g.beginPath();g.arc(x,ay,1.8,0,Math.PI*2);g.fill();
      g.fillStyle=PANE_BG;g.beginPath();g.arc(x,gy,4.8,0,Math.PI*2);g.fill();
      drawGlyph(g,key,x,gy,Math.max(3.3,Math.min(4.3,bw*.76)));
    };
    for(let i=v0;i<=v1;i++){
      const x=X(i),d=M.diff[i],e=M.dea[i];
      if(!fin(d)||!fin(e))continue;
      const crossY=Ym((d+e)/2),diffY=Ym(d);
      const upKey=P?.strongCross?.[i]?'macdStrong':M.twice[i]?'macdTwice':M.waterUp[i]?'macdGold':M.waterDn[i]?'macdWater':null;
      if(upKey){
        const gy=clamp(crossY-10,plotT+6,plotB-6);
        markOnCurve(x,crossY,gy,upKey,GLYPH[upKey].color);
        if(!MOBILE&&bw>=6.2&&(upKey==='macdStrong'||upKey==='macdTwice')){
          g.font='600 9px '+CH_FONT;g.fillStyle=GLYPH[upKey].color;g.textAlign='center';
          g.fillText(upKey==='macdStrong'?'强势金叉':'二次金叉',x,Math.max(plotT+9,gy-7));g.textAlign='left';
        }
      }
      if(M.crossDn[i]){
        const gy=clamp(crossY+10,plotT+6,plotB-6);
        markOnCurve(x,crossY,gy,'macdDeath',GLYPH.macdDeath.color);
      }else if(M.diverge[i]){
        const gy=clamp(diffY+10,plotT+6,plotB-6);
        markOnCurve(x,diffY,gy,'diverge',GLYPH.diverge.color);
        if(!MOBILE&&bw>=5.8){
          g.font='9px '+CH_FONT;g.fillStyle=GLYPH.diverge.color;g.textAlign='center';
          g.fillText('底背离',x,Math.min(plotB-2,gy+12));g.textAlign='left';
        }
      }
    }
  }
  // 标题栏：第一行放「MACD + 动能状态 + 触发信号胶囊」；第二行放紧凑弱化的数值参考
  let hx=pL;const hy=macdTop+(MOBILE?15:13);
  const macdName=MOBILE?'MACD':'MACD(12,26,9)';
  paneTitle(g,macdName,hx,hy);hx+=g.measureText(macdName).width+8;
  if(!MOBILE){g.font='9px '+CH_FONT;g.fillStyle='#6e6e73';g.fillText('百分比',hx,hy);hx+=g.measureText('百分比').width+10;}
  if(M){
    const SG=[['零上加速','#ff453a'],['零上衰竭','#ff8a80'],['零下杀跌','#64d2ff'],['零下拐头','#ff2d95']];
    const sg=M.stage[pi],df=M.diff[pi],de=M.dea[pi],m1=M.macd1[pi];
    g.font='10px '+CH_FONT;
    const crossMeta=P?.strongCross?.[pi]?['强势金叉','bull','macdStrong']
      :M.twice[pi]?['二次金叉','bull','macdTwice']
      :M.waterUp[pi]?['水上金叉','bull','macdGold']
      :M.waterDn[pi]?['水下金叉','bull','macdWater']
      :M.diverge[pi]?['底背离','bull','diverge']
      :M.crossDn[pi]?['死叉','bear','macdDeath']
      :null;
    if(MOBILE){
      if(sg!=null){
        g.font='600 10.5px '+CH_FONT;g.fillStyle=SG[sg][1];g.fillText(SG[sg][0],hx,hy);
        hx+=g.measureText(SG[sg][0]).width+6;
      }
      if(crossMeta)panePill(g,crossMeta[0],pR,hy,crossMeta[1],crossMeta[2],hx+4);
      paneSubLine(g,[
        {t:'DIFF '+(fin(df)?df.toFixed(2):'—'),c:'#8e8e93'},
        {t:'DEA '+(fin(de)?de.toFixed(2):'—'),c:'#8e8e93'},
        {t:'柱 '+(fin(m1)?m1.toFixed(2):'—'),c:'#8e8e93'}
      ],pL,macdTop+28,pR);
    }else{
      const crossLabel=crossMeta?crossMeta[0]:'';
      const crossColor=crossMeta?(crossMeta[1]==='bear'?'#30d158':'#ffd60a'):'';
      if(crossLabel){g.fillStyle=crossColor;g.fillText(crossLabel,hx,hy);hx+=g.measureText(crossLabel).width+9;}
      if(sg!=null&&hx<kx-70){g.fillStyle=SG[sg][1];g.fillText(SG[sg][0],hx,hy);hx+=g.measureText(SG[sg][0]).width+10;}
      g.fillStyle='#98989f';
      const rd=`DIFF ${fin(df)?df.toFixed(2):'—'}  DEA ${fin(de)?de.toFixed(2):'—'}  柱 ${fin(m1)?m1.toFixed(2):'—'}`;
      if(hx+g.measureText(rd).width<kx-6)g.fillText(rd,hx,hy);
    }
  }else{g.font='10px '+CH_FONT;g.fillStyle='#6e6e73';g.fillText('指标预热中',hx,hy);}
  if(!MOBILE){g.font='9px '+CH_FONT;g.fillStyle='#6e6e73';g.fillText(mx.toFixed(2),kx+7,plotT+8);g.fillText((-mx).toFixed(2),kx+7,plotB-1);}
  g.restore();}
  // ==================== 副图 3 · 成交量 ====================
  if(panePos.vol){
  g.save();paneBox(g,L,kx,volTop,volBottom,boxPad);
  paneTitle(g,'成交量',pL,volTop+(MOBILE?15:14));
  const kk=K[pi];
  if(kk){
    if(MOBILE){
      const vm5=st.ind?.volMA5?.[pi],vr=fin(vm5)&&vm5>0&&kk.v>0?kk.v/vm5:null;
      const isUp=kk.c>=kk.o;
      const stTxt=(st.indVolumeAvailable&&st.ind?.volShrink?.[pi])?(isUp?' · 缩量':' · 缩量回落'):'';
      g.font='600 10.5px '+CH_FONT;g.fillStyle='#c7c7cc';
      const vx=pL+g.measureText('成交量').width+8,vt=volWan(kk.v)+(vr!=null?` · ${vr.toFixed(1)}×`:'')+stTxt;
      g.fillText(vt,vx,volTop+15);
    }else{
      g.font='10px '+CH_FONT;g.fillStyle='#98989f';g.fillText(volWan(kk.v),L+43,volTop+14);
    }
  }
  const barH=Math.max(10,volBottom-volTop-(MOBILE?40:22));
  /* 均线要和柱体共用一个纵轴刻度：MA5/MA10 的窗口可能跨到视野左侧，
     于是会略微高于「视野内最高单日量」。若各画各的刻度，线的高度就没有可比性了，
     所以先把刻度抬到 max(单日量, MA) 再统一使用。 */
  let vmax=vm;
  for(let i=v0;i<=v1;i++){
    const a5=st.v5?.[i],a10=st.v10?.[i];
    if(fin(a5))vmax=Math.max(vmax,a5);
    if(fin(a10))vmax=Math.max(vmax,a10);
  }
  const volY=v=>volBottom-3-clamp(v/vmax,0,1)*barH;
  for(let i=v0;i<=v1;i++){
    const k=K[i],x=X(i),vh=(k.v/vmax)*barH,color=k.c>=k.o?'rgba(255,69,58,.78)':'rgba(48,209,88,.78)';
    g.fillStyle=color;g.fillRect(x-Math.max(.8,bw*.31),volBottom-3-vh,Math.max(1.4,bw*.62),Math.max(1,vh));
  }
  // 量能均线画在柱体之上：柱子是「当日的量」，线是「节奏」，叠起来才看得出缩量/放量拐点。
  polyline(g,st.v5||[],v0,v1,X,volY,'#f5f5f7',1.1);
  polyline(g,st.v10||[],v0,v1,X,volY,'#ffd60a',1.1);
  // 标题行右端放两行均线的当前值，颜色与线一致；数字本身带「万」，不需要再猜量纲。
  {
    g.font='10px '+CH_FONT;
    const items=[['MA10',st.v10?.[pi],'#ffd60a'],['MA5',st.v5?.[pi],'#f5f5f7']];
    if(MOBILE){
      /* 槽位 2（右）：仅在触发量能异动信号时亮出统一胶囊；平时留空 */
      if(st.indVolumeAvailable&&st.ind){
        const isUp=kk&&kk.c>=kk.o;
        if(st.ind.lowVolume?.[pi])panePill(g,'低位放量',pR,volTop+15,'bull','lowVol');
        else if(st.ind.volExpand?.[pi])panePill(g,isUp?'放量上攻':'放量下跌',pR,volTop+15,isUp?'bull':'bear',isUp?'volUp':'volDown');
      }
      const segs=items.slice().reverse().map(([t,v])=>({t:t+' '+(fin(v)?volWan(v):'—'),c:'#8e8e93'}));
      paneSubLine(g,segs,pL,volTop+28,pR);
    }else{
    const total=items.reduce((s,[t,v])=>s+g.measureText(t+' '+(fin(v)?volWan(v):'—')).width+11,0);
    /* 窄屏下左端「成交量 + 数值」和右端这组读数会撞在一起，
       这时只保留均线本身、丢掉数值（线的颜色已经说明是哪条），不要叠字。 */
    const leftEnd=L+43+(kk?g.measureText(volWan(kk.v)).width:0)+14;
    if(kx-6-total>leftEnd){
      g.textAlign='right';let tx=kx-6;
      items.forEach(([t,v,c])=>{
        const txt=t+' '+(fin(v)?volWan(v):'—');
        g.fillStyle=c;g.fillText(txt,tx,volTop+14);
        tx-=g.measureText(txt).width+11;
      });
      g.textAlign='left';
    }
    }
  }
  // 低位放量：在柱顶画紫色空心圈（唯一的量价组合标记，避免把量能面板也变成事件带）
  if(st.ind&&st.indVolumeAvailable)for(let i=v0;i<=v1;i++){
    if(!st.ind.lowVolume[i])continue;
    const k=K[i],vh=(k.v/vmax)*barH;
    drawGlyph(g,'lowVol',X(i),Math.max(volTop+22,volBottom-6-vh),Math.min(3.2,bw*.55));
  }
  g.restore();}
  // ==================== 副图 4 · BOLL(20,2) ====================
  if(panePos.boll){
  const B=st.boll,FF=CH_FONT,YEL='#ffd60a',CYA='#64d2ff',PUR='#bf5af2';
  g.save();paneBox(g,L,kx,bollTop,bollBottom,boxPad);
  const sg=B?B.sig[pi]:null;
  let hx=pL;const hy=bollTop+(MOBILE?15:14);
  paneTitle(g,'BOLL(20,2)',hx,hy);hx+=g.measureText('BOLL(20,2)').width+10;
  if(B&&fin(B.mid[pi])){
    g.font='10px '+FF;
    if(MOBILE){
      /* 槽位 1（左）：通道位置 + 开口状态永远在左侧；槽位 2（右）：仅在触发 B/S 信号时亮出统一胶囊 */
      const pb=B.pb[pi],sl=B.slope(pi),rank=B.bwRank[pi],exp=fin(B.bw[pi-3])&&B.bw[pi]>B.bw[pi-3]*1.08;
      const posTxt=pb>.9?'上轨附近':pb<.1?'下轨附近':(K[pi].c>=B.mid[pi]?'中轨上方':'中轨下方');
      const chTxt=rank<=.2?'缩口':exp&&sl>.004?'开口向上':exp&&sl<-.004?'开口向下':sl>.004?'偏强':sl<-.004?'偏弱':'走平';
      const chCol=(K[pi].c>=B.mid[pi]&&sl>=0)?'#ff8a80':(K[pi].c<B.mid[pi]&&sl<0)?'#32d74b':'#98989f';
      const stateTxt=`${posTxt} · ${chTxt}`;
      g.font='600 10.5px '+FF;g.fillStyle=chCol;g.fillText(stateTxt,hx,hy);
      hx+=g.measureText(stateTxt).width+6;
      const strong=sg&&Math.abs(sg.w)>=20;
      if(strong){
        const buy=sg.side==='buy',key=buy?'buy':'sell',tx=(buy?'B · ':'S · ')+sg.name;
        panePill(g,tx,pR,hy,buy?'bull':'bear',key,hx+4);
      }
      paneSubLine(g,[
        {t:'UP '+B.up[pi].toFixed(2),c:'#8e8e93'},
        {t:'MB '+B.mid[pi].toFixed(2),c:'#8e8e93'},
        {t:'DN '+B.dn[pi].toFixed(2),c:'#8e8e93'}
      ],pL,bollTop+28,pR);
    }else{
      [['UP',B.up[pi],YEL],['MB',B.mid[pi],CYA],['DN',B.dn[pi],PUR]].forEach(([t,v,c])=>{const tx=t+' '+v.toFixed(2);g.fillStyle=c;g.fillText(tx,hx,hy);hx+=g.measureText(tx).width+9;});
      if(sg&&Math.abs(sg.w)>=20){
        const buy=sg.side==='buy',key=buy?'buy':'sell',col=GLYPH[key].color,tx=(buy?'B · ':'S · ')+sg.name;
        g.font='600 10px '+FF;const w=g.measureText(tx).width+22;
        if(hx+w<kx-4){
          g.fillStyle=col;g.beginPath();if(g.roundRect)g.roundRect(hx+2,hy-11,w,15,7);else g.rect(hx+2,hy-11,w,15);g.fill();
          drawGlyph(g,key,hx+10,hy-3.6,3.1);   // 药丸里的三角与图上、说明书里的买卖三角同一个符号
          g.fillStyle='#fff';g.fillText(tx,hx+16,hy);
        }
      }
    }
  }else{g.font='10px '+FF;g.fillStyle='#6e6e73';g.fillText('需要至少 20 根日K',hx,hy);}
  const pT=bollTop+(MOBILE?34:22),pB=bollBottom-(MOBILE?9:6);
  if(B&&pB-pT>20){
    let l2=Infinity,h2=-Infinity;
    for(let i=v0;i<=v1;i++){l2=Math.min(l2,K[i].l,fin(B.dn[i])?B.dn[i]:Infinity);h2=Math.max(h2,K[i].h,fin(B.up[i])?B.up[i]:-Infinity);}
    const pd=(h2-l2)*.06||.01;l2-=pd;h2+=pd;const Y2=p=>pT+(h2-p)/(h2-l2)*(pB-pT);
    // 通道填充
    g.fillStyle='rgba(100,210,255,.07)';g.beginPath();let run=false,first=-1;
    const flush=(end)=>{if(!run)return;for(let j=end;j>=first;j--)g.lineTo(X(j),Y2(B.dn[j]));g.closePath();g.fill();g.beginPath();run=false;};
    for(let i=v0;i<=v1;i++){if(fin(B.up[i])&&fin(B.dn[i])){if(!run){g.moveTo(X(i),Y2(B.up[i]));run=true;first=i;}else g.lineTo(X(i),Y2(B.up[i]));}else flush(i-1);}
    flush(v1);
    // 三轨
    [[B.up,YEL,1.2],[B.mid,CYA,1.4],[B.dn,PUR,1.2]].forEach(([arr,c,w])=>polyline(g,arr,v0,v1,X,Y2,c,w));
    // 细 K 线
    for(let i=v0;i<=v1;i++){
      const k=K[i],x=X(i),c=k.c>=k.o?'#ff453a':'#30d158',bt=Y2(Math.max(k.o,k.c)),bb=Y2(Math.min(k.o,k.c));
      g.strokeStyle=c;g.fillStyle=c;g.lineWidth=1;g.beginPath();g.moveTo(x,Y2(k.h));g.lineTo(x,Y2(k.l));g.stroke();
      g.fillRect(x-Math.max(.7,bw*.26),bt,Math.max(1.2,bw*.52),Math.max(1,bb-bt));
    }
    // 买卖标记：收敛尺寸 + 暗底描边 + 2D 碰撞检测，避免 B/S 字母与相邻三角压叠
    const placedBoll=[];
    const hitBoll=(x,y,w,h)=>placedBoll.some(q=>Math.abs(x-q.x)<(w+q.w)/2+2&&Math.abs(y-q.y)<(h+q.h)/2+1);
    const evs=[];
    for(let i=v0;i<=v1;i++){
      const e=B.sig[i];if(!e||Math.abs(e.w)<20)continue;
      const buy=e.side==='buy',key=buy?'buy':'sell',strong=Math.abs(e.w)>=34;
      const s2=strong?clamp(bw*.50,2.4,3.6):clamp(bw*.40,2.0,2.8),x=X(i);
      const y=buy?Math.min(Y2(K[i].l)+s2+3,pB-s2-4):Math.max(Y2(K[i].h)-s2-3,pT+s2+4);
      drawGlyph(g,key,x,y,s2,null,PANE_BG);
      placedBoll.push({x,y,w:s2*2.2,h:s2*2});
      if(strong&&bw>=4.2)evs.push({x,y,s2,buy,key});
    }
    g.font='700 9.5px '+FF;g.textAlign='center';
    evs.forEach(({x,y,s2,buy,key})=>{
      let ly=buy?y+s2+10:y-s2-4;
      if(ly>pB-3)ly=y-s2-4;
      if(ly<pT+9)ly=y+s2+10;
      ly=clamp(ly,pT+9,pB-3);
      if(hitBoll(x,ly-3,9,10))return;
      placedBoll.push({x,y:ly-3,w:9,h:10});
      g.lineWidth=2.5;g.strokeStyle=PANE_BG;g.lineJoin='round';g.strokeText(buy?'B':'S',x,ly);
      g.fillStyle=GLYPH[key].color;g.fillText(buy?'B':'S',x,ly);
    });
    g.textAlign='left';g.lineJoin='miter';
    if(!MOBILE){g.font='9px '+FF;g.fillStyle='#6e6e73';g.textAlign='left';g.fillText(h2.toFixed(2),kx+7,pT+8);g.fillText(l2.toFixed(2),kx+7,pB);}
  }
  g.font='11px '+CH_FONT;g.textAlign='left';
  g.restore();}
  // ==================== 副图 5 · 主力净买额 ====================
  if(panePos.netBuy){
  const NB=st.jcdyNetBuy,FF=CH_FONT,barW=Math.max(1.2,bw*.76);
  g.save();paneBox(g,L,kx,netBuyTop,netBuyBottom,boxPad);
  let hx=pL;const hy=netBuyTop+(MOBILE?15:14);
  paneTitle(g,'主力净买额',hx,hy);hx+=g.measureText('主力净买额').width+10;
  const vNow=NB?NB.val[pi]:NaN,rNow=NB?NB.ratio[pi]:NaN;
  const fmtWan=v=>!fin(v)?'—':(Math.abs(v)>=1e4?(v/1e4).toFixed(2)+'亿':v.toFixed(0)+'万');
  if(NB&&NB.hasAny){
    g.font='10px '+FF;
    const tx1=fmtWan(vNow);
    g.fillStyle=fin(vNow)?(vNow>=0?'#ff453a':'#30d158'):'#8e8e93';
    g.fillText(tx1,hx,hy);hx+=g.measureText(tx1).width+8;
    if(fin(rNow)){
      const tx2='占比 '+(rNow>=0?'+':'')+rNow.toFixed(1)+'%';
      g.fillStyle='#8e8e93';g.fillText(tx2,hx,hy);hx+=g.measureText(tx2).width+8;
    }
    if(hx+46<pR){g.font='9px '+FF;g.fillStyle='#636366';g.fillText(NB.hasDark?'含暗盘':'明盘',hx,hy);}
  }else{
    g.font='10px '+FF;g.fillStyle='#6e6e73';
    g.fillText(isMinutePeriod()?'仅日K支持':'暂无资金流数据',hx,hy);
  }
  const pT=netBuyTop+(MOBILE?24:22),pB=netBuyBottom-(MOBILE?8:6);
  if(NB&&NB.hasAny&&pB-pT>16){
    let lo5=0,hi5=0;
    for(let i=v0;i<=v1;i++){if(fin(NB.val[i])){lo5=Math.min(lo5,NB.val[i]);hi5=Math.max(hi5,NB.val[i]);}}
    const span=Math.max(Math.abs(lo5),Math.abs(hi5),1);
    const pd=span*.12;lo5=Math.min(lo5,-pd*.2)-pd*.5;hi5=Math.max(hi5,pd*.2)+pd*.5;
    if(hi5<=lo5){lo5=-1;hi5=1;}
    const Y5=v=>pT+(hi5-v)/(hi5-lo5)*(pB-pT),y0=Y5(0);
    g.strokeStyle='rgba(255,255,255,.12)';g.lineWidth=1;g.beginPath();g.moveTo(L,y0);g.lineTo(kx,y0);g.stroke();
    for(let i=v0;i<=v1;i++){
      const v=NB.val[i];if(!fin(v))continue;
      const yv=Y5(v),col=NB.zt[i]?'#e040fb':(v>=0?'#ff453a':'#30d158');
      g.fillStyle=col;
      g.fillRect(X(i)-barW/2,Math.min(y0,yv),barW,Math.max(1,Math.abs(yv-y0)));
    }
    if(!MOBILE){g.font='9px '+FF;g.fillStyle='#6e6e73';g.fillText(fmtWan(hi5),kx+7,pT+8);g.fillText(fmtWan(lo5),kx+7,pB);}
  }
  g.restore();}
  // ==================== 副图 6 · 捕捞季节 ====================
  if(panePos.fishing){
  const FS=st.jcdy?.fishing,FF=CH_FONT,barW=Math.max(1.2,bw*.76);
  g.save();paneBox(g,L,kx,fishTop,fishBottom,boxPad);
  let hx=pL;const hy=fishTop+(MOBILE?15:14);
  paneTitle(g,'捕捞季节',hx,hy);hx+=g.measureText('捕捞季节').width+10;
  if(FS&&fin(FS.x1[pi])){
    g.font='10px '+FF;
    const segs=[['X1 '+FS.x1[pi].toFixed(2),'#64d2ff'],['X2 '+FS.x2[pi].toFixed(2),'#e040fb'],['彩柱 '+FS.colorCount[pi],FS.colorCount[pi]>0?'#30d158':'#8e8e93']];
    segs.forEach(([t,c])=>{if(hx+g.measureText(t).width<pR){g.fillStyle=c;g.fillText(t,hx,hy);hx+=g.measureText(t).width+8;}});
  }
  const pT=fishTop+(MOBILE?24:22),pB=fishBottom-(MOBILE?8:6);
  if(FS&&pB-pT>16){
    let lo6=0,hi6=0;
    for(let i=v0;i<=v1;i++){
      [FS.xys0[i],FS.x1[i],FS.x2[i]].forEach(v=>{if(fin(v)){lo6=Math.min(lo6,v);hi6=Math.max(hi6,v);}});
      if(FS.colorCount[i]>0)hi6=Math.max(hi6,2.2);
    }
    const pd=Math.max((hi6-lo6)*.1,.3);lo6-=pd;hi6+=pd;
    const Y6=v=>pT+(hi6-v)/(hi6-lo6)*(pB-pT),y0=Y6(0);
    g.strokeStyle='rgba(255,255,255,.12)';g.lineWidth=1;g.beginPath();g.moveTo(L,y0);g.lineTo(kx,y0);g.stroke();
    // 动量柱 XYS0
    for(let i=v0;i<=v1;i++){
      const v=FS.xys0[i];if(!fin(v))continue;
      const yv=Y6(v);
      g.fillStyle=v>=0?'rgba(255,69,58,.82)':'rgba(48,209,88,.82)';
      g.fillRect(X(i)-barW/2,Math.min(y0,yv),barW,Math.max(1,Math.abs(yv-y0)));
    }
    // 彩柱（4档换手+CYS13叠层）
    for(let i=v0;i<=v1;i++){
      const c13=FS.cys13[i],hsl=FS.xyshsl[i];
      if(!fin(c13)||c13<=5||!fin(hsl))continue;
      const x=X(i)-barW/2;
      if(hsl>6.1){g.fillStyle='#30d158';const yv=Y6(2);g.fillRect(x,Math.min(y0,yv),barW,Math.max(1,Math.abs(yv-y0)));}
      if(hsl>3.8){g.fillStyle='#ffd60a';const yv=Y6(1.5);g.fillRect(x,Math.min(y0,yv),barW,Math.max(1,Math.abs(yv-y0)));}
      if(hsl>2.1){g.fillStyle='#64d2ff';const yv=Y6(1);g.fillRect(x,Math.min(y0,yv),barW,Math.max(1,Math.abs(yv-y0)));}
      if(hsl>1.8){g.fillStyle='#0a84ff';const yv=Y6(.5);g.fillRect(x,Math.min(y0,yv),barW,Math.max(1,Math.abs(yv-y0)));}
    }
    polyline(g,FS.x1,v0,v1,X,Y6,'#64d2ff',1.2);
    polyline(g,FS.x2,v0,v1,X,Y6,'#e040fb',1.2);
    for(let i=v0;i<=v1;i++){
      const x=X(i),s=clamp(bw*.38,2.0,3.2);
      if(FS.goldCross[i]){
        const ay=clamp(Y6(FS.x2[i]>=0?0:FS.x1[i])+s+2,pT+4,pB-3);
        drawGlyph(g,'buy',x,ay,s,null,PANE_BG);
      }
      if(FS.deathCross[i]){
        const ay=clamp(Y6(FS.x2[i]>=0?FS.x1[i]:0)-s-2,pT+4,pB-3);
        drawGlyph(g,'sell',x,ay,s,null,PANE_BG);
      }
    }
    if(!MOBILE){g.font='9px '+FF;g.fillStyle='#6e6e73';g.fillText(hi6.toFixed(2),kx+7,pT+8);g.fillText(lo6.toFixed(2),kx+7,pB);}
  }
  g.restore();}
  // ==================== 副图 7 · 主力状态 F ====================
  if(panePos.mainState){
  const MS=st.jcdy?.mainState,FF=CH_FONT,barW=Math.max(1.2,bw*.76);
  g.save();paneBox(g,L,kx,stateTop,stateBottom,boxPad);
  let hx=pL;const hy=stateTop+(MOBILE?15:14);
  paneTitle(g,'主力状态F',hx,hy);hx+=g.measureText('主力状态F').width+8;
  if(MS){
    g.font='9.5px '+FF;
    const segs=[
      ['攻',MS.shortAttack[pi],'#e040fb'],
      ['强',MS.midStrong[pi],'#ff453a'],
      ['控',MS.midControl[pi],'#ffd60a'],
      ['短跌',MS.shortOversold[pi],'#0a84ff'],
      ['中跌',MS.midOversold[pi],'#30d158']
    ];
    segs.forEach(([t,v,c])=>{
      const tx=t+(fin(v)?v.toFixed(1):'—');
      if(hx+g.measureText(tx).width<pR){g.fillStyle=c;g.fillText(tx,hx,hy);hx+=g.measureText(tx).width+6;}
    });
  }
  const pT=stateTop+(MOBILE?24:22),pB=stateBottom-(MOBILE?8:6);
  if(MS&&pB-pT>16){
    let lo7=0,hi7=0;
    for(let i=v0;i<=v1;i++){
      [MS.shortAttack[i],MS.midStrong[i],MS.midControl[i],MS.shortOversold[i],MS.midOversold[i]].forEach(v=>{
        if(fin(v)){lo7=Math.min(lo7,v);hi7=Math.max(hi7,v);}
      });
    }
    const pd=Math.max((hi7-lo7)*.1,.5);lo7-=pd*.3;hi7+=pd;
    if(hi7<=lo7){lo7=0;hi7=10;}
    const Y7=v=>pT+(hi7-v)/(hi7-lo7)*(pB-pT),y0=Y7(0);
    g.strokeStyle='rgba(255,255,255,.12)';g.lineWidth=1;g.beginPath();g.moveTo(L,y0);g.lineTo(kx,y0);g.stroke();
    const layers=[
      [MS.midStrong,'#ff453a'],
      [MS.midControl,'#ffd60a'],
      [MS.shortAttack,'#e040fb'],
      [MS.midOversold,'#30d158'],
      [MS.shortOversold,'#0a84ff']
    ];
    layers.forEach(([arr,col])=>{
      g.fillStyle=col;
      for(let i=v0;i<=v1;i++){
        const v=arr[i];if(!fin(v)||v<=0)continue;
        const yv=Y7(v);
        g.fillRect(X(i)-barW/2,Math.min(y0,yv),barW,Math.max(1,Math.abs(yv-y0)));
      }
    });
    polyline(g,MS.midOversold,v0,v1,X,Y7,'#f5f5f7',1.2);
    polyline(g,MS.shortOversold,v0,v1,X,Y7,'#0a84ff',1.3);
    polyline(g,MS.midControl,v0,v1,X,Y7,'#ffd60a',1.3);
    polyline(g,MS.midStrong,v0,v1,X,Y7,'#ff453a',1.3);
    polyline(g,MS.shortAttack,v0,v1,X,Y7,'#e040fb',1.3);
    if(!MOBILE){g.font='9px '+FF;g.fillStyle='#6e6e73';g.fillText(hi7.toFixed(1),kx+7,pT+8);g.fillText(lo7.toFixed(1),kx+7,pB);}
  }
  g.restore();}
  // ==================== 副图 8 · 水手突破 F ====================
  if(panePos.sailor){
  const SL=st.jcdy?.sailor,FF=CH_FONT;
  g.save();paneBox(g,L,kx,sailorTop,sailorBottom,boxPad);
  let hx=pL;const hy=sailorTop+(MOBILE?15:14);
  paneTitle(g,'水手突破F',hx,hy);hx+=g.measureText('水手突破F').width+8;
  if(SL&&fin(SL.up[pi])){
    g.font='9.5px '+FF;
    const segs=[['上 '+SL.up[pi].toFixed(2),'#e040fb'],['次上 '+SL.subUp[pi].toFixed(2),'#ffd60a'],['次下 '+SL.subDn[pi].toFixed(2),'#f5f5f7'],['下 '+SL.dn[pi].toFixed(2),'#30d158']];
    segs.forEach(([t,c])=>{if(hx+g.measureText(t).width<pR){g.fillStyle=c;g.fillText(t,hx,hy);hx+=g.measureText(t).width+7;}});
  }
  const pT=sailorTop+(MOBILE?24:22),pB=sailorBottom-(MOBILE?8:6);
  if(SL&&pB-pT>16){
    let lo8=Infinity,hi8=-Infinity;
    for(let i=v0;i<=v1;i++){
      lo8=Math.min(lo8,K[i].l,fin(SL.dn[i])?SL.dn[i]:Infinity);
      hi8=Math.max(hi8,K[i].h,fin(SL.up[i])?SL.up[i]:-Infinity);
    }
    const pd=(hi8-lo8)*.06||.01;lo8-=pd;hi8+=pd;const Y8=p=>pT+(hi8-p)/(hi8-lo8)*(pB-pT);
    g.setLineDash([2,3]);
    polyline(g,SL.up,v0,v1,X,Y8,'#e040fb',1.1);
    polyline(g,SL.dn,v0,v1,X,Y8,'#30d158',1.1);
    g.setLineDash([]);
    polyline(g,SL.subUp,v0,v1,X,Y8,'#ffd60a',1.1);
    polyline(g,SL.subDn,v0,v1,X,Y8,'rgba(245,245,247,.75)',1.1);
    const sCols=['#0a84ff','#30d158','#8e8e93','#ffd60a','#e040fb'];
    const cW=Math.max(1.2,bw*.58);
    for(let i=v0;i<=v1;i++){
      const k=K[i],x=X(i),col=sCols[SL.strength[i]]||'#8e8e93';
      const bt=Y8(Math.max(k.o,k.c)),bb=Y8(Math.min(k.o,k.c));
      g.strokeStyle=col;g.fillStyle=col;g.lineWidth=1;
      g.beginPath();g.moveTo(x,Y8(k.h));g.lineTo(x,Y8(k.l));g.stroke();
      g.fillRect(x-cW/2,bt,cW,Math.max(1,bb-bt));
    }
    if(!MOBILE){g.font='9px '+FF;g.fillStyle='#6e6e73';g.fillText(hi8.toFixed(2),kx+7,pT+8);g.fillText(lo8.toFixed(2),kx+7,pB);}
  }
  g.restore();}
  // ==================== 副图 9 · 主力控盘（自制） ====================
  if(panePos.control){
  const CT=st.jcdy?.control,FF=CH_FONT,barW=Math.max(1.2,bw*.76);
  g.save();paneBox(g,L,kx,ctrlTop,ctrlBottom,boxPad);
  let hx=pL;const hy=ctrlTop+(MOBILE?15:14);
  paneTitle(g,'主力控盘(自制)',hx,hy);hx+=g.measureText('主力控盘(自制)').width+10;
  const degNow=CT?CT.degree[pi]:NaN;
  if(CT&&fin(degNow)){
    g.font='10px '+FF;
    const t1='控盘程度 '+degNow.toFixed(1),t2='控盘度 100.0';
    g.fillStyle=degNow>100?'#ff453a':'#ffd60a';g.fillText(t1,hx,hy);hx+=g.measureText(t1).width+10;
    if(hx+g.measureText(t2).width<pR){g.fillStyle='#ff453a';g.fillText(t2,hx,hy);}
  }else if(CT){
    g.font='10px '+FF;g.fillStyle='#6e6e73';g.fillText('需240日均线预热',hx,hy);
  }
  const pT=ctrlTop+(MOBILE?24:22),pB=ctrlBottom-(MOBILE?8:6);
  if(CT&&pB-pT>16){
    let hi9=110;
    for(let i=v0;i<=v1;i++){if(fin(CT.degree[i]))hi9=Math.max(hi9,CT.degree[i]*1.08);}
    const Y9=v=>pT+(hi9-v)/hi9*(pB-pT),y0=Y9(0),y100=Y9(100);
    // 控盘度 = 100 红线
    g.strokeStyle='rgba(255,69,58,.75)';g.lineWidth=1;g.beginPath();g.moveTo(L,y100);g.lineTo(kx,y100);g.stroke();
    for(let i=v0;i<=v1;i++){
      const v=CT.degree[i];if(!fin(v)||v<=0)continue;
      const x=X(i)-barW/2;
      g.fillStyle='#ffd60a';
      const yv=Y9(Math.min(v,100));
      g.fillRect(x,yv,barW,Math.max(1,y0-yv));
      if(v>100){
        g.fillStyle='#ff453a';
        const yTop=Y9(v);
        g.fillRect(x,yTop,barW,Math.max(1,y100-yTop));
      }
    }
    polyline(g,CT.degree,v0,v1,X,Y9,'#ffd60a',1.2);
    if(!MOBILE){g.font='9px '+FF;g.fillStyle='#6e6e73';g.fillText(hi9.toFixed(1),kx+7,pT+8);g.fillText('0.0',kx+7,pB);}
  }
  g.restore();}
  // ==================== 副图 10 · 累计主力净买额 ====================
  if(panePos.cumNetBuy){
  const CB=st.jcdyCumNetBuy,FF=CH_FONT;
  g.save();paneBox(g,L,kx,cumTop,cumBottom,boxPad);
  let hx=pL;const hy=cumTop+(MOBILE?15:14);
  paneTitle(g,'累计主力净买额',hx,hy);hx+=g.measureText('累计主力净买额').width+10;
  const vNow=CB?CB.val[pi]:NaN;
  const fmtWan=v=>!fin(v)?'—':(Math.abs(v)>=1e4?(v/1e4).toFixed(2)+'亿':v.toFixed(0)+'万');
  if(CB&&CB.hasAny){
    g.font='10px '+FF;
    const tx1=fmtWan(vNow);
    g.fillStyle=fin(vNow)?(vNow>=0?'#ff453a':'#64d2ff'):'#8e8e93';
    g.fillText(tx1,hx,hy);hx+=g.measureText(tx1).width+8;
    if(hx+46<pR){g.font='9px '+FF;g.fillStyle='#636366';g.fillText(CB.hasDark?'3日·含暗盘':'3日·明盘',hx,hy);}
  }else{
    g.font='10px '+FF;g.fillStyle='#6e6e73';g.fillText(isMinutePeriod()?'仅日K支持':'暂无资金流数据',hx,hy);
  }
  const pT=cumTop+(MOBILE?24:22),pB=cumBottom-(MOBILE?8:6);
  if(CB&&CB.hasAny&&pB-pT>16){
    let lo10=0,hi10=0;
    for(let i=v0;i<=v1;i++){if(fin(CB.val[i])){lo10=Math.min(lo10,CB.val[i]);hi10=Math.max(hi10,CB.val[i]);}}
    const sp=Math.max(Math.abs(lo10),Math.abs(hi10),1)*.12;lo10-=sp*.5;hi10+=sp*.5;
    if(hi10<=lo10){lo10=-1;hi10=1;}
    const Y10=v=>pT+(hi10-v)/(hi10-lo10)*(pB-pT),y0=Y10(0);
    g.strokeStyle='rgba(255,255,255,.12)';g.lineWidth=1;g.beginPath();g.moveTo(L,y0);g.lineTo(kx,y0);g.stroke();
    // DRAWBAND 填充（红正/青负）
    for(let i=v0;i<v1;i++){
      const a=CB.val[i],b2=CB.val[i+1];
      if(!fin(a)||!fin(b2))continue;
      const x1=X(i),x2=X(i+1),ya=Y10(a),yb=Y10(b2);
      g.fillStyle=(a+b2)>=0?'rgba(255,69,58,.36)':'rgba(100,210,255,.32)';
      g.beginPath();g.moveTo(x1,y0);g.lineTo(x1,ya);g.lineTo(x2,yb);g.lineTo(x2,y0);g.closePath();g.fill();
    }
    polyline(g,CB.val,v0,v1,X,Y10,'#ff6961',1.4);
    if(!MOBILE){g.font='9px '+FF;g.fillStyle='#6e6e73';g.fillText(fmtWan(hi10),kx+7,pT+8);g.fillText(fmtWan(lo10),kx+7,pB);}
  }
  g.restore();}
  // ==================== 副图 11 · 神龙筹码 ====================
  if(panePos.dragonChip){
  const DC=st.jcdy?.dragonChip,FF=CH_FONT,barW=Math.max(1.2,bw*.76);
  g.save();paneBox(g,L,kx,dChipTop,dChipBottom,boxPad);
  let hx=pL;const hy=dChipTop+(MOBILE?15:14);
  paneTitle(g,'神龙筹码',hx,hy);hx+=g.measureText('神龙筹码').width+10;
  if(DC&&fin(DC.profit[pi])){
    g.font='9.5px '+FF;
    const segs=[
      ['获利 '+DC.profit[pi].toFixed(1)+'%', '#ff453a'],
      ['浮动 '+DC.floating[pi].toFixed(1)+'%', '#0a84ff'],
      ['套牢 '+DC.trapped[pi].toFixed(1)+'%', '#30d158']
    ];
    segs.forEach(([t,c])=>{if(hx+g.measureText(t).width<pR){g.fillStyle=c;g.fillText(t,hx,hy);hx+=g.measureText(t).width+7;}});
  }
  const pT=dChipTop+(MOBILE?24:22),pB=dChipBottom-(MOBILE?8:6);
  if(DC&&pB-pT>16){
    const Y11=v=>pT+(100-v)/100*(pB-pT),y0=Y11(0),y100=Y11(100);
    for(let i=v0;i<=v1;i++){
      const pr=DC.profit[i],mh=DC.maHi[i];
      if(!fin(pr)||!fin(mh))continue;
      const x=X(i)-barW/2,yP=Y11(pr),yM=Y11(mh);
      g.fillStyle='rgba(255,69,58,.82)';g.fillRect(x,yP,barW,Math.max(1,y0-yP));
      g.fillStyle='rgba(10,132,255,.78)';g.fillRect(x,yM,barW,Math.max(0,yP-yM));
      g.fillStyle='rgba(48,209,88,.72)';g.fillRect(x,y100,barW,Math.max(0,yM-y100));
    }
    polyline(g,DC.profit,v0,v1,X,Y11,'#f5f5f7',1.2);
    if(!MOBILE){g.font='9px '+FF;g.fillStyle='#6e6e73';g.fillText('100',kx+7,pT+8);g.fillText('0',kx+7,pB);}
  }
  g.restore();}
  // ==================== 副图 12 · 神龙波段 ====================
  if(panePos.dragonBand){
  const DB=st.jcdy?.dragonBand,FF=CH_FONT,barW=Math.max(1.2,bw*.76);
  g.save();paneBox(g,L,kx,dBandTop,dBandBottom,boxPad);
  let hx=pL;const hy=dBandTop+(MOBILE?15:14);
  paneTitle(g,'神龙波段',hx,hy);hx+=g.measureText('神龙波段').width+10;
  const sNow=DB?DB.strength[pi]:NaN;
  if(DB&&fin(sNow)){
    g.font='10px '+FF;
    const tx1='强度 '+sNow.toFixed(2);
    g.fillStyle=sNow>=0?'#ff453a':'#64d2ff';g.fillText(tx1,hx,hy);hx+=g.measureText(tx1).width+8;
    if(DB.volBoost[pi]&&hx+40<pR){g.fillStyle='#ffd60a';g.fillText('放量增强',hx,hy);}
  }
  const pT=dBandTop+(MOBILE?24:22),pB=dBandBottom-(MOBILE?8:6);
  if(DB&&pB-pT>16){
    let lo12=0,hi12=0;
    for(let i=v0;i<=v1;i++){if(fin(DB.strength[i])){lo12=Math.min(lo12,DB.strength[i]);hi12=Math.max(hi12,DB.strength[i]);}}
    const sp=Math.max(Math.abs(lo12),Math.abs(hi12),.1)*.12;lo12-=sp;hi12+=sp;
    const Y12=v=>pT+(hi12-v)/(hi12-lo12)*(pB-pT),y0=Y12(0);
    g.strokeStyle='rgba(255,255,255,.12)';g.lineWidth=1;g.beginPath();g.moveTo(L,y0);g.lineTo(kx,y0);g.stroke();
    for(let i=v0;i<=v1;i++){
      const v=DB.strength[i];if(!fin(v))continue;
      const x=X(i)-barW/2,yv=Y12(v);
      g.fillStyle=v>=0?'#ff453a':'#64d2ff';
      g.fillRect(x,Math.min(y0,yv),barW,Math.max(1,Math.abs(yv-y0)));
      if(DB.volBoost[i]){
        const yv3=Y12(v*.3);
        g.fillStyle='#ffd60a';
        g.fillRect(x,Math.min(y0,yv3),barW,Math.max(1,Math.abs(yv3-y0)));
      }
    }
    if(!MOBILE){g.font='9px '+FF;g.fillStyle='#6e6e73';g.fillText(hi12.toFixed(2),kx+7,pT+8);g.fillText(lo12.toFixed(2),kx+7,pB);}
  }
  g.restore();}
  // ==================== 约牛副图 1 · 四维共振 ====================
  if(panePos.yn_fourDim){
  const pos=panePos.yn_fourDim,FD=st.yn?.fourDim,FF=CH_FONT,barW=Math.max(1.2,bw*.72);
  g.save();paneBox(g,L,kx,pos.top,pos.bottom,boxPad);
  let hx=pL;const hy=pos.top+(MOBILE?15:14);
  paneTitle(g,'四维共振',hx,hy);hx+=g.measureText('四维共振').width+10;
  if(FD){
    g.font='10px '+FF;
    const items=[['趋势',FD.trendAlert[pi]],['量能',FD.volAlert[pi]],['中期',FD.midAlert[pi]],['短期',FD.shortAlert[pi]]];
    items.forEach(([lbl,ok])=>{
      const t=lbl+(ok?'多':'空');
      if(hx+g.measureText(t).width>pR)return;
      g.fillStyle=ok?'#ff453a':'#30d158';g.fillText(t,hx,hy);hx+=g.measureText(t).width+8;
    });
  }
  const pT=pos.top+(MOBILE?24:22),pB=pos.bottom-(MOBILE?8:6);
  if(FD&&pB-pT>16){
    const Yf=v=>pT+(100-v)/100*(pB-pT);
    const bands=[[80,95,FD.trendAlert],[55,70,FD.volAlert],[30,45,FD.midAlert],[5,20,FD.shortAlert]];
    for(let i=v0;i<=v1;i++){
      const x=X(i)-barW/2;
      bands.forEach(([loB,hiB,arr])=>{
        const yTop=Yf(hiB),yBot=Yf(loB);
        g.fillStyle=arr[i]?'#ff453a':'#30d158';
        g.fillRect(x,yTop,barW,Math.max(1.5,yBot-yTop));
      });
    }
  }
  g.restore();}
  // ==================== 约牛副图 2 · 黄金筹码 ====================
  if(panePos.yn_goldChip){
  const pos=panePos.yn_goldChip,GC=st.yn?.goldChip,FF=CH_FONT,barW=Math.max(1.2,bw*.72);
  g.save();paneBox(g,L,kx,pos.top,pos.bottom,boxPad);
  let hx=pL;const hy=pos.top+(MOBILE?15:14);
  paneTitle(g,'黄金筹码',hx,hy);hx+=g.measureText('黄金筹码').width+10;
  if(GC){
    g.font='10px '+FF;
    if(fin(GC.goldLine[pi])){const t='黄金 '+GC.goldLine[pi].toFixed(1);g.fillStyle='#ff453a';g.fillText(t,hx,hy);hx+=g.measureText(t).width+8;}
    if(fin(GC.marketLine[pi])&&hx+45<pR){const t='市场 '+GC.marketLine[pi].toFixed(1);g.fillStyle='#ffd60a';g.fillText(t,hx,hy);hx+=g.measureText(t).width+8;}
  }
  const pT=pos.top+(MOBILE?24:22),pB=pos.bottom-(MOBILE?8:6);
  if(GC&&pB-pT>16){
    let hiG=100;
    for(let i=v0;i<=v1;i++){if(fin(GC.lowAct[i]))hiG=Math.max(hiG,GC.lowAct[i]);if(fin(GC.dynBottom[i]))hiG=Math.max(hiG,GC.dynBottom[i]);}
    const Yg=v=>pT+(hiG-v)/hiG*(pB-pT),y0=Yg(0);
    for(let i=v0;i<=v1;i++){
      const x=X(i)-barW/2;
      if(fin(GC.lowAct[i])&&GC.lowAct[i]>0){
        const yv=Yg(GC.lowAct[i]);
        g.strokeStyle='#ff453a';g.lineWidth=1;g.strokeRect(x,yv,barW,Math.max(1,y0-yv));
      }
      if(fin(GC.dynBottom[i])&&GC.dynBottom[i]>0){
        const yv=Yg(GC.dynBottom[i]);
        g.fillStyle='#ffd60a';g.fillRect(x,yv,barW,Math.max(1,y0-yv));
      }
    }
    polyline(g,GC.goldLine,v0,v1,X,Yg,'#0a84ff',1.5);
    polyline(g,GC.marketLine,v0,v1,X,Yg,'#ffd60a',1.5);
    g.font='700 9px '+FF;g.textAlign='center';
    for(let i=v0;i<=v1;i++){
      if(GC.buySig[i]){g.fillStyle='#ff453a';g.fillText('出击',X(i),Yg(20));}
      if(GC.sellSig[i]){g.fillStyle='#30d158';g.fillText('短卖',X(i),Yg(85));}
    }
    g.textAlign='left';
  }
  g.restore();}
  // ==================== 约牛副图 3 · 多空决策 ====================
  if(panePos.yn_bullBear){
  const pos=panePos.yn_bullBear,BBY=st.yn?.bullBear,FF=CH_FONT,barW=Math.max(1.2,bw*.65);
  g.save();paneBox(g,L,kx,pos.top,pos.bottom,boxPad);
  let hx=pL;const hy=pos.top+(MOBILE?15:14);
  paneTitle(g,'多空决策',hx,hy);hx+=g.measureText('多空决策').width+10;
  if(BBY){
    g.font='10px '+FF;
    if(fin(BBY.shortLong[pi])){const t='短多 '+BBY.shortLong[pi].toFixed(1);g.fillStyle='#ff453a';g.fillText(t,hx,hy);hx+=g.measureText(t).width+8;}
    if(fin(BBY.midLong[pi])&&hx+45<pR){const t='中多 '+BBY.midLong[pi].toFixed(1);g.fillStyle='#ffd60a';g.fillText(t,hx,hy);}
  }
  const pT=pos.top+(MOBILE?24:22),pB=pos.bottom-(MOBILE?8:6);
  if(BBY&&pB-pT>16){
    const Yb=v=>pT+(100-v)/100*(pB-pT);
    g.setLineDash([2,3]);g.lineWidth=1;
    g.strokeStyle='rgba(255,69,58,.4)';g.beginPath();g.moveTo(L,Yb(15));g.lineTo(kx,Yb(15));g.stroke();
    g.strokeStyle='rgba(255,214,10,.4)';g.beginPath();g.moveTo(L,Yb(85));g.lineTo(kx,Yb(85));g.stroke();
    g.setLineDash([]);
    for(let i=v0;i<=v1;i++){
      const x=X(i)-barW/2;
      if(fin(BBY.midLong[i])&&fin(BBY.midShort[i])){
        const y1=Yb(BBY.midLong[i]),y2=Yb(BBY.midShort[i]);
        g.fillStyle=BBY.midLong[i]>BBY.midShort[i]?'rgba(255,69,58,.45)':'rgba(48,209,88,.45)';
        g.fillRect(x,Math.min(y1,y2),barW,Math.max(1,Math.abs(y2-y1)));
      }
      if(fin(BBY.shortLong[i])&&fin(BBY.shortShort[i])){
        const y1=Yb(BBY.shortLong[i]),y2=Yb(BBY.shortShort[i]);
        g.fillStyle=BBY.shortLong[i]>BBY.shortShort[i]?'rgba(51,102,255,.55)':'rgba(0,204,204,.55)';
        g.fillRect(x,Math.min(y1,y2),barW*.6,Math.max(1,Math.abs(y2-y1)));
      }
    }
    polyline(g,BBY.midLong,v0,v1,X,Yb,'#00ffff',1.4);
    polyline(g,BBY.midShort,v0,v1,X,Yb,'#30d158',1.4);
    polyline(g,BBY.shortLong,v0,v1,X,Yb,'#ff453a',1.1);
    polyline(g,BBY.shortShort,v0,v1,X,Yb,'#ffd60a',1.1);
  }
  g.restore();}
  // ==================== 约牛副图 4 · 冰火量能 ====================
  if(panePos.yn_iceFire){
  const pos=panePos.yn_iceFire,IF=st.yn?.iceFire,FF=CH_FONT,barW=Math.max(1.2,bw*.72);
  g.save();paneBox(g,L,kx,pos.top,pos.bottom,boxPad);
  let hx=pL;const hy=pos.top+(MOBILE?15:14);
  paneTitle(g,'冰火量能',hx,hy);hx+=g.measureText('冰火量能').width+10;
  if(IF&&fin(IF.inertia[pi])){
    g.font='10px '+FF;const v=IF.inertia[pi];
    // 情绪：正=火（红），负=冰（青）——与参考图一致
    g.fillStyle=v>=0?'#ff453a':'#5ee7f0';g.fillText('惯性 '+v.toFixed(2),hx,hy);
  }
  const pT=pos.top+(MOBILE?24:22),pB=pos.bottom-(MOBILE?8:6);
  if(IF&&pB-pT>16){
    let loI=0,hiI=0;
    for(let i=v0;i<=v1;i++){const v=IF.inertia[i];if(fin(v)){loI=Math.min(loI,v);hiI=Math.max(hiI,v);}}
    const sp=Math.max(Math.abs(loI),Math.abs(hiI),.01)*.12;loI-=sp;hiI+=sp;
    const Yi=v=>pT+(hiI-v)/(hiI-loI)*(pB-pT),y0=Yi(0);
    g.strokeStyle='rgba(255,255,255,.12)';g.lineWidth=1;g.beginPath();g.moveTo(L,y0);g.lineTo(kx,y0);g.stroke();
    for(let i=v0;i<=v1;i++){
      const v=IF.inertia[i];if(!fin(v))continue;
      const yv=Yi(v);
      const top=Math.min(y0,yv), h=Math.max(1,Math.abs(yv-y0)), bx=X(i)-barW/2;
      if(v>=0){
        // 火（能量喷发）：红边 + 黄体渐变（自下而上 黄→橙）
        const grad=g.createLinearGradient(0,y0,0,yv);
        grad.addColorStop(0,'#ffd60a'); grad.addColorStop(1,'#ff9f0a');
        g.fillStyle=grad; g.fillRect(bx,top,barW,h);
        g.strokeStyle='#ff453a'; g.lineWidth=1; g.strokeRect(bx+.5,top+.5,Math.max(1,barW-1),Math.max(1,h-1));
      }else{
        // 冰（能量衰减）：青蓝实心
        g.fillStyle='#5ee7f0'; g.fillRect(bx,top,barW,h);
      }
    }
    // 情绪曲线：正=红、负=青，与柱体一致
    for(let i=v0;i<v1;i++){
      const a=IF.inertia[i], b=IF.inertia[i+1];
      if(!fin(a)||!fin(b))continue;
      g.strokeStyle=a>=0?'#ff453a':'#5ee7f0'; g.lineWidth=1.1;
      g.beginPath(); g.moveTo(X(i),Yi(a)); g.lineTo(X(i+1),Yi(b)); g.stroke();
    }
  }
  g.restore();}
  // ==================== 约牛副图 5 · 钱龙短线 ====================
  if(panePos.yn_qianlong){
  const pos=panePos.yn_qianlong,QL=st.yn?.qianlong,FF=CH_FONT,barW=Math.max(1.2,bw*.55);
  g.save();paneBox(g,L,kx,pos.top,pos.bottom,boxPad);
  let hx=pL;const hy=pos.top+(MOBILE?15:14);
  paneTitle(g,'钱龙短线',hx,hy);hx+=g.measureText('钱龙短线').width+10;
  if(QL){
    g.font='10px '+FF;
    if(fin(QL.short[pi])){const t='SHORT '+QL.short[pi].toFixed(1);g.fillStyle='#f5f5f7';g.fillText(t,hx,hy);hx+=g.measureText(t).width+8;}
    if(fin(QL.ma1[pi])&&hx+40<pR){const t='MA1 '+QL.ma1[pi].toFixed(1);g.fillStyle='#ffd60a';g.fillText(t,hx,hy);}
  }
  const pT=pos.top+(MOBILE?24:22),pB=pos.bottom-(MOBILE?8:6);
  if(QL&&pB-pT>16){
    let loQ=0,hiQ=0;
    for(let i=v0;i<=v1;i++){
      if(fin(QL.short[i])){loQ=Math.min(loQ,QL.short[i]);hiQ=Math.max(hiQ,QL.short[i]);}
      if(fin(QL.ma1[i])){loQ=Math.min(loQ,QL.ma1[i]);hiQ=Math.max(hiQ,QL.ma1[i]);}
    }
    const sp=Math.max(Math.abs(loQ),Math.abs(hiQ),1)*.12;loQ-=sp;hiQ+=sp;
    const Yq=v=>pT+(hiQ-v)/(hiQ-loQ)*(pB-pT),y0=Yq(0);
    g.strokeStyle='rgba(255,255,255,.12)';g.lineWidth=1;g.beginPath();g.moveTo(L,y0);g.lineTo(kx,y0);g.stroke();
    for(let i=v0;i<=v1;i++){
      const v=QL.short[i];if(!fin(v))continue;
      const yv=Yq(v);
      g.fillStyle=v>=0?'#ff453a':'#30d158';
      g.fillRect(X(i)-barW/2,Math.min(y0,yv),barW,Math.max(1,Math.abs(yv-y0)));
    }
    polyline(g,QL.short,v0,v1,X,Yq,'#f5f5f7',1.2);
    polyline(g,QL.ma1,v0,v1,X,Yq,'#ffd60a',1.2);
  }
  g.restore();}
  // ==================== 约牛副图 6 · 多空区间能量线 ====================
  if(panePos.yn_energyBand){
  const pos=panePos.yn_energyBand,EB=st.yn?.energyBand,FF=CH_FONT;
  g.save();paneBox(g,L,kx,pos.top,pos.bottom,boxPad);
  let hx=pL;const hy=pos.top+(MOBILE?15:14);
  paneTitle(g,'多空区间能量线',hx,hy);hx+=g.measureText('多空区间能量线').width+10;
  if(EB){
    g.font='10px '+FF;
    if(fin(EB.bullEnergy[pi])){const t='多 '+EB.bullEnergy[pi].toFixed(1);g.fillStyle='#ff453a';g.fillText(t,hx,hy);hx+=g.measureText(t).width+8;}
    if(fin(EB.bearEnergy[pi])&&hx+35<pR){const t='空 '+EB.bearEnergy[pi].toFixed(1);g.fillStyle='#30d158';g.fillText(t,hx,hy);}
  }
  const pT=pos.top+(MOBILE?24:22),pB=pos.bottom-(MOBILE?8:6);
  if(EB&&pB-pT>16){
    const Ye=v=>pT+(100-v)/100*(pB-pT);
    g.setLineDash([2,3]);g.lineWidth=1;
    [[20,'rgba(48,209,88,.4)'],[50,'rgba(255,255,255,.25)'],[80,'rgba(224,64,251,.4)']].forEach(([lv,col])=>{
      g.strokeStyle=col;g.beginPath();g.moveTo(L,Ye(lv));g.lineTo(kx,Ye(lv));g.stroke();
    });
    g.setLineDash([]);
    polyline(g,EB.bearEnergy,v0,v1,X,Ye,'#30d158',1.6);
    polyline(g,EB.bullEnergy,v0,v1,X,Ye,'#ff453a',1.6);
  }
  g.restore();}
  // ==================== 约牛副图 7 · 分时成交额分层(四宫格) ====================
  if(panePos.yn_flowGrid){
  const pos=panePos.yn_flowGrid,FG=st.yn?.flowGrid,FF=CH_FONT;
  g.save();paneBox(g,L,kx,pos.top,pos.bottom,boxPad);
  let hx=pL;const hy=pos.top+(MOBILE?15:14);
  paneTitle(g,'分时成交额(四宫格)',hx,hy);
  const pT=pos.top+(MOBILE?24:22),pB=pos.bottom-(MOBILE?8:6);
  if(FG&&pB-pT>16){
    const cols=[
      ['大额涨',FG.bigUpPct[pi]||0,'#3b13ff','#ffff71'],
      ['大额跌',FG.bigDnPct[pi]||0,'#4f9f00','#00ffff'],
      ['小额涨',FG.smUpPct[pi]||0,'#312091','#ffc18e'],
      ['小额跌',FG.smDnPct[pi]||0,'#364f12','#40ff8c']
    ];
    const spanW=(kx-L)/4,barW2=Math.min(32,spanW*.42);
    g.font='10px '+FF;g.textAlign='center';
    cols.forEach(([lbl,val,bg,fg],idx)=>{
      const cx=L+spanW*(idx+.5);
      const bh=clamp(val/100,0,1)*(pB-pT-14);
      g.fillStyle=bg;g.fillRect(cx-barW2/2,pB-bh,barW2,Math.max(2,bh));
      g.fillStyle=fg;g.fillText(lbl+' '+val.toFixed(0)+'%',cx,Math.max(pT+10,pB-bh-3));
    });
    g.textAlign='left';
  }
  g.restore();}
  // ==================== 约牛副图 8 · 分时成交额分层(累计曲线) ====================
  if(panePos.yn_flowCurve){
  const pos=panePos.yn_flowCurve,FC=st.yn?.flowCurve,FF=CH_FONT;
  g.save();paneBox(g,L,kx,pos.top,pos.bottom,boxPad);
  let hx=pL;const hy=pos.top+(MOBILE?15:14);
  paneTitle(g,'分时成交额(曲线)',hx,hy);hx+=g.measureText('分时成交额(曲线)').width+8;
  if(FC){
    g.font='9.5px '+FF;
    const t='大涨'+(FC.bigUpPct[pi]||0).toFixed(0)+'% 大跌'+(FC.bigDnPct[pi]||0).toFixed(0)+'%';
    g.fillStyle='#98989f';g.fillText(t,hx,hy);
  }
  const pT=pos.top+(MOBILE?24:22),pB=pos.bottom-(MOBILE?8:6);
  if(FC&&pB-pT>16){
    let hiF=1;
    for(let i=v0;i<=v1;i++){
      hiF=Math.max(hiF,FC.bigUpAmt[i]||0,FC.bigDnAmt[i]||0,FC.smUpAmt[i]||0,FC.smDnAmt[i]||0);
    }
    const Yc=v=>pT+(hiF-v)/hiF*(pB-pT);
    polyline(g,FC.bigUpAmt,v0,v1,X,Yc,'#ff3516',1.6);
    polyline(g,FC.bigDnAmt,v0,v1,X,Yc,'#16f465',1.6);
    polyline(g,FC.smUpAmt,v0,v1,X,Yc,'#8f222f',1.1);
    polyline(g,FC.smDnAmt,v0,v1,X,Yc,'#538917',1.1);
  }
  g.restore();}
  // ==================== 动能二号（通达信公式复刻：动能四色柱） ====================
  if(panePos.momentum2){
  const pos=panePos.momentum2,M2=st.momentum2,FF=CH_FONT,barW=Math.max(1.2,bw*.68);
  g.save();paneBox(g,L,kx,pos.top,pos.bottom,boxPad);
  let hx=pL;const hy=pos.top+(MOBILE?15:14);
  paneTitle(g,'动能二号',hx,hy);hx+=g.measureText('动能二号').width+8;
  if(M2&&fin(M2.values[pi])){
    g.font='9.5px '+FF;
    const v=M2.values[pi];
    g.fillStyle=M2.colors[pi]||'#8e8e93';
    g.fillText((v>=0?'+':'')+v.toFixed(2)+(M2.labels[pi]?' '+M2.labels[pi]:''),hx,hy);
  }
  const pT=pos.top+(MOBILE?24:22),pB=pos.bottom-(MOBILE?8:6);
  if(M2&&pB-pT>16){
    const sp=Math.max(M2.peak,.01)*1.12;
    const Ym=v=>pT+(sp-v)/(2*sp)*(pB-pT),y0=Ym(0);
    g.strokeStyle='rgba(255,255,255,.12)';g.lineWidth=1;g.beginPath();g.moveTo(L,y0);g.lineTo(kx,y0);g.stroke();
    for(let i=v0;i<=v1;i++){
      const v=M2.values[i];if(!fin(v)||!M2.colors[i])continue;
      const yv=Ym(v);
      g.fillStyle=M2.colors[i];
      g.fillRect(X(i)-barW/2,Math.min(y0,yv),barW,Math.max(1,Math.abs(yv-y0)));
    }
  }
  g.restore();}
  /* ---------- 手机价格刻度（纯数字贴线：最上面放横线下，其余放横线上，不加底框） ---------- */
  if(MOBILE&&priceTicks.length){
    g.font='9.5px '+CH_FONT;g.textAlign='left';g.fillStyle='#8e8e93';
    priceTicks.forEach(({txt,y,topMost})=>{
      const ty=topMost?y+10:y-3;
      g.fillText(txt,L,ty);
    });
  }
  // ---------- 右侧：估算筹码（只占主图高度，不遮挡副图） ----------
  const x0=kx+(MOBILE?12:42),cwid=W-x0-(MOBILE?8:8),ci=st.hov!=null?clamp(st.hov,0,n-1):b;
  /* 只画「这一天」的筹码分布。snap[i] 是按日换手率衰减到第 i 根为止的累计结果，
     本身不含未来数据；想看哪天就把鼠标移到哪天，右侧立刻换成那天的结构。
     曾经在这里叠过一条紫色基准线（区间起点前一日），那是第二份分布，两层叠在一起
     会被看成「凭空多出来的筹码峰」——已彻底去掉，一张图只回答一个问题。 */
  if(chipOn&&st.chipAvailable&&cwid>15){
    const s=st.snap,N=st.N,dist=new Float32Array(N),off=ci*N;let mx=0,sum=0;
    for(let q=0;q<N;q++)sum+=s[off+q];
    for(let q=0;q<N;q++){dist[q]=s[off+q]/(sum||1);const p=chipPrice(q);if(p>=lo&&p<=hi)mx=Math.max(mx,dist[q]);}
    mx=mx||1;
    for(let q=0;q<N;q++){
      const pl=st.mn*Math.exp(st.r*q),ph2=st.mn*Math.exp(st.r*(q+1));if(ph2<lo||pl>hi)continue;
      const y1=Y(Math.min(ph2,hi)),y2=Y(Math.max(pl,lo)),bh=clamp((y2-y1)*.58,1,2.0);
      g.fillStyle=chipPrice(q)<=K[ci].c?'rgba(255,105,97,.85)':'rgba(10,132,255,.82)';
      g.fillRect(x0,(y1+y2-bh)/2,dist[q]/mx*cwid,bh);
    }
    const cs=chipStats(ci,K[ci].c);
    // 平均成本线：黄色水平线贯穿筹码走廊，直观标出市场平均持仓成本
    if(cs&&fin(cs.avgCost)&&cs.avgCost>=lo&&cs.avgCost<=hi){
      const ay=Y(cs.avgCost);
      g.strokeStyle='#ffd60a';g.lineWidth=1.5;
      g.beginPath();g.moveTo(x0,ay);g.lineTo(x0+cwid,ay);g.stroke();
      g.font='600 9px '+CH_FONT;g.fillStyle='#ffd60a';g.textAlign='right';
      const ly=ay>priceTop+12?ay-3:ay+10;
      g.fillText('均 '+cs.avgCost.toFixed(2),x0+cwid-1,ly);
      g.textAlign='left';
    }
    /* 筹码顶部说明：去掉日期，两行清晰展示「获利 %」与「均价」（黄色对应平均成本线） */
    g.font='600 10px '+CH_FONT;g.textAlign='left';
    g.fillStyle='#f5f5f7';g.fillText(cs?'获利 '+pct(cs.profit):'样本不足',x0,infoY);
    if(cs&&fin(cs.avgCost)){
      g.font='10px '+CH_FONT;g.fillStyle='#ffd60a';
      g.fillText('均价 '+cs.avgCost.toFixed(2),x0,top-2);
    }
    /* 图例只在宽屏放到画布右下角；手机上它离筹码柱太远（隔着四个副图），
       读起来像另一套东西，反而增加噪音——红/蓝的含义由标题行的「获利 x%」交代。
       窄屏筹码走廊也放不下两行图例，索性不画。 */
    if(!MOBILE){
      g.font='9px '+CH_FONT;
      g.fillStyle='#ff6961';g.fillRect(x0,chartBottom-24,7,7);g.fillStyle='#98989f';g.fillText('低于现价',x0+11,chartBottom-17);
      g.fillStyle='#0a84ff';g.fillRect(x0,chartBottom-11,7,7);g.fillStyle='#98989f';g.fillText('高于现价',x0+11,chartBottom-4);
    }
  }else if(chipOn){
    g.font=(MOBILE?'10px ':'11px ')+CH_FONT;g.fillStyle='#8e8e93';g.textAlign='left';
    if(isMinutePeriod()){
      g.fillText('筹码分布',x0,infoY);g.fillStyle='#636366';
      g.fillText('仅日线支持',x0,top+2);g.fillText(periodLabel()+' 无换手',x0,top+16);
    }else{
      g.fillText('筹码分布',x0,infoY);g.fillStyle='#636366';
      g.fillText(st.chipAvailable?'无筹码样本':'缺换手率数据',x0,top+2);g.fillText('暂不生成',x0,top+16);
    }
  }
  // ---------- 悬停十字线（贯穿主图与当前副图） ----------
  if(st.hov!=null&&st.hov>=v0&&st.hov<=v1){
    const k=K[st.hov],x=X(st.hov);g.strokeStyle='rgba(152,152,159,.75)';g.lineWidth=.8;g.setLineDash([2,3]);g.beginPath();g.moveTo(x,HY?priceTop:top);g.lineTo(x,chartBottom);g.stroke();g.setLineDash([]);g.lineWidth=1;
    /* 悬停读数与均线图例共用顶部信息行：可用宽度不足时按「全量 → 去掉涨跌幅 → 只留日期+收盘」逐级退让，
       宁可少显示一个字段，也不和图例叠在一起。
       字段定为 开/高/低/收 + 涨跌幅百分比，**不再显示成交量**：量的量纲（手）容易误读，
       下方成交量面板里已有带「万」单位的完整读数。涨跌幅沿用主图色规（涨红跌绿、平盘灰），
       所以这一行是分段着色的，不能再用一次 fillText 画完。 */
    const avail=(hideLegend?kx:legendLeft-8)-L;
    const prev=st.hov>0?K[st.hov-1]:null;
    const chg=prev&&fin(prev.c)&&prev.c>0?(k.c-prev.c)/prev.c*100:null;
    const chgTxt=fin(chg)?(chg>=0?'+':'')+chg.toFixed(2)+'%':'';
    const chgCol=fin(chg)?(chg>0?'#ff453a':chg<0?'#30d158':'#98989f'):'#98989f';
    g.font=(MOBILE?'10px ':'11px ')+CH_FONT;g.textAlign='left';
    if(MOBILE){
      // 两行对齐右侧筹码两行：第一行放时间、收盘价、涨幅；第二行放开、高、低
      const r1=[{t:`${k.d} `,c:'#8e8e93'},{t:`收 ${fmt(k.c)}`,c:'#f5f5f7'},...(chgTxt?[{t:' '+chgTxt,c:chgCol}]:[])];
      let rx=L;
      r1.forEach(s=>{g.fillStyle=s.c;g.fillText(s.t,rx,infoY);rx+=g.measureText(s.t).width;});
      g.fillStyle='#98989f';
      const ohlcLine=`开 ${fmt(k.o)}  高 ${fmt(k.h)}  低 ${fmt(k.l)}`;
      g.fillText(ohlcLine,L,top-2);
      // 换手率：紧跟开高低之后，日K有 hsl 时显示，避免与右侧图例重叠
      if(fin(k.hsl)&&k.hsl>0){
        const hslX=L+g.measureText(ohlcLine+'  ').width;
        if(hslX+g.measureText('换 00.00%').width<(hideLegend?kx:legendLeft-8)){
          g.fillStyle='#8e8e93';g.fillText(`换 ${k.hsl.toFixed(2)}%`,hslX,top-2);
        }
      }
    }else{
      const ohlc=`开 ${fmt(k.o)} 高 ${fmt(k.h)} 低 ${fmt(k.l)} 收 ${fmt(k.c)}`;
      const plans=[
        [{t:`${k.d} `,c:'#8e8e93'},{t:ohlc,c:'#f5f5f7'},{t:' '+chgTxt,c:chgCol}],
        [{t:`${k.d} `,c:'#8e8e93'},{t:ohlc,c:'#f5f5f7'}],
        [{t:`${k.d} `,c:'#8e8e93'},{t:`收 ${fmt(k.c)}`,c:'#f5f5f7'}],
        [{t:String(k.d),c:'#8e8e93'}]
      ].filter(segs=>segs.every(s=>s.t));
      const segW=segs=>segs.reduce((w,s)=>w+g.measureText(s.t).width,0);
      const plan=plans.find(segs=>segW(segs)<=avail)||plans[plans.length-1];
      let rx=L;
      plan.forEach(s=>{g.fillStyle=s.c;g.fillText(s.t,rx,infoY);rx+=g.measureText(s.t).width;});
    }
  }
}

/* ===== 视野 =====
   手机版由双指缩放与单指滑动自由调整；加载时默认初始化最近 N 根。 */
function setView(size){
  const n=st.k.length,end=st.v?st.v[1]:n-1,start=Math.max(0,end-size+1);
  st.v=[start,end];
  requestDraw();
}
