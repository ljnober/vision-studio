/**
 * MUI 全局主题（T02 基础上双主题化改造，01-visual-design-spec.md §3.3）。
 * 分工红线：视觉主题（颜色/圆角/字体/阴影）走本文件 + sx；
 * 布局间距/排列用 Tailwind 原子类；禁止两者对同一属性重复声明。
 *
 * 工厂签名 createVsTheme(mode)：palette/阴影全部由 shared/theme/tokens.ts 派生
 * （token 单一来源，本文件不再出现 hex/rgba）；typography/shape/组件覆写保持
 * 既有结构，滚动条/Tooltip/Backdrop 等按 01 §3.3 两条引用路径双主题化：
 * - 纯 CSS 选择器覆写 → var(--vs-*)（随 data-vs-theme 自动切换）；
 * - React props / SVG 属性位 → useTheme().palette.vs.*（JS 取具体 hex）。
 */
import { createTheme } from '@mui/material/styles';
import { applyCssVariables, TOKENS } from '@shared/theme/tokens';
import { vsPalette } from '@shared/theme/vsPalette';
import type { VsCanvasColors } from '@shared/theme/vsPalette';

/** 中文优先字体栈（PingFang SC / Microsoft YaHei / Noto Sans SC）。 */
export const FONT_STACK =
  '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Helvetica Neue", Arial, system-ui, sans-serif';

/** 等宽字体栈（预览图层坐标/统计数字展示用）。 */
export const MONO_FONT_STACK =
  '"JetBrains Mono", "Cascadia Code", Consolas, "Courier New", monospace';

/** 阴影档位（token 化，theme.shadows 三档 + 余档复用 shadow-3）。 */
function buildShadows(mode: 'light' | 'dark'): import('@mui/material/styles').Shadows {
  const tk = vsPalette(mode).vs as VsCanvasColors;
  const s1 = tk.shadow1;
  const s2 = tk.shadow2;
  const s3 = tk.shadow3;
  return [
    'none',
    s1, // shadows[1]
    s2, // shadows[2]
    s3, // shadows[3]
    s3, s3, s3, s3, s3, s3, s3, s3, s3, s3, s3, s3, s3, s3, s3, s3, s3, s3, s3, s3, s3,
  ] as import('@mui/material/styles').Shadows;
}

/**
 * 双主题工厂：App ThemeManager 按 settingsStore.themeMode 解析出的模式调用，
 * useMemo 缓存（模式不变不重建）；模式切换时 palette 与 --vs-* 变量整组换源。
 */
export function createVsTheme(mode: 'light' | 'dark') {
  return createTheme({
    palette: vsPalette(mode),
    typography: {
      fontFamily: FONT_STACK,
      button: { textTransform: 'none', fontWeight: 500 },
      h1: { fontSize: '1.75rem', fontWeight: 600 },
      h2: { fontSize: '1.5rem', fontWeight: 600 },
      h3: { fontSize: '1.25rem', fontWeight: 600 },
      h4: { fontSize: '1.125rem', fontWeight: 600 },
      subtitle1: { fontSize: '0.9375rem' },
      subtitle2: { fontSize: '0.875rem' },
      body1: { fontSize: '0.9375rem' },
      body2: { fontSize: '0.875rem' },
      caption: { fontSize: '0.75rem' },
    },
    shape: { borderRadius: 8 },
    shadows: buildShadows(mode),
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          /* Tailwind Preflight 关闭场景下兜底的滚动条样式，全局唯一来源。
             色值走 --vs-scrollbar-*（01 §3.5 迁移项），随主题自动切换。 */
          '*::-webkit-scrollbar': { width: 8, height: 8 },
          '*::-webkit-scrollbar-thumb': {
            background: 'var(--vs-scrollbar-thumb)',
            borderRadius: 4,
          },
          '*::-webkit-scrollbar-thumb:hover': { background: 'var(--vs-scrollbar-thumb-hover)' },
          '*::-webkit-scrollbar-track': { background: 'transparent' },
        },
      },
      MuiButton: { defaultProps: { disableElevation: true } },
      MuiTextField: { defaultProps: { size: 'small' } },
      MuiTooltip: {
        defaultProps: { arrow: true },
        styleOverrides: {
          tooltip: {
            // Tooltip 配色走 token（01 §5.7）；纯 CSS 位可用 var()，但 MUI 组件覆写
            // 随 theme 实例重建，直接取派生值等价且少一层变量解析。
            backgroundColor: TOKENS[mode]['tooltip-bg'],
            color: TOKENS[mode]['tooltip-text'],
            borderRadius: 6,
            fontSize: '0.75rem',
            ...(mode === 'dark'
              ? { border: '1px solid var(--vs-border-strong)' }
              : {}),
          },
        },
      },
      MuiBackdrop: {
        styleOverrides: {
          root: { backgroundColor: 'var(--vs-backdrop)' },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            ...(mode === 'dark'
              ? { border: '1px solid var(--vs-divider)' }
              : {}),
          },
        },
      },
      MuiSnackbar: {
        defaultProps: {
          anchorOrigin: { vertical: 'bottom', horizontal: 'center' },
        },
      },
    },
  });
}

/* applyCssVariables 由 App ThemeManager 的 effect 调用（保持与 data-vs-theme 同步）；
   此处再导出仅为兼容既有引用路径写法，供 App.tsx 单点消费。 */
export { applyCssVariables };
