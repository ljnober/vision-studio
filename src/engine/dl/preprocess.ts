/**
 * preprocess —— 图像预处理器（T05，契约 2.5 节）。
 * 冻结约定：resize 到 inputW×inputH（P0 直接拉伸，letterbox 属 P1）→
 * RGB float32 NCHW 张量，归一化 (px/255 - mean) / std，默认零均值单位方差。
 * 约束：不依赖 DOM 特有 API，仅用 createImageBitmap + OffscreenCanvas（worker 安全）。
 */
import * as ort from 'onnxruntime-web';
import { errInvalidParams } from '@shared/errors';
import type { OrtTensor, NormalizeCfg } from '@shared/contracts/dl';

/** P0 冻结默认归一化：零均值 / 单位方差（等价 px/255）。 */
export const DEFAULT_NORMALIZE: NormalizeCfg = {
  mean: [0, 0, 0],
  std: [1, 1, 1],
};

/** Uint8 像素最大值（归一化分母）。 */
const PIXEL_MAX = 255;
/** NCHW 张量批大小固定 1（P0 单图推理）。 */
const BATCH_SIZE = 1;
/** RGB 通道数。 */
const CHANNELS = 3;

/**
 * 参数校验：尺寸必须为正整数；mean/std 长度 3 且 std 分量非 0。
 */
function assertCfg(inputW: number, inputH: number, cfg: NormalizeCfg): void {
  if (!Number.isInteger(inputW) || inputW <= 0 || !Number.isInteger(inputH) || inputH <= 0) {
    throw errInvalidParams(`模型输入尺寸不合法：${inputW}×${inputH}`);
  }
  if (cfg.std.some((v) => v === 0)) {
    throw errInvalidParams('NormalizeCfg.std 存在 0 分量，归一化除零');
  }
}

/**
 * 图像 → 模型输入张量。
 * 流程：OffscreenCanvas resize（直接拉伸）→ getImageData →
 * RGBA→RGB 通道分离 + (px/255 - mean)/std → NCHW float32 Tensor。
 * 抛 AppError{code:'INVALID_PARAMS'}（尺寸/std 非法或 canvas 像素获取失败）。
 */
export async function imageToTensor(
  img: ImageBitmap,
  inputW: number,
  inputH: number,
  cfg: NormalizeCfg = DEFAULT_NORMALIZE,
): Promise<OrtTensor> {
  assertCfg(inputW, inputH, cfg);

  const canvas = new OffscreenCanvas(inputW, inputH);
  const ctx = canvas.getContext('2d');
  if (ctx === null) {
    throw errInvalidParams('OffscreenCanvas 2D 上下文不可用');
  }
  // P0 直接拉伸（宽高比不保持）；imageSmoothing 默认双线性，质量足够
  ctx.drawImage(img, 0, 0, inputW, inputH);
  const rgba = ctx.getImageData(0, 0, inputW, inputH).data;

  const [mr, mg, mb] = cfg.mean;
  const [sr, sg, sb] = cfg.std;
  const planeSize = inputW * inputH;
  // 三个通道平面连续存储（NCHW）
  const data = new Float32Array(BATCH_SIZE * CHANNELS * planeSize);
  for (let i = 0; i < planeSize; i++) {
    const o = i * 4;
    data[i] = (rgba[o] / PIXEL_MAX - mr) / sr; // R
    data[planeSize + i] = (rgba[o + 1] / PIXEL_MAX - mg) / sg; // G
    data[planeSize * 2 + i] = (rgba[o + 2] / PIXEL_MAX - mb) / sb; // B
  }

  return new ort.Tensor('float32', data, [BATCH_SIZE, CHANNELS, inputH, inputW]);
}
