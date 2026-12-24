// src/core/game/debug.js — debug 领域方法（逐字拆自 core/game.js）。
// 混入方式：game.js 末尾 mixinClassMethods(Game.prototype, debugMethods)。



export const debugMethods = {
  perfSnapshot() { return this.perf.snapshot(); },

  /**
 * 内存预算快照（§4.10，M3-1 验收用）：
 * - voxelBytes：所有已加载 column 的 blocks/meta/light 字节和（289 列 ≈ 37MB 基线）；
 * - gpuVertexBytes：3 通道 BatchedMesh 已分配缓冲字节（maxVertexCount×24B 顶点
 *   + maxIndexCount×4B 索引；含扩容兜底后的实际分配，CPU 侧副本同额）；
 * - gpuActiveBytes：slot 预留（reservedV/reservedI）合计 = 实际被几何占用的部分；
 * - jsHeap*：performance.memory（仅 Chromium；其他环境为 null）。
 */
  memoryStats() {
  let voxelBytes = 0;
  for (const [, col] of this.world.columns) {
    voxelBytes += col.blocks.byteLength + col.meta.byteLength + col.light.byteLength;
  }
  let gpuVertexBytes = 0;
  for (const cap of Object.values(this.renderWorld._capacity)) {
    // flat 三属性顶点 = position(3×f32) + uv(2×f32) + packed(u32) = 24B；索引 u32 = 4B
    gpuVertexBytes += cap.maxVertexCount * 24 + cap.maxIndexCount * 4;
  }
  let gpuActiveBytes = 0;
  for (const slot of this.renderWorld.slotMap.values()) {
    gpuActiveBytes += slot.reservedV * 24 + slot.reservedI * 4;
  }
  const mem = performance.memory || null;
  return {
    columns: this.world.columns.size,
    sections: this.renderWorld.slotMap.size,
    voxelBytes,
    gpuVertexBytes,
    gpuActiveBytes,
    jsHeapUsedBytes: mem ? mem.usedJSHeapSize : null,
    jsHeapLimitBytes: mem ? mem.jsHeapSizeLimit : null,
  };
  },

  renderStats() {
  return { ...this.renderWorld.stats(), drawCalls: this._lastRenderInfo.drawCalls };
  },

  /**
 * 世界数据看板（HUD 2s 异步刷新）：体素/面剔除统计 + 通道级合批统计 + draw call。
 * 对应 mc-lite 面板的方块数/面数/剔除面数/合并 mesh 数/节省渲染量语义。
 * drawCalls/triangles 读 _lastRenderInfo（render 后快照），避免异步读撞上 autoReset 清零。
 */
  worldStats() {
  const voxel = this.scheduler.worldStats();
  const rw = this.renderWorld.stats();
  return {
    ...voxel,
    channels: rw.channels,
    sections: rw.sections,
    columns: this.world.columns.size,
    drawCalls: this._lastRenderInfo.drawCalls,
    triangles: this._lastRenderInfo.triangles,
  };
  },

  /** 只读武器调试状态（含曳光池/视图模型/音频请求计数）。 */
  weaponDebugState() { return this.player.weaponDebugState(); },

  /** 启动期渲染预热统计（v3.107）：`{ms, hidden, culled, extraNodes, templates, loadMs, totalMs, error}`。 */
  warmupStats() { return this._warmupStats; },

  /**
 * 只读音频诊断状态（M7 规格 §2）：暴露 AudioManager 的播放请求计数。
 * Playwright 靠它断言「成功放置后尝试播放 put」—— AudioContext 在无头环境未必可播，
 * 故断言的是**请求计数**而非真实出声（M4 同一手法：play() 先递增计数）。
 * @returns {{playRequests: Record<string, number>}}
 */
  audioDebugState() {
  const counts = this.audioManager?.playRequests ?? new Map();
  const out = {};
  for (const [id, n] of counts) out[id] = n;
  return { playRequests: out };
  },
};
