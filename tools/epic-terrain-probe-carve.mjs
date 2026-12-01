// tools/epic-terrain-probe-carve.mjs — §12 下切类河谷的全部实测阶段（五个子命令）
// 配套 docs/epic-terrain-migration-survey.md §12
//
// 用法：node tools/epic-terrain-probe-carve.mjs [screen|gate|water|naive|dry|all]
//   screen  §12.1   四个下切部件 × 三档深度（固定 ±250 窗口）
//   gate    §12.2   河谷① 深度 × 沼泽避让门宽（固定 ±250 窗口）
//   water   §12.4   新增水格/钳底统计 —— 暴露采样窗口陷阱的那一步
//   naive   §12.4.1 窗口落在河谷上后的裸下切 ⇒ 新增水格 42.7%
//   dry     §12.4.2 ✅ 定稿：谷底钳 SEA_Y ⇒ 四条判据全零回归（默认）
//
// ⚠️ screen/gate/water 用固定 ±250 窗口，而河谷是稀疏曲线特征
//    ⇒ 7/10 seed 采不到河谷，那几行的「零回归」是恒真判据（§12.4 已记录）。
//    选档一律看 dry / naive：窗口落在河谷上，且报相对同窗口基线的增量。
// ⚠️ 每个阶段自带独立的 guard/工具函数（刻意不共用）——各阶段的窗口口径与基线不同，
//    共用会让「只差一个变量」的对照失效。阶段之间只共享 buildWorld 与 SEEDS。
import { buildWorld } from './epic-terrain-probe.mjs';
import { nativeHeightOf } from '../src/gen/native-biome.js';
import { getBiome } from '../src/gen/noise.js';

const SEEDS = [12345, 1, 88, 20240101, 424242, 7, 999, 31337, 13344380, 11726175];

// ===== screen =====
function stage_screen() {
// /tmp/et-probe/carve.mjs — 关键转向：只搬「下切」类部件（河谷/河道），不搬「抬升」类
// 理由（用户 2026-12-01 指出的架构约束）：
//   沼泽是乘性压平的低地，接缝跳 ∝ 基底幅度 ⇒ 任何整体抬升都会等比放大沼泽悬崖。
//   而「下切」部件只把地表往下挖 ⇒ 不制造新高地 ⇒ 不放大沼泽接缝（需实测验证）。
const SEA_Y=-2, MIN_Y=-32;
const SEEDS=[12345,1,88,20240101,424242,7,999,31337,13344380,11726175];
function pct(a,p){const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}
function mx(a){let m=-Infinity;for(const v of a)if(v>m)m=v;return m===-Infinity?0:m;}

// 各 seed 的 ET 部件函数（按 seed 缓存）
const ws={};
function part(seed,ref){
  if(!ws[seed]) ws[seed]=buildWorld(seed);
  return ws[seed].fn(ref);
}
// 下切部件的值域都是 <=0（实测：河谷 [-0.293,0]、m/em1 [-1.1,0]）⇒ 直接当「挖多少格」
const CANDIDATES=[
  ['河谷1 r/1/1',      'etn:overworld/r/1/1',   [8,14,20]],
  ['河谷2 r/2/1',      'etn:overworld/r/2/1',   [8,14,20]],
  ['双河谷 m/em1',     'etn:overworld/m/em1',   [8,14,20]],
  ['河谷掩码 r/1/3m',  'etn:overworld/r/1/3m',  [8,14,20]],
];
console.log('下切类部件：h\' = nativeHeightOf + round(part × G)（part<=0 ⇒ 只挖不抬）');
console.log('判据三条成对：①最坏 seed 陡坎<=0.25%/max<=11 ②沼泽接缝不劣化 ③有可见形态\n');
// 现状基线
let bBad=0,bMax=0;const bSw=[];
for(const seed of SEEDS){
  let ge3=0,pairs=0,mx=0;
  for(let x=-250;x<=250;x++)for(let z=-250;z<=250;z++){
    const a=nativeHeightOf(x,z,seed);
    for(const [dx,dz] of [[1,0],[0,1]]){const d=Math.abs(a-nativeHeightOf(x+dx,z+dz,seed));pairs++;mx=Math.max(mx,d);if(d>=3)ge3++;}
    if(getBiome(x,z,seed)==='SWAMP'){
      for(const [dx,dz] of [[1,0],[0,1]]){
        const nb=getBiome(x+dx,z+dz,seed);
        if(nb!=='SWAMP'&&nb!=='DESERT') bSw.push(Math.abs(a-nativeHeightOf(x+dx,z+dz,seed)));
      }
    }
  }
  bBad=Math.max(bBad,ge3/pairs*100);bMax=Math.max(bMax,mx);
}
console.log(`现状基线: 最坏陡坎 ${bBad.toFixed(3)}% / max ${bMax} | 沼泽接缝 p50=${pct(bSw,.5)} p99=${pct(bSw,.99)} max=${mx(bSw)}\n`);
console.log('部件               G  | 最坏陡坎%  max | 沼泽p99 沼泽max | 挖深p50 挖深max | 判定');
for(const [name,ref,Gs] of CANDIDATES){
  for(const G of Gs){
    let wBad=0,wMax=0;const sw=[],dep=[];
    for(const seed of SEEDS){
      const p=part(seed,ref);
      // ET 原生坐标 → 世界坐标的水平缩放 k=1（部件特征尺度已经很细，见 parts.log）
      const f=(x,z)=>{
        const d=Math.round(p(x,0,z)*G);
        return Math.max(MIN_Y+2, nativeHeightOf(x,z,seed)+d);
      };
      let ge3=0,pairs=0,mx=0;
      for(let x=-250;x<=250;x++)for(let z=-250;z<=250;z++){
        const a=f(x,z);
        for(const [dx,dz] of [[1,0],[0,1]]){const d=Math.abs(a-f(x+dx,z+dz));pairs++;mx=Math.max(mx,d);if(d>=3)ge3++;}
        if(getBiome(x,z,seed)==='SWAMP'){
          for(const [dx,dz] of [[1,0],[0,1]]){
            const nb=getBiome(x+dx,z+dz,seed);
            if(nb!=='SWAMP'&&nb!=='DESERT') sw.push(Math.abs(a-f(x+dx,z+dz)));
          }
        }
        const dd=nativeHeightOf(x,z,seed)-a; if(dd>0) dep.push(dd);
      }
      wBad=Math.max(wBad,ge3/pairs*100);wMax=Math.max(wMax,mx);
    }
    const ok=wBad<=0.25&&wMax<=11;
    const swOk=pct(sw,.99)<=pct(bSw,.99)+1;
    const verdict = !ok?'❌陡':(!swOk?'❌沼泽劣化':(dep.length&&pct(dep,.5)>=2?'✅':'△形态弱'));
    console.log(`${name.padEnd(18)} ${String(G).padStart(2)} | ${wBad.toFixed(3).padStart(9)} ${String(wMax).padStart(4)} | ${String(pct(sw,.99)).padStart(7)} ${String(mx(sw)).padStart(7)} | ${String(dep.length?pct(dep,.5):0).padStart(7)} ${String(dep.length?mx(dep):0).padStart(7)} | ${verdict}`);
  }
}
}

// ===== gate =====
function stage_gate() {
// /tmp/et-probe/carve3.mjs — 下切类部件的完整档位 + 「避让沼泽」门的效果
// 用户要求：新地形尽量不与沼泽接壤；接壤处要缓坡。
// 对下切类而言「接壤」的形态是：河道切进沼泽 ⇒ 沼泽更低（沼泽本就是低地）⇒ 需实测是否反而加剧
const MIN_Y=-32;
const SEEDS=[12345,1,88,20240101,424242,7,999,31337,13344380,11726175];
function pct(a,p){if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}
function mx(a){let m=-Infinity;for(const v of a)if(v>m)m=v;return m===-Infinity?0:m;}
const ws={};
const part=(seed,ref)=>{if(!ws[seed])ws[seed]=buildWorld(seed);return ws[seed].fn(ref);};
// 沼泽避让门：到最近 SWAMP 格的距离 < GUARD 时把下切量线性衰减到 0
// 用粗网格预算距离场（每 seed 一次），避免逐格扫邻域
function swampGuard(seed, GUARD, R=280){
  const step=4, n=Math.ceil(2*R/step)+1;
  const isSw=new Uint8Array(n*n);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    isSw[i*n+j]=getBiome(-R+i*step,-R+j*step,seed)==='SWAMP'?1:0;
  }
  // 距离变换（两遍 chamfer）
  const D=new Float32Array(n*n).fill(1e9);
  for(let i=0;i<n*n;i++) if(isSw[i]) D[i]=0;
  const at=(i,j)=>(i<0||j<0||i>=n||j>=n)?1e9:D[i*n+j];
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){const k=i*n+j;D[k]=Math.min(D[k],at(i-1,j)+step,at(i,j-1)+step,at(i-1,j-1)+step*1.414,at(i-1,j+1)+step*1.414);}
  for(let i=n-1;i>=0;i--)for(let j=n-1;j>=0;j--){const k=i*n+j;D[k]=Math.min(D[k],at(i+1,j)+step,at(i,j+1)+step,at(i+1,j+1)+step*1.414,at(i+1,j-1)+step*1.414);}
  return (x,z)=>{
    const i=Math.round((x+R)/step), j=Math.round((z+R)/step);
    if(i<0||j<0||i>=n||j>=n) return 1;
    const d=D[i*n+j];
    return d>=GUARD?1:Math.max(0,d/GUARD);
  };
}
const REF='etn:overworld/r/1/1';   // 最便宜的河谷（0.263 µs）
console.log('河谷1 下切：G 深度 × 沼泽避让门 GUARD（格）');
console.log('基线: 最坏陡坎 0.242%/max11 | 沼泽接缝 p99=10 max=11\n');
console.log('  G  GUARD | 最坏陡坎%  max | 沼泽p99 沼泽max | 挖深p50 p99 max | 覆盖% | 判定');
for(const G of [14,24,34,50]){
  for(const GUARD of [0,12,24]){
    let wBad=0,wMax=0;const sw=[],dep=[];let carved=0,tot=0;
    for(const seed of SEEDS){
      const p=part(seed,REF);
      const gate=GUARD>0?swampGuard(seed,GUARD):null;
      const f=(x,z)=>{
        let d=p(x,0,z)*G;
        if(gate) d*=gate(x,z);
        return Math.max(MIN_Y+2, nativeHeightOf(x,z,seed)+Math.round(d));
      };
      let ge3=0,pairs=0,m=0;
      for(let x=-250;x<=250;x++)for(let z=-250;z<=250;z++){
        const a=f(x,z),nat=nativeHeightOf(x,z,seed);
        tot++; if(nat-a>0)carved++;
        for(const [dx,dz] of [[1,0],[0,1]]){const d=Math.abs(a-f(x+dx,z+dz));pairs++;m=Math.max(m,d);if(d>=3)ge3++;}
        if(getBiome(x,z,seed)==='SWAMP'){
          for(const [dx,dz] of [[1,0],[0,1]]){
            const nb=getBiome(x+dx,z+dz,seed);
            if(nb!=='SWAMP'&&nb!=='DESERT') sw.push(Math.abs(a-f(x+dx,z+dz)));
          }
        }
        if(nat-a>0) dep.push(nat-a);
      }
      wBad=Math.max(wBad,ge3/pairs*100);wMax=Math.max(wMax,m);
    }
    const ok=wBad<=0.25&&wMax<=11, swOk=pct(sw,.99)<=11;
    const v=!ok?'❌陡':(!swOk?'❌沼泽劣化':(pct(dep,.5)>=3?'✅':'△浅'));
    console.log(`${String(G).padStart(3)} ${String(GUARD).padStart(6)} | ${wBad.toFixed(3).padStart(9)} ${String(wMax).padStart(4)} | ${String(pct(sw,.99)).padStart(7)} ${String(mx(sw)).padStart(7)} | ${String(pct(dep,.5)).padStart(7)} ${String(pct(dep,.99)).padStart(3)} ${String(mx(dep)).padStart(3)} | ${(carved/tot*100).toFixed(1).padStart(5)} | ${v}`);
  }
}
}

// ===== water =====
function stage_water() {
// /tmp/et-probe/carve-water.mjs — §12.4 的第一件事：下切河谷造出多少新水格（唯一的遮罩风险）
const SEA_Y=-2, MIN_Y=-32;
const SEEDS=[12345,1,88,20240101,424242,7,999,31337,13344380,11726175];
function pct(a,p){if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}
const ws={};
const part=(s,r)=>{if(!ws[s])ws[s]=buildWorld(s);return ws[s].fn(r);};
function guard(seed,GUARD,R=280){
  const step=4,n=Math.ceil(2*R/step)+1;
  const D=new Float32Array(n*n).fill(1e9);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++) if(getBiome(-R+i*step,-R+j*step,seed)==='SWAMP') D[i*n+j]=0;
  const at=(i,j)=>(i<0||j<0||i>=n||j>=n)?1e9:D[i*n+j];
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){const k=i*n+j;D[k]=Math.min(D[k],at(i-1,j)+step,at(i,j-1)+step,at(i-1,j-1)+step*1.414,at(i-1,j+1)+step*1.414);}
  for(let i=n-1;i>=0;i--)for(let j=n-1;j>=0;j--){const k=i*n+j;D[k]=Math.min(D[k],at(i+1,j)+step,at(i,j+1)+step,at(i+1,j+1)+step*1.414,at(i+1,j-1)+step*1.414);}
  return (x,z)=>{const i=Math.round((x+R)/step),j=Math.round((z+R)/step);
    if(i<0||j<0||i>=n||j>=n)return 1; const d=D[i*n+j]; return d>=GUARD?1:Math.max(0,d/GUARD);};
}
console.log('推荐档 r/1/1 × G=34 / GUARD=24：新增水格与钳底统计（10 seed，±250 逐格）');
console.log('对照 §4.2：地带式最高 20.76% 新增水格 ⇒ 必须改遮罩\n');
console.log('seed        新增水格%  填掉水格%  钳底格%  河谷格%');
let totNew=0,totAll=0,totClamp=0;
for(const seed of SEEDS){
  const p=part(seed,'etn:overworld/r/1/1'), g=guard(seed,24);
  let nw=0,ow=0,cl=0,tot=0,carved=0;
  for(let x=-250;x<=250;x++)for(let z=-250;z<=250;z++){
    const nat=nativeHeightOf(x,z,seed);
    const raw=nat+Math.round(p(x,0,z)*34*g(x,z));
    const h=Math.max(MIN_Y+2,raw);
    tot++; if(raw<MIN_Y+2)cl++;
    if(nat-h>0)carved++;
    if(h<SEA_Y&&nat>=SEA_Y)nw++;
    if(h>=SEA_Y&&nat<SEA_Y)ow++;
  }
  totNew+=nw;totAll+=tot;totClamp+=cl;
  console.log(`${String(seed).padStart(9)} ${(nw/tot*100).toFixed(3).padStart(10)} ${(ow/tot*100).toFixed(3).padStart(10)} ${(cl/tot*100).toFixed(3).padStart(8)} ${(carved/tot*100).toFixed(1).padStart(8)}`);
}
console.log(`\n合计: 新增水格 ${(totNew/totAll*100).toFixed(3)}% / 钳底 ${(totClamp/totAll*100).toFixed(3)}%`);
console.log('⇒ 与地带式的 20.76% 对比，判断是否仍需改水面遮罩');
}

// ===== naive =====
function stage_naive() {
// /tmp/et-probe/carve-fix.mjs — 修正窗口口径：河谷是稀疏曲线特征，±250 窗口对多数 seed 采不到
// ±4000 实测各 seed 都有 ~15% 的 |ridge|<0.03 ⇒ 特征存在，只是稀疏
// 正确口径：在「河谷真的经过的地方」量陡坎与挖深（条件统计），并单独报覆盖率
const SEA_Y=-2, MIN_Y=-32;
const SEEDS=[12345,1,88,20240101,424242,7,999,31337,13344380,11726175];
function pct(a,p){if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}
function mx(a){let m=-Infinity;for(const v of a)if(v>m)m=v;return m===-Infinity?0:m;}
const ws={};
const part=(s,r)=>{if(!ws[s])ws[s]=buildWorld(s);return ws[s].fn(r);};
function guard(seed,GUARD,R){
  const step=4,n=Math.ceil(2*R/step)+1;
  const D=new Float32Array(n*n).fill(1e9);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++) if(getBiome(-R+i*step,-R+j*step,seed)==='SWAMP') D[i*n+j]=0;
  const at=(i,j)=>(i<0||j<0||i>=n||j>=n)?1e9:D[i*n+j];
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){const k=i*n+j;D[k]=Math.min(D[k],at(i-1,j)+step,at(i,j-1)+step,at(i-1,j-1)+step*1.414,at(i-1,j+1)+step*1.414);}
  for(let i=n-1;i>=0;i--)for(let j=n-1;j>=0;j--){const k=i*n+j;D[k]=Math.min(D[k],at(i+1,j)+step,at(i,j+1)+step,at(i+1,j+1)+step*1.414,at(i+1,j-1)+step*1.414);}
  return (x,z)=>{const i=Math.round((x+R)/step),j=Math.round((z+R)/step);
    if(i<0||j<0||i>=n||j>=n)return 1; const d=D[i*n+j]; return d>=GUARD?1:Math.max(0,d/GUARD);};
}
// 关键修正：为每个 seed 找一个「河谷真的经过」的窗口中心（在 ±4000 里扫）
function findValleyCenter(seed){
  const p=part(seed,'etn:overworld/r/1/1');
  let best=null,bestN=-1;
  for(let cx=-3600;cx<=3600;cx+=400)for(let cz=-3600;cz<=3600;cz+=400){
    let n=0;
    for(let dx=-200;dx<=200;dx+=10)for(let dz=-200;dz<=200;dz+=10) if(p(cx+dx,0,cz+dz)<-0.05) n++;
    if(n>bestN){bestN=n;best=[cx,cz];}
  }
  return best;
}
console.log('修正口径：每 seed 取「河谷最密」的 ±200 窗口（原版 ±250 固定窗口对 7/10 seed 采不到河谷）');
console.log('基线（同窗口现状）: 陡坎与沼泽接缝逐窗算，不用全局值\n');
console.log('  G GUARD | 最坏陡坎% 最坏max | 沼泽p99/max | 挖深p50/p99/max | 窗内覆盖% | 新增水格%');
for(const [G,GUARD] of [[24,24],[34,24],[34,0],[50,24]]){
  let wBad=0,wMax=0;const sw=[],dep=[];let cov=0,tot=0,nw=0;
  for(const seed of SEEDS){
    const [CX,CZ]=findValleyCenter(seed);
    const p=part(seed,'etn:overworld/r/1/1'), g=guard(seed,GUARD,Math.max(Math.abs(CX),Math.abs(CZ))+260);
    const f=(x,z)=>Math.max(MIN_Y+2, nativeHeightOf(x,z,seed)+Math.round(p(x,0,z)*G*g(x,z)));
    // 同窗口的现状基线
    let bBad=0,bPairs=0,bMx=0;
    for(let x=CX-200;x<=CX+200;x++)for(let z=CZ-200;z<=CZ+200;z++){
      const a=nativeHeightOf(x,z,seed);
      for(const [dx,dz] of [[1,0],[0,1]]){const d=Math.abs(a-nativeHeightOf(x+dx,z+dz,seed));bPairs++;bMx=Math.max(bMx,d);if(d>=3)bBad++;}
    }
    let ge3=0,pairs=0,m=0;
    for(let x=CX-200;x<=CX+200;x++)for(let z=CZ-200;z<=CZ+200;z++){
      const a=f(x,z),nat=nativeHeightOf(x,z,seed);
      tot++; if(nat-a>0){cov++;dep.push(nat-a);}
      if(a<SEA_Y&&nat>=SEA_Y)nw++;
      for(const [dx,dz] of [[1,0],[0,1]]){const d=Math.abs(a-f(x+dx,z+dz));pairs++;m=Math.max(m,d);if(d>=3)ge3++;}
      if(getBiome(x,z,seed)==='SWAMP'){
        for(const [dx,dz] of [[1,0],[0,1]]){
          const nb=getBiome(x+dx,z+dz,seed);
          if(nb!=='SWAMP'&&nb!=='DESERT') sw.push(Math.abs(a-f(x+dx,z+dz)));
        }
      }
    }
    // 只报「相对同窗口基线的增量」——这才是本改动引入的
    wBad=Math.max(wBad,(ge3-bBad)/pairs*100);
    wMax=Math.max(wMax,m-bMx);
  }
  console.log(`${String(G).padStart(3)} ${String(GUARD).padStart(5)} | ${wBad.toFixed(3).padStart(9)} ${String(wMax).padStart(7)} | ${String(pct(sw,.99)).padStart(5)}/${String(mx(sw)).padStart(3)} | ${String(pct(dep,.5)).padStart(6)}/${String(pct(dep,.99)).padStart(3)}/${String(mx(dep)).padStart(3)} | ${(cov/tot*100).toFixed(1).padStart(9)} | ${(nw/tot*100).toFixed(3).padStart(9)}`);
}
console.log('\n注：陡坎列是「相对同窗口现状基线的增量」（0 = 零回归），max 列同理');
}

// ===== dry =====
function stage_dry() {
// /tmp/et-probe/carve-dry.mjs — 河谷底钳在 SEA_Y 以上：完全不造水 ⇒ 零遮罩改动
// 用户裁定（2026-11-16）：水体逻辑一律复用现有实现 ⇒ 不造新水体是最省的合规做法
const SEA_Y=-2;
const SEEDS=[12345,1,88,20240101,424242,7,999,31337,13344380,11726175];
function pct(a,p){if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(p*s.length))];}
function mx(a){let m=-Infinity;for(const v of a)if(v>m)m=v;return m===-Infinity?0:m;}
const ws={};
const part=(s,r)=>{if(!ws[s])ws[s]=buildWorld(s);return ws[s].fn(r);};
function guard(seed,GUARD,R){
  const step=4,n=Math.ceil(2*R/step)+1;
  const D=new Float32Array(n*n).fill(1e9);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++) if(getBiome(-R+i*step,-R+j*step,seed)==='SWAMP') D[i*n+j]=0;
  const at=(i,j)=>(i<0||j<0||i>=n||j>=n)?1e9:D[i*n+j];
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){const k=i*n+j;D[k]=Math.min(D[k],at(i-1,j)+step,at(i,j-1)+step,at(i-1,j-1)+step*1.414,at(i-1,j+1)+step*1.414);}
  for(let i=n-1;i>=0;i--)for(let j=n-1;j>=0;j--){const k=i*n+j;D[k]=Math.min(D[k],at(i+1,j)+step,at(i,j+1)+step,at(i+1,j+1)+step*1.414,at(i+1,j-1)+step*1.414);}
  return (x,z)=>{const i=Math.round((x+R)/step),j=Math.round((z+R)/step);
    if(i<0||j<0||i>=n||j>=n)return 1;const d=D[i*n+j];return d>=GUARD?1:Math.max(0,d/GUARD);};
}
function findCenter(seed){
  const p=part(seed,'etn:overworld/r/1/1');
  let best=null,bn=-1;
  for(let cx=-3600;cx<=3600;cx+=400)for(let cz=-3600;cz<=3600;cz+=400){
    let n=0;
    for(let dx=-200;dx<=200;dx+=10)for(let dz=-200;dz<=200;dz+=10) if(p(cx+dx,0,cz+dz)<-0.05)n++;
    if(n>bn){bn=n;best=[cx,cz];}
  }
  return best;
}
const CENTERS={}; for(const s of SEEDS) CENTERS[s]=findCenter(s);
console.log('干河谷方案：谷底钳在 SEA_Y（不造任何新水体）+ 沼泽避让门');
console.log('陡坎列 = 相对同窗口现状基线的增量（0 = 零回归）\n');
console.log('  G GUARD | 陡坎增量% max增量 | 沼泽p99/max | 挖深p50/p99/max | 覆盖% | 新增水格% | 钳底格%');
for(const [G,GUARD] of [[24,24],[34,24],[50,24],[70,24]]){
  let wBad=0,wMax=0;const sw=[],dep=[];let cov=0,tot=0,nw=0,cl=0;
  for(const seed of SEEDS){
    const [CX,CZ]=CENTERS[seed];
    const p=part(seed,'etn:overworld/r/1/1'), g=guard(seed,GUARD,Math.max(Math.abs(CX),Math.abs(CZ))+260);
    // 关键：下界取 max(SEA_Y, ...) —— 只在本来是陆地的格上挖，且 never 低于海平面
    const f=(x,z)=>{
      const nat=nativeHeightOf(x,z,seed);
      if(nat<SEA_Y) return nat;                 // 本来就是水 ⇒ 一格不动
      const want=nat+Math.round(p(x,0,z)*G*g(x,z));
      return Math.max(SEA_Y, want);             // 谷底钳在海平面
    };
    let bBad=0,bPairs=0,bMx=0;
    for(let x=CX-200;x<=CX+200;x++)for(let z=CZ-200;z<=CZ+200;z++){
      const a=nativeHeightOf(x,z,seed);
      for(const [dx,dz] of [[1,0],[0,1]]){const d=Math.abs(a-nativeHeightOf(x+dx,z+dz,seed));bPairs++;bMx=Math.max(bMx,d);if(d>=3)bBad++;}
    }
    let ge3=0,pairs=0,m=0;
    for(let x=CX-200;x<=CX+200;x++)for(let z=CZ-200;z<=CZ+200;z++){
      const a=f(x,z),nat=nativeHeightOf(x,z,seed);
      tot++;
      if(nat-a>0){cov++;dep.push(nat-a);}
      if(a<SEA_Y&&nat>=SEA_Y)nw++;
      if(nat>=SEA_Y&&nat+Math.round(p(x,0,z)*G*g(x,z))<SEA_Y)cl++;
      for(const [dx,dz] of [[1,0],[0,1]]){const d=Math.abs(a-f(x+dx,z+dz));pairs++;m=Math.max(m,d);if(d>=3)ge3++;}
      if(getBiome(x,z,seed)==='SWAMP'){
        for(const [dx,dz] of [[1,0],[0,1]]){
          const nb=getBiome(x+dx,z+dz,seed);
          if(nb!=='SWAMP'&&nb!=='DESERT') sw.push(Math.abs(a-f(x+dx,z+dz)));
        }
      }
    }
    wBad=Math.max(wBad,(ge3-bBad)/pairs*100); wMax=Math.max(wMax,m-bMx);
  }
  console.log(`${String(G).padStart(3)} ${String(GUARD).padStart(5)} | ${wBad.toFixed(3).padStart(9)} ${String(wMax).padStart(7)} | ${String(pct(sw,.99)).padStart(5)}/${String(mx(sw)).padStart(3)} | ${String(pct(dep,.5)).padStart(6)}/${String(pct(dep,.99)).padStart(3)}/${String(mx(dep)).padStart(3)} | ${(cov/tot*100).toFixed(1).padStart(5)} | ${(nw/tot*100).toFixed(3).padStart(9)} | ${(cl/tot*100).toFixed(1).padStart(7)}`);
}
}

const STAGES = { screen: stage_screen, gate: stage_gate, water: stage_water, naive: stage_naive, dry: stage_dry };
const arg = process.argv[2] || 'dry';
if (arg === 'all') { for (const [n, f] of Object.entries(STAGES)) { console.log(`\n########## ${n} ##########`); f(); } }
else if (STAGES[arg]) STAGES[arg]();
else { console.log('用法: node tools/epic-terrain-probe-carve.mjs [' + Object.keys(STAGES).join('|') + '|all]'); process.exit(1); }
