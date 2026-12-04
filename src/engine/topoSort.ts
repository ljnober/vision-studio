/**
 * 图拓扑排序与静态校验（T08，签名以 shared/contracts/engine.ts 为准）。
 * - topoSort：Kahn 算法，稳定顺序（同层按 nodes 声明序），环抛 CYCLE_DETECTED；
 * - validateGraph：静态校验，返回第一个 AppError 或 null。
 */
import { errCycleDetected, errPortMismatch } from '@shared/errors';
import { findPort, portsCompatible } from '@shared/contracts/ports';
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

/**
 * 图静态校验（契约 validateGraph）。检查项：
 * ① 边引用的节点存在；② 源端口必须是该节点合法输出端口（含常见输出引脚与自定义引脚）；
 * ③ 目标端口必须是该节点合法输入端口；④ 两端引脚数据类型兼容（v1.4，'any' 通配）；
 * ⑤ 同一输入端口不得有多条入边；悬空输入允许——入度 0 自动接源（D4）。
 * 引脚口径统一取 @shared/contracts/ports 目录，避免与画布/引擎硬编码漂移。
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
    // ② 源端口合法性（v1.4：主图像口 + 常见输出口 + 自定义输出口）
    const sourcePort = findPort(srcNode, 'out', edge.sourcePort);
    if (sourcePort === undefined) {
      return errPortMismatch(`节点 ${srcNode.id}（${srcNode.kind}）不存在输出端口 '${edge.sourcePort}'`);
    }
    // ③ 目标端口合法性
    const targetPort = findPort(dstNode, 'in', edge.targetPort);
    if (targetPort === undefined) {
      return errPortMismatch(`节点 ${dstNode.id}（${dstNode.kind}）不存在输入端口 '${edge.targetPort}'`);
    }
    // ④ 引脚数据类型兼容（image↔image、number↔number …，'any' 通配）
    if (!portsCompatible(sourcePort, targetPort)) {
      return errPortMismatch(
        `引脚类型不匹配：${srcNode.id}.${sourcePort.id}(${sourcePort.dataType}) → ${dstNode.id}.${targetPort.id}(${targetPort.dataType})`,
      );
    }
    // ⑤ 多入边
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
