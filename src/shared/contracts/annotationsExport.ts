/**
 * 标注导出 JSON schema 类型（★ 冻结，ARCHITECTURE.md 2.8 节 AN-03）。
 * 实现位于 features/annotate/export/annotationsJson.ts（T11）。
 */
import type { ProjectId } from '../types';

/** 导出文件格式标识（冻结常量）。 */
export const ANNOTATION_EXPORT_FORMAT: string = 'vision-studio-annotations';

/** schema 版本（冻结）。 */
export const ANNOTATION_EXPORT_VERSION: number = 1;

/** 矩形标注导出形态（坐标为原图像素）。 */
export interface ExportedRect {
  id: string;
  label: string;
  type: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 多边形标注导出形态（顶点顺序即绘制顺序）。 */
export interface ExportedPolygon {
  id: string;
  label: string;
  type: 'polygon';
  points: { x: number; y: number }[];
}

/** 单张图像的导出条目（含其全部标注）。 */
export interface ExportedImageEntry {
  imageId: string;
  fileName: string;
  width: number;
  height: number;
  annotations: (ExportedRect | ExportedPolygon)[];
}

/** 标注导出 JSON 顶层结构（format/version/exportedAt/project/images）。 */
export interface AnnotationsExportJson {
  format: typeof ANNOTATION_EXPORT_FORMAT;
  version: number;
  /** ISO 8601 UTC */
  exportedAt: string;
  project: { id: string; name: string };
  images: ExportedImageEntry[];
}

/** project.id 语义为 ProjectId（类型层面统一）。 */
export type AnnotationsProjectRef = ProjectId;
