/**
 * subgraph —— 子图（v1.5）的纯函数工具集。
 *
 * 数据模型（分层视图，非嵌套实体）：
 * - 全部节点/边平铺在同一张 PipelineGraph 里；
 * - 节点经 PipelineNode.parentNodeId 表达归属：undefined = 主图；
 * - kind='subgraph' 的「锚点节点」恒在主图层（parentNodeId 无意义），
 *   是子图在主图上的唯一可见形态（可连线 in/out、双击进入 Tab 编辑）；
 * - SubgraphMeta[]（graph.subgraphs）承载标题与该层独立视口。
 *
 * 本文件职责：
 * - nodeLayer：节点所属层 id（null = 主图）；
 * - visibleNodes / visibleEdges：当前层可见切片（画布/预览条渲染口径）；
 * - flattenGraph：把锚点节点替换为其内部节点（执行/校验前的唯一入口）。
 *   展平规则：
 *   ① 内部「入度 0」（'in' 口无内部入边）的节点接锚点的外部上游（引擎 D4 的桥接版）；
 *   ② 锚点的外部出边改接「汇点」——内部拓扑序最后一个 'out' 口未被内部消费的节点；
 *      无内部节点时外部出边直接移除（下游入度 0 → 引擎自动接源图，语义连续）；
 *   ③ 其余边原样保留。跨层连线在 store.connect 已被拒绝，此处防御性跳过。
 *
 * 红线：本文件不 import 引擎实现与 React；topoSort 是 @engine 的纯函数，
 * 属于既有的共享校验口径（store.connect 已同样引用）。
 */
import { newId } from '@shared/utils/id';
import { topoSort } from '@engine/topoSort';
import type {
  NodeId,
  PipelineEdge,
  PipelineGraph,
  PipelineNode,
} from '@shared/types';

/** 节点所属层 id：锚点恒在主图；普通节点取 parentNodeId（缺省主图）。 */
export function nodeLayer(node: PipelineNode): NodeId | null {
  if (node.kind === 'subgraph') {
    return null;
  }
  return node.parentNodeId ?? null;
}

/** 当前层可见节点切片（state 口径，画布/预览条渲染用）。 */
export function visibleNodes(state: {
  nodes: readonly PipelineNode[];
  activeSubgraphId: NodeId | null;
}): PipelineNode[] {
  return state.nodes.filter((node) => nodeLayer(node) === state.activeSubgraphId);
}

/** 当前层可见边切片：两端都在当前层的边（跨层连线不存在，防御性过滤）。 */
export function visibleEdges(state: {
  nodes: readonly PipelineNode[];
  edges: readonly PipelineEdge[];
  activeSubgraphId: NodeId | null;
}): PipelineEdge[] {
  const ids = new Set(visibleNodes(state).map((n) => n.id));
  return state.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
}

/**
 * 把图中的子图锚点节点替换为其内部节点（执行/校验前的展平入口）。
 * 无锚点时原样返回（零开销快路径，既有单层图行为逐字节不变）。
 */
export function flattenGraph(graph: PipelineGraph): PipelineGraph {
  const anchors = graph.nodes.filter((n) => n.kind === 'subgraph');
  if (anchors.length === 0) {
    return graph;
  }
  const nodeById = new Map<NodeId, PipelineNode>(graph.nodes.map((n) => [n.id, n]));
  const outNodes: PipelineNode[] = graph.nodes.filter((n) => n.kind !== 'subgraph');
  const outEdges: PipelineEdge[] = [];

  // 不触及锚点的边原样保留（触及锚点的边在下方按锚点逐一桥接）
  for (const edge of graph.edges) {
    const src = nodeById.get(edge.source);
    const dst = nodeById.get(edge.target);
    if (src?.kind !== 'subgraph' && dst?.kind !== 'subgraph') {
      outEdges.push(edge);
    }
  }

  for (const anchor of anchors) {
    const inner = graph.nodes.filter((n) => n.parentNodeId === anchor.id);
    const innerIds = new Set<NodeId>(inner.map((n) => n.id));
    const innerEdges = graph.edges.filter((e) => innerIds.has(e.source) && innerIds.has(e.target));

    // 内部拓扑序（环等异常兜底为声明序，展平不做阻断——校验在引擎侧仍会执行）
    let order: NodeId[] = inner.map((n) => n.id);
    if (innerEdges.length > 0) {
      try {
        order = topoSort({ nodes: inner, edges: innerEdges }).order;
      } catch {
        // 内部成环：维持声明序，后续 validateGraph/topoSort 会给出明确错误
      }
    }

    // ① 入口桥接：'in' 口无内部入边的内部节点 ← 锚点的外部上游
    const fedEntries = new Set<NodeId>(
      innerEdges.filter((e) => e.targetPort === 'in').map((e) => e.target),
    );
    const anchorInputs = graph.edges.filter((e) => e.target === anchor.id);
    for (const entry of inner) {
      if (fedEntries.has(entry.id)) {
        continue;
      }
      for (const input of anchorInputs) {
        outEdges.push({
          id: newId(),
          source: input.source,
          sourcePort: input.sourcePort,
          target: entry.id,
          targetPort: 'in',
        });
      }
    }

    // ② 汇点桥接：'out' 口未被内部消费的节点中取拓扑序最后一个；
    //    内部为空（无节点）时外部出边移除——下游入度 0 → 引擎自动接源图（D4）。
    const consumedSources = new Set<NodeId>(
      innerEdges.filter((e) => e.sourcePort === 'out').map((e) => e.source),
    );
    const sinks = order.filter((id) => !consumedSources.has(id));
    const sinkId = sinks.length > 0 ? sinks[sinks.length - 1] : order[order.length - 1];
    for (const edge of graph.edges) {
      if (edge.source !== anchor.id) {
        continue;
      }
      if (sinkId === undefined) {
        continue;
      }
      outEdges.push({
        id: newId(),
        source: sinkId,
        sourcePort: edge.sourcePort === 'in' ? 'out' : edge.sourcePort,
        target: edge.target,
        targetPort: edge.targetPort,
      });
    }
  }

  return { nodes: outNodes, edges: outEdges };
}

/** 锚点节点的默认落点（主图上按序阶梯排布，避免多个锚点重叠）。 */
export function anchorSpawnPosition(index: number): { x: number; y: number } {
  const step = 48;
  return { x: 64 + (index % 6) * step, y: 64 + Math.floor(index / 6) * step };
}
