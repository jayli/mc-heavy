// tools/epic-terrain-probe-seed7.mjs — §3.7 的定位探针：seed 7 在 k=12/K=0.25 下的陡崖
// 配套 docs/epic-terrain-migration-survey.md §3.7（推翻初稿推荐档的那一行）
// 打印最大跳位置、剖面、陡坎连通分量、以及同 seed 换 k 的对照。
// 用法：node tools/epic-terrain-probe-seed7.mjs
// /tmp/et-probe/seed7.mjs — seed 7 的 k=12/K=0.25 出现 4.12% ≥3格陡坎、最大跳 32（比现状差 25 倍）
// 单 seed 的坏读数不能推广，也不能忽略：逐格定位它在哪、是不是真陡崖
import { buildWorld } from './epic-terrain-probe.mjs';
const FROM_Y=-64, TO_Y=512, FROM_V=1.5, TO_V=-1.5;
const slope=(TO_V-FROM_V)/(TO_Y-FROM_Y);
const SEA_Y=-2;
function makeRaw(seed){const w=buildWorld(seed);const off=w.fn('minecraft:overworld/offset');
  return (x,z)=>FROM_Y+(-off(x,0,z)-FROM_V)/slope;}
const raw=makeRaw(7);
// 全局 anchor（与 global.mjs 同口径）
const glo=[];for(let x=-4000;x<=4000;x+=17)for(let z=-4000;z<=4000;z+=17)glo.push(raw(x,z));
glo.sort((a,b)=>a-b);const A=glo[Math.floor(.38*(glo.length-1))];
const f=(x,z)=>Math.round((raw(x/12,z/12)-A)*0.25)+SEA_Y;
console.log(`seed 7 全局 anchor=${A.toFixed(1)}`);
// 找最大跳的位置
let mx=0,at=null;
for(let x=-300;x<=300;x++)for(let z=-300;z<=300;z++){
  const a=f(x,z);
  for(const [dx,dz] of [[1,0],[0,1]]){const d=Math.abs(a-f(x+dx,z+dz));if(d>mx){mx=d;at=[x,z,dx,dz];}}
}
console.log(`最大跳 ${mx} 在 (${at[0]},${at[1]}) 方向(${at[2]},${at[3]})`);
const [x0,z0]=at;
console.log('该处沿 x 的剖面（y 值）：');
let row=[];for(let x=x0-8;x<=x0+8;x++)row.push(f(x,z0));
console.log('  '+row.join(' '));
console.log('原始 ET 高度剖面（未重标，除以 k 后）：');
row=[];for(let x=x0-8;x<=x0+8;x++)row.push(raw(x/12,z0/12).toFixed(1));
console.log('  '+row.join(' '));
// 陡坎的空间分布：是否成片
const bad=[];
for(let x=-300;x<=300;x++)for(let z=-300;z<=300;z++){
  const a=f(x,z);
  if(Math.abs(a-f(x+1,z))>=3||Math.abs(a-f(x,z+1))>=3)bad.push([x,z]);
}
console.log(`\n≥3格陡坎格数 ${bad.length} / 361201 = ${(bad.length/361201*100).toFixed(3)}%`);
const set=new Set(bad.map(([x,z])=>x+','+z));const seen=new Set();const comps=[];
for(const k of set){if(seen.has(k))continue;const st=[k];seen.add(k);let n=0;
  while(st.length){const c=st.pop();n++;const [x,z]=c.split(',').map(Number);
    for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const nk=(x+dx)+','+(z+dz);
      if(set.has(nk)&&!seen.has(nk)){seen.add(nk);st.push(nk);}}}
  comps.push(n);}
comps.sort((a,b)=>b-a);
console.log(`连通分量 ${comps.length} 个，最大 5 个: ${comps.slice(0,5).join(' ')} 格`);
console.log(`≥20 格分量覆盖 ${(comps.filter(c=>c>=20).reduce((s,c)=>s+c,0)/bad.length*100).toFixed(1)}% 的陡坎格`);
// 对照：同 seed 换 k
console.log('\n同 seed 7 换 k（K=0.25，全局 anchor）：');
for(const k of [12,16,22,30]){
  const g=(x,z)=>Math.round((raw(x/k,z/k)-A)*0.25)+SEA_Y;
  let ge3=0,pairs=0,m=0;
  for(let x=-300;x<=300;x++)for(let z=-300;z<=300;z++){
    const a=g(x,z);
    for(const [dx,dz] of [[1,0],[0,1]]){const d=Math.abs(a-g(x+dx,z+dz));pairs++;m=Math.max(m,d);if(d>=3)ge3++;}
  }
  console.log(`  k=${k}: >=3 ${(ge3/pairs*100).toFixed(3)}% max${m}`);
}