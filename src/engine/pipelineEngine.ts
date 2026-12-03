/**
 * PipelineEngine —— 流水线执行引擎（T08，契约签名以 shared/contracts/engine.ts 为准）。
 *
 * 运行位置：worker 内（pipeline.worker.ts 装配真实 EngineDeps）；
 * Worker 不可用时 EngineClient 降级为主线程直跑本文件（同逻辑路径）。
 *
 * 职责（架构 2.6 / 决策 D2/D4/D5/D6）：
 * - runPipeline：拓扑序逐节点执行；入度 0 节点自动接当前选中图像（D4）；
 * - runNode：单节点沿上游链完整重跑（D5）；paramOverrides 仅作用于目标节点本次执行；
 * - Mat 通货：源图像经 deps.loadImage → matFromImage 解码为 BGR Mat（D2）；
 * - 多输入解析：节点输入按入边逐端口解析（templateMatch 的 tmpl 端口取对应上游输出）；
 * - 任一节点失败/取消即中止后续；结果仅携带 dataURL/overlay/table（Mat 不出引擎）；
 * - Mat 生命周期红线（架构 6.4）：Mat 只活在引擎内；全部节点输出与解码副本在
 *   整线结束/失败/取消时统一 releaseAll（team-lead 批准的「统一回收」模式）；
 * - DL 装配（D6）：ctx.session/ctx.modelBytes 由引擎经 deps.loadSession 注入
 *   （LRU(2) 由装配方实现，本类不感知缓存策略）。
 */
import { topoSort, upstreamOrder, validateGraph } from './topoSort';
import { matFromImage, matToDataUrl, releaseAll } from './cv/matUtils';
import { errInvalidParams, toAppError } from '@shared/errors';
import { OUTPUT_PORT_ID, PREVIEW_MAX_SIZE } from '@shared/constants';
import type { CvMat, CvModule } from './cv/cvTypes';
import type {
  EngineDeps,
  NodeExecResult,
  RunHooks,
  RunReport,
} from '@shared/contracts/engine';
import type {
  ImageAssetMeta,
  ImageId,
  NodeId,
  NodeKind,
  NodeParams,
  NodeRunState,
  PipelineGraph,
  PipelineNode,
} from '@shared/types';
import type { ExecutionContext, NodeResult } from '@shared/contracts/executor';

/** DL 节点种类（会话装配判定用）。 */
const DL_KINDS: readonly NodeKind[] = ['onnxDetect', 'onnxSegment'];

/**
 * 流水线执行引擎。
 * deps 由装配方注入（worker 单例/主线程降级各自组装），本类不直接 import
 * 持久化层与 cv/orT 加载器（依赖倒置，契约 EngineDeps）。
 */
export class PipelineEngine {
  private readonly deps: EngineDeps;
  private cv: CvModule | null = null;

  constructor(deps: EngineDeps) {
    this.deps = deps;
  }

  /** 确保 cv 就绪（deps.loadCv 已含幂等语义；T04 loadOpenCV 幂等复用）。 */
  private async ensureCv(onProgress?: (p: number) => void): Promise<CvModule> {
    if (this.cv !== null) {
      return this.cv;
    }
    const cv = await this.deps.loadCv();
    // 进度透传钩子仅在首载期间有效
    void onProgress;
    this.cv = cv;
    return cv;
  }

  /**
   * 解析单节点输入：按入边逐端口取上游输出；入度 0 节点解码源图像（D4）。
   * 返回 [inputs, 新解码的 Mat]（解码副本由调用方纳入统一回收）。
   */
  private async resolveInputs(
    graph: PipelineGraph,
    node: PipelineNode,
    outputs: Map<NodeId, CvMat>,
    imageId: ImageId,
    cv: CvModule,
    metaRef: { current: ImageAssetMeta },
    decoded: CvMat[],
  ): Promise<{ port: string; mat: CvMat }[]> {
    const inputs: { port: string; mat: CvMat }[] = [];
    let hasMain = false;
    for (const edge of graph.edges) {
      if (edge.target !== node.id) {
        continue;
      }
      const upstream = outputs.get(edge.source);
      if (!upstream) {
        throw errInvalidParams(`节点 ${node.id} 的上游输出缺失（${edge.source}）`);
      }
      inputs.push({ port: edge.targetPort, mat: upstream });
      if (edge.targetPort === 'in') {
        hasMain = true;
      }
    }
    if (!hasMain) {
      // 入度 0（或仅模板口有入边）：接入源图像（D4）
      const { meta, bitmap } = await this.deps.loadImage(imageId);
      metaRef.current = meta;
      try {
        const mat = matFromImage(cv, bitmap);
        decoded.push(mat);
        inputs.unshift({ port: 'in', mat });
      } finally {
        bitmap.close();
      }
    }
    return inputs;
  }

  /**
   * 执行单个节点。不拥有任何 Mat 所有权（输入来自 resolveInputs，输出进 outputs，
   * 统一由 runPipeline/runNode 的 finally 回收）。DL 节点在此装配 session。
   */
  private async execNode(
    node: PipelineNode,
    inputs: { port: string; mat: CvMat }[],
    cv: CvModule,
    imageMeta: ImageAssetMeta,
    params: NodeParams,
    signal: AbortSignal,
    onProgress: (ratio: number) => void,
  ): Promise<NodeResult> {
    const tool = this.deps.getTool(node.kind);
    const ctx: ExecutionContext = {
      nodeId: node.id,
      params,
      inputs,
      cv,
      session: null,
      modelBytes: null,
      imageMeta,
      signal,
      onProgress,
    };

    // DL 装配（D6）：session + modelBytes 由引擎注入，执行器不自行加载
    if (DL_KINDS.includes(node.kind)) {
      const modelId = node.modelId;
      if (!modelId) {
        throw errInvalidParams('DL 节点未绑定模型，请先在参数面板选择模型');
      }
      const loaded = await this.deps.loadSession(modelId);
      ctx.session = loaded.session;
      ctx.modelBytes = loaded.bytes;
    }

    return tool.run(ctx);
  }

  /**
   * 整线运行（契约 runPipeline）。
   */
  async runPipeline(
    graph: PipelineGraph,
    imageId: ImageId,
    signal: AbortSignal = new AbortController().signal,
    hooks?: RunHooks,
  ): Promise<RunReport> {
    const startedAll = performance.now();
    const invalid = validateGraph(graph);
    if (invalid) {
      throw invalid;
    }
    const { order } = topoSort(graph);
    const cv = await this.ensureCv();
    const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

    const outputs = new Map<NodeId, CvMat>();
    const decoded: CvMat[] = [];
    const results: Record<NodeId, NodeExecResult> = {};
    const metaRef: { current: ImageAssetMeta } = {
      current: {
        id: imageId,
        projectId: '',
        sourceId: '',
        fileName: '',
        width: 0,
        height: 0,
        sizeBytes: 0,
        mimeType: '',
        createdAt: '',
        thumbWidth: 0,
        thumbHeight: 0,
      },
    };

    try {
      for (const nodeId of order) {
        const node = nodeById.get(nodeId);
        if (!node) {
          continue;
        }
        if (signal.aborted) {
          break;
        }
        hooks?.onNodeState?.(nodeId, { status: 'running' });
        const started = performance.now();
        try {
          const inputs = await this.resolveInputs(graph, node, outputs, imageId, cv, metaRef, decoded);
          const params: NodeParams = { ...node.params };
          const produced = await this.execNode(node, inputs, cv, metaRef.current, params, signal, () => {});
          const outEntry = produced.outputs.find((o) => o.port === OUTPUT_PORT_ID) ?? produced.outputs[0];
          if (!outEntry) {
            throw errInvalidParams(`执行器未返回输出（${node.kind}）`);
          }
          outputs.set(nodeId, outEntry.mat);
          // 预览 dataURL（≤480px JPEG）经 NodeRunState 事件送达 UI
          const previewUrl = await matToDataUrl(cv, outEntry.mat, PREVIEW_MAX_SIZE, 0.8);
          const result: NodeExecResult = {
            nodeId,
            status: 'ok',
            durationMs: performance.now() - started,
            overlay: produced.overlay,
            table: produced.table,
          };
          results[nodeId] = result;
          const state: NodeRunState = { status: 'ok', durationMs: result.durationMs, previewUrl };
          if (produced.overlay) {
            state.overlay = produced.overlay;
          }
          if (produced.table) {
            state.table = produced.table;
          }
          hooks?.onNodeState?.(nodeId, state);
          hooks?.onProgress?.(Object.keys(results).length, order.length);
        } catch (e) {
          const status: NodeExecResult['status'] = signal.aborted ? 'cancelled' : 'error';
          const result: NodeExecResult = { nodeId, status, durationMs: performance.now() - started };
          if (status === 'error') {
            result.error = toAppError(e);
          }
          results[nodeId] = result;
          const state: NodeRunState = { status, durationMs: result.durationMs };
          if (result.error) {
            state.error = result.error;
          }
          hooks?.onNodeState?.(nodeId, state);
          // 任一节点失败/取消：中止后续（Mat 统一在 finally 回收）
          break;
        }
      }
      return {
        imageId,
        order,
        results,
        totalDurationMs: performance.now() - startedAll,
      };
    } finally {
      // Mat 生命周期红线：整线结束/失败/取消统一回收
      releaseAll([...outputs.values(), ...decoded]);
      outputs.clear();
      decoded.length = 0;
    }
  }

  /**
   * 单节点运行（契约 runNode）：沿上游链完整重跑（D5）。
   */
  async runNode(
    graph: PipelineGraph,
    nodeId: NodeId,
    imageId: ImageId,
    opts: {
      paramOverrides?: Record<NodeId, NodeParams>;
      signal?: AbortSignal;
      hooks?: RunHooks;
    } = {},
  ): Promise<NodeExecResult> {
    const signal = opts.signal ?? new AbortController().signal;
    const invalid = validateGraph(graph);
    if (invalid) {
      throw invalid;
    }
    const chain = upstreamOrder(graph, nodeId);
    const cv = await this.ensureCv();
    const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

    const outputs = new Map<NodeId, CvMat>();
    const decoded: CvMat[] = [];
    const metaRef: { current: ImageAssetMeta } = {
      current: {
        id: imageId,
        projectId: '',
        sourceId: '',
        fileName: '',
        width: 0,
        height: 0,
        sizeBytes: 0,
        mimeType: '',
        createdAt: '',
        thumbWidth: 0,
        thumbHeight: 0,
      },
    };
    let final: NodeExecResult | null = null;

    try {
      for (let i = 0; i < chain.length; i++) {
        const id = chain[i] as NodeId;
        const node = nodeById.get(id);
        if (!node) {
          continue;
        }
        if (signal.aborted) {
          final = { nodeId: id, status: 'cancelled', durationMs: 0 };
          opts.hooks?.onNodeState?.(id, { status: 'cancelled' });
          break;
        }
        const isTarget = id === nodeId;
        opts.hooks?.onNodeState?.(id, { status: 'running' });
        const started = performance.now();
        try {
          const inputs = await this.resolveInputs(graph, node, outputs, imageId, cv, metaRef, decoded);
          // paramOverrides 仅作用于目标节点（D5 语义）
          const params: NodeParams = isTarget
            ? { ...node.params, ...(opts.paramOverrides?.[id] ?? {}) }
            : { ...node.params };
          const produced = await this.execNode(node, inputs, cv, metaRef.current, params, signal, () => {});
          const outEntry = produced.outputs.find((o) => o.port === OUTPUT_PORT_ID) ?? produced.outputs[0];
          if (!outEntry) {
            throw errInvalidParams(`执行器未返回输出（${node.kind}）`);
          }
          if (isTarget) {
            // 目标节点输出仅用于生成本次预览，无需传给下游：预览生成后立即回收，
            // 避免每次「运行选中节点」泄漏一个图像级 Mat。
            // 该 Mat 不在 outputs/decoded 中，finally 的 releaseAll 不会重复释放。
            try {
              const previewUrl = await matToDataUrl(cv, outEntry.mat, PREVIEW_MAX_SIZE, 0.8);
              final = {
                nodeId: id,
                status: 'ok',
                durationMs: performance.now() - started,
                overlay: produced.overlay,
                table: produced.table,
              };
              const state: NodeRunState = { status: 'ok', durationMs: final.durationMs, previewUrl };
              if (produced.overlay) {
                state.overlay = produced.overlay;
              }
              if (produced.table) {
                state.table = produced.table;
              }
              opts.hooks?.onNodeState?.(id, state);
            } finally {
              // releaseAll 内置 isDeleted 判定，重复释放也不会抛错
              releaseAll([outEntry.mat]);
            }
            break;
          }
          // 上游节点：输出供下游消费
          outputs.set(id, outEntry.mat);
          const state: NodeRunState = { status: 'ok', durationMs: performance.now() - started };
          if (produced.overlay) {
            state.overlay = produced.overlay;
          }
          if (produced.table) {
            state.table = produced.table;
          }
          opts.hooks?.onNodeState?.(id, state);
        } catch (e) {
          const status: NodeExecResult['status'] = signal.aborted ? 'cancelled' : 'error';
          final = { nodeId: id, status, durationMs: performance.now() - started };
          if (status === 'error') {
            final.error = toAppError(e);
          }
          const state: NodeRunState = { status, durationMs: final.durationMs };
          if (final.error) {
            state.error = final.error;
          }
          opts.hooks?.onNodeState?.(id, state);
          break;
        }
      }
      if (final === null) {
        final = { nodeId, status: 'cancelled', durationMs: 0 };
      }
      return final;
    } finally {
      releaseAll([...outputs.values(), ...decoded]);
      outputs.clear();
      decoded.length = 0;
    }
  }

  /** 取消：signal 由调用方（EngineClient/worker）持有触发；引擎侧释放 session 缓存。 */
  cancel(): void {
    this.disposeSessions();
  }

  /** 释放 DL session（LRU 淘汰回调由 deps.loadSession 装配方管理；此处分级释放由其实现）。 */
  dispose(): void {
    this.disposeSessions();
    this.cv = null;
  }

  /** 装配方可选的 session 释放钩子（可选注入，降级路径无感）。 */
  private disposeSessions(): void {
    const extra = this.deps as EngineDeps & { disposeSessions?: () => void };
    extra.disposeSessions?.();
  }
}
