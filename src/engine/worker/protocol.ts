/**
 * Worker 内消息协议（T08 re-export 冻结契约，保持单一来源）。
 * 主线程 EngineClient 与 pipeline.worker 之间只使用本文件导出的类型。
 */
export type {
  EngineRequest,
  EngineEvent,
} from '@shared/contracts/workerProtocol';
export type { NodeExecResult, RunReport, RunHooks } from '@shared/contracts/engine';
