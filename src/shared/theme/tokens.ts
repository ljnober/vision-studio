/**
 * 视觉 token 单一来源（01-visual-design-spec.md §3，P5 原则）。
 * 全工程的 hex/rgba 唯一出处；同时派生：
 * 1. --vs-* CSS 变量（applyCssVariables 注入 documentElement，随 data-vs-theme 切换）；
 * 2. MUI theme palette（src/app/theme.ts 的 createVsTheme 消费 vsPalette）。
 * 组件内禁止硬编码 hex/rgba（sx 用 theme/CSS 变量；SVG 属性位用 JS 取 token 值传 hex）。
 */
import type { VsCanvasColors } from './vsPalette';

/** 主题模式（与 settingsStore.themeMode 的解析结果一致，二态）。 */
export type VsMode = 'light' | 'dark';

/** tokens 记录：键即 CSS 变量名（--vs- 前缀省略），值恒为字符串。 */
type TokenRecord = Record<string, string>;

/* ── 品牌色（01 §2.1） ─────────────────────────────────────────── */
const brandLight: TokenRecord = {
  'primary': '#2456e6',
  'primary-hover': '#4d78ec',
  'primary-active': '#1d48c2',
  'primary-contrast': '#ffffff',
  'secondary': '#7b4dd6',
  'secondary-light': '#9268e0',
  'secondary-dark': '#6539bd',
  'secondary-contrast': '#ffffff',
};
const brandDark: TokenRecord = {
  'primary': '#5c8dff',
  'primary-hover': '#8fb2ff',
  'primary-active': '#3f6ee8',
  'primary-contrast': '#0d1017',
  'secondary': '#a88fff',
  'secondary-light': '#bfa7ff',
  'secondary-dark': '#8a66e8',
  'secondary-contrast': '#14101f',
};

/* ── 语义色（含 tint 组合，01 §2.2） ───────────────────────────── */
const semanticLight: TokenRecord = {
  'error': '#d92d20',
  'error-strong': '#b42318',
  'error-tint': 'rgba(217,45,32,0.08)',
  'warning': '#dc6803',
  'warning-strong': '#b54708',
  'warning-tint': 'rgba(220,104,3,0.10)',
  'success': '#039855',
  'success-strong': '#067647',
  'success-tint': 'rgba(3,152,85,0.10)',
  'info': '#0ba5ec',
  'info-strong': '#026aa2',
  'info-tint': 'rgba(11,165,236,0.10)',
};
const semanticDark: TokenRecord = {
  'error': '#f97066',
  'error-strong': '#fda29b',
  'error-tint': 'rgba(249,112,102,0.16)',
  'warning': '#fdb022',
  'warning-strong': '#fec84b',
  'warning-tint': 'rgba(253,176,34,0.16)',
  'success': '#47cd89',
  'success-strong': '#75e0a7',
  'success-tint': 'rgba(71,205,137,0.16)',
  'info': '#36bffa',
  'info-strong': '#7cd4fd',
  'info-tint': 'rgba(54,191,250,0.16)',
};

/* ── 表面 / 文本 / 分隔（01 §2.3） ─────────────────────────────── */
const surfaceLight: TokenRecord = {
  'bg-default': '#f4f6f9',
  'bg-paper': '#ffffff',
  'bg-elevated': '#ffffff',
  'bg-hover': 'rgba(16,24,40,0.05)',
  'bg-selected': 'rgba(36,86,230,0.08)',
  'bg-selected-strong': 'rgba(36,86,230,0.12)',
  'divider': '#e4e7ec',
  'border-strong': '#d0d5dd',
  'text-primary': '#101828',
  'text-secondary': '#475467',
  'text-disabled': '#98a2b3',
  'backdrop': 'rgba(16,24,40,0.50)',
  'scrollbar-thumb': '#c9d1de',
  'scrollbar-thumb-hover': '#aab5c6',
};
const surfaceDark: TokenRecord = {
  'bg-default': '#0d1017',
  'bg-paper': '#151922',
  'bg-elevated': '#1c212c',
  'bg-hover': 'rgba(242,245,249,0.06)',
  'bg-selected': 'rgba(92,141,255,0.16)',
  'bg-selected-strong': 'rgba(92,141,255,0.22)',
  'divider': '#262c38',
  'border-strong': '#333d4e',
  'text-primary': '#f2f5f9',
  'text-secondary': '#9aa4b8',
  'text-disabled': '#5b6474',
  'backdrop': 'rgba(5,7,10,0.62)',
  'scrollbar-thumb': '#333d4e',
  'scrollbar-thumb-hover': '#46516a',
};

/* ── 主色叠加态（01 §2.3 选中 tint / 光环） ────────────────────── */
const primaryAlphaLight: TokenRecord = {
  'primary-a08': 'rgba(36,86,230,0.08)',
  'primary-a12': 'rgba(36,86,230,0.12)',
  'primary-a24': 'rgba(36,86,230,0.18)',
  'focus-ring': '0 0 0 3px rgba(36,86,230,0.20)',
};
const primaryAlphaDark: TokenRecord = {
  'primary-a08': 'rgba(92,141,255,0.16)',
  'primary-a12': 'rgba(92,141,255,0.22)',
  'primary-a24': 'rgba(92,141,255,0.28)',
  'focus-ring': '0 0 0 3px rgba(92,141,255,0.32)',
};

/* ── React Flow 画布（01 §2.4 / §6.1） ────────────────────────── */
const canvasLight: TokenRecord = {
  'canvas-bg': '#f4f6f9',
  'canvas-grid': '#d5dae3',
  'edge': '#8b93a7',
  'edge-selected': '#2456e6',
  'handle-bg': '#ffffff',
  'handle-border': '#8b93a7',
  'node-bg': '#ffffff',
  'node-titlebar': 'rgba(16,24,40,0.03)',
  'node-border': '#e4e7ec',
  'node-border-selected': '#2456e6',
  'node-ring': 'rgba(36,86,230,0.18)',
  'minimap-bg': '#ffffff',
  'minimap-mask': 'rgba(244,246,249,0.72)',
  'minimap-node-idle': '#b1b1b7',
  'minimap-node-running': '#0ba5ec',
  'minimap-node-ok': '#039855',
  'minimap-node-error': '#d92d20',
  'minimap-node-cancelled': '#dc6803',
  'controls-bg': '#ffffff',
  'controls-border': '#e4e7ec',
  'controls-icon': '#475467',
};
const canvasDark: TokenRecord = {
  'canvas-bg': '#0d1017',
  'canvas-grid': '#2b3342',
  'edge': '#556079',
  'edge-selected': '#5c8dff',
  'handle-bg': '#1c212c',
  'handle-border': '#556079',
  'node-bg': '#1c212c',
  'node-titlebar': 'rgba(242,245,249,0.04)',
  'node-border': '#262c38',
  'node-border-selected': '#5c8dff',
  'node-ring': 'rgba(92,141,255,0.28)',
  'minimap-bg': '#151922',
  'minimap-mask': 'rgba(13,16,23,0.72)',
  'minimap-node-idle': '#4d586e',
  'minimap-node-running': '#36bffa',
  'minimap-node-ok': '#47cd89',
  'minimap-node-error': '#f97066',
  'minimap-node-cancelled': '#fdb022',
  'controls-bg': '#1c212c',
  'controls-border': '#262c38',
  'controls-icon': '#9aa4b8',
};

/* ── 圆角 / 阴影（01 §4.1 / §4.2，双主题差异化） ───────────────── */
const radius: TokenRecord = {
  'radius-sm': '6px',
  'radius-md': '8px',
  'radius-lg': '12px',
  'radius-xl': '16px',
  'radius-full': '999px',
};
const shadowsLight: TokenRecord = {
  'shadow-1': '0 1px 2px rgba(16,24,40,0.06), 0 1px 3px rgba(16,24,40,0.10)',
  'shadow-2': '0 3px 6px -2px rgba(16,24,40,0.10), 0 2px 4px -2px rgba(16,24,40,0.06)',
  'shadow-3': '0 12px 20px -6px rgba(16,24,40,0.14), 0 4px 8px -4px rgba(16,24,40,0.08)',
};
const shadowsDark: TokenRecord = {
  'shadow-1': 'none', // 暗色静置零阴影：层级交给表面色阶 + 1px 边界（01 §4.2）
  'shadow-2': '0 4px 12px rgba(0,0,0,0.35)',
  'shadow-3': '0 16px 32px rgba(0,0,0,0.50)',
};

/* ── Tooltip / 观图区 / 图像叠加（01 §5.7 / §6.2 要点 8） ─────────── */
const tooltipLight: TokenRecord = {
  // Tooltip：light 深底浅字（§5.7）
  'tooltip-bg': '#101828',
  'tooltip-text': '#f2f5f9',
};
const tooltipDark: TokenRecord = {
  'tooltip-bg': '#262c38',
  'tooltip-text': '#f2f5f9',
};

const viewerLight: TokenRecord = {
  // 观图区（灯箱/预览底）与图像叠加层配色：绘制在图像之上，**主题无关**（不随界面主题
  // 变色，与「图像本身不随主题变色」同一逻辑，01 §6.2 要点 8），双主题值一致。
  'viewer-bg': '#101828',
  'overlay-halo': '#ffffff', // 检测框/顶点标注的文字描边（图像上白晕）
  'canvas-placeholder': '#8a93a6', // 标注画布无图占位文字
};
const viewerDark: TokenRecord = {
  'viewer-bg': '#101828',
  'overlay-halo': '#ffffff',
  'canvas-placeholder': '#8a93a6',
};

/**
 * 图像叠加/标注的类别配色表（label → 稳定哈希取色；Canvas2D/SVG 直接消费）。
 * 数据可视化色：绘制在图像之上，主题无关（双主题同值），故为独立常量数组而非 token 键。
 */
export const OVERLAY_LABEL_COLORS: readonly string[] = [
  '#2456e6',
  '#d32f2f',
  '#2e7d32',
  '#ed6c02',
  '#7b4dd6',
  '#00838f',
];

/** 浅色 token 全集。 */
export const lightTokens: TokenRecord = {
  ...brandLight,
  ...semanticLight,
  ...surfaceLight,
  ...primaryAlphaLight,
  ...canvasLight,
  ...radius,
  ...shadowsLight,
  ...tooltipLight,
  ...viewerLight,
};

/** 深色 token 全集（与浅色同构，键完全一致）。 */
export const darkTokens: TokenRecord = {
  ...brandDark,
  ...semanticDark,
  ...surfaceDark,
  ...primaryAlphaDark,
  ...canvasDark,
  ...radius,
  ...shadowsDark,
  ...tooltipDark,
  ...viewerDark,
};

/** 模式 → token 表。 */
export const TOKENS: Record<VsMode, TokenRecord> = {
  light: lightTokens,
  dark: darkTokens,
};

/**
 * 把指定模式的 token 注入 documentElement 的 style 内联变量（--vs-*）。
 * 方式：JS setProperty（01 §3.3 两种合法方式之一）。
 * 调用时机：App ThemeManager 的 useEffect（mode 变化时）——变量整组切换，CSS 侧自动跟随。
 * 同时维护 color-scheme：原生滚动条/表单控件随主题切换（01 §3.2）。
 */
export function applyCssVariables(mode: VsMode): void {
  const tokens = TOKENS[mode];
  const rootStyle = document.documentElement.style;
  for (const [key, value] of Object.entries(tokens)) {
    rootStyle.setProperty(`--vs-${key}`, value);
  }
  rootStyle.colorScheme = mode;
}

/** 读单个 token 的具体值（SVG presentation attribute 等不解析 var() 的位置用）。 */
export function vsToken(mode: VsMode, key: string): string {
  return TOKENS[mode][key] ?? '';
}

/** 画布 token 的类型化视图（vsPalette 扩展槽，类型从 vsPalette 再导出便于单点引用）。 */
export type { VsCanvasColors };
