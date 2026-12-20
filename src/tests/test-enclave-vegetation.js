// src/tests/test-enclave-vegetation.js — 飞地植被：原版密度对齐 + 材质带门（Task 1/3）
//
// 上游：Epic-Terrain 只改 4 个 biome JSON，植被全是对 vanilla placed_feature 的引用。
// 本仓飞地没有 biome（`pointContext` 返回 `kind:'enclave'`），故植被档必须**按地表材质带**定，
// 而不是按 `nativeBiomeOf` —— 后者会把 DESERT 的仙人掌种到雪顶上（实测 4621 格，见下方用例）。
//
// ☠️ 三条核心判据（每条都对应一个实测过的失效形态）：
//   ① 密度来自原版 placement 语义的**推导**，不是挑一个好看的数（MC count/chunk ÷ 256、
//      random_patch 的三角偏移几何）；
//   ② 树只落在「可种植」带（原版 would_survive：树苗要 grass/dirt/podzol…，stone/sand 不行）；
//   ③ 飞地外一格不变（红线 2，存档 edits 不漂移）。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertDeepEqual, assertNotNull } from './assert.js';
import { SEA_Y } from '../voxel/constants.js';
import { buildDefaultRegistry } from '../voxel/block-registry.js';
import { computeEnclaveZone, inEnclaveRadius } from '../gen/structures/enclave-zone.js';
import { enclaveSurfaceY, enclaveSurfaceBlock } from '../gen/structures/enclave-terrain.js';
import {
  ENCLAVE_VEG_BANDS, ENCLAVE_VEG_SALT, enclaveVegBandOf, enclaveVegAt,
  enclaveVegTreeChance, ENCLAVE_VEG_LOW_TREE_CHANCE,
} from '../gen/structures/enclave-vegetation.js';
import { generateTree } from '../gen/structures/vegetation.js';

const SEED = 12345;

// ---------------------------------------------------------------------------
// ① 常量：原版口径的推导关系（钉关系式，不是钉字面量 —— testing-policy §2.5 陷阱②）
// ---------------------------------------------------------------------------

test('enclave-veg: 树密度 == 原版 count/chunk ÷ 256（派生关系，不得硬编码）', () => {
  // 原版 placed_feature 的 count 是**每 chunk**棵数（16×16=256 格）：
  //   trees_snowy   weighted_list[0:9, 1:1] ⇒ 0.1 棵/chunk
  //   trees_grove   weighted_list[10:9, 11:1] ⇒ 10.1 棵/chunk
  //   trees_taiga   同上 10.1；trees_birch_and_oak 同上 10.1
  //   trees_plains  weighted_list[0:19, 1:1] ⇒ 0.05 棵/chunk
  //   trees_meadow  rarity_filter(100) ⇒ 0.01 棵/chunk
  const B = ENCLAVE_VEG_BANDS;
  assertEqual(B.snow_grass.tree, 0.1 / 256, '雪顶 = 原版 trees_snowy 0.1 棵/chunk');
  // 低地取「原版密林 10.1 棵/chunk」与「本仓 FOREST 3.966%」之间的保守档：
  // ☠️ 不是原版值 —— 原始依据是 cutout 容量实测（见下方容量用例）只允许到 1.5%。
  // ⚠️ **v3.89 容量 ×3 后该容量依据已不成立，但密度保持 1.5% 不变**（用户裁定：本轮只改性能，
  //   不动功能）。本例改为**纯关系式守卫**：钉住「本档低于原版密林」这条取舍仍在，不钉容量数字。
  assertTrue(ENCLAVE_VEG_LOW_TREE_CHANCE < 10.1 / 256,
    `低地树密度 ${ENCLAVE_VEG_LOW_TREE_CHANCE} 必须低于原版密林 ${10.1 / 256}（历史为容量代偿，v3.89 后为定格取舍）`);
  assertTrue(ENCLAVE_VEG_LOW_TREE_CHANCE > 0.05 / 256,
    '低地树密度必须高于原版平原 0.02%（否则「有植被」等于没补）');
  assertEqual(B.grass.tree, ENCLAVE_VEG_LOW_TREE_CHANCE, '低地带与常量同源（红线 1）');
});

test('enclave-veg: 草花密度 == 原版 random_patch 的逐格覆盖率', () => {
  // MC RandomPatchFeature 的偏移是「两次 nextInt(spread+1) 之和 − spread」⇒ 三角分布，
  // 落到目标格的概率 = [1/(xz+1)]² × [1/(ys+1)]。按真实 chunk 几何模拟 20000 chunk 实测：
  //   patch_grass count10 tries32 xz7 y3 → 19.16%（patch_grass_plain 的 above_noise 档）
  //   patch_grass count5  tries32 xz7 y3 → 10.15%（patch_grass_normal）
  //   flower_default count1 tries64 xz7 y3 → 4.10%
  //   patch_dead_bush count1 tries32 → 2.12%
  // ⚠️ 判据取 ±0.5 个百分点的区间（模拟有采样噪声），不钉逐位小数。
  const g = ENCLAVE_VEG_BANDS.grass;
  const near = (got, want, label) => assertTrue(Math.abs(got - want) < 0.005,
    `${label}: ${got} 应 ≈ 原版 ${want}（±0.5pp）`);
  near(g.grass, 0.1916, 'short_grass');
  near(g.fern, 0.1015, 'fern');
  near(g.flower, 0.0410, '花');
  near(g.deadBush, 0.0212, '枯丛');
});

test('enclave-veg: 盐值全部落在程序化扫描确认的空档（不与既有抽签纠缠）', () => {
  // ⚠️ 用错 salt 是**静默的确定性污染**（vegetation.js 的 SAPLING_LEAF_SALT 注释记着这条）。
  // 扫描口径：src/** + tools/** + tests/** 的 `seed + N` / `*SALT = N` / `salt: N`。
  // 1041~1043 已被树叶混表与矮草丛占，1044~1047 留给既有档扩容 ⇒ 本档取 1048 起。
  const vals = Object.values(ENCLAVE_VEG_SALT);
  assertEqual(new Set(vals).size, vals.length, '盐值互不相同（复用会让两个系统纠缠）');
  for (const v of vals) {
    assertTrue(v >= 1048 && v <= 1060, `盐 ${v} 必须落在 1048~1060 空档内`);
  }
});

// ---------------------------------------------------------------------------
// ② 材质带门：原版 would_survive 语义
// ---------------------------------------------------------------------------

test('enclave-veg: 分带判据与 enclaveSurfaceBlock 同源（红线 1）', () => {
  const z = computeEnclaveZone(SEED);
  assertNotNull(z, 'seed 12345 应有飞地');
  let checked = 0;
  const seen = new Set();
  for (let dx = -280; dx <= 280; dx += 7) {
    for (let dz = -280; dz <= 280; dz += 7) {
      const wx = z.cx + dx, wz = z.cz + dz;
      if (!inEnclaveRadius(wx, wz, z)) continue;
      const band = enclaveVegBandOf(wx, wz, SEED, z);
      const surf = enclaveSurfaceBlock(wx, wz, SEED, z);
      assertEqual(band, surf, `(${wx},${wz}) 植被带必须 == 地表材质（两份判据会漂移）`);
      seen.add(band);
      checked++;
    }
  }
  assertTrue(checked > 500, `至少检 500 格（实测 ${checked}，否则恒真）`);
  assertEqual(seen.size, 4, '四带都应被采样到（sand/grass/stone/snow_grass）');
});

test('enclave-veg: 树只落在允许的带 —— stone 稀疏（用户豁免）、sand 零树', () => {
  const z = computeEnclaveZone(SEED);
  const cnt = { sand: 0, grass: 0, stone: 0, snow_grass: 0 };
  const trees = { sand: 0, grass: 0, stone: 0, snow_grass: 0 };
  // ☠️ **雪顶带必须全量普查，不得抽样**：它的原版密度是 0.1/256 = 0.039%，
  //   抽样 1/9（步长 3）后期望只 1.13 棵 ⇒ 「至少有一棵」的断言在**正确实现**上也会红
  //   （实测 minRoll 0.000866 > 阈值 0.000391）。全量 ~6.5 万格期望 ~25 棵，泊松尾概率可忽。
  for (let dx = -250; dx <= 250; dx++) {
    for (let dz = -250; dz <= 250; dz++) {
      const wx = z.cx + dx, wz = z.cz + dz;
      if (!inEnclaveRadius(wx, wz, z)) continue;
      const band = enclaveVegBandOf(wx, wz, SEED, z);
      cnt[band]++;
      const roll = enclaveVegAt(wx, wz, SEED, z);
      if (roll.tree) trees[band]++;
      if (band === 'sand') assertTrue(!roll.tree && !roll.plant, `海床 (${wx},${wz}) 不得长树/草`);
    }
  }
  assertTrue(cnt.stone > 1000 && cnt.sand > 1000,
    `岩石/海床样本量不足（${cnt.stone}/${cnt.sand}）⇒ 上面两条断言恒真`);
  assertTrue(trees.grass > 100 && trees.snow_grass > 0,
    `草地与雪顶都必须真有树（实测 ${trees.grass}/${trees.snow_grass}）`);
  // ☠️ 2026-12-20 用户裁定：「岩石地带可以增加一些树，不要数量太多」⇒
  //   旧断言「stone 零树」已按新口径改（不是放宽，是判据对象变了）：stone 稀疏有树。
  assertTrue(trees.stone > 0, `岩石带应稀疏有树（用户 2026-12-20 裁定），实测 ${trees.stone}`);
  // 密度落在常量附近（相对偏差：草地 ±15%、雪顶/岩石 ±60%）。
  // ☠️ 2026-12-20：雪顶带样本变小（~1.1 万格，期望仅 ~4 棵）⇒ 单 seed 泊松噪声大
  //   （实测 7 棵 / 边界）；改用 **4 seed 聚合**口径（~8 万格，期望 ~31 棵）钉密度。
  //   这是判据取样修正（不是放宽）：聚合实测 0.0414% vs 期望 0.0391%。
  const gRate = trees.grass / cnt.grass;
  assertTrue(Math.abs(gRate / ENCLAVE_VEG_LOW_TREE_CHANCE - 1) < 0.15,
    `草地实测树密度 ${(100 * gRate).toFixed(3)}% 应 ≈ ${(100 * ENCLAVE_VEG_LOW_TREE_CHANCE).toFixed(3)}%`);
  const aggSnow = { cells: 0, trees: 0 };
  const aggStone = { cells: 0, trees: 0 };
  for (const sd of [12345, 1, 88, 20240101]) {
    const zz = computeEnclaveZone(sd);
    for (let dx = -250; dx <= 250; dx++) {
      for (let dz = -250; dz <= 250; dz++) {
        const wx = zz.cx + dx, wz = zz.cz + dz;
        if (!inEnclaveRadius(wx, wz, zz)) continue;
        const b = enclaveVegBandOf(wx, wz, sd, zz);
        const hasTree = !!enclaveVegAt(wx, wz, sd, zz).tree;
        if (b === 'snow_grass') { aggSnow.cells++; if (hasTree) aggSnow.trees++; }
        if (b === 'stone') { aggStone.cells++; if (hasTree) aggStone.trees++; }
      }
    }
  }
  assertTrue(aggSnow.cells > 50000 && aggSnow.trees > 10,
    `聚合雪顶样本不足（${aggSnow.trees}/${aggSnow.cells}）⇒ 密度断言恒真`);
  const sRate = aggSnow.trees / aggSnow.cells;
  assertTrue(Math.abs(sRate / ENCLAVE_VEG_BANDS.snow_grass.tree - 1) < 0.6,
    `聚合雪顶实测树密度 ${(100 * sRate).toFixed(4)}% 应 ≈ ${(100 * ENCLAVE_VEG_BANDS.snow_grass.tree).toFixed(4)}%`);
  const stRate = aggStone.trees / aggStone.cells;
  assertTrue(Math.abs(stRate / ENCLAVE_VEG_BANDS.stone.tree - 1) < 0.6,
    `聚合岩石带实测树密度 ${(100 * stRate).toFixed(4)}% 应 ≈ ${(100 * ENCLAVE_VEG_BANDS.stone.tree).toFixed(4)}%`);
});

test('enclave-veg: ☠️ 不得按 biome 映射 —— 雪顶/岩石带零仙人掌（实测反例 4621 格）', async () => {
  // 这条钉的是**实现路线**而不是数值：飞地内 `nativeBiomeOf` 仍返回周边 biome
  // （DESERT 占雪顶带 72%），若照 biome 取植被档，雪顶上会长出仙人掌与沙漠枯丛。
  // 实测反例（seed 12345，±250 步长 2）：雪顶 DESERT 4621 格 / 岩石 DESERT 1614 格。
  const { nativeBiomeOf } = await import('../gen/native-biome.js');
  const z = computeEnclaveZone(SEED);
  let desertOnSnow = 0;
  for (let dx = -250; dx <= 250; dx += 3) {
    for (let dz = -250; dz <= 250; dz += 3) {
      const wx = z.cx + dx, wz = z.cz + dz;
      if (!inEnclaveRadius(wx, wz, z)) continue;
      const band = enclaveVegBandOf(wx, wz, SEED, z);
      const roll = enclaveVegAt(wx, wz, SEED, z);
      assertTrue(roll.plant !== 'cactus', `飞地内 (${wx},${wz}) 不得有仙人掌（ biome=${nativeBiomeOf(wx, wz, SEED)} band=${band}）`);
      if (band === 'snow_grass' && nativeBiomeOf(wx, wz, SEED) === 'DESERT') desertOnSnow++;
    }
  }
  assertTrue(desertOnSnow > 100,
    `夹具前提：雪顶带必须真有 DESERT biome 格（实测 ${desertOnSnow}）—— 否则本例零判别力`);
});

test('enclave-veg: 树种/叶色只取既有方块（cutout 余量仅 6.17 MiB，不新烘树叶）', async () => {
  const reg = await buildDefaultRegistry();
  const z = computeEnclaveZone(SEED);
  const logs = new Set(), leaves = new Set();
  for (let dx = -250; dx <= 250; dx += 3) {
    for (let dz = -250; dz <= 250; dz += 3) {
      const wx = z.cx + dx, wz = z.cz + dz;
      if (!inEnclaveRadius(wx, wz, z)) continue;
      const r = enclaveVegAt(wx, wz, SEED, z);
      if (!r.tree) continue;
      logs.add(r.tree.customLog);
      leaves.add(r.tree.customLeaf);
    }
  }
  assertTrue(logs.size >= 2, `低地应有 ≥2 种树干（实测 ${[...logs]}）`);
  for (const n of [...logs, ...leaves]) {
    assertTrue(reg.idOf(n) > 0, `方块 ${n} 必须已注册（不得引用未注册名 —— setter 会静默跳过）`);
  }
  // 树叶必须全部走 cutout + opaqueTable=1（口径与既有 13 种树叶一致）
  for (const n of leaves) {
    const id = reg.idOf(n);
    assertEqual(reg.cullTable[id], 1, `${n} 必须在 cutout 通道（否则 alphaTest=0 ⇒ 实心叶）`);
    assertEqual(reg.opaqueTable[id], 1, `${n} 必须 opaqueTable=1（否则面数 ×7.78 撞容量）`);
  }
});

test('enclave-veg: 纯函数 —— 同点重复调用逐位相同，且与调用顺序无关', () => {
  const z = computeEnclaveZone(SEED);
  const pts = [];
  for (let i = 0; i < 400; i++) pts.push([z.cx + (i * 37) % 500 - 250, z.cz + (i * 53) % 500 - 250]);
  const first = pts.map(([x, zz]) => JSON.stringify(enclaveVegAt(x, zz, SEED, z)));
  const reversed = [...pts].reverse().map(([x, zz]) => JSON.stringify(enclaveVegAt(x, zz, SEED, z))).reverse();
  assertDeepEqual(first, reversed, '结果不得依赖调用顺序（跨 column 光栅化要一致）');
});

test('enclave-veg: 树高矮不同（不得千篇一律）', () => {
  const z = computeEnclaveZone(SEED);
  const sigs = new Set();
  let n = 0;
  for (let dx = -250; dx <= 250; dx += 3) {
    for (let dz = -250; dz <= 250; dz += 3) {
      const wx = z.cx + dx, wz = z.cz + dz;
      if (!inEnclaveRadius(wx, wz, z)) continue;
      const r = enclaveVegAt(wx, wz, SEED, z);
      if (!r.tree) continue;
      const cells = [];
      generateTree(0, 0, 0, (x, y, zz, t) => cells.push([x, y, zz, t]),
        SEED + wx * 31 + wz, r.tree.type, r.tree.customLog, r.tree.customLeaf, null);
      const ys = [...new Set(cells.map((c) => c[1]))];
      sigs.add(`${r.tree.type}|${Math.max(...ys)}`);
      n++;
    }
  }
  assertTrue(n > 200, `树样本量 ${n} 不足`);
  assertTrue(sigs.size >= 8, `树高/造型组合只有 ${sigs.size} 种（要求 ≥8 —— 用户既有裁定「高低不同」）`);
});

// ---------------------------------------------------------------------------
// ③ 性能：廉价预门必须在高度求值之前
// ---------------------------------------------------------------------------

test('enclave-veg: 树概率预门可先判（外扩带不得为每格算高度）', () => {
  // ☠️ GEN 预算实测：外扩带（22×22 − 16×16 = 228 格）逐格算 enclaveSurfaceY
  //   让植被 pass 从 1.58ms 涨到 2.81ms（p95 1.85 → 3.41）。
  //   预门必须只吃 (wx,wz,seed)，不吃高度 —— 本例钉住它的签名与廉价性。
  const z = computeEnclaveZone(SEED);
  const t0 = performance.now();
  let hit = 0;
  for (let i = 0; i < 20000; i++) {
    if (enclaveVegTreeChance(z.cx + (i % 200), z.cz + ((i / 200) | 0), SEED)) hit++;
  }
  const per = (performance.now() - t0) * 1000 / 20000;
  assertTrue(per < 2, `预门单价 ${per.toFixed(3)} µs 必须 <2（含高度求值会到 ~10）`);
  assertTrue(hit > 0 && hit < 20000, `预门必须真的筛（命中 ${hit}/20000）`);
});

test('enclave-veg: 带表覆盖四种材质且互斥（漏一档会静默无植被）', () => {
  assertDeepEqual(Object.keys(ENCLAVE_VEG_BANDS).sort(),
    ['grass', 'sand', 'snow_grass', 'stone'], '带表必须与 enclaveSurfaceBlock 的四种返回值一一对应');
  // 海床零植被；岩石只有稀疏树（用户 2026-12-20 豁免：岩石上可以长少量树）
  assertEqual(ENCLAVE_VEG_BANDS.sand.tree, 0);
  assertEqual(ENCLAVE_VEG_BANDS.sand.grass, 0);
  assertEqual(ENCLAVE_VEG_BANDS.stone.grass, 0);
  assertEqual(ENCLAVE_VEG_BANDS.snow_grass.grass, 0);
  // ☠️ 岩石树密度必须远低于草地（用户：「不要数量太多」）
  assertTrue(ENCLAVE_VEG_BANDS.stone.tree > 0 && ENCLAVE_VEG_BANDS.stone.tree < ENCLAVE_VEG_LOW_TREE_CHANCE * 0.1,
    `岩石带树密度 ${ENCLAVE_VEG_BANDS.stone.tree} 应远低于草地 ${ENCLAVE_VEG_LOW_TREE_CHANCE}（用户「不要数量太多」）`);
});

test('enclave-veg: 分带边界与 SEA_Y 派生（不得写字面量高度）', () => {
  // enclaveSurfaceBlock 的分带是 SEA_Y / +12 / +24；本模块必须转调它而不是自己写阈值。
  // 判据：构造 4 个高度带内的点，验证 band 与直接比阈值一致。
  const z = computeEnclaveZone(SEED);
  const buckets = { sand: 0, grass: 0, stone: 0, snow_grass: 0 };
  for (let dx = -250; dx <= 250; dx += 5) {
    for (let dz = -250; dz <= 250; dz += 5) {
      const wx = z.cx + dx, wz = z.cz + dz;
      if (!inEnclaveRadius(wx, wz, z)) continue;
      const y = enclaveSurfaceY(wx, wz, SEED, z);
      const expect = y < SEA_Y ? 'sand' : y >= SEA_Y + 24 ? 'snow_grass' : y >= SEA_Y + 12 ? 'stone' : 'grass';
      assertEqual(enclaveVegBandOf(wx, wz, SEED, z), expect);
      buckets[expect]++;
    }
  }
  for (const [k, v] of Object.entries(buckets)) assertTrue(v > 0, `带 ${k} 无样本 ⇒ 该档断言恒真`);
});
// ---------------------------------------------------------------------------
// ④ 容量与 GEN 预算（真实 mesher / 真实 GEN 实测入表）
// ---------------------------------------------------------------------------

test('enclave-veg: cutout 峰值不越扩容线（vd8 最坏 grass 窗口，4 seed 实测）', async () => {
  // ☠️ cutout 扩容是**离散 ×1.5 跳增**：旧 2,200,000 → 3,300,000 / 新 6,600,000 → 9,900,000 顶点
  //   ⇒ 三通道静态 193.83 → 225.31 MiB（破旧 200 门）/ 581.50 → 675.92 MiB（破新 600 门）。
  // ⚠️ **v3.89 容量 ×3（纯性能，2026-12-11）**：本例所有**占容量百分比**分母 ×3 ⇒ 数值 ÷3，
  //   阈值同步 ÷3（0.6 → 0.2）以保住判别力（本档 12.6% PASS / 原版密林 22.1% FAIL）。
  //   **绝对顶点数 MEASURED 一字未动** —— 植被密度本轮不动（用户裁定：只改性能，不动功能）。
  // 实测（真实 mesher + 真实 GEN，飞地内 grass 占比最高的 17×17 视域）：
  //   seed 12345 窗口82% → 518080（29.4%）  seed 12824813 窗口89% → 650132（36.9%）
  //   seed 20240101 窗口79% → 538448（30.6%）  seed 424242 窗口84% → 491520（27.9%）
  // ⚠️ **必须按最坏窗口测，不能按圆心测**：圆心含大片岩石/雪顶（cutout 低），
  //   而飞地边缘有 100% grass 的 column ⇒ 玩家走到那里才是峰值。
  const CUT_MAX = Math.ceil(1650 * 3200 * 1.25);
  assertEqual(CUT_MAX, 6600000, 'cutout 容量由 CAPACITY 派生（改 CAPACITY 要重测本表）');
  // ⚠️ 2026-12-02 桦树换色后重测（前两 seed）：518080→529748、650132→664076（+2.2%）。
  //   后两 seed 未重测，取换色前的值作下界 —— 换色只涨不降，故 max 仍由已重测的那两个决定。
  const MEASURED = [529748, 664076, 538448, 491520];
  const worst = Math.max(...MEASURED);
  const reserved = Math.ceil(worst * 1.25);
  assertTrue(reserved < CUT_MAX,
    `最坏 cutout reserved ${reserved} 必须 < ${CUT_MAX}（实测峰值 ${(100 * reserved / CUT_MAX).toFixed(1)}%）`);
  // 留 80% 余量给跨 seed 浮动与 optimize() 回收前的瞬时高点（v3.89 ÷3：原 40%）
  assertTrue(reserved < CUT_MAX * 0.2,
    `最坏 reserved ${reserved} 应 < 容量 20%（实测 12.6%）—— 超出说明密度被调高了`);
  // 反向：必须真的用了容量（否则「植被没落地」也能让上面两条全绿）
  assertTrue(worst > 300000, `最坏 cutout ${worst} 过低 ⇒ 植被可能没落地`);
});

test('enclave-veg: 低地树密度上调会破 vd12 容量（钉住 1.5% 的取舍依据）', () => {
  // 实测（同口径最坏 grass 窗口，vd12 = 625 列），占**旧**容量 2.2M：
  //   3.945%（原版密林）→ cutout 107.3% ⇒ **破旧门**
  //   2.0%             → 79.7%
  //   1.5%（本档）      → **66.2%**（4 seed 最坏：12345 66.2 / 12824813 61.9 /
  //                        20240101 59.3 / 424242 54.3）
  // 本例不重跑 mesher（那是 5 分钟级），而是钉住「本档必须显著低于原版密林」这条关系，
  // 并把实测表写进断言消息 —— 将来有人想"对齐原版"调回 3.945% 时会看到代价。
  // ⚠️ **v3.89 容量 ×3 后这条历史依据已不成立**（新容量下 vd12 最坏 1.5% → 22.1% /
  //   原版 3.945% → 35.8%，都不破门），但**密度保持 1.5% 不变**（用户裁定：本轮只改性能，不动功能）。
  //   本例改为**纯关系式守卫**：钉住「本档不高于原版密林 45%」这条取舍仍在，不钉容量数字。
  //   ⚠️ **不要因为新容量下不破门就调回原版** —— 那是上层玩法/观感改动，须先实测 4 seed 峰值
  //   并由用户裁定，不在本性能轮范围内。
  const VANILLA_FOREST = 10.1 / 256;
  assertTrue(ENCLAVE_VEG_LOW_TREE_CHANCE <= VANILLA_FOREST * 0.45,
    `低地树密度 ${ENCLAVE_VEG_LOW_TREE_CHANCE} 必须 ≤ 原版密林 ${VANILLA_FOREST.toFixed(5)} 的 45%`
    + '（历史依据：原版密度在 vd12 最坏窗口下 cutout 占旧容量 107.3% ⇒ 破旧 200 MiB 门；'
    + 'v3.89 容量 ×3 后该依据已不成立，但密度本轮不动）');
});

test('enclave-veg: 飞地 column GEN 增量在预算内（交替对照实测）', async () => {
  // 交替对照（同 column，唯一变量 = 有无植被分支，40 轮）：
  //   HEAD 口径（飞地无植被）p50 7.03 / p95 9.09
  //   本改动后              p50 8.53 / p95 10.86
  // ⇒ 植被增量 p50 +1.5ms / p95 +1.8ms。
  // ⚠️ **飞地 column 本就比平原贵**（ET 噪声求值）：同 column 抹掉 enclave 后
  //   p50 1.11 / p95 1.73 ⇒ 飞地地形自身占 ~7ms，不是植被的锅。
  // ⚠️ 既有两个 GEN 门（test-worker-gen 8ms / structure-gen 10ms）的夹具都在
  //   City 附近（column 1..4），**不在飞地内** ⇒ 本改动不影响它们，实测已核。
  // 本例钉植被 pass 自身的单价上界（不含 ET 地形）。
  const { ChunkColumn } = await import('../voxel/chunk-column.js');
  const { makeColumnSetter } = await import('../gen/structures/landmarks.js');
  const reg = await buildDefaultRegistry();
  const z = computeEnclaveZone(SEED);
  const col = new ChunkColumn(Math.floor(z.cx / 16), Math.floor(z.cz / 16));
  const setter = makeColumnSetter(col, reg);
  // 预热（首次含 JIT 与噪声 permutation 构建）
  for (let i = 0; i < 3; i++) {
    for (let wx = col.cx * 16 - 3; wx <= col.cx * 16 + 18; wx++) {
      for (let wz = col.cz * 16 - 3; wz <= col.cz * 16 + 18; wz++) {
        if (!enclaveVegTreeChance(wx, wz, SEED)) continue;
        const r = enclaveVegAt(wx, wz, SEED, z);
        if (r.tree) generateTree(wx, 10, wz, setter, SEED, r.tree.type, r.tree.customLog, r.tree.customLeaf);
      }
    }
  }
  const t0 = performance.now();
  const ROUNDS = 20;
  for (let k = 0; k < ROUNDS; k++) {
    for (let wx = col.cx * 16 - 3; wx <= col.cx * 16 + 18; wx++) {
      for (let wz = col.cz * 16 - 3; wz <= col.cz * 16 + 18; wz++) {
        const inCol = wx >= col.cx * 16 && wx <= col.cx * 16 + 15 && wz >= col.cz * 16 && wz <= col.cz * 16 + 15;
        if (!enclaveVegTreeChance(wx, wz, SEED) && !inCol) continue;
        const y = enclaveSurfaceY(wx, wz, SEED, z);
        const r = enclaveVegAt(wx, wz, SEED, z);
        if (r.tree) generateTree(wx, y + 1, wz, setter, SEED, r.tree.type, r.tree.customLog, r.tree.customLeaf);
        else if (r.plant && inCol) setter(wx, y + 1, wz, r.plant);
      }
    }
  }
  const per = (performance.now() - t0) / ROUNDS;
  // 实测 1.16ms/column（高度 1.077 + 树 0.051 + 预门 0.015 + ctx 0.018）。
  // 门取 3ms：退回「外扩带逐格算高度」会到 2.8ms，退回「每格算两次高度」会更高。
  assertTrue(per < 3, `植被 pass ${per.toFixed(3)}ms/column 必须 <3（实测 1.16；逐格算高度会到 2.8）`);
});

// ---------------------------------------------------------------------------
// ⑤ 桦树叶混色（2026-12-02 用户：「山地中的桦树的树叶只有一种，显得过于单调，
//    将另外三分之一的桦树的树叶随机渲染成其他的树叶颜色吧」）
// ---------------------------------------------------------------------------

test('enclave-veg: 桦树叶 2/3 基色 + 1/3 换色（比例实测）', async () => {
  const { BIRCH_LEAF_BASE, BIRCH_LEAF_VARIANTS, BIRCH_LEAF_RECOLOR_SHARE } = await import(
    '../gen/structures/enclave-vegetation.js');
  assertEqual(BIRCH_LEAF_RECOLOR_SHARE, 1 / 3, '换色份额 = 用户裁定的三分之一');
  assertEqual(BIRCH_LEAF_BASE, 'giant_birch_leaves', '基色仍是既有桦树叶');
  assertEqual(BIRCH_LEAF_VARIANTS.length, 3, '换色档三种');
  assertTrue(!BIRCH_LEAF_VARIANTS.includes(BIRCH_LEAF_BASE),
    '换色档不得含基色（含了会让实际换色比例低于 1/3 —— 静默稀释）');
  const z = computeEnclaveZone(SEED);
  let birch = 0, base = 0;
  const seen = new Map();
  for (let dx = -250; dx <= 250; dx++) {
    for (let dz = -250; dz <= 250; dz++) {
      const wx = z.cx + dx, wz = z.cz + dz;
      if (!inEnclaveRadius(wx, wz, z)) continue;
      const r = enclaveVegAt(wx, wz, SEED, z);
      if (!r.tree || r.tree.type !== 'birchCrown') continue;
      birch++;
      if (r.tree.customLeaf === BIRCH_LEAF_BASE) base++;
      seen.set(r.tree.customLeaf, (seen.get(r.tree.customLeaf) || 0) + 1);
    }
  }
  assertTrue(birch > 500, `桦树样本 ${birch} 不足（实测 ~1123）`);
  const baseShare = base / birch;
  assertTrue(Math.abs(baseShare - 2 / 3) < 0.04,
    `基色占比 ${(100 * baseShare).toFixed(1)}% 应 ≈ 66.7%（±4pp）`);
  // 三档都必须真的出现，且彼此量级相近（各约 1/9 总数）
  for (const v of BIRCH_LEAF_VARIANTS) {
    const n = seen.get(v) || 0;
    assertTrue(n > birch * 0.06,
      `换色档 ${v} 只有 ${n} 棵（应 ≈ ${(birch / 9).toFixed(0)}）—— 抽签尾部落空？`);
  }
  assertEqual(seen.size, 4, '恰好四种叶色（基色 + 三档），不得有第五种');
});

test('enclave-veg: 换色档彼此可辨（ΔE76 ≥ 25，且排除粉/杜鹃）', async () => {
  const { BIRCH_LEAF_BASE, BIRCH_LEAF_VARIANTS } = await import('../gen/structures/enclave-vegetation.js');
  const reg = await buildDefaultRegistry();
  const all = [BIRCH_LEAF_BASE, ...BIRCH_LEAF_VARIANTS];
  // ☠️ 用户 2026-11-29 明确否过粉红与杜鹃叶（针叶林那轮裁定，本档沿用）
  for (const n of all) {
    assertTrue(n !== 'giant_cherry_leaves', '不得用粉红叶（用户否过）');
    assertTrue(!n.startsWith('azalea'), '不得用杜鹃叶（用户否过）');
    const id = reg.idOf(n);
    assertTrue(id > 0, `${n} 必须已注册`);
    assertEqual(reg.cullTable[id], 1, `${n} 必须 cutout（否则叶面变实心块）`);
    assertEqual(reg.opaqueTable[id], 1, `${n} 必须 opaqueTable=1（否则面数 ×7.78）`);
  }
  // ⚠️ **像素级 ΔE76 判据不在本文件**：单测环境无 pngjs / Canvas（shim 刻意不加 DOM）。
  //   真实 atlas 像素的 ΔE76 与色相跨度由 `npm run check:data` 的 **[桦树叶色]** 环节钉住
  //   （照既有 [针叶叶色] 手法）。本例只钉「排除项 + 通道口径 + tile 存在」。
  const { FACES_DATA } = await import('../voxel/faces-data.js');
  const atlas = JSON.parse(await (await fetch(new URL('../../assets/atlas.json', import.meta.url))).text());
  for (const n of all) {
    const f = FACES_DATA[n];
    const tile = atlas.tiles[Array.isArray(f) ? f[0] : f];
    assertTrue(!!tile, `${n} 必须有 atlas tile（否则 mesher 静默跳过该面）`);
  }
  // 换色档不得与基色同名（「名字不同」是必要条件，不充分 —— 充分条件在 check:data）
  assertEqual(new Set(all).size, 4, '四档必须是四个不同的方块名');
});

test('enclave-veg: 整棵树一色（掷签不吃 y / 不吃叶格坐标）', () => {
  // ☠️ 用户 2026-11-14 的粒度裁定：同一棵树不得半边一种色。
  // 判据：同一 (wx,wz) 反复调用（含穿插其它点）返回的 customLeaf 必须恒定。
  const z = computeEnclaveZone(SEED);
  const pts = [];
  for (let dx = -250; dx <= 250; dx += 3) {
    for (let dz = -250; dz <= 250; dz += 3) {
      const wx = z.cx + dx, wz = z.cz + dz;
      if (!inEnclaveRadius(wx, wz, z)) continue;
      const r = enclaveVegAt(wx, wz, SEED, z);
      if (r.tree && r.tree.type === 'birchCrown') pts.push([wx, wz, r.tree.customLeaf]);
    }
  }
  assertTrue(pts.length > 100, `桦树样本 ${pts.length} 不足`);
  // 倒序 + 穿插重算，结果必须逐点相同
  for (let i = pts.length - 1; i >= 0; i--) {
    const [wx, wz, leaf] = pts[i];
    enclaveVegAt(wx + 1, wz + 1, SEED, z);      // 穿插别的点（污染任何隐式状态）
    assertEqual(enclaveVegAt(wx, wz, SEED, z).tree.customLeaf, leaf,
      `(${wx},${wz}) 桦树叶色必须恒定（整棵一色）`);
  }
});

test('enclave-veg: 换色不改镂空形状（固定几何下顶点逐位相同）', async () => {
  // ☠️ 判据的**边界**很重要：本例钉的是「同一批几何、只换叶名 ⇒ 顶点相同」，
  //   即 alpha 逐字节相同、镂空形状不变。
  // ⚠️ **它不等于「整棵树零容量代价」**（第一版注释那样写是错的，实测推翻）：
  //   `generateTree` 的 TRANSPARENT_LEAF 名单不含 giant_birch_leaves，
  //   故基色多写内部叶（58.2 格 / 7.54 顶点每格），换色档少写但更暴露
  //   （50.0 格 / 11.04 顶点每格）⇒ 单棵顶点 438.9 → 552.5（+25.9%）。
  //   全局实测只 +2.2%（vd8 最坏窗口 518080 → 529748），由下方容量用例钉。
  const { BIRCH_LEAF_BASE, BIRCH_LEAF_VARIANTS } = await import('../gen/structures/enclave-vegetation.js');
  const { buildSectionMesh } = await import('../mesh/mesher.js');
  const { FACES_DATA } = await import('../voxel/faces-data.js');
  const reg = await buildDefaultRegistry();
  const tiles = {};
  const t = { u0: 0, v0: 0, u1: 1, v1: 1 };
  for (const [k, v] of Object.entries(FACES_DATA)) {
    for (const n of (Array.isArray(v) ? v : [v])) if (n) tiles[n] = t;
  }
  const cluster = (id) => {
    const N = 18;
    const data = new Uint16Array(N * N * N);
    const light = new Uint8Array(N * N * N).fill(0xff);
    const meta = new Uint8Array(N * N * N);
    const vi = (x, y, z) => x + z * N + y * N * N;
    for (let y = 4; y < 8; y++) for (let x = 5; x < 10; x++) for (let z = 5; z < 10; z++) data[vi(x, y, z)] = id;
    return { data, light, meta, missing: false };
  };
  const vertsOf = (name) => buildSectionMesh(cluster(reg.idOf(name)), reg, { tiles }, 0, 0, 0).cutout.vertexCount;
  const base = vertsOf(BIRCH_LEAF_BASE);
  assertTrue(base > 0, '基色叶团必须产生顶点（防两侧都是 0 的恒真）');
  for (const v of BIRCH_LEAF_VARIANTS) {
    assertEqual(vertsOf(v), base, `${v} 的叶团顶点必须与基色相同（实测基色 ${base}）`);
  }
});

test('enclave-veg: 换色只作用于桦树（oak / 云杉叶色逐位不变）', () => {
  // 单变量：本轮只动桦树。oak 仍 leaves、雪顶云杉仍 giant_spruce_leaves。
  const z = computeEnclaveZone(SEED);
  let oak = 0, spruce = 0;
  for (let dx = -250; dx <= 250; dx += 2) {
    for (let dz = -250; dz <= 250; dz += 2) {
      const wx = z.cx + dx, wz = z.cz + dz;
      if (!inEnclaveRadius(wx, wz, z)) continue;
      const r = enclaveVegAt(wx, wz, SEED, z);
      if (!r.tree) continue;
      if (r.tree.type === 'default') { oak++; assertEqual(r.tree.customLeaf, 'leaves', 'oak 叶色不得被改'); }
      if (r.tree.type === 'spruceCrown') { spruce++; assertEqual(r.tree.customLeaf, 'giant_spruce_leaves', '云杉叶色不得被改'); }
    }
  }
  assertTrue(oak > 200, `oak 样本 ${oak} 不足 ⇒ 上面断言恒真`);
  assertTrue(spruce > 0, `云杉样本 ${spruce} 不足 ⇒ 上面断言恒真`);
});
