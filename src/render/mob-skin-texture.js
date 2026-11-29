// src/render/mob-skin-texture.js — 四张生物皮肤纹理 + manifest 加载（批次二追加）
//
// 主线程专用（依赖 three）。产物由 `tools/bake-mob-skins.mjs` 烘焙（`npm run mobskins`），
// 版式/配色/UV 矩形的权威在 `tools/mob-skin-fingerprint.mjs`。
//
// **逐 species 一张皮肤管全身**：同 species 的六部件共用一个 Texture 实例，
// 分面靠每面 UV 矩形（不是材质数组 —— WebGPU 的 getMaterial 不遍历 geometry.groups）。
import * as THREE from 'three';
import { resourceUrl } from '../core/resource-url.js';

/**
 * @param {string} name pig / cow / sheep / creeper
 * @returns {Promise<THREE.Texture>}
 */
export async function loadMobSkinTexture(name) {
  const texture = await new THREE.TextureLoader().loadAsync(resourceUrl(`assets/mobs/${name}.png`));
  texture.colorSpace = THREE.SRGBColorSpace;
  // 像素风：nearest 保硬边（眼睛/鼻子是 1px 尺度，线性采样会糊掉）
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  return texture;
}

/**
 * 读 skins.json（几何侧按它的 regions 重映射 UV）。
 * @returns {Promise<Object>} manifest
 */
export async function loadMobSkinManifest() {
  const res = await fetch(resourceUrl('assets/mobs/skins.json'));
  if (!res.ok) throw new Error(`mob skins.json 加载失败: ${res.status}`);
  return res.json();
}