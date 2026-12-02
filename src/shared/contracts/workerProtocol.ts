/**
 * Worker 消息协议类型（★ 冻结，ARCHITECTURE.md 2.6 节 worker/protocol.ts）。
 * 主线程 EngineClient 与 worker 管线唯一通信通道；实现位于
 * src/engine/worker/protocol.ts（T08 直接 re-export 本文件，保持单一来源）。
 */
import type {
  AppError,
  ImageId,
  NodeId,
  NodeParams,
  NodeRunState,
  PipelineGraph,
} from '../types';
import type { NodeExecResult, RunReport } from './engine';

/** 主线程 → worker 请求（单飞行：新请求前必先 cancel 上一个）。 */
export type EngineRequest =
  | { type: 'runPipeline'; requestId: string; graph: PipelineGraph; imageId: ImageId }
  | {
      type: 'runNode';
      requestId: string;
      graph: PipelineGraph;
      nodeId: NodeId;
      imageId: ImageId;
      paramOverrides?: Record<NodeId, NodeParams>;
    }
  | { type: 'cancel'; requestId: string };

/** worker → 主线程事件。 */
export type EngineEvent =
  | { type: 'nodeState'; requestId: string; nodeId: NodeId; state: NodeRunState }
  | { type: 'progress'; requestId: string; done: number; total: number }
  | { type: 'done'; requestId: string; report: RunReport }
  | { type: 'error'; requestId: string; error: AppError };

/** NodeExecResult / RunReport 再导出（供 worker 侧单独引用）。 */
export type { NodeExecResult, RunReport };
