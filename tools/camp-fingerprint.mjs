// tools/camp-fingerprint.mjs — 沙漠兵营蓝图烘焙的参数、冻结指标与输入指纹
//
// 唯一权威（红线 1）：烘焙器 `bake-desert-camp.mjs` 与数据契约门 `check-data.mjs`
// 都从这里 import，不得各写一份。手法照 `ruined-citadel-fingerprint.mjs` / `town-fingerprint.mjs`。
//
// 映射表在 `camp-map-data.mjs`（零 node: 依赖），分类纯函数在 `camp-classify.mjs`；
// 本模块 re-export 供 node 侧一站式 import。
//
// ⚠️ 本文件依赖 `node:fs` / `node:crypto` ⇒ **只在 node 侧使用**。
// `src/**` 与浏览器单测**绝不能** import 它（会解析失败 → 模块不加载 → 白屏）。
//
// 素材来源：MineColonies (ldtteam/minecolonies, GPL-3.0)，MC 1.20.1 Forge。
// 用户 2026-11-28 裁定可任意使用；产物与脚本注明来源。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// FACING_TO_ORIENT 的唯一权威在 giant-pyramid-fingerprint.mjs（实测标定）。
// ⚠️ **import 而非另写一份**：medieval-ship 那份是逐值相同的副本，本模块不再增加第三份。
export { FACING_TO_ORIENT } from './giant-pyramid-fingerprint.mjs';

// 映射表与替换表的唯一权威在 camp-map-data.mjs（零 node: 依赖），
// 本模块 re-export 供 node 侧一站式 import，并把它们进指纹。
export {
  CAMP_BLOCK_MAP, CAMP_STAIR_MAP, CAMP_SLAB_MAP, CAMP_DOUBLE_SLAB_FULL,
  CAMP_DOMUM_MAP, CAMP_DROP_NAMESPACES, CAMP_DROP_NAMES,
  CAMP_SUBSTITUTION, CAMP_FLOOR_MAX_Y, CAMP_RAIL_SUFFIXES, CAMP_RAIL_NAMES,
} from './camp-map-data.mjs';
import {
  CAMP_BLOCK_MAP, CAMP_STAIR_MAP, CAMP_SLAB_MAP, CAMP_DOUBLE_SLAB_FULL,
  CAMP_DOMUM_MAP, CAMP_DROP_NAMESPACES, CAMP_DROP_NAMES,
  CAMP_SUBSTITUTION, CAMP_FLOOR_MAX_Y, CAMP_RAIL_SUFFIXES, CAMP_RAIL_NAMES,
} from './camp-map-data.mjs';
import { FACING_TO_ORIENT as ORIENT_COPY } from './camp-orient-data.mjs';
import { FACING_TO_ORIENT as ORIENT_AUTH } from './giant-pyramid-fingerprint.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

/**
 * 烘焙输入目录。
 *
 * ⚠️ **必须在 `assets/desert-camp/src/` 而不是 `assets/structures/`**：
 * 后者是产物目录，`check:data` 的 `[结构 JSON]` 环节会把里面每个 `.json` 当结构解析；
 * `.blueprint` 是 gzip+NBT，混进去会让门禁报错或静默跳过。
 */
export const CAMP_SRC_DIR = path.join(ROOT, 'assets', 'desert-camp', 'src', 'blueprints');
/** 产物目录（GEN Worker 从这里 fetch） */
export const CAMP_OUT_DIR = path.join(ROOT, 'assets', 'structures');
/** 伴生 meta（格数 / 尺寸 / 指纹），`check:data` 读它判过期 */
export const CAMP_META = path.join(CAMP_OUT_DIR, 'camp.meta.json');

/** 产物扁平数组步长：[x, y, z, paletteIdx, meta] */
export const CAMP_STRIDE = 5;

/**
 * 8 件建筑的定义 —— **唯一权威**。
 *
 * 选型依据见设计稿 §2.2/§2.3（方案 A 混合最省：已知材质 62.2%，缺口 8.4%）。
 * `role` 供 P3 的布局用：center 灯塔居中 / corner 四角守卫塔 / ring 环上六件。
 * `source` 是上游原路径（溯源用，入库后按 key 平铺）。
 *
 * ⚠️ **灯塔只有 ancientathens 一个风格有**（全 23 风格实测）⇒ 中心件无选型自由度。
 * ⚠️ **等级取 1 不是「最差」**：实测 cavern/default/barracks1 缺口 4.7%，
 *    而 barracks5 是 12.4% —— 等级高只是加装饰件，缺口反而涨。
 */
export const CAMP_BUILDINGS = Object.freeze({
  campLighthouse: Object.freeze({
    source: 'ancientathens/military/lighthouse1.blueprint',
    style: 'ancientathens', out: 'camp_lighthouse.json', role: 'center',
  }),
  campGuardTower: Object.freeze({
    source: 'medievaloak/military/guardtower2.blueprint',
    style: 'medievaloak', out: 'camp_guard_tower.json', role: 'corner',
  }),
  campBarracks: Object.freeze({
    source: 'cavern/military/default/barracks1.blueprint',
    style: 'cavern', out: 'camp_barracks.json', role: 'ring',
  }),
  campArchery: Object.freeze({
    source: 'cavern/military/default/archery1.blueprint',
    style: 'cavern', out: 'camp_archery.json', role: 'ring',
  }),
  campCombatAcademy: Object.freeze({
    source: 'cavern/military/default/combatacademy1.blueprint',
    style: 'cavern', out: 'camp_combat_academy.json', role: 'ring',
  }),
  campBarracksTower: Object.freeze({
    source: 'pagoda/military/barrackstower1.blueprint',
    style: 'pagoda', out: 'camp_barracks_tower.json', role: 'ring',
  }),
  campGatehouse: Object.freeze({
    source: 'ancientathens/military/gatehouse1.blueprint',
    style: 'ancientathens', out: 'camp_gatehouse.json', role: 'ring',
  }),
  campStable: Object.freeze({
    source: 'fortress/military/stable2.blueprint',
    style: 'fortress', out: 'camp_stable.json', role: 'ring',
  }),
  // 城门楼的 o=1 旋转变体（槽位要它贴东缘，转 90°）。
  // ⚠️ **烘焙期转好**（照 medieval_ship_o0..o3 先例）：运行期逐格旋转是 GEN 热路径
  //    上的额外计算（红线 3），而给 rasterizeStructure 加 orient 参数会动既有 8 个调用点。
  // ⚠️ **只烘需要的朝向**：11 个槽位里只有它非基准朝向 ⇒ 多 1 个变体，不是 8×4=32 个。
  campGatehouseO1: Object.freeze({
    source: 'ancientathens/military/gatehouse1.blueprint',
    style: 'ancientathens', out: 'camp_gatehouse_o1.json', role: 'ring',
    rotateFrom: 'campGatehouse', rotate: 1,
  }),
});

/**
 * 逐件冻结指标 —— **实测值**（`npm run camp -- --census` 可复现）。
 *
 * 烘焙器与 `check:data` 都比它：改了素材 / 映射表 / 算法后产物会变，
 * 而格数可能仍然「看着合理」⇒ 必须有逐项冻结才能抓到。
 *
 * ⚠️ **loX/hiX 与 loZ/hiZ 不对称是正常的**：偶数跳度居中后必然偏一格
 *    （如 width=26 ⇒ loX=-12, hiX=13）。P3 的布局要用精确 bbox，不能只存半宽。
 * ⚠️ **dropped 全是 minecolonies hut 逻辑桩**（13 格），不是映射漏项 ——
 *    映射漏项会 throw 而不是计入 dropped。
 */
export const CAMP_METRICS = Object.freeze({
  campLighthouse: Object.freeze({ cells: 1547, dropped: 1, sourceNonAir: 1548, width: 13, height: 28, depth: 18, paletteSize: 23, loX: -6, hiX: 6, loZ: -8, hiZ: 9, minY: 1, maxY: 28 }),
  campGuardTower: Object.freeze({ cells: 553, dropped: 1, sourceNonAir: 554, width: 7, height: 27, depth: 7, paletteSize: 15, loX: -3, hiX: 3, loZ: -3, hiZ: 3, minY: 1, maxY: 27 }),
  campBarracks: Object.freeze({ cells: 2234, dropped: 3, sourceNonAir: 2237, width: 26, height: 14, depth: 12, paletteSize: 13, loX: -12, hiX: 13, loZ: -5, hiZ: 6, minY: 1, maxY: 14 }),
  campArchery: Object.freeze({ cells: 2034, dropped: 1, sourceNonAir: 2035, width: 26, height: 14, depth: 12, paletteSize: 21, loX: -12, hiX: 13, loZ: -5, hiZ: 6, minY: 1, maxY: 14 }),
  campCombatAcademy: Object.freeze({ cells: 2046, dropped: 1, sourceNonAir: 2047, width: 26, height: 14, depth: 12, paletteSize: 19, loX: -12, hiX: 13, loZ: -5, hiZ: 6, minY: 1, maxY: 14 }),
  campBarracksTower: Object.freeze({ cells: 637, dropped: 2, sourceNonAir: 639, width: 11, height: 19, depth: 11, paletteSize: 16, loX: -5, hiX: 5, loZ: -5, hiZ: 5, minY: 1, maxY: 19 }),
  campGatehouse: Object.freeze({ cells: 675, dropped: 1, sourceNonAir: 676, width: 18, height: 19, depth: 6, paletteSize: 19, loX: -8, hiX: 9, loZ: -2, hiZ: 3, minY: 1, maxY: 19 }),
  campStable: Object.freeze({ cells: 512, dropped: 3, sourceNonAir: 515, width: 16, height: 20, depth: 16, paletteSize: 15, loX: -7, hiX: 8, loZ: -7, hiZ: 8, minY: 1, maxY: 20 }),
  campGatehouseO1: Object.freeze({ cells: 675, dropped: 1, sourceNonAir: 676, width: 6, height: 19, depth: 18, paletteSize: 19, loX: -2, hiX: 3, loZ: -8, hiZ: 9, minY: 1, maxY: 19 }),
});

/** 源蓝图完整路径（旋转变体指向它的源件 —— 变体没有自己的入库文件） */
export function campSourcePath(key) {
  const def = CAMP_BUILDINGS[key];
  return path.join(CAMP_SRC_DIR, `${def?.rotateFrom ?? key}.blueprint`);
}
/** 产物完整路径 */
export function campOutputPath(key) {
  return path.join(CAMP_OUT_DIR, CAMP_BUILDINGS[key].out);
}
/** 产物的 placement 类型名（= key，供 structure-json.js 的 STRUCTURE_FILES 映射） */
export function campTileName(key) {
  return key;
}

/** 文件 sha256 */
export function fileSha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/**
 * 输入指纹：源蓝图字节 + stride + 8 件定义。
 *
 * ⚠️ Task 2 会把**全部映射表与替换表**加进来（照 town 的「参数进指纹」口径）：
 * 改 `CAMP_SUBSTITUTION` 一个字就变指纹 ⇒ 门禁抓到「改了替换表忘重烘」。
 *
 * 已知盲区（与既有烘焙产物同口径）：只改**算法实现**而不动参数/素材时指纹不变 ——
 * 那类回归靠格数 / 尺寸 / palette 三条内容级判据兜住。
 */
export function campInputFingerprint() {
  // ⚠️ **两份 orient 表必须逐值相等**：浏览器副本（camp-orient-data）与 node 权威
  //    （giant-pyramid-fingerprint）漂移会让单测全绿而真实烘焙朝向错。
  if (JSON.stringify(ORIENT_COPY) !== JSON.stringify(ORIENT_AUTH)) {
    throw new Error('FACING_TO_ORIENT 两份不一致：'
      + `camp-orient-data=${JSON.stringify(ORIENT_COPY)} vs `
      + `giant-pyramid-fingerprint=${JSON.stringify(ORIENT_AUTH)}`);
  }
  const parts = [`stride:${CAMP_STRIDE}`];
  const sources = {};
  for (const [key, def] of Object.entries(CAMP_BUILDINGS)) {
    const src = campSourcePath(key);
    const sha = fs.existsSync(src) ? fileSha256(src) : 'missing';
    sources[key] = sha;
    parts.push(`${key}:${def.source}:${def.out}:${def.role}:${sha}`);
  }
  // ⚠️ **全部映射参数进指纹**（照 town 的口径）：改替换表一个字就变指纹
  //    ⇒ 门禁抓到「改了表忘重烘」。
  parts.push(`orient:${JSON.stringify(ORIENT_AUTH)}`);
  parts.push(`blockMap:${JSON.stringify(CAMP_BLOCK_MAP)}`);
  parts.push(`stairMap:${JSON.stringify(CAMP_STAIR_MAP)}`);
  parts.push(`slabMap:${JSON.stringify(CAMP_SLAB_MAP)}`);
  parts.push(`doubleSlab:${JSON.stringify(CAMP_DOUBLE_SLAB_FULL)}`);
  parts.push(`domumMap:${JSON.stringify(CAMP_DOMUM_MAP)}`);
  parts.push(`dropNs:${JSON.stringify(CAMP_DROP_NAMESPACES)}`);
  parts.push(`dropNames:${JSON.stringify(CAMP_DROP_NAMES)}`);
  parts.push(`substitution:${JSON.stringify(CAMP_SUBSTITUTION)}`);
  parts.push(`floorMaxY:${CAMP_FLOOR_MAX_Y}`);
  parts.push(`railSuffixes:${JSON.stringify(CAMP_RAIL_SUFFIXES)}`);
  parts.push(`railNames:${JSON.stringify(CAMP_RAIL_NAMES)}`);
  parts.push(`metrics:${JSON.stringify(CAMP_METRICS)}`);
  return {
    input: crypto.createHash('sha256').update(parts.join('|')).digest('hex'),
    sources,
  };
}