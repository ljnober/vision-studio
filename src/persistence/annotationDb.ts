/**
 * 标注持久化模块（annotations store，索引 imageId/projectId）：
 * 按项目/按图查询、单条保存、批量事务写（性能红线：禁止循环单条写=跨事务逐条）、
 * 单条删除、按图清空、计数。
 */
import { errInvalidParams } from '@shared/errors';
import type { Annotation, AnnotationId, ImageId, ProjectId } from '@shared/types';
import { getDb, toPersistenceError } from './db';

/** 标注结构基础校验：id/projectId/imageId 不得为空；缺失抛 AppError{code:'INVALID_PARAMS'}。 */
function assertAnnotation(a: Annotation): void {
  if (a.id === '' || a.projectId === '' || a.imageId === '') {
    throw errInvalidParams(
      `标注缺少必需标识：id=${a.id || '空'} projectId=${a.projectId || '空'} imageId=${a.imageId || '空'}`,
    );
  }
}

/**
 * 按项目列出标注；imageId 给定时只取该图（全部按 createdAt 升序，即标注绘制顺序）。
 * imageId 全局唯一（nanoid），跨项目过滤仅作防御性兜底。
 */
export async function listAnnotations(
  projectId: ProjectId,
  imageId?: ImageId,
): Promise<Annotation[]> {
  try {
    const db = await getDb();
    const items =
      imageId === undefined
        ? await db.getAllFromIndex('annotations', 'projectId', projectId)
        : await db.getAllFromIndex('annotations', 'imageId', imageId);
    const filtered =
      imageId === undefined ? items : items.filter((a) => a.projectId === projectId);
    return filtered.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 单条保存（同 id 覆盖写）。 */
export async function saveAnnotation(a: Annotation): Promise<void> {
  assertAnnotation(a);
  try {
    const db = await getDb();
    await db.put('annotations', a);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 批量事务写：全部 put 合并进单事务后一次提交。
 * 性能红线：禁止循环内跨事务逐条 await（同事务内顺序 put 为冻结允许的唯一批量写法）。
 * 空数组直接返回，不开启事务；任一条缺标识抛 INVALID_PARAMS（提交前整体拒绝）。
 */
export async function putAnnotations(items: Annotation[]): Promise<void> {
  if (items.length === 0) {
    return;
  }
  for (const item of items) {
    assertAnnotation(item);
  }
  try {
    const db = await getDb();
    const tx = db.transaction('annotations', 'readwrite');
    for (const item of items) {
      tx.store.put(item);
    }
    await tx.done;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 删除单条标注。不存在时幂等结束（delete 为空操作）。 */
export async function deleteAnnotation(id: AnnotationId): Promise<void> {
  try {
    const db = await getDb();
    await db.delete('annotations', id);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 删除某图全部标注（imageId 索引游标批量删除，单事务）。 */
export async function deleteAnnotationsByImage(imageId: ImageId): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction('annotations', 'readwrite');
    let cursor = await tx.store.index('imageId').openCursor(imageId);
    while (cursor !== null) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.done;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 项目标注计数（projectId 索引 count）。 */
export async function countAnnotations(projectId: ProjectId): Promise<number> {
  try {
    const db = await getDb();
    return await db.countFromIndex('annotations', 'projectId', projectId);
  } catch (error) {
    throw toPersistenceError(error);
  }
}
