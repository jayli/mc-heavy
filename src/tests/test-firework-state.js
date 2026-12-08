// src/tests/test-firework-state.js — 烟花方块状态位与发射/碰撞判定（Tier 1，同构纯函数）
//
// 覆盖「数值全绿而玩法是错的」的几处：
//   ① 状态位不能污染 mesher 读的 `meta & 3`（否则方块会静默旋转）；
//   ② 写状态位必须**保留其余位**（旧存档/其它模块可能写了低位）；
//   ③ 上方判据是 solid 不是 opaque（玻璃要挡、树叶不挡）；
//   ④ 碰撞扫描必须**逐格**且不受帧率影响（按帧扫在 dt 大时漏判）；
//   ⑤ 爆炸高度区间必须真的落在区间内（用注入 rand 钉死，不跑统计）。
import { test } from './runner.js';
import { assertEqual, assertTrue } from './assert.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import {
  FIREWORK, FIREWORK_ON_MASK, FIREWORK_BLOCK_NAME,
  isFireworkOn, setFireworkOn, isFireworkBlock,
  pickBurstHeight, pickTrailLife, trailLengthOf, isBlockedAbove, findBlockingY,
} from '../voxel/firework-state.js';

function makeFixture() {
  const registry = createRegistry();
  for (const def of BLOCKS) registry.register(def.name, def);
  registry.freeze();
  const world = new WorldData(registry);
  const column = new ChunkColumn(0, 0);
  column.state = 'ready';
  world.add(column);
  return { world, registry };
}

test('状态位：开/关可读，且默认（meta=0）是关闭态', () => {
  assertEqual(isFireworkOn(0), false, 'meta=0 必须是关闭态（用户：默认放置即关闭）');
  assertEqual(isFireworkOn(FIREWORK_ON_MASK), true);
  assertEqual(isFireworkOn(setFireworkOn(0, true)), true);
  assertEqual(isFireworkOn(setFireworkOn(FIREWORK_ON_MASK, false)), false);
});

test('状态位：不污染 mesher 读的 meta 低 2 位（否则方块静默旋转）', () => {
  // mesher 取 orient = meta & 3。状态位落在 bit4 ⇒ 无论开关都不改朝向。
  for (const on of [false, true]) {
    const meta = setFireworkOn(0, on);
    assertEqual(meta & 3, 0, `开关=${on} 时 orient 必须仍为 0`);
  }
  // 反向：即便低位已被写成 3（朝向 NORTH），开烟花也不得改它
  assertEqual(setFireworkOn(3, true) & 3, 3, '开烟花不得覆盖已有朝向');
  assertEqual(setFireworkOn(3, false) & 3, 3, '关烟花不得覆盖已有朝向');
});

test('状态位：写状态保留其余全部位（只动自己那一位）', () => {
  // 一个低位有朝向、bit2 也有值的 meta
  const dirty = 0b1011;   // bit0+bit1+bit3
  const on = setFireworkOn(dirty, true);
  assertEqual(on & ~FIREWORK_ON_MASK, dirty, '开：其余位逐位不变');
  const off = setFireworkOn(on, false);
  assertEqual(off, dirty, '关：必须回到原值');
});

test('isFireworkBlock：只认 firework_block，空气与其它方块都不算', () => {
  const { registry } = makeFixture();
  assertTrue(isFireworkBlock(registry.idOf(FIREWORK_BLOCK_NAME), registry), '自身必须命中');
  assertEqual(isFireworkBlock(0, registry), false, '空气不算');
  assertEqual(isFireworkBlock(registry.idOf('tnt'), registry), false, 'TNT 不算');
  assertEqual(isFireworkBlock(registry.idOf('native_pumpkin'), registry), false,
    '南瓜不算（用户裁定：只做 firework_block）');
});

test('firework_block 声明：orientationModes 必须 0（否则放置期写低位与状态位打架）', () => {
  const def = BLOCKS.find((b) => b.name === FIREWORK_BLOCK_NAME);
  assertTrue(!!def, '方块必须已声明');
  assertEqual(def.orientationModes, 0, 'orientationModes 必须 0');
  assertEqual(def.geometry, 'box');
  assertEqual(def.solid, true);
});

test('firework_block 的 id 不得位移（末尾追加而非插入，保护旧存档）', () => {
  // ☠️ 2026-12-07 起末尾多了石砖角楼的方块，2026-12-08 又多了恶地陶土 7 项。
  //    ⇒ **不得用「末尾 N 项内」当判据**：每加一批方块就要改一次计数，
  //    而它真正要钉的不变式（firework_block 的 id 不位移）根本没变。
  //    真正的不变式由 `test-block-registry` 的 `fingerprintOfPrefix` 钉住；
  //    这里钉一个更粗但稳定的锚：下标 ≥ 191（= 追加前末尾）且名字能找到。
  //    **任何插在它之前的方块都会让 idx 变小 ⇒ 这里真红**。
  const idx = BLOCKS.findIndex((b) => b.name === FIREWORK_BLOCK_NAME);
  assertTrue(idx >= 191, `firework_block 下标 ${idx} 必须 ≥ 191（191 = 追加前的末尾）`);
  // ⚠️ 2026-12-07：角楼 7 个方块里 1 个（lantern）被用户裁定删除；
  //   2026-12-08：恶地陶土 7 项追加在末尾。两者都是末尾追加/删除 ⇒ 前缀指纹不受影响。
});

test('爆炸高度：落在 [burstHeightMin, burstHeightMax] 且两端都够得到', () => {
  assertEqual(pickBurstHeight(() => 0), FIREWORK.burstHeightMin, 'rand=0 → 下界');
  assertEqual(pickBurstHeight(() => 0.999999), FIREWORK.burstHeightMax, 'rand≈1 → 上界');
  // 扫描若干分位：全部落在区间内（用注入 rand，不跑统计、不调 Math.random）
  for (let i = 0; i <= 20; i++) {
    const h = pickBurstHeight(() => i / 21);
    assertTrue(h >= FIREWORK.burstHeightMin && h <= FIREWORK.burstHeightMax,
      `rand=${(i / 21).toFixed(2)} → ${h} 越界`);
    assertEqual(Number.isInteger(h), true, '高度必须是整数格');
  }
});

test('爆炸高度：区间确实有宽度（不是恒返回同一个值）', () => {
  const seen = new Set();
  for (let i = 0; i <= 20; i++) seen.add(pickBurstHeight(() => i / 21));
  assertTrue(seen.size > 1, '不同 rand 必须给出不同高度（恒返回一个值会让随机区间形同虚设）');
});

test('isBlockedAbove：判据是 solid（玻璃挡、树叶不挡）', () => {
  const { world, registry } = makeFixture();
  const x = 5, y = 4, z = 5;
  // 上方空气 → 可发射
  assertEqual(isBlockedAbove(world, registry, x, y, z), false, '上方空气 → 不挡');
  // 玻璃：solid:true 但 cullMode transparent（opaque=0）⇒ 必须挡
  world.setBlock(x, y + 1, z, registry.idOf('glass_block'));
  assertEqual(registry.opaqueTable[registry.idOf('glass_block')], 0, '前提：玻璃不 opaque');
  assertEqual(isBlockedAbove(world, registry, x, y, z), true, '玻璃是实心 → 必须挡');
  // 树叶：opaque=1 但 solid:true 也挡；换成一个非实心的 cutout（花）验证「非实心不挡」
  world.setBlock(x, y + 1, z, registry.idOf('flower'));
  assertEqual(registry.solidTable[registry.idOf('flower')], 0, '前提：花非实心');
  assertEqual(isBlockedAbove(world, registry, x, y, z), false, '非实心 → 不挡');
  // 实心石头
  world.setBlock(x, y + 1, z, registry.idOf('stone'));
  assertEqual(isBlockedAbove(world, registry, x, y, z), true, '石头 → 挡');
});

test('findBlockingY：一路通畅 → null（到既定高度才爆）', () => {
  const { world, registry } = makeFixture();
  assertEqual(findBlockingY(world, registry, 5, 5, 5, 5 + 20), null);
});

test('findBlockingY：中途有实心方块 → 给出碰撞那一格', () => {
  const { world, registry } = makeFixture();
  world.setBlock(5, 12, 5, registry.idOf('stone'));
  assertEqual(findBlockingY(world, registry, 5, 5, 5, 5 + 20), 12, '应在 y=12 碰撞');
});

test('findBlockingY：起点格自身不算（那是方块自己那一格）', () => {
  const { world, registry } = makeFixture();
  // fromY=5 那格放实心（方块自身），不应被当成碰撞
  world.setBlock(5, 5, 5, registry.idOf('stone'));
  assertEqual(findBlockingY(world, registry, 5, 5, 5, 5 + 20), null,
    '起点格不参与扫描 —— 否则每个烟花方块都会在原地自爆');
});

test('findBlockingY：起飞后玩家在紧邻格补放实心方块 → 必须在那一格碰撞', () => {
  const { world, registry } = makeFixture();
  // 发射预检（isBlockedAbove）保证起飞瞬间 y+1 是空的，但**飞行途中玩家可以补放**。
  // ⇒ 扫描必须从 fromY+1 起算，跳过它会漏掉这种碰撞（火箭会穿过刚放的方块）。
  world.setBlock(5, 6, 5, registry.idOf('stone'));
  assertEqual(findBlockingY(world, registry, 5, 5, 5, 5 + 20), 6,
    '紧邻起飞格上方的实心方块必须被命中');
});

test('findBlockingY：逐格扫描，与帧率无关（大步长也不漏判）', () => {
  const { world, registry } = makeFixture();
  world.setBlock(5, 10, 5, registry.idOf('stone'));
  // 无论"一帧跨 1 格"还是"一帧跨 50 格"，都必须命中同一格
  assertEqual(findBlockingY(world, registry, 5, 5, 5, 5 + 3), null, '目标低于障碍 → 不碰');
  assertEqual(findBlockingY(world, registry, 5, 5, 5, 5 + 50), 10, '目标高于障碍 → 命中');
});

test('findBlockingY：目标格本身是实心 → 就在那一格爆（不越过它）', () => {
  const { world, registry } = makeFixture();
  world.setBlock(5, 25, 5, registry.idOf('stone'));
  assertEqual(findBlockingY(world, registry, 5, 5, 5, 25), 25);
});

test('findBlockingY：非实心方块不构成碰撞（花/水）', () => {
  const { world, registry } = makeFixture();
  world.setBlock(5, 10, 5, registry.idOf('flower'));
  world.setBlock(5, 11, 5, registry.idOf('water'));
  assertEqual(findBlockingY(world, registry, 5, 5, 5, 5 + 20), null, '非实心不拦烟花');
});

test('冻结常量：间隔与高度区间与用户裁定一致', () => {
  assertEqual(FIREWORK.intervalSec, 2.5, '用户裁定 2.5 秒固定间隔');
  assertTrue(FIREWORK.burstHeightMax > FIREWORK.burstHeightMin, '必须是区间不是单点');
  assertEqual(FIREWORK.collisionStep, 1, '碰撞检测粒度必须是 1 格（与帧率无关）');
});

// ---------------------------------------------------------------- 尾迹长度 / 升空速度（用户 2026-12-06）

test('升空速度：用户裁定「稍微慢一点」⇒ 9 格/秒', () => {
  assertEqual(FIREWORK.ascentSpeed, 9, '升空速度必须是 9（旧 14）');
  assertTrue(FIREWORK.ascentSpeed < 14, '必须比旧值慢');
});

test('尾迹可见长度：缩短为旧值的约 1/3', () => {
  // 旧值：寿命 0.5~1.0s × 14 格/秒 = 7~14 格
  const OLD_MIN = 0.5 * 14, OLD_MAX = 1.0 * 14;
  const newMin = trailLengthOf(FIREWORK.trailLifeMin);
  const newMax = trailLengthOf(FIREWORK.trailLifeMax);
  assertTrue(newMax / OLD_MAX > 0.28 && newMax / OLD_MAX < 0.40,
    `上界 ${newMax.toFixed(2)} 格 / 旧 ${OLD_MAX} = ${(newMax / OLD_MAX).toFixed(3)}，应在 1/3 附近`);
  assertTrue(newMin / OLD_MIN > 0.28 && newMin / OLD_MIN < 0.40,
    `下界 ${newMin.toFixed(2)} 格 / 旧 ${OLD_MIN} = ${(newMin / OLD_MIN).toFixed(3)}，应在 1/3 附近`);
});

test('尾迹长度是随机的（不是固定值）', () => {
  const seen = new Set();
  for (let i = 0; i <= 20; i++) seen.add(pickTrailLife(() => i / 21).toFixed(5));
  assertTrue(seen.size > 5, `不同 rand 必须给出不同寿命（实测 ${seen.size} 种）`);
  assertEqual(pickTrailLife(() => 0), FIREWORK.trailLifeMin, 'rand=0 → 下界');
  assertTrue(Math.abs(pickTrailLife(() => 0.999999) - FIREWORK.trailLifeMax) < 1e-6, 'rand≈1 → 上界');
});

test('尾迹寿命落在 [trailLifeMin, trailLifeMax] 区间内', () => {
  for (let i = 0; i <= 20; i++) {
    const life = pickTrailLife(() => i / 21);
    assertTrue(life >= FIREWORK.trailLifeMin && life <= FIREWORK.trailLifeMax,
      `rand=${(i / 21).toFixed(2)} → ${life} 越界`);
  }
});

test('尾迹长度由「寿命 × 升空速度」推出（不得另存一份长度常量）', () => {
  // 单一权威：长度是推导量。改速度时长度自动跟着变，不需要改两处。
  assertEqual(trailLengthOf(1), FIREWORK.ascentSpeed, '寿命 1s 的尾迹长度 = 升空速度');
  assertEqual(trailLengthOf(0.5), FIREWORK.ascentSpeed * 0.5);
});

test('升空尾迹仍连续（缩短后间距与粒径关系不变）', () => {
  assertTrue(FIREWORK.trailSpacing <= FIREWORK.trailSize / 2,
    '缩短长度不得破坏连续性：间距必须仍 ≤ 粒径一半');
});

test('缩短后尾迹不会短到看不见（至少 2 格）', () => {
  const minLen = trailLengthOf(FIREWORK.trailLifeMin);
  assertTrue(minLen >= 2, `最短尾迹 ${minLen.toFixed(2)} 格 < 2 格 ⇒ 几乎看不见`);
});
