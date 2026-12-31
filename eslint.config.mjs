// ESLint 配置文件
// 项目: mc-heavy (基于 Three.js WebGPU 的高性能体素游戏)

/** @type {import('eslint').Linter.Config[]} */
export default [
  {
    // 全局忽略
    ignores: [
      'node_modules/**',
      'assets/**',
    ],
  },
  {
    // 主配置
    files: ['src/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        // 浏览器全局变量
        window: 'readonly',
        document: 'readonly',
        navigator: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        queueMicrotask: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        requestAnimationFrame: 'readonly',
        cancelAnimationFrame: 'readonly',
        localStorage: 'readonly',
        sessionStorage: 'readonly',
        location: 'readonly',
        indexedDB: 'readonly',
        URLSearchParams: 'readonly',
        fetch: 'readonly',
        WebSocket: 'readonly',
        Worker: 'readonly',
        Blob: 'readonly',
        FileReader: 'readonly',
        // 资源解码 API（v1.24 等轴测图标单测需解码烘焙产物 PNG 读像素做形状断言）
        createImageBitmap: 'readonly',
        URL: 'readonly',
        performance: 'readonly',
        Performance: 'readonly',
        PerformanceObserver: 'readonly',
        // DOM 构造器与测量 API（M3.1 背包面板单测需派发事件、读计算样式）
        KeyboardEvent: 'readonly',
        MouseEvent: 'readonly',
        // Pad 触屏操控层单测（2026-12-04）需派发 pointerdown/up/cancel
        PointerEvent: 'readonly',
        Event: 'readonly',
        getComputedStyle: 'readonly',
        // v1.26 图标 manifest 单测需 decode() 图标 atlas PNG 验证其可加载与尺寸
        Image: 'readonly',
        // Worker 作用域全局（src/core/worker-pool.js 的 installRpcHandler 在 worker 内运行）
        self: 'readonly',
        postMessage: 'readonly',
        // Three.js 全局 (如果通过 script 标签引入时使用)
        THREE: 'readonly',
        // 测试全局
        describe: 'readonly',
        it: 'readonly',
        expect: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
        // WebGPU 全局常量（准心异步回读：src/ui/crosshair.js 的 copyTextureToBuffer）
        GPUBufferUsage: 'readonly',
        GPUMapMode: 'readonly',
      },
    },
    rules: {
      // ====================
      // 命名规范 (Naming)
      // ====================
      // 强制使用 camelCase
      'camelcase': ['warn', {
        properties: 'always',
        ignoreDestructuring: false,
        ignoreImports: false,
        ignoreGlobals: false,
      }],

      // ====================
      // 变量使用 (Variables)
      // ====================
      // 禁止未使用的变量
      'no-unused-vars': ['warn', {
        vars: 'all',
        args: 'after-used',
        ignoreRestSiblings: true,
        varsIgnorePattern: '^_',
        argsIgnorePattern: '^_',
      }],

      // ====================
      // 最佳实践 (Best Practices)
      // ====================
      // 禁止 console.log (生产代码中应移除)
      'no-console': ['off'], // 暂不开启，因为项目大量使用 console

      // 禁止 debugger
      'no-debugger': 'error',

      // 禁止重复 case 标签
      'no-duplicate-case': 'error',

      // 禁止空块语句
      'no-empty': ['warn', { allowEmptyCatch: true }],

      // 禁止不必要的分号
      'no-extra-semi': 'warn',

      // 禁止不必要的括号
      'no-extra-parens': ['off'], // 有时括号用于提高可读性

      // 禁止重新赋值函数参数
      'no-param-reassign': ['warn', { props: false }],

      // 禁止不规则的空白
      'no-irregular-whitespace': 'error',

      // ====================
      // 代码风格 (Stylistic)
      // ====================
      // 一致的缩进 (2个空格)
      'indent': ['off'], // 不强制，由编辑器或 Prettier 处理

      // 一致的引号 (单引号)
      'quotes': ['off'], // 不强制

      // 分号
      'semi': ['off'], // 不强制

      // 逗号结尾
      'comma-dangle': ['off'],

      // 行尾空格
      'no-trailing-spaces': 'warn',

      // 文件末尾空行
      'eol-last': 'off',

      // ====================
      // ES6+ 特性
      // ====================
      // 优先使用 const/let
      'no-var': 'warn',

      // 优先使用解构
      'prefer-destructuring': 'off',

      // 优先使用模板字符串
      'prefer-template': 'off',

      // 优先使用箭头函数
      'prefer-arrow-callback': 'off',

      // 禁止重复导入
      'no-duplicate-imports': 'error',

      // ====================
      // 潜在问题 (Possible Errors)
      // ====================
      // 禁止不可达代码
      'no-unreachable': 'error',

      // 禁止无效的正则表达式
      'no-invalid-regexp': 'error',

      // 禁止在 return 语句中使用赋值
      'no-return-assign': ['warn', 'always'],

      // 禁止自我比较
      'no-self-compare': 'error',

      // 禁止未定义的变量
      'no-undef': 'error',

      // 禁止在条件中使用赋值
      'no-cond-assign': ['warn', 'always'],

      // 禁止修改 const 变量
      'no-const-assign': 'error',

      // ====================
      // 其他
      // ====================
      // 允许下划线作为标识符前缀 (用于私有方法)
      'no-underscore-dangle': 'off',
    },
  },
  {
    // 对 Worker 文件的额外配置
    files: ['src/workers/**/*.js'],
    languageOptions: {
      globals: {
        self: 'readonly',
        postMessage: 'readonly',
        onmessage: 'writable',
        importScripts: 'readonly',
      },
    },
  },
  {
    // Node 侧脚本（atlas 构建工具 / Playwright 测试）
    files: ['tools/**/*.mjs', 'tests/**/*.mjs', '*.config.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        URL: 'readonly',
      },
    },
  },
  {
    // 方块数据 / 面映射：方块名作为对象键（stone_diorite、glass_block 等），
    // camelcase 规则会命中对象键，需豁免（与 mc-lite 方块命名保持一致）。
    // cloudland-kit-data.js 同理：KIT_METRICS 的键是产物基名（cloudland_tarn_01）
    // audio-config.js 同理（v2.64）：SOUND_EXT_OVERRIDES / SOUND_VOLUMES 的键是**音效 id**，
    // 而 id 就是磁盘文件名（ignis_die.ogg / dragon_fire.ogg）—— 改成 camelCase 会让
    // `soundFileName(id)` 拼出磁盘上不存在的文件名，形态是**静默无声**（fetch 404 被 catch 吞）。
    // guardian-config.js 同理：GUARDIAN_ATTACKS 的键就是**烘焙产物的动画键**
    // （guardian.json 的 animations.strong_right 等，与 GUARDIAN_ANIM_SOURCES 同源）——
    // 改成 camelCase 会让渲染器按 state.attackKind 取不到动画，形态是**出招时姿态不动**。
    files: ['src/voxel/blocks-data.js', 'src/voxel/faces-data.js', 'src/tests/test-mesher.js',
      'src/gen/structures/cloudland-kit-data.js', 'src/render/audio-config.js',
      'src/entities/guardian/guardian-config.js'],
    rules: {
      'camelcase': 'off',
    },
  },
];
