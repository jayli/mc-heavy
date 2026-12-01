// tools/epic-terrain-probe-parts.mjs — ET 子部件清单：逐个量成本/值域/坡度/特征尺度
// 配套 docs/epic-terrain-migration-survey.md §10（低成本可迁部件表）
// 用法：node tools/epic-terrain-probe-parts.mjs
// 只读；判据：值域 <=0 的部件是「下切类」（不制造新高地 ⇒ 不放大沼泽接缝，见 swamp 探针）
// /tmp/et-probe/parts.mjs — ET 可单独摘出的子部件：逐个量成本 / 值域 / 坡度 / 特征尺度
// 目的：回答「哪些地形能低成本搬」—— 不是整包搬，而是逐部件挑
import { buildWorld } from './epic-terrain-probe.mjs';
const w = buildWorld(12345);
function pct(a,p){const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}
// 候选部件（全部是纯 2D 子树，可独立求值）
const PARTS = [
  ['minecraft:continentalness', 'vanilla 大陆度噪声（原始）'],
  ['etn:overworld/c/1',         '大陆度 shifted（域扭曲后）'],
  ['etn:overworld/c/2',         '大陆度整形样条'],
  ['etn:overworld/continents',  '大陆度最终（含 excessive_biomes）'],
  ['etn:overworld/r/1',         '山脊1 噪声 abs 前'],
  ['etn:overworld/r/2',         '山脊2 噪声'],
  ['etn:overworld/r/1/1',       '★河谷1：abs(ridge) 的两点样条（窄谷）'],
  ['etn:overworld/r/2/1',       '★河谷2：abs(ridge1) 两点样条'],
  ['etn:overworld/r/1/3',       '河谷1 + 大陆度耦合'],
  ['etn:overworld/r/2/3',       '河谷2 + 大陆度耦合'],
  ['etn:overworld/m/em1',       '★双河谷合成（r/1/3 + r/2/3）'],
  ['etn:overworld/r/1/3m',      '★河谷掩码（两点样条）'],
  ['etn:overworld/e/m',         '侵蚀中间量'],
  ['etn:overworld/e/2',         '侵蚀 clamp（大陆×山脊）'],
  ['etn:overworld/e/21',        '侵蚀 clamp 变体'],
  ['etn:overworld/erosion',     '侵蚀最终'],
  ['etn:overworld/m/e',         '★山地主体（侵蚀×0.3 + e/c/c）'],
  ['etn:overworld/m/em',        '★山地+河谷（m/e + r/2/3）'],
  ['etn:overworld/m/r',         '山脊合成'],
  ['etn:overworld/m/rm',        '★河流掩码（range_choice 门）'],
  ['etn:overworld/e/c/c',       '★细节侵蚀（域扭曲 avg + b/3）'],
  ['minecraft:overworld/temperature','温度（biome 用）'],
  ['minecraft:overworld/vegetation', '湿度（biome 用）'],
  ['minecraft:overworld/ridges',     '★河流/湖门控（三个 range_choice 合取）'],
  ['minecraft:overworld/offset',     '完整 offset（全量）'],
];
console.log('部件                                     µs/次   值域[p1,p99]      每格梯度p99  特征尺度(corr@64格)');
for (const [ref, name] of PARTS) {
  let f;
  try { f = w.fn(ref); } catch (e) { console.log(`${name.padEnd(40)} ERR ${e.message}`); continue; }
  // 成本
  let acc=0; const t0=performance.now();
  for(let i=0;i<30000;i++) acc+=f((i%311)*3.7-500, 0, ((i/311)|0)*5.1-200);
  const us=(performance.now()-t0)*1000/30000;
  // 值域 + 梯度（ET 原生坐标，未重标）
  const vs=[],gs=[];
  for(let x=-1500;x<=1500;x+=5)for(let z=-1500;z<=1500;z+=5){
    const a=f(x,0,z); vs.push(a);
    gs.push(Math.max(Math.abs(f(x+1,0,z)-a),Math.abs(f(x,0,z+1)-a)));
  }
  // 自相关（判特征尺度）
  let s=0,n=0;
  for(let i=0;i<3000;i++){const x=(i%150)*61-4000,z=((i/150)|0)*97-900;
    const a=f(x,0,z),b=f(x+64,0,z); s+=a*b; n+=a*a;}
  const corr = n>0 ? s/n : 0;
  console.log(`${name.padEnd(40)} ${us.toFixed(3).padStart(6)}  [${pct(vs,.01).toFixed(3)},${pct(vs,.99).toFixed(3)}]`.padEnd(76)
    + ` ${pct(gs,.99).toFixed(4).padStart(9)}  ${corr.toFixed(2).padStart(6)}`);
}