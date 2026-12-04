/**
 * usePipelineStore —— 画布 store（T09；契约 shared/contracts/stores.ts 的 PipelineStore，v1.1）。
 *
 * 职责：React Flow 画布的结构状态（节点 / 有向边 / 视口）+ 节点运行态观察表。
 * 红线：
 * - 组件零 IndexedDB 直触：本 store 是 @persistence 的 saveGraph 唯一消费层；
 * - 持久化入口唯一：只从 '@persistence' barrel 导入；
 * - 防抖不在本层叠加：saveGraph 内部已内置 GRAPH_SAVE_DEBOUNCE_MS(300ms) 防抖；
 * - 错误一律经 toAppError → uiStore.toast 收敛；跨组件复用文案取 messages.ts。
 *
 * v1.1 修订（QA R-02 / R-03 回归后）：
 * 1) 画布**显式持有归属项目** `projectId`：不再读偏好键 lastProjectId 作为落库目标。
 *    原因：lastProjectId 是「偏好」而非「归属」——切项目瞬间它已指向 B 而画布仍是 A 的内容，
 *    此时发生的画布编辑会把 A 的图写进 B。归属由 loadForProject(graph, projectId) 显式写入。
 * 2) 新增 `runningImageId`：本次运行的输入图像 id，作为 overlay 的坐标参考系。
 *    overlay 坐标是引擎对「那次输入图」生成的原图像素坐标，参考系必须是那��图而非当前选中图。
 *
 * 契约未提供 setter 的两个字段（selectedNodeId / viewport）以模块级辅助函数
 * 暴露（selectPipelineNode / updatePipelineViewport），避免向冻结接口追加方法。
 */
import { create } from 'zustand';
import { saveGraph } from '@persistence';
import { toAppError } from '@shared/errors';
import { MESSAGES } from '@shared/constants/messages';
import { newId } from '@shared/utils/id';
import { useUiStore } from '@shared/stores/uiStore';
import { topoSort, validateGraph } from '@engine/topoSort';
import { inputPortsFor, outputPortsFor } from '@shared/contracts/ports';
// 引入 domain/tools barrel 即完成 8 个工具块注册（该 barrel 顶层有注册副作用）。
import { createDefaultParams, getTool } from '@domain/tools';
import type {
  CustomPort,
  EdgeId,
  ImageId,
  ModelId,
  NodeId,
  NodeKind,
  NodeParams,
  NodeRunState,
  PipelineEdge,
  PipelineGraph,
  PipelineNode,
  Point2D,
  ProjectId,
  SubgraphMeta,
} from '@shared/types';
import type { PipelineStore } from '@shared/contracts/stores';
import { useImageStore } from '../images/useImageStore';
import { nodeLayer, visibleNodes } from './subgraph';

/** 画布视口（与 PipelineGraph.viewport 同构）。 */
type Viewport = NonNullable<PipelineGraph['viewport']>;

/** 运行态失效后的初始状态：结果与预览一并作废。 */
function idleState(): NodeRunState {
  return { status: 'idle' };
}

/**
 * 每个节点的「结果代次」（R-10）：
 *
 * 背景：参数/模型变更会把节点及下游的结果置为 idle，但**引擎运行不会因此中止**。
 * 若引擎随后回调 setNodeState(nodeId, { status:'ok', previewUrl })，
 * 就会把**基于旧参数**的结果写成 ok 并显示旧预览 —— 与「结果失效」语义矛盾。
 *
 * 方案：为每个节点维护一个代次计数器，参数/模型变更时对**该节点及其全部下游**自增。
 * 运行开始时由调用方（Toolbar）快照各节点的代次；引擎回调到达时比对，
 * 代次不一致说明该结果基于旧参数 → 丢弃。
 *
 * 为何用模块级 Map 而非 store 字段：NodeRunState 与 PipelineStore 的运行态字段均为
 * **冻结契约**，不可追加字段/方法。本文件已有同类先例（selectPipelineNode /
 * updatePipelineViewport 以模块级辅助函数承载契约未提供的 setter）。
 */
const nodeGenerations = new Map<NodeId, number>();

/** 取节点当前代次（未登记过则为 0）。 */
function generationOf(id: NodeId): number {
  return nodeGenerations.get(id) ?? 0;
}

/**
 * 递增节点及其全部下游的代次（参数/模型变更时调用）。
 * 使这些节点「基于旧参数/旧模型」的在途结果失效。
 */
function bumpGenerations(edges: readonly PipelineEdge[], startId: NodeId): void {
  for (const id of collectDownstream(edges, startId)) {
    nodeGenerations.set(id, generationOf(id) + 1);
  }
  nodeGenerations.set(startId, generationOf(startId) + 1);
}

/**
 * 快照当前画布上各节点的代次（运行开始时调用）。
 * 返回的 Map 用于引擎回调时比对，判定结果是否已过期。
 */
export function snapshotNodeGenerations(nodes: readonly PipelineNode[]): Map<NodeId, number> {
  const snapshot = new Map<NodeId, number>();
  for (const node of nodes) {
    snapshot.set(node.id, generationOf(node.id));
  }
  return snapshot;
}

/**
 * 判断某节点的引擎回调是否已过期（R-10）。
 * @param snapshot 运行开始时的代次快照
 * @param nodeId 回调对应的节点
 * @returns true 表示该结果基于旧参数/旧模型，应丢弃
 */
export function isStaleNodeResult(snapshot: Map<NodeId, number>, nodeId: NodeId): boolean {
  const expected = snapshot.get(nodeId);
  if (expected === undefined) {
    // 运行开始后才出现的节点（如本次运行新增）：无基线，视为不陈旧
    return false;
  }
  return expected !== generationOf(nodeId);
}

/** 节点 → 其直接下游节点 id 的邻接表（仅依赖边表，O(E)）。 */
function buildDownstreamMap(edges: readonly PipelineEdge[]): Map<NodeId, NodeId[]> {
  const map = new Map<NodeId, NodeId[]>();
  for (const edge of edges) {
    const list = map.get(edge.source);
    if (list === undefined) {
      map.set(edge.source, [edge.target]);
    } else {
      list.push(edge.target);
    }
  }
  return map;
}

/**
 * 收集某节点的全部下游节点 id（含自身之外的所有可达后继）。
 * 用于「参数/模型变更后下游结果失效」。
 */
function collectDownstream(edges: readonly PipelineEdge[], startId: NodeId): Set<NodeId> {
  const map = buildDownstreamMap(edges);
  const result = new Set<NodeId>();
  const stack: NodeId[] = [startId];
  while (stack.length > 0) {
    const current = stack.pop() as NodeId;
    for (const next of map.get(current) ?? []) {
      if (!result.has(next)) {
        result.add(next);
        stack.push(next);
      }
    }
  }
  return result;
}

/**
 * 计算「该节点 + 其全部下游」的失效状态表。
 * 结果失效 = 运行态回到 idle（丢弃旧的 previewUrl / overlay / table）。
 */
function invalidateStates(
  states: Record<NodeId, NodeRunState>,
  nodeId: NodeId,
  edges: readonly PipelineEdge[],
): Record<NodeId, NodeRunState> {
  const affected = collectDownstream(edges, nodeId);
  const next: Record<NodeId, NodeRunState> = { ...states };
  for (const id of affected) {
    next[id] = idleState();
  }
  next[nodeId] = idleState();
  return next;
}

/**
 * 落库当前画布结构（防抖由 saveGraph 内部负责，本层不再包一层）。
 *
 * 落库目标项目 = 画布自身持有的 `projectId`（v1.1 修订：不再读偏好键 lastProjectId）。
 * 无归属项目时静默跳过（画布引导态）；落库失败经 uiStore.toast 上报。
 *
 * v1.5：viewport 分层保存 —— 顶层 viewport 只存主图视口；
 * 当前处于子图层时，视口写入该子图的 SubgraphMeta.viewport（全量图结构仍整体落库）。
 */
function persistGraph(
  projectId: ProjectId | null,
  nodes: readonly PipelineNode[],
  edges: readonly PipelineEdge[],
  subgraphs: readonly SubgraphMeta[],
  activeSubgraphId: NodeId | null,
  viewport: Viewport | undefined,
): void {
  if (projectId === null) {
    return;
  }
  const graph: PipelineGraph = { nodes: [...nodes], edges: [...edges], subgraphs: [...subgraphs] };
  if (activeSubgraphId === null) {
    if (viewport !== undefined) {
      graph.viewport = viewport;
    }
  } else if (viewport !== undefined) {
    graph.subgraphs = (graph.subgraphs ?? []).map((meta) =>
      meta.id === activeSubgraphId ? { ...meta, viewport } : meta,
    );
  }
  void saveGraph(projectId, graph).catch((error: unknown) => {
    useUiStore.getState().toast(toAppError(error).message, 'error');
  });
}

/**
 * usePipelineStore —— 画布状态（全局单例 store）。
 * - loadForProject：载入项目图结构（空图给出初始引导态），运行态与选中态一并清空，
 *   并显式记录画布归属项目 id（v1.1）；
 * - addNode：参数取 createDefaultParams（工具块 paramSchema 驱动），随后落库；
 * - updateNodeParams / setNodeModel：自身及全部下游运行态失效（结果已过期）；
 * - connect：validateGraph 静态校验 + topoSort 环检测，任一失败返回 false 并 toast；
 * - removeNode：连带删除相邻边；removeEdge / removeNode 使受影响下游运行态失效；
 * - setRunning(true)：记录本次运行的输入图像 id（overlay 坐标参考系，见 runningImageId）；
 * - clear：清空当前项目的画布状态并落空图，**保留 projectId 归属**（用户「清空画布」
 *   后仍可继续落库）；删项目场景由 useProjectStore.deleteProject 显式解绑。
 */
export const usePipelineStore = create<PipelineStore>()((set, get) => ({
  nodes: [],
  edges: [],
  viewport: undefined,
  selectedNodeId: null,
  states: {},
  running: false,
  /** 画布归属项目 id（v1.1）：落库目标与运行记录归属的唯一依据。 */
  projectId: null,
  /** 本次运行的输入图像 id（v1.1）：overlay 坐标参考系。 */
  runningImageId: null,
  /** 显式运行输入：图像源（v1.3；null = 未显式选源，回退 imageStore.selectedId）。 */
  inputSourceId: null,
  /** 显式运行输入：图像（v1.3；优先于 imageStore.selectedId）。 */
  inputImageId: null,
  /** 子图元数据表（v1.5）；空数组 = 无子图。 */
  subgraphs: [],
  /** 当前编辑层（v1.5）：null = 主图；否则为子图锚点 id。 */
  activeSubgraphId: null,

  setRunInput: (sourceId, imageId) => set({ inputSourceId: sourceId, inputImageId: imageId }),

  loadForProject: (graph, projectId) => {
    // 切项目：代次表整体重置（新项目的节点与旧项目无关）
    nodeGenerations.clear();
    set({
      // 深拷贝：避免库内对象与画布状态共享引用被就地改写
      nodes: graph.nodes.map((node) => ({ ...node, position: { ...node.position }, params: { ...node.params } })),
      edges: graph.edges.map((edge) => ({ ...edge })),
      viewport: graph.viewport === undefined ? undefined : { ...graph.viewport },
      selectedNodeId: null,
      states: {},
      running: false,
      // 归属项目随之切换；旧项目的运行参考系与显式输入一并失效（v1.3）
      projectId,
      runningImageId: null,
      inputSourceId: null,
      inputImageId: null,
      // v1.5：子图元数据随图载入；编辑层回落主图
      subgraphs: (graph.subgraphs ?? []).map((meta) => ({ ...meta })),
      activeSubgraphId: null,
    });
  },

  addNode: (kind: NodeKind, position: Point2D): PipelineNode => {
    let params: NodeParams = {};
    try {
      params = createDefaultParams(getTool(kind).paramSchema);
    } catch (error) {
      // 工具块未注册（注册表异常）：降级为空参数并上报，节点仍以最小形态加入画布
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
    // v1.5：普通节点落当前编辑层；锚点节点恒在主图层
    const parentNodeId = get().activeSubgraphId ?? undefined;
    const node: PipelineNode =
      kind === 'subgraph'
        ? { id: newId(), kind, position: { x: position.x, y: position.y }, params }
        : { id: newId(), kind, position: { x: position.x, y: position.y }, params, ...(parentNodeId !== undefined ? { parentNodeId } : {}) };
    set((s) => ({ nodes: [...s.nodes, node] }));
    persistGraph(get().projectId, get().nodes, get().edges, get().subgraphs, get().activeSubgraphId, get().viewport);
    return node;
  },

  updateNodePosition: (id: NodeId, position: Point2D) => {
    set((s) => ({
      nodes: s.nodes.map((node) =>
        node.id === id ? { ...node, position: { x: position.x, y: position.y } } : node,
      ),
    }));
    persistGraph(get().projectId, get().nodes, get().edges, get().subgraphs, get().activeSubgraphId, get().viewport);
  },

  updateNodeParams: (id: NodeId, patch: NodeParams) => {
    // 参数变更 → 自身与全部下游的代次自增（R-10）：
    // 使在途的、基于旧参数的结果在回调到达时被判为过期并丢弃。
    bumpGenerations(get().edges, id);
    set((s) => ({
      nodes: s.nodes.map((node) =>
        node.id === id ? { ...node, params: { ...node.params, ...patch } } : node,
      ),
      // 参数变更 → 自身与全部下游结果失效
      states: invalidateStates(s.states, id, s.edges),
    }));
    persistGraph(get().projectId, get().nodes, get().edges, get().subgraphs, get().activeSubgraphId, get().viewport);
  },

  setNodeModel: (id: NodeId, modelId: ModelId | null) => {
    // 换模型 → 自身与全部下游的代次自增（R-10）
    bumpGenerations(get().edges, id);
    set((s) => ({
      nodes: s.nodes.map((node) => {
        if (node.id !== id) {
          return node;
        }
        const next: PipelineNode = { ...node };
        if (modelId === null) {
          delete next.modelId;
        } else {
          next.modelId = modelId;
        }
        return next;
      }),
      // 换模型 → 自身与全部下游结果失效
      states: invalidateStates(s.states, id, s.edges),
    }));
    persistGraph(get().projectId, get().nodes, get().edges, get().subgraphs, get().activeSubgraphId, get().viewport);
  },

  connect: (
    source: { nodeId: NodeId; port: string },
    target: { nodeId: NodeId; port: string },
  ): boolean => {
    const edge: PipelineEdge = {
      id: newId(),
      source: source.nodeId,
      sourcePort: source.port,
      target: target.nodeId,
      targetPort: target.port,
    };
    const current = get();
    // v1.5 跨层防线：连线两端必须同层（锚点节点也只与其所在层交互）。
    // 画布只渲染当前层，正常交互不会产生跨层连线；此守卫兜底编程性调用。
    const sourceNode = current.nodes.find((n) => n.id === source.nodeId);
    const targetNode = current.nodes.find((n) => n.id === target.nodeId);
    if (sourceNode === undefined || targetNode === undefined ||
        nodeLayer(sourceNode) !== current.activeSubgraphId ||
        nodeLayer(targetNode) !== current.activeSubgraphId) {
      useUiStore.getState().toast(MESSAGES.GRAPH_CONNECT_CROSS_LAYER, 'error');
      return false;
    }
    const candidate: PipelineGraph = { nodes: current.nodes, edges: [...current.edges, edge] };
    // ① 静态校验：悬空引用 / 端口非法 / 同端口多入边
    const invalid = validateGraph(candidate);
    if (invalid !== null) {
      useUiStore.getState().toast(invalid.message, 'error');
      return false;
    }
    // ② 环检测：validateGraph 不含拓扑校验，环路由 topoSort 抛出 CYCLE_DETECTED
    try {
      topoSort(candidate);
    } catch (error) {
      const appError = toAppError(error);
      useUiStore.getState().toast(
        appError.code === 'CYCLE_DETECTED' ? MESSAGES.GRAPH_HAS_CYCLE : appError.message,
        'error',
      );
      return false;
    }
    set((s) => ({
      edges: [...s.edges, edge],
      // 上游输入变化 → 目标节点及其下游结果失效
      states: invalidateStates(s.states, target.nodeId, [...s.edges, edge]),
    }));
    persistGraph(get().projectId, get().nodes, get().edges, get().subgraphs, get().activeSubgraphId, get().viewport);
    return true;
  },

  removeEdge: (id: EdgeId) => {
    const removed = get().edges.find((edge) => edge.id === id);
    if (removed === undefined) {
      return;
    }
    set((s) => ({
      edges: s.edges.filter((edge) => edge.id !== id),
      // 断开上游 → 目标节点及其下游的输入已变，结果失效
      states: invalidateStates(s.states, removed.target, s.edges),
    }));
    persistGraph(get().projectId, get().nodes, get().edges, get().subgraphs, get().activeSubgraphId, get().viewport);
  },

  removeNode: (id: NodeId) => {
    const current = get();
    // v1.5：删除子图锚点 → 级联删除其全部内部节点与关联边，并移除元数据/退出该层
    const anchor = current.nodes.find((n) => n.id === id);
    const removingSubgraph = anchor?.kind === 'subgraph';
    const doomedIds = new Set<NodeId>([id]);
    if (removingSubgraph) {
      for (const n of current.nodes) {
        if (n.parentNodeId === id) {
          doomedIds.add(n.id);
        }
      }
    }
    const downstream = collectDownstream(current.edges, id);
    // 被删节点的代次条目一并清除（避免 Map 无限增长）
    for (const doomed of doomedIds) {
      nodeGenerations.delete(doomed);
    }
    set((s) => {
      const states: Record<NodeId, NodeRunState> = { ...s.states };
      // 被删节点的运行态条目一并清除
      for (const doomed of doomedIds) {
        delete states[doomed];
      }
      // 下游节点仍存在，但输入已变 → 结果失效
      for (const key of downstream) {
        states[key] = idleState();
      }
      return {
        nodes: s.nodes.filter((node) => !doomedIds.has(node.id)),
        // 连带删除所有与被删节点相连的边
        edges: s.edges.filter((edge) => !doomedIds.has(edge.source) && !doomedIds.has(edge.target)),
        states,
        selectedNodeId: doomedIds.has(s.selectedNodeId ?? '') ? null : s.selectedNodeId,
        // 删除的是当前所在子图的锚点：退回主图
        activeSubgraphId: s.activeSubgraphId === id ? null : s.activeSubgraphId,
        // 元数据表同步移除
        subgraphs: doomedIds.has(id) ? s.subgraphs.filter((meta) => meta.id !== id) : s.subgraphs,
      };
    });
    persistGraph(get().projectId, get().nodes, get().edges, get().subgraphs, get().activeSubgraphId, get().viewport);
  },

  setNodeState: (nodeId: NodeId, state: NodeRunState) => {
    set((s) => ({ states: { ...s.states, [nodeId]: state } }));
  },

  setRunning: (v: boolean) => {
    if (v) {
      /**
       * 运行开始：兜底快照本次运行的输入图像 id（overlay 坐标参考系）。
       *
       * v1.3：快照口径与 Toolbar.requireImageId 对齐 —— 显式运行输入优先，
       * 未显式选图时回退 imageStore.selectedId（UC-04/UC-07/full-workflow 生命线）。
       * 此处在运行起点把该 id 快照进 store：此后用户即使切换选中图像，
       * PreviewDialog 仍能取到「那次运行所用图」的原图尺寸，叠加框坐标不偏移。
       *
       * Toolbar 另有一处更权威的 `setRunningImageId(imageId)`（用引擎实际入参），
       * 紧随其后写入，取值一致；此处的快照仅作无 Toolbar 场景的兜底。
       * 两者皆为 null 时**不清空**既有参考系（避免把上一轮结果的参考系抹掉）。
       */
      const imageId = get().inputImageId ?? useImageStore.getState().selectedId;
      if (imageId === null) {
        set({ running: true });
        return;
      }
      set({ running: true, runningImageId: imageId });
      return;
    }
    // 运行结束：保留 runningImageId（结果与参考系仍需可查），仅置运行标志
    set({ running: false });
  },

  setRunningImageId: (id: ImageId | null) => {
    set({ runningImageId: id });
  },

  clear: () => {
    // 清空画布：代次表重置（节点已不存在，无在途结果可判定）
    nodeGenerations.clear();
    // 清空必须落库，否则刷新页面后节点会全部回来（R-10）。
    // 清空画布 = 当前项目的图变空，归属关系保留：projectId 不清空，
    // 否则清空后再添加节点没有落库目标（persistGraph 只认 projectId）。
    // 删项目场景由 useProjectStore.deleteProject 显式解绑 projectId。
    // saveGraph 自带 300ms 防抖，本层不再叠加。
    persistGraph(get().projectId, [], [], [], null, undefined);
    set({
      nodes: [],
      edges: [],
      viewport: undefined,
      selectedNodeId: null,
      states: {},
      running: false,
      runningImageId: null,
      // 显式运行输入随「清空画布」复位；projectId 归属保留（可继续落库）
      inputSourceId: null,
      inputImageId: null,
      // v1.5：子图与编辑层一并清空
      subgraphs: [],
      activeSubgraphId: null,
    });
  },
}));

/**
 * 更新画布视口并落库（React Flow onMove 回调消费）。
 * 契约未提供 viewport 的 setter，故以模块级辅助函数提供，接口本身不加字段/方法。
 *
 * v1.5：按当前编辑层落视口 —— 主图层写顶层 viewport，子图层写该子图 SubgraphMeta.viewport。
 */
export function updatePipelineViewport(viewport: Viewport): void {
  const state = usePipelineStore.getState();
  if (state.activeSubgraphId !== null) {
    usePipelineStore.setState({
      subgraphs: state.subgraphs.map((meta) =>
        meta.id === state.activeSubgraphId ? { ...meta, viewport } : meta,
      ),
    });
  } else {
    usePipelineStore.setState({ viewport });
  }
  const after = usePipelineStore.getState();
  persistGraph(after.projectId, after.nodes, after.edges, after.subgraphs, after.activeSubgraphId, viewport);
}

/** 设置当前选中节点（契约未提供 setter 的 selectedNodeId 辅助入口）。 */
export function selectPipelineNode(id: NodeId | null): void {
  usePipelineStore.setState({ selectedNodeId: id });
}

/**
 * 创建子图（v1.5）：登记元数据并在主图上落一个 kind='subgraph' 锚点节点。
 * 返回锚点节点（调用方可直接 enterSubgraph(anchor.id) 进入编辑）。
 */
export function createSubgraph(title: string, position: Point2D): PipelineNode {
  const anchor: PipelineNode = {
    id: newId(),
    kind: 'subgraph',
    position: { x: position.x, y: position.y },
    params: {},
    title,
  };
  const meta: SubgraphMeta = { id: anchor.id, title };
  usePipelineStore.setState((s) => ({
    nodes: [...s.nodes, anchor],
    subgraphs: [...s.subgraphs, meta],
  }));
  const after = usePipelineStore.getState();
  persistGraph(after.projectId, after.nodes, after.edges, after.subgraphs, after.activeSubgraphId, after.viewport);
  return anchor;
}

/**
 * 进入子图编辑层（v1.5）：切换 activeSubgraphId，视口恢复为该层保存值。
 * 锚点不存在（已被删）时静默忽略。
 */
export function enterSubgraph(id: NodeId): void {
  const state = usePipelineStore.getState();
  const anchor = state.nodes.find((n) => n.id === id && n.kind === 'subgraph');
  if (anchor === undefined) {
    return;
  }
  usePipelineStore.setState({
    activeSubgraphId: id,
    selectedNodeId: null,
    // 视口立即切到子图层保存值（undefined = React Flow 默认视口）
    viewport: state.subgraphs.find((meta) => meta.id === id)?.viewport,
  });
}

/** 退出子图，回到主图层（视口恢复主图保存值）。 */
export function exitSubgraph(): void {
  const state = usePipelineStore.getState();
  if (state.activeSubgraphId === null) {
    return;
  }
  usePipelineStore.setState({
    activeSubgraphId: null,
    selectedNodeId: null,
    viewport: state.viewport,
  });
}

/** 重命名子图（同步锚点别名与元数据，落库）。 */
export function renameSubgraph(id: NodeId, title: string): void {
  const trimmed = title.trim();
  if (trimmed.length === 0) {
    return;
  }
  usePipelineStore.setState((s) => ({
    nodes: s.nodes.map((n) => (n.id === id && n.kind === 'subgraph' ? { ...n, title: trimmed } : n)),
    subgraphs: s.subgraphs.map((meta) => (meta.id === id ? { ...meta, title: trimmed } : meta)),
  }));
  const after = usePipelineStore.getState();
  persistGraph(after.projectId, after.nodes, after.edges, after.subgraphs, after.activeSubgraphId, after.viewport);
}

/**
 * 设置子图锚点的展开态（v1.5.1）：true = 锚点卡片内联预览内部节点列表。
 * 状态写入 PipelineNode.expanded 并经 persistGraph 唯一入口落库（刷新后保持）。
 * 锚点不存在（已被删）或状态未变化时静默忽略（避免无意义的落库）。
 */
export function setSubgraphExpanded(id: NodeId, expanded: boolean): void {
  const anchor = usePipelineStore.getState().nodes.find((n) => n.id === id && n.kind === 'subgraph');
  if (anchor === undefined || anchor.expanded === expanded) {
    return;
  }
  usePipelineStore.setState((s) => ({
    nodes: s.nodes.map((n) => (n.id === id && n.kind === 'subgraph' ? { ...n, expanded } : n)),
  }));
  const after = usePipelineStore.getState();
  persistGraph(after.projectId, after.nodes, after.edges, after.subgraphs, after.activeSubgraphId, after.viewport);
}

/**
 * 把主图上选中的若干普通节点「移入」指定子图（v1.5）：
 * 改写 parentNodeId，触及这些节点的边保持不变（跨层边在展平后自然成立）。
 * 运行态与代次一并失效（图结构已变化）。
 */
export function moveNodesToSubgraph(nodeIds: readonly NodeId[], subgraphId: NodeId): void {
  const state = usePipelineStore.getState();
  const target = state.nodes.find((n) => n.id === subgraphId && n.kind === 'subgraph');
  if (target === undefined || nodeIds.length === 0) {
    return;
  }
  const moving = new Set<NodeId>(nodeIds);
  usePipelineStore.setState((s) => ({
    nodes: s.nodes.map((n) =>
      moving.has(n.id) && n.kind !== 'subgraph' ? { ...n, parentNodeId: subgraphId } : n,
    ),
    states: {},
  }));
  const after = usePipelineStore.getState();
  persistGraph(after.projectId, after.nodes, after.edges, after.subgraphs, after.activeSubgraphId, after.viewport);
}

/** 当前层可见节点（画布/预览条渲染口径的响应式 selector；只依赖 nodes 与 activeSubgraphId）。 */
export function selectVisibleNodes(s: { nodes: readonly PipelineNode[]; activeSubgraphId: NodeId | null }): PipelineNode[] {
  return visibleNodes(s);
}

/**
 * 更新节点自定义引脚（v1.4；契约未提供 setter，沿用模块级辅助函数先例）。
 * - 删除引脚时同步清理引用该端口的边，避免图进入「端口不存在」的非法状态；
 * - 与参数变更一致：自身及下游结果失效、代次递增（在途旧结果被丢弃）；
 * - 落库仍走 persistGraph 唯一入口。
 */
export function updateNodeCustomPorts(nodeId: NodeId, ports: readonly CustomPort[]): void {
  const before = usePipelineStore.getState();
  const node = before.nodes.find((n) => n.id === nodeId);
  if (node === undefined) {
    return;
  }
  const nextNode: PipelineNode = { ...node, customPorts: [...ports] };
  const validInputs = new Set(inputPortsFor(nextNode).map((p) => p.id));
  const validOutputs = new Set(outputPortsFor(nextNode).map((p) => p.id));
  const edges = before.edges.filter(
    (edge) =>
      !(edge.target === nodeId && !validInputs.has(edge.targetPort)) &&
      !(edge.source === nodeId && !validOutputs.has(edge.sourcePort)),
  );
  bumpGenerations(before.edges, nodeId);
  usePipelineStore.setState({
    nodes: before.nodes.map((n) => (n.id === nodeId ? nextNode : n)),
    edges,
    states: invalidateStates(before.states, nodeId, before.edges),
  });
  const after = usePipelineStore.getState();
  persistGraph(after.projectId, after.nodes, after.edges, after.subgraphs, after.activeSubgraphId, after.viewport);
}
