# power_switch 朝向旋转修复计划

## 问题与根因

`power_switch` / `power_switch_on` 在 `src/voxel/blocks-data.js` 中声明为 `orientationModes:0`，于是 `getPlacementOrientation()` 第一个分支直接返回 EAST（0），任何原位挖放都不会写新朝向；同时 `PowerSystem.toggleSwitch()` 换方块名时把 `meta` 写死为 0，即使有朝向，拨开关也会把它抹掉。

## 改动

1. **`src/voxel/blocks-data.js`**
   - `power_switch`、`power_switch_on` 的 `orientationModes` 由 `0` 改为 `4`，并补注释说明开关把手参与朝向旋转（原位挖放按 `nextOrientation` 顺时针转 90°）。
   - 不移动声明顺序，旧存档 ID 与方块清单指纹不变。

2. **`src/core/power-system.js`**
   - `toggleSwitch()` 在换 `power_switch` ↔ `power_switch_on` 时读取并原样透传当前 `meta`（与引线写回口径一致），不得把朝向清零。

3. **测试（Tier 1，先红后绿）**
   - `src/tests/test-power-wire-shape.js`：把开关声明断言由 `orientationModes===0` 改为 `===4`；新增真实 `buildSectionMesh` 用例，验证关/开态把手的凸出方向随 `meta & 3` 旋转（0 → +Z，1 → +X，2 → −Z，3 → −X），而不是只断言模板常量。
   - `src/tests/test-orientation.js`：同步启用/禁用朝向计数（89→91、213→211）与注释；新增 `power_switch` 原位挖放 0→1→2→3→0 的回归用例。
   - `src/tests/test-power-system.js`：新增 `toggleSwitch` 保留任意 `meta` 朝向（例如 meta=2 关→开→关后仍为 2）的断言。

4. **静态门禁与文档**
   - `tools/check-data.mjs` 的 `[引线贴图]` 方块契约中钉住开关 `orientationModes===4`，避免以后改回 0 只被单测发现。
   - `docs/superpowers/specs/2026-12-16-power-switch-wire-design.md` 的开关声明表由 `orientationModes:0` 更新为 `orientationModes:4`，并注明 2026-12-19 用户要求开关把手参与朝向旋转。

## 验证

- 先跑新增/修改的 Node 单测确认修复前按预期失败，再实现后跑：
  - `node tools/run-unit-node.mjs --only=test-power-wire-shape.js,test-orientation.js,test-power-system.js,test-power-wiring.js`
  - `npm run check`（架构 + 数据契约 + lint）
- 不跑全套；改动不涉及全局基础设施，最小充分集覆盖声明、放置朝向、拨动写回与真实 mesher 把手方向。
