# 末地城素材（上游原件 + 用户修补）

- `end_city.schem`：用户 2026-12-16 提供（`/Users/bachi/Downloads/末地城.schem` 入库原件）。
- `user-fix.json`：用户 2026-12-16 进度包（seed 6409090）里的修补叠加层 —— 塔楼顶层 ↔ 浮空船通道
  75 格（紫珀 42 + 白色陶土 33，宽 3 格）。烘焙时施加在 schem 单元格之后、指标校验之前（同中世纪船
  `user-fix-o0.json` 先例）；进输入指纹，改一格就报产物过期。
- 格式：Sponge Schematic v3（gzip + NBT，MC 1.20.1 DataVersion 3465）。
- 烘焙：`npm run endcity`（→ `assets/structures/end_city.json` + `.meta.json`）。
  缺的方块贴图由 `npm run endcitytextures` 从 `~/jaylli/mc/minecraft-assets-1`
  （1.20.2）逐字节复制入 `assets/textures/`。
- 龙头 1 格按用户裁定丢弃；不要直接手改原件或产物（用户修补走 `user-fix.json` 叠加层）。
