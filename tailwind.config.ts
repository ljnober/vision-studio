import type { Config } from 'tailwindcss';

/**
 * Tailwind 配置（T01 冻结项之一）。
 * 分工约定（共享知识第 9 条）：Tailwind 只负责布局/间距/排列等原子类；
 * 颜色/圆角/字体等视觉主题走 MUI theme.ts，两者不重复声明同一属性。
 */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  /** 关闭 preflight，避免覆盖 MUI CssBaseline 的样式基线。 */
  corePlugins: {
    preflight: false,
  },
  theme: {
    extend: {
      /** 仅布局类扩展，不引入与 MUI 冲突的视觉 token。 */
      spacing: {},
      zIndex: {
        flow: '10',
      },
    },
  },
  plugins: [],
} satisfies Config;
