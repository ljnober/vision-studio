/**
 * PolygonShape.ts —— 多边形标注形状绘制/交互纯函数集（T11）。
 * 与 RectShape 同构：只做「状态 → Canvas 绘制指令」与几何辅助，坐标为原图像素。
 */
import type { Annotation, Point2D, PolygonAnnotation } from '@shared/types';
import { distanceToSegment, hitVertex } from '../coordinate';

/** 绘制/交互风格（与 RectShape 对齐）。 */
export const POLYGON_STYLE = {
  lineWidth: 1.5,
  selectedLineWidth: 2.5,
  vertexRadius: 4.5,
  hitTolerance: 6,
  previewDash: [6, 4],
} as const;

/** 预览线段（草稿态最后一点 → 鼠标位置）绘制。 */
export function drawPolygonPreview(
  ctx: CanvasRenderingContext2D,
  draft: readonly Point2D[],
  cursor: Point2D | null,
  opts: { color: string; zoom: number },
): void {
  if (draft.length === 0) {
    return;
  }
  ctx.save();
  ctx.strokeStyle = opts.color;
  ctx.lineWidth = POLYGON_STYLE.lineWidth / opts.zoom;
  ctx.setLineDash(POLYGON_STYLE.previewDash);
  ctx.beginPath();
  ctx.moveTo(draft[0].x, draft[0].y);
  for (let i = 1; i < draft.length; i++) {
    ctx.lineTo(draft[i].x, draft[i].y);
  }
  if (cursor !== null) {
    ctx.lineTo(cursor.x, cursor.y);
  }
  ctx.stroke();
  // 已落顶点实心圆点
  ctx.setLineDash([]);
  const r = POLYGON_STYLE.vertexRadius / opts.zoom;
  for (const p of draft) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle = opts.color;
    ctx.fill();
  }
  ctx.restore();
}

/**
 * 绘制已保存的多边形标注（填充 + 描边 + 选中顶点锚点）。
 */
export function drawPolygon(
  ctx: CanvasRenderingContext2D,
  shape: { type: 'polygon'; points: Point2D[] },
  opts: { color: string; zoom: number; selected: boolean; hovered: boolean },
): void {
  if (shape.points.length < 2) {
    return;
  }
  ctx.save();
  ctx.strokeStyle = opts.color;
  ctx.lineWidth = (opts.selected ? POLYGON_STYLE.selectedLineWidth : POLYGON_STYLE.lineWidth) / opts.zoom;
  // 填充
  ctx.fillStyle = opts.color;
  ctx.globalAlpha = opts.selected ? 0.2 : opts.hovered ? 0.12 : 0.08;
  ctx.beginPath();
  ctx.moveTo(shape.points[0].x, shape.points[0].y);
  for (let i = 1; i < shape.points.length; i++) {
    ctx.lineTo(shape.points[i].x, shape.points[i].y);
  }
  if (shape.points.length >= 3) {
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.stroke();
  // 选中态顶点锚点
  if (opts.selected) {
    const r = POLYGON_STYLE.vertexRadius / opts.zoom;
    for (const p of shape.points) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--vs-overlay-halo').trim() || '#ffffff';
      ctx.fill();
      ctx.strokeStyle = opts.color;
      ctx.lineWidth = POLYGON_STYLE.lineWidth / opts.zoom;
      ctx.stroke();
    }
  }
  // 标签徽标（第一个顶点处）
  const first = shape.points[0];
  ctx.font = `${12 / opts.zoom}px sans-serif`;
  ctx.fillStyle = opts.color;
  ctx.globalAlpha = 0.9;
  ctx.fillRect(first.x, first.y - 18 / opts.zoom, 18 / opts.zoom, 15 / opts.zoom);
  ctx.globalAlpha = 1;
  ctx.restore();
}

/**
 * 命中测试多边形：边上（tolerance）或内部（射线法）。
 */
export function hitTestPolygon(
  points: readonly Point2D[],
  p: Point2D,
  tolerance = POLYGON_STYLE.hitTolerance,
): boolean {
  if (points.length < 3) {
    // 未闭合的 2 点退化：只测边
    return points.length === 2 && distanceToSegment(p, points[0], points[1]) <= tolerance;
  }
  for (let i = 0; i < points.length; i++) {
    if (distanceToSegment(p, points[i], points[(i + 1) % points.length]) <= tolerance) {
      return true;
    }
  }
  // 射线法
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const yi = points[i].y;
    const yj = points[j].y;
    const xi = points[i].x;
    const xj = points[j].x;
    if (yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * 命中多边形顶点锚点（返回顶点下标，未命中 -1）。顶点编辑入口。
 */
export function hitPolygonVertex(
  points: readonly Point2D[],
  p: Point2D,
  zoom: number,
): number {
  return hitVertex(points, p, POLYGON_STYLE.vertexRadius / zoom + 3 / zoom);
}

/** 判定标注是否为多边形（类型收窄辅助）。 */
export function isPolygonAnnotation(a: Annotation): a is PolygonAnnotation {
  return a.shape.type === 'polygon';
}
