/**
 * DL 引擎适配层契约（★ 冻结，ARCHITECTURE.md 2.5 节）。
 * ORT 初始化与前后处理实现位于 src/engine/dl/*（T05）；
 * 本文件只承载签名，不含实现。
 */
import type { Detection, SegMask } from '../types';

/** 推理后端。 */
export type OrtBackend = 'webgpu' | 'wasm';

/**
 * 探测 WebGPU 可用性（navigator.gpu + requestAdapter）；prefer=false 强制 wasm。
 */
export declare function detectBackend(prefer: boolean): Promise<OrtBackend>;

/**
 * 动态 import('onnxruntime-web') 并设置 wasmPaths=${BASE_URL}vendor/ort/；幂等。
 * 首屏不加载。
 */
export declare function loadOrt(): Promise<typeof import('onnxruntime-web')>;

/* ---------- onnxRunner.ts ---------- */

/**
 * ONNX 推理会话封装：create 静态工厂（webgpu 失败自动回退 wasm）。
 */
export declare class OnnxRunner {
  /** 创建 session：backend='webgpu' 失败时自动回退 wasm 并更新 this.backend。 */
  static create(modelBytes: Uint8Array, backend?: OrtBackend): Promise<OnnxRunner>;
  /** 实际生效的后端。 */
  readonly backend: OrtBackend;
  /** 模型输入名列表。 */
  readonly inputNames: readonly string[];
  /** 执行推理。 */
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
  /** 释放 session；LRU 缓存淘汰/项目切换时调用。 */
  release(): void;
}

/** ORT 张量类型别名。 */
export type OrtTensor = import('onnxruntime-web').Tensor;

/* ---------- preprocess.ts ---------- */

/** 归一化配置（(px/255 - mean) / std）。 */
export interface NormalizeCfg {
  mean: [number, number, number];
  std: [number, number, number];
}

/** P0 归一化冻结为 (px/255 - mean) / std，mean/std 默认 [0,0,0]/[1,1,1]；布局冻结为 NCHW float32 RGB。 */
export declare const DEFAULT_NORMALIZE: NormalizeCfg;

/** resize 到 inputW×inputH（P0 直接拉伸；letterbox 为 P1）→ RGB float32 NCHW 张量。 */
export declare function imageToTensor(
  img: ImageBitmap,
  inputW: number,
  inputH: number,
  cfg?: NormalizeCfg,
): Promise<OrtTensor>;

/* ---------- postprocess.ts ---------- */

/** 后处理元信息（输入/原图尺寸、阈值、类别标签）。 */
export interface PostprocessMeta {
  /** 模型输入尺寸 */
  inputW: number;
  inputH: number;
  /** 原图尺寸（坐标还原目标系） */
  origW: number;
  origH: number;
  confThreshold: number;
  iouThreshold: number;
  classLabels?: string[];
}

/**
 * 检测后处理。冻结约定：
 * - 支持 YOLO 输出布局 [1, N, 5+K]（xywh+obj 或 xywh+cls）与 [1, 5+K, N]，按维度自动识别并转置；
 * - obj 分支存在时 score = obj * cls；否则 score = cls；
 * - 按类做 NMS(iouThreshold) → 过滤 confThreshold → 坐标由输入尺寸还原到原图坐标。
 */
export declare function detectPostprocess(output: OrtTensor, meta: PostprocessMeta): Detection[];

/**
 * 分割后处理（YOLOv8-seg 约定）：det 输出含 mask 系数 + proto 输出 [1,32,H,W]；
 * matmul → sigmoid → 上采样至原图 → 阈值 0.5 二值化 → 逐实例掩码。
 * proto 缺失或维度不匹配时抛 AppError{code:'MODEL_INVALID', message:'模型输出不符合分割后处理约定…'}。
 */
export declare function segmentPostprocess(
  detOutput: OrtTensor,
  protoOutput: OrtTensor | null,
  meta: PostprocessMeta,
): SegMask[];
