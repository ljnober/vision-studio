/**
 * SQLite worker 主线程客户端（T03，架构 §3.6）。
 *
 * - worker 懒创建：new Worker(new URL('./sqlite.worker.ts', import.meta.url), {type:'module'})；
 * - requestId 递增 + Map 等待表，worker 单例复用；
 * - open() 只返回 {ok, reason?}，绝不抛错（T05 用它调 applySqliteProbe）；
 * - send<T>() 在 open 失败时按降级原因抛 AppError{code:'STORAGE_UNAVAILABLE'}，
 *   由 imageQuery.queryImages 捕获后切 IDB 降级；
 * - 本文件不引用 T02 的 capabilities，避免并行耦合。
 */
import { errStorageUnavailable, toAppError } from '@shared/errors';
import type { AppError } from '@shared/types';
import type { SqlRequest, SqlResponse } from '@shared/contracts/sqliteProtocol';
import type { SqlUnavailableReason } from '@shared/contracts/sqliteProtocol';

/**
 * 去掉 requestId 的请求体。
 * 注意：TS 内置 Omit 作用在联合类型上会塌缩成公共字段，
 * 故用分布式条件类型保留每个分支的专属载荷（语义等同 §3.6 的 Omit<SqlRequest,'requestId'>）。
 */
type SqlRequestWithoutId = SqlRequest extends infer Request
  ? Request extends { requestId: string }
    ? Omit<Request, 'requestId'>
    : never
  : never;

/** open 结果（与 T02.applySqliteProbe 入参同构）。 */
export interface SqliteOpenResult {
  ok: boolean;
  reason?: SqlUnavailableReason;
}

/** 客户端对外接口。 */
export interface SqliteClient {
  open(): Promise<SqliteOpenResult>;
  send<T = unknown>(req: SqlRequestWithoutId): Promise<T>;
  terminate(): void;
}

/** 等待中的请求表。 */
interface PendingRequest {
  resolve: (response: SqlResponse) => void;
  reject: (error: AppError) => void;
}

/** 单例 worker 与请求序号。 */
let worker: Worker | null = null;
let requestSeq = 0;

/** 未完成的请求（worker 异常时统一 reject，避免悬挂 Promise）。 */
const pending = new Map<string, PendingRequest>();

/** open 的单例 Promise（并发调用共享同一次探针）。 */
let openPromise: Promise<SqliteOpenResult> | null = null;

/** 已确认不可用的原因；一旦确定不再重复加载 wasm。 */
let unavailableReason: SqlUnavailableReason | null = null;

/** 把降级原因映射为 AppError.detail（共享约定：不新增错误码）。 */
function unavailableError(reason: SqlUnavailableReason): AppError {
  return errStorageUnavailable(
    reason === 'sahpool-conflict' ? 'SAHPOOL_CONFLICT' : 'SQLITE_UNAVAILABLE',
  );
}

/** 从 AppError.detail 反解降级原因。 */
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

/** 让所有等待中的请求以同一错误失败。 */
function failPending(error: AppError): void {
  for (const entry of pending.values()) {
    entry.reject(error);
  }
  pending.clear();
}

/** 获取（必要时创建）worker，并挂好消息 / 异常监听。 */
function ensureWorker(): Worker {
  if (worker !== null) {
    return worker;
  }
  let created: Worker;
  try {
    created = new Worker(new URL('./sqlite.worker.ts', import.meta.url), { type: 'module' });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw errStorageUnavailable(`创建 SQLite worker 失败：${message}`);
  }

  created.addEventListener('message', (event: MessageEvent<SqlResponse>) => {
    const response = event.data;
    const entry = pending.get(response.requestId);
    if (entry === undefined) {
      return;
    }
    pending.delete(response.requestId);
    entry.resolve(response);
  });

  created.addEventListener('error', (event: ErrorEvent) => {
    const message = event.message !== '' ? event.message : 'SQLite worker 运行异常';
    failPending(errStorageUnavailable(message));
    worker = null;
    openPromise = null;
  });

  created.addEventListener('messageerror', () => {
    failPending(errStorageUnavailable('SQLite worker 消息解析失败'));
  });

  worker = created;
  return created;
}

/** 发送原始请求（不自动 open，避免 open 内部递归）。 */
function sendRaw<T>(req: SqlRequestWithoutId): Promise<T> {
  const requestId = `sql-${String(++requestSeq)}`;
  const target = ensureWorker();
  return new Promise<T>((resolve, reject) => {
    pending.set(requestId, {
      resolve: (response: SqlResponse) => {
        if (response.type === 'result') {
          resolve(response.result as T);
        } else if (response.type === 'error') {
          reject(response.error);
        } else {
          reject(unavailableError(response.reason));
        }
      },
      reject,
    });
    try {
      target.postMessage({ ...req, requestId } as SqlRequest);
    } catch (error) {
      pending.delete(requestId);
      reject(errStorageUnavailable(`向 SQLite worker 发送消息失败：${String(error)}`));
    }
  });
}

/** 首次探针：绝不抛错，只返回 ok / reason。 */
function open(): Promise<SqliteOpenResult> {
  if (unavailableReason !== null) {
    return Promise.resolve({ ok: false, reason: unavailableReason });
  }
  if (openPromise === null) {
    openPromise = (async (): Promise<SqliteOpenResult> => {
      try {
        await sendRaw<{ ok: boolean }>({ type: 'open' });
        return { ok: true };
      } catch (error) {
        const appError = toAppError(error);
        const reason = reasonFromError(appError) ?? 'sqlite-unavailable';
        unavailableReason = reason;
        return { ok: false, reason };
      }
    })();
  }
  return openPromise;
}

/** 业务请求：先确保 open 成功，失败按后端降级抛 AppError。 */
async function send<T = unknown>(req: SqlRequestWithoutId): Promise<T> {
  const status = await open();
  if (!status.ok) {
    throw unavailableError(status.reason ?? 'sqlite-unavailable');
  }
  try {
    return await sendRaw<T>(req);
  } catch (error) {
    throw toAppError(error);
  }
}

/** 终止 worker 并清理所有等待请求；后续调用会重新创建。 */
function terminate(): void {
  failPending(errStorageUnavailable('SQLite worker 已终止'));
  if (worker !== null) {
    worker.terminate();
    worker = null;
  }
  openPromise = null;
  unavailableReason = null;
}

/** 单例客户端。 */
const client: SqliteClient = { open, send, terminate };

/** 获取 SQLite 客户端（懒 worker，不在首屏静态图中加载 wasm）。 */
export function getSqliteClient(): SqliteClient {
  return client;
}
