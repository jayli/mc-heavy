// src/render/pickaxe-geometry.js — 手持物像素挤出几何（2026-12-09，three-free 纯函数）
//
// 原版 MC 手持物的真实做法：把 16×16 贴图的**每个不透明像素**挤成一个 1 像素厚的盒，
// 只生成可见面（相邻不透明像素共享的侧面不生成），合并成一个 Mesh。
//
// ## 为什么是纯函数 + three-free
// 红线 8（主线程/Worker 同构纯函数）：几何算法不得依赖 three / DOM，
// 这样 Node 侧可对账（`extrudeItemPixels` 返回纯数组）。
// three 装配（BufferGeometry / Mesh / 材质）在 `pickaxe-view.js`。
//
// ## 绕序
// ☠️ **手写绕序实测 6 面里 4 面法线朝内**（`blockbench-geometry.js` 文件头已记）
// ⇒ 本文件的六组角点顺序是**显式给**的，不依赖 three 的 `BoxGeometry`，
// 且配套判据「所有三角形法线朝外」（`src/tests/test-pickaxe-geometry.js`）。
//
// ## UV 的 v 轴
// ☠️ **必须翻**（three `flipY=true` 口径）：不翻 ⇒ 贴图上下颠倒（同手臂皮肤那条陷阱）。

/**
 * @param {{width:number, height:number, data:Uint8Array|Uint8ClampedArray}} rgba 每像素 4 字节
 * @param {{thickness?: number}} [opts] 挤出厚度（像素），缺省 1
 * @returns {{
 *   position: number[], normal: number[], uv: number[], index: number[],
 *   bbox: { min: [number,number,number], max: [number,number,number] },
 *   opaquePixels: number, quadCount: number,
 * }}
 */
export function extrudeItemPixels(rgba, opts = {}) {
  const { width: W, height: H, data } = rgba;
  const thickness = opts.thickness ?? 1;
  const h = thickness / 2;

  const isOpaque = (x, y) => x >= 0 && y >= 0 && x < W && y < H
    && data[((W * y + x) << 2) + 3] > 127;

  const position = [];
  const normal = [];
  const uv = [];
  const index = [];
  let quadCount = 0;

  // 该像素格的 UV 整格（v 轴翻）
  const u0 = (x) => x / W;
  const u1 = (x) => (x + 1) / W;
  const vTop = (y) => 1 - y / H;
  const vBot = (y) => 1 - (y + 1) / H;

  // 侧面取同一 texel 的**极小矩形**（避免采到邻格）
  const EPS = 0.25 / W;
  const sideUv = (x, y) => [
    u0(x) + EPS, vBot(y) + EPS,
    u1(x) - EPS, vBot(y) + EPS,
    u1(x) - EPS, vTop(y) - EPS,
    u0(x) + EPS, vTop(y) - EPS,
  ];

  /**
   * 推一个 quad：四角按**逆时针（从外侧看）**排列，`index` 依次 `[0,1,2, 0,2,3]`。
   * @param {number[][]} corners 四个 `[x,y,z]`
   * @param {number[]} n 法线
   * @param {number[]} uvs 8 个数（与四角一一对应）
   */
  const pushQuad = (corners, n, uvs) => {
    const base = position.length / 3;
    for (let i = 0; i < 4; i++) {
      position.push(corners[i][0], corners[i][1], corners[i][2]);
      normal.push(n[0], n[1], n[2]);
    }
    for (let i = 0; i < 8; i++) uv.push(uvs[i]);
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    quadCount++;
  };

  let opaquePixels = 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!isOpaque(x, y)) continue;
      opaquePixels++;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x + 1);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y + 1);
      minZ = Math.min(minZ, -h); maxZ = Math.max(maxZ, h);

      const frontUv = [
        u0(x), vBot(y), u1(x), vBot(y), u1(x), vTop(y), u0(x), vTop(y),
      ];
      const backUv = [
        u1(x), vBot(y), u0(x), vBot(y), u0(x), vTop(y), u1(x), vTop(y),
      ];

      // 正面（+Z）
      pushQuad(
        [[x, y, h], [x + 1, y, h], [x + 1, y + 1, h], [x, y + 1, h]],
        [0, 0, 1], frontUv,
      );
      // 背面（−Z）
      pushQuad(
        [[x + 1, y, -h], [x, y, -h], [x, y + 1, -h], [x + 1, y + 1, -h]],
        [0, 0, -1], backUv,
      );
      // 左（−X）：仅当左邻不透明时跳过
      if (!isOpaque(x - 1, y)) {
        pushQuad(
          [[x, y + 1, -h], [x, y, -h], [x, y, h], [x, y + 1, h]],
          [-1, 0, 0], sideUv(x, y),
        );
      }
      // 右（+X）
      if (!isOpaque(x + 1, y)) {
        pushQuad(
          [[x + 1, y, -h], [x + 1, y + 1, -h], [x + 1, y + 1, h], [x + 1, y, h]],
          [1, 0, 0], sideUv(x, y),
        );
      }
      // 上（+Y）：几何 +Y 指向**图像 y 增大**的一侧 ⇒ 外侧格是 (x, y+1)。
      // ☠️ **方向不能写反**（本轮 TDD 抓到）：写成 `y-1` 时生成的是「被挡住的面」，
      // 而 `quadCount` 恰好与独立算的一致（图像上下近似对称，18 = 18）⇒ 数值判据全绿而几何错。
      if (!isOpaque(x, y + 1)) {
        pushQuad(
          [[x, y + 1, h], [x + 1, y + 1, h], [x + 1, y + 1, -h], [x, y + 1, -h]],
          [0, 1, 0], sideUv(x, y),
        );
      }
      // 下（−Y）：外侧格是 (x, y-1)
      if (!isOpaque(x, y - 1)) {
        pushQuad(
          [[x, y, -h], [x + 1, y, -h], [x + 1, y, h], [x, y, h]],
          [0, -1, 0], sideUv(x, y),
        );
      }
    }
  }

  return {
    position, normal, uv, index,
    bbox: {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    },
    opaquePixels,
    quadCount,
  };
}
