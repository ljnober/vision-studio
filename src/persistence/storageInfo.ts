/**
 * 存储配额查询模块：封装 navigator.storage.estimate()，供 UI 配额提示/清理引导使用。
 * 查询能力缺失或失败时 usage/quota 返回 0（冻结契约），由 UI 自行决定是否展示提示。
 */

/**
 * 查询当前源 storage 用量与配额（字节）。
 * navigator.storage.estimate() 不可用、被权限拒绝或抛异常时返回 { usage: 0, quota: 0 }。
 */
export async function getStorageInfo(): Promise<{ usage: number; quota: number }> {
  const storage = navigator.storage;
  if (storage !== undefined && typeof storage.estimate === 'function') {
    try {
      const estimate = await storage.estimate();
      return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
    } catch {
      // 个别浏览器在无用户激活等场景会拒绝：按契约回退零值，不打断调用方
      return { usage: 0, quota: 0 };
    }
  }
  return { usage: 0, quota: 0 };
}
