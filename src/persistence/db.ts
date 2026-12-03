/**
 * IndexedDB 数据库定义与连接管理（T03 持久化层基建）。
 * 库名 `vision-studio`，版本 4（存储统一化 T01）：
 * - projects / imageSources / annotations / thumbs：形状与 v2 保持一致；
 * - images / models：v4 起只存纯元数据，二进制由 OPFS / 降级 store 承载；
 * - imageBlobs / modelBlobs：降级专用 Blob store，无索引、不参与列表查询。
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
 * ── 契约版本 v4.0（存储统一化 T01）─────────────────────────────────────────
 * 【修改】DB_VERSION 2 → 4；类型拆分为纯元数据记录 + legacy 读取类型。
 * 【新增】modelBlobs(v3) / imageBlobs(v4) 与 images 的 4 个复合索引。
 * 【约束】versionchange 只建 store/index，不删 bytes/blob、不搬数据、不等待文件 IO。
 * 【新增】toStorageError：OPFS/SQLite 异常归一化（不新增错误码）。
 * ─────────────────────────────────────────────────────────────────────────
 */
import { openDB } from 'idb';
import type { DBSchema, IDBPDatabase, IDBPTransaction, StoreNames } from 'idb';
import {
  errQuotaExceeded,
  errStorageUnavailable,
  errUnknown,
  isAppErrorLike,
} from '@shared/errors';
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

/** 数据库版本（v4：纯元数据 + 降级 Blob store + 复合索引）。 */
export const DB_VERSION = 4;

/** images store 记录：v4 起为纯元数据，二进制挂在 OPFS / imageBlobs。 */
export type ImageRecord = ImageAssetMeta;

/** v2 legacy 图像记录：仅供迁移读取，不写回 store。 */
export type LegacyImageRecord = ImageAssetMeta & { blob: Blob };

/** thumbs store 记录：缩略图二进制（仍留在 IndexedDB）。 */
export interface ThumbRecord {
  id: ImageId;
  blob: Blob;
}

/** models store 记录：v3 起为纯元数据，字节挂在 OPFS / modelBlobs。 */
export type ModelRecord = ModelMeta;

/** v2 legacy 模型记录：仅供迁移读取，不写回 store。 */
export type LegacyModelRecord = ModelMeta & { bytes: ArrayBuffer };

/** v4 新增：IndexedDB 降级图像二进制记录（无索引）。 */
export interface ImageBlobRecord { id: ImageId; blob: Blob; }

/** v3 新增：IndexedDB 降级模型二进制记录（无索引）。 */
export interface ModelBlobRecord { id: ModelId; blob: Blob; }

/** 数据库 schema 声明（idb 泛型参数；v4 含全部 store 与复合索引）。 */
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
      projectId_createdAt_id: [ProjectId, string, ImageId];
      projectId_sourceId_createdAt: [ProjectId, ImageSourceId, string];
      projectId_fileName: [ProjectId, string];
      projectId_sizeBytes: [ProjectId, number];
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
  imageBlobs: {
    key: ImageId;
    value: ImageBlobRecord;
  };
  modelBlobs: {
    key: ModelId;
    value: ModelBlobRecord;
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
 * 禁止 await 定时器、文件 IO 或普通 Promise，否则版本变更事务会自动关闭。
 */
async function runUpgrade(
  db: IDBPDatabase<VisionStudioDB>,
  oldVersion: number,
  newVersion: number | null,
  tx: UpgradeTransaction,
): Promise<void> {
  void newVersion; // 对齐 idb upgrade 形参（noUnusedLocals / noUnusedParameters）

  if (oldVersion < 1) {
    // 全新安装：一次性建齐 v4 全部 store / index，避免后续分支重复创建
    const projects = db.createObjectStore('projects', { keyPath: 'id' });
    projects.createIndex('updatedAt', 'updatedAt');

    const images = db.createObjectStore('images', { keyPath: 'id' });
    images.createIndex('projectId', 'projectId');
    images.createIndex('projectId_createdAt', ['projectId', 'createdAt']);
    images.createIndex('sourceId', 'sourceId');
    images.createIndex('projectId_createdAt_id', ['projectId', 'createdAt', 'id']);
    images.createIndex('projectId_sourceId_createdAt', ['projectId', 'sourceId', 'createdAt']);
    images.createIndex('projectId_fileName', ['projectId', 'fileName']);
    images.createIndex('projectId_sizeBytes', ['projectId', 'sizeBytes']);

    db.createObjectStore('thumbs', { keyPath: 'id' });

    const models = db.createObjectStore('models', { keyPath: 'id' });
    models.createIndex('projectId', 'projectId');

    const annotations = db.createObjectStore('annotations', { keyPath: 'id' });
    annotations.createIndex('imageId', 'imageId');
    annotations.createIndex('projectId', 'projectId');

    const sources = db.createObjectStore('imageSources', { keyPath: 'id' });
    sources.createIndex('projectId', 'projectId');

    db.createObjectStore('modelBlobs', { keyPath: 'id' });
    db.createObjectStore('imageBlobs', { keyPath: 'id' });
  }

  if (oldVersion < 2) {
    // v1 → v2：源实体 store + 图片 sourceId 索引（新鲜安装已在上一分支建齐）
    if (oldVersion >= 1) {
      const sources = db.createObjectStore('imageSources', { keyPath: 'id' });
      sources.createIndex('projectId', 'projectId');
      tx.objectStore('images').createIndex('sourceId', 'sourceId');
    }
    // 回填只读取写 IDB 请求，不触碰文件；放在建 store/index 之后统一执行
    await backfillV2(tx);
  }

  if (oldVersion < 3) {
    // v2 → v3：新增降级模型 Blob store（不剥离存量 bytes，交给后台迁移任务）
    if (oldVersion >= 1) {
      db.createObjectStore('modelBlobs', { keyPath: 'id' });
    }
  }

  if (oldVersion < 4) {
    // v3 → v4：新增降级图像 Blob store + 4 个复合索引；只 createIndex，不搬数据
    if (oldVersion >= 1) {
      db.createObjectStore('imageBlobs', { keyPath: 'id' });
      const images = tx.objectStore('images');
      images.createIndex('projectId_createdAt_id', ['projectId', 'createdAt', 'id']);
      images.createIndex('projectId_sourceId_createdAt', ['projectId', 'sourceId', 'createdAt']);
      images.createIndex('projectId_fileName', ['projectId', 'fileName']);
      images.createIndex('projectId_sizeBytes', ['projectId', 'sizeBytes']);
    }
  }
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

/** SAHPool 池被其它标签占用时的 detail 标记（共享知识第 6 条约定）。 */
const SAHPOOL_CONFLICT = 'SAHPOOL_CONFLICT';

/** SQLite WASM / SAH VFS 不可用时的 detail 标记。 */
const SQLITE_UNAVAILABLE = 'SQLITE_UNAVAILABLE';

/**
 * 识别 OPFS/SQLite 底层异常的降级原因；返回 null 表示归为 UNKNOWN。
 * 兼容 worker 回传的 'sahpool-conflict' / 'sqlite-unavailable' 与原生错误文案。
 */
function detectStorageMarker(name: string, message: string): string | null {
  const text = `${name} ${message}`.toLowerCase();
  if (
    text.includes('sahpool_conflict') ||
    text.includes('sahpool-conflict') ||
    (text.includes('sahpool') && (
      text.includes('lock') || text.includes('busy') ||
      text.includes('occupied') || text.includes('in use')
    ))
  ) {
    return SAHPOOL_CONFLICT;
  }
  if (
    text.includes('sqlite_unavailable') ||
    text.includes('sqlite-unavailable') ||
    (text.includes('sqlite') && (
      text.includes('unavailable') || text.includes('not available') ||
      text.includes('failed to load')
    ))
  ) {
    return SQLITE_UNAVAILABLE;
  }
  return null;
}

/**
 * 将 OPFS / SQLite WASM 异常归一化为 AppError（新增出口，不改动 toPersistenceError）：
 * - 已是 AppError 形状 → 原样透传；
 * - 配额异常 → QUOTA_EXCEEDED；
 * - SAHPool 锁冲突 / SQLite 不可用 → STORAGE_UNAVAILABLE，detail 固定为对应标记；
 * - 其余 → UNKNOWN。
 */
export function toStorageError(error: unknown): AppError {
  if (isAppErrorLike(error)) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  const name = error instanceof Error ? error.name : '';
  if (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    message.toLowerCase().includes('quota exceeded')
  ) {
    return errQuotaExceeded(message);
  }
  const marker = detectStorageMarker(name, message);
  if (marker !== null) {
    return errStorageUnavailable(marker);
  }
  return errUnknown(message);
}
