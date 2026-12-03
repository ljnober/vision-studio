# VisionStudio 视觉设计规范（Phase 1：视觉方向）

> 适用范围：VisionStudio 全部页面与组件（AppBar / Sidebar / 四页 / React Flow 画布 / 对话框 / 浮层）。
> 分工红线不变：**MUI 管视觉 token（颜色/圆角/字体/阴影），Tailwind 仅管布局（间距/排列）**。
> 本文所有 token 值为最终建议值，可直接用于改写 `src/app/theme.ts`。
> 配套约束：品牌主色工业蓝 `#2456e6` 保留；中文字体栈与等宽字体栈不变。

---

## 1. 设计方向定位

对标 Linear / Vercel / Figma 式**克制现代工具风**：界面是「工作台」，画布与图像是主角，框架（chrome）退后。

### 1.1 设计原则（5 条）

| # | 原则 | 落地含义 |
|---|------|----------|
| P1 | **色彩即信息** | 品牌蓝只出现在交互焦点（选中态/主按钮/链接/选中连线）；语义色只用于运行状态反馈（running/ok/error/cancelled）。装饰性用色一律禁止。 |
| P2 | **表面分层靠色阶，不靠阴影** | 双主题统一用「背景三阶层 + 1px 边界」表达层级：`bg.default < bg.paper < bg.elevated`。阴影只做悬浮辅助（hover/浮层），暗色下阴影进一步弱化。 |
| P3 | **高对比可读** | 正文文本对比度 ≥ 7:1，次要文本 ≥ 4.5:1，UI 图形（连线/边框/图标）≥ 3:1。禁止纯黑 `#000` / 纯白 `#fff` 大面积出现。 |
| P4 | **低噪声界面** | 全局单一 1px 边框体系（`divider`/`border.strong` 两档）；禁用多重边框、大面积色块底、渐变；圆角两档以内组合（8/12/16）。 |
| P5 | **视觉 token 单一来源** | 所有颜色/阴影/圆角定义在 `tokens.ts`，同时派生 MUI theme 与 CSS 变量；组件内**禁止硬编码 hex/rgba**（现有 FlowCanvas/NodeCard/滚动条硬编码见 §3.5 迁移清单）。 |

### 1.2 明确避免（返工红线）

- ❌ 渐变按钮、彩色大面积底色、玻璃拟态滥用；
- ❌ 暗色主题下用阴影表达卡片层级（改为表面色阶 + 边框）；
- ❌ 暗色文本用纯黑/纯白（用 token 中的 `#f2f5f9` / `#101828`）；
- ❌ 半透明叠加链超过两层（如「backdrop→dialog→内嵌卡片」全部半透明）；
- ❌ Tailwind 写视觉属性（`bg-gray-900`、`text-blue-500`、`rounded-xl`、`shadow-lg` 等）——圆角/阴影/颜色一律走 MUI sx 或 CSS 变量；
- ❌ React Flow 默认控件色不主题化（Controls/MiniMap 默认样式在暗色下会破功）；
- ❌ SVG 属性位传 `var()`（见 §3.3，SVG presentation attribute 不解析 CSS 变量）。

---

## 2. 双主题色彩系统

色相策略：中性色统一带蓝灰倾向（与工业蓝同族），明暗两套同构。下表为**最终值**。

### 2.1 品牌色

| Token | 用途 | Light | Dark | 备注 |
|---|---|---|---|---|
| `primary.main` | 主按钮/选中态/选中连线 | `#2456e6` | `#5c8dff` | 暗色下提亮：对 `#151922` 对比 5.6:1，对 `#0d1017` 对比 6.1:1 |
| `primary.light` | 暗色 hover / 明色弱强调 | `#4d78ec` | `#8fb2ff` | |
| `primary.dark` | 明色 hover / 暗色 active | `#1d48c2` | `#3f6ee8` | |
| `primary.contrastText` | 主按钮文字 | `#ffffff` | `#0d1017` | 暗色主按钮为亮底深字 |
| `secondary.main` | 次强调（AI 推理类标识） | `#7b4dd6` | `#a88fff` | |
| `secondary.light` / `secondary.dark` | | `#9268e0` / `#6539bd` | `#bfa7ff` / `#8a66e8` | |
| `secondary.contrastText` | | `#ffffff` | `#14101f` | |

### 2.2 语义色（含 tint 组合，用于状态 Chip）

模式：**浅色 tint 底 + 深色文字；暗色 a16 底 + 提亮文字**。不要用实底色块 + 白字。

| 语义 | Light main | Light tint-text | Light tint-bg | Dark main | Dark tint-text | Dark tint-bg |
|---|---|---|---|---|---|---|
| error | `#d92d20` | `#b42318` | `rgba(217,45,32,0.08)` | `#f97066` | `#fda29b` | `rgba(249,112,102,0.16)` |
| warning | `#dc6803` | `#b54708` | `rgba(220,104,3,0.10)` | `#fdb022` | `#fec84b` | `rgba(253,176,34,0.16)` |
| success | `#039855` | `#067647` | `rgba(3,152,85,0.10)` | `#47cd89` | `#75e0a7` | `rgba(71,205,137,0.16)` |
| info | `#0ba5ec` | `#026aa2` | `rgba(11,165,236,0.10)` | `#36bffa` | `#7cd4fd` | `rgba(54,191,250,0.16)` |

> 深浅变体：明色 hover 用 `*-dark`（如 error hover `#b42318`）；暗色 hover 提亮一档（用 tint-text 色值）。MUI `palette.error.dark` 等槽位按此填充。

### 2.3 中性色 / 表面 / 文本 / 分隔

三阶层表面是双主题层级的骨架（P2 原则）：

| Token | 用途 | Light | Dark |
|---|---|---|---|
| `background.default` | 页面底、画布底 | `#f4f6f9` | `#0d1017` |
| `background.paper` | AppBar/Sidebar/面板/参数栏 | `#ffffff` | `#151922` |
| `background.elevated` | 节点卡/对话框/浮层/输入框底（暗色第三阶；明色=白+阴影） | `#ffffff` | `#1c212c` |
| `divider` | 常规 1px 边界 | `#e4e7ec` | `#262c38` |
| `border.strong` | 输入框/卡片 hover 边界（次级边框） | `#d0d5dd` | `#333d4e` |
| `text.primary` | 主文本 | `#101828`（对白 ~17:1） | `#f2f5f9`（对 paper ~14:1） |
| `text.secondary` | 次要文本/说明 | `#475467`（~7.5:1） | `#9aa4b8`（~7:1） |
| `text.disabled` | 禁用/占位 | `#98a2b3` | `#5b6474` |
| `action.hover`（叠加态底） | 列表 hover / 图标按钮 hover | `rgba(16,24,40,0.05)` | `rgba(242,245,249,0.06)` |
| `backdrop` | 对话框遮罩 | `rgba(16,24,40,0.50)` | `rgba(5,7,10,0.62)` |
| `focus ring` | 键盘焦点环 | `0 0 0 3px rgba(36,86,230,0.20)` | `0 0 0 3px rgba(92,141,255,0.32)` |
| `scrollbar.thumb` / `hover` | 滚动条 | `#c9d1de` / `#aab5c6` | `#333d4e` / `#46516a` |
| `disabled 底`（按钮禁用） | | `rgba(16,24,40,0.05)` + 文字 `#98a2b3` | `rgba(242,245,249,0.06)` + 文字 `#5b6474` |

主色叠加态 token（选中 tint，随模式换基色）：

| Token | Light | Dark | 用途 |
|---|---|---|---|
| `primary.a08`（浅叠加） | `rgba(36,86,230,0.08)` | `rgba(92,141,255,0.16)` | 导航选中底、text button hover |
| `primary.a12` | `rgba(36,86,230,0.12)` | `rgba(92,141,255,0.22)` | 选中项 hover 加深 |
| `primary.a24`（选中光环） | `rgba(36,86,230,0.18)` | `rgba(92,141,255,0.28)` | 节点卡选中外圈、focus ring |

### 2.4 React Flow 画布 token

核心工作区专项，暗色质量决定成败（详见 §6）：

| Token | 用途 | Light | Dark |
|---|---|---|---|
| `canvas.bg` | 画布底色 | `#f4f6f9` | `#0d1017` |
| `canvas.grid` | 网格点 | `#d5dae3` | `#2b3342` |
| `edge.default` | 连线 | `#8b93a7` | `#556079`（对画布底 3.0:1） |
| `edge.selected` | 选中/拖拽中连线（宽 2px） | `#2456e6` | `#5c8dff` |
| `handle.bg` / `handle.border` | 端口圆点 | `#ffffff` / `#8b93a7` | `#1c212c` / `#556079` |
| `node.bg` | 节点卡底 | `#ffffff` | `#1c212c` |
| `node.titlebar` | 节点标题条 | `rgba(16,24,40,0.03)` | `rgba(242,245,249,0.04)` |
| `node.border` / `node.border.selected` | 节点边框 | `#e4e7ec` / `#2456e6` | `#262c38` / `#5c8dff` |
| `node.ring` | 节点选中外圈 | `rgba(36,86,230,0.18)` | `rgba(92,141,255,0.28)` |
| `minimap.bg` / `minimap.mask` | 小地图底 / 视口遮罩 | `#ffffff` / `rgba(244,246,249,0.72)` | `#151922` / `rgba(13,16,23,0.72)` |
| `minimap.node.idle` | 小地图 idle 节点 | `#b1b1b7` | `#4d586e` |
| `controls.bg` / `controls.border` / `controls.icon` | 缩放控件 | `#ffffff` / `#e4e7ec` / `#475467` | `#1c212c` / `#262c38` / `#9aa4b8` |

MiniMap 运行状态色（`nodeColor` 回调用）：

| 状态 | Light | Dark |
|---|---|---|
| running | `#0ba5ec` | `#36bffa` |
| ok | `#039855` | `#47cd89` |
| error | `#d92d20` | `#f97066` |
| cancelled | `#dc6803` | `#fdb022` |
| idle | `#b1b1b7` | `#4d586e` |

---

## 3. CSS 变量命名方案与映射机制

### 3.1 命名规则

统一前缀 `--vs-*`，与品牌名对齐且避免冲突。分组：品牌 `--vs-primary*`/`--vs-secondary*`、语义 `--vs-error|warning|success|info`、表面 `--vs-bg-*`、文本 `--vs-text-*`、画布 `--vs-canvas-*|--vs-edge*|--vs-node*|--vs-minimap*|--vs-controls*`、形状 `--vs-radius-*`、阴影 `--vs-shadow-*`。

### 3.2 CSS 变量清单（双主题值）

| CSS 变量 | Light | Dark |
|---|---|---|
| `--vs-primary` | `#2456e6` | `#5c8dff` |
| `--vs-primary-hover` | `#1d48c2` | `#8fb2ff` |
| `--vs-primary-active` | `#1a3fae` | `#3f6ee8` |
| `--vs-primary-contrast` | `#ffffff` | `#0d1017` |
| `--vs-secondary` | `#7b4dd6` | `#a88fff` |
| `--vs-error` / `--vs-error-strong` | `#d92d20` / `#b42318` | `#f97066` / `#fda29b` |
| `--vs-warning` / `--vs-warning-strong` | `#dc6803` / `#b54708` | `#fdb022` / `#fec84b` |
| `--vs-success` / `--vs-success-strong` | `#039855` / `#067647` | `#47cd89` / `#75e0a7` |
| `--vs-info` / `--vs-info-strong` | `#0ba5ec` / `#026aa2` | `#36bffa` / `#7cd4fd` |
| `--vs-error-tint` 等 4 组 | tint-bg 值（§2.2） | 同左列暗色值 |
| `--vs-bg-default` | `#f4f6f9` | `#0d1017` |
| `--vs-bg-paper` | `#ffffff` | `#151922` |
| `--vs-bg-elevated` | `#ffffff` | `#1c212c` |
| `--vs-bg-hover` | `rgba(16,24,40,0.05)` | `rgba(242,245,249,0.06)` |
| `--vs-bg-selected` | `rgba(36,86,230,0.08)` | `rgba(92,141,255,0.16)` |
| `--vs-divider` | `#e4e7ec` | `#262c38` |
| `--vs-border-strong` | `#d0d5dd` | `#333d4e` |
| `--vs-text-primary` | `#101828` | `#f2f5f9` |
| `--vs-text-secondary` | `#475467` | `#9aa4b8` |
| `--vs-text-disabled` | `#98a2b3` | `#5b6474` |
| `--vs-backdrop` | `rgba(16,24,40,0.50)` | `rgba(5,7,10,0.62)` |
| `--vs-scrollbar-thumb` | `#c9d1de` | `#333d4e` |
| `--vs-canvas-bg` | `#f4f6f9` | `#0d1017` |
| `--vs-canvas-grid` | `#d5dae3` | `#2b3342` |
| `--vs-edge` | `#8b93a7` | `#556079` |
| `--vs-edge-selected` | `#2456e6` | `#5c8dff` |
| `--vs-handle-bg` / `--vs-handle-border` | `#ffffff` / `#8b93a7` | `#1c212c` / `#556079` |
| `--vs-node-bg` | `#ffffff` | `#1c212c` |
| `--vs-node-titlebar` | `rgba(16,24,40,0.03)` | `rgba(242,245,249,0.04)` |
| `--vs-node-border` | `#e4e7ec` | `#262c38` |
| `--vs-node-border-selected` | `#2456e6` | `#5c8dff` |
| `--vs-node-ring` | `rgba(36,86,230,0.18)` | `rgba(92,141,255,0.28)` |
| `--vs-minimap-bg` / `--vs-minimap-mask` | `#ffffff` / `rgba(244,246,249,0.72)` | `#151922` / `rgba(13,16,23,0.72)` |
| `--vs-controls-bg` / `--vs-controls-border` / `--vs-controls-icon` | `#ffffff` / `#e4e7ec` / `#475467` | `#1c212c` / `#262c38` / `#9aa4b8` |
| `--vs-radius-sm` / `md` / `lg` / `xl` | `6px` / `8px` / `12px` / `16px` | 同左 |
| `--vs-shadow-1` / `2` / `3` | 见 §4.2 | 见 §4.2 |

注入方式：`:root`（默认=浅色）+ `:root[data-vs-theme='dark']`（暗色覆盖块），两份常驻 document；同时在 `:root` 声明 `color-scheme: light`，在 dark 块声明 `color-scheme: dark`（原生滚动条/表单控件跟随）。

### 3.3 单一来源机制（tokens.ts → MUI + CSS 变量）

```
src/app/tokens.ts（新增，唯一视觉来源）
  ├─ vsTokens.light / vsTokens.dark：Record<string, string>，键即 CSS 变量名
  ├─ vsCssVars(mode)：把 tokens 序列化为 CSSProperties（供 MuiCssBaseline 注入）
  └─ vsPalette(mode)：派生 MUI palette（primary/semantic/background/divider/text）+ 扩展槽 palette.vs（画布色）

src/app/theme.ts（改造）
  ├─ createVsTheme(mode) = createTheme({ palette: vsPalette(mode), typography, shape, shadows, components })
  ├─ MuiCssBaseline.styleOverrides 注入两份变量块：
  │    ':root': vsCssVars('light'),
  │    "[data-vs-theme='dark']": vsCssVars('dark'),
  └─ module augmentation：Palette/PaletteOptions 增加 vs: { canvasGrid, edge, edgeSelected, nodeRing, minimapNode, ... }
```

**组件引用分两条路径（关键工程决策）：**

1. **React 组件 props → 具体值**：SVG presentation attribute 与 `Background` 的 pattern `fill`、edge `style.stroke`、MiniMap `nodeColor` **不解析 `var()`**。这些位置用 `useTheme().palette.vs.*` 取当前模式下的具体 hex（如 `FlowCanvas` 的 `Background color={theme.palette.vs.canvasGrid}`、`defaultEdgeOptions style.stroke = theme.palette.vs.edge`）。
2. **纯 CSS（sx 之外的选择器覆写）→ `var(--vs-*)`**：滚动条（MuiCssBaseline）、React Flow 控件覆写（`.react-flow__controls-button`、`.react-flow__handle`、`.react-flow__attribution` 等写在全局 stylesheet 或 CssBaseline）、以及任何非 MUI 的自定义样式。CSS 变量随 `data-vs-theme` 自动切换，无需重渲染。

切换机制：`settingsStore.themeMode: 'light' | 'dark' | 'system'`（zustand persist，首帧前 hydrate，无白闪；归属与 'system' 解析逻辑以 02-ux-i18n-spec.md §2.5 为准）→ ThemeProvider 按 mode 重建 theme（useMemo）→ `useEffect` 写 `document.documentElement.dataset.vsTheme = resolvedMode`。本期 UI 暴露 light/dark 二态切换，'system' 由后续版本暴露入口。

### 3.4 MUI ↔ CSS 变量映射表（核心段）

| MUI palette 槽位 | 来源 token |
|---|---|
| `palette.primary.main/light/dark/contrastText` | `--vs-primary` / `-hover` / `-active` / `-contrast` |
| `palette.error/warning/success/info.main` | `--vs-*` 同名 |
| `palette.*.dark`（明色 hover） / `palette.*.light` | `--vs-*-strong` / tint-text |
| `palette.background.default/paper` | `--vs-bg-default` / `--vs-bg-paper` |
| `palette.divider` | `--vs-divider` |
| `palette.text.primary/secondary/disabled` | `--vs-text-*` |
| `palette.vs.*`（扩展槽） | 全部画布 token |

sx 内叠加态写法示例：`bgcolor: 'var(--vs-bg-selected)'` 或 `bgcolor: (t) => t.palette.vs.nodeRing`——两种都合法，同一来源。

### 3.5 现有硬编码迁移清单（供 Phase 3 执行）

| 位置 | 现值 | 迁移到 |
|---|---|---|
| `FlowCanvas.tsx` defaultEdgeOptions | `stroke: '#8b93a7'` | `theme.palette.vs.edge`（选中态补 `edgeSelected` + width 2） |
| `FlowCanvas.tsx` `<Background>` | `color="#d5dae3"` | `theme.palette.vs.canvasGrid`；容器底色加 `--vs-canvas-bg` |
| `FlowCanvas.tsx` MiniMap `nodeColor` | 5 组 hex | `theme.palette.vs.minimapNode[status]`（双主题各 5 值，§2.4） |
| `NodeCard.tsx` 选中 boxShadow | `rgba(36,86,230,0.18)` | `--vs-node-ring` |
| `NodeCard.tsx` 标题条 | `rgba(36,86,230,0.08)` / `rgba(16,24,40,0.03)` | `--vs-bg-selected` / `--vs-node-titlebar` |
| `theme.ts` 滚动条 | `#c3cad6` / `#a6b0c0` | `var(--vs-scrollbar-thumb)` / hover 提亮档 |
| `Sidebar.tsx` active 实底主色 | `bgcolor: primary.main` | tint 方案（§5.2） |

---

## 4. 圆角 / 阴影 / 字体层级

### 4.1 圆角阶梯（`shape.borderRadius` 保持 8 为基准）

| 档 | px | MUI 写法 | 应用 |
|---|---|---|---|
| sm | 6 | `borderRadius: 0.75` | Tooltip、小标签、端口点 |
| md | 8 | 默认 `shape.borderRadius` | Button、TextField、Chip（方形变体）、ListItemButton 可选 |
| lg | 12 | `borderRadius: 1.5` | Card、ProjectCard、NodeCard、ParamPanel、MiniMap、ToolPalette、Sidebar 导航项 |
| xl | 16 | `borderRadius: 2` | Dialog、Lightbox 外壳 |
| full | 999 | `borderRadius: 999` | 状态 Chip（stadium）、头像 |

### 4.2 阴影（三档，双主题差异化）

| 档 | Light | Dark | 应用 |
|---|---|---|---|
| shadow-1 | `0 1px 2px rgba(16,24,40,0.06), 0 1px 3px rgba(16,24,40,0.10)` | `none`（层级交给 `node.border` + 表面色阶） | 卡片静置 |
| shadow-2 | `0 3px 6px -2px rgba(16,24,40,0.10), 0 2px 4px -2px rgba(16,24,40,0.06)` | `0 4px 12px rgba(0,0,0,0.35)` | hover 提升、浮层、画布 Toolbar |
| shadow-3 | `0 12px 20px -6px rgba(16,24,40,0.14), 0 4px 8px -4px rgba(16,24,40,0.08)` | `0 16px 32px rgba(0,0,0,0.50)` | Dialog/Popover/Lightbox |

暗色策略：静置态零阴影，靠 `#151922 → #1c212c` 表面阶 + 1px `#262c38` 边界；阴影仅保留给「真正悬浮」的元素（对话框/拖拽中的节点卡）。暗色下拖拽节点可临时加 shadow-2 增强抓取感。

### 4.3 字体层级（沿用现紧凑阶梯，仅补行高与用途映射）

| Variant | size/line-height | weight | 用途 |
|---|---|---|---|
| h1 | 28/36 | 600 | 页面级标题（ rare） |
| h2 | 24/32 | 600 | 对话框大标题 |
| h3 | 20/28 | 600 | 区块标题 |
| h4 | 18/26 | 600 | AppBar 应用名、面板标题、Dialog title |
| subtitle1 | 15/22 | 400 | 强调正文 |
| body1 | 15/22 | 400 | 导航项、正文 |
| body2 | 14/20 | 400 | 表单标签、列表副文 |
| caption | 12/16 | 400 | 状态徽标、耗时、版本号 |
| button | 14/20 | 500 | 按钮（`textTransform: none` 保持） |

- 字体栈不变：`FONT_STACK`（PingFang SC → Microsoft YaHei → Noto Sans SC）；数字/坐标/耗时建议 `MONO_FONT_STACK` + `fontVariantNumeric: 'tabular-nums'`（MiniMap 旁统计、ParamPanel 数值输入、NodeCard 耗时）。
- 全局不使用 `letterSpacing`（中文场景不适用）；禁用 400 以下的细字重。

---

## 5. 组件视觉要点（双主题）

### 5.1 AppBar（56px 冻结）

- 底 `--vs-bg-paper`，下边界 1px `--vs-divider`，无阴影；
- 状态徽标 Chip 改 **tint 风格**：6px 状态圆点（`--vs-success` 等）+ 12px 文字（tint-text），底 tint，无边框；暗色自动用 a16 底 + 提亮字；
- 应用名 h4 600，图标 `--vs-primary`；
- 暗色下 AppBar 与页面底（`#0d1017`）靠 `#151922` 表面阶 + divider 区分。

### 5.2 Sidebar / 导航高亮态

- 底 `--vs-bg-paper`，右边界 1px `--vs-divider`；
- 导航项：高 40px，radius lg(12)，水平内距 12，图标 20px 与文字间距 12；
- **选中态（改自现实底主色 → tint 方案）**：底 `--vs-bg-selected`（light `rgba(36,86,230,0.08)` / dark `rgba(92,141,255,0.16)`），文字与图标 `--vs-primary`；不再用 `primary.main` 实底；
- hover（未选中）：底 `--vs-bg-hover`；选中项 hover：底 `--vs-bg-selected` 加深档（a12）；
- 键盘焦点：`--vs-focus-ring`（3px 主色环，offset 0）；
- 版本号 caption + `--vs-text-disabled`。

### 5.3 卡片 hover 提升（ProjectCard / ThumbCell 等）

- transition：`transform 150ms cubic-bezier(0.2, 0, 0, 1), box-shadow 150ms, border-color 150ms`；
- hover：`translateY(-2px)` + shadow-1→shadow-2 + 边框 `--vs-divider → --vs-border-strong`；
- 暗色：同样 `translateY(-2px)`，阴影不动（弱），改为底 `paper → elevated` + 边框 `divider → border-strong` 表达浮起；
- 禁用 200ms+ 的迟滞动画与 scale 缩放。

### 5.4 Chip

- 默认（筛选/元信息）：outlined → 改为「无底色 + 1px `--vs-border-strong` + `--vs-text-secondary`」，高 24，radius full，字号 12；
- 状态 Chip（运行/成功/失败）：tint 风格（§2.2 表），禁止实底白字；
- 可删除 Chip：关闭图标 16px，hover `--vs-bg-hover`。

### 5.5 按钮

| 状态 | contained primary (Light) | contained primary (Dark) |
|---|---|---|
| 默认 | 底 `#2456e6`，字 `#fff` | 底 `#5c8dff`，字 `#0d1017` |
| hover | `#1d48c2` | `#8fb2ff` |
| active | `#1a3fae` | `#3f6ee8` |
| focusVisible | focus-ring | focus-ring |
| disabled | 底 `rgba(16,24,40,0.05)` 字 `#98a2b3` | 底 `rgba(242,245,249,0.06)` 字 `#5b6474` |

- text/outlined 按钮：文字 `--vs-primary`，hover 底 `--vs-bg-selected`（primary.a08）；中性 text 按钮（取消/次要）文字 `--vs-text-secondary`，hover 底 `--vs-bg-hover`；
- 危险按钮（删除项目等）：contained 用 `--vs-error`，暗色 hover 提亮；
- 图标按钮统一 36px 命中区，圆角 md。

### 5.6 对话框 / 浮层

- radius xl(16)，内距 24，标题 h4，actions 右对齐 gap 8；
- Light：底 `#ffffff` + shadow-3；Dark：底 `--vs-bg-elevated(#1c212c)` + 1px `--vs-divider` + shadow-3；
- 遮罩 `--vs-backdrop`（不叠加 blur，保持低噪声）；
- 入场：`scale 0.98 → 1` + fade，180ms ease-out；
- ConfirmDialog 危险操作主按钮用 `--vs-error`。

### 5.7 Tooltip

- Light：底 `#101828`，字 `#f2f5f9`，radius sm(6)，字号 12（caption）；
- Dark：底 `#262c38`，字 `#f2f5f9`，1px 边框 `--vs-border-strong`；
- 保持全局 `arrow: true` 默认。

### 5.8 输入框（TextField，全局 size small 保持）

- 底：Light `#ffffff` / Dark `--vs-bg-elevated(#1c212c)`；
- 边框 1px：默认 `--vs-border-strong`，hover 加深，focus `--vs-primary` + focus-ring；
- label/辅助文字：body2 / caption，`--vs-text-secondary`。

---

## 6. React Flow 画布专项

核心工作区。原则：**画布底最深（`bg.default`），节点卡用 elevated 阶浮起，连线中对比，选中态用品牌蓝唯一高亮**。

### 6.1 双主题对照速查

| 元素 | Light | Dark |
|---|---|---|
| 画布底 | `#f4f6f9` | `#0d1017` |
| 网格点（gap 18, size 1） | `#d5dae3` | `#2b3342` |
| 连线（1.6px） | `#8b93a7` | `#556079` |
| 选中/拖拽连线（2px） | `#2456e6` | `#5c8dff` |
| 节点卡底 / 标题条 | `#ffffff` / `rgba(16,24,40,0.03)` | `#1c212c` / `rgba(242,245,249,0.04)` |
| 节点边框 / 选中 | `#e4e7ec` / `#2456e6` + ring `rgba(36,86,230,0.18)` | `#262c38` / `#5c8dff` + ring `rgba(92,141,255,0.28)` |
| 端口 Handle | 底 `#ffffff` 边 `#8b93a7` | 底 `#1c212c` 边 `#556079`；hover 边变 `--vs-edge-selected` |
| MiniMap | 底 `#ffffff` 边 `#e4e7ec` radius 8；遮罩 `rgba(244,246,249,0.72)` | 底 `#151922` 边 `#262c38`；遮罩 `rgba(13,16,23,0.72)` |
| Controls 按钮 | 底 `#ffffff` 边 `#e4e7ec` 图标 `#475467` | 底 `#1c212c` 边 `#262c38` 图标 `#9aa4b8` |

### 6.2 关键实现要点

1. **网格点**：`Background` 的 `gap={18} size={1}` 保持；`color` 从 `theme.palette.vs.canvasGrid` 取。暗色点色 `#2b3342` 刻意低对比——网格是背景纹理不是信息。
2. **连线**：`defaultEdgeOptions.style.stroke` 取 `palette.vs.edge`；`onEdgeClick` 选中态给 `edgeSelected` + `strokeWidth: 2`（React Flow 内部维护 selected 边，可在 CSS `.react-flow__edge.selected .react-flow__edge-path { stroke: var(--vs-edge-selected); stroke-width: 2; }` 兜底）；拖拽连线 `connectionLineComponent` 或默认样式同步 `--vs-edge-selected`。
3. **节点卡选中态**：现 `boxShadow: '0 0 0 2px rgba(36,86,230,0.18), …'` 迁移为 `0 0 0 2px var(--vs-node-ring), var(--vs-shadow-1)`；边框 `borderColor: selected ? 'var(--vs-node-border-selected)' : 'var(--vs-node-border)'`。拖拽中（React Flow `dragging` class）加 shadow-2。
4. **Handle**：React Flow 默认样式需覆写：`.react-flow__handle { background: var(--vs-handle-bg); border-color: var(--vs-handle-border); width/height: 10px; border-width: 2px; }`，连接悬停 `.connectingfrom/.connectingto` 或 `.connectablestart/.connectableend` 时 border 变 `--vs-edge-selected`。端口标签（图像/模板/输出）用 caption + `--vs-text-secondary`。
5. **MiniMap**：底与遮罩走 token；状态色按 §2.4 双主题表（`nodeColor` 回调读 `palette.vs.minimapNode`）。radius 8、1px 边框。暗色下 MiniMap 与画布底只有一阶差（`#151922` vs `#0d1017`），靠边框区分。
6. **Controls**：`.react-flow__controls-button { background: var(--vs-controls-bg); border-color: var(--vs-controls-border); color: var(--vs-controls-icon); border-radius: 0; }` 容器整体 radius md + overflow hidden + shadow-2；`showInteractive={false}` 保持。
7. **ParamPanel / ToolPalette / Toolbar**：
   - ParamPanel：底 `--vs-bg-paper`，左边界 1px divider，输入控件按 §5.8；分区标题 caption + `--vs-text-disabled` + 上下距 16；
   - ToolPalette（画布左浮层）：底 `--vs-bg-paper`，radius lg(12)，border divider，shadow-2；工具项 hover `--vs-bg-hover`，radius md；
   - Toolbar（画布顶浮层）：同 ToolPalette，radius md(8)，高 40，图标按钮 32px。
8. **标注工作台画布（AnnotateCanvas）**：图像视口底同样 `--vs-canvas-bg`；标注框线色用 `--vs-primary`（默认）与语义色（校验错误 error）；选中框 ring 同节点规范。图像本身不随主题变色（不做 CSS filter）。
9. **画布空态**：EmptyState 图标与文字 `--vs-text-disabled`，操作按钮用 text 变体。

---

## 7. 落地检查清单（Phase 3 验收用）

- [ ] `tokens.ts` 存在且为唯一 hex/rgba 来源，`grep -r "#[0-9a-fA-F]{6}" src/` 仅命中 tokens.ts 与 reactflow/dist；
- [ ] `theme.ts` 改为 `createVsTheme('light'|'dark')`，palette 扩展槽 `palette.vs` 有 module augmentation 类型；
- [ ] `:root` 与 `:root[data-vs-theme='dark']` 两份 CSS 变量注入，`color-scheme` 正确；
- [ ] FlowCanvas/NodeCard/MiniMap/滚动条硬编码清零（§3.5 清单逐项）；
- [ ] Sidebar 选中态为 tint 方案；AppBar 状态 Chip 为 tint 风格；
- [ ] 暗色画布：网格点可见但克制、连线 ≥3:1、节点卡三阶层正确、MiniMap/Controls 已主题化；
- [ ] 明暗切换无闪烁（CSS 变量常驻 + theme useMemo 同步重建）；
- [ ] Tailwind 类只出现布局语义（flex/grid/间距），无颜色/圆角/阴影原子类；
- [ ] 文本对比度抽查：dark `text.secondary #9aa4b8` on paper ≥ 7:1，primary 按钮 contrastText 两模式 ≥ 4.5:1。
