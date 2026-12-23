// src/ui/settings-panel.js — 设置面板（M3-4）
// 视觉风格照搬 mc-lite `src/style/global.css` 的设置弹窗（#settings-modal/#settings-content/
// .setting-item/.btn-group/button）：Minecraft 灰底 GUI（#c6c6c6 + 4px 深灰边 + 5px 硬黑投影）
// + 斜角浮雕按钮（左上白/右下深灰，:hover 提亮，:active 反向斜角，选中态绿色 #559944）。
// hover/active/.active 等伪类与状态类无法用 inline style 表达，故注入一次性样式表
// （组件自带样式，不依赖宿主页面；重复构造只注入一次）。
// **布局**：沿用 mc-lite 的两列盒（`.settings-columns` + `.setting-combined-item`），
// 但行列分配按 mc-heavy 当前档位需要重排（面板是后续功能的配置入口，须留扩展余量）：
// 左列 = **TNT 破坏 | 枪械破坏 | Pad 操作**三列合盒（2026-12-04）/ 环境风格 /
// 萤火虫+背景音乐合盒 / 瞬移；
// 右列 = **视距 | 进度管理**合盒（v3.55）/ **分辨率 | 画质 | 雨天光影**三列合盒（v3.57） /
// 帧预算 / 创造台 / 世界（新世界 + 删除缓存）。
// ⚠️ v3.55 三盒归属（用户 2026-11-28）：「枪械破坏和 TNT 破坏作为在一个大方块里的两列」、
//   「另个大方块里的两列是视距和进度管理」、「分辨率和画质也是在一个大方块里」。
//   每块都是一道竖线隔开的两列、各自一共 4/5/4 个按钮。
// ⚠️ v3.57（用户 2026-11-29）：盒③ 变**三列**（分辨率 | 画质 | 雨天光影，六按钮），
//   雨天光影因此从左列末尾搬到右列；「画质（远处纹理）」文案按用户裁定缩为「画质」。
// ⚠️ 2026-12-04（用户）：盒① 也变**三列**（TNT 破坏 | 枪械破坏 | Pad 操作，六按钮）——
//   「在控制面板中的 TNT破坏、枪械破坏 的右侧增加一个 Pad操作 的开关」。
// ⚠️「合并盒落在列首位」时有专属 CSS（`.mc-combined:not(:first-child)` 加分隔线、
//   `:first-child` 不加）—— v3.55 起左列首位 = 盒①，右列首位 = 盒②。
// 档位：视距（持久化+重载生效，面板 3 档）/ 画质 blur（重载生效）/ 视觉风格（运行时即时）
// / 帧预算档位（运行时即时，M3-2）/ 枪械破坏（运行时即时）/ 世界操作（新世界 / 删除缓存）。
// 音量不入面板（默认 100% 开启，`settings.js` 仍持久化 + `?volume=` URL 可达，待音频消费方接线）。
// 打开时：退出 pointer lock + 清空按键 + game.pushModal('settings')（模态栈，M3.1 §4.5.4；
// 主循环跳过 player.update、Player keydown 守卫拦截）。关闭时 lock 回 player.canvas。
import {
  VIEW_DISTANCE_OPTIONS, VISUAL_STYLE_OPTIONS, saveStoredSettings,
} from './settings.js';
// 分辨率档位的值集合（'sharp' / 'performance'）— 唯一权威在 render/pixel-ratio.js。
// 面板只引值集合与文案并排显示；换算/钳制一概不在这里做。
import { PIXEL_RATIO_MODE_OPTIONS } from '../render/pixel-ratio.js';
// v3.51：光影微调的参数表（单一权威：DOM / 初值 / 复位 / 复制文本全从它派生）。
// 它是 three-free 的纯数据模块，不会把渲染层依赖传染进 UI。
import { LIGHT_TUNING_PARAMS } from '../render/light-tuning-config.js';
// 当前风格是不是 AgX 曲线（punch 两项只在那条曲线下有效）—— 从 three-free 的 config 取 id。
import { ASHLAR_TONE_MAPPING } from '../render/ashlar-tonemap-config.js';
import { Toast } from './toast.js';
// Pad 触屏操控层的面板文案（单一口径：构造与断言共用一份）
import { PAD_ROW_TITLE, PAD_LABELS } from './pad-controls-config.js';
// 资源 URL 唯一权威（红线：禁止站点根绝对路径 —— 仓库挂子路径部署时会全 404）
import { resourceUrl } from '../core/resource-url.js';

const STYLE_ID = 'mc-settings-style';
/**
 * 瞬移/toast 的显示时长（ms）。比默认 2200 长 —— 瞬移后玩家要读坐标或「多少格外」，
 * 2200ms 在视线从场景移回面板的过程中就淡掉了。
 */
const TELEPORT_TOAST_MS = 3200;
/**
 * 瞬移**成功**后延迟多久自动关掉设置面板、把玩家放回游戏（ms）。
 *
 * ⚠️ **数值是用户给的，不要改成别的**（2026-10-30：「点击面板中的瞬移的时候，除了点击标记按钮外，
 * 点击其他的按钮完成跳转后，100ms 后把设置面板关掉，自动进入游戏」）。
 *
 * ⚠️ **为什么不是 0**：`close()` 里会退出模态并 `requestPointerLock`；同一事件循环里立刻隐藏面板
 * 会让这次点击的收尾（toast 布局、按钮 :active 复位）与面板消失挤在一帧里。100ms 足够让点击事件
 * 派发走完、toast 先渲染出来，玩家从面板切回场景时不会看到一帧空白。
 */
export const TELEPORT_AUTO_CLOSE_MS = 100;
/** 「删除缓存」按钮的常态文案。复位与构造必须共用同一份 —— 写两处会漂移（红线 1 精神） */
const CLEAR_SAVE_LABEL = '删除缓存';

/**
 * v3.25：设置弹窗的两个 Tab 标题（用户 2026-11-20 需求：「增加一个 Tab，第一个 Tab 就是现在的
 * 配置信息『游戏设置』，第二个 Tab 是『关于游戏』」）。
 * 导出供 `src/tests/test-ui.js` 钉死（单一口径：构造 Tab 栏与断言共用一份文案）。
 */
export const TAB_SETTINGS_LABEL = '游戏设置';
export const TAB_ABOUT_LABEL = '关于游戏';
/**
 * v3.51：第三个 Tab「光影微调」（用户 2026-11-27）。**放中间**（用户同日裁定）：
 * 游戏设置 | 光影微调 | 关于游戏 —— 两个“调东西”的页相邻，关于页在末位。
 *
 * 它是**标定工具**而不是玩法开关：产出是一段可粘贴的参数文本（「复制参数」），
 * 故滑块值**不持久化**（用户裁定：只在本次会话有效，照 water-reflect-dock 口径）。
 * 导出供单测钉死（单一口径：构造 Tab 栏与断言共用一份文案）。
 */
export const TAB_TUNING_LABEL = '光影微调';
/** v3.51：光影微调页底部两个动作按钮与提示文案（导出供 spec 钉单一口径）。 */
export const TUNING_COPY_LABEL = '复制参数';
export const TUNING_RESET_LABEL = '恢复默认';
export const TUNING_COPY_OK = '已复制 15 项参数';
export const TUNING_COPY_FAIL = '复制失败，请手动选取';
export const TUNING_HINT = '调的是当前环境风格，切风格换一套；自动循环下调整会暂停日夜推进。对比度/饱和度仅「普通」档生效。刷新页面即回默认。';
/**
 * 「关于游戏」Tab 的正文。**用户原话照抄**，只做排版规整（去掉多余空格）。
 *
 * 2026-12-07 用户改稿：把原文案后半段（「我可以写提示词加武器……」）整段换成现在这句，
 * 并把玩法说明拆到下面的 `ABOUT_HOWTO_*`。
 * ⚠️ 这是玩家可见的私人文字，改字、缩写或「润色」都不属技术改动 —— 需要用户本人改。
 */
export const ABOUT_PARAGRAPH = '我小学三年级，妈妈让我专心学习，不让我玩“我的世界”，但是爸爸给我做了一个让我偷偷玩。';
/**
 * 玩法说明（2026-12-07 用户：「然后是配图，后面是玩法：你把玩法总结一下补充进来」）。
 *
 * 落位 = **左列、正文之下**（v3.101 重排为左文右图：左列 = 正文 + 玩法，
 * 右列 = 配图 + 链接组）。它仍不与配图同住 `.mc-about-figure`（那里只装图片 + 链接组）。
 *
 * ⚠️ **文案只描述玩家能按到的东西**，每一条都要能在这份代码里找到出处 ——
 * 键位的事实来源是 `player/player.js` 的输入绑定：
 *   WASD 移动 / 鼠标看与挖放 / 空格跳 / R 切武器 / Z 背包 / B 召 Boss / X、C、V 生成丧尸、士兵、苦力怕。
 * （2026-12-07 用户裁定：HUD 看板里的玩法文案已整块删除，本页是玩法说明的**唯一落位**。）
 * 玩法层的出处：`player/weapons/weapon-catalog.js`（八件武器与 Storm Lance / Cinder Fall / 飞冰）、
 * `player/inventory.js` 的 `buildItemNames`（炮塔 / 矿车 / 巢穴等特殊物品都在背包里）、
 * `entities/bosses/boss-registry.js`（高台地带、大竞技场、废弃堡垒、围场四张图有 Boss）、
 * `player/castle-heal.js`（回城回血）。
 * ⚠️ **不写进这里的**：存档导入导出在「游戏设置」Tab 的「进度管理」里，调参在「光影微调」里。
 */
export const ABOUT_HOWTO_TITLE = '玩法';
export const ABOUT_HOWTO_LINES = Object.freeze([
  'WASD：移动 | Space：跳 | F：飞行开关(Space升高,Shift降低)',
  '左键：徒手按住四下挖方块 / 持镐点一下挖 / 开枪 | 右键：放方块',
  // 2026-12-10 用户裁定：ctrl+单击已废弃，整体迁到徒手单击。Ctrl 现在是死键。
  '徒手单击：互动（点燃 TNT / 启动矿车，加 Shift 后退 / 开关烟花 / 打开开关，引爆核弹）',
  '徒手按住四下：拾取矿车 / 拆除烟花方块',
  '矿车撞TNT引发爆炸，TNT爆炸点燃烟花',
  'R：换武器 | 持剑长按 2 秒放闪电、3 秒放燃烧岩石；持战锤长按 2 秒放飞冰',
  'B：召唤 Boss | X/C/V：召唤丧尸/士兵/苦力怕',
  'Z：背包 | 回出生城堡：自动回血',
]);
/** 「关于游戏」里那张图的替代文案（无障碍：图是手写笔记，读屏用户靠 alt 获得语义）。
 *  ⚠️ 图旁**不加旁白**（用户 2026-11-20 裁定：「三年级小朋友写的一张提示词」这句不需要）。 */
export const ABOUT_IMAGE_ALT = '三年级小朋友手写的招式设计提示词：双手把大剑举起，用力向下劈向目标，再接第二刀，向前 5 格内放出尖刺……';
/**
 * 「关于游戏」的配图路径（**仓库相对**，消费端经 `resourceUrl()` 转 URL）。
 * 用户 2026-11-20 指定的文件即 `assets/about/prompt.png`（4032×3024）。
 * ⚠️ 图片只在该 Tab **首次被切到**时才设 `src`：14MB 的 PNG 不该拖慢游戏启动与常规设置路径。
 */
export const ABOUT_IMAGE_PATH = 'assets/about/prompt.png';
/**
 * 「关于游戏」右下角技术架构图链接（用户 2026-11-26 需求）。
 *
 * ⚠️ **这里刻意不经 `resourceUrl()`**，与同文件的 `ABOUT_IMAGE_PATH` 不同：
 * 用户要求「这个 html 和游戏的 html 在同一个目录，路径也要用相对路径」。
 * `resourceUrl()` 以**仓库根**为基址（模块自身 URL 上溯两级），而本链接要以
 * **文档基址**为基址 —— 两者在根部署时结果相同，但语义不同：写成 './architecture.html'
 * 才能保证「与当前游戏页同目录」，且子路径部署（http://host/mc-heavy/）下同样正确。
 * 红线只禁**站点根绝对路径**（'/assets/…' 这类），'./' 相对路径不违反 —— 根目录的
 * index.html 引 './src/main.js' 是同一手法。`check:arch` 只扫 src/ 下的 js/html。
 *
 * ⚠️ **新标签页打开**（用户裁定）：当前页跳转会离开游戏，回来要重新加载世界。
 */
export const ABOUT_ARCH_HREF = './architecture.html';
export const ABOUT_ARCH_LABEL = '架构图';
/** 链接的 title（鼠标悬停提示，说明它去哪儿）。导出供单测钉住单一口径。 */
export const ABOUT_ARCH_TITLE = '在新标签页打开 mc-heavy 技术架构图';
/**
 * 仓库地址链接（用户 2026-11-26：放在架构图链接**下方**，同样右对齐、外跳 GitHub）。
 * 它是**站外绝对 URL**，与 `ABOUT_ARCH_HREF` 的「同目录相对路径」不是一回事 ——
 * 红线只禁**本站**资源的站点根绝对路径（'/assets/…'），完整的外站 https URL 不受此限。
 */
export const ABOUT_REPO_HREF = 'https://github.com/jayli/mc-heavy';
export const ABOUT_REPO_LABEL = '仓库地址';
export const ABOUT_REPO_TITLE = '在新标签页打开 GitHub 仓库 jayli/mc-heavy';
/**
 * harness 工具链接（用户 2026-11-26：放在仓库地址**下方**，同样右对齐、外跳）。
 * 与仓库链接同属站外绝对 URL（不受本站资源路径红线约束）。
 */
export const ABOUT_HARNESS_HREF = 'https://pi.dev/packages/@bachi/pi-coder';
export const ABOUT_HARNESS_LABEL = 'harness 工具';
export const ABOUT_HARNESS_TITLE = '在新标签页打开 harness 工具 @bachi/pi-coder';
/**
 * 用途声明（用户 2026-12-02：「harness 工具下面增加一行文案：本项目仅学习交流使用」）。
 *
 * ⚠️ **它是纯文本不是链接**：没有 href / 不新标签跳转 / 无下划线与手型光标。
 * 放进同一个 `.mc-about-links` 容器是为了沿用「贴图片底边右对齐、不另起一行」的布局
 *（用户 2026-11-26 裁定）—— v3.101 重排后它是右列里图片下方的流式兄弟（仍贴图底、
 * 右对齐），不再是 absolute 叠在图片容器上（右列被图占满，叠上去会遮图）。
 */
export const ABOUT_USAGE_NOTE = '本项目仅学习交流使用';

/**
 * M9：创造台按钮的**两态文案单一口径**（导出供 `src/tests/test-ui.js` 钉死）。
 * 构造与状态切换都必须用这两个常量 —— v1.35 踩过同一个坑（`_resetDangerArmed()` 写死旧长文案
 * 覆盖了构造时的短文案，构造代码形同虚设）。mc-lite `UIManager.js:354-364` 同手法。
 */
export const PLAYGROUND_OPEN_LABEL = '打开创造台';
export const PLAYGROUND_CLOSE_LABEL = '关闭创造台';
/**
 * M9 创造台行的标题（v1.43 起该行只管创造台本身 —— 进度管理已拆为下方独立一行）。
 * 导出供 `src/tests/test-ui.js` 钉死，构造与断言共用一份口径。
 */
export const PLAYGROUND_ROW_TITLE = '创造台';
/**
 * v1.43：进度管理行的标题。与创造台**分成两行**（用户要求，2026-09-30）—— 两者功能域不同：
 * 创造台管平台与模型，进度管整个世界的存档。导出供单测钉死（单一口径）。
 */
export const PROGRESS_ROW_TITLE = '进度管理';
/**
 * v1.98：进度按钮文案改为「导入」/「导出」（用户 2026-10-31 要求）。
 *
 * 改名的**原因是布局**：进度管理不再独占一行，而是与「TNT 破坏」共用合并盒 →
 * 每组只剩约 171px 列宽、每按钮约 81px，「导入进度 / 导出进度」四个字在 81px 内会贴到
 * 斜角边框；两字文案与同盒的「关闭 / 开启」、「像素 / 平滑」风格一致。
 * ⚠️ 与创造台行的「导出模型 / 导入模型」**不是同一粒度**（那是平台模型，这是整世界存档）——
 * 两者靠各自的组标题（「进度管理」vs「创造台」）区分，改文案时不要把两者合并成一个常量。
 */
/**
 * v1.92：瞬移行的标题与按钮文案。导出供 `src/tests/test-ui.js` 钉死（单一口径）。
 * 用户 2026-10-29 需求：「在背景音乐下面增加一排按钮……功能就是瞬移」；
 * v1.97 追加「回家」；v2.10 改为五个按钮并**全部缩短到 ≤ 4 字**（用户 2026-10-29：
 * 「按钮调整一下：标记，跳转标记，回家，高台，竞技场。尽量在一行摆下这五个按钮」）；
 * v2.19 追加「湖」（用户 2026-10-30：「增加一个瞬移按钮：湖，点击瞬移到浅水高台地图」）
 * 并因它把「跳转标记」缩成「跳转」—— 六个按钮后**上限降到 3 字**（4 字会折行）。
 * v2.87 追加「围场」（用户 2026-11-09）—— 七个按钮后上限仍是 3 字，但靠**本行专属的
 * `gap:4px`** 才摆得下（见 `_rowTeleport` 注释里的实测宽度账）。
 * v2.89 追加「堡垒」（城西废弃堡垒）—— **八个按钮后上限降到 2 字**：实测每只 43.4px、
 * 文字可用 31.4px < 3 字（36px）⇒ 「竞技场」折成两行（按钮高 33→50px），故缩为「竞技」
 * （用户 2026-11-10 裁定）。⚠️ 即使 `gap` 收到 0px 也只有 34.9px，**3 字无论如何摆不下**。
 *
 * ⚠️ **术语（用户 2026-11-09 裁定）**：「**竞技**」= 城东沙漠的大竞技场
 * （burning arena，85×85×80）；「**围场**」= 原「小竞技场」（城南门外的草地竞技场，
 * `gen/structures/arena.js`，41×79）；「**堡垒**」= 城西干燥沙漠的废弃堡垒
 * （ruined citadel，107×110，v2.89）。用户原话：「原来的小竞技场后面我都叫围场」。
 * 代码层的 `arena` 一族命名（`computeArenaAnchor` / `teleportToArena` / `arena.js`）
 * **不改**——那是结构的技术名，改了会波及烘焙产物、单测与 E2E；只有玩家可见文案用「围场」。
 *
 * ⚠️ **文案长度是布局载荷的**（实测数据，不是估算）：左列 375px + `.mc-btn-group` 的
 * `gap:8px` ⇒ 五个按钮每个 **69px**、六个只剩 **56px**（`clientWidth` 52，扣 `padding:6px 4px`
 * 后内容宽 **44px**）⇒ 12px 字号下 3 字（36px）刚好、**4 字（48px）就折成两行**
 * （实测按钮高 33 → 50px）。与 v1.98 的「导入进度→导入」同一个原因。
 * ⚠️ **八个按钮后上限是 2 字**（v2.89 实测）：每只 43.4px、文字可用 31.4px，3 字（36px）折行。
 * ⚠️ 折行时 `scrollWidth === clientWidth`（浏览器是折行而不是溢出）—— 判断文案排不排得下
 * 必须看**行盒数**，见 `tests/teleport.spec.mjs`。
 */
export const TELEPORT_ROW_TITLE = '瞬移';
/**
 * 「山地」= 山地飞地（Epic-Terrain 山地+河谷，2026-12-01）。
 * ⚠️ **落在瞬移区第二行**（`_rowTeleport2`）：第一行已 9 个按钮，
 * 实测每只约 38px、文字可用约 26px ⇒ 第 10 个无论几字都摆不下（用户 2026-12-01 要求第二行）。
 */
export const TELEPORT_MOUNTAIN_LABEL = '山地';
export const TELEPORT_MARK_LABEL = '标记';
export const TELEPORT_GO_LABEL = '跳转';
export const TELEPORT_HOME_LABEL = '回家';
export const TELEPORT_TARN_LABEL = '高台';
/** 「竞技」= **大竞技场**（城东沙漠 burning arena，v2.87 起指向它，见上方术语注释）。
 *  ⚠️ v2.89 由「竞技场」缩为 2 字：加第 8 个按钮后每只只剩 31.4px 文字宽，3 字（36px）会折行
 *  （用户 2026-11-10 裁定）。 */
export const TELEPORT_ARENA_LABEL = '竞技';
/** 「围场」= **原小竞技场**（城南门外草地竞技场，v2.87 由「竞技场」改名而来） */
export const TELEPORT_ENCLOSURE_LABEL = '围场';
export const TELEPORT_LAKE_LABEL = '湖';
/** 「堡垒」= **废弃堡垒**（城西干燥沙漠 ruined citadel，v2.89 新增） */
export const TELEPORT_CITADEL_LABEL = '堡垒';
/** 「要塞」= **丛林要塞**（城西第一个丛林地带 jungle fortress，v3.13 新增；
 *  v3.14 用户 2026-11-18 把文案由「丛林」改为「要塞」）。
 *  ⚠️ **第 9 个按钮**：八按钮时每只文字可用 31.4px（2 字上限），第九个后降到 ≈26px
 *  ⇒ **仍只能 2 字**，gap 保持 4px。若实测行盒数 >1 或按钮换行，**停下报告**，
 *  不擅自缩文案到 1 字或改布局（计划 DR-10）。 */
export const TELEPORT_JUNGLE_LABEL = '要塞';
/** 「妖巢」= **Wilden Den**（城南第一个森林斑块中心的 Ars Nouveau 塔楼，2026-12-02 新增）。
 *  ☠️ **它在第二排，与「山地」并列**（用户 2026-12-02 裁定）：
 *  第一排固定 9 个，每只文字宽 ≈26px，第 10 个无论几字都折行
 *  ⇒ 新按钮一律进 `_rowTeleport2`，不往第一排塞。
 *  判据在 tests/enclave-teleport.spec.mjs：单行不折行（rects===1）+ 面板无纵向滚动。 */
export const TELEPORT_WILDEN_LABEL = '妖巢';
/** 「祭坛」= **神秘祭坛**（MineColonies mysticalsite2，丛林要塞再向西一块森林的中心，2026-12-02）。
 *  ☠️ **用户 2026-12-02：「就放在妖巢的右侧」** ⇒ 在 `_rowTeleport2` 里紧跟妖巢之后。
 *  文案取 2 字（同第二排既有口径）。 */
export const TELEPORT_MYSTICAL_LABEL = '祭坛';
/** 「迷宫」= **树篱迷宫**（MineColonies hedgemaze，City 北方第一块沙漠的最平 53×53 窗，2026-12-03）。
 *  ☠️ **用户 2026-12-03：「祭坛右侧」** ⇒ 在 `_rowTeleport2` 里紧跟祭坛之后。
 *  文案取 2 字（同第二排既有口径）。 */
export const TELEPORT_HEDGE_MAZE_LABEL = '迷宫';
/** 「恶地」= **沙漠恶地高山**（Badlands Mesas，City 北方第一块沙漠的平顶陡崖台地，2026-12-06）。
 *  ☠️ **用户 2026-12-06：「按钮就叫恶地，放在迷宫按钮右侧」** ⇒ 在 `_rowTeleport2` 里紧跟迷宫之后。
 *  文案取 2 字（同第二排既有口径）。 */
export const TELEPORT_DESERT_MESA_LABEL = '恶地';
/** 「末城」= **末地城**（End City，用户提供 `.schem`，城北第二块沙漠带，2026-12-16）。
 *  ☠️ **用户 2026-12-16：只把角楼的瞬移按钮去掉、换成末城，角楼的生成保留** ⇒ 紧跟「恶地」之后。
 *  文案取 2 字（同第二排既有口径）。 */
export const TELEPORT_END_CITY_LABEL = '末城';
/** 「宫殿」= **宫殿**（用户提供 `.schem`，城北第一块沙漠带，2026-12-16）。紧跟「末城」之后。 */
export const TELEPORT_PALACE_LABEL = '宫殿';
/** 「山庄」= **修仙山庄**（用户提供 `.schem` 1:1 原尺寸，城北恶地所在沙漠带→逐带向北，2026-12-21）。紧跟「宫殿」之后。 */
export const TELEPORT_XIUXIAN_LABEL = '山庄';

/**
 * v3.30：「雨天光影」行的标题与两个档位文案（用户 2026-11-22 需求）。
 * 导出供单测钉死（单一口径：构造与断言共用一份文案）。
 */
export const STORM_ROW_TITLE = '雨天光影';
export const STORM_LABELS = Object.freeze(['关闭', '开启']);

/**
 * v2.27：「分辨率」行的标题与两个档位文案。导出供 `src/tests/test-ui.js` 钉死（单一口径）。
 *
 * 用户 2026-11-03：「增加一个分辨率的选项，一个是当前默认比较清晰的分辨率，一个是画面
 * 分辨率更低的按钮，分为两个按钮表达，清晰，性能」—— 文案就是用户点名的两个字。
 * 落位 = **盒③「分辨率 | 画质」的左列**（v3.55 按用户 2026-11-28 的新归属：分辨率与画质同盒；
 * v2.27~v3.54 它曾与视距同盒）。
 * ⚠️ 档位值（`'sharp'`/`'performance'`）不在这里写 —— 唯一权威是 `render/pixel-ratio.js`
 * 的 `PIXEL_RATIO_MODE_OPTIONS`，本处只负责显示文案（按下标对齐）。
 */
export const RESOLUTION_ROW_TITLE = '分辨率';
export const RESOLUTION_LABELS = ['清晰', '性能'];

/**
 * v3.26：「萤火虫和落叶」行的标题与两个按钮文案。导出供 `src/tests/test-ui.js` 钉死。
 *
 * 用户 2026-11-20：「默认开启，性能档自动减量，把设置面板中的雾色去掉，雾色默认就是开启，
 * 不要关闭了，把雾色配置换成‘萤火虫和落叶’，有开启和关闭两个按钮。」
 *
 * 落位 = **沿用原雾色那一格**（左列、紧跟「环境风格」、与「背景音乐」同合并盒）
 * ⇒ **面板高度逐位不变**（同一个 `_makeCombined`、同样两按钮）。
 * ⚠️ 标题 6 字，与既有最长组标题同量级；行盒数由 `tests/fog-color.spec.mjs` 实测钉住
 *（`scrollWidth<=clientWidth` 对折行无判别力）。
 */
export const AMBIENT_ROW_TITLE = '萤火虫和落叶';
export const AMBIENT_LABELS = ['关闭', '开启'];
/** 导出 / 导入模型按钮文案（创造台模型，与下行的**进度包**是两个不同粒度） */
const EXPORT_LABEL = '导出模型';
const IMPORT_LABEL = '导入模型';
/** 导出 / 导入**进度**（整世界存档）按钮文案。导出供单测钉死（单一口径） */
export const PROGRESS_EXPORT_LABEL = '导出';
export const PROGRESS_IMPORT_LABEL = '导入';

/**
 * M9：创造台操作的错误文案映射（单一口径，不散落字面量）。
 * key = `PlaygroundService` 返回的 reason；未命中的 reason 回落「操作失败：{reason}」。
 */
export const PLAYGROUND_ERRORS = {
  exists: '创造台已存在',
  'no-safe-location': '无法找到合适的空间，请移动位置',
  'not-loaded': '附近区块尚未加载，请稍候重试',
  'not-active': '创造台未激活',
  'player-in-playground': '请离开创造台区域后再关闭',
};

/**
 * 进度导入 / 导出的错误文案映射（单一口径）。
 * key = `Game.importProgress` 返回的 reason（来自 `save/progress-codec.js` 的分类，
 * 不在此处重新分类 —— 两处分类会漂移出「同一个坏文件在不同入口报不同原因」）。
 */
export const PROGRESS_ERRORS = {
  'invalid-json': '文件不是合法的 JSON',
  'invalid-format': '这不是 mc-heavy 的进度文件',
  'unsupported-version': '进度文件版本过新，请更新代码后再导入',
  'invalid-seed': '进度文件缺少有效的世界种子',
};

/**
 * mc-lite global.css 设置弹窗相关规则的移植（选择器加 mc- 前缀避免污染宿主页面）。
 * 两列盒（`.mc-columns`/`.mc-column`）与合并盒（`.mc-combined`）取自 mc-lite
 * `.settings-columns` / `.setting-combined-item`（`src/style/global.css:124-176`）——
 * 合并盒正是 mc-lite 用来把两组两按钮档位挤进同一行的手法。
 */
const PANEL_CSS = `
#settings-btn {
  position: fixed; top: 66px; right: 8px; width: 33px; height: 33px;
  background: rgba(0,0,0,0.6); border: 2px solid #555; color: #fff; font-size: 24px;
  display: flex; justify-content: center; align-items: center;
  cursor: pointer; z-index: 60; border-radius: 4px; user-select: none;
  transition: background 0.2s;
}
#settings-btn:hover { background: rgba(255,255,255,0.2); }

#settings-modal {
  position: fixed; inset: 0; z-index: 70;
  background: rgba(0,0,0,0.7);
  justify-content: center; align-items: center;
  font-family: 'Segoe UI', sans-serif;
}
#settings-modal .mc-content {
  background: #c6c6c6; border: 4px solid #555; padding: 20px;
  width: 770px; height: 560px; max-height: 84vh; border-radius: 4px;   /* 高度固定 = 两 Tab 切换时弹框尺寸不变 */
  box-shadow: 5px 5px 0 #000;
  display: flex; flex-direction: column; text-align: center;
  /* 默认 content-box（本仓没有全局 border-box） ⇒ height 就是内部内容区高，
     实际外框 = 770+40+8 = 818 宽、560+40+8 = 608 高。
     高度是**用户指定的固定值**（2026-11-20：「这个高度改为 height: 560px」）——
     它是「切 Tab 尺寸不变」的直接前提（旧布局是 auto 高度，由内容决定）。
     内部三段 = Tab 栏 40+14 / 页内容区 flex:1 / 底栏 58 ⇒ 页面可视高 560−54−58 = **448px**。
     实测两页都不溢出：「游戏设置」自然内容 **436px**、关于页靠图片缩放自适应 **448px** ⇒
     两 Tab 都是 overflow 为 0（实测 mainScroll/aboutScroll 的 scrollHeight === clientHeight）。
     ⚠️ 再往下压到 490（可视 378）就会先让「游戏设置」出现纵向滚动条 —— 两列面板压不下去。
     max-height: 84vh 是视口比 608px 矮时的兜底（两个页面板自己 overflow:auto）。 */
}
/* Tab 栏（v3.25）：两个页签横排，选中态沿用面板既有的绿色 #559944（与档位按钮同一套语言）。
   ⚠️ 页签高度写死 40px —— 两个 Tab 切换时它不得变化，否则「弹框尺寸不变」的契约靠不住。 */
#settings-modal .mc-tabs { display: flex; gap: 8px; margin-bottom: 14px; }
#settings-modal .mc-tab {
  flex: 1; height: 40px; padding: 0 4px; font-size: 14px;
  background: #8b8b8b; border: 2px solid #fff;
  border-right-color: #373737; border-bottom-color: #373737;
  color: #fff; cursor: pointer; font-family: inherit; font-weight: bold;
  text-shadow: 1px 1px 0 #000;
}
#settings-modal .mc-tab:hover { background: #999; }
#settings-modal .mc-tab.active {
  background: #559944; border: 2px solid #373737;
  border-right-color: #fff; border-bottom-color: #fff;
}
/* 页内内容区：两个 Tab 共用同一块空间（只有 display 不同）⇒ 切换不推动下方确定按钮。
   ⚠️ 高度由 flex:1 决定（内容盒固定 604px、扣掉 Tab 栏与底栏），不是百分比 ——
   百分比在这里要跟 min-height 打架。 */
#settings-modal .mc-tab-panels { display: flex; flex-direction: column; flex: 1; min-height: 0; }
#settings-modal .mc-tab-panel { display: none; }
#settings-modal .mc-tab-panel.active {
  display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: auto;
}
/* 「关于游戏」：左文右图两列（正文 + 玩法 | 配图 + 链接组）。
   两列各自纵向堆叠、互不参与对方的高度计算。左列 50% 是实测选定的平衡点：
   更宽会让右图变扁（图高 = 列宽 ÷ 4/3），更窄会把最长的玩法行（487.5px）
   折成三行。图去掉 flex:1（见下）后不再被高度拉变形。 */
/* ⚠️ 特异性：.mc-tab-panel.active 是 (1,2,0)，单写 .mc-about (1,1,0) 会被它的
   flex-direction: column 压掉 ⇒ 必须带 .mc-tab-panel.active 才是 (1,3,0)。 */
#settings-modal .mc-tab-panel.mc-about.active { flex-direction: row; gap: 16px; align-items: stretch; }
#settings-modal .mc-about-left {
  flex: 0 0 50%; min-width: 0;
  display: flex; flex-direction: column; gap: 12px;
}
#settings-modal .mc-about-right {
  flex: 1; min-width: 0;
  display: flex; flex-direction: column; justify-content: center; gap: 8px;
}
#settings-modal .mc-about-text {
  margin: 0; text-align: left; font-size: 14px; line-height: 1.7; color: #333;
}
/* ⚠️ 不得再给图片 flex:1 —— 在窄列下 flex 会把高度拉到整列而宽度被 max-width 卡住
   ⇒ 图被拉变形（实测 384×448，原图 4:3）。现在只靠 max-width/max-height 约束，
   替换元素按固有比例缩放（CSS 2.1 §10.4）。box-sizing 改 border-box 是因为
   content-box 下 max-width:100% 不含 2px 边框 ⇒ 图比列宽 4px、横向溢出。 */
#settings-modal .mc-about-image {
  display: block; margin: 0 auto; box-sizing: border-box;
  max-width: 100%; max-height: 100%;
  width: auto; height: auto; object-fit: contain;
  border: 2px solid #888; background: #fff;
}
/* 链接组（用户 2026-11-26：架构图 + 仓库地址 + harness 工具，上下三行右对齐；
   2026-12-02 再加第四行「本项目仅学习交流使用」纯文本）。
   ⚠️ 从「absolute 贴图右下」改为右列里的**普通流兄弟**（图在上、链接在下右对齐）：
   旧布局靠图两侧的横向空白放链接，而新布局右列被图占满（~330px），
   absolute 会叠在图片右下角上。改流式后链接组仍贴图片底边、右对齐，且不遮图。 */
#settings-modal .mc-about-figure {
  flex: 1 1 0; min-height: 0;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
}
/* 玩法说明（2026-12-07）：正文之下、左列内的下半区，一行一条。
   **表述风格照原 HUD 面板的操作说明**（用户：「参考 HUD 面板里的描述风格」）：
   一条一个键位、「键：动作 | 键：动作」的紧凑写法，不用陈述句。
   ⚠️ 不照搬 HUD 的 monospace + 绿字黑底 —— 本页是浅灰底面板，配色跟面板走。
   ⚠️ **不加 flex:1**：左列本段与正文是自然高度（右列的图靠 .mc-about-figure 的 flex 吃高度），
   本段加 flex:1 只会多出一段空行。 */
#settings-modal .mc-about-howto {
  flex: none; text-align: left; font-size: 12px; line-height: 1.6; color: #333;
}
#settings-modal .mc-about-howto-title {
  font-size: 13px; font-weight: bold; margin-bottom: 2px; color: #222;
}
#settings-modal .mc-about-howto-line {
  margin: 0; text-indent: -1em; padding-left: 1em;   /* 悬挂缩进：长行折行时与行首相齐 */
}
#settings-modal .mc-about-links {
  flex: none; align-self: flex-end;
  display: flex; flex-direction: column; align-items: flex-end; gap: 2px;
}
#settings-modal .mc-about-link {
  font-size: 12px; font-weight: bold; color: #2f5d8a;
  text-decoration: underline; cursor: pointer; white-space: nowrap;
}
#settings-modal .mc-about-link:hover { color: #1d7fd1; }
/* 用途声明（harness 下方第四行）：纯文本，故**不带下划线/手型光标/hover 变色**，
   字号与链接同为 12px 保持右对齐一列；颜色转灰以区分「可点」与「不可点」。 */
#settings-modal .mc-about-note {
  font-size: 12px; font-weight: bold; color: #666;
  white-space: nowrap; cursor: default;
}
#settings-modal .mc-tabs { display: flex; gap: 8px; margin-bottom: 14px; }
/* 两列布局：每列独立纵向堆叠，列间分隔线画在列内各项之间（非列首项）。
   分隔线只作用于 .mc-item（行型）—— 写成通配 :first-child 会连带抹掉 .mc-combined
   合并盒自己的装饰边框（实测踩坑：#settings-modal .mc-column > :first-child 特异性
   (1,2,0) 压过 #settings-modal .mc-combined 的 (1,1,0)，上边框被置 none → 方框缺一边）。
   ⚠ 本文件在 JS 模板字面量内，注释里**不得用反引号**包裹标识符（会提前终止模板字符串）。 */
#settings-modal .mc-columns { display: flex; gap: 20px; flex: 1; }
#settings-modal .mc-column { flex: 1; display: flex; flex-direction: column; gap: 10px; }
#settings-modal .mc-column > .mc-item { border-top: 1px solid #999; padding-top: 10px; }
#settings-modal .mc-column > .mc-item:first-child { border-top: none; padding-top: 0; }
#settings-modal .mc-item {
  margin: 0; display: flex; flex-direction: column; gap: 8px;
  font-weight: bold; color: #333;
}
#settings-modal .mc-title { text-align: left; font-size: 14px; line-height: 1.2; font-weight: bold; }
#settings-modal .mc-btn-group { display: flex; gap: 8px; width: 100%; }
/* 瞬移行专属：八个按钮一行摆不下 8px 间距（实测每只 43.4px、文字可用 31.4px），
   收到 4px 后 2 字文案（24px）单行放得下；3 字（36px）无论如何折行（v2.89 实测）。
   只作用于本行，其余按钮组仍是 8px。 */
#settings-modal .mc-teleport .mc-btn-group { gap: 4px; }
#settings-modal button {
  flex: 1; padding: 6px 4px; font-size: 12px;
  background: #8b8b8b; border: 2px solid #fff;
  border-right-color: #373737; border-bottom-color: #373737;
  color: #fff; cursor: pointer; font-family: inherit; font-weight: bold;
  text-shadow: 1px 1px 0 #000;
}
#settings-modal button:hover { background: #999; }
#settings-modal button:active {
  border: 2px solid #373737; border-right-color: #fff; border-bottom-color: #fff;
}
#settings-modal button.active {
  background: #559944; /* 绿色表示选中（mc-lite 同款） */
  border: 2px solid #373737; border-right-color: #fff; border-bottom-color: #fff;
}
/* 合并盒：两组档位横向共用一行（mc-lite .setting-combined-item 同款）
   v3.57：三列版（mc-combined-triple 类）只换 grid 轨道数与竖线落位，其余逐字不动 ——
   **不新开一套盒子样式**，否则两组盒与三组盒的方框/配色会漂开。 */
#settings-modal .mc-combined {
  border: 1px solid #888; padding: 8px; background: rgba(255,255,255,0.15);
}
#settings-modal .mc-combined-box { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
#settings-modal .mc-combined-triple .mc-combined-box {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
#settings-modal .mc-combined-col {
  display: flex; flex-direction: column; gap: 6px; padding: 0 8px;
}
#settings-modal .mc-combined-col:first-child { border-right: 1px solid #888; padding-left: 0; }
#settings-modal .mc-combined-col:last-child { padding-right: 0; }
/* 三列盒的**中间列**也要一道右竖线（两列盒里中间列就是 first-child，这个选择器不会命中它）
   ⇒ 每条列间边界一道线，与两列盒的观感一致。 */
#settings-modal .mc-combined-triple .mc-combined-col:not(:last-child) {
  border-right: 1px solid #888;
}
/* 三列盒每列只有 119px（面板 770 内容盒 / 右列 375 再三等分）⇒ 默认 8px 间距下
   原「像素风」3 字（36px）会被压到 2 行（实测按钮高 33→50px、盒高 75.8→109.6px，
   直接把面板撑出纵向滚动条）。收到 4px 后每只按钮 53px（文字可用 45px）⇒ 全部单行，
   盒高回到 75.8px。手法照「瞬移」行先例，不缩文案。 */
#settings-modal .mc-combined-triple .mc-btn-group { gap: 4px; }
/* 合并盒出现在**列中间**时（v1.98：左列的萤火虫+背景音乐、右列的分辨率+画质），要跟它上方的
   普通行一样有一条分隔线，否则那一块与上一行之间只剩 10px 空白、视觉节奏断掉。
   ⚠️ **只覆写 border-top-color 与 padding-top，不用 border 简写** —— 简写会连带改掉
   .mc-combined 自身方框的左右下三边（v1.35 踩过同型的特异性陷阱：一条 border-top:none
   把合并盒上边框抹掉，方框缺一边）。首位的合并盒（v3.55 起 = 左列 TNT|枪械 /
   右列 视距|进度）不加线，与既有观感一致。
   ⚠️ 本文件在 JS 模板字面量内，注释里**不得用反引号**包裹标识符（会提前终止模板字符串）。 */
#settings-modal .mc-column > .mc-combined:not(:first-child) {
  border-top-color: #999; padding-top: 10px;
}
/* 创造台：单行按钮盒（v1.43，用户要求 2026-09-30）。
   未激活 = 「打开创造台」独占整行（flex:1 满行）；激活后同行的「导出模型 / 导入模型」
   转为可见，三个按钮由 flex:1 平分该行（不再为模型另辟一行、也不再把主按钮变窄）。
   进度导入导出**不在此行** —— 它是下方独立的「进度管理」行（功能域不同）。 */
#settings-modal .mc-playground { display: flex; flex-direction: column; gap: 8px; }
/* 世界操作：两个破坏性/不可逆按钮共用一行 + 一行小字说明（省版面） */
#settings-modal .mc-world { display: flex; flex-direction: column; gap: 8px; }
#settings-modal .mc-hint { font-size: 11px; color: #555; font-weight: bold; text-align: left; }
/* 破坏性操作（删除缓存）：暗红底区分于普通灰按钮；armed 态高亮提示「再点一次即执行」 */
#settings-modal button.danger { background: #8b4b4b; }
#settings-modal button.danger:hover { background: #9b5b5b; }
#settings-modal button.danger.armed {
  background: #b33; border: 2px solid #373737; border-right-color: #fff; border-bottom-color: #fff;
}
#settings-modal .mc-footer {
  margin-top: auto; display: flex; justify-content: center; padding-top: 20px;
}
/* 光影微调页（v3.51）：两列滑块 + 底部固定按钮区。
   ⚠️ **页内可视高只有 448px**（.mc-content 写死 560 − Tab 栏 54 − 底栏 58），
   15 行单列放不下 ⇒ 两列 8/7。行高必须紧凑：标题+滑块+读数同一行（grid 三段）。
   ⚠️ 底部按钮区在滚动区**之外** ⇒ 滚到任何位置都能复制/复位。 */
#settings-modal .mc-tuning { gap: 8px; }
#settings-modal .mc-tuning-scroll { flex: 1; min-height: 0; overflow: auto; }
#settings-modal .mc-tuning-col { gap: 4px; }
/* 一行 = 标题 / 滑块 / 读数。标题列定宽 108px（最长文案「弱光（影区地板）」9 字），
   读数列 44px 容得下 -0.000 六位字符（等宽字体 11px）。
   ⚠️ 本文件在 JS 模板字面量内，注释里**不得用反引号**包裹标识符（会提前终止模板字符串）。 */
#settings-modal .mc-tuning-row {
  display: grid; grid-template-columns: 108px minmax(0, 1fr) 44px;
  align-items: center; gap: 6px;
}
#settings-modal .mc-tuning-label {
  font-size: 11px; font-weight: bold; color: #333; text-align: left;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
#settings-modal .mc-tuning-val {
  font: bold 11px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
  color: #2f5d8a; text-align: right;
}
#settings-modal .mc-tuning-off { opacity: 0.45; }
#settings-modal .mc-tuning-row input[type=range] {
  -webkit-appearance: none; appearance: none;
  width: 100%; height: 14px; margin: 0; background: transparent; cursor: pointer;
}
#settings-modal .mc-tuning-row input[type=range]::-webkit-slider-runnable-track {
  height: 6px; background: #8b8b8b;
  border: 1px solid #fff; border-right-color: #373737; border-bottom-color: #373737;
}
#settings-modal .mc-tuning-row input[type=range]::-webkit-slider-thumb {
  -webkit-appearance: none; appearance: none;
  width: 10px; height: 14px; margin-top: -5px; background: #559944;
  border: 1px solid #373737; border-right-color: #fff; border-bottom-color: #fff;
}
#settings-modal .mc-tuning-row input[type=range]:disabled { cursor: default; }
#settings-modal .mc-tuning-footer { display: flex; flex-direction: column; gap: 6px; }
#settings-modal .mc-tuning-footer .mc-hint { line-height: 1.4; }
/* 确定按钮（v3.25）：宽度是改前（78px）的**两倍** —— 用 min-width 而不是 width，
   两个字的文案宽度（实测 26px + padding 48 + border 4 = 78px）不再决定按钮尺寸，
   字号/文案将来变动也不会把它缩回去。 */
#settings-modal .mc-footer button {
  flex: none; min-width: 156px; padding: 8px 24px; font-size: 13px;
}
`;

/** 注入面板样式表（幂等） */
function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = PANEL_CSS;
  document.head.appendChild(style);
}

export class SettingsPanel {
  /**
   * @param {HTMLElement} root hud 根节点
   * @param {import('../core/game.js').Game} game
   * @param {typeof import('./settings.js').DEFAULT_SETTINGS} settings 生效中的设置（resolveSettings 结果）
   */
  constructor(root, game, settings) {
    this.game = game;
    this.settings = settings;
    this.root = root;
    ensureStyle();

    // M9：创造台面板状态 + toast 实例。⚠️ 字段名是 **this.game**（既有构造存的），不是
    // this._game —— 所有调用一律用 this.game。
    // 初值取服务真实状态（reload 后创造台可能已从锚点恢复 → 按钮须显示「关闭创造台」）。
    this._playgroundActive = game.playground?.isActive() ?? false;
    /** 防重复点击锁（mc-lite isPlaygroundOperationInProgress 同手法）：2916 格写入是秒级操作，
     *  重复点击会产出两个平台或半删状态 */
    this._playgroundBusy = false;
    /** 进度导入/导出的防重复锁。**故意与 _playgroundBusy 分开**：导入进度要读文件 + 写整库，
     *  共用一把锁会让模型导入/导出被进度操作吞掉（反之亦然） */
    this._progressBusy = false;
    /** toast 实例（⚠️ 必须真的赋值，否则 this._toast?.show(...) 静默不显示 → 规格 §3 验收项落空） */
    this._toast = new Toast({});

    // ⚙ 按钮（mc-lite #settings-btn：常驻右上、hover 提亮；坐标 HUD 下方避让）
    this.btn = document.createElement('div');
    this.btn.id = 'settings-btn';
    this.btn.textContent = '⚙';
    this.btn.addEventListener('click', () => this.toggle());
    root.appendChild(this.btn);

    // 模态框（display none/flex 切换，isOpen 依赖该口径）
    this.el = document.createElement('div');
    this.el.id = 'settings-modal';
    this.el.style.display = 'none';
    const box = document.createElement('div');
    box.className = 'mc-content';

    // v3.25：Tab 栏（用户 2026-11-20：「增加一个 Tab……切换 Tab 的时候整个设置弹框的尺寸不变。
    // 确定按钮在 Tab 内容之外」）。两页签**等宽**（flex:1）且高度写死 40px ⇒ 切换时布局不动。
    // 默认停在「游戏设置」（第 1 个 Tab 就是现在的配置信息）。
    this._tab = 'settings';
    const tabs = document.createElement('div');
    tabs.className = 'mc-tabs';
    box.appendChild(tabs);
    /** 页签按钮按 key 索引（切换与断言都靠它，不靠 DOM 顺序下标） */
    this._tabButtons = {};
    const mkTab = (key, label) => {
      const b = document.createElement('button');
      b.className = 'mc-tab';
      b.id = `settings-tab-${key}`;
      b.textContent = label;
      b.addEventListener('click', () => this.setTab(key));
      tabs.appendChild(b);
      this._tabButtons[key] = b;
      return b;
    };
    mkTab('settings', TAB_SETTINGS_LABEL);
    // v3.51：「光影微调」插在**中间**（用户 2026-11-27 裁定）。
    mkTab('tuning', TAB_TUNING_LABEL);
    mkTab('about', TAB_ABOUT_LABEL);

    // 页内容区：两面板**同时存在于 DOM**，只切 display（`mc-tab-panel.active`）。
    // ⚠️ 两面板都常驻（不是每次切换重建）—— 重建会让创造台按钮的引用与 armed 态复位逻辑失效，
    // 也会让关于页的图片在每次切换时重新请求。
    const panels = document.createElement('div');
    panels.className = 'mc-tab-panels';
    box.appendChild(panels);

    const settingsPanel = document.createElement('div');
    settingsPanel.className = 'mc-tab-panel';
    settingsPanel.id = 'settings-panel-main';
    panels.appendChild(settingsPanel);
    this.el.appendChild(box);
    root.appendChild(this.el);
    // 点击遮罩关闭（mc-lite settingsModal.onclick 语义）
    this.el.addEventListener('click', (e) => { if (e.target === this.el) this.close(); });

    // 两列盒（mc-lite `.settings-columns`）。分配按「档位数 + 文案长度」排。
    // 后续新配置优先往右列填（右列纵向余量更大），避免继续增高左列。
    //
    // v3.55（用户 2026-11-28 三轮沟通后的**定稿**）：「一个大方块里两列、中间一道竖线」是
    // 既有合并盒形态（`.mc-combined` + 两列 grid + `.mc-combined-col` 的右边框）。
    // 三个大方块（每块两组 = 两列）而非任何三列盒：
    //   ① TNT 破坏 | 枪械破坏 | Pad 操作（2026-12-04 三列，六个按钮）
    //   ② 视距    | 进度管理（五个按钮：8/12/16 + 导入/导出）
    //   ③ 分辨率 | 画质（四个按钮：清晰/性能 + 像素/平滑）
    // ⚠️ 行的宽度有限：三个盒子各占**一行**，每行只能容一个（两个方块并排就是四列了）。
    // ⇒ 左列首位 = 盒①、右列依次 = 盒②、盒③ —— 上方两排仍是左/右各一个方块。
    const columns = document.createElement('div');
    columns.className = 'mc-columns';
    const left = document.createElement('div');
    const right = document.createElement('div');
    left.className = right.className = 'mc-column';
    columns.appendChild(left);
    columns.appendChild(right);
    settingsPanel.appendChild(columns);

    // 盒① TNT 破坏 | 枪械破坏（左列首位）。
    left.appendChild(this._combinedTntGun());
    left.appendChild(this._rowVisualStyle());
    // v1.98：氛围组 + 背景音乐合并为一行（用户 2026-10-31：「做成跟画质+枪械破坏这部分一样
    // 的按钮排布，放到一行里，分左右两部分，一块两个按钮」）—— 两组都是两按钮开关、同属
    // 「氛围」，合并后左列少一行。v3.26：左半由「雾色」换成「萤火虫和落叶」（高度不变）。
    left.appendChild(this._combinedAmbientMusic());
    left.appendChild(this._rowTeleport());           // v1.92：瞬移（用户要求在背景音乐下面）
    left.appendChild(this._rowTeleport2());          // 2026-12-01：瞬移第二行「山地」（用户要求）
    // v3.57（用户 2026-11-29）：「雨天光影」从本列搬到右列盒③ 作第三列
    // （与分辨率、画质并列）⇒ 左列少一行，左右列高差被拉平（搬运前左列 470 / 右列 448）。
    // 落位断言随之改写 —— 旧口径是「左列、瞬移行下方」。
    // 盒② 视距 | 进度管理 → 盒③ 分辨率 | 画质 | 雨天光影（右列，各占一行）。
    right.appendChild(this._combinedViewDistanceProgress());
    right.appendChild(this._combinedResolutionBlur());
    right.appendChild(this._rowBudget());
    right.appendChild(this._rowPlayground());        // M9：创造台（右列，纵向余量更大）
    right.appendChild(this._rowWorld());             // 新世界 + 删除缓存共用一行

    // 第二个 Tab（v3.51：「光影微调」）—— 18 个滑块，两列 9/9（v3.94 新增天空饱和度/天空亮度）。
    // ⚠️ 页内可视高只有 448px（.mc-content 写死 560 − Tab 栏 54 − 底栏 58），
    // 单列 16 行放不下 ⇒ 必须两列（沿用面板既有 .mc-columns 手法）。
    panels.appendChild(this._panelLightTuning());

    // 第三个 Tab（「关于游戏」）：纯文案 + 一张手写提示词图。图片 `src` 延迟到
    // 首次切到该 Tab 才设（14MB PNG，不占启动与常规设置路径的带宽）。
    panels.appendChild(this._panelAbout());

    // 确定按钮：在**Tab 内容之外**（用户 2026-11-20 明确要求），两个 Tab 共用同一个。
    const footer = document.createElement('div');
    footer.className = 'mc-footer';
    const closeBtn = document.createElement('button');
    closeBtn.id = 'settings-close';
    closeBtn.textContent = '确定';
    closeBtn.addEventListener('click', () => this.close());
    footer.appendChild(closeBtn);
    box.appendChild(footer);

    this.setTab('settings');   // 初始页签（也把 active 类第一次写上）
  }

  /**
   * v3.25：「关于游戏」Tab 的面板。
   *
   * 内容 = 用户 2026-11-20 给的私人文字（`ABOUT_PARAGRAPH`，**逐字照抄**）+ 配图
   * `assets/about/prompt.png`（三年级小朋友手写的招式提示词）。
   *
   * ⚠️ **图片 `src` 必须延迟到首次切页**：原图 4032×3024 / 14MB，提前设 `src` 会让每次打开
   * 游戏都在后台拉这 14MB。`_aboutImageSrcSet` 保证只设一次，`src` 一旦开始加载浏览器就缓存。
   * ⚠️ **URL 必须经 `resourceUrl()`**（禁站点根绝对路径）：仓库挂子路径部署时会全 404。
   */
  _panelAbout() {
    const panel = document.createElement('div');
    panel.className = 'mc-tab-panel mc-about';
    panel.id = 'settings-panel-about';

    // 左列 = 正文 + 玩法（v3.101 左文右图）：两段同属「文字区」，共用左列
    // 纵向堆叠；右列只有图与链接组。左列占 50%（实测：再宽就让右图变扁）。
    const left = document.createElement('div');
    left.className = 'mc-about-left';
    panel.appendChild(left);

    const p = document.createElement('p');
    p.className = 'mc-about-text';
    p.textContent = ABOUT_PARAGRAPH;
    left.appendChild(p);

    // 配图直接放（**不加任何旁白**，用户 2026-11-20 明确裁定）—— 语义全靠 alt。
    const img = document.createElement('img');
    img.className = 'mc-about-image';
    img.id = 'about-image';
    img.alt = ABOUT_IMAGE_ALT;
    img.decoding = 'async';
    this._aboutImage = img;
    this._aboutImageSrcSet = false;

    // 图片与链接组同住 .mc-about-figure：链接组是图下方的流式兄弟
    // （v3.101：旧 absolute 贴底右在窄列下会叠到图上）。
    const figure = document.createElement('div');
    figure.className = 'mc-about-figure';
    figure.appendChild(img);

    // 右下角三条链接：架构图（同目录相对路径）+ 仓库地址（GitHub）+ harness 工具（pi.dev），
    // 下方再接一行用途声明纯文本（2026-12-02）。
    // 三条链接都新标签打开（不离开游戏）；rel=noopener 断掉新页对 window.opener 的引用。
    const links = document.createElement('div');
    links.className = 'mc-about-links';
    const mkLink = (id, href, label, title) => {
      const a = document.createElement('a');
      a.className = 'mc-about-link';
      a.id = id;
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener';
      a.title = title;
      a.textContent = label;
      links.appendChild(a);
      return a;
    };
    mkLink('about-arch-link', ABOUT_ARCH_HREF, ABOUT_ARCH_LABEL, ABOUT_ARCH_TITLE);
    mkLink('about-repo-link', ABOUT_REPO_HREF, ABOUT_REPO_LABEL, ABOUT_REPO_TITLE);
    mkLink('about-harness-link', ABOUT_HARNESS_HREF, ABOUT_HARNESS_LABEL, ABOUT_HARNESS_TITLE);
    // 第四行：用途声明（用户 2026-12-02）。**纯文本，不走 mkLink** ——
    // mkLink 会设 href/target/rel 与下划线样式，那会把一句声明变成可点链接。
    const note = document.createElement('div');
    note.className = 'mc-about-note';
    note.id = 'about-usage-note';
    note.textContent = ABOUT_USAGE_NOTE;
    links.appendChild(note);
    figure.appendChild(links);
    // 右列 = 图 + 链接组（链接组顺流排在图下方右对齐，不遮图）
    const right = document.createElement('div');
    right.className = 'mc-about-right';
    right.appendChild(figure);
    panel.appendChild(right);

    // 玩法说明（用户 2026-12-07）—— 现在落进左列、正文下方（v3.101 重排）。
    // 它**不进** `.mc-about-figure`（那里是图片 + 右下角链接组的定位容器）。
    const howto = document.createElement('div');
    howto.className = 'mc-about-howto';
    howto.id = 'about-howto';
    const howtoTitle = document.createElement('div');
    howtoTitle.className = 'mc-about-howto-title';
    howtoTitle.textContent = ABOUT_HOWTO_TITLE;
    howto.appendChild(howtoTitle);
    for (const line of ABOUT_HOWTO_LINES) {
      const li = document.createElement('p');
      li.className = 'mc-about-howto-line';
      li.textContent = line;
      howto.appendChild(li);
    }
    left.appendChild(howto);

    return panel;
  }

  /**
   * v3.25：切换 Tab。
   *
   * 两个面板等大小（同一块 `.mc-tab-panels` 区域）⇒ **弹框尺寸不变**（用户明确要求）。
   * 故这里只切 `active` 类与 `this._tab`，不改任何尺寸/可见性之外的容器属性。
   *
   * v3.51：三个页签（新增 tuning）—— 改成**遍历 `_tabButtons` 的键**而不是写三段 if：
   * 写死三个 querySelector 再加第四个 Tab 时会静默漏切（旧面板留着 active ⇒ 两个页同时显示）。
   * ⚠️ 面板 id 与页签 key **不同名**：settings 对应 `#settings-panel-main`（既有命名），
   * 其余两个同名 ⇒ 这里只做这一项映射，不另立第二份清单。
   *
   * @param {'settings' | 'tuning' | 'about'} key
   */
  setTab(key) {
    if (!this._tabButtons[key]) return;   // 未知 key 不得静默清空全部面板
    this._tab = key;
    for (const [k, b] of Object.entries(this._tabButtons)) {
      b.classList.toggle('active', k === key);
    }
    for (const k of Object.keys(this._tabButtons)) {
      const el = this.el.querySelector(`#settings-panel-${k === 'settings' ? 'main' : k}`);
      if (el) el.classList.toggle('active', k === key);
    }

    // 首次进入关于页才真正开始拉图（见 `_panelAbout` 的注释）
    if (key === 'about' && !this._aboutImageSrcSet) {
      this._aboutImageSrcSet = true;
      this._aboutImage.src = resourceUrl(ABOUT_IMAGE_PATH);
    }
    // v3.51：每次进调参页都重读生效值 —— 风格可能在其它页被改过，
    // 不同步的形态是「滑块显示 0.14 而实际生效 0.38」。
    if (key === 'tuning') this._syncTuning();
  }

  /**
   * v3.51：「光影微调」页。两列滑块（左 8 / 右 7）+ 底部两个动作按钮。
   *
   * **参数表是唯一权威**：DOM / 初值 / 复位 / 复制文本全从 `LIGHT_TUNING_PARAMS` 派生
   * （照 `ui/water-reflect-dock.js` 的 `REFLECT_SLIDERS` 既有手法）。
   *
   * ⚠️ **业务逻辑全在 Game / DayNight**：本方法只做 DOM 与文案（依赖方向 §3）。
   * ⚠️ **底部按钮固定在页底**（不在滚动区里）：玩家滚到任何位置都能复制/复位。
   */
  _panelLightTuning() {
    const panel = document.createElement('div');
    panel.className = 'mc-tab-panel mc-tuning';
    panel.id = 'settings-panel-tuning';

    // 滚动区：两列滑块。底部按钮在外面 ⇒ 滚动时它们不动。
    const scroll = document.createElement('div');
    scroll.className = 'mc-tuning-scroll';
    const columns = document.createElement('div');
    columns.className = 'mc-columns';
    /** 滑块与读数句柄（按 key 索引，同步与断言都靠它，不靠 DOM 顺序下标） */
    this._tuningInputs = new Map();
    this._tuningVals = new Map();
    for (const col of ['left', 'right']) {
      const c = document.createElement('div');
      c.className = 'mc-column mc-tuning-col';
      c.id = `lt-col-${col}`;
      for (const def of LIGHT_TUNING_PARAMS.filter((d) => d.col === col)) {
        c.appendChild(this._makeTuningRow(def));
      }
      columns.appendChild(c);
    }
    scroll.appendChild(columns);
    panel.appendChild(scroll);

    const footer = document.createElement('div');
    footer.className = 'mc-tuning-footer';
    const btns = document.createElement('div');
    btns.className = 'mc-btn-group';
    const copyBtn = document.createElement('button');
    copyBtn.id = 'lt-copy';
    copyBtn.textContent = TUNING_COPY_LABEL;
    copyBtn.addEventListener('click', async () => {
      const ok = await this.game.copyLightTuningText();
      this._toast?.show(ok ? TUNING_COPY_OK : TUNING_COPY_FAIL);
    });
    const resetBtn = document.createElement('button');
    resetBtn.id = 'lt-reset';
    resetBtn.textContent = TUNING_RESET_LABEL;
    resetBtn.addEventListener('click', () => {
      this.game.resetLightTuning();
      this._syncTuning();
    });
    btns.append(copyBtn, resetBtn);
    footer.appendChild(btns);
    const hint = document.createElement('div');
    hint.className = 'mc-hint';
    hint.textContent = TUNING_HINT;
    footer.appendChild(hint);
    panel.appendChild(footer);
    return panel;
  }

  /**
   * v3.51：一行滑块（左标题 / 中滑块 / 右数值）。
   *
   * ⚠️ **滑块回写真实生效值**：Game 侧可能钳制过（越界）或拒绝过（非法值）。
   * 不回写的形态是「滑块显示 5 而实际生效 0.9」，玩家会以为功能坏了
   * （与 `water-reflect-dock.js` 的 `_apply` 同一口径）。
   * ⚠️ **id 里的下标要转义**：`sunColor[0]` 的方括号在 CSS 选择器里是属性语法，
   * 直接拼进 id 会让 `#lt-sunColor[0]` 选不中（静默失效）⇒ 换成 `-`。
   */
  _makeTuningRow(def) {
    const domKey = def.key.replace(/[[\]]/g, '-');
    const row = document.createElement('div');
    row.className = 'mc-tuning-row';
    row.title = def.hint;
    const label = document.createElement('span');
    label.className = 'mc-tuning-label';
    label.textContent = def.label;
    const input = document.createElement('input');
    input.type = 'range';
    input.id = `lt-${domKey}`;
    input.min = String(def.min);
    input.max = String(def.max);
    input.step = String(def.step);
    input.title = def.hint;
    const val = document.createElement('span');
    val.className = 'mc-tuning-val';
    val.id = `lt-val-${domKey}`;
    // 整数项（如 shadowMapSize）不打小数位 —— `1024.000` 读起来像测量值。
    const fmt = (n) => n.toFixed(def.decimals ?? 3);
    input.addEventListener('input', () => {
      const actual = this.game.setLightTuning(def.key, Number(input.value));
      if (actual === null) {
        // 非法值：把滑块与读数回写当前生效值（不静默接受）
        this._syncTuning();
        return;
      }
      val.textContent = fmt(actual);
      if (Number(input.value) !== actual) input.value = String(actual);
    });
    row.append(label, input, val);
    this._tuningInputs.set(def.key, input);
    this._tuningVals.set(def.key, val);
    return row;
  }

  /**
   * v3.51：把全部滑块与读数同步到**当前生效值**，并按风格置灰 punch 两项。
   *
   * 调用点：进本页时、切风格后、复位后、非法输入后。
   * ⚠️ **置灰判据读真实 toneMapping id**，不靠风格名字符串：将来另加一个用 AgX 的档
   * 时，写死 `=== 'normal'` 会把那一档的 punch 滑块误置灰。
   */
  _syncTuning() {
    if (!this._tuningInputs) return;
    const values = this.game.lightTuningValues;
    const agx = (this.game.renderer?.toneMapping ?? null) === ASHLAR_TONE_MAPPING;
    for (const def of LIGHT_TUNING_PARAMS) {
      const input = this._tuningInputs.get(def.key);
      const val = this._tuningVals.get(def.key);
      const v = values[def.key];
      if (input) {
        input.value = String(v);
        const off = def.agxOnly === true && !agx;
        input.disabled = off;
        input.parentElement.classList.toggle('mc-tuning-off', off);
      }
      if (val) val.textContent = Number(v).toFixed(def.decimals ?? 3);
    }
  }

  // ---- 行构造（mc-lite .setting-item + .btn-group：标题左对齐、按钮等宽一行、选中态绿色） ----

  /**
   * 构造「标题 + 按钮组」一组档位控件。
   * `wrap` 决定宿主容器类名：`mc-item` = 独占一行；`mc-combined-col` = 塞进合并盒与另一组共用一行。
   * @param {string} title 组标题
   * @param {Array<*>} values 档位值
   * @param {Array<string>} labels 档位文案
   * @param {*} current 当前值（渲染选中态）
   * @param {(v: *) => void} onPick 选档回调
   * @param {string} [wrap='mc-item'] 宿主容器类名
   */
  _makeGroup(title, values, labels, current, onPick, wrap = 'mc-item') {
    const row = document.createElement('div');
    row.className = wrap;
    const t = document.createElement('span');
    t.className = 'mc-title';
    t.textContent = title;
    row.appendChild(t);

    const group = document.createElement('div');
    group.className = 'mc-btn-group';
    const btns = [];
    values.forEach((v, i) => {
      const b = document.createElement('button');
      b.textContent = labels[i];
      if (v === current) b.classList.add('active');
      b.addEventListener('click', () => {
        onPick(v);
        for (const bb of btns) bb.classList.remove('active');
        b.classList.add('active');
      });
      group.appendChild(b);
      btns.push(b);
    });
    row.appendChild(group);
    return row;
  }

  /** 独占一行的档位组（便捷入口） */
  _makeRow(title, values, labels, current, onPick) {
    return this._makeGroup(title, values, labels, current, onPick, 'mc-item');
  }

  /** 合并盒：把各组档位塞进同一行（mc-lite `.setting-combined-item` 同款）
   *
   * @param {Element[]} groups 已构好的列（每组自带 `.mc-combined-col` 类）
   * @param {string} [extra=''] 追加到盒上的类（三列盒用 `mc-combined-triple`）
   */
  _makeCombined(groups, extra = '') {
    const box = document.createElement('div');
    box.className = extra ? `mc-combined ${extra}` : 'mc-combined';
    const grid = document.createElement('div');
    grid.className = 'mc-combined-box';
    box.appendChild(grid);
    for (const g of groups) grid.appendChild(g);
    return box;
  }

  _rowViewDistance(wrap = 'mc-item') {
    // 视距改动 → 持久化 + 带参重载（BatchedMesh maxInstances 构造期固定，不支持运行时扩容）。
    // 面板只留 3 档（省版面），其余档仍可达：`?vd=` URL 与旧存档 → clampVD(2~16)。
    // 当前值不在档位内（如 URL 带 vd=4）时无按钮高亮 —— 档位是「快捷选择」而非全集，
    // 刻意不做「就近高亮」（那会让按钮宣称了一个非生效值）。
    // v2.27：与「分辨率」共用合并盒（`mc-combined-col`）— 两栏各自最多 3 个按钮，
    // 列宽 375px 下每个约 55px，三字文案「视距」同字宽的数字都没问题。
    return this._makeGroup('视距', VIEW_DISTANCE_OPTIONS,
      VIEW_DISTANCE_OPTIONS.map(String), this.settings.viewDistance,
      (v) => {
        this.settings.viewDistance = v;
        this._save();
        this.game.applyViewDistance(v); // 重载生效
      }, wrap);
  }

  /**
   * v2.27：「分辨率」两档（清晰 / 性能）。
   *
   * **清晰 = `devicePixelRatio` 原值**（= 本次改动前的观感，零回归）；
   * **性能 = dpr × 0.5**（像素量 1/4）。换算口径在 `render/pixel-ratio.js`（红线 1）。
   *
   * ⚠️ **不重载页面**：像素比只是 drawing buffer 的物理尺寸，`renderer.setPixelRatio()`
   * 会自己重建后备缓冲（`applyViewDistance`/`setBlurQuality` 必须重载是另一回事 ——
   * 它们要重建 BatchedMesh 容量与 mip 链）。故这里直接调 `game.setPixelRatioMode()`
   * 并**把档位写回 `this.settings`**（两者缺一都是静默失效：只写设置不调 game → 画面不变；
   * 只调 game 不写设置 → 面板下次打开/重载后又是一个值）。
   */
  _groupResolution() {
    return this._makeGroup(RESOLUTION_ROW_TITLE, PIXEL_RATIO_MODE_OPTIONS, RESOLUTION_LABELS,
      this.settings.pixelRatio,
      (v) => {
        this.settings.pixelRatio = this.game.setPixelRatioMode(v);
        this._save();
      }, 'mc-combined-col');
  }

  /**
   * v3.55：「分辨率 | 画质」两列合盒（用户 2026-11-28 定稿：「分辨率和画质也是在一个大方块
   * 里，中间有一个竖线隔开，这个大方块里也是一共四个按钮」）。
   *
   * v3.57（用户 2026-11-29）：「设置面板中，雨天光影的两个按钮放入『分辨率|画质』这一部分，
   * 和分辨率、画质并列」⇒ 本盒变成**三列**（分辨率 | 画质 | 雨天光影），六按钮。
   * ⚠️ 三列后每列只有 119px（面板 770 内容盒 / 右列 375 的一半再三等分），实测
   * 「画质（远处纹理）」会折成两行并把面板撑出纵向滚动条（470 > 448）⇒ 标题按用户同日
   * 裁定去掉括号，只留「画质」；本盒的按钮 `gap` 也收到 4px（照 `.mc-teleport` 先例，
   * 否则旧文案「像素风」折行）。两条合起来实测三列全单行、盒高 75.8px（与改前逐位相同）、
   * 面板无滚动条 —— 见 `settings-resolution.spec` 的布局契约。
   * ⚠️ 取代 v2.27 的「视距+分辨率」盒与 v1.98 的「画质+枪械破坏」盒——两者按用户新归属
   * 拆开：视距去盒②（与进度管理同行），枪械破坏去盒①（与 TNT 破坏同行）。
   */
  _combinedResolutionBlur() {
    return this._makeCombined([
      this._groupResolution(),
      this._groupBlur(),
      this._rowStormLighting('mc-combined-col'),
    ], 'mc-combined-triple');
  }

  _groupBlur() {
    return this._makeGroup('画质', [false, true], ['像素', '平滑'],
      this.settings.blur,
      (v) => {
        this.settings.blur = v;
        this._save();
        this.game.setBlurQuality(v); // 重载生效（纹理 mip level 创建期固定）
      }, 'mc-combined-col');
  }

  // 枪械破坏开关：对齐 mc-lite `UIManager.js:160` 的「枪械破坏」开/关两按钮
  // （`game.canGunsDestroyBlocks` + HUD 提示）。mc-heavy 走既有 API
  // `game.setGunBlockDamage(enabled)`（M4 规格 §4.4：面板直接绑定该 API），默认 false。
  // MAG7 不受此开关限制（weapon-controller 语义），无需在此区分。
  _groupGunDamage() {
    return this._makeGroup('枪械破坏', [false, true], ['关闭', '开启'],
      this.settings.gunBlockDamage,
      (v) => {
        this.settings.gunBlockDamage = v;
        this._save();
        this.game.setGunBlockDamage(v); // 委派 player→weaponController.setBlockDamage
      }, 'mc-combined-col');
  }

  // 画质自 v3.55 起与「分辨率」同盒（盒③，用户 2026-11-28：「分辨率和画质也是在一个大方块
  // 里，中间有一个竖线隔开」）；枪械破坏与「TNT 破坏」同盒（盒①）。
  // ⇒ v1.98~v3.54 的「画质 + 枪械破坏」两列盒**已不存在**。

  /**
   * 环境风格：自动 / 早晨 / 正午 / 傍晚 / 黑夜 / 普通
   * （v1.71 新增傍晚，用户指定放在正午右边；v3.44 新增普通，用户指定放**末位**）。
   *
   * ⚠️ 文案顺序必须与 `VISUAL_STYLE_OPTIONS` **逐项对齐**（`_makeGroup` 按下标取值）；
   * 单测钉的是「傍晚下标 = 正午下标 + 1」这条关系，加档位时不必改断言。
   * ⚠️ **漏写文案的形态是「按钮存在但文字为空」**（v3.44 实测踩到）——
   * 档位数与文案数不一致时 `_makeGroup` 的 `labels[i]` 取到 undefined，
   * 按钮照样渲染、照样能点，只是看不见字 ⇒ 靠 Tier 4 的文案断言拓。
   * ⚠️ **不改「自动」按钮**：它同时是 `daynight.setStyle(null)`（恢复日夜循环）的唯一 UI 入口。
   */
  _rowVisualStyle() {
    return this._makeRow('环境风格', VISUAL_STYLE_OPTIONS, ['自动', '早晨', '正午', '傍晚', '黑夜', '普通'],
      this.settings.visualStyle,
      (v) => {
        this.settings.visualStyle = v;
        this._save();
        this.game.setVisualStyle(v); // null = 恢复日夜循环（M2-6）
        // v3.51：风格变了 ⇒ 调参页的 15 个滑块与 punch 置灰态必须跟着换一套。
        // 不同步的形态是「滑块显示上一档的值而实际生效本档值」。
        this._syncTuning();
      });
  }

  /**
   * v3.26：「萤火虫和落叶」开关（**取代原「雾色」那一格**，用户 2026-11-20）。
   *
   * 两个 GPU 实例池：森林 biome 的秋色落叶 + 草地 biome 的萤火虫。默认**开**，
   * 性能档自动减量（粒子容量按 `settings.pixelRatio` 派生，在渲染层）。
   *
   * 落位与原雾色完全一致：左列、紧跟「环境风格」、与「背景音乐」共用合并盒（左半）
   * ⇒ 面板高度逐位不变（「面板不得出现纵向滚动条」的冻结断言仍守得住）。
   *
   * ⚠️ **不置灰**（与原雾色相反）：本开关无异步前置条件 —— 它只写两个池的 enabled，
   * 即使当前 biome 不是森林/草地（池 invisible）也能点，走到那里就生效。
   * 按「异步条件未就绪就置灰」会得到一个在沙漠里永久禁用的错初始态。
   *
   * ⚠️ **雾色恒开**：`setFogColorEnabled` / `fogColorEnabled` 两个 API 与 `?fog=0` 全部保留
   *（`fog-color.spec` 的像素不变式靠它们做单变量对照），只是玩家侧不再有入口。
   */
  _rowAmbientFx(wrap = 'mc-item') {
    return this._makeGroup(AMBIENT_ROW_TITLE, [false, true], AMBIENT_LABELS,
      this.settings.ambientFx,
      (v) => {
        this.settings.ambientFx = v;
        this._save();
        this.game.setAmbientFxEnabled(v);
      }, wrap);
  }

  /**
   * v3.30：「雨天光影」开关（用户 2026-11-22）。
   *
   * 开启后：循环雨滴 → 持续下雨（上游 Rain 移植，用户裁定保留）+
   * **按材质分类的湿表面反光**（v3.31 从零重做）+ 上游雨声床。
   * ⚠️ v3.31：整条后处理链（体积雾/Bloom/色差/暗角/冷调/颗粒）已按用户裁定删除。
   *
   * ⚠️ v3.57（用户 2026-11-29）：落位改为**右列盒③ 的第三列**（与分辨率、画质并列），
   * 不再是「左列、瞬移行下方」。三列后每列仅 119px，盒内按钮 `gap` 收到 4px、画质标题
   * 缩为「画质」—— 实测盒高仍 75.8px、面板无纵向滚动条（冻结断言见 teleport.spec /
   * settings-resolution.spec）。
   * ⚠️ **不置灰**：无异步前置条件（同 _rowAmbientFx 的口径）。
   * ⚠️ **业务逻辑在 Game**（`setStormLighting`）：面板只做 DOM 与文案。
   */
  _rowStormLighting(wrap = 'mc-item') {
    return this._makeGroup(STORM_ROW_TITLE, [false, true], STORM_LABELS,
      this.settings.stormLighting,
      (v) => {
        this.settings.stormLighting = v;
        this._save();
        this.game.setStormLighting(v);
      }, wrap);
  }

  /**
   * v1.63：「背景音乐」开关（mc-lite `Player.js:296` 的 `playBGM('bgm', 0.15)`，循环单曲）。
   *
   * ⚠️ **落位 = 左列（雾色右侧的合并盒右半）**，不是右列 —— 与 CLAUDE.md「新配置往右列填」
   * 的表面口径相反，因为那条约束的**适用前提已经变了**：它当初的理由是「左列被两组合并盒 + 四档
   * 风格撑高，右列余量更大」。v1.63 实测把本行单独加在右列：面板 653px、内容 706px > 可视
   * 645px → 出现纵向滚动，「世界」行被裁到折线以下。判断依据是该约束的**意图**（不抬高面板），
   * 不是它的字面。
   *
   * ⚠️ **不置灰**（与雾色相反）：本开关即使 preload 失败 / 无音频设备也能点 —— 它只记意图，
   * 解码完成与用户手势到位后自动起播。按「异步条件未就绪就置灰」得等到 4MB 解码完才能
   * 解除，反而是永久错的初始态。
   * 默认开（面板首次打开即高亮「开启」）；关闭立即停播，重开继续。
   */
  _rowMusic(wrap = 'mc-item') {
    return this._makeGroup('背景音乐', [false, true], ['关闭', '开启'],
      this.settings.bgm,
      (v) => {
        this.settings.bgm = v;
        this._save();
        this.game.setMusicEnabled(v); // 开启后靠 preload/unlock 两个条件自动起播
      }, wrap);
  }

  /**
   * v1.98：「氛围 + 背景音乐」合并盒（用户 2026-10-31：「做成跟画质+枪械破坏这部分一样的
   * 按钮排布，放到一行里，分左右两部分，一块两个按钮」）。
   *
   * 两组都是「两个按钮 + 持久化 + 运行时即时生效」的开关，且同属「氛围」，合在一行与
   * 画质+枪械破坏那一盒同构（`_makeCombined` 同一份实现 → `.mc-combined-box` 两列 grid）。
   *
   * v3.26：左半从「雾色」换成「萤火虫和落叶」（用户裁定）—— **仍是两按钮、同一容器**
   * ⇒ 面板高度逐位不变。新开关**无置灰逻辑**（无异步前置条件，见 `_rowAmbientFx`）。
   */
  _combinedAmbientMusic() {
    return this._makeCombined([
      this._rowAmbientFx('mc-combined-col'),
      this._rowMusic('mc-combined-col'),
    ]);
  }

  /**
   * v1.92：「瞬移」行（用户 2026-10-29 需求：「在背景音乐下面增加一排按钮，这个区域的功能
   * 就是瞬移」）。
   *
   * 四个按钮都是**动作型**（点一下执行一次），不是档位开关 —— 所以不用 `_makeRow`
   * （它按 `values` 渲染 `.active` 选中态），而是照 `_rowWorld` 的手法自己拼按钮组：
   * 动作按钮没有「当前值」，渲染选中态会让玩家以为有持久状态。
   *
   * ⚠️ **落位 = 左列（背景音乐右侧的合并盒右半）**，用户说的是「在背景音乐下面」：
   * v1.98 把雾色+背景音乐合并成一行后，本行落在那个合并盒**下方**，仍在左列。
   *
   * ⚠️ **业务逻辑一律在 Game**（`teleportToTarnZone` / `markPosition` / `teleportToMark` /
   * `teleportToSpawn` / `teleportToArena`（围场）/ `teleportToBurningArena`（大竞技场）/
   * `teleportToShallowTarn`）：面板只做 DOM 与文案。
   * 散落进来的话要 import voxel/gen 层，违反依赖方向（§3）。
   *
   * ⚠️ **七个按钮共享 `.mc-btn-group` 的 `flex:1`** → 同一行、等宽。行数上限取决于左列宽度
   * （实测 375px）：**五个按钮时每只 69px，六个时只剩 56px**（`clientWidth` 52、
   * 扣掉 `padding:6px 4px` 后内容宽 **44px**）⇒ 12px 字号下**最多 3 个字**（36px）。
   * 第四个按钮的「跳转标记」就是被这一条逼成「跳转」的（v2.19 用户裁定），
   * 四字在 56px 按钮里会折行（实测按钮高 33→50px）。
   *
   * ⚠️ **v2.87 加到七个按钮后，本行的 `gap` 从 8px 收到 4px**（`.mc-teleport .mc-btn-group`）：
   * 7 个按钮 + 6×8px 间距 ⇒ 每只 46.7px、内容宽 34.7px < 3 字（36px）⇒ **三字也会折行**；
   * 收到 4px 后每只 50.1px、内容宽 38.1px ⇒ 三字单行放得下。
   *
   * ⚠️ **v2.89 加到八个按钮后，文案上限降到 2 字**（实测）：每只 43.4px、文字可用 31.4px，
   * 3 字（36px）仍折行（按钮高 33→50px），即使 `gap` 收到 0px 也只有 34.9px ⇒ 无解。
   * 故「竞技场」缩为「竞技」（用户 2026-11-10 裁定），其余按钮本就 ≤ 2 字。
   * `teleport.spec` 用 `offsetTop` 钉「不得换行」、用**行盒数**钉「文案不得折行」
   * （`scrollWidth <= clientWidth` 对折行无判别力——折行时两者依然相等，v2.19 实测）。
   *
   * **按钮顺序 = 用户指定**：v2.10（2026-10-29）「标记，跳转标记，回家，高台，竞技场」，
   * v2.19（2026-10-30）在本行末尾追加「湖」（浅水高台），
   * v2.87（2026-11-09）把原「竞技场」改名为「围场」、并在其后新增指向**大竞技场**的「竞技」，
   * v2.89（2026-11-10）在末尾追加「堡垒」（城西废弃堡垒）。
   * 前三个是「标记相关的三连」（记录 → 跳回 → 回家），后五个是「去某个地标」
   * （高台 / 围场 / 竞技 / 湖 / 堡垒），不要按「先地标后标记」的习惯改回去 ——
   * 那是上一版（v1.92）的顺序，用户明确重排了。
   *
   * ⚠️ **六个「跳转」按钮成功后自动关面板**（v2.28，用户 2026-10-30：「点击其他的按钮完成跳转后，
   * 100ms 后把设置面板关掉，自动进入游戏」）：面板一关就解除模态，`player.update` 恢复 → 相机
   * 跟上新位置。**「标记」是唯一的例外** —— 它不跳转（只记录当前位置），关面板会让玩家莫名
   * 回到游戏而坐标提示一闪而过。收尾统一走 `_teleportThenAutoClose()`，不要在按钮里各写一份
   * `setTimeout`。
   */
  _rowTeleport() {
    const row = document.createElement('div');
    row.className = 'mc-item mc-teleport';
    const t = document.createElement('span');
    t.className = 'mc-title';
    t.textContent = TELEPORT_ROW_TITLE;
    row.appendChild(t);

    const group = document.createElement('div');
    group.className = 'mc-btn-group';
    row.appendChild(group);

    const mk = (label, id, run) => {
      const b = document.createElement('button');
      b.id = id;
      b.textContent = label;
      b.addEventListener('click', run);
      group.appendChild(b);
      return b;
    };

    // ① 标记（记下当前位置）
    mk(TELEPORT_MARK_LABEL, 'btn-mark-position', () => {
      const r = this.game.markPosition();
      this._toast?.show(this._teleportMessage(r), TELEPORT_TOAST_MS);
    });

    // ② 跳转（瞬移到标记点）
    mk(TELEPORT_GO_LABEL, 'btn-teleport-mark', () => {
      this._teleportThenAutoClose(this.game.teleportToMark());
    });

    // ③ 回家（回到 City 出生点）
    mk(TELEPORT_HOME_LABEL, 'btn-teleport-home', () => {
      this._teleportThenAutoClose(this.game.teleportToSpawn());
    });

    // ④ 高台（最近的高台地带边缘）
    mk(TELEPORT_TARN_LABEL, 'btn-teleport-tarn', () => {
      this._teleportThenAutoClose(this.game.teleportToTarnZone());
    });

    // ⑤ 围场（城南门外的草地竞技场 = 原「小竞技场」，v2.10 新增、v2.87 由「竞技场」改名）
    //    ⚠️ id 仍是 `btn-teleport-arena`：与 `Game.teleportToArena` / `computeArenaAnchor` 同一族
    //    技术命名，改 id 会连带改 E2E 选择器而玩家看不到任何差别。
    mk(TELEPORT_ENCLOSURE_LABEL, 'btn-teleport-arena', () => {
      this._teleportThenAutoClose(this.game.teleportToArena());
    });

    // ⑥ 竞技场（**大竞技场** = 城东沙漠的 burning arena，v2.87 新增）
    //    落点 = 占地西缘外的沙漠平地（唯一权威 `burningArenaTeleportPoint`，在 Game 侧消费）
    mk(TELEPORT_ARENA_LABEL, 'btn-teleport-burning-arena', () => {
      this._teleportThenAutoClose(this.game.teleportToBurningArena());
    });

    // ⑦ 湖（浅水高台，v2.19 新增）
    mk(TELEPORT_LAKE_LABEL, 'btn-teleport-lake', () => {
      this._teleportThenAutoClose(this.game.teleportToShallowTarn());
    });

    // ⑧ 堡垒（**废弃堡垒** = 城西干燥沙漠的 ruined citadel，v2.89 新增）
    //    落点 = 占地东缘外的沙漠平地（唯一权威 `ruinedCitadelTeleportPoint`，在 Game 侧消费）
    mk(TELEPORT_CITADEL_LABEL, 'btn-teleport-ruined-citadel', () => {
      this._teleportThenAutoClose(this.game.teleportToRuinedCitadel());
    });

    // ⑨ 要塞（**丛林要塞** = 城西第一个丛林地带的 jungle fortress，v3.13 新增）
    //    落点 = 占地东缘外的**整形后**平地（唯一权威 `jungleFortressTeleportPoint`）
    mk(TELEPORT_JUNGLE_LABEL, 'btn-teleport-jungle-fortress', () => {
      this._teleportThenAutoClose(this.game.teleportToJungleFortress());
    });

    // ☠️ 「妖巢」不在本行：第一排固定 9 个（实测每只文字宽 ≈26px，第 10 个无论几字都折行）。
    //   用户 2026-12-02 裁定：放到**第二排与「山地」并列**（见 `_rowTeleport2`）。

    return row;
  }

  /**
   * 瞬移区**第二行**（2026-12-01）：「山地」+「妖巢」两个按钮。
   *
   * ⚠️ **为什么不塞进第一行**：`_rowTeleport` 固定 9 个按钮，实测左列 375px + gap 4px
   * ⇒ 每只约 38px、文字可用约 26px；8 按钮时上限已降到 2 字，第 10 个无论几字都折行。
   * 用户明确要求新按钮放第二行，正好绕开这个约束。
   *
   * ⚠️ **妖巢的位置是用户裁定**（2026-12-02）：「把妖巢按钮加到第二排，和山地并列」。
   *   它曾短暂放在第一排作第 10 个（当时布局判据侥幸未红），现按裁定移回第二排。
   *
   * ⚠️ **标题留空**：第一行已有「瞬移」标题，重复会让玩家以为是两个功能区。
   * ⚠️ 业务逻辑仍在 Game（`teleportToMountain` / `teleportToWildenDen`），本方法只做 DOM 与文案。
   */
  _rowTeleport2() {
    const row = document.createElement('div');
    row.className = 'mc-item mc-teleport mc-teleport2';
    const group = document.createElement('div');
    group.className = 'mc-btn-group';
    row.appendChild(group);
    const mk2 = (label, id, onClick) => {
      const b = document.createElement('button');
      b.id = id;
      b.textContent = label;
      b.addEventListener('click', onClick);
      group.appendChild(b);
      return b;
    };
    mk2(TELEPORT_MOUNTAIN_LABEL, 'btn-teleport-mountain', () => {
      this._teleportThenAutoClose(this.game.teleportToMountain());
    });
    // 妖巢（**Wilden Den** = 城南第一个森林斑块中心的塔楼，2026-12-02）
    // 落点 = 占地北缘外 6 格的地表（唯一权威 `wildenDenTeleportPoint`）
    mk2(TELEPORT_WILDEN_LABEL, 'btn-teleport-wilden-den', () => {
      this._teleportThenAutoClose(this.game.teleportToWildenDen());
    });
    // 神秘祭坛（MineColonies mysticalsite2，2026-12-02）—— 用户裁定「就放在妖巢的右侧」。
    // 落点 = 占地**东缘**外 6 格的地表（唯一权威 `mysticalSiteTeleportPoint`）。
    mk2(TELEPORT_MYSTICAL_LABEL, 'btn-teleport-mystical-site', () => {
      this._teleportThenAutoClose(this.game.teleportToMysticalSite());
    });
    // 树篱迷宫（MineColonies hedgemaze，2026-12-03）—— 用户裁定「祭坛右侧」。
    // 落点 = 占地**南缘**外 6 格的地表（唯一权威 `hedgeMazeTeleportPoint`）。
    mk2(TELEPORT_HEDGE_MAZE_LABEL, 'btn-teleport-hedge-maze', () => {
      this._teleportThenAutoClose(this.game.teleportToHedgeMaze());
    });
    // 沙漠恶地高山（Badlands Mesas，2026-12-06）—— 用户裁定「按钮就叫恶地，放在迷宫按钮右侧」。
    // 落点 = 占地**南缘**外 6 格、沿南缘扫到第一个干燥点（唯一权威 `desertMesaTeleportPoint`）。
    mk2(TELEPORT_DESERT_MESA_LABEL, 'btn-teleport-desert-mesa', () => {
      this._teleportThenAutoClose(this.game.teleportToDesertMesa());
    });
    // 末地城（2026-12-16）—— 用户裁定：只去掉角楼瞬移按钮（角楼生成保留），按钮换成「末城」。
    // 落点 = 占地**南缘**外 6 格的地表（唯一权威 `endCityTeleportPoint`）。
    mk2(TELEPORT_END_CITY_LABEL, 'btn-teleport-end-city', () => {
      this._teleportThenAutoClose(this.game.teleportToEndCity());
    });
    // 宫殿（2026-12-16，方案 2）—— 紧跟「末城」之后。
    // 落点 = 占地**南缘**外 6 格的地表（唯一权威 `palaceTeleportPoint`）。
    mk2(TELEPORT_PALACE_LABEL, 'btn-teleport-palace', () => {
      this._teleportThenAutoClose(this.game.teleportToPalace());
    });
    // 修仙山庄（2026-12-21，1:1 原尺寸）—— 紧跟「宫殿」之后。
    // 落点 = 占地**南缘**外 6 格的地表（唯一权威 `xiuxianTeleportPoint`）。
    mk2(TELEPORT_XIUXIAN_LABEL, 'btn-teleport-xiuxian', () => {
      this._teleportThenAutoClose(this.game.teleportToXiuxian());
    });
    return row;
  }

  /**
   * 瞬移按钮的统一收尾：先给 toast，**成功**则 `TELEPORT_AUTO_CLOSE_MS` 后自动关面板回游戏。
   *
   * ⚠️ **只有 `ok === true` 才关面板**：失败（`no-mark` / `no-arena` / `no-burning-arena` /
   * `no-lake` / `not-found`）
   * 都要求玩家换个按钮或走远点再试，自动关掉只会逼他再按一次 ⚙ 把面板打开。
   *
   * ⚠️ **业务逻辑仍在 `Game`**（这里只消费它的返回值），与 `_teleportMessage` 同一口径 ——
   * 面板不 import voxel/gen 层（依赖方向 §3）。
   *
   * ⚠️ **延迟关闭前重判 `isOpen`**：玩家完全可能在 100ms 内自己点了「关闭」或按了 Esc ——
   * 那时不必再 `requestPointerLock` 一次（`close()` 虽然幂等，但会重复申请指针锁）。
   *
   * @param {{ok: boolean, reason?: string, kind?: string, x?: number, y?: number, z?: number, dist?: number}} r
   *   `Game` 的瞬移返回值（七个入口同一形状）
   */
  _teleportThenAutoClose(r) {
    this._toast?.show(this._teleportMessage(r), TELEPORT_TOAST_MS);
    if (!r?.ok) return;
    setTimeout(() => {
      // 面板可能已经被玩家自己关掉，或者本项目被销毁（页面卸载）——两种情况都不该再动指针锁
      if (this.isOpen) this.close();
    }, TELEPORT_AUTO_CLOSE_MS);
  }

  /**
   * 把 `Game` 的瞬移返回值翻成玩家可读文案（单一口径：八个按钮共用一份映射）。
   *
   * ⚠️ **成功分支按 `kind` 区分，不得靠嗅探字段**：v1.92 原实现是「有 dist 就是高台、
   * 有 y 就是记录」，加入「回家」后它同样带 x/y/z 但**没有** dist → 会被写成「已记录位置」
   * （玩家以为按错了按钮）。故 Game 侧给四个入口都打上 `kind`，这里按它 switch。
   *
   * ⚠️ **失败分支必须各有独立文案**：`no-mark`（还没标记）与 `not-found`（范围内没有
   * 高台地带）是两种完全不同的处境，合成一句「操作失败」玩家无从判断下一步做什么。
   * 围场的 `no-arena` 与大竞技场的 `no-burning-arena` 同理分开（v2.87），
   * 废弃堡垒的 `no-ruined-citadel` 又是一种（v2.89）。
   *
   * ⚠️ **toast 文案用全名「竞技场」而按钮用「竞技」**：按钮受布局约束（8 个按钮后
   * 3 字会折行，用户 2026-11-10 裁定缩为 2 字），而 toast 不受宽度约束 ⇒ 用全名更清楚。
   * `tests/teleport.spec.mjs` 钉的是 toast 文案（`/已瞬移到竞技场/`），改按钮文案不会弄红它。
   * @param {{ok: boolean, kind?: string, reason?: string, x?: number, y?: number, z?: number, dist?: number}} r
   * @returns {string}
   */
  _teleportMessage(r) {
    if (r.ok) {
      switch (r.kind) {
        case 'tarn': return `已瞬移到高台地带（${r.dist} 格外）`;
        case 'mark': return `已记录位置：${r.x}, ${r.y}, ${r.z}`;
        case 'mark-go': return `已跳转到标记位置：${r.x}, ${r.y}, ${r.z}`;
        case 'spawn': return `已回到出生点：${r.x}, ${r.y}, ${r.z}`;
        case 'arena': return `已瞬移到围场：${r.x}, ${r.y}, ${r.z}`;
        case 'burning-arena': return `已瞬移到竞技场：${r.x}, ${r.y}, ${r.z}`;
        case 'ruined-citadel': return `已瞬移到堡垒：${r.x}, ${r.y}, ${r.z}`;
        case 'jungle-fortress': return `已瞬移到丛林要塞：${r.x}, ${r.y}, ${r.z}`;
        case 'wilden-den': return `已瞬移到妖巢：${r.x}, ${r.y}, ${r.z}`;
        case 'mystical-site': return `已瞬移到祭坛：${r.x}, ${r.y}, ${r.z}`;
        case 'hedge-maze': return `已瞬移到迷宫：${r.x}, ${r.y}, ${r.z}`;
        case 'desert-mesa': return `已瞬移到恶地：${r.x}, ${r.y}, ${r.z}`;
        case 'end-city': return `已瞬移到末城：${r.x}, ${r.y}, ${r.z}`;
        case 'palace': return `已瞬移到宫殿：${r.x}, ${r.y}, ${r.z}`;
        case 'xiuxian': return `已瞬移到山庄：${r.x}, ${r.y}, ${r.z}`;
        case 'mountain': return `已瞬移到山地：${r.x}, ${r.y}, ${r.z}`;
        case 'lake': return `已瞬移到浅水高台：${r.x}, ${r.y}, ${r.z}`;
        // 未打 kind 的返回值（将来新增入口忘了打）也不得静默变成空提示
        default: return `已完成：${r.x}, ${r.y}, ${r.z}`;
      }
    }
    switch (r.reason) {
      case 'no-player': return '玩家尚未就绪';
      case 'not-found': return '附近范围内没有找到高台地带';
      case 'no-mark': return '尚未标记位置';
      case 'no-arena': return '这个世界里没有生成围场';
      case 'no-burning-arena': return '这个世界里没有生成竞技场';
      case 'no-ruined-citadel': return '这个世界里没有生成堡垒';
      case 'no-jungle-fortress': return '这个世界里没有生成丛林要塞';
      case 'no-mystical-site': return '这个世界里没有生成祭坛';
      case 'no-hedge-maze': return '这个世界里没有生成迷宫';
      case 'no-desert-mesa': return '这个世界里没有生成恶地';
      case 'no-end-city': return '这个世界里没有生成末城';
      case 'no-palace': return '这个世界里没有生成宫殿';
      case 'no-xiuxian': return '这个世界里没有生成山庄';
      case 'no-mountain': return '这个世界里没有山地';
      case 'no-lake': return '这个世界里没有生成浅水高台';
      default: return '操作失败';
    }
  }

  _rowBudget() {
    return this._makeRow('帧预算', ['auto', 'high', 'low'], ['自动', '120Hz 档', '60Hz 档'],
      this.settings.budgetProfile,
      (v) => {
        this.settings.budgetProfile = v;
        this._save();
        this.game.budget.setProfile(v); // M3-2 手动覆盖
      });
  }

  /**
   * M8：「TNT 破坏」开关（mc-lite `UIManager.js` 的「TNT 破坏」两按钮档位，
   * `game.canTntDestroyBlocks`）。mc-heavy 走 `game.setTntBlockDamage(enabled)`，默认 false
   * （mc-lite `Game.js:92` 同口径：默认只伤害 + 连锁、不动地形）。
   *
   * ⚠️ **落位 = 左列首位、盒①「TNT 破坏 | 枪械破坏」的左列**（v3.55 定稿，用户 2026-11-28：
   * 「枪械破坏和 TNT 破坏作为在一个大方块里的两列而存在」）。v1.98 的「TNT+进度同盒」
   * 已随本次重排拆开（进度管理搬去盒②，与视距同行）。
   * v1.98 之前的落位理由「单组
   * 不进合并盒」已**因用户新要求失效**（2026-10-31：「同样的处理方式，也处理一下 TNT 破坏和
   * 进度管理」）—— 那两条（合并盒已满 / 单组不适用）都是**当时**的档位状态，现在要合的是
   * 两组、各两个按钮，与画质+枪械破坏那一盒完全同构。
   * ⚠️ 「TNT 破坏」是面板里最长的组标题（6 字符 + 空格）—— 合并盒列宽约 171px 刚好容下；
   * 往后改这个标题文案先量 `scrollWidth ≤ clientWidth`（超出会顶开列宽、面板跟着变宽）。
   */
  _rowTntDamage(wrap = 'mc-item') {
    return this._makeGroup('TNT 破坏', [false, true], ['关闭', '开启'],
      this.settings.tntDamage,
      (v) => {
        this.settings.tntDamage = v;
        this._save();
        this.game.setTntBlockDamage(v); // 委派 game.canTntDestroyBlocks（爆炸破坏事务的门控）
      }, wrap);
  }

  /**
   * v3.55：「TNT 破坏 | 枪械破坏」两列合盒（用户 2026-11-28 定稿：「枪械破坏和TNT破坏作为
   * 在一个大方块里的两列而存在，这个大方块内一共四个按钮……中间有一个竖线，跟现在的样式一样」）。
   *
   * ⚠️ **2026-12-04 变三列**（用户：「在控制面板中的 TNT破坏、枪械破坏 的右侧增加一个
   * Pad操作 的开关，有关闭和开启两个按钮」）⇒ 本盒现为 **TNT 破坏 | 枪械破坏 | Pad 操作**，
   * 六按钮。复用右列盒③已有的 `mc-combined-triple`（三列 grid + 两道竖线 + gap:4px），
   * **不新开一套盒子样式** —— 否则两个三列盒的方框/配色会漂开。
   * ⚠️ `tests/tnt.spec.mjs` 的两条冻结值（4 按钮 / 2 列）已按新事实更新为 6 / 3，
   * 并补上「第三列必须是 Pad 操作」「三列同一行」「面板无纵向滚动条」三条 —— 不是放宽判据。
   * ⚠️ 取代 v1.98 的「TNT 破坏 + 进度管理」盒（进度管理已按用户新归属搬到盒②、与视距同行）。
   */
  _combinedTntGun() {
    return this._makeCombined([
      this._rowTntDamage('mc-combined-col'),
      this._groupGunDamage(),
      this._groupPadControls(),
    ], 'mc-combined-triple');
  }

  /**
   * 2026-12-04：「Pad 操作」开关（用户：「在控制面板中的 TNT破坏、枪械破坏 的右侧增加一个
   * Pad操作 的开关，有关闭和开启两个按钮，开启后就显示 iPad 里的这些操控按钮，关闭就不显示」）。
   *
   * 开启后屏幕上出现：左下上下左右四方向键 / 右下最大的圆形「跳」/ 右上 Z X C V 四个
   * （2026-12-10 起 Ctrl 键已删：ctrl+单击整体迁到徒手单击，修饰键不再存在）。
   * 默认**关**（桌面玩家不该看到一屏按钮，且既有 Tier 4 像素基线都在无 Pad 下标定）。
   *
   * ⚠️ **不置灰**：无异步前置条件（同 _rowAmbientFx / _rowStormLighting 的口径）——
   * 即使当前是桌面浏览器也能点，按钮照样显示且可用鼠标点。
   * ⚠️ **业务逻辑在 Game**（`setPadControlsEnabled`）：面板只做 DOM 与文案。
   */
  _groupPadControls() {
    return this._makeGroup(PAD_ROW_TITLE, [false, true], PAD_LABELS,
      this.settings.padControls,
      (v) => {
        this.settings.padControls = v;
        this._save();
        this.game.setPadControlsEnabled(v);
      }, 'mc-combined-col');
  }

  /**
   * v3.55：「视距 | 进度管理」两列合盒（用户 2026-11-28 定稿：「另个大方块里的两列是视距和
   * 进度管理，视距是三个按钮，进度管理是两个按钮，中间有一个竖线，跟现在的样式一样」）。
   *
   * ⚠️ 盒内两列的按钮数不同（3 vs 2）—— 这正是用户描述的形态，不是缺陷：`.mc-btn-group`
   * 在各自列内 `flex:1` 平分列宽，所以视距三按钮更窄、进度两按钮更宽。
   * ⚠️ **进度管理至此不再与 TNT 同盒**（v1.98 的排布已被用户 2026-11-28 重排推翻）。
   */
  _combinedViewDistanceProgress() {
    return this._makeCombined([
      this._rowViewDistance('mc-combined-col'),
      this._rowProgress('mc-combined-col'),
    ]);
  }

  /**
   * 「世界」组：新世界 + 删除缓存**两个破坏性/不可逆操作共用一行**（省版面），
   * 二者语义区别落在下方一行小字说明里。
   *
   * - 新世界（`Game.newWorld`）：**换 seed**（离开旧世界）+ 清 edits + 写回 meta + 重载；
   * - 删除缓存（`Game.clearSave`）：**保留 seed** + 清 edits + 重载 → 回到同一世界的
   *   未修改原始版本（红线 2：地形只由 seed 决定，edits 是叠加层）。
   * 两者都不动 localStorage 设置。
   *
   * 二次确认（armed 态）：破坏性操作单击即执行会让误触毁掉存档。第一次点击只把
   * 按钮切到「确认删除」，第二次才执行；打开面板时复位，避免确认态跨会话残留。
   */
  _rowWorld() {
    const row = document.createElement('div');
    row.className = 'mc-item mc-world';
    const t = document.createElement('span');
    t.className = 'mc-title';
    t.textContent = '世界';
    row.appendChild(t);

    const group = document.createElement('div');
    group.className = 'mc-btn-group';
    row.appendChild(group);

    const newWorld = document.createElement('button');
    newWorld.id = 'btn-new-world';
    newWorld.textContent = '新世界';
    newWorld.addEventListener('click', () => this.game.newWorld(null)); // null = 随机 seed
    group.appendChild(newWorld);

    const clear = document.createElement('button');
    clear.id = 'btn-clear-save';
    clear.className = 'danger';
    clear.textContent = CLEAR_SAVE_LABEL;
    this._clearBtn = clear;
    clear.addEventListener('click', () => {
      if (!clear.classList.contains('armed')) {
        clear.classList.add('armed');
        clear.textContent = '确认删除？再点一次';
        return;
      }
      this.game.clearSave(); // 重载：edits 清空 + seed/设置保留
    });
    group.appendChild(clear);

    const hint = document.createElement('span');
    hint.className = 'mc-hint';
    hint.textContent = `新世界：换随机种子｜删除缓存：清除方块改动、保留当前种子（seed ${this.game.seed}）`;
    row.appendChild(hint);
    return row;
  }

  /**
   * v1.43：创造台行 —— **单行**按钮盒（用户要求 2026-09-30）。
   *
   * 未激活：只有「打开创造台」，凭基线 `#settings-modal button { flex: 1 }` **独占整行**。
   * 已激活：「导出模型 / 导入模型」转为可见 → 三个按钮 flex:1 平分该行。
   *
   * ⚠️ 模型两个按钮**必须与主按钮同处一个 `.mc-btn-group`**，不得另起一行也不得给主按钮
   * 变窄 —— 这正是用户明确要求的形态（「挤占原来打开创造台按钮的长度」）。
   *
   * ⚠️ **三处必须一起做**（缺一处即构造期 TypeError 或功能落空）：
   * ① 主按钮 onclick → _onPlaygroundToggle；② 导出/导入 onclick → _onExport/_onImport
   * （都必须定义，被调用但从未定义会 TypeError）；③ 末尾调 _syncPlaygroundVisibility
   * 设初始可见性（构造时 _playgroundActive 可能已是 true —— reload 恢复的场景）。
   */
  _rowPlayground() {
    const row = document.createElement('div');
    row.className = 'mc-item mc-playground';
    const t = document.createElement('span');
    t.className = 'mc-title';
    t.textContent = PLAYGROUND_ROW_TITLE;
    row.appendChild(t);

    const group = document.createElement('div');
    group.className = 'mc-btn-group mc-playground-buttons';
    row.appendChild(group);

    // 主按钮（两态）：文案取导出常量（单一口径）
    this._playgroundBtn = document.createElement('button');
    this._playgroundBtn.id = 'btn-playground';
    this._playgroundBtn.addEventListener('click', () => this._onPlaygroundToggle());
    group.appendChild(this._playgroundBtn);

    // 导出 / 导入模型：仅创造台激活时可见（mc-lite style.display 同手法），与主按钮同一行
    this._exportBtn = document.createElement('button');
    this._exportBtn.id = 'btn-playground-export';
    this._exportBtn.textContent = EXPORT_LABEL;
    this._exportBtn.addEventListener('click', () => this._onExport());
    group.appendChild(this._exportBtn);

    this._importBtn = document.createElement('button');
    this._importBtn.id = 'btn-playground-import';
    this._importBtn.textContent = IMPORT_LABEL;
    this._importBtn.addEventListener('click', () => this._onImport());
    group.appendChild(this._importBtn);

    this._syncPlaygroundVisibility();   // 初始可见性（构造时可能已激活）
    return row;
  }

  /**
   * v1.43：进度管理行 —— 导入 / 导出进度（整世界存档）。
   *
   * **功能域与创造台分开**（用户要求，2026-09-30）：创造台管平台与模型，进度管整个世界的
   * 存档，两者靠各自的组标题区分。v1.98 起与「TNT 破坏」共用合并盒（右半），但仍不并入
   * 创造台那一行。两个按钮**常驻可见**（与创造台是否激活无关）。
   *
   * ⚠️ 两个按钮必须都在 `_onImportProgress`/`_onExportProgress` 上绑定（未定义即 TypeError）。
   * ⚠️ **动作型按钮不进 `_makeGroup`/`_makeRow`**：它们按 `values` 渲染 `.active` 选中态，
   * 而导入/导出没有「当前值」—— 渲染选中态会让玩家以为有持久状态（同 `_rowTeleport` 的判据）。
   * 故标题与按钮组都自己拼，只保留调用方给的 `wrap` 容器类。
   */
  _rowProgress(wrap = 'mc-item') {
    const row = document.createElement('div');
    row.className = wrap;
    const t = document.createElement('span');
    t.className = 'mc-title';
    t.textContent = PROGRESS_ROW_TITLE;
    row.appendChild(t);

    const group = document.createElement('div');
    group.className = 'mc-btn-group mc-progress-buttons';
    row.appendChild(group);

    this._progressImportBtn = document.createElement('button');
    this._progressImportBtn.id = 'btn-progress-import';
    this._progressImportBtn.textContent = PROGRESS_IMPORT_LABEL;
    this._progressImportBtn.addEventListener('click', () => this._onImportProgress());
    group.appendChild(this._progressImportBtn);

    this._progressExportBtn = document.createElement('button');
    this._progressExportBtn.id = 'btn-progress-export';
    this._progressExportBtn.textContent = PROGRESS_EXPORT_LABEL;
    this._progressExportBtn.addEventListener('click', () => this._onExportProgress());
    group.appendChild(this._progressExportBtn);

    return row;
  }

  /** 主按钮文案随状态切换 + 导出/导入可见性同步（两态文案都用导出常量，不写字面量） */
  _syncPlaygroundVisibility() {
    this._playgroundBtn.textContent =
      this._playgroundActive ? PLAYGROUND_CLOSE_LABEL : PLAYGROUND_OPEN_LABEL;
    const vis = this._playgroundActive ? '' : 'none';
    this._exportBtn.style.display = vis;
    this._importBtn.style.display = vis;
  }

  /**
   * 「创造台」主按钮：未激活 → 生成；已激活 → 关闭。
   * ⚠️ **防重复点击锁**（mc-lite isPlaygroundOperationInProgress 同手法）：2916 格写入是
   * 秒级操作，重复点击会产出两个平台或半删状态。busy 期间 disabled 且直接 return。
   */
  _onPlaygroundToggle() {
    if (this._playgroundBusy) return;
    this._playgroundBusy = true;
    this._playgroundBtn.disabled = true;
    try {
      const result = this._playgroundActive ? this.game.closePlayground() : this.game.createPlayground();
      if (result.ok) {
        this._playgroundActive = !this._playgroundActive;
        this._toast?.show(this._playgroundActive ? '创造台已创建' : '创造台已关闭');
      } else {
        this._toast?.show(PLAYGROUND_ERRORS[result.reason] ?? `操作失败：${result.reason}`);
      }
    } finally {
      this._playgroundBusy = false;
      this._playgroundBtn.disabled = false;
      this._syncPlaygroundVisibility();
    }
  }

  /** 导出模型 JSON 并触发浏览器下载（mc-lite exportModel + Blob/createObjectURL 同手法） */
  _onExport() {
    const result = this.game.playground.exportModel();   // **同步**返回（规格 §2.4）
    if (!result.ok) { this._toast?.show(PLAYGROUND_ERRORS[result.reason] ?? '导出失败'); return; }
    const blob = new Blob([result.json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'model.json';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);   // 释放（mc-lite 同手法）
    this._toast?.show(`模型导出成功（${result.blocks} 方块）`);
  }

  /** 导入模型 JSON（文件上传）。⚠️ 文件读取是异步的，须在 finally 释放 busy 锁 */
  _onImport() {
    if (this._playgroundBusy) return;
    this._playgroundBusy = true;
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.json,application/json';   // mc-lite 同手法
    input.onchange = async () => {
      try {
        const file = input.files?.[0];
        if (!file) return;
        const jsonText = await file.text();
        const result = this.game.playground.importModel(jsonText);   // **同步**返回（规格 §2.4）
        this._toast?.show(result.ok
          ? `导入完成：放置 ${result.placed}，跳过 ${result.skipped}，无效 ${result.invalid}`
          : (PLAYGROUND_ERRORS[result.reason] ?? '导入失败'));
      } finally {
        this._playgroundBusy = false;   // ⚠️ 异步读取完成才释放锁
      }
    };
    input.click();
  }

  /**
   * 导出进度：把当前世界存档（seed + 全部改动 + 持久实体）写成一个 JSON 文件下载。
   *
   * 与「导出模型」（只导创造台平台上的模型）**不是一个粒度**：本方法导的是**整世界进度**，
   * 与创造台是否存在无关，故按钮常驻可见。
   * busy 期间禁用 —— 导出要先 `flushNow` 落库，重复点击会并发写盘与造多个下载。
   * ⚠️ **不得与「×模型」共用 busy 锁**（同一个 _playgroundBusy），否则模型导入/导出的
   * 文件读取会与进度导出互相吞掉对方的操作。两种操作各用自己的锁，代价极小。
   */
  async _onExportProgress() {
    if (this._progressBusy) return;
    this._progressBusy = true;
    this._progressExportBtn.disabled = true;

    try {
      const result = await this.game.exportProgress();
      if (!result.ok) {
        this._toast?.show(`导出失败：${result.reason ?? '未知错误'}`);
        return;
      }
      const blob = new Blob([result.json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = result.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      this._toast?.show(`进度已导出（${result.cells} 方块，${result.columns} 区块）`);
    } catch (err) {
      console.error('[progress] 导出失败', err);
      this._toast?.show(`导出失败：${err.message}`);
    } finally {
      this._progressBusy = false;
      this._progressExportBtn.disabled = false;
    }
  }

  /**
   * 导入进度：选一个 JSON 文件 → 覆盖当前世界（清空当前改动 + 写入包内容 + 重载）。
   *
   * ⚠️ 文件读取是异步的，busy 锁必须在 finally 释放（与 _onImport 同一坑）。
   * ⚠️ 成功后 `importProgress` 内部会 `location.reload()`，此处不应当依赖 reload 之后的任何状态。
   */
  _onImportProgress() {
    if (this._progressBusy) return;
    this._progressBusy = true;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      try {
        const file = input.files?.[0];
        if (!file) return;
        const jsonText = await file.text();
        const result = await this.game.importProgress(jsonText);
        if (result.ok) {
          this._toast?.show(`进度已导入（seed ${result.seed}，${result.cells} 方块）—— 正在重载`);
        } else {
          this._toast?.show(PROGRESS_ERRORS[result.reason] ?? `导入失败：${result.reason}`);
        }
      } catch (err) {
        console.error('[progress] 导入失败', err);
        this._toast?.show(`导入失败：${err.message}`);
      } finally {
        this._progressBusy = false;   // 异步读取完成才释放锁
      }
    };
    input.click();
  }

  /**
   * 打开面板时把创造台按钮状态同步到服务的真实状态。
   * ⚠️ **不得依赖构造期的初值** —— 面板可能在创造台创建之后才第一次打开（构造时还没创建），
   * 也可能在别处（测试 API / reload）被改动过。文案仍取导出常量（单一口径，不写字面量）。
   */
  _syncPlaygroundState() {
    this._playgroundActive = this.game.playground?.isActive() ?? false;
    this._syncPlaygroundVisibility();
  }

  /** 复位破坏性按钮的确认态（打开面板时调用，避免上次未完成的 armed 态残留） */
  _resetDangerArmed() {
    const b = this._clearBtn;
    if (!b) return;
    b.classList.remove('armed');
    b.textContent = CLEAR_SAVE_LABEL; // 与构造共用同一份文案（写两处会漂移）
  }

  _save() { saveStoredSettings(this.settings); }

  open() {
    this.el.style.display = 'flex';
    // 每次打开都回到「游戏设置」：玩家上次停在关于页、下次按 ⚙ 时预期看到的是设置。
    this.setTab('settings');
    this._resetDangerArmed(); // 破坏性按钮复位，避免上次残留的 armed 态被误触
    this._syncPlaygroundState(); // M9：创造台按钮状态同步到服务真实状态
    this.game.pushModal('settings'); // M3.1 模态栈（§4.5.4）：原 uiModal=true 会与背包互踩
    this.game.player?.keys.clear(); // 打开瞬间清空按键，防 WASD 粘滞
    if (document.pointerLockElement) document.exitPointerLock();
  }

  close() {
    this.el.style.display = 'none';
    this.game.popModal('settings'); // 只移除自己的 owner，不误清背包的门控
    // pointer lock 恢复到 canvas（M3.1 与背包统一口径，§4.5.4）。
    // 注意：mc-lite 锁 document.body，本仓库必须锁 canvas——否则 Player 的
    // `document.pointerLockElement !== this.canvas` 守卫会令视角与放挖全失效。
    // 程序化 requestPointerLock 需用户手势，可能抛 SecurityError（无头环境尤甚），
    // 故 try/catch 吞掉；失败时回落到既有「点击画面重新锁定」（canvas click 入口）。
    const canvas = this.game.player?.canvas;
    if (canvas && !this.game.uiModal) {
      try { canvas.requestPointerLock(); } catch { /* 忽略：等待用户点击 */ }
    }
  }

  toggle() {
    if (this.el.style.display === 'flex') this.close();
    else this.open();
  }

  get isOpen() { return this.el.style.display === 'flex'; }
}
