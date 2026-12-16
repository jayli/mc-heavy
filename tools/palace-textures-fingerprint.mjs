// tools/palace-textures-fingerprint.mjs — 宫殿贴图入库的定义表与指纹（唯一权威）
//
// 权威：`tools/bake-palace-textures.mjs` 与 `tools/check-data.mjs` 都从这里 import。
// 来源：PrismarineJS/minecraft-assets（MC 本体资产，用户 2026-12-16 指定
//       `~/jaylli/mc/minecraft-assets-1`）。
//
// ⚠️ node 侧模块（要读文件），不进 `src/`，浏览器不消费。
// ⚠️ 版本号进指纹（`PALACE_ASSETS_VERSION`）：换版本而不重烘 = 静默过期。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 源贴图目录（仓库外，用户 2026-12-16 指定）。1.21.1 与宫殿 schem DataVersion 3955 同版 */
export const PALACE_TEX_SRC_DIR = path.join(
  ROOT, '..', 'mc', 'minecraft-assets-1', 'data', '1.21.1', 'blocks',
);

/** 源版本号（进指纹；换版本必须重烘） */
export const PALACE_ASSETS_VERSION = '1.21.1';

/** 产物目录（`assets/textures/` —— 会被 `build-atlas` 递归扫描） */
export const PALACE_TEX_OUTPUT_DIR = path.join(ROOT, 'assets', 'textures');

/** meta 产物 */
export const PALACE_TEX_META = path.join(ROOT, 'assets', 'textures', 'palace_textures.meta.json');

/**
 * 目标贴图名 → 源贴图名（`data/1.21.1/blocks/` 下，去 `.png`）。
 *
 * 65 张：全部是 16×16 单帧（lantern/kelp/kelp_plant/seagrass 是动画条，
 * 烘焙时按 16 行取第 0 帧，照 `sea_lantern` 先例）。
 * 复用 5 张既有 tile 不在此表：Bricks / planks_birch / Oak_Planks / Glass / native_planks_spruce。
 */
export const PALACE_TEXTURES = Object.freeze({
  // 石英族
  quartz_block_bottom: Object.freeze({ source: 'quartz_block_bottom' }),
  quartz_block_side: Object.freeze({ source: 'quartz_block_side' }),
  quartz_block_top: Object.freeze({ source: 'quartz_block_top' }),
  quartz_pillar: Object.freeze({ source: 'quartz_pillar' }),
  quartz_pillar_top: Object.freeze({ source: 'quartz_pillar_top' }),
  chiseled_quartz_block: Object.freeze({ source: 'chiseled_quartz_block' }),
  chiseled_quartz_block_top: Object.freeze({ source: 'chiseled_quartz_block_top' }),
  // 混凝土
  white_concrete: Object.freeze({ source: 'white_concrete' }),
  pink_concrete: Object.freeze({ source: 'pink_concrete' }),
  black_concrete: Object.freeze({ source: 'black_concrete' }),
  // 羊毛
  white_wool: Object.freeze({ source: 'white_wool' }),
  brown_wool: Object.freeze({ source: 'brown_wool' }),
  black_wool: Object.freeze({ source: 'black_wool' }),
  lime_wool: Object.freeze({ source: 'lime_wool' }),
  red_wool: Object.freeze({ source: 'red_wool' }),
  // 樱花木
  cherry_planks: Object.freeze({ source: 'cherry_planks' }),
  stripped_cherry_log: Object.freeze({ source: 'stripped_cherry_log' }),
  stripped_cherry_log_top: Object.freeze({ source: 'stripped_cherry_log_top' }),
  // 染色玻璃 / 玻璃板
  light_gray_stained_glass: Object.freeze({ source: 'light_gray_stained_glass' }),
  pink_stained_glass: Object.freeze({ source: 'pink_stained_glass' }),
  white_stained_glass: Object.freeze({ source: 'white_stained_glass' }),
  black_stained_glass: Object.freeze({ source: 'black_stained_glass' }),
  tinted_glass: Object.freeze({ source: 'tinted_glass' }),
  // 灯 / 链
  lantern: Object.freeze({ source: 'lantern' }),
  chain: Object.freeze({ source: 'chain' }),
  pearlescent_froglight_side: Object.freeze({ source: 'pearlescent_froglight_side' }),
  pearlescent_froglight_top: Object.freeze({ source: 'pearlescent_froglight_top' }),
  verdant_froglight_side: Object.freeze({ source: 'verdant_froglight_side' }),
  verdant_froglight_top: Object.freeze({ source: 'verdant_froglight_top' }),
  // 紫水晶
  amethyst_cluster: Object.freeze({ source: 'amethyst_cluster' }),
  budding_amethyst: Object.freeze({ source: 'budding_amethyst' }),
  // 水生装饰
  brain_coral_fan: Object.freeze({ source: 'brain_coral_fan' }),
  bubble_coral_fan: Object.freeze({ source: 'bubble_coral_fan' }),
  fire_coral_fan: Object.freeze({ source: 'fire_coral_fan' }),
  horn_coral_fan: Object.freeze({ source: 'horn_coral_fan' }),
  dead_brain_coral_fan: Object.freeze({ source: 'dead_brain_coral_fan' }),
  tube_coral: Object.freeze({ source: 'tube_coral' }),
  kelp: Object.freeze({ source: 'kelp' }),
  kelp_plant: Object.freeze({ source: 'kelp_plant' }),
  seagrass: Object.freeze({ source: 'seagrass' }),
  sea_pickle: Object.freeze({ source: 'sea_pickle' }),
  // 花 / 盆栽
  peony_top: Object.freeze({ source: 'peony_top' }),
  lilac_top: Object.freeze({ source: 'lilac_top' }),
  rose_bush_top: Object.freeze({ source: 'rose_bush_top' }),
  flower_pot: Object.freeze({ source: 'flower_pot' }),
  potted_flowering_azalea_bush_side: Object.freeze({ source: 'potted_flowering_azalea_bush_side' }),
  blue_orchid: Object.freeze({ source: 'blue_orchid' }),
  red_tulip: Object.freeze({ source: 'red_tulip' }),
  cherry_sapling: Object.freeze({ source: 'cherry_sapling' }),
  bamboo_stalk: Object.freeze({ source: 'bamboo_stalk' }),
  // 书架
  bookshelf: Object.freeze({ source: 'bookshelf' }),
  // 活板门
  cherry_trapdoor: Object.freeze({ source: 'cherry_trapdoor' }),
  birch_trapdoor: Object.freeze({ source: 'birch_trapdoor' }),
  jungle_trapdoor: Object.freeze({ source: 'jungle_trapdoor' }),
  spruce_trapdoor: Object.freeze({ source: 'spruce_trapdoor' }),
  acacia_trapdoor: Object.freeze({ source: 'acacia_trapdoor' }),
  iron_trapdoor: Object.freeze({ source: 'iron_trapdoor' }),
  // 门（下半贴图）
  spruce_door_bottom: Object.freeze({ source: 'spruce_door_bottom' }),
  birch_door_bottom: Object.freeze({ source: 'birch_door_bottom' }),
  acacia_door_bottom: Object.freeze({ source: 'acacia_door_bottom' }),
  iron_door_bottom: Object.freeze({ source: 'iron_door_bottom' }),
  jungle_door_bottom: Object.freeze({ source: 'jungle_door_bottom' }),
  oak_door_bottom: Object.freeze({ source: 'oak_door_bottom' }),
  // 墙
  diorite: Object.freeze({ source: 'diorite' }),
});

/** 源图冻结尺寸/帧数/第 0 帧 RGB 均值（全部实测；均值只算不透明像素） */
export const PALACE_TEX_FROZEN = Object.freeze({
  quartz_block_bottom: Object.freeze({ size: [16, 16], frames: 1, mean: [236.8438, 230.3750, 223.9063], opaque: 256 }),
  quartz_block_top: Object.freeze({ size: [16, 16], frames: 1, mean: [235.7813, 229.9023, 222.9570], opaque: 256 }),
  quartz_block_side: Object.freeze({ size: [16, 16], frames: 1, mean: [235.7813, 229.9023, 222.9570], opaque: 256 }),
  quartz_pillar: Object.freeze({ size: [16, 16], frames: 1, mean: [235.5000, 230.6875, 224.0000], opaque: 256 }),
  quartz_pillar_top: Object.freeze({ size: [16, 16], frames: 1, mean: [235.1133, 229.8125, 222.9531], opaque: 256 }),
  chiseled_quartz_block: Object.freeze({ size: [16, 16], frames: 1, mean: [231.8633, 226.8633, 218.0039], opaque: 256 }),
  chiseled_quartz_block_top: Object.freeze({ size: [16, 16], frames: 1, mean: [231.5586, 226.5742, 217.1836], opaque: 256 }),
  white_concrete: Object.freeze({ size: [16, 16], frames: 1, mean: [207.1094, 213.0781, 214.0742], opaque: 256 }),
  pink_concrete: Object.freeze({ size: [16, 16], frames: 1, mean: [213.5000, 101.0117, 142.8672], opaque: 256 }),
  black_concrete: Object.freeze({ size: [16, 16], frames: 1, mean: [8.4023, 10.4023, 15.4023], opaque: 256 }),
  white_wool: Object.freeze({ size: [16, 16], frames: 1, mean: [233.5898, 236.2969, 236.7734], opaque: 256 }),
  brown_wool: Object.freeze({ size: [16, 16], frames: 1, mean: [114.2344, 71.6094, 40.5859], opaque: 256 }),
  black_wool: Object.freeze({ size: [16, 16], frames: 1, mean: [20.6016, 21.2969, 25.6328], opaque: 256 }),
  lime_wool: Object.freeze({ size: [16, 16], frames: 1, mean: [112.2109, 185.1953, 25.7969], opaque: 256 }),
  red_wool: Object.freeze({ size: [16, 16], frames: 1, mean: [160.9688, 39.3203, 34.6406], opaque: 256 }),
  cherry_planks: Object.freeze({ size: [16, 16], frames: 1, mean: [226.5117, 178.7266, 172.7148], opaque: 256 }),
  stripped_cherry_log: Object.freeze({ size: [16, 16], frames: 1, mean: [215.0781, 145.1602, 148.9453], opaque: 256 }),
  stripped_cherry_log_top: Object.freeze({ size: [16, 16], frames: 1, mean: [221.0391, 164.5547, 157.6680], opaque: 256 }),
  light_gray_stained_glass: Object.freeze({ size: [16, 16], frames: 1, mean: [153.0000, 153.0000, 153.0000], opaque: 256 }),
  pink_stained_glass: Object.freeze({ size: [16, 16], frames: 1, mean: [242.0000, 127.0000, 165.0000], opaque: 256 }),
  white_stained_glass: Object.freeze({ size: [16, 16], frames: 1, mean: [255.0000, 255.0000, 255.0000], opaque: 256 }),
  black_stained_glass: Object.freeze({ size: [16, 16], frames: 1, mean: [25.0000, 25.0000, 25.0000], opaque: 256 }),
  tinted_glass: Object.freeze({ size: [16, 16], frames: 1, mean: [43.5039, 38.9375, 45.5781], opaque: 256 }),
  lantern: Object.freeze({ size: [16, 48], frames: 3, mean: [106.6038, 92.4151, 84.7547], opaque: 106 }),
  chain: Object.freeze({ size: [16, 16], frames: 1, mean: [51.3750, 57.9286, 74.3929], opaque: 56 }),
  pearlescent_froglight_side: Object.freeze({ size: [16, 16], frames: 1, mean: [235.5000, 224.9805, 228.5156], opaque: 256 }),
  pearlescent_froglight_top: Object.freeze({ size: [16, 16], frames: 1, mean: [245.7266, 240.0547, 239.6641], opaque: 256 }),
  verdant_froglight_side: Object.freeze({ size: [16, 16], frames: 1, mean: [211.2109, 234.6445, 208.2500], opaque: 256 }),
  verdant_froglight_top: Object.freeze({ size: [16, 16], frames: 1, mean: [229.2578, 244.4609, 228.1094], opaque: 256 }),
  amethyst_cluster: Object.freeze({ size: [16, 16], frames: 1, mean: [163.8500, 126.8643, 207.2643], opaque: 140 }),
  budding_amethyst: Object.freeze({ size: [16, 16], frames: 1, mean: [132.4180, 96.1914, 186.7656], opaque: 256 }),
  brain_coral_fan: Object.freeze({ size: [16, 16], frames: 1, mean: [202.5789, 84.1895, 153.9368], opaque: 95 }),
  bubble_coral_fan: Object.freeze({ size: [16, 16], frames: 1, mean: [160.0893, 32.5714, 159.4286], opaque: 112 }),
  fire_coral_fan: Object.freeze({ size: [16, 16], frames: 1, mean: [158.7619, 34.7905, 45.5619], opaque: 105 }),
  horn_coral_fan: Object.freeze({ size: [16, 16], frames: 1, mean: [205.9787, 183.0000, 61.0319], opaque: 94 }),
  dead_brain_coral_fan: Object.freeze({ size: [16, 16], frames: 1, mean: [132.9263, 125.2421, 121.2842], opaque: 95 }),
  tube_coral: Object.freeze({ size: [16, 16], frames: 1, mean: [47.6405, 83.4314, 197.0719], opaque: 153 }),
  kelp: Object.freeze({ size: [16, 320], frames: 20, mean: [87.7600, 141.9200, 45.1200], opaque: 50 }),
  kelp_plant: Object.freeze({ size: [16, 320], frames: 20, mean: [86.9406, 130.5347, 42.8515], opaque: 101 }),
  seagrass: Object.freeze({ size: [16, 288], frames: 18, mean: [51.2468, 126.3766, 8.6234], opaque: 77 }),
  sea_pickle: Object.freeze({ size: [16, 16], frames: 1, mean: [90.4074, 97.4352, 39.5880], opaque: 216 }),
  peony_top: Object.freeze({ size: [16, 16], frames: 1, mean: [129.6636, 126.5273, 139.4909], opaque: 110 }),
  lilac_top: Object.freeze({ size: [16, 16], frames: 1, mean: [154.6400, 125.0133, 147.4933], opaque: 75 }),
  rose_bush_top: Object.freeze({ size: [16, 16], frames: 1, mean: [131.0430, 66.1183, 37.3871], opaque: 93 }),
  flower_pot: Object.freeze({ size: [16, 16], frames: 1, mean: [124.1400, 68.6000, 53.4200], opaque: 50 }),
  potted_flowering_azalea_bush_side: Object.freeze({ size: [16, 16], frames: 1, mean: [109.6724, 113.5690, 69.6207], opaque: 58 }),
  blue_orchid: Object.freeze({ size: [16, 16], frames: 1, mean: [47.2955, 162.5000, 168.2727], opaque: 44 }),
  red_tulip: Object.freeze({ size: [16, 16], frames: 1, mean: [89.5510, 128.5714, 32.9388], opaque: 49 }),
  cherry_sapling: Object.freeze({ size: [16, 16], frames: 1, mean: [164.0656, 117.9016, 143.1885], opaque: 122 }),
  bamboo_stalk: Object.freeze({ size: [16, 16], frames: 1, mean: [93.6328, 144.4648, 19.5000], opaque: 256 }),
  bookshelf: Object.freeze({ size: [16, 16], frames: 1, mean: [117.4297, 94.5664, 59.8203], opaque: 256 }),
  cherry_trapdoor: Object.freeze({ size: [16, 16], frames: 1, mean: [226.4500, 178.5909, 172.4000], opaque: 220 }),
  birch_trapdoor: Object.freeze({ size: [16, 16], frames: 1, mean: [207.0156, 194.3906, 157.1016], opaque: 256 }),
  jungle_trapdoor: Object.freeze({ size: [16, 16], frames: 1, mean: [152.8692, 110.3505, 77.4813], opaque: 214 }),
  spruce_trapdoor: Object.freeze({ size: [16, 16], frames: 1, mean: [103.6875, 79.0430, 47.8555], opaque: 256 }),
  acacia_trapdoor: Object.freeze({ size: [16, 16], frames: 1, mean: [156.6990, 87.2041, 51.2704], opaque: 196 }),
  iron_trapdoor: Object.freeze({ size: [16, 16], frames: 1, mean: [202.9818, 202.2364, 202.2364], opaque: 220 }),
  spruce_door_bottom: Object.freeze({ size: [16, 16], frames: 1, mean: [105.8672, 80.3828, 48.8633], opaque: 256 }),
  birch_door_bottom: Object.freeze({ size: [16, 16], frames: 1, mean: [208.3516, 194.0195, 144.2500], opaque: 256 }),
  acacia_door_bottom: Object.freeze({ size: [16, 16], frames: 1, mean: [162.9130, 91.7446, 57.3804], opaque: 184 }),
  iron_door_bottom: Object.freeze({ size: [16, 16], frames: 1, mean: [195.7305, 194.7656, 194.7656], opaque: 256 }),
  jungle_door_bottom: Object.freeze({ size: [16, 16], frames: 1, mean: [158.1445, 113.6055, 78.7500], opaque: 256 }),
  oak_door_bottom: Object.freeze({ size: [16, 16], frames: 1, mean: [138.7266, 108.1406, 62.3828], opaque: 256 }),
  diorite: Object.freeze({ size: [16, 16], frames: 1, mean: [188.7188, 188.4531, 188.9805], opaque: 256 }),
});

/** 源图绝对路径 */
export function palaceSourcePath(name) {
  return path.join(PALACE_TEX_SRC_DIR, `${PALACE_TEXTURES[name].source}.png`);
}

/** 产物绝对路径 */
export function palaceOutputPath(name) {
  return path.join(PALACE_TEX_OUTPUT_DIR, `${name}.png`);
}

/** 文件 sha256（check:data 与烘焙器共用） */
export function fileSha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/**
 * 输入指纹 = 源图 sha256 串 + 定义表 sha256 + 版本号。
 *
 * ⚠️ 已知盲区（AGENTS.md）：只改烘焙算法而不动参数时指纹不变 ⇒ 靠冻结均值断言兜住。
 */
export function palaceTexturesFingerprint() {
  const parts = [];
  for (const [name, def] of Object.entries(PALACE_TEXTURES)) {
    const src = path.join(PALACE_TEX_SRC_DIR, `${def.source}.png`);
    if (!fs.existsSync(src)) {
      throw new Error(
        `[宫殿贴图] 源图缺失：${src}`
        + '（源在仓库外 `~/jaylli/mc/minecraft-assets-1`；本脚本与 check:data 都需要它）',
      );
    }
    parts.push(`${name}:${createHash('sha256').update(fs.readFileSync(src)).digest('hex').slice(0, 16)}`);
  }
  const sourceSha256 = createHash('sha256').update(parts.join('|')).digest('hex');
  const paramsSha256 = createHash('sha256')
    .update(JSON.stringify({
      PALACE_ASSETS_VERSION,
      PALACE_TEXTURES,
      PALACE_TEX_FROZEN,
    }))
    .digest('hex');
  return {
    input: `${sourceSha256.slice(0, 12)}:${paramsSha256.slice(0, 12)}`,
    sourceSha256,
    paramsSha256,
    origin: 'PrismarineJS/minecraft-assets (Minecraft 本体资产抽取)',
  };
}
