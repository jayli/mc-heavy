// tools/epic-terrain-probe-enclave-form.mjs — §14.2 飞地选址必须加「形态门 + 落差门」
// 配套 docs/epic-terrain-migration-survey.md §14.2
//
// ☠️ 本轮抓到的真缺陷：只判「距 City + 避唯一地标」选出的圆心（如正南 1200）
//    落在 offset 的**海岸常量支**上 ⇒ 内部落差仅 6 格，一片平地，什么山都没有。
// 修法：加两道门 —— ① 圆心大陆度 ∈[-0.18,0.3)（山地+河谷支）② 内部落差 ≥20 格。
// 用法：node tools/epic-terrain-probe-enclave-form.mjs
// 修正选址：飞地圆心必须落在「山地+河谷」支（-0.18 <= c < 0.3），否则内部是平地。
// 同时满足：距 City >=1200、避开 5 个唯一地标。问：这样的位置存在吗？多少？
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
console.log('选址加「形态门」：圆心大陆度 ∈[-0.18,0.3)（山地+河谷支）+ 距City≥1200 + 避唯一地标');
console.log('扫 ±6000 步长 200（61×61=3721 候选/seed）\n');
console.log('seed        过地标门  过形态+落差门  首个合法圆心      内部落差  最高  高山%');
for(const seed of SEEDS){
  const w=buildWorld(seed);const off=w.fn('minecraft:overworld/offset'),cont=w.fn('etn:overworld/continents');
  const raw=(x,z)=>FROM_Y+(-off(x,0,z)-FROM_V)/yslope;
  const arr=[];for(let x=-4000;x<=4000;x+=29)for(let z=-4000;z<=4000;z+=29)arr.push(raw(x,z));
  arr.sort((p,q)=>p-q);const A=arr[Math.floor(.38*(arr.length-1))];
  const B=blockers(seed);
  let pl=0,pm=0,first=null,stat=null;
  for(let cx=-6000;cx<=6000;cx+=200)for(let cz=-6000;cz<=6000;cz+=200){
    if(Math.hypot(cx,cz)<1200)continue;
    if(B.some(b=>gap(cx,cz,300,b)<=0))continue;
    pl++;
    const c=cont(cx/3,0,cz/3);
    if(!(c>=-0.18&&c<0.3))continue;
    // 形态门②：内部落差必须够（粗采样 step=8 廉价筛）
    const hs=[];let hi=0,n=0;
    for(let dx=-250;dx<=250;dx+=8)for(let dz=-250;dz<=250;dz+=8){
      if(dx*dx+dz*dz>250*250)continue;
      const h=Math.max(SEA_Y-1,Math.round(SEA_Y+1+(raw((cx+dx)/3,(cz+dz)/3)-A)*0.20));
      hs.push(h);n++;if(h>=SEA_Y+24)hi++;}
    const span=pct(hs,.99)-pct(hs,.01);
    if(span<20)continue;
    pm++;
    if(!first){first=[cx,cz];stat=[span,mx(hs),(hi/n*100).toFixed(1)];}
  }
  console.log(`${String(seed).padStart(9)} ${String(pl).padStart(9)} ${String(pm).padStart(11)}  ${first?`(${first[0]},${first[1]})`.padEnd(16):'—'.padEnd(16)} ${stat?String(stat[0]).padStart(8):'—'} ${stat?String(stat[1]).padStart(5):'—'} ${stat?stat[2].padStart(6):'—'}`);
}
