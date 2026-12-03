/**
 * RectShape.ts —— 矩形标注形状绘制/交互纯函数集（T11）。
 * 只做「给定状态 → Canvas 绘制指令」与几何交互辅助，不持有状态、不触 DOM 事件。
 * 所有坐标均为原图像素（变换由 AnnotateCanvas 统一 setTransform 完成）。
 */
import type { RectShape as RectShapeData, Annotation } from '@shared/types';
import type { Point2D } from '@shared/types';

/** 绘制风格常量（视觉主题统一由本文件收敛，与 MUI theme 无关的低层 canvas）。 */
export const RECT_STYLE = {
  lineWidth: 1.5,
  selectedLineWidth: 2.5,
  handleRadius: 5,
  hitTolerance: 6,
} as const;

/**
 * 绘制单个矩形标注。ctx 已被外层 setTransform 到原图坐标系，lineWidth 按 zoom 反比
 * 补偿（保持屏幕视觉线宽恒定）。
 */
export function drawRect(
  ctx: CanvasRenderingContext2D,
  rect: RectShapeData,
  opts: { color: string; zoom: number; selected: boolean; hovered: boolean },
): void {
  const lineWidth = (opts.selected ? RECT_STYLE.selectedLineWidth : RECT_STYLE.lineWidth) / opts.zoom;
  ctx.save();
  ctx.strokeStyle = opts.color;
  ctx.lineWidth = lineWidth;
  if (opts.selected || opts.hovered) {
    ctx.setLineDash([]); // 选中/hover 实线加粗
  }
  // 半透明填充：选中/悬停加深
  ctx.fillStyle = opts.color;
  ctx.globalAlpha = opts.selected ? 0.18 : opts.hovered ? 0.1 : 0.06;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.globalAlpha = 1;
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
  // 选中态四角锚点（顶点编辑把手）
  if (opts.selected) {
    const r = RECT_STYLE.handleRadius / opts.zoom;
    for (const [hx, hy] of rectHandles(rect)) {
      ctx.beginPath();
      ctx.arc(hx, hy, r, 0, Math.PI * 2);
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--vs-overlay-halo').trim() || '#ffffff';
      ctx.fill();
      ctx.strokeStyle = opts.color;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }
  // 标签背景条
  drawLabelBadge(ctx, rect.x, rect.y, opts.color, opts.zoom);
  ctx.restore();
}

/** 矩形四角锚点坐标（拖拽调整大小用；顺序：TL/TR/BR/BL）。 */
export function rectHandles(rect: RectShapeData): [number, number][] {
  return [
    [rect.x, rect.y],
    [rect.x + rect.w, rect.y],
    [rect.x + rect.w, rect.y + rect.h],
    [rect.x, rect.y + rect.h],
  ];
}

/** 绘制标注标签徽标（左上角，位置自适应不越图像上边界）。 */
export function drawLabelBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  zoom: number,
): void {
  ctx.save();
  const fontSize = 12 / zoom;
  ctx.font = `${fontSize}px sans-serif`;
  const textWidth = ctx.measureText('标').width;
  const badgeH = fontSize * 1.4;
  const badgeY = y - badgeH < 0 ? y : y - badgeH;
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.9;
  ctx.fillRect(x, badgeY, Math.max(textWidth + 4 / zoom, 16 / zoom), badgeH);
  ctx.globalAlpha = 1;
  ctx.restore();
}

/**
 * 命中测试矩形：内部或边缘附近（tolerance 原图像素）。
 */
export function hitTestRect(rect: RectShapeData, p: Point2D, tolerance = RECT_STYLE.hitTolerance): boolean {
  return (
    p.x >= rect.x - tolerance &&
    p.x <= rect.x + rect.w + tolerance &&
    p.y >= rect.y - tolerance &&
    p.y <= rect.y + rect.h + tolerance
  );
}

/**
 * 命中测试矩形四角锚点（返回 handle 下标 0-3：TL/TR/BR/BL；未命中 -1）。
 * 供顶点级 resize 使用（P0 简化：整体移动 + 四角缩放）。
 */
export function hitRectHandle(rect: RectShapeData, p: Point2D, zoom: number): number {
  const tolerance = RECT_STYLE.handleRadius / zoom + 2 / zoom;
  const handles = rectHandles(rect);
  for (let i = 0; i < handles.length; i++) {
    if (Math.hypot(handles[i][0] - p.x, handles[i][1] - p.y) <= tolerance) {
      return i;
    }
  }
  return -1;
}

/**
 * 按锚点拖拽调整矩形（P0 顶点编辑）：anchorIndex 拖到 target 后的新矩形。
 * 支持反向拖拽（归一化 w/h 为正）。
 */
export function resizeRectByHandle(
  rect: RectShapeData,
  anchorIndex: number,
  target: Point2D,
): RectShapeData {
  // 固定对角 = 当前矩形中与 anchor 相对的那一个角
  const opposite = rectHandles(rect)[(anchorIndex + 2) % 4];
  return {
    x: Math.min(opposite[0], target.x),
    y: Math.min(opposite[1], target.y),
    w: Math.abs(target.x - opposite[0]),
    h: Math.abs(target.y - opposite[1]),
  };
}

/** 判定标注是否为矩形（类型收窄辅助）。 */
export function isRectAnnotation(a: Annotation): a is Extract<Annotation, { shape: { type: 'rect' } }> {
  return a.shape.type === 'rect';
}
