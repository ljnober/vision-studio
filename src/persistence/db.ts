/**
 * IndexedDB 数据库定义与连接管理（T03 持久化层基建）。
 * 库名 `vision-studio`，版本 1，含 5 个 object store（schema 冻结，ARCHITECTURE.md 2.3）：
 * - projects    keyPath=id  索引=updatedAt
 * - images      keyPath=id  索引=projectId、projectId_createdAt（复合）
 * - thumbs      keyPath=id  无索引
 * - models      keyPath=id  索引=projectId（记录含 bytes: ArrayBuffer）
 * - annotations keyPath=id  索引=imageId、projectId
 *
 * 红线（共享知识第 6 条）：本目录是全应用唯一 IndexedDB 访问入口；
 * 批量写入必须合并进单事务；写 projects 前先读改写整对象。
 */
import { openDB } from 'idb';
import type { DBSchema, IDBPDatabase } from 'idb';
import { errQuotaExceeded, errStorageUnavailable, isAppErrorLike } from '@shared/errors';
import type { AppError } from '@shared/types';
import type { Annotation, AnnotationId, ImageAssetMeta, ImageId, ModelId, ModelMeta, Project, ProjectId } from '@shared/types';

/** 数据库名（冻结）。 */
export const DB_NAME = 'vision-studio';

/** 数据库版本（冻结；后续 schema 变更须升版本并补 upgrade 迁移分支）。 */
export const DB_VERSION = 1;

/** images store 记录：图像元数据 + 原始 Blob（冻结结构）。 */
export interface ImageRecord extends ImageAssetMeta {
  blob: Blob;
}

/** thumbs store 记录：缩略图二进制（冻结结构）。 */
export interface ThumbRecord {
  id: ImageId;
  blob: Blob;
}

/** models store 记录：模型元数据 + ONNX 二进制（冻结结构）。 */
export interface ModelRecord extends ModelMeta {
  bytes: ArrayBuffer;
}

/** 数据库 schema 声明（idb 泛型参数，与冻结 schema 逐字段一致）。 */
export interface VisionStudioDB extends DBSchema {
  projects: {
    key: ProjectId;
    value: Project;
    indexes: { updatedAt: string };
  };
  images: {
    key: ImageId;
    value: ImageRecord;
    indexes: {
      projectId: ProjectId;
      projectId_createdAt: [ProjectId, string];
    };
  };
  thumbs: {
    key: ImageId;
    value: ThumbRecord;
  };
  models: {
    key: ModelId;
    value: ModelRecord;
    indexes: { projectId: ProjectId };
  };
  annotations: {
    key: AnnotationId;
    value: Annotation;
    indexes: { imageId: ImageId; projectId: ProjectId };
  };
}

/** 持久化层数据库连接类型别名（各模块统一使用）。 */
export type VisionStudioDatabase = IDBPDatabase<VisionStudioDB>;

/** 单例连接缓存；打开失败时重置为 null，允许下次调用重试。 */
let dbPromise: Promise<VisionStudioDatabase> | null = null;

/**
 * 获取数据库连接（幂等，多次调用共享同一连接）。
 * 打开失败（含隐私模式受限）抛 AppError{code:'STORAGE_UNAVAILABLE'}。
 */
export function getDb(): Promise<VisionStudioDatabase> {
  if (dbPromise === null) {
    dbPromise = openDB<VisionStudioDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        const projects = db.createObjectStore('projects', { keyPath: 'id' });
        projects.createIndex('updatedAt', 'updatedAt');

        const images = db.createObjectStore('images', { keyPath: 'id' });
        images.createIndex('projectId', 'projectId');
        images.createIndex('projectId_createdAt', ['projectId', 'createdAt']);

        db.createObjectStore('thumbs', { keyPath: 'id' });

        const models = db.createObjectStore('models', { keyPath: 'id' });
        models.createIndex('projectId', 'projectId');

        const annotations = db.createObjectStore('annotations', { keyPath: 'id' });
        annotations.createIndex('imageId', 'imageId');
        annotations.createIndex('projectId', 'projectId');
      },
    }).catch((error: unknown) => {
      dbPromise = null;
      const message = error instanceof Error ? error.message : String(error);
      throw errStorageUnavailable(`IndexedDB 打开失败：${message}`);
    });
  }
  return dbPromise;
}

/**
 * 将底层 IndexedDB 操作异常归一化为 AppError（持久化层边界统一出口）：
 * - 已是 AppError 形状 → 原样透传（保持错误码语义）；
 * - QuotaExceededError / NS_ERROR_DOM_QUOTA_REACHED → QUOTA_EXCEEDED；
 * - 其余 → STORAGE_UNAVAILABLE（detail=原始消息）。
 */
export function toPersistenceError(error: unknown): AppError {
  if (isAppErrorLike(error)) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  const name = error instanceof Error ? error.name : '';
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED') {
    return errQuotaExceeded(message);
  }
  return errStorageUnavailable(message);
}
