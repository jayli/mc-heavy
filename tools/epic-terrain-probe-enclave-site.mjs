// tools/epic-terrain-probe-enclave-site.mjs — §13.1 地标密度实测：为什么「走远错开」不可行、必须改压制
// 配套 docs/epic-terrain-migration-survey.md §13（用户 2026-12-01 提出的「海洋空洞飞地」方案）
// 用法：node tools/epic-terrain-probe-enclave-site.mjs
// 只读：不写文件、不改世界。
// /tmp/et-probe/enc-site-dbg.mjs — 复核「0/60 通过」：是真无解，还是我的探针错？
// 打印每个候选被谁挡住，并统计各类地标的空间密度
import { computeRegionLayout } from '../src/gen/structures/structure-layout.js';
import { REGION_SIZE } from '../src/gen/structures/region-config.js';
import { isTarnZone, computeTarnZone, TARN_ZONE_RADIUS } from '../src/gen/structures/tarn-zone.js';
const seed=12345, R=300;
function gap(cx,cz,r,b){const dx=Math.max(0,b.minX-cx,cx-b.maxX),dz=Math.max(0,b.minZ-cz,cz-b.maxZ);return Math.hypot(dx,dz)-r;}
// 统计：每 region 到底有几个 B 类地标？
let counts={pyramid:0,frozenMountain:0,snowLand:0,island:0,plainLand:0,giantPyramid:0,tarn:0};
let nreg=0;
for(let rx=-10;rx<=10;rx++)for(let rz=-10;rz<=10;rz++){
  nreg++;
  const L=computeRegionLayout(rx,rz,seed);
  for(const k of ['pyramid','frozenMountain','snowLand','island','plainLand','giantPyramid']) if(L[k]) counts[k]++;
  if(isTarnZone(rx,rz,seed)) counts.tarn++;
}
console.log(`扫 ${nreg} 个 region（±10，即 ±4000 格）seed=${seed}`);
console.log('每类地标的出现数 / region 数：');
for(const [k,v] of Object.entries(counts)) console.log(`  ${k.padEnd(16)} ${v}/${nreg} = ${(v/nreg*100).toFixed(1)}%`);
const totalB=counts.pyramid+counts.frozenMountain+counts.snowLand+counts.island+counts.plainLand+counts.giantPyramid;
console.log(`\nB 类地标总数 ${totalB}，平均 ${(totalB/nreg).toFixed(2)} 个/region`);
console.log(`一个 R=300 的圆面积 ${Math.round(Math.PI*R*R)} 格² = ${(Math.PI*R*R/(REGION_SIZE*REGION_SIZE)).toFixed(2)} 个 region`);
console.log(`⇒ 期望圆内 B 类地标 ${(totalB/nreg*Math.PI*R*R/(REGION_SIZE*REGION_SIZE)).toFixed(1)} 个 ⇒ 几乎必然相交\n`);
// 逐候选打印挡住它的第一个地标
console.log('候选 (2000,0) 与 (0,3000) 被谁挡：');
for(const [cx,cz] of [[2000,0],[0,3000],[3000,3000]]){
  const rxLo=Math.floor((cx-R-200)/REGION_SIZE), rxHi=Math.ceil((cx+R+200)/REGION_SIZE);
  const rzLo=Math.floor((cz-R-200)/REGION_SIZE), rzHi=Math.ceil((cz+R+200)/REGION_SIZE);
  const hits=[];
  for(let rx=rxLo;rx<=rxHi;rx++)for(let rz=rzLo;rz<=rzHi;rz++){
    const L=computeRegionLayout(rx,rz,seed);
    const add=(nm,o,half)=>{if(o&&o.cx!==undefined){const b={minX:o.cx-half,maxX:o.cx+half,minZ:o.cz-half,maxZ:o.cz+half};
      const g=gap(cx,cz,R,b); if(g<=0) hits.push(`${nm}@(${o.cx},${o.cz}) gap=${g.toFixed(0)}`);}};
    add('金字塔',L.pyramid,20); add('雪原',L.snowLand,20); add('冰封山',L.frozenMountain,40);
    add('海岛',L.island,15); add('平地',L.plainLand,15);
    if(L.giantPyramid){const b={minX:L.giantPyramid.wx-25,maxX:L.giantPyramid.wx+25,minZ:L.giantPyramid.wz-25,maxZ:L.giantPyramid.wz+25};
      const g=gap(cx,cz,R,b); if(g<=0) hits.push(`巨型金字塔@(${L.giantPyramid.wx},${L.giantPyramid.wz}) gap=${g.toFixed(0)}`);}
    if(isTarnZone(rx,rz,seed)){const t=computeTarnZone(rx,rz,seed);
      if(t){const b={minX:t.cx-TARN_ZONE_RADIUS,maxX:t.cx+TARN_ZONE_RADIUS,minZ:t.cz-TARN_ZONE_RADIUS,maxZ:t.cz+TARN_ZONE_RADIUS};
        const g=gap(cx,cz,R,b); if(g<=0) hits.push(`高台地带@(${t.cx},${t.cz}) gap=${g.toFixed(0)}`);}}
  }
  console.log(`  (${cx},${cz}): ${hits.length?hits.slice(0,5).join(' | '):'✅ 无阻挡'}`);
}
// 缩小 R 是否可行？
console.log('\n缩小飞地半径 R 的通过率（候选 60 个，只判 B 类地标）：');
for(const r of [40,60,80,100,150,200,300]){
  let pass=0,tot=0;
  for(const [dx,dz] of [[0,1],[0,-1],[1,1],[1,-1]]) for(let d=1200;d<=4000;d+=200){
    const cx=dx*d,cz=dz*d; tot++;
    const rxLo=Math.floor((cx-r-200)/REGION_SIZE), rxHi=Math.ceil((cx+r+200)/REGION_SIZE);
    const rzLo=Math.floor((cz-r-200)/REGION_SIZE), rzHi=Math.ceil((cz+r+200)/REGION_SIZE);
    let blocked=false;
    for(let rx=rxLo;rx<=rxHi&&!blocked;rx++)for(let rz=rzLo;rz<=rzHi&&!blocked;rz++){
      const L=computeRegionLayout(rx,rz,seed);
      const chk=(o,half)=>{if(o&&o.cx!==undefined){const b={minX:o.cx-half,maxX:o.cx+half,minZ:o.cz-half,maxZ:o.cz+half};
        if(gap(cx,cz,r,b)<=0) blocked=true;}};
      chk(L.pyramid,20);chk(L.snowLand,20);chk(L.frozenMountain,40);chk(L.island,15);chk(L.plainLand,15);
      if(L.giantPyramid&&gap(cx,cz,r,{minX:L.giantPyramid.wx-25,maxX:L.giantPyramid.wx+25,minZ:L.giantPyramid.wz-25,maxZ:L.giantPyramid.wz+25})<=0) blocked=true;
      if(isTarnZone(rx,rz,seed)){const t=computeTarnZone(rx,rz,seed);
        if(t&&gap(cx,cz,r,{minX:t.cx-TARN_ZONE_RADIUS,maxX:t.cx+TARN_ZONE_RADIUS,minZ:t.cz-TARN_ZONE_RADIUS,maxZ:t.cz+TARN_ZONE_RADIUS})<=0) blocked=true;}
    }
    if(!blocked)pass++;
  }
  console.log(`  R=${String(r).padStart(3)}: ${pass}/${tot} = ${(pass/tot*100).toFixed(1)}%`);
}