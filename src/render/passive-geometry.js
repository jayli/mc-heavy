// src/render/passive-geometry.js — 被动生物（猪/牛/羊）box 部件几何（批次二 Task 4）
//
// 上游：MineJS `Tex2.MODELS` 的 pig/cow/sheep（单位 px，除 32 得格）。
// **只提取尺寸与枢轴，不搬它的 skin/atlas 组织方式**。
//
// ⚠️ 本仓不烘生物皮肤（用户裁定「只做方块本体」不涉及生物贴图，但本轮范围里没有
// 皮肤烘焙任务）⇒ 用**逐部件纯色**（vertexColors + instanceColor），与丧尸的
// 「六部件固定色 + 红闪」同手法。观感是 MC 风格的色块动物，不是贴图动物。
import * as THREE from 'three';

/** 部件名（顺序载荷性：渲染遍历与几何数组同序） */
export const PASSIVE_PARTS = Object.freeze(['head', 'body', 'leg0', 'leg1', 'leg2', 'leg3']);

/**
 * 逐 species 的部件尺寸与枢轴（格）。
 * 上游 px 值 ÷ 32（它的 `buildBoxMesh(size/32)` 口径），枢轴 ÷ 16。
 *
 * `size` = [宽, 高, 深]；`pivot` = 部件挂点相对脚底原点；`off` = 盒心相对 pivot。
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
      head: { size: [8 / 32, 8 / 32, 8 / 32], pivot: [0, 9 / 16, -7 / 16], off: [0, 1 / 16, -2 / 16] },
      body: { size: [10 / 32, 8 / 32, 14 / 32], pivot: [0, 9 / 16, 0], off: [0, 0, 0] },
      leg0: { size: [4 / 32, 6 / 32, 4 / 32], pivot: [-3 / 16, 6 / 16, -4 / 16], off: [0, -3 / 16, 0] },
      leg1: { size: [4 / 32, 6 / 32, 4 / 32], pivot: [3 / 16, 6 / 16, -4 / 16], off: [0, -3 / 16, 0] },
      leg2: { size: [4 / 32, 6 / 32, 4 / 32], pivot: [-3 / 16, 6 / 16, 4 / 16], off: [0, -3 / 16, 0] },
      leg3: { size: [4 / 32, 6 / 32, 4 / 32], pivot: [3 / 16, 6 / 16, 4 / 16], off: [0, -3 / 16, 0] },
    }),
  }),
  cow: Object.freeze({
    color: 0x5d4232,
    partColor: Object.freeze({
      head: 0x5d4232, body: 0x5d4232,
      leg0: 0x4a3526, leg1: 0x4a3526, leg2: 0x4a3526, leg3: 0x4a3526,
    }),
    parts: Object.freeze({
      head: { size: [8 / 32, 8 / 32, 6 / 32], pivot: [0, 20 / 16, -8 / 16], off: [0, 1 / 16, -2 / 16] },
      body: { size: [12 / 32, 10 / 32, 18 / 32], pivot: [0, 17 / 16, 0], off: [0, 0, 0] },
      leg0: { size: [4 / 32, 12 / 32, 4 / 32], pivot: [-3 / 16, 12 / 16, -5 / 16], off: [0, -6 / 16, 0] },
      leg1: { size: [4 / 32, 12 / 32, 4 / 32], pivot: [3 / 16, 12 / 16, -5 / 16], off: [0, -6 / 16, 0] },
      leg2: { size: [4 / 32, 12 / 32, 4 / 32], pivot: [-3 / 16, 12 / 16, 6 / 16], off: [0, -6 / 16, 0] },
      leg3: { size: [4 / 32, 12 / 32, 4 / 32], pivot: [3 / 16, 12 / 16, 6 / 16], off: [0, -6 / 16, 0] },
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
      head: { size: [6 / 32, 6 / 32, 8 / 32], pivot: [0, 18 / 16, -7 / 16], off: [0, 1 / 16, -2 / 16] },
      body: { size: [10 / 32, 8 / 32, 16 / 32], pivot: [0, 15 / 16, 0], off: [0, 0, 0] },
      leg0: { size: [4 / 32, 12 / 32, 4 / 32], pivot: [-3 / 16, 12 / 16, -4 / 16], off: [0, -6 / 16, 0] },
      leg1: { size: [4 / 32, 12 / 32, 4 / 32], pivot: [3 / 16, 12 / 16, -4 / 16], off: [0, -6 / 16, 0] },
      leg2: { size: [4 / 32, 12 / 32, 4 / 32], pivot: [-3 / 16, 12 / 16, 5 / 16], off: [0, -6 / 16, 0] },
      leg3: { size: [4 / 32, 12 / 32, 4 / 32], pivot: [3 / 16, 12 / 16, 5 / 16], off: [0, -6 / 16, 0] },
    }),
  }),
});

/** 腿的动画分组（对角同相，上游 leg0/leg3 = legR，leg1/leg2 = legL） */
export const PASSIVE_LEG_PHASE = Object.freeze({ leg0: 1, leg1: -1, leg2: -1, leg3: 1 });

/**
 * 建各部件的单位盒几何（尺寸走实例矩阵的 scale，故几何本身是 1×1×1）。
 *
 * ⚠️ **为什么用单位盒 + scale 而不是逐 species 建几何**：三 species × 6 部件 = 18 份几何，
 * 而单位盒只 1 份 ⇒ 三个 InstancedMesh 池共用同一份几何，尺寸差异由矩阵表达。
 * 与 block-hit-fx 的「共享单位立方体 + 逐实例 scale」同手法。
 */
export function buildPassiveGeometries() {
  const box = new THREE.BoxGeometry(1, 1, 1);
  // vertexColors 需要 color 属性存在（instanceColor 会乘上去）
  const n = box.attributes.position.count;
  const colors = new Float32Array(n * 3).fill(1);
  box.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return { unit: box };
}