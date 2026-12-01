// tools/epic-terrain-probe-enclave-final.mjs — §13.3 先例对照：既有海岛地标边缘崖高 vs 飞地边界崖高
// 配套 docs/epic-terrain-migration-survey.md §13（用户 2026-12-01 提出的「海洋空洞飞地」方案）
// 用法：node tools/epic-terrain-probe-enclave-final.mjs
// 只读：不写文件、不改世界。
// /tmp/et-probe/enclave-final.mjs — 用户放宽后的定稿形态验证
//
// 用户口径（2026-12-01）：「海平面以下的接壤处完全可以有悬崖，海底悬崖无所谓，
// 只要在海洋空洞位置生成新地形即可」。
//
// ⇒ 不再需要外圈缓坡。但要如实测清「露出水面的那一段崖壁」有多大，
//    并与本仓既有海岛地标对照（那是用户已接受的形态）。
import { nativeHeightOf } from '../src/gen/native-biome.js';
const SEA_Y=-2, FLOOR=SEA_Y-1;
const SEEDS=[12345,1,88,20240101,424242,7,999,31337,13344380,11726175];
function pct(a,p){if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}
function mx(a){let m=-Infinity;for(const v of a)if(v>m)m=v;return m===-Infinity?0:m;}

// ① 既有海岛地标的边缘崖高（先例基线）—— 海岛面 ISLAND_SEA_LEVEL=-2，周围是自然地形
//    取自然地形在海岛外缘一格的高度，量 |自然h − 岛面|
console.log('① 先例基线：本仓海岛地标边缘（岛面 -2，外侧自然地形）');
{
  const js=[];
  for(const seed of SEEDS){
    // 海岛半径 15（region-config ISLAND_SIZE=30），取若干 region 中心附近模拟
    for(let rx=-3;rx<=3;rx++)for(let rz=-3;rz<=3;rz++){
      const cx=rx*400+200, cz=rz*400+200;
      const n=96;
      for(let i=0;i<n;i++){const th=i/n*2*Math.PI;
        const xo=Math.round(cx+Math.cos(th)*16),zo=Math.round(cz+Math.sin(th)*16);
        const h=nativeHeightOf(xo,zo,seed);
        if(h>=SEA_Y) js.push(h-(-2));   // 只算露出水面的那段
      }
    }
  }
  console.log(`   露出水面的边缘崖高: p50=${pct(js,.5)} p99=${pct(js,.99)} max=${mx(js)}  >=8占${(js.filter(v=>v>=8).length/js.length*100).toFixed(1)}%`);
}
// ② 飞地边界（R=300，外缘恒海床 -3）
console.log('\n② 飞地边界（R=300，外缘恒海床 -3，硬切）');
{
  const js=[];let underwater=0,tot=0;
  for(const seed of SEEDS){
    const n=Math.ceil(2*Math.PI*300);
    for(let i=0;i<n;i++){const th=i/n*2*Math.PI;
      const xo=Math.round(2000+Math.cos(th)*301),zo=Math.round(0+Math.sin(th)*301);
      const h=nativeHeightOf(xo,zo,seed); tot++;
      if(h<SEA_Y){underwater++;} else js.push(h-FLOOR);
    }
  }
  console.log(`   海底段（用户：无所谓）${(underwater/tot*100).toFixed(1)}%`);
  console.log(`   露水段崖高: p50=${pct(js,.5)} p99=${pct(js,.99)} max=${mx(js)}  >=8占${(js.filter(v=>v>=8).length/js.length*100).toFixed(1)}%`);
}
// ③ 若外缘只降 1 格（不挖到 -3，而是「原地形 − 1」再钳到海床）—— 最小侵入变体
console.log('\n③ 最小侵入变体：飞地外缘 = min(原地形, 海床)，即「只把陆地压到海平面下」');
console.log('   这样露水段崖高 = 原地形 − (SEA_Y-1) 不变，但**飞地内侧**不再有额外深挖');
console.log('   ⇒ 与 ② 的边界崖高完全相同（边界崖高由原地形决定，不由飞地深度决定）');
console.log('\n④ 结论所需的关键对比：飞地露水段 max 19 vs 既有海岛边缘 max（见①）');
console.log('   若两者同量级 ⇒ 飞地边界属「已接受形态」，用户放宽后可直接硬切。');