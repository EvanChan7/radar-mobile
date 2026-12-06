/* ============================================================
 * 03e-momentum2.js · 动能二号（通达信公式复刻）
 *   X_1 := (2*CLOSE + OPEN + HIGH + LOW) * 100
 *   X_2 := (X_1 / EMA(X_1,5) - 1) * 100
 *   立柱方向由 X_2 相对前一根的升降与正负共同决定，配色沿用 K 线页副图色板：
 *     升且 >0 做多买进(红 #ff453a)   降且 >0 获利回吐(黄 #ffd60a)
 *     升且 <0 空头回补(蓝 #0a84ff)   降且 <0 做空卖出(绿 #30d158)
 * 依赖：无（只用传入的 K 线数组）。在 03-indicators.js build() 中调用。
 * ============================================================ */
'use strict';
const MOMENTUM2_COLORS={long:'#ff453a',take:'#ffd60a',cover:'#0a84ff',short:'#30d158'};
function calcMomentum2(K){
  if(!Array.isArray(K)||!K.length)return{values:[],colors:[],labels:[],peak:0};
  const n=K.length,values=new Array(n),colors=new Array(n),labels=new Array(n);
  const x1=new Array(n),ema=new Array(n);const k=2/6; // EMA(X1,5)
  let peak=0;
  for(let i=0;i<n;i++){
    const bar=K[i];
    const c=Number.isFinite(bar.c)&&bar.c>0?bar.c:(i>0?K[i-1].c:0);
    const o=Number.isFinite(bar.o)&&bar.o>0?bar.o:c;
    const h=Number.isFinite(bar.h)?bar.h:Math.max(o,c);
    const l=Number.isFinite(bar.l)?bar.l:Math.min(o,c);
    x1[i]=(2*c+o+h+l)*100;
    ema[i]=i===0?x1[i]:(k*x1[i]+(1-k)*ema[i-1]);
    const v=ema[i]!==0?(x1[i]/ema[i]-1)*100:0;
    values[i]=v;
    if(Math.abs(v)>peak)peak=Math.abs(v);
    if(i===0){colors[i]='';labels[i]='';continue;}
    const prev=values[i-1];
    if(v>prev&&v>0){colors[i]=MOMENTUM2_COLORS.long;labels[i]='做多买进';}
    else if(v<prev&&v>0){colors[i]=MOMENTUM2_COLORS.take;labels[i]='获利回吐';}
    else if(v>prev&&v<0){colors[i]=MOMENTUM2_COLORS.cover;labels[i]='空头回补';}
    else if(v<prev&&v<0){colors[i]=MOMENTUM2_COLORS.short;labels[i]='做空卖出';}
    else{colors[i]='';labels[i]='';}
  }
  return{values,colors,labels,peak};
}
