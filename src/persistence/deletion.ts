/**
 * 级联删除编排（T04，架构 §3.6 / §4 ④ / §6 共享约定）。
 *
 * 固定清理顺序（跨存储无原子事务，故顺序即契约）：
 *   ① BinaryPorts 删文件（OPFS / 降级 Blob store，幂等）
 *   ② QueryPorts 删元数据（SQLite 或 IDB 降级源，批量单事务）
 *   ③ IndexedDB 删 thumbs / annotations / models / imageSources / projects
 *
 * 约束：
 * - 单图 / 源 / 项目三级删除全部幂等；所有 delete 忽略"不存在"，不抛 IMAGE_NOT_FOUND；
 * - 每批 ≤ 200 个 id，批内文件并发删、元数据一次批量删、IDB 残留合并进单事务；
 * - 只依赖 T01 冻结的 ports.ts 与 db.ts，不直连 T02/T03 私有模块；
 * - 残留交给启动对账（reconcile.ts），失败不回滚已删文件。
 */
import { errInvalidParams } from '@shared/errors';
import type { ImageId, ImageSourceId, ProjectId } from '@shared/types';
import { getDb, toPersistenceError } from './db';
import { getBinaryPorts, getQueryPorts } from './ports';

/** 删除分批上限（NFR-07 / 架构 §6：删除分批 ≤ 200）。 */
const DELETE_BATCH_SIZE = 200;

/**
 * 把 id 列表切成 ≤200 的批次；空数组返回空列表，不产生空批次。
 * 使用只读切片，不修改入参。
 */
function chunkIds<T>(ids: readonly T[]): T[][] {
  const batches: T[][] = [];
  for (let start = 0; start < ids.length; start += DELETE_BATCH_SIZE) {
    batches.push(ids.slice(start, start + DELETE_BATCH_SIZE));
  }
  return batches;
}

/**
 * 单事务删除一批图像的 IDB 残留：thumbs + annotations(imageId 索引) + images。
 *
 * 说明：SQLite 作为元数据源时，IDB images 可能仍有迁移前遗留的纯元数据副本；
 * 一并删除可避免下次降级读取到已删图像。QueryPorts 走 IDB 降级时，此处的
 * images.delete 为空操作（幂等），不会造成二次删除错误。
 */
async function deleteImageResidues(imageIds: readonly ImageId[]): Promise<void> {
  if (imageIds.length === 0) {
    return;
  }
  const db = await getDb();
  const tx = db.transaction(['thumbs', 'annotations', 'images'], 'readwrite');
  const thumbs = tx.objectStore('thumbs');
  const annotations = tx.objectStore('annotations');
  const images = tx.objectStore('images');

  // 批量删除请求在同一事务内排队提交，禁止循环内跨事务逐条写
  for (const imageId of imageIds) {
    thumbs.delete(imageId);
    images.delete(imageId);
  }
  for (const imageId of imageIds) {
    let cursor = await annotations.index('imageId').openCursor(imageId);
    while (cursor !== null) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
  }
  await tx.done;
}

/**
 * 级联删除单张图像：先删二进制文件，再删元数据，最后单事务清理缩略图与标注。
 * 幂等：重复删除同一 id 不抛错（文件/元数据/IDB 的 delete 均忽略不存在）。
 */
export async function deleteImageCascade(id: ImageId): Promise<void> {
  try {
    const binary = getBinaryPorts();
    const query = getQueryPorts();
    await binary.deleteImageBlob(id);
    await query.deleteImageMetas([id]);
    await deleteImageResidues([id]);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 级联删除图像源下的全部图像，再删源本体，返回被清理的图像 id。
 *
 * 校验语义与冻结 API 一致：源不存在 / 默认源删除均抛 INVALID_PARAMS。
 * 每批 ≤ 200：批内先并发删文件，再一次性删元数据，最后单事务清 IDB 残留。
 * 图像 id 取 QueryPorts（当前元数据源）与 IDB images 索引的并集，兼容
 * SQLite 模式下尚未迁走的 legacy 记录。
 */
export async function deleteSourceImagesCascade(
  id: ImageSourceId,
): Promise<{ imageIds: ImageId[] }> {
  try {
    const db = await getDb();
    const source = await db.get('imageSources', id);
    if (source === undefined) {
      throw errInvalidParams(`图像源不存在（id=${id}）`);
    }
    if (source.isDefault) {
      throw errInvalidParams(`默认图像源不可删除（id=${id}）`);
    }

    const query = getQueryPorts();
    const binary = getBinaryPorts();
    const metaIds = await query.listImageIdsBySource(id);
    const legacyIds = await db.getAllKeysFromIndex('images', 'sourceId', id);
    const imageIds = Array.from(new Set<ImageId>([...metaIds, ...legacyIds]));

    for (const batch of chunkIds(imageIds)) {
      // ① 文件：批内并发删除，端口内部保证幂等
      await Promise.all(batch.map((imageId) => binary.deleteImageBlob(imageId)));
      // ② 元数据：一次批量调用 = SQLite 单条多值 SQL / IDB 单事务
      await query.deleteImageMetas(batch);
      // ③ IDB 残留：单事务
      await deleteImageResidues(batch);
    }

    // 源本体最后删，避免中途失败后图像已无源归属
    const tx = db.transaction('imageSources', 'readwrite');
    await tx.store.delete(id);
    await tx.done;
    return { imageIds };
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 级联删除项目：全部图像（分批）→ 模型文件与 models 元数据 → 图像源 → 项目本体。
 * 幂等：项目不存在时各 delete 均为空操作，不抛 PROJECT_NOT_FOUND。
 * 模型二进制按 getAllKeysFromIndex 的结果并发删除后，再在单事务里清理
 * models / annotations / imageSources / projects 四类 IDB 记录。
 */
export async function deleteProjectCascade(id: ProjectId): Promise<void> {
  try {
    const db = await getDb();
    const query = getQueryPorts();
    const binary = getBinaryPorts();

    // 图像：当前元数据源 + legacy IDB 索引并集，逐批按固定顺序清理
    const metaIds = await query.listImageIdsByProject(id);
    const legacyIds = await db.getAllKeysFromIndex('images', 'projectId', id);
    const imageIds = Array.from(new Set<ImageId>([...metaIds, ...legacyIds]));
    for (const batch of chunkIds(imageIds)) {
      await Promise.all(batch.map((imageId) => binary.deleteImageBlob(imageId)));
      await query.deleteImageMetas(batch);
      await deleteImageResidues(batch);
    }

    // 模型：先取键，删文件，再与其余 IDB 记录合并进单事务
    const modelIds = await db.getAllKeysFromIndex('models', 'projectId', id);
    await Promise.all(modelIds.map((modelId) => binary.deleteModelBytes(modelId)));

    const tx = db.transaction(['models', 'annotations', 'imageSources', 'projects'], 'readwrite');
    const models = tx.objectStore('models');
    for (const modelId of modelIds) {
      models.delete(modelId);
    }
    let annotationCursor = await tx.objectStore('annotations').index('projectId').openCursor(id);
    while (annotationCursor !== null) {
      await annotationCursor.delete();
      annotationCursor = await annotationCursor.continue();
    }
    let sourceCursor = await tx.objectStore('imageSources').index('projectId').openCursor(id);
    while (sourceCursor !== null) {
      await sourceCursor.delete();
      sourceCursor = await sourceCursor.continue();
    }
    await tx.objectStore('projects').delete(id);
    await tx.done;
  } catch (error) {
    throw toPersistenceError(error);
  }
}
