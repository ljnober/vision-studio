/**
 * 工具块注册表（T06 实现，签名以 shared/contracts/registry.ts 为准）。
 *
 * - 注册表（Map），process 内全局唯一；
 * - registerTool：同一 kind 重复注册抛 AppError{INVALID_PARAMS}；
 * - getTool：未注册抛 AppError{TOOL_NOT_FOUND}；
 * - listTools：按注册顺序返回 ToolMeta（工具面板展示顺序=注册顺序）；
 * - createDefaultParams：由 paramSchema 生成默认参数（default 为 null 的字段跳过）。
 *
 * 依赖方向（架构冻结）：本文件只 import 契约与 shared，不 import 任何执行器文件
 * （执行器经 domain/tools/index.ts barrel 注册，T08 worker 单例只 import barrel）。
 */
import { errInvalidParams, errToolNotFound } from '@shared/errors';
import type { NodeKind, NodeParams } from '@shared/types';
import type { NodeExecutor, ParamField, ToolMeta } from '@shared/contracts/executor';

/** kind → 执行器；插入序即注册序（Map 保序）。 */
const registry = new Map<NodeKind, NodeExecutor>();

/** 注册工具块执行器（契约签名：同一 kind 重复注册抛 AppError{INVALID_PARAMS}）。 */
export function registerTool(exec: NodeExecutor): void {
  if (registry.has(exec.meta.kind)) {
    throw errInvalidParams(`工具块重复注册：${exec.meta.kind}`);
  }
  registry.set(exec.meta.kind, exec);
}

/** 按 kind 取执行器（契约签名：未注册抛 AppError{TOOL_NOT_FOUND}）。 */
export function getTool(kind: NodeKind): NodeExecutor {
  const exec = registry.get(kind);
  if (!exec) {
    throw errToolNotFound(kind);
  }
  return exec;
}

/** 列出全部已注册工具块元信息（契约签名：顺序=注册顺序）。 */
export function listTools(): readonly ToolMeta[] {
  return [...registry.values()].map((exec) => exec.meta);
}

/**
 * 由 paramSchema 生成默认参数对象（契约签名；T08 addNode 与参数校验使用）。
 * - default 为 null 的字段（type==='model'）不进入返回值；
 * - default 为数组时深拷贝（labels 字段，防共享可变引用）；
 * - 只认 schema 中声明的 key，多余参数不继承。
 */
export function createDefaultParams(schema: readonly ParamField[]): NodeParams {
  const params: NodeParams = {};
  for (const field of schema) {
    if (field.default === null) {
      continue;
    }
    if (Array.isArray(field.default)) {
      params[field.key] = [...field.default];
    } else {
      params[field.key] = field.default;
    }
  }
  return params;
}
