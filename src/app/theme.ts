/**
 * MUI 全局主题（T02，ARCHITECTURE.md 1.3 / 共享知识第 9 条）。
 * 分工红线：视觉主题（颜色/圆角/字体/阴影）走本文件 + sx；
 * 布局间距/排列用 Tailwind 原子类；禁止两者对同一属性重复声明。
 */
import { createTheme } from '@mui/material/styles';

/** 中文优先字体栈（PingFang SC / Microsoft YaHei / Noto Sans SC）。 */
export const FONT_STACK =
  '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Helvetica Neue", Arial, system-ui, sans-serif';

/** 等宽字体栈（预览图层坐标/统计数字展示用）。 */
export const MONO_FONT_STACK =
  '"JetBrains Mono", "Cascadia Code", Consolas, "Courier New", monospace';

/** 应用主色：工业蓝（视觉工作台基调）。 */
const PRIMARY_MAIN = '#2456e6';

/**
 * 全局 MUI 主题单例：
 * - palette：主色 + 语义色，浅色模式；
 * - typography：中文栈 + 紧凑层级（桌面工具类应用）；
 * - shape/shadow：小圆角低阴影，接近 IDE 风格；
 * - 组件覆写：按钮禁大写、Snackbar 默认定位（ToastHost 复用）。
 */
export const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: PRIMARY_MAIN },
    secondary: { main: '#7b4dd6' },
    error: { main: '#d32f2f' },
    warning: { main: '#ed6c02' },
    success: { main: '#2e7d32' },
    info: { main: '#0288d1' },
    background: { default: '#f4f6f9', paper: '#ffffff' },
    divider: '#e2e6ee',
    text: { primary: '#1c211f', secondary: '#616161' },
  },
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
  shadows: [
    'none',
    '0px 1px 2px rgba(16,24,40,0.06), 0px 1px 3px rgba(16,24,40,0.10)',
    '0px 2px 4px rgba(16,24,40,0.08), 0px 2px 6px rgba(16,24,40,0.10)',
    ...Array.from({ length: 22 }, () => '0px 4px 10px rgba(16,24,40,0.10)') as unknown as string,
  ] as import('@mui/material/styles').Shadows,
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        /* Tailwind Preflight 关闭场景下兜底的滚动条样式，全局唯一来源。 */
        '*::-webkit-scrollbar': { width: 8, height: 8 },
        '*::-webkit-scrollbar-thumb': {
          background: '#c3cad6',
          borderRadius: 4,
        },
        '*::-webkit-scrollbar-thumb:hover': { background: '#a6b0c0' },
        '*::-webkit-scrollbar-track': { background: 'transparent' },
      },
    },
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiTextField: { defaultProps: { size: 'small' } },
    MuiTooltip: { defaultProps: { arrow: true } },
    MuiSnackbar: {
      defaultProps: {
        anchorOrigin: { vertical: 'bottom', horizontal: 'center' },
      },
    },
  },
});
