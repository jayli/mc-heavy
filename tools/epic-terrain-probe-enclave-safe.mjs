// tools/epic-terrain-probe-enclave-safe.mjs — §13.1 修正版：只判「全世界唯一」地标
// 配套 docs/epic-terrain-migration-survey.md §13.1
//
// 用户 2026-12-01 澄清：循环地标（雪原/金字塔/冰封山）无限重复，压制一次后再走远还会出现
// ⇒ 零内容损失，**不参与选址判据**。唯一约束是那 5 个全世界唯一的地标（都在 City 附近）。
// 本探针据此重测通过率，并按外侧 biome 分类量边界崖高（验证「潜入海中自然错开沼泽」）。
// 用法：node tools/epic-terrain-probe-enclave-safe.mjs
// /tmp/et-probe/enc-safe.mjs — 用户澄清后的真正选址问题
//
// 用户 2026-12-01 澄清：循环地标（雪原/金字塔/冰封山）**不用刻意错开** ——
// 它们无限重复，压制一次后再走远还会出现，零内容损失。
// ⇒ 唯一的选址约束是那 5 个**全世界只有一个**的地标（都在 City 附近）。
//
// 本探针只判 A 类（全世界唯一），问：安全位置存在吗？多远才安全？
// 附带：按 biome 分类量边界崖高 —— 验证「潜入海中自然错开」对沼泽是否也成立。
import { getCityBoundsForSeed } from '../src/gen/structures/city-layout.js';
import { computeArenaAnchor, ARENA_HALF_X, ARENA_HALF_Z } from '../src/gen/structures/arena.js';
import { computeBurningArenaAnchor } from '../src/gen/structures/burning-arena.js';
import { computeRuinedCitadelAnchor } from '../src/gen/structures/ruined-citadel.js';
import { computeJungleFortressAnchor } from '../src/gen/structures/jungle-fortress.js';
import { computeShallowTarnAnchor } from '../src/gen/structures/shallow-water-tarns.js';
import { nativeHeightOf, nativeBiomeOf } from '../src/gen/native-biome.js';
import { SEA_Y } from '../src/voxel/constants.js';

const SEEDS=[12345,1,88,20240101,424242,7,999,31337,13344380,11726175];
const FLOOR=SEA_Y-1;
function pct(a,p){if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}
function mx(a){let m=-Infinity;for(const v of a)if(v>m)m=v;return m===-Infinity?0:m;}
function gap(cx,cz,r,b){const dx=Math.max(0,b.minX-cx,cx-b.maxX),dz=Math.max(0,b.minZ-cz,cz-b.maxZ);return Math.hypot(dx,dz)-r;}

function globalBlockers(seed){
  const out=[]; const cb=getCityBoundsForSeed(seed);
  out.push({name:'City',...cb});
  const a=computeArenaAnchor(seed); if(a) out.push({name:'城门竞技场',minX:a.wx-ARENA_HALF_X,maxX:a.wx+ARENA_HALF_X,minZ:a.wz-ARENA_HALF_Z,maxZ:a.wz+ARENA_HALF_Z});
  const ba=computeBurningArenaAnchor(seed); if(ba) out.push({name:'大竞技场',minX:ba.wx-85,maxX:ba.wx+85,minZ:ba.wz-85,maxZ:ba.wz+85});
  const rc=computeRuinedCitadelAnchor(seed); if(rc) out.push({name:'废弃堡垒',minX:rc.wx-54,maxX:rc.wx+54,minZ:rc.wz-54,maxZ:rc.wz+54});
  const jf=computeJungleFortressAnchor(seed); if(jf) out.push({name:'丛林要塞',minX:jf.wx-80,maxX:jf.wx+80,minZ:jf.wz-78,maxZ:jf.wz+78});
  const st=computeShallowTarnAnchor(seed); if(st) out.push({name:'浅水高台',minX:st.wx-st.hardRadius,maxX:st.wx+st.hardRadius,minZ:st.wz-st.hardRadius,maxZ:st.wz+st.hardRadius});
  return out;
}
console.log('① 只判「全世界唯一」地标（循环地标一律压制，不参与选址）');
console.log('   R=300 飞地，正南/正北/东南/东北四方位，距 City 逐档：\n');
console.log('  距City  通过率(10seed×4方位)  首个安全方位示例');
for(const d of [800,1000,1200,1600,2000,3000]){
  let pass=0,tot=0,ex=null;
  for(const seed of SEEDS){
    const B=globalBlockers(seed);
    for(const [dx,dz] of [[0,1],[0,-1],[1,1],[1,-1]]){
      const cx=dx*d,cz=dz*d; tot++;
      if(B.some(b=>gap(cx,cz,300,b)<=0)) continue;
      pass++; if(!ex)ex=`seed${seed} (${cx},${cz})`;
    }
  }
  console.log(`  ${String(d).padStart(6)}  ${(pass/tot*100).toFixed(1).padStart(6)}% (${pass}/${tot})   ${ex||'—'}`);
}
console.log('\n⇒ 循环地标不参与判据后，安全位置是否充足（对比 §13.1 的 0/60）\n');

// ② 按 biome 分类的边界崖高：验证「潜入海中」对沼泽也成立
console.log('② 飞地边界崖高按外侧 biome 分类（R=300，10 seed，外缘恒海床 -3）');
console.log('   用户推论：地形潜入海中 ⇒ 自然与地标错开。沼泽是低地，边界崖应当最小。');
const byBiome=new Map();
for(const seed of SEEDS){
  const n=Math.ceil(2*Math.PI*300);
  for(let i=0;i<n;i++){
    const th=i/n*2*Math.PI;
    const xo=Math.round(2000+Math.cos(th)*301), zo=Math.round(0+Math.sin(th)*301);
    const h=nativeHeightOf(xo,zo,seed), b=nativeBiomeOf(xo,zo,seed);
    if(!byBiome.has(b)) byBiome.set(b,[]);
    byBiome.get(b).push(Math.abs(h-FLOOR));
  }
}
console.log('\n  外侧 biome        样本   崖高p50  p99  max  >=8%');
for(const [b,v] of [...byBiome].sort((a,c)=>mx(a[1])-mx(c[1]))){
  console.log(`  ${b.padEnd(16)} ${String(v.length).padStart(6)} ${String(pct(v,.5)).padStart(8)} ${String(pct(v,.99)).padStart(4)} ${String(mx(v)).padStart(4)} ${(v.filter(x=>x>=8).length/v.length*100).toFixed(1).padStart(6)}`);
}
console.log('\n⇒ 若 SWAMP 的崖高显著小于 PLAINS/FOREST，则用户「潜入海中自然错开」对沼泽成立');