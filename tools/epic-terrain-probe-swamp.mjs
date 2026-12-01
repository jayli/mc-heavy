// tools/epic-terrain-probe-swamp.mjs — 沼泽接缝悬崖：用户 2026-12-01 指出的架构约束
// 配套 docs/epic-terrain-migration-survey.md §11
// 机制：SWAMP 是乘性压平 h*0.3-2，邻居取原值 ⇒ 接缝跳 = |base*0.7+2| ∝ 基底幅度
// ⇒ 任何整体抬升 G 倍都会等比放大沼泽悬崖。这是「不能搬抬升类地形」的硬理由。
// 用法：node tools/epic-terrain-probe-swamp.mjs
// /tmp/et-probe/swamp.mjs — 沼泽接缝：用户指出的架构约束
// 机制：SWAMP 是乘性压平 h*0.3-2，邻居是原值 ⇒ 接缝跳 = |h*0.7+2|，与基底幅度成正比
// 关键问题：新地形若整体抬高，沼泽接缝会等比放大 ⇒ 必须量「抬多少倍 → 接缝多高」
import { nativeHeightOf, nativeBiomeOf } from '../src/gen/native-biome.js';
import { getBiome, noise } from '../src/gen/noise.js';
import { TERRAIN_HEIGHT_PARAMS as T } from '../src/gen/terrain-params.js';
const SEA_Y=-2;
const SEEDS=[12345,1,88,20240101,424242,7,999,31337,13344380,11726175];
function pct(a,p){const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}

// 现状：逐 biome 对的接缝跳（不只 SWAMP）
console.log('现状各 biome 对的接缝跳（10 seed，±300 逐格，仅统计 biome 不同的相邻对）：');
const byPair=new Map();
for(const seed of SEEDS){
  for(let x=-300;x<=300;x++)for(let z=-300;z<=300;z++){
    const b1=nativeBiomeOf(x,z,seed);
    for(const [dx,dz] of [[1,0],[0,1]]){
      const b2=nativeBiomeOf(x+dx,z+dz,seed);
      if(b1===b2) continue;
      const key=[b1,b2].sort().join('|');
      const j=Math.abs(nativeHeightOf(x,z,seed)-nativeHeightOf(x+dx,z+dz,seed));
      if(!byPair.has(key)) byPair.set(key,[]);
      byPair.get(key).push(j);
    }
  }
}
const rows=[...byPair].map(([k,v])=>({k,n:v.length,p50:pct(v,.5),p99:pct(v,.99),max:Math.max(...v),ge3:v.filter(x=>x>=3).length/v.length*100,ge8:v.filter(x=>x>=8).length/v.length*100}));
rows.sort((a,b)=>b.max-a.max);
console.log('biome 对                                 对数    p50  p99  max  >=3%   >=8%');
for(const r of rows.slice(0,14)) console.log(`${r.k.padEnd(40)} ${String(r.n).padStart(7)} ${String(r.p50).padStart(4)} ${String(r.p99).padStart(4)} ${String(r.max).padStart(4)} ${r.ge3.toFixed(1).padStart(5)} ${r.ge8.toFixed(2).padStart(6)}`);

// 沼泽接缝的解析式验证：跳 = |h*0.7 + 2|（h 是未压平的基底）
console.log('\n验证机制：SWAMP 接缝跳 ?= |base*0.7 + 2|');
{
  const seed=12345; let maxErr=0,n=0;
  for(let x=-300;x<=300;x++)for(let z=-300;z<=300;z++){
    if(getBiome(x,z,seed)!=='SWAMP') continue;
    for(const [dx,dz] of [[1,0],[0,1]]){
      const nb=getBiome(x+dx,z+dz,seed);
      if(nb==='SWAMP'||nb==='DESERT') continue;
      const base=Math.floor(noise(x,z,seed,T.COARSE_SCALE)+noise(x,z,seed,T.FINE_SCALE)*T.FINE_WEIGHT);
      const pred=Math.abs(base-Math.floor(base*T.SWAMP_FACTOR+T.SWAMP_OFFSET));
      const act=Math.abs(nativeHeightOf(x,z,seed)-nativeHeightOf(x+dx,z+dz,seed));
      // native 档会改高度，只比对未借地的格
      if(nativeBiomeOf(x,z,seed)==='SWAMP'&&nb===getBiome(x+dx,z+dz,seed)){maxErr=Math.max(maxErr,Math.abs(pred-act));n++;}
    }
  }
  console.log(`  样本 ${n}，预测与实际最大偏差 ${maxErr}（0 ⇒ 机制成立）`);
}

// 核心：基底幅度放大 G 倍后，沼泽接缝如何变化
console.log('\n☠️ 若新地形把基底幅度放大 G 倍（沼泽仍按 0.3 压平），沼泽接缝跳：');
console.log('  G   接缝p50  接缝p99  接缝max  >=8%   >=16%');
for(const G of [1,2,3,4,6,8]){
  const js=[];
  for(const seed of SEEDS){
    for(let x=-300;x<=300;x+=1)for(let z=-300;z<=300;z+=1){
      if(getBiome(x,z,seed)!=='SWAMP') continue;
      for(const [dx,dz] of [[1,0],[0,1]]){
        const nb=getBiome(x+dx,z+dz,seed);
        if(nb==='SWAMP'||nb==='DESERT') continue;
        const base=Math.floor(noise(x,z,seed,T.COARSE_SCALE)+noise(x,z,seed,T.FINE_SCALE)*T.FINE_WEIGHT)*G;
        js.push(Math.abs(base-Math.floor(base*T.SWAMP_FACTOR+T.SWAMP_OFFSET)));
      }
    }
  }
  if(!js.length){console.log(`  ${G}  (无样本)`);continue;}
  console.log(`${String(G).padStart(3)} ${String(pct(js,.5)).padStart(8)} ${String(pct(js,.99)).padStart(8)} ${String(Math.max(...js)).padStart(8)} ${(js.filter(v=>v>=8).length/js.length*100).toFixed(1).padStart(6)} ${(js.filter(v=>v>=16).length/js.length*100).toFixed(1).padStart(7)}`);
}