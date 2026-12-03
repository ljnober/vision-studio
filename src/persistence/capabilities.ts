/**
 * 存储能力探测与状态机（T02，架构 §1.5 / §3.6）。
 *
 * Phase 1（启动轻量探测）：安全上下文 → navigator.storage.getDirectory() →
 * 应用目录句柄 → createWritable() 真实写入探针；任一失败即切 IndexedDB 降级。
 * Phase 2（首次 SQLite 查询）由 T05 调用 applySqliteProbe() 回写结果：
 * - SAHPool 池被其它标签占用：二进制 + 元数据双双降级，禁止写主存储；
 * - SQLite WASM / VFS 不可用：仅元数据降级，二进制仍可留在 OPFS。
 *
 * 能力变化经 onCapabilityChange() 通知订阅者（T05 的 storageStatusStore 与 banner）。
 * 本文件不抛原生异常到 UI：assertPrimaryWritable() 抛既有 AppError。
 */
import { errStorageUnavailable } from '@shared/errors';
import type { CapabilityStatus, DegradationReason } from '@shared/contracts/storage';
import { newId } from '@shared/utils/id';

/** 应用 OPFS 私有根目录名（与 opfs.ts 共享约定，避免反向依赖）。 */
const APP_DIR = 'vision-studio';

/** 探测前保守默认：写入走降级 store，不阻止任何写（无跨标签冲突信号）。 */
const INITIAL_STATUS: CapabilityStatus = {
  binary: 'indexeddb',
  metadata: 'indexeddb',
  reason: 'none',
  writableOnPrimary: true,
  writableOnFallback: true,
  noticeKey: null,
};

/** 当前能力状态（始终持有不可变快照，getCapabilities 返回浅拷贝）。 */
let current: CapabilityStatus = { ...INITIAL_STATUS };

/** 能力变更订阅者；通知时遍历快照，单个订阅者异常不影响其它订阅者。 */
const listeners = new Set<(status: CapabilityStatus) => void>();

/** 判断两个状态是否等价（仅比较冻结的 6 个字段）。 */
function sameStatus(a: CapabilityStatus, b: CapabilityStatus): boolean {
  return (
    a.binary === b.binary &&
    a.metadata === b.metadata &&
    a.reason === b.reason &&
    a.writableOnPrimary === b.writableOnPrimary &&
    a.writableOnFallback === b.writableOnFallback &&
    a.noticeKey === b.noticeKey
  );
}

/** 提交新状态；无变化则不通知，避免 banner 抖动。 */
function setStatus(next: CapabilityStatus): void {
  if (sameStatus(current, next)) {
    return;
  }
  current = { ...next };
  for (const cb of Array.from(listeners)) {
    try {
      cb({ ...current });
    } catch {
      // 状态订阅为旁路：订阅者异常不得影响能力探测与后续写入
    }
  }
}

/** 按降级原因生成完整状态；保留当前二进制/元数据源以避免覆盖已确认结论。 */
function statusForReason(reason: DegradationReason, base: CapabilityStatus): CapabilityStatus {
  switch (reason) {
    case 'insecure-context':
    case 'opfs-unavailable':
      return {
        binary: 'indexeddb',
        metadata: 'indexeddb',
        reason,
        // 仅 SAHPool 冲突会禁写主存储；OPFS 不可用只是无主路径可写
        writableOnPrimary: true,
        writableOnFallback: true,
        noticeKey: 'storage.degraded.opfsUnavailable',
      };
    case 'sahpool-conflict':
      return {
        binary: 'indexeddb',
        metadata: 'indexeddb',
        reason,
        writableOnPrimary: false,
        writableOnFallback: true,
        noticeKey: 'storage.degraded.otherTab',
      };
    case 'sqlite-unavailable':
      return {
        binary: base.binary,
        metadata: 'indexeddb',
        reason,
        writableOnPrimary: base.writableOnPrimary,
        writableOnFallback: true,
        noticeKey: base.binary === 'indexeddb' && base.reason === 'opfs-unavailable'
          ? 'storage.degraded.opfsUnavailable'
          : 'storage.degraded.limitedFilter',
      };
    case 'none':
    default:
      return {
        binary: 'opfs',
        metadata: 'sqlite',
        reason: 'none',
        writableOnPrimary: true,
        writableOnFallback: true,
        noticeKey: null,
      };
  }
}

/** 安全上下文 + OPFS 目录句柄 + createWritable() 的可写探针（只写一个字节的 part）。 */
async function probeOpfsWritable(): Promise<boolean> {
  let tmpDir: FileSystemDirectoryHandle | null = null;
  let partName = '';
  try {
    if (typeof navigator === 'undefined' || globalThis.isSecureContext === false) {
      return false;
    }
    if (typeof navigator.storage?.getDirectory !== 'function') {
      return false;
    }
    const root = await navigator.storage.getDirectory();
    const appDir = await root.getDirectoryHandle(APP_DIR, { create: true });
    tmpDir = await appDir.getDirectoryHandle('tmp', { create: true });
    partName = `${newId()}.part`;
    const handle = await tmpDir.getFileHandle(partName, { create: true });
    const writable = await handle.createWritable({ keepExistingData: false });
    try {
      await writable.write(new Uint8Array([1]));
    } finally {
      await writable.close();
    }
    return true;
  } catch {
    // 权限拒绝 / 配额不足 / API 缺失一律视为 OPFS 不可用
    return false;
  } finally {
    if (tmpDir !== null && partName.length > 0) {
      try {
        await tmpDir.removeEntry(partName);
      } catch {
        // 探针文件删除失败不阻断能力判定，残留交启动对账
      }
    }
  }
}

/**
 * Phase 1 探测：成功后仅确认二进制走 OPFS；元数据后端由 Phase 2 决定。
 * 已判定 SAHPool 冲突时不再回退该结论（冲突是跨标签事实，与单标签探针无关）。
 */
export async function detectCapabilities(): Promise<CapabilityStatus> {
  if (globalThis.isSecureContext === false) {
    setStatus(statusForReason('insecure-context', current));
    return getCapabilities();
  }

  if (!(await probeOpfsWritable())) {
    setStatus(statusForReason('opfs-unavailable', current));
    return getCapabilities();
  }

  if (current.reason === 'sahpool-conflict') {
    return getCapabilities();
  }

  const reason: DegradationReason = current.reason === 'sqlite-unavailable'
    ? 'sqlite-unavailable'
    : 'none';
  setStatus({
    binary: 'opfs',
    metadata: reason === 'sqlite-unavailable' ? 'indexeddb' : current.metadata,
    reason,
    writableOnPrimary: true,
    writableOnFallback: true,
    noticeKey: reason === 'sqlite-unavailable' ? 'storage.degraded.limitedFilter' : current.noticeKey,
  });
  return getCapabilities();
}

/** 获取当前能力快照（浅拷贝，调用方修改不影响内部状态）。 */
export function getCapabilities(): CapabilityStatus {
  return { ...current };
}

/**
 * 写主存储前置断言：SAHPool 冲突时抛 STORAGE_UNAVAILABLE(detail='SAHPOOL_CONFLICT')。
 * 其它降级（OPFS 不可用）不禁止 IndexedDB 降级写入，故不抛错。
 */
export function assertPrimaryWritable(): void {
  if (!current.writableOnPrimary) {
    const detail = current.reason === 'sahpool-conflict'
      ? 'SAHPOOL_CONFLICT'
      : current.reason.toUpperCase();
    throw errStorageUnavailable(detail);
  }
}

/** 订阅能力变更；返回取消订阅函数。订阅时不主动回放当前状态。 */
export function onCapabilityChange(cb: (status: CapabilityStatus) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/**
 * Phase 2 回写 SQLite 探针结果（由 T05 在首次查询后调用）。
 * ok=false + sahpool-conflict 时二进制与元数据双双降级并禁写主存储；
 * ok=false + sqlite-unavailable 时仅元数据降级，二进制维持原选择。
 */
export function applySqliteProbe(result: {
  ok: boolean;
  reason?: 'sahpool-conflict' | 'sqlite-unavailable';
}): void {
  if (result.ok) {
    // 已确认的跨标签冲突 / OPFS 不可用无法被成功的 SQLite 探针推翻
    if (
      current.reason === 'sahpool-conflict' ||
      current.reason === 'insecure-context' ||
      current.reason === 'opfs-unavailable'
    ) {
      return;
    }
    setStatus({
      ...current,
      metadata: 'sqlite',
      reason: 'none',
      noticeKey: null,
    });
    return;
  }

  if (result.reason === 'sahpool-conflict') {
    setStatus(statusForReason('sahpool-conflict', current));
    return;
  }
  setStatus(statusForReason('sqlite-unavailable', current));
}
