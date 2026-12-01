// tools/epic-terrain-probe-enclave-inner-legal.mjs — §14.5 在合法圆心上重测内部可走性
// 配套 docs/epic-terrain-migration-survey.md §14.5
//
// ☠️ §13.4 的旧表是在**旧圆心**上测的，而那些圆心多落在 offset 的常量支（平地）
//    ⇒ 报出的 0.551%/max9 严重低估。加了落差门（§14.3）后必须在**合法圆心**上重测。
//    这是「判据要落在被测特征上」的又一次应用（同 §12.4 的稀疏河谷窗口坑）。
// 用法：node tools/epic-terrain-probe-enclave-inner-legal.mjs
// §13.4 的内部可走性是在**旧圆心（多为常量支平地）**上测的 ⇒ 加了落差门后必须在合法圆心上重测。
// 这是「判据要落在被测特征上」的又一次应用（同 §12.4）。
import { buildWorld } from './epic-terrain-probe.mjs';
import { getCityBoundsForSeed } from '../src/gen/structures/city-layout.js';
import { computeArenaAnchor, ARENA_HALF_X, ARENA_HALF_Z } from '../src/gen/structures/arena.js';
import { computeBurningArenaAnchor } from '../src/gen/structures/burning-arena.js';
import { computeRuinedCitadelAnchor } from '../src/gen/structures/ruined-citadel.js';
import { computeJungleFortressAnchor } from '../src/gen/structures/jungle-fortress.js';
import { computeShallowTarnAnchor } from '../src/gen/structures/shallow-water-tarns.js';
const SEEDS=[12345,1,88,20240101,424242,7,999,31337,13344380,11726175];
const FROM_Y=-64,TO_Y=512,FROM_V=1.5,TO_V=-1.5,yslope=(TO_V-FROM_V)/(TO_Y-FROM_Y),SEA_Y=-2;
function pct(a,p){if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}
function mx(a){let m=-Infinity;for(const v of a)if(v>m)m=v;return m===-Infinity?0:m;}
function gap(cx,cz,r,b){const dx=Math.max(0,b.minX-cx,cx-b.maxX),dz=Math.max(0,b.minZ-cz,cz-b.maxZ);return Math.hypot(dx,dz)-r;}
function blockers(seed){const out=[];const cb=getCityBoundsForSeed(seed);out.push({...cb});
 const a=computeArenaAnchor(seed);if(a)out.push({minX:a.wx-ARENA_HALF_X,maxX:a.wx+ARENA_HALF_X,minZ:a.wz-ARENA_HALF_Z,maxZ:a.wz+ARENA_HALF_Z});
 const ba=computeBurningArenaAnchor(seed);if(ba)out.push({minX:ba.wx-85,maxX:ba.wx+85,minZ:ba.wz-85,maxZ:ba.wz+85});
 const rc=computeRuinedCitadelAnchor(seed);if(rc)out.push({minX:rc.wx-54,maxX:rc.wx+54,minZ:rc.wz-54,maxZ:rc.wz+54});
 const jf=computeJungleFortressAnchor(seed);if(jf)out.push({minX:jf.wx-80,maxX:jf.wx+80,minZ:jf.wz-78,maxZ:jf.wz+78});
 const st=computeShallowTarnAnchor(seed);if(st)out.push({minX:st.wx-st.hardRadius,maxX:st.wx+st.hardRadius,minZ:st.wz-st.hardRadius,maxZ:st.wz+st.hardRadius});
 return out;}
// 逐 seed 找首个合法圆心（四道门），与 -enclave-form.mjs 同口径
function findLegal(seed){
  const w=buildWorld(seed);const off=w.fn('minecraft:overworld/offset'),cont=w.fn('etn:overworld/continents');
  const raw=(x,z)=>FROM_Y+(-off(x,0,z)-FROM_V)/yslope;
  const arr=[];for(let x=-4000;x<=4000;x+=29)for(let z=-4000;z<=4000;z+=29)arr.push(raw(x,z));
  arr.sort((p,q)=>p-q);const A=arr[Math.floor(.38*(arr.length-1))];
  const B=blockers(seed);
  for(let cx=-6000;cx<=6000;cx+=200)for(let cz=-6000;cz<=6000;cz+=200){
    if(Math.hypot(cx,cz)<1200)continue;
    if(B.some(b=>gap(cx,cz,300,b)<=0))continue;
    const c=cont(cx/3,0,cz/3); if(!(c>=-0.18&&c<0.3))continue;
    const hs=[];for(let dx=-250;dx<=250;dx+=8)for(let dz=-250;dz<=250;dz+=8){
      if(dx*dx+dz*dz>250*250)continue;
      hs.push(Math.max(SEA_Y-1,Math.round(SEA_Y+1+(raw((cx+dx)/3,(cz+dz)/3)-A)*0.20)));}
    if(pct(hs,.99)-pct(hs,.01)>=20) return {cx,cz,raw,A};
  }
  return null;
}
console.log('在**合法圆心**上重测内部可走性（逐格 step=1，半径250，10 seed）');
console.log('对照 §13.4 旧表（旧圆心多为常量支平地）：k=3/K=0.20 曾报 0.551%/max9\n');
console.log('  k    K  | 最坏内部>=3%  最坏max | 落差中位 落差最大 | 高山%中位');
for(const [k,K] of [[3,0.20],[3,0.30],[8,0.35],[6,0.25],[4,0.20]]){
  let wBad=0,wMax=0;const spans=[],his=[];
  for(const seed of SEEDS){
    const L=findLegal(seed); if(!L)continue;
    const {cx,cz,raw,A}=L;
    const f=(x,z)=>Math.max(SEA_Y-1,Math.round(SEA_Y+1+(raw(x/k,z/k)-A)*K));
    let ge3=0,pairs=0,m=0;const hs=[];let hi=0,n=0;
    for(let dx=-250;dx<=250;dx++)for(let dz=-250;dz<=250;dz++){
      if(dx*dx+dz*dz>250*250)continue;
      const x=cx+dx,z=cz+dz,a=f(x,z);hs.push(a);n++;if(a>=SEA_Y+24)hi++;
      for(const[ddx,ddz]of[[1,0],[0,1]]){
        const nx=dx+ddx,nz=dz+ddz;if(nx*nx+nz*nz>250*250)continue;
        const j=Math.abs(a-f(cx+nx,cz+nz));pairs++;m=Math.max(m,j);if(j>=3)ge3++;}
    }
    wBad=Math.max(wBad,ge3/pairs*100);wMax=Math.max(wMax,m);
    spans.push(pct(hs,.99)-pct(hs,.01));his.push(hi/n*100);
  }
  console.log(`${String(k).padStart(3)} ${K.toFixed(2)} | ${wBad.toFixed(3).padStart(12)} ${String(wMax).padStart(8)} | ${String(pct(spans,.5)).padStart(8)} ${String(mx(spans)).padStart(8)} | ${pct(his,.5).toFixed(1).padStart(9)}`);
}
