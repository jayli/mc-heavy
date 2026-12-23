// src/player/weapons/frost-dart.js — 战锤蓄力大招「飞冰」的几何与扫描纯函数（2026-12-23）
//
// **无 three、无 DOM**（与 `storm-lance.js` / `cinder-fall.js` 同口径）：controller、
// 装配层与浏览器内单测都能直接驱动。渲染层只消费本模块算出的 `origin/target/length/normal`，
// 不自己再推一遍（红线 1）。
//
// ## 方案：松手瞬间算定落点（直线），视觉沿直线飞过去
//
// 用户 2026-12-23 选定的方案 A：不新增实体类型与逐帧碰撞 —— 松手帧用**唯一那条**
// `raycastVoxel`（红线 6）+ `entities.raycastAll` 算出直线上的第一碰撞点，命中的
// **最近一个**实体当场扣血（`Game._frostDartSweep`），渲染器让飞冰飞到落点播冰爆。
// 与剑的 Storm Lance 同一口径（它也是松手帧结算、闪电视觉稍后到达）。
import { raycastVoxel } from '../raycast.js';
import { CHARGE_EPS } from './storm-lance.js';

/**
 * 飞冰的射线起点与方向（不含遮挡）。
 *
 * `origin` = 相机位置 + right·handOffset[0] + up·handOffset[1] + forward·handOffset[2]，
 * 读作「从锤头前方射出」。与剑同一手点（`handOffset` 同值，catalog 各自一份但同口径）。
 *
 * @param {{origin:number[], forward:number[], right:number[], up:number[]}} aim
 * @param {{range:number, handOffset:number[]}} cfg
 * @returns {{origin:number[], target:number[], length:number}}
 */
export function frostDartAxis(aim, cfg) {
  const [hr, hu, hf] = cfg.handOffset;
  const o = aim.origin, f = aim.forward, r = aim.right, u = aim.up;
  const origin = [
    o[0] + r[0] * hr + u[0] * hu + f[0] * hf,
    o[1] + r[1] * hr + u[1] * hu + f[1] * hf,
    o[2] + r[2] * hr + u[2] * hu + f[2] * hf,
  ];
  const target = [
    origin[0] + f[0] * cfg.range,
    origin[1] + f[1] * cfg.range,
    origin[2] + f[2] * cfg.range,
  ];
  return { origin, target, length: cfg.range };
}

/**
 * 落点下方的地面高度（纯函数）：从 (x, y, z) 所在列向下扫到第一个实心/非水方块，返回其顶面 y。
 *
 * 用途：命中地面霜封星盘与碎冰反弹的地面基准。**扫描深度内找不到地面返回 null**
 *（高空/空气中命中 ⇒ 渲染层不画地面星盘，避免一面悬空盘）。
 *
 * @param {object} world 只需 `getBlockId(x,y,z)` 与 `registry.idOf('water')`
 * @param {number[]} at 落点世界坐标
 * @param {number} [maxDrop=12] 最多向下扫多少格
 * @returns {number|null}
 */
export function frostDartGroundY(world, at, maxDrop = 12) {
  if (!world || typeof world.getBlockId !== 'function' || !Array.isArray(at)) return null;
  const solidTable = world.registry?.solidTable;
  const waterId = world.registry?.idOf ? world.registry.idOf('water') : -1;
  const bx = Math.floor(at[0]);
  const bz = Math.floor(at[2]);
  const top = Math.floor(at[1] + 1e-6);
  for (let d = 0; d <= maxDrop; d++) {
    const y = top - d;
    const id = world.getBlockId(bx, y, bz);
    // 只认实心方块（花草/藤蔓/轨迹等 solid:false 不算地面，否则星盘会悬在花顶上）
    const solid = solidTable ? solidTable[id] === 1 : (id !== 0 && id !== waterId);
    if (solid) return y + 1;
  }
  return null;
}

/**
 * 直线扫描：方块（唯一 DDA）与实体（`entities.raycastAll`）取最近者截断。
 *
 * 口径（与武器既有遮挡口径一致）：
 *   · 方块遮挡走 `raycastVoxel` 的**只看实心**判据（`registry.solidTable[id] === 1`）——
 *     与 Cinder 岩石 / 飞龙火球同口径；花草/藤蔓/轨迹/火把/梯子等 `solid:false` 装饰件
 *     不挡飞冰（2026-12-23 实玩报障：默认判据把 short_grass 当遮挡，草地上打小动物
 *     全变撞草 ⇒ 动物不掉血）；玻璃 `solid:true` 仍然挡；
 *   · 实体只取**最近一个**（用户选定「单体扣 50」），predicate 由调用方给
 *     （装配层传 `WEAPON_HITTABLE_TYPES`）；
 *   · 实体距离**严格小于**方块距离才算实体命中（相等按方块优先）；
 *   · 落点恒在轴线上 `origin + forward·length`；`normal` 只来自方块命中。
 *
 * @param {{world:object, entities:{raycastAll:Function}|null,
 *          isHittable?:(entity:object)=>boolean, aim:object, cfg:object}} p
 * @returns {{origin:number[], target:number[], length:number,
 *            impactKind:'entity'|'block'|'air',
 *            hits:Array<{id:string,type:string,dist:number}>, normal:number[]|null,
 *            groundY:number|null}}
 */
export function frostDartSweep({ world, entities, isHittable, aim, cfg }) {
  const axis = frostDartAxis(aim, cfg);
  const f = aim.forward;
  const block = raycastVoxel(world, axis.origin, f, cfg.range,
    (id) => world.registry?.solidTable?.[id] === 1);
  const blockDist = block.hit ? block.dist : Infinity;
  const reach = Math.min(cfg.range, blockDist);

  let nearest = null;
  if (entities && typeof entities.raycastAll === 'function' && reach > 0) {
    const hittable = isHittable ?? ((entity) => entity.type === 'zombie');
    const hits = entities.raycastAll(axis.origin, f, reach, hittable);
    if (hits.length > 0 && hits[0].dist < blockDist) {
      nearest = { id: hits[0].id, type: hits[0].type, dist: hits[0].dist };
    }
  }

  let length = cfg.range;
  let impactKind = 'air';
  let normal = null;
  if (nearest) {
    length = nearest.dist;
    impactKind = 'entity';
  } else if (block.hit) {
    length = blockDist;
    impactKind = 'block';
    normal = Array.isArray(block.normal) ? [...block.normal] : null;
  }

  return {
    origin: axis.origin,
    target: [
      axis.origin[0] + f[0] * length,
      axis.origin[1] + f[1] * length,
      axis.origin[2] + f[2] * length,
    ],
    length,
    impactKind,
    hits: nearest ? [nearest] : [],
    normal,
    groundY: frostDartGroundY(world, [
      axis.origin[0] + f[0] * length,
      axis.origin[1] + f[1] * length,
      axis.origin[2] + f[2] * length,
    ]),
  };
}

/**
 * 飞冰的松手阶段门（纯函数）—— **越过静默期即可发**（与剑「进入第 2 秒就能发」同口径）。
 *
 * 剑有 `cinderFall` 第二段，阶段由 `chargeStageAt` 三态分流；战锤只有一段，
 * 故这里只判「是否已进入可发射窗口」：`elapsed + EPS >= chargeDelaySeconds`。
 * 边界容差沿用 `CHARGE_EPS`（与 controller 的跨越标志同侧，防 dt 累积误差分裂）。
 *
 * @param {number} elapsedSeconds 自按下左键起的秒数
 * @param {{chargeDelaySeconds:number, chargeSeconds:number}} cfg
 * @returns {'none'|'lance'}
 */
export function frostDartChargeStage(elapsedSeconds, cfg) {
  if (!Number.isFinite(elapsedSeconds)) return 'none';
  const first = Number.isFinite(cfg?.chargeSeconds) && cfg.chargeSeconds > 0 ? cfg.chargeSeconds : 0;
  if (!(first > 0)) return 'none';
  const delay = Number.isFinite(cfg?.chargeDelaySeconds) && cfg.chargeDelaySeconds >= 0
    ? cfg.chargeDelaySeconds : 0;
  return elapsedSeconds + CHARGE_EPS >= delay ? 'lance' : 'none';
}
