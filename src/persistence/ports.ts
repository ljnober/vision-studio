/**
 * 存储端口注册器与提示总线（★ T01 冻结，架构 §3.6）。
 * T02/T03/T04 面向本文件的接口编程，实现体由 T05 的 bootstrapStorage() 统一注册；
 * 未注册时一律抛既有 AppError STORAGE_UNAVAILABLE（不新增错误码）。
 */
import { errStorageUnavailable } from '@shared/errors';
import type { ImageAssetMeta, ImageId, ImageSourceId, ModelId, ProjectId } from '@shared/types';
import type {
  ImageMetaRow,
  ImageQueryPage,
  ImageQueryRequest,
  MigrationPhase,
  StorageNotice,
} from '@shared/contracts/storage';

/** 二进制读写端口：调用方不感知 OPFS / IndexedDB 的实际归属。 */
export interface BinaryPorts {
  putImageBlob(id: ImageId, data: Blob | ReadableStream<Uint8Array>, sizeBytes: number): Promise<void>;
  getImageBlob(id: ImageId): Promise<Blob>;                 // 缺失 → AppError IMAGE_NOT_FOUND
  hasImageBlob(id: ImageId): Promise<boolean>;
  deleteImageBlob(id: ImageId): Promise<void>;              // 幂等：缺失不抛
  putModelBytes(
    id: ModelId, body: ReadableStream<Uint8Array>, expectedBytes: number,
    onChunk?: (received: number) => void, signal?: AbortSignal,
  ): Promise<number>;                                       // 返回实际写入字节数
  getModelBytes(id: ModelId): Promise<Uint8Array>;
  deleteModelBytes(id: ModelId): Promise<void>;
  listFallbackImageIds(): Promise<ImageId[]>;
  listFallbackModelIds(): Promise<ModelId[]>;
  promoteFallbackImage(id: ImageId): Promise<void>;         // 回迁：按 id 幂等
  promoteFallbackModel(id: ModelId): Promise<void>;
  listOpfsImageIds(): Promise<ImageId[]>;                   // 对账用；非 OPFS 后端返回 []
  listOpfsModelIds(): Promise<ModelId[]>;
}

/** 元数据查询端口：SQLite 可用时由 worker 实现，否则由 IDB 复合索引实现。 */
export interface QueryPorts {
  upsertImageMetas(rows: ImageMetaRow[]): Promise<void>;    // 批量单事务（NFR-07）
  getImageMeta(id: ImageId): Promise<ImageAssetMeta | undefined>;
  listImageMetas(projectId: ProjectId): Promise<ImageAssetMeta[]>;
  listImageMetasBySource(sourceId: ImageSourceId): Promise<ImageAssetMeta[]>;
  countImages(projectId: ProjectId): Promise<number>;
  countImagesBySource(sourceId: ImageSourceId): Promise<number>;
  queryImages(req: ImageQueryRequest): Promise<ImageQueryPage>;
  deleteImageMetas(ids: ImageId[]): Promise<void>;
  deleteImageMetasBySource(sourceId: ImageSourceId): Promise<ImageId[]>;
  deleteImageMetasByProject(projectId: ProjectId): Promise<ImageId[]>;
  listImageIdsByProject(projectId: ProjectId): Promise<ImageId[]>;
  listImageIdsBySource(sourceId: ImageSourceId): Promise<ImageId[]>;
  markInvalid(ids: ImageId[], invalid: boolean): Promise<void>;
  listInvalidImageIds(): Promise<ImageId[]>;
}

/** 当前注册的二进制端口；null 表示尚未注册。 */
let binaryPorts: BinaryPorts | null = null;

/** 当前注册的元数据端口；null 表示尚未注册。 */
let queryPorts: QueryPorts | null = null;

/** 提示订阅集合；emit 时遍历快照，允许回调内取消订阅。 */
const noticeListeners = new Set<(n: StorageNotice) => void>();

/** 注册二进制端口（同一会话可覆盖，用于能力降级切换）。 */
export function setBinaryPorts(p: BinaryPorts): void {
  binaryPorts = p;
}

/** 获取二进制端口；未注册时抛 STORAGE_UNAVAILABLE。 */
export function getBinaryPorts(): BinaryPorts {
  if (binaryPorts === null) {
    throw errStorageUnavailable('BINARY_PORTS_NOT_REGISTERED');
  }
  return binaryPorts;
}

/** 注册元数据端口（同一会话可覆盖，用于能力降级切换）。 */
export function setQueryPorts(p: QueryPorts): void {
  queryPorts = p;
}

/** 获取元数据端口；未注册时抛 STORAGE_UNAVAILABLE。 */
export function getQueryPorts(): QueryPorts {
  if (queryPorts === null) {
    throw errStorageUnavailable('QUERY_PORTS_NOT_REGISTERED');
  }
  return queryPorts;
}

/** 广播存储提示；单个订阅者异常不影响其它订阅者。 */
export function emitStorageNotice(n: StorageNotice): void {
  for (const cb of Array.from(noticeListeners)) {
    try {
      cb(n);
    } catch {
      // 提示通道为旁路：订阅者异常不得阻断主流程
    }
  }
}

/** 订阅存储提示；返回取消订阅函数。 */
export function onStorageNotice(cb: (n: StorageNotice) => void): () => void {
  noticeListeners.add(cb);
  return () => {
    noticeListeners.delete(cb);
  };
}

/** 迁移任务标记（localStorage，跨会话续跑）。 */
export const MIGRATION_MARKER_KEY = 'vision-studio-storage-migration';

/** 迁移标记结构；schema 固定为 4，与 DB_VERSION 对齐。 */
export interface MigrationMarker {
  schema: 4; phase: MigrationPhase; lastId: string | null;
  done: number; total: number; updatedAt: string;
}
