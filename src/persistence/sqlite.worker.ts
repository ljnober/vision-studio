/**
 * SQLite 专用 module worker（T03，架构 §3.2 / §3.6）。
 *
 * 硬约束：
 * - 只有本 worker 首次 open 时才动态 import('@sqlite.org/sqlite-wasm')，
 *   静态 import 链（main → App → stores → @persistence/index）不得触达该包；
 * - 使用 opfs-sahpool VFS（池目录 /vision-studio/sqlite/），不依赖 COOP/COEP；
 * - 组合筛选 / 排序 / keyset 分页全部在此完成，只回传当前页元数据（无 blob/bytes）；
 * - 排序列由 ImageSortField 白名单映射，所有值参数化 bind，多值 sourceIds 展开 IN(?,…)；
 * - 批量写单事务（NFR-07）；任何异常序列化为 AppError 后回传。
 */
import type {
  Database as SqliteDatabase,
  PreparedStatement,
  SAHPoolUtil,
} from '@sqlite.org/sqlite-wasm';
import type { ImageId } from '@shared/types';
import type {
  ImageMetaRow,
  ImageQueryPage,
  ImageQueryRequest,
  ImageQueryRow,
  ImageSortField,
} from '@shared/contracts/storage';
import type { SqlRequest, SqlResponse, SqlUnavailableReason } from '@shared/contracts/sqliteProtocol';
import { toStorageError } from './db';

/** worker 作用域的最小类型（tsconfig 同时含 DOM / WebWorker.ImportScripts）。 */
interface WorkerScope {
  postMessage(message: SqlResponse): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<SqlRequest>) => void): void;
}

/** 可绑定 SQLite 的值集合（元数据字段只包含字符串 / 数字 / null）。 */
type BindValue = string | number | null;

/** SAHPool 池目录：由 VFS 独占管理，应用不直接操作其中文件。 */
const POOL_DIRECTORY = '/vision-studio/sqlite';

/** 数据库文件（路径必须前置斜杠，VFS 会规范化为绝对路径）。 */
const DATABASE_FILE = '/vision-studio/sqlite/images.sqlite3';

/** 默认 / 最大分页条数（架构 §3.2：默认 200，上限 500）。 */
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;

/**
 * DDL 与索引（架构 §3.2 逐条实现）。
 * 额外增加 thumbWidth / thumbHeight 两列：ImageQueryRow 继承冻结的
 * ImageAssetMeta（两字段必填），SQLite 作为元数据单源必须把它们持久化，
 * 否则冻结读 API 返回的对象会缺字段。
 */
const DDL_SQL = `
CREATE TABLE IF NOT EXISTS images (
  id           TEXT PRIMARY KEY,
  projectId    TEXT NOT NULL,
  sourceId     TEXT NOT NULL,
  fileName     TEXT NOT NULL,
  relativePath TEXT,
  sizeBytes    INTEGER NOT NULL,
  width        INTEGER,
  height       INTEGER,
  thumbWidth   INTEGER NOT NULL DEFAULT 0,
  thumbHeight  INTEGER NOT NULL DEFAULT 0,
  mimeType     TEXT,
  createdAt    TEXT NOT NULL,
  hash         TEXT,
  invalid      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_img_proj_src_created ON images(projectId, sourceId, createdAt DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_img_proj_created_id   ON images(projectId, createdAt DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_img_proj_src_name     ON images(projectId, sourceId, fileName COLLATE NOCASE, id);
CREATE INDEX IF NOT EXISTS idx_img_proj_src_size     ON images(projectId, sourceId, sizeBytes, id);
CREATE INDEX IF NOT EXISTS idx_img_proj_wh           ON images(projectId, width, height);
CREATE INDEX IF NOT EXISTS idx_img_hash              ON images(hash) WHERE hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_img_invalid           ON images(invalid) WHERE invalid = 1;
`;

/** 元数据 SELECT 列：只取列值，绝不 SELECT blob / bytes。 */
const SELECT_COLUMNS = `
  id, projectId, sourceId, fileName, relativePath, sizeBytes, width, height,
  thumbWidth, thumbHeight, mimeType, createdAt, hash, invalid
`;

/** 排序字段白名单：调用方字符串永不直接拼接进 SQL。 */
const SORT_EXPRESSION: Readonly<Record<ImageSortField, string>> = {
  createdAt: 'createdAt',
  fileName: 'fileName COLLATE NOCASE',
  sizeBytes: 'sizeBytes',
  width: 'width',
  height: 'height',
};

/** 各排序字段的游标值类型（防止错误类型的游标污染 bind）。 */
const SORT_VALUE_TYPE: Readonly<Record<ImageSortField, 'string' | 'number'>> = {
  createdAt: 'string',
  fileName: 'string',
  sizeBytes: 'number',
  width: 'number',
  height: 'number',
};

/** 全列 upsert：幂等写入，单条 SQL + 单事务由调用批处理包裹。 */
const UPSERT_SQL = `
INSERT INTO images (
  id, projectId, sourceId, fileName, relativePath, sizeBytes, width, height,
  thumbWidth, thumbHeight, mimeType, createdAt, hash, invalid
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  projectId = excluded.projectId,
  sourceId = excluded.sourceId,
  fileName = excluded.fileName,
  relativePath = excluded.relativePath,
  sizeBytes = excluded.sizeBytes,
  width = excluded.width,
  height = excluded.height,
  thumbWidth = excluded.thumbWidth,
  thumbHeight = excluded.thumbHeight,
  mimeType = excluded.mimeType,
  createdAt = excluded.createdAt,
  hash = excluded.hash,
  invalid = excluded.invalid
`;

/** SQLite 初始化函数的最小结构（包的 d.mts 未声明 locateFile 形参）。 */
type SqliteInit = (options: {
  locateFile: (file: string) => string;
}) => Promise<{
  installOpfsSAHPoolVfs(options: { directory: string }): Promise<SAHPoolUtil>;
}>;

/** 用内部专用错误携带降级原因；对外仍序列化为 unavailable 响应。 */
class SqlUnavailableError extends Error {
  readonly reason: SqlUnavailableReason;

  constructor(reason: SqlUnavailableReason, message: string) {
    super(message);
    this.name = 'SqlUnavailableError';
    this.reason = reason;
  }
}

/** 数据库连接单例 Promise；失败后清空以允许下一次请求重试。 */
let dbPromise: Promise<SqliteDatabase> | null = null;

/** worker 作用域（只声明实际用到的方法）。 */
const scope = self as unknown as WorkerScope;

/** 异常文案提取（避免把非 Error 对象直接 stringify 成 [object Object]）。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 根据池初始化异常文案区分「被其它标签占用」与「VFS/SAH 不可用」。 */
function classifyPoolError(error: unknown): SqlUnavailableReason {
  const text = describeError(error).toLowerCase();
  if (
    text.includes('sahpool_conflict') ||
    text.includes('sahpool-conflict') ||
    (text.includes('sahpool') &&
      (text.includes('lock') ||
        text.includes('busy') ||
        text.includes('occupied') ||
        text.includes('in use') ||
        text.includes('already')))
  ) {
    return 'sahpool-conflict';
  }
  return 'sqlite-unavailable';
}

/** 首次 open：动态加载 wasm → 安装 SAHPool VFS → 建表建索引。 */
async function openDatabase(): Promise<SqliteDatabase> {
  let init: SqliteInit;
  try {
    const module = await import('@sqlite.org/sqlite-wasm');
    init = module.default as unknown as SqliteInit;
  } catch (error) {
    throw new SqlUnavailableError('sqlite-unavailable', `SQLite WASM 加载失败：${describeError(error)}`);
  }

  let sqlite3: Awaited<ReturnType<SqliteInit>>;
  try {
    sqlite3 = await init({
      locateFile: (file: string) => `${import.meta.env.BASE_URL}vendor/sqlite/${file}`,
    });
  } catch (error) {
    throw new SqlUnavailableError('sqlite-unavailable', `SQLite WASM 初始化失败：${describeError(error)}`);
  }

  let poolUtil: SAHPoolUtil;
  try {
    poolUtil = await sqlite3.installOpfsSAHPoolVfs({ directory: POOL_DIRECTORY });
  } catch (error) {
    throw new SqlUnavailableError(classifyPoolError(error), `SAHPool VFS 初始化失败：${describeError(error)}`);
  }

  let db: SqliteDatabase;
  try {
    db = new poolUtil.OpfsSAHPoolDb(DATABASE_FILE);
    db.exec(DDL_SQL);
  } catch (error) {
    throw new SqlUnavailableError(classifyPoolError(error), `打开 SQLite 数据库失败：${describeError(error)}`);
  }
  return db;
}

/** 惰性获取数据库连接。 */
async function ensureDb(): Promise<SqliteDatabase> {
  if (dbPromise === null) {
    dbPromise = openDatabase().catch((error: unknown) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

/** 把 stmt 当前行转成纯元数据对象（不含任何二进制字段）。 */
function rowFromStatement(stmt: PreparedStatement): ImageQueryRow {
  const row = stmt.get({}) as Record<string, string | number | null>;
  return {
    id: String(row.id ?? ''),
    projectId: String(row.projectId ?? ''),
    sourceId: String(row.sourceId ?? ''),
    fileName: String(row.fileName ?? ''),
    relativePath: typeof row.relativePath === 'string' ? row.relativePath : undefined,
    sizeBytes: Number(row.sizeBytes ?? 0),
    width: Number(row.width ?? 0),
    height: Number(row.height ?? 0),
    thumbWidth: Number(row.thumbWidth ?? 0),
    thumbHeight: Number(row.thumbHeight ?? 0),
    mimeType: typeof row.mimeType === 'string' ? row.mimeType : '',
    createdAt: String(row.createdAt ?? ''),
    hash: typeof row.hash === 'string' ? row.hash : undefined,
    invalid: Number(row.invalid ?? 0) === 1,
  };
}

/** 执行 SELECT 并把结果映射为元数据行。 */
function selectRows(db: SqliteDatabase, sql: string, binds: readonly BindValue[]): ImageQueryRow[] {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(binds);
    const rows: ImageQueryRow[] = [];
    while (stmt.step()) {
      rows.push(rowFromStatement(stmt));
    }
    return rows;
  } finally {
    stmt.finalize();
  }
}

/** 执行 SELECT id 列表（删除返回被删 id、失效列表等场景）。 */
function selectIds(db: SqliteDatabase, sql: string, binds: readonly BindValue[]): ImageId[] {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(binds);
    const ids: ImageId[] = [];
    while (stmt.step()) {
      const value = stmt.get(0);
      ids.push(typeof value === 'string' ? value : String(value ?? ''));
    }
    return ids;
  } finally {
    stmt.finalize();
  }
}

/** 执行 COUNT 查询。 */
function selectCount(db: SqliteDatabase, sql: string, binds: readonly BindValue[]): number {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(binds);
    if (!stmt.step()) {
      return 0;
    }
    const value = stmt.get(0);
    return typeof value === 'number' ? value : Number(value ?? 0);
  } finally {
    stmt.finalize();
  }
}

/** 组合查询的执行计划：SQL + bind 数组 + 当前页上限。 */
interface QueryPlan {
  sql: string;
  binds: BindValue[];
  sortBy: ImageSortField;
  sortDir: 'asc' | 'desc';
  limit: number;
}

/** 构造参数化组合查询；排序列只来自白名单，值全部走 bind。 */
function buildQueryPlan(req: ImageQueryRequest): QueryPlan {
  const filter = req.filter;
  const conditions: string[] = ['projectId = ?'];
  const binds: BindValue[] = [filter.projectId];

  // 多值 sourceIds 展开为 IN (?,?,…)；空数组表示不限制源
  const sourceIds = filter.sourceIds ?? [];
  if (sourceIds.length > 0) {
    conditions.push(`sourceId IN (${sourceIds.map(() => '?').join(', ')})`);
    binds.push(...sourceIds);
  }
  if (filter.fileNameContains !== undefined) {
    conditions.push('instr(lower(fileName), lower(?)) > 0');
    binds.push(filter.fileNameContains);
  }
  if (filter.createdFrom !== undefined) {
    conditions.push('createdAt >= ?');
    binds.push(filter.createdFrom);
  }
  if (filter.createdTo !== undefined) {
    conditions.push('createdAt <= ?');
    binds.push(filter.createdTo);
  }
  if (filter.sizeMin !== undefined) {
    conditions.push('sizeBytes >= ?');
    binds.push(filter.sizeMin);
  }
  if (filter.sizeMax !== undefined) {
    conditions.push('sizeBytes <= ?');
    binds.push(filter.sizeMax);
  }
  if (filter.widthMin !== undefined) {
    conditions.push('width >= ?');
    binds.push(filter.widthMin);
  }
  if (filter.widthMax !== undefined) {
    conditions.push('width <= ?');
    binds.push(filter.widthMax);
  }
  if (filter.heightMin !== undefined) {
    conditions.push('height >= ?');
    binds.push(filter.heightMin);
  }
  if (filter.heightMax !== undefined) {
    conditions.push('height <= ?');
    binds.push(filter.heightMax);
  }

  const sortBy: ImageSortField = SORT_EXPRESSION[req.sortBy] === undefined ? 'createdAt' : req.sortBy;
  const sortDir: 'asc' | 'desc' = req.sortDir === 'asc' ? 'asc' : 'desc';
  const expression = SORT_EXPRESSION[sortBy];
  const comparator = sortDir === 'desc' ? '<' : '>';
  const cursor = req.cursor ?? null;
  if (cursor !== null && typeof cursor.value === SORT_VALUE_TYPE[sortBy]) {
    // value 相同则用 id 作 tie-breaker，保证翻页不重不漏
    conditions.push(`(${expression} ${comparator} ? OR (${expression} = ? AND id ${comparator} ?))`);
    binds.push(cursor.value, cursor.value, cursor.id);
  }

  const requestedLimit = req.limit ?? DEFAULT_LIMIT;
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
    ? Math.min(MAX_LIMIT, Math.floor(requestedLimit))
    : DEFAULT_LIMIT;
  // 多取一行仅用于判断是否有下一页，回传时裁掉
  binds.push(limit + 1);

  const direction = sortDir.toUpperCase();
  const sql = `
SELECT ${SELECT_COLUMNS}
FROM images
WHERE ${conditions.join(' AND ')}
ORDER BY ${expression} ${direction}, id ${direction}
LIMIT ?
`;
  return { sql, binds, sortBy, sortDir, limit };
}

/** 取某行的排序列原值（cursor.value）。 */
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

/** 组合查询：worker 内部完成筛选 / 排序 / keyset 分页，只回当前页元数据。 */
function runQuery(db: SqliteDatabase, req: ImageQueryRequest): ImageQueryPage {
  const plan = buildQueryPlan(req);
  const fetched = selectRows(db, plan.sql, plan.binds);
  const hasMore = fetched.length > plan.limit;
  const rows = hasMore ? fetched.slice(0, plan.limit) : fetched;
  const lastRow = rows[rows.length - 1];
  const nextCursor = hasMore && lastRow !== undefined
    ? { value: sortValueOf(lastRow, plan.sortBy), id: lastRow.id }
    : null;
  return { rows, nextCursor };
}

/** 批量 upsert：一个 IMMEDIATE 事务 + 一条预编译语句，杜绝逐条跨事务写。 */
function upsertRows(db: SqliteDatabase, rows: readonly ImageMetaRow[]): void {
  if (rows.length === 0) {
    return;
  }
  db.transaction('IMMEDIATE', () => {
    const stmt = db.prepare(UPSERT_SQL);
    try {
      for (const row of rows) {
        stmt.bind([
          row.id,
          row.projectId,
          row.sourceId,
          row.fileName,
          row.relativePath ?? null,
          row.sizeBytes,
          row.width,
          row.height,
          row.thumbWidth,
          row.thumbHeight,
          row.mimeType,
          row.createdAt,
          row.hash ?? null,
          row.invalid ? 1 : 0,
        ]).stepReset();
      }
    } finally {
      stmt.finalize();
    }
  });
}

/** 按 id 批量删除（单事务）。 */
function deleteByIds(db: SqliteDatabase, ids: readonly ImageId[]): void {
  if (ids.length === 0) {
    return;
  }
  db.transaction('IMMEDIATE', () => {
    const stmt = db.prepare('DELETE FROM images WHERE id = ?');
    try {
      for (const id of ids) {
        stmt.bind([id]).stepReset();
      }
    } finally {
      stmt.finalize();
    }
  });
}

/** 按条件批量删除并返回被删 id（单事务，供级联删除残留清理使用）。 */
function deleteAndReturnIds(db: SqliteDatabase, column: 'sourceId' | 'projectId', value: string): ImageId[] {
  return db.transaction('IMMEDIATE', () => {
    const ids = selectIds(db, `SELECT id FROM images WHERE ${column} = ? ORDER BY id`, [value]);
    db.prepare(`DELETE FROM images WHERE ${column} = ?`).bind([value]).stepFinalize();
    return ids;
  });
}

/** 批量置失效标记（单事务）。 */
function markRowsInvalid(db: SqliteDatabase, ids: readonly ImageId[], invalid: boolean): void {
  if (ids.length === 0) {
    return;
  }
  db.transaction('IMMEDIATE', () => {
    const stmt = db.prepare('UPDATE images SET invalid = ? WHERE id = ?');
    try {
      for (const id of ids) {
        stmt.bind([invalid ? 1 : 0, id]).stepReset();
      }
    } finally {
      stmt.finalize();
    }
  });
}

/** 请求分发：所有分支均返回可结构化克隆的普通值。 */
function dispatch(db: SqliteDatabase, req: SqlRequest): unknown {
  switch (req.type) {
    case 'open':
      return { ok: true };
    case 'getById':
      return selectRows(db, `SELECT ${SELECT_COLUMNS} FROM images WHERE id = ?`, [req.id])[0] ?? null;
    case 'query':
      return runQuery(db, req.req);
    case 'upsert':
      upsertRows(db, req.rows);
      return undefined;
    case 'deleteByIds':
      deleteByIds(db, req.ids);
      return undefined;
    case 'deleteBySource':
      return deleteAndReturnIds(db, 'sourceId', req.sourceId);
    case 'deleteByProject':
      return deleteAndReturnIds(db, 'projectId', req.projectId);
    case 'markInvalid':
      markRowsInvalid(db, req.ids, req.invalid);
      return undefined;
    case 'listInvalid':
      // 命中 partial index idx_img_invalid
      return selectIds(db, 'SELECT id FROM images WHERE invalid = 1 ORDER BY id', []);
    case 'listAllByProject':
      return selectRows(
        db,
        `SELECT ${SELECT_COLUMNS} FROM images WHERE projectId = ? ORDER BY createdAt DESC, id DESC`,
        [req.projectId],
      );
    case 'listAllBySource':
      return selectRows(
        db,
        `SELECT ${SELECT_COLUMNS} FROM images WHERE sourceId = ? ORDER BY createdAt DESC, id DESC`,
        [req.sourceId],
      );
    case 'count': {
      if (req.projectId !== undefined && req.sourceId !== undefined) {
        return selectCount(
          db,
          'SELECT COUNT(*) FROM images WHERE projectId = ? AND sourceId = ?',
          [req.projectId, req.sourceId],
        );
      }
      if (req.projectId !== undefined) {
        return selectCount(db, 'SELECT COUNT(*) FROM images WHERE projectId = ?', [req.projectId]);
      }
      if (req.sourceId !== undefined) {
        return selectCount(db, 'SELECT COUNT(*) FROM images WHERE sourceId = ?', [req.sourceId]);
      }
      return selectCount(db, 'SELECT COUNT(*) FROM images', []);
    }
    default: {
      const exhaustive: never = req;
      void exhaustive;
      throw new Error('未知的 SQLite 请求类型');
    }
  }
}

/** 处理单条请求；所有异常在此收敛为 SqlResponse。 */
async function handleMessage(req: SqlRequest): Promise<void> {
  try {
    const db = await ensureDb();
    scope.postMessage({ type: 'result', requestId: req.requestId, result: dispatch(db, req) });
  } catch (error) {
    if (error instanceof SqlUnavailableError) {
      scope.postMessage({ type: 'unavailable', requestId: req.requestId, reason: error.reason });
      return;
    }
    scope.postMessage({ type: 'error', requestId: req.requestId, error: toStorageError(error) });
  }
}

scope.addEventListener('message', (event: MessageEvent<SqlRequest>) => {
  const req = event.data;
  void handleMessage(req).catch((error: unknown) => {
    scope.postMessage({ type: 'error', requestId: req.requestId, error: toStorageError(error) });
  });
});
