import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * VisionStudio Vite 配置（T01 冻结项之一）。
 * - base：GitHub Pages 子路径部署；可用环境变量 VITE_BASE 覆盖（本地/自定义域名场景）。
 * - 路径别名：@shared/@engine/@domain/@persistence，与 tsconfig paths 严格一致（共享知识第 1 条）。
 */
export default defineConfig({
  base: process.env.VITE_BASE ?? '/vision-studio/',
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
      '@engine': fileURLToPath(new URL('./src/engine', import.meta.url)),
      '@domain': fileURLToPath(new URL('./src/domain', import.meta.url)),
      '@persistence': fileURLToPath(new URL('./src/persistence', import.meta.url)),
    },
  },
  optimizeDeps: {
    /** SQLite WASM 走 worker 动态加载，预打包会改写 locateFile 路径，故排除。 */
    exclude: ['@sqlite.org/sqlite-wasm'],
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    /** opencv.js / ort wasm 属 vendor 静态资源，不参与预打包；业务代码分包控制首屏体积。 */
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-mui': ['@mui/material', '@mui/icons-material', '@emotion/react', '@emotion/styled'],
          'vendor-flow': ['reactflow'],
        },
      },
    },
  },
  worker: {
    /** Worker 内也需解析路径别名与依赖预打包。 */
    format: 'es',
  },
  server: {
    port: 5173,
    strictPort: false,
  },
});
