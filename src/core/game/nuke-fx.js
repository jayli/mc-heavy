// src/core/game/nuke-fx.js — nuke-fx 领域方法（逐字拆自 core/game.js）。
// 混入方式：game.js 末尾 mixinClassMethods(Game.prototype, nukeFxMethods)。

import { WEAPON_HITTABLE_TYPES } from '../../entities/entity-types.js';
import { FIREWORK_BURST_SOUND, FIREWORK_LAUNCH_SOUND, SOUND_VOLUMES } from '../../render/audio-config.js';
import { NUKE, NUKE_AUDIO, NUKE_BLOCK_NAME, damageAt } from '../../voxel/nuke.js';
import { toggleDoor } from '../../voxel/door-state.js';

export const nukeFxMethods = {
  // ---------------------------------------------------------------- 核弹（2026-12-22）

  /**
 * 点燃一格核弹 —— **唯一公开入口**（三条点燃路径都落到这里）。
 *
 * 路径：① 徒手单击（`Player._armDigBegin` / `_digInteract`）；② 枪击命中
 * （`WeaponController._fireHitscan`）；③ 被爆炸波及（`_applyExplosion` 的 5×5×5 扫描）。
 *
 * @param {number} x @param {number} y @param {number} z
 * @returns {boolean} 该格是 nuke 且不在引信中 ⇒ true；否则 false（**不重置**已有计时）
 */
  igniteNuke(x, y, z) {
  if (!this.nuke) return false;
  return this.nuke.ignite(x, y, z, performance.now());
  },

  /**
 * 每帧推进引信与分帧破坏（`this.nuke` 缺省 ⇒ 静默）。
 * @param {number} nowMs `performance.now()` 基准
 */
  _updateNuke(nowMs) {
  if (!this.nuke) return;
  this.nuke.update(nowMs);
  // 引信红闪同步（2026-12-22）—— **必须在 `update` 之后**：到期引爆会在
  // `update` 里把 fuse 删掉，先同步会让已爆的格多闪一帧（空中留红方块）。
  this._syncNukeFuseFlash(nowMs);
  },

  /**
 * 把引信表同步给红闪叠加层。
 *
 * ⚠️ **只喂「仍是 nuke」的引信**：引信期间该格可能被别的爆炸删掉（数据层
 * 到期不重验方块，与 TNT 同口径），但红闪不得在空气上留一个幽灵红壳。
 *
 * @param {number} nowMs
 */
  _syncNukeFuseFlash(nowMs) {
  if (!this.nukeFuseFlash) return;
  const fuses = this.nuke.fuseList();
  if (fuses.length === 0) {
    // 空引信表走快路径（绝大多数帧）—— sync([]) 会清掉残留槽
    if (this.nukeFuseFlash.activeCount() > 0) this.nukeFuseFlash.sync([], nowMs);
    return;
  }
  const nukeId = this.registry.idOf(NUKE_BLOCK_NAME);
  const live = [];
  for (const f of fuses) {
    if (this.world.getBlockId(f.x, f.y, f.z) === nukeId) live.push(f);
  }
  this.nukeFuseFlash.sync(live, nowMs);
  },

  /**
 * 引信滴答音（由疏变密，音量随进度从 min 升到 max）。
 * @param {number} x @param {number} y @param {number} z @param {number} progress 0..1
 */
  _onNukeTick(x, y, z, progress) {
  void x; void y; void z;   // 非空间音，坐标不入参（与 `_onFireworkLaunch` 同口径）
  const vol = NUKE_AUDIO.tickVolumeMin
    + (NUKE_AUDIO.tickVolumeMax - NUKE_AUDIO.tickVolumeMin) * progress;
  this.audioManager?.play(NUKE_AUDIO.tick, vol);
  },

  /**
 * 引爆结算 —— **装配层**（数据层交给 `this.nuke.detonateNow()`）。
 *
 * 职责单向：数据层做 self-removal / 收集破坏清单 / 登记 blast / 点燃 chained；
 * 本方法只做 ④ 特效与 ⑤ 伤害 / 矿车 / 震屏 / 音效。**两边都做就是两份权威。**
 *
 * 全部在引爆帧一次性结算，**无遮挡判定**（与 TNT 同口径）。
 *
 * @param {number} x @param {number} y @param {number} z @param {number} nowMs
 */
  _detonateNuke(x, y, z, nowMs) {
  const res = this.nuke.detonateNow(x, y, z, nowMs);
  const [bx, by, bz] = res.center;
  // 爆心取**块中心**（特效/伤害/震屏共用这一个点）
  const cx = bx + 0.5, cy = by + 0.5, cz = bz + 0.5;

  // ④ 特效（Task 5 的 NukeFxRenderer；缺省时静默）
  this.nukeFx?.detonate([cx, cy, cz], nowMs);

  // ⑤a 玩家伤害：身体中心取 `physics.aabb()` 的 (minY + maxY) / 2（不另写字面量高度）
  const box = this.player?.physics?.aabb?.();
  if (box) {
    const px = (box.minX + box.maxX) / 2;
    const py = (box.minY + box.maxY) / 2;
    const pz = (box.minZ + box.maxZ) / 2;
    const dmg = damageAt(Math.hypot(px - cx, py - cy, pz - cz));
    if (dmg > 0) this._damagePlayer(dmg, nowMs);
  }

  // ⑤b 实体伤害：☠️ **必须快照** —— `entities()` 返回活迭代器，而 `damageEntity` 致死
  //    会 despawn（改底层 Map）。实测：删「当前项」时活迭代器不漏，但删「尚未访问的项」
  //    时会漏（4 个实体只访问到 a,d）。既有四处（`_cinderBlast` / `_damageEntitiesInRadius`
  //    / `_updateCinders` / `_updateFireballs`）都是 `[...entities()]`。
  if (this.entities) {
    for (const entity of [...this.entities.entities()]) {
      if (!WEAPON_HITTABLE_TYPES.includes(entity.type)) continue;
      const [ex, ey, ez] = this.entityBodyCenter(entity);
      const dmg = damageAt(Math.hypot(ex - cx, ey - cy, ez - cz));
      if (dmg > 0) this.damageEntity(entity.id, dmg, nowMs);
    }
  }

  // ⑤c 矿车（不掉落）
  this.minecarts?.destroyInRadius([bx, by, bz], NUKE.radius);

  // ⑤d 震屏：trauma = clamp01(1 − d/shakeRadius)（**仓库没有导出的 `clamp01`**，内联）
  const cam = this.camera?.position?.toArray?.();
  if (cam) {
    const d = Math.hypot(cam[0] - cx, cam[1] - cy, cam[2] - cz);
    this.shake(Math.max(0, Math.min(1, 1 - d / NUKE.shakeRadius)));
  }

  // ⑤e 音效（用户 2026-12-23：「核弹爆炸的时候的音效，改用 nuke-exp.mp3」）
  // 唯一一声：`NUKE_AUDIO.explosion`（= `nuke-exp`，8.1s 自带低频长尾）。
  // 🕓 2026-12-22 首版是 `explosion` + `rain_thunder` 两层叠加（旧素材只 1.93s，
  //   靠远雷补底噪）；新素材自己就是 8.1s 的低频长尾 ⇒ 不再叠那层远雷。
  this.audioManager?.play(NUKE_AUDIO.explosion, NUKE_AUDIO.explosionVolume);
  },

  /**
 * 雨声循环接续（v2.51）。
 *
 * 用户 2026-11-04：「增加雨声（rain.mp3）… 其中雨声只有在下雨的时候才播放」。
 * 判据 = `weather.intensity`（**含过渡期**，`WeatherState.isRaining` 同一口径）→
 * 强度直接当音量：淡入淡出与天气状态机同步，无雨时 `intensity === 0` → `stopLoop`。
 * 音量上限 0.2 = mc-lite `Game.js:719` 的 `playSound('rain', 0.2, true)`
 * （常量在 `RAIN.SOUND_VOLUME`，单一权威）。
 *
 * 每帧调用：`playLoop` 同名已在播时只改音量（不重启），`stopLoop` 幂等 ——
 * 因此常态成本就是两次 Map 查询。
 */
  /**
 * 烟花方块：发射节拍 + 火箭升空 + 碰撞/到高爆炸 + **两个音效**。
 *
 * 用户 2026-12-06：「给烟花加上声音特效，发射的时候的声音：firework-fire.mp3，
 * 爆炸音效：firework-boom.mp3」。
 *
 * ⚠️ **为什么音效接线留在装配层而不是 `FireworkSystem`**：该类是主线程装配件但也
 *   拿不到 `AudioManager`（它构造时音频还没建完），而且音效是纯表现层关注点 ——
 *   与焰魔起手音 / 士兵开火音同一分工（`core/` 层接，子系统只发意图）。
 * ⚠️ **不得把发射音接在 `onTrail` 上**：尾迹要等火箭飞出 `trailSpacing` 格才第一次
 *   被调，声音会比本体晚几帧（且延迟随帧率变）。`onLaunch` 就是为这一帧存在的。
 * @param {number} nowMs `performance.now()` 基准 @param {number} dt 秒
 */
  _updateFireworks(nowMs, dt) {
  this.fireworks?.update(nowMs, dt);
  },

  /**
 * 开关引线通电网络（2026-12-16）：每帧结算 dirty + 消费上升沿 TNT / arm 末端。
 *
 * 顺序：先 `resolveDirty()`（写引线 off/on、烟花 turnOn/turnOff、把上升沿 TNT
 * 入队 `pendingTntDetonations`、arm 末端入队 `pendingArmHits`），再逐项消费：
 * TNT 走 `explodeTnt`（自带去重），arm 走 `igniteNuke` / `toggleDoor` /
 * `minecarts.activate`（与徒手单击同一批入口）。
 */
  _updatePower() {
  if (!this.power) return;
  this.power.resolveDirty();
  for (const [tx, ty, tz] of this.power.pendingTntDetonations) {
    this.explodeTnt(tx, ty, tz);
  }
  this.power.pendingTntDetonations.length = 0;
  // arm 型末端（2026-12-27）：上升沿模拟一次手臂击打（不播挥臂动画）。
  // 与徒手单击落到同一批服务入口：nuke→igniteNuke / 门→toggleDoor / 矿车→activate。
  const armHits = this.power.pendingArmHits;
  if (armHits) {
    for (const hit of armHits) {
      if (hit.kind === 'nuke') this.igniteNuke(hit.x, hit.y, hit.z);
      else if (hit.kind === 'door') toggleDoor(this.world, this.registry, this.editor, hit.x, hit.y, hit.z);
      else if (hit.kind === 'minecart') this.minecarts?.activate(hit.id, false);
    }
    armHits.length = 0;
  }
  },

  /**
 * 烟花**发射**瞬间的音效（用户 2026-12-06：「发射的时候的声音：firework-fire.mp3」）。
 *
 * ⚠️ **不是空间音**：`AudioManager` 没有 `PannerNode`，所有音效都是全向同响。
 *   烟花在远处炸时声音不会衰减 —— 这是与全仓其它音效一致的口径，不另开一条。
 * ⚠️ **音量走 `SOUND_VOLUMES`**（红线 1）：调音量只改那张表，不动本文件。
 * @param {number} x @param {number} y @param {number} z 发射格
 */
  _onFireworkLaunch(x, y, z) {
  void x; void y; void z;   // 非空间音，坐标不入参（留给将来做衰减时接）
  this.audioManager?.play(FIREWORK_LAUNCH_SOUND, SOUND_VOLUMES[FIREWORK_LAUNCH_SOUND]);
  },

  /**
 * 烟花**燃爆**的粒子 + 音效（用户 2026-12-06：「爆炸音效：firework-boom.mp3」）。
 *
 * ⚠️ **粒子与音效在这里同一个入口**：拆成两个回调的形态是「将来加一种花型忘了接音」，
 *   而燃放看起来完全正常。
 * @param {number} x @param {number} y @param {number} z 爆心
 * @param {string} type 花型 @param {readonly [number[], number[]]} pair 颜料对
 */
  _onFireworkBurst(x, y, z, type, pair) {
  this.fireworkRenderer?.burst(x, y, z, type, pair);
  this.audioManager?.play(FIREWORK_BURST_SOUND, SOUND_VOLUMES[FIREWORK_BURST_SOUND]);
  },
};
