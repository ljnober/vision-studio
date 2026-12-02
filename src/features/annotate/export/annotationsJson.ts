/**
 * annotationsJson.ts —— 标注导出 JSON 实现（T11，schema 冻结于
 * shared/contracts/annotationsExport.ts，坐标=原图像素）。
 * 纯函数：输入（项目信息 + 逐图标注聚合），输出 AnnotationsExportJson；
 * 文件下载由页面层经 downloadJson 完成（本模块不触 DOM）。
 */
import {
  ANNOTATION_EXPORT_FORMAT,
  ANNOTATION_EXPORT_VERSION,
} from '@shared/contracts/annotationsExport';
import type {
  AnnotationsExportJson,
  ExportedImageEntry,
} from '@shared/contracts/annotationsExport';
import type { Annotation, ImageAssetMeta } from '@shared/types';
import { nowIso } from '@shared/utils/id';

/** 逐图聚合条目（store.collectExport 的返回单元）。 */
export interface ImageWithAnnotations {
  meta: ImageAssetMeta;
  annotations: Annotation[];
}

/**
 * 组装导出 JSON（冻结 schema）：
 * format='vision-studio-annotations' / version=1 / exportedAt=当前 UTC /
 * project={id,name} / images=逐图条目（rect 展平 x/y/w/h，polygon 展平 points）。
 */
export function buildAnnotationsExport(
  project: { id: string; name: string },
  images: readonly ImageWithAnnotations[],
): AnnotationsExportJson {
  const entries: ExportedImageEntry[] = images.map(({ meta, annotations }) => ({
    imageId: meta.id,
    fileName: meta.fileName,
    width: meta.width,
    height: meta.height,
    annotations: annotations.map((a) =>
      a.shape.type === 'rect'
        ? {
            id: a.id,
            label: a.label,
            type: 'rect' as const,
            x: a.shape.x,
            y: a.shape.y,
            w: a.shape.w,
            h: a.shape.h,
          }
        : {
            id: a.id,
            label: a.label,
            type: 'polygon' as const,
            points: a.shape.points.map((p) => ({ x: p.x, y: p.y })),
          },
    ),
  }));
  return {
    format: ANNOTATION_EXPORT_FORMAT,
    version: ANNOTATION_EXPORT_VERSION,
    exportedAt: nowIso(),
    project: { id: project.id, name: project.name },
    images: entries,
  };
}

/** 导出文件名：vision-studio-annotations-<项目名>-<时间戳>.json。 */
export function annotationsExportFileName(projectName: string, stamp: string): string {
  const safeName = projectName.replace(/[\\/:*?"<>|\s]+/g, '_');
  return `vision-studio-annotations-${safeName}-${stamp}.json`;
}
