// src/ui/crosshair.js — 准心自适应配色（v1.64）
//
// 问题：准心原来是固定纯白，对准白墙/雪地/天空时直接消失。
// 为什么不用 `mix-blend-mode: difference` 反色：GPU 反色在背景色与笔画色相同时输出完全相同
// （实测背景亮度 127 时 Δ=1）—— **中灰盲区是数学必然**，不是参数没调好。加黑衬能补，但
// 用户明确要求不要衬层（显得十字太粗）。
//
// 采用的方案：**默认白色，只在背景亮到白芯几乎看不见时才切黑**（阈值 220）。
// 实测亮度分布（正午、无阴影）：地面/水 58~100，云与雪 178~181，天空 137~216。
// 所以日常游玩几乎全是白芯，只有极亮的天空才转黑 —— 且不会来回跳。
//
// （中间试过「按亮度 128 中点二选一」：全梯度对比度最优（Δ=128），但会让石地这类**中等灰度的
// 常见画面**也转黑 —— 观感上是准心“乱变色”，不符合「默认白」的要求。实测依据：白色准心在
// 背景亮度 181 时对比度 Δ=74、216 时 Δ=39，都还能辨认。）
//
// ⚠️ 采样必须在 **`renderer.render()` 之后**、同一帧的 rAF 回调里调用 update()：
// `context.getCurrentTexture()` 此时拿到的正是本帧刚渲染完、尚未 present 的交换链纹理。
// ⚠️ **不得同步回读**（旧实现 `drawImage(canvas)` + `getImageData(1×1)` 已删）：
// 1×1 也只有 4 字节，但 `getImageData` 是同步 GPU→CPU 回读 —— 要等 GPU 队列排空 +
// 跨进程往返，单次 2~6ms、战斗重帧下实测出现 47ms 级 stall（2026-12-15 战斗 trace：
// 60 个 >8.33ms 的 rAF 帧里 33 个与 200ms 采样周期对齐；全 trace 唯一 53.9ms 长帧即它造成）。
// 现实现走 WebGPU 异步回读：`copyTextureToBuffer` + `mapAsync`，回调里算亮度，
// 帧循环零等待（three r185.1 的 canvas context 已带 `COPY_SRC` usage，见 vendor 里
// context.configure 的 usage —— 无须改 vendor）。
// ⚠️ **采样口径必须对齐旧 `drawImage(canvas, …, 1×1)`**：Canvas2D 把 28×28 降采样到 1×1
// 时并不是全盒平均，而是对盒中心做一次双线性采样 —— 实测（2026-12-15，noon 无阴影）：
//   · snow 旧值 184 / 全盒均值 223.5 / 中心 2×2 邻域均值 184.5（逐通道四舍五入内）；
//   · stone 旧值 88 / 全盒均值 147.8 / 中心 2×2 邻域均值 88；
//   · obsidian 旧值 18 / 全盒均值 31.2 / 中心 2×2 邻域均值 18。
// 阈值 220/200 与「任何方块地面保持白（最亮 181~184）」全部是按这个点采样口径标定的；
// 若改成真的全盒平均，雪地 223.5 > 220 会转黑 —— 那是另一套观感，不是本次优化该改的东西。
// ⚠️ 同一时间只允许一个回读在途（`_sampling` 门）；上一次未返回就跳过本窗口。
// ⚠️ 只切 `color`（`background: currentColor`），不碰布局：笔画宽度恒 2px。

/**
 * 采样间隔（ms）。准心底下的画面不会每 16ms 换一次明暗，没必要高频回读。
 *
 * ⚠️ 历史：100 → 200（2026-12-02，用户裁定「慢 100ms 完全可以接受」）。当时是同步
 * `getImageData`，降频是为了削长帧尾部；改异步后单次回读不再阻塞帧循环，200ms 继续保留
 * 只是减少 GPU 拷贝/映射次数（5 次/秒，约 14KB/次）。
 * ⚠️ 代价（已接受）：转色延迟 ≤208ms + 1~2 帧异步落地（120Hz 下约 25 帧）。
 * 与「固定颜色为主、避免频繁切换」的既定口径同向（迟滞故意拉 20 档就是为了粘性）。
 * 阈值 220 / 回白 200 / 默认白 **一字未动** ⇒ 任何静止画面上颜色必然相同。
 */
const SAMPLE_INTERVAL_MS = 200;

/**
 * 切色阈值（0~255 亮度）。
 *
 * ⚠️ 设计口径是「默认白，只在白到看不见时才转黑」，**不是**「按亮度中点选色」。
 * 白色准心与背景的对比度 = `255 − 亮度`：
 *   · 亮度 181（实测游戏内最亮方块：snow / cloud / snow_leaves 都是这个值）→ 对比度 74；
 *   · 亮度 216（实测最亮：正午天空）→ 对比度 39。
 * 取 **220** 作阈值（对比度 < 35 才转黑），让白芯覆盖日常全部场景。
 */
const SWITCH_HIGH = 220;
/**
 * 迟滞回差：转黑后要暗到 **200** 以下才转回白（对比度 > 55）。
 * ⚠️ 回差故意拉得比常规宽（20 档）—— 避免在地平线/云边缘扫过时黑白反复横跳。
 * 代价是「转黑有粘性」：一旦因极亮天空转黑，要等画面明显变暗才回白（这是有意的，符合
 * 「固定颜色为主、避免频繁切换」的要求）。
 */
const SWITCH_LOW = 200;

/** 采样区域边长（CSS px）：准心 20×20，取四周各外扩 4px，覆盖笔画背后那一小片画面 */
const SAMPLE_BOX = 28;

/**
 * 2×2 纹理块按双线性权重合成亮度（0~255）—— 复刻旧 `drawImage(canvas, …, 1×1)` 的采样口径。
 *
 * 旧路径（Canvas2D 把 28×28 盒降采样到 1×1）实测不是全盒平均，而是盒中心的正则双线性
 * 采样（snow 旧值 184 ≈ 中心 2×2 邻域均值 184.5，而全盒均值是 223.5）。阈值 220/200 与
 * 「方块地面恒白」的标定全是这个口径下的数值 ⇒ 必须照搬（详见文件头注释）。
 *
 * @param {Uint8Array} bytes 读回字节（2 行 × 2 列，行距 bytesPerRow）
 * @param {number} bytesPerRow 每行字节数
 * @param {number} fx 水平亚像素权重（0~1）
 * @param {number} fy 垂直亚像素权重（0~1）
 * @param {boolean} bgra 交换链格式是否 bgra8*（macOS 默认）；否则按 rgba8* 取通道
 * @returns {number}
 */
function centerLuminance(bytes, bytesPerRow, fx, fy, bgra) {
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  // 2×2 块的四像素起点：(行0列0)=0、(行0列1)=4、(行1列0)=bytesPerRow、(行1列1)=bytesPerRow+4
  const r0 = bgra ? 2 : 0;
  const b0 = bgra ? 0 : 2;
  const mix = (ch) => bytes[ch] * w00 + bytes[4 + ch] * w10 + bytes[bytesPerRow + ch] * w01 + bytes[bytesPerRow + 4 + ch] * w11;
  const r = mix(r0), g = mix(1), b = mix(b0);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export class Crosshair {
  /**
   * @param {HTMLElement} root
   * @param {Game} game
   */
  constructor(root, game) {
    this.game = game;
    this._lastSample = -Infinity;
    /** 上一次采样到的画面亮度（0~255）；尚未采样过时为 null */
    this.lastLuminance = null;
    /** 当前是否为白芯。初值白 —— 默认状态就是白，符合「绝大多数情况白」的口径。 */
    this._white = true;
    /** 异步回读在途标志（同一时间只允许一个） */
    this._sampling = false;

    this.el = document.createElement('div');
    this.el.id = 'crosshair';
    this.el.style.cssText =
      'position:absolute;left:calc(50% - 10px);top:calc(50% - 10px);width:20px;height:20px;' +
      'pointer-events:none;color:#fff;';
    // 两笔都由 `currentColor` 着色 —— 改颜色只改容器的 color，笔画宽度恒为 2px
    const h = document.createElement('div');
    h.style.cssText = 'position:absolute;left:0;top:9px;width:20px;height:2px;background:currentColor';
    const v = document.createElement('div');
    v.style.cssText = 'position:absolute;left:9px;top:0;width:2px;height:20px;background:currentColor';
    this.el.append(h, v);
    root.appendChild(this.el);

    this._canvas = null;
  }

  /**
   * 每帧调用（内部按 `SAMPLE_INTERVAL_MS` 节流）。**必须在 `renderer.render()` 之后调用**
   * —— 此时才拿得到本帧的交换链纹理（详见文件头注释）。
   *
   * 发起异步 GPU 回读后立即返回，不阻塞帧；结果回来时在微任务里消费（`_applyLuminance`）。
   *
   * @param {number} nowMs `performance.now()` 基准（渲染循环传入）
   */
  update(nowMs) {
    if (this._sampling) return;
    if (nowMs - this._lastSample < SAMPLE_INTERVAL_MS) return;
    this._lastSample = nowMs;
    this._sampling = true;
    this._requestSampleLuminance().then(
      (lum) => {
        this._sampling = false;
        if (lum !== null) this._applyLuminance(lum);
      },
      () => { this._sampling = false; },
    );
  }

  /**
   * 消费一次采样结果：记下亮度并按迟滞阈值切色。
   * @param {number} lum 画面平均亮度（0~255）
   */
  _applyLuminance(lum) {
    // 记下上次采样值（调试/测试可读）。不是第二份权威数据 —— 它只是上一次读到的画面亮度。
    this.lastLuminance = lum;
    // 迟滞：只有越过外侧阈值才切换，避免在 220 附近逐帧闪烁。
    // （默认白 → 只在极亮时转黑 → 变暗后回白，见 SWITCH_HIGH / SWITCH_LOW 的注释）
    if (this._white && lum > SWITCH_HIGH) this._setWhite(false);
    else if (!this._white && lum < SWITCH_LOW) this._setWhite(true);
  }

  /** @param {boolean} white */
  _setWhite(white) {
    this._white = white;
    this.el.style.color = white ? '#fff' : '#000';
  }

  _resolveCanvas() {
    if (this._canvas && this._canvas.isConnected) return this._canvas;
    this._canvas = this.game?.renderer?.domElement ?? null;
    return this._canvas;
  }

  /**
   * 发起一次**异步** GPU 回读，取准心背后一小片画面的亮度（0~255）。
   *
   * 路径：`context.getCurrentTexture()`（本帧交换链纹理，已渲染未 present）→
   * `copyTextureToBuffer`（盒中心 2×2 纹理块）→ `mapAsync` → CPU 上按双线性权重算亮度。
   * 整个链路不等待 GPU，主线程零 stall。
   *
   * ⚠️ 只回读 2×2 而不是整个 28×28 盒是刻意复刻旧 Canvas2D 1×1 缩放的点采样口径
   * （实测与旧值逐通道 ±0.5 一致）；改成全盒平均会让雪地 223.5 > 220 转黑（详见文件头）。
   *
   * @returns {Promise<number|null>} 采样失败（无 device / 尺寸为 0 / 设备丢失）时解析为 null
   */
  async _requestSampleLuminance() {
    const backend = this.game?.renderer?.backend;
    const device = backend?.device;
    if (!device) return null;
    const canvas = this._resolveCanvas();
    if (!canvas) return null;
    const w = canvas.width, h = canvas.height;
    if (w < 2 || h < 2) return null;

    const dpr = w / window.innerWidth || 1;
    const box = Math.max(1, Math.round(SAMPLE_BOX * dpr));
    const x = Math.max(0, Math.round(w / 2 - box / 2));
    const y = Math.max(0, Math.round(h / 2 - box / 2));
    const sw = Math.min(box, w - x);
    const sh = Math.min(box, h - y);
    if (sw <= 0 || sh <= 0) return null;

    // 盒中心（连续坐标，与旧 drawImage 缩到 1×1 时的采样点同口径）→ 双线性脚标
    const u = x + sw / 2 - 0.5, v = y + sh / 2 - 0.5;
    const i0 = Math.min(Math.max(Math.floor(u), 0), w - 2);
    const j0 = Math.min(Math.max(Math.floor(v), 0), h - 2);
    const fx = Math.min(Math.max(u - i0, 0), 1);
    const fy = Math.min(Math.max(v - j0, 0), 1);

    let texture = null;
    try {
      texture = backend.context.getCurrentTexture();
    } catch {
      return null;
    }
    if (!texture) return null;
    const format = String(texture.format);
    // 交换链固定为 8bit 格式（macOS bgra8unorm / 其它 rgba8unorm）；异常格式直接放弃本次采样
    if (!format.startsWith('bgra8') && !format.startsWith('rgba8')) return null;

    // 2×2 块；copyTextureToBuffer 要求 bytesPerRow 是 256 的倍数
    const bytesPerRow = Math.ceil((2 * 4) / 256) * 256;
    const size = bytesPerRow + 2 * 4;
    let buffer = null;
    try {
      buffer = device.createBuffer({
        size,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer(
        { texture, origin: { x: i0, y: j0 } },
        { buffer, bytesPerRow, rowsPerImage: 2 },
        { width: 2, height: 2, depthOrArrayLayers: 1 },
      );
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      const bytes = new Uint8Array(buffer.getMappedRange());
      const lum = centerLuminance(bytes, bytesPerRow, fx, fy, format.startsWith('bgra8'));
      buffer.unmap();
      buffer.destroy();
      return lum;
    } catch {
      // 设备丢失 / 拷贝校验失败：保持当前颜色，不影响游戏
      try { buffer?.unmap(); } catch { /* 未映射 */ }
      try { buffer?.destroy(); } catch { /* 已销毁 */ }
      return null;
    }
  }
}
