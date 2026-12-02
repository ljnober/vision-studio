/**
 * 下载与 Blob URL 工具。
 * worker 内禁止使用（依赖 DOM API）；仅主线程 UI 层调用。
 */

/** 触发浏览器下载任意 Blob（自动 revoke 临时 objectURL）。 */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 触发浏览器下载 JSON 文本（UTF-8，自动美化分隔）。 */
export function downloadJson(data: unknown, fileName: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  downloadBlob(blob, fileName);
}

/** 创建 objectURL（调用方负责 revokeObjectURL）。 */
export function createObjectUrl(blob: Blob): string {
  return URL.createObjectURL(blob);
}

/** 安全释放 objectURL（对空值/重复释放容错）。 */
export function revokeObjectUrl(url: string | null | undefined): void {
  if (url) {
    URL.revokeObjectURL(url);
  }
}
