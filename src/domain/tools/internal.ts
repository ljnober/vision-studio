/**
 * T06 传统工具块共享实现细节（仅本目录内部使用，不属于公开契约）。
 *
 * 职责：
 * - 类型安全的参数读取（paramSchema 是 UI 第一道过滤，历史持久化图可能携带
 *   越界/缺值，执行器入口统一 clamp/回退默认，满足 OpenCV 硬约束：核尺寸奇数、
 *   blockSize≥3、阈值范围等，避免 wasm 层抛原生异常）；
 * - 输入 Mat 装配（端口缺省抛 AppError{MISSING_INPUT}）；
 * - 灰度/位深转换与结果 Mat 构造。
 *
 * 泄漏约定（红线）：本文件所有新建 Mat 的所有权随返回值转移给调用方；
 * 「读取型」辅助（toGray8U 原样分支/视 image 输入只读）返回的 Mat 所有权不变。
 */
import type { CvMat, CvModule } from '@engine/cv/cvTypes';
import type { ExecutionContext, ParamField } from '@shared/contracts/executor';
import { errMissingInput } from '@shared/errors';
import type { NodeParams } from '@shared/types';

/* ---------- 参数读取（clamp + 默认回退） ---------- */

/** 读 number：非有限回退默认；min/max 存在时夹取。 */
export function numParam(
  params: NodeParams,
  key: string,
  fallback: number,
  min?: number,
  max?: number,
): number {
  const raw = params[key];
  const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
  let out = value;
  if (min !== undefined) {
    out = Math.max(min, out);
  }
  if (max !== undefined) {
    out = Math.min(max, out);
  }
  return out;
}

/** 读整数：先 clamp 再四舍五入；needsOdd 时强制奇数且 <3 回退 3（OpenCV 核尺寸约束）。 */
export function intParam(
  params: NodeParams,
  key: string,
  fallback: number,
  min: number,
  max: number,
  needsOdd = false,
): number {
  let value = Math.round(numParam(params, key, fallback, min, max));
  if (needsOdd) {
    if (value % 2 === 0) {
      value += 1;
    }
    if (value < 3) {
      value = 3;
    }
  }
  return value;
}

/** 读 boolean（switch）。 */
export function boolParam(params: NodeParams, key: string, fallback: boolean): boolean {
  const raw = params[key];
  return typeof raw === 'boolean' ? raw : fallback;
}

/** 读 select：值不在 options 内回退默认（历史图兼容）。 */
export function selectParam<T extends string>(
  params: NodeParams,
  field: ParamField,
  fallback: T,
): T {
  const raw = params[field.key];
  const ok = (field.options ?? []).some((o) => o.value === raw);
  return ok ? (raw as T) : fallback;
}

/* ---------- 输入装配 ---------- */

/** 取指定端口输入 Mat；缺失抛 AppError{MISSING_INPUT}。输入只读，禁止消耗。 */
export function requireInputMat(ctx: ExecutionContext, port: string): CvMat {
  const entry = ctx.inputs.find((i) => i.port === port);
  if (!entry) {
    throw errMissingInput(`缺少输入（port='${port}'）`);
  }
  return entry.mat;
}

/** 取主图像输入（port='in'）。输入只读，禁止消耗。 */
export function requireImageMat(ctx: ExecutionContext): CvMat {
  return requireInputMat(ctx, 'in');
}

/** 传统节点运行时 cv 必已加载（契约保证）；防御 null → INVALID_PARAMS。 */
export function requireCv(ctx: ExecutionContext): CvModule {
  const cv = ctx.cv;
  if (!cv) {
    throw errMissingInput('OpenCV 运行时未注入');
  }
  return cv;
}

/* ---------- 颜色/位深 ---------- */

/**
 * 输入 → 灰度 8UC1，**恒返回新建 Mat**（已是 8U 灰度也 clone）。
 * 所有权明确归调用方（finally 中无条件 delete 即可），避免与引擎的输入
 * Mat 所有权纠缠；代价是一次全图 clone（数十 MB 级 memcpy，毫秒级，可接受）。
 */
export function toGray8U(cv: CvModule, mat: CvMat): CvMat {
  if (mat.channels() === 1 && mat.type() === cv.CV_8U) {
    return mat.clone();
  }
  const gray = new cv.Mat();
  if (mat.channels() >= 3) {
    cv.cvtColor(mat, gray, mat.channels() === 4 ? cv.COLOR_BGRA2GRAY : cv.COLOR_BGR2GRAY);
  } else {
    mat.convertTo(gray, cv.CV_8U, 1, 0);
  }
  return gray;
}

/** 保证输出 CV_8U：已是直接返回（所有权不变）；否则 convertTo 新建。 */
export function ensureOutput8U(cv: CvModule, mat: CvMat): CvMat {
  if (mat.type() === cv.CV_8U) {
    return mat;
  }
  const out = new cv.Mat();
  mat.convertTo(out, cv.CV_8U, 1, 0);
  return out;
}

/** 转出 BGR 三通道彩图（新建 Mat；已是 3ch BGR 则 clone）。contour/templateMatch 上色输出用。 */
export function toBgr3New(cv: CvModule, mat: CvMat): CvMat {
  const out = new cv.Mat();
  const ch = mat.channels();
  if (ch === 3 && mat.type() === cv.CV_8U) {
    mat.copyTo(out);
  } else if (ch === 1) {
    cv.cvtColor(mat, out, cv.COLOR_GRAY2BGR);
  } else if (ch === 4) {
    cv.cvtColor(mat, out, cv.COLOR_BGRA2BGR);
  } else {
    mat.convertTo(out, cv.CV_8U, 1, 0);
    cv.cvtColor(out, out, cv.COLOR_GRAY2BGR);
  }
  return out;
}
