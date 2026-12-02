/**
 * 缩略图生成模块：解码图像文件，缩放到最长边 ≤ THUMBNAIL_MAX_SIZE（200px），
 * 编码为 webp Blob（冻结契约）。优先使用 OffscreenCanvas；不可用时降级主线程 DOM canvas。
 * 仅依赖标准 Web API，不触碰 IndexedDB。
 */
import { THUMBNAIL_MAX_SIZE } from '@shared/constants';
import { errUnknown, errUnsupportedFormat } from '@shared/errors';

/** 缩略图 webp 编码质量（0~1）。 */
const THUMB_WEBP_QUALITY = 0.85;

/**
 * 解码图像文件并生成 ~200px 缩略图 Blob（webp）。
 * 解码失败抛 AppError{code:'UNSUPPORTED_FORMAT'}；编码环境不可用抛 AppError{code:'UNKNOWN'}。
 */
export async function createThumb(
  file: File,
): Promise<{ blob: Blob; thumbWidth: number; thumbHeight: number }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw errUnsupportedFormat(`${file.name}：无法解码（${message}）`);
  }
  try {
    // 仅缩小不放大：最长边超出 200px 才缩放，小图保持原尺寸
    const longest = Math.max(bitmap.width, bitmap.height);
    const scale = longest > THUMBNAIL_MAX_SIZE ? THUMBNAIL_MAX_SIZE / longest : 1;
    const thumbWidth = Math.max(1, Math.round(bitmap.width * scale));
    const thumbHeight = Math.max(1, Math.round(bitmap.height * scale));
    const blob = await encodeThumbnail(bitmap, thumbWidth, thumbHeight);
    return { blob, thumbWidth, thumbHeight };
  } finally {
    bitmap.close();
  }
}

/**
 * 将位图绘制到画布并编码为 webp Blob。
 * OffscreenCanvas 可用优先（worker 兼容）；否则回退 DOM canvas（toBlob Promise 化）。
 */
async function encodeThumbnail(bitmap: ImageBitmap, width: number, height: number): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (ctx === null) {
      throw errUnknown(`OffscreenCanvas 2D 上下文创建失败（${bitmap.width}x${bitmap.height}）`);
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    return canvas.convertToBlob({ type: 'image/webp', quality: THUMB_WEBP_QUALITY });
  }
  if (typeof document === 'undefined') {
    throw errUnknown('当前环境既无 OffscreenCanvas 也无 DOM canvas，无法生成缩略图');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx === null) {
    throw errUnknown(`DOM canvas 2D 上下文创建失败（${width}x${height}）`);
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((result) => resolve(result), 'image/webp', THUMB_WEBP_QUALITY);
  });
  if (blob === null) {
    throw errUnknown(`画布编码 webp 输出失败（${width}x${height}）`);
  }
  return blob;
}
