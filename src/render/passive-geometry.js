// src/render/passive-geometry.js — 被动生物（猪/牛/羊）box 部件几何（批次二 Task 4）
//
// 上游：MineJS `Tex2.MODELS` 的 pig/cow/sheep（单位 px，除 32 得格）。
// **只提取尺寸与枢轴，不搬它的 skin/atlas 组织方式**。
//
// ⚠️ 本仓不烘生物皮肤（用户裁定「只做方块本体」不涉及生物贴图，但本轮范围里没有
// 皮肤烘焙任务）⇒ 用**逐部件纯色**（vertexColors + instanceColor），与丧尸的
// 「六部件固定色 + 红闪」同手法。观感是 MC 风格的色块动物，不是贴图动物。
import * as THREE from 'three';
import { remapFaceUV } from './zombie-model.js';

/** 部件名（顺序载荷性：渲染遍历与几何数组同序） */
export const PASSIVE_PARTS = Object.freeze(['head', 'body', 'leg0', 'leg1', 'leg2', 'leg3']);

/**
 * 逐 species 的部件尺寸与枢轴（格）。
 *
 * ☠️ **单位陷阱（本轮实测根因，用户报「头与身体脱开」）**：
 * 上游 `buildBoxMesh(size/32, …)` 的入参是 **半 extents**（顶点用 ±hw），
 * 而 `THREE.BoxGeometry(w,h,d)` 要的是 **全尺寸** ⇒ 必须用 `px/16`。
 * 第一版照抄 `/32` 当全尺寸 ⇒ 整体半缩，而 pivot/off 仍是 `/16`
 * ⇒ 腿顶 0.5625 与 body 底 1.09 之间空 0.53 格（头飘在空中）。
 * 改 `/16` 后实测：牛腿顶 0.75 == body 底 0.75，完美衔接。
 *
 * `size` = [宽, 高, 深] 全尺寸；`pivot` = 挂点相对脚底；`off` = 盒心相对 pivot。
 * 三者均 `px/16`，同一坐标系。
 */
export const PASSIVE_MODEL = Object.freeze({
  pig: Object.freeze({
    color: 0xeea4a4,
    /**
     * 逐部件色（上游 paintRegions 的实测取值）。
     * ☠️ **单一 species 色不够**（用户 2026-11-29 实玩报告「只有骨架」）：
     * 羊的身体是白毛但**头是棕褐 #d8c0b0**、蹄是 #c0a896 —— 六部件同色时
     * 没有头/腿对比，整只读作白色骨架。猪/牛同理需腿色略深。
     */
    partColor: Object.freeze({
      head: 0xeea4a4, body: 0xeea4a4,
      leg0: 0xe29393, leg1: 0xe29393, leg2: 0xe29393, leg3: 0xe29393,
    }),
    parts: Object.freeze({
      head: { size: [8 / 16, 8 / 16, 8 / 16], pivot: [0, 9 / 16, -7 / 16], off: [0, 1 / 16, -2 / 16] },
      body: { size: [10 / 16, 8 / 16, 14 / 16], pivot: [0, 9 / 16, 0], off: [0, 0, 0] },
      leg0: { size: [4 / 16, 6 / 16, 4 / 16], pivot: [-3 / 16, 6 / 16, -4 / 16], off: [0, -3 / 16, 0] },
      leg1: { size: [4 / 16, 6 / 16, 4 / 16], pivot: [3 / 16, 6 / 16, -4 / 16], off: [0, -3 / 16, 0] },
      leg2: { size: [4 / 16, 6 / 16, 4 / 16], pivot: [-3 / 16, 6 / 16, 4 / 16], off: [0, -3 / 16, 0] },
      leg3: { size: [4 / 16, 6 / 16, 4 / 16], pivot: [3 / 16, 6 / 16, 4 / 16], off: [0, -3 / 16, 0] },
    }),
  }),
  cow: Object.freeze({
    color: 0x5d4232,
    partColor: Object.freeze({
      head: 0x5d4232, body: 0x5d4232,
      leg0: 0x4a3526, leg1: 0x4a3526, leg2: 0x4a3526, leg3: 0x4a3526,
    }),
    parts: Object.freeze({
      head: { size: [8 / 16, 8 / 16, 6 / 16], pivot: [0, 20 / 16, -8 / 16], off: [0, 1 / 16, -2 / 16] },
      body: { size: [12 / 16, 10 / 16, 18 / 16], pivot: [0, 17 / 16, 0], off: [0, 0, 0] },
      leg0: { size: [4 / 16, 12 / 16, 4 / 16], pivot: [-3 / 16, 12 / 16, -5 / 16], off: [0, -6 / 16, 0] },
      leg1: { size: [4 / 16, 12 / 16, 4 / 16], pivot: [3 / 16, 12 / 16, -5 / 16], off: [0, -6 / 16, 0] },
      leg2: { size: [4 / 16, 12 / 16, 4 / 16], pivot: [-3 / 16, 12 / 16, 6 / 16], off: [0, -6 / 16, 0] },
      leg3: { size: [4 / 16, 12 / 16, 4 / 16], pivot: [3 / 16, 12 / 16, 6 / 16], off: [0, -6 / 16, 0] },
    }),
  }),
  sheep: Object.freeze({
    color: 0xe8e8e8,
    // 上游：头 #d8c0b0（棕褐）/ 身体 #e8e8e8（白毛）/ 腿 #e0e0e0 + 蹄 #c0a896。
    // ⚠️ 头必须与身体拉开色差，否则整只羊读作白骨架（本轮缺陷根因）。
    partColor: Object.freeze({
      head: 0xd8c0b0, body: 0xe8e8e8,
      leg0: 0xc0a896, leg1: 0xc0a896, leg2: 0xc0a896, leg3: 0xc0a896,
    }),
    parts: Object.freeze({
      head: { size: [6 / 16, 6 / 16, 8 / 16], pivot: [0, 18 / 16, -7 / 16], off: [0, 1 / 16, -2 / 16] },
      body: { size: [10 / 16, 8 / 16, 16 / 16], pivot: [0, 15 / 16, 0], off: [0, 0, 0] },
      leg0: { size: [4 / 16, 12 / 16, 4 / 16], pivot: [-3 / 16, 12 / 16, -4 / 16], off: [0, -6 / 16, 0] },
      leg1: { size: [4 / 16, 12 / 16, 4 / 16], pivot: [3 / 16, 12 / 16, -4 / 16], off: [0, -6 / 16, 0] },
      leg2: { size: [4 / 16, 12 / 16, 4 / 16], pivot: [-3 / 16, 12 / 16, 5 / 16], off: [0, -6 / 16, 0] },
      leg3: { size: [4 / 16, 12 / 16, 4 / 16], pivot: [3 / 16, 12 / 16, 5 / 16], off: [0, -6 / 16, 0] },
    }),
  }),
});

/** 腿的动画分组（对角同相，上游 leg0/leg3 = legR，leg1/leg2 = legL） */
export const PASSIVE_LEG_PHASE = Object.freeze({ leg0: 1, leg1: -1, leg2: -1, leg3: 1 });

/**
 * 皮肤矩形表（源像素）—— 与烘焙脚本**共用同一份权威**。
 *
 * ☠️ **为何不能用单位盒 + scale**（用户 2026-11-29 两次实玩报告「只有骨架没贴图」）：
 * 单位盒六面共用同一张 UV ⇒ 无法把「脸」对到皮肤的脸矩形，也无法逐 species 取不同版式。
 * 改为**逐 species × 逐部件的真实尺寸 BoxGeometry + 逐面 UV 重映射**（照丧尸 applySkinUV）。
 * 代价：3 species × 6 部件 = 18 份几何（丧尸是 6 份）—— 内存量级微不足道，
 * 而「动物长得像动物」是用户直接要的观感。
 *
 * 矩形数据从 `tools/mob-skin-fingerprint.mjs` 烘进 skins.json，运行时读那份 ——
 * **不在本文件写第二份 UV 表**（红线 1：两处各写一份会漂移出「脸长在后脑勺」）。
 */
export const PASSIVE_UV_FACES = Object.freeze(['px', 'nx', 'py', 'ny', 'pz', 'nz']);

/** 部件名 → 皮肤 region 键（四腿共用一张矩形，上游同口径） */
export function skinRegionKeyOf(part) {
  return part === 'head' || part === 'body' ? part : 'leg';
}

/**
 * 建逐 species × 逐部件的几何（真实尺寸 + 皮肤 UV）。
 *
 * @param {Object} skinManifest assets/mobs/skins.json 的内容
 * @param {boolean} flipY 纹理是否 flipY（TextureLoader 默认 true）
 * @returns {Object<string, Object<string, THREE.BoxGeometry>>} species → part → geometry
 */
export function buildPassiveGeometries(skinManifest, flipY = true) {
  const out = {};
  for (const [species, model] of Object.entries(PASSIVE_MODEL)) {
    const skin = skinManifest?.skins?.find((s) => s.name === species);
    out[species] = {};
    for (const part of PASSIVE_PARTS) {
      const def = model.parts[part];
      const g = new THREE.BoxGeometry(def.size[0], def.size[1], def.size[2]);
      if (skin) {
        const rects = skin.regions[skinRegionKeyOf(part)];
        const uv = g.getAttribute('uv');
        for (let f = 0; f < PASSIVE_UV_FACES.length; f++) {
          // 复用丧尸的 remapFaceUV（同为 64×64 版式）—— 不写第二份映射公式
          remapFaceUV(uv, f, rects[PASSIVE_UV_FACES[f]], flipY);
        }
      }
      out[species][part] = g;
    }
  }
  return out;
}