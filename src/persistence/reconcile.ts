/**
 * 启动对账（T04，架构 §3.6 / §4 ⑥ / Q4 裁决）。
 *
 * 比对四方 id 集合：
 *   - QueryPorts 图像元数据（按项目枚举，单一元数据源）
 *   - BinaryPorts.listOpfsImageIds / listFallbackImageIds（原图）
 *   - BinaryPorts.listOpfsModelIds / listFallbackModelIds（模型字节）
 *   - IndexedDB thumbs / models / annotations（非迁移型记录）
 *
 * 处置规则：
 *   - 有文件无记录 → 删除孤儿文件（含 IDB 孤儿缩略图）；
 *   - 有记录无文件 → QueryPorts.markInvalid(ids, true) + 一次性 warning 提示，
 *     记录保留供手动 deleteImage 清除；绝不自动删元数据；
 *   - 模型记录无文件 → 无 invalid 标记语义，计入 skipped，保留待人工处理。
 *
 * 全程遵守 signal；批量 markInvalid 与批量删缩略图均为单事务/单条多值调用。
 */
import type { ReconcileResult } from '@shared/contracts/storage';
import type { ImageId, ModelId } from '@shared/types';
import { getDb, toPersistenceError } from './db';
import { emitStorageNotice, getBinaryPorts, getQueryPorts } from './ports';

/** 检查取消信号；取消时抛标准 AbortError。 */
function throwIfAborted(signal?: AbortSignal): void {
  if (signal !== undefined && signal.aborted) {
    throw new DOMException('对账已取消', 'AbortError');
  }
}

/**
 * 启动对账：扫描图像/模型三方状态，清理孤儿文件、标记失效图像记录。
 * 结果中 scanned 为参与比对的实体总数（图像 id ∪ 文件 id ∪ 缩略图 id ∪ 模型 id）；
 * skipped 为按 Q4 策略保留、未自动处置的记录数（已失效图像 + 无文件的模型记录）。
 */
export async function reconcileStorage(
  opts?: { signal?: AbortSignal },
): Promise<ReconcileResult> {
  const signal = opts?.signal;
  const result: ReconcileResult = {
    scanned: 0,
    orphanFilesDeleted: 0,
    invalidRecordsMarked: 0,
    skipped: 0,
  };

  try {
    throwIfAborted(signal);
    const db = await getDb();
    const binary = getBinaryPorts();
    const query = getQueryPorts();

    // ① 元数据侧：遍历项目，聚合 QueryPorts 的图像 id 全集；同时取已失效集合
    const projects = await db.getAll('projects');
    const queryImageIds = new Set<ImageId>();
    const metaImageIds = new Set<ImageId>();
    for (const project of projects) {
      throwIfAborted(signal);
      const ids = await query.listImageIdsByProject(project.id);
      for (const id of ids) {
        queryImageIds.add(id);
        metaImageIds.add(id);
      }
      // 兼容 SQLite 主源下尚未清掉的 IDB legacy 记录：有记录就不算孤儿文件，
      // 但只有 QueryPorts 中的 id 才参与 invalid 标记（避免对不存在的行做无效更新）
      const legacyIds = await db.getAllKeysFromIndex('images', 'projectId', project.id);
      for (const id of legacyIds) {
        metaImageIds.add(id);
      }
    }
    throwIfAborted(signal);
    const alreadyInvalid = new Set<ImageId>(await query.listInvalidImageIds());
    const modelMetaIds = new Set<ModelId>(await db.getAllKeys('models'));
    const thumbIds = new Set<ImageId>(await db.getAllKeys('thumbs'));

    // ② 文件侧：OPFS 与降级 store 取并集（任一后端存在即视为文件存在）
    const [opfsImages, fallbackImages, opfsModels, fallbackModels] = await Promise.all([
      binary.listOpfsImageIds(),
      binary.listFallbackImageIds(),
      binary.listOpfsModelIds(),
      binary.listFallbackModelIds(),
    ]);
    throwIfAborted(signal);
    const imageFileIds = new Set<ImageId>([...opfsImages, ...fallbackImages]);
    const modelFileIds = new Set<ModelId>([...opfsModels, ...fallbackModels]);

    result.scanned =
      metaImageIds.size + imageFileIds.size + thumbIds.size +
      modelMetaIds.size + modelFileIds.size;

    // ③ 有文件无记录：孤儿文件逐个删（端口 delete 幂等）
    for (const id of imageFileIds) {
      throwIfAborted(signal);
      if (!metaImageIds.has(id)) {
        await binary.deleteImageBlob(id);
        result.orphanFilesDeleted += 1;
      }
    }
    for (const id of modelFileIds) {
      throwIfAborted(signal);
      if (!modelMetaIds.has(id)) {
        await binary.deleteModelBytes(id);
        result.orphanFilesDeleted += 1;
      }
    }

    // 孤儿缩略图（图像记录已不存在）合并进单事务删除
    const orphanThumbs = Array.from(thumbIds).filter((id) => !metaImageIds.has(id));
    if (orphanThumbs.length > 0) {
      throwIfAborted(signal);
      const tx = db.transaction('thumbs', 'readwrite');
      for (const id of orphanThumbs) {
        tx.store.delete(id);
      }
      await tx.done;
      result.orphanFilesDeleted += orphanThumbs.length;
    }

    // ④ 有记录无文件：批量标记失效；已失效的不再重复标记，计入 skipped
    const invalidIds = Array.from(queryImageIds).filter(
      (id) => !imageFileIds.has(id) && !alreadyInvalid.has(id),
    );
    result.skipped += alreadyInvalid.size;
    if (invalidIds.length > 0) {
      throwIfAborted(signal);
      await query.markInvalid(invalidIds, true);
      result.invalidRecordsMarked = invalidIds.length;
      emitStorageNotice({
        key: 'storage.reconcile.invalid',
        once: true,
        severity: 'warning',
        params: { count: invalidIds.length },
      });
    }

    // 模型记录无文件：无 invalid 语义，保留记录待人工处理
    for (const id of modelMetaIds) {
      throwIfAborted(signal);
      if (!modelFileIds.has(id)) {
        result.skipped += 1;
      }
    }

    return result;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    throw toPersistenceError(error);
  }
}
