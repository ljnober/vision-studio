/**
 * Mat 工具（T04 实现，签名以 shared/contracts/cv.ts 为准）。
 *
 * 产物事实：@techstark/opencv-js 4.10.0-release.1 单文件构建**不含 imgcodecs**
 * （dist 中无 imencode/imdecode，已取证）→ matToDataUrl 走 canvas 路径：
 * Mat →(cvtColor)→ RGBA → ImageData → OffscreenCanvas/canvas → dataURL。
 * worker 内 OffscreenCanvas 可用；主线程亦可复用同一逻辑。
 */
import type { CvMat, CvModule } from './cvTypes';
import { errInvalidParams } from '@shared/errors';

/** canvas 2D 上下文读取提示（性能）。 */
const CONTEXT_HINT: CanvasRenderingContext2DSettings = { willReadFrequently: true };

/** 通用 canvas 抽象（主线程 HTMLCanvasElement / worker OffscreenCanvas）。 */
interface AnyCanvas {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  width: number;
  height: number;
}

/** 创建 2D canvas（worker 内无 document，用 OffscreenCanvas）。 */
function createCanvas(width: number, height: number): AnyCanvas {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return { canvas, width, height };
  }
  const canvas = new OffscreenCanvas(width, height);
  return { canvas, width, height };
}

/** 取 2D 上下文（两种 canvas 统一）。 */
function get2d(canvas: HTMLCanvasElement | OffscreenCanvas): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  return canvas.getContext('2d', CONTEXT_HINT) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
}

/** Mat 尺寸/通道信息（契约签名）。 */
export function matInfo(mat: CvMat): { width: number; height: number; channels: number } {
  return { width: mat.cols, height: mat.rows, channels: mat.channels() };
}

/**
 * 深拷贝 Mat（契约签名）。调用方负责对返回值 delete（或交由 releaseAll）。
 */
export function cloneMat(cv: CvModule, src: CvMat): CvMat {
  void cv;
  return src.clone();
}

/**
 * 安全批量释放（契约签名）：容错重复 delete 与非 Mat 元素，绝不抛出。
 */
export function releaseAll(mats: readonly (CvMat | unknown)[]): void {
  for (const mat of mats) {
    try {
      if (
        mat &&
        typeof (mat as CvMat).delete === 'function' &&
        typeof (mat as CvMat).isDeleted === 'function' &&
        !(mat as CvMat).isDeleted()
      ) {
        (mat as CvMat).delete();
      }
    } catch {
      /* 重复释放/已释放：忽略 */
    }
  }
}

/**
 * ImageBitmap/HTMLImageElement → BGR cv.Mat（契约签名，新分配）。
 * 实现：drawImage → getImageData(RGBA) → cv.Mat(CV_8UC4) → cvtColor(COLOR_RGBA2BGR)。
 * 8-bit 深度图像（PNG-16 等经解码已是 8bit）；透明通道丢弃（BGR 三通道）。
 * 调用方负责返回 Mat 的释放（引擎用后即删或交执行器消耗）。
 */
export function matFromImage(cv: CvModule, img: ImageBitmap | HTMLImageElement): CvMat {
  const width = img.width;
  const height = img.height;
  if (width <= 0 || height <= 0) {
    throw errInvalidParams(`图像尺寸非法：${width}x${height}`);
  }

  const { canvas } = createCanvas(width, height);
  const ctx = get2d(canvas);
  if (!ctx) {
    throw errInvalidParams('canvas 2D 上下文不可用，无法解码图像');
  }
  ctx.drawImage(img, 0, 0, width, height);
  const imageData = ctx.getImageData(0, 0, width, height);

  const rgbaMat = new cv.Mat(height, width, cv.CV_8UC4);
  // ImageData.data(Uint8ClampedArray) → Mat 内存（行优先 RGBA）
  rgbaMat.data.set(imageData.data);

  const bgrMat = new cv.Mat(height, width, cv.CV_8UC3);
  cv.cvtColor(rgbaMat, bgrMat, cv.COLOR_RGBA2BGR);
  rgbaMat.delete();
  return bgrMat;
}

/**
 * Mat → 预览 dataURL（契约签名）。
 * - 默认最长边 ≤ maxWidth（480），等比缩小（INTER_AREA）；已在限内则不缩放；
 * - JPEG 质量 quality（默认 0.8）；
 * - 通道适配：4ch(BGRA) 直接用、3ch(BGR)→RGBA、1ch(灰度)→RGBA；
 * - 引擎生成节点预览的唯一途径；async：worker 内 OffscreenCanvas 路径经
 *   convertToBlob + btoa（T08 起，签名 async 化——契约侧以本实现为准更新）。
 */
export async function matToDataUrl(
  cv: CvModule,
  mat: CvMat,
  maxWidth: number = 480,
  quality: number = 0.8,
): Promise<string> {
  if (mat.cols <= 0 || mat.rows <= 0) {
    throw errInvalidParams(`Mat 尺寸非法：${mat.cols}x${mat.rows}`);
  }

  const longestEdge = Math.max(mat.cols, mat.rows);
  const scale = maxWidth > 0 ? Math.min(1, maxWidth / longestEdge) : 1;
  const outW = Math.max(1, Math.round(mat.cols * scale));
  const outH = Math.max(1, Math.round(mat.rows * scale));

  const intermediates: CvMat[] = [];
  try {
    // ① 缩放（可选）
    let view: CvMat = mat;
    if (scale < 1) {
      const resized = new cv.Mat(outH, outW, mat.type());
      cv.resize(mat, resized, new cv.Size(outW, outH), 0, 0, cv.INTER_AREA);
      intermediates.push(resized);
      view = resized;
    }

    // ② 统一到 RGBA
    const channels = view.channels();
    let rgba: CvMat;
    if (channels === 4) {
      rgba = view;
    } else {
      rgba = new cv.Mat(view.rows, view.cols, cv.CV_8UC4);
      intermediates.push(rgba);
      if (channels === 3) {
        cv.cvtColor(view, rgba, cv.COLOR_BGR2RGBA);
      } else if (channels === 1) {
        cv.cvtColor(view, rgba, cv.COLOR_GRAY2RGBA);
      } else {
        throw errInvalidParams(`matToDataUrl 不支持 ${channels} 通道 Mat`);
      }
    }

    // ③ RGBA → ImageData → canvas
    const { canvas } = createCanvas(rgba.cols, rgba.rows);
    const ctx = get2d(canvas);
    if (!ctx) {
      throw errInvalidParams('canvas 2D 上下文不可用，无法生成预览');
    }
    // 显式收窄到 ArrayBuffer 视图（避开 SharedArrayBuffer 联合）
    const buf = new Uint8ClampedArray(
      rgba.data.buffer as ArrayBuffer,
      rgba.data.byteOffset,
      rgba.data.byteLength,
    );
    const imageData = new ImageData(buf, rgba.cols, rgba.rows);
    ctx.putImageData(imageData, 0, 0);

    // ④ 编码（imgcodecs 不在此构建，走 canvas JPEG 编码器）
    if (typeof document === 'undefined') {
      // worker 路径：convertToBlob → base64 dataURL
      return await offscreenToDataUrl(canvas as OffscreenCanvas, quality);
    }
    return (canvas as HTMLCanvasElement).toDataURL('image/jpeg', quality);
  } finally {
    // 只释放本函数新分配的中间 Mat；输入 mat 所有权归调用方
    releaseAll(intermediates);
  }
}

/** OffscreenCanvas → JPEG dataURL（worker 内；convertToBlob + btoa 分块编码）。 */
async function offscreenToDataUrl(canvas: OffscreenCanvas, quality: number): Promise<string> {
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:image/jpeg;base64,${btoa(binary)}`;
}
