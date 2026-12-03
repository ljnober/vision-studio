/**
 * nodeTitle —— 节点显示名的统一口径（T09 面板层；v1.2 i18n 扩展）。
 *
 * 口径（冻结）：
 *   1. 优先取用户自定义别名 `PipelineNode.title`；
 *   2. 缺省回落工具块标题——调用方可传入已按语言解析的 registryTitle
 *      （tools.{kind}.name 平行字典，缺失回退 schema 中文），未传时取注册表 meta.title；
 *   3. 工具块未注册时（getTool 抛 AppError{TOOL_NOT_FOUND}）降级为 kind 标识，
 *      保证 UI 不崩溃。
 *
 * 红线：任何面向用户展示的节点/工具名都不得直接暴露
 * 英文 kind（'threshold' / 'onnxDetect' 等）。
 */
import { getTool } from '@domain/tools';
import { t } from '@shared/i18n';
import type { NodeKind, PipelineNode } from '@shared/types';

/**
 * 取工具块的标题（注册表）。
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
 * 取节点的显示名。
 * @param node 流水线节点（可为 null）
 * @param registryTitle 调用方已按语言解析的注册表标题（React 组件经 useToolText 取得；
 *        省略时取注册表 meta.title 原文，兼容非 React 调用点）
 * @returns 用户别名 > 工具块标题 > 兜底提示（common.unknownTool）
 */
export function nodeTitle(
  node: PipelineNode | null | undefined,
  registryTitle?: string,
): string {
  if (node === null || node === undefined) {
    return t('common.unknownTool');
  }
  if (node.title !== undefined && node.title.length > 0) {
    return node.title;
  }
  if (registryTitle !== undefined) {
    return registryTitle;
  }
  return toolTitle(node.kind) ?? t('common.unknownTool');
}
