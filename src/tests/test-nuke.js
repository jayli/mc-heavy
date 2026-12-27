// src/tests/test-nuke.js — 核弹常量与纯函数（Tier 1，Node 可跑）
//
// 判据选型（每条都针对「数值全绿而玩法是错的」）：
//   ① 椭球上下不对称 —— 向上 0.8 / 向下 0.55，写成对称就退化成「圆柱坑」；
//   ② `blastFront` 必须 outQuad —— 前 20% 时间冲掉 36% 半径，这是「冲击力」的来源，
//      恒 1 或线性都会让「分帧」判据失去意义；
//   ③ `fuseTickSchedule` 严格递增且末项 < fuseMs —— 末项 ≥ fuseMs 会让最后一响与引爆同帧；
//   ④ `collectBlastCells` 的四类过滤（空气 / 不可破坏 / 水 / nuke 进 chained）——
//      漏了水 = 海岸炸穿后与海面平面错位；漏了 nuke = 连锁核弹被自己的破坏事务删掉；
//   ⑤ 未 ready 的 column 必须跳过 —— 否则对未加载列读 typed array 得到的是「还没生成」的空世界；
//   ⑥ y 钳到 `[WORLD_MIN_Y, WORLD_MAX_Y)` —— 越界索引在 typed array 上是静默读到 undefined。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertDeepEqual } from './assert.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { WorldData } from '../voxel/world-data.js';
import { WORLD_MIN_Y, WORLD_MAX_Y, COLUMN_SIZE } from '../voxel/constants.js';
import { isDrivenTarget } from '../voxel/power-network.js';
import {
  NUKE, NUKE_AUDIO, NUKE_BLOCK_NAME,
  ellipsoidRadius, blastFront, fuseTickSchedule, damageAt, collectBlastCells,
} from '../voxel/nuke.js';
import { SOUND_IDS, SOUND_VOLUMES, soundFileName } from '../render/audio-config.js';

/** 夹具：registry + WorldData + 若干 ready 的 ChunkColumn。 */
function makeFixture({ columns = [[0, 0]], fill = null } = {}) {
  const registry = createRegistry();
  for (const def of BLOCKS) registry.register(def.name, def);
  registry.freeze();
  const world = new WorldData(registry);
  const cols = [];
  for (const [cx, cz] of columns) {
    const col = new ChunkColumn(cx, cz);
    col.state = 'ready';
    if (fill !== null) {
      col.blocks.fill(registry.idOf(fill));
    }
    world.add(col);
    cols.push(col);
  }
  return { registry, world, cols };
}

// ---------------------------------------------------------------- 常量

test('NUKE 常量冻结且派生自指定值', () => {
  assertTrue(Object.isFrozen(NUKE), 'NUKE 必须冻结');
  assertEqual(NUKE.radius, 24, '水平破坏半径');
  assertEqual(NUKE.upRatio, 0.8, '向上比例');
  assertEqual(NUKE.downRatio, 0.55, '向下比例');
  assertEqual(NUKE.fuseMs, 5000, '引信时长');
  assertEqual(NUKE.blastDurationMs, 1600, '破坏前沿扩张总时长');
  assertEqual(NUKE.damageMax, 150, '中心伤害');
  assertEqual(NUKE.damageInner, 6, '满伤害半径');
  assertEqual(NUKE.damageRadius, 24, '伤害外半径');
  assertEqual(NUKE.shakeRadius, 64, '震屏影响半径');
  assertEqual(NUKE_BLOCK_NAME, 'nuke');
  assertTrue(Object.isFrozen(NUKE_AUDIO), 'NUKE_AUDIO 必须冻结');
  assertEqual(NUKE_AUDIO.explosion, 'nuke-exp', '引爆音 = 用户指定的 nuke-exp.mp3');
  assertEqual(NUKE_AUDIO.tick, 'single-touch');
});

// ---------------------------------------------------------------- ellipsoidRadius

test('ellipsoidRadius: 上下不对称 + 中心为 0 + 边界 1', () => {
  assertEqual(ellipsoidRadius(0, 0, 0), 0, '中心必须恰为 0（不是 NaN）');
  assertEqual(ellipsoidRadius(24, 0, 0), 1, '水平边界');
  assertEqual(ellipsoidRadius(0, 24 * 0.8, 0), 1, '向上边界 = R × upRatio');
  assertEqual(ellipsoidRadius(0, -24 * 0.55, 0), 1, '向下边界 = R × downRatio');
  assertTrue(ellipsoidRadius(0, 24 * 0.8 + 0.01, 0) > 1, '向上越界');
  assertTrue(ellipsoidRadius(0, -24 * 0.55 - 0.01, 0) > 1, '向下越界');
  // 上下不对称：同距离的 dy，向上比向下「更近」（归一化半径更小）
  assertTrue(ellipsoidRadius(0, 10, 0) < ellipsoidRadius(0, -10, 0),
    '向上 10 格比向下 10 格更靠内（碗形坑）');
});

// ---------------------------------------------------------------- blastFront

test('blastFront: 0→0、1→1、单调、outQuad（0.2→0.36、0.5→0.75）', () => {
  assertEqual(blastFront(0), 0);
  assertEqual(blastFront(1), 1);
  assertEqual(blastFront(-1), 0, '负进度钳到 0');
  assertEqual(blastFront(2), 1, '超 1 钳到 1');
  assertTrue(Math.abs(blastFront(0.2) - 0.36) < 1e-12, `0.2 → 0.36，实得 ${blastFront(0.2)}`);
  assertTrue(Math.abs(blastFront(0.5) - 0.75) < 1e-12, `0.5 → 0.75，实得 ${blastFront(0.5)}`);
  // 单调非减
  let prev = -1;
  for (let i = 0; i <= 100; i++) {
    const v = blastFront(i / 100);
    assertTrue(v >= prev, `t=${i / 100} 处单调性破坏（${prev} → ${v}）`);
    prev = v;
  }
});

// ---------------------------------------------------------------- fuseTickSchedule

test('fuseTickSchedule: 严格递增、全部 < fuseMs、14 项、末段间隔最小 80', () => {
  const s = fuseTickSchedule(5000);
  assertEqual(s.length, 14, '5000ms 应得 14 项');
  // 浮点逐位比对（JS 运算结果，不允许近似放宽）
  assertDeepEqual(s, [
    0, 1000, 2000, 3000, 3500, 3875, 4156.25, 4367.1875,
    4525.390625, 4644.04296875, 4733.0322265625, 4813.0322265625,
    4893.0322265625, 4973.0322265625,
  ]);
  for (let i = 1; i < s.length; i++) {
    assertTrue(s[i] > s[i - 1], `第 ${i} 项必须严格大于前一项`);
    assertTrue(s[i] - s[i - 1] >= 80 - 1e-9, `第 ${i} 项间隔不得小于 80ms`);
  }
  for (const t of s) assertTrue(t < 5000, `全部时刻必须 < fuseMs（实得 ${t}）`);
  assertEqual(s[0], 0, '首项从 0 起');
});

// ---------------------------------------------------------------- damageAt

test('damageAt: 三段（0→150、6→150、15→75、24→0、100→0）', () => {
  assertEqual(damageAt(0), 150);
  assertEqual(damageAt(6), 150, '内半径边界仍是满伤害');
  assertEqual(damageAt(15), 75, '线性中点');
  assertEqual(damageAt(24), 0, '外半径边界为 0');
  assertEqual(damageAt(100), 0, '半径外为 0');
  // 线性段单调递减
  let prev = Infinity;
  for (let d = 6; d <= 24; d += 0.5) {
    const v = damageAt(d);
    assertTrue(v <= prev, `d=${d} 处单调性破坏`);
    prev = v;
  }
});

// ---------------------------------------------------------------- collectBlastCells

test('collectBlastCells: 过滤空气/基岩/水/nuke，nuke 进 chained', () => {
  const f = makeFixture({ columns: [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]], fill: 'air' });
  const { registry, world } = f;
  const stone = registry.idOf('stone');
  const bedrock = registry.idOf('bedrock');
  const water = registry.idOf('water');
  const swampWater = registry.idOf('swamp_water');
  const nuke = registry.idOf(NUKE_BLOCK_NAME);
  const center = [8, 20, 8];
  // 半径内各放一类（都在同一列内，避开跨列）
  world.setBlock(8, 20, 8, stone);
  world.setBlock(9, 20, 8, bedrock);
  world.setBlock(8, 21, 8, water);
  world.setBlock(8, 19, 8, swampWater);
  world.setBlock(7, 20, 8, nuke);
  // 半径外放一个 stone（应不在 cells）
  world.setBlock(8 + 30, 20, 8, stone);

  const { cells, chained } = collectBlastCells({ world, registry, center });
  const has = (x, y, z) => cells.some((c) => c.x === x && c.y === y && c.z === z);

  assertTrue(has(8, 20, 8), 'stone 必须在 cells');
  assertTrue(!has(9, 20, 8), 'bedrock（不可破坏）不得进 cells');
  assertTrue(!has(8, 21, 8), 'water 不得进 cells（避免海岸炸穿后与海面平面错位）');
  assertTrue(!has(8, 19, 8), 'swamp_water 不得进 cells');
  assertTrue(!has(8 + 30, 20, 8), '半径外的 stone 不得进 cells');
  // 空气格一个都不许进
  assertEqual(cells.length, 1, `只应有那 1 个 stone（实得 ${cells.length}）`);

  assertEqual(chained.length, 1, '半径内的 nuke 进 chained');
  assertDeepEqual([chained[0].x, chained[0].y, chained[0].z], [7, 20, 8]);
  assertTrue(!has(7, 20, 8), 'nuke 不得进删除列表');

  // 全部 r ≤ 1（`r` 非递减的判据在下面的跨列用例里 —— 那里有 39005 个元素，
  // 本用例只有 1 个，断言恒真、零判别力）
  for (const c of cells) assertTrue(c.r <= 1, `r=${c.r} 越界（>1）`);
});

test('collectBlastCells: lava 不跳过（solid 自发光方块，有意炸掉）', () => {
  const f = makeFixture({ columns: [[0, 0]], fill: 'air' });
  const { registry, world } = f;
  world.setBlock(8, 20, 8, registry.idOf('lava'));
  const { cells } = collectBlastCells({ world, registry, center: [8, 20, 8] });
  assertEqual(cells.length, 1, 'lava 必须进 cells（它只出现在结构里，不会与水体平面错位）');
});

test('collectBlastCells: 未 ready 的 column 跳过', () => {
  const f = makeFixture({ columns: [[0, 0]], fill: 'air' });
  const { registry, world } = f;
  const stone = registry.idOf('stone');
  // 邻列加进 world 但仍是 generating
  const neighbor = new ChunkColumn(1, 0);
  neighbor.state = 'generating';
  world.add(neighbor);
  world.setBlock(8, 20, 8, stone);          // ready 列内
  world.setBlock(16 + 2, 20, 8, stone);    // generating 列内（x=18 → cx=1）
  const { cells } = collectBlastCells({ world, registry, center: [8, 20, 8] });
  assertEqual(cells.length, 1, '未 ready 列的方块不得进 cells');
  assertEqual(cells[0].x, 8);
});

test('collectBlastCells: 不越界（y 钳到 [WORLD_MIN_Y, WORLD_MAX_Y)）', () => {
  const f = makeFixture({ columns: [[0, 0]], fill: 'stone' });
  const { registry, world } = f;
  const center = [8, -25, 8];   // 向下 13.2 格 ⇒ 触底到 WORLD_MIN_Y
  const { cells } = collectBlastCells({ world, registry, center });
  assertTrue(cells.length > 0, '触底仍应有可破坏格');
  for (const c of cells) {
    assertTrue(c.y >= WORLD_MIN_Y, `y=${c.y} 低于 WORLD_MIN_Y`);
    assertTrue(c.y < WORLD_MAX_Y, `y=${c.y} 不小于 WORLD_MAX_Y`);
  }
  // 向上也钳住：中心贴近顶
  const top = collectBlastCells({ world, registry, center: [8, WORLD_MAX_Y - 3, 8] });
  for (const c of top.cells) {
    assertTrue(c.y >= WORLD_MIN_Y && c.y < WORLD_MAX_Y, `顶侧越界 y=${c.y}`);
  }
});

test('collectBlastCells: 跨列边界（center 在列角）不漏格', () => {
  // ⚠️ **列覆盖必须包含整个椭球**：中心 [16,20,16] + R=24 ⇒ x/z ∈ [-8, 40] ⇒ cx,cz ∈ [-1, 2] 共 16 列。
  // 少给列会量到偏小的数（实测 6 列只有 30041）。
  const columns = [];
  for (let cx = -1; cx <= 2; cx++) for (let cz = -1; cz <= 2; cz++) columns.push([cx, cz]);
  const f = makeFixture({ columns, fill: 'stone' });
  const { registry, world } = f;
  // 中心在 (16, y, 16) —— 四个列的交角
  const { cells } = collectBlastCells({ world, registry, center: [16, 20, 16] });
  // 解析椭球体积 ≈ 4/3·π·R·R·Ry_up+down... 这里只钉「四列都有贡献」与「半径内格数下界」
  const perColumn = new Map();
  for (const c of cells) {
    const key = `${Math.floor(c.x / COLUMN_SIZE)},${Math.floor(c.z / COLUMN_SIZE)}`;
    perColumn.set(key, (perColumn.get(key) ?? 0) + 1);
  }
  assertTrue(perColumn.size >= 4, `跨列应至少覆盖 4 列（实得 ${perColumn.size}）`);
  assertEqual(cells.length, 39005, `满石头 R=24 应恰为 39005 格（与设计稿实测同口径；实得 ${cells.length}）`);
  // ☠️ **`r` 必须严格非递减**（分帧破坏的游标语义 = 「cells[cursor] 中 r <= front 的连续段」）。
  // 纯桶排序只有桶粒度有序（桶内按收集序 = 列循环序）⇒ 这条会真红；必须是「桶 + 桶内 sort」。
  // ⚠️ **不能放在只有 1 个元素的用例里** —— 那里它恒真（实测：原本写在过滤用例里，注入
  //   「桶内不 sort」时该用例照样全绿）。
  for (let i = 1; i < cells.length; i++) {
    assertTrue(cells[i].r >= cells[i - 1].r,
      `cells[${i}].r=${cells[i].r} < cells[${i - 1}].r=${cells[i - 1].r}（破坏前沿在时间上不单调）`);
  }
  for (const c of cells) assertTrue(c.r <= 1, `r=${c.r} 越界（>1）`);
});

// ---------------------------------------------------------------- 电网

test('power-network: 核弹接入电网为 arm 末端（isDrivenTarget → "arm"）', () => {
  const f = makeFixture();
  assertEqual(isDrivenTarget(f.registry.idOf(NUKE_BLOCK_NAME), f.registry), 'arm', '核弹接电网（通电上升沿点燃）');
});

// ---------------------------------------------------------------- 引爆音素材契约

/**
 * 2026-12-23 用户裁定：「核弹爆炸的时候的音效，改用 nuke-exp.mp3」。
 *
 * ☠️ 三个失效形态全是**静默**的（页面照常能玩、只有一句 console.warn）：
 *   ① 漏进 `SOUND_IDS` ⇒ `preload()` 不加载 ⇒ `play()` 只涨计数、一点声不出；
 *   ② 这个 id 带**连字符**（`nuke-exp`）—— 写成下划线就是 404 被 catch 吞掉；
 *   ③ 引信音 / 引爆音两个 id 写错或互换 ⇒ 响是响了，响的不是那个音。
 *
 * ⚠️ 本用例必须落在 **Node 可跑**的档位：`check:data` 只遍历 `SOUND_IDS` 里已有的 id，
 *   漏进清单它拓不到（`test-arm-dig.js` 的同类注释已记过这个盲区）。
 */
test('爆炸音契约：nuke-exp 在预载清单里、文件名正确、只有一个 id 且不叠 rain_thunder', () => {
  assertEqual(NUKE_AUDIO.explosion, 'nuke-exp', '引爆音 = 用户指定的 nuke-exp.mp3');
  assertTrue(SOUND_IDS.includes(NUKE_AUDIO.explosion),
    'nuke-exp 必须在预载清单里（否则静默无声）');
  assertEqual(soundFileName(NUKE_AUDIO.explosion), 'nuke-exp.mp3',
    '必须是 .mp3（连字符拼错 / 进 overrides = 404 静默）');
  // ☠️ 不得再叠旧版那层远雷：新素材自带 8.1s 低频长尾（实测 −9.6 LUFS），
  //   多一份 6.4s 的 rain_thunder 就是「核爆尾音里混一声雷」。
  assertEqual(NUKE_AUDIO.rumble, undefined, '引爆不再叠 rain_thunder（2026-12-23 新素材自带长尾）');
  assertTrue(NUKE_AUDIO.explosionVolume > 0, '引爆音量必须为正');
  // 引信音不变（同一份素材契约里一并钉，防顺手改到另一条路径）
  assertEqual(NUKE_AUDIO.tick, 'single-touch');
  assertTrue(SOUND_IDS.includes(NUKE_AUDIO.tick), 'single-touch 仍必须在预载清单里');
  // 音量常量不双写：`SOUND_VOLUMES` 里没有引爆音（权威在 `NUKE_AUDIO`）
  assertEqual(SOUND_VOLUMES[NUKE_AUDIO.explosion], undefined,
    '引爆音音量权威在 NUKE_AUDIO，不得再写一份到 SOUND_VOLUMES（红线 1）');
});
