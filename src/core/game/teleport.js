// src/core/game/teleport.js — 瞬移 / 标记 / 位置落盘（拆自 core/game.js）。
//
// ⚠️ `SHALLOW_TARN_TELEPORT_OFFSET` 是**模块求值期计算**的常量，必须与它的消费方同文件：
// 留在 game.js 而这里反向 import 会 TDZ（Cannot access ... before initialization）。

import { nativeBiomeOf } from '../../gen/native-biome.js';
import { computeArenaAnchor } from '../../gen/structures/arena.js';
import { burningArenaTeleportPoint } from '../../gen/structures/burning-arena.js';
import { getCityInfo } from '../../gen/structures/city-layout.js';
import { cornerGuardTeleportPoint } from '../../gen/structures/corner-guard.js';
import { desertMesaTeleportPoint } from '../../gen/structures/desert-mesa.js';
import { computeEnclaveZone, enclaveTeleportPoint, inEnclaveRadius } from '../../gen/structures/enclave-zone.js';
import { endCityTeleportPoint } from '../../gen/structures/end-city.js';
import { hedgeMazeTeleportPoint } from '../../gen/structures/hedge-maze.js';
import { jungleFortressTeleportPoint } from '../../gen/structures/jungle-fortress.js';
import { mysticalSiteTeleportPoint } from '../../gen/structures/mystical-site.js';
import { palaceTeleportPoint } from '../../gen/structures/palace.js';
import { ruinedCitadelTeleportPoint } from '../../gen/structures/ruined-citadel.js';
import { BEACH_WIDTH, SLOPE_WIDTH, computeShallowTarnAnchor, shallowTarnLakeRadiusAt, shallowTarnShapePhase } from '../../gen/structures/shallow-water-tarns.js';
import { shallowTarnSurfaceYAt } from '../../gen/structures/shallow-water-terrain.js';
import { tarnSurfaceYAt } from '../../gen/structures/tarn-terrain.js';
import { computeTarnZone, findNearestTarnZone } from '../../gen/structures/tarn-zone.js';
import { wildenDenTeleportPoint } from '../../gen/structures/wilden-den.js';
import { xiuxianTeleportPoint } from '../../gen/structures/xiuxian.js';
import { SEA_Y } from '../../voxel/constants.js';


/**
 * 「标记位置」的 localStorage key（v1.92）。
 *
 * ⚠️ **不进 `DEFAULT_SETTINGS` / `STORAGE_KEY`** —— 标记是**玩家数据**而不是配置：
 * 它不参与 URL 覆盖（`?mark=` 没有意义）、不进 `settingsVersion` 迁移、也不该被
 * 「恢复默认设置」清掉。与 `mc_heavy_settings_v1` 分开存（红线 1：两类数据各有自己的权威）。
 */
export const MARK_KEY = 'mc_heavy_mark_v1';

/**
 * 玩家位置落盘的最小间隔（毫秒）。
 *
 * 用户 2026-10-31 要求「记录玩家位置的方法不要影响性能」—— 故**不每帧写**：
 * 常态每帧成本只是 `_maybeSavePlayerPos()` 里的三次减法比较，静止时零写入。
 * 5s 与 `Persistence.tickIdleFlush` 的静默 3s 分帧刷写同量级（两个独立的节流，不共用计时器 ——
 * edits 写的是 column 行、位置写的是 meta 行）。
 */
export const PLAYER_POS_SAVE_INTERVAL_MS = 5000;
/** 位置落盘的最小位移（格）：小于它不写（站着不动时不产生任何 IndexedDB 事务）。 */
export const PLAYER_POS_SAVE_MIN_MOVE = 1;

/**
 * 瞬移到高台地带时，落点相对**平台外缘**再往外的格数（v1.92）。
 *
 * 平台半径 114、缓坡宽 24 → 取 6 落在缓坡中部：脚下是黏土缓坡（高度已在插值下降），
 * 视野里能看见整片地带的轮廓（圆心在 120 格外），又不会站在圆外的自然地形上看不清边界。
 */
export const TARN_TELEPORT_MARGIN = 6;

/**
 * 瞬移到浅水高台时，落点相对**该方位的湖岸线**再往外的格数（v2.19）。
 *
 * = 沙滩带宽 + 半个缓坡带（7 + 12 = 19）：落在缓坡中部 —— 身后是 City 那一侧的自然地形，
 * 面前是整个湖与五座台地（与「高台」按钮的 `TARN_TELEPORT_MARGIN` 同一口径）。
 * ⚠️ 两个带宽都从 `shallow-water-tarns.js` 读，不写字面量（红线 1）。
 */
export const SHALLOW_TARN_TELEPORT_OFFSET = BEACH_WIDTH + Math.round(SLOPE_WIDTH / 2);

/**
 * 找「干燥岸边」时扫的方位步长（弧度，≈8.6°）与候选数（24 个 = 正西 ±103°）。
 *
 * 湖岸谐波最多 6 条、最短周期 120° ⇒ 8.6° 的步长足以采到每一个凸起/凹陷方位，
 * 又不会把候选数推多（每个候选只调一次带缓存的纯函数）。
 */
export const SHALLOW_TARN_SHORE_STEP = 0.15;
export const SHALLOW_TARN_SHORE_PROBES = 24;


export const teleportMethods = {
  // ==================== 瞬移（设置面板「瞬移」行，v1.92） ====================
  //
  // 四个入口的**唯一权威都在本类**（面板只做 DOM 与文案，不碰 world/player）—— 与
  // `setMusicEnabled` 同一手法：面板拿不到世界数据，散落进去就会逼它 import voxel/gen 层，
  // 违反依赖方向（§3）。

  /**
   * 瞬移到**最近的高台地带边缘**（设置面板「高台地带」按钮）。
   *
   * ## 落点为什么是「边缘」而不是圆心
   *
   * 用户 2026-10-29 裁定：「传送到高台地带的边缘处」。圆心是冰面 + 紫晶柱内环，
   * 传送进去会**埋在结构里**（紫晶柱内环半径 20，圆心正中就是柱群）；边缘在缓坡上，
   * 一睁眼就能看见整片地带，也方便直接往里走。
   *
   * ## y 用真实方块高度，不用 `findSpawnY`
   *
   * `findSpawnY` 从世界顶向下扫**第一个非空方块**，会把地带的巨型云（y∈[54,95]）当地面
   * —— 实测那是既有坑（CLAUDE.md「findSpawnY 会把空中结构当出生点」）。这里从 `plateauY`
   * 向上扫到第一个「脚下实心且自身与头顶都是空气」的格，云层天然被排除。
   * ⚠️ **v1.96 起 cloud 是 `solid:true`**，旧理由「云 `solid=0`」已失效 —— 真正的判据是
   * 「自身与头顶都是空气」：云块本身占格，露天的云顶格上方才是空气，所以逐列扫描时云
   * **不会**成为落点。行为零变化（`tarn-zone.spec` 把 cloud 列入 `SLOPE_NON_SURFACE`，同口径）。
   *
   * ## 传送后不等 column
   *
   * `player.spawn` 只改 `physics.pos`，渲染/调度由帧循环的 `scheduler.update(playerX, playerZ)`
   * 自动跟上（同 `spawn` 的既有路径）。远处目标会先看到天空再逐片长出地形 —— 这与
   * 玩家自己飞过去时完全一致，不必另建等待逻辑。
   *
   * @returns {{ok: true, x: number, y: number, z: number, dist: number} | {ok: false, reason: string}}
   */
  teleportToTarnZone() {
    const p = this.player?.physics?.pos;
    if (!p) return { ok: false, reason: 'no-player' };
    const found = findNearestTarnZone(p.x, p.z, this.seed);
    if (!found) return { ok: false, reason: 'not-found' };
    const lay = computeTarnZone(found.regionX, found.regionZ, this.seed);
    if (!lay) return { ok: false, reason: 'not-found' };

    // 落点 = 平台外缘再往外 TARN_TELEPORT_MARGIN 格（落在缓坡带上，看得见整片地带）。
    // ⚠️ 方向从圆心指向玩家：玩家是从自己这一侧过来的，落在近端边缘而不是绕到对面。
    const dx = p.x - lay.cx, dz = p.z - lay.cz;
    const len = Math.hypot(dx, dz) || 1;
    const r = lay.platformRadius + TARN_TELEPORT_MARGIN;
    const x = Math.round(lay.cx + (dx / len) * r);
    const z = Math.round(lay.cz + (dz / len) * r);

    // y 用**纯函数**算，不等 column 加载（见下面 `_teleportTo` 的说明）。
    const y = tarnSurfaceYAt(x, z, this.seed, lay) + 1; // +1 = 地表方块之上那一格（脚底）
    this._teleportTo(x, y, z);
    return { ok: true, kind: 'tarn', x, y, z, dist: Math.round(found.dist) };
  },

  /**
   * 传送的**唯一落地实现**（五个入口共用，红线 1）。
   *
   * ## 为什么不等目标 column 加载
   *
   * 第一版写成 `await _waitForColumn(...)` 再扫真实地表高度，**实测不可行**：
   * `_waitForColumn` 靠手动驱动 `scheduler.update` 逼 GEN，而 vd=2 时加载半径只有
   * 48 格 —— 目标在 1200 格外永远进不了半径 → 30 秒后抛超时，且 async 面板回调把异常
   * 吞掉，玩家看到的是「按钮完全没反应」（toast 一个字都没有）。
   * 把调度中心推过去也一样：那等于要求「在 tick 之外把整片目标区域加载完」，
   * 1500+ column 的 GEN 是秒级操作，面板点击不该阻塞那么久。
   *
   * ## 正确做法
   *
   * ① 高度用**纯函数**算（`tarnSurfaceYAt` 与地形生成同一份公式；标记位置直接存玩家踩过
   *    的 y），不依赖 column 是否已加载；
   * ② `player.spawn` 只改物理坐标，**不判断脚下有没有方块**；
   * ③ 传送后帧循环的 `scheduler.update(playerX, playerZ)` 自动把调度中心移过去，
   *    目标区域逐片加载 —— 与玩家自己飞过去时完全一致，没有额外的等待逻辑。
   * ④ 加载完成前玩家可能短暂悬空（下方是空气），由物理每帧重力拉落；`fillTarnPlateau`
   *    生成的地表一旦上传就站稳。
   *
   * @param {number} x @param {number} y @param {number} z
   */
  _teleportTo(x, y, z) {
    this.player.spawn(x, y, z);
    // v2.62：传送后位置突变，重置玩家速度差分的基准 —— 否则下一帧会算出
    // 「新pos − 旧pos」的伪速度（可达几万格/秒）传进焰魔跳劈预判（final review P1-1）。
    this._prevPlayerPos = null;
    // v3.56：传送同样重置回血推进器的时间基准。
    //
    // ⚠️ **为什么不是可选项**：`advance` 用「上一帧 nowMs」算 dt，而 dt 上限是 100ms。
    // 传送到城堡里时不会出问题（上限把它钳住了），但**离开**城堡时若不重置，
    // `reset()` 已把 `_lastMs` 置空 ⇒ 自然无害。真正需要它的场景是「传送前后都在范围内」
    // （例如从城墙上「回家」到中心）：累积的余数会跟到新位置，让第一格回得早一拍。
    // 同 `DamageFlash` 在 `reset()` 里清基准的口径。
    this._castleHeal?.reset();
    this._healGlow?.reset();
    // 解卡（近处传送）：目标 column 已加载时，落点可能已被地形/结构埋住 → 当场抬出来。
    // 远处传送此刻读到的全是空气（column 未加载），这里是 no-op，由 `onColumnReady`
    // 的那一次接管（见 `_resolvePlayerStuck`）。
    this._resolvePlayerStuck();
    // 传送后位置突变，不能等帧循环的 5s 节流 —— 否则「传送完立刻关页」会回到传送前的位置。
    this._savePlayerPos();
    // 把调度中心立刻推到目标：帧循环下一帧就会用它（`scheduler.update(playerX, playerZ)`
    // 本来每帧都读玩家位置，这里只是让**本帧剩余时间**就开始朝目标 GEN，省 16ms）。
    this.scheduler.update(x, z);
  },

  /**
   * 玩家被埋进方块时向上解卡（**唯一入口**，三个触发点共用）。
   *
   * ## 为什么需要（根因）
   *
   * `_teleportTo()` 刻意不等目标 column 加载 → 传送当帧目标区域全是未加载 column，
   * `getBlockId` 对缺失 column 返回 0（空气）→ 玩家悬空、重力一路拉到世界底；随后 column
   * GEN 完成，`fillColumn` 的「底部补实」把 `WORLD_MIN_Y` 到地表之间全填成 stone →
   * **玩家 AABB 整个埋在实心石头里**，而 `_moveAxis` 碰撞后二分回退到零位移并清零 `vel`
   * → 水平与竖直全部冻结（用户 2026-10-31 报告的「瞬移完卡在地底下动弹不得」）。
   *
   * ## 三个触发点（不放帧循环）
   *
   * ① `onColumnReady` —— **主根因的修复点**：传送/出生后目标 column 加载完成的那一刻；
   *    也覆盖「column 卸载重载后结构覆盖玩家」。
   * ② `_teleportTo` —— 近处传送（目标 column 已加载）。
   * ③ `start()` 的 `player.spawn` 之后 —— 恢复的位置被埋。
   *
   * 刻意**不**放帧循环：那里每帧跑会与矿车的 `pendingPlayerLift`（帧内把玩家顶到车顶）
   * 抢写 `pos.y`，而三个事件触发点已覆盖全部被埋路径。
   *
   * @param {import('../voxel/chunk-column.js').ChunkColumn} [column] 传入时先做「该 column 是否与
   *        玩家 AABB 覆盖的 column 范围相交」的门控 —— 远处 column 加载不该付这份钱
   *        （一帧可能有几十个 column ready）。
   * @returns {number} 实际抬升格数（0 = 没被埋 / 门控拦下 / 乘坐中）
   */
  _resolvePlayerStuck(column) {
    const physics = this.player?.physics;
    if (!physics) return 0;
    // 乘坐矿车期间位置由矿车锁定（`_updateMinecartRiding` 写 `pos.y = 车顶`），不得抢写 ——
    // 抢写会把乘客从车上抬走，下一帧又被锁回来（抖动）。
    if (this.player.ridingMinecartId) return 0;
    if (column) {
      // 相交判据走 `physics.aabb()`（PLAYER_WIDTH 的单一权威派生），不写 0.3 字面量副本。
      const b = physics.aabb();
      const cx0 = Math.floor(b.minX / 16), cx1 = Math.floor(b.maxX / 16);
      const cz0 = Math.floor(b.minZ / 16), cz1 = Math.floor(b.maxZ / 16);
      if (column.cx < cx0 || column.cx > cx1 || column.cz < cz0 || column.cz > cz1) return 0;
    }
    return physics.resolveStuck();
  },

  /**
   * 把玩家当前位置写进存档 meta（**唯一写入点**，三个调用方：帧循环节流 / 传送 / 页面隐藏退出）。
   *
   * ## `_lastSavedPos === null` 意味着「位置写盘未启用」
   *
   * 两个时机它是 null：① `start()` 还没跑到 `player.spawn`（Player 未构造）；
   * ② `_discardEdits()` 刚丢弃了玩家改动（换世界 / 删缓存 / 导入进度）。
   * ② 是**载荷性的**：那三条路径都用 `saveMeta` 整行 put（不含 playerPos）把旧位置作废，
   * 而随后的 `location.assign/reload` 会触发 `beforeunload` → 本方法。不拦的话旧世界的
   * 坐标会被写回新世界的 meta（新 seed 下那个坐标的地形完全不同）。同 CLAUDE.md 已记的
   * 「禁止只清 IndexedDB 不清内存 —— 残留会在任何来得及提交的时机写回」同一类竞态。
   *
   * 非有限数一律不写 —— 写 NaN 进存档会让下次启动读到非法位置（与 `teleportToSpawn` 的
   * 同一防御口径）。启动时读回的校验在 `validPlayerPos()`。
   */
  _savePlayerPos() {
    if (!this._lastSavedPos) return;   // 写盘未启用（见上）
    const p = this.player?.physics?.pos;
    if (!p || ![p.x, p.y, p.z].every((v) => Number.isFinite(v))) return;
    this._lastSavedPos = { x: p.x, y: p.y, z: p.z };
    this._lastSavedPosAt = performance.now();
    this.persistence.savePlayerPos([p.x, p.y, p.z]);
  },

  /**
   * 帧循环节流写盘：距上次写入 ≥ `PLAYER_POS_SAVE_INTERVAL_MS` **且** 移动 ≥
   * `PLAYER_POS_SAVE_MIN_MOVE` 格才写。
   *
   * 常态成本 = 一次时间比较（未到期直接 return）；到期后再做三次减法。静止时零写入、
   * 零 IndexedDB 事务（用户要求「不要影响性能」的落点）。
   *
   * ⚠️ 基线 `_lastSavedPos` 在 `start()` 里初始化（不写盘 —— 启动时读的就是存档里的值，
   * 写回去是冗余事务）；为 null 时直接返回，不得凭空写一次。
   * @param {number} nowMs 帧循环的 `performance.now()` 基准时间戳
   */
  _maybeSavePlayerPos(nowMs) {
    const last = this._lastSavedPos;
    if (!last) return;
    if (nowMs - this._lastSavedPosAt < PLAYER_POS_SAVE_INTERVAL_MS) return;
    const p = this.player.physics.pos;
    const dx = p.x - last.x, dy = p.y - last.y, dz = p.z - last.z;
    const min = PLAYER_POS_SAVE_MIN_MOVE;
    if (dx * dx + dy * dy + dz * dz < min * min) return;
    this._savePlayerPos();
  },

  /**
   * 记录当前玩家位置为「标记」（设置面板「标记位置」按钮）。
   *
   * 持久化到 localStorage（用户 2026-10-29 裁定「跨会话保留」），**不进设置对象** ——
   * 它不是一个「配置」，不参与 URL 覆盖、不进 `settingsVersion` 迁移。用独立 key。
   *
   * @returns {{ok: true, x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  markPosition() {
    const p = this.player?.physics?.pos;
    if (!p) return { ok: false, reason: 'no-player' };
    const mark = { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) };
    try {
      localStorage.setItem(MARK_KEY, JSON.stringify(mark));
    } catch { /* 私密模式配额失败：内存里也记一份，本次会话仍可用 */ }
    this._markCache = mark;
    return { ok: true, kind: 'mark', ...mark };
  },

  /**
   * 瞬移到已记录的位置（设置面板「跳转」按钮）。
   *
   * ⚠️ **没有标记时不做任何事**（不传送、不改玩家状态），只返回 reason —— 传送到 (0,0)
   * 之类的兜底会让玩家莫名其妙被扔到出生点附近。
   *
   * @returns {{ok: true, x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  teleportToMark() {
    const p = this.player?.physics?.pos;
    if (!p) return { ok: false, reason: 'no-player' };
    const mark = this.markedPosition();
    if (!mark) return { ok: false, reason: 'no-mark' };
    // y 用存档里的值（标记时玩家就站在那儿，比重新扫地表更忠实于「我刚站过的地方」），
    // 也因此不需要等目标 column 加载。
    this._teleportTo(mark.x, mark.y, mark.z);
    return { ok: true, kind: 'mark-go', ...mark };
  },

  /**
   * 回到出生点（设置面板「回家」按钮，v1.97）。
   *
   * 出生点 = `this.spawnX/spawnY/spawnZ`：启动期从 `getCitySpawnPoint(city)` 取 x/z、
   * `findSpawnY` 取 y（当时出生 column 已 `_waitForColumn` 完，横扫到的就是真实地表）。
   *
   * ## y 用启动时缓存的 spawnY，不在点击时重扫
   *
   * 点击时玩家可能在 1200 格外，出生 column 早已被卸载、世界里读到全是空气 ——
   * 此时 `findSpawnY` 会一路扫到兜底 `SEA_Y + 2`，把玩家传到半空或水面下。
   * 而缓存值来自「column 已加载」的启动期，与 `player.spawn(spawnX, spawnY, spawnZ)`
   * 走的是同一份数字（红线 1：出生点只有一份权威，不另建副本）。
   * 与 `teleportToMark` 同理：传送不等目标 column，落地后由帧循环的
   * `scheduler.update(playerX, playerZ)` 逐片加载（见 `_teleportTo`）。
   *
   * @returns {{ok: true, kind: 'spawn', x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  teleportToSpawn() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const { spawnX: x, spawnY: y, spawnZ: z } = this;
    // `findSpawnY` 的兜底、以及 meta/URL 带来的异常值都可能是非有限数 —— 传送到 NaN
    // 会让玩家位置永久坏掉（物理层算不出碰撞），故宁可报错不动玩家。
    if (![x, y, z].every((v) => Number.isFinite(v))) return { ok: false, reason: 'not-found' };
    this._teleportTo(x, y, z);
    return { ok: true, kind: 'spawn', x, y, z };
  },

  /**
   * 瞬移到**围场**（原「小竞技场」= 城门竞技场，设置面板「围场」按钮，v2.10 新增、v2.87 改名）。
   *
   * ⚠️ **术语（用户 2026-11-09 裁定）**：「围场」= 本方法去的城南门外草地竞技场
   * （`gen/structures/arena.js`，41×79）；「竞技场」= 城东沙漠的大竞技场
   * （`burning-arena.js`，85×85×80，见 `teleportToBurningArena`）。两者互不重叠。
   * 方法名 `teleportToArena` **刻意保留**（与 `arena.js` / `computeArenaAnchor` /
   * `btn-teleport-arena` 同一族命名，改名会波及 E2E 与单测的 id/函数名），
   * 只有**玩家可见文案**改成「围场」。
   *
   * 落点 = 围场占地**中心**、y = `anchor.floorY + 1`（脚底踩在地板层上方一格）。
   * 这个 y 口径与 `apply.js` 阶段 2.9 的光栅化落位同源：那里 `rasterizeStructure(... ,
   * floorY - (floorRow - 1), ...)` 让**地板层**正好坐落在 `floorY`，故站在 `floorY + 1`
   * 就是站在场地上（与 `tarn` 的 `tarnSurfaceYAt(...) + 1` 同一手法）。
   *
   * ⚠️ **不与 `computeArenaAnchor` 的缓存脱钩**：那个函数带 64 项 seed 缓存、实测中位 56ms，
   * 每次点击算一次完全可接受 —— 不要为它建第二份落点副本（红线 1）。
   *
   * ⚠️ **没有围场时不做任何事**（`computeArenaAnchor` 在少数 seed 会返回 null ——
   * 南门外 240 格内找不到合法落点），只返回 `no-arena`。
   *
   * ⚠️ **reason 必须与「没找到高台」的 `not-found` 区分开**：两者是完全不同的处境
   * （一个换个 seed 就能碰上、一个得再走远点），合成一句「附近没有」会让玩家走错方向。
   * 面板 `_teleportMessage` 按 reason 逐条映射（v1.92 定的口径）。
   *
   * @returns {{ok: true, kind: 'arena', x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  teleportToArena() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const a = computeArenaAnchor(this.seed);
    if (!a) return { ok: false, reason: 'no-arena' };
    const x = a.wx, z = a.wz, y = a.floorY + 1;
    if (![x, y, z].every((v) => Number.isFinite(v))) return { ok: false, reason: 'no-arena' };
    // 落地后由帧循环的 `scheduler.update(playerX, playerZ)` 逐片加载（同 `_teleportTo` 的说明）。
    this._teleportTo(x, y, z);
    return { ok: true, kind: 'arena', x, y, z };
  },

  /**
   * 瞬移到**大竞技场**（城东沙漠的 burning arena，设置面板「竞技场」按钮，v2.87）。
   *
   * ⚠️ **术语**：「竞技场」= 大竞技场（本方法）；「围场」= 原小竞技场（`teleportToArena`）。
   * 用户 2026-11-09：「原来设置面板中的『竞技场』按钮点击后跳转到现在刚增加的大竞技场，
   * 瞬移到大竞技场边缘的平地的位置」。
   *
   * 落点唯一权威 = `burningArenaTeleportPoint(seed)`（占地西缘外 6 格的沙漠平地，
   * y = 自然地表 + 1）—— 本方法**不复算**任何坐标（红线 1）。
   *
   * ⚠️ **reason 用独立的 `no-burning-arena`**：与围场的 `no-arena` 是两种处境
   * （大竞技场每 seed 必生成，返回 null 只可能是锚点搜索窗内无解），面板逐 reason 映射。
   *
   * @returns {{ok: true, kind: 'burning-arena', x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  teleportToBurningArena() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = burningArenaTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-burning-arena' };
    // 落地后由帧循环的 `scheduler.update(playerX, playerZ)` 逐片加载（同 `_teleportTo` 的说明）。
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'burning-arena', ...p };
  },

  /**
   * 瞬移到**废弃堡垒**（城西干燥沙漠的 ruined citadel，设置面板「堡垒」按钮，v2.89）。
   *
   * ⚠️ **与大竞技场分居 City 两侧**：大竞技场在城东（`teleportToBurningArena`），本结构在城西。
   *
   * 落点唯一权威 = `ruinedCitadelTeleportPoint(seed)`（占地**东缘**外 6 格的沙漠平地，
   * y = 自然地表 + 1）—— 本方法**不复算**任何坐标（红线 1）。
   *
   * ⚠️ **reason 用独立的 `no-ruined-citadel`**：与大竞技场的 `no-burning-arena`、围场的
   * `no-arena` 是三种处境（本结构每 seed 必生成，返回 null 只可能是锚点搜索窗内无解），
   * 面板逐 reason 映射。
   *
   * @returns {{ok: true, kind: 'ruined-citadel', x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  teleportToRuinedCitadel() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = ruinedCitadelTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-ruined-citadel' };
    // 落地后由帧循环的 `scheduler.update(playerX, playerZ)` 逐片加载（同 `_teleportTo` 的说明）。
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'ruined-citadel', ...p };
  },

  /**
   * 瞬移到**丛林要塞**（城西第一个丛林地带的 jungle fortress，面板「要塞」按钮，v3.13）。
   *
   * 落点唯一权威 = `jungleFortressTeleportPoint(seed)`（占地**东缘**外 6 格，
   * y = **整形后**地表 + 1）—— 本方法**不复算**任何坐标（红线 1）。
   *
   * ⚠️ **y 不能用自然高度**：落点在缓坡带内，8/8 seed 自然 h 4~5 而整形后 1~2
   * ⇒ 用自然值会让玩家悬空 2~3 格（判据已在单测里钉住）。
   *
   * ⚠️ **reason 用独立的 `no-jungle-fortress`**：与其余六个入口各自一种处境，面板逐 reason 映射。
   *
   * @returns {{ok: true, kind: 'jungle-fortress', x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  /**
   * 瞬移到山地飞地（设置面板瞬移区**第二行**的「山地」按钮，2026-12-01）。
   *
   * 落点 = 飞地靠 City 那一侧的干燥岸上（唯一权威 `enclaveTeleportPoint`）。
   * y 由 `enclaveSurfaceY + 1` 给出（与地形生成同一份公式，红线 1）。
   * ⚠️ reason 用独立的 `no-mountain`（与「附近没有高台地带」的 not-found 是两种处境）。
   * @returns {{ok:true, kind:'mountain', x:number,y:number,z:number}|{ok:false, reason:string}}
   */
  teleportToMountain() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = enclaveTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-mountain' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'mountain', ...p };
  },

  teleportToJungleFortress() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = jungleFortressTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-jungle-fortress' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'jungle-fortress', ...p };
  },

  /**
   * 瞬移到 Wilden Den（设置面板「妖巢」按钮，2026-12-02）。
   *
   * 落点唯一权威 = `wildenDenTeleportPoint(seed)`（占地**北缘**外 6 格，
   * y 由 `wildenDenSurfaceYAt(...) + 1` 给出）—— 不得在此复算。
   * ☠️ 用 baseY 会让玩家悬空（塔基被逐列石墩抬高了）。
   */
  teleportToWildenDen() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = wildenDenTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-wilden-den' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'wilden-den', ...p };
  },

  /**
   * 瞬移到神秘祭坛（设置面板「祭坛」按钮，用户 2026-12-02：「就放在妖巢的右侧」）。
   *
   * 落点唯一权威 = `mysticalSiteTeleportPoint(seed)`（占地**东缘**外 6 格，
   * y 由 `mysticalSiteSurfaceYAt(...) + 1` 给出）—— 不得在此复算。
   * ☠️ 用 baseY 会让玩家悬空（土台被逐列石墩抬高了）。
   */
  teleportToMysticalSite() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = mysticalSiteTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-mystical-site' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'mystical-site', ...p };
  },

  /**
   * 瞬移到树篱迷宫（设置面板「迷宫」按钮，用户 2026-12-03：「祭坛右侧」）。
   *
   * 落点唯一权威 = `hedgeMazeTeleportPoint(seed)`（占地**南缘**外 6 格，
   * y 由 `hedgeMazeSurfaceYAt(...) + 1` 给出）—— 不得在此复算。
   * ☠️ 用 baseY 会让玩家悬空（落点比沙台低 3~5 格，那里无墩）。
   */
  teleportToHedgeMaze() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = hedgeMazeTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-hedge-maze' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'hedge-maze', ...p };
  },

  /**
   * 瞬移到沙漠恶地高山（设置面板「恶地」按钮，用户 2026-12-06：「放在迷宫按钮右侧」）。
   *
   * 落点唯一权威 = `desertMesaTeleportPoint(seed)`（占地**南缘**外 6 格，
   * 沿南缘向东西对称扫到第一个 DESERT ∧ 干燥点，y = 自然地表 + 1）—— 不得在此复算。
   * ☠️ 死钉「锚点中线」会让玩家掉海：实测 16 seed 里 9 个的正南缘外是水 / SWAMP。
   */
  teleportToDesertMesa() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = desertMesaTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-desert-mesa' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'desert-mesa', ...p };
  },

  /**
   * 瞬移到石砖角楼（2026-12-07；2026-12-16 只删了面板按钮，角楼生成与方法保留）。
   *
   * 落点唯一权威 = `cornerGuardTeleportPoint(seed)`（占地**南缘**外 2 格、
   * **在山顶平台上**，y = `mesaSurfaceY` + 1）—— 不得在此复算。
   *
   * ☠️ **落点必须在山顶而不是山脚**：山的 `riser=3` > `MAX_STEP=1.0`，
   * 实测可达顶面 0%（设计稿 §5.3）⇒ 落山脚的话玩家永远只能仰视塔。
   */
  teleportToCornerGuard() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = cornerGuardTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-corner-guard' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'corner-guard', ...p };
  },

  /**
   * 瞬移到末地城（设置面板「末城」按钮，用户 2026-12-16；替换面板上的「角楼」按钮）。
   *
   * 落点唯一权威 = `endCityTeleportPoint(seed)`（占地**南缘**外 6 格、
   * y = 自然地表 + 1）—— 不得在此复算。
   */
  teleportToEndCity() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = endCityTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-end-city' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'end-city', ...p };
  },

  /**
   * 瞬移到宫殿（设置面板「宫殿」按钮，用户 2026-12-16，方案 2）。
   *
   * 落点唯一权威 = `palaceTeleportPoint(seed)`（占地**南缘**外 6 格、
   * y = 自然地表 + 1）—— 不得在此复算。
   */
  teleportToPalace() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = palaceTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-palace' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'palace', ...p };
  },

  /**
   * 瞬移到修仙山庄（设置面板「山庄」按钮，用户 2026-12-21，1:1 原尺寸）。
   *
   * 落点唯一权威 = `xiuxianTeleportPoint(seed)`（占地南缘外 6 格、y = 自然地表 + 1）。
   */
  teleportToXiuxian() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const p = xiuxianTeleportPoint(this.seed);
    if (!p) return { ok: false, reason: 'no-xiuxian' };
    this._teleportTo(p.x, p.y, p.z);
    return { ok: true, kind: 'xiuxian', ...p };
  },

  /**
   * 瞬移到浅水高台（设置面板「湖」按钮，v2.19）。
   *
   * 落点 = 湖心**正西（City 那一侧）**的岸边缓坡上（下面说明为什么要在西侧扫一圈方位），
   * 与「高台地带」按钮同一手法：
   * x/z 由现成的纯函数算出，y 由 `shallowTarnSurfaceYAt(...) + 1` 给出（与地形生成同一份公式），
   * 传送当帧不等目标 column 加载（见 `_teleportTo`）。
   *
   * ## 为什么要扫方位而不是死钉「正西」
   *
   * v2.15 的干湿两态会让**整条沙滩带**在「自然地形本身就是水」那一侧沉成水下坡（两侧水面连通）
   * —— 死钉正西时玩家可能落在水下坡上，而用户 2026-10-30 选的是「干燥落地」。
   * 故从正西开始向两侧对称试 `SHALLOW_TARN_SHORE_PROBES` 个方位，取**第一个地表不低于
   * 海平面**的（地表 ≥ `SEA_Y` ⟺ 上方没有水方块，与 `fillColumn` 的水体判据同源）。
   * 全部方位都湿（湖整个泡在海里）时回落正西 —— 按钮永远有反应，不因观感判据失效。
   *
   * ⚠️ **不与 `computeShallowTarnAnchor` 的 seed 缓存脱钩**：每次点击算一次完全可接受，
   * 不要为落点建第二份副本（红线 1）；湖岸半径也只走 `shallowTarnLakeRadiusAt`。
   *
   * ⚠️ **reason 必须是独立的 `no-lake`**：与「附近没有高台地带」的 `not-found` 是两种处境
   * （这个是换个 seed 才有，那个是走远点再试），面板逐 reason 映射（v1.92 口径）。
   *
   * @returns {{ok: true, kind: 'lake', x: number, y: number, z: number} | {ok: false, reason: string}}
   */
  teleportToShallowTarn() {
    if (!this.player?.physics?.pos) return { ok: false, reason: 'no-player' };
    const a = computeShallowTarnAnchor(this.seed);
    if (!a) return { ok: false, reason: 'no-lake' };
    const phase = shallowTarnShapePhase(this.seed);
    const WEST = Math.PI;
    let chosen = null;
    for (let k = 0; k < SHALLOW_TARN_SHORE_PROBES; k++) {
      // 0, +1, −1, +2, −2 … 从正西向两侧对称展开（先近后远，落点尽量贴 City 那一侧）
      const ang = WEST + (k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * SHALLOW_TARN_SHORE_STEP);
      const r = shallowTarnLakeRadiusAt(ang, phase) + SHALLOW_TARN_TELEPORT_OFFSET;
      const x = Math.round(a.wx + Math.cos(ang) * r);
      const z = Math.round(a.wz + Math.sin(ang) * r);
      const surfaceY = shallowTarnSurfaceYAt(x, z, this.seed, a);
      if (!chosen) chosen = { x, z, surfaceY };      // 兜底 = 正西（全湿时用它）
      if (surfaceY >= SEA_Y) { chosen = { x, z, surfaceY }; break; }
    }
    const { x, z } = chosen;
    const y = chosen.surfaceY + 1;                   // +1 = 地表方块之上那一格（脚底）
    if (![x, y, z].every((v) => Number.isFinite(v))) return { ok: false, reason: 'no-lake' };
    this._teleportTo(x, y, z);
    return { ok: true, kind: 'lake', x, y, z };
  },

  /**
   * 读取已记录的标记（内存优先，回落 localStorage）。
   * @returns {{x: number, y: number, z: number} | null}
   */
  markedPosition() {
    if (this._markCache) return this._markCache;
    let mark = null;
    try {
      const raw = localStorage.getItem(MARK_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      // 只认三个有限数 —— 坏存档（手改/旧版本）不得把玩家传到 NaN
      if (parsed && [parsed.x, parsed.y, parsed.z].every((v) => Number.isFinite(v))) {
        mark = { x: parsed.x, y: parsed.y, z: parsed.z };
      }
    } catch { /* 解析失败按「无标记」处理 */ }
    this._markCache = mark;
    return mark;
  },

  /**
   * 城市布局（region [0,0]，全世界唯一的城市）。
   *
   * **返回 null 表示布局尚未就绪**（启动早期 / fixture 页直建 Game 时）。消费方须容错 ——
   * `biomeAt` 与迷你地图都走这里，**不得各自去解引用 `scheduler.structureIndex._layouts`**
   * （那是对私有字段的重复访问，两个消费方会各写一份 `get('0,0')` 与空值判定）。
   * @returns {Object|null}
   */
  cityLayout() {
    return this.scheduler?.structureIndex?._layouts?.get('0,0')?.city ?? null;
  },

  /**
   * 玩家位置的 biome 名（M3-4 坐标 HUD；CITY 布局边界优先）。
   *
   * ⚠️ **必须走 `nativeBiomeOf` 而不是裸 `getBiome`**：后者是既有 5 档的基底判定，
   * 拿不到 native_snowy / native_taiga / native_birch。旧写法会让 HUD 在针叶林里
   * 显示「biome PLAINS」—— 本轮实测碰到：探针说 native_taiga、HUD 说 PLAINS，
   * 两边不一致时先怀疑测量口径（而不是先信其中一个）。
   * 地形与植被早已走 nativeBiomeOf，只有 HUD 这一处漏接。
   */
  biomeAt(x, z) {
    const city = this.cityLayout();
    if (city && getCityInfo(Math.floor(x), Math.floor(z), city)) return 'CITY';
    // 山地飞地（2026-12-01）：圆内不生成任何既有 biome，报 DESERT/PLAINS 是错的
    //（实测截图：飞地圆心 HUD 显示 "biome DESERT"，而那里根本没有沙漠）。
    // 判据走 inEnclaveRadius（唯一权威），与 apply 的 kind:'enclave' 同源。
    const ez = computeEnclaveZone(this.seed);
    if (ez && inEnclaveRadius(Math.floor(x), Math.floor(z), ez)) return 'ENCLAVE';
    return nativeBiomeOf(Math.floor(x), Math.floor(z), this.seed);
  },
};
