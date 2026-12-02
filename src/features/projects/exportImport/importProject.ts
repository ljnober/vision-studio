/**
 * importProject.ts —— 项目整包导入（P1 占位，T12 仅落契约形状）。
 * P1 计划：解析 exportProject 产物 → 校验版本 → 整包入库（新 id 防冲突）；
 * P0 调用抛 AppError{code:'INVALID_PARAMS'} 中文提示「暂未开放」。
 */
import { errInvalidParams } from '@shared/errors';
import type { Project } from '@shared/types';

/**
 * 项目整包导入（P1 占位）：P0 阶段调用直接抛 AppError，
 * UI 层不暴露入口（本函数为 P1 接口预留，签名先冻结）。
 */
export async function importProject(_file: File): Promise<Project> {
  throw errInvalidParams('项目整包导入将在后续版本开放');
}
