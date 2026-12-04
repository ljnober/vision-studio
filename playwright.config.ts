/**
 * Playwright E2E 配置（vision-studio）。
 * - 复用系统已安装的 Microsoft Edge（channel: 'msedge'），不下载任何浏览器；
 * - Vite dev 服务器由 webServer 自动拉起，base 为 /vision-studio/，路由为 HashRouter；
 * - 单 worker 串行执行：IndexedDB / OpenCV WASM 首次加载重，避免并发互相拖慢；
 * - 失败时保留 trace 与截图，便于定位画布交互问题。
 */
import { defineConfig } from '@playwright/test';
import { APP_BASE_URL } from './e2e/helpers';

export default defineConfig({
  testDir: './e2e',
  // 用例之间不并行：OpenCV WASM 首次加载较慢，串行更稳定
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 1,
  // list 输出到终端，html 报告落盘但不自动打开
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: APP_BASE_URL,
    channel: 'msedge',
    headless: true,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // 单条用例超时：OpenCV WASM 首次初始化可能较慢
  timeout: 90_000,
  expect: { timeout: 15_000 },
  webServer: {
    // 端口 15173：本机 TCP 动态端口范围为 1024~15000，4173 会被临时出站连接
    // （msedge 自身外联等）抢占，偶发 ERR_ADDRESS_IN_USE / 空白页——高于动态段上限即免疫。
    command: 'npm run dev -- --host 127.0.0.1 --port 15173 --strictPort',
    url: APP_BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
