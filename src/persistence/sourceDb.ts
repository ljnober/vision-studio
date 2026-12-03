/**
 * 图像源持久化模块（imageSources store；v1.3 增量）：
 * 源 CRUD、默认源幂等兜底、单事务级联删除（imageSources/images/thumbs/annotations）。
 * 契约与顺序见 ARCHITECTURE-source-increment.md §3.3 / §4 ④。
 * 红线：批量/级联写合并进单事务；错误码复用（源不存在/默认源删除 → INVALID_PARAMS，
 * 项目不存在 → PROJECT_NOT_FOUND），底层异常统一经 toPersistenceError 归一化。
 */
import { errInvalidParams, errProjectNotFound } from '@shared/errors';
import type {
  ImageAssetMeta,
  ImageId,
  ImageSource,
  ImageSourceId,
  ImageSourceKind,
  ProjectId,
} from '@shared/types';
import { newId, nowIso } from '@shared/utils/id';
import { getDb, toPersistenceError } from './db';
import { deleteSourceImagesCascade } from './deletion';
import { getQueryPorts } from './ports';

/**
 * 校验源名称：去首尾空白后不得为空（空名 → AppError{code:'INVALID_PARAMS'}）。
 * 返回 trimmed 后的名称，供创建/重命名共用，避免两处口径漂移。
 */
function assertSourceName(name: string, detail: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw errInvalidParams(detail);
  }
  return trimmed;
}

/**
 * 新建图像源：先在项目事务内确认项目存在，再写入 imageSources。
 * isDefault 默认为 false；源 id / createdAt 由 newId() / nowIso() 生成。
 * 项目不存在 → AppError{code:'PROJECT_NOT_FOUND'}；空名 → INVALID_PARAMS。
 */
export async function createSource(
  projectId: ProjectId,
  name: string,
  kind: ImageSourceKind,
  isDefault = false,
): Promise<ImageSource> {
  const trimmed = assertSourceName(name, `图像源名称不能为空（收到"${name}"）`);
  try {
    const db = await getDb();
    const tx = db.transaction(['projects', 'imageSources'], 'readwrite');
    const project = await tx.objectStore('projects').get(projectId);
    if (project === undefined) {
      await tx.done;
      throw errProjectNotFound(projectId);
    }
    const source: ImageSource = {
      id: newId(),
      projectId,
      name: trimmed,
      kind,
      isDefault,
      createdAt: nowIso(),
    };
    await tx.objectStore('imageSources').put(source);
    await tx.done;
    return source;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 项目默认源兜底：按 projectId 索引查 isDefault===true，命中则原样复用（幂等）；
 * 否则在同一事务内建 name='默认图像源' / kind='gallery' / isDefault=true 的源。
 * 项目不存在 → AppError{code:'PROJECT_NOT_FOUND'}；重复调用返回同一条记录。
 */
export async function ensureDefaultSource(projectId: ProjectId): Promise<ImageSource> {
  try {
    const db = await getDb();
    const tx = db.transaction(['projects', 'imageSources'], 'readwrite');
    const projects = tx.objectStore('projects');
    const sources = tx.objectStore('imageSources');
    const project = await projects.get(projectId);
    if (project === undefined) {
      await tx.done;
      throw errProjectNotFound(projectId);
    }
    const existing = await sources.index('projectId').getAll(projectId);
    const defaultSource = existing.find((source) => source.isDefault);
    if (defaultSource !== undefined) {
      await tx.done;
      return defaultSource;
    }
    const source: ImageSource = {
      id: newId(),
      projectId,
      name: '默认图像源',
      kind: 'gallery',
      isDefault: true,
      createdAt: nowIso(),
    };
    await sources.put(source);
    await tx.done;
    return source;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 项目全部图像源（projectId 索引查询，按 createdAt 升序）。 */
export async function listSources(projectId: ProjectId): Promise<ImageSource[]> {
  try {
    const db = await getDb();
    const sources = await db.getAllFromIndex('imageSources', 'projectId', projectId);
    return sources.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 按 id 取图像源；不存在返回 undefined。 */
export async function getSource(id: ImageSourceId): Promise<ImageSource | undefined> {
  try {
    const db = await getDb();
    return await db.get('imageSources', id);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 重命名图像源：不影响 isDefault 标记与其他字段（读改写整对象）。
 * 空名或源不存在 → AppError{code:'INVALID_PARAMS'}（detail 写具体原因）。
 */
export async function renameSource(id: ImageSourceId, name: string): Promise<ImageSource> {
  const trimmed = assertSourceName(name, `图像源名称不能为空（收到"${name}"）`);
  try {
    const db = await getDb();
    const tx = db.transaction('imageSources', 'readwrite');
    const existing = await tx.store.get(id);
    if (existing === undefined) {
      await tx.done;
      throw errInvalidParams(`图像源不存在（id=${id}）`);
    }
    const renamed: ImageSource = { ...existing, name: trimmed };
    await tx.store.put(renamed);
    await tx.done;
    return renamed;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 级联删除图像源（冻结签名不变）：委托 T04 删除编排，按
 * 「文件 → 元数据 → IDB(thumbs/annotations/images/source)」顺序分批清理。
 * 返回被删图片 id 数组，供上层清理 imageStore.selectedId / pipeline 显式输入。
 * 源不存在 / 默认源删除仍抛 AppError{code:'INVALID_PARAMS'}（校验在编排层完成）。
 */
export async function deleteSourceCascade(id: ImageSourceId): Promise<{ imageIds: ImageId[] }> {
  try {
    return await deleteSourceImagesCascade(id);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 某源下全部图像元数据：委托 QueryPorts（SQLite 主源 / IDB 降级源），
 * 全量语义与 createdAt 降序由端口实现保证。契约签名见 contracts/persistence.ts。
 */
export async function listImagesBySource(sourceId: ImageSourceId): Promise<ImageAssetMeta[]> {
  try {
    return await getQueryPorts().listImageMetasBySource(sourceId);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 某源下图像计数：委托 QueryPorts，与 listImagesBySource 保持同一元数据源。 */
export async function countImagesBySource(sourceId: ImageSourceId): Promise<number> {
  try {
    return await getQueryPorts().countImagesBySource(sourceId);
  } catch (error) {
    throw toPersistenceError(error);
  }
}
