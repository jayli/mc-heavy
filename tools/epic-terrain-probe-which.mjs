// tools/epic-terrain-probe-which.mjs — §14 offset 的成分归因：迁移的到底是哪种地形
// 配套 docs/epic-terrain-migration-survey.md §14
// 用户问「可迁移的地形有很多个，你迁移的是哪个」⇒ 按大陆度分支归因，不含糊说「ET 高度场」。
// 用法：node tools/epic-terrain-probe-which.mjs
// /tmp/et-probe/which.mjs — §13 用的 offset 到底产出哪种地形？各成分贡献多少？
// 用户问「可迁移的地形有很多个，你迁移的是哪个」—— 必须给出成分归因，不能含糊说「ET 高度场」
import { buildWorld } from './epic-terrain-probe.mjs';
const FROM_Y=-64,TO_Y=512,FROM_V=1.5,TO_V=-1.5;
const yslope=(TO_V-FROM_V)/(TO_Y-FROM_Y);
const SEA_Y=-2;
function pct(a,p){if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}
function mx(a){let m=-Infinity;for(const v of a)if(v>m)m=v;return m===-Infinity?0:m;}
const seed=12345;
const w=buildWorld(seed);
// offset = -0.5037500262260436 + spline(continents)  （blend 项化简为 0）
// 那个 spline 的断点：-1.2→0, -1.1→-0.37, -1→-0.6, -0.5→-0.475, -0.4→-0.4,
//                    -0.2→-0.355, -0.18→spline(m/em1), 0.3→spline(r/1/3m)
// ⇒ 大陆度 < -0.18 走「海洋/海岸」支；>= -0.18 走 m/em1（山地+河谷）；>= 0.3 走 r/1/3m
const off=w.fn('minecraft:overworld/offset');
const cont=w.fn('etn:overworld/continents');
const em1=w.fn('etn:overworld/m/em1');       // 双河谷（山地支的内层）
const r13m=w.fn('etn:overworld/r/1/3m');     // 河谷掩码（高大陆度支）
const me=w.fn('etn:overworld/m/e');          // 山地主体
const raw=(x,z)=>FROM_Y+(-off(x,0,z)-FROM_V)/yslope;

// 按大陆度分支归因：每支占多少、各自的高度分布
const branches=new Map();
let n=0;
for(let x=-3000;x<=3000;x+=11)for(let z=-3000;z<=3000;z+=11){
  const c=cont(x,0,z), h=raw(x,z); n++;
  let b;
  if(c<-1.05) b='① 深海（c<-1.05，常量支）';
  else if(c<-0.18) b='② 海洋/海岸（-1.05~-0.18，常量支）';
  else if(c<0.3) b='③ 山地+河谷（m/em1 支）';
  else b='④ 高大陆度（r/1/3m 河谷掩码支）';
  if(!branches.has(b)) branches.set(b,[]);
  branches.get(b).push(h);
}
console.log('§13 用的 minecraft:overworld/offset 按大陆度分支归因（±3000 步长11）：');
console.log('分支                                    占比    高度p1   p50    p99    max');
for(const [b,v] of [...branches].sort((a,c)=>c[1].length-a[1].length)){
  console.log(`${b.padEnd(38)} ${(v.length/n*100).toFixed(1).padStart(5)}% ${pct(v,.01).toFixed(0).padStart(7)} ${pct(v,.5).toFixed(0).padStart(6)} ${pct(v,.99).toFixed(0).padStart(6)} ${mx(v).toFixed(0).padStart(6)}`);
}
console.log('\n各成分单独的值域（ET 原生坐标）：');
for(const [nm,f] of [['offset 合成',off],['m/e 山地主体',me],['m/em1 双河谷',em1],['r/1/3m 河谷掩码',r13m]]){
  const v=[];for(let x=-3000;x<=3000;x+=11)for(let z=-3000;z<=3000;z+=11)v.push(f(x,0,z));
  console.log(`  ${nm.padEnd(18)} [${pct(v,.01).toFixed(3)}, ${pct(v,.99).toFixed(3)}]  min=${mx(v.map(x=>-x))*-1} max=${mx(v)}`);
}
// §13 定稿 k=3/K=0.20 下，飞地内实际形态：高山占多少？
console.log('\n⚠️ 反面示例：圆心 (0,0) 附近（k=3/K=0.20，半径250）—— 落在常量支上，高山 0%');
console.log('   这正是 §14.2 抓出的缺陷：只判距 City 会选到平地。合法选址见 -enclave-form.mjs');
const A=(()=>{const a=[];for(let x=-4000;x<=4000;x+=23)for(let z=-4000;z<=4000;z+=23)a.push(raw(x,z));
  a.sort((p,q)=>p-q);return a[Math.floor(.38*(a.length-1))];})();
const kinds=new Map();let m=0;
for(let x=-250;x<=250;x+=2)for(let z=-250;z<=250;z+=2){
  if(x*x+z*z>250*250)continue;
  const h=Math.max(SEA_Y-1,Math.round(SEA_Y+1+(raw(x/3,z/3)-A)*0.20));
  m++;
  const k=h<SEA_Y?'水下（海）':h<SEA_Y+4?'海岸/滩（0~3格）':h<SEA_Y+12?'低丘（4~11格）':h<SEA_Y+24?'中山（12~23格）':'高山（≥24格）';
  kinds.set(k,(kinds.get(k)||0)+1);
}
for(const [k,v] of [...kinds].sort((a,b)=>b[1]-a[1])) console.log(`  ${k.padEnd(22)} ${(v/m*100).toFixed(1)}%`);