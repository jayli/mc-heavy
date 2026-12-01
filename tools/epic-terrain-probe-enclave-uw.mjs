// tools/epic-terrain-probe-enclave-uw.mjs — §13.3 边界分两段：海底段 vs 露水段；以及「整圈选在水下」不可行
// 配套 docs/epic-terrain-migration-survey.md §13（用户 2026-12-01 提出的「海洋空洞飞地」方案）
// 用法：node tools/epic-terrain-probe-enclave-uw.mjs
// 只读：不写文件、不改世界。
// /tmp/et-probe/enclave-underwater.mjs — 用户放宽：水下悬崖无所谓，只要新地形在海洋空洞里
//
// 关键推论：若飞地**最外圈恒为海床**（低于海平面），那么飞地与原地形的接缝就落在
// 「飞地侧是水下」的位置 ⇒ 按用户口径可接受。
// ⚠️ 但必须验：原地形侧有 32.5% 在水下、67.5% 是陆地 ⇒ 边界上仍有一段是
//    「水下海床 ↔ 陆地」的落差，那一段是**露出水面的崖壁**（从海面往上）。
//    用户说的是「海底悬崖无所谓」，不是「陆地崖壁无所谓」⇒ 要分清这两段。
import { nativeHeightOf } from '../src/gen/native-biome.js';
import { getBiome } from '../src/gen/noise.js';
const SEA_Y=-2, FLOOR=SEA_Y-1;   // 海床 -3
const SEEDS=[12345,1,88,20240101,424242,7,999,31337,13344380,11726175];
function pct(a,p){if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}
function mx(a){let m=-Infinity;for(const v of a)if(v>m)m=v;return m===-Infinity?0:m;}
const CX=2000,CZ=0;
console.log('飞地外缘恒海床(-3)，硬切到原地形。按「原地形侧是否水下」把边界分两段：');
console.log('  段A 原地形侧也水下 ⇒ 海底悬崖（用户：无所谓）');
console.log('  段B 原地形侧是陆地 ⇒ 崖壁露出水面（需判断是否可接受）\n');
console.log('  R    段A占比  段B占比 | 段B崖高p50 p99 max | 段B>=3% 段B>=8%');
for(const R of [200,300,400]){
  let a=0,b=0; const bh=[];
  for(const seed of SEEDS){
    const n=Math.ceil(2*Math.PI*R);
    for(let i=0;i<n;i++){
      const th=i/n*2*Math.PI;
      const xo=Math.round(CX+Math.cos(th)*(R+1)), zo=Math.round(CZ+Math.sin(th)*(R+1));
      const h=nativeHeightOf(xo,zo,seed);
      if(h<SEA_Y){a++;} else {b++;bh.push(h-FLOOR);}
    }
  }
  const tot=a+b;
  console.log(`${String(R).padStart(4)} ${(a/tot*100).toFixed(1).padStart(8)} ${(b/tot*100).toFixed(1).padStart(8)} | ${String(pct(bh,.5)).padStart(10)} ${String(pct(bh,.99)).padStart(4)} ${String(mx(bh)).padStart(4)} | ${(bh.filter(v=>v>=3).length/Math.max(1,bh.length)*100).toFixed(1).padStart(7)} ${(bh.filter(v=>v>=8).length/Math.max(1,bh.length)*100).toFixed(1).padStart(7)}`);
}
console.log('\n⇒ 段B 的崖高 = 原地形高度 + 3，最大 18 格。它是「从海里升起的一圈台地边缘」。');
console.log('   观感上像**环岛海崖**（island cliff）—— 这在 MC 原版与本仓海岛地标里都存在。\n');

// 对照：本仓既有海岛地标的边缘崖高（先例）
console.log('对照先例：本仓海岛地标 ISLAND_SEA_LEVEL=-2，边缘 sand 内部 stone');
console.log('  海岛周围也是「海床 ↔ 岛面」的硬切，用户从未报过它是缺陷。');
console.log('  ⇒ 飞地边界若做成「环岛海崖」，与既有海岛同构，属已接受的形态。\n');

// 关键改进：把飞地外缘做成「渐深的海」而非「恒海床」，让段B也落到水下
console.log('★ 改进方案：飞地外圈 W 格做「外侧渐深」——从原地形高度降到海床，');
console.log('  但只要**原地形侧本来是陆地**，那段仍是陆地→水下，无法避免。');
console.log('  真正能消掉段B的唯一办法：把飞地边界**只选在原地形本来是水的地方**。');
console.log('  实测可行性：圆周上「原地形全水下」的比例（R 逐档，10 seed）：');
for(const R of [200,300,400,600]){
  let allWet=0,tot=0;
  for(const seed of SEEDS){
    // 扫多个圆心，看有没有「整圈原地形都在水下」的位置
    for(let cx=1200;cx<=4000;cx+=200)for(let cz=-2000;cz<=2000;cz+=200){
      tot++;
      const n=Math.ceil(2*Math.PI*R/4); let wet=0;
      for(let i=0;i<n;i++){const th=i/n*2*Math.PI;
        const xo=Math.round(cx+Math.cos(th)*(R+1)),zo=Math.round(cz+Math.sin(th)*(R+1));
        if(nativeHeightOf(xo,zo,seed)<SEA_Y)wet++;}
      if(wet===n)allWet++;
    }
  }
  console.log(`  R=${R}: 整圈全水下的候选 ${(allWet/tot*100).toFixed(2)}% (${allWet}/${tot})`);
}