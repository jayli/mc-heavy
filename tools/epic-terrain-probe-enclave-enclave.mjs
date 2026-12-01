// tools/epic-terrain-probe-enclave-enclave.mjs — §13.2 飞地边界：硬切崖高 + 缓坡宽标定
// 配套 docs/epic-terrain-migration-survey.md §13（用户 2026-12-01 提出的「海洋空洞飞地」方案）
// 用法：node tools/epic-terrain-probe-enclave-enclave.mjs
// 只读：不写文件、不改世界。
// /tmp/et-probe/enclave.mjs — 用户方案：在无限地形里挖一个「空洞海洋」飞地，新地形放中心
//
// 用户 2026-12-01 提议：某方位开一个只有海洋的区域（比新地形略大），原有 biome 全部不生成，
// 新地形放中心，越过飞地后恢复原有循环地形 ⇒ 从设计上规避接壤问题。
//
// ⚠️ 关键：这个方案把「无数条 emergent biome 接缝」换成「一条圆形边界」，
//    但**边界本身仍是一条接缝** —— 飞地内是海（h<SEA_Y），飞地外是原地形（可能 h=+15）。
//    本轮要量的就是这条边界：① 直接硬切的跳有多大 ② 加缓坡后能否达标 ③ 需要多宽。
import { buildWorld } from './epic-terrain-probe.mjs';
import { nativeHeightOf } from '../src/gen/native-biome.js';
const SEA_Y=-2, MIN_Y=-32, MAX_Y=96;
const SEEDS=[12345,1,88,20240101,424242,7,999,31337,13344380,11726175];
function pct(a,p){if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}
function mx(a){let m=-Infinity;for(const v of a)if(v>m)m=v;return m===-Infinity?0:m;}
const FROM_Y=-64,TO_Y=512,FROM_V=1.5,TO_V=-1.5;
const yslope=(TO_V-FROM_V)/(TO_Y-FROM_Y);
const ws={};
function raw(seed){ if(!ws[seed]){const w=buildWorld(seed);const o=w.fn('minecraft:overworld/offset');
  ws[seed]=(x,z)=>FROM_Y+(-o(x,0,z)-FROM_V)/yslope;} return ws[seed]; }
function globalAnchor(seed){const r=raw(seed);const a=[];
  for(let x=-4000;x<=4000;x+=23)for(let z=-4000;z<=4000;z+=23)a.push(r(x,z));
  a.sort((p,q)=>p-q);return a[Math.floor(.38*(a.length-1))];}

// 飞地：圆心固定在世界某处（这里取 (2000,0)，城东远处），半径 R
// 内部：海床恒 SEA_Y-1（= -3，照 shallow-water-tarns 的 LAKE_FLOOR_Y 手法）
// 新地形：放在中心，半径 Rinner，用 ET 的 offset 重标
// 边界带 W：从海床线性抬回原地形（这是用户方案唯一需要设计的接缝）
const CX=2000, CZ=0;
console.log('用户飞地方案：圆心 (2000,0)，飞地半径 R，新地形半径 Rinner，边界缓坡宽 W');
console.log('飞地内海床恒 SEA_Y-1 = -3；飞地外原地形不变\n');

// ① 硬切（W=0）：边界跳 = |原地形 − 海床|
console.log('① 硬切边界（W=0）的跳 —— 这是「直接挖洞」的代价：');
console.log('  R    边界p50  边界p99  边界max  >=3%   >=8%');
for(const R of [200,300,400]){
  const js=[];
  for(const seed of SEEDS){
    // 沿圆周采样（步长 1 格弧长），比较圆外一格与圆内一格
    const n=Math.ceil(2*Math.PI*R);
    for(let i=0;i<n;i++){
      const th=i/n*2*Math.PI;
      const xo=Math.round(CX+Math.cos(th)*(R+1)), zo=Math.round(CZ+Math.sin(th)*(R+1));
      js.push(Math.abs(nativeHeightOf(xo,zo,seed)-(SEA_Y-1)));
    }
  }
  console.log(`${String(R).padStart(4)} ${String(pct(js,.5)).padStart(8)} ${String(pct(js,.99)).padStart(8)} ${String(mx(js)).padStart(8)} ${(js.filter(v=>v>=3).length/js.length*100).toFixed(1).padStart(6)} ${(js.filter(v=>v>=8).length/js.length*100).toFixed(1).padStart(6)}`);
}
console.log('\n⇒ 硬切边界就是「海崖」，高度 = 原地形的绝对高度 + 3。现状地形 max 15 ⇒ 崖高可达 18。');
console.log('   但注意：它只有**一条圆周**，不是满屏 emergent 接缝 —— 这是用户方案的核心优势。\n');

// ② 加缓坡：从海床抬回原地形（照 tarn 的 slopeNaturalHeight 平滑手法）
console.log('② 边界缓坡宽 W 的标定（缓坡末端贴合平滑后的原地形）：');
function smoothBase(seed,x,z,r=8){let s=0,n=0;
  for(let dx=-r;dx<=r;dx+=2)for(let dz=-r;dz<=r;dz+=2){s+=nativeHeightOf(x+dx,z+dz,seed);n++;} return s/n;}
console.log('  R    W  | 边界带>=3%  边界带max | 缓坡梯度p99 | 判定');
for(const [R,W] of [[300,8],[300,16],[300,24],[300,32],[300,48],[400,24],[400,48]]){
  let bad=0,tot=0,m=0; const grads=[];
  for(const seed of SEEDS){
    const inner=R-W;
    const f=(x,z)=>{
      const d=Math.hypot(x-CX,z-CZ);
      if(d>R) return nativeHeightOf(x,z,seed);
      if(d<=inner) return SEA_Y-1;
      const t=(d-inner)/W;
      return Math.round((SEA_Y-1)*(1-t)+smoothBase(seed,x,z)*t);
    };
    // 只量边界带（inner..R+2）
    const n=Math.ceil(2*Math.PI*R);
    for(let i=0;i<n;i++){
      const th=i/n*2*Math.PI;
      for(let rr=inner-2;rr<=R+2;rr++){
        const x=Math.round(CX+Math.cos(th)*rr), z=Math.round(CZ+Math.sin(th)*rr);
        const a=f(x,z);
        for(const [dx,dz] of [[1,0],[0,1]]){
          const j=Math.abs(a-f(x+dx,z+dz)); tot++; m=Math.max(m,j); if(j>=3)bad++;
          grads.push(j);
        }
      }
    }
  }
  const ok=bad/tot*100<=0.25&&m<=11;
  console.log(`${String(R).padStart(4)} ${String(W).padStart(4)} | ${(bad/tot*100).toFixed(3).padStart(10)} ${String(m).padStart(10)} | ${pct(grads,.99).toFixed(2).padStart(11)} | ${ok?'✅':'❌'}`);
}