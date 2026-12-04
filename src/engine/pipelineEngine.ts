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
 * - 多输入解析（v1.4）：节点输入按入边逐端口解析（templateMatch 的 tmpl 端口取对应上游输出）；
 *   image 引脚进 ctx.inputs（CvMat），number/table/rects/mask 等结构化引脚进 ctx.values；
 *   常见输出引脚值由 overlay/table 自动派生，执行器可用 NodeResult.values 显式覆盖；
 * - 引脚值绑定参数（v1.4.1）：输入引脚声明 bindsParam 时，execNode 统一注入——
 *   该引脚存在连线值且类型安全可转换则以引脚值覆盖 params[bindsParam]（applyPinBindings），
 *   未连线/转换失败保持参数面板原值；runPipeline 与 runNode 共用 execNode，天然统一生效，
 *   执行器零改动即消费绑定后的参数；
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
import {
  countFromOutput,
  masksFromOutput,
  outputPortsFor,
  rectsFromOutput,
} from '@shared/contracts/ports';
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
  PortDataType,
} from '@shared/types';
import type { ExecutionContext, NodeResult, PortValue } from '@shared/contracts/executor';

/** DL 节点种类（会话装配判定用）。 */
const DL_KINDS: readonly NodeKind[] = ['onnxDetect', 'onnxSegment'];

/** 单个引脚承载的数据：image 引脚 value 为 CvMat，其余为结构化值。 */
interface PortData {
  type: PortDataType;
  value: unknown;
}

/** 节点 id → 输出引脚表（v1.4 替代原先的 Map<NodeId, CvMat>）。 */
type OutputMap = Map<NodeId, Map<string, PortData>>;

/**
 * 由 overlay/table 派生某个非图像引脚的默认值。
 * 与 @shared/contracts/ports 的常见输出引脚目录一一对应；执行器显式
 * 给出同名 PortValue 时优先采用显式值。
 */
function deriveValue(type: PortDataType, produced: NodeResult): unknown {
  const count = countFromOutput(produced.overlay, produced.table);
  switch (type) {
    case 'image':
      return undefined;
    case 'number':
      return count;
    case 'text':
      return `共 ${count} 项结果`;
    case 'table':
      return produced.table ?? [];
    case 'rects':
      return rectsFromOutput(produced.overlay);
    case 'mask':
      return masksFromOutput(produced.overlay);
    case 'any':
      return count;
    default:
      return undefined;
  }
}

/** 转换后的参数值（NodeParams 的合法取值域）。 */
type BoundParamValue = Exclude<NodeParams[keyof NodeParams], string[]>;

/**
 * 把引脚值按目标引脚 dataType 安全转换为参数值；不可转换返回 undefined（放弃覆盖）。
 * - 'number' / 'any'：Number(value)，非有限数（NaN/Infinity）视为转换失败；
 * - 'text'：String(value)（null/undefined 由调用方先过滤，不会进入本函数）；
 * - 其余类型（switch 语义的 boolean、table/rects/mask 结构化值）：本轮不做参数绑定，直接放弃。
 */
function convertPinValue(dataType: PortDataType, value: unknown): BoundParamValue | undefined {
  switch (dataType) {
    case 'number':
    case 'any': {
      if (typeof value === 'boolean') {
        return undefined;
      }
      const num = Number(value);
      return Number.isFinite(num) ? num : undefined;
    }
    case 'text': {
      if (typeof value === 'string') {
        return value;
      }
      if (typeof value === 'number' || typeof value === 'bigint') {
        return String(value);
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

/**
 * 引脚值 → 参数绑定（v1.4.1 统一注入点，纯函数）。
 *
 * 遍历 node.customPorts 中 direction==='in' 且 bindsParam 非空的端口：
 * - values 中存在该端口的连线值（未连线时该值不存在 → 跳过，保持参数面板原值生效）；
 * - 值按引脚 dataType 安全可转换（convertPinValue）→ 以引脚值覆盖 params[bindsParam]；
 * - 转换失败（NaN / 类型不符）→ 放弃覆盖，同样保持参数面板原值（宁可不生效，不误伤执行）。
 *
 * 输入 params 已是调用方的浅拷贝（runPipeline / runNode 的 `{ ...node.params }`），
 * 本函数不再拷贝、也不修改 node.params 原对象；返回值直接进 ExecutionContext.params。
 * 表驱动构造覆盖映射、一次性合并：同一参数被多个引脚绑定时按声明序后者生效。
 */
export function applyPinBindings(
  params: NodeParams,
  node: PipelineNode,
  values: readonly PortValue[],
): NodeParams {
  if (node.customPorts === undefined || values.length === 0) {
    return params;
  }
  const overrides: Record<string, BoundParamValue> = {};
  for (const port of node.customPorts) {
    const binds = port.bindsParam;
    if (port.direction !== 'in' || binds === undefined || binds.length === 0) {
      continue;
    }
    const pinValue = values.find((v) => v.port === port.id);
    if (pinValue === undefined) {
      continue;
    }
    const converted = convertPinValue(port.dataType, pinValue.value);
    if (converted !== undefined) {
      overrides[binds] = converted;
    }
  }
  return Object.keys(overrides).length > 0 ? { ...params, ...overrides } : params;
}

/** 收集节点全部输出引脚数据（图像口 + 常见输出口 + 自定义输出口）。 */
function collectPortData(node: PipelineNode, produced: NodeResult): Map<string, PortData> {
  const data = new Map<string, PortData>();
  for (const out of produced.outputs) {
    data.set(out.port, { type: 'image', value: out.mat });
  }
  const mainImage =
    produced.outputs.find((o) => o.port === OUTPUT_PORT_ID)?.mat ?? produced.outputs[0]?.mat;
  const explicit = new Map((produced.values ?? []).map((v) => [v.port, v]));

  for (const pin of outputPortsFor(node)) {
    if (data.has(pin.id)) {
      // 执行器已显式输出同名图像口（保持原语义，不覆盖）
      continue;
    }
    if (pin.dataType === 'image') {
      // 自定义图像输出口 / 未显式输出的主口：复用主图像 Mat（同一对象，统一回收时去重）
      if (mainImage !== undefined) {
        data.set(pin.id, { type: 'image', value: mainImage });
      }
      continue;
    }
    const given = explicit.get(pin.id);
    data.set(pin.id, {
      type: pin.dataType,
      value: given === undefined ? deriveValue(pin.dataType, produced) : given.value,
    });
  }
  return data;
}

/** 取节点用于预览的主图像 Mat（优先 'out' 口，兼容执行器只返回首个图像口的旧实现）。 */
function previewMatOf(data: Map<string, PortData>): CvMat | undefined {
  const main = data.get(OUTPUT_PORT_ID);
  if (main?.type === 'image') {
    return main.value as CvMat;
  }
  for (const port of data.values()) {
    if (port.type === 'image') {
      return port.value as CvMat;
    }
  }
  return undefined;
}

/** 汇总输出表中所有图像 Mat（去重），供统一回收使用。 */
function matsOf(outputs: OutputMap): CvMat[] {
  const mats = new Set<CvMat>();
  for (const ports of outputs.values()) {
    for (const port of ports.values()) {
      if (port.type === 'image') {
        mats.add(port.value as CvMat);
      }
    }
  }
  return [...mats];
}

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
   * 解析单节点输入：按入边逐端口取上游输出（v1.4：image 引脚进 inputs，
   * 结构化引脚进 values）；入度 0 节点解码源图像（D4）。
   * 返回 [inputs, values]；新解码的 Mat 由调用方纳入统一回收。
   */
  private async resolveInputs(
    graph: PipelineGraph,
    node: PipelineNode,
    outputs: OutputMap,
    imageId: ImageId,
    cv: CvModule,
    metaRef: { current: ImageAssetMeta },
    decoded: CvMat[],
  ): Promise<{ inputs: { port: string; mat: CvMat }[]; values: PortValue[] }> {
    const inputs: { port: string; mat: CvMat }[] = [];
    const values: PortValue[] = [];
    let hasMain = false;
    for (const edge of graph.edges) {
      if (edge.target !== node.id) {
        continue;
      }
      const produced = outputs.get(edge.source);
      const data = produced?.get(edge.sourcePort);
      if (data === undefined) {
        throw errInvalidParams(
          `节点 ${node.id} 的上游引脚输出缺失（${edge.source}.${edge.sourcePort}）`,
        );
      }
      if (data.type === 'image') {
        inputs.push({ port: edge.targetPort, mat: data.value as CvMat });
        if (edge.targetPort === 'in') {
          hasMain = true;
        }
      } else {
        values.push({ port: edge.targetPort, type: data.type, value: data.value });
      }
    }
    if (!hasMain) {
      // 入度 0（或仅模板口/自定义口有入边）：接入源图像（D4）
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
    return { inputs, values };
  }

  /**
   * 执行单个节点。不拥有任何 Mat 所有权（输入来自 resolveInputs，输出进 outputs，
   * 统一由 runPipeline/runNode 的 finally 回收）。DL 节点在此装配 session。
   *
   * v1.4.1 引脚值绑定：入参 params 是 node.params 的浅拷贝（paramOverrides 已合并），
   * 在构造 ctx 前经 applyPinBindings 统一注入「声明了 bindsParam 的输入引脚」的连线值——
   * 引脚有值时覆盖参数、无值/转换失败时保持原值；runPipeline 与 runNode 都经过本方法，
   * 绑定语义对整线运行与单节点重跑一致生效，执行器只读 ctx.params 无需感知。
   */
  private async execNode(
    node: PipelineNode,
    inputs: { port: string; mat: CvMat }[],
    values: readonly PortValue[],
    cv: CvModule,
    imageMeta: ImageAssetMeta,
    params: NodeParams,
    signal: AbortSignal,
    onProgress: (ratio: number) => void,
  ): Promise<NodeResult> {
    const tool = this.deps.getTool(node.kind);
    const boundParams = applyPinBindings(params, node, values);
    const ctx: ExecutionContext = {
      nodeId: node.id,
      params: boundParams,
      inputs,
      values,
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

    const outputs: OutputMap = new Map();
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
          const { inputs, values } = await this.resolveInputs(
            graph, node, outputs, imageId, cv, metaRef, decoded,
          );
          const params: NodeParams = { ...node.params };
          const produced = await this.execNode(
            node, inputs, values, cv, metaRef.current, params, signal, () => {},
          );
          const portData = collectPortData(node, produced);
          const outMat = previewMatOf(portData);
          if (outMat === undefined) {
            throw errInvalidParams(`执行器未返回图像输出（${node.kind}）`);
          }
          outputs.set(nodeId, portData);
          // 预览 dataURL（≤480px JPEG）经 NodeRunState 事件送达 UI
          const previewUrl = await matToDataUrl(cv, outMat, PREVIEW_MAX_SIZE, 0.8);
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
      // Mat 生命周期红线：整线结束/失败/取消统一回收（含自定义图像输出口）
      releaseAll([...matsOf(outputs), ...decoded]);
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

    const outputs: OutputMap = new Map();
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
          const { inputs, values } = await this.resolveInputs(
            graph, node, outputs, imageId, cv, metaRef, decoded,
          );
          // paramOverrides 仅作用于目标节点（D5 语义）
          const params: NodeParams = isTarget
            ? { ...node.params, ...(opts.paramOverrides?.[id] ?? {}) }
            : { ...node.params };
          const produced = await this.execNode(
            node, inputs, values, cv, metaRef.current, params, signal, () => {},
          );
          const portData = collectPortData(node, produced);
          const outMat = previewMatOf(portData);
          if (outMat === undefined) {
            throw errInvalidParams(`执行器未返回图像输出（${node.kind}）`);
          }
          if (isTarget) {
            // 目标节点输出仅用于生成本次预览，无需传给下游：预览生成后立即回收，
            // 避免每次「运行选中节点」泄漏一个图像级 Mat。
            // 该 Mat 不在 outputs/decoded 中，finally 的 releaseAll 不会重复释放。
            try {
              const previewUrl = await matToDataUrl(cv, outMat, PREVIEW_MAX_SIZE, 0.8);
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
              releaseAll([...matsOf(new Map([[id, portData]]))]);
            }
            break;
          }
          // 上游节点：输出供下游消费
          outputs.set(id, portData);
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
      releaseAll([...matsOf(outputs), ...decoded]);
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
