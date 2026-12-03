/**
 * copy-sqlite-wasm.mjs —— build 前把 @sqlite.org/sqlite-wasm 的 sqlite3.wasm
 * 复制到 public/vendor/sqlite/，供 worker 的 locateFile() 按 BASE_URL 加载。
 *
 * 幂等：目标文件已存在且大小一致则跳过；缺包时打印明确提示并以 0 退出，
 * 让 build 在 IDB 降级路径下仍能通过（架构 §1.4）。
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = resolve(scriptDir, '..');

/** 从包目录候选路径中找出 wasm（3.54+ 实际位于 dist/sqlite3.wasm）。 */
function findWasm(packageDir) {
  for (const relative of ['sqlite3.wasm', 'dist/sqlite3.wasm']) {
    const candidate = resolve(packageDir, relative);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** 定位包内 wasm 文件（兼容 pnpm 的 .pnpm 真实包目录）。 */
function resolveSqliteWasm() {
  const direct = findWasm(resolve(projectRoot, 'node_modules/@sqlite.org/sqlite-wasm'));
  if (direct !== null) return direct;

  const pnpmRoot = resolve(projectRoot, 'node_modules/.pnpm');
  if (existsSync(pnpmRoot)) {
    for (const entry of readdirSync(pnpmRoot)) {
      if (entry.startsWith('@sqlite.org+sqlite-wasm@')) {
        const nested = findWasm(
          resolve(pnpmRoot, entry, 'node_modules/@sqlite.org/sqlite-wasm'),
        );
        if (nested !== null) return nested;
      }
    }
  }
  return null;
}

function main() {
  const source = resolveSqliteWasm();
  const targetDir = resolve(projectRoot, 'public/vendor/sqlite');
  const target = resolve(targetDir, 'sqlite3.wasm');

  if (source === null) {
    console.log(
      '[copy-sqlite-wasm] 未找到 node_modules/@sqlite.org/sqlite-wasm 内的 sqlite3.wasm，' +
      '跳过复制；存储层将走 IndexedDB 降级路径（不阻断 build）。',
    );
    return;
  }

  mkdirSync(targetDir, { recursive: true });
  if (existsSync(target) && statSync(target).size === statSync(source).size) {
    console.log(`[copy-sqlite-wasm] ${target} 已存在且大小一致，跳过复制（幂等）`);
    return;
  }
  copyFileSync(source, target);
  console.log(`[copy-sqlite-wasm] ${source} -> ${target}`);
}

main();
