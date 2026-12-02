/**
 * Blob URL 工具（与 download.ts 拆分：blobUrl 只做创建/释放，不触发下载）。
 * 供图像灯箱/缩略图网格按需换取 objectURL，调用方负责释放。
 */

/** 创建 objectURL（调用方负责 revokeObjectURL）。 */
export function blobUrl(blob: Blob): string {
  return URL.createObjectURL(blob);
}

/** 安全释放 objectURL（对空值容错）。 */
export function releaseBlobUrl(url: string | null | undefined): void {
  if (url) {
    URL.revokeObjectURL(url);
  }
}
