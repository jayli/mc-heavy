# 核弹方块与核爆特效 — 待执行 TODO

**状态：待执行（2026-12-21 设计 + 计划 + 两轮审核修订完成，尚未写代码）**

## 文档

- 设计稿：`docs/superpowers/specs/2026-12-21-nuke-block-and-explosion-design.md`
- 实施计划（5 个 Task，逐 Task 带 checkbox）：`docs/superpowers/plans/2026-12-21-nuke-block-and-explosion.md`
- 本 TODO：`docs/superpowers/plans/2026-12-21-nuke-block-and-explosion-TODO.md`

## 执行方式

按计划 **Native 内联**从 Task 1 顺序做到 Task 5（Task 1 独立可先做；Task 2 → 3 → 4 → 5 有依赖）。每 Task 按 Step 的 RED → 实现 → GREEN 走。执行前先读计划头部的 **Global Constraints** 与 **Review Focus**（8 条）。

- Task 1：程序化贴图烘焙 `tools/nuke-textures.mjs` + 指纹 + `[核弹贴图]` 门
- Task 2：`nuke` 方块声明 / 字符映射 / 湿分类 / `src/voxel/nuke.js` 纯函数 / `WEAPON_ONLY_IMMUNE` / 计数单测 rebaseline / 重跑 atlas+icons
- Task 3：`src/core/nuke-system.js`（引信 + 分帧破坏 + 数据层 `detonateNow`）
- Task 4：`Game` / `Player` / `WeaponController` 接线（三条点燃路径、`_applyExplosion` 过滤+5×5×5 点燃、`entityBodyCenter` 助手、伤害/震屏/音效/矿车）
- Task 5：`src/render/nuke-fx*`（蘑菇云 4 mesh）+ Tier 4 像素 + E2E + 最终门

## 执行时的关键提醒（审核已确认 / 计划已写明）

- **不 commit**（等用户明确指令）；不跑 `npm test` 全套、不跑 `npm run bench`。
- `nuke` 必须**末尾追加**到 `BLOCKS`（346 → 347）；只有 `+Y` 面用 `nuke_top`。
- 核弹破坏**不受** `canTntDestroyBlocks` 门控；不接电网（`isDrivenTarget('nuke') === null`）。
- `--only` 不要把 `test-block-registry.js` 列进去（不在 `UNIT_NODE_SAFE`，会 exit 1）；它与 `test-inventory-ui.js` 用 Task 5 Step 7 的临时 spec（`?only=test-inventory-ui.js,test-block-registry.js`）跑，用完删。
- E2E「被 TNT 引爆走 5 秒引信」用例必须先 `setTntBlockDamage(true)`（否则负向验证无判别力）。
- E2E 空闲 draw call 用**同帧 A/B**（基线 → 强制 `visible=true` 应 `>` → 恢复应 `===`），不要跨帧比严格相等。
- 实体遍历必须 `[...this.entities.entities()]` 快照；Node 壳必须注入 `entities` 与 `blockHitFx: { spawnDeathBurst(){} }`。
- 特效参数（`totalMs=8400`、冲击环 `scale=30/start=0.04/end=0.933/band=0.04/yLift=0.03`、烟 stem 45 粒/s、cap 420 粒、drag=0.9、`rise=0`、颜色四停靠）全部集中在 `render/nuke-fx-config.js`，实玩后可只调那份表。
- 仓库没有导出的 `clamp01`，震屏用 `Math.max(0, Math.min(1, 1 − d/64))` 内联。
- `lava` 不跳过（solid 自发光方块，有意）；跳过 `water` / `swamp_water`、空气、`isIndestructible`；`nuke` 入 `chained` 不入删除。

## 完成后

- `npm run atlas && npm run icons` 后 `npm run check` 必须 exit 0。
- 改过 `tools/test-tiers.mjs` 后跑 `node tools/test-unit-node-runner.mjs && node tools/run-unit-node.mjs --only=test-runner-tiers.js`。
- 必回归 spec：`tests/enemy-wiring.spec.mjs`、`tests/cinder-fall.spec.mjs`、`tests/tnt.spec.mjs`；新增 `tests/nuke.spec.mjs`、`tests/nuke-fx.spec.mjs`。
- 完成后按用户指示再提交（Conventional Commits）。
