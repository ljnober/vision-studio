/**
 * e2e 端口派生（多 worktree 并行防冲突）。
 *
 * 问题背景：本机（Windows）TCP 动态端口范围为 1024~15000，固定的 e2e 端口
 * 既可能落在动态段内被临时出站连接抢占，又会在多个 git worktree 同时跑 e2e 时
 * 互相抢用同一端口（reuseExistingServer 会复用别的 worktree 拉起的旧代码服务）。
 *
 * 方案：从「worktree 目录名」派生稳定端口——同一 worktree 每次派生值相同
 * （复用 dev server 语义不变），不同 worktree 目录名不同 → 端口几乎必然不同，
 * 无需任何手动协调。
 *
 * 派生区间 [20000, 40000)：整体高于 Windows 动态端口段上限（15000），
 * 且避开常用开发端口（3000/4173/5173/8080 等）。
 *
 * 逃生口：环境变量 E2E_PORT 显式指定端口时优先生效（CI 或特殊环境使用）。
 */
import { createHash } from 'node:crypto';
import { basename } from 'node:path';

/** 派生端口区间下界（含）。 */
const PORT_BASE = 20000;

/** 派生端口区间宽度（20000 个槽位，目录名哈希取模）。 */
const PORT_SPAN = 20000;

/**
 * 派生 e2e 专用端口。
 * - process.cwd() = playwright 运行目录 = 项目/worktree 根，其 basename 即 worktree 名；
 * - md5 前 4 字节取无符号整数对区间宽度取模，保证同目录名输出稳定。
 */
function derivePort(): number {
  const dirName = basename(process.cwd());
  const digest = createHash('md5').update(dirName).digest();
  const bucket = digest.readUInt32BE(0) % PORT_SPAN;
  return PORT_BASE + bucket;
}

/** e2e 专用端口（E2E_PORT 环境变量 > 目录名派生）。 */
export const E2E_PORT: number =
  process.env.E2E_PORT !== undefined && /^\d+$/.test(process.env.E2E_PORT)
    ? Number(process.env.E2E_PORT)
    : derivePort();
