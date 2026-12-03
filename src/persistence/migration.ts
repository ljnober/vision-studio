/**
 * v2 → v3 → v4 后台迁移（T04，架构 §3.6 / §4 ⑤ / §6 共享约定）。
 *
 * 设计要点：
 * - v2 的 models.bytes / images.blob 留在原 store 中由后台任务搬运；versionchange 只建 store/index；
 * - 顺序：模型（v3）→ 图像（v4），每批 200，按 id 游标推进，批间让出主线程；
 * - 幂等键为 id：目标二进制已存在则跳过写入，元数据写回后记录不再带 bytes/blob；
 * - marker 落在 localStorage[MIGRATION_MARKER_KEY]，每批提交一次，中断重启从 lastId 之后续跑；
 * - schema 不因迁移失败回滚；失败保留 marker 供下次重试；不自动删除任何元数据记录。
 */
import type { ImageMetaRow, MigrationProgress } from '@shared/contracts/storage';
import type { ImageAssetMeta, ModelMeta } from '@shared/types';
import { nowIso } from '@shared/utils/id';
import {
  getDb,
  toPersistenceError,
  toStorageError,
} from './db';
import type { VisionStudioDatabase } from './db';
import {
  emitStorageNotice,
  getBinaryPorts,
  getQueryPorts,
  MIGRATION_MARKER_KEY,
} from './ports';
import type { MigrationMarker } from './ports';
import type { LegacyImageRecord, LegacyModelRecord } from './db';

/** 迁移选项：进度回调 + 取消信号。 */
export interface MigrationOptions {
  onProgress?: (p: MigrationProgress) => void;
  signal?: AbortSignal;
}

/** 每批处理条数（与 §6 批量事务约定一致）。 */
const MIGRATION_BATCH_SIZE = 200;

/** 初始进度快照（模块内可变状态，调用方拿到的是副本）。 */
let progress: MigrationProgress = {
  phase: 'idle', done: 0, total: 0, running: false, lastId: null,
};

/** 同一会话内正在执行的迁移任务；重复调用共享同一个 Promise，避免并发双跑。 */
let runningTask: Promise<MigrationProgress> | null = null;

/** 把 marker 转成对外进度快照；running 由调用方按生命周期指定。 */
function markerToProgress(marker: MigrationMarker, running: boolean): MigrationProgress {
  return {
    phase: marker.phase,
    done: marker.done,
    total: marker.total,
    running,
    lastId: marker.lastId,
  };
}

/** 结构性校验 localStorage 里的 marker；任何字段异常都视为无 marker。 */
function isMarker(value: unknown): value is MigrationMarker {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<MigrationMarker>;
  const phaseOk =
    candidate.phase === 'idle' ||
    candidate.phase === 'models' ||
    candidate.phase === 'images' ||
    candidate.phase === 'done';
  return (
    candidate.schema === 4 &&
    phaseOk &&
    (candidate.lastId === null || typeof candidate.lastId === 'string') &&
    typeof candidate.done === 'number' && Number.isFinite(candidate.done) &&
    typeof candidate.total === 'number' && Number.isFinite(candidate.total) &&
    typeof candidate.updatedAt === 'string'
  );
}

/** 读取 marker；localStorage 不可用或内容损坏时返回 null（内存态仍可续跑）。 */
function readMarker(): MigrationMarker | null {
  try {
    if (typeof localStorage === 'undefined') {
      return null;
    }
    const raw = localStorage.getItem(MIGRATION_MARKER_KEY);
    if (raw === null || raw === '') {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    return isMarker(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 提交 marker：先持久化（失败则退化为仅内存，不中断迁移），再同步内存进度。
 * 迁移执行期间 running 恒为 true，收尾处显式置 false。
 */
function writeMarker(marker: MigrationMarker): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(MIGRATION_MARKER_KEY, JSON.stringify(marker));
    }
  } catch {
    // localStorage 被禁用/配额不足：保留内存 marker，本次会话内仍可续跑
  }
  progress = markerToProgress(marker, true);
}

/** 推送进度；订阅者异常不得阻断后台迁移。 */
function emitProgress(opts: MigrationOptions): void {
  if (opts.onProgress === undefined) {
    return;
  }
  try {
    opts.onProgress({ ...progress });
  } catch {
    // 进度展示为旁路，消费方异常不影响数据迁移
  }
}

/** 检查取消信号；取消时抛标准 AbortError，由调用方决定如何呈现。 */
function throwIfAborted(signal?: AbortSignal): void {
  if (signal !== undefined && signal.aborted) {
    throw new DOMException('迁移已取消', 'AbortError');
  }
}

/** 批间让出主线程，保证输入与渲染可响应（不使用 Worker，避免首屏静态依赖）。 */
function yieldToMain(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** 统计某 store 中仍带 legacy 二进制字段的记录数（全游标只读，不载入二进制内容）。 */
async function countLegacy(
  db: VisionStudioDatabase,
  store: 'models' | 'images',
  field: 'bytes' | 'blob',
): Promise<number> {
  const tx = db.transaction(store, 'readonly');
  let cursor = await tx.store.openCursor();
  let count = 0;
  while (cursor !== null) {
    const value = cursor.value as unknown as Record<string, unknown>;
    if (value[field] !== undefined) {
      count += 1;
    }
    cursor = await cursor.continue();
  }
  await tx.done;
  return count;
}

/** 检测单个 store 是否存在待迁移记录；命中首条即停，仍正常结束事务。 */
async function hasLegacyInStore(
  db: VisionStudioDatabase,
  store: 'models' | 'images',
  field: 'bytes' | 'blob',
): Promise<boolean> {
  const tx = db.transaction(store, 'readonly');
  let cursor = await tx.store.openCursor();
  let found = false;
  while (cursor !== null) {
    const value = cursor.value as unknown as Record<string, unknown>;
    if (value[field] !== undefined) {
      found = true;
      break;
    }
    cursor = await cursor.continue();
  }
  await tx.done;
  return found;
}

/**
 * 检测库中是否还有 v2 遗留二进制。
 * 即使 marker=done 也要复核：localStorage 与 IDB 可能被分别清理（§6 防御条款）。
 */
async function hasAnyLegacy(db: VisionStudioDatabase): Promise<{ models: boolean; images: boolean }> {
  return {
    models: await hasLegacyInStore(db, 'models', 'bytes'),
    images: await hasLegacyInStore(db, 'images', 'blob'),
  };
}

/**
 * 读取一批待迁移记录：从 lastId 之后（不含）按主键升序游标，只收含 legacy 字段的记录。
 * 只读游标在事务内一次性走完，随后开启独立写事务，避免读写事务交叉死锁。
 */
async function readLegacyBatch<T>(
  db: VisionStudioDatabase,
  store: 'models' | 'images',
  field: 'bytes' | 'blob',
  lastId: string | null,
  limit: number,
): Promise<T[]> {
  const tx = db.transaction(store, 'readonly');
  const range = lastId === null ? undefined : IDBKeyRange.lowerBound(lastId, true);
  let cursor = await tx.store.openCursor(range);
  const batch: T[] = [];
  while (cursor !== null && batch.length < limit) {
    const value = cursor.value as unknown as Record<string, unknown>;
    if (value[field] !== undefined) {
      batch.push(cursor.value as unknown as T);
    }
    cursor = await cursor.continue();
  }
  await tx.done;
  return batch;
}

/** 剥离 legacy bytes，得到可写回 models store 的纯元数据。 */
function toModelMeta(record: LegacyModelRecord): ModelMeta {
  return {
    id: record.id,
    projectId: record.projectId,
    fileName: record.fileName,
    sizeBytes: record.sizeBytes,
    createdAt: record.createdAt,
  };
}

/** 剥离 legacy blob，得到 QueryPorts 批量写入所需的元数据行。 */
function toImageRow(record: LegacyImageRecord): ImageMetaRow {
  return {
    id: record.id,
    projectId: record.projectId,
    sourceId: record.sourceId,
    fileName: record.fileName,
    width: record.width,
    height: record.height,
    sizeBytes: record.sizeBytes,
    mimeType: record.mimeType,
    createdAt: record.createdAt,
    thumbWidth: record.thumbWidth,
    thumbHeight: record.thumbHeight,
    invalid: false,
  };
}

/** 剥离 legacy blob，得到可写回 images store 的纯元数据。 */
function toImageMeta(record: LegacyImageRecord): ImageAssetMeta {
  const { id, projectId, sourceId, fileName, width, height, sizeBytes,
    mimeType, createdAt, thumbWidth, thumbHeight } = record;
  return { id, projectId, sourceId, fileName, width, height, sizeBytes,
    mimeType, createdAt, thumbWidth, thumbHeight };
}

/** 一批 models 纯元数据合并进单事务写回（NFR-07）。 */
async function writePureModels(db: VisionStudioDatabase, metas: readonly ModelMeta[]): Promise<void> {
  if (metas.length === 0) {
    return;
  }
  const tx = db.transaction('models', 'readwrite');
  for (const meta of metas) {
    tx.store.put(meta);
  }
  await tx.done;
}

/** 一批 images 纯元数据合并进单事务写回（SQLite 模式下保留兼容副本，不含 blob）。 */
async function writePureImages(db: VisionStudioDatabase, metas: readonly ImageAssetMeta[]): Promise<void> {
  if (metas.length === 0) {
    return;
  }
  const tx = db.transaction('images', 'readwrite');
  for (const meta of metas) {
    tx.store.put(meta);
  }
  await tx.done;
}

/**
 * v2 → v3 模型迁移：逐批写字节到 BinaryPorts，再把去掉 bytes 的纯元数据单事务写回。
 * 目标二进制已存在（listOpfsModelIds ∪ listFallbackModelIds）则跳过写入，按 id 幂等。
 */
async function migrateModels(
  db: VisionStudioDatabase,
  marker: MigrationMarker,
  opts: MigrationOptions,
): Promise<void> {
  const binary = getBinaryPorts();
  if (marker.total === 0) {
    marker.total = await countLegacy(db, 'models', 'bytes');
  }
  const existing = new Set<string>([
    ...(await binary.listOpfsModelIds()),
    ...(await binary.listFallbackModelIds()),
  ]);

  while (marker.done < marker.total) {
    throwIfAborted(opts.signal);
    const batch = await readLegacyBatch<LegacyModelRecord>(
      db, 'models', 'bytes', marker.lastId, MIGRATION_BATCH_SIZE,
    );
    if (batch.length === 0) {
      // marker 与实际记录不一致（如记录被外部清理）：防御性收尾，避免死循环
      marker.done = marker.total;
      writeMarker(marker);
      emitProgress(opts);
      break;
    }

    const metas: ModelMeta[] = [];
    for (const record of batch) {
      throwIfAborted(opts.signal);
      if (!existing.has(record.id)) {
        await binary.putModelBytes(
          record.id,
          new Blob([record.bytes]).stream(),
          record.bytes.byteLength,
          undefined,
          opts.signal,
        );
        existing.add(record.id);
      }
      metas.push(toModelMeta(record));
    }

    await writePureModels(db, metas);
    marker.lastId = batch[batch.length - 1].id;
    marker.done = Math.min(marker.done + batch.length, marker.total);
    marker.updatedAt = nowIso();
    writeMarker(marker);
    emitProgress(opts);
    await yieldToMain();
  }
}

/**
 * v2 → v4 图像迁移：逐批写 Blob 到 BinaryPorts → QueryPorts 批量写元数据
 * （SQLite 主源或 IDB 降级源，单源原则）→ 单事务写回去掉 blob 的纯元数据。
 * hasImageBlob 为真的 id 直接跳过文件写入，按 id 幂等。
 */
async function migrateImages(
  db: VisionStudioDatabase,
  marker: MigrationMarker,
  opts: MigrationOptions,
): Promise<void> {
  const binary = getBinaryPorts();
  const query = getQueryPorts();
  if (marker.total === 0) {
    marker.total = await countLegacy(db, 'images', 'blob');
  }

  while (marker.done < marker.total) {
    throwIfAborted(opts.signal);
    const batch = await readLegacyBatch<LegacyImageRecord>(
      db, 'images', 'blob', marker.lastId, MIGRATION_BATCH_SIZE,
    );
    if (batch.length === 0) {
      marker.done = marker.total;
      writeMarker(marker);
      emitProgress(opts);
      break;
    }

    const rows: ImageMetaRow[] = [];
    const pureMetas: ImageAssetMeta[] = [];
    for (const record of batch) {
      throwIfAborted(opts.signal);
      const exists = await binary.hasImageBlob(record.id);
      if (!exists) {
        await binary.putImageBlob(record.id, record.blob, record.blob.size);
      }
      rows.push(toImageRow(record));
      pureMetas.push(toImageMeta(record));
    }

    await query.upsertImageMetas(rows);
    await writePureImages(db, pureMetas);
    marker.lastId = batch[batch.length - 1].id;
    marker.done = Math.min(marker.done + batch.length, marker.total);
    marker.updatedAt = nowIso();
    writeMarker(marker);
    emitProgress(opts);
    await yieldToMain();
  }
}

/** 归一化迁移异常：保留 AppError 语义，其余按持久化/存储边界工厂转换。 */
function normalizeMigrationError(error: unknown): never {
  if (error instanceof DOMException && error.name === 'AbortError') {
    throw error;
  }
  try {
    throw error;
  } catch (inner) {
    throw toStorageError(toPersistenceError(inner));
  }
}

/** 迁移主流程：检测遗留数据 → 按阶段推进 → 收尾写 done marker 并广播完成提示。 */
async function executeMigration(opts: MigrationOptions): Promise<MigrationProgress> {
  throwIfAborted(opts.signal);
  let db: VisionStudioDatabase;
  try {
    db = await getDb();
  } catch (error) {
    return normalizeMigrationError(error);
  }

  let legacy: { models: boolean; images: boolean };
  try {
    legacy = await hasAnyLegacy(db);
  } catch (error) {
    return normalizeMigrationError(error);
  }

  const stored = readMarker();
  if (!legacy.models && !legacy.images) {
    // 无遗留二进制：直接落 done marker，避免每次启动都弹"迁移完成"
    const finalMarker: MigrationMarker = stored !== null && stored.phase === 'done'
      ? stored
      : {
        schema: 4,
        phase: 'done',
        lastId: null,
        done: stored?.done ?? 0,
        total: stored?.total ?? 0,
        updatedAt: nowIso(),
      };
    writeMarker(finalMarker);
    progress = markerToProgress(finalMarker, false);
    emitProgress(opts);
    return { ...progress };
  }

  // marker=done 但库里仍有 legacy 记录：重置为 models 阶段重跑（防御 localStorage 与 IDB 分别清理）
  let marker: MigrationMarker;
  if (stored !== null && stored.phase !== 'done') {
    marker = { ...stored };
  } else {
    marker = { schema: 4, phase: 'models', lastId: null, done: 0, total: 0, updatedAt: nowIso() };
  }
  if (legacy.models && marker.phase !== 'models') {
    marker.phase = 'models';
    marker.lastId = null;
    marker.done = 0;
    marker.total = 0;
  }

  progress = markerToProgress(marker, true);
  emitProgress(opts);

  try {
    if (marker.phase === 'models') {
      if (legacy.models) {
        await migrateModels(db, marker, opts);
      }
      marker.phase = 'images';
      marker.lastId = null;
      marker.done = 0;
      marker.total = 0;
      marker.updatedAt = nowIso();
      writeMarker(marker);
      emitProgress(opts);
      await yieldToMain();
    }

    if (marker.phase === 'images') {
      if (legacy.images) {
        await migrateImages(db, marker, opts);
      }
    }

    marker.phase = 'done';
    marker.done = marker.total;
    marker.lastId = null;
    marker.updatedAt = nowIso();
    writeMarker(marker);
    progress = markerToProgress(marker, false);
    emitProgress(opts);
    emitStorageNotice({ key: 'storage.migration.done', once: true, severity: 'info' });
    return { ...progress };
  } catch (error) {
    // 失败不回滚 schema；marker 停留在最后成功批次，下次启动续跑
    return normalizeMigrationError(error);
  }
}

/**
 * 启动（或续跑）后台迁移。重复调用共享同一任务 Promise，保证单会话只跑一次。
 * 成功返回最终进度；取消/失败按 AbortError / AppError 抛出，marker 保留以便重试。
 */
export async function startMigration(opts: MigrationOptions = {}): Promise<MigrationProgress> {
  if (runningTask !== null) {
    return runningTask;
  }
  const task = executeMigration(opts);
  runningTask = task.finally(() => {
    runningTask = null;
  });
  return runningTask;
}

/**
 * 启动兜底：读 marker 决定是否续跑；后台任务失败不外抛、
 * 也不清除标记，保证启动流程不被存储迁移阻断。
 */
export async function resumeMigrationIfNeeded(opts: MigrationOptions = {}): Promise<void> {
  try {
    await startMigration(opts);
  } catch {
    // 保留 marker，下次启动从 lastId 之后重试；不打断 bootstrap
  }
}

/** 当前进度快照（从未启动时若已有 marker，返回 marker 中的离线快照）。 */
export function getMigrationProgress(): MigrationProgress {
  if (progress.phase === 'idle' && !progress.running) {
    const marker = readMarker();
    if (marker !== null) {
      return markerToProgress(marker, false);
    }
  }
  return { ...progress };
}
