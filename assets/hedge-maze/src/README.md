# 树篱迷宫烘焙输入（原件入库）

## 来源

- **上游仓库**：`~/jaylli/minecolonies`（GitHub `ldtteam/minecolonies`）
- **上游路径**：`src/main/resources/blueprints/minecolonies/original/infrastructure/parks/hedgemaze.blueprint`
- **许可**：**GPL-3.0**（仓库根 `LICENSE`）。用户 2026-11-28 裁定可任意使用；
  烘焙产物同样 GPLv3，脚本与伴随指纹注明 `来源：MineColonies (ldtteam/minecolonies, GPL-3.0)`。

## 文件

| 项 | 值 |
|---|---|
| 文件名 | `hedgemaze.blueprint` |
| 字节数 | 2931 |
| sha256 | `8dae5c47237470c96f4ff795ee20d0d3e99045f5eff88993349a7273bd9e8e5f` |
| 格式 | gzip 压缩的 NBT（Structurize blueprint） |
| `mcversion` | 3465（Minecraft 1.20.1） |
| 容器尺寸 | 53 × 11 × 53 |
| `required_mods` | `[]`（空 —— 无第三方模组依赖） |
| `primary_offset` | `{x:26, y:0, z:26}` |

**同物副本**：上游 `birch/decorations/parks/hedgemaze.blueprint` 与本文件 **sha256 完全相同**
⇒ 是同一座迷宫的两个风格包副本，不是两座。本仓只入库一份。

## 为什么原件必须入库

`tools/hedge-maze-fingerprint.mjs` 的输入指纹读本目录的文件。
若依赖仓库外路径（`~/jaylli/minecolonies`），别人 clone 后 `npm run check:data` 会因缺输入而红，
且指纹无法复现。**原件入库 = 指纹自洽**。

## 取回办法（若本文件损坏或丢失）

```bash
cp ~/jaylli/minecolonies/src/main/resources/blueprints/minecolonies/original/infrastructure/parks/hedgemaze.blueprint \
   assets/hedge-maze/src/hedgemaze.blueprint
shasum -a 256 assets/hedge-maze/src/hedgemaze.blueprint
# 必须得到 8dae5c47237470c96f4ff795ee20d0d3e99045f5eff88993349a7273bd9e8e5f
```

若上游仓不在本机：`git clone https://github.com/ldtteam/minecolonies`，
该文件在 2019-01-20 `427b51d159`「Schematics (#3284)」首次入库，
2025-11-16 `548cd0665b`「Update schematics to 1.20.1 (#11369)」升到当前版本。

## 上游溯源（已核实）

| 时间 | 提交 | 路径 |
|---|---|---|
| 2019-01-20 | `427b51d159` Raycoms「Schematics (#3284)」 | `assets/minecolonies/schematics/Parks/HedgeMaze.nbt` |
| 2019-03-24 | `153040182b` | 转 `.blueprint` + 重排 decorations |
| 2022-08-22 | `a4f49a592a` | 迁到 `blueprints/minecolonies/…/parks/` |
| 2025-11-16 | `548cd0665b` | 升到 MC 1.20.1 |

`src/main/java` grep `parks` / `hedgemaze` **零命中** ⇒ 纯装饰件，无殖民地 hut 逻辑、无工人 AI。

**未核实**：游戏内原始搭建者署名（仓库只记录提交者 Raycoms，MineColonies 维护者）。

## 相关文档

- 设计：`docs/superpowers/specs/2026-12-03-hedge-maze-design.md`
- 计划：`docs/superpowers/plans/2026-12-03-hedge-maze.md`
- 调研：`docs/minecolonies-big-buildings-survey.md` §11