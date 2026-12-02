/**
 * coco.ts —— COCO 格式导出（P1 占位，T11 仅落契约形状）。
 * P1 计划：images/annotations/categories 三段结构 + segmentation RLE/多边形编码；
 * P0 调用抛 AppError{code:'INVALID_PARAMS'} 中文提示「暂未开放」，防止误用。
 */
import { errInvalidParams } from '@shared/errors';
import type { ImageWithAnnotations } from './annotationsJson';

/**
 * 构建本地文件名。P0 已提供（下载交互统一）；
 * 内容生成在 P1 开放前不可用（buildCocoExport 抛错）。
 */
export function cocoExportFileName(projectName: string, stamp: string): string {
  const safeName = projectName.replace(/[\\/:*?"<>|\s]+/g, '_');
  return `vision-studio-coco-${safeName}-${stamp}.json`;
}

/**
 * COCO 导出构建（P1 占位）：P0 阶段调用直接抛 AppError，
 * UI 层按钮已按 P0 范围禁用（本函数为 P1 接口预留，签名先冻结）。
 */
export async function buildCocoExport(
  _project: { id: string; name: string },
  _images: readonly ImageWithAnnotations[],
): Promise<Record<string, unknown>> {
  throw errInvalidParams('COCO 格式导出将在后续版本开放，当前请使用 JSON 导出');
}
