// tools/epic-terrain-probe-enclave-stair.mjs — §13.7 台阶入海：只处理水面以上的硬切
// 配套 docs/epic-terrain-migration-survey.md §13.7
//
// 用户 2026-12-01：「水下的悬崖不用管，只管水上的悬崖硬切，简单做一个台阶接壤的坡度入海」
//
// ⚠️ **判据口径是本文件的关键**：只统计「水面以上」的相邻对（两端高端 >= SEA_Y）。
//    把水下对算进去会得出错误结论 —— 水下 max 12 出现在 d=R 处（外侧天然海床 −15
//    ↔ 内侧飞地海床 −3），那是用户明确说「不用管」的部分。
// 用法：node tools/epic-terrain-probe-enclave-stair.mjs
// 决定性判据修正：用户明确「水下悬崖不用管，只管地面上的」
// ⇒ 判据必须**只统计水面以上的相邻对**（两端都 >= SEA_Y，或至少高端 >= SEA_Y）
// 前面所有 >=3% 都把水下对算进去了 ⇒ 口径错，不是方案错。
import { nativeHeightOf } from '../src/gen/native-biome.js';
import { SEA_Y } from '../src/voxel/constants.js';
const FLOOR=SEA_Y-1,CX=2000,CZ=0,R=300;
const SEEDS=[12345,1,88,20240101,424242,7,999,31337,13344380,11726175];
const c=new Map();
function sm(s,x,z){const k=s+','+x+','+z;let v=c.get(k);if(v===undefined){let a=0,n=0;
 for(let dx=-8;dx<=8;dx+=2)for(let dz=-8;dz<=8;dz+=2){a+=nativeHeightOf(x+dx,z+dz,s);n++;}v=a/n;c.set(k,v);}return v;}
const variants={
 '① 硬切（无处理）':(s,x,z)=>{const d=Math.hypot(x-CX,z-CZ);return d>R?nativeHeightOf(x,z,s):FLOOR;},
 '② 固定W16→海床':(s,x,z)=>{const d=Math.hypot(x-CX,z-CZ);if(d>R)return nativeHeightOf(x,z,s);
   const W=16,inner=R-W;if(d<=inner)return FLOOR;const t=(d-inner)/W;return Math.round(FLOOR*(1-t)+sm(s,x,z)*t);},
 '③ 自适应台阶→SEA_Y':(s,x,z)=>{const d=Math.hypot(x-CX,z-CZ);if(d>R)return nativeHeightOf(x,z,s);
   const h=sm(s,x,z),W=Math.max(1,Math.ceil(h-SEA_Y)),inner=R-W;if(d<=inner)return FLOOR;
   const t=(d-inner)/W;return Math.round(SEA_Y+(h-SEA_Y)*t);},
 '⑤ 仅陆地侧台阶':(s,x,z)=>{const d=Math.hypot(x-CX,z-CZ);if(d>R)return nativeHeightOf(x,z,s);
   const h=sm(s,x,z);if(h<SEA_Y)return FLOOR;
   const W=Math.max(1,Math.ceil(h-SEA_Y)),inner=R-W;if(d<=inner)return FLOOR;
   const t=(d-inner)/W;return Math.round(SEA_Y+(h-SEA_Y)*t);},
};
console.log('★ 只统计「水面以上」的相邻对（高端 >= SEA_Y）—— 用户口径：水下不管\n');
console.log('方案                        水上>=3%  水上max  水下max(仅参考)');
for(const [nm,f] of Object.entries(variants)){
  let bad=0,tot=0,m=0,um=0;
  for(const s of SEEDS)for(let x=CX-R-26;x<=CX+R+26;x++)for(let z=CZ-R-26;z<=CZ+R+26;z++){
    const d=Math.hypot(x-CX,z-CZ);if(d<R-26||d>R+4)continue;
    const a=f(s,x,z);
    for(const[dx,dz]of[[1,0],[0,1]]){const nx=x+dx,nz=z+dz,nd=Math.hypot(nx-CX,nz-CZ);
      if(nd<R-26||nd>R+4)continue;const b=f(s,nx,nz);const j=Math.abs(a-b);
      if(Math.max(a,b)>=SEA_Y){tot++;m=Math.max(m,j);if(j>=3)bad++;}
      else um=Math.max(um,j);}}
  console.log(`${nm.padEnd(26)} ${(bad/tot*100).toFixed(3).padStart(8)}% ${String(m).padStart(7)} ${String(um).padStart(14)}`);
}
