// /tmp/et-probe/spike2.mjs — 幂律方向搞反了：p<1 在小 rel 处斜率→∞，反而更陡
// 正解 p>1：小 rel 处斜率→0（压平细节），大 rel 处斜率大（保留高峰）
// 但那样高峰更陡 ⇒ 真正要的是「按局部坡度自适应」而非按高度值
// tools/epic-terrain-probe-spike.mjs — 非均匀重标 spike（配套 docs/epic-terrain-migration-survey.md §6.3）
//
// ⚠️ 探索性 spike，不是定稿。本轮结论：值域映射类（幂律 p<1 / p>1 / tanh）全部陡坎超线，
//    因为它们只改高度值映射，而陡坎是相邻格的差 —— 单调映射保不住可走性。
//    真正未测的是「按局部坡度自适应压 K」（空域变系数）。
// 用法：node tools/epic-terrain-probe-spike.mjs
// ⚠️ 窗口 ±140（比主探针的 ±200 小，只为快速扫档）；定稿前须回 ±200/300 重测。
import { buildWorld } from './epic-terrain-probe.mjs';
const FROM_Y=-64,TO_Y=512,FROM_V=1.5,TO_V=-1.5;
const slope=(TO_V-FROM_V)/(TO_Y-FROM_Y);const SEA_Y=-2;
function makeRaw(seed){const w=buildWorld(seed);const off=w.fn('minecraft:overworld/offset');
  return (x,z)=>FROM_Y+(-off(x,0,z)-FROM_V)/slope;}
function pct(a,p){const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}
const SEEDS=[12345,1,88,20240101,424242,7,999,31337,13344380,11726175];
const raws={},anchors={};
for(const s of SEEDS){raws[s]=makeRaw(s);const a=[];
  for(let x=-4000;x<=4000;x+=23)for(let z=-4000;z<=4000;z+=23)a.push(raws[s](x,z));
  a.sort((p,q)=>p-q);anchors[s]=a[Math.floor(.38*(a.length-1))];}
const M=140;   // 缩小窗口以便快速扫更多档（最终定稿须回 ±200/300）
function evalF(f){
  let ge3=0,pairs=0,mx=0;
  for(let x=-M;x<=M;x++)for(let z=-M;z<=M;z++){
    const a=f(x,z);
    for(const [dx,dz] of [[1,0],[0,1]]){const d=Math.abs(a-f(x+dx,z+dz));pairs++;mx=Math.max(mx,d);if(d>=3)ge3++;}
  }
  const hs=[];let ridge=0,n=0;
  for(let x=-M;x<=M;x+=2)for(let z=-M;z<=M;z+=2){
    const a=f(x,z);hs.push(a);n++;
    if([f(x+2,z),f(x-2,z),f(x,z+2),f(x,z-2)].every(v=>v<a))ridge++;
  }
  return {bad:ge3/pairs*100,mx,span:pct(hs,.99)-pct(hs,.01),ridge:ridge/n*100};
}
// 现状基线（同窗口）
let bB=0,bM=0;const bS=[],bR=[];
{const {nativeHeightOf}=await import('../src/gen/native-biome.js');
 for(const s of SEEDS){const r=evalF((x,z)=>nativeHeightOf(x,z,s));bB=Math.max(bB,r.bad);bM=Math.max(bM,r.mx);bS.push(r.span);bR.push(r.ridge);}}
console.log(`现状基线（±${M}）: 最坏陡坎 ${bB.toFixed(3)}% max${bM} | 落差中位 ${pct(bS,.5)} 山脊中位 ${pct(bR,.5).toFixed(3)}%\n`);
console.log('A) 幂律 p>1（压细节保高峰）:');
for(const [k,p,K] of [[3,1.5,0.30],[3,1.5,0.20],[4,1.5,0.30],[3,2.0,0.06],[4,2.0,0.06]]){
  let wB=0,wM=0;const sp=[],ri=[];
  for(const s of SEEDS){const raw=raws[s],A=anchors[s];
    const r=evalF((x,z)=>{const rel=raw(x/k,z/k)-A;return Math.round(Math.sign(rel)*Math.pow(Math.abs(rel),p)*K)+SEA_Y;});
    wB=Math.max(wB,r.bad);wM=Math.max(wM,r.mx);sp.push(r.span);ri.push(r.ridge);}
  const med=pct(sp,.5),rm=pct(ri,.5);
  console.log(`  k=${k} p=${p} K=${K}: 陡坎${wB.toFixed(3)}%/max${wM} 落差${med} 山脊${rm.toFixed(3)}% ${wB<=0.25&&wM<=11?(med>=24?'✅两条过':'❌太平'):'❌陡'}`);
}
console.log('\nB) 软钳梯度（tanh 压缩相对高度，保小幅、压大幅）:');
for(const [k,S,K] of [[2,60,1.0],[2,40,1.0],[3,60,1.0],[3,40,1.2],[2,30,1.2],[3,30,1.5]]){
  let wB=0,wM=0;const sp=[],ri=[];
  for(const s of SEEDS){const raw=raws[s],A=anchors[s];
    const r=evalF((x,z)=>{const rel=raw(x/k,z/k)-A;return Math.round(S*Math.tanh(rel/S)*K)+SEA_Y;});
    wB=Math.max(wB,r.bad);wM=Math.max(wM,r.mx);sp.push(r.span);ri.push(r.ridge);}
  const med=pct(sp,.5),rm=pct(ri,.5);
  console.log(`  k=${k} S=${S} K=${K}: 陡坎${wB.toFixed(3)}%/max${wM} 落差${med} 山脊${rm.toFixed(3)}% ${wB<=0.25&&wM<=11?(med>=24?'✅两条过':'❌太平'):'❌陡'}`);
}