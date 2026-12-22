// src/render/nuke-fuse-flash.js — 核弹引信期的方块本体红闪叠加层（多槽）
//
// 用户 2026-12-22 裁定：「核弹进入引爆阶段加一个倒计时标识，可以让核弹进行红色闪烁，
// 一秒闪烁一次，直到爆炸」，形式选**方块本体红色闪烁**。
//
// ## 为什么用叠加 mesh 而不是改方块材质 / 换方块名
//
// 三条既有通路都不合适：
//   · **换方块名**（引线 `power_wire` / `power_wire_on` 的手法）—— 每秒换名会写世界
//     ⇒ 进 edits diff ⇒ 落盘，且每秒触发一次 remesh。引信是纯运行时瞬态，不得落盘。
//   · **加顶点属性做 tint** —— 三通道静态 gpuVertexBytes 已是 24B/顶点 ×3 容量，
//     加一个 float 属性会超 `tests/m3-fullscene.spec.mjs` 的预算（mesher.js 实测注释）。
//   · **占 packed 空位** —— bit0–19 已用满语义位，挤任何一位都会翻转载荷性判据
//     （bit14 阴影投射 / bit15–18 湿表面分类 / bit19 云着色）。
//
// ⇒ 照 `block-crack.js` 的**世界空间叠加 mesh** 手法（用户 2026-12-11 对裂痕的同一裁定），
// 配 `explosion-sprite.js` 的**多槽池**（多个核弹可同时引信）。不碰 mesher、不写世界、
// 不落盘、空闲零 draw call。
//
// ## 三条池化硬约束（与 block-crack / explosion-sprite / nuke-fx 同口径）
//
//   · 空闲槽 `visible=false` —— 否则恒增 draw call，且常驻透明 mesh 会进透明排序列表
//     干扰水面绘制顺序不变式；
//   · `renderOrder: 3`（体素水 0 < 海面 1 < 曳光 2 < 特效 3）；
//   · 时间基准 `performance.now()`，禁 `Date.now()`。
//
// ## 闪烁相位按**各自点燃时刻**，不是全局同相位
//
// 每个核弹有自己的 `litAt` ⇒ `elapsed = nowMs − litAt`，相位独立。否则链式核弹会
// 齐刷刷一起闪，读不出「哪个先炸」。
//
// **主线程专用**：构造 Mesh 必然依赖 three。归属 `render/`。
import * as THREE from 'three';

/** 叠加层参数（冻结，渲染层不得改写） */
export const NUKE_FUSE_FLASH = Object.freeze({
  /** 闪烁周期（ms）—— 用户「一秒闪烁一次」 */
  periodMs: 1000,
  /** 亮半周期占比（0.5 = 半秒亮半秒暗） */
  dutyCycle: 0.5,
  /**
   * 略大于 1 防 z-fighting；只探出 0.002 格（与 `BLOCK_CRACK.inflate` 同值同理由）。
   * 放大太多会在方块边缘露出「红壳浮在空气中」。
   */
  inflate: 1.004,
  /**
   * 槽位数。链式核弹（一发引爆可点燃半径内全部核弹）+ 玩家连点 ⇒ 取 16。
   * 超出的引信只是没有红闪（不抛错、不挤掉已有槽）。
   */
  maxActive: 16,
  /** 红色（亮半周期的叠加色） */
  color: 0xff2020,
  /** 叠加不透明度（半透明 ⇒ 仍看得见方块本体贴图，读成「方块在变红」） */
  opacity: 0.55,
  /** transparent 队列绘制序号（与其它特效同档） */
  renderOrder: 3,
});

export class NukeFuseFlashOverlay {
  /**
   * @param {{scene: THREE.Scene}} deps
   */
  constructor({ scene }) {
    this.scene = scene;
    /**
     * @type {Array<{mesh: THREE.Mesh, key: string|null, _hit: boolean}>}
     *   `key` = `"x,y,z"`，null 表示空闲槽。按坐标去重的唯一依据。
     *   `_hit` = 本帧是否被引信表命中（sync 末尾据此清掉到期/被拆除的槽）。
     */
    this._slots = [];
    /** 构造期建好的 mesh 数组（`meshes()` 直返，避免逐帧分配）。 */
    this._meshes = [];
    // 几何与材质**共享一份**（全部槽同色同尺寸，逐槽 clone 只是浪费 GPU）。
    // ⚠️ 与 explosion-sprite 不同：那里逐 sprite 要独立 opacity 动画，故必须 clone；
    //    本层全部槽的可见性靠 `mesh.visible` 切换，材质无需逐槽独立。
    this._geo = new THREE.BoxGeometry(1, 1, 1);
    this._mat = new THREE.MeshBasicMaterial({
      color: NUKE_FUSE_FLASH.color,
      transparent: true,
      opacity: NUKE_FUSE_FLASH.opacity,
      depthWrite: false,
      toneMapped: false,
    });
    for (let i = 0; i < NUKE_FUSE_FLASH.maxActive; i++) {
      const mesh = new THREE.Mesh(this._geo, this._mat);
      mesh.name = 'nuke-fuse-flash';
      mesh.scale.setScalar(NUKE_FUSE_FLASH.inflate);
      mesh.visible = false;
      // 叠加层须无条件提交（同 block-crack）：包围盒是单位立方体，而它被摆到远处
      mesh.frustumCulled = false;
      mesh.renderOrder = NUKE_FUSE_FLASH.renderOrder;
      this.scene.add(mesh);
      this._slots.push({ mesh, key: null, _hit: false });
      this._meshes.push(mesh);
    }
  }

  /**
   * 全部槽位的 mesh（只读测试钩子；不让测试穿透 `_slots`）。
   *
   * ☠️ **返回构造期建好的数组**，不是每次 `map` 新建 —— 反射 pass 每帧
   * `hidden.push(...meshes())`，新建数组就是逐帧分配（与 `nukeFx.meshes` 同口径）。
   * 调用方**不得改写它**（只读）。
   */
  meshes() { return this._meshes; }

  /** 当前活跃槽数（只读测试钩子）。☠️ 不用 `filter` —— 它在每帧快路径上被调。 */
  activeCount() {
    let n = 0;
    for (const s of this._slots) if (s.key !== null) n++;
    return n;
  }

  /**
   * 按当前引信表同步全部槽位（每帧由装配层调）。
   *
   * **装配层只喂「仍是 nuke 且在引信中」的条目** —— 方块被别人拆掉 / 引信到期后
   * 该条不再出现，本方法据此把对应槽隐藏（不留幽灵红壳）。
   *
   * @param {Array<{x:number,y:number,z:number,litAt:number,dueAt:number}>} fuses
   * @param {number} nowMs `performance.now()` 基准
   */
  sync(fuses, nowMs) {
    const F = NUKE_FUSE_FLASH;
    const list = Array.isArray(fuses) ? fuses : [];
    const slots = this._slots;
    // ☠️ **逐帧零分配**（仓库热路径硬约束）：不建 Map / 不建临时对象 / 不用
    // `find` 闭包。改用「先全部标未命中 → 逐条引信线性找槽 → 清掉未命中的」。
    // 槽位数 16、引信数通常 1~2 ⇒ O(16×n) 的常数循环比分配一个 Map 便宜。
    for (const s of slots) s._hit = false;

    for (const f of list) {
      if (!f || !Number.isFinite(f.x) || !Number.isFinite(f.y) || !Number.isFinite(f.z)) continue;
      if (!Number.isFinite(f.litAt)) continue;
      const x = Math.floor(f.x), y = Math.floor(f.y), z = Math.floor(f.z);
      const key = `${x},${y},${z}`;
      // 找已有槽（同格去重）或第一个空闲槽；两件事一趟扫完
      let slot = null;
      let free = null;
      for (const s of slots) {
        if (s.key === key) { slot = s; break; }
        if (free === null && s.key === null) free = s;
      }
      if (!slot) {
        if (!free) continue;          // 槽位耗尽 ⇒ 静默跳过，不挤掉已有槽
        slot = free;
        slot.key = key;
        slot.mesh.position.set(x + 0.5, y + 0.5, z + 0.5);
        slot.mesh.userData.nukeKey = key;
      }
      slot._hit = true;
      // 相位按**各自点燃时刻**：亮半周期 visible=true，暗半周期 false
      const elapsed = nowMs - f.litAt;
      // 负 elapsed（时钟回拨 / 未来点燃）⇒ 不闪（保守隐藏）
      if (elapsed < 0) { slot.mesh.visible = false; continue; }
      const phase = elapsed % F.periodMs;
      slot.mesh.visible = phase < F.periodMs * F.dutyCycle;
    }

    // 清掉本帧未命中的槽（到期 / 被拆除）
    for (const s of slots) {
      if (s.key !== null && !s._hit) {
        s.key = null;
        s.mesh.visible = false;
        s.mesh.userData.nukeKey = undefined;
      }
    }
  }

  /** 清空全部槽位（关卡切换 / 重置）。 */
  reset() {
    for (const slot of this._slots) {
      slot.key = null;
      slot.mesh.visible = false;
      slot.mesh.userData.nukeKey = undefined;
    }
  }

  /** 释放 GPU 资源并从 scene 移除。 */
  dispose() {
    for (const slot of this._slots) this.scene.remove(slot.mesh);
    this._geo.dispose();
    this._mat.dispose();
    this._slots.length = 0;
    this._meshes.length = 0;
  }
}