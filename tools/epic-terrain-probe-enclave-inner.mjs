// tools/epic-terrain-probe-enclave-inner.mjs — §13.4 飞地内部可走性（MAX_STEP 不因飞地而变）
// 配套 docs/epic-terrain-migration-survey.md §13（用户 2026-12-01 提出的「海洋空洞飞地」方案）
// 用法：node tools/epic-terrain-probe-enclave-inner.mjs
// 只读：不写文件、不改世界。
// /tmp/et-probe/enclave-inner.mjs — 飞地内部：脱离了原地形约束后，ET 能不能真的「史诗」？
// 用户方案的隐含收益：飞地内不需要与 nativeHeightOf 混合 ⇒ 可以直接用 ET 原形态（大落差）
// 但仍受两条硬约束：① 玩家 MAX_STEP=1.0（内部可走性）② 世界高 128 格
// 本轮量：飞地内用不同 k/K 时的内部落差、可走性、以及是否需要「内部也允许陡崖」
import { buildWorld } from './epic-terrain-probe.mjs';
const SEA_Y=-2, MIN_Y=-32, MAX_Y=96;
const SEEDS=[12345,1,88,20240101,424242,7,999,31337,13344380,11726175];
function pct(a,p){if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}
function mx(a){let m=-Infinity;for(const v of a)if(v>m)m=v;return m===-Infinity?0:m;}
const FROM_Y=-64,TO_Y=512,FROM_V=1.5,TO_V=-1.5;
const yslope=(TO_V-FROM_V)/(TO_Y-FROM_Y);
const ws={};
function raw(seed){if(!ws[seed]){const w=buildWorld(seed);const o=w.fn('minecraft:overworld/offset');
  ws[seed]=(x,z)=>FROM_Y+(-o(x,0,z)-FROM_V)/yslope;}return ws[seed];}
const A={};
for(const s of SEEDS){const r=raw(s);const a=[];
  for(let x=-4000;x<=4000;x+=23)for(let z=-4000;z<=4000;z+=23)a.push(r(x,z));
  a.sort((p,q)=>p-q);A[s]=a[Math.floor(.38*(a.length-1))];}
const CX=2000,CZ=0,Rinner=250;   // 飞地内新地形半径
console.log('飞地内部（半径 250，圆心 2000,0）：ET 直接落地，不与原地形混合');
console.log('海床 -3，新地形基底抬到 SEA_Y+1 起 ⇒ 岛从海里长出来');
console.log('内部逐格 step=1，10 seed\n');
console.log('  k    K  | 内部落差p50 最大 | 内部>=3%  max | 顶是否超96 | 判定');
for(const [k,K] of [[1,0.10],[2,0.15],[3,0.20],[3,0.30],[4,0.25],[6,0.30],[8,0.35],[12,0.45]]){
  let wBad=0,wMax=0;const spans=[];let over=0,tot=0;
  for(const seed of SEEDS){
    const r=raw(seed),a=A[seed];
    // 内部高度：ET 相对高度 × K + (SEA_Y+1)，负值钳到海床（形成岛周围的水）
    const f=(x,z)=>{
      const rel=(r(x/k,z/k)-a)*K;
      const h=Math.round(SEA_Y+1+rel);
      return Math.max(SEA_Y-1,h);
    };
    let ge3=0,pairs=0,m=0;const hs=[];
    for(let x=CX-Rinner;x<=CX+Rinner;x++)for(let z=CZ-Rinner;z<=CZ+Rinner;z++){
      if((x-CX)**2+(z-CZ)**2>Rinner*Rinner) continue;
      const h=f(x,z); tot++; if(h>MAX_Y-4)over++;
      hs.push(h);
      for(const [dx,dz] of [[1,0],[0,1]]){
        const nx=x+dx,nz=z+dz;
        if((nx-CX)**2+(nz-CZ)**2>Rinner*Rinner) continue;
        const j=Math.abs(h-f(nx,nz));pairs++;m=Math.max(m,j);if(j>=3)ge3++;
      }
    }
    wBad=Math.max(wBad,ge3/pairs*100);wMax=Math.max(wMax,m);
    spans.push(pct(hs,.99)-pct(hs,.01));
  }
  const ok=wBad<=0.25&&wMax<=11;
  console.log(`${String(k).padStart(3)} ${K.toFixed(2)} | ${String(pct(spans,.5)).padStart(11)} ${String(mx(spans)).padStart(5)} | ${wBad.toFixed(3).padStart(8)} ${String(wMax).padStart(4)} | ${(over/tot*100).toFixed(2).padStart(10)} | ${ok?'✅可走':'❌陡'}`);
}
console.log('\n⇒ 飞地内部的可走性约束与全局方案**完全一样**（MAX_STEP 是玩家属性，不因飞地而变）。');
console.log('   飞地解决的是「接缝」，不是「内部陡度」。内部要史诗就得接受爬不上去（需用户批准）。');