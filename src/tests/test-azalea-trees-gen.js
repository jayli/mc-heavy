// src/tests/test-azalea-trees-gen.js — 杜鹃树 Tier 1：真实 applyStructuresToColumn 接线与确定性
//
// 本文件钉的是**接线层**的风险（纯逻辑单测覆盖不到的那一半）：
//   · 阶段 2.85 真的被调用了（`applyAzaleaTrees` 写了方块）—— 而不是「函数实现对了但没人调」
//     （M6 的「worker 没接线」是同型静默失效：树照常生成别的，肉眼看不出缺了什么）；
//   · 旧的代码生成小树真的停了（`rollVegetation` 的 AZALEA 分支返回空）；
//   · 确定性：两次生成逐格一致（红线 2 —— 世界由 seed 确定性重建，存档只存 edits diff）；
//   · 覆盖窗口真的抑制了旧树（不是「新旧叠在一起」）。
//
// ⚠️ 写断言前先在真实数据上跑一次（testing-policy §2.6 ⑤）：本文件的所有阈值都取自实测。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertNotNull } from './assert.js';
import { computeRegionLayout, neighborRegionKeys } from '../gen/structures/structure-layout.js';
import { applyStructuresToColumn, azaleaAllowedAtFor, azaleaCrownAllowedAtFor } from '../gen/structures/apply.js';
import { rollVegetation } from '../gen/structures/vegetation.js';
import {
  applyAzaleaTrees, loadAzaleaTrees, collectAzaleaTrees, isAzaleaTreeAllowed,
  collectOtherTrunks, acceptAzaleaTrunks, variantsByFootprint, treeBox, trunkBaseColumnsOf,
  AZALEA_TRUNK_CLEARANCE,
} from '../gen/structures/azalea-trees.js';
import { REGION_SIZE } from '../gen/structures/region-config.js';
import { getBiome } from '../gen/noise.js';
import { fillColumn, generateHeight } from '../gen/terrain.js';
import { carveCaves } from '../gen/caves.js';
import { ChunkColumn } from '../voxel/chunk-column.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';
import { blockIndex, WORLD_MAX_Y } from '../voxel/constants.js';

const SEED = 12345;

function makeRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

function layoutsFor(cx, cz) {
  const out = [];
  for (const key of neighborRegionKeys(cx, cz)) {
    const [rx, rz] = key.split(',').map(Number);
    out.push(computeRegionLayout(rx, rz, SEED));
  }
  return out;
}

async function genColumn(reg, cx, cz) {
  const col = new ChunkColumn(cx, cz);
  fillColumn(col, SEED, reg);
  carveCaves(col, SEED);
  await applyStructuresToColumn(col, SEED, reg, layoutsFor(cx, cz));
  return col;
}

/**
 * 找一个「有杜鹃树候选、且不被城市吞没」的 column。
 * ⚠️ 必须按**真实的 allowedAt 判据**筛，不能只按 biome + 距离猜 —— 巨树 Epic 的 E2E 就是
 * 按「离出生点最近」选的视域，结果候选全在城市边界外、被 pointContext 拒掉，用例假失败。
 */
function findAzaleaColumn() {
  const city = computeRegionLayout(0, 0, SEED).city;
  for (let rx = -2; rx <= 2; rx++) {
    for (let rz = -2; rz <= 2; rz++) {
      const layouts = layoutsFor(rx * 25, rz * 25);
      const arr = computeRegionLayout(rx, rz, SEED).azaleaTrees;
      if (!arr || arr.length === 0) continue;
      for (let i = 0; i < arr.length; i += 4) {
        const wx = arr[i], wz = arr[i + 2];
        const allowed = azaleaAllowedAtFor(layouts, city, SEED);
        if (!allowed(wx, wz)) continue;
        const cx = Math.floor(wx / 16), cz = Math.floor(wz / 16);
        // 再确认整棵树（AABB 九点）都允许 —— 否则 applyAzaleaTrees 会整棵拒掉
        let allOk = true;
        for (const dx of [-6, 0, 6]) for (const dz of [-6, 0, 6]) if (!allowed(wx + dx, wz + dz)) allOk = false;
        if (!allOk) continue;
        return { cx, cz, wx, wz };
      }
    }
  }
  return null;
}

test('AZALEA 植被：旧的代码生成小树已停用（rollVegetation 不再返回 tree）', () => {
  // 扫一片真实的 AZALEA 区域，确认没有任何点会返回旧树
  let azaleaPoints = 0, oldTrees = 0;
  for (let wx = -1500; wx <= 1500; wx += 7) {
    for (let wz = -1500; wz <= 1500; wz += 7) {
      if (getBiome(wx, wz, SEED) !== 'AZALEA') continue;
      azaleaPoints++;
      if (rollVegetation(wx, wz, 'AZALEA', SEED).tree) oldTrees++;
    }
  }
  assertTrue(azaleaPoints > 1000, `采样到 ${azaleaPoints} 个 AZALEA 点（判据必须有量）`);
  assertEqual(oldTrees, 0, `旧小树命中 ${oldTrees} 次（必须为 0：新树由阶段 2.85 生成）`);
});

test('接线：真实 GEN 后 column 里有杜鹃树方块（新树真的长出来了）', async () => {
  const reg = makeRegistry();
  const spot = findAzaleaColumn();
  assertNotNull(spot, '找到有杜鹃树落位的 column');
  const col = await genColumn(reg, spot.cx, spot.cz);
  const logId = reg.idOf('azalea_log'), leafId = reg.idOf('azalea_leaves'), flowerId = reg.idOf('azalea_flowers');
  let logs = 0, leaves = 0, flowers = 0;
  for (let i = 0; i < col.blocks.length; i++) {
    const id = col.blocks[i];
    if (id === logId) logs++;
    else if (id === leafId) leaves++;
    else if (id === flowerId) flowers++;
  }
  assertTrue(logs > 0, `column(${spot.cx},${spot.cz}) 有 azalea_log ${logs} 格`);
  assertTrue(leaves + flowers > 0, `有杜鹃叶 ${leaves + flowers} 格（叶 ${leaves} / 花 ${flowers}）`);
  // 花叶相间：两者都要出现（单棵 660 格叶，30% 规则下极不可能全是一种）
  assertTrue(flowers > 0, `有带花叶 ${flowers} 格（30% 相间规则生效）`);
  assertTrue(leaves > 0, `有无花叶 ${leaves} 格`);
});

/**
 * 找一个「整棵杜鹃树（AABB）完整落在单个 column 内」的 column。
 * ⚠️ 不能拿 findAzaleaColumn 的锚点列直接判基座/树高：锚点常落在 biome 边界，
 * 它的树干在邻列，本列只收到越界树冠（实测锚点列只有 1 根被裁断的树干）。
 * 树的选取用生产路径同一份判据（collectAzaleaTrees + isAzaleaTreeAllowed，
 * 锚点用 allowedAt、九点用 crownAllowedAt），不写第二套。
 */
async function findWholeTreeColumn() {
  const { variants } = await loadAzaleaTrees();
  const city = computeRegionLayout(0, 0, SEED).city;
  const footprintOrder = variantsByFootprint(variants);
  const seen = new Set();
  for (let rx = -2; rx <= 2; rx++) {
    for (let rz = -2; rz <= 2; rz++) {
      const layouts = layoutsFor(rx * 25, rz * 25);
      const allowed = azaleaAllowedAtFor(layouts, city, SEED);
      const crown = azaleaCrownAllowedAtFor(layouts, city, SEED);
      // 与 applyAzaleaTrees 同一口径：候选全集 = 全部邻域 layouts 的外包，贪心 + 降级链
      let lx0 = Infinity, lx1 = -Infinity, lz0 = Infinity, lz1 = -Infinity;
      for (const l of layouts) {
        const x0 = l.regionX * REGION_SIZE, z0 = l.regionZ * REGION_SIZE;
        lx0 = Math.min(lx0, x0); lx1 = Math.max(lx1, x0 + REGION_SIZE - 1);
        lz0 = Math.min(lz0, z0); lz1 = Math.max(lz1, z0 + REGION_SIZE - 1);
      }
      const fullWin = { minX: lx0, maxX: lx1, minZ: lz0, maxZ: lz1 };
      const fixed = collectAzaleaTrees(layouts, SEED, variants, fullWin, 0);
      const probeRects = fixed.map((t) => ({
        minX: t.x0 - AZALEA_TRUNK_CLEARANCE, maxX: t.x1 + AZALEA_TRUNK_CLEARANCE,
        minZ: t.z0 - AZALEA_TRUNK_CLEARANCE, maxZ: t.z1 + AZALEA_TRUNK_CLEARANCE,
      }));
      const otherGrid = collectOtherTrunks(layouts, SEED, variants, fullWin, null, probeRects);
      const downgradeOf = (c) => {
        const out = [];
        if (isAzaleaTreeAllowed(c, allowed, crown)) out.push(c);
        for (const v of footprintOrder) {
          if (v === c.variant) continue;
          const cand = { wx: c.wx, wy: c.wy, wz: c.wz, variant: v, rot: c.rot, ...treeBox(v, c.rot, c.wx, c.wz) };
          if (isAzaleaTreeAllowed(cand, allowed, crown)) out.push(cand);
        }
        return out;
      };
      const chosen = new Map();
      const acceptedAll = acceptAzaleaTrunks(fixed, otherGrid, AZALEA_TRUNK_CLEARANCE, { downgrade: downgradeOf, chosen });
      for (const [key, t] of chosen) {
        if (!acceptedAll.has(key) || seen.has(key)) continue;
        seen.add(key);
        const cx = Math.floor(t.wx / 16), cz = Math.floor(t.wz / 16);
        const win = { minX: cx * 16, maxX: cx * 16 + 15, minZ: cz * 16, maxZ: cz * 16 + 15 };
        if (t.x0 >= win.minX && t.x1 <= win.maxX && t.z0 >= win.minZ && t.z1 <= win.maxZ) {
          return { cx, cz, wx: t.wx, wz: t.wz, tree: t };
        }
      }
    }
  }
  return null;
}

test('接线：杜鹃树方块全部落在地表之上（不埋进地下、不悬在半空）', async () => {
  const reg = makeRegistry();
  const spot = await findWholeTreeColumn();
  assertNotNull(spot, '找到整棵树完整落在单个 column 内的杜鹃树');
  const col = await genColumn(reg, spot.cx, spot.cz);
  const logId = reg.idOf('azalea_log');
  const ids = new Set([logId, reg.idOf('azalea_leaves'), reg.idOf('azalea_flowers')]);
  // ⚠️ **地表必须逐格取，不能拿锚点的地表判整棵树**（2026-11-30 实测推翻旧写法）：
  // 树冠判据 azaleaCrownAllowedAtFor 刻意允许伸到 AZALEA 之外，锚点落在 biome 边界时
  // 树冠那几格的地表可以比锚点高好几格（native_ biome 叠加后更常见）。旧写法用
  // generateHeight(锚点) 判整列 minY，量到的是邻格树冠，报「悬空」而树本身贴着各自地表。
  // 现在：叶/花逐格判不埋进地下；基座与树高只对锚点树干列判（该树 AABB 完整在本列，
  // 树干不会被 column 边缘裁断）。树干分支列会悬在树冠层，不参与基座判据。
  let leafBuried = 0, n = 0;
  // 基座列 = 变体的 y=0 层树干列（trunkBaseColumnsOf，与地基填充同一份）；
  // 树干分支列悬在树冠层，不参与基座判据。树高按变体自身高度判（光栅化不改变高度）。
  const t = spot.tree;
  const baseKeys = new Set(trunkBaseColumnsOf(t.variant, t.rot, t.x0, t.z0).map(([x, z]) => `${x},${z}`));
  const bases = new Map();
  for (let i = 0; i < col.blocks.length; i++) {
    const id = col.blocks[i];
    if (!ids.has(id)) continue;
    n++;
    const y = Math.floor(i / 256) + (-32);
    const rem = i % 256, lz = Math.floor(rem / 16), lx = rem % 16;
    const wx = spot.cx * 16 + lx, wz = spot.cz * 16 + lz;
    const g = generateHeight(wx, wz, SEED);
    if (id !== logId && y < g) leafBuried++;
    const key = `${wx},${wz}`;
    if (id === logId && baseKeys.has(key)) bases.set(key, Math.min(bases.get(key) ?? Infinity, y));
  }
  assertTrue(n > 0, '有杜鹃树方块');
  assertEqual(leafBuried, 0, `叶/花埋进地下的格数 ${leafBuried}（应为 0）`);
  assertEqual(bases.size, baseKeys.size, `基座树干列 ${bases.size}/${baseKeys.size} 都写进了 column`);
  for (const [key, minY] of bases) {
    const [wx, wz] = key.split(',').map(Number);
    const g = generateHeight(wx, wz, SEED);
    assertTrue(minY >= g && minY <= g + 2,
      `基座树干列 (${wx},${wz}) 最低 y=${minY} 应贴该列地表 ${g}（±2 容差）`);
  }
  let variantH = 0;
  for (let k = 1; k < t.variant.cells.length; k += 4) variantH = Math.max(variantH, t.variant.cells[k]);
  variantH += 1;
  assertTrue(variantH <= 30, `树高 ${variantH} ≤ 30（最大档 29）`);
  assertTrue(variantH >= 11, `树高 ${variantH} ≥ 12（最小档 12）`);
});

test('确定性：同一 column 两次 GEN 逐格一致（红线 2）', async () => {
  const reg = makeRegistry();
  const spot = findAzaleaColumn();
  assertNotNull(spot, '找到有杜鹃树落位的 column');
  const a = await genColumn(reg, spot.cx, spot.cz);
  const b = await genColumn(reg, spot.cx, spot.cz);
  for (let i = 0; i < a.blocks.length; i++) {
    assertEqual(a.blocks[i], b.blocks[i], `block ${i}`);
  }
});

test('覆盖窗口：新树覆盖区内的旧植被树被抑制（旧树的 wood 不再出现）', async () => {
  await loadAzaleaTrees();
  const reg = makeRegistry();
  const spot = findAzaleaColumn();
  assertNotNull(spot, '找到有杜鹃树落位的 column');
  const layouts = layoutsFor(spot.cx, spot.cz);
  const city = computeRegionLayout(0, 0, SEED).city;

  // 手工调 applyAzaleaTrees 拿覆盖窗口（与 apply.js 阶段 2.85 同一份判据）
  const probe = new ChunkColumn(spot.cx, spot.cz);
  const cover = applyAzaleaTrees(probe, layouts, SEED, reg, {
    ext: 3, allowedAt: azaleaAllowedAtFor(layouts, city, SEED),
  });
  // 覆盖窗口必须真的标出了东西（否则下面的断言恒真）
  let covered = 0;
  for (let wx = spot.cx * 16 - 3; wx <= spot.cx * 16 + 18; wx++) {
    for (let wz = spot.cz * 16 - 3; wz <= spot.cz * 16 + 18; wz++) if (cover.covers(wx, wz)) covered++;
  }
  assertTrue(covered > 50, `覆盖窗口标出 ${covered} 个格（判据必须有量）`);

  // 真实 GEN 出来的 column 里，覆盖区内的普通树（wood 树干）必须为 0 ——
  // 因为 AZALEA biome 的旧杜鹃树已停用，而这里覆盖的正是杜鹃树的栖息地。
  const col = await genColumn(reg, spot.cx, spot.cz);
  const woodId = reg.idOf('wood');
  let woodInCover = 0;
  for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
    const wx = spot.cx * 16 + lx, wz = spot.cz * 16 + lz;
    if (!cover.covers(wx, wz)) continue;
    for (let y = 0; y < WORLD_MAX_Y; y++) if (col.blocks[blockIndex(lx, y, lz)] === woodId) woodInCover++;
  }
  assertEqual(woodInCover, 0, `覆盖区内普通树干 ${woodInCover} 格（应为 0）`);
});
