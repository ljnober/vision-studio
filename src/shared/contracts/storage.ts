/**
 * 存储统一化内部契约（★ T01 冻结，架构 §3.6）。
 * 本文件只声明纯类型，不含运行时逻辑、不新增错误码、不修改任何冻结契约文件。
 * 所有并行任务（T02/T03/T04/T05）只依赖此处与 @persistence/ports 的接口。
 */
import type {
  ImageAssetMeta,
  ImageId,
  ImageSourceId,
  ModelId,
  ProjectId,
} from '@shared/types';

/** 二进制后端：OPFS 主路径 / IndexedDB 降级 store。 */
export type BinaryBackend = 'opfs' | 'indexeddb';

/** 元数据后端：SQLite WASM / IndexedDB 复合索引。 */
export type MetadataBackend = 'sqlite' | 'indexeddb';

/** 降级原因；'none' 表示全能力可用。 */
export type DegradationReason =
  | 'none'
  | 'insecure-context'
  | 'opfs-unavailable'
  | 'sahpool-conflict'
  | 'sqlite-unavailable';

/** 当前存储能力状态（由 T02 探测、T05 订阅展示）。 */
export interface CapabilityStatus {
  binary: BinaryBackend;
  metadata: MetadataBackend;
  reason: DegradationReason;
  /** OPFS/SQLite 是否可写（sahpool-conflict=false；opfs-unavailable=true） */
  writableOnPrimary: boolean;
  /** IndexedDB 降级 store 是否可写（两种降级均为 true） */
  writableOnFallback: boolean;
  noticeKey: 'storage.degraded.otherTab'
    | 'storage.degraded.limitedFilter'
    | 'storage.degraded.opfsUnavailable'
    | null;
}

/** 允许的组合排序字段（白名单，禁止任意列名透传）。 */
export type ImageSortField = 'createdAt' | 'fileName' | 'sizeBytes' | 'width' | 'height';

/** 图像组合筛选条件；projectId 必填，其余可选。 */
export interface ImageQueryFilter {
  projectId: ProjectId;
  sourceIds?: ImageSourceId[];
  fileNameContains?: string;              // P1 前缀/包含；P2 换 FTS
  createdFrom?: string; createdTo?: string;   // ISO 8601 UTC
  sizeMin?: number; sizeMax?: number;
  widthMin?: number; widthMax?: number;
  heightMin?: number; heightMax?: number;
}

/** keyset 分页游标：value 为排序列当行原值，id 作 tie-breaker。 */
export interface ImageQueryCursor { value: string | number; id: ImageId; }

/** 组合查询请求；limit 默认 200、上限 500。 */
export interface ImageQueryRequest {
  filter: ImageQueryFilter;
  sortBy: ImageSortField;
  sortDir: 'asc' | 'desc';
  limit?: number;
  cursor?: ImageQueryCursor | null;
}

/** 查询结果行：冻结元数据 + 失效标记 + 可选扩展字段。 */
export interface ImageQueryRow extends ImageAssetMeta {
  invalid: boolean;
  relativePath?: string;
  hash?: string;
}

/** 单页查询结果；nextCursor=null 表示已到末页。 */
export interface ImageQueryPage { rows: ImageQueryRow[]; nextCursor: ImageQueryCursor | null; }

/** 元数据行别名（QueryPorts 批量写入使用）。 */
export type ImageMetaRow = ImageQueryRow;

/** 后台迁移阶段。 */
export type MigrationPhase = 'idle' | 'models' | 'images' | 'done';

/** 迁移进度快照。 */
export interface MigrationProgress {
  phase: MigrationPhase; done: number; total: number;
  running: boolean; lastId: ImageId | ModelId | null;
}

/** 启动对账结果。 */
export interface ReconcileResult {
  scanned: number; orphanFilesDeleted: number;
  invalidRecordsMarked: number; skipped: number;
}

/** 非阻断提示通道载荷（once=true 表示每会话只提示一次）。 */
export interface StorageNotice {
  key: 'storage.degraded.otherTab' | 'storage.degraded.limitedFilter'
     | 'storage.degraded.opfsUnavailable' | 'storage.reconcile.invalid'
     | 'storage.migration.done';
  once: boolean;
  severity: 'info' | 'warning';
  params?: Record<string, string | number>;
}
