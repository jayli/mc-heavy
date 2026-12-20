// src/voxel/block-registry.js — 方块注册表 + typed 属性表（设计文档 §4.1）
// 不依赖 three；主线程/Worker 同构可用。

import { wetClassOf } from './wet-material-data.js';

const CULL_MODES = { opaque: 0, cutout: 1, transparent: 2, none: 3 };
const MAX_BLOCKS = 512; // Uint16 ID 空间内预留

export function createRegistry() {
  const nameToId = new Map();
  const idToName = new Array(MAX_BLOCKS).fill(null);
  const solidTable = new Uint8Array(MAX_BLOCKS);
  const opaqueTable = new Uint8Array(MAX_BLOCKS);
  const cullTable = new Uint8Array(MAX_BLOCKS);
  const emissiveTable = new Uint8Array(MAX_BLOCKS);
  const geometryTable = new Uint8Array(MAX_BLOCKS);
  const orientationModesTable = new Uint8Array(MAX_BLOCKS);
  /**
   * 攀爬表（2026-11-29）：默认 0，仅声明 `climb:true` 的方块为 1（当前只有 native_ladder）。
   * 唯一消费方是 `player/physics.js` 的攀爬分支。**唯一权威在 blocks-data 的声明**，
   * physics 不得另写一份「哪些方块能爬」的名字清单（红线 1）。
   * ⚠️ 既有 `vine` 刻意不给 climb —— 用户 2026-11-29 裁定本轮只做梯子。
   */
  const climbTable = new Uint8Array(MAX_BLOCKS);
  /** 向下 Y 碰撞支撑表（M2-7）：默认 0，仅 cloud=1（可站立、非实心） */
  const supportsPlayerTable = new Uint8Array(MAX_BLOCKS);
  /** 不可破坏表（M8）：徒手挖块 / 枪械破坏 / 爆炸过滤三个消费者共用单一权威 */
  const indestructibleTable = new Uint8Array(MAX_BLOCKS);
  /**
   * 太阳阴影投射表（§4.4.4）：默认 1（投影），仅声明 `shadowCast:false` 的方块为 0。
   * 唯一消费方是 mesher（写 packed bit14）→ materials.js 的 `maskShadowNode` 在阴影 pass
   * 逐片元 discard。对齐 mc-lite `BlockData.isShadowEnabled:false` 的 20 项白名单口径
   * （其中 air/collider/water/swamp_water/realistic_trunk_collider/bed_alias_block/mine_cart
   * 在 mc-heavy 走 cullMode 'none'/'transparent' 或不是方块 → 通道级已排除，无需声明）。
   */
  const shadowCastTable = new Uint8Array(MAX_BLOCKS);
  /**
   * 镂空遮挡体表（v1.70）：cutout 通道 + opaqueTable=1 的方块 = 贴图有孔洞却参与邻居面剔除。
   * 当前 13 个树叶族。**不是新声明字段**：完全由 `cullMode` 与 `opaque` 派生（红线 1：
   * 声明侧仍是唯一权威，不新增一份“哪些是树叶”名单）。
   * 消费方只有 mesher 的面剔除：邻居是镂空体时**不剔**本方块朝向它的那一面。
   * 理由：镂空体贴图有孔洞（alphaTest 逐片元 discard），拿它当实心遮挡体会让玩家透过孔洞
   * 看到背后的空气（用户报告）；代价 = 每条「实心↔镂空体」接触面 +1 面。
   */
  const hollowOccluderTable = new Uint8Array(MAX_BLOCKS);
  /**
   * 湿表面材质类表（v3.31）：值域 0..8，唯一权威是 `wet-material-data.js` 的 name→类映射。
   *
   * 唯一消费方是 mesher（写 `packed` **bit15–18**）→ `materials.js` 的湿表面分支
   * 在顶点阶段查 `WET_CLASS_PARAMS` 得逐 quad 常量。
   * ⚠️ **为什么走 packed 位而不是新顶点属性**：加一个 float 属性会让三通道静态
   * `gpuVertexBytes` 从 193.83 MiB 涨到 219.68 MiB（v3.89 容量 ×3 后 581.50 → 659.04 MiB），
   * 超 `m3-fullscene` 的 200 MiB 门（×3 后 600 MiB 门）—— **容量 ×3 不改变这条结论**。
   * 塞进 packed 空闲位是**零字节增量**（详见 wet-material-data.js 文件头）。
   * ⚠️ **不进指纹**：`fingerprintOfPrefix` 只哈希有序名字串 ⇒ 本表不影响旧存档。
   */
  const wetClassTable = new Uint8Array(MAX_BLOCKS);
  /**
   * 红石导电表（2026-12-16，引线爬台阶）：原版 isRedstoneConductor 的派生口径。
   * 默认导电 = solid + opaque 通道 + 整格 box/cube 几何；玻璃（transparent）、树叶
   * （cutout）与台阶/半砖/栅栏等非整格几何一律非导电（对齐原版：玻璃不导电、不挡引线）。
   * 消费方：power-network 的斜向连通判定与取信号规则；mesher 不消费。
   */
  const redstoneConductorTable = new Uint8Array(MAX_BLOCKS);
  /**
   * 坚固顶面表（2026-12-16，引线爬台阶）：原版 `canSurviveOn` → `isFaceSturdy(UP)`（FULL）。
   * 顶面铺满整格且顶面在 y=1 的实心方块：完整立方体（box/cube，含玻璃/树叶等）
   * + 倒置半砖（half_block_updown）+ 倒置台阶（*_step_updown，上半全幅）
   * + 活板门（原版 TrapDoorBlock 特例）。
   * ❀ 正向台阶（*_step）与正向半砖（half_block）不在其中 —— 顶面不在 y=1 且不满格，
   * 与原版一致：尘不能直接放在正向半砖/台阶上（wiki：只能放倒置台阶/倒置半砖）。
   */
  const topSturdyTable = new Uint8Array(MAX_BLOCKS);
  /**
   * 整面坚固表（2026-12-16）：所有六个面都占满的实心方块（solid + box/cube）。
   * 用于 getConnectingSide 的 `isFaceSturdy(opposite)`：整块才画 UP 竖片，
   * 半砖/薄雪等仅顶面坚固的方块画水平臂（SIDE）。
   */
  const fullSturdyTable = new Uint8Array(MAX_BLOCKS);
  const geometryNames = []; // index → geometryType 字符串
  let count = 0;
  let frozen = false;

  return {
    get count() { return count; },
    solidTable, opaqueTable, cullTable, emissiveTable, geometryTable, orientationModesTable, climbTable,
    supportsPlayerTable, indestructibleTable, shadowCastTable, hollowOccluderTable, wetClassTable,
    redstoneConductorTable, topSturdyTable, fullSturdyTable,

    /**
     * @param {string} name
     * @param {{solid?: boolean, opaque?: boolean, supportsPlayer?: boolean, cullMode?: string,
     *          emissive?: number, geometry?: string, orientationModes?: number,
     *          indestructible?: boolean, shadowCast?: boolean}} def
     */
    register(name, def) {
      if (frozen) throw new Error('registry is frozen');
      if (nameToId.has(name)) throw new Error(`duplicate block name: ${name}`);
      if (count >= MAX_BLOCKS) throw new Error('block id space exhausted');
      const id = count++;
      nameToId.set(name, id);
      idToName[id] = name;
      solidTable[id] = def.solid ? 1 : 0;
      climbTable[id] = def.climb ? 1 : 0;
      opaqueTable[id] = (def.opaque ?? (def.cullMode === 'opaque')) ? 1 : 0;
      // 镂空遮挡体：cutout 通道（拿到 alphaTest，贴图孔洞生效）+ 参与邻居面剔除。
      // 派生而非声明：任何“镂空但对 opaqueTable 贡献了 1”的方块自动落入本表，
      // 不会出现「新加一个镂空方块却忘了登记 → 又看穿背后」的静默回归。
      hollowOccluderTable[id] = (def.cullMode === 'cutout' && opaqueTable[id] === 1) ? 1 : 0;
      supportsPlayerTable[id] = def.supportsPlayer ? 1 : 0;
      cullTable[id] = CULL_MODES[def.cullMode ?? 'opaque'];
      emissiveTable[id] = def.emissive ?? 0;
      let gi = geometryNames.indexOf(def.geometry ?? 'cube');
      if (gi === -1) { gi = geometryNames.length; geometryNames.push(def.geometry ?? 'cube'); }
      geometryTable[id] = gi;
      const geomName = def.geometry ?? 'cube';
      const fullBox = geomName === 'box' || geomName === 'cube';
      fullSturdyTable[id] = (solidTable[id] === 1 && fullBox) ? 1 : 0;
      redstoneConductorTable[id] = (solidTable[id] === 1 && opaqueTable[id] === 1
        && cullTable[id] === CULL_MODES.opaque && fullBox) ? 1 : 0;
      const fullTopGeom = fullBox
        || geomName === 'half_block_updown'
        || geomName === 'trapdoor'
        || geomName === 'planks_step_updown' || geomName === 'cobblestone_step_updown';
      topSturdyTable[id] = (solidTable[id] === 1 && fullTopGeom) ? 1 : 0;
      orientationModesTable[id] = def.orientationModes ?? 0;
      indestructibleTable[id] = def.indestructible ? 1 : 0;
      shadowCastTable[id] = (def.shadowCast ?? true) ? 1 : 0;
      // 湿表面材质类（v3.31）：按**名字**查旁路映射，未列出回落 NONE（不湿）。
      // 不走 def 字段：分类是渲染语义，不该让 blocks-data 的声明侧再长一列。
      wetClassTable[id] = wetClassOf(name);
      return id;
    },

    /**
     * **方块清单指纹**（FNV-1a 32bit）。用途 = 存档兼容性判定。
     *
     * ## 为什么需要它
     * `Persistence` 的 edits 行存的是**数字方块 ID**（`{index, id, meta}`）。而 ID 是
     * **注册顺序**决定的（`register()` 里的 `count++`）—— 一旦从 `blocks-data.js` 删一行
     * 声明，**后面所有方块的 ID 都前移一位**，旧存档里的玩家改动会**静默错位**成别的方块
     * （不报错、不抛异常，只是世界内容变了）。2026-11-04 删 `realistic_oak_leaves` 时
     * 它排第 17、后面还有 122 个方块 —— 不拦就等于静默损坏旧存档。
     *
     * ## 口径
     * 对**有序的名字串**取哈希（与 `position` 语义一致：ID = 下标）。只改方块属性
     * （`cullMode` / `solid` / 贴图）不影响本指纹，不会误伤旧存档 —— 而那些属性也
     * 不改变已存 edits 的解释。
     *
     * @returns {string} 32bit 十六进制串
     */
    fingerprint() {
      return this.fingerprintOfPrefix(count);
    },

    /**
     * **前 n 项**的清单指纹（v3.19）—— 存档兼容判据的另一半。
     *
     * ## 为什么需要它
     * 在 `BLOCKS` **末尾追加**新方块时，既有 id 逐位未变（旧 edits 完全可读），
     * 但全量指纹会变 ⇒ 原判据（全等）会把玩家手工建造白白清掉。
     * 判据改成「旧清单是当前清单的**前缀**」：前 n 项指纹相等 ⇒ 前 n 个 id 语义未变。
     *
     * ⚠️ **中间插入 / 删除 / 换序仍必须判不兼容**：那三种都会让前缀指纹变
     *    （单测逐条钉住）。不得把兼容判据放宽成「只看集合」或「什么都不清」。
     * ⚠️ **哈希算法只有一份**（红线 1）：`fingerprint()` 转调本方法，不得另写一个循环。
     *
     * @param {number} n 前缀长度（0 ≤ n ≤ count 的整数）
     * @returns {string} 32bit 十六进制串
     */
    fingerprintOfPrefix(n) {
      if (!Number.isInteger(n) || n < 0 || n > count) {
        throw new Error(`fingerprintOfPrefix: n 越界或非整数（${n}，count=${count}）`);
      }
      let h = 0x811c9dc5;
      for (let id = 0; id < n; id++) {
        const s = `${idToName[id]}\u0000`;
        for (let i = 0; i < s.length; i++) {
          h ^= s.charCodeAt(i);
          h = Math.imul(h, 0x01000193) >>> 0;
        }
      }
      return (h >>> 0).toString(16).padStart(8, '0');
    },

    freeze() { frozen = true; },
    /**
     * 按注册顺序返回 `{id, name}[]` 只读快照（§4.1 v1.16 补记）。
     * 唯一消费方是 §4.5.4 背包物品集合构建（冷路径、一次性），
     * **禁止**进入 meshing/物理热路径（热路径仍走 typed 表 + 数字 ID）。
     * 冻结后结果不变，调用方可安全缓存。
     */
    all() {
      const out = new Array(count);
      for (let id = 0; id < count; id++) out[id] = { id, name: idToName[id] };
      return out;
    },
    idOf(name) { return nameToId.get(name); },
    nameOf(id) { return idToName[id]; },
    geometryNameOf(id) { return geometryNames[geometryTable[id]]; },
    /** 向下 Y 碰撞支撑（M2-7）：仅 cloud 为 true */
    supportsPlayer(id) { return supportsPlayerTable[id] === 1; },
    /**
     * 该方块是否不可被破坏（M8）。未知 id 返回 false（防御：不存在的方块不该被当成不可破坏）。
     * 三个消费者共用：`Player.digBlock()` 徒手挖块 / `weapon-target-policy.js` 枪械破坏 /
     * `computeExplosion()` 爆炸过滤。各写一份字面量会漂移出「TNT 炸得掉但玩家挖不掉」的撕裂语义。
     * @param {number} id @returns {boolean}
     */
    isIndestructible(id) {
      return Number.isInteger(id) && id >= 0 && id < MAX_BLOCKS ? indestructibleTable[id] === 1 : false;
    },
    /**
     * 该方块是否是**完整六面体**（占满整格的实心立方体，可显示挖掘裂痕）。
     *
     * 2026-12-15 用户裁定：徒手四连挥的裂痕只给「有完整六个面」的方块；台阶、栏杆、
     * 花草/藤蔓、轨道、门、梯子等异形几何，以及矿车这类非实心/不渲染的占位方块
     * 一律不出裂痕。判据 = **派生**（实心 + 非 none 通道 + geometry 为 box/cube），
     * 不是名字白名单 —— 新增异形方块只要按既有口径声明 geometry，就自动不参与裂痕
     * （与 `isPlant` / `hollowOccluderTable` 同一手法，红线 1：声明侧单一权威）。
     * 唯一消费方是 `Player._syncArmDigCrack()`。
     * @param {number} id @returns {boolean}
     */
    isFullCube(id) {
      if (!Number.isInteger(id) || id < 0 || id >= MAX_BLOCKS) return false;
      if (solidTable[id] !== 1) return false;
      if (cullTable[id] === CULL_MODES.none) return false;
      const geom = geometryNames[geometryTable[id]];
      return geom === 'box' || geom === 'cube';
    },
    /**
     * 该方块是否向太阳阴影贴图投射（§4.4.4）。未知 id 返回 false（防御：不认识的方块
     * 不该投影）。消费方只有 mesher 一处，但走表而非在 mesher 里写字面量名单 ——
     * 与 `indestructibleTable` 同一手法（红线 1：声明侧单一权威）。
     * @param {number} id @returns {boolean}
     */
    castsShadow(id) {
      return Number.isInteger(id) && id >= 0 && id < MAX_BLOCKS ? shadowCastTable[id] === 1 : false;
    },
    /**
     * 该方块是否是「可被覆盖的地表植物」（草 / 花 / 蘑菇 / 藤 / 睡莲）。
     *
     * 判据 = **非实心 + cutout 通道**（`solidTable=0 && cullTable=1`），不是名字白名单：
     * 新增植物只要按既有口径声明（`solid:false` + `cullMode:'cutout'`）就自动纳入，
     * 不需要改任何消费者（与 `hollowOccluderTable` 同一「派生而非声明」手法，红线 1）。
     *
     * ⚠️ **水与 alias 刻意不算**：水/沼泽水是 `transparent` 通道、`mine_cart`/`bed_alias_block`
     * 是 `none` 通道。把水算进来会让「炮塔/结构的地面」下沉到水底（用户没要求的语义变更）。
     * ⚠️ `hanging_lamp`（吊灯）也落在 cutout + 非实心，故它同样被判为可覆盖 —— 它是装饰件、
     * 无碰撞，与花草同类；若将来要保住它，须给它单独的声明位而不是在此加名字例外。
     *
     * 消费方：`TurretService.place()`（origin 归一 + 蓝图格占用判据）。
     * @param {number} id @returns {boolean}
     */
    isPlant(id) {
      return Number.isInteger(id) && id >= 0 && id < MAX_BLOCKS
        ? solidTable[id] === 0 && cullTable[id] === CULL_MODES.cutout
        : false;
    },
    /**
     * 红石导电块（2026-12-16，引线爬台阶）：原版 isRedstoneConductor 的派生口径。
     * 判据 = solid + opaque 通道 + 整格 box 几何（玻璃 transparent、树叶 cutout、
     * 台阶/半砖/栅栏等非 box 几何一律非导电）。未知 id 返回 false。
     * @param {number} id @returns {boolean}
     */
    isRedstoneConductor(id) {
      return Number.isInteger(id) && id >= 0 && id < MAX_BLOCKS
        ? redstoneConductorTable[id] === 1
        : false;
    },
    /**
     * 坚固顶面（2026-12-16，引线爬台阶）：原版 `canSurviveOn` → `isFaceSturdy(UP)`（FULL）的派生。
     * 完整立方体（含玻璃/树叶）+ 倒置半砖/倒置台阶/活板门；正向半砖与正台阶不在其中。
     * @param {number} id @returns {boolean}
     */
    isTopSturdy(id) {
      return Number.isInteger(id) && id >= 0 && id < MAX_BLOCKS
        ? topSturdyTable[id] === 1
        : false;
    },
    /**
     * 整面坚固（2026-12-16，引线爬台阶）：六面全占满的实心方块（solid + box/cube）。
     * 对应原版 getConnectingSide 里 `isFaceSturdy(opposite)`：整块才画 UP 竖片，
     * 半砖/倒置半砖等仅顶面坚固的方块画水平臂（SIDE）。
     * @param {number} id @returns {boolean}
     */
    isFullSturdy(id) {
      return Number.isInteger(id) && id >= 0 && id < MAX_BLOCKS
        ? fullSturdyTable[id] === 1
        : false;
    },
  };
}

/** 预填充全部方块的生产单例（main.js / worker 各自构建，数据同源） */
export function buildDefaultRegistry() {
  // 延迟 import 避免循环依赖；blocks-data.js 只含数据
  return import('./blocks-data.js').then(({ BLOCKS }) => {
    const reg = createRegistry();
    for (const def of BLOCKS) reg.register(def.name, def);
    reg.freeze();
    return reg;
  });
}
