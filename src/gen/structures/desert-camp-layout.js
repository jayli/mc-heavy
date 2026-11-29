// src/gen/structures/desert-camp-layout.js — 沙漠兵营 11 座建筑的落位（P3 Task 3）
//
// 用户 2026-11-29：「灯塔在中心位置，四周的角有四个守卫塔，其他的建筑各一个，
// 以合理的间隔生成在兵营地带里」。
// 设计稿：docs/superpowers/specs/2026-11-29-desert-camp-design.md §2.8
//
// ## 确定性布局，不是 jigsaw 随机拼装
// 上游 MineColonies 用权重池 + jigsaw 迭代建造；本仓是**固定槽位**（seed 只决定营地落点，
// 营地内部布局恒定）。理由：① 用户点名了中心/四角/其他各一个的形制；
// ② 11 座在 91×91 内的可行解很紧（实测最小间距 5 格），随机撒位会大量失败。
//
// ## 槽位坐标是验算过的（不是纸面算术）
// 用真实产物 bbox + `rotateOffset` 枚举 11 座，实测：全部在 ±45 内、零重叠、最小间距 5。
// ⚠️ **必须用精确 bbox 而不是 width/2**：偶数跳度居中后必然偏一格
//    （campBarracks width=26 ⇒ loX=-12, hiX=13），用对称半宽会漏判 1 格重叠。
// ⚠️ **旋转后 bbox 必须实算**：gatehouse（x[-8,9] z[-2,3]）转 o=1 得 x[-2,3] z[-9,8]，
//    不是「宽高互换」那种对称结果。
//
// Worker 同构（红线 8）：无 DOM、无 three。`rotateOffset` 是 mesh 层的纯函数（既有先例：
// bake-town.mjs 也 import 它），依赖方向 gen → mesh 合规。
import { rotateOffset } from '../../mesh/mesher.js';
import { DESERT_CAMP_HALF, DESERT_CAMP_BBOX } from './desert-camp-data.js';

/**
 * 11 个槽位（相对营地中心的偏移 + 朝向）—— **唯一权威**。
 *
 * 形制：
 *   · 中心 (0,0)：灯塔 13×18×28
 *   · 四角 (±37,±37)：守卫塔 7×7×27（退线 5 格）
 *   · 北边 z=-28：兵营 x=-14、箭术场 x=+16（各 26×12）
 *   · 南边 z=+28：武学院 x=-14、马厩 x=+14
 *   · 东边 x=+32：城门楼 **o=1 变体**（6×18，贴东缘）—— 旋转已在烘焙期做完，
 *     故槽位 orient=0（运行期零旋转逻辑，红线 3）。
 *   · 西边 x=-32：兵营塔 11×11
 *
 * ⚠️ 顺序确定性：`computeDesertCampPlacements` 按此顺序输出，光栅化后写胜的顺序也由此定。
 */
export const DESERT_CAMP_SLOTS = Object.freeze([
  Object.freeze({ key: 'campLighthouse', dx: 0, dz: 0, orient: 0, role: 'center' }),
  Object.freeze({ key: 'campGuardTower', dx: -37, dz: -37, orient: 0, role: 'corner' }),
  Object.freeze({ key: 'campGuardTower', dx: 37, dz: -37, orient: 0, role: 'corner' }),
  Object.freeze({ key: 'campGuardTower', dx: -37, dz: 37, orient: 0, role: 'corner' }),
  Object.freeze({ key: 'campGuardTower', dx: 37, dz: 37, orient: 0, role: 'corner' }),
  Object.freeze({ key: 'campBarracks', dx: -14, dz: -28, orient: 0, role: 'ring' }),
  Object.freeze({ key: 'campArchery', dx: 16, dz: -28, orient: 0, role: 'ring' }),
  Object.freeze({ key: 'campCombatAcademy', dx: -14, dz: 28, orient: 0, role: 'ring' }),
  Object.freeze({ key: 'campStable', dx: 14, dz: 28, orient: 0, role: 'ring' }),
  Object.freeze({ key: 'campGatehouseO1', dx: 32, dz: 0, orient: 0, role: 'ring' }),
  Object.freeze({ key: 'campBarracksTower', dx: -32, dz: 0, orient: 0, role: 'ring' }),
]);

/**
 * 一件产物在给定朝向下的**精确 bbox**（相对自身 anchor）。
 * 用真实 `rotateOffset` 变换四个角点取包围盒 —— 不假设宽高互换。
 */
export function rotatedBBox(key, orient) {
  const b = DESERT_CAMP_BBOX[key];
  if (!b) throw new Error(`未知建筑 key：${key}（补 DESERT_CAMP_BBOX）`);
  let loX = Infinity, hiX = -Infinity, loZ = Infinity, hiZ = -Infinity;
  for (const x of [b.loX, b.hiX]) {
    for (const z of [b.loZ, b.hiZ]) {
      const [rx, , rz] = rotateOffset(x, 0, z, orient);
      if (rx < loX) loX = rx; if (rx > hiX) hiX = rx;
      if (rz < loZ) loZ = rz; if (rz > hiZ) hiZ = rz;
    }
  }
  return { loX, hiX, loZ, hiZ };
}

/**
 * 11 座的世界落位 + 精确 bbox。
 *
 * `floorY` 全部取 `anchor.floorY` —— 台地已把内圈削平到那个高度（Task 2），
 * 故建筑贴地层（产物 y=1）落在 `floorY` 上。
 * ⚠️ **不用逐件探地**：那会让建筑随原始地形起伏，而台地已经整平了。
 *
 * @param {{wx:number, wz:number, floorY:number}|null} anchor
 * @returns {Array<{type:string, wx:number, wz:number, floorY:number, orient:number,
 *                  loX:number, hiX:number, loZ:number, hiZ:number, role:string}>}
 */
export function computeDesertCampPlacements(anchor) {
  if (!anchor) return [];
  return DESERT_CAMP_SLOTS.map((s) => {
    const b = rotatedBBox(s.key, s.orient);
    const wx = anchor.wx + s.dx, wz = anchor.wz + s.dz;
    return {
      type: s.key, wx, wz, floorY: anchor.floorY, orient: s.orient, role: s.role,
      loX: wx + b.loX, hiX: wx + b.hiX, loZ: wz + b.loZ, hiZ: wz + b.hiZ,
    };
  });
}

/**
 * 布局自检：两两不重叠 + 全在营地内。
 *
 * ⚠️ **AABB 分离判据**：两个盒子不重叠 ⟺ **至少一个轴**分离
 * （`gapX > 0 || gapZ > 0`）。写成「两个轴都要分离」会把正常的斜对角相邻误判成重叠。
 * 这里用 `gap = max(gapX, gapZ)`，`gap < 0` 即重叠。
 *
 * @returns {{ok:boolean, problems:string[]}}
 */
export function desertCampPlacementsValid(placements) {
  const problems = [];
  if (!placements.length) return { ok: true, problems };
  // 营地边界从第一座反推（所有座共用同一 anchor）
  const a = placements[0];
  const cx = a.wx - DESERT_CAMP_SLOTS[0].dx;
  const cz = a.wz - DESERT_CAMP_SLOTS[0].dz;
  for (const b of placements) {
    if (b.loX < cx - DESERT_CAMP_HALF || b.hiX > cx + DESERT_CAMP_HALF
      || b.loZ < cz - DESERT_CAMP_HALF || b.hiZ > cz + DESERT_CAMP_HALF) {
      problems.push(`${b.type} 超界：x[${b.loX},${b.hiX}] z[${b.loZ},${b.hiZ}]`
        + ` 超出营地 ±${DESERT_CAMP_HALF}`);
    }
  }
  for (let i = 0; i < placements.length; i++) {
    for (let j = i + 1; j < placements.length; j++) {
      const A = placements[i], B = placements[j];
      const gapX = Math.max(A.loX - B.hiX, B.loX - A.hiX);
      const gapZ = Math.max(A.loZ - B.hiZ, B.loZ - A.hiZ);
      if (Math.max(gapX, gapZ) < 0) {
        problems.push(`${A.type}#${i} 与 ${B.type}#${j} 重叠（gapX=${gapX} gapZ=${gapZ}）`);
      }
    }
  }
  return { ok: problems.length === 0, problems };
}
/**
 * 逐格判「这一格是否被 11 座建筑真占」（**唯一权威**）。
 *
 * ⚠️ **用户裁定：逐格判占位，不是列级** —— 列级 (x,z) 判据会把矮墙上方的空气也禁写、
 * 把树冠垂直切断。本函数用精确 bbox 逐格判，建筑之外的空地照常长植被。
 *
 * ⚠️ 这是 (x,z) 平面判据而不是三维：11 座都是**落地建筑**（产物 y=1 贴地），
 * 它们的占地在平面上就是投影 footprint。空地长的是**单格植物**（cactus/dead_bush，
 * 高度 ≤3 格），不会伸进建筑内部 ⇒ 平面判据足够。
 * 若将来加悬空结构（挑台/廊桥），必须改成三维判据并重新评估。
 *
 * @param {number} wx @param {number} wz
 * @param {Array<{loX:number,hiX:number,loZ:number,hiZ:number}>} placements
 */
export function inDesertCampBuilding(wx, wz, placements) {
  for (const p of placements) {
    if (wx >= p.loX && wx <= p.hiX && wz >= p.loZ && wz <= p.hiZ) return true;
  }
  return false;
}
