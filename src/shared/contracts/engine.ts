/**
 * 执行引擎契约（★ 冻结，ARCHITECTURE.md 2.6 节）。
 * 实现位于 src/engine/topoSort.ts / pipelineEngine.ts / EngineClient.ts（T08）；
 * 本文件只承载签名（declare），不含实现。
 */
import type { CvModule } from '@engine/cv/cvTypes';
import type { OrtSessionLike } from '@engine/dl/onnxRunner';
import type { NodeExecutor } from './executor';
import type {
  AppError,
  ImageAssetMeta,
  ImageId,
  ModelId,
  NodeId,
  NodeKind,
  NodeParams,
  NodeRunState,
  PipelineGraph,
  PreviewPayload,
  TableRow,
} from '../types';

/**
 * 引擎依赖注入：PipelineEngine 不直接 import 持久化层/加载器，经此装配
 * （worker 单例在 T08 组装真实依赖）。
 */
export interface EngineDeps {
  /** = loadOpenCV */
  loadCv(): Promise<CvModule>;
  /** LRU(2) 缓存 */
  loadSession(modelId: ModelId): Promise<{ session: OrtSessionLike; bytes: Uint8Array }>;
  /** = getTool */
  getTool(kind: NodeKind): NodeExecutor;
  /** worker 内 createImageBitmap 解码 */
  loadImage(imageId: ImageId): Promise<{ meta: ImageAssetMeta; bitmap: ImageBitmap }>;
}

/** 运行过程钩子（worker 经事件转发给主线程）。 */
export interface RunHooks {
  onNodeState?: (nodeId: NodeId, st: NodeRunState) => void;
  onProgress?: (done: number, total: number) => void;
}

/** 单节点执行结果（节点 id + 状态 + 结构化输出）。 */
export interface NodeExecResult {
  nodeId: NodeId;
  status: 'ok' | 'error' | 'cancelled';
  error?: AppError;
  durationMs: number;
  overlay?: PreviewPayload;
  table?: TableRow[];
}

/** 整线运行报告。 */
export interface RunReport {
  imageId: ImageId;
  order: NodeId[];
  results: Record<NodeId, NodeExecResult>;
  totalDurationMs: number;
}

/**
 * 流水线执行引擎（运行于 Worker 内）。
 * 决策 D2/D4/D5：图像进图像出、入度 0 自动接源、单节点沿上游链重跑。
 */
export declare class PipelineEngine {
  constructor(deps: EngineDeps);
  /** 整线运行：入度 0 节点自动接入 imageId 图像；逐节点发 onNodeState；任一节点失败即中止后续。 */
  runPipeline(
    graph: PipelineGraph,
    imageId: ImageId,
    signal?: AbortSignal,
    hooks?: RunHooks,
  ): Promise<RunReport>;
  /** 单节点运行：默认沿上游链重跑至该节点；paramOverrides 仅作用于本次（不落库）。 */
  runNode(
    graph: PipelineGraph,
    nodeId: NodeId,
    imageId: ImageId,
    opts?: {
      paramOverrides?: Record<NodeId, NodeParams>;
      signal?: AbortSignal;
      hooks?: RunHooks;
    },
  ): Promise<NodeExecResult>;
  /** 触发内部 AbortSignal；已排队节点标记 cancelled。 */
  cancel(): void;
}

/* ---------- EngineClient.ts（主线程） ---------- */

/**
 * 主线程侧客户端：Promise 化、取消、单飞行（新请求自动 cancel 上一个未完成请求）。
 */
export declare class EngineClient {
  /** 单飞行：新请求自动 cancel 上一个未完成请求。nodeState 通过回调透传。 */
  runPipeline(
    graph: PipelineGraph,
    imageId: ImageId,
    onNodeState?: (nodeId: NodeId, st: NodeRunState) => void,
  ): Promise<RunReport>;
  runNode(
    graph: PipelineGraph,
    nodeId: NodeId,
    imageId: ImageId,
    opts?: {
      paramOverrides?: Record<NodeId, NodeParams>;
      onNodeState?: (nodeId: NodeId, st: NodeRunState) => void;
    },
  ): Promise<NodeExecResult>;
  cancel(): void;
  /** 终止 worker。 */
  dispose(): void;
}

/**
 * 模块级单例（懒创建 worker；Worker 不可用时降级为主线程直跑 PipelineEngine）。
 */
export declare function getEngineClient(): EngineClient;
