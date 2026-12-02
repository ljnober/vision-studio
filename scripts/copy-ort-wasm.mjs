/**
 * copy-ort-wasm.mjs —— build 前把 onnxruntime-web 的 wasm/mjs 复制到 public/vendor/ort/。
 * 幂等：目标目录存在则先清空再复制；只复制 .wasm 与 .mjs 两类文件。
 * 兼容 ORT 1.19+ 的 .jsep.wasm 命名（WebGPU EP 所需）。
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = resolve(scriptDir, '..');

/** 定位 onnxruntime-web 包内 dist 目录（直接路径，绕开 exports 限制）。 */
function resolveOrtDist() {
  // 约定布局：node_modules/onnxruntime-web/dist（npm/yarn 稳定成立）
  const candidate = resolve(projectRoot, 'node_modules/onnxruntime-web/dist');
  if (existsSync(candidate)) return candidate;

  // 兜底：pnpm 的 .pnpm 真实包目录
  const pnpmRoot = resolve(projectRoot, 'node_modules/.pnpm');
  if (existsSync(pnpmRoot)) {
    for (const entry of readdirSync(pnpmRoot)) {
      if (entry.startsWith('onnxruntime-web@')) {
        const nested = resolve(pnpmRoot, entry, 'node_modules/onnxruntime-web/dist');
        if (existsSync(nested)) return nested;
      }
    }
  }
  throw new Error('未找到 onnxruntime-web/dist，请先执行 npm install');
}

/** 递归统计目录内文件数。 */
function countFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).reduce((n, e) => {
    if (e.isDirectory()) return n + countFiles(resolve(dir, e.name));
    return n + 1;
  }, 0);
}

function main() {
  const distDir = resolveOrtDist();
  const targetDir = resolve(projectRoot, 'public/vendor/ort');

  mkdirSync(targetDir, { recursive: true });
  // 清空旧产物，保证幂等
  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(targetDir, { recursive: true });

  // 只复制 wasm/mjs 两类运行时文件（.d.ts/.js 入口由 bundler 处理，不需要）
  cpSync(distDir, targetDir, {
    recursive: true,
    filter: (src) => src === distDir || src.endsWith('.wasm') || src.endsWith('.mjs'),
  });

  const copied = countFiles(targetDir);
  if (copied === 0) {
    throw new Error(
      `复制完成但 public/vendor/ort 为空，请检查 onnxruntime-web 版本的 dist 内容：${distDir}`,
    );
  }
  console.log(`[copy-ort-wasm] ${distDir} -> ${targetDir}（${copied} 个文件）`);
}

main();
