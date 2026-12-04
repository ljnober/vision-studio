/**
 * Playwright E2E 配置（vision-studio）。
 * - 复用系统已安装的 Microsoft Edge（channel: 'msedge'），不下载任何浏览器；
 * - Vite dev 服务器由 webServer 自动拉起，base 为 /vision-studio/，路由为 HashRouter；
 * - 单 worker 串行执行：IndexedDB / OpenCV WASM 首次加载重，避免并发互相拖慢；
 * - 失败时保留 trace 与截图，便于定位画布交互问题。
 */
import { defineConfig } from '@playwright/test';
import { APP_BASE_URL } from './e2e/helpers';
import { E2E_PORT } from './e2e/e2ePort';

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
    // 端口按 worktree 目录名自动派生（见 e2e/e2ePort.ts）：
    // ① 高于本机 TCP 动态端口段（1024~15000），不会被临时出站连接抢占；
    // ② 不同 worktree 目录名 → 不同端口，多 worktree 并行跑 e2e 不再互相抢 server
    //   （此前 4173 被别的 worktree 遗留 dev server 占用时，reuseExistingServer
    //    会复用旧代码服务，表现为「新功能选择器找不到」的假失败）。
    //
    // 启动前先跑 3 个 vendor 复制脚本（全部幂等，已存在即跳过）：
    // public/vendor/* 不入 git（冻结决策 D8），全新 worktree 直接跑 e2e 会因
    // 缺 opencv.js / ort wasm 出现「视觉库未加载」→ 所有整线运行用例假失败。
    // 前置到 webServer 命令后，新 worktree 跑 e2e 即自动自愈，无需记忆手动步骤。
    command: `node scripts/copy-sqlite-wasm.mjs && node scripts/copy-vendor-assets.mjs && node scripts/copy-ort-wasm.mjs && npm run dev -- --host 127.0.0.1 --port ${E2E_PORT} --strictPort`,
    url: APP_BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
