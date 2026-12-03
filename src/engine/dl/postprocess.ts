/**
 * postprocess —— 推理输出后处理（T05，契约 2.5 节）。
 * detectPostprocess：YOLO 输出 [1,N,5+K]（xywh+obj 或 xywh+cls）与 [1,5+K,N] 双布局
 * 自动识别转置；obj 分支存在时 score=obj×cls，否则 score=cls；按类 NMS → conf 过滤
 * → 坐标由输入尺寸还原原图像素。
 * segmentPostprocess：YOLOv8-seg 约定（det 含 32 个 mask 系数 + proto [1,32,h,w]），
 * matmul → sigmoid → 上采样原图 → 0.5 阈值二值化 → 逐实例掩码；
 * proto 缺失或布局不匹配抛 AppError{code:'MODEL_INVALID'}（中文文案由工厂统一产生）。
 * 约束：纯算法函数，不依赖 DOM 特有 API。
 */
import {
  errInvalidParams,
  errModelInvalid,
} from '@shared/errors';
import type { Detection, SegMask } from '@shared/types';
import type { OrtTensor, PostprocessMeta } from '@shared/contracts/dl';

/** sigmoid 基础运算。 */
function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/** 双目标 IoU（xywh 布局）。 */
function iou(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): number {
  const ax2 = a.x + a.w;
  const ay2 = a.y + a.h;
  const bx2 = b.x + b.w;
  const by2 = b.y + b.h;
  const ix = Math.max(a.x, b.x);
  const iy = Math.max(a.y, b.y);
  const ix2 = Math.min(ax2, bx2);
  const iy2 = Math.min(ay2, by2);
  const inter = Math.max(0, ix2 - ix) * Math.max(0, iy2 - iy);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

/** NMS 中间候选（输入坐标系 xywh + 类别 + 分数 + 系数向量引用）。 */
interface RawBox {
  x: number;
  y: number;
  w: number;
  h: number;
  labelIdx: number;
  score: number;
  coeffs: Float32Array | null;
}

/**
 * 对同类别候选做贪心 NMS；传入数组会被就地清空并返回保留项。
 */
function nmsPerClass(cands: RawBox[], iouThreshold: number): RawBox[] {
  cands.sort((p, q) => q.score - p.score);
  const kept: RawBox[] = [];
  const suppressed = new Uint8Array(cands.length);
  for (let i = 0; i < cands.length; i++) {
    if (suppressed[i] === 1) {
      continue;
    }
    kept.push(cands[i]);
    for (let j = i + 1; j < cands.length; j++) {
      if (suppressed[j] === 0 && iou(cands[i], cands[j]) > iouThreshold) {
        suppressed[j] = 1;
      }
    }
  }
  cands.length = 0;
  return kept;
}

/**
 * 提取 det 输出的 [numPred, numCols] 行优先数值与布局标志。
 * - 接受 [1,N,C] 与 [1,C,N]（含 N 维为 1 的退化情况按 [1,N,C] 处理）；
 * - C 维小于 5 或 N 维小于 5 → 布局不识别，抛 MODEL_INVALID；
 * 返回 { rows: N, cols: C, at(row, col) }，at() 屏蔽转置差异。
 */
function extractDetMatrix(
  output: OrtTensor,
): { rows: number; cols: number; at: (row: number, col: number) => number } {
  const dims = output.dims as ReadonlyArray<number>;
  if (dims.length !== 3 || dims[0] !== 1) {
    throw errModelInvalid(`检测模型输出维度不符合约定（expect [1,N,C] or [1,C,N]，got [${dims.join(',')}]）`);
  }
  const dA = dims[1];
  const dB = dims[2];

  // 判别哪一维是「预测数」：>=5 的那一维；两维均 >=5 时取较大者（N 通常远大于 C）
  let rows: number;
  let cols: number;
  let transposed: boolean;
  if (dA >= 5 && dB < 5) {
    rows = dA;
    cols = dB;
    transposed = false;
  } else if (dB >= 5 && dA < 5) {
    rows = dB;
    cols = dA;
    transposed = true;
  } else if (dA >= 5 && dB >= 5) {
    if (dA >= dB) {
      rows = dA;
      cols = dB;
      transposed = false;
    } else {
      rows = dB;
      cols = dA;
      transposed = true;
    }
  } else {
    throw errModelInvalid(`检测模型输出维度不符合约定（expect [1,N,C] or [1,C,N]，got [${dims.join(',')}]）`);
  }

  const data = output.data as Float32Array;
  const at = transposed
    ? (row: number, col: number): number => data[col * rows + row]
    : (row: number, col: number): number => data[row * cols + col];
  return { rows, cols, at };
}

/**
 * 解析列布局：numClasses、有无 obj 列、mask 系数起始列。
 * 识别策略：
 * 0. 若拿到 classLabels 数量 K，优先按精确列数匹配（4+K / 5+K / 4+K+32 / 5+K+32），
 *    避免「84 列检测（4+80）」被尾部 32 列启发式误判为分割（4+48+32）；
 * 1. 无可用 K 时退回启发式：尾部 ≥32 列 → mask coeffs（YOLOv8-seg det）；
 * 2. 剩余 5+K 列按有无 obj 列区分 YOLOv5 / YOLOv8。
 */
function resolveLayout(
  cols: number,
  classCount?: number,
): { numClasses: number; hasObj: boolean; coeffStart: number } {
  if (classCount !== undefined && classCount >= 1) {
    if (cols === classCount + 4) {
      return { numClasses: classCount, hasObj: false, coeffStart: -1 };
    }
    if (cols === classCount + 5) {
      return { numClasses: classCount, hasObj: true, coeffStart: -1 };
    }
    if (cols === classCount + 4 + 32) {
      return { numClasses: classCount, hasObj: false, coeffStart: classCount + 4 };
    }
    if (cols === classCount + 5 + 32) {
      return { numClasses: classCount, hasObj: true, coeffStart: classCount + 5 };
    }
  }
  const tailCoeffs = cols - 32;
  if (tailCoeffs >= 5) {
    // YOLOv8-seg det：4 box + K cls + 32 coeffs，无 obj 列
    return { numClasses: tailCoeffs - 4, hasObj: false, coeffStart: tailCoeffs };
  }
  if (cols >= 6) {
    // 4 box + 1 obj + K cls（YOLOv5 系）
    return { numClasses: cols - 5, hasObj: true, coeffStart: -1 };
  }
  if (cols >= 5) {
    // 4 box + K cls，无 obj（YOLOv8 系）
    return { numClasses: cols - 4, hasObj: false, coeffStart: -1 };
  }
  throw errModelInvalid(`检测模型输出列数不足（cols=${cols}）`);
}

/**
 * det 输出 → 原始候选（输入坐标系）：逐预测行解析 xywh、按类打分、conf 过滤。
 */
function extractCandidates(
  output: OrtTensor,
  meta: PostprocessMeta,
): RawBox[] {
  const { rows, cols, at } = extractDetMatrix(output);
  const classCount = meta.classLabels !== undefined && meta.classLabels.length > 0
    ? meta.classLabels.length
    : undefined;
  const { numClasses, hasObj, coeffStart } = resolveLayout(cols, classCount);
  const numCoeffs = coeffStart >= 0 ? cols - coeffStart : 0;
  const cands: RawBox[] = [];

  for (let i = 0; i < rows; i++) {
    // 按类求最大分数
    let bestIdx = -1;
    let bestScore = -1;
    for (let c = 0; c < numClasses; c++) {
      const cls = at(i, 4 + c);
      const score = hasObj ? at(i, 4) * cls : cls;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = c;
      }
    }
    if (bestIdx < 0 || bestScore <= meta.confThreshold) {
      continue;
    }
    // xywh（中心点 + 宽高，输入坐标系）
    const coeffs =
      numCoeffs > 0
        ? ((): Float32Array => {
            const arr = new Float32Array(numCoeffs);
            for (let m = 0; m < numCoeffs; m++) {
              arr[m] = at(i, coeffStart + m);
            }
            return arr;
          })()
        : null;
    cands.push({
      x: at(i, 0) - at(i, 2) / 2,
      y: at(i, 1) - at(i, 3) / 2,
      w: at(i, 2),
      h: at(i, 3),
      labelIdx: bestIdx,
      score: bestScore,
      coeffs,
    });
  }
  return cands;
}

/**
 * 候选按类分组 → 逐类 NMS → 坐标还原原图像素 → Detection[]。
 */
function finalizeDetections(
  cands: RawBox[],
  meta: PostprocessMeta,
): { detections: Detection[]; kept: RawBox[] } {
  const byClass = new Map<number, RawBox[]>();
  for (const cand of cands) {
    const list = byClass.get(cand.labelIdx);
    if (list === undefined) {
      byClass.set(cand.labelIdx, [cand]);
    } else {
      list.push(cand);
    }
  }

  const detections: Detection[] = [];
  const kept: RawBox[] = [];
  const labels = meta.classLabels;
  for (const [labelIdx, list] of byClass) {
    for (const cand of nmsPerClass(list, meta.iouThreshold)) {
      const sx = meta.origW / meta.inputW;
      const sy = meta.origH / meta.inputH;
      const bx = cand.x * sx;
      const by = cand.y * sy;
      const bw = cand.w * sx;
      const bh = cand.h * sy;
      const label =
        labels !== undefined && labelIdx < labels.length ? labels[labelIdx] : `class_${labelIdx}`;
      kept.push(cand);
      detections.push({
        label,
        score: cand.score,
        box: { x: bx, y: by, w: bw, h: bh },
      });
    }
  }
  return { detections, kept };
}

/**
 * 检测后处理（冻结约定见文件头）。
 * 抛 AppError{code:'MODEL_INVALID'}（输出维度/列布局不识别）。
 */
export function detectPostprocess(output: OrtTensor, meta: PostprocessMeta): Detection[] {
  const cands = extractCandidates(output, meta);
  return finalizeDetections(cands, meta).detections;
}

/**
 * proto 张量 → [C_proto, plane] 数值视图。
 * 校验 [1,C,H,W] 四维；C 与 det 的系数数一致（YOLOv8-seg 固定 32）。
 * 抛 AppError{code:'MODEL_INVALID'}。
 */
function extractProto(
  proto: OrtTensor,
  numCoeffs: number,
): { channels: number; protoH: number; protoW: number; at: (c: number, idx: number) => number } {
  const dims = proto.dims as ReadonlyArray<number>;
  if (dims.length !== 4 || dims[0] !== 1) {
    throw errModelInvalid(`分割模型 proto 输出维度不符合约定（expect [1,C,h,w]，got [${dims.join(',')}]）`);
  }
  const channels = dims[1];
  const protoH = dims[2];
  const protoW = dims[3];
  if (channels !== numCoeffs) {
    throw errModelInvalid(`proto 通道数（${channels}）与 det 输出的 mask 系数数（${numCoeffs}）不匹配`);
  }
  const data = proto.data as Float32Array;
  const plane = protoH * protoW;
  return { channels, protoH, protoW, at: (c, idx) => data[c * plane + idx] };
}

/**
 * 分割后处理（YOLOv8-seg 约定见文件头）。
 * detOutput：[1,N,4+K+32]（无 obj 列）；protoOutput 为 null 时直接抛 MODEL_INVALID。
 * 抛 AppError{code:'MODEL_INVALID'}。
 */
export function segmentPostprocess(
  detOutput: OrtTensor,
  protoOutput: OrtTensor | null,
  meta: PostprocessMeta,
): SegMask[] {
  if (protoOutput === null) {
    throw errModelInvalid('分割模型缺少 proto 输出，无法执行掩码还原');
  }
  const cands = extractCandidates(detOutput, meta);
  const { detections, kept } = finalizeDetections(cands, meta);

  const firstCoeffs = kept.length > 0 ? kept[0].coeffs : null;
  const numCoeffs = firstCoeffs !== null ? firstCoeffs.length : 0;
  if (kept.length === 0) {
    return [];
  }
  const proto = extractProto(protoOutput, numCoeffs);

  const sx = meta.origW / meta.inputW;
  const sy = meta.origH / meta.inputH;
  const outW = Math.max(1, Math.round(meta.origW));
  const outH = Math.max(1, Math.round(meta.origH));
  const masks: SegMask[] = [];

  for (let i = 0; i < kept.length; i++) {
    const coeffs = kept[i].coeffs;
    if (coeffs === null) {
      continue;
    }
    const data = new Uint8Array(outW * outH);
    for (let py = 0; py < outH; py++) {
      // 最近邻采样：输出像素 → proto 坐标
      const protoY = Math.min(proto.protoH - 1, Math.max(0, Math.floor((py / sy) * 1)));
      for (let px = 0; px < outW; px++) {
        const protoX = Math.min(proto.protoW - 1, Math.max(0, Math.floor(px / sx)));
        const idx = protoY * proto.protoW + protoX;
        let v = 0;
        for (let c = 0; c < proto.channels; c++) {
          v += coeffs[c] * proto.at(c, idx);
        }
        data[py * outW + px] = sigmoid(v) > 0.5 ? 1 : 0;
      }
    }
    masks.push({ label: detections[i].label, score: detections[i].score, mask: { width: outW, height: outH, data } });
  }
  return masks;
}

/** confThreshold/iouThreshold 数值合法性独立校验（供执行器前置调用）。 */
export function assertThresholds(conf: number, iou: number): void {
  if (!(conf >= 0 && conf <= 1) || !(iou >= 0 && iou <= 1)) {
    throw errInvalidParams(`置信度/NMS 阈值越界：conf=${conf}, iou=${iou}`);
  }
}
