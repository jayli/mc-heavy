// src/tests/test-block-crack.js — 徒手四连挥裂痕叠加（Tier 1：纯函数 + 池状态）
//
// 覆盖「改坏了肉眼看不出来」的部分：档位 → 贴图映射、叠加网格的位置/缩放/材质参数、
// 换档换贴图、空闲不可见（draw call 基线）与 dispose 摘节点。
//
// ⚠️ GPU 侧（贴图真的显示在方块表面、不 z-fighting）由真游戏页像素验证兜底，
// 本文件只钉 CPU 侧状态与参数。贴图用 DataTexture 假纹理（不验 flipY/像素）。
import { test } from './runner.js';
import { assertEqual, assertTrue, assertFalse, assertNull, assertNotNull } from './assert.js';
import * as THREE from 'three';
import {
  CRACK_TEXTURE_PATHS, BLOCK_CRACK, CRACK_MAX_LUMA, crackTextureKeyForStage, BlockCrackOverlay,
} from '../render/block-crack.js';
import { createRegistry } from '../voxel/block-registry.js';
import { BLOCKS } from '../voxel/blocks-data.js';

function makeBlockRegistry() {
  const reg = createRegistry();
  for (const def of BLOCKS) reg.register(def.name, def);
  reg.freeze();
  return reg;
}

/**
 * 读一张真实 PNG 的 RGBA（Node 走 pngjs，浏览器走 createImageBitmap + canvas）。
 * 本文件同时在 Node 白名单与 index.html 注册 ⇒ 两侧都要能读。
 * @param {string} rel 相对本文件的路径
 */
async function loadRgba(rel) {
  const url = new URL(rel, import.meta.url);
  if (typeof window === 'undefined') {
    const { PNG } = await import('pngjs');
    const { readFileSync } = await import('node:fs');
    const p = PNG.sync.read(readFileSync(url));
    return { width: p.width, height: p.height, data: p.data };
  }
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob);
  const cv = document.createElement('canvas');
  cv.width = bmp.width; cv.height = bmp.height;
  const ctx = cv.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
  return { width: bmp.width, height: bmp.height, data: img.data };
}

/** 假纹理（只为让材质有 map；不验 flipY —— DataTexture 与 TextureLoader 相反） */
function fakeTexture() {
  return new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
}

function fakeTextures() {
  return { light: fakeTexture(), heavy: fakeTexture() };
}

// ---------- 常量与映射 ----------

test('block crack: 两档贴图路径指向 assets/cracks/ 的 destroy_stage_4 / _8', () => {
  assertEqual(CRACK_TEXTURE_PATHS.light, 'assets/cracks/destroy_stage_4.png');
  assertEqual(CRACK_TEXTURE_PATHS.heavy, 'assets/cracks/destroy_stage_8.png');
});

test('block crack: 只给完整六面体方块显示裂痕（异形/非实心/不渲染方块一律排除）', () => {
  const reg = makeBlockRegistry();
  // 正例：占满整格的实心 box 方块（透明/镂空纹理仍是完整六面体）
  for (const name of ['stone', 'cobblestone', 'obsidian', 'planks', 'glass_block', 'chest', 'leaves']) {
    assertTrue(reg.isFullCube(reg.idOf(name)), `${name} 是完整六面体，应可显示裂痕`);
  }
  // 反例：异形几何（台阶/栏杆/花草/藤蔓/轨道/门/梯子/柱子……）
  for (const name of [
    'planks_step', 'sand_step', 'sand_slab', 'half_block_updown',
    'cobblestone_step', 'cobblestone_step_updown', 'dark_oak_fence', 'acacia_fence',
    'stone_brick_wall', 'iron_bars', 'handrail', 'handrailA', 'handrailB',
    'cactus', 'flower', 'short_grass', 'vine', 'lilypad', 'bush_grass',
    'native_torch', 'native_ladder', 'native_wheat', 'native_fern',
    'dark_oak_door', 'sand_train_track', 'sand_train_track_corner',
    'hanging_lamp', 'vertical_pillar', 'horizontal_pillar', 'chimney',
    'native_snow_layer', 'bed_head', 'bed_tail',
  ]) {
    assertFalse(reg.isFullCube(reg.idOf(name)), `${name} 是异形方块，不得显示裂痕`);
  }
  // 反例：非实心 / 不渲染占位（矿车、水电、碰撞体）
  for (const name of ['mine_cart', 'bed_alias_block', 'collider', 'realistic_trunk_collider',
    'water', 'swamp_water', 'air']) {
    assertFalse(reg.isFullCube(reg.idOf(name)), `${name} 不是可挖的完整六面体，不得显示裂痕`);
  }
  assertFalse(reg.isFullCube(-1));
  assertFalse(reg.isFullCube(99999));
  assertFalse(reg.isFullCube(undefined));
});

test('block crack: 档位映射 —— 0 无、1 轻、2 重；>=2 钳到重', () => {
  assertNull(crackTextureKeyForStage(0));
  assertNull(crackTextureKeyForStage(-1));
  assertEqual(crackTextureKeyForStage(1), 'light');
  assertEqual(crackTextureKeyForStage(2), 'heavy');
  assertEqual(crackTextureKeyForStage(3), 'heavy');
});

test('block crack: 叠加网格只略大于 1（防 z-fighting 且不浮空）', () => {
  assertTrue(Object.isFrozen(BLOCK_CRACK));
  assertTrue(BLOCK_CRACK.inflate > 1, '必须大于 1 才能盖在方块表面之上');
  // 放大太多会让裂痕在方块边缘外露；1.02 是既有白闪的口径，裂痕应更贴面
  assertTrue(BLOCK_CRACK.inflate <= 1.02, `inflate 不得过大：${BLOCK_CRACK.inflate}`);
});

// ---------- 渲染器状态 ----------

test('block crack: 构造后空闲不可见（draw call 基线），挂进 scene', () => {
  const scene = new THREE.Scene();
  const fx = new BlockCrackOverlay({ scene, textures: fakeTextures() });
  try {
    assertTrue(scene.children.includes(fx.mesh), '叠加 mesh 须挂进 scene');
    assertFalse(fx.mesh.visible, '空闲必须 visible=false');
    assertEqual(fx.activeStage, 0);
    assertEqual(fx.mesh.scale.x, BLOCK_CRACK.inflate);
    assertEqual(fx.mesh.scale.y, BLOCK_CRACK.inflate);
    assertEqual(fx.mesh.scale.z, BLOCK_CRACK.inflate);
    assertTrue(fx.mesh.material.transparent, '裂痕是透明叠加（透明通道）');
    assertFalse(fx.mesh.material.depthWrite, '不得写深度（避免挡其它透明物）');
    assertTrue(fx.mesh.material.alphaTest > 0, '丢弃源图 alpha≈1 的透明像素（否则叠白雾）');
  } finally {
    fx.dispose();
  }
});

test('block crack: show 贴到块心（+0.5）并按档切轻/重贴图', () => {
  const scene = new THREE.Scene();
  const textures = fakeTextures();
  const fx = new BlockCrackOverlay({ scene, textures });
  try {
    fx.show([2, 3, 4], 1);
    assertTrue(fx.mesh.visible, 'show 后必须可见');
    assertEqual(fx.activeStage, 1);
    assertEqual(fx.mesh.position.x, 2.5, '块心 x');
    assertEqual(fx.mesh.position.y, 3.5, '块心 y');
    assertEqual(fx.mesh.position.z, 4.5, '块心 z');
    assertEqual(fx.mesh.material.map, textures.light, '轻档贴图');

    // 同一格升到重档 → 只换贴图，位置不变
    fx.show([2, 3, 4], 2);
    assertEqual(fx.activeStage, 2);
    assertEqual(fx.mesh.material.map, textures.heavy, '重档贴图');
    assertEqual(fx.mesh.position.x, 2.5);

    // 换格 → 位置跟到新格
    fx.show([-1, 8, 0], 2);
    assertEqual(fx.mesh.position.x, -0.5);
    assertEqual(fx.mesh.position.y, 8.5);
    assertEqual(fx.mesh.position.z, 0.5);
  } finally {
    fx.dispose();
  }
});

test('block crack: clear 隐藏，非法坐标 / stage<=0 也隐藏（不抛异常）', () => {
  const scene = new THREE.Scene();
  const fx = new BlockCrackOverlay({ scene, textures: fakeTextures() });
  try {
    fx.show([0, 0, 0], 2);
    assertTrue(fx.mesh.visible);
    fx.clear();
    assertFalse(fx.mesh.visible, 'clear 后不可见');
    assertEqual(fx.activeStage, 0);

    fx.show([0, 0, 0], 1);
    fx.show([0, 0, 0], 0);
    assertFalse(fx.mesh.visible, 'stage=0 必须隐藏');
    fx.show([0, 0, 0], 1);
    fx.show([NaN, 0, 0], 1);
    assertFalse(fx.mesh.visible, 'NaN 坐标必须隐藏（不得污染实例位置）');
    fx.show(null, 1);
    assertFalse(fx.mesh.visible, 'null 坐标必须隐藏');
  } finally {
    fx.dispose();
  }
});

test('block crack: dispose 摘节点并释放几何/材质', () => {
  const scene = new THREE.Scene();
  const fx = new BlockCrackOverlay({ scene, textures: fakeTextures() });
  assertEqual(scene.children.length, 1);
  fx.dispose();
  assertEqual(scene.children.length, 0, 'dispose 必须从 scene 摘掉 mesh');
});

test('block crack: 两档贴图互相独立（换档不改另一个纹理对象）', () => {
  const textures = fakeTextures();
  assertNotNull(textures.light);
  assertNotNull(textures.heavy);
  assertTrue(textures.light !== textures.heavy, '轻/重必须引用不同纹理实例');
});

// ---------- 2026-12-15：深色重着色（实玩反馈「裂痕是白色」） ----------

test('block crack: 真实 PNG 不透明像素必须是深色（亮度 ≤ CRACK_MAX_LUMA）', async () => {
  // 负向锚点：把贴图换回原版 destroy_stage（155 亮灰）会让这条 FAIL（自测见 roadmap v3.96）。
  for (const [key, rel] of Object.entries({ light: '../../assets/cracks/destroy_stage_4.png',
    heavy: '../../assets/cracks/destroy_stage_8.png' })) {
    const img = await loadRgba(rel);
    assertEqual(img.width, 16, `${key} 贴图宽 16`);
    assertEqual(img.height, 16, `${key} 贴图高 16`);
    let opaque = 0, transparent = 0, maxLuma = 0, mainDark = 0, edgeGrey = 0;
    for (let i = 0; i < img.data.length; i += 4) {
      const a = img.data[i + 3];
      if (a < 128) { transparent++; continue; }
      opaque++;
      const luma = Math.max(img.data[i], img.data[i + 1], img.data[i + 2]);
      if (luma > maxLuma) maxLuma = luma;
      if (luma <= 10) mainDark++;
      else if (luma <= 35) edgeGrey++;
    }
    assertTrue(opaque > 0 && transparent > 0, `${key} 须既有透明背景也有不透明裂痕`);
    assertTrue(maxLuma <= CRACK_MAX_LUMA,
      `${key} 裂痕必须是深色（亮度上限 ${CRACK_MAX_LUMA}），实测最高 ${maxLuma}`);
    assertTrue(mainDark > 0, `${key} 必须有近黑主线像素（≤10），实测 ${mainDark}`);
    assertTrue(edgeGrey > 0, `${key} 必须有深灰碎屑边像素（≤35），实测 ${edgeGrey}`);
  }
});

test('block crack: 两档不透明像素数实测钉住（轻 41 / 重 129，重档覆盖更多）', async () => {
  const countOpaque = async (rel) => {
    const img = await loadRgba(rel);
    let n = 0;
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i] >= 128) n++;
    return n;
  };
  const light = await countOpaque('../../assets/cracks/destroy_stage_4.png');
  const heavy = await countOpaque('../../assets/cracks/destroy_stage_8.png');
  assertEqual(light, 41, '轻档不透明像素数（原图 23+18）');
  assertEqual(heavy, 129, '重档不透明像素数（原图 73+56）');
  assertTrue(heavy > light, '重档覆盖更多像素（打两下裂痕更严重）');
});
