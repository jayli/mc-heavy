// tools/corner-guard-textures-fingerprint.mjs — 角楼贴图入库的定义表与指纹（唯一权威）
//
// 权威：`tools/corner-guard-textures.mjs` 与 `tools/check-data.mjs` 都从这里 import。
// 来源：PrismarineJS/minecraft-assets（MC 本体资产），与建筑蓝图的上游 MineColonies
//       是**两条独立来源链**（MineColonies 仓不含任何原版方块贴图）。
//
// ⚠️ node 侧模块（要读文件），不进 `src/`，浏览器不消费。
// ⚠️ **版本号进指纹**（`CORNER_GUARD_ASSETS_VERSION`）：换版本而不重烘 = 静默过期，
//    `check:data` 的 `[角楼贴图]` 环节会抓到（照 camp 分支 §2 的口径）。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 源贴图目录（仓库外，用户 2026-12-07 指定）。1.20.2 = 本地可得的最接近 1.20.1 的版本 */
export const CORNER_GUARD_TEX_SRC_DIR = path.join(
  ROOT, '..', 'mc', 'minecraft-assets-1', 'data', '1.20.2', 'blocks',
);

/** 源版本号（进指纹；换版本必须重烘） */
export const CORNER_GUARD_ASSETS_VERSION = '1.20.2';

/** 产物目录（`assets/textures/` —— 会被 `build-atlas` 递归扫描，故本脚本不写 src/ 目录） */
export const CORNER_GUARD_TEX_OUTPUT_DIR = path.join(ROOT, 'assets', 'textures');

/**
 * 目标贴图名 → 源贴图名（`data/1.20.2/blocks/` 下，去 `.png`）。
 *
 * ⚠️ **`lantern` 已按用户 2026-12-07 裁定删除**（方块本身也删了）：
 *   复用 `hanging_lamp` 几何时 UV 分区不跟着新贴图走 ⇒ 渲染出来基本是空的。
 *   贴图文件 `assets/textures/lantern.png` 一并删除（atlas 会递归扫描该目录）。
 *
 * ⚠️ **`stone_brick_wall` / `oak_fence` 不在此表**：原版墙/栅栏复用母材质贴图
 *    （`blocks_models.json` 实测 `stone_brick_wall_post.textures.wall = minecraft:block/stone_bricks`），
 *    本仓已有 `Stone_Bricks` / `Acacia_Planks` tile ⇒ **零新贴图**。
 */
export const CORNER_GUARD_TEXTURES = Object.freeze({
  // 铁栏杆：独立贴图（16×16 单帧），4 根竖条 + 3 道横档
  iron_bars: Object.freeze({ source: 'iron_bars' }),
  // 深色橡树叶：独立贴图（16×16 单帧），走 cutout 通道
  dark_oak_leaves: Object.freeze({ source: 'dark_oak_leaves' }),
  // 海晶灯：16×80 动画条（5 帧）⇒ 取第 0 帧
  sea_lantern: Object.freeze({ source: 'sea_lantern' }),
  // 深色橡木门：上下两半各一张（16×16 单帧）
  dark_oak_door_top: Object.freeze({ source: 'dark_oak_door_top' }),
  dark_oak_door_bottom: Object.freeze({ source: 'dark_oak_door_bottom' }),
});

/** 源图第 0 帧的冻结 RGB 均值（只算不透明像素）+ 源尺寸。**全部实测**，不是估的。 */
export const CORNER_GUARD_TEX_FROZEN = Object.freeze({
  iron_bars: Object.freeze({ size: [16, 16], frames: 1, mean: [136.8448, 139.2069, 135.5690], opaque: 116 }),
  dark_oak_leaves: Object.freeze({ size: [16, 16], frames: 1, mean: [150.8324, 150.9665, 150.8324], opaque: 179 }),
  sea_lantern: Object.freeze({ size: [16, 80], frames: 5, mean: [172.2148, 200.1914, 190.7813], opaque: 256 }),
  dark_oak_door_top: Object.freeze({ size: [16, 16], frames: 1, mean: [76.6172, 51.7734, 25.2656], opaque: 256 }),
  dark_oak_door_bottom: Object.freeze({ size: [16, 16], frames: 1, mean: [73.4883, 49.1602, 23.9727], opaque: 256 }),
});

/** 源版本号可读性自检（`--census` 打印用，不进指纹） */
export function cornerGuardTexturesSourceInfo() {
  return { dir: CORNER_GUARD_TEX_SRC_DIR, version: CORNER_GUARD_ASSETS_VERSION };
}

/**
 * 输入指纹 = 源图 sha256 串 + 定义表 sha256 + 版本号。
 *
 * ⚠️ **已知盲区**（AGENTS.md）：只改烘焙算法而不动参数时指纹不变 ⇒ 靠冻结均值断言兜住。
 */
export function cornerGuardTexturesFingerprint() {
  const parts = [];
  for (const [name, def] of Object.entries(CORNER_GUARD_TEXTURES)) {
    const src = path.join(CORNER_GUARD_TEX_SRC_DIR, `${def.source}.png`);
    if (!fs.existsSync(src)) {
      throw new Error(
        `[角楼贴图] 源图缺失：${src}`
        + '（源在仓库外 `~/jaylli/mc/minecraft-assets-1`；本脚本与 check:data 都需要它）',
      );
    }
    parts.push(`${name}:${createHash('sha256').update(fs.readFileSync(src)).digest('hex').slice(0, 16)}`);
  }
  const sourceSha256 = createHash('sha256').update(parts.join('|')).digest('hex');
  const paramsSha256 = createHash('sha256')
    .update(JSON.stringify({
      CORNER_GUARD_ASSETS_VERSION,
      CORNER_GUARD_TEXTURES,
      CORNER_GUARD_TEX_FROZEN,
    }))
    .digest('hex');
  return {
    input: `${sourceSha256.slice(0, 12)}:${paramsSha256.slice(0, 12)}`,
    sourceSha256,
    paramsSha256,
    origin: 'PrismarineJS/minecraft-assets (Minecraft 本体资产抽取)',
  };
}
