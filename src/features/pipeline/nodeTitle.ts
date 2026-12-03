/**
 * nodeTitle —— 节点中文显示名的统一口径（T09 面板层）。
 *
 * 口径（冻结）：
 *   1. 优先取用户自定义别名 `PipelineNode.title`；
 *   2. 缺省回落工具块注册表的中文标题 `getTool(kind).meta.title`
 *      （如「阈值分割」「Canny 边缘检测」「目标检测（ONNX）」）；
 *   3. 工具块未注册时（getTool 抛 AppError{TOOL_NOT_FOUND}）降级为 kind 标识，
 *      保证 UI 不崩溃。
 *
 * 红线：UI 面向简体中文，任何面向用户展示的节点/工具名都不得直接暴露
 * 英文 kind（'threshold' / 'onnxDetect' 等）。
 */
import { getTool } from '@domain/tools';
import type { NodeKind, PipelineNode } from '@shared/types';

/** 节点未注册时的兜底标题（工具块未注册属异常态，用可读的中文提示）。 */
const UNREGISTERED_TITLE = '未知工具块';

/**
 * 取工具块的中文标题（注册表）。
 * @param kind 工具块种类
 * @returns 中文标题；未注册时返回 null
 */
export function toolTitle(kind: NodeKind): string | null {
  try {
    return getTool(kind).meta.title;
  } catch {
    return null;
  }
}

/**
 * 取节点的中文显示名。
 * @param node 流水线节点（可为 null）
 * @returns 用户别名 > 工具块中文标题 > 兜底中文提示
 */
export function nodeTitle(node: PipelineNode | null | undefined): string {
  if (node === null || node === undefined) {
    return UNREGISTERED_TITLE;
  }
  if (node.title !== undefined && node.title.length > 0) {
    return node.title;
  }
  return toolTitle(node.kind) ?? UNREGISTERED_TITLE;
}
