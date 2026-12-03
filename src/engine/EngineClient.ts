/**
 * EngineClient —— 主线程侧引擎客户端（T08，契约签名以 shared/contracts/engine.ts 为准）。
 *
 * - Worker 化：postMessage 单飞行（新请求自动 cancel 上一个未完成请求）；
 * - Promise 化：runPipeline → Promise<RunReport>；runNode → Promise<NodeExecResult>
 *   （内部仍包装 RunReport 经 worker 传输，此处解包还原单节点结果）；
 * - 降级：Worker 构造失败（CSP/file:// 等）或运行期 onerror 时，自动切换主线程
 *   直跑 PipelineEngine（同一实现 + 主线程装配 deps，逻辑路径一致）；
 * - getEngineClient()：模块级单例（懒创建）。
 */
import { PipelineEngine } from './pipelineEngine';
import { loadOpenCV } from './cv/opencvLoader';
import { OnnxRunner } from './dl/onnxRunner';
import { errCancelled, errInvalidParams, toAppError } from '@shared/errors';
import { getImageBlob, getImageMeta, getModelBytes } from '@persistence';
import { getTool, registerAllTools } from '@domain/tools';
import type { CvModule } from './cv/cvTypes';
import type { OnnxRunner as OnnxRunnerType } from './dl/onnxRunner';
import type { ModelId, NodeId, NodeParams, NodeRunState, PipelineGraph } from '@shared/types';
import type { EngineEvent, EngineRequest } from '@shared/contracts/workerProtocol';
import type { EngineDeps, NodeExecResult, RunReport } from '@shared/contracts/engine';
import type { NodeExecutor } from '@shared/contracts/executor';
import type { NodeKind } from '@shared/types';

/* ---------- 主线程 deps（降级路径；与 worker 装配同构） ---------- */

const SESSION_CAPACITY = 2;
const sessions: { modelId: ModelId; runner: OnnxRunnerType; bytes: Uint8Array }[] = [];

/** 主线程 LRU(2) session（命中刷新新鲜度；超容量释放最旧）。 */
async function getOrCreateSession(modelId: ModelId): Promise<{ session: OnnxRunnerType; bytes: Uint8Array }> {
  const hit = sessions.find((e) => e.modelId === modelId);
  if (hit) {
    sessions.splice(sessions.indexOf(hit), 1);
    sessions.push(hit);
    return { session: hit.runner, bytes: hit.bytes };
  }
  const bytes = await getModelBytes(modelId);
  const runner = await OnnxRunner.create(bytes);
  sessions.push({ modelId, runner, bytes });
  while (sessions.length > SESSION_CAPACITY) {
    sessions.shift()?.runner.release();
  }
  return { session: runner, bytes };
}

/** 契约形态的 loadSession（OrtSessionLike；LRU 持有 runner 引用以便统一 release）。 */
async function loadSessionContract(
  modelId: ModelId,
): Promise<{ session: NonNullable<OnnxRunnerType['rawSession']> ; bytes: Uint8Array }> {
  const loaded = await getOrCreateSession(modelId);
  const raw = loaded.session.rawSession;
  if (!raw) {
    throw errInvalidParams('推理会话已被释放，请重新运行');
  }
  return { session: raw, bytes: loaded.bytes };
}

function disposeSessions(): void {
  while (sessions.length > 0) {
    sessions.shift()?.runner.release();
  }
}

/** 降级路径的主线程 EngineDeps。 */
function buildDeps(): EngineDeps & { disposeSessions?: () => void } {
  return {
    loadCv: (): Promise<CvModule> => loadOpenCV(),
    loadSession: loadSessionContract,
    getTool: (kind: NodeKind): NodeExecutor => getTool(kind),
    loadImage: async (imageId: string) => {
      const meta = await getImageMeta(imageId);
      if (!meta) {
        throw errInvalidParams(`图像不存在：${imageId}`);
      }
      const blob = await getImageBlob(imageId);
      const bitmap = await createImageBitmap(blob);
      return { meta, bitmap };
    },
    disposeSessions,
  };
}

/* ---------- 引擎客户端 ---------- */

/** 进行中的请求（单飞行跟踪）。 */
interface Inflight {
  requestId: string;
  onNodeState?: (nodeId: NodeId, state: NodeRunState) => void;
  resolve: (report: RunReport) => void;
  reject: (e: unknown) => void;
  /** 降级路径的取消控制器。 */
  controller?: AbortController;
}

export class EngineClient {
  private worker: Worker | null = null;
  private fallback: { engine: PipelineEngine } | null = null;
  private inflight: Inflight | null = null;
  private seq = 0;
  private disposed = false;

  constructor() {
    // 注册表就绪（降级路径直接用；worker 路径自身也注册）
    registerAllTools();
    try {
      this.worker = new Worker(new URL('./worker/pipeline.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (event: MessageEvent<EngineEvent>) => this.handleEvent(event.data);
      this.worker.onerror = (event) => {
        // 脚本级错误：中断当前请求并永久降级
        const inflight = this.inflight;
        this.inflight = null;
        this.worker?.terminate();
        this.worker = null;
        if (this.fallback === null) {
          this.fallback = { engine: new PipelineEngine(buildDeps()) };
        }
        if (inflight) {
          inflight.reject(toAppError(new Error(`worker 异常：${event.message}；已切换主线程执行`)));
        }
      };
    } catch {
      this.worker = null;
      this.fallback = { engine: new PipelineEngine(buildDeps()) };
    }
  }

  /** 整线运行（契约 runPipeline）。 */
  runPipeline(
    graph: PipelineGraph,
    imageId: string,
    onNodeState?: (nodeId: NodeId, state: NodeRunState) => void,
  ): Promise<RunReport> {
    return this.dispatch(
      { type: 'runPipeline', requestId: this.nextId(), graph, imageId },
      onNodeState,
    );
  }

  /** 单节点运行（契约 runNode；返回单节点结果，非整线报告）。 */
  async runNode(
    graph: PipelineGraph,
    nodeId: NodeId,
    imageId: string,
    opts: {
      paramOverrides?: Record<NodeId, NodeParams>;
      onNodeState?: (nodeId: NodeId, state: NodeRunState) => void;
    } = {},
  ): Promise<NodeExecResult> {
    const report = await this.dispatch(
      {
        type: 'runNode',
        requestId: this.nextId(),
        graph,
        nodeId,
        imageId,
        paramOverrides: opts.paramOverrides,
      },
      opts.onNodeState,
    );
    // worker/降级路径均把单节点结果包装在 results[nodeId]
    const result = report.results[nodeId];
    if (!result) {
      throw errInvalidParams('引擎未返回目标节点结果');
    }
    return result;
  }

  /** 取消当前请求（契约 cancel）。 */
  cancel(): void {
    if (this.worker !== null) {
      const req: EngineRequest = {
        type: 'cancel',
        requestId: this.inflight?.requestId ?? 'cancel-all',
      };
      this.worker.postMessage(req);
      return;
    }
    // 降级路径：abort 当前 controller（PipelineEngine 节点入口检查 signal；
    // 已进入原生计算的当前节点无法中断，后续节点不再执行）
    this.inflight?.controller?.abort();
  }

  /** 终止 worker / 释放降级引擎（契约 dispose）。 */
  dispose(): void {
    this.disposed = true;
    if (this.inflight !== null) {
      this.inflight.reject(errCancelled('引擎已释放'));
      this.inflight = null;
    }
    if (this.worker !== null) {
      this.worker.terminate();
      this.worker = null;
    }
    if (this.fallback !== null) {
      this.fallback.engine.dispose();
      this.fallback = null;
    }
  }

  /* ---------- 内部 ---------- */

  /** 单飞派发：新请求自动 cancel 上一个未完成请求。 */
  private dispatch(req: EngineRequest, onNodeState?: Inflight['onNodeState']): Promise<RunReport> {
    if (this.disposed) {
      return Promise.reject(errCancelled('引擎已释放'));
    }
    if (this.inflight !== null) {
      const prev = this.inflight;
      // 先取消再清空：降级路径的 cancel() 依赖 inflight.controller 找到当前请求；
      // 若先清空，上一个请求的 controller 永远不会被 abort。
      this.cancel();
      this.inflight = null;
      prev.reject(errCancelled('已被新请求取代'));
    }

    // 降级路径：主线程直跑（同 PipelineEngine 实现）
    if (this.worker === null) {
      if (this.fallback === null) {
        this.fallback = { engine: new PipelineEngine(buildDeps()) };
      }
      const engine = this.fallback.engine;
      const controller = new AbortController();

      // 降级路径同样登记 inflight，否则 cancel() 拿不到 controller → 取消无效。
      // 用显式 deferred 转发引擎 Promise 的结算，便于结算时只清理本次请求，
      // 不误伤已接管单飞行槽位的后续请求。
      let resolveTracked!: (report: RunReport) => void;
      let rejectTracked!: (error: unknown) => void;
      const tracked = new Promise<RunReport>((resolve, reject) => {
        resolveTracked = resolve;
        rejectTracked = reject;
      });
      this.inflight = {
        requestId: req.requestId,
        onNodeState,
        controller,
        resolve: resolveTracked,
        reject: rejectTracked,
      };

      let promise: Promise<RunReport>;
      if (req.type === 'runPipeline') {
        promise = engine.runPipeline(req.graph, req.imageId, controller.signal, {
          onNodeState: onNodeState ?? (() => {}),
        });
      } else if (req.type === 'runNode') {
        promise = engine
          .runNode(req.graph, req.nodeId, req.imageId, {
            paramOverrides: req.paramOverrides,
            signal: controller.signal,
            hooks: { onNodeState: onNodeState ?? (() => {}) },
          })
          .then((result) => this.wrapSingle(result));
      } else {
        // cancel 请求不走降级派发（dispatch 只接收 run 类请求）
        promise = Promise.reject(errCancelled('cancel 请求无需执行'));
      }
      void promise.then(
        (report) => {
          this.clearInflight(req.requestId);
          resolveTracked(report);
        },
        (error: unknown) => {
          this.clearInflight(req.requestId);
          rejectTracked(toAppError(error));
        },
      );
      return tracked;
    }

    // worker 路径
    return new Promise<RunReport>((resolve, reject) => {
      this.inflight = { requestId: req.requestId, onNodeState, resolve, reject };
      this.worker!.postMessage(req);
    });
  }

  /** 单节点结果 → RunReport 包装（降级路径内部传输形态与 worker 对齐）。 */
  private wrapSingle(result: NodeExecResult): RunReport {
    return {
      imageId: '',
      order: [result.nodeId],
      results: { [result.nodeId]: result },
      totalDurationMs: result.durationMs,
    };
  }

  /** worker 事件分发。 */
  private handleEvent(event: EngineEvent): void {
    const inflight = this.inflight;
    if (!inflight) {
      return;
    }
    // cv 进度事件（requestId='cv'）当前仅留给 UI 进度条扩展，不与本请求关联
    if (event.requestId !== inflight.requestId) {
      return;
    }
    switch (event.type) {
      case 'nodeState':
        inflight.onNodeState?.(event.nodeId, event.state);
        break;
      case 'progress':
        break;
      case 'done':
        this.inflight = null;
        inflight.resolve(event.report);
        break;
      case 'error':
        this.inflight = null;
        inflight.reject(event.error);
        break;
    }
  }

  /** 仅清理指定请求的单飞行记录（后续请求已接管时不误伤）。 */
  private clearInflight(requestId: string): void {
    if (this.inflight?.requestId === requestId) {
      this.inflight = null;
    }
  }

  /** 递增请求 id。 */
  private nextId(): string {
    this.seq += 1;
    return `req-${this.seq}`;
  }
}

/** 模块级单例（契约 getEngineClient：懒创建）。 */
let singleton: EngineClient | null = null;

/** 取全局唯一 EngineClient（契约签名）。 */
export function getEngineClient(): EngineClient {
  if (singleton === null) {
    singleton = new EngineClient();
  }
  return singleton;
}
