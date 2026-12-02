/**
 * copy-vendor-assets.mjs —— 构建前确保 public/vendor/opencv.js 存在。
 * 背景（冻结决策 D8）：public/vendor/* 不入 git；本地为手工放置，CI / 全新克隆环境缺失。
 * 方案：从 devDependency @techstark/opencv-js 的 dist/opencv.js 自动供给——
 * 已取证（sha1 029dda7f…）包内产物与 T04 本地验证所用文件逐字节一致。
 * 幂等：目标已存在则跳过（不覆盖手工放置的定制版本）；找不到包内产物时给出手工放置指引。
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = resolve(scriptDir, '..');
const vendorDir = resolve(projectRoot, 'public/vendor');
const target = resolve(vendorDir, 'opencv.js');

/** 已存在即跳过：尊重手工放置（如官方发布页的自定义构建）。 */
if (existsSync(target)) {
  console.log('[copy-vendor-assets] public/vendor/opencv.js 已存在，跳过');
  process.exit(0);
}

/** 定位 @techstark/opencv-js 包内 dist/opencv.js：export map → 直接路径 → pnpm 兜底。 */
function resolveOpencvJs() {
  try {
    // 优先走包 export map（npm/pnpm 布局均稳定）
    const require = createRequire(import.meta.url);
    return require.resolve('@techstark/opencv-js/opencv.js');
  } catch {
    const candidate = resolve(projectRoot, 'node_modules/@techstark/opencv-js/dist/opencv.js');
    if (existsSync(candidate)) return candidate;
    // pnpm 的 .pnpm 真实包目录兜底
    const pnpmRoot = resolve(projectRoot, 'node_modules/.pnpm');
    if (existsSync(pnpmRoot)) {
      for (const entry of readdirSync(pnpmRoot)) {
        if (entry.startsWith('@techstark+opencv-js@')) {
          const nested = resolve(pnpmRoot, entry, 'node_modules/@techstark/opencv-js/dist/opencv.js');
          if (existsSync(nested)) return nested;
        }
      }
    }
    return null;
  }
}

const source = resolveOpencvJs();
if (source === null) {
  console.error(
    '[copy-vendor-assets] 未找到 @techstark/opencv-js/dist/opencv.js：请先 npm install，或按 public/vendor/README.md 手工放置 opencv.js',
  );
  process.exit(1);
}

mkdirSync(vendorDir, { recursive: true });
copyFileSync(source, target);
console.log(`[copy-vendor-assets] ${source} -> ${target}`);
