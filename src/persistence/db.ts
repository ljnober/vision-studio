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
 *
 * ── 契约版本 v1.3（图像源实体增量，主理人批准）────────────────────────────
 * 【修改】DB_VERSION 1 → 2；VisionStudioDB 新增 imageSources store（index=projectId）
 *         与 images.sourceId 索引。
 * 【新增】upgrade 按 oldVersion 分版本分支；v1→v2 幂等建默认源并回填历史图片 sourceId。
 * 【修改】getDb().catch 改为 toPersistenceError 归一化（配额错误映射 QUOTA_EXCEEDED）。
 * 【不变】DB_NAME / 其余 5 个 store 与索引 / 图片 id 与 createdAt。
 * ─────────────────────────────────────────────────────────────────────────
 */
import { openDB } from 'idb';
import type { DBSchema, IDBPDatabase, IDBPTransaction, StoreNames } from 'idb';
import { errQuotaExceeded, errStorageUnavailable, isAppErrorLike } from '@shared/errors';
import type { AppError } from '@shared/types';
import type {
  Annotation,
  AnnotationId,
  ImageAssetMeta,
  ImageId,
  ImageSource,
  ImageSourceId,
  ModelId,
  ModelMeta,
  Project,
  ProjectId,
} from '@shared/types';
import { newId, nowIso } from '@shared/utils/id';

/** 数据库名（冻结）。 */
export const DB_NAME = 'vision-studio';

/** 数据库版本（v1.3：1 → 2；schema 变更须升版本并补 upgrade 迁移分支）。 */
export const DB_VERSION = 2;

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

/** 数据库 schema 声明（idb 泛型参数；v1.3：新增 imageSources / images.sourceId）。 */
export interface VisionStudioDB extends DBSchema {
  projects: {
    key: ProjectId;
    value: Project;
    indexes: { updatedAt: string };
  };
  imageSources: {
    key: ImageSourceId;
    value: ImageSource;
    indexes: { projectId: ProjectId };
  };
  images: {
    key: ImageId;
    value: ImageRecord;
    indexes: {
      projectId: ProjectId;
      projectId_createdAt: [ProjectId, string];
      sourceId: ImageSourceId;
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

/** 版本变更事务类型（upgrade 专用，可读写全部 store）。 */
type UpgradeTransaction = IDBPTransaction<VisionStudioDB, StoreNames<VisionStudioDB>[], 'versionchange'>;

/**
 * v1→v2 数据回填：
 * 1) 收集 projects ∪ images.projectId 去重项目集合；
 * 2) 每项目先查 isDefault 源，无则建 name='默认图像源'/kind='gallery'/isDefault=true（幂等）；
 * 3) 游标给该项目缺失 sourceId 的历史图片回填，id / createdAt 原样保留。
 * 红线：全程只 await idb 请求，且一律从升级事务 tx 取 store，不新开事务。
 */
async function backfillV2(tx: UpgradeTransaction): Promise<void> {
  const projectIds = new Set<ProjectId>(await tx.objectStore('projects').getAllKeys());
  const images = tx.objectStore('images');
  const sources = tx.objectStore('imageSources');

  // 游标读历史图片的项目归属（images.projectId），与 projects 主键取并集
  let cursor = await images.openCursor();
  while (cursor !== null) {
    projectIds.add(cursor.value.projectId);
    cursor = await cursor.continue();
  }

  for (const projectId of projectIds) {
    const existing = await sources.index('projectId').getAll(projectId);
    let defaultSource: ImageSource | undefined = existing.find((source) => source.isDefault);
    if (defaultSource === undefined) {
      defaultSource = {
        id: newId(),
        projectId,
        name: '默认图像源',
        kind: 'gallery',
        isDefault: true,
        createdAt: nowIso(),
      };
      await sources.put(defaultSource);
    }

    // 只补缺失 sourceId 的记录；历史 v1 记录在类型上是 ImageRecord，运行时该字段为空
    let imageCursor = await images.index('projectId').openCursor(projectId);
    while (imageCursor !== null) {
      const legacySourceId = (imageCursor.value as Partial<ImageRecord>).sourceId;
      if (legacySourceId === undefined) {
        await imageCursor.update({ ...imageCursor.value, sourceId: defaultSource.id });
      }
      imageCursor = await imageCursor.continue();
    }
  }
}

/**
 * 按 oldVersion 分支执行 schema 升级。
 * idb 不会 await upgrade 回调，故本函数内部只 await idb 请求（请求串行发出，事务保持活跃）；
 * 禁止 await 定时器或普通 Promise，否则版本变更事务会自动关闭。
 */
function runUpgrade(
  db: IDBPDatabase<VisionStudioDB>,
  oldVersion: number,
  newVersion: number | null,
  tx: UpgradeTransaction,
): Promise<void> {
  void newVersion; // 对齐 idb upgrade 形参（noUnusedLocals / noUnusedParameters）
  if (oldVersion < 1) {
    // 全新安装：原 5 个 store + 索引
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
  }
  if (oldVersion < 2) {
    // v1 → v2：源实体 store + 图片 sourceId 索引 + 幂等回填
    const sources = db.createObjectStore('imageSources', { keyPath: 'id' });
    sources.createIndex('projectId', 'projectId');
    tx.objectStore('images').createIndex('sourceId', 'sourceId');
    return backfillV2(tx);
  }
  return Promise.resolve();
}

/**
 * 获取数据库连接（幂等，多次调用共享同一连接）。
 * 打开/升级失败：dbPromise 置 null 允许重试，异常经 toPersistenceError 归一化
 * （配额错误 → QUOTA_EXCEEDED，其余 → STORAGE_UNAVAILABLE）。
 */
export function getDb(): Promise<VisionStudioDatabase> {
  if (dbPromise === null) {
    dbPromise = openDB<VisionStudioDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion, newVersion, tx) {
        // idb 不接收 upgrade 回调返回的 Promise；逻辑异常时主动中止版本事务，
        // 由 openDB 的 rejection 走下方 catch 统一归一化。
        void runUpgrade(db, oldVersion, newVersion, tx).catch(() => {
          try {
            tx.abort();
          } catch {
            // 事务可能已中止/提交，忽略重复 abort
          }
        });
      },
    }).catch((error: unknown) => {
      dbPromise = null;
      throw toPersistenceError(error);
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
