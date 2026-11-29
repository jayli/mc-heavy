// tools/camp-classify.mjs — 蓝图源方块 → 本仓方块的分类（**纯函数**，零 node: 依赖）
//
// ⚠️ **本文件必须零 `node:` 依赖**：浏览器单测 `src/tests/test-camp-bake.js` 直接 import 它。
// 映射表在 `camp-map-data.mjs`、orient 表在 `camp-orient-data.mjs`（都零依赖）。
// **`src/**` 与浏览器单测绝不能 import `camp-fingerprint.mjs`**（依赖 node:fs → 白屏）。
//
// 手法照 `bake-town.mjs` 的 classify（已删分支的唯一先例），分支顺序载荷性：
// 空气 → 丢弃命名空间/名字 → structurize 占位（角色分流）→ domum → 非 minecraft throw
// → 台阶 → 半砖 → 门 → 床 → 栏杆（邻居派生）→ 直查表 → **throw**。
//
// ⚠️ **末尾必须 throw 而不是 return null**：`makeColumnSetter` 对未注册名静默 return，
// 那格变 air，而格数判据可能仍然「合理」（少一格看不出来）⇒ 建筑出现看不见的洞。

import {
  CAMP_BLOCK_MAP, CAMP_STAIR_MAP, CAMP_SLAB_MAP, CAMP_DOUBLE_SLAB_FULL,
  CAMP_DOMUM_MAP, CAMP_DROP_NAMESPACES, CAMP_DROP_NAMES,
  CAMP_SUBSTITUTION, CAMP_FLOOR_MAX_Y, CAMP_RAIL_SUFFIXES, CAMP_RAIL_NAMES,
} from './camp-map-data.mjs';
import { FACING_TO_ORIENT } from './camp-orient-data.mjs';

const AIR = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air']);

/** 是否空气（含三种 air 与空格） */
export const isAir = (p) => !p || !p.Name || AIR.has(p.Name);

/** 剥净命名空间；返回 {ns, short} */
function splitName(full) {
  const i = full.indexOf(':');
  return i < 0 ? { ns: 'minecraft', short: full } : { ns: full.slice(0, i), short: full.slice(i + 1) };
}

/**
 * 占位块的**角色**（烘焙期逐格算，运行期零逻辑）。
 *
 * 判据来自实测暴露面数（设计稿 §2.5）：sub 平均 0.75~1.26 面暴露 = 墙体特征，
 * solid 只 0.12~0.46 = 被埋在地基里。四路分流照 town 的 substitutionRole。
 *
 * @param {{at: Function}} bp
 * @returns {'floor'|'roof'|'wall'|'fallback'}
 */
export function substitutionRole(bp, x, y, z) {
  if (y <= CAMP_FLOOR_MAX_Y) return 'floor';
  if (isAir(bp.at(x, y + 1, z))) return 'roof';
  let solidHz = 0;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    if (!isAir(bp.at(x + dx, y, z + dz))) solidHz++;
  }
  return solidHz >= 2 ? 'wall' : 'fallback';
}

/**
 * 栏杆 / 铁栏杆的 orient —— **按邻居连接派生**（用户裁定：不得直查映射表丢朝向）。
 *
 * 实测标定（用真实 mesher 的 rotateOffset 量四个 orient 的延展轴）：
 *   · orient 0/2：x 跨度 = 1（沿 X，东西向直段）
 *   · orient 1/3：z 跨度 = 1（沿 Z，南北向直段）
 * 故南北连接 → 1，东西连接 → 0。
 *
 * 多轴连接（T 形 / 十字）取连接数多的轴；相同取 X（本仓无转角件几何，
 * 直段近似是有意偏离，设计稿 §4.6）。
 *
 * ⚠️ MC 的墙用 `low`/`tall`/`none`，栅栏用 `true`/`false` ⇒ 两者都要认。
 *
 * @param {object|undefined} props
 * @returns {number} 0..3
 */
export function railOrient(props) {
  if (!props) return 0;
  const on = (v) => v === 'true' || v === 'low' || v === 'tall';
  const x = (on(props.east) ? 1 : 0) + (on(props.west) ? 1 : 0);
  const z = (on(props.north) ? 1 : 0) + (on(props.south) ? 1 : 0);
  return z > x ? 1 : 0;
}

/** facing → orient，缺失一律 throw（静默取 0 会让整批台阶朝向错） */
function orientOf(props, fullName) {
  const o = FACING_TO_ORIENT[props.facing];
  if (o === undefined) {
    throw new Error(`facing 未知：「${props.facing ?? '(缺失)'}」（${fullName}）—— 补 FACING_TO_ORIENT`);
  }
  return o;
}

/** 台阶分流：half 决定正置/倒置，facing 决定 orient；shape 一律按直台阶（§4.6） */
function stairOf(short, props, fullName) {
  const pair = CAMP_STAIR_MAP[short];
  const o = orientOf(props, fullName);
  if (props.half === 'bottom') return { block: pair[0], meta: o };
  // ⚠️ 倒置 orient +2 mod 4（照 bake-ruined-citadel 的实测口径：
  //    planks_step_updown 是 planks_step 的精确上下颠倒，同 orient 下高侧方向相同）
  if (props.half === 'top') return { block: pair[1], meta: (o + 2) & 3 };
  throw new Error(`台阶 half 未知：「${props.half ?? '(缺失)'}」（${fullName}）`);
}

/** 半砖分流：bottom/top → 两个方块；double → 整块 */
function slabOf(short, props, fullName, pair, doubleMap) {
  if (props.type === 'double') {
    const full = doubleMap[short];
    if (!full) throw new Error(`double 半砖未登记整块目标：${short}`);
    return { block: full, meta: 0 };
  }
  if (props.type === 'top') return { block: pair[1], meta: 0 };
  if (props.type === 'bottom') return { block: pair[0], meta: 0 };
  throw new Error(`半砖 type 未知：「${props.type ?? '(缺失)'}」（${fullName}）`);
}

/**
 * 一个 palette 条目 + 坐标 → `{block, meta}`；`null` = 丢弃（当空气）。
 *
 * @param {{at: Function}} bp 蓝图访问器
 * @returns {{block: string, meta: number}|null}
 */
export function classify(bp, x, y, z) {
  const p = bp.at(x, y, z);
  if (isAir(p)) return null;
  const { ns, short } = splitName(p.Name);
  const props = p.Properties || {};

  // ① 整批丢弃的命名空间与名字
  if (CAMP_DROP_NAMESPACES.includes(ns)) return null;
  if (ns === 'minecraft' && CAMP_DROP_NAMES.includes(short)) return null;

  // ② structurize 占位块 → 按角色查表
  if (ns === 'structurize') {
    if (short === 'blocksolidsubstitution') return { block: CAMP_SUBSTITUTION.solid, meta: 0 };
    if (short === 'blockfluidsubstitution') return { block: CAMP_SUBSTITUTION.fluid, meta: 0 };
    if (short === 'blocksubstitution' || short === 'blocktagsubstitution') {
      return { block: CAMP_SUBSTITUTION[substitutionRole(bp, x, y, z)], meta: 0 };
    }
    throw new Error(`未映射的 structurize 占位块：${p.Name}（补 CAMP_SUBSTITUTION 分支）`);
  }

  // ③ domum_ornamentum：台阶类走台阶分支，panel 走半砖分流，其余查近似表
  if (ns === 'domum_ornamentum') {
    if (CAMP_STAIR_MAP[short]) return stairOf(short, props, p.Name);
    if (Object.prototype.hasOwnProperty.call(CAMP_DOMUM_MAP, short)) {
      const t = CAMP_DOMUM_MAP[short];
      if (Array.isArray(t)) {
        // ⚠️ **panel 用 `half` 而不是半砖的 `type`**（实测：它的 props 是
        //    `{half:'top', type:'vertically_striped', facing, open}` —— `type` 是**花纹样式**
        //    不是上下位置）。照半砖的 type 分流会恒 throw。
        if (props.half === 'top') return { block: t[1], meta: 0 };
        if (props.half === 'bottom') return { block: t[0], meta: 0 };
        throw new Error(`domum ${short} 的 half 未知：「${props.half ?? '(缺失)'}」（${p.Name}）`);
      }
      return t === '' ? null : { block: t, meta: 0 };
    }
    throw new Error(`未映射的 domum 方块：${p.Name}（补 CAMP_DOMUM_MAP）`);
  }

  if (ns !== 'minecraft') throw new Error(`未知命名空间：${p.Name}`);

  // ④ 台阶：half 决定正置/倒置，facing 决定 orient
  if (CAMP_STAIR_MAP[short]) return stairOf(short, props, p.Name);

  // ⑤ 半砖：bottom/top 分流；double → 整块
  if (/_slab$/.test(short)) {
    const pair = CAMP_SLAB_MAP[short];
    if (!pair) throw new Error(`未映射的半砖：${short}（补 CAMP_SLAB_MAP）`);
    return slabOf(short, props, p.Name, pair, CAMP_DOUBLE_SLAB_FULL);
  }

  // ⑥ 门：本仓是**单方块整门**（无方块状态机，§4.6）⇒ 不按 half 分上下。
  //    上游一扇门占 2 格（lower/upper），两格都映同一个方块 ⇒ 门洞被填满 2 格高。
  if (/_door$/.test(short)) {
    const t = CAMP_BLOCK_MAP[short] ?? short;
    return { block: t, meta: orientOf(props, p.Name) };
  }

  // ⑦ 床：head/tail 两个方块（本仓已有），按 facing 定 orient。
  //    ⚠️ 三色床（white/gray/red）全映到既有红床 —— 本仓床图是 Wiki 独立面图，
  //    与 MC entity 床图不同源（P0 实测最佳区块差 156），共 14 格在建筑内部（§4.6）。
  if (/_bed$/.test(short)) {
    const o = orientOf(props, p.Name);
    return { block: props.part === 'head' ? 'bed_head' : 'bed_tail', meta: o };
  }

  // ⑧ 栏杆 / 铁栏杆：按邻居连接派生 orient（实测 fence/bars 沿 X 一排）
  if (CAMP_RAIL_NAMES.includes(short) || CAMP_RAIL_SUFFIXES.some((s) => short.endsWith(s))) {
    const t = CAMP_BLOCK_MAP[short] ?? short;
    return { block: t, meta: railOrient(props) };
  }

  // ⑨ 名字直查映射表
  if (Object.prototype.hasOwnProperty.call(CAMP_BLOCK_MAP, short)) {
    const t = CAMP_BLOCK_MAP[short];
    return t === '' ? null : { block: t, meta: 0 };
  }

  throw new Error(`未映射的源方块：${p.Name}（补 CAMP_BLOCK_MAP 或加分类分支后重跑）`);
}