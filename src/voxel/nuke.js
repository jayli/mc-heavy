// src/voxel/nuke.js — 核弹方块的常量与同构纯函数
//
// **同构纯函数，无 three / 无 DOM**（Worker 同构层，`check:arch` 守）。
//
// ## 唯一权威（红线 1）
//
// 本文件的 `NUKE` / `NUKE_AUDIO` 是**核弹全部数值口径的唯一权威**：渲染层
// （`render/nuke-fx-config.js`）、装配层（`core/nuke-system.js` / `core/game.js`）与
// 测试都从这里读，**不得另写字面量**。改数只改这里，不动结构。
//
// ## 设计稿
//
// `docs/superpowers/specs/2026-12-21-nuke-block-and-explosion-design.md` §2。

import { WORLD_MIN_Y, WORLD_MAX_Y, COLUMN_SIZE, blockIndex } from './constants.js';

/**
 * 核弹的全部数值口径（冻结）。
 *
 * - `radius` 水平破坏半径（格）；`upRatio` / `downRatio` ⇒ 竖向半径 = `radius × ratio`
 *   （向上 19.2、向下 13.2 —— **碗形坑**，不是圆柱）。
 * - `fuseMs` 引信时长；`blastDurationMs` 破坏前沿扩张总时长。
 * - `damageMax` / `damageInner` / `damageRadius` ⇒ 伤害三段（内半径满伤害，线性衰减到外半径）。
 * - `shakeRadius` 镜头震动影响半径。
 *
 * ⚠️ `damageMax = 150` 的取值依据：普通单位血量 100（丧尸 / 士兵）/ 20（苦力怕）/ 8~10
 * （被动生物）⇒ 中心伤害 ≥100 才能在地面中心清掉它们；Boss（2000~3500）只受重创；
 * 玩家满血 40 被中心命中即归 0（不死亡，只红闪）。
 */
export const NUKE = Object.freeze({
  radius: 24,
  upRatio: 0.8,
  downRatio: 0.55,
  fuseMs: 5000,
  blastDurationMs: 1600,
  damageMax: 150,
  damageInner: 6,
  damageRadius: 24,
  shakeRadius: 64,
  /**
   * 每帧**破坏清单收集**的时间预算（ms，`NukeSystem.update` 用）。
   *
   * 多枚核弹同帧到期时，每枚的 `collectBlastCells` 在满石头 R=24 下实测 ≈ 2.3ms
   * ⇒ 32 枚同帧实测 **74~83ms** 的主线程尖峰（引爆帧掉帧的直接原因）。
   * 超过本预算的收集排到后续帧逐枚摊开（**每帧至少一枚**，防极慢机器上不收敛）。
   * ⇒ 玩家只看到「其余几枚晚半拍开始掉方块」；破坏、特效、伤害的时序不变。
   */
  collectBudgetMs: 2,
});

/**
 * 引信滴答与引爆音效（**全部用库内现成素材，零烘焙**）。
 *
 * `explosion` = `nuke-exp`（用户 2026-12-23 指定的 `assets/sounds/nuke-exp.mp3`，8.10s）；
 * `tick`（`single-touch`）= 手臂挥动的敲击音（单声道、素材约 101ms）。
 *
 * 🕓 2026-12-22 首版是 `explosion` + `rain_thunder` 两层叠加（旧素材只 1.93s，靠远雷
 * 补低频长尾）；新素材自带 8.1s 长尾（ebur128 实测 −9.6 LUFS，120Hz 以下能量占绝对主体）
 * ⇒ 只播一声，不再叠 `rain_thunder`（否则多一份 6.4s 的远雷）。
 *
 * ⚠️ `nuke-exp` 这个 id 进 `SOUND_IDS` 走 `audio-config.js` 的 `NUKE_AUDIO.explosion`
 *（**不另写一份字面量** —— 红线 1）。
 * ⚠️ 音量常量放这里而**不进** `SOUND_VOLUMES` —— 与 `storm-rain` 在调用方传
 * `STORM_AUDIO.thunderVolume` 同一手法（`SOUND_VOLUMES` 本来就不含 `rain_thunder`）。
 */
export const NUKE_AUDIO = Object.freeze({
  explosion: 'nuke-exp',
  explosionVolume: 0.9,
  tick: 'single-touch',
  tickVolumeMin: 0.35,
  tickVolumeMax: 0.6,
});

/** 方块名（`blocks-data.js` 的声明名；装配层用它取 id，不写字面量） */
export const NUKE_BLOCK_NAME = 'nuke';

/**
 * 归一化椭球半径：`r ≤ 1` 在破坏范围内，`r > 1` 越界。
 *
 * `Ry` **上下不对称**（向上 `R × upRatio`、向下 `R × downRatio`）⇒ 碗形坑。
 * @param {number} dx @param {number} dy @param {number} dz
 * @returns {number}
 */
export function ellipsoidRadius(dx, dy, dz) {
  const R = NUKE.radius;
  const Ry = dy >= 0 ? R * NUKE.upRatio : R * NUKE.downRatio;
  return Math.sqrt((dx * dx + dz * dz) / (R * R) + (dy * dy) / (Ry * Ry));
}

/**
 * 破坏前沿（归一化半径）随时间的推进：`1 − (1 − t)²`（outQuad）。
 *
 * 前 20% 时间冲掉 **36%** 半径（`1 − 0.8² = 0.36`）、前 50% 冲掉 **75%** ——
 * 「冲击力」来自向外加速的扩张曲线。
 * ⚠️ **不是 outQuint**（那是 cinder 爆壳用的，前 20% 冲掉 67%）。
 * @param {number} t 进度（钳到 `[0, 1]`）
 * @returns {number} 归一化前沿半径 `[0, 1]`
 */
export function blastFront(t) {
  const c = t <= 0 ? 0 : (t >= 1 ? 1 : t);
  return 1 - (1 - c) * (1 - c);
}

/**
 * 引信滴答时刻表（毫秒，严格递增，全部 `< fuseMs`）。
 *
 * `t < 0.6 × fuseMs` 时每 1000ms 一响；之后间隔 `max(80, (fuseMs − t) × 0.25)` ⇒
 * 由疏变密。末段间隔 80ms 短于素材时长（101ms），`AudioManager` 的单声道 `cap===1`
 * 路径会 `stop` 后重播 —— 听感是急促哒哒，刻意接受。
 *
 * @param {number} [fuseMs]
 * @returns {number[]}
 */
export function fuseTickSchedule(fuseMs = NUKE.fuseMs) {
  const out = [];
  let t = 0;
  // 上界保护：步长恒 ≥ 80 ⇒ 最多 ~63 项；再加一道硬闸防「fuseMs 传 0/负数」时死循环
  for (let guard = 0; guard < 4096; guard++) {
    if (!(t < fuseMs)) break;
    out.push(t);
    if (t < 0.6 * fuseMs) t += 1000;
    else t += Math.max(80, (fuseMs - t) * 0.25);
  }
  return out;
}

/**
 * 距离 → 伤害（三段）：`d ≤ damageInner` 满伤害，`damageInner < d < damageRadius` 线性
 * 衰减到 0，`d ≥ damageRadius` 为 0。无遮挡判定（与 TNT 同口径）。
 * @param {number} distance
 * @returns {number}
 */
export function damageAt(distance) {
  if (distance <= NUKE.damageInner) return NUKE.damageMax;
  if (distance >= NUKE.damageRadius) return 0;
  return NUKE.damageMax * (1 - (distance - NUKE.damageInner) / (NUKE.damageRadius - NUKE.damageInner));
}

/**
 * 收集破坏清单 —— **引爆帧的快照**。
 *
 * 之后在球壳内新放置的方块不在清单里，不会被删；分帧期间某列被卸载时
 * `editor.setBlocks` 对那格返回 `column-missing` 跳过（不报错、不重试）。
 *
 * ## 过滤口径
 *
 * - `id === 0`（空气）跳过；
 * - `registry.isIndestructible(id)` 跳过（基岩 / 创造台等保留）；
 * - `water` / `swamp_water` 跳过（不炸水：避免海岸炸穿后与海面平面错位）；
 * - `nuke` **不入删除列表**，进 `chained`（被引爆的核弹，走 5 秒引信）；
 * - ⚠️ `lava` **不跳过** —— 它是 `solid:true` 的自发光方块（不是流体），核弹会把它炸掉
 *   （有意；它只出现在结构里，不会因炸掉而与水体平面错位）。
 *
 * ## 只处理 `state === 'ready'` 的列
 *
 * 未加载 / 生成中的列保持原样（设计稿 §4.4 的非目标）。
 *
 * @param {{world: import('./world-data.js').WorldData,
 *          registry: ReturnType<import('./block-registry.js').createRegistry>,
 *          center: number[]}} p
 * @returns {{cells: Array<{x:number,y:number,z:number,r:number}>,
 *            chained: Array<{x:number,y:number,z:number}>}}
 */
export function collectBlastCells({ world, registry, center }) {
  const [cx0, cy, cz0] = center;
  const R = NUKE.radius;
  const airId = registry.idOf('air');
  const waterId = registry.idOf('water');
  const swampWaterId = registry.idOf('swamp_water');
  const nukeId = registry.idOf(NUKE_BLOCK_NAME);

  const yLo = Math.max(WORLD_MIN_Y, cy - Math.ceil(R * NUKE.downRatio));
  const yHi = Math.min(WORLD_MAX_Y - 1, cy + Math.ceil(R * NUKE.upRatio));

  const cxMin = Math.floor((cx0 - R) / COLUMN_SIZE);
  const cxMax = Math.floor((cx0 + R) / COLUMN_SIZE);
  const czMin = Math.floor((cz0 - R) / COLUMN_SIZE);
  const czMax = Math.floor((cz0 + R) / COLUMN_SIZE);

  const cells = [];
  const chained = [];

  for (let cx = cxMin; cx <= cxMax; cx++) {
    const bx0 = cx * COLUMN_SIZE;
    const x0 = Math.max(cx0 - R, bx0);
    const x1 = Math.min(cx0 + R, bx0 + COLUMN_SIZE - 1);
    if (x0 > x1) continue;
    for (let cz = czMin; cz <= czMax; cz++) {
      const bz0 = cz * COLUMN_SIZE;
      const z0 = Math.max(cz0 - R, bz0);
      const z1 = Math.min(cz0 + R, bz0 + COLUMN_SIZE - 1);
      if (z0 > z1) continue;
      const col = world.getColumn(cx, cz);
      // 只处理 ready 的列 —— 未加载 / 生成中的列保持原样
      if (!col || col.state !== 'ready') continue;
      const blocks = col.blocks;
      for (let y = yLo; y <= yHi; y++) {
        const dy = y - cy;
        for (let x = x0; x <= x1; x++) {
          const dx = x - cx0;
          const lx = x - bx0;
          for (let z = z0; z <= z1; z++) {
            const dz = z - cz0;
            const r = ellipsoidRadius(dx, dy, dz);
            if (r > 1) continue;
            const id = blocks[blockIndex(lx, y, z - bz0)];
            if (id === airId || id === 0) continue;
            if (registry.isIndestructible(id)) continue;
            if (id === waterId || id === swampWaterId) continue;
            if (id === nukeId) { chained.push({ x, y, z }); continue; }
            cells.push({ x, y, z, r });
          }
        }
      }
    }
  }

  // 按 r 升序。
  // ⚠️ **必须桶内再 sort**：纯桶排序只有桶粒度有序（桶内按收集序 = 列循环序），
  //   而分帧破坏的游标语义是「cells[cursor] 中 r <= front 的**连续段**」——
  //   桶内乱序会让外圈格先于内圈格被删（破坏前沿在时间上不单调）。
  //   实测（满石头 R=24 / 39005 格 / 30 轮均值）：纯桶 1.24ms → 桶+桶内 sort 5.03ms，
  //   仍在引爆帧收集 ≤ 20ms 的验收门内。
  const BUCKETS = 64;
  const buckets = Array.from({ length: BUCKETS }, () => []);
  for (const c of cells) {
    const b = Math.min(BUCKETS - 1, Math.floor(c.r * BUCKETS));
    buckets[b].push(c);
  }
  const sorted = [];
  for (const b of buckets) {
    if (b.length > 1) b.sort((p, q) => p.r - q.r);
    for (const c of b) sorted.push(c);
  }
  return { cells: sorted, chained };
}
