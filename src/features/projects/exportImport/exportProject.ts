/**
 * exportProject.ts —— 项目整包导出（P1 占位，T12 仅落契约形状）。
 * P1 计划：项目元数据 + 图像二进制 + 标注 JSON + 画布图结构打包为单文件（zip）导出；
 * P0 调用抛 AppError{code:'INVALID_PARAMS'} 中文提示「暂未开放」。
 */
import { errInvalidParams } from '@shared/errors';
import type { ProjectId } from '@shared/types';

/**
 * 项目整包导出（P1 占位）：P0 阶段调用直接抛 AppError，
 * UI 层不暴露入口（本函数为 P1 接口预留，签名先冻结）。
 */
export async function exportProject(_projectId: ProjectId): Promise<Blob> {
  throw errInvalidParams('项目整包导出将在后续版本开放');
}
