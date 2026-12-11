/*
 * tests/gpu-timer.mjs — per-pass GPU 时间戳账本（**开发探针，浏览器侧**）
 *
 * ## 怎么用
 * 由 Playwright spec（`tests/gpu-timer.spec.mjs`）用 `page.addInitScript({ path })` 注入，
 * 在页面任何脚本之前执行。**产品代码零改动** —— 它只包装 WebGPU 的原型方法，
 * `src/` 下没有任何文件 import 它，`game.js` 也不需要知道它存在。
 *
 * ## 开关（默认关闭）
 * 只有 URL 带 `?dev`（且不是 `?dev=0`）时才安装。`?dev=0` 与不带参数都是关。
 * 关着时本文件只挂一个 `window.__MC_GPU_TIMER__` 句柄（全部字段为空），**不碰任何原型**。
 * `?dev` 在 `src/` 里没有任何其它消费方（已 grep 全仓），不与既有 URL 开关冲突。
 *
 * ## 做什么
 *  · 给每个 `beginRenderPass` / `beginComputePass` 插一对 timestamp query
 *  · 在 `encoder.finish()` 里 `resolveQuerySet` + `copyBufferToBuffer` 到读回缓冲
 *  · 在 `queue.submit()` 之后 `mapAsync` 读回（**异步、不阻塞帧**）
 *  · 顺带统计 `queue.writeBuffer` 的字节数与次数，按 buffer label 归类
 *  · 每 2 秒 `console.log` 一份**窗口增量**报表
 *
 * ## 名字从哪来
 * 结构固定为 `<encoder.label> | <pass>`，附 `[color×N]` / `[+depth]` 后缀：
 *  - `encoder.label`：three 填 `renderContext_<id>` / `clear` / `mipmapEncoder` /
 *    `copyTextureToTexture_<id>` / `computeGroup_<id>`。**它是区分同一帧内多个 pass 的唯一依据**。
 *  - `<pass>`：该 pass 第一次 `setPipeline` 的 `pipeline.label`
 *    （three 填 `renderPipeline_${material.name || material.type}_${material.id}`）；
 *    没有则退到 `descriptor.label`，再没有则 `?`。
 *
 * ☠️ **为什么必须带 encoder label**（实测踩到）：只用 pipeline label 会**撞名**。
 * 倒影 pass 与主画面 pass 的场景里都有天空盒 ⇒ 两者第一个 `setPipeline` 都是
 * `renderPipeline_Background.material_*` ⇒ 账本把它们**加在一起**，
 * 而「水面/倒影占多少」正是这个探针存在的理由。
 * ⚠️ 用 bundle 画的 pass（`executeBundles`）拿不到 pipeline label，`<pass>` 会退到 `?`；
 *    `renderContext_<id>` 的 id 在会话内稳定 ⇒ 用 `?shadows=0` / `?reflect=0` 做单变量对照
 *    即可认出谁是谁。
 *
 * ## 已知限制
 *  · 需要 device 启用 `timestamp-query`。three 在 `init()` 里把 adapter 支持的**全部**特性都请求了
 *    （`vendor/three/three.webgpu.js` 的 `Object.values(GPUFeatureName)` 过滤），所以通常已开；
 *    真没开时 `supported=false`，探针降级为「只统计上传」，**不报错、不崩**。
 *  · Chrome 会压时间戳精度（约 0.1ms 量级）⇒ 小 pass 可能读成 0。**只看大头排序**，
 *    不要用它判断 0.05ms 级别的改动。
 *  · 读回缓冲 12 个；`finish()` 时若全忙则**丢弃该 encoder 的采样**（`dropped` 计数）。
 *    ☠️ **4 个不够**（实测丢弃率 16.6%）：每帧 3 次 submit、状态机要两次 `drain`
 *    才让一个缓冲开始 `mapAsync` ⇒ 稳态同时在途约 3~4 个，尖刺帧更多。
 *    12 个 × 4KB = 48KB，换丢弃率归零。
 *  · 开着它测出的数字**不能**与 `docs/m3-baseline.md` 比（那份基线不带计时）。
 *  · 计时本身有成本：`writeBuffer` 包装在 optimize 尖刺帧（v3.81 实测单帧 8798~10521 次调用）
 *    会多出约 0.1~0.3ms（**按调用次数估的，不是实测**）—— 这正是它默认关闭的理由。
 */
/* global GPUCommandEncoder, GPUQueue, GPUDevice, GPURenderPassEncoder, GPUComputePassEncoder,
   GPUMapMode, GPUBufferUsage, BigUint64Array, WeakMap, Map, ArrayBuffer, DataView, URLSearchParams,
   location, window, console, setTimeout, clearTimeout, setInterval, clearInterval,
   requestAnimationFrame, cancelAnimationFrame */

(function () {
  'use strict';

  /** 每个 encoder 最多 256 个 pass（每个 pass 占 2 个 query） */
  const QUERIES = 512;
  /** 读回缓冲个数；全忙时丢弃采样而不是阻塞 */
  const READBACKS = 12;
  /** 报表周期（毫秒）—— 与 `DEBUG_FLAGS.statsLog` 的 2s 节奏对齐 */
  const REPORT_MS = 2000;
  /** WebGPU 接口若在 init script 时刻还没出现，最多再等这么久 */
  const RETRY_MS = 10000;

  const params = new URLSearchParams(location.search);
  const asked = params.get('dev');
  const wanted = asked !== null && asked !== '0';

  const S = {
    wanted,
    enabled: false,
    /** `null` = 还没见到 device；`true/false` = 有没有 `timestamp-query` */
    supported: null,
    reason: wanted ? '' : 'URL 未带 ?dev',
    frames: 0,
    submits: 0,
    reports: 0,
    dropped: 0,
    errors: [],
    /** name -> { count, totalMs, maxMs } */
    passes: new Map(),
    /** name -> { bytes, calls } */
    uploads: new Map(),
  };

  /** 上一次报表时的累计值（报表打的是窗口增量） */
  let prevPasses = new Map();
  let prevUploads = new Map();
  let prevFrames = 0;
  let prevSubmits = 0;

  let originals = null;
  /** 当前 device 的计时资源；`null` = 未采纳或不支持 */
  let dev = null;
  /** encoder -> { names: string[], count: number } */
  const encoderState = new WeakMap();
  /** 最近开始的**已插桩** pass（`setPipeline` 用它把 pipeline label 补进名字） */
  let current = null;  let rafId = 0;
  let reportTimer = 0;

  const interfacesReady = () =>
    typeof GPUCommandEncoder !== 'undefined' && typeof GPUQueue !== 'undefined'
    && typeof GPUDevice !== 'undefined' && typeof GPURenderPassEncoder !== 'undefined';

  // ---------------------------------------------------------------- 聚合

  function note(name, ms) {
    const p = S.passes.get(name) || { count: 0, totalMs: 0, maxMs: 0 };
    p.count++;
    p.totalMs += ms;
    if (ms > p.maxMs) p.maxMs = ms;
    S.passes.set(name, p);
  }

  /** `descriptor` 的附件后缀（帮助区分同一 encoder 里的多个 pass） */
  function partsOf(descriptor) {
    const parts = [];
    const colors = descriptor && descriptor.colorAttachments;
    if (colors && colors.length) parts.push('color×' + colors.length);
    if (descriptor && descriptor.depthStencilAttachment) parts.push('+depth');
    return parts;
  }

  /** pass 名 = `<encoder.label> | <pipeline / descriptor.label / ?>` + 附件后缀 */
  function nameOf(entry) {
    const suffix = entry.parts.length ? '[' + entry.parts.join('') + ']' : '';
    return entry.encoder + ' | ' + (entry.label || '?') + suffix;
  }

  // ---------------------------------------------------------------- device 采纳

  /**
   * 第一次见到 device 时建 query set 与缓冲。
   * ⚠️ **不 patch `requestAdapter` / `requestDevice`** —— 那会改变 device 的能力请求，
   * 属于行为改动。这里只读 `device.features`，拿不到就降级。
   */
  function adopt(device) {
    const ok = !!(device.features && device.features.has && device.features.has('timestamp-query'));
    S.supported = ok;
    if (!ok) {
      S.reason = 'device 未启用 timestamp-query（降级为只统计上传）';
      return;
    }
    try {
      const querySet = device.createQuerySet({ type: 'timestamp', count: QUERIES });
      const resolved = device.createBuffer({
        size: QUERIES * 8,
        usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      });
      const readbacks = [];
      for (let i = 0; i < READBACKS; i++) {
        readbacks.push({
          buffer: device.createBuffer({
            size: QUERIES * 8,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
          }),
          /** 'free' 待用 / 'pending' 已录命令等 submit / 'ready' 可 map / 'mapping' mapAsync 在途 */
          state: 'free',
          count: 0,
          names: [],
        });
      }
      dev = { device, querySet, resolved, readbacks };
      // 探针自己不得引入 GPU 校验错误 —— 挂一个只读监听把它们收进 `errors`
      if (typeof device.addEventListener === 'function') {
        device.addEventListener('uncapturederror', (ev) => {
          const err = ev && ev.error;
          S.errors.push(String((err && err.message) || err));
        });
      }
    } catch (e) {
      dev = null;
      S.supported = false;
      S.reason = '创建 query set 失败：' + e;
    }
  }

  // ---------------------------------------------------------------- 读回

  /**
   * `submit()` 之后把可读的读回缓冲 map 出来（异步，不阻塞帧）。
   *
   * ⚠️ **只在 submit 之后才读**：encoder `finish()` 里录的 resolve/copy 若最终没被提交，
   * 缓冲里是未写入的数据 ⇒ 读出全 0 会被记成「该 pass 耗时 0ms」的假样本。
   * 故状态机分两级：`pending`（已录，等一次 submit）→ `ready`（那次 submit 已发生）。
   */
  function drain() {
    if (!dev) return;
    for (const rb of dev.readbacks) {
      if (rb.state === 'pending') { rb.state = 'ready'; continue; }
      if (rb.state !== 'ready') continue;
      rb.state = 'mapping';
      const count = rb.count;
      const names = rb.names;
      rb.buffer.mapAsync(GPUMapMode.READ, 0, count * 16).then(
        () => {
          try {
            const stamps = new BigUint64Array(rb.buffer.getMappedRange(0, count * 16));
            for (let n = 0; n < count; n++) {
              const begin = stamps[n * 2];
              const end = stamps[n * 2 + 1];
              // 时间戳被驱动压精度后可能相等；倒退的视为无效样本丢弃
              if (end >= begin) note(names[n], Number(end - begin) / 1e6);
            }
          } catch (e) {
            S.errors.push('readback: ' + e);
          }
          try { rb.buffer.unmap(); } catch (e) { /* 已 unmap */ }
          rb.state = 'free';
          rb.count = 0;
          rb.names = [];
        },
        (e) => {
          rb.state = 'free';
          rb.count = 0;
          rb.names = [];
          S.errors.push('mapAsync: ' + e);
        },
      );
    }
  }

  // ---------------------------------------------------------------- 报表

  function report() {
    if (!S.enabled) return '';
    S.reports++;
    const frames = Math.max(S.frames - prevFrames, 1);
    const submits = S.submits - prevSubmits;

    const rows = [...S.passes].map(([name, p]) => ({
      name,
      count: p.count,
      maxMs: p.maxMs,
      delta: p.totalMs - (prevPasses.get(name) || 0),
    }));
    prevPasses = new Map([...S.passes].map(([n, p]) => [n, p.totalMs]));
    rows.sort((a, b) => b.delta - a.delta);

    const ups = [...S.uploads].map(([name, u]) => ({
      name,
      calls: u.calls,
      delta: u.bytes - (prevUploads.get(name) || 0),
    }));
    prevUploads = new Map([...S.uploads].map(([n, u]) => [n, u.bytes]));
    ups.sort((a, b) => b.delta - a.delta);

    const lines = [];
    lines.push(
      `[gpu-timer] 窗口 ${(REPORT_MS / 1000).toFixed(0)}s · rAF ${frames} 帧 · submit ${submits} 次 · `
      + `timestamp-query ${S.supported ? '✓' : '✗ ' + S.reason}`
      + (S.dropped ? ` · 丢弃 ${S.dropped} 个 encoder` : ''),
    );
    lines.push('  GPU pass（按本窗口增量排序）');
    if (!rows.length) lines.push('    （暂无样本）');
    for (const r of rows.slice(0, 20)) {
      lines.push(
        '    ' + r.name.padEnd(46)
        + String(r.count).padStart(7) + ' 次'
        + r.delta.toFixed(3).padStart(10) + ' ms'
        + (r.delta / frames).toFixed(4).padStart(11) + ' ms/帧'
        + r.maxMs.toFixed(3).padStart(10) + ' ms 最大',
      );
    }
    lines.push('  上传 writeBuffer（按本窗口增量排序）');
    if (!ups.length) lines.push('    （暂无样本）');
    for (const u of ups.slice(0, 12)) {
      lines.push(
        '    ' + u.name.padEnd(46)
        + String(u.calls).padStart(7) + ' 次'
        + (u.delta / 1024).toFixed(1).padStart(10) + ' KB',
      );
    }
    const totalBytes = [...S.uploads.values()].reduce((sum, u) => sum + u.bytes, 0);
    const totalSamples = [...S.passes.values()].reduce((sum, p) => sum + p.count, 0);
    lines.push(
      `  累计：pass ${S.passes.size} 个 / 采样 ${totalSamples} 次 / 上传 ${(totalBytes / 1048576).toFixed(2)} MB`
      + (S.errors.length ? ` / 错误 ${S.errors.length} 条` : ''),
    );
    for (const e of S.errors.slice(0, 5)) lines.push('    ! ' + e);
    prevFrames = S.frames;
    prevSubmits = S.submits;
    const text = lines.join('\n');
    console.log(text);
    return text;
  }

  // ---------------------------------------------------------------- 安装 / 卸载

  /**
   * 包装一个「开始 pass」方法。
   *
   * ⚠️ **必须 `{ ...descriptor }` 展开，不能原地改**：three 复用 descriptor 实例
   * （`GPURenderPassDescriptor` / `_computePassDescriptor`）并会调 `.reset()`，
   * 原地写 `timestampWrites` 会污染它自己的缓存。
   * ⚠️ **必须在原调用成功之后才 push 名字 / 计数**：抛错时 WebGPU 不会建 pass，
   * 先记账会让 names 与 query 下标错位。
   * ⚠️ **未插桩的 pass 必须把 `current` 清空**：否则它自己的 `setPipeline` 会
   * 把上一个已插桩 pass 的名字改掉。
   */
  function wrapBegin(original, tag) {
    return function (descriptor) {
      current = null;
      const st = S.enabled && dev && descriptor && !descriptor.timestampWrites ? encoderState.get(this) : undefined;
      if (!st || st.count * 2 + 2 > QUERIES) return original.call(this, descriptor);
      const begin = st.count * 2;
      let pass;
      try {
        pass = original.call(this, {
          ...descriptor,
          timestampWrites: {
            querySet: dev.querySet,
            beginningOfPassWriteIndex: begin,
            endOfPassWriteIndex: begin + 1,
          },
        });
      } catch (e) {
        S.errors.push(tag + ': ' + e);
        return original.call(this, descriptor);
      }
      st.entries.push({
        encoder: this.label || '(encoder)',
        label: (descriptor && descriptor.label) || '',
        parts: partsOf(descriptor),
      });
      st.names.push(nameOf(st.entries[st.entries.length - 1]));
      st.count++;
      current = { st, index: st.count - 1, named: false };
      return pass;
    };
  }

  /**
   * 用该 pass 的**第一个** pipeline label 补全名字（比 `renderContext_<id>` 可读）。
   * ⚠️ 只补 `<pass>` 段，**保留 `encoder.label` 前缀** —— 它是区分撞名 pass 的唯一依据。
   */
  function wrapSetPipeline(original) {
    return function (pipeline) {
      if (S.enabled && current && !current.named && pipeline && pipeline.label) {
        const entry = current.st.entries[current.index];
        if (entry && !entry.label) {
          entry.label = pipeline.label;
          current.st.names[current.index] = nameOf(entry);
        }
        current.named = true;
      }
      return original.call(this, pipeline);
    };
  }

  function enable() {
    if (S.enabled || originals) return;
    if (!interfacesReady()) {
      S.reason = 'WebGPU 接口不可用';
      return;
    }
    originals = {
      beginRenderPass: GPUCommandEncoder.prototype.beginRenderPass,
      beginComputePass: GPUCommandEncoder.prototype.beginComputePass,
      finish: GPUCommandEncoder.prototype.finish,
      createCommandEncoder: GPUDevice.prototype.createCommandEncoder,
      renderSetPipeline: GPURenderPassEncoder.prototype.setPipeline,
      computeSetPipeline: typeof GPUComputePassEncoder !== 'undefined' ? GPUComputePassEncoder.prototype.setPipeline : null,
      writeBuffer: GPUQueue.prototype.writeBuffer,
      submit: GPUQueue.prototype.submit,
    };
    try {
      // ① 记 device（唯一能拿到 device 引用的地方）+ 建 encoder 状态
      GPUDevice.prototype.createCommandEncoder = function (descriptor) {
        const enc = originals.createCommandEncoder.call(this, descriptor);
        if (S.enabled) {
          if (!dev) adopt(this);
          if (dev && dev.device === this) encoderState.set(enc, { names: [], entries: [], count: 0 });
        }
        return enc;
      };

      // ② 给每个 pass 插一对 query
      GPUCommandEncoder.prototype.beginRenderPass = wrapBegin(originals.beginRenderPass, 'beginRenderPass');
      GPUCommandEncoder.prototype.beginComputePass = wrapBegin(originals.beginComputePass, 'beginComputePass');

      // ②b 用 pipeline label 命名
      //     ⚠️ **不包 bundle encoder** —— bundle 的 `setPipeline` 发生在 `beginRenderPass`
      //     **之前**，包它会把上一个 pass 的名字改掉。
      GPURenderPassEncoder.prototype.setPipeline = wrapSetPipeline(originals.renderSetPipeline);
      if (originals.computeSetPipeline) {
        GPUComputePassEncoder.prototype.setPipeline = wrapSetPipeline(originals.computeSetPipeline);
      }

      // ③ finish：把本 encoder 的 query 解析并拷进一个空闲读回缓冲
      GPUCommandEncoder.prototype.finish = function (descriptor) {
        const st = S.enabled && dev ? encoderState.get(this) : undefined;
        if (st && st.count > 0) {
          const rb = dev.readbacks.find((r) => r.state === 'free');
          if (!rb) {
            S.dropped++;
          } else {
            try {
              this.resolveQuerySet(dev.querySet, 0, st.count * 2, dev.resolved, 0);
              this.copyBufferToBuffer(dev.resolved, 0, rb.buffer, 0, st.count * 16);
              rb.state = 'pending';
              rb.count = st.count;
              rb.names = st.names.slice();
            } catch (e) {
              S.errors.push('finish: ' + e);
            }
          }
        }
        return originals.finish.call(this, descriptor);
      };

      // ④ 上传统计（与时间戳无关，没有 timestamp-query 时也在跑）
      GPUQueue.prototype.writeBuffer = function (buffer, offset, data, dataOffset, size) {
        if (S.enabled) {
          try {
            // typed array 的 offset/size 按**元素**计，其它源按字节
            const unit = ArrayBuffer.isView(data) && !(data instanceof DataView) ? data.BYTES_PER_ELEMENT : 1;
            const whole = data && 'byteLength' in data ? data.byteLength / unit : 0;
            const bytes = (size === undefined ? whole - (dataOffset || 0) : size) * unit;
            const name = (buffer && buffer.label) || '(unlabelled)';
            const u = S.uploads.get(name) || { bytes: 0, calls: 0 };
            u.bytes += bytes;
            u.calls++;
            S.uploads.set(name, u);
          } catch (e) { /* 统计失败不得影响写入 */ }
        }
        return originals.writeBuffer.call(this, buffer, offset, data, dataOffset, size);
      };

      // ⑤ submit：帧边界 + 触发读回
      GPUQueue.prototype.submit = function (commandBuffers) {
        const result = originals.submit.call(this, commandBuffers);
        if (S.enabled) {
          S.submits++;
          drain();
        }
        return result;
      };

      S.enabled = true;
      S.reason = '';
    } catch (e) {
      disable();
      S.reason = '安装失败：' + e;
      return;
    }
    const tick = () => {
      if (!S.enabled) return;
      S.frames++;
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    reportTimer = setInterval(report, REPORT_MS);
  }

  function disable() {
    if (reportTimer) { clearInterval(reportTimer); reportTimer = 0; }
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (originals) {
      GPUCommandEncoder.prototype.beginRenderPass = originals.beginRenderPass;
      GPUCommandEncoder.prototype.beginComputePass = originals.beginComputePass;
      GPUCommandEncoder.prototype.finish = originals.finish;
      GPUDevice.prototype.createCommandEncoder = originals.createCommandEncoder;
      GPURenderPassEncoder.prototype.setPipeline = originals.renderSetPipeline;
      if (originals.computeSetPipeline) {
        GPUComputePassEncoder.prototype.setPipeline = originals.computeSetPipeline;
      }
      GPUQueue.prototype.writeBuffer = originals.writeBuffer;
      GPUQueue.prototype.submit = originals.submit;
      originals = null;
    }
    current = null;
    S.enabled = false;
  }

  // ---------------------------------------------------------------- 句柄

  const plain = (map, pick) => {
    const out = {};
    for (const [k, v] of map) out[k] = pick(v);
    return out;
  };

  /** 始终挂上（关着时也在），供 spec 断言「默认关闭」 */
  window.__MC_GPU_TIMER__ = {
    get wanted() { return S.wanted; },
    get enabled() { return S.enabled; },
    get supported() { return S.supported; },
    get reason() { return S.reason; },
    get frames() { return S.frames; },
    get submits() { return S.submits; },
    get reports() { return S.reports; },
    get dropped() { return S.dropped; },
    get errors() { return S.errors.slice(); },
    get passes() { return plain(S.passes, (p) => ({ count: p.count, totalMs: p.totalMs, maxMs: p.maxMs })); },
    get uploads() { return plain(S.uploads, (u) => ({ bytes: u.bytes, calls: u.calls })); },
    report,
    disable,
  };

  if (wanted) {
    // WebGPU 接口理论上在 init script 时刻就在全局；万一不是，有界重试而不是静默放弃
    const began = Date.now();
    const attempt = () => {
      if (S.enabled || originals) return;
      if (interfacesReady()) { enable(); return; }
      if (Date.now() - began > RETRY_MS) { S.reason = 'WebGPU 接口在 10s 内未出现'; return; }
      setTimeout(attempt, 50);
    };
    attempt();
  }
})();
