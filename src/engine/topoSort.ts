/**
 * 图拓扑排序与静态校验（T08，签名以 shared/contracts/engine.ts 为准）。
 * - topoSort：Kahn 算法，稳定顺序（同层按 nodes 声明序），环抛 CYCLE_DETECTED；
 * - validateGraph：静态校验，返回第一个 AppError 或 null。
 */
import { errCycleDetected, errPortMismatch } from '@shared/errors';
import { OUTPUT_PORT_ID } from '@shared/constants';
import type { AppError, PipelineEdge, PipelineGraph, PipelineNode } from '@shared/types';

/** 节点 id → 节点 的索引视图（校验用，O(1) 查找）。 */
function indexNodes(nodes: readonly PipelineNode[]): Map<string, PipelineNode> {
  return new Map(nodes.map((n) => [n.id, n]));
}

/** 边 → bySource / byTarget 索引（校验与拓扑共用）。 */
function indexEdges(edges: readonly PipelineEdge[]): {
  bySource: Map<string, PipelineEdge[]>;
  byTarget: Map<string, PipelineEdge[]>;
} {
  const bySource = new Map<string, PipelineEdge[]>();
  const byTarget = new Map<string, PipelineEdge[]>();
  for (const e of edges) {
    const src = bySource.get(e.source) ?? [];
    src.push(e);
    bySource.set(e.source, src);
    const tgt = byTarget.get(e.target) ?? [];
    tgt.push(e);
    byTarget.set(e.target, tgt);
  }
  return { bySource, byTarget };
}

/** 节点某方向的端口 id 全集（入边方向=输入端口，出边方向=[OUTPUT_PORT_ID]）。 */
function portIds(node: PipelineNode, direction: 'in' | 'out'): Set<string> {
  if (direction === 'out') {
    return new Set([OUTPUT_PORT_ID]);
  }
  // P0 端口约定：普通节点 ['in']，templateMatch ['in','tmpl']（详见架构 2.2 / 契约注释）
  const ports = node.kind === 'templateMatch' ? ['in', 'tmpl'] : ['in'];
  return new Set(ports);
}

/**
 * 图静态校验（契约 validateGraph）。检查项：
 * ① 边引用的节点存在；② 源端口必须是输出端口；③ 目标端口必须是该节点合法输入端口；
 * ④ 同一输入端口不得有多条入边；⑤ 目标端口未被占用即可用（悬空输入允许——入度 0 自动接源，D4）。
 * 返回第一个错误（AppError）或 null。
 */
export function validateGraph(graph: PipelineGraph): AppError | null {
  const nodes = indexNodes(graph.nodes);
  const { byTarget } = indexEdges(graph.edges);

  for (const edge of graph.edges) {
    // ① 悬空引用
    const srcNode = nodes.get(edge.source);
    const dstNode = nodes.get(edge.target);
    if (!srcNode) {
      return errPortMismatch(`连线 ${edge.id} 的源节点不存在（${edge.source}）`);
    }
    if (!dstNode) {
      return errPortMismatch(`连线 ${edge.id} 的目标节点不存在（${edge.target}）`);
    }
    // ② 源端口必须是输出端口
    if (edge.sourcePort !== OUTPUT_PORT_ID) {
      return errPortMismatch(`连线 ${edge.id} 的源端口必须是 '${OUTPUT_PORT_ID}'（got '${edge.sourcePort}'）`);
    }
    // ③ 目标端口合法性
    if (!portIds(dstNode, 'in').has(edge.targetPort)) {
      return errPortMismatch(`节点 ${dstNode.id}（${dstNode.kind}）不存在输入端口 '${edge.targetPort}'`);
    }
    // ④ 多入边
    const incoming = (byTarget.get(edge.target) ?? []).filter((e) => e.targetPort === edge.targetPort);
    if (incoming.length > 1) {
      return errPortMismatch(`节点 ${edge.target} 的端口 '${edge.targetPort}' 存在多条入边`);
    }
  }
  return null;
}

/**
 * Kahn 拓扑排序（契约 topoSort）。稳定：同层节点按 graph.nodes 声明序输出。
 * 环：抛 AppError{CYCLE_DETECTED}（含剩余节点信息）。
 */
export function topoSort(graph: PipelineGraph): { order: string[] } {
  const { bySource } = indexEdges(graph.edges);
  // 入度（按目标节点计）；同 id 边只计一次（validateGraph 已拒绝多入边，防御性 Set）
  const inDegree = new Map<string, number>();
  const seenEdgeIds = new Set<string>();
  for (const node of graph.nodes) {
    inDegree.set(node.id, 0);
  }
  for (const edge of graph.edges) {
    if (seenEdgeIds.has(edge.id)) {
      continue;
    }
    seenEdgeIds.add(edge.id);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  // 入度 0 队列（按 nodes 声明序入队，保证稳定输出）
  const queue: string[] = graph.nodes.filter((n) => (inDegree.get(n.id) ?? 0) === 0).map((n) => n.id);
  const order: string[] = [];

  while (queue.length > 0) {
    const id = queue.shift() as string;
    order.push(id);
    for (const edge of bySource.get(id) ?? []) {
      const next = inDegree.get(edge.target) ?? 0;
      if (next <= 1) {
        inDegree.set(edge.target, 0);
        queue.push(edge.target);
      } else {
        inDegree.set(edge.target, next - 1);
      }
    }
  }

  if (order.length !== graph.nodes.length) {
    const stuck = graph.nodes.filter((n) => !order.includes(n.id)).map((n) => n.id);
    throw errCycleDetected(`存在循环连接，涉及节点：${stuck.join('、')}`);
  }
  return { order };
}

/** 计算某节点的全部上游依赖闭包（含自身），返回拓扑序（上游在前）。 */
export function upstreamOrder(graph: PipelineGraph, nodeId: string): string[] {
  const nodes = indexNodes(graph.nodes);
  const { byTarget } = indexEdges(graph.edges);
  const sub: PipelineNode[] = [];
  const visited = new Set<string>();
  const collect = (id: string): void => {
    if (visited.has(id)) {
      return;
    }
    visited.add(id);
    const node = nodes.get(id);
    if (!node) {
      return;
    }
    for (const edge of byTarget.get(id) ?? []) {
      collect(edge.source);
    }
    sub.push(node);
  };
  collect(nodeId);
  // 子图拓扑序
  return topoSort({ nodes: sub, edges: graph.edges.filter((e) => visited.has(e.source) && visited.has(e.target)) }).order;
}
