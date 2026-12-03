/**
 * 不读字节的图像元数据查询层（T03，架构 §3.6 / §4 ③）。
 *
 * 两套 QueryPorts 实现严格同语义：
 * - createSqliteQueryPorts：经 sqliteClient 把组合筛选 / 排序 / keyset 分页放进 worker；
 * - createIdbQueryPorts：SQLite 不可用时用 v4 复合索引 + 内存过滤/排序 + keyset 降级。
 * queryImages 为统一内部入口：按能力状态选择后端，SQLite 探测失败自动降级并通知 T02。
 * 两条路径都只返回 ImageQueryRow / ImageAssetMeta，永不读取 blob / bytes。
 */
import { toAppError } from '@shared/errors';
import type { AppError, ImageAssetMeta, ImageId, ImageSourceId, ProjectId } from '@shared/types';
import type {
  ImageMetaRow,
  ImageQueryCursor,
  ImageQueryFilter,
  ImageQueryPage,
  ImageQueryRequest,
  ImageQueryRow,
  ImageSortField,
} from '@shared/contracts/storage';
import { getDb, toPersistenceError } from './db';
import type { ImageRecord } from './db';
import type { QueryPorts } from './ports';
import { getSqliteClient } from './sqliteClient';
import type { SqlUnavailableReason } from '@shared/contracts/sqliteProtocol';

/** 默认 / 最大分页条数（与 worker 侧保持一致）。 */
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;

/** IDB 降级可使用的复合索引（均来自 db.ts 的 VisionStudioDB schema）。 */
type IdbImageIndex =
  | 'projectId'
  | 'projectId_createdAt_id'
  | 'projectId_sourceId_createdAt'
  | 'projectId_fileName'
  | 'projectId_sizeBytes';

/** 记录上可能存在的扩展元数据字段（SQLite 单源时的字段，降级 store 也保留）。 */
type ExtendedRecord = ImageRecord & {
  invalid?: boolean;
  relativePath?: string;
  hash?: string;
};

/** 能力模块的可选结构（T02 并行落盘，动态导入以免静态耦合）。 */
interface CapabilityModule {
  getCapabilities?: () => {
    metadata?: 'sqlite' | 'indexeddb';
    reason?: 'none' | 'insecure-context' | 'opfs-unavailable' | 'sahpool-conflict' | 'sqlite-unavailable';
  };
  applySqliteProbe?: (result: { ok: boolean; reason?: SqlUnavailableReason }) => void;
}

/** 规范化分页条数：缺省 200、上限 500。 */
function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit) || limit <= 0) {
    return DEFAULT_LIMIT;
  }
  return Math.min(MAX_LIMIT, Math.floor(limit));
}

/** 从 AppError.detail 反解 SQLite 降级原因。 */
function reasonFromError(error: AppError): SqlUnavailableReason | null {
  if (error.code !== 'STORAGE_UNAVAILABLE') {
    return null;
  }
  if (error.detail === 'SAHPOOL_CONFLICT') {
    return 'sahpool-conflict';
  }
  if (error.detail === 'SQLITE_UNAVAILABLE') {
    return 'sqlite-unavailable';
  }
  return null;
}

/** 只保留冻结的 ImageAssetMeta 字段。 */
function toAssetMeta(row: ImageQueryRow): ImageAssetMeta {
  return {
    id: row.id,
    projectId: row.projectId,
    sourceId: row.sourceId,
    fileName: row.fileName,
    width: row.width,
    height: row.height,
    sizeBytes: row.sizeBytes,
    mimeType: row.mimeType,
    createdAt: row.createdAt,
    thumbWidth: row.thumbWidth,
    thumbHeight: row.thumbHeight,
  };
}

/** IDB 记录 → 查询行：显式挑字段，顺带兼容迁移中的 legacy 记录（含 blob 也不会被带出）。 */
function toQueryRow(record: ImageRecord): ImageQueryRow {
  const extra = record as ExtendedRecord;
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
    invalid: extra.invalid === true,
    relativePath: extra.relativePath,
    hash: extra.hash,
  };
}

/** 查询行 → 可写 IDB 记录：剥离任何二进制字段，仅保留元数据与失效标记。 */
function toStoredRecord(row: ImageMetaRow): ExtendedRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    sourceId: row.sourceId,
    fileName: row.fileName,
    width: row.width,
    height: row.height,
    sizeBytes: row.sizeBytes,
    mimeType: row.mimeType,
    createdAt: row.createdAt,
    thumbWidth: row.thumbWidth,
    thumbHeight: row.thumbHeight,
    invalid: row.invalid,
    relativePath: row.relativePath,
    hash: row.hash,
  };
}

/** 取排序列原值作为游标；fileName 的大小写归一只在比较时进行。 */
function sortValueOf(row: ImageQueryRow, sortBy: ImageSortField): string | number {
  switch (sortBy) {
    case 'createdAt':
      return row.createdAt;
    case 'fileName':
      return row.fileName;
    case 'sizeBytes':
      return row.sizeBytes;
    case 'width':
      return row.width;
    case 'height':
      return row.height;
    default:
      return row.createdAt;
  }
}

/** 排序值比较：字符串按字典序，数字按数值序。 */
function compareSortValues(
  left: string | number,
  right: string | number,
): number {
  if (typeof left === 'string') {
    const lhs = left.toLowerCase();
    const rhs = typeof right === 'string' ? right.toLowerCase() : String(right);
    return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
  }
  const rh = typeof right === 'number' ? right : Number(right);
  if (!Number.isFinite(rh)) {
    return 0;
  }
  return left < rh ? -1 : left > rh ? 1 : 0;
}

/** 内存行比较：先按排序列，再以 id 作 tie-breaker。 */
function compareRows(
  left: ImageQueryRow,
  right: ImageQueryRow,
  sortBy: ImageSortField,
  sortDir: 'asc' | 'desc',
): number {
  const columnComparison = compareSortValues(sortValueOf(left, sortBy), sortValueOf(right, sortBy));
  const direction = sortDir === 'asc' ? 1 : -1;
  if (columnComparison !== 0) {
    return columnComparison * direction;
  }
  const idComparison = left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  return idComparison * direction;
}

/** 判断行是否位于游标之后（keyset 语义）。 */
function passesCursor(
  row: ImageQueryRow,
  cursor: ImageQueryCursor | null,
  sortBy: ImageSortField,
  sortDir: 'asc' | 'desc',
): boolean {
  if (cursor === null) {
    return true;
  }
  const comparison = compareSortValues(sortValueOf(row, sortBy), cursor.value);
  if (comparison === 0) {
    return sortDir === 'desc' ? row.id < cursor.id : row.id > cursor.id;
  }
  return sortDir === 'desc' ? comparison < 0 : comparison > 0;
}

/** 内存过滤：语义与 worker 的 SQL WHERE 逐项对齐。 */
function matchesFilter(row: ImageQueryRow, filter: ImageQueryFilter): boolean {
  const sourceIds = filter.sourceIds ?? [];
  if (sourceIds.length > 0 && !sourceIds.includes(row.sourceId)) {
    return false;
  }
  if (
    filter.fileNameContains !== undefined &&
    !row.fileName.toLowerCase().includes(filter.fileNameContains.toLowerCase())
  ) {
    return false;
  }
  if (filter.createdFrom !== undefined && row.createdAt < filter.createdFrom) {
    return false;
  }
  if (filter.createdTo !== undefined && row.createdAt > filter.createdTo) {
    return false;
  }
  if (filter.sizeMin !== undefined && row.sizeBytes < filter.sizeMin) {
    return false;
  }
  if (filter.sizeMax !== undefined && row.sizeBytes > filter.sizeMax) {
    return false;
  }
  if (filter.widthMin !== undefined && row.width < filter.widthMin) {
    return false;
  }
  if (filter.widthMax !== undefined && row.width > filter.widthMax) {
    return false;
  }
  if (filter.heightMin !== undefined && row.height < filter.heightMin) {
    return false;
  }
  if (filter.heightMax !== undefined && row.height > filter.heightMax) {
    return false;
  }
  return true;
}

/**
 * 按排序字段挑选 v4 复合索引，并据游标构造 IDBKeyRange。
 *
 * IDB 键序逐元素比较，且数组类型恒大于字符串/数字：用标量 only(projectId)
 * 打多元数组索引会永远匹配不到。因此无游标时必须给出「前缀起点 → 前缀 + []
 * 终点」的覆盖区间；游标方向同样要按索引元数处理同值行边界。
 */
function pickIndex(req: ImageQueryRequest): { index: IdbImageIndex; range: IDBKeyRange } {
  const projectId = req.filter.projectId;
  const sourceIds = req.filter.sourceIds ?? [];
  const cursor = req.cursor ?? null;
  const direction = req.sortDir === 'asc' ? 'lower' : 'upper';

  /** 覆盖前缀下全部子键：[] 在 IDB 键序中最大，故上界用 [prefix, []]。 */
  const prefixRange = (prefix: IDBValidKey[]): IDBKeyRange =>
    IDBKeyRange.bound(prefix as IDBValidKey, [...prefix, []] as IDBValidKey);

  /**
   * 游标起点键用包含边界，同值行留给 passesCursor 的 id tie-breaker 精确过滤。
   * includeAllEqual=true 用于第三元为 id 的索引：降序上界必须放宽到
   * [prefix, value, []]，否则同 createdAt 的行会因 id 更大被排除。
   */
  const cursorRange = (
    prefix: IDBValidKey[],
    value: string | number,
    includeAllEqual: boolean,
  ): IDBKeyRange => {
    const key = [...prefix, value] as IDBValidKey;
    if (direction === 'lower') {
      return IDBKeyRange.lowerBound(key);
    }
    return IDBKeyRange.upperBound(
      includeAllEqual ? ([...prefix, value, []] as IDBValidKey) : key,
    );
  };

  if (req.sortBy === 'createdAt' && sourceIds.length === 1) {
    // 索引键 [projectId, sourceId, createdAt]：无第三元 id，原上界即可包含同值行
    const prefix: IDBValidKey[] = [projectId, sourceIds[0]];
    return {
      index: 'projectId_sourceId_createdAt',
      range: cursor !== null && typeof cursor.value === 'string'
        ? cursorRange(prefix, cursor.value, false)
        : prefixRange(prefix),
    };
  }
  if (req.sortBy === 'createdAt') {
    // 索引键 [projectId, createdAt, id]：降序需把同 createdAt 的全部 id 纳入范围
    return {
      index: 'projectId_createdAt_id',
      range: cursor !== null && typeof cursor.value === 'string'
        ? cursorRange([projectId], cursor.value, true)
        : prefixRange([projectId]),
    };
  }
  if (req.sortBy === 'fileName') {
    // 索引键 [projectId, fileName]：无第三元
    return {
      index: 'projectId_fileName',
      range: cursor !== null && typeof cursor.value === 'string'
        ? cursorRange([projectId], cursor.value, false)
        : prefixRange([projectId]),
    };
  }
  if (req.sortBy === 'sizeBytes') {
    // 索引键 [projectId, sizeBytes]：无第三元
    return {
      index: 'projectId_sizeBytes',
      range: cursor !== null && typeof cursor.value === 'number'
        ? cursorRange([projectId], cursor.value, false)
        : prefixRange([projectId]),
    };
  }
  // width / height 无专用复合索引：走 projectId 单字段索引后在内存中排序
  return { index: 'projectId', range: IDBKeyRange.only(projectId) };
}

/** 读取能力模块（可选）：模块缺失或异常一律视为未知，不阻断查询。 */
async function readCapabilityModule(): Promise<CapabilityModule | null> {
  try {
    const module = await import('./capabilities') as CapabilityModule;
    return module;
  } catch {
    return null;
  }
}

/**
 * 读取当前元数据源。
 * T02 的初始状态是 metadata='indexeddb' 且 reason='none'（尚未探测），
 * 此时仍须由首次查询触发 SQLite Phase2；只有明确降级原因才直接走 IDB。
 */
async function readMetadataBackend(): Promise<'sqlite' | 'indexeddb' | null> {
  const module = await readCapabilityModule();
  const status = module?.getCapabilities?.();
  if (status === undefined) {
    return null;
  }
  if (status.metadata === 'sqlite') {
    return 'sqlite';
  }
  return status.reason === 'none' ? null : 'indexeddb';
}

/** 把 SQLite 探针结果回写 T02 能力状态（若模块已就绪），成功 / 失败均幂等。 */
async function notifySqliteProbe(result: {
  ok: boolean;
  reason?: SqlUnavailableReason;
}): Promise<void> {
  const module = await readCapabilityModule();
  module?.applySqliteProbe?.(result);
}

/**
 * 创建 IndexedDB 降级查询端口：只用 images 纯元数据 + v4 复合索引。
 * 批量写合并进单事务；所有读路径显式挑字段，绝不触碰 blob / bytes。
 */
export function createIdbQueryPorts(): QueryPorts {
  /** 批量写元数据（单事务）。 */
  const upsert = async (rows: readonly ImageMetaRow[]): Promise<void> => {
    if (rows.length === 0) {
      return;
    }
    try {
      const db = await getDb();
      const tx = db.transaction('images', 'readwrite');
      for (const row of rows) {
        await tx.store.put(toStoredRecord(row));
      }
      await tx.done;
    } catch (error) {
      throw toPersistenceError(error);
    }
  };

  /** 按项目列出元数据（createdAt 降序）。 */
  const listByProject = async (projectId: ProjectId): Promise<ImageQueryRow[]> => {
    try {
      const db = await getDb();
      const records = await db.getAllFromIndex('images', 'projectId', projectId);
      return records
        .map(toQueryRow)
        .sort((a, b) => compareRows(a, b, 'createdAt', 'desc'));
    } catch (error) {
      throw toPersistenceError(error);
    }
  };

  /** 按源列出元数据（createdAt 降序，sourceId 索引）。 */
  const listBySource = async (sourceId: ImageSourceId): Promise<ImageQueryRow[]> => {
    try {
      const db = await getDb();
      const records = await db.getAllFromIndex('images', 'sourceId', sourceId);
      return records
        .map(toQueryRow)
        .sort((a, b) => compareRows(a, b, 'createdAt', 'desc'));
    } catch (error) {
      throw toPersistenceError(error);
    }
  };

  return {
    upsertImageMetas: upsert,

    async getImageMeta(id: ImageId): Promise<ImageAssetMeta | undefined> {
      try {
        const db = await getDb();
        const record = await db.get('images', id);
        return record === undefined ? undefined : toAssetMeta(toQueryRow(record));
      } catch (error) {
        throw toPersistenceError(error);
      }
    },

    listImageMetas: async (projectId: ProjectId): Promise<ImageAssetMeta[]> =>
      (await listByProject(projectId)).map(toAssetMeta),

    listImageMetasBySource: async (sourceId: ImageSourceId): Promise<ImageAssetMeta[]> =>
      (await listBySource(sourceId)).map(toAssetMeta),

    async countImages(projectId: ProjectId): Promise<number> {
      try {
        const db = await getDb();
        return await db.countFromIndex('images', 'projectId', projectId);
      } catch (error) {
        throw toPersistenceError(error);
      }
    },

    async countImagesBySource(sourceId: ImageSourceId): Promise<number> {
      try {
        const db = await getDb();
        return await db.countFromIndex('images', 'sourceId', sourceId);
      } catch (error) {
        throw toPersistenceError(error);
      }
    },

    async queryImages(req: ImageQueryRequest): Promise<ImageQueryPage> {
      try {
        const limit = normalizeLimit(req.limit);
        const { index, range } = pickIndex(req);
        const db = await getDb();
        const tx = db.transaction('images', 'readonly');
        const direction = req.sortDir === 'asc' ? 'next' : 'prev';
        let idbCursor = await tx.store.index(index).openCursor(range, direction);
        const candidates: ImageQueryRow[] = [];
        while (idbCursor !== null) {
          const row = toQueryRow(idbCursor.value);
          if (
            matchesFilter(row, req.filter) &&
            passesCursor(row, req.cursor ?? null, req.sortBy, req.sortDir)
          ) {
            candidates.push(row);
          }
          idbCursor = await idbCursor.continue();
        }
        candidates.sort((a, b) => compareRows(a, b, req.sortBy, req.sortDir));
        const hasMore = candidates.length > limit;
        const rows = hasMore ? candidates.slice(0, limit) : candidates;
        const lastRow = rows[rows.length - 1];
        const nextCursor = hasMore && lastRow !== undefined
          ? { value: sortValueOf(lastRow, req.sortBy), id: lastRow.id }
          : null;
        return { rows, nextCursor };
      } catch (error) {
        throw toPersistenceError(error);
      }
    },

    async deleteImageMetas(ids: ImageId[]): Promise<void> {
      if (ids.length === 0) {
        return;
      }
      try {
        const db = await getDb();
        const tx = db.transaction('images', 'readwrite');
        for (const id of ids) {
          await tx.store.delete(id);
        }
        await tx.done;
      } catch (error) {
        throw toPersistenceError(error);
      }
    },

    async deleteImageMetasBySource(sourceId: ImageSourceId): Promise<ImageId[]> {
      try {
        const db = await getDb();
        const tx = db.transaction('images', 'readwrite');
        const keys = await tx.store.index('sourceId').getAllKeys(sourceId);
        for (const key of keys) {
          await tx.store.delete(key);
        }
        await tx.done;
        return keys.map((key) => String(key));
      } catch (error) {
        throw toPersistenceError(error);
      }
    },

    async deleteImageMetasByProject(projectId: ProjectId): Promise<ImageId[]> {
      try {
        const db = await getDb();
        const tx = db.transaction('images', 'readwrite');
        const keys = await tx.store.index('projectId').getAllKeys(projectId);
        for (const key of keys) {
          await tx.store.delete(key);
        }
        await tx.done;
        return keys.map((key) => String(key));
      } catch (error) {
        throw toPersistenceError(error);
      }
    },

    async listImageIdsByProject(projectId: ProjectId): Promise<ImageId[]> {
      try {
        const db = await getDb();
        const keys = await db.getAllKeysFromIndex('images', 'projectId', projectId);
        return keys.map((key) => String(key));
      } catch (error) {
        throw toPersistenceError(error);
      }
    },

    async listImageIdsBySource(sourceId: ImageSourceId): Promise<ImageId[]> {
      try {
        const db = await getDb();
        const keys = await db.getAllKeysFromIndex('images', 'sourceId', sourceId);
        return keys.map((key) => String(key));
      } catch (error) {
        throw toPersistenceError(error);
      }
    },

    async markInvalid(ids: ImageId[], invalid: boolean): Promise<void> {
      if (ids.length === 0) {
        return;
      }
      try {
        const db = await getDb();
        const tx = db.transaction('images', 'readwrite');
        for (const id of ids) {
          const record = await tx.store.get(id);
          if (record !== undefined) {
            await tx.store.put({ ...toStoredRecord(toQueryRow(record)), invalid } as ExtendedRecord);
          }
        }
        await tx.done;
      } catch (error) {
        throw toPersistenceError(error);
      }
    },

    async listInvalidImageIds(): Promise<ImageId[]> {
      try {
        const db = await getDb();
        const records = await db.getAll('images');
        return records
          .filter((record) => (record as ExtendedRecord).invalid === true)
          .map((record) => record.id);
      } catch (error) {
        throw toPersistenceError(error);
      }
    },
  };
}

/** 创建 SQLite 查询端口：元数据查询全部经 worker，主线程不碰二进制。 */
export function createSqliteQueryPorts(): QueryPorts {
  const client = getSqliteClient();

  return {
    async upsertImageMetas(rows: ImageMetaRow[]): Promise<void> {
      await client.send({ type: 'upsert', rows });
    },

    async getImageMeta(id: ImageId): Promise<ImageAssetMeta | undefined> {
      const row = await client.send<ImageQueryRow | null>({ type: 'getById', id });
      return row === null ? undefined : toAssetMeta(row);
    },

    async listImageMetas(projectId: ProjectId): Promise<ImageAssetMeta[]> {
      const rows = await client.send<ImageQueryRow[]>({ type: 'listAllByProject', projectId });
      return rows.map(toAssetMeta);
    },

    async listImageMetasBySource(sourceId: ImageSourceId): Promise<ImageAssetMeta[]> {
      const rows = await client.send<ImageQueryRow[]>({ type: 'listAllBySource', sourceId });
      return rows.map(toAssetMeta);
    },

    async countImages(projectId: ProjectId): Promise<number> {
      return await client.send<number>({ type: 'count', projectId });
    },

    async countImagesBySource(sourceId: ImageSourceId): Promise<number> {
      return await client.send<number>({ type: 'count', sourceId });
    },

    async queryImages(req: ImageQueryRequest): Promise<ImageQueryPage> {
      return await client.send<ImageQueryPage>({ type: 'query', req });
    },

    async deleteImageMetas(ids: ImageId[]): Promise<void> {
      await client.send({ type: 'deleteByIds', ids });
    },

    async deleteImageMetasBySource(sourceId: ImageSourceId): Promise<ImageId[]> {
      return await client.send<ImageId[]>({ type: 'deleteBySource', sourceId });
    },

    async deleteImageMetasByProject(projectId: ProjectId): Promise<ImageId[]> {
      return await client.send<ImageId[]>({ type: 'deleteByProject', projectId });
    },

    async listImageIdsByProject(projectId: ProjectId): Promise<ImageId[]> {
      const rows = await client.send<ImageQueryRow[]>({ type: 'listAllByProject', projectId });
      return rows.map((row) => row.id);
    },

    async listImageIdsBySource(sourceId: ImageSourceId): Promise<ImageId[]> {
      const rows = await client.send<ImageQueryRow[]>({ type: 'listAllBySource', sourceId });
      return rows.map((row) => row.id);
    },

    async markInvalid(ids: ImageId[], invalid: boolean): Promise<void> {
      await client.send({ type: 'markInvalid', ids, invalid });
    },

    async listInvalidImageIds(): Promise<ImageId[]> {
      return await client.send<ImageId[]>({ type: 'listInvalid' });
    },
  };
}

/**
 * 统一入口：按能力状态选后端；SQLite 探测失败时通知能力模块并切 IDB 降级，
 * 其余异常原样抛出（AppError 语义不丢失）。
 */
export async function queryImages(req: ImageQueryRequest): Promise<ImageQueryPage> {
  const backend = await readMetadataBackend();
  if (backend === 'indexeddb') {
    return createIdbQueryPorts().queryImages(req);
  }
  try {
    const page = await createSqliteQueryPorts().queryImages(req);
    await notifySqliteProbe({ ok: true });
    return page;
  } catch (error) {
    const appError = toAppError(error);
    const reason = reasonFromError(appError);
    if (reason !== null) {
      await notifySqliteProbe({ ok: false, reason });
      return createIdbQueryPorts().queryImages(req);
    }
    throw appError;
  }
}
