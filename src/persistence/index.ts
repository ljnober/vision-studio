/**
 * 持久化层统一出口（IndexedDB 全应用唯一访问入口）。
 * 状态层/UI 层只允许从 `@persistence`（本文件）导入 API；
 * db.ts 的类型（ImageRecord 等）一并从这里透出，禁止深入引用内部实现模块。
 */
import { createIdbBinaryAdapter, createOpfsBinaryAdapter } from './binaryAdapter';
import { createIdbQueryPorts } from './imageQuery';
import { setBinaryPorts, setQueryPorts } from './ports';

export {
  DB_NAME,
  DB_VERSION,
  getDb,
  toPersistenceError,
} from './db';
export type {
  ImageRecord,
  ModelRecord,
  ThumbRecord,
  VisionStudioDB,
  VisionStudioDatabase,
} from './db';
export {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  patchProject,
  refreshStats,
  saveGraph,
  updateProject,
} from './projectDb';
export {
  countImages,
  deleteImage,
  getImageBlob,
  getImageMeta,
  getThumbBlob,
  importImages,
  listImageAssets,
  putImage,
} from './imageDb';
export {
  countImagesBySource,
  createSource,
  deleteSourceCascade,
  ensureDefaultSource,
  getSource,
  listImagesBySource,
  listSources,
  renameSource,
} from './sourceDb';
export {
  deleteModel,
  getModelBytes,
  getModelMeta,
  listBuiltinModels,
  listModels,
  saveBuiltinModel,
  saveModel,
} from './modelDb';
export {
  countAnnotations,
  deleteAnnotation,
  deleteAnnotationsByImage,
  listAnnotations,
  putAnnotations,
  saveAnnotation,
} from './annotationDb';
export { createThumb } from './thumbnail';
export { getStorageInfo } from './storageInfo';

/* ============================================================================
 * T05 统一出口追加（上方既有 11 组导出逐字保留，顺序/名称未改动）。
 * 首屏红线：本文件及其静态依赖链不得 import @sqlite.org/sqlite-wasm 或 sqlite.worker；
 * SQLite 只在 sqliteClient 内以 new Worker(new URL(...)) 动态创建。
 * ========================================================================== */
export { bootstrapStorage, listInvalidImageIds } from './bootstrap';
export {
  applySqliteProbe,
  assertPrimaryWritable,
  detectCapabilities,
  getCapabilities,
  onCapabilityChange,
} from './capabilities';
export { createIdbBinaryAdapter, createOpfsBinaryAdapter } from './binaryAdapter';
export { saveBuiltinModelStream } from './builtinModelStream';
export {
  createIdbQueryPorts,
  createSqliteQueryPorts,
  queryImages,
} from './imageQuery';
export {
  getMigrationProgress,
  resumeMigrationIfNeeded,
  startMigration,
} from './migration';
export { reconcileStorage } from './reconcile';
export {
  deleteImageCascade,
  deleteProjectCascade,
  deleteSourceImagesCascade,
} from './deletion';

/** 存储统一化内部契约类型（纯类型，编译期擦除，不进入首屏运行时图）。 */
export type {
  BinaryBackend,
  CapabilityStatus,
  DegradationReason,
  ImageMetaRow,
  ImageQueryCursor,
  ImageQueryFilter,
  ImageQueryPage,
  ImageQueryRequest,
  ImageQueryRow,
  ImageSortField,
  MetadataBackend,
  MigrationPhase,
  MigrationProgress,
  ReconcileResult,
  StorageNotice,
} from '@shared/contracts/storage';
export type {
  SqlRequest,
  SqlResponse,
  SqlUnavailableReason,
} from '@shared/contracts/sqliteProtocol';

/* ============================================================================
 * 默认端口注册（T05 集成修复 #12；仅同步代码，既有导出一字未改）。
 *
 * 冻结的 pipeline.worker 直接 import '@persistence' 并在 worker 上下文调用
 * getImageMeta / getImageBlob / getModelBytes，而 worker 从不执行 App 的
 * bootstrapStorage() → getQueryPorts() 抛 QUERY_PORTS_NOT_REGISTERED。
 * 因此在本模块求值时先注册一组保守端口：
 * - 二进制：安全上下文且具备 navigator.storage.getDirectory 时用 OPFS 适配器；
 *   WorkerNavigator 无 storage，故 worker 中必然落到 IDB 降级适配器；
 * - 元数据：统一用 IDB 端口（worker 不可触及主线程的 SQLite worker）。
 *
 * 主线程 bootstrapStorage() 在第一个 await 之前覆盖为自适应包装器，
 * 故本注册只作为 worker 上下文 / bootstrap 之前的兜底，不改变主链路行为。
 * 无 @sqlite.org/sqlite-wasm 或 sqlite.worker 的静态依赖边。
 * ========================================================================== */
const canUseOpfsForDefaultPorts =
  globalThis.isSecureContext !== false &&
  typeof navigator !== 'undefined' &&
  typeof navigator.storage?.getDirectory === 'function';

setBinaryPorts(canUseOpfsForDefaultPorts ? createOpfsBinaryAdapter() : createIdbBinaryAdapter());
setQueryPorts(createIdbQueryPorts());
