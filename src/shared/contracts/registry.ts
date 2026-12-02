/**
 * 执行器注册表契约（★ 冻结，ARCHITECTURE.md 2.2 节尾部）。
 * 实现位于 domain/tools/registry.ts（T06）；本文件只承载签名，不含实现。
 */
import type { NodeExecutor, ToolMeta } from './executor';
import type { NodeKind, NodeParams } from '../types';
import type { ParamField } from './executor';

/**
 * 注册工具块执行器（同一 kind 重复注册抛 AppError{code:'INVALID_PARAMS'}）。
 */
export declare function registerTool(exec: NodeExecutor): void;

/**
 * 按 kind 取执行器；未注册的 kind 抛 AppError{code:'TOOL_NOT_FOUND'}。
 */
export declare function getTool(kind: NodeKind): NodeExecutor;

/**
 * 列出全部已注册工具块元信息（工具面板展示顺序与注册顺序一致）。
 */
export declare function listTools(): readonly ToolMeta[];

/**
 * 由 paramSchema 生成默认参数对象（供 addNode 与参数校验使用）。
 * default 为 null 的字段（type==='model'）不进入返回值。
 * 归属 shared/utils（T06 落地实现，签名冻结于此）。
 */
export declare function createDefaultParams(schema: readonly ParamField[]): NodeParams;
