# 宫殿素材（上游原件）

- `palace.schem`：用户 2026-12-16 提供（`/Users/bachi/Downloads/宫殿.schem` 入库原件）。
- 格式：Sponge Schematic v3（gzip + NBT，MC 1.21.1 DataVersion 3955）。
- 烘焙：`npm run palace`（→ `assets/structures/palace.json` + `.meta.json`）。
  缺的方块贴图由 `npm run palacetextures` 从 `~/jaylli/mc/minecraft-assets-1`
  （1.21.1）逐字节复制入 `assets/textures/`。
- 只取源 y≥2（建筑本体，归一化 ny = y−1）；y=0~1 是泥土/草地地台模板与少量地下机关，不引入。
- 不要直接手改原件或产物。
