/**
 * SQLite 专用 Worker 通信协议（T03 新增；既有 workerProtocol.ts 冻结不动）。
 *
 * 设计要点（架构 §3.6 / §1.6）：
 * - 主线程 ↔ sqlite.worker 的消息全部携带 requestId，便于请求表匹配；
 * - 所有跨线程异常一律序列化为 AppError，禁止原生 Error 穿透；
 * - worker 首次 open 失败时回 {type:'unavailable', reason}，不抛错、不白屏；
 * - 本文件只声明纯类型，静态引入链中不含 @sqlite.org/sqlite-wasm。
 */
import type { AppError } from '@shared/types';
import type { ImageId, ImageSourceId, ProjectId } from '@shared/types';
import type { ImageMetaRow, ImageQueryRequest } from '@shared/contracts/storage';

/** SQLite worker 不可用的两种原因（与 CapabilityStatus.reason 对齐）。 */
export type SqlUnavailableReason = 'sahpool-conflict' | 'sqlite-unavailable';

/** 主线程 → SQLite worker 的全部请求。 */
export type SqlRequest =
  | { type: 'open'; requestId: string }
  | { type: 'query'; requestId: string; req: ImageQueryRequest }
  | { type: 'upsert'; requestId: string; rows: ImageMetaRow[] }
  | { type: 'deleteByIds'; requestId: string; ids: ImageId[] }
  | { type: 'deleteBySource'; requestId: string; sourceId: ImageSourceId }
  | { type: 'deleteByProject'; requestId: string; projectId: ProjectId }
  | { type: 'markInvalid'; requestId: string; ids: ImageId[]; invalid: boolean }
  | { type: 'listInvalid'; requestId: string }
  | { type: 'listAllByProject'; requestId: string; projectId: ProjectId }
  | { type: 'listAllBySource'; requestId: string; sourceId: ImageSourceId }
  | { type: 'count'; requestId: string; projectId?: ProjectId; sourceId?: ImageSourceId }
  /**
   * 协议扩展：QueryPorts.getImageMeta(id) 在 §3.6 的请求列表中无对应分支，
   * 为避免「SQLite 可用时读 IDB 空记录」而新增的单行点查请求。
   */
  | { type: 'getById'; requestId: string; id: ImageId };

/** SQLite worker → 主线程的响应。 */
export type SqlResponse =
  | { type: 'result'; requestId: string; result: unknown }
  | { type: 'error'; requestId: string; error: AppError }
  | { type: 'unavailable'; requestId: string; reason: SqlUnavailableReason };
