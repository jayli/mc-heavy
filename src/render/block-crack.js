// src/render/block-crack.js — 徒手四连挥的方块裂痕叠加（用户 2026-12-11 裁定：两档 + 叠加 mesh）
//
// 用户诉求：「增加一个徒手打碎砖块动作的裂痕状态……打一下和打两下不断裂痕严重，
// 直到打碎砖块」。素材来自 `~/jaylli/mc/minecraft-assets-1` 的
// `data/26.1/blocks/destroy_stage_{4,8}.png`（16×16 透明底裂痕图，原样拷入
// `assets/cracks/`，不是新画的美术资源）。
//
// ⚠️ **2026-12-15 实玩反馈重着色（深色裂痕）**：用户截图反馈「为什么裂痕是白色的，
// 不是黑色的呢……裂痕应该至少是深色的」。根因：原图只有两种灰（61 主裂纹 / 155 碎屑边），
// 而本仓方块在暗处只有 35~65 亮度 ⇒ 155 显成亮白块、61 与方块几乎同亮 ⇒ 画面读成
// 「白色棋盘」。素材库 1.8.8~26.1 七个版本像素逐值相同（无自带深色版）⇒ 重着色为
// **61 → 6（近黑主线） / 155 → 30（深灰碎屑边）**，透明像素与图案逐像素不变。
// 回归锚点：`test-block-crack.js` 读真实 PNG 断言不透明像素亮度 ≤ `CRACK_MAX_LUMA`。
//
// 档位（唯一权威在 `player/weapons/arm-dig.js` 的 `armDigCrackStage`）：
//   · 第 1 挥挥完 → 不出裂痕（用户 2026-12-20 裁定）
//   · 第 2 挥挥完 → 轻裂痕（destroy_stage_4）
//   · 第 3 挥挥完 → 重裂痕（destroy_stage_8）
//   · 第 4 挥挥完 → 方块删除，裂痕清除（本模块不负责删方块）
//
// 2026-12-15 用户裁定：裂痕只给**完整六面体**方块（`registry.isFullCube`）。台阶、栏杆、
// 花草/藤蔓等异形几何、矿车/炮塔 alias 占位物、炮塔顶部建模造型所在锚点格一律不显示 ——
// 资格判据在 `Player._syncArmDigCrack()`，本模块只负责叠加渲染。
//
// ⚠️ **叠加网格只放大 0.4%**（`inflate: 1.004`）：与方块表面共面会 z-fighting 花屏；
// 放大太多又会在方块边缘露出「裂痕浮在空气中」。1.004 在近处（near=0.1/far≈200）
// 已足以压过深度精度，且只探出 0.002 格。
//
// ⚠️ **空闲时必须 `visible=false`**（同 block-hit-fx / tracer 等池的既有约束）：
// 否则常驻透明 mesh 会进透明排序列表、恒增一次 draw call，干扰水面的绘制顺序不变式。
//
// ⚠️ **纹理过滤用 Nearest**（像素风，与体素 atlas 同口径；线性过滤会把 16×16 裂痕
// 糊成灰色雾）。`alphaTest: 0.5` 丢弃纹理里 alpha=1 的透明像素（源图透明像素
// 的 RGB 是纯白，仅 alpha≈0；不丢弃会在方块表面叠一层极淡的白雾）。
import * as THREE from 'three';
import { resourceUrl } from '../core/resource-url.js';

/** 两档裂痕贴图（相对仓库根，走 `resourceUrl()` 以免子路径部署 404） */
export const CRACK_TEXTURE_PATHS = Object.freeze({
  light: 'assets/cracks/destroy_stage_4.png',
  heavy: 'assets/cracks/destroy_stage_8.png',
});

/** 叠加立方体的几何参数（递归冻结，渲染层不得改写） */
export const BLOCK_CRACK = Object.freeze({
  /** 略大于 1 防 z-fighting；只探出 0.002 格（见文件头） */
  inflate: 1.004,
});

/**
 * 不透明像素的亮度上限（重着色后的单通道值）。
 * 原图 155 灰在暗方块上读成白，现在最深色 6 / 次深 30；超过这个上限就是
 * 「改回亮色」的回归（`test-block-crack.js` 读真实 PNG 钉住）。
 */
export const CRACK_MAX_LUMA = 40;

/**
 * 档位 → 贴图 key（1 = 轻，2 = 重，其余 = 无）。
 * 与 `armDigCrackStage` 的 0/1/2 数值同口径 —— 单一映射入口，渲染器与测试都读这里。
 * @param {number} stage
 * @returns {'light'|'heavy'|null}
 */
export function crackTextureKeyForStage(stage) {
  if (stage >= 2) return 'heavy';
  if (stage >= 1) return 'light';
  return null;
}

/**
 * 加载两档裂痕贴图（Game 启动期调用一次；加载失败时 Game 跳过装配叠加层）。
 *
 * ⚠️ 路径必须走 `resourceUrl()`（`check:arch` 禁止站点根绝对路径）。
 * @returns {Promise<{light: THREE.Texture, heavy: THREE.Texture}>}
 */
export async function loadBlockCrackTextures() {
  const loader = new THREE.TextureLoader();
  const [light, heavy] = await Promise.all([
    loader.loadAsync(resourceUrl(CRACK_TEXTURE_PATHS.light)),
    loader.loadAsync(resourceUrl(CRACK_TEXTURE_PATHS.heavy)),
  ]);
  for (const tex of [light, heavy]) {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
  }
  return { light, heavy };
}

export class BlockCrackOverlay {
  /**
   * @param {{scene: THREE.Scene, textures: {light: THREE.Texture, heavy: THREE.Texture}}} deps
   *   `textures` 由 Game 加载并持有（本类只消费，不释放纹理 —— 同 flame-sigil 口径）。
   */
  constructor({ scene, textures }) {
    this.scene = scene;
    this.textures = textures;
    this._stage = 0;
    this._texKey = null;
    this._cx = NaN;
    this._cy = NaN;
    this._cz = NaN;

    this.mesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({
        map: textures.light,
        transparent: true,
        depthWrite: false,
        alphaTest: 0.5,
        toneMapped: false,
      }),
    );
    this.mesh.name = 'block-crack-overlay';
    this.mesh.scale.setScalar(BLOCK_CRACK.inflate);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  /** 当前显示的裂痕档位（0 = 隐藏，测试钩子） */
  get activeStage() { return this.mesh.visible ? this._stage : 0; }

  /**
   * 把裂痕叠加到某格方块上（每帧由 Player 推进档位）。
   * @param {number[]} blockPos 方块角坐标（整数三元组）
   * @param {number} stage 1 = 轻，2 = 重；<=0 / 非法坐标 ⇒ 隐藏
   */
  show(blockPos, stage) {
    const key = crackTextureKeyForStage(stage);
    if (!key || !Array.isArray(blockPos) || blockPos.length !== 3
      || !blockPos.every((n) => Number.isFinite(n))) {
      this.clear();
      return;
    }
    const cx = Math.floor(blockPos[0]);
    const cy = Math.floor(blockPos[1]);
    const cz = Math.floor(blockPos[2]);
    if (cx !== this._cx || cy !== this._cy || cz !== this._cz) {
      this._cx = cx; this._cy = cy; this._cz = cz;
      this.mesh.position.set(cx + 0.5, cy + 0.5, cz + 0.5);
    }
    if (key !== this._texKey) {
      this._texKey = key;
      this._stage = key === 'heavy' ? 2 : 1;
      this.mesh.material.map = this.textures[key];
      // 换贴图要通知渲染器刷新材质绑定（只在换档时触发，不在每帧路径上）
      this.mesh.material.needsUpdate = true;
    }
    this.mesh.visible = true;
  }

  /** 隐藏裂痕（松手 / 切武器 / 开模态 / 方块已删） */
  clear() {
    this.mesh.visible = false;
    this._stage = 0;
    this._texKey = null;
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
